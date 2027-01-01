// The Ranch: raising fronklings. These are the rules in plain form, whole numbers only: the app (fronkonomy/ranch.ts) does the same, and
// test/ranch.test.js holds the two next to each other. Pages use this file for names and for what something would do.
//
// What an egg turns into, how a drill goes, how a race or a fight ends: all of it comes from the number ORE's round ends with.
// The chain is the clock here: a day is 1,108 blocks, which is about what a day comes to. If ORE stands still, so does the Ranch.
export let DAY = 1108, BLOCK = 78;                                   // blocks, and about how many seconds one takes
export const LIFE = 30, GROWN = 10, YOUNG = 3;                       // days since it hatched
export const STATS = ['Speed', 'Swimming', 'Flying', 'Power', 'Guard', 'Wits'], GRADES = ['E', 'D', 'C', 'B', 'A', 'S'];
export const BODIES = ['Blob', 'Beast', 'Bird', 'Serpent', 'Golem', 'Shiba', 'Boarnfire', 'Tardigrade', 'HaWG'], KINDS = ['Ember', 'Tide', 'Moss', 'Stone', 'Storm'];
/** What each body is good at to begin with, 0 (E) to 5 (S), and the one thing its element adds to. */
export const TALENT = [[2, 3, 1, 2, 2, 2], [3, 1, 0, 3, 2, 1], [2, 0, 4, 1, 1, 2], [2, 3, 0, 1, 1, 3], [1, 1, 0, 4, 3, 1], [3, 1, 1, 1, 1, 3], [1, 1, 0, 4, 3, 1], [0, 3, 0, 2, 4, 1], [3, 1, 1, 3, 1, 1]], GIFT = [3, 1, 5, 4, 0];
/** What food brings out: the trait, which number it helps, in the order the pages draw them. */
export const TRAITS = [['spots', 1], ['slim', 0], ['tail', 1], ['bulk', 3], ['fins', 1], ['glow', 5], ['ears', 0], ['plates', 4], ['crest', 5], ['cheeks', 3], ['horns', 3], ['shell', 4], ['wings', 2]];
/** By crop, and then by where a fish lives: traits it brings out, and what it adds to the six numbers. */
export const FOOD = [
  [[6], [3, 0, 0, 0, 0, 1]], [[7], [0, 0, 0, 0, 4, 0]], [[8], [0, 0, 1, 0, 0, 3]], [[9], [1, 0, 0, 3, 0, 0]], [[10], [0, 0, 0, 4, 0, 0]], [[11], [-1, 0, 0, 0, 5, 0]], [[12], [0, 0, 5, 0, 0, 0]], [[0, 5, 6, 8, 9, 12], [1, 1, 1, 1, 1, 1]],
  [[0], [0, 3, 0, 0, 1, 0]], [[1], [4, 0, 0, 0, 0, 0]], [[2], [0, 4, 0, 0, 0, 0]], [[3, 4], [-1, 1, 0, 4, 0, 0]], [[5], [0, 0, 0, 0, 0, 4]],
];
/** What a fish adds: something for the water it's from, and by its number in fishing.js something of its own. (The rarest ones have a bit of everything instead.) */
export const WATER = [1, 0, 1, 3, 5], MAIN = 3, TWIST = 1, RICH = 2, TWISTS = [3, 4, 3, 2, 1, 2, 3, 4, 0, 2, 3, 4, 0, 5, 0, 4, 0, 1, 3, 2, -1, 0, 5, 3, 5, 3, 5, 1, 4, 1, 4, -1, -1, -1, -1, 4, 4, 4, 5, 2, 2];
export const addsOf = (food, fish = -1) => (food < 8 || !(TWISTS[fish] >= 0) ? FOOD[food][1] : STATS.map((_, i) => (WATER[food - 8] === i ? MAIN : 0) + (TWISTS[fish] === i ? TWIST : 0)));
export const LEVELS = [3, 8, 15], levelOf = n => (n >= 15 ? 3 : n >= 8 ? 2 : n >= 3 ? 1 : 0);
export const TEMPERS = ['Still finding itself', 'Fierce', 'Sweet', 'Steady'];
const div = (a, b) => Math.trunc(a / b), clamp = (n, a, b) => Math.max(a, Math.min(b, n));

