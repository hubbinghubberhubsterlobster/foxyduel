import fs from 'node:fs'; import vm from 'node:vm';
const ctx = {console}; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync('app/src/main/assets/www/abilities.js','utf8'), ctx);
const A = ctx.ABIL;
const T = [
 'Deal 2 damage to chosen character.',
 'Draw a card, then choose and discard a card.',
 'Banish chosen character with 2 ⛉ or less.',
 'Chosen character gets +2 ¤ this turn.',
 'Return chosen character with cost 2 or less to their player\'s hand.',
 'Each opponent loses 1 lore. Gain 1 lore.',
 'Ready chosen character. They can\'t quest for the rest of this turn.',
 'Chosen opposing character can\'t quest during their next turn.',
 'Remove up to 3 damage from chosen character.',
 'Put the top card of your deck into your inkwell facedown and exerted.',
 'Banish all characters.',
 'Look at the top 4 cards of your deck. You may reveal a song card and put it into your hand. Put the rest on the bottom of your deck in any order.',
 'Chosen character gains Evasive until the start of your next turn.',
 'Return a character card from your discard to your hand.',
 'Exert chosen opposing character.',
 'Deal 1 damage to each opposing character.',
 'You may draw a card.',
 'Each opponent chooses and discards a card.',
 'Move 1 damage counter from chosen character to chosen opposing character.',
];
for(const t of T){ const r = A.parseEffect(t); console.log(r.ok?'OK ':'-- ', t, '\n    ', JSON.stringify(r.steps)); }
console.log(JSON.stringify(A.parseStatic('Your other characters get +1 ¤.')));
console.log(JSON.stringify(A.parseStatic('While this character has no damage, he gets +2 ¤.')));
console.log(JSON.stringify(A.parseStatic('This character can\'t be challenged.')));
console.log(JSON.stringify(A.parseStatic('You pay 1 ⬡ less to play songs.')));
console.log(JSON.stringify(A.parseStatic('Your Hero characters gain Resist +1.')));
console.log(JSON.stringify(A.parseStatic('During your turn, this character gets +2 ¤.')));
const card = {type:'Character', abilities:[{type:'keyword',fullText:'Shift 5 ⬡ (You may pay 5 ⬡ to play this on top of one of your characters named Elsa.)'},{type:'keyword',fullText:'Evasive'},{type:'triggered',name:'DEEP FREEZE',effect:'When you play this character, exert chosen opposing character. They can\'t ready at the start of their next turn.',fullText:'DEEP FREEZE When you play...'},{type:'activated',name:'X',costs:['⟳'],effect:'Draw a card.',fullText:'X ⟳ — Draw a card.'},{type:'triggered',effect:'Whenever this character quests, each opponent loses 1 lore.'}]};
console.log(JSON.stringify(A.compileAbilities(card),null,1));
