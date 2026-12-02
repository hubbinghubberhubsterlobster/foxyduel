// Diagnose mit echten Karten: Bot-gegen-Bot-Partien, Fehler und Beispiele bezahlter Fähigkeiten ausgeben.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm';
const [, , WWW = 'app/src/main/assets/www', DATA = 'site/data/cards.json', N = '60'] = process.argv;
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(path.join(WWW, f), 'utf8'), ctx, {filename: f});
const {CARDS, DECKS, RULES, BOT} = ctx;
CARDS.apply(JSON.parse(fs.readFileSync(DATA, 'utf8')));
// Beispiele aktivierter Fähigkeiten
const raw = new Map(JSON.parse(fs.readFileSync(DATA, 'utf8')).cards.map(c => [c.id, c]));
let shown = 0, badCost = 0, actTotal = 0;
for(const d of CARDS.list){ d.abil.forEach((a, i) => { if(a.kind !== 'activated') return; actTotal++; if(!a.cost.ok) badCost++;
  if(shown < 12 && (shown < 6 || !a.ok)){ shown++; const r = raw.get(d.id).ab.filter(x => x.type === 'activated')[0]; console.log('AKT', d.full, '| roh:', JSON.stringify({costs: r && r.costs, costsText: r && r.costsText, effect: r && r.effect, fullText: r && r.fullText}), '| erkannt:', JSON.stringify(a.cost), 'ok=' + a.ok, JSON.stringify(a.steps).slice(0, 160)); } }); }
console.log(`Aktivierte Fähigkeiten: ${actTotal}, Kosten nicht erkannt: ${badCost}`);
// Partien
const errs = new Map(); let manual = 0, games = 0;
for(let i = 0; i < +N; i++){
  const decks = [DECKS.ids(DECKS.generate(null, Math.random)), DECKS.ids(DECKS.generate(null, Math.random))];
  const g = new RULES.Game({defs: CARDS.defs, decks, seed: 77 + i, ctrl: [new BOT.Bot(), new BOT.Bot()], hooks: {onEvent: e => { if(e.t === 'manual') manual++; }}});
  try { await Promise.race([g.start(), new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout/Endlosschleife')), 20000))]); games++; }
  catch(e){ const k = String(e.stack || e).split('\n').slice(0, 3).join(' | '); const last = g.log.slice(-4).map(x => x.t + (x.id ? ':' + (CARDS.defs.get(x.id) || {}).full : '')).join(' > '); errs.set(k, (errs.get(k) || []).concat([last])); }
}
console.log(`Partien ok: ${games}/${N}, manuelle Effekte: ${manual}`);
for(const [k, v] of errs) console.log('FEHLER x' + v.length + ': ' + k + '\n   zuletzt: ' + v[0]);
// Top-Decks: alle Namen erkannt?
const top = JSON.parse(fs.readFileSync(path.join(WWW, 'topdecks.json'), 'utf8'));
for(const t of top.decks){ const r = DECKS.parse(t.list); const n = r.cards.reduce((a, c) => a + c[1], 0); console.log(`TOPDECK ${n}/60 ${t.name}` + (r.unknown.length ? ' | NICHT GEFUNDEN: ' + r.unknown.join('; ') : '')); }
// Bot-Partien mit Top-Decks
let terr = 0;
for(let i = 0; i < top.decks.length; i++){
  const a = DECKS.ids({cards: DECKS.parse(top.decks[i].list).cards}), b = DECKS.ids({cards: DECKS.parse(top.decks[(i + 1) % top.decks.length].list).cards});
  const g = new RULES.Game({defs: CARDS.defs, decks: [a, b], seed: 5 + i, ctrl: [new BOT.Bot(), new BOT.Bot()], hooks: {}});
  try { await Promise.race([g.start(), new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 20000))]); } catch(e){ terr++; console.log('TOPDECK-FEHLER', top.decks[i].name, String(e.stack).split('\n').slice(0, 2).join(' | ')); }
}
console.log('Top-Deck-Partien Fehler:', terr);
// Kartentexte + Parser-Ergebnis für gezielte Karten (Fehlersuche)
for(const d of CARDS.list.filter(d => /^(Dumbo|Hades|Demona|Pepita|Luisa Madrigal|Rapunzel)$/.test(d.name) && /Flying Elephant|Ninth Wonder|Looking for a Deal|Scourge|Watchful|Pushing Through|Confident Climber|Outgoing Artist/.test(d.ver))){
  console.log('KARTE', d.full, '| TEXT:', JSON.stringify(d.txt), '\n   ABIL:', JSON.stringify(d.abil.map(a => ({k: a.kind, on: a.on, ok: a.ok, cond: a.cond, aura: a.aura, flag: a.flag, steps: a.steps}))));
}
