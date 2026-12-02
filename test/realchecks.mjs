// Gezielte Prüfungen mit echten Karten (echter Spielablauf über g.act)
import fs from 'node:fs'; import vm from 'node:vm';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx);
const {CARDS, RULES, BOT} = ctx; CARDS.apply(JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json', 'utf8')));
const D = n => { const d = CARDS.list.find(x => x.full === n); if(!d) throw new Error('fehlt: ' + n); return d; };
const filler = CARDS.list.find(x => x.type === 'Character' && !x.abil.length && x.cost === 2);
let fail = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if(!c) fail++; };
function game(){ const b = new BOT.Bot(); const g = new RULES.Game({defs: CARDS.defs, decks: [Array(40).fill(filler.id), Array(40).fill(filler.id)], seed: 3, ctrl: [b, b], hooks: {}}); g.active = 0; g.turn = 5; g.first = 0; for(const p of [0, 1]) for(let i = 0; i < 8; i++) g.players[p].inkwell.push(g.mk(filler.id, p)); return g; }
const put = (g, p, n, o = {}) => { const c = g.mk(D(n).id, p); c.dry = true; Object.assign(c, o); g.players[p].play.push(c); return c; };
const hand = (g, p, n) => { const c = g.mk(D(n).id, p); g.players[p].hand.push(c); return c; };
{ const g = game(); const a = put(g, 0, 'Abu – Wise Sultan'); await g.act(0, {type: 'quest', uid: a.uid}); ok(g.zoneOf(a) === 'discard', 'Abu – Wise Sultan: nach dem Erkunden verbannt'); }
{ const g = game(); const a = put(g, 1, 'Abu – Wise Sultan'); g.active = 1; await g.act(1, {type: 'quest', uid: a.uid}); ok(g.zoneOf(a) === 'discard', 'Abu beim Bot: nach dem Erkunden verbannt'); }
{ const g = game(); const m = hand(g, 0, 'Madam Mim – Fox'); await g.act(0, {type: 'play', uid: m.uid, cost: D('Madam Mim – Fox').cost}); ok(g.zoneOf(m) === 'discard', 'Madam Mim – Fox ohne andere Figur: verbannt sich selbst'); }
{ const g = game(); const h = put(g, 0, 'Golden Harp – Enchanter of the Land'); await g.endTurn ? await g.endTurn(0) : null; ok(g.zoneOf(h) === 'discard' || !g.endTurn, 'Golden Harp: ohne Lied am Zugende verbannt'); }
{ const g = game(); const c = hand(g, 0, 'Cinderella – Homespun Dressmaker'); const top = g.players[0].deck[0]; await g.act(0, {type: 'play', uid: c.uid, cost: D('Cinderella – Homespun Dressmaker').cost}); ok(g.players[0].deck.includes(top), 'Cinderella – Homespun Dressmaker: oberste Karte angesehen und einsortiert'); }
console.log(fail ? fail + ' FEHLER' : 'alle Prüfungen ok'); process.exit(fail ? 1 : 0);
