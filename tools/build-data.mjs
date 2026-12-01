// Lädt die Kartendaten (LorcanaJSON, Englisch + Deutsch) und schreibt sie kompakt nach <out>/cards.json.
// Läuft täglich in GitHub Actions für die Web-Version. Aufruf: node tools/build-data.mjs <www-Ordner> <Ausgabe-Ordner>
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const [, , WWW = 'app/src/main/assets/www', OUT = 'site/data'] = process.argv;
fs.mkdirSync(OUT, {recursive: true});
const ctx = {console}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js']) vm.runInContext(fs.readFileSync(path.join(WWW, f), 'utf8'), ctx);

const LJ = 'https://lorcanajson.org/files/current/';
async function get(u){ const r = await fetch(u, {headers: {'User-Agent': 'Foxyduel-Data/1.0 (+github)'}}); if(!r.ok) throw new Error(r.status + ' ' + u); return r.json(); }
const en = await get(LJ + 'en/allCards.json');
let de = null; try { de = await get(LJ + 'de/allCards.json'); } catch(e){ console.warn('de fehlt', e.message); }
const dm = new Map(); if(de) for(const c of de.cards) dm.set(c.id, c);
const cards = en.cards.map(c => ctx.compactCard(c, dm.get(c.id)));
const sets = {};
for(const [k, s] of Object.entries(en.sets || {})){ const sd = (de && de.sets && de.sets[k]) || {}; sets[k] = {name: sd.name || s.name || k, nameEn: s.name || k}; }
fs.writeFileSync(path.join(OUT, 'cards.json'), JSON.stringify({cards, sets, date: (en.metadata && en.metadata.generatedOn) || new Date().toISOString()}));

// Abdeckungsbericht (wie viele Karten laufen automatisch)
ctx.CARDS.apply({cards, sets});
const cov = ctx.CARDS.coverage(); let t = 0, a = 0; const miss = [];
for(const k in cov){ t += cov[k].total; a += cov[k].auto; for(const d of cov[k].missing) miss.push(d.full + ' :: ' + d.manual.join(' | ')); }
fs.writeFileSync(path.join(OUT, 'coverage.txt'), `Automatisiert: ${a}/${t} (${Math.round(a / t * 100)}%)\n\n` + miss.join('\n'));
console.log(`✓ ${cards.length} Karten, automatisiert ${a}/${t}`);
// Häufigste nicht erkannte Teilsätze (für die Weiterentwicklung des Parsers)
const freq = new Map();
for(const d of ctx.CARDS.list){
  const all = d.abil.flatMap(x => (x.steps || []).filter(s => s.op === 'manual').map(s => s.text))
    .concat(d.action ? d.action.steps.filter(s => s.op === 'manual').map(s => s.text) : [])
    .concat(d.abil.filter(x => !x.ok && x.kind === 'static').map(x => 'STATIC: ' + ctx.ABIL.clean(x.text)))
    .concat(d.abil.filter(x => x.kind === 'triggered' && !x.on).map(x => 'TRIGGER: ' + ctx.ABIL.clean(x.text).slice(0, 70)))
    .concat(d.abil.filter(x => x.kind === 'activated' && !x.cost.ok).map(x => 'COST: ' + ctx.ABIL.clean(x.text).slice(0, 60)));
  for(const m of all){ const k = m.replace(/\d+/g, 'N').replace(/named [a-z' .-]+/g, 'named X'); freq.set(k, (freq.get(k) || 0) + 1); }
}
const top = [...freq.entries()].sort((x, y) => y[1] - x[1]).slice(0, 400).map(([k, n]) => n + '\t' + k).join('\n');
fs.writeFileSync(path.join(OUT, 'manual-top.txt'), top);
// Beispiele für leere Fähigkeitstexte
const ex = [];
for(const d of ctx.CARDS.list){ for(const [i, x] of d.abil.entries()){ if(x.kind === 'static' && !x.ok && !ctx.ABIL.clean(x.text) && ex.length < 6) ex.push(d.full + ' | ' + JSON.stringify(cards.find(c => c.id === d.id).ab[i] || null)); } }
console.log('LEER-BEISPIELE:\n' + ex.join('\n'));
