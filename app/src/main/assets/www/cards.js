'use strict';
/* =========================================================
   Foxyduel – Kartendaten, Speicher, Decks
   Kartendaten kommen zur Laufzeit von LorcanaJSON (bzw. der
   täglich vorbereiteten Kopie auf GitHub Pages). Im Repo selbst
   liegen keine Karten.
   ========================================================= */
(function(G){

const LJ = 'https://lorcanajson.org/files/current/';
const PAGES = 'https://hubbinghubberhubsterlobster.github.io/foxyduel/';
const INKS = {Amber: {de: 'Bernstein', c: '#F4B223'}, Amethyst: {de: 'Amethyst', c: '#8E5BB5'}, Emerald: {de: 'Smaragd', c: '#2E9E52'},
  Ruby: {de: 'Rubin', c: '#D7263D'}, Sapphire: {de: 'Saphir', c: '#1C8FD6'}, Steel: {de: 'Stahl', c: '#9AA5B1'}};

/* ---------- LorcanaJSON → kompaktes Format ---------- */
function compact(c, d){
  const im = c.images || {}, dim = (d && d.images) || {};
  return {
    id: c.id, s: String(c.setCode ?? ''), n: c.number, name: c.name || '', ver: c.version || '',
    nameDe: (d && d.name) || '', verDe: (d && d.version) || '',
    type: c.type || '', cost: c.cost ?? 0, ink: !!c.inkwell, color: c.color || '',
    str: c.strength ?? null, wp: c.willpower ?? null, lore: c.lore ?? null, move: c.moveCost ?? null,
    sub: c.subtypes || [],
    ab: (c.abilities || []).map(a => ({type: a.type, name: a.name, effect: a.effect, costs: a.costs, costsText: a.costsText, fullText: a.fullText, keyword: a.keyword, keywordValue: a.keywordValue})),
    ef: c.effects || null, kwa: c.keywordAbilities || [],
    txt: c.fullText || '', txtDe: (d && d.fullText) || '',
    img: im.full || '', th: im.thumbnail || im.full || '', imgDe: dim.full || '', thDe: dim.thumbnail || dim.full || '',
    max: c.maxCopiesInDeck || null, r: c.rarity || ''
  };
}

/* ---------- Plausibilitätsprüfung: unsinnig erkannte Effekte lieber von Hand als falsch ---------- */
function sanityCheck(list){
  const SUBS = new Set(), NAMES = [];
  for(const d of list){ for(const s of d.sub || []) SUBS.add(s); NAMES.push(d.name.toLowerCase()); }
  const INKS = ['amber', 'amethyst', 'emerald', 'ruby', 'sapphire', 'steel'];
  const KW = ['singer', 'evasive', 'ward', 'rush', 'bodyguard', 'support', 'reckless', 'resist', 'challenger', 'shift', 'vanish', 'alert', 'boost'];
  const okDesc = desc => String(desc).toLowerCase().split(/ or |, | and /).every(a0 => {
    let a = a0.trim().replace(/^(?:a|an|another) /, '').replace(/^exerted /, '').replace(/ here$/, ''), m;
    if((m = a.match(/^(?:(.*?) )?(?:character|item|location|card) named (.+)$/))){ if(!NAMES.some(n => n.startsWith(m[2]))) return false; a = (m[1] || '').trim(); if(!a) return true; }
    if((m = a.match(/^(?:(.*?) )?character with (\w+)$/))) return KW.includes(m[2]) && (!m[1] || SUBS.has(m[1]));
    if(['character', 'item', 'location', 'action'].includes(a)) return true;
    a = a.replace(/ (?:character|item|location)$/, '');
    return SUBS.has(a) || SUBS.has(a.replace(/s$/, '')) || INKS.includes(a) || NAMES.includes(a);
  });
  const bad = v => { if(Array.isArray(v)) return v.some(bad); if(!v || typeof v !== 'object') return false;
    for(const [k, x] of Object.entries(v)){
      if(['subtype', 'lackSub', 'moveFree', 'haveNamed'].includes(k) && typeof x === 'string' && x !== 'that' && !okDesc(x)) return true;
      if(typeof x === 'number' && !isFinite(x)) return true;
      if(x && typeof x === 'object' && bad(x)) return true;
    } return false; };
  for(const d of list){
    let changed = false;
    for(const a of d.abil || []) if(a.ok && bad(Object.assign({}, a, {name: null, text: null}))){ a.ok = false; changed = true; d.manual.push(a.name || a.text); if(a.steps) a.steps = [{op: 'manual', text: G.ABIL.clean(a.text)}]; }
    if(d.action && d.action.ok && bad(d.action.steps)){ d.action.ok = false; changed = true; d.manual.push('Aktion'); d.action.steps = [{op: 'manual', text: G.ABIL.clean(d.action.text || d.txt)}]; }
    if(changed) d.auto = false;
  }
}

/* ---------- kompakt → Spieldefinition ---------- */
function compile(k){
  const a = G.ABIL.compileAbilities({type: k.type, abilities: k.ab, effects: k.ef, keywordAbilities: k.kwa, fullText: k.txt});
  return Object.assign({}, k, {
    full: k.name + (k.ver ? ' – ' + k.ver : ''),
    fullDe: (k.nameDe || k.name) + ((k.verDe || k.ver) ? ' – ' + (k.verDe || k.ver) : ''),
    subRaw: k.sub, sub: (k.sub || []).map(s => s.toLowerCase()),
    quest: /^Q/.test(String(k.s || '')),
    kw: a.kw, abil: a.abil, action: a.action, auto: a.auto, manual: a.manual
  });
}

/* ---------- Booster (Pack Rush) ---------- */
// Ein Booster: 6 Common, 3 Uncommon, 2 Rare-Plätze (Rare/Super Rare/Legendary), 1 Foil-Platz (beliebige Seltenheit)
const PACKS = {
  sets(){
    const by = {};
    for(const d of CARDS.list) if(!d.quest && /^\d+$/.test(d.s)) by[d.s] = (by[d.s] || 0) + 1;
    return Object.keys(by).filter(k => by[k] >= 100).sort((a, b) => a - b).map(k => ({code: k, name: (CARDS.sets[k] && (CARDS.sets[k].name || CARDS.sets[k].nameEn)) || 'Set ' + k}));
  },
  open(set, rnd = Math.random){
    const seen = new Set();
    const pool = CARDS.list.filter(d => String(d.s) === String(set) && !d.quest && !seen.has(d.full) && seen.add(d.full));
    const R = d => (d.r || '').toLowerCase();
    const hasR = pool.some(d => R(d));
    const of = rs => { const l = pool.filter(d => rs.includes(R(d))); return l.length ? l : pool; };
    const pick = l => l[Math.floor(rnd() * l.length)];
    const weighted = ws => { let x = rnd() * ws.reduce((a, w) => a + w[1], 0); for(const [rs, w] of ws){ x -= w; if(x <= 0) return pick(of(rs)); } return pick(pool); };
    if(!hasR){ // ältere Kartendaten ohne Seltenheit: grob nach Kosten mischen
      return Array.from({length: 12}, () => pick(pool).id);
    }
    const out = [];
    for(let i = 0; i < 6; i++) out.push(pick(of(['common'])));
    for(let i = 0; i < 3; i++) out.push(pick(of(['uncommon'])));
    for(let i = 0; i < 2; i++) out.push(weighted([[['rare'], 70], [['super rare', 'super_rare'], 22], [['legendary'], 8]]));
    out.push(weighted([[['common'], 52], [['uncommon'], 26], [['rare'], 12], [['super rare', 'super_rare'], 6], [['legendary'], 3], [['enchanted', 'epic', 'iconic'], 1]]));
    return out.map(d => d.id);
  }
};

/* ---------- IndexedDB (große Kartendaten) ---------- */
const DB = {
  open(){ return new Promise((res, rej) => { if(typeof indexedDB === 'undefined') return rej(new Error('kein IndexedDB')); const r = indexedDB.open('foxyduel', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async get(k){ try { const db = await this.open(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); } catch(e){ return null; } },
  async set(k, v){ try { const db = await this.open(); return await new Promise(res => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(true); tx.onerror = () => res(false); }); } catch(e){ return false; } }
};

async function getJSON(url){
  const r = await fetch(url, {cache: 'no-store'});
  if(!r.ok) throw new Error(r.status + ' ' + url);
  return r.json();
}
function nativeUrl(u){ return (G.Native && G.Native.isNative && G.Native.isNative()) ? '/net?u=' + encodeURIComponent(u) : u; }

async function loadRawFromLJ(progress){
  progress('Lade englische Kartendaten …');
  const en = await getJSON(nativeUrl(LJ + 'en/allCards.json'));
  let de = null;
  try { progress('Lade deutsche Kartendaten …'); de = await getJSON(nativeUrl(LJ + 'de/allCards.json')); } catch(e){}
  const dm = new Map(); if(de) for(const c of de.cards || []) dm.set(c.id, c);
  return {cards: (en.cards || []).map(c => compact(c, dm.get(c.id))), sets: en.sets || {}, date: (en.metadata && en.metadata.generatedOn) || new Date().toISOString()};
}

const CARDS = {
  defs: new Map(), list: [], byName: new Map(), sets: {}, date: null,
  apply(data){
    this.sets = data.sets || {};
    this.date = data.date;
    this.list = data.cards.map(compile);
    sanityCheck(this.list);
    this.defs = new Map(this.list.map(d => [d.id, d]));
    this.defs.set(-999, {id: -999, name: 'Marketing-Karte', ver: '', full: 'Marketing-Karte', fullDe: 'Marketing-Karte', nameDe: 'Marketing-Karte', type: 'Item', cost: 0, ink: true, color: '', sub: [], abil: [], kw: {}, manual: [], auto: true, txt: '', txtDe: '', marketing: true});
    this.byName = new Map();
    for(const d of this.list){
      for(const key of [norm(d.name + ' ' + d.ver), norm((d.nameDe || d.name) + ' ' + (d.verDe || d.ver))]){
        const prev = this.byName.get(key);
        // bevorzugt die niedrigste ID (Standarddruck)
        if(!prev || d.id < prev.id) this.byName.set(key, d);
      }
    }
  },
  async load(progress = () => {}, force = false){
    if(!force){
      const cached = await DB.get('cards');
      if(cached && cached.cards && cached.cards.length && cached.cards[0].r !== undefined && Date.now() - (cached.fetched || 0) < 7 * 864e5){ this.apply(cached); progress(''); return 'cache'; }
    }
    const tries = [
      async () => { progress('Lade Kartendaten …'); return getJSON('data/cards.json'); },
      async () => { progress('Lade Kartendaten (GitHub) …'); return getJSON(nativeUrl(PAGES + 'data/cards.json')); },
      async () => loadRawFromLJ(progress)
    ];
    let lastErr;
    for(const t of tries){
      try {
        const data = await t();
        if(data && data.cards && data.cards.length){ data.fetched = Date.now(); this.apply(data); await DB.set('cards', data); progress(''); return 'net'; }
      } catch(e){ lastErr = e; }
    }
    const cached = await DB.get('cards');
    if(cached && cached.cards){ this.apply(cached); return 'cache-alt'; }
    throw lastErr || new Error('Keine Kartendaten');
  },
  coverage(){
    const by = {};
    const seen = new Set();
    for(const d of this.list){
      const key = d.full; if(seen.has(key) || d.quest) continue; seen.add(key);
      const s = d.s || '?';
      by[s] = by[s] || {total: 0, auto: 0, missing: []};
      by[s].total++; if(d.auto) by[s].auto++; else by[s].missing.push(d);
    }
    return by;
  }
};
function norm(s){ return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

/* ---------- Decks ---------- */
const DECKS = {
  key: 'fd_decks',
  all(){ try { return JSON.parse(localStorage.getItem(this.key) || '[]'); } catch(e){ return []; } },
  save(list){ localStorage.setItem(this.key, JSON.stringify(list)); },
  add(deck){ const l = this.all(); deck.id = deck.id || ('d' + Date.now().toString(36)); const i = l.findIndex(x => x.id === deck.id); if(i >= 0) l[i] = deck; else l.push(deck); this.save(l); return deck; },
  remove(id){ this.save(this.all().filter(d => d.id !== id)); },
  get(id){ return this.all().find(d => d.id === id); },
  // Textliste wie "4 Elsa - Snow Queen" / "4x Elsa – Schneekönigin"
  parse(text){
    const cards = [], unknown = [];
    for(const line of String(text || '').split(/\r?\n/)){
      const m = line.trim().match(/^(\d+)\s*[x×]?\s+(.+?)\s*[-–—]?\s*$/i);
      if(!m) continue;
      const key = norm(m[2].replace(/\s+[-–—]\s+/, ' '));
      const d = CARDS.byName.get(key);
      if(d) cards.push([d.id, +m[1]]); else unknown.push(m[2]);
    }
    return {cards, unknown};
  },
  toText(deck){ return deck.cards.map(([id, n]) => { const d = CARDS.defs.get(id); return d ? n + ' ' + d.name + (d.ver ? ' - ' + d.ver : '') : ''; }).filter(Boolean).join('\n'); },
  ids(deck){ const out = []; for(const [id, n] of deck.cards) for(let i = 0; i < n; i++) out.push(id); return out; },
  stats(deck){
    let n = 0, ink = 0; const colors = new Set();
    for(const [id, c] of deck.cards){ const d = CARDS.defs.get(id); if(!d) continue; n += c; if(d.ink) ink += c; (d.color || '').split(/[-\/]/).filter(Boolean).forEach(x => colors.add(x.trim())); }
    return {n, ink, colors: [...colors]};
  },
  // Automatisches Deck aus zwei Farben – bevorzugt vollautomatisch umgesetzte Karten
  generate(inks, rand = Math.random){
    // nur Farben mit genug Karten verwenden
    const cnt = {};
    for(const d of CARDS.list) for(const c of (d.color || '').split(/[-\/]/).map(s => s.trim()).filter(Boolean)) cnt[c] = (cnt[c] || 0) + 1;
    const all = Object.keys(cnt).filter(c => INKS[c]).sort((a, b) => cnt[b] - cnt[a]);
    const rich = all.filter(c => cnt[c] >= 12);
    const from = rich.length >= 2 ? rich : all;
    if(!inks || inks.length < 2){ const a = from.slice().sort(() => rand() - .5); inks = [a[0], a[1] || a[0]]; }
    const seen = new Set();
    const pool = CARDS.list.filter(d => {
      if(seen.has(d.full) || d.quest) return false; seen.add(d.full);
      const cols = (d.color || '').split(/[-\/]/).map(s => s.trim()).filter(Boolean);
      return cols.length && cols.every(c => inks.includes(c)) && d.type !== 'Location' && d.cost > 0;
    });
    const score = d => {
      let v = 0;
      if(d.type === 'Character') v = ((d.lore || 0) * 2.2 + (d.str || 0) * 0.8 + (d.wp || 0) * 0.7 + Object.keys(d.kw).length * 0.8) / Math.max(1, d.cost) * 3;
      else v = 2.5 + (d.abil.length ? 0 : 0) + (d.sub.includes('song') ? 0.5 : 0);
      if(d.auto) v += 2; else v -= 3;
      if(d.ink) v += 0.6;
      return v + rand() * 1.2;
    };
    const buckets = [[1, 2, 5], [3, 3, 3], [4, 4, 3], [5, 5, 2], [6, 99, 2]];
    const picks = [];
    for(const [lo, hi, k] of buckets){
      const c = pool.filter(d => d.type === 'Character' && d.cost >= lo && d.cost <= hi).sort((a, b) => score(b) - score(a)).slice(0, k);
      picks.push(...c);
    }
    const rest = pool.filter(d => !picks.includes(d) && d.type !== 'Character').sort((a, b) => score(b) - score(a)).slice(0, 15 - picks.length);
    picks.push(...rest);
    const fill = pool.filter(d => !picks.includes(d)).sort((a, b) => score(b) - score(a));
    while(picks.length < 15 && fill.length) picks.push(fill.shift());
    const cards = picks.map(d => [d.id, 4]);
    // zu kleiner Pool: Kopien auffüllen bis 60
    let n = cards.reduce((a, c) => a + c[1], 0);
    for(let i = 0; n < 60 && cards.length && i < 500; i++){ cards[i % cards.length][1]++; n++; }
    return {name: 'Auto: ' + [...new Set(inks)].map(i => (INKS[i] || {de: i}).de).join('/'), cards, auto: true};
  }
};

// Top-Decks (Momentaufnahme beliebter Dreamborn-Decks, liegt der App bei)
const TOPDECKS = {
  date: null, source: '', decks: [],
  async load(){ try { const r = await fetch('topdecks.json', {cache: 'no-store'}); const j = await r.json(); Object.assign(this, j); } catch(e){ this.decks = []; } },
  deck(i){ const t = this.decks[i]; if(!t) return null; const r = DECKS.parse(t.list); return {name: t.name, cards: r.cards, unknown: r.unknown, top: true}; }
};
G.TOPDECKS = TOPDECKS;
G.PACKS = PACKS; G.CARDS = CARDS; G.DECKS = DECKS; G.DB = DB; G.INKS = INKS; G.compactCard = compact; G.normName = norm;
})(typeof window !== 'undefined' ? window : globalThis);
