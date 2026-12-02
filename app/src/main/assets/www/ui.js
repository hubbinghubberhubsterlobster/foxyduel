'use strict';
/* =========================================================
   Foxyduel – Oberfläche
   ========================================================= */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Einstellungen ---------- */
const SPEEDS = {langsam: 2800, normal: 1700, schnell: 850, sofort: 0};
const SET = Object.assign({speed: 'normal', step: false, lang: 'de', images: true, myTurnFx: true, deckMe: 'auto', deckBot: 'auto'}, (() => { try { return JSON.parse(localStorage.getItem('fd_settings') || '{}'); } catch(e){ return {}; } })());
function saveSet(){ localStorage.setItem('fd_settings', JSON.stringify(SET)); }

const APP_VERSION = '__VERSION__';
const ME = 0, OP = 1;
const UI = {screen: 'home', game: null, decide: null, choice: null, sel: [], mode: null, tool: false, paused: false, skipTurn: false, lastOpp: [], curOpp: [], hot: null, loadMsg: '', loaded: false, error: ''};

/* ---------- Kartennamen & Texte ---------- */
const D = id => CARDS.defs.get(typeof id === 'object' ? id.id : id);
const nm = id => { const d = D(id); return d ? (SET.lang === 'de' ? d.fullDe : d.full) : '?'; };
const shortNm = id => { const d = D(id); return d ? (SET.lang === 'de' ? (d.nameDe || d.name) : d.name) : '?'; };
const txtOf = d => (SET.lang === 'de' && d.txtDe) ? d.txtDe : d.txt;
const imgOf = (d, big) => { if(!SET.images) return ''; const de = SET.lang === 'de'; return big ? ((de && d.imgDe) || d.img) : ((de && d.thDe) || d.th); };
const inkColor = d => { const c = (d.color || '').split(/[-\/]/)[0].trim(); return (INKS[c] || {}).c || '#666'; };

