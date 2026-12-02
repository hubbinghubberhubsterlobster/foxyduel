'use strict';
/* =========================================================
   Foxyduel – Regel-Engine
   Reiner Spielzustand + Aktionen. Kein DOM. Alle Entscheidungen
   laufen über Controller (Mensch-UI oder Bot) per Promise, jedes
   Ereignis über hooks.onEvent (UI kann darauf warten → langsame,
   nachvollziehbare Gegnerzüge).
   ========================================================= */
(function(G){

const WIN_LORE = 20;
const HAND_START = 7;
const MKT_ID = -999;

function rng(seed){
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const HARM_OPS = new Set(['damage', 'banish', 'exert', 'restrict', 'toDeck']);

class Game {
  /* opts: {defs: Map<id,def>, decks: [[id…],[id…]], names: [..], seed, ctrl: [c0,c1], hooks: {onEvent}} */
  constructor(opts){
    this.defs = opts.defs;
    // Formatoptionen (Pack Rush: 15 Legende, 5 Handkarten, 2 Start-Tinte, Ablage wird neues Deck)
    this.winLore = opts.winLore || WIN_LORE;
    this.handStart = opts.handStart || HAND_START;
    this.reshuffle = !!opts.reshuffle;
    this.startInk = opts.startInk || 0;
    this.format = opts.format || 'core';
    if(this.startInk){ this.defs = new Map(opts.defs); this.defs.set(MKT_ID, {id: MKT_ID, name: 'Marketing-Karte', ver: '', full: 'Marketing-Karte', fullDe: 'Marketing-Karte', type: 'Item', cost: 0, ink: true, color: '', sub: [], abil: [], kw: {}, manual: [], auto: true, txt: '', marketing: true}); }
    this.ctrl = opts.ctrl;
    this.hooks = opts.hooks || {};
    this.rngState = (opts.seed || Date.now()) >>> 0;
    this.rand = () => { let a = this.rngState; a = a + 0x6D2B79F5 | 0; this.rngState = a >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    this.noUndo = false;
    this.uidN = 1;
    this.turn = 0;
    this.active = 0;
    this.over = false;
    this.winner = null;
    this.mods = [];
    this.pflags = [];
    this.delayed = [];
    this.tempTrigs = [];
    this.dmgTurn = [0, 0];
    this.inChallenge = null;
    this.log = [];
    this.songsThisTurn = 0;
    this.players = [0, 1].map(i => ({
      id: i, name: (opts.names || [])[i] || ('Spieler ' + (i + 1)), lore: 0,
      deck: [], hand: [], inkwell: [], play: [], discard: [], inked: false, inkCount: 0, nextRed: [], playedChars: 0, drops: 0, onceRed: {}
    }));
    opts.decks.forEach((list, i) => {
      if(!list || !list.length) throw new Error('Deck ' + (i + 1) + ' ist leer');
      for(const id of list){ if(this.defs.has(id)) this.players[i].deck.push(this.mk(id, i)); }
      this.shuffle(this.players[i].deck);
    });
  }

  /* ---------- Grundlagen ---------- */
  mk(id, owner){ return {uid: this.uidN++, id, owner, exerted: false, damage: 0, dry: false, loc: null, under: [], boosted: 0, usedThisTurn: {}}; }
  def(x){ return this.defs.get(typeof x === 'object' ? x.id : x); }
  opp(p){ return 1 - p; }
  shuffle(a){ for(let i = a.length - 1; i > 0; i--){ const j = Math.floor(this.rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  all(){ return this.players[0].play.concat(this.players[1].play); }
  find(uid){
    for(const p of this.players) for(const z of ['play', 'hand', 'inkwell', 'discard', 'deck']){
      const c = p[z].find(x => (x.card || x).uid === uid);
      if(c) return {inst: c.card || c, zone: z, p};
    }
    return null;
  }
  zoneOf(inst){ const f = this.find(inst.uid); return f ? f.zone : null; }
  isType(inst, t){ return this.def(inst).type.toLowerCase() === t; }
  async emit(ev){
    ev.turn = this.turn;
    if(['draw', 'look', 'reveal', 'drawFail', 'turnStart', 'mulligan'].includes(ev.t) || (ev.t === 'discard' && ev.mill)) this.noUndo = true;
    this.log.push(ev);
    if(this.hooks.onEvent) await this.hooks.onEvent(ev, this);
  }
  // Klammert alles, was aus einer Handlung folgt (für die Effekt-Übersicht in der Oberfläche)
  async group(info, fn){
    await this.emit(Object.assign({t: 'groupStart'}, info));
    try { await fn(); } finally { await this.emit({t: 'groupEnd', p: info.p, kind: info.kind}); }
  }
  // eigene + von anderen Karten verliehene Fähigkeiten (z. B. Dumbo – Neuntes Weltwunder)
  abilitiesOf(inst){
    const own = this.def(inst).abil;
    const extra = [];
    for(const {src, a} of this.auras()) if(a.aura && a.aura.grant && src.uid !== inst.uid && this.auraHits(src, a, inst)) extra.push(Object.assign({}, a.aura.grant, {name: a.name || this.def(src).name, from: src.uid}));
    return extra.length ? own.concat(extra) : own;
  }
  ask(p, req){
    req.p = p;
    // Entscheidung des Gegners während meines Zuges = neue Information → kein Rückgängig mehr
    if(p !== this.active) this.noUndo = true;
    return this.ctrl[p].choose(req, this);
  }
  // Zustand für Rückgängig sichern / wiederherstellen (nur an Entscheidungspunkten im eigenen Zug)
  snapshot(){
    return JSON.stringify({delayed: this.delayed.map(d => Object.assign({}, d, {ctx: {p: d.ctx.p, srcU: d.ctx.src && d.ctx.src.uid, lastU: (d.ctx.last || []).map(c => c.uid)}})), tempTrigs: this.tempTrigs, pflags: this.pflags, dmgTurn: this.dmgTurn, players: this.players, mods: this.mods, turn: this.turn, active: this.active, uidN: this.uidN, songsThisTurn: this.songsThisTurn, rngState: this.rngState, logLen: this.log.length, over: this.over, winner: this.winner});
  }
  restore(snap){
    const s = JSON.parse(snap);
    this.players = s.players; this.mods = s.mods; this.pflags = s.pflags || []; this.tempTrigs = s.tempTrigs || [];
    this.delayed = (s.delayed || []).map(d => Object.assign({}, d, {ctx: {p: d.ctx.p, src: d.ctx.srcU != null ? (this.find(d.ctx.srcU) || {}).inst : null, last: (d.ctx.lastU || []).map(u => (this.find(u) || {}).inst).filter(Boolean)}})); this.dmgTurn = s.dmgTurn || [0, 0]; this.turn = s.turn; this.active = s.active; this.uidN = s.uidN;
    this.songsThisTurn = s.songsThisTurn; this.rngState = s.rngState; this.over = s.over; this.winner = s.winner;
    this.log.length = s.logLen;
    this.noUndo = false;
  }
  readyInk(p){ return this.players[p].inkwell.filter(c => !c.exerted).length; }
  availInk(p){ return this.readyInk(p) + (this.players[p].drops || 0); }

  /* ---------- Modifikatoren & Dauer ---------- */
  durUntil(dur, targetOwner, controller){
    const T = this.turn, act = this.active;
    if(dur === 'turn') return {to: T};
    if(dur === 'untilYourNext') return {before: act === controller ? T + 2 : T + 1};
    if(dur === 'theirNext') return {to: act === targetOwner ? T + 2 : T + 1, from: act === targetOwner ? T + 2 : T + 1};
    return {perm: true};
  }
  modActive(m){
    if(m.perm) return true;
    if(m.before != null) return this.turn < m.before;
    if(m.to != null) return this.turn <= m.to;
    return true;
  }
  addMod(inst, m, dur, controller){
    const d = this.durUntil(dur || 'perm', inst.owner, controller);
    // "während ihres nächsten Zuges": Einschränkungen gelten ab jetzt bis Ende jenes Zuges
    this.mods.push(Object.assign({uid: inst.uid}, m, d));
  }
  cleanMods(){ this.mods = this.mods.filter(m => this.modActive(m) && this.find(m.uid) && this.zoneOf({uid: m.uid}) === 'play'); }

  /* ---------- Mengen-Ausdrücke ---------- */
  count(expr, src, p, last){
    if(!expr) return 0;
    const P = this.players[p], O = this.players[this.opp(p)];
    switch(expr.k){
      case 'hand': return (expr.side === 'opp' ? O : P).hand.length;
      case 'discard': return P.discard.filter(c => !expr.type || (expr.type === 'song' ? this.def(c).sub.includes('song') : this.def(c).type.toLowerCase() === expr.type)).length;
      case 'ink': return P.inkwell.length;
      case 'selfDamage': return src ? Math.floor(src.damage / (expr.per || 1)) : 0;
      case 'refDamage': return last && last[0] ? last[0].damage : 0;
      case 'prev': return Math.floor((this._amount || 0) / (expr.per || 1));
      case 'trigN': return this._trigN || 0;
      case 'count': return this.all().filter(c => this.matches(c, expr.sel, p, src)).length;
      case 'stat': { const t = expr.of === 'self' ? src : (last && last[0]); return t ? this.stat(t, expr.stat) : 0; }
    }
    return 0;
  }
  canTarget(c, p){ return !(c.owner !== p && this.has(c, 'ward')); }
  pflag(p, flag){ return this.pflags.some(f => f.p === p && f.flag === flag && this.modActive(f)) || this.auras().some(({src, a}) => a.oppFlag === flag && src.owner !== p); }

  /* ---------- Bedingungen ---------- */
  condOk(cond, inst, p){
    if(!cond) return true;
    const P = this.players[p];
    if(cond.yourTurn === true && this.active !== p) return false;
    if(cond.yourTurn === false && this.active === p) return false;
    if(cond.selfDamaged === false && inst && inst.damage > 0) return false;
    if(cond.selfDamaged === true && inst && !inst.damage) return false;
    if(cond.selfExerted && inst && !inst.exerted) return false;
    if(cond.selfAtLoc && inst && !inst.loc) return false;
    if(cond.minChars != null){ const n = P.play.filter(c => this.isType(c, 'character') && (!cond.other || !inst || c.uid !== inst.uid) && (!cond.subtype || this.def(c).sub.includes(cond.subtype) || this.def(c).sub.includes(cond.subtype.replace(/s$/, '')))).length; if(n < cond.minChars) return false; }
    if(cond.minHand != null && P.hand.length < cond.minHand) return false;
    if(cond.maxHand != null && P.hand.length > cond.maxHand) return false;
    if(cond.haveNamed && !P.play.some(c => (!inst || c.uid !== inst.uid) && this.descMatch(cond.haveNamed, c, inst))) return false;
    if(cond.haveType && !P.play.some(c => this.isType(c, cond.haveType))) return false;
    if(cond.oppMoreHand && !(this.players[this.opp(p)].hand.length > P.hand.length)) return false;
    if(cond.playedSong && !this.songsThisTurn) return false;
    if(cond.playedChar && P.playedChars < cond.playedChar) return false;
    if(cond.oppMoreInk && !(this.players[this.opp(p)].inkwell.length > P.inkwell.length)) return false;
    if(cond.usedShift && !(inst && inst.shiftedTurn === this.turn)) return false;
    if(cond.underdog && !(this.turn <= 2 && p !== this.first)) return false;
    if(cond.selfMinStr != null && inst && this.str(inst) < cond.selfMinStr) return false;
    if(cond.oppMinLore != null && this.players[this.opp(p)].lore < cond.oppMinLore) return false;
    if(cond.minLore != null && P.lore < cond.minLore) return false;
    if(cond.hasUnder && !(inst && inst.under.length)) return false;
    if(cond.ownDamagedThisTurn && this.dmgTurn[p] !== this.turn) return false;
    if(cond.playedActions != null && this.log.filter(e => e.t === 'play' && e.turn === this.turn && e.p === p && this.def(e.id).type === 'Action').length < cond.playedActions) return false;
    if(cond.noSong && this.songsThisTurn > 0) return false;
    if(cond.oppHasExerted && !this.players[this.opp(p)].play.some(c => c.exerted && this.isType(c, 'character'))) return false;
    if(cond.oppHasDamaged && !this.players[this.opp(p)].play.some(c => c.damage > 0 && this.isType(c, 'character'))) return false;
    if(cond.hasDrop && !(P.drops > 0)) return false;
    if(cond.lackSub && P.play.some(c => this.isType(c, 'character') && this.hasSub(this.def(c), cond.lackSub))) return false;
    if(cond.selfMinDamage != null && !(inst && inst.damage >= cond.selfMinDamage)) return false;
    if(cond.removedDrop && !(inst && inst.dropsUsed > 0)) return false;
    if(cond.playedSub && !this.log.some(e => e.t === 'play' && e.turn === this.turn && e.p === p && this.def(e.id).type === 'Character' && this.hasSub(this.def(e.id), cond.playedSub))) return false;
    if(cond.allInkExerted && P.inkwell.some(c => !c.exerted)) return false;
    if(cond.discardedThisTurn != null && this.log.filter(e => e.turn === this.turn && e.p === p && (e.t === 'discard' || e.t === 'banish' || (e.t === 'play' && this.def(e.id).type === 'Action'))).length < cond.discardedThisTurn) return false;
    if(cond.ownCharDamaged && !P.play.some(c => this.isType(c, 'character') && c.damage > 0)) return false;
    if(cond.ownCharStat && !P.play.some(c => this.isType(c, 'character') && this.stat(c, cond.ownCharStat.stat) >= cond.ownCharStat.n)) return false;
    if(cond.anySubInPlay && !this.all().some(c => cond.anySubInPlay.some(x => this.hasSub(this.def(c), x)))) return false;
    if(cond.haveHere && !(inst && P.play.some(c => c.loc === inst.uid && (!cond.subtypes || cond.subtypes.some(x => this.hasSub(this.def(c), x)))))) return false;
    if(cond.oppEmptyHand && this.players[this.opp(p)].hand.length > 0) return false;
    if(cond.minInk != null && P.inkwell.length < cond.minInk) return false;
    if(cond.oppMoreLore && !(this.players[this.opp(p)].lore > P.lore)) return false;
    if(cond.beingChallenged && !(this.inChallenge && inst && this.inChallenge.tgt === inst.uid)) return false;
    if(cond.challenging && !(this.inChallenge && inst && this.inChallenge.att === inst.uid)) return false;
    return true;
  }

  /* ---------- Auswahl-Filter ---------- */
  matches(inst, sel, ctrl, src){
    const d = this.def(inst);
    if(sel.types && !sel.types.includes(d.type.toLowerCase())) return false;
    if(sel.side === 'own' && inst.owner !== ctrl) return false;
    if(sel.side === 'opp' && inst.owner === ctrl) return false;
    if(sel.challenged && inst.challengedTurn !== this.turn) return false;
    if(sel.locOrAtLoc && d.type === 'Character' && !inst.loc) return false;
    if(sel.other && src && inst.uid === src.uid) return false;
    if(sel.damaged === true && !inst.damage) return false;
    if(sel.damaged === false && inst.damage) return false;
    if(sel.exerted === true && !inst.exerted) return false;
    if(sel.exerted === false && inst.exerted) return false;
    if(sel.subtype && !this.descMatch(sel.subtype, inst, src)) return false;
    if(sel.subtypes && !sel.subtypes.some(x => d.sub.includes(x) || d.sub.includes(x.replace(/s$/, '')))) return false;
    if(sel.name && d.name.toLowerCase() !== sel.name) return false;
    if(sel.maxCost != null && d.cost > sel.maxCost) return false;
    if(sel.minCost != null && d.cost < sel.minCost) return false;
    if(sel.maxS != null && this.str(inst) > sel.maxS) return false;
    if(sel.minS != null && this.str(inst) < sel.minS) return false;
    if(sel.maxW != null && this.wp(inst) > sel.maxW) return false;
    if(sel.minW != null && this.wp(inst) < sel.minW) return false;
    if(sel.kw && !this.has(inst, sel.kw)) return false;
    if(sel.atLoc && !inst.loc) return false;
    if(sel.here && src && inst.loc !== src.uid) return false;
    return true;
  }

  /* ---------- Werte inkl. statischer Effekte ---------- */
  auras(){
    // Rekursionsschutz: Während Bedingungen ausgewertet werden (die selbst Werte wie Stärke brauchen),
    // gelten nur die bedingungslosen Effekte.
    const nested = this._auraDepth > 0;
    this._auraDepth = (this._auraDepth || 0) + 1;
    try {
      const out = [];
      for(const src of this.all()){
        const d = this.def(src);
        for(const a of d.abil){
          if(a.kind !== 'static' || !a.ok) continue;
          if(nested && (a.cond || a.unless)) continue;
          if(!this.condOk(a.cond, src, src.owner)) continue;
          if(a.unless && this.condOk(a.unless, src, src.owner)) continue;
          out.push({src, a});
        }
      }
      return out;
    } finally { this._auraDepth--; }
  }
  auraHits(src, a, inst){
    if(a.aura){
      if(a.aura.sel.mode === 'self') return inst.uid === src.uid;
      return this.matches(inst, a.aura.sel, src.owner, src);
    }
    return inst.uid === src.uid;
  }
  stat(inst, s){
    const d = this.def(inst);
    let v = s === 's' ? (d.str || 0) : s === 'w' ? (d.wp || 0) : (d.lore || 0);
    for(const m of this.mods) if(m.uid === inst.uid && m.stat === s && this.modActive(m)) v += m.n;
    for(const {src, a} of this.auras()) if(a.aura && a.aura.mods && this.auraHits(src, a, inst)) for(const md of a.aura.mods) if(md.stat === s) v += md.per ? md.n * this.count(md.per, src, src.owner, null) : md.n;
    return Math.max(0, v);
  }
  str(i){ return this.stat(i, 's'); }
  wp(i){ return this.stat(i, 'w'); }
  loreOf(i){ return this.stat(i, 'l'); }
  // Keyword oder Flag. Gibt Wert (true/Zahl) zurück oder 0.
  has(inst, k){
    const d = this.def(inst);
    if(k === 'rush' && this.auras().some(({a}) => a.globalNo === 'rush')) return 0;
    let v = d.kw[k] || 0;
    if(typeof v === 'object') v = v ? 1 : 0;
    const add = x => { if(typeof x === 'number' && typeof v === 'number') v = v === true ? x : v + x; else if(x) v = v || x; };
    for(const m of this.mods) if(m.uid === inst.uid && this.modActive(m) && (m.kw === k || m.flag === k)) add(m.v === undefined ? true : m.v);
    // Schutz gegen Rekursion: Auren, die selbst nach einem Schlüsselwort filtern, beim Prüfen auslassen
    this._hasDepth = (this._hasDepth || 0) + 1;
    try {
    for(const {src, a} of this.auras()){
      if(this._hasDepth > 1 && a.aura && a.aura.sel && a.aura.sel.kw) continue;
      if(!this.auraHits(src, a, inst)) continue;
      if(a.aura && a.aura.noKw === k) return 0;
      if(a.aura && a.aura.kw && a.aura.kw.k === k) add(a.aura.kw.per ? a.aura.kw.v * this.count(a.aura.kw.per, src, src.owner, null) : a.aura.kw.v);
      if(a.aura && a.aura.kws) for(const kk of a.aura.kws) if(kk.k === k) add(kk.v);
      if(a.aura && a.aura.flags && a.aura.flags.includes(k)) add(true);
      if(!a.aura && src.uid === inst.uid && (a.flag === k || (a.flags && a.flags.includes(k)))) add(true);
    }
    } finally { this._hasDepth--; }
    return v;
  }
  costOf(inst, p){
    const d = this.def(inst);
    let red = 0;
    for(const {src, a} of this.auras()){
      if(!a.costRed || src.owner !== p || a.costRed.self) continue;
      const c = a.costRed;
      const t = d.type.toLowerCase();
      const isSong = d.sub.includes('song');
      if(c.once && (this.players[p].onceRed || {})[src.uid] === this.turn) continue;
      if(c.what === 'card' || c.what === t || (c.what === 'song' && isSong)){
        if(c.subtype && !d.sub.includes(c.subtype)) continue;
        if(c.name && d.name.toLowerCase() !== c.name) continue;
        red += c.n;
      }
    }
    for(const a of d.abil) if(a.kind === 'static' && a.ok && a.costRed && a.costRed.self && this.condOk(a.cond, inst, p)) red += a.costRed.per ? a.costRed.n * this.count(a.costRed.per, inst, p, null) : a.costRed.n;
    const nr = this.nextRedFor(inst, p); if(nr) red += nr.n;
    return Math.max(0, d.cost - red);
  }
  nextRedFor(inst, p){
    const d = this.def(inst), t = d.type.toLowerCase();
    return this.players[p].nextRed.find(r => r.what === 'card' || r.what === t || (r.what === 'song' && d.sub.includes('song')));
  }

  /* ---------- Spielstart ---------- */
  async start(){
    this.first = Math.floor(this.rand() * 2);
    await this.emit({t: 'start', first: this.first});
    for(const P of this.players) for(let i = 0; i < this.handStart; i++) this.drawRaw(P.id);
    // Mulligan
    for(const p of [this.first, this.opp(this.first)]){
      const P = this.players[p];
      const back = await this.ask(p, {kind: 'mulligan', p, cards: P.hand.slice()});
      if(back && back.length){
        for(const uid of back){ const i = P.hand.findIndex(c => c.uid === uid); if(i >= 0) P.deck.push(P.hand.splice(i, 1)[0]); }
        for(let i = 0; i < back.length; i++) this.drawRaw(p);
        this.shuffle(P.deck);
      }
      await this.emit({t: 'mulligan', p, n: back ? back.length : 0});
    }
    for(const P of this.players) for(let i = 0; i < this.startInk; i++){ const c = this.mk(MKT_ID, P.id); c.marketing = true; P.inkwell.push(c); }
    this.active = this.opp(this.first);
    while(!this.over){
      await this.startTurn();
      if(this.over) break;
      await this.mainPhase();
      if(this.over) break;
      await this.endTurn();
    }
    await this.emit({t: 'over', winner: this.winner, reason: this.overReason});
    return this.winner;
  }
  drawRaw(p){ const P = this.players[p]; if(!P.deck.length && this.reshuffle && P.discard.length){ P.deck = P.discard.splice(0); this.shuffle(P.deck); this._reshuffled = p; } const c = P.deck.shift(); if(c) P.hand.push(c); return c; }
  async draw(p, n = 1){
    for(let i = 0; i < n; i++){
      const c = this.drawRaw(p);
      if(this._reshuffled === p){ this._reshuffled = null; await this.emit({t: 'note', p, text: 'Deck leer – Ablage wird gemischt und zum neuen Deck.'}); }
      if(!c){ await this.emit({t: 'drawFail', p}); break; }
      await this.emit({t: 'draw', p, uid: c.uid, id: c.id});
      await this.trig('draw', {p});
    }
  }

  async startTurn(){
    this.turn++;
    this.active = this.opp(this.active);
    const p = this.active, P = this.players[p];
    P.inked = false; P.inkCount = 0; P.playedChars = 0;
    this.pflags = this.pflags.filter(f => this.modActive(f));
    for(const Q of this.players) Q.nextRed = [];
    this.songsThisTurn = 0;
    this.cleanMods();
    await this.emit({t: 'turnStart', p});
    // Bereitmachen
    for(const c of P.play){
      c.usedThisTurn = {};
      if(this.has(c, 'cantReady')){ await this.emit({t: 'note', p, text: this.def(c).full + ' wird nicht bereitgemacht.'}); }
      else c.exerted = false;
      c.dry = true;
    }
    for(const c of P.inkwell) c.exerted = false;
    // Orte geben Legende
    for(const c of P.play) if(this.isType(c, 'location')){
      const l = this.loreOf(c);
      if(l > 0) await this.gainLore(p, l, c);
      if(this.over) return;
    }
    await this.trig('turnStart', {p});
    if(this.over) return;
    if(!(this.turn === 1)) await this.draw(p, 1);
  }
  async endTurn(){
    const p = this.active;
    await this.trig('turnEnd', {p});
    const due = this.delayed.filter(d => d.turn === this.turn); this.delayed = this.delayed.filter(d => d.turn !== this.turn);
    for(const d of due){ await this.resolve(d.steps, Object.assign({}, d.ctx, {last: (d.ctx.last || []).filter(c => this.zoneOf(c) === 'play')})); if(this.over) return; }
    this.tempTrigs = this.tempTrigs.filter(t => t.turn > this.turn);
    if(this.players[p].deck.length === 0 && !this.over && !(this.reshuffle && this.players[p].discard.length)) return this.lose(p, 'Deck leer');
    await this.emit({t: 'turnEnd', p});
  }
  async mainPhase(){
    const p = this.active;
    for(let guard = 0; guard < 400 && !this.over; guard++){
      const action = await this.ctrl[p].decide(this, p);
      if(!action || action.type === 'end'){
        // Reckless: muss herausfordern, wenn möglich
        const adv = this.legal(p).filter(a => a.type === 'quest' && this.has(this.find(a.uid).inst, 'adventurous'));
        if(adv.length && !(action && action.force)){ await this.emit({t: 'note', p, text: 'Abenteuerlustig: Eine Figur muss noch erkunden.'}); if(this.ctrl[p].isBot){ await this.act(p, adv[0]); continue; } continue; }
        const reck = this.legal(p).filter(a => a.type === 'challenge' && this.has(this.find(a.uid).inst, 'reckless'));
        if(reck.length && !(action && action.force)){ await this.emit({t: 'note', p, text: 'Impulsiv: Eine Figur muss noch herausfordern.'}); if(this.ctrl[p].isBot){ await this.act(p, reck[0]); continue; } continue; }
        break;
      }
      await this.act(p, action);
    }
  }

  /* ---------- Legale Aktionen ---------- */
  canSingSong(singer, songCost){
    const d = this.def(singer);
    const s = this.has(singer, 'singer');
    return Math.max(d.cost, typeof s === 'number' ? s : 0) >= songCost;
  }
  readyDry(c){ return !c.exerted && c.dry; }
  challengeTargets(att){
    const p = att.owner, o = this.players[this.opp(p)];
    const evasiveOk = this.has(att, 'evasive') || this.has(att, 'alert');
    const readyOk = this.has(att, 'challengeReady');
    let t = o.play.filter(c => {
      if(this.isType(c, 'location')) return !this.has(c, 'cantBeChallenged');
      if(!this.isType(c, 'character')) return false;
      if(!c.exerted && !readyOk) return false;
      if(this.has(c, 'cantBeChallenged')) return false;
      if(this.has(c, 'evasive') && !evasiveOk) return false;
      return true;
    });
    const ac = this.def(att).cost;
    t = t.filter(c => !this.auras().some(({src, a}) => a.protCost != null && ac <= a.protCost && (a.scope === 'self' ? src.uid === c.uid : src.owner === c.owner)));
    const bg = t.filter(c => this.isType(c, 'character') && c.exerted && this.has(c, 'bodyguard'));
    if(bg.length) t = bg;
    return t;
  }
  legal(p){
    if(this.over || this.active !== p) return [];
    const P = this.players[p], out = [], ink = this.availInk(p);
    for(const c of P.hand){
      const d = this.def(c);
      const inkMax = 1 + this.auras().filter(({src, a}) => a.extraInk && src.owner === p).reduce((x, {a}) => x + a.extraInk, 0);
      if(P.inkCount < inkMax && d.ink) out.push({type: 'ink', uid: c.uid});
      const cost = this.costOf(c, p);
      const locked = this.pflag(p, 'cantPlay_' + d.type.toLowerCase()) || (d.sub.includes('song') && this.pflag(p, 'cantPlay_song'));
      if(locked) continue;
      if(d.abil.some(a => a.playReq && !this.condOk(a.playReq, c, p))) continue;
      if(cost <= ink) out.push({type: 'play', uid: c.uid, cost});
      if(d.type === 'Character' && d.kw.shift && d.kw.shift.cost != null){
        for(const t of P.play) if(this.isType(t, 'character') && (d.kw.shift.universal || this.def(t).name === d.name || this.has(t, 'morph')) && t.uid !== c.uid){
          const red = this.def(t).abil.reduce((x, a) => x + (a.shiftRed || 0), 0);
          const sc = Math.max(0, d.kw.shift.cost - red);
          if(sc <= ink) out.push({type: 'shift', uid: c.uid, onto: t.uid, cost: sc});
        }
      }
      if(d.sub.includes('song')){
        const singers = P.play.filter(s => this.isType(s, 'character') && this.readyDry(s) && !this.has(s, 'cantSing'));
        for(const s of singers) if(this.canSingSong(s, d.cost)) out.push({type: 'sing', uid: c.uid, singers: [s.uid]});
        if(d.kw.singTogether){
          const tot = singers.reduce((a, s) => a + Math.max(this.def(s).cost, +this.has(s, 'singer') || 0), 0);
          if(tot >= d.kw.singTogether && !singers.some(s => this.canSingSong(s, d.cost))) out.push({type: 'singTogether', uid: c.uid, need: d.kw.singTogether});
        }
      }
    }
    for(const c of P.play){
      const d = this.def(c);
      if(d.type === 'Character'){
        if(this.readyDry(c) && !this.has(c, 'cantQuest') && !this.has(c, 'reckless')) out.push({type: 'quest', uid: c.uid});
        if(!c.exerted && (c.dry || this.has(c, 'rush')) && !this.has(c, 'cantChallenge') && !this.has(c, 'adventurous'))
          for(const t of this.challengeTargets(c)) out.push({type: 'challenge', uid: c.uid, target: t.uid});
        for(const l of P.play) if(this.isType(l, 'location') && c.loc !== l.uid){
          let mc = this.def(l).move || 0;
          for(const {src, a} of this.auras()){
            if(src.owner !== p) continue;
            if(a.moveRed && (!a.here || src.uid === l.uid)) mc -= a.moveRed;
            if(a.moveFree && src.uid === l.uid && this.hasSub(d, a.moveFree)) mc = 0;
            if(a.moveFreeName && src.uid === l.uid && d.name.toLowerCase() === a.moveFreeName) mc = 0;
          }
          mc = Math.max(0, mc);
          if(mc <= ink) out.push({type: 'move', uid: c.uid, loc: l.uid, cost: mc});
        }
      }
      this.abilitiesOf(c).forEach((a, i) => {
        if(a.kind !== 'activated') return;
        if(a.oncePerTurn && c.usedThisTurn['a' + i] === this.turn) return;
        const cost = a.cost;
        if(cost.exert && (c.exerted || (d.type === 'Character' && !c.dry))) return;
        const cink = this.has(c, 'freeActivate') ? 0 : cost.ink;
        if(cink > ink) return;
        if(cost.discard > (cost.discardType ? P.hand.filter(c => this.def(c).type.toLowerCase() === cost.discardType).length : P.hand.length)) return;
        if(cost.banishOther && !P.play.some(o => o.uid !== c.uid && this.isType(o, cost.banishOther))) return;
        if(cost.exertOther && P.play.filter(o => o.uid !== c.uid && !o.exerted && this.isType(o, cost.exertOther) && (cost.exertOther !== 'character' || o.dry)).length < 1) return;
        out.push({type: 'activate', uid: c.uid, idx: i, cost: cink});
      });
      if(d.kw.boost && !c.usedThisTurn.boost && d.kw.boost <= ink && P.deck.length) out.push({type: 'boost', uid: c.uid, cost: d.kw.boost});
    }
    out.push({type: 'end'});
    return out;
  }
  async payInk(p, n, preferDrops){
    const P = this.players[p];
    let left = n, drops = 0;
    const useDrops = k => { const d = Math.min(k, P.drops || 0); P.drops -= d; drops += d; return d; };
    if(preferDrops) left -= useDrops(left);
    for(const c of P.inkwell){ if(left <= 0) break; if(!c.exerted){ c.exerted = true; left--; } }
    if(left > 0) left -= useDrops(left);
    this._lastDrops = drops;
    for(let i = 0; i < drops; i++) await this.trig('dropRemoved', {p});
    return drops;
  }
  wantsDrop(d){ if(d._wd === undefined) d._wd = /removedDrop/.test(JSON.stringify(d.abil) + JSON.stringify(d.action || {})); return d._wd; }

  /* ---------- Aktionen ausführen ---------- */
  async act(p, a){
    const P = this.players[p];
    const ok = this.legal(p).some(x => x.type === a.type && x.uid === a.uid && (x.target == null || x.target === a.target) && (x.onto == null || x.onto === a.onto) && (x.loc == null || x.loc === a.loc) && (x.idx == null || x.idx === a.idx) && (x.type !== 'sing' || x.singers[0] === (a.singers || [])[0]));
    if(!ok){ await this.emit({t: 'illegal', p, a}); return false; }
    const f = this.find(a.uid), inst = f.inst;
    if(['play', 'shift', 'sing', 'singTogether', 'quest', 'challenge', 'activate', 'move', 'boost'].includes(a.type)){
      const info = {kind: a.type, p, uid: inst.uid, id: inst.id};
      if(a.target){ const t = this.find(a.target); if(t){ info.target = t.inst.uid; info.targetId = t.inst.id; } }
      if(a.onto){ const t = this.find(a.onto); if(t){ info.target = t.inst.uid; info.targetId = t.inst.id; } }
      if(a.loc){ const t = this.find(a.loc); if(t){ info.target = t.inst.uid; info.targetId = t.inst.id; } }
      if(a.type === 'activate'){ const ab = this.abilitiesOf(inst)[a.idx]; info.name = ab.name; info.text = ab.text; }
      let r = true;
      await this.group(info, async () => { r = await this.doAct(p, a, inst, P); });
      await this.check();
      return r;
    }
    const r = await this.doAct(p, a, inst, P);
    await this.check();
    return r;
  }
  async doAct(p, a, inst, P){
    switch(a.type){
      case 'ink': {
        P.hand.splice(P.hand.indexOf(inst), 1);
        inst.exerted = false;
        P.inkwell.push(inst); P.inked = true; P.inkCount++; inst.inkedTurn = this.turn;
        await this.emit({t: 'ink', p, uid: inst.uid, id: inst.id});
        await this.trig('ink', {p, inst});
        break;
      }
      case 'play': { const dr = await this.payInk(p, a.cost, this.wantsDrop(this.def(inst))); inst.dropsUsed = dr; await this.playCard(p, inst, {}); break; }
      case 'shift': { const dr = await this.payInk(p, a.cost, this.wantsDrop(this.def(inst))); inst.dropsUsed = dr; await this.playCard(p, inst, {onto: this.find(a.onto).inst}); break; }
      case 'sing': await this.playCard(p, inst, {singers: a.singers.map(u => this.find(u).inst)}); break;
      case 'singTogether': {
        const cands = P.play.filter(s => this.isType(s, 'character') && this.readyDry(s));
        const picked = await this.ask(p, {kind: 'target', prompt: 'Figuren zum gemeinsamen Singen wählen (Summe Kosten ≥ ' + a.need + ')', options: cands.map(c => c.uid), min: 1, max: cands.length, intent: 'sing', need: a.need});
        const sing = (picked || []).map(u => this.find(u).inst);
        const tot = sing.reduce((s, c) => s + Math.max(this.def(c).cost, +this.has(c, 'singer') || 0), 0);
        if(tot < a.need){ await this.emit({t: 'note', p, text: 'Nicht genug Kosten zum gemeinsamen Singen.'}); return false; }
        await this.playCard(p, inst, {singers: sing});
        break;
      }
      case 'quest': await this.quest(inst); break;
      case 'challenge': await this.challenge(inst, this.find(a.target).inst); break;
      case 'move': {
        const loc = this.find(a.loc).inst;
        await this.payInk(p, a.cost);
        inst.loc = loc.uid; inst.usedThisTurn.moved = true;
        await this.emit({t: 'move', p, uid: inst.uid, id: inst.id, loc: loc.uid, locId: loc.id});
        await this.trig('moves', {p, inst, other: loc});
        break;
      }
      case 'activate': {
        const ab = this.abilitiesOf(inst)[a.idx];
        if(!ab) return false;
        if(ab.oncePerTurn) inst.usedThisTurn['a' + a.idx] = this.turn;
        if(ab.cost.exert) inst.exerted = true;
        await this.payInk(p, this.has(inst, 'freeActivate') ? 0 : ab.cost.ink);
        if(ab.cost.discard) this._costDiscard = await this.discardChoose(p, ab.cost.discard, inst, false, ab.cost.discardType);
        if(ab.cost.banishOther){
          const opts = P.play.filter(o => o.uid !== inst.uid && this.isType(o, ab.cost.banishOther));
          const pick = await this.ask(p, {kind: 'target', prompt: 'Kosten: eine eigene Karte verbannen', options: opts.map(o => o.uid), min: 1, max: 1, intent: 'harm', op: 'payBanish'});
          const t = opts.find(o => o.uid === (pick || [])[0]) || opts[0];
          if(t) await this.banish(t, {});
        }
        if(ab.cost.exertOther){
          const opts = P.play.filter(o => o.uid !== inst.uid && !o.exerted && this.isType(o, ab.cost.exertOther) && (ab.cost.exertOther !== 'character' || o.dry));
          const pick = await this.ask(p, {kind: 'target', prompt: 'Kosten: eine eigene Karte erschöpfen', options: opts.map(o => o.uid), min: 1, max: 1, intent: 'help', op: 'payExert'});
          const t = opts.find(o => o.uid === (pick || [])[0]) || opts[0];
          if(t){ t.exerted = true; await this.emit({t: 'exert', p, uid: t.uid, id: t.id, why: 'Kosten'}); }
        }
        await this.emit({t: 'activate', p, uid: inst.uid, id: inst.id, name: ab.name, text: ab.text});
        if(ab.cost.banishSelf) await this.banish(inst, {});
        await this.resolve(ab.steps, {src: inst, p, text: ab.text, ok: ab.ok});
        break;
      }
      case 'boost': {
        await this.payInk(p, a.cost);
        const top = P.deck.shift();
        if(top){ inst.under.push(top.id); inst.boosted++; inst.usedThisTurn.boost = true; }
        await this.emit({t: 'boost', p, uid: inst.uid, id: inst.id});
        if(top) await this.trig('under', {p, inst});
        break;
      }
    }
    return true;
  }

  async playCard(p, inst, how){
    const P = this.players[p], d = this.def(inst);
    const hz = P.hand.indexOf(inst); if(hz >= 0) P.hand.splice(hz, 1); else { const dz = P.discard.indexOf(inst); if(dz >= 0) P.discard.splice(dz, 1); }
    if(!how.free && !how.singers){
      const nr = this.nextRedFor(inst, p); if(nr) P.nextRed.splice(P.nextRed.indexOf(nr), 1);
      const t = d.type.toLowerCase();
      for(const {src, a} of this.auras()) if(a.costRed && a.costRed.once && src.owner === p && (a.costRed.what === 'card' || a.costRed.what === t)){ P.onceRed = P.onceRed || {}; if(P.onceRed[src.uid] !== this.turn){ P.onceRed[src.uid] = this.turn; break; } }
    }
    if(d.type === 'Character') P.playedChars++;
    if(how.singers) for(const s of how.singers) s.exerted = true;
    if(d.type === 'Action'){
      await this.emit({t: 'play', p, uid: inst.uid, id: inst.id, sung: how.singers ? how.singers.map(s => s.uid) : null});
      if(d.sub.includes('song')){
        this.songsThisTurn++;
        if(how.singers) for(const s of how.singers) await this.trig('sings', {p, inst: s, other: inst});
      }
      await this.trig('play', {p, inst});
      await this.resolve(d.action.steps, {src: inst, p, text: d.action.text, ok: d.action.ok, isAction: true});
      if(this.zoneOf(inst) !== 'discard') P.discard.push(inst);
      const rp = (this._replay || []).filter(r => r.song === inst); this._replay = (this._replay || []).filter(r => r.song !== inst);
      for(const r of rp) await this.step({op: 'replaySong', now: true}, {src: r.src, p: r.p, other: inst});
      return;
    }
    inst.exerted = false; inst.damage = 0; inst.dry = false; inst.loc = null; inst.usedThisTurn = {};
    if(how.onto){
      const old = how.onto;
      P.play.splice(P.play.indexOf(old), 1);
      inst.under = old.under.concat([old.id]);
      inst.exerted = old.exerted; inst.damage = old.damage; inst.dry = old.dry; inst.loc = old.loc; inst.shiftedTurn = this.turn;
      this.mods = this.mods.filter(m => m.uid !== old.uid);
      P.play.push(inst);
      await this.emit({t: 'shift', p, uid: inst.uid, id: inst.id, onto: old.uid, ontoId: old.id});
      await this.trig('under', {p, inst});
    } else {
      P.play.push(inst);
      if(this.has(inst, 'entersExerted')) inst.exerted = true;
      for(const a of d.abil) if(a.kind === 'static' && a.entersDamage) inst.damage += a.entersDamage;
      await this.emit({t: 'play', p, uid: inst.uid, id: inst.id});
      if(this.has(inst, 'mayEnterExerted')){
        const yes = await this.ask(p, {kind: 'yesno', prompt: d.full + ': Erschöpft ins Spiel bringen?', intent: 'bodyguard', uid: inst.uid});
        if(yes) inst.exerted = true;
      }
      if(d.type === 'Character' && d.kw.bodyguard){
        const yes = await this.ask(p, {kind: 'yesno', prompt: d.full + ': Erschöpft ins Spiel bringen (Beschützen)?', intent: 'bodyguard', uid: inst.uid});
        if(yes){ inst.exerted = true; await this.emit({t: 'exert', p, uid: inst.uid, id: inst.id, why: 'Beschützen'}); }
      }
    }
    await this.trig('play', {p, inst, shifted: !!how.onto});
  }

  async quest(inst){
    const p = inst.owner;
    inst.exerted = true;
    const l = this.loreOf(inst);
    await this.emit({t: 'quest', p, uid: inst.uid, id: inst.id, lore: l});
    await this.gainLore(p, l, inst);
    if(this.over) return;
    if(this.has(inst, 'support')){
      const others = this.players[p].play.filter(c => c.uid !== inst.uid && this.isType(c, 'character'));
      if(others.length){
        const pick = await this.ask(p, {kind: 'target', prompt: 'Unterstützen: ' + this.str(inst) + ' Stärke an eine andere Figur geben?', options: others.map(c => c.uid), min: 0, max: 1, intent: 'help', src: inst.uid, op: 'support'});
        if(pick && pick.length){
          const t = this.find(pick[0]).inst;
          this.addMod(t, {stat: 's', n: this.str(inst)}, 'turn', p);
          await this.emit({t: 'buff', p, uid: t.uid, id: t.id, text: '+' + this.str(inst) + ' Stärke (Unterstützen)'});
        }
      }
    }
    await this.trig('quest', {p, inst, loc: inst.loc});
  }

  async challenge(att, tgt){
    const p = att.owner;
    att.exerted = true;
    await this.emit({t: 'challenge', p, uid: att.uid, id: att.id, target: tgt.uid, targetId: tgt.id});
    await this.trig('challenges', {p, inst: att, other: tgt, loc: att.loc});
    await this.trig('challenged', {p: tgt.owner, inst: tgt, other: att, loc: tgt.loc});
    if(this.zoneOf(att) !== 'play' || this.zoneOf(tgt) !== 'play'){ await this.check(); return; }
    this.inChallenge = {att: att.uid, tgt: tgt.uid}; tgt.challengedTurn = this.turn;
    const wpd = q => this.auras().some(({src, a}) => a.wpDamage && src.owner === q);
    const aStr = (wpd(att.owner) ? this.wp(att) : this.str(att)) + (+this.has(att, 'challenger') || 0) + (this.isType(tgt, 'location') ? (+this.has(att, 'strVsLoc') || 0) : 0);
    const dStr = this.isType(tgt, 'location') ? 0 : (wpd(tgt.owner) ? this.wp(tgt) : this.str(tgt));
    let toT = Math.max(0, aStr - (+this.has(tgt, 'resist') || 0));
    if(this.has(tgt, 'noChallengeDmg')) toT = 0;
    if(toT && this.shieldUse(tgt)) toT = 0;
    let toA = Math.max(0, dStr - (+this.has(att, 'resist') || 0));
    let toT0 = null;
    if(this.has(att, 'noChallengeDmg')) toA = 0;
    if(toA && this.shieldUse(att)) toA = 0;
    this.inChallenge = null;
    if(toT) this.dmgTurn[tgt.owner] = this.turn;
    if(toA) this.dmgTurn[att.owner] = this.turn;
    if(!this.has(tgt, 'noDamage')) tgt.damage += toT;
    if(!this.has(att, 'noDamage')) att.damage += toA;
    await this.emit({t: 'clash', p, uid: att.uid, id: att.id, target: tgt.uid, targetId: tgt.id, dealt: toT, taken: toA});
    if(toT) await this.trig('damaged', {p: tgt.owner, inst: tgt, other: att, n: toT, loc: tgt.loc});
    if(toT) await this.trig('dealsChallengeDamage', {p, inst: att, other: tgt, n: toT});
    if(toA) await this.trig('damaged', {p, inst: att, other: tgt, n: toA, loc: att.loc});
    const dies = c => this.zoneOf(c) === 'play' && !this.isType(c, 'item') && c.damage > 0 && c.damage >= this.wp(c);
    const tDies = dies(tgt), aDies = dies(att);
    if(tDies) await this.banish(tgt, {challenge: true, by: aDies ? null : att, other: att});
    if(aDies) await this.banish(att, {challenge: true, by: tDies ? null : tgt, other: tgt, attacker: true});
    await this.check();
  }

  async gainLore(p, n, src){
    if(n <= 0) return;
    this.players[p].lore += n;
    await this.emit({t: 'lore', p, n, total: this.players[p].lore, uid: src && src.uid, id: src && src.id});
    if(this.players[p].lore >= this.winLore) await this.win(p, this.winLore + ' Legende erreicht');
  }
  async loseLore(p, n, src){
    const P = this.players[p];
    const real = Math.min(P.lore, n);
    P.lore -= real;
    await this.emit({t: 'loreLoss', p, n: real, total: P.lore, uid: src && src.uid, id: src && src.id});
  }
  async win(p, why){ if(this.over) return; this.over = true; this.winner = p; this.overReason = why; }
  async lose(p, why){ return this.win(this.opp(p), why); }

  shieldUse(inst){
    if(!this.has(inst, 'shieldOppTurn') || this.active === inst.owner) return false;
    if(inst.usedThisTurn.shield === this.turn) return false;
    inst.usedThisTurn.shield = this.turn; return true;
  }
  async damage(inst, n, opts = {}){
    if(this.zoneOf(inst) !== 'play' || n <= 0) return 0;
    if(this.has(inst, 'noDamage')) return 0;
    if(this.shieldUse(inst)){ await this.emit({t: 'note', p: inst.owner, text: this.def(inst).full + ' nimmt keinen Schaden.'}); return 0; }
    const real = opts.counters ? n : Math.max(0, n - (+this.has(inst, 'resist') || 0));
    if(!real) return 0;
    if(!opts.redirected){ const prot = this.players[inst.owner].play.find(c => c.uid !== inst.uid && this.isType(c, 'character') && this.has(c, 'shieldAnother')); if(prot){ await this.emit({t: 'note', p: inst.owner, text: this.def(prot).full + ' nimmt den Schaden auf sich.'}); return this.damage(prot, real, Object.assign({}, opts, {counters: true, redirected: true})); } }
    inst.damage += real;
    this.dmgTurn[inst.owner] = this.turn;
    await this.emit({t: 'damage', p: inst.owner, uid: inst.uid, id: inst.id, n: real, src: opts.src && opts.src.uid});
    await this.trig('damaged', {p: inst.owner, inst, n: real, other: opts.src, loc: inst.loc, byAction: opts.byAction});
    return real;
  }
  // Karte aus ihrer aktuellen Zone nehmen (Spiel, Ablage, Hand …); beim Verlassen des Spiels Zustand zurücksetzen
  takeOut(inst){
    const f = this.find(inst.uid); if(!f) return null;
    const Q = f.p, z = Q[f.zone];
    z.splice(z.indexOf(inst), 1);
    if(f.zone === 'play'){
      this.mods = this.mods.filter(m => m.uid !== inst.uid);
      for(const c of Q.play) if(c.loc === inst.uid) c.loc = null;
      for(const id of inst.under) Q.discard.push(this.mk(id, Q.id));
      inst.under = [];
    }
    inst.damage = 0; inst.exerted = false; inst.loc = null;
    return f.zone;
  }
  async banish(inst, info){
    const f = this.find(inst.uid);
    if(!f || f.zone !== 'play') return;
    const P = f.p;
    const oldLoc = inst.loc;
    const retHand = info.challenge && this.has(inst, 'retOnChallengeBanish');
    P.play.splice(P.play.indexOf(inst), 1);
    this.mods = this.mods.filter(m => m.uid !== inst.uid);
    for(const c of P.play) if(c.loc === inst.uid) c.loc = null;
    for(const id of inst.under) P.discard.push(this.mk(id, P.id));
    inst.under = []; inst.damage = 0; inst.exerted = false; inst.loc = null;
    P.discard.push(inst);
    await this.emit({t: 'banish', p: P.id, uid: inst.uid, id: inst.id, challenge: !!info.challenge});
    const binfo = {p: P.id, inst, inChallenge: !!info.challenge, attacker: !!info.attacker, other: info.by || info.other || null, loc: oldLoc};
    await this.trig('banished', binfo);
    await this.trig('leavesPlay', binfo);
    if(info.challenge && info.by && this.zoneOf(info.by) === 'play') await this.trig('banishesInChallenge', {p: info.by.owner, inst: info.by, other: inst, inChallenge: true});
    if(info.challenge && !info.attacker && oldLoc && info.other && this.zoneOf(info.other) === 'play'){ const L = (this.find(oldLoc) || {}).inst; if(L && this.zoneOf(L) === 'play' && this.has(L, 'banishChallengerHere')){ await this.emit({t: 'note', p: P.id, text: this.def(L).full + ': Herausforderer wird verbannt.'}); await this.banish(info.other, {}); } }
    if(retHand && P.discard.includes(inst)){ P.discard.splice(P.discard.indexOf(inst), 1); P.hand.push(inst); await this.emit({t: 'toHand', p: P.id, uid: inst.uid, id: inst.id}); }
  }
  // Zustandsprüfung: alles mit Schaden ≥ Willenskraft wird verbannt
  async check(){
    for(let loop = 0; loop < 20; loop++){
      const dead = this.all().filter(c => (this.isType(c, 'character') || this.isType(c, 'location')) && c.damage > 0 && c.damage >= this.wp(c));
      if(!dead.length) break;
      for(const c of dead) await this.banish(c, {});
    }
  }

  /* ---------- Auslöser ----------
     trig(ev, info): info = {p: handelnder/betroffener Spieler, inst: Subjekt-Karte, other: Gegenstück,
     inChallenge, attacker, loc: Ort des Subjekts}. Alle Karten im Spiel prüfen ihre Auslöser-Spezifikationen;
     eine Karte, die gerade das Spiel verlässt, löst nur ihre eigenen "wenn diese Karte …"-Fähigkeiten aus. */
  specMatches(sp, src, ev, info){
    if(sp.ev !== ev) return false;
    const subj = info.inst;
    if(sp.who === 'self'){ if(!subj || subj.uid !== src.uid) return false; }
    else if(sp.who === 'player'){
      if(sp.player === 'you' && info.p !== src.owner) return false;
      if(sp.player === 'opp' && info.p === src.owner) return false;
      if(sp.sel && subj){
        const d = this.def(subj);
        if(sp.sel.types && !sp.sel.types.includes(d.type.toLowerCase())) return false;
        if(sp.sel.song === true && !d.sub.includes('song')) return false;
        if(sp.sel.song === false && d.sub.includes('song')) return false;
        if(sp.sel.other && subj.uid === src.uid) return false;
        if(sp.sel.subtype && !this.descMatch(sp.sel.subtype, subj, src)) return false;
        if(sp.sel.name && d.name.toLowerCase() !== sp.sel.name) return false;
        if(sp.sel.maxCost != null && d.cost > sp.sel.maxCost) return false;
        if(sp.sel.second){ const n = this.log.filter(e => e.t === 'play' && e.turn === this.turn && e.p === info.p && (!sp.sel.types || sp.sel.types.includes(this.def(e.id).type.toLowerCase()))).length; if(n !== 2) return false; }
      } else if(sp.sel && !subj) return false;
    } else if(sp.who === 'sel'){
      if(!subj) return false;
      if(!this.matchesAny(subj, sp.sel, src.owner, src)) return false;
    }
    if(sp.here){ const at = info.loc !== undefined ? info.loc : (subj && subj.loc); if(!this.isType(src, 'location') || at !== src.uid) return false; }
    if(sp.toHere && !(info.other && info.other.uid === src.uid)) return false;
    if(sp.obj && !(info.other && this.matchesAny(info.other, sp.obj, src.owner, src))) return false;
    if(sp.inChallenge && !info.inChallenge) return false;
    if(sp.underSelf && !(subj && subj.uid === src.uid)) return false;
    if(sp.byAction === 'own' && info.byAction !== src.owner) return false;
    if(sp.onlyYour && this.active !== src.owner) return false;
    if(sp.attacker && !info.attacker) return false;
    if(sp.defender && info.attacker) return false;
    return true;
  }
  // wie matches(), aber auch für Karten außerhalb des Spiels (z. B. gerade verbannt)
  matchesAny(inst, sel, ctrl, src){
    const save = sel.here; const s2 = Object.assign({}, sel, {here: undefined});
    return this.matches(inst, s2, ctrl, src) && (save === undefined || true);
  }
  // Beschreibung wie "princess or queen", "character with singer", "exerted character named sulley", "item", "mama odie here"
  descMatch(desc, c, src){
    const d = this.def(c);
    return String(desc).toLowerCase().split(/ or |, /).some(alt0 => {
      let a = alt0.trim().replace(/^(?:a|an|another) /, '');
      if(/^exerted /.test(a)){ if(!c.exerted) return false; a = a.slice(8); }
      if(/ here$/.test(a)){ if(!src || c.loc !== src.uid) return false; a = a.slice(0, -5); }
      let m;
      if((m = a.match(/^(?:(.*?) )?(?:character|item|location|card) named (.+)$/))){ const n = m[2]; if(!(d.name.toLowerCase() === n || d.full.toLowerCase() === n || d.name.toLowerCase().startsWith(n))) return false; a = (m[1] || '').trim(); if(!a) return true; }
      if((m = a.match(/^(?:(.*?) )?character with (\w+)$/))) return this.isType(c, 'character') && !!((this._auraDepth > 0 || this._descDepth) ? (d.kw || {})[m[2]] : (this._descDepth = 1, (() => { try { return this.has(c, m[2]); } finally { this._descDepth = 0; } })())) && (!m[1] || this.hasSub(d, m[1]));
      if(['character', 'item', 'location', 'action'].includes(a)) return this.isType(c, a);
      a = a.replace(/ (?:character|item|location)$/, '');
      if(this.hasSub(d, a) || (d.color || '').toLowerCase().includes(a)) return true;
      return d.name.toLowerCase() === a || d.full.toLowerCase() === a;
    });
  }
  hasSub(d, sub){ sub = sub.toLowerCase(); if(/ or | and /.test(sub)) return sub.split(/ or | and /).some(x => this.hasSub(d, x.trim())); return d.sub.includes(sub) || d.sub.includes(sub.replace(/s$/, '')) || (sub === 'seven dwarfs' && d.sub.includes('seven dwarfs')); }
  async trig(ev, info){
    for(const tt of this.tempTrigs.slice()){
      if(tt.turn !== this.turn) continue;
      const pseudo = {uid: tt.bound != null ? tt.bound : -1, owner: tt.p, id: tt.srcId, usedThisTurn: {}};
      if(tt.bound != null && this.zoneOf(pseudo) !== 'play') continue;
      if(!tt.specs.some(sp => this.specMatches(sp, pseudo, ev, info))) continue;
      await this.group({kind: 'trigger', p: tt.p, uid: 0, id: tt.srcId, name: '', text: ''}, async () => {
        const bsrc = tt.bound != null ? (this.find(tt.bound) || {}).inst : null;
        await this.resolve(tt.steps, {src: bsrc || null, p: tt.p, last: info.inst && (!bsrc || info.inst.uid !== bsrc.uid) ? [info.inst] : (info.other ? [info.other] : []), other: info.other});
      });
      if(this.over) return;
    }
    const order = [this.active, this.opp(this.active)];
    const subj = info.inst;
    const subjInPlay = subj && this.zoneOf(subj) === 'play';
    for(const p of order){
      const srcs = this.players[p].play.slice();
      if(subj && !subjInPlay && subj.owner === p && !srcs.includes(subj)) srcs.push(subj);
      for(const src of srcs){
        const inPlay = this.zoneOf(src) === 'play';
        const d = this.def(src);
        for(const [ai, a] of d.abil.entries()){
          if(a.kind !== 'triggered' || !a.on || !a.on.length) continue;
          const sp = a.on.find(sp => this.specMatches(sp, src, ev, info));
          if(!sp) continue;
          if(!inPlay && sp.who !== 'self') continue;
          if(!this.condOk(a.cond, src, src.owner)) continue;
          if(a.once){ if(src.usedThisTurn['t' + ai] === this.turn) continue; src.usedThisTurn['t' + ai] = this.turn; }
          await this.group({kind: 'trigger', p: src.owner, uid: src.uid, id: src.id, name: a.name, text: a.text}, async () => {
            await this.emit({t: 'trigger', p: src.owner, uid: src.uid, id: src.id, name: a.name, text: a.text});
            const last = subj && subj.uid !== src.uid ? [subj] : (info.other ? [info.other] : []);
            this._trigN = info.n || 0;
            await this.resolve(a.steps, {src, p: src.owner, text: a.text, ok: a.ok, other: info.other, last, subject: subj});
          });
          if(this.over) return;
        }
      }
    }
  }

  /* ---------- Effekte auflösen ---------- */
  candidates(sel, ctx){
    const pool = this.all().filter(c => this.matches(c, sel, ctx.p, ctx.src));
    // Ward: Gegner können die Karte nicht wählen
    return pool.filter(c => !(sel.mode === 'chosen' && c.owner !== ctx.p && this.has(c, 'ward')));
  }
  async targets(sel, ctx, step){
    if(!sel) return [];
    if(sel.mode === 'self') return ctx.src && this.zoneOf(ctx.src) === 'play' ? [ctx.src] : [];
    if(sel.mode === 'ref'){
      const anyZone = ['toHand', 'toDeck', 'toDeckTop', 'toDeckBottom', 'inkSel'].includes(step.op);
      // "banish him/her/it" am Anfang einer Fähigkeit meint die Quellkarte selbst
      if(ctx.selfRef && !(ctx.last || []).length && ctx.src) return this.zoneOf(ctx.src) === 'play' ? [ctx.src] : [];
      return (ctx.last || []).filter(c => { const z = this.zoneOf(c); return z === 'play' || (anyZone && z === 'discard'); });
    }
    if(sel.mode === 'other') return ctx.other && this.zoneOf(ctx.other) === 'play' ? [ctx.other] : [];
    const cands = this.candidates(sel, ctx);
    if(sel.mode === 'all') return cands;
    if(!cands.length) return [];
    const max = Math.min(sel.count || 1, cands.length);
    const min = sel.upTo ? 0 : max;
    const intent = sel.side === 'own' ? 'help' : (HARM_OPS.has(step.op) || (step.op === 'mod' && step.n < 0) || step.op === 'toHand' || step.op === 'inkSel') ? 'harm' : 'help';
    const pick = await this.ask(ctx.p, {kind: 'target', prompt: describeStep(step, this), options: cands.map(c => c.uid), min, max, intent, op: step.op, src: ctx.src && ctx.src.uid, step});
    const out = (pick || []).map(u => this.find(u)).filter(Boolean).map(f => f.inst);
    // Vanish: vom Gegner durch eine Aktion gewählt → verbannt
    if(ctx.isAction) for(const c of out) if(c.owner !== ctx.p && this.has(c, 'vanish')){ ctx.vanish = ctx.vanish || []; if(!ctx.vanish.includes(c)) ctx.vanish.push(c); }
    return out.filter(c => this.zoneOf(c) === 'play');
  }
  async resolve(steps, ctx){
    if(ctx.selfRef === undefined) ctx.selfRef = !((ctx.last && ctx.last.length) || ctx.other);
    ctx.last = ctx.last || (ctx.other ? [ctx.other] : []);
    if(!ctx.nested){ this._amount = 0; ctx.nested = true; }
    let prevDone = true;
    for(const st of steps){
      if(this.over) return;
      if(st.ifPrev && !prevDone) continue;
      if(st.cond && !this.condOk(st.cond, ctx.src, ctx.p)) { prevDone = false; if(st.else) await this.resolve(st.else, ctx); continue; }
      if(st.condNot && this.condOk(st.condNot, ctx.src, ctx.p)) { prevDone = false; continue; }
      if(st.may){
        const yes = await this.ask(ctx.p, {kind: 'yesno', prompt: (ctx.src ? this.def(ctx.src).full + ': ' : '') + describeStep(st, this) + '?', intent: 'may', step: st, src: ctx.src && ctx.src.uid});
        if(!yes){ prevDone = false; continue; }
      }
      prevDone = await this.step(st, ctx);
      await this.check();
    }
    if(ctx.look && ctx.look.length){ this.players[ctx.p].deck.push(...ctx.look); ctx.look = []; }
    // Verschwinden: nach Ende der Aktion verbannen, falls noch im Spiel
    if(ctx.vanish){ for(const c of ctx.vanish) if(this.zoneOf(c) === 'play'){ await this.emit({t: 'note', p: c.owner, text: this.def(c).full + ' verschwindet.'}); await this.banish(c, {}); } ctx.vanish = null; }
  }
  async step(st, ctx){
    const p = ctx.p, P = this.players[p], o = this.opp(p);
    const whoList = w => w === 'each' ? [p, o] : w === 'opp' ? [o] : w === 'otherOwner' ? [ctx.other ? ctx.other.owner : o] : w === 'refOwner' ? [ctx.last && ctx.last[0] ? ctx.last[0].owner : o] : [p];
    const N = st.nExpr ? this.count(st.nExpr, ctx.src, p, ctx.last) : st.n;
    switch(st.op){
      case 'draw': { const n1 = st.per ? (st.n || 1) * this.count(st.per, ctx.src, p, ctx.last) : N; for(const q of whoList(st.who)) await this.draw(q, n1); return n1 > 0; }
      case 'drawTo': { let any = false; for(const q of whoList(st.who)){ const n = st.n - this.players[q].hand.length; if(n > 0){ await this.draw(q, n); any = true; } } return any; }
      case 'discard': { let n0 = 0; for(const q of whoList(st.who)){ const h = this.players[q].hand.length; await this.discardChoose(q, st.n, ctx.src, st.random); n0 += h - this.players[q].hand.length; } this._amount = n0; return n0 > 0; }
      case 'discardHand': for(const q of whoList(st.who)){ const Q = this.players[q]; while(Q.hand.length){ const c = Q.hand.shift(); Q.discard.push(c); await this.emit({t: 'discard', p: q, uid: c.uid, id: c.id}); } } return true;
      case 'gainLore': { const n1 = st.per ? st.n * this.count(st.per, ctx.src, p, ctx.last) : N; for(const q of whoList(st.who || 'self')) await this.gainLore(q, n1, ctx.src); return n1 > 0; }
      case 'loseLore': { const before = this.players[o].lore; await this.loseLore(o, st.per ? st.n * this.count(st.per, ctx.src, p, ctx.last) : st.n, ctx.src); this._amount = before - this.players[o].lore; return true; }
      case 'inkTop': { let any = false; for(const q of whoList(st.who)){ const Q = this.players[q]; for(let i = 0; i < (st.n || 1); i++){ const c = Q.deck.shift(); if(!c) break; c.exerted = !!st.exerted; Q.inkwell.push(c); any = true; await this.emit({t: 'inkEffect', p: q, uid: c.uid, id: c.id}); } } return any; }
      case 'lookTop': { ctx.look = P.deck.splice(0, st.n); await this.emit({t: 'look', p, n: ctx.look.length, ids: ctx.look.map(c => c.id)}); return true; }
      case 'lookPick': {
        const ok = (ctx.look || []).filter(c => { const d = this.def(c); if(st.type === 'song') return d.sub.includes('song'); if(st.type && d.type.toLowerCase() !== st.type) return false; if(st.subtype && !this.hasSub(d, st.subtype)) return false; if(st.kw && !d.kw[st.kw]) return false; if(st.maxCost != null && d.cost > st.maxCost) return false; return true; });
        if(!ok.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: (st.max || 1) > 1 ? 'Bis zu ' + st.max + ' Karten auf die Hand nehmen' : 'Karte auf die Hand nehmen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: st.may || (st.max || 1) > 1 ? 0 : 1, max: st.max || 1});
        if(!pick || !pick.length) return false;
        for(const u of pick){ const c = ctx.look.find(x => x.uid === u); if(!c) continue; ctx.look.splice(ctx.look.indexOf(c), 1); P.hand.push(c); await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: 'Hand'}); }
        return true;
      }
      case 'lookRest': { if(ctx.look){ if(st.top) P.deck.unshift(...ctx.look); else P.deck.push(...ctx.look); ctx.look = []; } return true; }
      case 'fromDiscard': {
        const ok = P.discard.filter(c => { const d = this.def(c); if(st.type === 'song') return d.sub.includes('song'); if(st.type && d.type.toLowerCase() !== st.type) return false; if(st.subtype && !d.sub.includes(st.subtype)) return false; if(st.name && d.name.toLowerCase() !== st.name) return false; if(st.maxCost != null && d.cost > st.maxCost) return false; if(st.kw && !d.kw[st.kw]) return false; return true; });
        if(!ok.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Karte aus der Ablage wählen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: 1, max: 1});
        if(!pick || !pick.length) return false;
        const c = P.discard.find(x => x.uid === pick[0]); P.discard.splice(P.discard.indexOf(c), 1);
        if(st.to === 'inkwell'){ c.exerted = true; P.inkwell.push(c); } else if(st.to === 'deckTop') P.deck.unshift(c); else P.hand.push(c);
        await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: st.to === 'inkwell' ? 'Tintenfass' : st.to === 'deckTop' ? 'Deck' : 'Hand', from: 'Ablage'});
        return true;
      }
      case 'noop': return true;
      case 'shuffleOppDiscard': {
        const Q = this.players[o]; if(!Q.discard.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Bis zu ' + st.n + ' Karten aus der gegnerischen Ablage ins Deck mischen', cards: Q.discard.map(c => c.uid), ids: Q.discard.map(c => c.id), min: 0, max: st.n, intent: 'oppDiscard'});
        const cs = Q.discard.filter(c => (pick || []).includes(c.uid));
        for(const c of cs){ Q.discard.splice(Q.discard.indexOf(c), 1); Q.deck.push(c); await this.emit({t: 'note', p, text: this.def(c).full + ' wird ins gegnerische Deck gemischt.'}); }
        this.shuffle(Q.deck); return cs.length > 0;
      }
      case 'mostHandDiscard': {
        const mx = Math.max(this.players[p].hand.length, this.players[o].hand.length); if(!mx) return false;
        for(const q of [p, o]) if(this.players[q].hand.length === mx) await this.discardChoose(q, 1, ctx.src);
        return true;
      }
      case 'ifElse': return this.resolve(this.condOk(st.cond, ctx.src, p) ? st.then : st.else, ctx).then(() => true);
      case 'bounceToPlay': {
        const own = P.play.filter(c => this.isType(c, 'character'));
        if(!own.length) return false;
        const pick = await this.ask(p, {kind: 'target', prompt: 'Eigene Figur auf die Hand nehmen', options: own.map(c => c.uid), min: 1, max: 1, intent: 'help', op: 'toHand'});
        const t = own.find(c => c.uid === (pick || [])[0]) || own[0];
        const cost = this.def(t).cost;
        await this.step({op: 'toHand', sel: {mode: 'ref'}}, Object.assign({}, ctx, {last: [t]}));
        return this.step({op: 'playFree', type: 'character', maxCost: cost, may: true}, ctx);
      }
      case 'eachCharToInk': {
        for(const q of [p, o]){
          const Q = this.players[q], own = Q.play.filter(c => this.isType(c, 'character'));
          if(!own.length) continue;
          const pick = await this.ask(q, {kind: 'target', prompt: 'Eine deiner Figuren in den Tintenvorrat legen', options: own.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'banish'});
          const t = own.find(c => c.uid === (pick || [])[0]) || own[0];
          this.takeOut(t); t.exerted = true; Q.inkwell.push(t);
          await this.emit({t: 'inkEffect', p: q, uid: t.uid, id: t.id});
          await this.trig('leavesPlay', {p: q, inst: t});
        }
        return true;
      }
      case 'discardEither': {
        const Q = this.players[o];
        if(!Q.hand.length) return false;
        const typed = Q.hand.filter(c => this.def(c).type.toLowerCase() === st.type);
        let useType = false;
        if(typed.length) useType = await this.ask(o, {kind: 'yesno', prompt: 'Statt ' + st.n + ' Karten lieber ' + st.m + ' Aktionskarte abwerfen?', intent: 'discardEither', n: st.n, type: st.type});
        if(useType && typed.length){
          const pick = await this.ask(o, {kind: 'cards', prompt: 'Aktionskarte abwerfen', cards: typed.map(c => c.uid), ids: typed.map(c => c.id), min: 1, max: 1, intent: 'discard'});
          const c = typed.find(x => x.uid === (pick || [])[0]) || typed[0];
          Q.hand.splice(Q.hand.indexOf(c), 1); Q.discard.push(c); await this.emit({t: 'discard', p: o, uid: c.uid, id: c.id}); await this.trig('discard', {p: o, inst: c});
        } else await this.discardChoose(o, st.n, ctx.src);
        return true;
      }
      case 'mimChoice': {
        const others = P.play.filter(c => this.isType(c, 'character') && (!ctx.src || c.uid !== ctx.src.uid));
        let back = false;
        if(others.length >= st.n) back = await this.ask(p, {kind: 'yesno', prompt: st.n + ' andere eigene Figuren auf die Hand nehmen? (Nein = diese Figur verbannen)', intent: 'mimChoice'});
        if(!back){ if(ctx.src) await this.banish(ctx.src, {}); return true; }
        const pick = await this.ask(p, {kind: 'target', prompt: st.n + ' eigene Figuren auf die Hand nehmen', options: others.map(c => c.uid), min: st.n, max: st.n, intent: 'help', op: 'toHand'});
        const ts = others.filter(c => (pick || []).includes(c.uid)).slice(0, st.n);
        while(ts.length < st.n) ts.push(others.find(c => !ts.includes(c)));
        for(const t of ts) await this.step({op: 'toHand', sel: {mode: 'ref'}}, Object.assign({}, ctx, {last: [t]}));
        return true;
      }
      case 'gainLoreDiscarded': { const c = this._costDiscard; if(!c) return false; await this.gainLore(p, this.def(c).lore || 0, ctx.src); return true; }
      case 'inkToHand': {
        if(!P.inkwell.length) return false;
        this.noUndo = true;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Karte aus dem Tintenvorrat auf die Hand nehmen (optional)', cards: P.inkwell.filter(c => !c.marketing).map(c => c.uid), ids: P.inkwell.filter(c => !c.marketing).map(c => c.id), min: 0, max: 1});
        const c = P.inkwell.find(x => x.uid === (pick || [])[0]);
        if(c){ P.inkwell.splice(P.inkwell.indexOf(c), 1); c.exerted = false; P.hand.push(c); await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: 'Hand', from: 'Tintenvorrat'}); }
        if(st.exertAll) for(const x of P.inkwell) x.exerted = true;
        return true;
      }
      case 'revealMatch': {
        const others = this.all().filter(c => this.isType(c, 'character') && (!ctx.src || c.uid !== ctx.src.uid));
        if(!others.length) return false;
        const t = await this.ask(p, {kind: 'target', prompt: 'Andere Figur wählen', options: others.map(c => c.uid), min: 1, max: 1, intent: 'help'});
        const tc = others.find(c => c.uid === (t || [])[0]); if(!tc) return false;
        const nm = this.def(tc).name;
        const match = P.hand.filter(c => this.def(c).type === 'Character' && this.def(c).name === nm);
        if(!match.length) return false;
        await this.emit({t: 'reveal', p, uid: match[0].uid, id: match[0].id, to: 'Hand (gezeigt)'});
        await this.draw(p, 1); return true;
      }
      case 'handTo': {
        const q = this.active, Q = this.players[q];
        if(Q.hand.length > st.n) await this.discardChoose(q, Q.hand.length - st.n, ctx.src);
        else if(Q.hand.length < st.n) await this.draw(q, st.n - Q.hand.length);
        return true;
      }
      case 'getDrop': for(const q of whoList(st.who)){ this.players[q].drops = (this.players[q].drops || 0) + st.n; await this.emit({t: 'note', p: q, text: (q === -1 ? '' : '') + (q === p ? 'Erhält ' : 'Gegner erhält ') + st.n + ' Tintentropfen (jetzt ' + this.players[q].drops + ')'}); } return true;
      case 'lookSplit': {
        const top = ctx.look || []; if(!top.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: st.first === 'hand' ? 'Karte auf die Hand (die andere in den Tintenvorrat)' : 'Karte, die aufs Deck kommt (die andere in den Tintenvorrat)', cards: top.map(c => c.uid), ids: top.map(c => c.id), min: 1, max: 1});
        const a = top.find(c => c.uid === (pick || [])[0]) || top[0];
        if(st.first === 'hand'){ P.hand.push(a); await this.emit({t: 'reveal', p, uid: a.uid, id: a.id, to: 'Hand'}); }
        else { const onTop = await this.ask(p, {kind: 'yesno', prompt: 'Oben auf das Deck legen? (Nein = unter das Deck)', intent: 'scryTop'}); if(onTop) P.deck.unshift(a); else P.deck.push(a); }
        for(const c of top) if(c !== a){ c.exerted = true; P.inkwell.push(c); await this.emit({t: 'inkEffect', p, uid: c.uid, id: c.id}); }
        ctx.look = []; return true;
      }
      case 'readyInk': for(const c of P.inkwell) c.exerted = false; await this.emit({t: 'note', p, text: 'Alle Karten im Tintenvorrat bereit'}); return true;
      case 'discardShuffle': { const mv = P.discard.filter(c => { const d = this.def(c); if(st.type === 'song') return d.sub.includes('song'); if(st.type && d.type.toLowerCase() !== st.type) return false; if(st.subtype && !this.hasSub(d, st.subtype)) return false; return true; }); for(const c of mv){ P.discard.splice(P.discard.indexOf(c), 1); P.deck.push(c); } this.shuffle(P.deck); await this.emit({t: 'note', p, text: mv.length + ' Karte(n) aus der Ablage ins Deck gemischt'}); return mv.length > 0; }
      case 'handDisrupt': {
        const O = this.players[o];
        await this.emit({t: 'note', p, text: 'Hand des Gegners: ' + O.hand.map(c => this.def(c).full).join(', ')});
        this.noUndo = true;
        const f = st.filter, ok = O.hand.filter(c => { const d = this.def(c), t = d.type.toLowerCase(), song = d.sub.includes('song'); if(f === 'song') return song; if(f === 'non-song') return !song; if(f.startsWith('non-')) return t !== f.slice(4); return t === f; });
        if(!ok.length) return false;
        const pick = st.theirChoice ? await this.ask(o, {kind: 'cards', prompt: 'Karte zum Abwerfen wählen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: 1, max: 1, intent: 'discard'})
                                    : await this.ask(p, {kind: 'cards', prompt: 'Karte wählen, die der Gegner abwirft', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: 1, max: 1, intent: 'oppDiscard'});
        const c = ok.find(x => x.uid === (pick || [])[0]) || ok[0];
        O.hand.splice(O.hand.indexOf(c), 1); O.discard.push(c);
        await this.emit({t: 'discard', p: o, uid: c.uid, id: c.id}); await this.trig('discard', {p: o, inst: c});
        return true;
      }
      case 'seq': { await this.resolve(st.steps, ctx); return true; }
      case 'delayed': this.delayed.push({turn: this.turn, steps: st.steps, ctx: {p, src: ctx.src, last: (ctx.last || []).slice()}}); return true;
      case 'tempTrigger': {
        let bound = null;
        if(st.bind){ const ts = await this.targets(st.sel || {mode: 'ref'}, ctx, {op: 'grant'}); if(!ts.length) return false; bound = ts[0]; ctx.last = ts; }
        this.tempTrigs.push({p, turn: this.turn, specs: st.specs, steps: st.steps, srcId: bound ? bound.id : ctx.src && ctx.src.id, bound: bound ? bound.uid : null});
        if(bound) await this.emit({t: 'buff', p: bound.owner, uid: bound.uid, id: bound.id, text: 'erhält eine Fähigkeit (diesen Zug)'});
        return true;
      }
      case 'lookScry': {
        const top = ctx.look || []; if(!top.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Welche Karte kommt oben aufs Deck? (Rest unter das Deck)', cards: top.map(c => c.uid), ids: top.map(c => c.id), min: 1, max: 1});
        const keep = top.filter(c => (pick || []).includes(c.uid)), rest = top.filter(c => !keep.includes(c));
        P.deck.unshift(...keep); P.deck.push(...rest); ctx.look = []; return true;
      }
      case 'discardToDeck': {
        const all = this.players[0].discard.concat(this.players[1].discard); if(!all.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Karte aus einer Ablage wählen', cards: all.map(c => c.uid), ids: all.map(c => c.id), min: st.may ? 0 : 1, max: 1});
        const c = all.find(x => x.uid === (pick || [])[0]); if(!c) return false;
        const Q = this.players[c.owner]; Q.discard.splice(Q.discard.indexOf(c), 1);
        if(st.bottom) Q.deck.push(c); else { Q.deck.push(c); this.shuffle(Q.deck); }
        await this.emit({t: 'toDeck', p: c.owner, uid: c.uid, id: c.id}); return true;
      }
      case 'choose': { const ts = await this.targets(st.sel, ctx, {op: 'choose'}); if(!ts.length) return false; ctx.last = ts; return true; }
      case 'pflag': { const q = st.who === 'opp' ? o : p; this.pflags.push(Object.assign({p: q, flag: st.flag}, this.durUntil(st.dur, q, p))); await this.emit({t: 'note', p, text: (q === p ? 'Du' : 'Gegner') + ': ' + ({cantPlay_action: 'keine Aktionen', cantPlay_song: 'keine Lieder', cantPlay_item: 'keine Gegenstände', cantPlay_character: 'keine Figuren'})[st.flag] + ' spielbar'}); return true; }
      case 'freeMove': {
        let chars = st.ref ? (ctx.last || []).filter(c => this.zoneOf(c) === 'play' && this.isType(c, 'character') && c.owner === p) : st.self && ctx.src ? [ctx.src].filter(c => this.zoneOf(c) === 'play') : P.play.filter(c => this.isType(c, 'character'));
        let locs = st.locRef ? (ctx.last || []).filter(c => this.zoneOf(c) === 'play' && this.isType(c, 'location')) : P.play.filter(c => this.isType(c, 'location'));
        if(!chars.length || !locs.length) return false;
        if(st.may && !(await this.ask(p, {kind: 'yesno', prompt: 'Kostenlos zu einem Ort bewegen?', intent: 'freeMove'}))) return false;
        const l = locs.length === 1 ? [locs[0].uid] : await this.ask(p, {kind: 'target', prompt: 'Ort wählen', options: locs.map(c => c.uid), min: 1, max: 1, intent: 'help'});
        const li = locs.find(c => c.uid === (l || [])[0]) || locs[0];
        chars = chars.filter(c => c.loc !== li.uid); if(!chars.length) return false;
        const n = st.n || 1;
        const a = chars.length <= n ? chars.map(c => c.uid) : await this.ask(p, {kind: 'target', prompt: (n > 1 ? 'Bis zu ' + n + ' Figuren' : 'Figur') + ' zum Bewegen wählen', options: chars.map(c => c.uid), min: 1, max: n, intent: 'help'});
        const sel = chars.filter(c => (a || []).includes(c.uid)); if(!sel.length) sel.push(chars[0]);
        for(const ci of sel.slice(0, n)){ ci.loc = li.uid; await this.emit({t: 'move', p, uid: ci.uid, id: ci.id, loc: li.uid, locId: li.id}); await this.trig('moves', {p, inst: ci, other: li}); }
        return true;
      }
      case 'gainLoreLoc': {
        let L = null;
        if(st.of === 'other') L = ctx.other; else { const c = (ctx.last || [])[0]; if(c && c.loc) L = (this.find(c.loc) || {}).inst; }
        if(!L || !this.isType(L, 'location')) return false;
        await this.gainLore(p, this.loreOf(L), ctx.src); return true;
      }
      case 'divebomb': {
        const rk = P.play.filter(c => this.isType(c, 'character') && this.has(c, 'reckless'));
        if(!rk.length) return false;
        const pick = await this.ask(p, {kind: 'target', prompt: 'Eigene Figur mit Impulsiv verbannen', options: rk.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'payBanish'});
        const r = rk.find(c => c.uid === (pick || [])[0]) || rk[0]; const sv = this.str(r);
        await this.banish(r, {});
        const ts = this.all().filter(c => this.isType(c, 'character') && this.str(c) < sv && this.canTarget(c, p));
        if(!ts.length) return true;
        const tp = await this.ask(p, {kind: 'target', prompt: 'Figur mit weniger Stärke verbannen', options: ts.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'banish'});
        const t = ts.find(c => c.uid === (tp || [])[0]) || ts[0];
        await this.banish(t, {}); return true;
      }
      case 'exertSameName': {
        const ts = this.players[o].play.filter(c => this.isType(c, 'character') && this.canTarget(c, p));
        if(!ts.length) return false;
        const tp = await this.ask(p, {kind: 'target', prompt: 'Gegnerische Figur erschöpfen (und alle gleichnamigen)', options: ts.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'exert'});
        const t = ts.find(c => c.uid === (tp || [])[0]) || ts[0]; const nm = this.def(t).name;
        for(const c of this.players[o].play) if(this.isType(c, 'character') && (c === t || this.def(c).name === nm)){ c.exerted = true; await this.emit({t: 'exert', p: o, uid: c.uid, id: c.id}); }
        return true;
      }
      case 'bounceItemStr': {
        const mx = ctx.src ? this.str(ctx.src) : 0;
        const ts = this.all().filter(c => this.isType(c, 'item') && this.def(c).cost <= mx && this.canTarget(c, p));
        if(!ts.length) return false;
        const tp = await this.ask(p, {kind: 'target', prompt: 'Gegenstand auf die Hand zurückgeben', options: ts.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'toHand'});
        const t = ts.find(c => c.uid === (tp || [])[0]) || ts[0];
        return this.step({op: 'toHand', sel: {mode: 'ref'}}, Object.assign({}, ctx, {last: [t]}));
      }
      case 'drawPerHere': {
        const n = ctx.src ? P.play.filter(c => c.loc === ctx.src.uid).length : 0; if(!n) return false;
        if(st.may && !(await this.ask(p, {kind: 'yesno', prompt: n + ' Karte(n) ziehen?', intent: 'draw', n}))) return false;
        await this.draw(p, n); return true;
      }
      case 'revealMulti': {
        const top = P.deck.splice(0, st.n); if(!top.length) return false;
        await this.emit({t: 'look', p, n: top.length, ids: top.map(c => c.id), reveal: true});
        const ok = top.filter(c => { const d = this.def(c); return d.type.toLowerCase() === st.type && d.cost <= st.maxCost; });
        const pick = ok.length ? await this.ask(p, {kind: 'cards', prompt: 'Karten auf die Hand nehmen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: 0, max: ok.length}) : [];
        for(const c of top){ if((pick || []).includes(c.uid)){ P.hand.push(c); await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: 'Hand', from: 'Deck'}); } else P.deck.push(c); }
        return true;
      }
      case 'nameReveal': {
        const names = [...new Set(P.deck.concat(P.hand, P.discard, P.play, P.inkwell).map(c => this.def(c).full))].sort();
        if(!P.deck.length) return false;
        const pick = await this.ask(p, {kind: 'option', prompt: 'Karte benennen', options: names, steps: names.map(() => []), intent: 'nameCard'});
        const nm = names[pick || 0];
        const c = P.deck[0], d = this.def(c);
        await this.emit({t: 'note', p, text: 'Benannt: ' + nm});
        await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: d.full === nm ? 'Hand' : 'oben aufs Deck', from: 'Deck'});
        if(d.full === nm){ P.deck.shift(); P.hand.push(c); }
        return true;
      }
      case 'replaySong': {
        const song = ctx.other; if(!song) return false;
        if(!st.now){ (this._replay = this._replay || []).push({song, p, src: ctx.src}); return true; }
        if(!P.discard.includes(song)) return false;
        if(!(await this.ask(p, {kind: 'yesno', prompt: this.def(song).full + ' noch einmal kostenlos spielen?', intent: 'playFree'}))) return false;
        await this.playCard(p, song, {free: true});
        const i = P.discard.indexOf(song); if(i >= 0){ P.discard.splice(i, 1); P.deck.push(song); await this.emit({t: 'toDeck', p, uid: song.uid, id: song.id}); }
        return true;
      }
      case 'boostUnder': {
        const opts = P.play.filter(c => this.def(c).kw.boost); if(!opts.length || !P.deck.length) return false;
        const a = await this.ask(p, {kind: 'target', prompt: 'Karte unter welche Karte mit Stärken legen?', options: opts.map(c => c.uid), min: 1, max: 1, intent: 'help'});
        const t = opts.find(c => c.uid === (a || [])[0]) || opts[0]; t.under.push(P.deck.shift().id); t.boosted++;
        await this.emit({t: 'boost', p, uid: t.uid, id: t.id}); await this.trig('under', {p, inst: t}); return true;
      }
      case 'tutor': {
        const ok = P.deck.filter(c => { const d = this.def(c); if(st.type === 'song') { if(!d.sub.includes('song')) return false; } else if(st.type && d.type.toLowerCase() !== st.type) return false; if(st.subtype && !this.hasSub(d, st.subtype)) return false; if(st.name && d.name.toLowerCase() !== st.name) return false; if(st.maxCost != null && d.cost > st.maxCost) return false; return true; });
        let got = null;
        if(ok.length){ const pick = await this.ask(p, {kind: 'cards', prompt: 'Karte aus dem Deck suchen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: 0, max: 1}); got = ok.find(c => c.uid === (pick || [])[0]); }
        if(got){ P.deck.splice(P.deck.indexOf(got), 1); P.hand.push(got); await this.emit({t: 'reveal', p, uid: got.uid, id: got.id, to: 'Hand', from: 'Deck'}); }
        this.shuffle(P.deck);
        return !!got;
      }
      case 'unlessBottom': {
        const opts = this.candidates({mode: 'chosen', side: 'opp', types: ['character']}, ctx);
        if(!opts.length) return false;
        const pick = await this.ask(p, {kind: 'target', prompt: 'Gegnerische Figur wählen (Gegner legt sie unters Deck oder du ziehst ' + st.n + ')', options: opts.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: 'toDeck'});
        const t = opts.find(c => c.uid === (pick || [])[0]); if(!t) return false;
        const yes = await this.ask(o, {kind: 'yesno', prompt: '„' + this.def(t).full + '“ unter dein Deck legen? Sonst zieht der Gegner ' + st.n + ' Karten.', intent: 'unlessBottom', uid: t.uid, n: st.n});
        if(yes) await this.step({op: 'toDeckBottom', sel: {mode: 'ref'}}, Object.assign({}, ctx, {last: [t]}));
        else await this.draw(p, st.n);
        return true;
      }
      case 'payInk': { if(this.readyInk(p) < st.n) return false; await this.payInk(p, st.n); return true; }
      case 'revealTop': {
        if(st.who === 'each'){ let any = false; for(const q of [p, o]){ const r = await this.step(Object.assign({}, st, {who: 'self'}), Object.assign({}, ctx, {p: q})); any = any || r; } return any; }
        const c = P.deck[0]; if(!c) return false;
        const d = this.def(c);
        const hit = (!st.type || (st.type === 'song' ? d.sub.includes('song') : d.type.toLowerCase() === st.type)) && (!st.subtype || d.sub.includes(st.subtype));
        await this.emit({t: 'reveal', p, uid: c.uid, id: c.id, to: hit ? 'Hand' : (st.other === 'top' ? 'oben aufs Deck' : 'unter das Deck'), from: 'Deck'});
        P.deck.shift();
        if(hit && st.play){
          const go = st.may === false ? true : await this.ask(p, {kind: 'yesno', prompt: d.full + ' kostenlos ausspielen?', intent: 'playFree', id: c.id});
          if(go){ P.hand.push(c); await this.playCard(p, c, {free: true}); if(st.exerted && this.zoneOf(c) === 'play') c.exerted = true; return true; }
          P.deck.unshift(c); return false;
        }
        if(hit) P.hand.push(c); else if(st.other === 'top') P.deck.unshift(c); else P.deck.push(c);
        return hit;
      }
      case 'scry': {
        const top = P.deck.splice(0, st.n); if(!top.length) return false;
        const pick = await this.ask(p, {kind: 'cards', intent: 'scry', prompt: top.length === 1 ? 'Oberste Karte: oben lassen oder unter das Deck?' : 'Welche Karten bleiben oben? (Rest kommt unter das Deck)', cards: top.map(c => c.uid), ids: top.map(c => c.id), min: 0, max: top.length});
        const keep = top.filter(c => (pick || []).includes(c.uid)), rest = top.filter(c => !keep.includes(c));
        P.deck.unshift(...keep); P.deck.push(...rest);
        await this.emit({t: 'note', p, text: keep.length + ' oben, ' + rest.length + ' unter das Deck.'});
        return true;
      }
      case 'chooseOne': {
        // Optionen ohne mögliche Ziele dürfen nicht gewählt werden (es muss möglichst viel passieren)
        const feasible = o => { const f = o.steps[0]; if(!f || !f.sel || f.sel.mode !== 'chosen') return true; try { return this.candidates(f.sel, ctx).length > 0; } catch(e){ return true; } };
        let opts = st.options.filter(feasible); if(!opts.length) opts = st.options;
        const pick = opts.length === 1 ? 0 : await this.ask(p, {kind: 'option', prompt: 'Wähle eine Option', options: opts.map(o => o.label), steps: opts.map(o => o.steps), src: ctx.src && ctx.src.uid});
        const o = opts[pick || 0];
        await this.emit({t: 'note', p, text: 'Gewählt: ' + o.label});
        await this.resolve(o.steps, Object.assign({}, ctx, {look: null}));
        return true;
      }
      case 'nextCostRed': if(st.countChars){ const n = P.play.filter(c => this.isType(c, 'character')).length; if(!n) return false; P.nextRed.push({n, what: st.what}); await this.emit({t: 'note', p, text: 'Die nächste Figur kostet ' + n + ' weniger.'}); return true; } P.nextRed.push({n: st.n, what: st.what}); await this.emit({t: 'note', p, text: 'Die nächste Karte (' + st.what + ') kostet ' + st.n + ' weniger.'}); return true;
      case 'mill': for(let i = 0; i < st.n && P.deck.length; i++){ const c = P.deck.shift(); P.discard.push(c); await this.emit({t: 'discard', p, uid: c.uid, id: c.id, mill: true}); } return true;
      case 'inkFromHand': {
        const ok = P.hand.filter(c => c !== (ctx.src || {}));
        if(!ok.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Karte in den Tintenvorrat legen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: st.may ? 0 : 1, max: 1, intent: 'discard'});
        if(!pick || !pick.length) return false;
        const c = P.hand.find(x => x.uid === pick[0]); P.hand.splice(P.hand.indexOf(c), 1); c.exerted = !!st.exerted; P.inkwell.push(c);
        await this.emit({t: 'inkEffect', p, uid: c.uid, id: c.id}); return true;
      }
      case 'revealHand': { const O = this.players[o]; await this.emit({t: 'note', p, text: 'Hand des Gegners: ' + O.hand.map(c => this.def(c).full).join(', ')}); return true; }
      case 'playFree': {
        const src = st.from === 'discard' ? P.discard : P.hand;
        const ok = src.filter(c => { const d = this.def(c); if(st.type === 'song') { if(!d.sub.includes('song')) return false; } else if(st.type && d.type.toLowerCase() !== st.type) return false; if(st.subtype && !d.sub.includes(st.subtype)) return false; if(st.maxCost != null && d.cost > st.maxCost) return false; return true; });
        if(!ok.length) return false;
        const pick = await this.ask(p, {kind: 'cards', prompt: 'Kostenlos ausspielen', cards: ok.map(c => c.uid), ids: ok.map(c => c.id), min: st.may ? 0 : 1, max: 1});
        if(!pick || !pick.length) return false;
        const played = ok.find(c => c.uid === pick[0]);
        await this.playCard(p, played, {free: true});
        if(this.zoneOf(played) === 'play') ctx.last = [played];
        return true;
      }
      case 'moveDamage': {
        const from = await this.targets(Object.assign({}, st.from), ctx, {op: 'heal'});
        const a = from[0]; if(!a || !a.damage) return false;
        const to = await this.targets(Object.assign({}, st.to), ctx, {op: st.to.mode === 'self' ? 'heal' : 'damage', n: st.n});
        const b = to[0]; if(!b) return false;
        const n = Math.min(st.n, a.damage); a.damage -= n; b.damage += n;
        await this.emit({t: 'heal', p: a.owner, uid: a.uid, id: a.id, n}); await this.emit({t: 'damage', p: b.owner, uid: b.uid, id: b.id, n});
        return true;
      }
      case 'oppChoose': {
        const own = this.players[o].play.filter(c => this.isType(c, 'character') && (!st.ready || !c.exerted));
        if(!own.length) return false;
        const pick = await this.ask(o, {kind: 'target', prompt: 'Wähle eine deiner Figuren: ' + ({banish: 'wird verbannt', exert: 'wird erschöpft', toHand: 'geht auf die Hand', damage: 'erhält ' + st.n + ' Schaden'})[st.act], options: own.map(c => c.uid), min: 1, max: 1, intent: 'harm', op: st.act, step: st});
        const t = own.find(c => c.uid === (pick || [])[0]) || own[0];
        if(st.act === 'banish') await this.banish(t, {});
        else if(st.act === 'exert'){ t.exerted = true; await this.emit({t: 'exert', p: o, uid: t.uid, id: t.id}); }
        else if(st.act === 'damage') await this.damage(t, st.n, {src: ctx.src});
        else if(st.act === 'toHand') await this.step({op: 'toHand', sel: {mode: 'ref'}}, Object.assign({}, ctx, {last: [t]}));
        return true;
      }
      case 'manual': {
        await this.emit({t: 'manual', p, uid: ctx.src && ctx.src.uid, id: ctx.src && ctx.src.id, text: st.text, full: ctx.text});
        await this.ask(p, {kind: 'manual', text: st.text, full: ctx.text, src: ctx.src && ctx.src.uid, srcId: ctx.src && ctx.src.id});
        return true;
      }
    }
    // Zielbasierte Effekte
    const ts = await this.targets(st.sel, ctx, st);
    ctx.selfRef = false;
    if(!ts.length) return false;
    ctx.last = ts;
    for(const t of ts){
      if(this.over) return true;
      if(st.alt){
        const d = this.def(t), f = st.alt.filter;
        if((f.name && d.name.toLowerCase() === f.name) || (f.subtype && this.hasSub(d, f.subtype)) || (f.damaged === true && t.damage > 0) || (f.damaged === false && !t.damage) || (f.exerted && t.exerted)){
          const alt = Object.assign({}, st.alt.step); if(alt.sel && (alt.sel.mode === 'self' || alt.sel.mode === 'ref')) alt.sel = {mode: 'ref'};
          await this.step(alt, Object.assign({}, ctx, {last: [t]}));
          continue;
        }
      }
      switch(st.op){
        case 'damage': await this.damage(t, st.nExpr ? this.count(st.nExpr, ctx.src, p, ctx.last) : st.per ? st.n * this.count(st.per, ctx.src, p, ctx.last) : st.n, {counters: st.counters, src: ctx.src, byAction: ctx.isAction ? p : (ctx.byAction != null ? ctx.byAction : undefined)}); break;
        case 'heal': { const n = Math.min(t.damage, st.per ? st.n * this.count(st.per, ctx.src, p, ctx.last) : st.n); t.damage -= n; this._amount = (this._amount || 0) + n; if(n){ await this.emit({t: 'heal', p: t.owner, uid: t.uid, id: t.id, n}); await this.trig('heal', {p, inst: t, n}); } break; }
        case 'banish': await this.banish(t, {}); break;
        case 'toHand': { const from = this.takeOut(t); this.players[t.owner].hand.push(t); await this.emit({t: 'toHand', p: t.owner, uid: t.uid, id: t.id}); if(from === 'play'){ await this.trig('returnedToHand', {p: t.owner, inst: t}); await this.trig('leavesPlay', {p: t.owner, inst: t}); } break; }
        case 'toDeckBottom': { const from = this.takeOut(t); this.players[t.owner].deck.push(t); await this.emit({t: 'toDeck', p: t.owner, uid: t.uid, id: t.id}); if(from === 'play') await this.trig('leavesPlay', {p: t.owner, inst: t}); break; }
        case 'toDeckTop': { const from = this.takeOut(t); this.players[t.owner].deck.unshift(t); await this.emit({t: 'toDeck', p: t.owner, uid: t.uid, id: t.id, top: true}); if(from === 'play') await this.trig('leavesPlay', {p: t.owner, inst: t}); break; }
        case 'toDeck': { const from = this.takeOut(t); const Q = this.players[t.owner]; Q.deck.push(t); this.shuffle(Q.deck); await this.emit({t: 'toDeck', p: t.owner, uid: t.uid, id: t.id}); if(from === 'play') await this.trig('leavesPlay', {p: t.owner, inst: t}); break; }
        case 'inkSel': { const from = this.takeOut(t); t.exerted = !!st.exerted; this.players[t.owner].inkwell.push(t); await this.emit({t: 'inkEffect', p: t.owner, uid: t.uid, id: t.id}); if(from === 'play') await this.trig('leavesPlay', {p: t.owner, inst: t}); break; }
        case 'ready': t.exerted = false; await this.emit({t: 'ready', p: t.owner, uid: t.uid, id: t.id}); await this.trig('readied', {p: t.owner, inst: t}); break;
        case 'exert': t.exerted = true; await this.emit({t: 'exert', p: t.owner, uid: t.uid, id: t.id}); break;
        case 'mod': {
          this.addMod(t, {stat: st.stat, n: st.per ? st.n * this.count(st.per, ctx.src, p, ctx.last) : st.n}, st.dur, p);
          if(st.also) this.addMod(t, {stat: st.also.stat, n: st.also.n}, st.dur, p);
          await this.emit({t: 'buff', p: t.owner, uid: t.uid, id: t.id, text: fmtMod(st)});
          break;
        }
        case 'grant': this.addMod(t, {kw: st.kw, v: st.v}, st.dur, p); await this.emit({t: 'buff', p: t.owner, uid: t.uid, id: t.id, text: 'erhält ' + kwDe(st.kw, st.v)}); break;
        case 'restrict': for(const w of st.what) this.addMod(t, {flag: 'cant' + w[0].toUpperCase() + w.slice(1), v: true}, st.dur === 'perm' ? 'theirNext' : st.dur, p);
          await this.emit({t: 'buff', p: t.owner, uid: t.uid, id: t.id, text: 'kann nicht ' + st.what.map(w => ({quest: 'erkunden', challenge: 'herausfordern', ready: 'bereit gemacht werden'})[w]).join(' / ')}); break;
      }
    }
    return true;
  }
  async discardChoose(p, n, src, random, type){
    const P = this.players[p]; let last = null;
    const pool = () => type ? P.hand.filter(c => type === 'song' ? this.def(c).sub.includes('song') : this.def(c).type.toLowerCase() === type) : P.hand;
    for(let i = 0; i < n && pool().length; i++){
      let c; const H = pool();
      if(random) c = H[Math.floor(this.rand() * H.length)];
      else { const pick = await this.ask(p, {kind: 'cards', prompt: type ? 'Karte abwerfen (' + type + ')' : 'Karte abwerfen', cards: H.map(c => c.uid), ids: H.map(c => c.id), min: 1, max: 1, intent: 'discard'}); c = H.find(x => x.uid === (pick || [])[0]) || P.hand[0]; }
      P.hand.splice(P.hand.indexOf(c), 1); P.discard.push(c); last = c;
      await this.emit({t: 'discard', p, uid: c.uid, id: c.id});
      await this.trig('discard', {p, inst: c});
    }
    return last;
  }

  /* ---------- Manuelle Korrekturen (Werkzeugkasten) ---------- */
  async manualEdit(p, op, uid, n){
    const f = uid != null ? this.find(uid) : null, c = f && f.inst;
    switch(op){
      case 'damage+': c.damage += (n || 1); break;
      case 'damage-': c.damage = Math.max(0, c.damage - (n || 1)); break;
      case 'banish': await this.banish(c, {}); break;
      case 'exert': c.exerted = true; break;
      case 'ready': c.exerted = false; break;
      case 'toHand': if(f.zone === 'play'){ f.p.play.splice(f.p.play.indexOf(c), 1); c.damage = 0; c.exerted = false; } else if(f.zone === 'discard') f.p.discard.splice(f.p.discard.indexOf(c), 1); else return; f.p.hand.push(c); break;
      case 'draw': await this.draw(p, 1); break;
      case 'lore+': await this.gainLore(p, n || 1); break;
      case 'lore-': await this.loseLore(p, n || 1); break;
      case 'oppLore-': await this.loseLore(this.opp(p), n || 1); break;
      case 'discardCard': if(f.zone === 'hand'){ f.p.hand.splice(f.p.hand.indexOf(c), 1); f.p.discard.push(c); } break;
    }
    await this.emit({t: 'manualEdit', p, op, uid, id: c && c.id});
    await this.check();
  }
}

/* ---------- Texte für Anzeige ---------- */
const KW_DE = {adventurous: 'Abenteuerlustig', rush: 'Rasant', evasive: 'Wendig', bodyguard: 'Beschützen', ward: 'Behütet', support: 'Unterstützen', reckless: 'Impulsiv', vanish: 'Verschwinden', alert: 'Alarmiert', challenger: 'Herausfordern', resist: 'Robust', singer: 'Singen', singTogether: 'Gemeinsam singen', shift: 'Gestaltwandel', boost: 'Stärken', challengeReady: 'darf bereite Figuren herausfordern', cantBeChallenged: 'kann nicht herausgefordert werden'};
function kwDe(k, v){ return (KW_DE[k] || k) + (typeof v === 'number' ? ' +' + v : ''); }
function fmtMod(st){ const nm = {s: 'Stärke', w: 'Willenskraft', l: 'Legende'}; let t = (st.n > 0 ? '+' : '') + st.n + ' ' + nm[st.stat]; if(st.also) t += ', ' + (st.also.n > 0 ? '+' : '') + st.also.n + ' ' + nm[st.also.stat]; return t + (st.dur === 'turn' ? ' (diesen Zug)' : ''); }
function describeStep(st, g){
  const s = st.sel || {};
  const what = s.side === 'opp' ? 'gegnerische Figur' : s.side === 'own' ? 'eigene Figur' : 'Figur';
  switch(st.op){
    case 'damage': return st.n + ' Schaden an ' + what;
    case 'heal': return 'Bis zu ' + st.n + ' Schaden entfernen von ' + what;
    case 'banish': return what + ' verbannen';
    case 'toHand': return what + ' auf die Hand zurück';
    case 'toDeck': return what + ' ins Deck mischen';
    case 'ready': return what + ' bereitmachen';
    case 'exert': return what + ' erschöpfen';
    case 'mod': return what + ': ' + fmtMod(st);
    case 'grant': return what + ' erhält ' + kwDe(st.kw, st.v);
    case 'restrict': return what + ' einschränken';
    case 'draw': return st.n + ' Karte(n) ziehen';
    case 'discard': return st.n + ' Karte(n) abwerfen';
    case 'gainLore': return st.n + ' Legende erhalten';
    case 'loseLore': return 'Gegner verliert ' + st.n + ' Legende';
    case 'inkTop': return 'Oberste Deckkarte in den Tintenvorrat';
    case 'inkSel': return what + ' in den Tintenvorrat';
    case 'fromDiscard': return 'Karte aus der Ablage holen';
    case 'lookPick': return 'Karte auf die Hand nehmen';
    case 'manual': return 'Effekt von Hand ausführen';
    default: return st.op;
  }
}

G.RULES = {Game, describeStep, kwDe, WIN_LORE, MKT_ID};
})(typeof window !== 'undefined' ? window : globalThis);
