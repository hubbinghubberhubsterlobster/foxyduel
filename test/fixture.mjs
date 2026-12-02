// Erfundene Testkarten im LorcanaJSON-Format (keine echten Karten)
let id = 1;
const C = (o) => Object.assign({id: id++, setCode: 'T', number: id, inkwell: true, subtypes: ['Storyborn'], abilities: [], fullText: ''}, o);
const kw = (t) => ({type: 'keyword', fullText: t});
const tr = (e) => ({type: 'triggered', name: 'TEST', effect: e, fullText: 'TEST ' + e});
const st = (e) => ({type: 'static', name: 'AURA', effect: e, fullText: 'AURA ' + e});
const ac = (costs, e) => ({type: 'activated', name: 'USE', costs, effect: e, fullText: 'USE ' + costs.join(', ') + ' — ' + e});
export const cards = [
 C({name:'Fox', version:'Scout', type:'Character', color:'Amber', cost:1, strength:1, willpower:2, lore:1}),
 C({name:'Fox', version:'Captain', type:'Character', color:'Amber', cost:4, strength:3, willpower:4, lore:2, abilities:[kw('Shift 2 ⬡ (You may pay 2 ⬡ to play this on top of one of your characters named Fox.)'), tr('When you play this character, draw a card.')]}),
 C({name:'Badger', version:'Guard', type:'Character', color:'Amber', cost:3, strength:1, willpower:5, lore:1, abilities:[kw('Bodyguard (This character may enter play exerted.)')]}),
 C({name:'Owl', version:'Sage', type:'Character', color:'Amber', cost:2, strength:1, willpower:2, lore:2, abilities:[kw('Support')]}),
 C({name:'Bear', version:'Singer', type:'Character', color:'Amber', cost:3, strength:2, willpower:3, lore:1, abilities:[kw('Singer 5')]}),
 C({name:'Hare', version:'Quick', type:'Character', color:'Ruby', cost:2, strength:3, willpower:1, lore:1, abilities:[kw('Rush')]}),
 C({name:'Wolf', version:'Brute', type:'Character', color:'Ruby', cost:4, strength:4, willpower:4, lore:1, abilities:[kw('Challenger +2'), kw('Reckless')]}),
 C({name:'Raven', version:'Thief', type:'Character', color:'Ruby', cost:3, strength:2, willpower:2, lore:2, abilities:[kw('Evasive'), tr('Whenever this character quests, each opponent loses 1 lore.')]}),
 C({name:'Lynx', version:'Hunter', type:'Character', color:'Ruby', cost:5, strength:4, willpower:5, lore:2, abilities:[tr('When you play this character, deal 2 damage to chosen character.')]}),
 C({name:'Boar', version:'Tank', type:'Character', color:'Ruby', cost:6, strength:5, willpower:7, lore:2, abilities:[kw('Resist +1'), st('Your other characters get +1 ¤.')]}),
 C({name:'Mole', version:'Digger', type:'Character', color:'Amber', cost:2, strength:2, willpower:3, lore:1, abilities:[tr('When this character is banished, gain 1 lore.')]}),
 C({name:'Stag', version:'King', type:'Character', color:'Amber', cost:7, strength:5, willpower:6, lore:3, inkwell:false, abilities:[kw('Ward'), tr('At the start of your turn, remove up to 2 damage from each of your characters.')]}),
 C({name:'Heron', version:'Scholar', type:'Character', color:'Ruby', cost:2, strength:1, willpower:3, lore:1, abilities:[ac(['⟳'], 'Draw a card, then choose and discard a card.')]}),
 C({name:'Strike', type:'Action', color:'Ruby', cost:2, effects:['Deal 3 damage to chosen character.']}),
 C({name:'Rally', type:'Action', color:'Amber', cost:1, effects:['Chosen character gets +2 ¤ this turn. Draw a card.']}),
 C({name:'Hymn', type:'Action', color:'Amber', cost:5, subtypes:['Song'], effects:['Banish chosen character with 3 ⛉ or less.']}),
 C({name:'Chorus', type:'Action', color:'Amber', cost:3, subtypes:['Song'], effects:['Ready chosen character. They can\'t quest for the rest of this turn.']}),
 C({name:'Storm', type:'Action', color:'Ruby', cost:7, inkwell:false, subtypes:['Song'], abilities:[kw('Sing Together 7')], effects:['Banish all characters.']}),
 C({name:'Lantern', type:'Item', color:'Amber', cost:2, abilities:[ac(['⟳','1 ⬡'], 'Gain 1 lore.')]}),
 C({name:'Dagger', type:'Item', color:'Ruby', cost:1, abilities:[ac(['⟳','Banish this item'], 'Deal 1 damage to chosen character.')]}),
 C({name:'Tower', version:'Old Ruin', type:'Location', color:'Ruby', cost:3, willpower:6, lore:1, moveCost:1, abilities:[]}),
 C({name:'Mystery', type:'Action', color:'Amber', cost:2, effects:['Move 1 damage counter from chosen character to chosen opposing character.']}),
  C({name:'Choice', type:'Action', color:'Ruby', cost:3, effects:['Choose one:\n• Banish chosen item.\n• Deal 2 damage to chosen character.']}),
  C({name:'Mouse', version:'Underdog', type:'Character', color:'Amber', cost:2, strength:1, willpower:3, lore:1, abilities:[st('If this is your first turn and you\'re not the first player, you pay 1 ⬡ less to play this character.'), tr('When you play this character, you pay 1 ⬡ less for the next character you play this turn.')]}),
  C({name:'Crow', version:'Herald', type:'Character', color:'Ruby', cost:4, strength:2, willpower:3, lore:1, abilities:[tr('When you play this character, each opponent chooses and banishes one of their characters.')]}),
  C({name:'Summon', type:'Action', color:'Amber', cost:3, effects:['You may play a character with cost 3 or less for free.']}),
  C({name:'Cat', version:'Pirate', type:'Character', color:'Ruby', cost:3, strength:3, willpower:3, lore:1, abilities:[{type:'triggered', fullText:'PUNY PIRATE! During your turn, whenever this character banishes another character in a challenge, you may deal 2 damage to chosen opposing character.'}]}),
  C({name:'Riddle', type:'Action', color:'Amber', cost:1, effects:['Name a card. Reveal the top card of your deck. If it\'s the named card, put it into your hand.']}),
  C({name:'Sage', version:'Partial', type:'Character', color:'Amber', cost:2, strength:1, willpower:2, lore:1, abilities:[tr('When you play this character, draw a card. Count the number of characters you have in play.')]}),
  C({name:'Elephant', version:'Wonder', type:'Character', color:'Amber', cost:4, strength:2, willpower:4, lore:1, abilities:[kw('Evasive'), st('Your other characters with Evasive gain “⟳, 1 ⬡ — Draw a card and gain 1 lore.”')]}),
  C({name:'Kiwi', version:'Nest', type:'Character', color:'Emerald', cost:2, strength:1, willpower:3, lore:3, abilities:[tr('Whenever this character quests, put this card on top of your deck.')]}),
];