// ---------------------------------------------------------------- hatching. `luck(what, n)` is 0 to n - 1
/** Out of a wild egg: its body and element are the square ORE landed on. It's shiny if ORE's Motherlode was hit right then. */
export function hatchWild(body, kind, luck, now, shiny = false) {
  if (!luck(7, 1000)) body = 5 + luck(8, 4); // the ones nobody talks about. They're no stronger than others
  const grade = TALENT[body].map((g, i) => g + (GIFT[kind] === i ? 1 : 0)); grade[luck(1, 6)]++; grade[luck(2, 6)]++; grade[luck(3, 6)]--;
  return fresh({ body, kind, gen: 1, parent: 0, grade: grade.map(g => clamp(g, 0, 5)), shiny }, luck, now, null);
}
/** Out of an egg that somebody's fronkling left behind. Mostly like its parent, and never exactly. */
export function hatchLeft(p, luck, now) {
  const body = p.body > 4 ? (luck(15, 20) ? luck(11, 5) : p.body) : luck(10, 100) < 80 ? p.body : luck(11, 5), kind = luck(12, 100) < 70 ? p.kind : luck(13, 5);
  // What it trained hard for comes out better more often. A body of another kind keeps half of its own talents.
  const grade = p.grade.map((g, i) => { const from = body === p.body ? g : div(g + TALENT[body][i] + 1, 2), r = luck(20 + i, 100), up = p.stats[i] >= 700 ? 45 : p.stats[i] >= 400 ? 30 : 12; return clamp(from + (r < up ? 1 : r >= 82 ? -1 : 0), 0, 5); });
  return fresh({ body, kind, gen: p.gen + 1, parent: p.id, grade, shiny: p.shiny && luck(14, 4) === 0 }, luck, now, p);
}
function fresh(x, luck, now, p) {
  const stats = x.grade.map((g, i) => 30 + g * 10 + luck(30 + i, 20) + (p ? div(p.stats[i], 10) : 0)), traits = TRAITS.map((_, i) => (p && levelOf(p.traits[i]) >= 2 && luck(40 + i, 100) < 40 ? 3 : 0));
  return { ...x, seed: luck(4, 2 ** 31 - 1), like: luck(5, 13), hate: (() => { const l = luck(5, 13), h = luck(6, 12); return h >= l ? h + 1 : h; })(), stats, traits, energy: 1000, mood: 600, full: 300, bond: 0, strain: 0, temper: 0, hard: 0, light: 0, played: 0, races: 0, wins: 0, fights: 0, victories: 0, points: 0, born: now, seen: now, fades: 0, pet: 0, grew: 0, sick: 0, sickAt: 0, tried: 0, nap: 0, warm: 0, hungry: 0, sad: 0 };
}

