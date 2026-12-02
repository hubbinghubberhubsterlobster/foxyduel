// Prüft kompilierte Fähigkeiten auf unsinnige Werte (falsch erkannte Texte, die trotzdem als "automatisch" gelten)
import fs from 'node:fs'; import vm from 'node:vm';
const W='app/src/main/assets/www/'; const ctx={console,Math,JSON,Date,Map,Set,Promise}; ctx.globalThis=ctx; vm.createContext(ctx);
for(const f of ['abilities.js','cards.js']) vm.runInContext(fs.readFileSync(W+f,'utf8'),ctx);
ctx.CARDS.apply(JSON.parse(fs.readFileSync(process.env.DATA || '/home/claude/realdata/slim.json','utf8')));
const rules = fs.readFileSync(W+'rules.js','utf8');
const OPS = new Set([...rules.matchAll(/case '([a-zA-Z]+)'/g)].map(m=>m[1]));
const SUBS = new Set(), NAMES = new Set();
for(const d of ctx.CARDS.list){ for(const s of d.sub||[]) SUBS.add(String(s).toLowerCase()); NAMES.add(d.name.toLowerCase()); NAMES.add(d.full.toLowerCase()); }
['character','action','item','location','song','floodborn','storyborn','dreamborn','hero','villain','princess','prince','king','queen','captain','pirate','ally','mentor','inventor','deity','sorcerer','fairy','broom','knight','musketeer','detective','tigger','puppy','seven dwarfs','alien','racer','titan','dragon','hyena','madrigal','inkling','pixie','entity'].forEach(x=>SUBS.add(x));
const INKS=['amber','amethyst','emerald','ruby','sapphire','steel'];
const KW=['singer','evasive','ward','rush','bodyguard','support','reckless','resist','challenger','shift','vanish','alert','boost'];
function descOk(desc){ return String(desc).toLowerCase().split(/ or |, | and /).every(a0=>{ let a=a0.trim().replace(/^(?:a|an|another) /,'').replace(/^exerted /,'').replace(/ here$/,''); let m;
  if((m=a.match(/^(?:(.*?) )?(?:character|item|location|card) named (.+)$/))){ if(![...NAMES].some(n=>n.startsWith(m[2]))) return false; a=(m[1]||'').trim(); if(!a) return true; }
  if((m=a.match(/^(?:(.*?) )?character with (\w+)$/))) return KW.includes(m[2]) && (!m[1]||SUBS.has(m[1]));
  if(['character','item','location','action'].includes(a)) return true;
  a=a.replace(/ (?:character|item|location)$/,''); return SUBS.has(a)||SUBS.has(a.replace(/s$/,''))||INKS.includes(a)||NAMES.has(a); }); }
const TYPES = new Set(['character','action','item','location','song','card']);
const bad = []; const seen=new Set();
function chk(v, where, path){
  if(Array.isArray(v)){ v.forEach((x,i)=>chk(x,where,path+'['+i+']')); return; }
  if(!v || typeof v!=='object') { if(typeof v==='number' && !isFinite(v)) where.push(path+' NaN'); return; }
  if(v.op && !OPS.has(v.op)) where.push(path+'.op unbekannt: '+v.op);
  for(const [k,x] of Object.entries(v)){
    if(['subtype','sub','lackSub','moveFree','haveNamed'].includes(k) && typeof x==='string' && x!=='that' && !descOk(x)) where.push(path+'.'+k+'="'+x+'"');
    if(['name','named','moveFreeName'].includes(k) && path.includes('.') && typeof x==='string' && x!=='verliehen' && !NAMES.has(x) && ![...NAMES].some(n=>n.startsWith(x))) where.push(path+'.'+k+'="'+x+'"');
    if(k==='type' && typeof x==='string' && x && !TYPES.has(x)) where.push(path+'.type="'+x+'"');
    if(k==='types' && Array.isArray(x)) for(const t of x) if(!TYPES.has(t)) where.push(path+'.types:"'+t+'"');
    if(typeof x==='number' && !isFinite(x)) where.push(path+'.'+k+' NaN');
    if(typeof x==='string' && /[{}]|\b(and|or|then|if)\b .*\b(and|or|then|if)\b/.test(x) && !['text','label','name','prompt','subtype','haveNamed'].includes(k)) where.push(path+'.'+k+' verdächtig: "'+x.slice(0,60)+'"');
    if(x && typeof x==='object') chk(x, where, path+'.'+k);
  }
}
for(const d of ctx.CARDS.list){ if(seen.has(d.full)||d.quest) continue; seen.add(d.full);
  const w=[]; for(const a of d.abil||[]) if(a.ok) chk(Object.assign({}, a, {name: undefined, text: undefined}), w, 'A'); if(d.action&&d.action.ok) chk(d.action.steps, w, 'action');
  if(w.length) bad.push(d.full+'\n    '+w.join('\n    '));
}
console.log('Verdächtig:', bad.length); console.log(bad.slice(0, +(process.argv[2]||60)).join('\n'));
