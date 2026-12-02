'use strict';
/* =========================================================
   Foxyduel – Fähigkeiten-Parser
   Übersetzt den englischen Kartentext (LorcanaJSON) in
   ausführbare Effekt-Bausteine. Was nicht erkannt wird, wird
   als "manual" markiert und im Spiel von Hand aufgelöst.
   ========================================================= */
(function(G){

const NUM = {a:1, an:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10};
const num = s => s == null ? null : (NUM[s] != null ? NUM[s] : (isNaN(+s) ? null : +s));
const W = "(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)";

// Symbole aus LorcanaJSON (und Varianten) auf Platzhalter abbilden
function sym(t){
  return String(t || '')
    .replace(/⬡/g, '{i}').replace(/[◊◇⟡]/g, '{l}').replace(/¤/g, '{s}').replace(/⛉/g, '{w}').replace(/⟳/g, '{e}')
    .replace(/\{(I|L|S|W|E)\}/g, (m, c) => '{' + c.toLowerCase() + '}')
    .replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
}
function clean(t){
  return sym(t).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/* ---------------- Keywords ---------------- */
const KW_FLAGS = ['rush', 'evasive', 'bodyguard', 'ward', 'support', 'reckless', 'vanish', 'alert', 'adventurous'];
function parseKeyword(text){
  const t = clean(text);
  let m;
  for(const k of KW_FLAGS) if(new RegExp('^' + k + '\\b').test(t)) return {k, v: true};
  if((m = t.match(/^challenger \+(\d+)/))) return {k: 'challenger', v: +m[1]};
  if((m = t.match(/^resist \+(\d+)/))) return {k: 'resist', v: +m[1]};
  if((m = t.match(/^singer (\d+)/))) return {k: 'singer', v: +m[1]};
  if((m = t.match(/^sing together (\d+)/))) return {k: 'singTogether', v: +m[1]};
  if((m = t.match(/^boost (\d+)/))) return {k: 'boost', v: +m[1]};
  if((m = t.match(/^(universal |[a-z]+ )?shift:? (\d+)/))) return {k: 'shift', v: {cost: +m[2], universal: !!(m[1] && m[1].trim() === 'universal')}};
  if(/^(universal |[a-z]+ )?shift\b/.test(t)) return {k: 'shift', v: {cost: null, manual: true}};
  return null;
}

/* ---------------- Auswahl ("chosen character" …) ---------------- */
const TYPE_RE = '(characters and\\/or locations|locations or characters|character, item,? or location|character or location|character or item|item or location|location or item|characters?|items?|locations?|cards?)';
function typesOf(w){
  if(!w) return ['character'];
  const out = [];
  if(/character/.test(w)) out.push('character');
  if(/item/.test(w)) out.push('item');
  if(/location/.test(w)) out.push('location');
  if(/action|song/.test(w)) out.push('action');
  if(/and\/or/.test(w) && !out.includes('location')) out.push('location');
  if(/card/.test(w) && !out.length) out.push('character', 'item', 'location', 'action');
  return out.length ? out : ['character'];
}
function statusWords(s, sel){
  for(const w of (s || '').trim().split(/\s+/)){
    if(!w) continue;
    if(w === 'opposing') sel.side = 'opp';
    else if(w === 'damaged') sel.damaged = true;
    else if(w === 'undamaged') sel.damaged = false;
    else if(w === 'exerted') sel.exerted = true;
    else if(w === 'ready') sel.exerted = false;
    else if(w === 'other') sel.other = true;
    else sel.subtype = (sel.subtype ? sel.subtype + ' ' : '') + w;
  }
}
// Nachgestellte Filter: "with 2 {s} or less", "with cost 3 or less", "named X", "of yours", "here"
function trailing(rest, sel){
  let used = 0, m;
  for(let guard = 0; guard < 6; guard++){
    const r = rest.slice(used);
    if((m = r.match(/^ of yours/))){ sel.side = 'own'; used += m[0].length; continue; }
    if((m = r.match(/^ in play/))){ used += m[0].length; continue; }
    if((m = r.match(/^ with (\d+) \{(s|w|l)\} or (less|more)/))){ sel[(m[3] === 'less' ? 'max' : 'min') + m[2].toUpperCase()] = +m[1]; used += m[0].length; continue; }
    if((m = r.match(/^ with cost (\d+) or (less|more)/))){ sel[m[2] === 'less' ? 'maxCost' : 'minCost'] = +m[1]; used += m[0].length; continue; }
    if((m = r.match(/^ with no damage/))){ sel.damaged = false; used += m[0].length; continue; }
    if((m = r.match(/^ with (evasive|bodyguard|rush|ward|reckless|support)/))){ sel.kw = m[1]; used += m[0].length; continue; }
    if((m = r.match(/^ named ([\p{L}\d'.\-!?& ]+?)(?=$|[,.]| and | to | from | in | into | gets?| gains?| can| this turn| or | is | quests| challenges)/u))){ sel.name = m[1].trim().replace(/[.!?]$/, m[1].trim().endsWith('!') ? '!' : ''); used += m[0].length; continue; }
    if((m = r.match(/^ (here|at this location|at a location)/))){ sel.here = m[1] !== 'at a location'; sel.atLoc = true; used += m[0].length; continue; }
    break;
  }
  return used;
}
function parseSel(s){
  let m;
  if((m = s.match(/^the (?:challenged|challenging|attacking|defending|other) (?:character|location)/))) return {sel: {mode: 'other'}, len: m[0].length};
  if((m = s.match(/^(?:the chosen (?:character|item|location|characters)|the banished character|that player's character)/))) return {sel: {mode: 'ref'}, len: m[0].length};
  let cut = 0;
  if(/^the /.test(s)){ s = s.slice(4); cut = 4; }
  const r0 = parseSelInner(s);
  if(r0) r0.len += cut;
  return r0;
}
function parseSelInner(s){
  let m;
  const cc = s.match(/^((?:another |up to \w+ )?chosen [a-z ]*?(?:character|item|location)) card\b/);
  if(cc){ const r = parseSelInner(cc[1] + s.slice(cc[0].length)); if(r) r.len += 5; return r; }
  if((m = s.match(/^this (character|item|location|card)/))) return {sel: {mode: 'self'}, len: m[0].length};
  if((m = s.match(/^the (?:challenged|challenging|attacking|defending|other) (?:character|location)/))) return {sel: {mode: 'other'}, len: m[0].length};
  if((m = s.match(/^(?:the chosen (?:character|item|location)|the banished character|that player's character)/))) return {sel: {mode: 'ref'}, len: m[0].length};
  if((m = s.match(/^(that character|that item|that location|that card|those characters|them|they|it|him|her|he|she)\b/))) return {sel: {mode: 'ref'}, len: m[0].length};
  // "up to 2 chosen characters", "another chosen opposing damaged character", "chosen hero character of yours"
  m = s.match(new RegExp('^(?:up to ' + W + ' )?(another |other )?chosen ((?:[a-z\'\\-]+ )*?)' + TYPE_RE + '(?=$|[ ,.])'));
  if(m){
    const sel = {mode: 'chosen', side: 'any', types: typesOf(m[4]), count: num(m[1]) || 1, upTo: !!m[1]};
    if(m[2]) sel.other = true;
    statusWords(m[3], sel);
    const len = m[0].length + trailing(s.slice(m[0].length), sel);
    return {sel, len};
  }
  // "one of your characters" -> gewählte eigene Figur
  m = s.match(new RegExp('^(?:up to ' + W + ' of |one of )your (other )?((?:[a-z\'\\-]+ )*?)' + TYPE_RE + '(?=$|[ ,.])'));
  if(!m){ const mm = s.match(/^one of your (locations or characters|characters or locations)/); if(mm) return {sel: {mode: 'chosen', side: 'own', types: ['character', 'location'], count: 1, upTo: false}, len: mm[0].length}; }
  if(m){
    const sel = {mode: 'chosen', side: 'own', types: typesOf(m[4]), count: num(m[1]) || 1, upTo: !!m[1]};
    if(m[2]) sel.other = true;
    statusWords(m[3], sel);
    return {sel, len: m[0].length + trailing(s.slice(m[0].length), sel)};
  }
  // "each opposing character", "all characters", "each of your characters", "your other characters", "opposing characters"
  m = s.match(new RegExp('^(?:(each|all) (?:of )?)?(your |opposing |the |opponents\' |each opponent\'s )?((?:[a-z\'\\-]+ )*?)' + TYPE_RE + '(?=$|[ ,.])'));
  if(m && (m[1] || m[2])){
    const sel = {mode: 'all', side: 'any', types: typesOf(m[4])};
    if(m[2] && /your/.test(m[2])) sel.side = 'own';
    if(m[2] && /(opposing|opponent)/.test(m[2])) sel.side = 'opp';
    statusWords(m[3], sel);
    return {sel, len: m[0].length + trailing(s.slice(m[0].length), sel)};
  }
  return null;
}

/* ---------------- Mengen: "for each …" / "equal to …" ---------------- */
function parseCount(t){
  t = t.trim().replace(/^the number of /, '').replace(/^the /, '').replace(/\.$/, '');
  let m;
  if((m = t.match(/^(\d+ )?(?:damage removed|lore lost|cards? discarded|damage dealt|cards? drawn) this way$|^cards? discarded$/))) return {k: 'prev', per: m[1] ? +m[1] : 1};
  if((m = t.match(/^(other )?((?:[a-z'\-]+ )*?)characters? you have here$/))){ const sel = {mode: 'all', side: 'own', types: ['character'], here: true}; if(m[1]) sel.other = true; statusWords(m[2], sel); return {k: 'count', sel}; }
  if((m = t.match(/^cards? in your hand$/))) return {k: 'hand', side: 'own'};
  if(/^same amount of damage$/.test(t)) return {k: 'trigN'};
  if((m = t.match(/^cards? in (?:your opponents' hands|an opponent's hand|each opponent's hand|opponents' hands|chosen opponent's hand)$/))) return {k: 'hand', side: 'opp'};
  if((m = t.match(/^(\d+ )?damage on (?:him|her|it|them|this character)$/))) return {k: 'selfDamage', per: m[1] ? +m[1] : 1};
  if((m = t.match(/^damage on chosen character(?: of yours)?$/))) return {k: 'refDamage'};
  if((m = t.match(/^(?:card|cards) in your discard$/))) return {k: 'discard', side: 'own'};
  if((m = t.match(/^(character|action|item|song|location) cards? in your discard$/))) return {k: 'discard', side: 'own', type: m[1]};
  if((m = t.match(/^cards? in your inkwell$/))) return {k: 'ink', side: 'own'};
  if((m = t.match(/^(other )?((?:[a-z'\-]+ )*?)(characters?|items?|locations?) (?:you have )?in play$/)) || (m = t.match(/^(other )?((?:[a-z'\-]+ )*?)(characters?|items?|locations?) you have$/))){
    const sel = {mode: 'all', side: 'own', types: typesOf(m[3])}; if(m[1]) sel.other = true; statusWords(m[2], sel); return {k: 'count', sel};
  }
  if((m = t.match(/^(other )?((?:[a-z'\-]+ )*?)(characters?) you have$/))){ const sel = {mode: 'all', side: 'own', types: ['character']}; if(m[1]) sel.other = true; statusWords(m[2], sel); return {k: 'count', sel}; }
  if((m = t.match(/^((?:[a-z'\-]+ )*?)characters?(?: with (support|evasive|bodyguard|rush|ward|reckless|challenger|resist|singer))? (you|opponents|your opponents|each opponent) (?:have|has) in play$/))){
    const sel = {mode: 'all', side: m[3] === 'you' ? 'own' : 'opp', types: ['character']}; statusWords(m[1], sel); if(m[2]) sel.kw = m[2]; return {k: 'count', sel};
  }
  if((m = t.match(/^(exerted |damaged )?opposing characters?(?: in play)?$/))){ const sel = {mode: 'all', side: 'opp', types: ['character']}; statusWords(m[1] || '', sel); return {k: 'count', sel}; }
  if((m = t.match(/^(?:their|its|this character's|her|his) \{(s|w|l)\}$/))) return {k: 'stat', stat: m[1], of: /this character's/.test(t) ? 'self' : 'ref'};
  if((m = t.match(/^(?:chosen character's|the chosen character's) \{(s|w|l)\}$/))) return {k: 'stat', stat: m[1], of: 'ref'};
  if((m = t.match(/^(?:the )?(\w+) (?:of|among) (?:your|their)? ?characters? in play$/))) return null;
  return null;
}

/* ---------------- Dauer ---------------- */
function parseDur(s){
  if(/this turn|for the rest of this turn/.test(s)) return 'turn';
  if(/until the start of your next turn/.test(s)) return 'untilYourNext';
  if(/at the start of their next turn|at the start of its player's next turn|at the start of its next turn/.test(s)) return 'theirNext';
  if(/during their next turn|during (?:that player's|its player's|their player's) next turn|during the next turn/.test(s)) return 'theirNext';
  return 'perm';
}

/* ---------------- Bedingungen ---------------- */
function parseCond(c){
  let m;
  c = c.trim();
  if((m = c.match(/^you don't have an? ([a-z]+) character in play$/))) return {lackSub: m[1]};
  if((m = c.match(/^(.+?) and (you .+|this character .+)$/)) && !/\band\b/.test(m[2])){ const a = parseCond(m[1]), b = parseCond(m[2].replace(/^this character/, 'this character')); if(a && b) return Object.assign({}, a, b); }
  if(c === 'during your turn') return {yourTurn: true};
  if(c === "during an opponent's turn" || c === "during opponents' turns") return {yourTurn: false};
  if(/^while this character has no damage/.test(c)) return {selfDamaged: false};
  if(/^while this character has damage|^while this character is damaged/.test(c)) return {selfDamaged: true};
  if(/^while this character is exerted/.test(c)) return {selfExerted: true};
  if(/^while this character is at a location/.test(c)) return {selfAtLoc: true};
  if((m = c.match(/^while you have (\w+) or more (other )?characters in play(?:\.)?$/))) return {minChars: num(m[1]), other: !!m[2]};
  if((m = c.match(/^while you have (\w+) or more cards in your hand(?:\.)?$/))) return {minHand: num(m[1])};
  if((m = c.match(/^while you have no cards in your hand(?:\.)?$/))) return {maxHand: 0};
  if((m = c.match(/^while you have (?:a|an|another) (?:character named )?([a-z0-9'.\- ]+?) (?:character )?in play(?:\.)?$/))) return {haveNamed: m[1].trim()};
  if((m = c.match(/^while you have an? (item|location) in play(?:\.)?$/))) return {haveType: m[1]};
  if((m = c.match(/^if you have (?:a|an|another) character named ([a-z0-9'.\- ]+?) in play(?:\.)?$/))) return {haveNamed: m[1].trim()};
  if((m = c.match(/^if you have (\w+) or more (other )?characters in play(?:\.)?$/))) return {minChars: num(m[1]), other: !!m[2]};
  if((m = c.match(/^if you have (\w+) or more cards in your hand(?:\.)?$/))) return {minHand: num(m[1])};
  if((m = c.match(/^if an opponent has more cards in their hand than you(?:\.)?$/))) return {oppMoreHand: true};
  if((m = c.match(/^if you have no cards in your hand(?:\.)?$/))) return {maxHand: 0};
  if((m = c.match(/^if (?:this character|it) has no damage(?:\.)?$/))) return {selfDamaged: false};
  if((m = c.match(/^if you(?:'ve)? played a song this turn(?:\.)?$/))) return {playedSong: true};
  if((m = c.match(/^if one of your characters (?:took|was dealt) damage this turn(?:\.)?$/))) return {ownDamagedThisTurn: true};
  if((m = c.match(/^if you have an? (item|location) in play$/))) return {haveType: m[1]};
  if((m = c.match(/^if (?:this character|she|he|it) has (\d+) or more damage$/))) return {selfMinDamage: +m[1]};
  if((m = c.match(/^(?:while|if) you have an ink drop$/))) return {hasDrop: true};
  if((m = c.match(/^if you removed an ink drop to play (?:her|him|it|them|this character|this action|this item|this card)$/))) return {removedDrop: true};
  if((m = c.match(/^if you(?:'ve)? played (\w+) or more characters this turn$/))) return {playedChar: num(m[1])};
  if((m = c.match(/^if you played an? ([a-z' ]+?) character this turn$/))) return {playedSub: m[1]};
  if((m = c.match(/^if all cards in your inkwell are exerted$/))) return {allInkExerted: true};
  if((m = c.match(/^if (\w+) or more cards were put into your discard this turn$/))) return {discardedThisTurn: num(m[1])};
  if((m = c.match(/^if you have a character in play with (damage|(\d+) \{(s|w|l)\} or more)$/))) return m[1] === 'damage' ? {ownCharDamaged: true} : {ownCharStat: {stat: m[3], n: +m[2]}};
  if((m = c.match(/^if you have a character named ([\p{L}\d'.\-!?& ]+?) in play$/u))) return {haveNamed: m[1].trim()};
  if((m = c.match(/^if you have another ([a-z' ]+?) character in play$/))) return {minChars: 1, subtype: m[1].trim(), other: true};
  if((m = c.match(/^if an opposing character has damage$/))) return {oppHasDamaged: true};
  if((m = c.match(/^if an? ([a-z' ]+?)(?: or ([a-z' ]+?))? character is in play$/))) return {anySubInPlay: [m[1], m[2]].filter(Boolean)};
  if((m = c.match(/^(?:if|while) you have (?:a|an|another) ([a-z' ]+?) character in play$/))) return {minChars: 1, subtype: m[1].trim(), other: true};
  if((m = c.match(/^(?:it|this character|he|she) is at a location$/))) return {selfAtLoc: true};
  if((m = c.match(/^if you(?:'ve)? played (\w+) or more actions this turn(?:\.)?$/))) return {playedActions: num(m[1])};
  if((m = c.match(/^if you didn't play a song this turn(?:\.)?$/))) return {noSong: true};
  if((m = c.match(/^if an opponent has an exerted character in play(?:\.)?$/))) return {oppHasExerted: true};
  if((m = c.match(/^if you have (?:a |an )?characters? named ([\p{L}\d'.\-!?& ]+?)(?: in play)?$/u))) return {haveNamed: m[1].trim()};
  if((m = c.match(/^(?:if|while) you have (?:a|an) ([a-z' ]+?) or ([a-z' ]+?) character here(?:\.)?$/))) return {haveHere: true, subtypes: [m[1], m[2]]};
  if((m = c.match(/^(?:if|while) you have (?:a|an) ([a-z' ]+?) character here(?:\.)?$/))) return {haveHere: true, subtypes: [m[1]]};
  if((m = c.match(/^(?:if|while) you have a character here(?:\.)?$/))) return {haveHere: true};
  if((m = c.match(/^while this character is exerted(?:\.)?$/))) return {selfExerted: true};
  if((m = c.match(/^while this character is at a location(?:\.)?$/))) return {selfAtLoc: true};
  if((m = c.match(/^while you have (?:a|an) (?:character named )?([\p{L}\d'.\-!?& ]+?)(?: character)? in play(?:\.)?$/u))) return {haveNamed: m[1].trim()};
  if((m = c.match(/^(?:while|if) (?:an opponent has|one or more opponents have) no cards in (?:their|his|her) hands?(?:\.)?$/))) return {oppEmptyHand: true};
  if((m = c.match(/^(?:while|if) you have (\w+) or more cards in your inkwell(?:\.)?$/))) return {minInk: num(m[1])};
  if((m = c.match(/^while being challenged(?:\.)?$/))) return {beingChallenged: true};
  if((m = c.match(/^(?:while|if) (?:this character|she|he|it) is challenging(?:\.)?$/))) return {challenging: true};
  if((m = c.match(/^if (?:this character|she|he|it) is exerted(?:\.)?$/))) return {selfExerted: true};
  if((m = c.match(/^if you(?:'ve)? played another character this turn(?:\.)?$/))) return {playedChar: 2};
  if((m = c.match(/^if you(?:'ve)? played a character this turn(?:\.)?$/))) return {playedChar: 1};
  if((m = c.match(/^if an opponent has more cards in their inkwell than you(?:\.)?$/))) return {oppMoreInk: true};
  if((m = c.match(/^if you used shift to play (?:him|her|them|it|this character)(?:\.)?$/))) return {usedShift: true};
  if((m = c.match(/^if this is your first turn and you're not the first player(?:\.)?$/))) return {underdog: true};
  if((m = c.match(/^(?:while|if) this character has (\d+) \{s\} or more(?:\.)?$/))) return {selfMinStr: +m[1]};
  if((m = c.match(/^(?:while|if) an opponent has (\d+) or more lore(?:\.)?$/))) return {oppMinLore: +m[1]};
  if((m = c.match(/^(?:while|if) you have (\d+) or more lore(?:\.)?$/))) return {minLore: +m[1]};
  if((m = c.match(/^(?:while|if) you have (\w+) or more ([a-z' ]+?) characters in play(?:\.)?$/))) return {minChars: num(m[1]), subtype: m[2].trim()};
  if((m = c.match(/^(?:while|if) you have (?:a|an|another) ([a-z' ]+?) character in play(?:\.)?$/))) return {minChars: 1, subtype: m[1].trim(), other: true};
  if((m = c.match(/^(?:while|if) there's a card under (?:him|her|it|them|this character)(?:\.)?$/))) return {hasUnder: true};
  if((m = c.match(/^if you have (\w+) or more cards in your hand(?:\.)?$/))) return {minHand: num(m[1])};
  return null;
}

/* ---------------- Einzelne Effekt-Sätze ---------------- */
// erlaubte Reste nach einem erkannten Muster (Dauerangaben usw.)
const OK_TAIL = /^[\s.,]*(?:(?:this turn|for the rest of this turn|until the start of your next turn|during (?:their|its player's|that player's) next turn|at the start of (?:their|its|its player's) next turn|and the other on the bottom of (?:your|the) deck|and the rest on the bottom of your deck(?: in any order)?|facedown and exerted|facedown|and exerted|in any order|of your deck in any order|on the bottom of your deck in any order|on the bottom of your deck|to your hand|instead)[\s.,]*)*$/;
function parseClause(t){
  const r = parseClauseInner(t);
  if(r && (r._tail == null || OK_TAIL.test(r._tail))){ delete r._tail; return r; }
  // Rückfall: Präfixe abtrennen, dann "X for each Y" bzw. "X to Y"
  let s = t.trim().replace(/^and /, '').replace(/^then,? /, ''), m;
  const pre = {};
  if((m = s.match(/^you may /))){ pre.may = true; s = s.slice(m[0].length); }
  if((m = s.match(/^if you do,? /))){ pre.ifPrev = true; s = s.slice(m[0].length); if(/^you may /.test(s)){ pre.may = true; s = s.slice(8); } }
  if((m = s.match(/^(.+?) for each (.+)$/))){
    const c = parseCount(m[2]); const x = c ? parseClause(m[1]) : null;
    if(x && ['draw', 'gainLore', 'loseLore', 'damage', 'heal', 'mod'].includes(x.op) && !x.per && !x.nExpr) return Object.assign(x, pre, {per: c});
  }
  const VERB = /^(banish|deal|draw|gain|return|ready|exert|give|put|remove|play|look|move|each opponent|chosen|choose|shuffle|reveal)\b/;
  for(let i = s.indexOf(' to '); i > 0; i = s.indexOf(' to ', i + 1)){
    const left = s.slice(0, i), right = s.slice(i + 4);
    if(!VERB.test(right)) continue;
    const a = parseClause(left), b = parseClause(right);
    if(a && b && a.op !== 'manual'){ b.ifPrev = true; return Object.assign({op: 'seq', steps: [a, b]}, pre); }
  }
  return null;
}
function fullSel(str){ if(str == null) return null; const p = parseSel(str); return p && p.len >= str.trim().length - 1 ? p : null; }
function parseClauseInner(t){
  let m, s = t.trim().replace(/^and /, '').replace(/^then,? /, '');
  const step = {};
  let lastTail = null;
  const M = (str, re) => { const r = str.match(re); if(r) lastTail = str.slice((r.index || 0) + r[0].length); return r; };
  const T = (str, re) => { const r = str.match(re); if(r){ lastTail = str.slice((r.index || 0) + r[0].length); return true; } return false; };
  if((m = s.match(/^you may /))){ step.may = true; s = s.slice(m[0].length); }
  if((m = s.match(/^if you do,? /))){ step.ifPrev = true; s = s.slice(m[0].length); if(/^you may /.test(s)){ step.may = true; s = s.slice(8); } }
  const ret = o => { if(lastTail != null && !OK_TAIL.test(lastTail)){ lastTail = null; return null; } lastTail = null; return Object.assign(step, o); };

  // Karten ziehen
  if((m = M(s, new RegExp('^draw ' + W + ' cards?')))) { const _r = ret({op: 'draw', n: num(m[1]), who: 'self'}); if(_r) return _r; }
  if((m = M(s, new RegExp('^each player draws ' + W + ' cards?')))) { const _r = ret({op: 'draw', n: num(m[1]), who: 'each'}); if(_r) return _r; }
  if((m = M(s, new RegExp('^each opponent draws ' + W + ' cards?')))) { const _r = ret({op: 'draw', n: num(m[1]), who: 'opp'}); if(_r) return _r; }
  if((m = M(s, /^draw cards until you have (\w+) cards in your hand/))) { const _r = ret({op: 'drawTo', n: num(m[1])}); if(_r) return _r; }
  if((m = M(s, /^each player with fewer than (\w+) cards in their hand draws until they have \w+/))) { const _r = ret({op: 'drawTo', n: num(m[1]), who: 'each'}); if(_r) return _r; }
  if((m = M(s, /^each opponent with fewer than (\w+) cards in their hand draws until they have \w+/))) { const _r = ret({op: 'drawTo', n: num(m[1]), who: 'opp'}); if(_r) return _r; }
  // Abwerfen
  if((m = M(s, new RegExp('^(?:choose and )?discard ' + W + ' cards?(?: at random)?')))) { const _r = ret({op: 'discard', n: num(m[1]), who: 'self', random: /random/.test(m[0])}); if(_r) return _r; }
  if((m = M(s, new RegExp('^each opponent chooses and discards ' + W + ' cards?')))) { const _r = ret({op: 'discard', n: num(m[1]), who: 'opp'}); if(_r) return _r; }
  if((m = M(s, new RegExp('^each player chooses and discards ' + W + ' cards?')))) { const _r = ret({op: 'discard', n: num(m[1]), who: 'each'}); if(_r) return _r; }
  if((m = M(s, new RegExp('^chosen opponent chooses and discards ' + W + ' cards?')))) { const _r = ret({op: 'discard', n: num(m[1]), who: 'opp'}); if(_r) return _r; }
  if((m = M(s, /^each opponent discards a card at random/))) { const _r = ret({op: 'discard', n: 1, who: 'opp', random: true}); if(_r) return _r; }
  if(T(s, /^discard your hand/)) { const _r = ret({op: 'discardHand', who: 'self'}); if(_r) return _r; }
  if((m = M(s, /^each player discards their hand and draws (\w+) cards?/))) { const _r = ret({op: 'seq', steps: [{op: 'discardHand', who: 'each'}, {op: 'draw', n: num(m[1]), who: 'each'}]}); if(_r) return _r; }
  if(T(s, /^each player discards their hand/)) { const _r = ret({op: 'discardHand', who: 'each'}); if(_r) return _r; }
  // Legende
  if((m = M(s, /^gain (\d+) lore/))) { const _r = ret({op: 'gainLore', n: +m[1]}); if(_r) return _r; }
  if((m = M(s, /^(?:each|chosen) opponent loses (\d+) lore/))) { const _r = ret({op: 'loseLore', n: +m[1], who: 'opp'}); if(_r) return _r; }
  // Tintenfass
  if((m = M(s, /^put the top card of your deck into your inkwell(?: facedown)?( and exerted)?/))) { const _r = ret({op: 'inkTop', exerted: !!m[1]}); if(_r) return _r; }
  if((m = M(s, /^put this card into your inkwell(?: facedown)?( and exerted)?/))) { const _r = ret({op: 'inkSel', sel: {mode: 'self'}, exerted: !!m[1]}); if(_r) return _r; }
  // Schaden
  if((m = M(s, /^deal (\d+) damage to (.+)$/))){ const p = fullSel(m[2]); if(p) { const _r = ret({op: 'damage', n: +m[1], sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, new RegExp('^put ' + W + ' damage counters? on (.+)$')))){ const p = fullSel(m[2]); if(p) { const _r = ret({op: 'damage', n: num(m[1]), sel: p.sel, counters: true}); if(_r) return _r; } }
  if((m = M(s, /^remove (up to )?(\d+|all) damage from (.+)$/))){ const p = fullSel(m[3]); if(p) { const _r = ret({op: 'heal', n: m[2] === 'all' ? 99 : +m[2], sel: p.sel}); if(_r) return _r; } }
  // Verbannen / Zurückgeben / Mischen / Tintenfass
  if((m = M(s, /^banish (.+)$/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'banish', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^return (.+?) to (?:their|its|your|his|her)(?: players?'s?)? hands?/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'toHand', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^shuffle (.+?) into (?:their|its|your) (?:player's )?deck/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'toDeck', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^put (.+?) into (?:their|its|your) (?:player's )?inkwell(?: facedown)?( and exerted)?/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'inkSel', sel: p.sel, exerted: !!m[2]}); if(_r) return _r; } }
  // Aus der Ablage
  if((m = M(s, /^return (?:an? |up to (?=\w+ ))?(\w+ )?([a-z' ]*?)(character|action|item|location|song)s? cards?(?: named ([\p{L}\d'.\-!?& ]+?))?(?: with cost (\d+) or less)?(?: with (support|evasive|bodyguard|rush|ward|reckless|challenger|resist|singer|shift|boost))? from your discard (?:to|into) your hand/u)))
    { const _r = ret({op: 'fromDiscard', type: m[3], subtype: m[2].trim() || null, name: m[4] || null, maxCost: m[5] ? +m[5] : null, kw: m[6] || null, max: (m[1] && num(m[1].trim())) || 1, upTo: /up to/.test(s), to: 'hand'}); if(_r) return _r; }
  if((m = M(s, /^put (?:an? )?([a-z' ]*?)(character|action|item|location|song)? ?cards? from your discard (?:into|on) (?:your inkwell|the top of your deck)/)))
    { const _r = ret({op: 'fromDiscard', type: m[2] || null, subtype: m[1].trim() || null, to: /inkwell/.test(s) ? 'inkwell' : 'deckTop'}); if(_r) return _r; }
  // Bereitmachen / Erschöpfen
  if((m = M(s, /^ready (.+?)(?=$|\. | this turn)/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'ready', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^exert (.+)$/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'exert', sel: p.sel}); if(_r) return _r; } }
  // Oberste Karten anschauen
  if((m = M(s, /^look at the top (\w+) cards? of your deck and put them back in any order/))) { const _r = ret({op: 'seq', steps: [{op: 'lookTop', n: num(m[1])}, {op: 'lookRest', top: true}]}); if(_r) return _r; }
  if((m = M(s, /^look at the top card of your deck and put it on either the top or the bottom of your deck/))) { const _r = ret({op: 'scry', n: 1}); if(_r) return _r; }
  if((m = M(s, /^look at the top (\w+) cards? of your deck/))) { const _r = ret({op: 'lookTop', n: num(m[1])}); if(_r) return _r; }
  if((m = M(s, /^(?:you may )?reveal (?:an? |up to (\w+) )?([a-z' ]*?)(character|action|item|location|song)? ?cards?(?: with (support|evasive|bodyguard|rush|ward|reckless|singer|challenger|resist))?(?: with cost (\d+) or less)? and put (?:it|them|those cards) (?:into|in) your hand/))) { const _r = ret({op: 'lookPick', type: m[3] || null, subtype: m[2].trim() || null, kw: m[4] || null, maxCost: m[5] ? +m[5] : null, max: num(m[1]) || 1, to: 'hand'}); if(_r) return _r; }
  if(T(s, /^put (?:one|a card) into your hand/)) { const _r = ret({op: 'lookPick', type: null, to: 'hand'}); if(_r) return _r; }
  if(T(s, /^put (?:the rest|them) on the bottom of (?:your|the) deck(?: in any order)?/) || T(s, /^put the rest on the (?:top|bottom)(?: of (?:your|the) deck)?(?: in any order)?/)) { const _r = ret({op: 'lookRest'}); if(_r) return _r; }
  if(T(s, /^put them back on (?:the )?top of your deck(?: in any order)?/) || T(s, /^put (?:them|it) (?:back )?on (?:the )?top of your deck(?: in any order)?/)) { const _r = ret({op: 'lookRest', top: true}); if(_r) return _r; }

  // Neue Muster
  if((m = M(s, /^(?:you )?gain (\d+) lore/))) { const _r = ret({op: 'gainLore', n: +m[1]}); if(_r) return _r; }
  if((m = M(s, /^each player (?:may )?draws? ([a-z0-9]+) cards?/))) { const _r = ret({op: 'draw', n: num(m[1]) || 1, who: 'each'}); if(_r) return _r; }
  if((m = M(s, /^each opponent may choose and discard ([a-z0-9]+) cards?/))) { const _r = ret({op: 'discard', n: num(m[1]) || 1, who: 'opp'}); if(_r) return _r; }
  if((m = M(s, /^you pay (\d+) \{i\} less for the next (character|item|location|action|song|card) you play this turn/))) { const _r = ret({op: 'nextCostRed', n: +m[1], what: m[2]}); if(_r) return _r; }
  if((m = M(s, /^(?:you may )?move (?:up to )?(\w+) damage counters? from (.+?) to (chosen [a-z ]*character)$/))){ const a = fullSel(m[2]), b = fullSel(m[3]); if(a && b) { const _r = ret({op: 'moveDamage', n: num(m[1]), from: a.sel, to: b.sel}); if(_r) return _r; } }
  if((m = M(s, /^each opponent chooses and (banishes|exerts|returns) one of their (ready )?characters?(?: to their hand)?/))) { const _r = ret({op: 'oppChoose', act: {banishes: 'banish', exerts: 'exert', returns: 'toHand'}[m[1]], ready: !!m[2]}); if(_r) return _r; }
  if((m = M(s, /^each opponent chooses one of their characters and deals (\d+) damage to (?:them|it)/))) { const _r = ret({op: 'oppChoose', act: 'damage', n: +m[1]}); if(_r) return _r; }
  if((m = M(s, /^(?:you may )?play (?:a|an) ([a-z' ]*?)(character|action|item|song|location|card)(?: card)?(?: with cost (\d+) or less)?(?: from your (hand|discard))? for free/))) { const _r = ret({op: 'playFree', type: m[2] === 'card' ? null : m[2], subtype: m[1].trim() || null, maxCost: m[3] ? +m[3] : null, from: m[4] || 'hand'}); if(_r) return _r; }
  if((m = M(s, /^put the top (\w+) cards? of your deck into your discard/))) { const _r = ret({op: 'mill', n: num(m[1])}); if(_r) return _r; }
  if((m = M(s, /^put (.+?) on the bottom of (?:their|its|your)(?: players?'s?)? decks?(?: in any order)?/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'toDeckBottom', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^put (.+?) on (?:the )?top of (?:their|its|your) (?:player's )?deck/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'toDeckTop', sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^give (.+?) ([+-]\d+) \{(s|w|l)\}/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'mod', sel: p.sel, stat: m[3], n: +m[2], dur: parseDur(s)}); if(_r) return _r; } }
  if((m = M(s, /^give (.+?) ([+-]\d+) \{(s|w|l)\} and (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)/))){ const p = fullSel(m[1]), k = parseKeyword(m[4]); if(p && k){ const _r = ret({op: 'seq', steps: [{op: 'mod', sel: p.sel, stat: m[3], n: +m[2], dur: parseDur(s)}, {op: 'grant', sel: {mode: 'ref'}, kw: k.k, v: k.v, dur: parseDur(s)}]}); if(_r) return _r; } }
  if((m = M(s, /^give (.+?) (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)/))){ const p = fullSel(m[1]); const k = parseKeyword(m[2]); if(p && k) { const _r = ret({op: 'grant', sel: p.sel, kw: k.k, v: k.v, dur: parseDur(s)}); if(_r) return _r; } }
  if((m = M(s, /^you may put a card from your hand into your inkwell(?: facedown)?( and exerted)?/))) { const _r = ret({op: 'inkFromHand', exerted: !!m[1], may: true}); if(_r) return _r; }
  if((m = M(s, /^banish chosen character who was challenged this turn$/))){ const _r = ret({op: 'banish', sel: {mode: 'chosen', types: ['character'], challenged: true, n: 1}}); if(_r) return _r; }
  if((m = M(s, /^put (?:a|any) card from your hand into your inkwell(?: facedown)?( and exerted)?/))) { const _r = ret({op: 'inkFromHand', exerted: !!m[1]}); if(_r) return _r; }
  if((m = M(s, /^(?:chosen opponent|each opponent) reveals their hand/))) { const _r = ret({op: 'revealHand'}); if(_r) return _r; }
  if(T(s, /^you may have up to \d+ copies|^you may have any number of cards named/)) { const _r = ret({op: 'noop'}); if(_r) return _r; }
  if(T(s, /^this damage can't be reduced by resist/)) { const _r = ret({op: 'noop', counters: true}); if(_r) return _r; }
  if(T(s, /^(?:you may )?banish the challenging character/)) { const _r = ret({op: 'banish', sel: {mode: 'ref'}}); if(_r) return _r; }
  if((m = M(s, /^banish (?:her|him|it|them|this character)$/))) { const _r = ret({op: 'banish', sel: {mode: 'self'}}); if(_r) return _r; }
  // Tintentropfen
  if((m = M(s, /^(?:you and another chosen player each |each player )?gets? (\w+) ink drops?/))) { const _r = ret({op: 'getDrop', n: num(m[1]), who: /each/.test(s) ? 'each' : 'self'}); if(_r) return _r; }
  // gleiche Menge (z. B. Mulan – Meisterschützin)
  if((m = M(s, /^deal the same amount of damage to (.+)$/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'damage', nExpr: {k: 'trigN'}, sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^deal that much damage to (.+)$/))){ const p = fullSel(m[1]); if(p) { const _r = ret({op: 'damage', nExpr: {k: 'trigN'}, sel: p.sel}); if(_r) return _r; } }
  // anschauen: eine auf die Hand / oben-unten, die andere in den Tintenvorrat
  if((m = M(s, /^put one (into your hand|on either the top or the bottom of your deck) and the other into your inkwell facedown and exerted/))) { const _r = ret({op: 'lookSplit', first: /hand/.test(m[1]) ? 'hand' : 'topOrBottom', rest: 'inkwell'}); if(_r) return _r; }
  if((m = M(s, /^each player reveals the top card of their deck\. if it's an? (character|action|item|location|song) card, they may put it into their hand\. otherwise, put it on the bottom of their deck/))) { const _r = ret({op: 'revealTop', type: m[1], other: 'bottom', who: 'each'}); if(_r) return _r; }
  if((m = M(s, /^(?:chosen|each) opponent reveals their hand and discards an? (non-character|non-action|non-song|song|action|item|character|location) card of their choice/))) { const _r = ret({op: 'handDisrupt', filter: m[1], theirChoice: true}); if(_r) return _r; }
  if((m = M(s, /^choose another character and reveal a character card in your hand\. if they have the same name, draw a card/))){ const _r = ret({op: 'revealMatch'}); if(_r) return _r; }
  // gemischte Klauseln
  if((m = M(s, /^ready all cards in your inkwell/))) { const _r = ret({op: 'readyInk'}); if(_r) return _r; }
  if((m = M(s, /^each player puts the top (\w+) cards? of their deck into their inkwell(?: facedown)?( and exerted)?/))) { const _r = ret({op: 'inkTop', n: num(m[1]), who: 'each', exerted: !!m[2]}); if(_r) return _r; }
  if((m = M(s, /^shuffle all ([a-z' ]*?)(character|action|item|song|location)? ?cards? from your discard into your deck/))) { const _r = ret({op: 'discardShuffle', type: m[2] || null, subtype: (m[1] || '').trim() || null}); if(_r) return _r; }
  if((m = M(s, /^(?:chosen|each) opponent reveals their hand and discards an? (non-character|non-action|non-song|song|action|item|character|location) card of your choice/))) { const _r = ret({op: 'handDisrupt', filter: m[1]}); if(_r) return _r; }
  if((m = M(s, /^each player discards their hand and draws (\w+) cards?/))) { const _r = ret({op: 'seq', steps: [{op: 'discardHand', who: 'each'}, {op: 'draw', n: num(m[1]), who: 'each'}]}); if(_r) return _r; }
  if(T(s, /^put one on the top of your deck and the other on the bottom/)) { const _r = ret({op: 'lookScry'}); if(_r) return _r; }
  if((m = M(s, /^put (?:a card|one card) from (?:chosen player's|any|an opponent's|chosen opponent's) discard on the bottom of (?:their|its player's) deck/))) { const _r = ret({op: 'discardToDeck', bottom: true}); if(_r) return _r; }
  if((m = M(s, /^shuffle (?:a card|up to \w+ cards?) from any discard into (?:its|their) player's deck/))) { const _r = ret({op: 'discardToDeck'}); if(_r) return _r; }
  if((m = M(s, /^at the end of (?:the|this) turn, (.+)$/))){ const e = parseEffect(m[1]); if(e.ok) { const _r = ret({op: 'delayed', at: 'turnEnd', steps: e.steps}); if(_r) return _r; } }
  if((m = M(s, /^whenever (.+?) this turn, (.+)$/))){ const tc = parseTriggerClause('whenever ' + m[1]); const e = parseEffect(m[2]); if(tc && e.ok) { const _r = ret({op: 'tempTrigger', specs: tc, steps: e.steps, bind: tc.some(x => x.who === 'self'), sel: {mode: 'ref'}}); if(_r) return _r; } }
  if((m = M(s, /^((?:banish|return) (?:her|him|it|this character|them)) or (.+)$/))){
    const a = parseClause(m[1]), b = parseClause(m[2]);
    if(a && b) { const _r = ret({op: 'chooseOne', options: [{label: m[1], steps: [a]}, {label: m[2], steps: [b]}]}); if(_r) return _r; }
  }
  if((m = M(s, /^chosen player draws (\w+) cards?/))) { const _r = ret({op: 'draw', n: num(m[1]), who: 'self'}); if(_r) return _r; }
  // "X for each Y"
  if((m = M(s, /^(.+?) for each (.+)$/))){
    const c = parseCount(m[2]);
    const x = c ? parseClause(m[1]) : null;
    if(x && ['draw', 'gainLore', 'loseLore', 'damage', 'heal', 'mod'].includes(x.op) && !x.per && !x.nExpr){ lastTail = ''; { const _r = ret(Object.assign(x, {per: c})); if(_r) return _r; } }
  }
  // dynamische Mengen
  if((m = M(s, /^deal damage to (.+?) equal to (.+)$/))){ const p = fullSel(m[1]), c = parseCount(m[2]); if(p && c) { const _r = ret({op: 'damage', nExpr: c, sel: p.sel}); if(_r) return _r; } }
  if((m = M(s, /^draw (?:a number of )?cards equal to (.+)$/))){ const c = parseCount(m[1]); if(c) { const _r = ret({op: 'draw', nExpr: c, who: 'self'}); if(_r) return _r; } }
  if((m = M(s, /^gain lore equal to (.+)$/))){ const c = parseCount(m[1]); if(c) { const _r = ret({op: 'gainLore', nExpr: c}); if(_r) return _r; } }
  // Spieler-Bezüge
  if((m = M(s, new RegExp('^(?:the challenging player|the challenging character\'s player|that character\'s player|its player|their player|that player) (?:chooses and )?discards ' + W + ' cards?')))) { const _r = ret({op: 'discard', n: num(m[1]), who: 'otherOwner'}); if(_r) return _r; }
  if((m = M(s, /^(?:the challenging player|the challenging character's player|that character's player|its player|that player) discards all cards in their hand/))) { const _r = ret({op: 'discardHand', who: 'otherOwner'}); if(_r) return _r; }
  if((m = M(s, new RegExp('^(?:its player|that player|their player|that character\'s player) draws ' + W + ' cards?')))) { const _r = ret({op: 'draw', n: num(m[1]), who: 'refOwner'}); if(_r) return _r; }
  if((m = M(s, /^each opponent with more lore than you loses (\d+) lore/))) { const _r = ret({op: 'loseLore', n: +m[1], who: 'opp', cond: {oppMoreLore: true}}); if(_r) return _r; }
  if((m = M(s, /^each opponent chooses one of their characters and (?:returns that card|returns them|returns it) to their hand/))) { const _r = ret({op: 'oppChoose', act: 'toHand'}); if(_r) return _r; }
  if((m = M(s, /^each opponent chooses one of their characters and (?:puts|put) (?:that card|them|it) into their inkwell/))) { const _r = ret({op: 'oppChoose', act: 'inkSel'}); if(_r) return _r; }
  // Spieler-Sperren
  if((m = M(s, /^(?:opponents|each opponent|your opponents) can't play (actions|songs|items|characters)(.*)$/))) { const _r = ret({op: 'pflag', flag: 'cantPlay_' + m[1].replace(/s$/, ''), who: 'opp', dur: parseDur(m[2]) === 'perm' ? 'untilYourNext' : parseDur(m[2])}); if(_r) return _r; }
  // Herausforderung ohne Schaden
  if((m = M(s, /^(?:this character|she|he|they|it) takes? no damage from (?:the challenge|challenges this turn)/))) { const _r = ret({op: 'grant', sel: {mode: 'self'}, kw: 'noChallengeDmg', v: true, dur: 'turn'}); if(_r) return _r; }
  if((m = M(s, /^(?:this character|she|he|they|it) (?:may|can) challenge ready characters this turn/))) { const _r = ret({op: 'grant', sel: {mode: 'self'}, kw: 'challengeReady', v: true, dur: 'turn'}); if(_r) return _r; }
  // Bewegen / Stärken / Suchen
  if((m = M(s, /^move (?:him|her|it|them|this character) to (?:a|one of your) locations? for free/))){ const _r = ret({op: 'freeMove', self: true}); if(_r) return _r; }
  if((m = M(s, /^move (?:a|one) (?:character of yours|of your characters) to (?:a|one of your) locations? for free/))) { const _r = ret({op: 'freeMove'}); if(_r) return _r; }
  if((m = M(s, /^put the top card of your deck facedown under (?:one of your characters or locations|one of your characters|this character) with boost/))) { const _r = ret({op: 'boostUnder'}); if(_r) return _r; }
  if((m = M(s, /^remove up to (\d+) damage from any number of chosen characters/))) { const _r = ret({op: 'heal', n: +m[1], sel: {mode: 'chosen', side: 'any', types: ['character'], count: 99, upTo: true}}); if(_r) return _r; }
  if((m = M(s, /^remove (\d+) damage each from up to (\w+) chosen characters/))) { const _r = ret({op: 'heal', n: +m[1], sel: {mode: 'chosen', side: 'any', types: ['character'], count: num(m[2]), upTo: true}}); if(_r) return _r; }
  if((m = M(s, /^(?:look at|reveal) (?:chosen|each) opponent's hand/))) { const _r = ret({op: 'revealHand'}); if(_r) return _r; }
  if((m = M(s, /^(?:you may )?move (?:up to )?(\w+) damage(?: counters?)? from (.+?) to this character$/))){ const a = fullSel(m[2]); if(a){ const _r = ret({op: 'moveDamage', n: num(m[1]), from: a.sel, to: {mode: 'self'}}); if(_r) return _r; } }
  if((m = M(s, /^(?:you may )?move all damage(?: counters?)? from this character to (chosen [a-z ]*character)$/))){ const b = fullSel(m[1]); if(b){ const _r = ret({op: 'moveDamage', n: 99, from: {mode: 'self'}, to: b.sel}); if(_r) return _r; } }
  if((m = M(s, /^(?:you may )?move (?:up to )?(\w+) damage(?: counters?)? from (.+?) to (chosen [a-z ]*character)$/))){ const a = fullSel(m[2]), b = fullSel(m[3]); if(a && b) { const _r = ret({op: 'moveDamage', n: num(m[1]), from: a.sel, to: b.sel}); if(_r) return _r; } }
  // "wähle X und Y" / "wähle X"
  if((m = M(s, /^choose (.+?) and (.+)$/))){ const a = parseSel(m[1]), b = parseClause(m[2]); if(a && a.len >= m[1].length - 1 && b) { const _r = ret({op: 'seq', steps: [{op: 'choose', sel: a.sel}, b]}); if(_r) return _r; } }
  if((m = M(s, /^choose (.+)$/))){ const ph = m[1].replace(/^(?:a|an|one) (opposing |damaged |exerted )*(character|item|location)/, (x, a, b) => 'chosen ' + (a || '') + b); const a = parseSel(ph); if(a && a.len >= ph.length - 1) { const _r = ret({op: 'choose', sel: a.sel}); if(_r) return _r; } }
  // Subjekt zuerst: "chosen character gets +2 {s} this turn", "they can't quest during their next turn"
  const p = parseSel(s);
  if(p){
    const rest = s.slice(p.len).trim();
    if((m = M(rest, /^(?:gets? ([+-]\d+) \{(s|w|l)\} and )?gains? "(.+?)\.?" this turn$/))){
      const tp = parseTrigger(clean(m[3]));
      if(tp){ const e = parseEffect(tp.body); if(e.ok){ const g = {op: 'tempTrigger', specs: tp.specs, steps: e.steps, bind: true};
        { const _r = ret(m[1] ? {op: 'seq', steps: [{op: 'mod', sel: p.sel, stat: m[2], n: +m[1], dur: 'turn'}, Object.assign(g, {sel: {mode: 'ref'}})]} : Object.assign(g, {sel: p.sel})); if(_r) return _r; } } }
    }
    if((m = M(rest, /^gains? (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+) and gets? ([+-]\d+) \{(s|w|l)\}/))){
      const k = parseKeyword(m[1]);
      { const _r = ret({op: 'seq', steps: [{op: 'grant', sel: p.sel, kw: k.k, v: k.v, dur: parseDur(rest)}, {op: 'mod', sel: {mode: 'ref'}, stat: m[3], n: +m[2], dur: parseDur(rest)}]}); if(_r) return _r; }
    }
    if((m = M(rest, /^gets? ([+-]\d+) \{(s|w|l)\} and gains? (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)/))){
      const k = parseKeyword(m[3]);
      { const _r = ret({op: 'seq', steps: [{op: 'mod', sel: p.sel, stat: m[2], n: +m[1], dur: parseDur(rest)}, {op: 'grant', sel: {mode: 'ref'}, kw: k.k, v: k.v, dur: parseDur(rest)}]}); if(_r) return _r; }
    }
    if((m = M(rest, /^gains? (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+) and (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)/))){
      const k1 = parseKeyword(m[1]), k2 = parseKeyword(m[2]);
      { const _r = ret({op: 'seq', steps: [{op: 'grant', sel: p.sel, kw: k1.k, v: k1.v, dur: parseDur(rest)}, {op: 'grant', sel: {mode: 'ref'}, kw: k2.k, v: k2.v, dur: parseDur(rest)}]}); if(_r) return _r; }
    }
    if((m = M(rest, /^gains? (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)/))){
      const k = parseKeyword(m[1]);
      { const _r = ret({op: 'grant', sel: p.sel, kw: k.k, v: k.v, dur: parseDur(rest)}); if(_r) return _r; }
    }
    if((m = M(rest, /^gets? ([+-]\d+) \{(s|w|l)\}(?: and ([+-]\d+) \{(s|w|l)\})?/))){
      const o = ret({op: 'mod', sel: p.sel, stat: m[2], n: +m[1], dur: parseDur(rest)});
      if(m[3]) o.also = {stat: m[4], n: +m[3]};
      return o;
    }
    if((m = M(rest, /^can't (quest|challenge|ready)(?: or (quest|challenge|ready))?/))){
      const what = [m[1], m[2]].filter(Boolean);
      { const _r = ret({op: 'restrict', sel: p.sel, what, dur: parseDur(rest)}); if(_r) return _r; }
    }
    if(T(rest, /^can challenge ready characters/)) { const _r = ret({op: 'grant', sel: p.sel, kw: 'challengeReady', v: true, dur: parseDur(rest)}); if(_r) return _r; }
    if((m = M(rest, /^(?:doesn't|don't|does not|do not) ready/))) { const _r = ret({op: 'restrict', sel: p.sel, what: ['ready'], dur: 'theirNext'}); if(_r) return _r; }
    if((m = M(rest, /^gets? ([+-]\d+) \{(s|w|l)\} for each (.+?)(?: this turn)?$/))){ const c = parseCount(m[3]); if(c) { const _r = ret({op: 'mod', sel: p.sel, stat: m[2], n: +m[1], per: c, dur: parseDur(rest)}); if(_r) return _r; } }
    if(T(rest, /^can't be challenged/)) { const _r = ret({op: 'grant', sel: p.sel, kw: 'cantBeChallenged', v: true, dur: parseDur(rest)}); if(_r) return _r; }
  }
  // "X to Y": erst X tun, dann (nur wenn X geklappt hat) Y
  const VERB = /^(banish|deal|draw|gain|return|ready|exert|give|put|remove|play|look|move|each opponent|chosen|choose|shuffle|reveal)\b/;
  for(let i = s.indexOf(' to '); i > 0; i = s.indexOf(' to ', i + 1)){
    const left = s.slice(0, i), right = s.slice(i + 4);
    if(!VERB.test(right)) continue;
    const a = parseClause(left), b = parseClause(right);
    if(a && b && a.op !== 'manual'){ b.ifPrev = true; { const _r = ret({op: 'seq', steps: [a, b]}); if(_r) return _r; } }
  }
  return null;
}

// Teilt einen Effekt-Text in Schritte. Gibt {steps, ok} zurück.
function parseEffect(text){
  let t = clean(text).replace(/\.$/, '');
  let pm;
  if((pm = t.match(/^(you may )?choose another character and reveal a character card in your hand\. if they have the same name, draw a card$/))) return {steps: [{op: 'revealMatch', may: !!pm[1]}], ok: true};
  if((pm = t.match(/^if they have more than (\w+) cards in their hand, they choose and discard cards until they have \w+\. if they have fewer than \w+ cards in their hand, they draw until they have \w+$/))) return {steps: [{op: 'handTo', n: num(pm[1]), who: 'active'}], ok: true};
  if((pm = t.match(/^you may look at the cards in your inkwell and then you may return one to your hand\. if you do either, exert all cards in your inkwell$/))) return {steps: [{op: 'inkToHand', exertAll: true, may: true}], ok: true};
  if((pm = t.match(/^(you may )?reveal the top card of your deck\. if it's an? (character|action|item|song) card, you may play (?:that character|that song|it) for free(?: and (?:they|it) enters? play exerted)?\. otherwise, put it on the (top|bottom) of your deck$/))) return {steps: [{op: 'revealTop', type: pm[2], other: pm[3], play: true, exerted: /enters? play exerted/.test(t), may: !!pm[1]}], ok: true};
  if(/^count the number of characters you have in play\. you pay that amount of \{i\} less for the next character you play this turn$/.test(t)) return {steps: [{op: 'nextCostRed', countChars: true, what: 'character'}], ok: true};
  if(/^return chosen character of yours to your hand to play a character with the same cost or less for free$/.test(t)) return {steps: [{op: 'bounceToPlay'}], ok: true};
  if(/^each player chooses one of their characters and puts them into their inkwell facedown and exerted$/.test(t)) return {steps: [{op: 'eachCharToInk'}], ok: true};
  if((pm = t.match(/^each opponent chooses and discards either (\w+) cards or (\w+) (action|character|item) card$/))) return {steps: [{op: 'discardEither', n: num(pm[1]), m: num(pm[2]), type: pm[3]}], ok: true};
  if(/^banish her or return another 2 chosen characters of yours to your hand$/.test(t)) return {steps: [{op: 'mimChoice', n: 2}], ok: true};
  if(/^ready all your characters and deal 1 damage to each of them\. they can't quest for the rest of this turn$/.test(t)){ const own = {mode: 'all', side: 'own', types: ['character']}; return {steps: [{op: 'ready', sel: own}, {op: 'damage', n: 1, sel: own}, {op: 'restrict', sel: own, what: ['quest'], dur: 'turn'}], ok: true}; }
  if((pm = t.match(/^look at the top (\w+) cards of your deck\. put any number of them on the top or the bottom of your deck in any order(.*)$/))){ const rest = pm[2] ? parseEffect(pm[2].replace(/^\.\s*/, '')) : {steps: [], ok: true}; return {steps: [{op: 'scry', n: num(pm[1])}].concat(rest.steps), ok: rest.ok}; }
  if((pm = t.match(/^(.+?)\. then, choose up to (\w+) cards from chosen opponent's discard and shuffle them into their deck$/))){ const a = parseEffect(pm[1]); if(a.ok) return {steps: a.steps.concat([{op: 'shuffleOppDiscard', n: num(pm[2])}]), ok: true}; }
  if(/^the player or players with the most cards in their hand chooses and discards a card$/.test(t)) return {steps: [{op: 'mostHandDiscard'}], ok: true};
  if(/^gain lore equal to the discarded character's \{l\}$/.test(t)) return {steps: [{op: 'gainLoreDiscarded'}], ok: true};
  if((pm = t.match(/^your characters gain challenger \+(\d+) and "when this character is banished in a challenge, return this card to your hand" this turn$/))) return {steps: [{op: 'grant', sel: {mode: 'all', side: 'own', types: ['character']}, kw: 'challenger', v: +pm[1], dur: 'turn'}, {op: 'grant', sel: {mode: 'all', side: 'own', types: ['character']}, kw: 'retOnChallengeBanish', v: true, dur: 'turn'}], ok: true};
  if((pm = t.match(/^if (.+?), (.+?)\. otherwise, (.+)$/))){
    const c = parseCond(pm[1]), a = parseEffect(pm[2]), b = parseEffect(pm[3].replace(/^(?:he|she|they|it) (gets?|gains?|deals?|loses?)\b/, 'this character $1'));
    if(c && a.ok && b.ok) return {steps: [{op: 'ifElse', cond: c, then: a.steps, else: b.steps}], ok: true};
  }
  if((pm = t.match(/^(.+?)\. (?:they|he|she) may move to a location for free$/))){ const a = parseEffect(pm[1]); if(a.ok) return {steps: a.steps.concat([{op: 'freeMove', ref: true, may: true}]), ok: true}; }
  if(/^this character may move there for free$/.test(t)) return {steps: [{op: 'freeMove', self: true, locRef: true, may: true}], ok: true};
  if((pm = t.match(/^move up to (\w+) characters of yours to the same location for free$/))) return {steps: [{op: 'freeMove', n: num(pm[1]), may: true}], ok: true};
  if((pm = t.match(/^(.+?)\. gain lore equal to that location's \{l\}$/))){ const a = parseEffect(pm[1]); if(a.ok) return {steps: a.steps.concat([{op: 'gainLoreLoc', of: 'ref'}]), ok: true}; }
  if(/^gain lore equal to that location's \{l\}$/.test(t)) return {steps: [{op: 'gainLoreLoc', of: 'other'}], ok: true};
  if(/^banish one of your characters with reckless to banish chosen character with less \{s\} than that character$/.test(t)) return {steps: [{op: 'divebomb'}], ok: true};
  if((pm = t.match(/^your characters get \+(\d+) \{s\} while challenging a location this turn$/))) return {steps: [{op: 'grant', sel: {mode: 'all', side: 'own', types: ['character']}, kw: 'strVsLoc', v: +pm[1], dur: 'turn'}], ok: true};
  if(/^exert chosen opposing character and all other opposing characters with the same name$/.test(t)) return {steps: [{op: 'exertSameName'}], ok: true};
  if(/^return chosen item with cost equal to or less than this character's \{s\} to its player's hand$/.test(t)) return {steps: [{op: 'bounceItemStr'}], ok: true};
  if(/^for each character you have here, you may draw a card$/.test(t)) return {steps: [{op: 'drawPerHere', may: true}], ok: true};
  if((pm = t.match(/^reveal the top (\w+) cards of your deck\. you may put each character card with cost (\d+) or less into your hand\. put the rest on the bottom of your deck in any order$/))) return {steps: [{op: 'revealMulti', n: num(pm[1]), type: 'character', maxCost: +pm[2]}], ok: true};
  if(/^name a card, then reveal the top card of your deck\. if it's the named card, put that card into your hand\. otherwise, put it on the top of your deck$/.test(t)) return {steps: [{op: 'nameReveal'}], ok: true};
  if(/^you may play that song again from your discard for free\. if you do, put that card on the bottom of your deck instead of into your discard$/.test(t)) return {steps: [{op: 'replaySong'}], ok: true};
  if((pm = t.match(/^this character gets \+(\d+) \{l\} and loses (reckless|evasive|ward|bodyguard|rush) this turn$/))) return {steps: [{op: 'mod', sel: {mode: 'self'}, stat: 'l', n: +pm[1], dur: 'turn'}, {op: 'grant', sel: {mode: 'self'}, kw: pm[2], v: false, dur: 'turn'}], ok: true};
  if((pm = t.match(/^each player reveals the top card of their deck\. if it's an? (character|action|item|location|song) card, they may put it into their hand\. otherwise, put it on the (top|bottom) of their deck(.*)$/))){
    const rest = pm[3] ? parseEffect(pm[3].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'revealTop', type: pm[1], other: pm[2], who: 'each'}].concat(rest.steps), ok: rest.ok};
  }
  if((pm = t.match(/^(you may )?reveal the top card of your deck\. if it's an? ([a-z' ]*?)(character|action|item|location|song)? ?card,? (?:you may )?put it into your hand\. otherwise, put it on the (top|bottom) of your deck(.*)$/))){
    const rest = pm[5] ? parseEffect(pm[5].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'revealTop', type: pm[3] || null, subtype: pm[2].trim() || null, other: pm[4], may: !!pm[1]}].concat(rest.steps), ok: rest.ok};
  }
  if((pm = t.match(/^search your deck for (?:an? |up to \w+ )?([a-z' ]*?)(character|action|item|location|song)? ?cards?(?: named ([a-z0-9'.\- ]+?))?(?: with cost (\d+) or less)?(?:,? (?:and )?reveal (?:that card|it|them) to all players)?\.? (?:and )?put (?:that card|it|them) into your hand\.? (?:then,? )?shuffle your deck(.*)$/))){
    const rest = pm[5] ? parseEffect(pm[5].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'tutor', type: pm[2] || null, subtype: pm[1].trim() || null, name: pm[3] || null, maxCost: pm[4] ? +pm[4] : null}].concat(rest.steps), ok: rest.ok};
  }
  if((pm = t.match(/^(?:you may )?look at the top card of your deck\. (?:you may )?put it on either the top or the bottom of your deck(.*)$/))){
    const rest = pm[1] ? parseEffect(pm[1].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'scry', n: 1}].concat(rest.steps), ok: rest.ok};
  }
  if((pm = t.match(/^look at the top (\w+) cards of your deck\. put one on the top of your deck and the other on the bottom(.*)$/))){
    const rest = pm[2] ? parseEffect(pm[2].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'scry', n: num(pm[1])}].concat(rest.steps), ok: rest.ok};
  }
  if((pm = t.match(/^(?:you may )?pay (\d+) \{i\} to (.+)$/))){
    const rest = parseEffect(pm[2]);
    return {steps: [{op: 'payInk', n: +pm[1], may: true}].concat(rest.steps.map(x => Object.assign(x, {ifPrev: true}))), ok: rest.ok};
  }
  if((pm = t.match(/^(?:you may )?choose an opposing character\. if you do, draw (\w+) cards? unless that character's player puts that card on the bottom of their deck(.*)$/))){
    const rest = pm[2] ? parseEffect(pm[2].replace(/^\.\s*/, '')) : {steps: [], ok: true};
    return {steps: [{op: 'unlessBottom', n: num(pm[1]), may: /^you may/.test(t)}].concat(rest.steps), ok: rest.ok};
  }
  // "choose one: • A • B"
  const co = t.replace(/^you may choose one/, 'choose one').match(/^(?:(.*?)\.?\s*)?choose one:?\s*•\s*(.+)$/);
  if(co){
    const pre = co[1] ? parseEffect(co[1]) : {steps: [], ok: true};
    const opts = co[2].split(/\s*•\s*/).map(o => Object.assign({label: o.replace(/\.$/, '')}, parseEffect(o)));
    const ok = pre.ok && opts.every(o => o.ok);
    return {steps: pre.steps.concat([{op: 'chooseOne', options: opts.map(o => ({label: o.label, steps: o.steps}))}]), ok};
  }
  const steps = [];
  let ok = true;
  const sentences = t.split(/\.\s+/);
  for(const sent of sentences){
    let s = sent.trim().replace(/^then,? (?=if )/, '');
    if(!s) continue;
    let ow;
    if((ow = s.match(/^otherwise,? (.+)$/))){
      const prevC = [...steps].reverse().find(x => x.cond);
      const eb = parseEffect(ow[1].replace(/^(?:he|she|they|it) (gets?|gains?|deals?|loses?)\b/, 'this character $1'));
      if(prevC && eb.ok && !/^put it on the (top|bottom)/.test(ow[1])){ prevC.else = eb.steps; continue; }
    }
    let imc;
    if((imc = s.match(/^if (?:a|an) ([a-z' ]+?) character is chosen, (.+?),? instead$/)) || (imc = s.match(/^if (?:the chosen character is named|a character named) ([\p{L}\d'.\-!?& ]+?)(?: is chosen)?, (.+?),? instead$/u))){
      const prev = [...steps].reverse().find(x => x.sel && x.sel.mode === 'chosen');
      const alt = parseClause(imc[2]);
      if(prev && alt){ if(alt.op === prev.op && alt.dur === 'perm' && prev.dur) alt.dur = prev.dur; if(alt.sel && (alt.sel.mode === 'self' || alt.sel.mode === 'ref')) alt.sel = {mode: 'ref'}; prev.alt = {filter: /named/.test(s) ? {name: imc[1].trim()} : {subtype: imc[1].trim()}, step: alt}; continue; }
    }
    let im0;
    if((im0 = s.match(/^if (?:that|the chosen) character (has damage|is damaged|has no damage|is exerted), (.+?),? instead$/))){
      const prev = [...steps].reverse().find(x => x.sel && x.sel.mode === 'chosen');
      let alt = parseClause(im0[2]); let dm;
      if(!alt && (dm = im0[2].match(/^deal (\d+) damage$/))) alt = {op: 'damage', n: +dm[1], sel: {mode: 'ref'}};
      if(prev && alt){ prev.alt = {filter: /no damage/.test(im0[1]) ? {damaged: false} : /exerted/.test(im0[1]) ? {exerted: true} : {damaged: true}, step: alt}; continue; }
    }
    // "If …, <effekt>" mit Bedingung
    let cond = null, m;
    if(!/,/.test(s) && (m = s.match(/^(if you have a character here) (.+)$/))) s = m[1] + ', ' + m[2];
    if((m = s.match(/^(if [^,]+), (.+)$/)) && !/^if you do/.test(s)){
      cond = parseCond(m[1]);
      if(!cond){ ok = false; steps.push({op: 'manual', text: sent}); continue; }
      s = m[2];
    }
    const parts = s.split(/,? then,? |, and (?=(?:draw|gain|deal|banish|return|ready|exert|each|remove|put|they|you|chosen|this|it)\b)| and (?=(?:draw|gain|each opponent|they|you may|you gain|get \d|it gains|it gets|this character gets|deal|chosen (?:character|opposing))\b)|; /);
    // "if a villain character is chosen, they get +3 {s} instead" / "if the chosen character is named X, …"
    let im;
    if((im = s.match(/^if (?:that|the chosen) character (has damage|is damaged|has no damage|is exerted), (.+?),? instead$/))){
      const prev = [...steps].reverse().find(x => x.sel && x.sel.mode === 'chosen');
      let alt = parseClause(im[2]); let dm;
      if(!alt && (dm = im[2].match(/^deal (\d+) damage$/))) alt = {op: 'damage', n: +dm[1], sel: {mode: 'ref'}};
      if(prev && alt){ prev.alt = {filter: /no damage/.test(im[1]) ? {damaged: false} : /exerted/.test(im[1]) ? {exerted: true} : {damaged: true}, step: alt}; continue; }
    }
    if(cond && /\binstead$/.test(s)){
      const prev = steps[steps.length - 1];
      let y = parseClause(s.replace(/,? instead$/, ''));
      let dm;
      if(!y && prev && prev.sel && (dm = s.match(/^deal (\d+) damage instead$/))) y = {op: 'damage', n: +dm[1], sel: prev.sel};
      if(!y && prev && prev.op === 'mod' && (dm = s.match(/^(?:it|they|he|she|that character|the chosen character|chosen character) gets? ([+-]\d+) \{(s|w|l)\} this turn instead$/))) y = {op: 'mod', n: +dm[1], stat: dm[2], dur: 'turn', sel: prev.sel};
      if(y && prev && !prev.cond && prev.op !== 'manual' && y.op === prev.op){
        if(prev.sel && prev.sel.mode === 'chosen' && y.sel && y.sel.mode === 'chosen' && y.op === prev.op) y.sel = prev.sel;
        prev.condNot = cond; y.cond = cond; steps.push(y); continue;
      }
      ok = false; steps.push({op: 'manual', text: sent}); continue;
    }
    for(const part of parts){
      // "you may draw a card and gain 1 lore" → may vererben
      let st = parseClause(part);
      if(st && /\b(?:for each|equal to|this way|instead|that many|that much|the same number)\b/.test(part) && !st.per && !st.nExpr && !(st.op === 'noop') && !/^(?:if you do|you may have)/.test(part)) st = null;
      if(st && st.op === 'noop' && st.counters){ const prev = steps[steps.length - 1]; if(prev && prev.op === 'damage') prev.counters = true; continue; }
      if(st){ if(cond) st.cond = cond; steps.push(st); }
      else { ok = false; steps.push({op: 'manual', text: part}); }
    }
  }
  // aufeinanderfolgende unerkannte Teile zu einer Hand-Auflösung zusammenfassen
  const merged = [];
  for(const st of steps){
    const prev = merged[merged.length - 1];
    if(st.op === 'manual' && prev && prev.op === 'manual'){ prev.text += '. ' + st.text; continue; }
    merged.push(st);
  }
  return {steps: merged, ok};
}

/* ---------------- Trigger-Grammatik ----------------
   "wer" (Subjekt) + "was" (Ereignis) → Spezifikation {ev, who, sel, player, obj, here, inChallenge, attacker}
   ---------------------------------------------------- */
const SELF_RE = /^(?:this character|this item|this location|he|she|it|they)\b/;
// Subjekt "eine deiner anderen Helden-Figuren", "ein gegnerischer Charakter", "einer deiner Gegenstände" …
function parseSubject(ph){
  ph = ph.trim();
  if(SELF_RE.test(ph) && /^(?:this character|this item|this location|he|she|it|they)$/.test(ph)) return {who: 'self'};
  const sel = {mode: 'all', side: 'any', types: ['character']};
  let m, rest = ph;
  if((m = rest.match(/^(one of your|one of your opponents'|one of an opponent's|an opponent's|your|each of your|a|an|another|any|one of the) /))){
    const w = m[1];
    if(/opponent/.test(w)) sel.side = 'opp'; else if(/your/.test(w)) sel.side = 'own';
    if(w === 'another') sel.other = true;
    rest = rest.slice(m[0].length);
  } else return null;
  if((m = rest.match(/^(other) /))){ sel.other = true; rest = rest.slice(m[0].length); }
  if((m = rest.match(/^(opposing) /))){ sel.side = 'opp'; rest = rest.slice(m[0].length); }
  m = rest.match(/^((?:[a-z'\-]+ )*?)(characters?|items?|locations?|cards?)(.*)$/);
  if(!m) return null;
  sel.types = typesOf(m[2]);
  statusWords(m[1], sel);
  const tail = m[3];
  const used = trailing(tail, sel);
  if(tail.slice(used).trim()) return null;
  return {who: 'sel', sel};
}
function parseObj(ph){
  // Objekt bei "fordert … heraus": "another character", "a damaged character", "a hyena character", "a character with 3 {s} or more"
  if(!ph) return null;
  const sel = {mode: 'all', side: 'any', types: ['character']};
  let m = ph.trim().match(/^(?:another|a|an|one of your opponents'|an opposing) ((?:[a-z'\-]+ )*?)(characters?|locations?)(.*)$/);
  if(!m) return null;
  sel.types = typesOf(m[2]);
  statusWords(m[1], sel);
  if(sel.subtype === 'opposing'){ delete sel.subtype; sel.side = 'opp'; }
  const used = trailing(m[3], sel);
  if(m[3].slice(used).trim()) return null;
  return sel;
}
// Ereignis für Figuren-Subjekte
const CHAR_EVENTS = [
  [/^quests(?: while here| while at this location)?$/, m => ({ev: 'quest', here: /here|this location/.test(m[0])})],
  [/^quests while at a location$/, () => ({ev: 'quest', atLoc: true})],
  [/^challenges(?: another character)? while at a location$/, () => ({ev: 'challenges', atLoc: true})],
  [/^challenges and is banished$/, () => ({ev: 'banished', inChallenge: true, attacker: true})],
  [/^is challenged and banished$/, () => ({ev: 'banished', inChallenge: true, defender: true})],
  [/^challenges(?: (.+?))?(?: while here)?$/, m => { const o = m[1] ? parseObj(m[1]) : null; if(m[1] && !o) return null; return {ev: 'challenges', obj: o, here: /while here/.test(m[0])}; }],
  [/^is challenged(?: while here)?$/, m => ({ev: 'challenged', here: /here/.test(m[0])})],
  [/^is banished(?: in a challenge)?(?: while here)?$/, m => ({ev: 'banished', inChallenge: /challenge/.test(m[0]), here: /here/.test(m[0])})],
  [/^is banished(?: in a challenge)? or returned to (?:your|their) hand$/, () => ({ev: 'leavesPlay'})],
  [/^banishes another character in a challenge$/, () => ({ev: 'banishesInChallenge'})],
  [/^banishes a character in a challenge$/, () => ({ev: 'banishesInChallenge'})],
  [/^(?:is dealt damage|takes damage|is damaged)(?: while here)?$/, m => ({ev: 'damaged', here: /here/.test(m[0])})],
  [/^deals damage to another character in a challenge$/, () => ({ev: 'dealsChallengeDamage'})],
  [/^moves to a location$/, () => ({ev: 'moves'})],
  [/^challenge(?: (.+?))?$/, m => { const o = m[1] ? parseObj(m[1]) : null; if(m[1] && !o) return null; return {ev: 'challenges', obj: o}; }],
  [/^quest$/, () => ({ev: 'quest'})],
  [/^moves here$/, () => ({ev: 'moves', toHere: true})],
  [/^sings a song$/, () => ({ev: 'sings'})],
  [/^is returned to (?:your|their|its player's) hand(?: from play)?$/, () => ({ev: 'returnedToHand'})],
  [/^leaves play$/, () => ({ev: 'leavesPlay'})],
  [/^readies$|^is readied$/, () => ({ev: 'readied'})],
  [/^exerts$|^is exerted$/, () => ({ev: 'exerted'})],
];
// Ereignis für Spieler-Subjekte (du / ein Gegner)
function playerEvent(v){
  let m;
  v = v.replace(/ in a turn$/, '').replace(/ this turn$/, '');
  if(/^plays? an? character, item,? or location$/.test(v)) return {ev: 'play', sel: {mode: 'all', side: 'any', types: ['character', 'item', 'location']}};
  if((m = v.match(/^plays? (?:(?:another|a second|an|a)\b ?)?((?:[a-z'\-]+ )*?)(characters?|items?|locations?|actions?|songs?|cards?)(?: that isn't a song)?((?: [a-z]+ \{?[a-z0-9]+\}?(?: or (?:less|more))?| named [a-z0-9'.\- ]+| with [a-z +\d{}]+)*)$/))){
    const sel = {mode: 'all', side: 'any'};
    const t = m[2].replace(/s$/, '');
    sel.types = t === 'song' ? ['action'] : t === 'card' ? null : typesOf(t);
    if(t === 'song') sel.song = true;
    if(t === 'action' && /isn't a song/.test(v)) sel.song = false;
    if(/another/.test(v)) sel.other = true;
    statusWords(m[1], sel);
    if(m[3] && trailing(m[3], sel) !== m[3].length) return null;
    if(/a second/.test(v)) sel.second = true;
    return {ev: 'play', sel};
  }
  if(/^draws? (?:a card|\w+ or more cards)$/.test(v)) return {ev: 'draw'};
  if(/^removes? an ink drop$/.test(v)) return {ev: 'dropRemoved'};
  if((m = v.match(/^puts? a card under (this character|him|her|it|one of your characters)$/))) return {ev: 'under', underSelf: !/one of your/.test(m[1])};
  if(/^discards? (?:a card|\w+ or more cards|one or more cards)$/.test(v)) return {ev: 'discard'};
  if(/^puts? a card into (?:your|their) inkwell$/.test(v)) return {ev: 'ink'};
  if((m = v.match(/^removes? (?:(\w+) or more )?damage from (?:one of your characters|a character|another character|one of your locations|any character)$/))) return {ev: 'heal'};
  if(/^sings? a song$/.test(v)) return {ev: 'sings'};
  if(/^plays? a song$/.test(v)) return {ev: 'play', sel: {mode: 'all', side: 'any', types: ['action'], song: true}};
  if(/^(?:has|have) no cards in (?:your|their) hand$/.test(v)) return null;
  return null;
}
function parseTriggerClause(c){
  let m;
  c = c.trim();
  if((m = c.match(/^at the (start|end) of (your|each opponent's|an opponent's|each|each player's) turn$/)))
    return [{ev: m[1] === 'start' ? 'turnStart' : 'turnEnd', who: 'player', player: m[2] === 'your' ? 'you' : /opponent/.test(m[2]) ? 'opp' : 'any'}];
  if(!(m = c.match(/^(?:when|whenever|each time) (.+)$/))) return null;
  let t = m[1];
  // "you play this character" / "… or another X character"
  if((m = t.match(/^you play this (?:character|item|location)(?: or another ((?:[a-z'\-]+ )*?)character)?$/))){
    const out = [{ev: 'play', who: 'self'}];
    if(m[1] !== undefined && m[1] !== null && /another/.test(t)){ const sel = {mode: 'all', side: 'own', types: ['character'], other: true}; statusWords(m[1], sel); out.push({ev: 'play', who: 'player', player: 'you', sel}); }
    return out;
  }
  if(/^you play this (?:character|item|location) on top of|^you shift this character/.test(t)) return null;
  if(/^(?:you )?ready this character$/.test(t)) return [{ev: 'readied', who: 'self'}];
  if((m = t.match(/^one of your actions deals damage to (an opposing character|a character|an opposing character or location)$/))) return [{ev: 'damaged', who: 'sel', sel: {mode: 'all', side: /opposing/.test(m[1]) ? 'opp' : 'any', types: /location/.test(m[1]) ? ['character', 'location'] : ['character']}, byAction: 'own'}];
  if((m = t.match(/^(you|an opponent|your opponent|each opponent|a player|any player|one of your opponents) (.+)$/))){
    const pe = playerEvent(m[2]);
    if(!pe) return null;
    const player = m[1] === 'you' ? 'you' : /opponent/.test(m[1]) ? 'opp' : 'any';
    return [Object.assign({who: 'player', player}, pe, pe.sel ? {sel: Object.assign(pe.sel, {side: 'any'})} : {})];
  }
  if((m = t.match(/^(?:you )?ready this character$/))) return [{ev: 'readied', who: 'self'}];
  if((m = t.match(/^a card is put into your inkwell$/))) return [{ev: 'ink', who: 'player', player: 'you'}];
  // Subjekt + Ereignis: längstes passendes Subjekt suchen
  const words = t.split(' ');
  for(let i = words.length - 1; i >= 1; i--){
    const subj = words.slice(0, i).join(' '), verb = words.slice(i).join(' ');
    const sj = parseSubject(subj);
    if(!sj) continue;
    for(const [re, fn] of CHAR_EVENTS){
      const vm = verb.match(re);
      if(!vm) continue;
      const evd = fn(vm);
      if(!evd) continue;
      return [Object.assign({}, sj, evd)];
    }
  }
  return null;
}
// Ganzen Auslöser am Textanfang finden: gibt {specs, body} oder null
function parseTrigger(ce){
  // Kommas innerhalb von Aufzählungen schützen
  const prot = ce.replace(/character, item,? or location/g, 'character§ item§ or location').replace(/(\w), (\w+), and (\w+) characters/g, '$1§ $2§ and $3 characters');
  if(!/^(?:when|whenever|each time|at the (?:start|end) of)/.test(prot)) return null;
  const tryHead = (headP, bodyP) => {
    const head = headP.replace(/§/g, ','), body = bodyP.replace(/§/g, ',');
    const specs = [];
    for(let part of head.split(/ and (?=when|whenever|at the)/)){
      let alsoQuest = false, onlyYour = false;
      part = part.replace(/^(when|whenever) (?:he|she|it) (?=banishes|quests|challenges|is )/, '$1 this character ');
      if(/ during your turn$/.test(part)){ onlyYour = true; part = part.replace(/ during your turn$/, ''); }
      if(/ and whenever (?:he|she|it|they) quests?$/.test(part)){ alsoQuest = true; part = part.replace(/ and whenever (?:he|she|it|they) quests?$/, ''); }
      const sp = parseTriggerClause(part);
      if(!sp) return null;
      specs.push(...(onlyYour ? sp.map(x => Object.assign({}, x, {onlyYour: true})) : sp));
      if(alsoQuest) specs.push({ev: 'quest', who: 'self'});
    }
    return {specs, body: body.trim()};
  };
  // 1) an Kommas trennen (von links)
  for(let i = prot.indexOf(','); i > 0; i = prot.indexOf(',', i + 1)){
    const r = tryHead(prot.slice(0, i), prot.slice(i + 1));
    if(r) return r;
  }
  // 2) ohne Komma: vor dem ersten typischen Effekt-Verb
  const m = prot.match(/^(.*?)\s+(?=(?:you may |draw |gain |each opponent |deal |banish |return |ready |chosen |put |exert |look ))(.+)$/);
  if(m){ const r = tryHead(m[1], m[2]); if(r) return r; }
  return null;
}

/* ---------------- Statische Fähigkeiten ---------------- */
function parseStatic(text){
  let t = clean(text).replace(/\.$/, ''), m, cond = null;
  let cm;
  if((cm = t.match(/^(.+?) (gains?|gets?) ((?:resist|challenger) \+\d+|evasive|ward|rush|bodyguard|support|[+-]\d+ \{[slw]\}) and (gains?|gets?) (.+)$/))){
    const a = parseStatic(cm[1] + ' ' + cm[2] + ' ' + cm[3]), b = parseStatic(cm[1] + ' ' + cm[4] + ' ' + cm[5]);
    if(a && b && a.aura && b.aura && JSON.stringify(a.aura.sel) === JSON.stringify(b.aura.sel) && JSON.stringify(a.cond) === JSON.stringify(b.cond) && !(a.aura.kw && b.aura.kw)){
      return Object.assign({}, a, {aura: Object.assign({}, a.aura, b.aura, {mods: (a.aura.mods || []).concat(b.aura.mods || [])})});
    }
  }
  // Bedingung vorne oder hinten
  if(/^you may have up to \d+ copies|^you may have any number of cards named/.test(t)) return {cond: null, noop: true};
  if(/^a character with cost \d+ or more can \{e\} to sing this song for free/.test(t)) return {cond: null, noop: true};
  if(/^(?:this song|this action) can be sung by/.test(t)) return {cond: null, noop: true};
  if(/^during each opponent's turn, the first time this character would/.test(t)) return {cond: null, flag: 'shieldOppTurn'};
  if((m = t.match(/^your characters named ([a-z0-9'.\- ]+?) may move here for free$/))) return {cond: null, moveFreeName: m[1]};
  if(/^your locations and characters at locations gain resist \+1$/.test(t)) return {cond: null, aura: {sel: {mode: 'all', side: 'own', types: ['location', 'character'], locOrAtLoc: true}, kw: {k: 'resist', v: 1}}};
  if((m = t.match(/^characters named ([a-z0-9'.\- ]+?) lose (evasive|ward|rush|bodyguard) and can't gain \2$/))) return {cond: null, aura: {sel: {mode: 'all', side: 'any', types: ['character'], name: m[1]}, noKw: m[2]}};
  if(/^whenever a character is challenged and banished while here, banish the challenging character$/.test(t)) return {cond: null, flag: 'banishChallengerHere'};
  if((m = t.match(/^for each location you have in play, this character gains resist \+(\d+) and gets \+(\d+) \{l\}$/))) return {cond: null, aura: {sel: {mode: 'self'}, kw: {k: 'resist', v: +m[1], per: {k: 'count', sel: {mode: 'all', side: 'own', types: ['location']}}}, mods: [{stat: 'l', n: +m[2], per: {k: 'count', sel: {mode: 'all', side: 'own', types: ['location']}}}]}};
  if(/^you may play any character with shift on this character as if this character had any name$/.test(t)) return {cond: null, flag: 'morph'};
  if((m = t.match(/^if you have a character named ([a-z0-9'.\- ]+?) in play, you may use this item's [a-z' ]+ ability for free$/))) return {cond: {haveNamed: m[1]}, flag: 'freeActivate'};
  if(/^whenever one of your other characters would be dealt damage, put that many damage counters on this character instead$/.test(t)) return {cond: null, flag: 'shieldAnother'};
  if(/^while this character is exerted and you have no cards in your hand, opponents can't play actions$/.test(t)) return {cond: {selfExerted: true, maxHand: 0}, oppFlag: 'cantPlay_action'};
  if(/^during challenges, your characters deal damage with their/.test(t) && /\{w\} instead of their \{s\}$/.test(t)) return {cond: null, wpDamage: 'own'};
  if((m = t.match(/^(during your turn|during an opponent's turn|while [^,]+|if [^,]+), (.+)$/))){ cond = parseCond(m[1]); if(!cond) return null; t = m[2]; }
  if((m = t.match(/^(.+?),? (during your turn|while .+)$/))){ const c = parseCond(m[2]); if(c){ cond = c; t = m[1]; } }
  const out = {cond};
  // Kostenreduktion
  if((m = t.match(/^you pay (\d+) \{i\} less to play ([a-z' ]*?)(characters?|actions?|songs?|items?|locations?|this character|cards?)(?: named ([a-z0-9'.\- ]+))?(?:\.)?$/)))
    return Object.assign(out, {costRed: {n: +m[1], what: m[3].replace(/s$/, ''), subtype: m[2].trim() || null, name: m[4] || null, self: m[3] === 'this character'}});
  if((m = t.match(/^this character can't be challenged(?:\.)?$/))) return Object.assign(out, {flag: 'cantBeChallenged'});
  if((m = t.match(/^this character can't (quest|challenge|ready)(?: or (quest|challenge|ready))?(?:\.)?$/))) return Object.assign(out, {flags: [m[1], m[2]].filter(Boolean).map(x => 'cant' + x[0].toUpperCase() + x.slice(1))});
  if((m = t.match(/^this character can challenge ready characters(?:\.)?$/))) return Object.assign(out, {flag: 'challengeReady'});
  if((m = t.match(/^this character enters play exerted(?:\.)?$/))) return Object.assign(out, {flag: 'entersExerted'});
  if((m = t.match(/^this character enters play with (\d+) damage(?:\.)?$/))) return Object.assign(out, {entersDamage: +m[1]});
  if((m = t.match(/^this character can't ready(?:\.)?$/))) return Object.assign(out, {flag: 'cantReady'});
  if((m = t.match(/^this character can't be chosen by opponents(?:\.)?$/))) return Object.assign(out, {flag: 'ward'});
  if((m = t.match(/^this character can't sing songs(?:\.)?$/))) return Object.assign(out, {flag: 'cantSing'});
  if((m = t.match(/^this character can't be dealt damage(?:\.)?$/))) return Object.assign(out, {flag: 'noDamage'});
  if((m = t.match(/^this character can't \{e\} to sing songs(?:\.)?$/))) return Object.assign(out, {flag: 'cantSing'});
  if((m = t.match(/^this (?:item|location|character) enters play exerted(?: and can't ready at the start of your turn)?$/))) return Object.assign(out, {flags: /can't ready/.test(t) ? ['entersExerted', 'cantReady'] : ['entersExerted']});
  if((m = t.match(/^this character can't ready at the start of your turn$/))) return Object.assign(out, {flag: 'cantReady'});
  if((m = t.match(/^once during your turn, you pay (\d+) \{i\} less for the next (character|item|action|song|location|card) you play this turn$/))) return Object.assign(out, {costRed: {n: +m[1], what: m[2], once: true}});
  if((m = t.match(/^if (.+?), you can play this character for free$/))){ const c = parseCond('if ' + m[1]); if(c) return Object.assign(out, {cond: c, costRed: {n: 99, what: 'character', self: true}}); return null; }
  if((m = t.match(/^(?:during each opponent's turn, )?the first time this character would (?:take|be dealt) damage(?: during each opponent's turn)?, (?:she|he|it|they|this character) takes? no damage instead$/))) return Object.assign(out, {flag: 'shieldOppTurn'});
  if((m = t.match(/^during challenges, your characters deal damage with their \{w\} instead of their \{s\}$/))) return Object.assign(out, {wpDamage: 'own'});
  if((m = t.match(/^you can play this character for free$/))) return Object.assign(out, {costRed: {n: 99, what: 'character', self: true}});
  if((m = t.match(/^this character may enter play exerted$/))) return Object.assign(out, {flag: 'mayEnterExerted'});
  if((m = t.match(/^all characters lose rush and can't gain rush$/))) return Object.assign(out, {globalNo: 'rush'});
  if((m = t.match(/^you pay (\d+) \{i\} less to shift a character on top of this character$/))) return Object.assign(out, {shiftRed: +m[1]});
  if((m = t.match(/^this character can't (quest|challenge)(?: or (quest|challenge))? unless (.+)$/))){
    let u = m[3].replace(/^it is /, 'this character is ');
    const c = parseCond('if ' + u) || parseCond('while ' + u);
    if(c) return Object.assign(out, {flags: [m[1], m[2]].filter(Boolean).map(x => 'cant' + x[0].toUpperCase() + x.slice(1)), unless: c});
    return null;
  }
  if((m = t.match(/^you can't play this character unless you have (\w+) or more (other )?characters in play$/))) return Object.assign(out, {playReq: {minChars: num(m[1])}});
  if((m = t.match(/^characters (gets?|gains?|can't be challenged)(.*?) while here$/))){
    const sel = {mode: 'all', side: 'any', types: ['character'], here: true, atLoc: true};
    const rest = (m[1] + m[2]).trim();
    let mm;
    if((mm = rest.match(/^gets? ([+-]\d+) \{(s|w|l)\}$/))) return Object.assign(out, {aura: {sel, mods: [{stat: mm[2], n: +mm[1]}]}});
    if((mm = rest.match(/^gains? (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)(?: and (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+))?$/))) return Object.assign(out, {aura: {sel, kws: [mm[1], mm[2]].filter(Boolean).map(parseKeyword)}});
    if(/^can't be challenged$/.test(rest)) return Object.assign(out, {aura: {sel, flags: ['cantBeChallenged']}});
    return null;
  }
  if((m = t.match(/^you pay (\d+) \{i\} less to move (?:your characters|a character of yours|characters) (?:to a location|here)(?:\.)?$/))) return Object.assign(out, {moveRed: +m[1], here: /here/.test(t)});
  if((m = t.match(/^your ([a-z' ]+?) characters may move here for free(?:\.)?$/))) return Object.assign(out, {moveFree: m[1]});
  if((m = t.match(/^(?:during your turn, )?you may (?:ink|put) an additional card(?: into your inkwell)?(?: this turn)?(?:\.)?$/))) return Object.assign(out, {extraInk: 1});
  if((m = t.match(/^characters with cost (\d+) or less can't challenge (this character|your characters)(?:\.)?$/))) return Object.assign(out, {protCost: +m[1], scope: m[2] === 'this character' ? 'self' : 'own'});
  if((m = t.match(/^this character gets ([+-]\d+) \{(s|w|l)\} for each (.+)$/))){ const c = parseCount(m[3]); if(c) return Object.assign(out, {aura: {sel: {mode: 'self'}, mods: [{stat: m[2], n: +m[1], per: c}]}}); }
  if((m = t.match(/^for each (.+?), you pay (\d+) \{i\} less to play this character(?:\.)?$/))){ const c = parseCount(m[1]); if(c) return Object.assign(out, {costRed: {n: +m[2], per: c, self: true, what: 'character'}}); }
  if((m = t.match(/^your ((?:[a-z]+, )+(?:and|or) [a-z]+) characters (?:get|gain) ([+-]\d+) \{(s|w|l)\}$/))){
    const subs = m[1].split(/,\s*(?:and |or )?|\s+(?:and|or)\s+/).map(x => x.trim()).filter(Boolean);
    return Object.assign(out, {aura: {sel: {mode: 'all', side: 'own', types: ['character'], subtypes: subs}, mods: [{stat: m[3], n: +m[2]}]}});
  }
  const p = parseSel(t);
  if(p){
    const rest = t.slice(p.len).trim();
    const sel = (p.sel.mode === 'self' || p.sel.mode === 'ref') ? {mode: 'self'} : p.sel;
    if(sel.mode !== 'self' && sel.mode !== 'all') return null;
    if((m = rest.match(/^gets? ([+-]\d+) \{(s|w|l)\}(?: and ([+-]\d+) \{(s|w|l)\})?(?: this turn)?$/))){
      const mods = [{stat: m[2], n: +m[1]}]; if(m[3]) mods.push({stat: m[4], n: +m[3]});
      return Object.assign(out, {aura: {sel, mods}});
    }
    if((m = rest.match(/^(?:gain|gains|have|has) (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+) and (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)$/))){
      return Object.assign(out, {aura: {sel, kws: [parseKeyword(m[1]), parseKeyword(m[2])]}});
    }
    if((m = rest.match(/^gets? ([+-]\d+) \{(s|w|l)\} for each (.+)$/))){ const c = parseCount(m[3]); if(c) return Object.assign(out, {aura: {sel, mods: [{stat: m[2], n: +m[1], per: c}]}}); }
    if((m = rest.match(/^(?:gain|gains|have|has) (rush|evasive|ward|bodyguard|support|reckless|alert|challenger \+\d+|resist \+\d+)$/))){
      const k = parseKeyword(m[1]);
      return Object.assign(out, {aura: {sel, kw: k}});
    }
    if((m = rest.match(/^gains? "(.+?)\.?"$/))){
      const inner = m[1], cm = inner.match(/^(.*?)\s[–—-]\s(.*)$/);
      if(cm){
        const cost = parseCosts(cm[1]), e = parseEffect(cm[2]);
        if(cost.ok && e.ok) return Object.assign(out, {aura: {sel, grant: {kind: 'activated', name: 'verliehen', text: inner, cost, steps: e.steps, ok: true}}});
      }
      return null;
    }
    if((m = rest.match(/^can't (quest|challenge)(?: or (quest|challenge))?$/))) return Object.assign(out, {aura: {sel, flags: [m[1], m[2]].filter(Boolean).map(x => 'cant' + x[0].toUpperCase() + x.slice(1))}});
    if((m = rest.match(/^can't be challenged$/))) return Object.assign(out, {aura: {sel, flags: ['cantBeChallenged']}});
  }
  return null;
}

/* ---------------- Aktivierte Fähigkeiten ---------------- */
function parseCosts(c){
  const t = clean(Array.isArray(c) ? c.join(', ') : c).replace(/choose and discard/g, 'discard').replace(/^pay /, '');
  const out = {exert: false, ink: 0, banishSelf: false, discard: 0, exertOther: null, banishOther: null, ok: true};
  for(const part of t.split(/,\s*|\s+and\s+/)){
    const p = part.trim(); let m;
    if(!p) continue;
    if(p === '{e}') out.exert = true;
    else if((m = p.match(/^(\d+) \{i\}$/))) out.ink += +m[1];
    else if(/^banish this (item|character|location)$/.test(p)) out.banishSelf = true;
    else if((m = p.match(/^\{e\} (?:one of your|another of your|an?) (?:other )?(character|item)s?(?: of yours)?$/))) out.exertOther = m[1];
    else if((m = p.match(/^banish (?:one of your|another of your) (?:other )?(characters?|items?|locations?)$/))) out.banishOther = m[1].replace(/s$/, '');
    else if((m = p.match(new RegExp('^(?:choose and )?discard ' + W + ' cards?$')))) out.discard += num(m[1]);
    else if((m = p.match(/^discard an? (character|action|item|song|location) card$/))){ out.discard += 1; out.discardType = m[1]; }
    else out.ok = false;
  }
  return out;
}

/* ---------------- Gesamte Karte ---------------- */
function compileAbilities(card){
  const kw = {};
  const abil = [];
  let manualText = [];
  const raw = card.abilities || [];
  for(const a of raw){
    const type = a.type || '';
    if(type === 'keyword'){
      const k = parseKeyword(a.fullText || ((a.keyword || '') + ' ' + (a.keywordValue || '')));
      if(k){ kw[k.k] = k.v; if(k.v && k.v.manual) manualText.push(a.fullText); }
      else manualText.push(a.fullText || a.keyword);
      continue;
    }
    const effectText = stripName(a.effect || a.fullText || '', a.name);
    const full = a.fullText || effectText;
    let om0;
    if(type === 'activated' && (om0 = clean(effectText).match(/^once (?:during your turn|per turn),? you may (.+?) to (.+)$/))){
      const cost = parseCosts(om0[1]), e = parseEffect(om0[2]);
      if(cost.ok && e.ok){ abil.push({kind: 'activated', name: a.name || '', text: full, cost, steps: e.steps, ok: true, oncePerTurn: true}); continue; }
    }
    if(type === 'activated'){
      let costs = a.costs || a.costsText, eff = effectText;
      if(!costs){ const m = sym(full).match(/^(.*?)\s[–—-]\s(.*)$/); if(m){ costs = stripName(m[1], a.name); eff = m[2]; } }
      const cost = parseCosts(costs || '');
      const e = parseEffect(eff);
      const ok = cost.ok && e.ok;
      abil.push({kind: 'activated', name: a.name || '', text: full, cost, steps: e.steps, ok});
      if(!ok) manualText.push(full);
      continue;
    }
    // Trigger erkennen
    let ce = clean(effectText), pre = {};
    let pm;
    if((pm = ce.match(/^once (?:during your turn|per turn),? /))){ pre.once = true; if(/during your turn/.test(pm[0])) pre.yourTurn = true; ce = ce.slice(pm[0].length); }
    if((pm = ce.match(/^during your turn,? /))){ pre.yourTurn = true; ce = ce.slice(pm[0].length); }
    if((pm = ce.match(/^during (?:an opponent's|each opponent's|opponents') turns?,? /))){ pre.yourTurn = false; ce = ce.slice(pm[0].length); }
    if((pm = ce.match(/^(while [^,]+), (?=when|whenever)/))){ const c = parseCond(pm[1]); if(c){ pre.cond = c; ce = ce.slice(pm[0].length); } }
    if((pm = ce.match(/^if you used shift to play this character, (.+?) when (?:he|she|it|they|this character) enters? play\.?$/))){ ce = 'when you play this character, if you used shift to play this character, ' + pm[1]; }
    if((pm = ce.match(/^once (?:during your turn|per turn),? /))){ pre.once = true; if(/during your turn/.test(pm[0])) pre.yourTurn = true; ce = ce.slice(pm[0].length); }
    const tp = parseTrigger(ce);
    if(tp){
      let body = tp.body, cond = null, m;
      if((m = body.match(/^(if [^,]+), (.+)$/)) && !/^if you do/.test(body)){ cond = parseCond(m[1]); if(cond) body = m[2]; else { cond = null; } }
      if(pre.yourTurn !== undefined) cond = Object.assign({}, cond || {}, {yourTurn: pre.yourTurn});
      if(pre.cond) cond = Object.assign({}, cond || {}, pre.cond);
      if(tp.specs.some(sp => sp.atLoc)) cond = Object.assign({}, cond || {}, {selfAtLoc: true});
      let e = parseEffect(body);
      let okCond = !(m && /^if /.test(tp.body) && !cond);
      if(!okCond || !e.ok){ const e2 = parseEffect(tp.body); if(e2.ok){ e = e2; okCond = true; cond = pre.yourTurn !== undefined ? {yourTurn: pre.yourTurn} : (pre.cond || null); } }
      abil.push({kind: 'triggered', name: a.name || '', text: full, on: tp.specs, cond, once: !!pre.once, steps: okCond ? e.steps : [{op: 'manual', text: tp.body}], ok: e.ok && okCond});
      if(!(e.ok && okCond)) manualText.push(full);
      continue;
    }
    if(type === 'triggered'){
      const st0 = parseStatic(effectText);
      if(st0 && (!/^(when|whenever|at the)/.test(ce) || st0.flag)){ abil.push(Object.assign({kind: 'static', name: a.name || '', text: full, ok: true}, st0)); continue; }
    }
    if(type === 'triggered' || /^(when|whenever|at the)/.test(ce)){
      abil.push({kind: 'triggered', name: a.name || '', text: full, on: null, steps: [{op: 'manual', text: full}], ok: false});
      manualText.push(full);
      continue;
    }
    // "once during your turn, you may X to Y" → wie eine aktivierte Fähigkeit (einmal pro Zug)
    let om;
    if((om = clean(effectText).match(/^once (?:during your turn|per turn),? you may (.+?) to (.+)$/))){
      const cost = parseCosts(om[1]), e = parseEffect(om[2]);
      if(cost.ok && e.ok){ abil.push({kind: 'activated', name: a.name || '', text: full, cost, steps: e.steps, ok: true, oncePerTurn: true}); continue; }
    }
    // statisch
    const st = parseStatic(effectText);
    if(st){ abil.push(Object.assign({kind: 'static', name: a.name || '', text: full, ok: true}, st)); continue; }
    abil.push({kind: 'static', name: a.name || '', text: full, ok: false});
    manualText.push(full);
  }
  // Keywords nur aus keywordAbilities (falls abilities fehlen)
  for(const k of (card.keywordAbilities || [])){
    const p = parseKeyword(k);
    if(p && kw[p.k] === undefined) kw[p.k] = p.v;
  }
  // Aktionen / Lieder
  let action = null;
  if(card.type === 'Action'){
    const effects = card.effects && card.effects.length ? card.effects : [stripName(card.fullText || '')];
    const text = effects.join(' ');
    const e = parseEffect(text);
    action = {steps: e.steps, ok: e.ok, text};
    if(!e.ok) manualText.push(text);
  }
  return {kw, abil, action, auto: manualText.length === 0, manual: manualText};
}
function stripName(full, name){
  let t = String(full || '').replace(/\s*\n\s*/g, ' ').trim();
  if(name){ const n = String(name).replace(/\s*\n\s*/g, ' ').trim(); if(n && t.toLowerCase().startsWith(n.toLowerCase())) t = t.slice(n.length).trim(); }
  // Name in Großbuchstaben vor dem eigentlichen Satz ("PUNY PIRATE! During your turn …")
  const m = t.match(/^([A-Z0-9][A-Z0-9 '’!?.,&\-–:"]{2,}?)\s+(?=(?:[A-Z][a-z]|[⬡⟳◊¤⛉]|\{|\d))/);
  if(m && m[1] === m[1].toUpperCase() && /[A-Z]{2}/.test(m[1])) t = t.slice(m[0].length);
  return t.trim();
}

G.ABIL = {parseTriggerClause, parseCount, compileAbilities, parseTrigger, parseSubject, parseEffect, parseStatic, parseKeyword, parseSel, parseCosts, parseCond, clean, sym};
})(typeof window !== 'undefined' ? window : globalThis);