// ---------------------------------------------------------------- time goes by
/** Days it has: thirty, and half a day less for each time it was worked while worn out. */
export const lifeEnds = z => z.born + LIFE * DAY - z.strain * DAY / 2;
export const ageOf = (z, now) => div(now - z.born, DAY);
export const stageOf = (z, now) => { const d = ageOf(z, now); return d >= GROWN ? 2 : d >= YOUNG ? 1 : 0; };
/** What time did to it since somebody last looked after it. */
export function pass(z, now) {
  const from = z.seen - z.born, to = Math.max(from, now - z.born), dt = to - from, empty = Math.max(0, dt - div(z.full * DAY, 1000)), went = (a, rate) => div(to * rate, DAY) - div(a * rate, DAY); // so nothing gets lost however often somebody looks
  // In bed it recovers half as fast again.
  z.energy = Math.min(1000, z.energy + went(from, z.nap ? 1500 : 1000) + (z.rest ? div(Math.max(0, Math.min(now, z.rest[1]) - Math.max(z.seen, z.rest[0])) * (z.nap ? 1500 : 1000), DAY) : 0)); z.full = Math.max(0, z.full - went(from, 1000));
  // It gets bored slowly, and sad quickly when it's hungry.
  const mood = z.mood - went(from, 220) - went(to - empty, 300); z.mood = Math.max(0, mood); z.bond = Math.max(0, z.bond - went(to - empty, 40)); z.seen = now;
  // A whole day without anything in its belly, or three days of being miserable, and it falls ill. Never out of bad luck alone.
  z.hungry = empty ? z.hungry + empty : 0; z.sad = mood < SAD ? z.sad + Math.min(dt, div((SAD - mood) * DAY, empty ? 520 : 220)) : 0;
  if (z.sick) { z.hungry = z.sad = 0; if (now >= z.sickAt + ILL * DAY) { z.sick = 0; z.strain++; } }
  else if (z.hungry >= DAY) fallIll(z, 2, now); else if (z.sad >= 3 * DAY) fallIll(z, 4, now);
  // Every other day, everything its food brought out fades a bit.
  const fades = div(now - z.born, 2 * DAY), n = fades - z.fades; if (n > 0) { z.traits = z.traits.map(t => Math.max(0, t - n)); z.fades = fades; }
  if (!z.temper && ageOf(z, now) >= GROWN) growUp(z);
}
/** What it can come down with, two of the three crops that help, where the fish has to come from, and how it got it. The third crop depends on its element. */
export const ILLS = [null, ['A cold', [0, 1], 0], ['A tummy ache', [0, 0], 1], ['A sprain', [1, 2], 1], ['The blues', [2, 3], 0]], ILL = 2, SAD = 100;
export const thirdCrop = z => (z.sick * 3 + z.kind) % 4;
export function fallIll(z, what, now) { z.sick = what; z.sickAt = now; z.tried = z.hungry = z.sad = 0; }
/** Two crops and a fish are known. The right third crop, and it's well again. Otherwise it only knows better next time. */
export function medicine(z, crop) { if (crop === thirdCrop(z)) { z.sick = 0; z.mood = Math.min(1000, z.mood + 100); z.bond = Math.min(1000, z.bond + 15); return true; } z.tried |= 1 << crop; return false; }
export const WARMS = 250;
/** Three crops and a fish out of the kitchen, once a day: it gets some of its energy back right away. */
export function warmMeal(z, now) { z.energy = Math.min(1000, z.energy + WARMS); z.full = Math.min(1000, z.full + MEAL); z.mood = Math.min(1000, z.mood + 60); z.bond = Math.min(1000, z.bond + 4); z.warm = now; z.hungry = 0; }

/** At ten days: how it was treated makes its temper, and what it's best at gets a grade better. */
function growUp(z) {
  const all = z.hard + z.light + z.played; z.temper = !all ? 3 : z.hard * 100 >= all * 45 ? 1 : z.played * 100 >= all * 40 ? 2 : 3;
  let best = 0; for (let i = 1; i < 6; i++) if (z.stats[i] > z.stats[best]) best = i; z.grade[best] = Math.min(5, z.grade[best] + 1); z.grew = best;
}