function cardHTML(inst, opt = {}){
  if(opt.back) return '<div class="card back"></div>';
  const d = D(inst); if(!d) return '<div class="card"></div>';
  const g = UI.game, inPlay = g && opt.play;
  const img = imgOf(d);
  const cls = ['card'];
  if(img) cls.push('has-img');
  if(d.type === 'Location') cls.push('land');
  if(inPlay && d.type === 'Character' && !inst.dry) cls.push('dry');
  if(opt.cls) cls.push(opt.cls);
  let stats = '';
  if(d.type === 'Character'){
    const s = inPlay ? g.str(inst) : d.str, w = inPlay ? g.wp(inst) : d.wp, l = inPlay ? g.loreOf(inst) : d.lore;
    const c = (v, b) => v > b ? 'up' : v < b ? 'dn' : '';
    stats = `<div class="stt"><span class="${c(s, d.str)}">⚔${s}</span><span class="${c(w, d.wp)}">🛡${w}</span><span class="${c(l, d.lore)}">◊${l}</span></div>`;
  } else if(d.type === 'Location'){
    const w = inPlay ? g.wp(inst) : d.wp;
    stats = `<div class="stt"><span>🛡${w}</span><span>→${d.move ?? 0}</span><span>◊${d.lore || 0}</span></div>`;
  }
  const tags = [];
  if(inPlay){
    for(const k of ['rush', 'evasive', 'bodyguard', 'ward', 'reckless', 'support']) if(g.has(inst, k) && !d.kw[k]) tags.push(RULES.kwDe(k));
    if(g.has(inst, 'cantQuest')) tags.push('🚫 Erkunden');
    if(g.has(inst, 'cantChallenge')) tags.push('🚫 ⚔');
    if(inst.under.length) tags.push('▤ ' + inst.under.length);
  }
  return `<div class="${cls.join(' ')}" style="--ink:${inkColor(d)}" data-uid="${inst.uid || ''}" data-id="${d.id}">
    ${img ? `<img src="${esc(img)}" loading="lazy" onerror="this.parentNode.classList.remove('has-img');this.remove()">` : ''}
    <div class="cf"><div class="cst">${d.cost}</div><div class="nm">${esc(SET.lang === 'de' ? (d.nameDe || d.name) : d.name)}</div><div class="vr">${esc(SET.lang === 'de' ? (d.verDe || d.ver) : d.ver)}</div><div class="tp">${esc(d.type)}${d.sub.includes('song') ? ' · Lied' : ''}${d.auto ? '' : ' ✋'}</div></div>
    ${stats}${tags.length ? `<div class="tags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    ${inPlay && inst.damage ? `<div class="dmg">${inst.damage}</div>` : ''}
  </div>`;
}
function slotHTML(inst, opt = {}){
  const g = UI.game;
  let loc = '';
  if(g && opt.play && inst.loc){ const f = g.find(inst.loc); if(f) loc = `<div class="locmark">📍${esc(shortNm(f.inst))}</div>`; }
  const isLoc = D(inst) && D(inst).type === 'Location';
  return `<div class="slot ${isLoc ? 'loc' : ''} ${opt.play && inst.exerted && !isLoc ? 'ex' : ''}" ${inst.uid ? `data-t="${inst.uid}"` : ''}>${cardHTML(inst, opt)}${loc}</div>`;
}

/* ---------- Toasts & Banner ---------- */
function toast(t, ms = 2200){
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = t;
  $('#toasts').appendChild(el); setTimeout(() => el.remove(), ms);
  while($('#toasts').children.length > 2) $('#toasts').firstChild.remove();
}
async function banner(t, ms = 900){
  const el = document.createElement('div'); el.className = 'banner'; el.textContent = t; document.body.appendChild(el);
  await sleep(ms); el.remove();
}

/* =========================================================
   Bildschirme
   ========================================================= */
function render(){
  const app = $('#app');
  if(UI.screen === 'game' && UI.game) return renderGame();
  const s = {home: homeHTML, packrush: packRushHTML, decks: decksHTML, deck: deckEditHTML, coverage: coverageHTML, settings: settingsHTML}[UI.screen] || homeHTML;
  app.innerHTML = s();
}
function go(screen, extra){ UI.screen = screen; Object.assign(UI, extra || {}); render(); }

function deckOptions(sel){
  const decks = DECKS.all();
  return `<option value="auto" ${sel === 'auto' ? 'selected' : ''}>🎲 Zufallsdeck (2 Farben, automatisch gebaut)</option>` +
    (decks.length ? `<optgroup label="Meine Decks">` + decks.map(d => `<option value="${d.id}" ${sel === d.id ? 'selected' : ''}>${esc(d.name)} (${DECKS.stats(d).n})</option>`).join('') + '</optgroup>' : '') +
    (TOPDECKS.decks.length ? `<optgroup label="🏆 Top-Decks (Dreamborn)">` + TOPDECKS.decks.map((t, i) => `<option value="top:${i}" ${sel === 'top:' + i ? 'selected' : ''}>${esc(t.name)}</option>`).join('') + '</optgroup>' : '');
}
function homeHTML(){
  const cov = UI.loaded ? CARDS.coverage() : null;
  let tot = 0, auto = 0; if(cov) for(const k in cov){ tot += cov[k].total; auto += cov[k].auto; }
  return `<div class="screen">
    <h1><span class="fx">Foxy</span>duel</h1>
    <div class="sub">Lorcana gegen den Bot – jeder Gegnerzug Schritt für Schritt.</div>
    ${UI.error ? `<div class="warn" style="margin-top:12px">${esc(UI.error)}<br><button class="btn sm" style="margin-top:8px" onclick="boot(true)">Erneut laden</button></div>` : ''}
    ${!UI.loaded && !UI.error ? `<div class="panel" style="margin-top:16px">⏳ ${esc(UI.loadMsg || 'Lade Kartendaten …')}</div>` : ''}
    ${UI.loaded ? `
    <div class="panel col" style="margin-top:16px">
      <label class="f">Dein Deck</label><select onchange="SET.deckMe=this.value;saveSet()">${deckOptions(SET.deckMe)}</select>
      <label class="f">Deck des Bots</label><select onchange="SET.deckBot=this.value;saveSet()">${deckOptions(SET.deckBot)}</select>
      <button class="btn pri" style="margin-top:8px;padding:14px" onclick="startGame()">▶ Spiel gegen den Bot</button>
      ${TOPDECKS.decks.length ? `<button class="btn ghost sm" onclick="go('decks')">🏆 ${TOPDECKS.decks.length} Top-Decks von Dreamborn ansehen</button>` : ''}
    </div>
    <div class="panel" style="margin-top:12px;cursor:pointer" onclick="go('packrush')">
      <div class="row"><div class="grow"><b>📦 Pack Rush</b><div class="sub">2 Booster öffnen, ungesehen mischen, bis 15 Legende spielen</div></div><b>›</b></div>
    </div>
    <div class="row" style="margin-top:12px">
      <button class="btn grow" onclick="go('decks')">🃏 Decks</button>
      <button class="btn grow" onclick="go('settings')">⚙️ Einstellungen</button>
    </div>
    <div class="panel" style="margin-top:12px" onclick="go('coverage')">
      <div class="row"><div class="grow"><b>Automatisierte Karten</b><div class="sub">${auto} von ${tot} Karten laufen komplett automatisch, der Rest mit ✋ Hand-Auflösung</div></div><b>${tot ? Math.round(auto / tot * 100) : 0}%</b></div>
      <div class="bar" style="margin-top:8px"><i style="width:${tot ? auto / tot * 100 : 0}%"></i></div>
    </div>
    <div class="sub" style="margin-top:14px">Kartendaten: LorcanaJSON · Stand ${esc((CARDS.date || '').slice(0, 10))} · <a href="#" style="color:var(--tx2)" onclick="boot(true);return false">aktualisieren</a></div>
    <div class="sub" style="margin-top:6px">Version ${/^__/.test(APP_VERSION) ? 'App' : esc(APP_VERSION)} · Online-Modus gegeneinander folgt.</div>` : ''}
  </div>`;
}
function decksHTML(){
  const decks = DECKS.all();
  return `<div class="screen">
    <div class="row"><button class="btn sm" onclick="go('home')">‹ Zurück</button><h2 class="grow" style="margin:0">Decks</h2></div>
    <div class="row" style="margin-top:14px">
      <button class="btn pri grow" onclick="go('deck',{editId:null})">＋ Deck importieren</button>
      <button class="btn grow" onclick="genDeck()">🎲 Auto-Deck bauen</button>
    </div>
    <div class="panel list" style="margin-top:14px">
      ${decks.length ? decks.map(d => { const s = DECKS.stats(d); return `<div class="it"><div class="grow"><b>${esc(d.name)}</b><div class="sub">${s.n} Karten · ${s.ink} tintenfähig · ${s.colors.map(c => (INKS[c] || {}).de || c).join('/')}${s.n !== 60 ? ' · ⚠️ nicht 60' : ''}</div></div>
        <button class="btn sm" onclick="go('deck',{editId:'${d.id}'})">Bearbeiten</button></div>`; }).join('') : '<div class="sub">Noch keine eigenen Decks. Importiere eine Liste (z. B. aus Dreamborn, inkdecks oder Foxycana) oder bau ein Auto-Deck.</div>'}
    </div>
    ${topDecksHTML()}
  </div>`;
}
function topDecksHTML(){
  if(!TOPDECKS.decks.length) return '';
  const inkDots = inks => inks.map(c => `<i style="background:${(INKS[c] || {}).c || '#666'}" title="${esc((INKS[c] || {}).de || c)}"></i>`).join('');
  return `<h2>🏆 Top-Decks von Dreamborn</h2>
    <div class="sub" style="margin-top:-6px">Beliebteste Decks · Stand ${esc(new Date(TOPDECKS.date).toLocaleDateString('de-DE'))}</div>
    <div class="panel list" style="margin-top:10px">${TOPDECKS.decks.map((t, i) => { const d = TOPDECKS.deck(i); const n = d ? d.cards.reduce((a, c) => a + c[1], 0) : 0; return `<div class="it"><div class="grow"><b>${esc(t.name)}</b>
      <div class="sub row" style="gap:6px"><span class="dots">${inkDots(t.inks)}</span> von ${esc(t.author)} · ${n}/60 Karten erkannt${d && d.unknown.length ? ' ⚠️' : ''}</div></div>
      <div class="row" style="gap:6px;justify-content:flex-end">
        <button class="btn sm pri" onclick="playTop(${i})">▶ Spielen</button>
        <button class="btn sm" onclick="botTop(${i})" title="Bot spielt dieses Deck">🤖</button>
        <button class="btn sm" onclick="saveTop(${i})" title="In meine Decks übernehmen">＋</button>
        <a class="btn sm ghost" href="${esc(t.url)}" target="_blank" rel="noopener" title="Auf Dreamborn ansehen">↗</a></div></div>`; }).join('')}</div>
    <div class="sub" style="margin-top:8px">Weitere Decks: auf Dreamborn öffnen, Deckliste kopieren und unter „Deck importieren“ einfügen.</div>`;
}
function playTop(i){ SET.deckMe = 'top:' + i; saveSet(); go('home'); toast('Dein Deck: ' + TOPDECKS.decks[i].name); }
function botTop(i){ SET.deckBot = 'top:' + i; saveSet(); toast('Bot spielt: ' + TOPDECKS.decks[i].name); render(); }
function saveTop(i){ const d = TOPDECKS.deck(i); if(!d) return; DECKS.add({name: d.name, cards: d.cards}); toast('„' + d.name + '“ in deine Decks übernommen'); render(); }
async function pasteDeck(){
  try { const t = await navigator.clipboard.readText(); if(!t.trim()){ toast('Zwischenablage ist leer'); return; } $('#dtext').value = t; const r = DECKS.parse(t); $('#dmsg').innerHTML = r.cards.length ? '✓ ' + r.cards.reduce((a, c) => a + c[1], 0) + ' Karten erkannt' + (r.unknown.length ? ' · ⚠️ nicht gefunden: ' + esc(r.unknown.join(', ')) : '') : '⚠️ Keine Karten erkannt'; }
  catch(e){ toast('Kein Zugriff auf die Zwischenablage – bitte mit Strg+V / lange drücken einfügen', 4000); $('#dtext').focus(); }
}
function deckEditHTML(){
  const d = UI.editId ? DECKS.get(UI.editId) : null;
  return `<div class="screen">
    <div class="row"><button class="btn sm" onclick="go('decks')">‹ Zurück</button><h2 class="grow" style="margin:0">${d ? 'Deck bearbeiten' : 'Deck importieren'}</h2></div>
    <label class="f">Name</label><input id="dname" value="${esc(d ? d.name : '')}" placeholder="z. B. Bernstein/Stahl">
    <label class="f">Kartenliste (eine Zeile pro Karte: „4 Elsa - Snow Queen“, Deutsch oder Englisch)</label>
    <div class="row" style="margin-bottom:6px"><button class="btn sm" onclick="pasteDeck()">📋 Aus Zwischenablage einfügen</button><a class="btn sm ghost" href="https://dreamborn.ink/de/decks?sort=popular" target="_blank" rel="noopener">↗ Dreamborn öffnen</a></div>
    <textarea id="dtext" placeholder="4 Elsa - Snow Queen&#10;4 Be Prepared&#10;…">${esc(d ? DECKS.toText(d) : '')}</textarea>
    <div id="dmsg" class="sub" style="margin-top:6px"></div>
    <div class="row" style="margin-top:12px">
      <button class="btn pri grow" onclick="saveDeck()">Speichern</button>
      ${d ? `<button class="btn danger" onclick="if(confirmBox('Deck löschen?')){DECKS.remove('${d.id}');go('decks')}">Löschen</button>` : ''}
    </div>
  </div>`;
}
function confirmBox(t){ return window.confirm(t); }
function saveDeck(){
  const text = $('#dtext').value, name = $('#dname').value.trim() || 'Mein Deck';
  const r = DECKS.parse(text);
  if(!r.cards.length){ $('#dmsg').innerHTML = '⚠️ Keine Karten erkannt.'; return; }
  DECKS.add({id: UI.editId || undefined, name, cards: r.cards});
  if(r.unknown.length){ $('#dmsg').innerHTML = '⚠️ Gespeichert, aber nicht gefunden: ' + esc(r.unknown.join(', ')); UI.editId = DECKS.all().slice(-1)[0].id; return; }
  go('decks');
}
function genDeck(){ const d = DECKS.generate(); DECKS.add(d); toast('Deck „' + d.name + '“ erstellt'); render(); }
function coverageHTML(){
  const cov = CARDS.coverage();
  const sets = Object.keys(cov).sort((a, b) => (+a || 99) - (+b || 99) || a.localeCompare(b));
  return `<div class="screen">
    <div class="row"><button class="btn sm" onclick="go('home')">‹ Zurück</button><h2 class="grow" style="margin:0">Kartenabdeckung</h2></div>
    <p class="sub">✋ = Fähigkeit wird nicht automatisch erkannt. Im Spiel erscheint dann der Kartentext und du setzt den Effekt mit dem Werkzeugkasten 🔧 um. Der Bot überspringt solche Effekte (steht im Protokoll). Die Liste schrumpft mit jedem Update.</p>
    ${sets.map(s => { const c = cov[s]; const name = (CARDS.sets[s] && CARDS.sets[s].name) || ('Set ' + s); return `<details class="panel" style="margin-top:8px"><summary class="row"><b class="grow">${esc(name)}</b><span>${c.auto}/${c.total}</span></summary>
      <div class="bar" style="margin:8px 0"><i style="width:${c.auto / c.total * 100}%"></i></div>
      ${c.missing.map(d => `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><b>${esc(d.full)}</b><div class="sub">${esc(d.manual.join(' · '))}</div></div>`).join('')}
    </details>`; }).join('')}
  </div>`;
}
function settingsHTML(){
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${SET[key] === v ? 'on' : ''}" onclick="SET.${key}='${v}';saveSet();render()">${l}</button>`).join('')}</div>`;
  const tg = (key, l, s) => `<div class="toggle"><div><b>${l}</b>${s ? `<div class="sub">${s}</div>` : ''}</div><button class="sw ${SET[key] ? 'on' : ''}" onclick="SET.${key}=!SET.${key};saveSet();render()"></button></div>`;
  return `<div class="screen">
    <div class="row"><button class="btn sm" onclick="go('home')">‹ Zurück</button><h2 class="grow" style="margin:0">Einstellungen</h2></div>
    <div class="panel" style="margin-top:14px">
      <b>Tempo der Gegnerzüge</b><div class="sub" style="margin-bottom:8px">Wie lange jede Aktion des Bots groß angezeigt wird</div>
      ${seg('speed', [['langsam', 'Langsam'], ['normal', 'Normal'], ['schnell', 'Schnell'], ['sofort', 'Sofort']])}
      ${tg('step', 'Schritt-für-Schritt', 'Jede Gegneraktion wartet, bis du auf „Weiter“ tippst')}
      ${tg('myTurnFx', 'Eigene Aktionen kurz einblenden', 'Kleine Hinweise auch bei deinen eigenen Zügen')}
    </div>
    <div class="panel" style="margin-top:12px">
      <b>Kartensprache</b>${seg('lang', [['de', 'Deutsch'], ['en', 'Englisch']])}
      ${tg('images', 'Kartenbilder anzeigen', 'Aus = schlichte Kartenrahmen (spart Daten)')}
    </div>
  </div>`;
}

/* =========================================================
   Spiel
   ========================================================= */
function buildDeck(sel){
  if(String(sel).startsWith('top:')){
    const d = TOPDECKS.deck(+sel.slice(4));
    if(d && d.cards.length){ if(d.unknown.length) toast('⚠️ ' + d.unknown.length + ' Karte(n) aus „' + d.name + '“ nicht gefunden: ' + d.unknown.join(', '), 6000); return DECKS.ids(d); }
  }
  if(sel !== 'auto'){ const d = DECKS.get(sel); if(d && DECKS.stats(d).n) return DECKS.ids(d); }
  return DECKS.ids(DECKS.generate());
}
const Human = {
  isBot: false,
  decide(g, p){
    // Rückgängig-Stapel: neue verdeckte Informationen (Ziehen, Aufdecken …) machen frühere Stände ungültig
    if(g.noUndo){ UI.undo = []; g.noUndo = false; }
    UI.undo = UI.undo || [];
    UI.undo.push(g.snapshot());
    return new Promise(res => { UI.decide = res; UI.mode = null; UI.sel = []; renderGame(); });
  },
  choose(req, g){
    return new Promise(res => {
      UI.choice = {req, res}; UI.sel = [];
      if(req.kind === 'target' || req.kind === 'manual') renderGame();
      else showChoice();
    });
  }
};
/* ---------- Pack Rush ---------- */
function packSetOptions(sel){ return `<option value="mix" ${sel === 'mix' ? 'selected' : ''}>🎲 Gemischt (zufällige Sets)</option>` + PACKS.sets().map(x => `<option value="${x.code}" ${String(sel) === x.code ? 'selected' : ''}>Set ${x.code} – ${esc(x.name)}</option>`).join(''); }
function packRushHTML(){
  SET.prMe = SET.prMe || 'mix'; SET.prBot = SET.prBot || 'mix';
  return `<div class="screen">
    <div class="row"><button class="btn sm ghost" onclick="go('home')">‹ Zurück</button><h2 class="grow" style="margin:0 0 0 8px">📦 Pack Rush</h2></div>
    <div class="panel col" style="margin-top:12px">
      <div class="sub">Jeder öffnet <b>2 Booster</b> (je 12 Karten) und mischt sie <b>ungesehen</b> zum Deck. Es gelten die normalen Regeln mit diesen Ausnahmen:</div>
      <ul class="sub" style="margin:6px 0 0 18px;padding:0">
        <li>Gewonnen hat, wer zuerst <b>15 Legende</b> hat.</li>
        <li>Starthand <b>5 Karten</b>, einmal austauschen erlaubt.</li>
        <li>Du startest mit <b>2 bereiten Tinten</b> (die Marketing-Karten der Booster).</li>
        <li>Beliebig viele Tintenfarben im Deck.</li>
        <li>Ist dein Deck leer, wird deine <b>Ablage gemischt</b> und zum neuen Deck.</li>
      </ul>
      <label class="f" style="margin-top:10px">Deine Booster</label><select onchange="SET.prMe=this.value;saveSet()">${packSetOptions(SET.prMe)}</select>
      <label class="f">Booster des Bots</label><select onchange="SET.prBot=this.value;saveSet()">${packSetOptions(SET.prBot)}</select>
      <button class="btn pri" style="margin-top:10px;padding:14px" onclick="startPackRush()">📦 Booster öffnen &amp; spielen</button>
    </div>
  </div>`;
}
function openPacks(sel){
  sel = sel || 'mix';
  const sets = PACKS.sets().map(x => x.code);
  const one = () => PACKS.open(sel === 'mix' ? sets[Math.floor(Math.random() * sets.length)] : sel);
  return one().concat(one());
}
function startPackRush(){
  const me = openPacks(SET.prMe), bot = openPacks(SET.prBot);
  UI.packs = {me, bot};
  startGame({decks: [me, bot], winLore: 15, handStart: 5, startInk: 2, reshuffle: true, format: 'packrush'});
}
function showPacks(){
  const P = UI.packs; if(!P) return;
  const grid = ids => `<div class="cardgrid">${ids.map((id, i) => `<div class="slot">${cardHTML({uid: 900000 + i, id, under: []})}</div>`).join('')}</div>`;
  openOverlay(`<div class="sheet wide"><h3>📦 Deine Booster</h3>${grid(P.me)}<h3 style="margin-top:14px">🤖 Booster des Bots</h3>${grid(P.bot)}
    <div class="acts"><button class="btn" onclick="closeOverlay()">Schließen</button></div></div>`);
}

async function startGame(fmt){
  const bot = new BOT.Bot();
  UI.undo = []; UI.lastOpp = []; UI.curOpp = []; UI.tool = false; UI.mode = null; UI.decide = null; UI.choice = null; UI.skipTurn = false;
  const g = new RULES.Game(Object.assign({defs: CARDS.defs, decks: fmt ? fmt.decks : [buildDeck(SET.deckMe), buildDeck(SET.deckBot)], names: ['Du', 'Bot'], seed: Date.now() & 0xffffffff, ctrl: [Human, bot], hooks: {onEvent}}, fmt || {}));
  UI.game = g; UI.screen = 'game';
  renderGame();
  try { await g.start(); }
  catch(e){ console.error(e); openOverlay(`<div class="sheet center"><h3>⚠️ Fehler im Spielablauf</h3><p class="sub">${esc(e.message)}</p><div class="acts"><button class="btn pri" onclick="closeOverlay();startGame()">Neues Spiel</button><button class="btn" onclick="closeOverlay();UI.game=null;go('home')">Menü</button></div></div>`, true); }
}

/* ---------- Ereignis-Texte ---------- */
function evText(ev){
  const g = UI.game, who = ev.p === ME ? 'Du' : 'Gegner', n = id => '„' + nm(id) + '“';
  switch(ev.t){
    case 'start': return (ev.first === ME ? 'Du beginnst.' : 'Der Bot beginnt.');
    case 'mulligan': return who + (ev.p === ME ? ' tauschst ' : ' tauscht ') + ev.n + ' Karte(n).';
    case 'turnStart': return ev.p === ME ? 'Dein Zug beginnt.' : 'Zug des Gegners beginnt.';
    case 'turnEnd': return ev.p === ME ? 'Du beendest deinen Zug.' : 'Gegner beendet seinen Zug.';
    case 'draw': return ev.p === ME ? 'Du ziehst ' + n(ev.id) + '.' : 'Gegner zieht eine Karte.';
    case 'drawFail': return who + ' kann nicht ziehen – Deck leer.';
    case 'ink': return (ev.p === ME ? 'Du legst ' : 'Gegner legt ') + n(ev.id) + ' in den Tintenvorrat.';
    case 'inkEffect': return n(ev.id) + ' wandert in den Tintenvorrat.';
    case 'play': return who + (ev.p === ME ? ' spielst ' : ' spielt ') + n(ev.id) + (ev.sung ? ' (gesungen von ' + ev.sung.map(u => { const f = g.find(u); return f ? n(f.inst.id) : '?'; }).join(', ') + ')' : ' für ' + D(ev.id).cost + ' Tinte') + '.';
    case 'shift': return who + (ev.p === ME ? ' spielst ' : ' spielt ') + n(ev.id) + ' per Gestaltwandel auf ' + n(ev.ontoId) + '.';
    case 'quest': return n(ev.id) + ' erkundet: +' + ev.lore + ' Legende.';
    case 'lore': return who + (ev.p === ME ? ' hast ' : ' hat ') + 'jetzt ' + ev.total + ' Legende (+' + ev.n + ').';
    case 'loreLoss': return who + (ev.p === ME ? ' verlierst ' : ' verliert ') + ev.n + ' Legende (jetzt ' + ev.total + ').';
    case 'challenge': return n(ev.id) + ' fordert ' + n(ev.targetId) + ' heraus.';
    case 'clash': return n(ev.id) + ' macht ' + ev.dealt + ' Schaden, erhält ' + ev.taken + ' Schaden.';
    case 'damage': return n(ev.id) + ' erhält ' + ev.n + ' Schaden.';
    case 'heal': return n(ev.id) + ': ' + ev.n + ' Schaden entfernt.';
    case 'banish': return n(ev.id) + ' wird verbannt.';
    case 'trigger': return n(ev.id) + ' löst aus' + (ev.name ? ': ' + ev.name : '') + '.';
    case 'activate': return n(ev.id) + ' nutzt ' + (ev.name || 'eine Fähigkeit') + '.';
    case 'buff': return n(ev.id) + ': ' + ev.text + '.';
    case 'ready': return n(ev.id) + ' wird bereitgemacht.';
    case 'exert': return n(ev.id) + ' wird erschöpft' + (ev.why ? ' (' + ev.why + ')' : '') + '.';
    case 'toHand': return n(ev.id) + ' geht zurück auf die Hand.';
    case 'toDeck': return n(ev.id) + (ev.top ? ' wird oben auf das Deck gelegt.' : ' wird ins Deck gemischt.');
    case 'discard': return who + (ev.p === ME ? ' wirfst ' : ' wirft ') + n(ev.id) + ' ab.';
    case 'reveal': return who + (ev.p === ME ? ' nimmst ' : ' nimmt ') + n(ev.id) + (ev.from ? ' aus der ' + ev.from : '') + ' → ' + ev.to + '.';
    case 'look': return who + (ev.p === ME ? ' schaust ' : ' schaut ') + 'die obersten ' + ev.n + ' Karten an.';
    case 'move': return n(ev.id) + ' bewegt sich zu ' + n(ev.locId) + '.';
    case 'boost': return n(ev.id) + ': Boost (Karte darunter gelegt).';
    case 'manual': return (ev.p === ME ? '✋ Von Hand auflösen: ' : '✋ Nicht automatisiert, übersprungen: ') + ev.text;
    case 'manualEdit': return '🔧 Korrektur: ' + ev.op + (ev.id ? ' an ' + n(ev.id) : '') + '.';
    case 'note': return ev.text;
    case 'illegal': return 'Ungültige Aktion.';
    case 'over': return ev.winner === ME ? '🏆 Du gewinnst! (' + ev.reason + ')' : '🦊 Der Bot gewinnt. (' + ev.reason + ')';
  }
  return ev.t;
}
const ICON = {play: '🃏', shift: '🔁', quest: '◊', lore: '◊', loreLoss: '↓', challenge: '⚔', clash: '💥', damage: '💥', banish: '☠', trigger: '⚡', activate: '⚙', buff: '✨', ready: '↺', exert: '↷', toHand: '✋', ink: '💧', inkEffect: '💧', draw: '＋', discard: '🗑', manual: '✋', turnStart: '▶', turnEnd: '■', heal: '❤', move: '📍', reveal: '👁', look: '👁', over: '🏁', note: 'ℹ'};

/* ---------- Ereignis-Hook: hier entsteht die langsame Gegnerwiedergabe ---------- */
const MINOR = new Set(['draw', 'lore', 'turnEnd', 'mulligan', 'start', 'look', 'manualEdit', 'illegal']);
async function onEvent(ev, g){
  if(g !== UI.game) return;
  if(ev.t === 'turnStart'){
    if(ev.p === OP){ UI.curOpp = []; UI.skipTurn = false; }
    else if(UI.curOpp.length) UI.lastOpp = UI.curOpp.slice();
  }
  if(g.active === OP || ev.p === OP) UI.curOpp.push(ev);
  // Gruppen: alles, was aus einer Handlung folgt, sammeln und zusammen zeigen
  if(ev.t === 'groupStart'){
    if(UI.grp){ UI.grp.depth++; UI.grp.items.push(ev); }
    else UI.grp = {start: ev, items: [], depth: 0};
    return;
  }
  if(ev.t === 'groupEnd'){
    if(!UI.grp) return;
    if(UI.grp.depth > 0){ UI.grp.depth--; return; }
    const gr = UI.grp; UI.grp = null;
    renderGame();
    await showGroup(gr, g);
    return;
  }
  UI.hot = ev.uid || null;
  renderGame();
  if(UI.grp){
    UI.grp.items.push(ev);
    if(ev.t === 'lore' && ev.uid){ await loreFx(ev.uid, ev.p, ev.n, ev.total); return; }
    // Karten fliegen sichtbar an ihren Platz, bevor die Übersicht kommt
    if(['play', 'shift', 'banish', 'toHand', 'discard', 'inkEffect'].includes(ev.t)) await sleep(SPEEDS[SET.speed] ? ANIM_MS : 120);
    return;
  }
  if(ev.t === 'lore' && ev.uid){ await loreFx(ev.uid, ev.p, ev.n, ev.total); return; }
  if(ev.t === 'turnStart'){ await banner(ev.p === ME ? 'Dein Zug' : 'Zug des Gegners', SPEEDS[SET.speed] ? 1000 : 500); return; }
  if(ev.t === 'over'){ showGameOver(ev); return; }
  const oppAction = g.active === OP || (ev.p === OP && ['trigger', 'activate', 'manual'].includes(ev.t));
  if(oppAction){
    if(MINOR.has(ev.t) || UI.skipTurn || (SPEEDS[SET.speed] === 0 && !SET.step)){ toast((ICON[ev.t] || '•') + ' ' + evText(ev), 1500); return; }
    if(ev.t === 'ink') await sleep(ANIM_MS);
    await spotlight(ev);
  } else if(SET.myTurnFx && !MINOR.has(ev.t)) toast((ICON[ev.t] || '•') + ' ' + evText(ev), 1600);
}

/* ---------- Effekt-Übersicht einer Gruppe ---------- */
function groupTitle(st, items){
  const who = st.p === ME ? 'Du' : 'Gegner', n = id => '„' + nm(id) + '“';
  const d = D(st.id);
  const sung = items.find(e => e.t === 'play' && e.uid === st.uid && e.sung);
  switch(st.kind){
    case 'play': case 'sing': case 'singTogether':
      if(d && d.type === 'Action') return who + (st.p === ME ? ' spielst ' : ' spielt ') + (d.sub.includes('song') ? 'das Lied ' : 'die Aktion ') + n(st.id) + (sung ? ' (gesungen)' : '');
      return who + (st.p === ME ? ' spielst ' : ' spielt ') + n(st.id);
    case 'shift': return who + (st.p === ME ? ' spielst ' : ' spielt ') + n(st.id) + ' per Gestaltwandel auf ' + n(st.targetId);
    case 'quest': return n(st.id) + ' erkundet';
    case 'challenge': return n(st.id) + ' fordert ' + n(st.targetId) + ' heraus';
    case 'activate': return n(st.id) + ' nutzt ' + (st.name || 'eine Fähigkeit');
    case 'trigger': return n(st.id) + ' löst aus' + (st.name ? ': ' + st.name : '');
    case 'move': return n(st.id) + ' bewegt sich zu ' + n(st.targetId);
    case 'boost': return n(st.id) + ': Stärken';
  }
  return n(st.id);
}
function groupEffects(gr){
  const st = gr.start, per = new Map(), chips = [];
  const add = (uid, id, lab, cls) => { if(uid == null && id == null) return; const k = uid || ('i' + id); if(!per.has(k)) per.set(k, {uid, id, labels: []}); per.get(k).labels.push({lab, cls: cls || ''}); };
  const draws = {0: [], 1: 0};
  for(const e of gr.items){
    switch(e.t){
      case 'play': if(e.uid !== st.uid) add(e.uid, e.id, '🃏 ausgespielt', 'ok'); break;
      case 'shift': if(e.uid !== st.uid) add(e.uid, e.id, '🔁 Gestaltwandel', 'ok'); break;
      case 'quest': add(e.uid, e.id, '+' + e.lore + ' ◊', 'lore'); break;
      case 'clash': add(e.target, e.targetId, '−' + e.dealt, 'bad'); add(e.uid, e.id, '−' + e.taken, 'bad'); break;
      case 'damage': add(e.uid, e.id, '−' + e.n + ' Schaden', 'bad'); break;
      case 'heal': add(e.uid, e.id, '+' + e.n + ' geheilt', 'ok'); break;
      case 'banish': add(e.uid, e.id, '☠ verbannt', 'bad'); break;
      case 'toHand': add(e.uid, e.id, '↩ auf die Hand', 'bad'); break;
      case 'toDeck': add(e.uid, e.id, e.top ? '⤒ oben aufs Deck' : '↺ ins Deck', 'bad'); break;
      case 'exert': add(e.uid, e.id, '↷ erschöpft' + (e.why ? ' (' + e.why + ')' : ''), ''); break;
      case 'ready': add(e.uid, e.id, '↺ bereit', 'ok'); break;
      case 'buff': add(e.uid, e.id, e.text, 'ok'); break;
      case 'discard': add(e.uid, e.id, '🗑 abgeworfen', 'bad'); break;
      case 'reveal': add(e.uid, e.id, '→ ' + e.to, 'ok'); break;
      case 'inkEffect': add(e.uid, e.id, '→ Tintenvorrat', ''); break;
      case 'move': add(e.uid, e.id, '📍 bewegt', ''); break;
      case 'groupStart': if(e.kind === 'trigger' && e.uid !== st.uid) add(e.uid, e.id, '⚡ ' + (e.name || 'löst aus'), 'trig'); break;
      case 'activate': if(e.uid !== st.uid) add(e.uid, e.id, '⚙ ' + (e.name || 'Fähigkeit'), 'trig'); break;
      case 'lore': chips.push((e.p === ME ? 'Du' : 'Gegner') + ' +' + e.n + ' ◊ (jetzt ' + e.total + ')'); break;
      case 'loreLoss': chips.push((e.p === ME ? 'Du verlierst ' : 'Gegner verliert ') + e.n + ' ◊'); break;
      case 'draw': if(e.p === ME) draws[0].push(e.id); else draws[1]++; break;
      case 'look': chips.push('👁 ' + (e.p === ME ? 'Du schaust' : 'Gegner schaut') + ' ' + e.n + ' Karte(n) an'); break;
      case 'note': chips.push('ℹ ' + e.text); break;
      case 'manual': chips.push('✋ ' + (e.p === ME ? 'von Hand: ' : 'übersprungen: ') + e.text); break;
    }
  }
  if(draws[0].length) chips.push('＋ Du ziehst ' + draws[0].map(id => '„' + nm(id) + '“').join(', '));
  if(draws[1]) chips.push('＋ Gegner zieht ' + draws[1] + ' Karte' + (draws[1] > 1 ? 'n' : ''));
  return {per, chips};
}
function groupInteresting(gr){
  return gr.items.some(e => !['play', 'quest', 'lore', 'ink', 'shift', 'note'].includes(e.t) || (e.t === 'play' && e.uid !== gr.start.uid));
}
// Legende fliegt von der Karte zum Zähler, Zähler und Balken füllen sich
async function loreFx(uid, p, n, total){
  const card = uid ? document.querySelector(`#app .slot[data-t="${uid}"]`) : null;
  const target = document.querySelector(`[data-z=${p === OP ? 'op' : 'me'}-lore]`);
  const bar = document.querySelector(`[data-z=${p === OP ? 'op' : 'me'}-lorebar] .bar i`);
  const fast = !SPEEDS[SET.speed] || UI.skipTurn;
  const dur = fast ? 450 : Math.min(1100, 500 + SPEEDS[SET.speed] * 0.25);
  if(card) card.animate([{filter: 'brightness(1)'}, {filter: 'brightness(1.8) drop-shadow(0 0 14px #f2c94c)'}, {filter: 'brightness(1)'}], {duration: dur});
  if(bar){ const from = Math.max(0, total - n) / ((UI.game && UI.game.winLore) || RULES.WIN_LORE) * 100; bar.animate([{width: from + '%'}, {width: bar.style.width}], {duration: dur, easing: 'ease-out'}); }
  if(card && target){
    const a = card.getBoundingClientRect(), b = target.getBoundingClientRect();
    const f = document.createElement('div'); f.className = 'lorefly'; f.textContent = '+' + n + ' ◊';
    Object.assign(f.style, {left: (a.left + a.width / 2) + 'px', top: (a.top + a.height / 2) + 'px'});
    document.body.appendChild(f);
    const an = f.animate([{transform: 'translate(-50%,-50%) scale(.6)', opacity: 0}, {transform: 'translate(-50%,-90%) scale(1.25)', opacity: 1, offset: .3},
      {transform: `translate(calc(-50% + ${(b.left + b.width / 2) - (a.left + a.width / 2)}px), calc(-50% + ${(b.top + b.height / 2) - (a.top + a.height / 2)}px)) scale(.7)`, opacity: .9}], {duration: dur, easing: 'cubic-bezier(.4,0,.2,1)'});
    an.onfinish = () => f.remove();
  }
  if(target) setTimeout(() => target.animate([{transform: 'scale(1)'}, {transform: 'scale(1.5)', color: '#fff3b0'}, {transform: 'scale(1)'}], {duration: 380}), dur * 0.85);
  await sleep(dur + 150);
}
async function showGroup(gr, g){
  const st = gr.start;
  // Erkunden ohne eigenen Effekt: nur die Legenden-Animation (lief schon), Unterstützen als kurzer Hinweis
  if(st.kind === 'quest' && gr.items.every(e => ['quest', 'lore'].includes(e.t) || (e.t === 'buff' && /Unterstützen/.test(e.text || '')))){
    const q = gr.items.find(e => e.t === 'quest'), sup = gr.items.find(e => e.t === 'buff');
    if(q && !q.lore) toast('◊ „' + nm(q.id) + '“ erkundet (+0 Legende)', 1400);
    if(sup) toast('✨ Unterstützen: „' + nm(sup.id) + '“ ' + sup.text.replace(/ \(Unterstützen\)/, ''), 1800);
    return;
  }
  const fx = groupEffects(gr);
  const title = groupTitle(st, gr.items);
  const opp = st.p === OP || g.active === OP;
  const interesting = groupInteresting(gr);
  if(UI.curOpp && opp) {} // bereits protokolliert
  if(!opp && !interesting){ if(SET.myTurnFx) toast((ICON[st.kind] || '•') + ' ' + title + (fx.chips.length ? ' · ' + fx.chips.join(' · ') : ''), 1700); return; }
  if(opp && (UI.skipTurn || (SPEEDS[SET.speed] === 0 && !SET.step))){ toast('⚡ ' + title + (fx.per.size ? ' · ' + fx.per.size + ' Karte(n) betroffen' : ''), 1800); return; }
  const labHTML = k => { const x = fx.per.get(k); return x ? `<div class="glabs">${x.labels.map(l => `<span class="glab ${l.cls}">${esc(l.lab)}</span>`).join('')}</div>` : ''; };
  const headKeys = [st.uid]; if(st.kind === 'challenge' || st.kind === 'shift') headKeys.push(st.target);
  let head = bigCard(st.id, labHTML(st.uid));
  if(st.kind === 'challenge') head += '<div class="vs">⚔</div>' + bigCard(st.targetId, labHTML(st.target));
  if(st.kind === 'shift') head = bigCard(st.targetId) + '<div class="vs">➜</div>' + bigCard(st.id, labHTML(st.uid));
  const d = D(st.id);
  let det = '';
  if(['trigger', 'activate'].includes(st.kind)) det = abilityText(d, st.name) || st.text || '';
  else if(d && d.type === 'Action') det = txtOf(d);
  const others = [...fx.per.entries()].filter(([k]) => !headKeys.includes(k));
  const grid = others.length ? `<div class="gsec">Auswirkungen</div><div class="ggrid">${others.map(([k, x]) => `<div class="gitem"><div class="mini">${cardHTML({uid: 0, id: x.id, under: []})}</div>${labHTML(k)}</div>`).join('')}</div>` : '';
  const chips = fx.chips.length ? `<div class="gchips">${fx.chips.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : '';
  const html = `<div class="who ${st.p === ME ? 'me' : ''}">${st.p === ME ? 'Du' : 'Gegner'}</div>
    <div class="cards ${others.length || fx.chips.length ? 'small' : ''}">${head}</div><div class="cap">${esc(title)}</div>${det ? `<div class="det">${esc(det)}</div>` : ''}${grid}${chips}`;
  const base = SPEEDS[SET.speed] || 1200;
  const ms = Math.min(9000, base * (1.2 + 0.35 * others.length + 0.2 * fx.chips.length + (det ? 0.6 : 0))) * (opp ? 1 : 0.7);
  await showSpot(html, ms, {own: !opp});
}

function bigCard(id, extra = ''){
  const inst = {uid: 0, id, under: []};
  return `<div class="big">${cardHTML(inst)}${extra}</div>`;
}
function spotContent(ev){
  const who = `<div class="who ${ev.p === ME ? 'me' : ''}">${ev.p === ME ? 'Du' : 'Gegner'}</div>`;
  const d = ev.id ? D(ev.id) : null;
  let cards = '', det = '';
  switch(ev.t){
    case 'challenge': cards = bigCard(ev.id) + '<div class="vs">⚔</div>' + bigCard(ev.targetId); break;
    case 'clash': cards = bigCard(ev.id, ev.taken ? `<div class="num">-${ev.taken}</div>` : '') + '<div class="vs">💥</div>' + bigCard(ev.targetId, ev.dealt ? `<div class="num">-${ev.dealt}</div>` : ''); break;
    case 'quest': cards = bigCard(ev.id, `<div class="num lore">+${ev.lore}◊</div>`); break;
    case 'damage': cards = bigCard(ev.id, `<div class="num">-${ev.n}</div>`); break;
    case 'heal': cards = bigCard(ev.id, `<div class="num ok">+${ev.n}</div>`); break;
    case 'loreLoss': if(ev.id) cards = bigCard(ev.id); break;
    case 'shift': cards = bigCard(ev.ontoId) + '<div class="vs">➜</div>' + bigCard(ev.id); break;
    case 'trigger': case 'activate': cards = bigCard(ev.id); det = abilityText(d, ev.name) || ev.text; break;
    case 'manual': if(ev.id) cards = bigCard(ev.id); det = 'Dieser Effekt ist noch nicht automatisiert. Der Bot überspringt ihn.\n' + (ev.full || ev.text); break;
    case 'ink': cards = bigCard(ev.id, '<div class="num ok" style="font-size:40px;top:auto;left:auto;bottom:-12px;right:-16px;transform:none">💧</div>'); break;
    case 'play': cards = bigCard(ev.id); if(d && d.type === 'Action') det = txtOf(d); break;
    default: if(ev.id) cards = bigCard(ev.id);
  }
  return `${who}<div class="cards">${cards}</div><div class="cap">${esc(evText(ev))}</div>${det ? `<div class="det">${esc(det)}</div>` : ''}`;
}
function abilityText(d, name){
  if(!d) return '';
  const t = txtOf(d) || '';
  if(name){ const i = t.toUpperCase().indexOf(String(name).toUpperCase()); if(i >= 0 && SET.lang !== 'de') return t.slice(i).split('\n')[0]; }
  return t;
}
let spotNext = null;
function spotlight(ev){
  const ms = SPEEDS[SET.speed] * (['buff', 'exert', 'ready', 'toHand', 'inkEffect', 'reveal', 'discard', 'loreLoss', 'ink'].includes(ev.t) ? 0.6 : 1) * (['trigger', 'manual', 'activate'].includes(ev.t) || (ev.t === 'play' && D(ev.id) && D(ev.id).type === 'Action') ? 1.6 : 1);
  return showSpot(spotContent(ev), ms, {});
}
function showSpot(html, ms, opt){
  return new Promise(async res => {
    const el = $('#spot');
    el.className = opt.own ? 'own' : '';
    el.innerHTML = `<div class="spotin">${html}</div><div class="prog"><i></i></div><div class="ctl">
      <button class="btn sm" id="spPause">${UI.paused || (SET.step && !opt.own) ? '▶ Weiter' : '⏸ Pause'}</button>
      <button class="btn sm" id="spNext">Weiter ›</button>
      ${opt.own ? '' : '<button class="btn sm ghost" id="spSkip">⏭ Rest des Zuges</button>'}</div>`;
    let done = false;
    const finish = () => { if(done) return; done = true; spotNext = null; el.className = 'hidden'; el.innerHTML = ''; res(); };
    spotNext = finish;
    $('#spNext').onclick = finish;
    if($('#spSkip')) $('#spSkip').onclick = () => { UI.skipTurn = true; finish(); };
    el.onclick = e => { if(e.target === el || e.target.classList.contains('spotin')) finish(); };
    const prog = el.querySelector('.prog i');
    const wait = (SET.step && !opt.own) || UI.paused;
    $('#spPause').onclick = () => {
      if(UI.paused || (SET.step && !opt.own)){ UI.paused = false; finish(); }
      else { UI.paused = true; prog.style.transition = 'none'; prog.style.width = '0'; $('#spPause').textContent = '▶ Weiter'; }
    };
    if(wait){ prog.parentNode.style.display = 'none'; return; }
    requestAnimationFrame(() => { prog.style.transition = 'width ' + ms + 'ms linear'; prog.style.width = '100%'; });
    const t0 = Date.now();
    while(!done && Date.now() - t0 < ms){ await sleep(50); if(UI.paused) return; }
    finish();
  });
}
async function replayLast(){
  const evs = UI.lastOpp.filter(e => e.t !== 'turnStart');
  if(!evs.length){ toast('Noch kein Gegnerzug zum Wiederholen.'); return; }
  const keep = UI.skipTurn; UI.skipTurn = false;
  let grp = null;
  for(const ev of evs){
    if(UI.skipTurn) break;
    if(ev.t === 'groupStart'){ if(grp){ grp.depth++; grp.items.push(ev); } else grp = {start: ev, items: [], depth: 0}; continue; }
    if(ev.t === 'groupEnd'){ if(!grp) continue; if(grp.depth > 0){ grp.depth--; continue; } const gr = grp; grp = null; await showGroup(gr, UI.game); continue; }
    if(grp){ grp.items.push(ev); continue; }
    if(!MINOR.has(ev.t)) await spotlight(ev);
  }
  UI.skipTurn = keep;
}

/* ---------- Spielfeld zeichnen ---------- */
function snapBoard(){
  const m = new Map();
  for(const el of document.querySelectorAll('#app .slot[data-t]')){
    const r = el.getBoundingClientRect(); if(!r.width) continue;
    const card = el.querySelector('.card');
    m.set(el.dataset.t, {r, html: el.outerHTML, ex: el.classList.contains('ex'), tf: card ? getComputedStyle(card).transform : 'none'});
  }
  return m;
}
const ANIM_MS = 420;
function animateBoard(prev){
  if(!prev || !prev.size && !document.querySelector('#app .slot[data-t]')) return;
  const g = UI.game;
  const seen = new Set();
  const pillRect = sel => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect() : null; };
  for(const el of document.querySelectorAll('#app .slot[data-t]')){
    const id = el.dataset.t; seen.add(id);
    const r = el.getBoundingClientRect(); if(!r.width) continue;
    const old = prev.get(id);
    let from = null;
    if(old) from = old.r;
    else {
      // neu im DOM: aus der Hand des Gegners bzw. aus dem eigenen Deck
      const f = g.find(+id); const owner = f ? f.inst.owner : ME;
      from = owner === OP ? pillRect('[data-z=op-hand]') : (f && f.zone === 'hand' ? pillRect('[data-z=me-deck]') : pillRect('.hand'));
      if(from && owner !== OP && f && f.zone !== 'hand') from = null;
    }
    if(!from) continue;
    const dx = (from.left + from.width / 2) - (r.left + r.width / 2), dy = (from.top + from.height / 2) - (r.top + r.height / 2);
    if(Math.abs(dx) + Math.abs(dy) > 4){
      const sc = old ? 1 : 0.5;
      el.animate([{transform: `translate(${dx}px,${dy}px) scale(${sc})`, opacity: old ? 1 : 0.2, zIndex: 20}, {transform: 'none', opacity: 1, zIndex: 20}], {duration: ANIM_MS, easing: 'cubic-bezier(.2,.8,.2,1)'});
    }
    // Erschöpfen / Bereitmachen sichtbar drehen
    const card = el.querySelector('.card');
    if(old && card && old.ex !== el.classList.contains('ex')){
      const now = getComputedStyle(card).transform;
      card.animate([{transform: old.tf}, {transform: now}], {duration: 320, easing: 'ease-out'});
    }
  }
  // Verschwundene Karten: Geist fliegt zum Ziel (Ablage, Hand, Deck)
  for(const [id, old] of prev){
    if(seen.has(id)) continue;
    const f = g.find(+id);
    let to = null;
    if(f){
      const top = f.p.id === OP;
      if(f.zone === 'discard') to = pillRect(top ? '[data-z=op-discard]' : '[data-z=me-discard]');
      else if(f.zone === 'hand') to = top ? pillRect('[data-z=op-hand]') : pillRect('.hand');
      else if(f.zone === 'deck') to = pillRect(top ? '[data-z=op-deck]' : '[data-z=me-deck]');
    }
    const ghost = document.createElement('div');
    ghost.innerHTML = old.html; const gEl = ghost.firstElementChild;
    Object.assign(gEl.style, {position: 'fixed', left: old.r.left + 'px', top: old.r.top + 'px', margin: 0, zIndex: 35, pointerEvents: 'none'});
    document.body.appendChild(gEl);
    const kf = to ? [{transform: 'none', opacity: 1}, {transform: `translate(${(to.left + to.width / 2) - (old.r.left + old.r.width / 2)}px,${(to.top + to.height / 2) - (old.r.top + old.r.height / 2)}px) scale(.25) rotate(-8deg)`, opacity: .2}]
                  : [{transform: 'none', opacity: 1}, {transform: 'scale(1.15)', opacity: 0, filter: 'blur(2px)'}];
    const an = gEl.animate(kf, {duration: ANIM_MS + 120, easing: 'cubic-bezier(.5,0,.6,1)'});
    an.onfinish = () => gEl.remove();
  }
}
function renderGame(){
  const g = UI.game; if(!g || UI.screen !== 'game') return;
  const prevSnap = snapBoard();
  const me = g.players[ME], op = g.players[OP];
  const myTurn = g.active === ME && !!UI.decide;
  const legal = myTurn ? g.legal(ME) : [];
  const canUid = new Set(legal.filter(a => a.type !== 'end').map(a => a.uid));
  const ch = UI.choice && UI.choice.req;
  const targetOpts = ch && ch.kind === 'target' ? new Set(ch.options) : (UI.mode ? new Set(UI.mode.targets) : null);
  const deco = (inst, zone) => {
    const c = [];
    if(targetOpts){ if(targetOpts.has(inst.uid)) c.push(UI.sel.includes(inst.uid) ? 'sel' : 'tgt'); else if(zone === 'play') c.push('dim'); }
    else if(myTurn && canUid.has(inst.uid) && inst.owner === ME) c.push('can');
    if(UI.mode && UI.mode.uid === inst.uid) c.push('sel');
    if(UI.hot === inst.uid && g.active === OP) c.push('hot');
    return c.join(' ');
  };
  const zone = (P, filter) => { const list = P.play.filter(filter); return list.length ? list.map(c => slotHTML(c, {play: true, cls: deco(c, 'play')})).join('') : '<span class="empty">—</span>'; };
  const isChar = c => g.isType(c, 'character');
  // Gegenstände und Orte seitlich neben den Figuren (wie am Tisch)
  const sideZone = P => { const list = P.play.filter(c => !g.isType(c, 'character')); return list.length ? `<div class="side"><span class="sidelbl">Gegenstände &amp; Orte</span><div class="sidecards">${list.map(c => slotHTML(c, {play: true, cls: deco(c, 'play')})).join('')}</div></div>` : ''; };
  const notChar = c => !g.isType(c, 'character');
  const loreBar = P => `<div class="lorebar" data-z="${P.id === OP ? 'op' : 'me'}-lorebar"><div class="bar"><i style="width:${Math.min(100, P.lore / ((UI.game && UI.game.winLore) || RULES.WIN_LORE) * 100)}%;background:var(--lore)"></i></div></div>`;
  const inkTxt = P => `💧${P.inkwell.filter(c => !c.exerted).length}/${P.inkwell.length}${P.drops ? ' 🔹' + P.drops : ''}`;
  let prompt = '';
  if(ch && ch.kind === 'target') prompt = `<div class="prompt"><span class="grow">🎯 ${esc(ch.prompt)} ${ch.max > 1 ? `(${UI.sel.length}/${ch.max})` : ''}</span>
      ${ch.max > 1 || ch.intent === 'sing' ? `<button class="btn sm pri" onclick="confirmTargets()">OK</button>` : ''}${ch.min === 0 ? `<button class="btn sm" onclick="UI.sel=[];confirmTargets()">Keins</button>` : ''}</div>`;
  else if(ch && ch.kind === 'manual') prompt = `<div class="prompt"><span class="grow">✋ Effekt von Hand ausführen (🔧 Werkzeug ist an)</span><button class="btn sm pri" onclick="manualDone()">Erledigt</button></div>`;
  else if(UI.mode) prompt = `<div class="prompt"><span class="grow">🎯 ${esc(UI.mode.prompt)}</span><button class="btn sm" onclick="UI.mode=null;renderGame()">Abbrechen</button></div>`;
  const last = [...g.log].reverse().find(e => !['groupStart', 'groupEnd'].includes(e.t)) || null;
  $('#app').innerHTML = `<div class="game">
    <div class="ptop"><span class="who">🤖 Bot</span><span class="lore" data-z="op-lore">${op.lore}◊</span>${loreBar(op)}<span class="pill" data-z="op-hand">✋${op.hand.length}</span><span class="pill">${inkTxt(op)}</span><span class="pill" data-z="op-deck">🂠${op.deck.length}</span><span class="pill" onclick="showPile(${OP})">🗑${op.discard.length}</span></div>
    <div class="field">
      ${inkRow(op, true)}
      <div class="zone row2">${zone(op, isChar)}${sideZone(op)}</div>
      <div class="mid">
        <span class="turn ${g.active === ME ? 'me' : 'op'}">${g.over ? 'Ende' : g.active === ME ? 'Dein Zug' : 'Gegner'} · ${Math.ceil(g.turn / 2) || 1}</span>
        <span class="tick" onclick="showLog()">${last ? (ICON[last.t] || '•') + ' ' + esc(evText(last)) : ''}</span>
        <button class="iconbtn" onclick="replayLast()" title="Letzten Gegnerzug noch einmal anzeigen">▶ Gegnerzug</button>
        <button class="iconbtn" onclick="showLog()" title="Protokoll">📜</button>
        <button class="iconbtn ${UI.tool ? 'on' : ''}" onclick="UI.tool=!UI.tool;renderGame()" title="Werkzeugkasten">🔧</button>
        <button class="iconbtn" onclick="gameMenu()">☰</button>
      </div>
      <div class="zone row2">${zone(me, isChar)}${sideZone(me)}</div>
      ${inkRow(me, false)}
    </div>
    ${prompt}
    <div class="pbot"><span class="who">🦊 Du</span><span class="lore" data-z="me-lore">${me.lore}◊</span>${loreBar(me)}<span class="pill">${inkTxt(me)}</span><span class="pill" data-z="me-deck">🂠${me.deck.length}</span><span class="pill" onclick="showPile(${ME})">🗑${me.discard.length}</span></div>
    <div class="hand">${me.hand.map(c => slotHTML(c, {cls: deco(c, 'hand')})).join('') || '<span class="empty sub">Keine Handkarten</span>'}</div>
    <div class="actions">
      <button class="btn undo" ${canUndo() ? '' : 'disabled'} onclick="undo()" title="Letzte eigene Aktion zurücknehmen (Strg+Z)">↶ Rückgängig</button>
      <button class="btn pri" ${myTurn && !UI.mode ? '' : 'disabled'} onclick="endTurn()">Zug beenden</button>
    </div>
  </div>
  ${UI.tool ? toolHTML() : ''}`;
  for(const el of document.querySelectorAll('#app .card[data-uid]')) el.onclick = () => onCardClick(+el.dataset.uid);
  try { animateBoard(prevSnap); } catch(e){ console.warn(e); }
  if(hoverKey && !document.querySelector('.card:hover')) hoverHide();
}
// Tintenvorrat-Reihe wie am Tisch: verdeckt, erschöpfte Tinte quer.
// Die neue Tintenkarte des Gegners bleibt bis zum Ende seines Zuges offen.
function inkRow(P, isOpp){
  const g = UI.game;
  const ready = P.inkwell.filter(c => !c.exerted).length;
  const cards = P.inkwell.map(c => {
    const open = isOpp && g.active === OP && c.inkedTurn === g.turn;
    return `<div class="slot ${c.exerted ? 'ex' : ''}" data-t="${c.uid}">${open ? cardHTML(c, {cls: 'inked'}) : '<div class="card back"></div>'}</div>`;
  }).join('');
  const top = P.discard[P.discard.length - 1];
  const pile = `<div class="pile" data-z="${isOpp ? 'op' : 'me'}-discard" onclick="event.stopPropagation();showPile(${P.id})" title="Ablage ansehen">
    <div class="pilecard">${top ? cardHTML({uid: 0, id: top.id, under: []}) : '<div class="card pempty">🗑</div>'}</div>
    <div class="pilelbl">Ablage<br><b>${P.discard.length}</b></div></div>`;
  return `<div class="zone ink ${isOpp ? 'opp' : 'me'}"><span class="inklbl">💧 ${ready}/${P.inkwell.length}${P.drops ? `<br><span title="Tintentropfen">🔹 ${P.drops} Tropfen</span>` : ''}</span>${cards || '<span class="empty">Tintenvorrat leer</span>'}${pile}</div>`;
}
function toolHTML(){
  return `<div class="tool"><b style="font-size:12px">🔧 Werkzeug</b>
    <button class="btn sm" onclick="tool('draw')">Karte ziehen</button>
    <button class="btn sm" onclick="tool('lore+')">Legende +1</button>
    <button class="btn sm" onclick="tool('lore-')">Legende −1</button>
    <button class="btn sm" onclick="tool('oppLore-')">Gegner −1 ◊</button>
    <div class="sub" style="font-size:11px;max-width:120px">Tippe eine Karte für Schaden, Verbannen usw.</div></div>`;
}
async function tool(op, uid, n){ await UI.game.manualEdit(ME, op, uid, n); closeOverlay(); renderGame(); }

/* ---------- Klicks ---------- */
function onCardClick(uid){
  const g = UI.game, f = g.find(uid); if(!f) return;
  const inst = f.inst;
  const ch = UI.choice && UI.choice.req;
  if(ch && ch.kind === 'target' && ch.options.includes(uid)){
    const i = UI.sel.indexOf(uid);
    if(i >= 0) UI.sel.splice(i, 1); else { if(UI.sel.length >= ch.max) UI.sel.shift(); UI.sel.push(uid); }
    if(ch.max === 1 && ch.intent !== 'sing') return confirmTargets();
    return renderGame();
  }
  if(UI.mode && UI.mode.targets.includes(uid)){ const m = UI.mode; UI.mode = null; return m.done(uid); }
  if(UI.tool && (f.zone === 'play' || f.zone === 'hand')) return toolMenu(inst, f.zone);
  if(UI.decide && inst.owner === ME && (f.zone === 'hand' || f.zone === 'play')) return actionMenu(inst);
  showDetail(inst);
}
function confirmTargets(){
  const ch = UI.choice; if(!ch) return;
  const r = ch.req;
  if(UI.sel.length < r.min){ toast('Bitte ' + r.min + ' wählen.'); return; }
  UI.choice = null; const sel = UI.sel.slice(); UI.sel = []; ch.res(sel);
}
function manualDone(){ const ch = UI.choice; if(!ch) return; UI.choice = null; UI.tool = false; ch.res(true); renderGame(); }
function decideWith(a){ const r = UI.decide; if(!r) return; UI.decide = null; UI.mode = null; closeOverlay(); r(a); }
function canUndo(){ const g = UI.game; return !!(g && UI.decide && g.active === ME && !g.noUndo && UI.undo && UI.undo.length >= 2 && !UI.choice); }
function undo(){
  if(!canUndo()){ toast(UI.undo && UI.undo.length >= 2 ? 'Nicht möglich: Es wurden neue Karten gezogen oder aufgedeckt.' : 'Nichts zum Rückgängigmachen.'); return; }
  const g = UI.game;
  UI.undo.pop();
  g.restore(UI.undo[UI.undo.length - 1]);
  UI.mode = null; UI.sel = []; closeOverlay();
  renderGame();
  toast('↶ Rückgängig gemacht', 1200);
}
function endTurn(){
  const g = UI.game;
  const left = g.legal(ME).filter(a => a.type === 'quest');
  if(left.length && !UI.confirmEnd){ UI.confirmEnd = true; toast(left.length + ' Figur(en) könnten noch erkunden. Nochmal tippen zum Beenden.', 2500); setTimeout(() => UI.confirmEnd = false, 2600); return; }
  UI.confirmEnd = false;
  decideWith({type: 'end'});
}

function actionMenu(inst){
  const g = UI.game, d = D(inst);
  const L = g.legal(ME).filter(a => a.uid === inst.uid);
  const btn = (label, fn) => ({label, fn});
  const items = [];
  const once = t => L.find(a => a.type === t);
  if(once('play')) items.push(btn(`🃏 Ausspielen (${once('play').cost} Tinte${g.players[ME].drops ? ', Tropfen zählen mit' : ''})`, () => decideWith(once('play'))));
  const sh = L.filter(a => a.type === 'shift');
  if(sh.length) items.push(btn(`🔁 Gestaltwandel (${sh[0].cost} Tinte)`, () => sh.length === 1 ? decideWith(sh[0]) : pickMode('Auf welche Figur?', sh.map(a => a.onto), u => decideWith(sh.find(a => a.onto === u)), inst)));
  const sg = L.filter(a => a.type === 'sing');
  if(sg.length) items.push(btn('🎵 Singen (ohne Tinte)', () => sg.length === 1 ? decideWith(sg[0]) : pickMode('Wer singt?', sg.map(a => a.singers[0]), u => decideWith(sg.find(a => a.singers[0] === u)), inst)));
  if(once('singTogether')) items.push(btn('🎶 Gemeinsam singen', () => decideWith(once('singTogether'))));
  if(once('ink')) items.push(btn('💧 In den Tintenvorrat legen', () => decideWith(once('ink'))));
  if(once('quest')) items.push(btn(`◊ Erkunden (+${g.loreOf(inst)} Legende)`, () => decideWith(once('quest'))));
  const chs = L.filter(a => a.type === 'challenge');
  if(chs.length) items.push(btn('⚔ Herausfordern …', () => pickMode('Wen herausfordern?', chs.map(a => a.target), u => decideWith(chs.find(a => a.target === u)), inst, true)));
  const mv = L.filter(a => a.type === 'move');
  if(mv.length) items.push(btn('📍 Zu Ort bewegen …', () => pickMode('Zu welchem Ort?', mv.map(a => a.loc), u => decideWith(mv.find(a => a.loc === u)), inst)));
  for(const a of L.filter(a => a.type === 'activate')){ const ab = g.abilitiesOf(inst)[a.idx]; items.push(btn(`⚙ ${ab.name || 'Fähigkeit'}${a.cost ? ' (' + a.cost + ' Tinte)' : ''}${ab.ok ? '' : ' ✋'}`, () => decideWith(a))); }
  if(once('boost')) items.push(btn(`▤ Boost (${once('boost').cost} Tinte)`, () => decideWith(once('boost'))));
  if(!items.length) return showDetail(inst);
  openOverlay(`<div class="sheet"><div class="row" style="align-items:flex-start"><div style="--cw:76px;--ch:106px;position:relative;width:76px;height:106px;flex:none">${cardHTML(inst, {play: g.zoneOf(inst) === 'play'})}</div>
    <div class="grow"><h3>${esc(nm(inst))}</h3><div class="sub" style="white-space:pre-wrap">${esc(txtOf(d))}</div></div></div>
    <div class="acts">${items.map((it, i) => `<button class="btn" data-i="${i}">${esc(it.label)}</button>`).join('')}
    <button class="btn ghost" data-d="1">ℹ️ Details</button><button class="btn ghost" onclick="closeOverlay()">Abbrechen</button></div></div>`);
  for(const b of document.querySelectorAll('#overlay [data-i]')) b.onclick = () => { closeOverlay(); items[+b.dataset.i].fn(); };
  $('#overlay [data-d]').onclick = () => showDetail(inst);
}
function pickMode(prompt, targets, done, inst, preview){
  UI.mode = {prompt, targets, done, uid: inst.uid};
  renderGame();
  if(preview) toast('Tipp auf ein leuchtendes Ziel.', 1600);
}
function toolMenu(inst, zone){
  const u = inst.uid;
  openOverlay(`<div class="sheet"><h3>🔧 ${esc(nm(inst))}</h3><div class="acts">
    ${zone === 'play' ? `<div class="row"><button class="btn grow" onclick="tool('damage+',${u})">Schaden +1</button><button class="btn grow" onclick="tool('damage-',${u})">Schaden −1</button></div>
    <div class="row"><button class="btn grow" onclick="tool('exert',${u})">Erschöpfen</button><button class="btn grow" onclick="tool('ready',${u})">Bereitmachen</button></div>
    <button class="btn" onclick="tool('banish',${u})">☠ Verbannen</button>
    <button class="btn" onclick="tool('toHand',${u})">✋ Auf die Hand</button>` : `<button class="btn" onclick="tool('discardCard',${u})">🗑 Abwerfen</button>`}
    <button class="btn ghost" onclick="closeOverlay()">Schließen</button></div></div>`);
}

/* ---------- Details, Stapel, Protokoll ---------- */
function showDetail(inst){
  const g = UI.game, d = D(inst), inPlay = g && g.zoneOf(inst) === 'play';
  const img = imgOf(d, true);
  const kws = Object.entries(d.kw).map(([k, v]) => RULES.kwDe(k, typeof v === 'number' ? v : (k === 'shift' && v.cost != null ? v.cost : undefined)));
  let state = '';
  if(inPlay && d.type !== 'Action'){
    state = `<div class="kwl">${d.type === 'Character' ? `<span class="pill">⚔ ${g.str(inst)}</span><span class="pill">🛡 ${g.wp(inst)}</span><span class="pill">◊ ${g.loreOf(inst)}</span>` : ''}${inst.damage ? `<span class="pill" style="background:var(--bad)">Schaden ${inst.damage}</span>` : ''}${inst.exerted ? '<span class="pill">erschöpft</span>' : ''}${!inst.dry && d.type === 'Character' ? '<span class="pill">frisch ausgespielt</span>' : ''}</div>`;
  }
  openOverlay(`<div class="sheet"><div class="detail">${img ? `<img src="${esc(img)}" onerror="this.remove()">` : ''}
    <div class="txt"><h3>${esc(nm(inst))}</h3><div class="sub">${esc(d.type)} · ${d.cost} Tinte${d.ink ? ' · tintenfähig' : ''} · ${esc((d.subRaw || []).join(' · '))}</div>
    ${state}${kws.length ? `<div class="kwl">${kws.map(k => `<span class="pill">${esc(k)}</span>`).join('')}</div>` : ''}
    <p>${esc(txtOf(d))}</p>
    ${d.auto ? '' : `<div class="warn">✋ Nicht vollständig automatisiert:<br>${esc(d.manual.join(' · '))}</div>`}</div></div>
    <div class="acts"><button class="btn" onclick="closeOverlay()">Schließen</button></div></div>`);
}
function showPile(p){
  const g = UI.game; if(!g) return;
  const P = g.players[p];
  const list = P.discard.slice().reverse();
  const cnt = {}; for(const c of P.discard){ const t = D(c).type; cnt[t] = (cnt[t] || 0) + 1; }
  const tn = {Character: 'Figuren', Action: 'Aktionen', Item: 'Gegenstände', Location: 'Orte'};
  openOverlay(`<div class="sheet wide"><div class="row"><h3 class="grow">🗑 Ablage ${p === ME ? '– deine' : '– Gegner'} (${P.discard.length})</h3><button class="btn sm" onclick="closeOverlay()">Schließen</button></div>
    <div class="sub">${Object.entries(cnt).map(([t, n]) => n + ' ' + (tn[t] || t)).join(' · ') || 'leer'} · neueste zuerst · Karte antippen für Details</div>
    <div class="cardgrid pilegrid">${list.map(c => `<div class="slot">${cardHTML(c)}</div>`).join('') || '<span class="sub">Noch keine Karten in der Ablage.</span>'}</div></div>`);
  for(const el of document.querySelectorAll('#overlay .pilegrid .card')) el.onclick = () => { const c = P.discard.find(x => x.uid === +el.dataset.uid); if(c) showDetail(c); };
}
function showLog(){
  const g = UI.game;
  let html = '', t = -1;
  for(const ev of g.log.slice().reverse()){
    if((['draw'].includes(ev.t) && ev.p === OP) || ev.t === 'groupStart' || ev.t === 'groupEnd') continue;
    if(ev.turn !== t){ t = ev.turn; html += `<div class="t">Zug ${Math.ceil(t / 2) || 0} · ${t % 2 === (g.first === ME ? 1 : 0) ? 'du' : 'Gegner'}</div>`; }
    html += `<div class="e ${ev.p === ME ? 'me' : ev.p === OP ? 'op' : ''}" ${ev.id ? `data-id="${ev.id}"` : ''}><span class="ic">${ICON[ev.t] || '•'}</span><span>${esc(evText(ev))}</span></div>`;
  }
  openOverlay(`<div class="sheet"><div class="row"><h3 class="grow">📜 Spielprotokoll</h3><button class="btn sm" onclick="closeOverlay();replayLast()">▶ Letzten Gegnerzug zeigen</button></div><div class="log">${html}</div>
    <div class="acts"><button class="btn" onclick="closeOverlay()">Schließen</button></div></div>`);
  for(const e of document.querySelectorAll('#overlay .e[data-id]')) e.onclick = () => showDetail({id: +e.dataset.id || e.dataset.id, uid: 0, under: []});
}
function gameMenu(){
  openOverlay(`<div class="sheet"><h3>Menü</h3><div class="acts">
    <div class="sub">Tempo der Gegnerzüge</div>
    <div class="seg">${Object.keys(SPEEDS).map(s => `<button class="${SET.speed === s ? 'on' : ''}" onclick="SET.speed='${s}';saveSet();gameMenu()">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
    <div class="toggle"><b>Schritt-für-Schritt</b><button class="sw ${SET.step ? 'on' : ''}" onclick="SET.step=!SET.step;saveSet();gameMenu()"></button></div>
    <button class="btn" onclick="closeOverlay();UI.game && UI.game.format === 'packrush' ? startPackRush() : startGame()">🔄 Neues Spiel</button>
    <button class="btn danger" onclick="closeOverlay();quitGame()">Aufgeben &amp; zum Menü</button>
    <button class="btn ghost" onclick="closeOverlay()">Weiter spielen</button></div></div>`);
}
function quitGame(){ const g = UI.game; if(g){ g.over = true; g.winner = OP; g.overReason = 'Aufgegeben'; } UI.game = null; if(UI.decide){ const r = UI.decide; UI.decide = null; r({type: 'end', force: true}); } if(UI.choice){ const c = UI.choice; UI.choice = null; c.res([]); } go('home'); }
function showGameOver(ev){
  openOverlay(`<div class="sheet center"><h3 style="font-size:24px">${ev.winner === ME ? '🏆 Gewonnen!' : '🦊 Der Bot gewinnt'}</h3><p class="sub">${esc(ev.reason || '')}</p>
    <div class="acts">${UI.game && UI.game.format === 'packrush' ? `<button class="btn pri" onclick="closeOverlay();startPackRush()">📦 Neue Booster öffnen</button><button class="btn" onclick="showPacks()">🔍 Geöffnete Booster ansehen</button>` : `<button class="btn pri" onclick="closeOverlay();startGame()">Nochmal</button>`}<button class="btn" onclick="closeOverlay();showLog()">📜 Protokoll ansehen</button><button class="btn ghost" onclick="closeOverlay();UI.game=null;go('home')">Menü</button></div></div>`, true);
}

/* ---------- Auswahl-Dialoge (Mulligan, Karten, Ja/Nein) ---------- */
function showChoice(){
  const ch = UI.choice; if(!ch) return;
  const r = ch.req, g = UI.game;
  if(r.kind === 'yesno'){
    openOverlay(`<div class="sheet center"><h3>${esc(r.prompt)}</h3><div class="acts"><button class="btn pri" id="yes">Ja</button><button class="btn" id="no">Nein</button></div></div>`, true);
    $('#yes').onclick = () => { closeOverlay(); UI.choice = null; ch.res(true); };
    $('#no').onclick = () => { closeOverlay(); UI.choice = null; ch.res(false); };
    return;
  }
  if(r.kind === 'option'){
    openOverlay(`<div class="sheet center"><h3>${esc(r.prompt)}</h3><div class="acts">${r.options.map((o, i) => `<button class="btn" data-o="${i}">${esc(o)}</button>`).join('')}</div></div>`, true);
    for(const b of document.querySelectorAll('#overlay [data-o]')) b.onclick = () => { closeOverlay(); UI.choice = null; ch.res(+b.dataset.o); };
    return;
  }
  if(r.kind === 'mulligan'){
    const sel = new Set();
    const draw = () => {
      openOverlay(`<div class="sheet"><h3>Starthand</h3><div class="sub">${g.first === ME ? 'Du beginnst.' : 'Der Bot beginnt.'} Tippe Karten an, die du austauschen willst.</div>
        <div class="cardgrid">${r.cards.map(c => `<div class="slot">${cardHTML(c, {cls: sel.has(c.uid) ? 'sel' : ''})}</div>`).join('')}</div>
        <div class="acts"><button class="btn pri" id="mk">${sel.size ? sel.size + ' Karte(n) austauschen' : 'Hand behalten'}</button></div></div>`, true);
      for(const el of document.querySelectorAll('#overlay .card')) el.onclick = () => { const u = +el.dataset.uid; sel.has(u) ? sel.delete(u) : sel.add(u); draw(); };
      $('#mk').onclick = () => { closeOverlay(); UI.choice = null; ch.res([...sel]); };
    };
    return draw();
  }
  if(r.kind === 'cards' && r.intent === 'scry'){
    const top = new Set(r.cards);
    const draw = () => {
      openOverlay(`<div class="sheet"><h3>${esc(r.prompt)}</h3>
        <div class="cardgrid">${r.cards.map((u, i) => `<div class="slot" style="display:flex;flex-direction:column;gap:6px;align-items:center">${cardHTML({uid: u, id: r.ids[i], under: []})}
          <div class="row"><button class="btn sm ${top.has(u) ? 'pri' : ''}" data-t="${u}">⬆ Oben</button><button class="btn sm ${top.has(u) ? '' : 'pri'}" data-b="${u}">⬇ Unten</button></div></div>`).join('')}</div>
        <div class="acts"><button class="btn pri" id="mk">Fertig</button></div></div>`, true);
      for(const b of document.querySelectorAll('#overlay [data-t]')) b.onclick = () => { top.add(+b.dataset.t); if(r.cards.length === 1) return finish(); draw(); };
      for(const b of document.querySelectorAll('#overlay [data-b]')) b.onclick = () => { top.delete(+b.dataset.b); if(r.cards.length === 1) return finish(); draw(); };
      $('#mk').onclick = finish;
    };
    const finish = () => { closeOverlay(); UI.choice = null; ch.res(r.cards.filter(u => top.has(u))); };
    return draw();
  }
  if(r.kind === 'cards'){
    const sel = new Set();
    const draw = () => {
      openOverlay(`<div class="sheet"><h3>${esc(r.prompt)}</h3>
        <div class="cardgrid">${r.cards.map((u, i) => `<div class="slot">${cardHTML({uid: u, id: r.ids[i], under: []}, {cls: sel.has(u) ? 'sel' : ''})}</div>`).join('')}</div>
        <div class="acts"><button class="btn pri" id="mk" ${sel.size >= r.min ? '' : 'disabled'}>OK</button>${r.min === 0 ? '<button class="btn" id="none">Keine</button>' : ''}</div></div>`, true);
      for(const el of document.querySelectorAll('#overlay .card')) el.onclick = e => {
        const u = +el.dataset.uid;
        if(e.detail === 2 || e.altKey) return;
        if(sel.has(u)) sel.delete(u); else { if(sel.size >= r.max) sel.clear(); sel.add(u); }
        draw();
      };
      $('#mk').onclick = () => { closeOverlay(); UI.choice = null; ch.res([...sel]); };
      if($('#none')) $('#none').onclick = () => { closeOverlay(); UI.choice = null; ch.res([]); };
    };
    return draw();
  }
}
// Mensch muss bei 'manual' selbst auflösen
const _humanChoose = Human.choose;
Human.choose = function(req, g){
  if(req.kind === 'manual'){
    const f = req.src ? g.find(req.src) : null;
    const d = req.srcId != null ? D(req.srcId) : (f ? D(f.inst) : null);
    UI.tool = true;
    setTimeout(() => openOverlay(`<div class="sheet"><h3>✋ Effekt von Hand ausführen</h3>
      ${d ? `<div class="sub">${esc(nm(d))}</div><p style="white-space:pre-wrap">${esc(txtOf(d))}</p>` : ''}
      <div class="warn">Erkannt wurde: „${esc(req.text)}“. Setze den Effekt mit dem 🔧 Werkzeug um (Karten antippen für Schaden, Verbannen usw.) und tippe dann auf „Erledigt“.</div>
      <div class="acts"><button class="btn pri" onclick="closeOverlay()">Verstanden</button></div></div>`), 30);
  }
  return _humanChoose.call(this, req, g);
};

/* ---------- Hover-Vorschau (Maus) ---------- */
let hoverEl = null, hoverKey = null;
function hoverShow(cardEl, x){
  const id = cardEl.dataset.id; if(!id) return;
  const uid = +cardEl.dataset.uid || 0;
  const key = id + ':' + uid;
  const g = UI.game;
  let inst = {uid: 0, id: +id || id, under: []}, play = false;
  if(uid && g){ const f = g.find(uid); if(f){ inst = f.inst; play = f.zone === 'play'; } }
  const d = D(inst); if(!d) return;
  if(!hoverEl){ hoverEl = document.createElement('div'); hoverEl.id = 'hover'; document.body.appendChild(hoverEl); }
  if(hoverKey !== key){
    hoverKey = key;
    const big = imgOf(d, true);
    let extra = '';
    if(play && d.type === 'Character') extra = `<div class="kwl"><span class="pill">⚔ ${g.str(inst)}</span><span class="pill">🛡 ${g.wp(inst)}</span><span class="pill">◊ ${g.loreOf(inst)}</span>${inst.damage ? `<span class="pill" style="background:var(--bad)">Schaden ${inst.damage}</span>` : ''}</div>`;
    hoverEl.classList.toggle('land', d.type === 'Location');
    hoverEl.innerHTML = `<div class="hv-card">${big ? `<img src="${esc(big)}" onerror="this.replaceWith(document.createRange().createContextualFragment(this.dataset.fb))" data-fb="${esc(cardHTML(inst, {play}))}">` : cardHTML(inst, {play})}</div>
      <div class="hv-txt"><b>${esc(nm(inst))}</b>${extra}${big ? '' : `<div style="white-space:pre-wrap">${esc(txtOf(d))}</div>`}${d.auto ? '' : '<div class="sub">✋ teilweise von Hand</div>'}</div>`;
  }
  // auf die Seite gegenüber dem Cursor
  hoverEl.classList.toggle('left', x > window.innerWidth / 2);
  hoverEl.classList.toggle('right', x <= window.innerWidth / 2);
  hoverEl.style.display = 'flex';
}
function hoverHide(){ if(hoverEl){ hoverEl.style.display = 'none'; } hoverKey = null; }
// nur echte Maus (nicht Touch): pointerType === 'mouse'
document.addEventListener('pointerover', e => { if(e.pointerType !== 'mouse') return; const c = e.target.closest && e.target.closest('.card[data-id]'); if(c && !c.closest('#hover') && !c.closest('#spot .big')) hoverShow(c, e.clientX); });
document.addEventListener('pointerout', e => { if(e.pointerType !== 'mouse') return; const c = e.target.closest && e.target.closest('.card[data-id]'); if(c && !(e.relatedTarget && c.contains(e.relatedTarget))) hoverHide(); });
document.addEventListener('pointerdown', hoverHide);

/* ---------- Overlay ---------- */
function openOverlay(html, center){
  const o = $('#overlay'); o.innerHTML = html; o.className = center ? 'mid' : '';
  o.onclick = e => { if(e.target === o && !UI.choice) closeOverlay(); };
  bindOverlayCards();
}
function bindOverlayCards(){
  for(const el of document.querySelectorAll('#overlay .cardgrid .card')) if(!el.onclick) el.onclick = () => showDetail({id: +el.dataset.id || el.dataset.id, uid: 0, under: []});
}
function closeOverlay(){ const o = $('#overlay'); o.className = 'hidden'; o.innerHTML = ''; }

/* ---------- Start ---------- */
async function boot(force){
  UI.error = ''; UI.loaded = false; render();
  try {
    await CARDS.load(m => { UI.loadMsg = m; if(UI.screen === 'home') render(); }, !!force);
    await TOPDECKS.load();
    UI.loaded = true;
  } catch(e){
    UI.error = 'Kartendaten konnten nicht geladen werden (' + e.message + '). Prüfe die Internetverbindung.';
  }
  render();
}
document.addEventListener('keydown', e => {
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && UI.screen === 'game'){ e.preventDefault(); undo(); return; } if((e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') && spotNext){ e.preventDefault(); UI.paused = false; spotNext(); } });
window.addEventListener('load', () => boot(false));
// Android-Zurück-Taste: erst Dialoge schließen, dann Bildschirm zurück
window.onBack = function(){
  if(!$('#overlay').classList.contains('hidden') && !UI.choice){ closeOverlay(); return true; }
  if(UI.mode){ UI.mode = null; renderGame(); return true; }
  if(UI.screen === 'game'){ gameMenu(); return true; }
  if(UI.screen !== 'home'){ go(UI.screen === 'deck' ? 'decks' : 'home'); return true; }
  return false;
};
