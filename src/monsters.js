// The monsters of the battle. The first 25 had a tile each on ORE's board, and old blocks are checked with exactly these
// numbers, so nothing about those may change.

/** What each type does well and badly against. Every type is strong against three and hurt by three. */
const CHART = {
  Fire: [['Plant', 'Ice', 'Bug'], ['Water', 'Ground', 'Dragon']],
  Water: [['Fire', 'Ground', 'Bug'], ['Water', 'Plant', 'Dragon']],
  Plant: [['Water', 'Ground', 'Fairy'], ['Fire', 'Flying', 'Bug']],
  Electric: [['Water', 'Flying', 'Steel'], ['Plant', 'Electric', 'Ground']],
  Ice: [['Ground', 'Flying', 'Dragon'], ['Fire', 'Water', 'Ice']],
  Ground: [['Fire', 'Electric', 'Steel'], ['Plant', 'Flying', 'Ghost']],
  Flying: [['Plant', 'Bug', 'Ghost'], ['Electric', 'Steel', 'Dragon']],
  Bug: [['Plant', 'Electric', 'Fairy'], ['Fire', 'Flying', 'Ghost']],
  Steel: [['Ice', 'Fairy', 'Dragon'], ['Fire', 'Water', 'Steel']],
  Ghost: [['Ice', 'Steel', 'Ghost'], ['Ground', 'Bug', 'Fairy']],
  Fairy: [['Water', 'Ghost', 'Dragon'], ['Electric', 'Bug', 'Steel']],
  Dragon: [['Fire', 'Electric', 'Flying'], ['Ice', 'Steel', 'Fairy']],
};
// Each move: name, tiles in an even matchup, how many more for every step a matchup is better, power on a lit tile and
// anywhere else, shape, what else it does, how the page describes it. Power is about percent of a monster's health.
// `strength` evens out what the stats, tricks and matchups don't. It comes from playing every pairing many times over.
const mon = (name, types, [hp, atk, def, spa, spd], strength, trick, about, moves) => ({
  name, types, hp, atk, def, spa, spd, strength, trick, about, special: spa > atk,
  moves: moves.map(([name, tiles, more, hit, miss, shape, effect, about, was]) => ({ name, tiles, more, hit, miss, shape, effect, about, ...(was && { was }) })),
});
export const ROSTER = [
  mon('Quarrydrake', ['Dragon', 'Ground'], [295, 130, 95, 80, 85], 106, null, null, [
    ['Rock Bite', 13, 4, 35, 15, 'odd', null, 'Chews through stone all day. Even a bad bite leaves a mark.'],
    ['Cave-In', 8, 1, 78, 0, null, null, 'Brings the whole ceiling down, or just a lot of dust.'],
    ['Gravel Trap', 10, 4, 30, 12, null, 'trap', 'A handful of grit now, and a sharp floor for whoever comes next.'],
    ['War Dig', 25, 0, 0, 0, null, 'rage', 'Digs in, growling. The next hit lands twice as hard.'],
  ]),
  mon('Tidebell', ['Water', 'Fairy'], [310, 74, 74, 126, 116], 94, null, null, [
    ['Moon Toll', 12, 4, 40, 12, 'ring', null, 'One deep ring. You feel it, even from far away.'],
    ['High Tide', 10, 2, 54, 9, 'bottom', null, 'Rises from the bottom of the board. Higher up, you only get wet feet.'],
    ['Last Chime', 3, 1, 100, 15, 'sevens', 'out', 'Usually just loud. Now and then, it’s the last thing you hear.'],
    ['Still Water', 12, 4, 35, 20, null, 'heal', 'Goes still, and its wounds wash away.'],
  ]),
  mon('Rivetle', ['Bug', 'Steel'], [335, 130, 100, 55, 80], 94, null, null, [
    ['Rivet Shot', 16, 4, 32, 12, 'edge', null, 'Hot rivets, all around the edge. The strays still sting.'],
    ['All In', 9, 1, 75, 0, 'middle', 'recoil', 'Forgets it has brakes. If it hits, everybody feels it, itself included.'],
    ['Pry Loose', 10, 4, 34, 14, null, 'pry', 'Finds the loose screw. Shields and boosts come right off.'],
    ['Shell Up', 25, 0, 0, 0, null, 'shell', 'Clank. Nobody’s home, and most of the next hit bounces off.'],
  ]),
  mon('Gustwyrm', ['Dragon', 'Flying'], [350, 134, 95, 100, 100], 78, null, null, [
    ['Hot Air', 20, 3, 29, 13, null, null, 'Mostly bragging. Hard to avoid, easy to survive.'],
    ['Downdraft', 10, 2, 65, 0, 'top', null, 'Slams the whole sky down, or just messes up your hair.'],
    ['Dive', 4, 1, 100, 6, null, 'out', 'Folds its wings and aims to end it. Usually finds a bush.'],
    ['Tailwind', 10, 4, 20, 8, null, 'wind', 'Puts the wind at its team’s back for a few turns.'],
  ]),
  mon('Sparkoi', ['Electric', 'Water'], [340, 65, 107, 105, 107], 85, null, null, [
    ['Jolt', 9, 3, 45, 14, 'cross', null, 'Lightning, corner to corner. Anywhere else, it’s static.'],
    ['Flood', 15, 2, 42, 0, 'flood', null, 'Empties the entire pond at you, unless it’s facing the wrong way.'],
    ['Scald', 10, 4, 25, 5, null, 'burn', 'Barely hurts at first. Then it keeps hurting.'],
    ['Bubble', 10, 4, 20, 0, null, 'bubble', 'Soaks up most of the next hit. Sometimes it pops back.'],
  ]),
  mon('Sockspook', ['Ghost', 'Fairy'], [340, 90, 80, 50, 105], 128, null, null, [
    ['Cold Toe', 12, 4, 36, 15, 'even', null, 'Finds the one warm spot on your back. Every time.'],
    ['Rough Hug', 11, 2, 57, 0, 'heart', null, 'Unwashed wool, held far too long, if it catches you.'],
    ['Odd One Out', 3, 1, 100, 15, null, 'out', 'Mostly an itch. Sometimes, one of the pair never comes back.'],
    ['Haunt', 10, 4, 16, 6, null, 'haunt', 'Gets in the other monster’s head. Its next move is easier to dodge.'],
  ]),
  mon('Kilnback', ['Fire', 'Ground'], [345, 120, 120, 80, 80], 92, 'heat', 'Every attack heats it up and hits harder than the last. Too hot, and it hurts itself.', [
    ['Hot Brick', 14, 3, 28, 14, 'odd', null, 'Straight out of the oven, and thrown underarm.'],
    ['Slow Roast', 12, 3, 24, 8, 'middle', 'burn', 'Takes its time. So does the pain.'],
    ['Glaze Over', 25, 0, 0, 0, null, 'cool', 'Cools down, hardens up, and shrugs off most of the next hit.'],
    ['Open the Kiln', 11, 2, 40, 0, 'bottom', 'vent', 'Lets all the heat out at once. Best when it’s glowing.'],
  ]),
  mon('Wickling', ['Fire', 'Ghost'], [290, 60, 80, 120, 95], 104, 'wick', 'The less of it is left, the brighter it burns.', [
    ['Flicker', 12, 4, 32, 12, null, null, 'A small flame with a grudge.'],
    ['Wax Drip', 13, 4, 20, 8, 'left', 'holes', 'Hot, slow, and it ruins your armor.'],
    ['Both Ends', 9, 2, 72, 0, 'cross', 'recoil', 'Burns at both ends. One of them is yours.'],
    ['Lights Out', 10, 4, 14, 6, null, 'haunt', 'Suddenly you can’t see what you’re aiming at.'],
  ]),
  mon('Toasterror', ['Fire', 'Steel'], [320, 95, 115, 110, 85], 101, null, null, [
    ['Butter Knife', 13, 4, 34, 14, 'left', null, 'Blunt, greasy, and surprisingly quick.'],
    ['Pop-Up', 14, 3, 52, 20, 'top', 'delay', 'Pushes the lever down and waits. You’ll know when it’s done.'],
    ['Burnt Side', 10, 3, 28, 6, null, 'burn', 'Scrapes right off. It still hurts, though.'],
    ['Unplugged', 25, 0, 0, 0, null, 'shell', 'Plays dead. Touch it and you’ll get a shock.'],
  ]),
  mon('Embee', ['Fire', 'Bug'], [300, 112, 85, 90, 85], 130, 'near', 'A swarm. The closer ORE lands to its tiles, the more of them find you.', [
    ['Sting', 5, 1, 52, 10, null, 'near', 'One finds you. The rest hear about it.'],
    ['Smoke Signal', 11, 4, 20, 8, null, 'haunt', 'Fills the air with smoke, and with bees you can’t see.'],
    ['Honey Glow', 12, 4, 34, 18, 'middle', 'heal', 'Warm honey. Fixes nearly everything.'],
    ['Whole Hive', 3, 1, 90, 0, 'heart', 'near', 'Everybody out. Hope they’re headed your way.'],
  ]),
  mon('Mossbarge', ['Plant', 'Water'], [385, 95, 105, 80, 95], 105, null, null, [
    ['Belly Flop', 12, 3, 38, 14, 'bottom', null, 'No technique whatsoever. It doesn’t need any.'],
    ['Root Beer', 12, 4, 26, 12, null, 'drain', 'Takes a long sip of you and feels much better.'],
    ['Bog Down', 12, 4, 16, 8, 'bottom', 'freeze', 'Sinks part of the board in mud. Nothing lands there for a turn.'],
    ['Yawn', 6, 1, 85, 0, 'middle', null, 'Opens wide. If you’re standing in there, that’s that.'],
  ]),
  mon('Cactusk', ['Plant', 'Ground'], [325, 118, 112, 55, 82], 89, 'thorn', 'Whoever hits it gets pricked.', [
    ['Tusk Tusk', 12, 4, 36, 14, 'right', null, 'Disappointed in you, tusks first.'],
    ['Needle Rain', 18, 3, 26, 12, 'even', null, 'Hard to stand anywhere without getting one.'],
    ['Dry Spell', 12, 4, 30, 16, null, 'heal', 'Waits it out. It has water, and you don’t.'],
    ['Stampede', 8, 2, 74, 0, 'left', 'recoil', 'A herd of one. It doesn’t stop for itself, either.'],
  ]),
  mon('Petalisk', ['Plant', 'Dragon'], [310, 85, 85, 118, 95], 113, null, null, [
    ['Thorn Fang', 12, 4, 35, 13, 'cross', null, 'Pretty from a distance. You’re not at a distance.'],
    ['Pollen Count', 15, 4, 24, 10, null, 'pollen', 'One sneeze. Two sneezes. After the third you’re asleep.'],
    ['Full Bloom', 9, 2, 68, 0, 'heart', null, 'Opens all at once, teeth and all.'],
    ['Shed', 10, 4, 30, 14, null, 'heal', 'Leaves the old skin behind, and the bruises with it.'],
  ]),
  mon('Zapling', ['Plant', 'Electric'], [315, 60, 90, 112, 92], 100, 'grow', 'Grows a little every turn, and its moves reach further.', [
    ['Static Leaf', 9, 3, 36, 13, null, null, 'Crackles when you brush past it.'],
    ['Deep Roots', 9, 3, 26, 14, 'bottom', 'drain', 'Something under you is drinking.'],
    ['Lightning Rod', 5, 1, 86, 0, 'top', null, 'Holds very still and waits for the sky to help.'],
    ['Photosynthesis', 9, 3, 34, 18, 'top', 'heal', 'Stands in the sun and gets better.'],
  ]),
  mon('Voltick', ['Electric', 'Bug'], [295, 88, 90, 116, 90], 111, null, null, [
    ['Tick Tock', 13, 4, 34, 14, 'ring', null, 'Bites on the second, every second.'],
    ['Short Circuit', 12, 4, 28, 12, null, 'steal', 'That boost looked good on you. Looks better on it.', 'Siphon'],
    ['Overcharge', 7, 2, 82, 0, 'cross', 'recoil', 'Too full to hold it in. Nobody enjoys this.'],
    ['Latch On', 12, 4, 24, 10, null, 'drain', 'It’s not letting go until it’s had enough.'],
  ]),
  mon('Frostbyte', ['Ice', 'Electric'], [335, 75, 95, 112, 100], 109, null, null, [
    ['Cold Boot', 12, 4, 36, 14, 'edge', null, 'Turns itself on again. On you.'],
    ['System Crash', 13, 4, 30, 13, null, 'jam', 'Whatever you did last just stopped working.'],
    ['Blue Screen', 4, 1, 100, 8, 'middle', 'out', 'A sad face, a long number, and then nothing.'],
    ['Defrag', 12, 4, 30, 16, null, 'heal', 'Tidies itself up. Takes a while, but it helps.'],
  ]),
  mon('Glacierge', ['Ice', 'Fairy'], [325, 65, 90, 115, 115], 100, null, null, [
    ['Chilly Reception', 12, 4, 36, 14, 'top', null, 'Regrets to inform you that you’re not on the list.'],
    ['Hold the Door', 12, 4, 16, 8, null, 'freeze', 'Part of the board is closed until further notice.'],
    ['Room Service', 12, 4, 32, 18, null, 'heal', 'A warm towel, a cold drink, and good as new.'],
    ['Checkout Time', 8, 2, 76, 0, 'left', null, 'Eleven sharp, bags and all. It never shows up early.'],
  ]),
  mon('Avalizard', ['Ice', 'Dragon'], [330, 122, 95, 85, 85], 117, 'snow', 'Using the same move again makes it bigger.', [
    ['Snowball', 14, 4, 24, 12, null, null, 'Starts small.'],
    ['Slide Tackle', 9, 3, 48, 6, 'bottom', null, 'Down the slope, feet first.'],
    ['White Out', 12, 4, 14, 6, 'top', 'haunt', 'Snow in every direction, and you’re facing the wrong one.'],
    ['Icicle', 5, 1, 84, 0, 'cross', null, 'Hangs there. Then it doesn’t.'],
  ]),
  mon('Cumulamb', ['Flying', 'Ice'], [320, 70, 95, 108, 105], 91, 'wool', 'Its wool gets thicker every turn, until a full hit shears it.', [
    ['Baa of Thunder', 11, 4, 37, 13, 'cross', null, 'Not very scary. Very loud.'],
    ['Drizzle', 18, 3, 29, 13, null, null, 'Not a storm. It just doesn’t stop.'],
    ['Static Cling', 12, 4, 26, 10, 'ring', 'shear', 'Rubs up all that wool, then lets go of it at once.'],
    ['Fluff Up', 12, 4, 28, 16, null, 'heal', 'Shakes itself out, twice the size and feeling fine.'],
  ]),
  mon('Anvulture', ['Steel', 'Flying'], [330, 132, 110, 55, 85], 72, null, null, [
    ['Peck Order', 13, 4, 34, 14, 'right', null, 'Knows exactly where you stand.'],
    ['Drop It', 13, 2, 84, 16, 'middle', 'rest', 'Lets go of the anvil. Then it has to go and get it.'],
    ['Circle Above', 25, 0, 0, 0, null, 'rage', 'Goes round and round, picking a spot. The next hit is a heavy one.'],
    ['Scrap Metal', 10, 4, 28, 12, 'edge', 'pry', 'Picks off anything shiny, shields included.'],
  ]),
  mon('Drillvole', ['Ground', 'Steel'], [315, 120, 118, 60, 80], 99, null, null, [
    ['Drill Bit', 12, 4, 35, 14, 'middle', null, 'Small bites, very many of them.'],
    ['Go Under', 25, 0, 0, 0, null, 'under', 'Gone. Whatever you throw next hits dirt.'],
    ['Breakthrough', 12, 3, 36, 10, 'cross', 'up', 'Comes up where you’re standing. Better if it was down there already.'],
    ['Loose Ground', 12, 4, 31, 12, null, 'trap', 'Hollow underneath. The next one in finds out.'],
  ]),
  mon('Mimicart', ['Steel', 'Ghost'], [335, 105, 105, 90, 90], 108, null, null, [
    ['Teeth on Rails', 12, 4, 36, 14, 'left', null, 'It only looks empty.'],
    ['Same to You', 14, 4, 30, 12, null, 'copy', 'Does whatever you just did, badly on purpose.'],
    ['Runaway', 9, 2, 68, 0, 'bottom', 'recoil', 'Downhill, no driver, no brakes.'],
    ['Fool’s Gold', 25, 0, 0, 0, null, 'shell', 'Looks valuable. Grab it and lose a finger.'],
  ]),
  mon('Mothball', ['Bug', 'Ghost'], [310, 75, 85, 112, 105], 123, null, null, [
    ['Wing Dust', 12, 4, 35, 13, 'heart', null, 'Gets in your eyes and then in your thoughts.'],
    ['Moth Holes', 13, 4, 20, 8, null, 'holes', 'Eats right through whatever you’re wearing.'],
    ['To the Light', 4, 1, 100, 8, null, 'out', 'Go on. Follow it.'],
    ['Closet Dark', 12, 4, 28, 16, null, 'heal', 'Back in the closet, where it’s safe and woolly.'],
  ]),
  mon('Wreckoning', ['Water', 'Ghost'], [345, 112, 110, 75, 88], 88, 'drag', 'When it faints, it drags the winner down with it.', [
    ['Claw Hammer', 12, 4, 37, 14, 'right', null, 'Fixes ships with it. Not today.'],
    ['Undertow', 12, 4, 26, 12, 'bottom', 'drain', 'Pulls you under, and itself back up.'],
    ['All Hands', 8, 2, 76, 0, 'middle', null, 'Every ghost on board, all at once, if they’re awake.'],
    ['Batten Down', 25, 0, 0, 0, null, 'bubbleplain', 'Shuts every hatch. Most of the next hit stays outside.'],
  ]),
  mon('Geopoodle', ['Ground', 'Fairy'], [300, 102, 120, 95, 100], 100, 'shiny', 'The first hit on it always does half.', [
    ['Sharp Bark', 13, 4, 34, 14, null, null, 'Worse than its bite, because it’s made of quartz.'],
    ['Show Off', 12, 4, 16, 8, 'ring', 'polish', 'A little spin, and it’s as shiny as new.'],
    ['Best in Show', 7, 2, 80, 0, 'heart', null, 'Strikes the pose. The judges faint.'],
    ['Dig for Bones', 12, 4, 26, 12, 'bottom', 'trap', 'Leaves holes all over. Someone’s bound to step in one.'],
  ]),
  // Everybody from here on came with 0.17.0. Only Fronkonomy's own battle (fronkonomy/battle.ts) knows their tricks; the rules in battle.js,
  // which old blocks are checked with, never see them.
  mon('Cakewalk', ['Fairy', 'Fire'], [325, 70, 95, 116, 100], 96, 'candles', 'One more candle is lit every turn, up to five.', [
    ['Happy Birthday', 13, 4, 32, 14, 'cake', null, 'Three candles, two layers, and all of it is coming at you.'],
    ['Make a Wish', 12, 3, 42, 14, null, 'wish', 'Blows out every candle at once. The more there are, the harder it hits and the more it heals.'],
    ['Food Fight', 8, 2, 70, 0, 'middle', null, 'It took all day to bake. It takes a second to throw.'],
    ['Icing', 25, 0, 0, 0, null, 'bubbleplain', 'Another thick layer. Most of the next hit gets stuck in it.'],
  ]),
  mon('Margargoyle', ['Water', 'Ground'], [345, 112, 116, 70, 84], 96, null, null, [
    ['Salt Rim', 12, 4, 36, 14, 'edge', null, 'Rubs it right into the wound.'],
    ['Bottoms Up', 13, 3, 30, 17, 'glass', 'drink', 'A drink heals it, and it can have another right after. On the third, the room starts moving.'],
    ['On the Rocks', 8, 2, 74, 0, 'bottom', null, 'It is the rocks. It lands on you.'],
    ['Lime in the Eye', 11, 4, 16, 7, null, 'haunt', 'One squeeze, and you’re swinging at the wrong monster.'],
  ]),
  mon('Batholith', ['Ground', 'Flying'], [320, 118, 112, 60, 85], 87, 'sonar', 'Hears where you are when it misses. Its next move lights up five more tiles.', [
    ['Echo', 11, 4, 36, 12, 'bat', null, 'It screams at you, and then the cave does.'],
    ['Hang Time', 25, 0, 0, 0, null, 'under', 'Up in the dark, upside down. The next hit finds nobody there.'],
    ['Lights Off', 11, 4, 33, 10, 'top', 'up', 'Lets go of the ceiling. Worse if it was up there already.'],
    ['Stalactite', 6, 1, 84, 0, null, null, 'It hung there for a million years, waiting for you.'],
  ]),
  mon('Gourdian', ['Plant', 'Ghost'], [335, 85, 80, 104, 125], 104, null, null, [
    ['Wide Grin', 12, 4, 35, 14, 'grin', null, 'Somebody carved that smile, and it never forgave them.'],
    ['Seedy', 13, 4, 14, 8, null, 'seed', 'Plants one in you. From then on, part of you belongs to the patch.'],
    ['Field Watch', 25, 0, 0, 0, null, 'shell', 'Stands completely still. The crows know better than to try.'],
    ['Midnight Harvest', 8, 2, 74, 0, 'left', null, 'Everything ripe comes off the vine tonight, you included.'],
  ]),
  mon('Popcorgi', ['Plant', 'Fire'], [315, 102, 88, 90, 90], 121, null, null, [
    ['Fetch', 12, 4, 35, 14, 'bone', null, 'It brings back whatever it can reach. Today, that’s your ankle.'],
    ['Pop Pop Pop', 25, 0, 0, 0, null, 'pops', 'One pop for every column ORE lands in, counted from the left. Five really hurts.'],
    ['Hot Butter', 12, 4, 24, 8, 'bottom', 'burn', 'Smells wonderful, and it sticks to everything.'],
    ['Good Boy', 12, 4, 32, 17, null, 'heal', 'It was told it’s a good boy. That fixes nearly everything.'],
  ]),
  mon('Compostor', ['Bug', 'Ground'], [355, 95, 105, 88, 105], 95, 'compost', 'Nothing bad sticks to it. Burns, holes and haunting turn into health.', [
    ['Peel Out', 13, 4, 32, 14, null, null, 'Old banana skins, thrown at surprising speed.'],
    ['Turn the Heap', 9, 3, 52, 10, 'heap', null, 'Everything at the bottom comes up, all at once.'],
    ['Break It Down', 12, 4, 26, 12, 'middle', 'drain', 'You’re not dying. You’re becoming soil.'],
    ['Worm Tea', 12, 4, 20, 8, null, 'holes', 'Best not to ask how it’s made. It eats through armor.'],
  ]),
  mon('Blastodon', ['Ice', 'Ground'], [365, 126, 100, 55, 84], 95, null, null, [
    ['Trunk Call', 12, 4, 34, 14, 'right', null, 'It’s for you.'],
    ['Fire in the Hole', 10, 3, 46, 8, 'blast', 'pierce', 'Three sticks and a short fuse. Shields, shells and wool don’t help.'],
    ['Thaw', 12, 4, 30, 16, null, 'heal', 'Ten thousand years of ice comes off, and it feels like new.'],
    ['Last Ice Age', 3, 1, 100, 8, null, 'out', 'It lived through one. You won’t.'],
  ]),
  mon('Discobra', ['Electric', 'Fairy'], [315, 72, 90, 114, 104], 99, null, null, [
    ['Snake Hips', 13, 4, 33, 14, 'snake', null, 'The bite is right on the beat.'],
    ['Encore', 13, 4, 24, 11, null, 'encore', 'The crowd wants that last one again. You don’t get to say no.'],
    ['Mirror Ball', 12, 4, 18, 8, null, 'polish', 'A thousand little mirrors. The next hit does half.'],
    ['Saturday Night', 8, 2, 76, 0, 'cross', null, 'Every light in the room, all of them pointed at you.'],
  ]),
  mon('Origamigator', ['Water', 'Flying'], [310, 114, 92, 80, 92], 91, 'fold', 'Folds itself every turn. Sharp side out it hits 35% harder, flat side out it takes 35% less.', [
    ['Paper Cut', 13, 4, 32, 13, 'cross', null, 'You don’t feel it until you look.'],
    ['Crease', 9, 3, 50, 8, 'right', null, 'Folds you neatly down the middle.'],
    ['Paper Plane', 12, 4, 22, 8, 'feather', 'wind', 'Glides over, turns around, and brings the wind along.'],
    ['Unfold', 12, 4, 28, 15, null, 'heal', 'Smooths itself out and starts over.'],
  ]),
  mon('Alarmadillo', ['Electric', 'Steel'], [325, 112, 120, 75, 85], 100, 'alarm', 'Goes off on every third move, and that one hits 70% harder.', [
    ['Six A.M.', 12, 4, 31, 13, 'bell', null, 'Nobody has ever been happy to hear it.'],
    ['Snooze', 25, 0, 0, 0, null, 'shell', 'Rolls over for five more minutes. Whoever wakes it regrets it.'],
    ['Wake-Up Call', 9, 2, 56, 0, 'ring', null, 'You’ll get up. You won’t like how.'],
    ['Wound Up', 12, 4, 24, 10, null, 'jam', 'Turns back your clock. What you did last won’t work now.'],
  ]),
  mon('Oinkvestor', ['Steel', 'Fairy'], [350, 98, 115, 85, 95], 103, 'bank', 'Saves up 40% of all the damage it takes.', [
    ['Penny Pinch', 14, 3, 30, 13, 'coins', null, 'It counts every one of them. So do you.'],
    ['Break the Bank', 12, 3, 28, 8, null, 'cash', 'Pays everything it saved straight back to you.'],
    ['Hostile Takeover', 12, 3, 26, 11, null, 'steal', 'It likes what you’ve built, and it’s keeping it.'],
    ['Truffle Lunch', 12, 3, 30, 16, 'bottom', 'heal', 'Written off as a business expense.'],
  ]),
  mon('Checkmare', ['Ground', 'Ghost'], [325, 116, 100, 80, 95], 128, null, null, [
    ['Knight Moves', 12, 3, 35, 14, 'knight', null, 'Two forward, one to the side, and it’s standing on your foot.'],
    ['Checkmate', 17, 3, 20, 8, null, 'finish', 'If you’re down to 40% of your health or less, a full hit ends the game.'],
    ['Bad Dream', 11, 3, 16, 7, null, 'haunt', 'You knew all the rules last night. Now the board is upside down.'],
    ['Castling', 25, 0, 0, 0, null, 'bubbleplain', 'Puts a tower in the way. Most of the next hit stops there.'],
  ]),
  mon('Globster', ['Water', 'Bug'], [360, 100, 100, 85, 100], 98, 'regrow', 'Grows back 3% of its health with every move.', [
    ['Pinch Me', 13, 4, 32, 14, 'claw', null, 'You’re awake. Sorry.'],
    ['Slime Line', 12, 4, 15, 7, 'bottom', 'freeze', 'Leaves part of the board too slippery to stand on.'],
    ['Washed Up', 8, 2, 70, 0, 'middle', null, 'Nobody knows what it is, and now it’s on top of you.'],
    ['Pick It Clean', 12, 4, 28, 12, null, 'pry', 'It has claws for shields, for shells, and for whatever else you’re wearing.'],
  ]),
  mon('Nutterfly', ['Bug', 'Flying'], [305, 108, 113, 92, 70], 124, null, null, [
    ['Shell Shock', 12, 4, 35, 14, 'wings', null, 'It’s a walnut. It has wings. You weren’t ready.'],
    ['Butterfly Effect', 25, 0, 0, 0, null, 'number', 'Always hits, and as hard as the number ORE lands on. 1 is a tickle. 25 is a hurricane.'],
    ['Go Nuts', 6, 2, 82, 0, null, 'recoil', 'No plan at all. It’s going to hurt you both.'],
    ['Cocoon', 12, 4, 32, 17, null, 'heal', 'Shuts the shell and comes out better.'],
  ]),
  mon('Sporcupine', ['Plant', 'Fairy'], [325, 82, 105, 106, 95], 92, 'spore', 'Whoever hits it breathes in spores. After the third, it falls asleep.', [
    ['Toadstool Toss', 13, 3, 33, 14, 'cap', null, 'The spotted ones are the ones you shouldn’t eat.'],
    ['Cloud of Spores', 14, 3, 23, 10, null, 'pollen', 'Hold your breath. Longer than that.'],
    ['Fairy Ring', 12, 3, 26, 12, 'ring', 'drain', 'You stepped inside it. That was the mistake.'],
    ['Quill Drill', 8, 2, 72, 0, 'cross', null, 'Turns around and reverses into you, fast.'],
  ]),
  mon('Hotwing', ['Fire', 'Flying'], [305, 118, 84, 85, 86], 113, null, null, [
    ['Extra Hot', 13, 4, 23, 9, null, 'burn', 'You said you could handle it.'],
    ['Drumstick', 12, 4, 32, 12, 'leg', 'spicy', 'A solid knock. It does 60% more to anybody who’s burned.'],
    ['Free Range', 8, 2, 70, 0, 'top', 'recoil', 'Nobody ever taught it to land.'],
    ['Blue Cheese', 12, 4, 30, 16, null, 'heal', 'One dip, and it can go on.'],
  ]),
  mon('Spudzooka', ['Plant', 'Steel'], [340, 122, 108, 55, 85], 89, null, null, [
    ['Hot Potato', 12, 4, 34, 14, null, null, 'It’s yours now. Pass it on quickly.'],
    ['Take Aim', 25, 0, 0, 0, null, 'aim', 'Closes most of its eyes. Its next move lights up twelve more tiles.'],
    ['Loaded', 8, 2, 76, 0, 'barrel', null, 'Butter, sour cream, chives, gunpowder.'],
    ['Mash', 12, 4, 25, 11, 'bottom', 'pull', 'Flattens whatever you hit with. You do 12% less from now on, three times over.'],
  ]),
  mon('Mosquicicle', ['Bug', 'Ice'], [295, 80, 110, 116, 71], 104, null, null, [
    ['Cold Sip', 13, 4, 27, 12, null, 'drain', 'You won’t notice. That’s the cold working.'],
    ['Numb', 13, 4, 29, 12, 'top', 'numb', 'Healing does half as much for your next three moves.'],
    ['Hot Night Whine', 12, 4, 33, 14, 'edge', null, 'It’s somewhere in this room. You’ll never sleep again.'],
    ['Brain Freeze', 7, 2, 78, 0, 'icicles', null, 'Straight through the straw and into the head.'],
  ]),
  mon('Wyvolt', ['Dragon', 'Electric'], [320, 75, 92, 122, 92], 96, null, null, [
    ['Live Wire', 12, 4, 36, 14, 'bolt', null, 'Please don’t touch the dragon.'],
    ['Chain Lightning', 11, 3, 20, 8, null, 'again', 'On a full hit it jumps, and gets another move straight away.'],
    ['Power Cut', 13, 4, 22, 9, null, 'haunt', 'All the lights go out, and it can see in the dark.'],
    ['High Voltage', 7, 2, 82, 0, 'left', 'recoil', 'There was a sign.'],
  ]),
  mon('Poltergeyser', ['Fire', 'Water'], [340, 70, 95, 110, 105], 99, null, null, [
    ['Old Unfaithful', 12, 4, 35, 13, 'geyser', null, 'Nobody can set a clock by it.'],
    ['Water Level', 12, 3, 40, 12, null, 'level', 'A full hit evens things out: both end up with the same share of their health.'],
    ['Steam Bath', 12, 4, 24, 8, 'middle', 'burn', 'Opens your pores, and then keeps going.'],
    ['Furniture Moving', 8, 2, 72, 0, 'flood', null, 'The wardrobe is the first thing to come your way.'],
  ]),
  mon('Toothfury', ['Dragon', 'Fairy'], [320, 114, 98, 84, 92], 107, null, null, [
    ['Two Thirty', 12, 4, 34, 14, 'tooth', null, 'Say it out loud.'],
    ['Extraction', 13, 4, 26, 11, null, 'pull', 'Takes a tooth, and you do 12% less from then on. It wants three.'],
    ['Under the Pillow', 12, 4, 30, 16, null, 'heal', 'Leaves a coin, takes a nap.'],
    ['Root Canal', 7, 2, 80, 0, 'bottom', null, 'You should have flossed.'],
  ]),
  mon('Parrotnormal', ['Flying', 'Ghost'], [285, 84, 88, 108, 96], 81, 'back', 'The first time it faints, it comes back with a quarter of its health.', [
    ['Who’s There', 12, 4, 35, 14, 'feather', null, 'It asks the question from right behind you.'],
    ['Repeat After Me', 14, 4, 28, 11, null, 'copy', 'Does what you did last, in a silly voice.'],
    ['Not Mine', 13, 4, 31, 13, null, 'return', 'Hands you everything that was wrong with it, from burns to bad dreams.'],
    ['Dead Man’s Chest', 7, 2, 78, 0, 'middle', null, 'It still remembers where the treasure is, and how heavy.'],
  ]),
  mon('Fridgeadier', ['Ice', 'Steel'], [345, 108, 118, 78, 95], 100, null, null, [
    ['Cold Cuts', 13, 4, 32, 14, 'door', null, 'Thinly sliced, and served at attention.'],
    ['Best Before', 13, 3, 24, 13, null, 'keep', 'Heals a little, and until its next move nothing can make it faint.'],
    ['Midnight Snack', 12, 4, 25, 12, null, 'drain', 'The little light goes on. Something is missing in the morning.'],
    ['Ice Dispenser', 9, 2, 66, 0, 'top', null, 'It was set to crushed.'],
  ]),
  mon('Chainsaurus', ['Dragon', 'Steel'], [350, 120, 104, 60, 86], 104, 'links', 'Every move adds a link, and every link adds 8% to its hits. A full hit breaks the chain.', [
    ['Block Party', 13, 4, 29, 13, 'links', null, 'Every one of them holds on to the one before.'],
    ['Heavy Metal', 9, 2, 58, 0, 'middle', null, 'Swings the whole tail, all of it at once.'],
    ['Proof of Bite', 12, 4, 26, 11, 'edge', 'trap', 'Leaves a mark that everybody can check, and a few links for the next one to trip on.'],
    ['Finality', 3, 1, 100, 7, null, 'out', 'Nobody gets to undo this one.'],
  ]),
  mon('Wifright', ['Electric', 'Ghost'], [305, 65, 90, 116, 104], 109, null, null, [
    ['Weak Signal', 13, 4, 32, 14, 'wifi', null, 'One bar. It’s enough to find you.'],
    ['Buffering', 9, 3, 22, 9, null, 'stun', 'A full hit, and you miss your next turn while you load.'],
    ['Wrong Password', 13, 4, 29, 12, null, 'jam', 'That worked a moment ago. It doesn’t now.'],
    ['Dead Zone', 7, 2, 76, 0, 'edge', null, 'Every house has one. Yours is right here.'],
  ]),
  mon('Birbshot', ['Flying', 'Fairy'], [310, 116, 92, 80, 94], 102, 'clip', 'Three bullets. Each one makes a hit 30% harder, until it has to reload.', [
    ['Warning Shot', 12, 4, 31, 12, 'pistol', null, 'There won’t be a second warning. There will be a second shot.'],
    ['Nobody Move', 12, 4, 16, 8, null, 'freeze', 'Two rows of the board put their hands up.'],
    ['Point Blank', 7, 2, 74, 0, 'middle', null, 'Soft, round, adorable, and much too close.'],
    ['Reload', 12, 4, 28, 15, null, 'reload', 'Three new bullets and a deep breath.'],
  ]),
];
const against = (a, d) => (CHART[a][0].includes(d) ? 1 : CHART[a][1].includes(d) ? -1 : 0);
/** -2 to 2: how well one monster  does against another, going by the better one of its types. */
export const LEVEL = ROSTER.map(x => ROSTER.map(y => Math.max(...x.types.map(a => y.types.reduce((n, d) => n + against(a, d), 0)))));
