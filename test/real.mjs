// Lokale Analyse mit echten Kartendaten (nicht im Repo enthalten): node test/real.mjs [muster|karte <name>|alle]
import fs from 'node:fs'; import vm from 'node:vm';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx, {filename: f});
const data = JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json', 'utf8'));
ctx.CARDS.apply(data);
const C = ctx.CARDS;
const mode = process.argv[2] || 'muster';
const uniq = []; const seen = new Set();
for(const d of C.list){ if(seen.has(d.full) || d.quest) continue; seen.add(d.full); uniq.push(d); }
const auto = uniq.filter(d => d.auto).length;
console.log(`Automatisiert: ${auto}/${uniq.length} (${(auto / uniq.length * 100).toFixed(1)}%)`);
const unparsed = d => {
  const out = [];
  for(const a of d.abil){
    if(a.kind === 'static' && !a.ok) out.push('S| ' + ctx.ABIL.clean(a.text));
    else if(a.kind === 'triggered' && !a.on) out.push('T| ' + ctx.ABIL.clean(a.text));
    else if(a.kind === 'activated' && !a.cost.ok) out.push('C| ' + ctx.ABIL.clean(a.text));
    for(const s of a.steps || []) if(s.op === 'manual') out.push('E| ' + s.text);
  }
  if(d.action) for(const s of d.action.steps) if(s.op === 'manual') out.push('A| ' + s.text);
  for(const m of d.manual) if(/shift|^\w+ \d/i.test(m) && !out.length) out.push('K| ' + m);
  return out;
};
if(mode === 'muster'){
  const freq = new Map();
  for(const d of uniq) for(const u of unparsed(d)){ const k = u.replace(/\d+/g, 'N').replace(/named [a-z' .-]+/g, 'named X').slice(0, 140); const e = freq.get(k) || {n: 0, ex: d.full}; e.n++; freq.set(k, e); }
  const top = [...freq.entries()].sort((a, b) => b[1].n - a[1].n);
  const lim = +(process.argv[3] || 80), off = +(process.argv[4] || 0);
  for(const [k, e] of top.slice(off, off + lim)) console.log(String(e.n).padStart(3), k, '   «' + e.ex + '»');
  console.log('… verschiedene Muster:', top.length);
}
if(mode === 'karte'){
  const q = process.argv.slice(3).join(' ').toLowerCase();
  for(const d of uniq.filter(d => d.full.toLowerCase().includes(q)).slice(0, 8)){
    console.log('\n##', d.full, d.auto ? '✓' : '✋', '\n', d.txt.replace(/\n/g, ' '));
    for(const a of d.abil) console.log('  ', a.kind, a.ok ? 'ok' : '--', JSON.stringify({on: a.on, cond: a.cond, aura: a.aura, flag: a.flag, flags: a.flags, costRed: a.costRed, cost: a.cost, steps: a.steps}));
    if(d.action) console.log('   action', JSON.stringify(d.action.steps));
  }
}
if(mode === 'auto'){ // automatisierte Karten zur Kontrolle ausgeben
  const off = +(process.argv[3] || 0), lim = +(process.argv[4] || 50);
  for(const d of uniq.filter(d => d.auto && (d.abil.some(a => a.kind !== 'static' || !a.noop) || d.action)).slice(off, off + lim)){
    const parts = d.abil.filter(a => !a.noop).map(a => a.kind[0] + (a.on ? '[' + a.on + ']' : '') + (a.cond ? JSON.stringify(a.cond) : '') + ':' + (a.steps ? a.steps.map(s => s.op + (s.sel ? '(' + [s.sel.mode, s.sel.side, s.sel.types && s.sel.types.join('/'), s.sel.other ? 'other' : '', s.sel.upTo ? 'upTo' + s.sel.count : (s.sel.count > 1 ? 'x' + s.sel.count : ''), s.sel.damaged != null ? 'dmg=' + s.sel.damaged : '', s.sel.exerted != null ? 'ex=' + s.sel.exerted : '', s.sel.subtype || '', s.sel.name ? 'name=' + s.sel.name : '', s.sel.maxCost != null ? 'cost<=' + s.sel.maxCost : '', s.sel.maxS != null ? 'S<=' + s.sel.maxS : '', s.sel.maxW != null ? 'W<=' + s.sel.maxW : ''].filter(Boolean).join(',') + ')' : '') + (s.n != null ? '#' + s.n : '') + (s.stat ? s.stat : '') + (s.kw ? '+' + s.kw : '') + (s.dur ? '@' + s.dur : '') + (s.may ? '?' : '') + (s.who ? '/' + s.who : '') + (s.cond ? '!if' : '')).join(' ; ') : JSON.stringify(a.aura || a.flag || a.flags || a.costRed || a.entersDamage)));
    if(d.action) parts.push('A:' + d.action.steps.map(s => s.op + (s.sel ? '(' + [s.sel.mode, s.sel.side, s.sel.types && s.sel.types.join('/'), s.sel.other ? 'other' : '', s.sel.upTo ? 'upTo' + s.sel.count : '', s.sel.damaged != null ? 'dmg=' + s.sel.damaged : '', s.sel.exerted != null ? 'ex=' + s.sel.exerted : '', s.sel.subtype || '', s.sel.maxCost != null ? 'cost<=' + s.sel.maxCost : '', s.sel.maxS != null ? 'S<=' + s.sel.maxS : ''].filter(Boolean).join(',') + ')' : '') + (s.n != null ? '#' + s.n : '') + (s.stat || '') + (s.dur ? '@' + s.dur : '') + (s.may ? '?' : '') + (s.who ? '/' + s.who : '')).join(' ; '));
    console.log('\n' + d.full + ' :: ' + ctx.ABIL.clean(d.txt).slice(0, 400) + '\n   → ' + parts.join(' || '));
  }
}
if(mode === 'sim'){
  const N = +(process.argv[3] || 100); let ok = 0; const errs = new Map(); let manual = 0;
  for(let i = 0; i < N; i++){
    const decks = [ctx.DECKS.ids(ctx.DECKS.generate(null, Math.random)), ctx.DECKS.ids(ctx.DECKS.generate(null, Math.random))];
    const g = new ctx.RULES.Game({defs: C.defs, decks, seed: 100 + i, ctrl: [new ctx.BOT.Bot(), new ctx.BOT.Bot()], hooks: {onEvent: e => { if(e.t === 'manual') manual++; }}});
    try { await Promise.race([g.start(), new Promise((_, r) => setTimeout(() => r(new Error('Timeout')), 15000))]); ok++; }
    catch(e){ const k = String(e.stack).split('\n').slice(0, 3).join(' | '); errs.set(k, (errs.get(k) || 0) + 1); }
  }
  console.log('Partien ok', ok + '/' + N, 'manuell', manual); for(const [k, n] of errs) console.log('FEHLER x' + n, k);
}
