// Gezielte Prüfungen: feuern Auslöser richtig?
import fs from 'node:fs'; import vm from 'node:vm';
import {cards} from './fixture.mjs';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx);
const {CARDS, RULES, BOT} = ctx; CARDS.apply({cards: cards.map(c => ctx.compactCard(c, null)), sets: {}});
const id = n => CARDS.list.find(d => d.name === n).id;
let fail = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if(!c) fail++; };
function game(){ const b = new BOT.Bot(); const g = new RULES.Game({defs: CARDS.defs, decks: [Array(30).fill(id('Fox')), Array(30).fill(id('Fox'))], seed: 3, ctrl: [b, b], hooks: {}}); g.active = 0; g.turn = 3; g.first = 0; return g; }
const put = (g, p, n, o = {}) => { const c = g.mk(id(n), p); c.dry = true; Object.assign(c, o); g.players[p].play.push(c); return c; };
const ink = (g, p, n) => { for(let i = 0; i < n; i++) g.players[p].inkwell.push(g.mk(id('Fox'), p)); };
{ const g = game(); const r = put(g, 0, 'Raven'); g.players[1].lore = 5; await g.act(0, {type: 'quest', uid: r.uid}); ok(g.players[0].lore === 2 && g.players[1].lore === 4, 'Raven erkundet: +2 Legende, Gegner −1'); }
{ const g = game(); const m = put(g, 1, 'Mole', {exerted: true}); const w = put(g, 0, 'Wolf'); await g.act(0, {type: 'challenge', uid: w.uid, target: m.uid}); ok(g.zoneOf(m) === 'discard' && g.players[1].lore === 1, 'Mole verbannt im Kampf: Besitzer +1 Legende'); }
{ const g = game(); const o = put(g, 1, 'Owl'); ink(g, 0, 5); const l = g.mk(id('Lynx'), 0); g.players[0].hand.push(l); await g.act(0, {type: 'play', uid: l.uid, cost: 5}); ok(o.damage === 2 || g.zoneOf(o) === 'discard', 'Lynx ausgespielt: 2 Schaden an gewählter Figur'); }
{ const g = game(); const c = put(g, 0, 'Cat'); const t = put(g, 1, 'Fox', {exerted: true}); const t2 = put(g, 1, 'Owl'); g.active = 0; await g.act(0, {type: 'challenge', uid: c.uid, target: t.uid}); ok(g.zoneOf(t) === 'discard' && (t2.damage === 2 || g.zoneOf(t2) === 'discard'), 'Cat (nur im eigenen Zug) verbannt im Kampf → 2 Schaden an Gegner'); }
{ const g = game(); const s = put(g, 0, 'Stag'); const f = put(g, 0, 'Fox', {damage: 1}); s.damage = 3; g.active = 1; await g.startTurn(); ok(s.damage === 1 && f.damage === 0, 'Stag: Zugbeginn heilt eigene Figuren'); }
{ const g = game(); const k = put(g, 0, 'Kiwi'); await g.act(0, {type: 'quest', uid: k.uid}); ok(g.players[0].deck[0] === k && g.players[0].lore === 3, 'Kiwi: nach Erkunden oben aufs Deck'); }
console.log(fail ? fail + ' FEHLER' : 'alle Prüfungen ok'); process.exit(fail ? 1 : 0);
