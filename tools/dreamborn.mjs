// Holt die beliebtesten / trendenden Decks von dreamborn.ink und schreibt <out>/decks.json.
// Läuft im GitHub-Build (aus der App direkt verhindert CORS den Abruf).
// Aufruf: node tools/dreamborn.mjs <Ausgabe-Ordner> [--debug]
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'site/data';
const DEBUG = process.argv.includes('--debug');
const BASE = 'https://dreamborn.ink';
const UA = {'User-Agent': 'Mozilla/5.0 (Foxyduel deck sync; github.com/hubbinghubberhubsterlobster/foxyduel)', 'Accept-Language': 'de-DE,de;q=0.9'};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(u){ const r = await fetch(u, {headers: UA}); if(!r.ok) throw new Error(r.status + ' ' + u); return r.text(); }

const ent = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
function htmlText(html){
  return ent(html.replace(/<script[\s\S]*?<\/script>/gi, '\n').replace(/<style[\s\S]*?<\/style>/gi, '\n').replace(/<[^>]+>/g, '\n'))
    .split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function deckLinks(html){
  const ids = [];
  for(const m of html.matchAll(/\/decks\/([A-Za-z0-9]{12,32})(?=["'?\/\\])/g)) if(!ids.includes(m[1])) ids.push(m[1]);
  return ids;
}
// Kartenzeilen aus dem Seitentext: "4x Name - Version" in einer Zeile oder "4" / "x" / "Name" verteilt
function parseDeck(html){
  const lines = htmlText(html);
  const cards = [];
  for(let i = 0; i < lines.length; i++){
    let m = lines[i].match(/^(\d{1,2})\s*[x×]\s+(.{3,80})$/i);
    if(m){ cards.push([+m[1], m[2]]); continue; }
    m = lines[i].match(/^(\d{1,2})\s*[x×]?$/i);
    if(m && lines[i + 1] && /^[x×]$/i.test(lines[i + 1]) && lines[i + 2]){ cards.push([+m[1], joinName(lines, i + 2)]); continue; }
    if(m && /[x×]$/i.test(lines[i]) && lines[i + 1] && /^[A-ZÄÖÜa-zäöü]/.test(lines[i + 1])){ cards.push([+m[1], joinName(lines, i + 1)]); continue; }
  }
  // Duplikate (z. B. Liste doppelt im DOM) zusammenführen
  const map = new Map();
  for(const [n, name] of cards){ if(n < 1 || n > 4) continue; map.set(name, Math.max(map.get(name) || 0, n)); }
  const list = [...map.entries()].map(([name, n]) => n + ' ' + name);
  const title = (html.match(/<title>([^<]+)<\/title>/i) || [])[1] || '';
  return {list, title: ent(title).replace(/\s*[|–-]\s*Dreamborn.*$/i, '').trim()};
}
function joinName(lines, i){
  const a = lines[i], b = lines[i + 1] || '';
  if(/ - /.test(a)) return a;
  // Name und Version stehen oft getrennt
  if(b && !/^\d/.test(b) && b.length < 60 && !/^(Charaktere|Aktionen|Gegenstände|Orte|Lieder)/.test(b)) return a + ' - ' + b;
  return a;
}

const out = {date: new Date().toISOString(), source: BASE + '/de/decks', lists: {}};
for(const sort of ['popular', 'trending']){
  const html = await get(`${BASE}/de/decks?sort=${sort}`);
  const ids = deckLinks(html).slice(0, 24);
  if(DEBUG && sort === 'popular'){
    console.log('Liste:', html.length, 'Bytes, Deck-IDs:', ids.length, ids.slice(0, 5));
  }
  const decks = [];
  for(const id of ids){
    try {
      const page = await get(`${BASE}/de/decks/${id}`);
      if(DEBUG && decks.length === 0 && sort === 'popular'){
        const i = page.search(/Rapunzel|Mulan|Elsa|Mickey|Stitch/);
        console.log('Deckseite:', page.length, 'Bytes, __NEXT_DATA__:', page.includes('__NEXT_DATA__'), 'next_f:', page.includes('__next_f'));
        console.log('Ausschnitt Roh-HTML:', page.slice(Math.max(0, i - 500), i + 700).replace(/\s+/g, ' '));
        console.log('Textzeilen-Probe:', JSON.stringify(htmlText(page).slice(0, 140)));
      }
      const d = parseDeck(page);
      const total = d.list.reduce((a, l) => a + +l.split(' ')[0], 0);
      // Farben aus Bild-Alt-Texten
      const inks = [...new Set([...page.matchAll(/alt="(Bernstein|Amethyst|Smaragd|Rubin|Saphir|Stahl|Amber|Emerald|Ruby|Sapphire|Steel)"/g)].map(m => m[1]))];
      if(total >= 40) decks.push({id, name: d.title || id, url: `${BASE}/de/decks/${id}`, inks, total, list: d.list});
      else if(DEBUG) console.log('übersprungen', id, 'nur', total, 'Karten erkannt');
    } catch(e){ console.warn('Fehler', id, e.message); }
    await sleep(400);
  }
  out.lists[sort] = decks;
  console.log(`✓ ${sort}: ${decks.length} Decks`);
}
fs.mkdirSync(OUT, {recursive: true});
fs.writeFileSync(path.join(OUT, 'decks.json'), JSON.stringify(out));
