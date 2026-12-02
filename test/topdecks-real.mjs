// Alle Top-Deck-Paarungen mit echten Karten (Daten liegen nicht im Repo): node test/topdecks-real.mjs
import fs from 'node:fs'; import vm from 'node:vm';
const W='app/src/main/assets/www/'; const ctx={console,Math,JSON,Date,Map,Set,Promise}; ctx.globalThis=ctx; vm.createContext(ctx);
for(const f of ['abilities.js','cards.js','rules.js','bot.js']) vm.runInContext(fs.readFileSync(W+f,'utf8'),ctx,{filename:f});
ctx.CARDS.apply(JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json','utf8')));
const top=JSON.parse(fs.readFileSync(W+'topdecks.json','utf8'));
let errs=0;
for(let i=0;i<top.decks.length;i++) for(let j=0;j<top.decks.length;j++) for(const seed of [1,2]){
  const a=ctx.DECKS.ids({cards:ctx.DECKS.parse(top.decks[i].list).cards}), b=ctx.DECKS.ids({cards:ctx.DECKS.parse(top.decks[j].list).cards});
  const g=new ctx.RULES.Game({defs:ctx.CARDS.defs,decks:[a,b],seed:seed*100+i*10+j,ctrl:[new ctx.BOT.Bot(),new ctx.BOT.Bot()],hooks:{}});
  try{ await Promise.race([g.start(), new Promise((_,r)=>setTimeout(()=>r(new Error('Timeout')),20000))]); }
  catch(e){ errs++; if(errs<3){ console.log(top.decks[i].name,'vs',top.decks[j].name, String(e.stack).split('\n').slice(0,6).join('\n')); const inPlay=g.all().map(c=>g.def(c).full); console.log('Im Spiel:', inPlay.join(', ')); } }
}
console.log('Fehler:', errs, 'von', top.decks.length*top.decks.length*2);