// ---------------------------------------------------------------- looking after it
export const MEAL = 280, MEALS_FULL = 900;                          // how full a meal makes it, and when it won't eat any more
/** `food`: a crop 0 to 7 or 8 to 12 for a fish, and then `fish` says which. `times`: 1, or 4 for a golden crop or a rare fish. */
export function eat(z, food, times, fish) {
  const [brings] = FOOD[food], adds = addsOf(food, fish); for (const t of brings) z.traits[t] = Math.min(25, z.traits[t] + (food === 7 ? (times > 1 ? 2 : 1) : times));
  z.stats = z.stats.map((s, i) => clamp(s + adds[i] * (times > 1 ? RICH : 1) * (s < 600 ? 1 : 0) - (adds[i] < 0 && s >= 600 ? -adds[i] : 0), 1, 999)); z.full = Math.min(1000, z.full + MEAL);
  z.mood = clamp(z.mood + (food === z.like ? 150 : food === z.hate ? -120 : 40), 0, 1000); z.bond = Math.min(1000, z.bond + (food === z.like ? 8 : 4)); z.hungry = 0;
}
export let PET_WAIT = 185;                                           // blocks: four hours
/** Playing with it. */
export function pet(z, now) { z.mood = Math.min(1000, z.mood + 110); z.bond = Math.min(1000, z.bond + 6); z.played++; z.pet = now; }
export const LIGHT = 180, HARD = 320, HARD_GAIN = 28, HARD_COSTS = 1, PROUD = 40; // what each takes out of it, what a hard one brings and costs the opposite, and how much a lucky one cheers it up
/** The squares on ORE's board that make a drill go really well: three to seven, the happier the more, and different every time. */
export const luckyCount = z => 3 + div(z.mood, 250);
export const luckySquares = z => { const n = z.hard + z.light, from = (z.id * 7 + n * 11) % 25, by = [1, 2, 3, 4, 6, 7, 8, 9, 11, 12][(z.id + n) % 10]; return Array.from({ length: luckyCount(z) }, (_, i) => (from + i * by) % 25); };
export const GROWTH = [55, 73, 94, 117, 142, 170];
export const OPPOSITE = [4, 2, 1, 5, 0, 3];
/** A drill takes its toll at once. How it went is decided by ORE's next round. */
export function beginDrill(z, stat, hard) {
  const cost = hard ? HARD : LIGHT, tired = z.energy < cost, job = { stat, hard, mood: z.mood, slip: tired ? 45 : z.mood < 200 ? 25 : hard ? 8 : 3, squares: luckySquares(z), n: z.hard + z.light, worn: tired, ill: !!z.sick };
  if (tired) z.strain++; z.energy = Math.max(0, z.energy - cost); z.mood = Math.max(0, z.mood - (hard ? 70 : 20)); if (hard) z.hard++; else z.light++; z.bond = Math.min(1000, z.bond + 2);
  return job;
}
/** Returns what it gained, 0 if it went wrong. Working while worn out can make it ill, and an ill one learns half as much. */
export function finishDrill(z, { stat, hard, mood, slip, n, worn, ill }, lucky, luck, now, sure = false) { // `sure`: ORE's Motherlode hit
  lucky ||= sure;
  const c = 200 + n % 100 * 2; if (!sure && worn && !z.sick && luck(c + 200, 100) < (hard ? 40 : 25)) fallIll(z, hard ? 3 : 1, now); if (!lucky && luck(c, 100) < slip) { z.mood = Math.max(0, z.mood - 40); return 0; }
  const raw = (hard ? HARD_GAIN : 13) + luck(c + 1, hard ? 7 : 5), gain = Math.max(1, div(div(div(raw * GROWTH[z.grade[stat]], 100) * (50 + div(mood, 14)), 100) * (lucky ? 160 : 100) * (1150 - z.stats[stat]), ill ? 420_000 : 210_000));
  z.stats[stat] = Math.min(999, z.stats[stat] + gain); if (hard) z.stats[OPPOSITE[stat]] = Math.max(1, z.stats[OPPOSITE[stat]] - HARD_COSTS);
  if (lucky) z.mood = Math.min(1000, z.mood + PROUD);
  return gain;
}

