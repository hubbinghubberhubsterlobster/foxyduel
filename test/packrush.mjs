import fs from 'node:fs'; import vm from 'node:vm';
const W = 'app/src/main/assets/www/';
const ctx = {console, Math, JSON, Date, Map, Set, Promise}; ctx.globalThis = ctx; vm.createContext(ctx);
for(const f of ['abilities.js', 'cards.js', 'rules.js', 'bot.js']) vm.runInContext(fs.readFileSync(W + f, 'utf8'), ctx);
const {CARDS, RULES, BOT, PACKS} = ctx; CARDS.apply(JSON.parse(fs.readFileSync('/home/claude/realdata/slim.json', 'utf8')));
const sets = PACKS.sets().map(s => s.code); let err = 0, resh = 0, turns = 0;
const N = +(process.argv[2] || 100);
for(let i = 0; i < N; i++){
  const pk = () => PACKS.open(sets[i % sets.length]).concat(PACKS.open(sets[(i * 7) % sets.length]));
  const b = new BOT.Bot(); let notes = 0;
  const g = new RULES.Game({defs: CARDS.defs, decks: [pk(), pk()], seed: i + 1, ctrl: [b, b], hooks: {onEvent: e => { if(e.t === 'note' && /Ablage wird gemischt/.test(e.text)) notes++; }}, winLore: 15, handStart: 5, startInk: 2, reshuffle: true, format: 'packrush'});
  try { await g.start(); } catch(e){ err++; console.log('Fehler', i, e.message, (e.stack||'').split('\n').slice(1,12).map(x=>x.trim().replace(/\(.*\//,'(')).join(' < ')); }
  if(g.players[0].hand.length > 30) console.log('?');
  resh += notes; turns += g.turn;
  if(!/15 Legende|Deck/.test(g.overReason || '') ) console.log('Ende:', g.overReason);
}
console.log('Pack Rush: Partien', N, 'Fehler', err, 'Ablage-neu-gemischt', resh, 'Ø Züge', (turns / N).toFixed(1));
