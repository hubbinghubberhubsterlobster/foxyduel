'use strict';
/* =========================================================
   Foxyduel – Bot (Heuristik)
   Tinte → Lieder singen → Karten ausspielen → gute Herausforderungen
   → Questen → Fähigkeiten → Zug beenden.
   ========================================================= */
(function(G){

function value(g, inst){
  const d = g.def(inst);
  if(d.type === 'Character') return g.loreOf(inst) * 2.2 + g.str(inst) * 0.7 + Math.max(0, g.wp(inst) - inst.damage) * 0.6 + d.cost * 0.4 + (d.kw.evasive ? 1 : 0) + (d.kw.ward ? 0.5 : 0);
  if(d.type === 'Location') return (d.lore || 0) * 2.5 + d.cost * 0.5;
  return d.cost * 0.8 + 0.5;
}
function defValue(d){
  if(d.type === 'Character') return (d.lore || 0) * 2.2 + (d.str || 0) * 0.7 + (d.wp || 0) * 0.6 + d.cost * 0.4;
  return d.cost * 0.8;
}

// Schätzt den Nutzen einer Effektliste für Spieler p
function evalSteps(g, steps, p, src){
  let v = 0;
  const ctx = {p, src};
  for(const st of steps || []){
    const sel = st.sel;
    const cands = sel && sel.mode !== 'self' && sel.mode !== 'ref' ? g.candidates(sel, ctx) : [];
    const opp = cands.filter(c => c.owner !== p), own = cands.filter(c => c.owner === p);
    switch(st.op){
      case 'draw': v += st.who === 'opp' ? -1.2 * st.n : st.who === 'each' ? 0.2 : 1.4 * st.n; break;
      case 'discard': v += st.who === 'opp' ? 1.2 * st.n : st.who === 'each' ? 0 : -0.8 * st.n; break;
      case 'gainLore': v += 2 * st.n; break;
      case 'loseLore': v += 1.6 * Math.min(st.n, g.players[1 - p].lore); break;
      case 'inkTop': v += 1.2; break;
      case 'fromDiscard': v += g.players[p].discard.length ? 1.5 : 0; break;
      case 'lookTop': case 'lookPick': v += 0.8; break;
      case 'damage': {
        const killVal = c => (c.damage + st.n >= g.wp(c) ? value(g, c) + 1 : st.n * 0.4);
        if(sel.mode === 'all') v += opp.reduce((a, c) => a + killVal(c), 0) - own.reduce((a, c) => a + killVal(c), 0);
        else if(sel.mode === 'self') v -= 0.5;
        else v += opp.length ? Math.max(...opp.map(killVal)) : (st.may || sel.upTo ? 0 : -2);
        break;
      }
      case 'banish':
        if(sel.mode === 'all') v += opp.reduce((a, c) => a + value(g, c), 0) - own.reduce((a, c) => a + value(g, c), 0);
        else if(sel.mode === 'self') v -= 1;
        else v += opp.length ? Math.max(...opp.map(c => value(g, c))) : (own.length && !st.may ? -Math.min(...own.map(c => value(g, c))) : 0);
        break;
      case 'toHand': case 'toDeck': case 'toDeckTop': case 'inkSel':
        if(sel.mode === 'self') v += st.op === 'toHand' ? -0.5 : -1;
        else if(sel.side === 'own') v += 0.3;
        else v += opp.length ? Math.max(...opp.map(c => value(g, c))) * 0.7 : 0;
        break;
      case 'exert': v += opp.filter(c => !c.exerted).length ? 0.8 : 0; break;
      case 'ready': v += own.filter(c => c.exerted).length || sel.mode === 'self' ? 1.2 : 0; break;
      case 'heal': v += own.some(c => c.damage) ? Math.min(st.n, Math.max(...own.map(c => c.damage))) * 0.5 : 0; break;
      case 'mod': v += st.n > 0 ? (own.length || sel.mode === 'self' ? 0.2 * st.n + (st.stat === 'l' ? st.n * 1.5 : 0) : 0) : (opp.length ? 0.3 * -st.n : 0); break;
      case 'grant': v += own.length || sel.mode === 'self' ? 0.4 : 0; break;
      case 'restrict': v += opp.length ? 0.8 : 0; break;
      case 'manual': v += 0; break;
      case 'chooseOne': v += Math.max(...st.options.map(o => evalSteps(g, o.steps, p, src))); break;
      case 'nextCostRed': v += 0.8; break;
      case 'playFree': v += 2.5; break;
      case 'moveDamage': v += 1; break;
      case 'getDrop': v += st.who === 'each' ? 0.3 : 1.1 * st.n; break;
      case 'lookSplit': v += 1.5; break;
      case 'inkToHand': v -= 3; break;
      case 'oppChoose': v += g.players[1 - p].play.some(c => g.isType(c, 'character')) ? 2 : 0; break;
      case 'toDeckBottom': v += opp.length ? Math.max(...opp.map(c => value(g, c))) * 0.8 : 0; break;
      case 'mill': v -= 0.2 * st.n; break;
      case 'unlessBottom': v += g.players[1 - p].play.some(c => g.isType(c, 'character')) ? 2 : 0; break;
      case 'inkFromHand': v += 1; break;
    }
  }
  return v;
}

class Bot {
  constructor(){ this.isBot = true; this.tried = new Set(); this.turnSeen = -1; }
  async decide(g, p){
    if(this.turnSeen !== g.turn){ this.turnSeen = g.turn; this.tried = new Set(); }
    const L = g.legal(p).filter(a => !this.tried.has(JSON.stringify(a)));
    const pick = a => { this.tried.add(JSON.stringify(a)); return a; };
    const P = g.players[p], O = g.players[1 - p];
    const byType = t => L.filter(a => a.type === t);

    // 1) Tinte
    const inks = byType('ink');
    if(inks.length && (P.inkwell.length < 7 || P.hand.length >= 4)){
      const names = {};
      for(const c of P.hand){ const d = g.def(c); names[d.name] = (names[d.name] || 0) + 1; }
      const keep = a => { const c = g.find(a.uid).inst, d = g.def(c); let k = defValue(d); if(names[d.name] > 1) k -= 2; if(d.cost > P.inkwell.length + 3) k -= 2; if(!d.auto) k -= 1.5; if(d.type === 'Action' && evalSteps(g, d.action.steps, p) <= 0) k -= 2; return k; };
      inks.sort((a, b) => keep(a) - keep(b));
      return pick(inks[0]);
    }

    // 2) Lieder kostenlos singen
    for(const a of byType('sing')){
      const d = g.def(g.find(a.uid).inst);
      if(evalSteps(g, d.action.steps, p) > 1.5) return pick(a);
    }

    // 3) Karten spielen (teuerste sinnvolle zuerst)
    const plays = byType('play').concat(byType('shift')).map(a => {
      const c = g.find(a.uid).inst, d = g.def(c);
      let v;
      if(d.type === 'Action') v = evalSteps(g, d.action.steps, p) - (d.sub.includes('song') ? 0.3 : 0);
      else if(d.type === 'Character'){
        v = defValue(d) + 1;
        const play = d.abil.filter(x => x.kind === 'triggered' && x.on && x.on.some(sp => sp.ev === 'play' && sp.who === 'self'));
        for(const ab of play) v += evalSteps(g, ab.steps, p, null);
        if(a.type === 'shift') v += 2;
      } else v = defValue(d) + 1;
      return {a, v, cost: a.cost};
    }).filter(x => x.v > 0.5);
    if(plays.length){
      plays.sort((x, y) => (y.cost * 1.5 + y.v) - (x.cost * 1.5 + x.v));
      return pick(plays[0].a);
    }

    // 4) Herausfordern, wenn lohnend
    const ch = byType('challenge').map(a => {
      const att = g.find(a.uid).inst, tgt = g.find(a.target).inst;
      const aStr = g.str(att) + (+g.has(att, 'challenger') || 0);
      const isLoc = g.isType(tgt, 'location');
      const dStr = isLoc ? 0 : g.str(tgt);
      const toT = Math.max(0, aStr - (+g.has(tgt, 'resist') || 0)), toA = Math.max(0, dStr - (+g.has(att, 'resist') || 0));
      const tDies = tgt.damage + toT >= g.wp(tgt), aDies = att.damage + toA >= g.wp(att);
      let s = tDies ? value(g, tgt) + (isLoc ? g.loreOf(tgt) * 2 : 0) : toT * 0.25;
      if(aDies) s -= value(g, att);
      // Questen wäre die Alternative
      if(!g.has(att, 'reckless') && !g.has(att, 'cantQuest')) s -= g.loreOf(att) * 1.6;
      return {a, s};
    }).filter(x => x.s > 0.3).sort((x, y) => y.s - x.s);
    if(ch.length) return pick(ch[0].a);

    // 5) Fähigkeiten von Gegenständen/Orten
    for(const a of byType('activate')){
      const c = g.find(a.uid).inst, d = g.def(c), ab = g.abilitiesOf(c)[a.idx];
      if(!ab.ok) continue;
      if(d.type === 'Character' && g.loreOf(c) > 0 && ab.cost.exert) continue;
      if(evalSteps(g, ab.steps, p, c) - ab.cost.ink * 0.5 - (ab.cost.banishSelf ? value(g, c) : 0) > 0.5) return pick(a);
    }

    // 6) Questen
    const q = byType('quest').sort((x, y) => g.loreOf(g.find(y.uid).inst) - g.loreOf(g.find(x.uid).inst));
    if(q.length) return pick(q[0]);

    // 7) Restliche Herausforderungen (Pflicht bei Leichtsinn)
    const reck = byType('challenge').find(a => g.has(g.find(a.uid).inst, 'reckless'));
    if(reck) return pick(reck);

    return {type: 'end'};
  }

  async choose(req, g){
    const p = req.p != null ? req.p : g.active;
    switch(req.kind){
      case 'mulligan': {
        const low = req.cards.filter(c => g.def(c).cost <= 3).length;
        return low >= 2 ? req.cards.filter(c => g.def(c).cost >= 6).map(c => c.uid) : req.cards.filter(c => g.def(c).cost >= 5).map(c => c.uid);
      }
      case 'yesno':
        if(req.intent === 'bodyguard') return false;
        if(req.intent === 'scryTop') return true;
        if(req.intent === 'unlessBottom'){ const f = g.find(req.uid); return f ? value(g, f.inst) < 2.8 * req.n * 0.6 : true; }
        if(req.step) return evalSteps(g, [Object.assign({}, req.step, {may: false})], this.ownerOf(g, req), null) >= 0;
        return true;
      case 'target': {
        const owner = this.ownerOf(g, req);
        const opts = req.options.map(u => g.find(u).inst);
        if(req.intent === 'sing'){
          const s = opts.slice().sort((a, b) => g.def(b).cost - g.def(a).cost); const out = []; let sum = 0;
          for(const c of s){ if(sum >= req.need) break; out.push(c.uid); sum += g.def(c).cost; }
          return out;
        }
        const harm = req.intent === 'harm';
        const sc = c => {
          let v = value(g, c);
          if(req.op === 'damage' && req.step && c.damage + req.step.n >= g.wp(c)) v += 5;
          if(req.op === 'heal') v = c.damage;
          if(req.op === 'ready') v = c.exerted ? value(g, c) : -1;
          if(req.op === 'support') v = c.exerted ? -1 : g.loreOf(c) + g.str(c);
          // Effekte ohne Wirkung vermeiden (schon erschöpft / unbeschädigt …)
          if(req.op === 'exert' && c.exerted) v = harm ? -60 : v;
          if((req.op === 'heal' || req.op === 'moveDamageFrom') && !c.damage) v = -60;
          const mine = c.owner === owner;
          if(v <= -60) return -60;
          return harm ? (mine ? -100 - v : v) : (mine ? v : -100 - v);
        };
        const sorted = opts.slice().sort((a, b) => sc(b) - sc(a));
        let n = Math.max(req.min, Math.min(req.max, sorted.filter(c => sc(c) > -50).length || req.min));
        if(req.min === 0 && sorted.length && sc(sorted[0]) <= -50) n = 0;
        return sorted.slice(0, n).map(c => c.uid);
      }
      case 'cards': {
        const items = req.cards.map((u, i) => ({u, d: g.defs.get(req.ids[i])}));
        if(req.intent === 'scry'){ const ink = g.players[req.p != null ? req.p : g.active].inkwell.length; return items.filter(x => x.d.cost <= ink + 1 && defValue(x.d) >= 2).map(x => x.u); }
        items.sort((a, b) => defValue(b.d) - defValue(a.d));
        if(req.min === 0 && req.intent === 'discard' && /Tintenfass/.test(req.prompt || '')) return [items[items.length - 1].u];
        if(req.intent === 'discard') items.reverse();
        // oppDiscard: wertvollste Gegnerkarte (Standard-Sortierung)
        return items.slice(0, req.intent === 'discard' ? Math.max(req.min, 1) : Math.max(req.min, Math.min(req.max || 1, items.length))).map(x => x.u);
      }
      case 'manual': return true;
      case 'option': { if(req.intent === 'nameCard'){ const P = g.players[req.p]; const cnt = {}; for(const c of P.deck) { const n = g.def(c).full; cnt[n] = (cnt[n] || 0) + 1; } let best = 0; req.options.forEach((n, i) => { if((cnt[n] || 0) > (cnt[req.options[best]] || 0)) best = i; }); return best; }
        const sc = req.steps.map(st => evalSteps(g, st, this.ownerOf(g, req), null)); return sc.indexOf(Math.max(...sc)); }
    }
    return null;
  }
  ownerOf(g, req){ if(req.p != null) return req.p; if(req.src != null){ const f = g.find(req.src); if(f) return f.inst.owner; } return g.active; }
}

G.BOT = {Bot, evalSteps, value};
})(typeof window !== 'undefined' ? window : globalThis);