// ---------------------------------------------------------------- how good it is on the day
export const bonus = (z, stat) => Math.min(30, TRAITS.reduce((n, [, s], i) => n + (s === stat ? levelOf(z.traits[i]) * 6 : 0), 0));
/** A number with what its food brought out. */
/** What its keepsake is good for: 4, 7, 9 or 10% in one of the six, by the place it comes from (src/trips.js). */
export const ADDS = [4, 7, 9, 10], CHARM_FOR = [1, 4, 5, 0, 2, 3], charmed = (z, stat) => (z.charm && CHARM_FOR[(z.charm - 1) % 6] === stat ? ADDS[div(z.charm - 1, 6)] : 0);
export const able = (z, stat) => div(z.stats[stat] * (100 + bonus(z, stat) + charmed(z, stat)), 100);
/** The same, with how rested and happy it is. */
export const form = (z, stat) => div(able(z, stat) * (70 + div(z.energy, 50) + div(z.mood, 100)), 100);
/** For putting even ones against each other. */
export const rating = z => { const l = [0, 1, 2, 3, 4, 5].map(i => able(z, i)).sort((a, b) => b - a); return l[0] + l[1] + l[2] + div(l[3] + l[4] + l[5], 2); };

// ---------------------------------------------------------------- races
export const STRETCH = ['Run', 'Swim', 'Climb', 'Fly'], NEEDS = [0, 1, 3, 2], LEGS = 5;
/** Three of the five stretches are known before anybody enters. ORE picks the other two afterwards. */
export const course = (theme, luck) => { const c = [theme, theme, luck(60, 4), luck(61, 4), theme], at = 1 + luck(62, 3); [c[1], c[at]] = [c[at], c[1]]; return c; };
/** Hundredths of a second for each stretch. `fell` gets the ones where it tripped. */
export function run(z, legs, luck, fell = []) {
  return legs.map((leg, i) => {
    const s = form(z, NEEDS[leg]), wits = form(z, 5), sweet = z.temper === 2 && i >= 3 ? 4 : 0, spread = z.temper === 3 ? 12 : 18;
    let t = div(4_000_000, 900 + s); t = div(t * (100 - div(spread, 2) - sweet + luck(70 + i, spread + 1)), 100);
    if (luck(80 + i, 100) < Math.max(2, 14 - div(wits, 60))) { t = div(t * 118, 100); fell.push(i); }
    return t;
  });
}

