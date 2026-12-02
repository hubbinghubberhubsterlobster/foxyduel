// Plausibilitäts-Prüfung automatisierter Karten: findet wahrscheinliche Fehlinterpretationen
import fs from 'node:fs'; import vm from 'node:vm';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx);
ctx.CARDS.apply(JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json', 'utf8')));
const seen = new Set(), uniq = [];
for(const d of ctx.CARDS.list){ if(seen.has(d.full) || d.quest) continue; seen.add(d.full); uniq.push(d); }
const clean = ctx.ABIL.clean;
const flags = new Map();
const flag = (cat, d, why) => { if(!flags.has(cat)) flags.set(cat, []); flags.get(cat).push(d.full + ' :: ' + why); };
const allSteps = st => { const out = []; const walk = a => { for(const x of a || []){ out.push(x); if(x.steps) walk(x.steps); if(x.options) for(const o of x.options) walk(o.steps); if(x.alt) out.push(x.alt.step); } }; walk(st); return out; };
for(const d of uniq.filter(d => d.auto)){
  const parts = d.abil.filter(a => a.kind !== 'static' || !a.noop).map(a => ({text: clean(a.text || ''), steps: allSteps(a.steps), a}));
  if(d.action) parts.push({text: clean(d.action.text), steps: allSteps(d.action.steps), a: null});
  for(const {text, steps, a} of parts){
    const t = text;
    for(const st of steps){
      if(st.sel && st.sel.mode === 'chosen'){
        if(/chosen opposing|opposing character/.test(t) && st.sel.side === 'any' && !/chosen character(?! of yours)/.test(t)) flag('Seite: gegnerisch im Text, Ziel beliebig', d, t);
        if(/of yours/.test(t) && st.sel.side === 'any' && !/chosen character(?! of yours)/.test(t)) flag('Seite: "of yours" im Text, Ziel beliebig', d, t);
        if(/up to/.test(t) && !st.sel.upTo && !/remove up to/.test(t)) flag('"up to" ignoriert', d, t);
      }
      if((st.op === 'mod' || st.op === 'grant') && st.dur === 'perm' && /this turn|until the start|next turn/.test(t) && st.sel && st.sel.mode !== 'self') flag('Dauer: Text begrenzt, Effekt dauerhaft', d, t);
      if(st.op === 'restrict' && st.dur === 'turn' && /next turn/.test(t)) flag('Dauer: nächster Zug vs. dieser Zug', d, t);
    }
    if(/\byou may\b/.test(t) && steps.length && !steps.some(s => s.may) && !/you may (?:have|ink|put an additional)/.test(t) && !(a && a.kind === 'static')) flag('"you may" als Pflicht', d, t);
    // Zahlen
    const nums = (t.replace(/\{[slwie]\}/g, '').match(/\d+/g) || []).map(Number).filter(n => n > 0 && n < 20);
    const known = new Set(); for(const st of steps){ for(const k of ['n', 'maxCost']) if(st[k] != null) known.add(Math.abs(st[k])); if(st.per && st.per.per) known.add(st.per.per); if(st.cond) for(const v of Object.values(st.cond)) if(typeof v === 'number') known.add(v); if(st.sel){ for(const k of ['maxCost', 'minCost', 'maxS', 'minS', 'maxW', 'minW', 'count']) if(st.sel[k] != null) known.add(st.sel[k]); } if(st.v != null && typeof st.v === 'number') known.add(st.v); if(st.also) known.add(Math.abs(st.also.n)); if(st.cond) for(const v of Object.values(st.cond)) if(typeof v === 'number') known.add(v); }
    if(a){ for(const sp of a.on || []){ for(const x of [sp.sel, sp.obj]) if(x) for(const k of ['maxCost', 'minCost', 'maxS', 'minS', 'maxW', 'minW']) if(x[k] != null) known.add(x[k]); } if(a.cond) for(const v of Object.values(a.cond)) if(typeof v === 'number') known.add(v); if(a.cost){ known.add(a.cost.ink); known.add(a.cost.discard); } if(a.aura && a.aura.mods) for(const m of a.aura.mods){ known.add(Math.abs(m.n)); if(m.per && m.per.per) known.add(m.per.per); } if(a.aura && a.aura.kw) known.add(a.aura.kw.v); if(a.aura && a.aura.kws) for(const k of a.aura.kws) known.add(k.v); if(a.costRed) known.add(a.costRed.n); if(a.protCost) known.add(a.protCost); if(a.moveRed) known.add(a.moveRed); if(a.entersDamage) known.add(a.entersDamage); if(a.extraInk) known.add(a.extraInk); }
    const miss = nums.filter(n => !known.has(n));
    if(miss.length && steps.length + (a && a.kind === 'static' ? 1 : 0)) flag('Zahl im Text fehlt im Effekt', d, miss.join(',') + ' | ' + t);
    if(/\beach opponent draws|each opponent chooses and discards/.test(t) && !steps.some(s => ['draw', 'discard'].includes(s.op) && s.who === 'opp')) flag('"each opponent" als "du"', d, t);
    if(/can't/.test(t) && !steps.some(s => ['restrict', 'pflag', 'grant'].includes(s.op)) && !(a && a.kind === 'static') && !/can't be reduced/.test(t)) flag('"can\'t" ohne Einschränkung', d, t);
    if(/instead/.test(t) && !steps.some(s => s.alt)) flag('"instead" ohne Alternative', d, t);
    if(/\bfor each\b/.test(t) && !steps.some(s => s.per || s.nExpr) && !(a && a.kind === 'static' && (a.aura && a.aura.mods && a.aura.mods.some(m => m.per) || (a.costRed && a.costRed.per)))) flag('"for each" ohne Zählung', d, t);
    if(/\bequal to\b/.test(t) && !steps.some(s => s.nExpr)) flag('"equal to" ohne Menge', d, t);
  }
}
let total = 0;
for(const [k, v] of flags){ total += v.length; }
console.log('Verdächtige Stellen:', total);
const only = process.argv[2];
for(const [k, v] of flags){ console.log('\n== ' + k + ' (' + v.length + ')'); if(!only || k.startsWith(only)) for(const x of v.slice(0, +(process.argv[3] || 6))) console.log('  - ' + x.slice(0, 230)); }
