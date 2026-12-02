// Führt jede automatisierte Fähigkeit jeder echten Karte auf einem vollen Spielfeld aus
// und meldet Effekte, die nichts bewirken oder abstürzen.
import fs from 'node:fs'; import vm from 'node:vm';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise, setTimeout}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx);
const {CARDS, RULES, BOT} = ctx;
CARDS.apply(JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json', 'utf8')));
const filter = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
const pool = CARDS.list.filter(d => !d.quest && d.auto);
const byType = t => pool.filter(d => d.type === t);
const chars = byType('Character').filter(d => !d.abil.length), items = byType('Item'), locs = byType('Location'), acts = byType('Action');
let seed = 7; const rnd = a => a[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % a.length];
function setup(srcDef){
  const b = new BOT.Bot();
  const deck = () => Array.from({length: 40}, (_, i) => rnd(i % 4 === 0 ? acts : i % 7 === 0 ? items : chars).id);
  const g = new RULES.Game({defs: CARDS.defs, decks: [deck(), deck()], seed: 5, ctrl: [b, b], hooks: {}});
  g.active = 0; g.turn = 5; g.first = 0;
  for(const p of [0, 1]){
    const P = g.players[p];
    P.deck = (P.deck && P.deck.length) ? P.deck : deck().map(id => g.mk(id, p));
    const put = (d, o = {}) => { const c = g.mk(d.id, p); c.dry = true; Object.assign(c, o); P.play.push(c); return c; };
    put(rnd(chars), {damage: 2}); put(rnd(chars), {exerted: true}); put(rnd(chars)); put(rnd(chars), {damage: 1, exerted: true});
    const L = put(rnd(locs)); put(rnd(items)); P.play[2].loc = L.uid;
    for(let i = 0; i < 5; i++) P.hand.push(g.mk(rnd(i < 2 ? chars : i < 4 ? acts : items).id, p));
    for(let i = 0; i < 6; i++) P.discard.push(g.mk(rnd(i < 3 ? chars : i < 5 ? acts : items).id, p));
    for(let i = 0; i < 7; i++) P.inkwell.push(g.mk(rnd(chars).id, p));
    P.inkwell[0].exerted = true; P.lore = 5;
  }
  let src = null;
  if(srcDef.type !== 'Action'){ src = g.mk(srcDef.id, 0); src.dry = true; g.players[0].play.push(src); }
  return {g, src};
}
function sig(g){
  return JSON.stringify([g.players.map(P => [P.lore, P.drops, P.hand.map(c => c.uid), P.deck.slice(0, 8).map(c => c.uid), P.deck.length, P.discard.map(c => c.uid), P.inkwell.map(c => c.uid + (c.exerted ? 'x' : '')), P.play.map(c => [c.uid, c.damage, c.exerted, c.loc, (c.under || []).length]), P.nextRed, P.extraInk]), g.mods.length, (g.pflags || []).length, (g.delayed || []).length, (g.tempTrigs || []).length, g.players.map(P => JSON.stringify(P.flags || {}))]);
}
const out = {none: [], err: [], hang: []}; let n = 0; const seen = new Set();
for(const d of CARDS.list){
  if(d.quest || seen.has(d.full) || (filter && !filter.test(d.full))) continue; seen.add(d.full);
  const abils = [];
  for(const [i, a] of (d.abil || []).entries()) if(a.ok && a.steps && a.kind !== 'static') abils.push({name: a.name || a.kind, steps: a.steps});
  if(d.action && d.action.ok) abils.push({name: 'Aktion', steps: d.action.steps});
  for(const a of abils){
    n++;
    const {g, src} = setup(d);
    g.condOk = () => true;
    const before = sig(g);
    const opp = g.players[1].play[0];
    const c = {src: src || g.mk(d.id, 0), p: 0, last: [], other: undefined, isAction: d.type === 'Action'};
    try {
      const r = await Promise.race([g.resolve(a.steps, c).then(() => 'ok'), new Promise(res => setTimeout(() => res('hang'), 1500))]);
      if(r === 'hang'){ out.hang.push(d.full + ' | ' + a.name); continue; }
    } catch(e){ out.err.push(d.full + ' | ' + a.name + ' | ' + e.message); continue; }
    if(sig(g) === before) out.none.push(d.full + ' | ' + a.name + ' | ' + JSON.stringify(a.steps).slice(0, 160));
  }
}
console.log('Fähigkeiten geprüft:', n, '| ohne Wirkung:', out.none.length, '| Fehler:', out.err.length, '| hängt:', out.hang.length);
const lim = +(process.argv[3] || 40);
for(const k of ['err', 'hang', 'none']) if(out[k].length){ console.log('--- ' + k); console.log(out[k].slice(0, lim).join('\n')); }
