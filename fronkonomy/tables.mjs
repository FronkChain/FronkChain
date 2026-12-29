// Makes tables.ts and fish.ts from the first Fronkonomy's rules, so that nobody types a number over by hand.   node fronkonomy/tables.mjs
import fs from 'node:fs';
import { CROPS, pantryFish } from '../src/farm.js';
import { APP_KINDS, SPECIES } from '../src/fishing.js';
import { LEVEL, ROSTER } from '../src/monsters.js';
const text = f => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), out = (f, t) => fs.writeFileSync(new URL(f, import.meta.url), t);
const need = JSON.parse(/const NEED = (\[[^\]]*\])/.exec(text('farm.js'))[1]), range = (a, b, by = 1) => Array.from({ length: Math.floor((b - a) / by) + 1 }, (_, i) => a + i * by);
const SHAPES = new Function('range', `return ${/const SHAPES = (\{[\s\S]*?\n\});/.exec(text('battle.js'))[1]}`)(range);
export const T = [null, 'heat', 'wick', 'near', 'thorn', 'grow', 'snow', 'wool', 'drag', 'shiny', 'candles', 'sonar', 'compost', 'fold', 'alarm', 'bank', 'regrow', 'spore', 'back', 'links', 'clip'], E = [null, 'trap', 'rage', 'out', 'heal', 'recoil', 'pry', 'shell', 'wind', 'burn', 'bubble', 'haunt', 'cool', 'vent', 'holes', 'delay', 'near', 'drain', 'freeze', 'pollen', 'steal', 'jam', 'shear', 'rest', 'under', 'up', 'copy', 'polish', 'bubbleplain', 'wish', 'drink', 'seed', 'pops', 'pierce', 'encore', 'cash', 'finish', 'number', 'spicy', 'aim', 'pull', 'numb', 'again', 'level', 'return', 'keep', 'stun', 'reload'], S = [null, ...Object.keys(SHAPES), 'flood'];
const ix = (l, x) => { const i = l.indexOf(x); if (i < 0) throw new Error(`what is ${x}?`); return i; }, arr = (n, l, ty = 'i32') => `export const ${n}: StaticArray<${ty}> = [${l.join(', ')}];\n`, rows = l => l.map(r => `  ${r.join(', ')},\n`).join('');
const fish = i => pantryFish(i), all = SPECIES.map((_, i) => i), at = Object.values(SHAPES).reduce((l, s) => [...l, l.at(-1) + s.length], [0]);
out('tables.ts', `// Tables for the farm and the battle, made by tables.mjs from the first Fronkonomy's rules.
${arr('NEED', need)}// level it takes, water it needs, price of one plot
${arr('CROP', CROPS.flatMap(c => [c.level, c.water, Number(c.price)]))}${arr('EASY', all.filter(i => fish(i) && SPECIES[i].spot === 0))}${arr('ANY', all.filter(i => fish(i) && SPECIES[i].spot > 0))}// health, attack, defense, special attack, special defense, strength, trick
export const MON: StaticArray<i32> = [\n${ROSTER.map((m, i) => `  ${[m.hp, m.atk, m.def, m.spa, m.spd, m.strength, ix(T, m.trick)].join(', ')}, // ${i} ${m.name}\n`).join('')}];
// four each: tiles, more for a better matchup, power on a lit tile, power elsewhere, shape, effect
export const MOVE: StaticArray<i32> = [\n${rows(ROSTER.flatMap(m => m.moves.map(x => [x.tiles, x.more, x.hit, x.miss, ix(S, x.shape), ix(E, x.effect)])))}];
// how well one does against another
export const KINDS = ${ROSTER.length}, LEVEL: StaticArray<i8> = [\n${rows(LEVEL)}];
// tricks
export const ${T.slice(1).map((x, i) => `T_${x.toUpperCase()} = ${i + 1}`).join(', ')};
// effects
export const ${E.slice(1).map((x, i) => `E_${x.toUpperCase()} = ${i + 1}`).join(', ')};
// shapes: ${S.slice(1).join(', ')}. The last one is one of two others
export const LEFT = ${ix(S, 'left')}, RIGHT = ${ix(S, 'right')}, FLOOD = ${ix(S, 'flood')};
${arr('SHAPE_AT', at)}${arr('SHAPE', Object.values(SHAPES).flat(), 'u8')}`);
out('fish.ts', `// The fish, made by tables.mjs from the first Fronkonomy's rules.
// spot, rarity, smallest, largest, points, share of the bites (own square covering 1, 4, 6 or 9, a neighbor, a miss), lure, boost
export const COLS = 13, KINDS = ${SPECIES.length};
export const FISH: StaticArray<i32> = [\n${APP_KINDS.map((s, i) => `  ${[s.spot, s.rarity, s.min, s.max, s.points, ...(s.share.length ? s.share : [0, 0, 0, 0, 0, 0]), s.lure, s.boost].join(', ')}, // ${i} ${s.name}\n`).join('')}];\n`);
