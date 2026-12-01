import fs from 'node:fs'; import vm from 'node:vm';
import {cards} from './fixture.mjs';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js','cards.js','rules.js','bot.js']) vm.runInContext(fs.readFileSync(W+f,'utf8'), ctx, {filename:f});
const {CARDS, DECKS, RULES, BOT} = ctx;
CARDS.apply({cards: cards.map(c => ctx.compactCard(c, null)), sets:{}});
const ids = CARDS.list.map(d => d.id);
const deck = () => { const out=[]; for(const id of ids) for(let i=0;i<3;i++) out.push(id); return out; };
console.log('Auto-Karten:', CARDS.list.filter(d=>d.auto).length, '/', CARDS.list.length, CARDS.list.filter(d=>!d.auto).map(d=>d.full+': '+d.manual.join(' | ')));
let wins=[0,0], turns=0, errs=0, reasons={};
const N = +process.argv[2] || 200;
for(let i=0;i<N;i++){
  const g = new RULES.Game({defs: CARDS.defs, decks:[deck(), deck()], seed: 1000+i, ctrl:[new BOT.Bot(), new BOT.Bot()], hooks:{}});
  try { const w = await g.start(); wins[w]++; turns += g.turn; reasons[g.overReason]=(reasons[g.overReason]||0)+1;
    // Invarianten
    for(const P of g.players){ const n = P.deck.length+P.hand.length+P.inkwell.length+P.discard.length+P.play.reduce((a,c)=>a+1+c.under.length,0); if(n!==ids.length*3) { console.log('Kartenzahl falsch', n); errs++; break; } }
  } catch(e){ errs++; if(errs<4) console.log('FEHLER', e.stack.split('\n').slice(0,4).join('\n')); }
}
console.log({wins, avgTurns: (turns/N).toFixed(1), errs, reasons});
const ev = {};
const g = new RULES.Game({defs: CARDS.defs, decks:[deck(), deck()], seed: 7, ctrl:[new BOT.Bot(), new BOT.Bot()], hooks:{onEvent: e => { ev[e.t]=(ev[e.t]||0)+1; }}});
await g.start(); console.log(ev);
