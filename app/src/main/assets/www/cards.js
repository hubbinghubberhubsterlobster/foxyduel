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
    max: c.maxCopiesInDeck || null
  };
}

/* ---------- kompakt → Spieldefinition ---------- */
function compile(k){
  const a = G.ABIL.compileAbilities({type: k.type, abilities: k.ab, effects: k.ef, keywordAbilities: k.kwa, fullText: k.txt});
  return Object.assign({}, k, {
    full: k.name + (k.ver ? ' – ' + k.ver : ''),
    fullDe: (k.nameDe || k.name) + ((k.verDe || k.ver) ? ' – ' + (k.verDe || k.ver) : ''),
    subRaw: k.sub, sub: (k.sub || []).map(s => s.toLowerCase()),
    quest: /^Q/.test(String(k.s || '')) || /ink drop|illumineer|the vine/i.test(k.txt || ''),
    kw: a.kw, abil: a.abil, action: a.action, auto: a.auto, manual: a.manual
  });
}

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
    this.defs = new Map(this.list.map(d => [d.id, d]));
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
      if(cached && cached.cards && cached.cards.length && Date.now() - (cached.fetched || 0) < 7 * 864e5){ this.apply(cached); progress(''); return 'cache'; }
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
G.CARDS = CARDS; G.DECKS = DECKS; G.DB = DB; G.INKS = INKS; G.compactCard = compact; G.normName = norm;
})(typeof window !== 'undefined' ? window : globalThis);