// ---------------------------------------------------------------- fights
export const MOVES = ['Strike', 'Trick', 'Block'], TURNS = 6;       // Strike beats Trick, Trick beats Block, Block beats Strike
const ring = (a, b) => (b - a + 5) % 5 === 1;                       // ember, tide... each element has the edge over the next one
export const health = z => 260 + div(form(z, 4), 6) + div(form(z, 1) + form(z, 2), 8);
/** Two of them, each with a plan of six moves. Every turn is [move a, move b, damage to a, damage to b]. The one with more health left, in %, wins. */
export function fight(a, b, planA, planB, luck, windy = false) {
  // Everybody can read a plan, so ORE picks the move it begins with. After the last one it goes on with the first.
  const turned = (p, by) => p.map((_, i) => p[(i + by) % TURNS]); planA = turned(planA, luck(96, TURNS)); planB = turned(planB, luck(97, TURNS));
  const H = [health(a), health(b)], hp = [...H], z = [a, b], plan = [planA, planB], turns = [];
  const use = [form(a, 3), form(a, 5), form(a, 4), form(b, 3), form(b, 5), form(b, 4)], quick = [form(a, 0), form(b, 0)], wits = [form(a, 5), form(b, 5)];
  for (let t = 0; t < TURNS && hp[0] > 0 && hp[1] > 0; t++) {
    const m = [plan[0][t], plan[1][t]];
    // The smarter one sometimes sees it coming, and does what beats it.
    const wise = wits[0] >= wits[1] ? 0 : 1, sees = Math.min(24, 4 + div(wits[wise] - wits[1 - wise], 22)); let seen = -1; if (luck(100 + t * 8, 100) < sees) { m[wise] = (m[1 - wise] + 2) % 3; seen = wise; }
    const hit = [0, 0]; let blown = 0;
    for (const i of [0, 1]) {
      const o = 1 - i, beats = (m[o] - m[i] + 3) % 3 === 1, even = m[i] === m[o], base = 24 + div(use[i * 3 + m[i]], [8, 8, 9][m[i]]);
      let d = div(base * (beats ? 140 : even ? 85 : 52), 100); d = div(d * (88 + luck(101 + t * 8 + i, 25)), 100); if (ring(z[i].kind, z[o].kind)) d = div(d * 108, 100); if (z[i].temper === 1) d = div(d * 106, 100);
      if (luck(103 + t * 8 + i, 100) < clamp(8 + div(quick[o] - quick[i], 18), 2, 32)) d = 0; // dodged
      if (windy && luck(700 + t * 2 + i, 100) < blows(z[i])) { d = 0; blown |= 1 << i; } // the wind up there knocks it over, and nothing comes of its move
      hit[o] = d;
    }
    hp[0] = Math.max(0, hp[0] - hit[0]); hp[1] = Math.max(0, hp[1] - hit[1]); turns.push([m[0], m[1], hit[0], hit[1], seen + 1, ...(windy ? [blown] : [])]);
  }
  const left = [div(hp[0] * 1000, H[0]), div(hp[1] * 1000, H[1])]; return { winner: left[0] > left[1] ? 0 : left[1] > left[0] ? 1 : luck(99, 2), turns, H, left };
}
/** How likely the wind on the mountain knocks it over in a turn, in percent. The smarter, the less. */
export const blows = z => Math.max(3, 30 - div(form(z, 5), 14));
/** A wild one of about this strength, for races and fights with too few in them. */
export function wild(strength, luck) {
  const body = luck(90, 5), kind = luck(91, 5), base = clamp(div(strength * (85 + luck(92, 21)), 450), 25, 950);
  const stats = TALENT[body].map((g, i) => clamp(div(base * (70 + g * 20), 100), 10, 999));
  return { body, kind, seed: luck(93, 2 ** 31 - 1), stats, traits: TRAITS.map(() => 0), energy: 900, mood: 600, temper: 3, wild: true };
}

// ---------------------------------------------------------------- the calendar, the prices, and who runs against whom
export const EGG = 10_000_000n, HATCH = 2_000_000n, DRILL = 100_000n, ENTRY = 500_000n; // a wild egg, hatching one that was left behind, a drill, and entering a race or the arena
export let EVERY = 140; export const HERD = 3, NEST = 10, HEAT = 6, LEAST = 4, FIELD = 60; // blocks between races (about three hours); how many somebody can raise and how many eggs they can have; runners in a heat, at the most and at the least; and entries
export const BOND = 500;                                            // it takes this much to be left an egg
export const RACE_TIRES = 150, FIGHT_TIRES = 200, PLACES = [10, 6, 3, 1, 0, 0], FIGHT_POINTS = [2, 8];
/** Even ones run together: the strongest in the first heat, and heats of about the same size. */
export const heats = n => { const h = Math.ceil(n / HEAT), out = []; for (let i = 0, at = 0; i < h; i++) { const size = div(n, h) + (i < n % h ? 1 : 0); out.push([at, size]); at += size; } return out; };
const START = ['Bo', 'Mi', 'Tu', 'Ka', 'Pi', 'Zo', 'Lu', 'Ne', 'Fi', 'Gru', 'Wo', 'Sno', 'Ri', 'Ha', 'Dro', 'Pe', 'Qui', 'Bla', 'Yo', 'Smu', 'Vee', 'Jo', 'Cru', 'Ta'], END = ['bble', 'mp', 'rk', 'zzle', 'lo', 'ddy', 'nk', 'fi', 'sk', 'ba', 'tch', 'nni', 'rp', 'moo', 'x', 'dge', 'ggo', 'lly', 'kit', 'sh', 'ton', 'wick', 'mbo', 'zu'];
/** What it's called until somebody gives it a name. */
// ---------------------------------------------------------------- the championship: the ten best ranches of a season, up a mountain and down again
export const CLOSES = 7200, STARTS = 3600, SECTIONS = 10, MOSTIN = 10; // seconds before the season ends: its ranking closes, and it begins
export const WORTH = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1], SHARES = [15, 10, 5], FIRST_PLAN = [0, 1, 2, 0, 1, 2];
const UP = [2, 2, 2, 0, 0, 0, 1, 1, 1, 2], DOWN = [3, 3, 3, 3, 3, 1, 1, 1, 0, 0], mixed = (all, from, till, salt, luck) => { const l = [...all]; for (let i = till; i > from; i--) { const j = from + luck(salt + i, i - from + 1); [l[i], l[j]] = [l[j], l[i]]; } return l; };
/** Both courses, from ORE's round when the ranking closed. */
export const mountain = luck => ({ up: mixed(UP, 0, 8, 800, luck), down: mixed(DOWN, 1, 9, 820, luck) });
export const roundsOf = n => (n - 1) | 1, blocksOf = n => 10 + roundsOf(n) * 2;
/** What happens in a block: which of the four stages, and which part of it. */
export const partOf = (step, n) => { const r = roundsOf(n); return step < 5 ? [0, step] : step < 5 + r ? [1, step - 5] : step < 10 + r ? [2, step - 5 - r] : [3, step - 10 - r]; };
/** Who meets whom in a round. After all of them everybody met everybody once. */
export function pairsOf(k, n) { const r = roundsOf(n), m = r + 1, out = []; for (let i = 0; i < m / 2; i++) { const x = i ? 1 + (i - 1 + r - k % r) % r : 0, y = 1 + (m - 2 - i + r - k % r) % r, [a, b] = k & 1 ? [y, x] : [x, y]; if (a < n && b < n) out.push([a, b]); } return out; }
/** Two sections of a race, as they went for one of them. */
export const sections = (z, course, k, luck) => [0, 1].map(j => { const at = k * 2 + j, i = (at < 6 ? 0 : 3) + j, spread = z.temper === 3 ? 12 : 18; let t = div(4_000_000, 900 + form(z, NEEDS[course[at]])); t = div(t * (100 - div(spread, 2) - (z.temper === 2 && i >= 3 ? 4 : 0) + luck(70 + i, spread + 1)), 100); const fell = luck(80 + i, 100) < Math.max(2, 14 - div(form(z, 5), 60)); return [fell ? div(t * 118, 100) : t, fell]; });
/** Places, points and the winner, from what everybody did in the four stages: the time, then wins and health, twice. */
export function cupResult(did) {
  const n = did.length, places = [0, 1, 2, 3].map(g => did.map((x, i) => did.filter((y, j) => j !== i && (y[g] === x[g] ? j < i : g & 1 ? y[g] > x[g] : y[g] < x[g])).length + 1)), points = did.map((_, i) => places.reduce((s, p) => s + WORTH[p[i] - 1], 0)), won = did.map((_, i) => places.filter(p => p[i] === 1).length);
  const place = did.map((_, i) => 1 + did.filter((_, j) => j !== i && (points[j] - points[i] || won[j] - won[i] || places[3][i] - places[3][j]) > 0).length); return { n, places, points, won, place };
}

export const nameOf = z => z.name ?? START[z.seed % 24] + END[Math.floor(z.seed / 24) % 24];
/** A copy as it is at this moment. Its numbers are only written down when somebody does something with it. */
export const asOf = (z, now) => { const x = structuredClone(z); if (!x.gone) pass(x, Math.max(x.seen, Math.min(now, lifeEnds(x)))); return x; };
/** The demo is in a hurry: a day on the ranch takes sixty blocks of twelve seconds there, as in fronkonomy/demo.wasm. */
export const hurry = () => { DAY = 60; BLOCK = 12; PET_WAIT = 10; EVERY = 20; };
