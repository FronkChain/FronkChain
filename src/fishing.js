// Gone Fronkin', the second game. Like battle.js: no clock, no network, whole numbers only.
// (The first one, for the blocks before REFISH_FROM, is in fishing1.js.)
//
// Casts posted before betting closes in an ORE round are decided by the random number that round
// ends with, which doesn't exist until later. So nobody can know what they'll catch.
// Casts are read straight from Solana, so whoever makes the block can't leave any out.
// Every cast names a block, and an angler can use each block number once. That stops anybody from
// posting a copy of somebody else's cast to make them pay again.
// First designed by a tester of 0.11.1.
import { sha256 } from './crypto.js';
import { hitLode } from './battle.js';
import { payout } from './fishing1.js'; // the pot goes out the way it always did

const UNIT = 1_000_000n;
export const POND_PRICE = UNIT / 10n;         // in the pond with nothing on the hook, since the games have a battle pot
export const CAST_PRICE = UNIT / 4n;          // 0.25 FRONK
/** Where the FRONK spent here goes, in %: to the daily pot and to the season's. The rest is destroyed: half,
 * or 60% for a level 6 rod. None of it goes to block makers: they do nothing extra for it, and those who fish
 * would get their own FRONK back. */
const SHARES = [35n, 15n], TOP_SHARES = [30n, 10n];
export const potShares = op => (op.kind === 'rod' && op.level === MAX_ROD ? TOP_SHARES : SHARES).map(x => op.amount * x / 100n);
export const FISH_KINDS = ['cast', 'rod', 'bait', 'givefish'];
export const CAST_LIFE = 2;                   // a cast that comes too late for its block still counts in the next two
export const TANK = 20, BIG_TANK = 50;        // trophy fish one angler can keep, and since LEAN_FROM
export const tankRoom = chain => (chain.lean(chain.height + 1) ? BIG_TANK : TANK);
export const MAX_ROD = 6;
/** To go from this level to the next one: 10 casts for the first step, 400 for the last. */
export const rodPrice = level => [0n, 25n, 60n, 160n, 400n, 1000n][level] * UNIT / 10n;
/** Rods are yours for good, except level 6. That one is worn out after a week, and then you have level 5 again. */
// In blocks. A day here is the time between payouts, as in play.js.
export const DAY = 1108, WEAR = 7 * DAY, SEASON = 30 * DAY;
const seasonOf = height => Math.floor((height - 1) / SEASON) + 1;
/**
 * Since REFIGHT_FROM (in chain.js) days end at 0:00 UTC: with the first block whose ORE round ended after that, going by
 * Solana's clock, which every node reads the same. A season is 30 of those days. Before that, a day was DAY blocks.
 */
export const MIDNIGHT = 86_400, SEASON_DAYS = 30;
export const nextMidnight = time => (Math.floor(time / MIDNIGHT) + 1) * MIDNIGHT;
export const newCalendar = height => ({ season: seasonOf(height), days: Math.floor(((height - 1) % SEASON) / DAY) });
/** Whether this block ends a day, and a season. The block that brings the new calendar ends the last day of the old one, so that everything starts fresh with it. */
export const turning = (chain, time) => { const day = !!chain.last && (nextMidnight(chain.last.time) <= time || (chain.height + 1 === chain.refightFrom && !!chain.fishDay)); return { day, season: day && chain.calendar.days + 1 >= SEASON_DAYS }; };
export const dayEnds = (chain, height) => (chain.calendar ? !!chain.turning?.day : height % DAY === 0), seasonEnds = (chain, height) => (chain.calendar ? !!chain.turning?.season : height % SEASON === 0);
export const seasonNow = (chain, height) => (chain.calendar ? chain.calendar.season : seasonOf(height));
/** About how many blocks are left of the day and of the season, for display. */
export const dayLeft = chain => (chain.calendar && chain.last ? Math.max(1, Math.ceil((nextMidnight(chain.last.time) - chain.last.time) / 78)) : DAY - chain.height % DAY);
export const seasonLeft = chain => (chain.calendar ? dayLeft(chain) + Math.max(0, SEASON_DAYS - 1 - chain.calendar.days) * DAY : SEASON - chain.height % SEASON);
const byKey = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));
const TROPHY = 2;                             // rare ones and better are kept

export const RARITY = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic'];

/** Where to fish: the rod it takes, and the chance (%) of a fish when ORE lands on a neighbor you cover, and when it misses. */
export const SPOTS = [['The Pond', 60, 14], ['The River', 55, 12], ['The Lake', 50, 10], ['The Deep Sea', 45, 9], ['The Trench', 40, 8]].map(([name, near, miss], i) => ({ name, rod: i + 1, near, miss }));

/** Worms bring more bites everywhere. Each lure works in one place, on the best fish there.
 * Number 2 was the first game's lure. It isn't sold any more, but old blocks still name it. */
export const BAITS = [null, { name: 'worm', price: UNIT / 20n }, null, ...['pond', 'river', 'lake', 'deep sea', 'trench'].map((x, i) => ({ name: `${x} lure`, price: UNIT / 20n * BigInt(i + 1), spot: i }))], MAX_BAIT = 100, BIG_BAIT = 500; // of each, and since LEAN_FROM. Never more than MAX_BAIT in one purchase
export const baitRoom = chain => (chain.lean?.(chain.height + 1) ? BIG_BAIT : MAX_BAIT);
export const baitName = i => (i === 2 ? 'lure' : BAITS[i]?.name);
/** A cast says 1 for a worm, 2 for a lure, 3 for both. Which of an angler's bait that takes: */
export const tackle = (bait, spot) => (Number.isInteger(bait) && bait >= 0 && bait < 4 ? [...(bait & 1 ? [1] : []), ...(bait & 2 ? [3 + spot] : [])] : null);
export const tackleName = bait => ['', 'a worm', 'a lure', 'a worm and a lure'][bait];

// Name, spot, rarity, smallest and largest usual weight in grams, points (times 100 for the smallest, 200 for
// the largest), and how many of 1,000 bites are this fish: on your own square when you cover 1, 4, 6 or 9, on
// a neighbor, and on a miss. Then what the area's lure does to that (in tenths), and how many times the boost
// from weather and so on counts. Their numbers are written on Solana, so add new ones at the end only.
export const SPECIES = [
  ['Bronze Fronkfish', 0, 0, 40, 900, 4, [199, 204, 206, 208, 216, 225], 10, 0],
  ['Mud Carp', 0, 0, 120, 2600, 4, [199, 204, 206, 208, 216, 225], 10, 0],
  ['Lily Bass', 0, 1, 300, 3400, 9, [156, 149, 146, 143, 127, 100], 14, 0],
  ['Golden Koi', 0, 2, 800, 6000, 42, [48, 35, 30, 25, 9, 0], 20, 2],
  ['Silver Dace', 1, 0, 60, 700, 5, [210, 221, 226, 230, 255, 280], 10, 0],
  ['Rapids Trout', 1, 1, 400, 3200, 10, [130, 127, 126, 125, 105, 75], 13, 0],
  ['River Pike', 1, 1, 900, 7000, 10, [130, 127, 126, 125, 105, 75], 13, 0],
  ['Jade Sturgeon', 1, 2, 4000, 24000, 26, [110, 82, 70, 60, 25, 10], 20, 1],
  ['Lake Perch', 2, 0, 150, 1800, 6, [288, 303, 310, 315, 352, 390], 10, 0],
  ['Moonfish', 2, 1, 700, 5200, 12, [130, 130, 130, 130, 120, 100], 12, 0],
  ['Lunker Bass', 2, 2, 2500, 11000, 25, [132, 110, 100, 92, 50, 20], 16, 1],
  ['Ancient Gar', 2, 3, 9000, 42000, 74, [32, 24, 21, 18, 6, 0], 20, 2],
  ['Cobalt Tuna', 3, 1, 8000, 60000, 13, [270, 273, 274, 275, 300, 280], 12, 0],
  ['Anglerfish', 3, 2, 1500, 9000, 26, [106, 97, 93, 90, 60, 20], 15, 1],
  ['Swordfish', 3, 3, 20000, 110000, 74, [46, 40, 37, 35, 10, 0], 18, 2],
  ['Fronk Whale', 3, 4, 120000, 480000, 170, [21, 16, 14, 12, 2, 0], 20, 3],
  ['Glowfin', 4, 2, 600, 4000, 12, [376, 385, 390, 393, 453, 500], 10, 0],
  ['Abyss Eel', 4, 3, 7000, 38000, 42, [80, 80, 80, 80, 42, 0], 15, 1],
  ['Kraken Spawn', 4, 4, 60000, 260000, 130, [44, 35, 30, 27, 5, 0], 20, 2],
  ['The Leviafronk', 4, 4, 300000, 1500000, 130, [44, 35, 30, 27, 5, 0], 20, 2],
  ['HHC', -1, 5, 70000, 110000, 500], // see HHC below
  ['Pebble Minnow', 0, 0, 15, 220, 4, [199, 204, 206, 208, 216, 225], 10, 0],
  ['Reed Dace', 0, 0, 60, 800, 4, [199, 204, 206, 208, 216, 225], 10, 0],
  ['Gravel Chub', 1, 0, 90, 1400, 5, [210, 221, 226, 230, 255, 280], 10, 0],
  ['Willow Shiner', 1, 0, 30, 380, 5, [210, 221, 226, 230, 255, 280], 10, 0],
  ['Dock Bream', 2, 0, 200, 2800, 6, [288, 303, 310, 315, 352, 390], 10, 0],
  ['Fog Walleye', 2, 1, 800, 6500, 12, [130, 130, 130, 130, 120, 100], 12, 0],
  ['Lantern Sardine', 3, 0, 40, 450, 7, [451, 477, 489, 498, 568, 680], 10, 0],
  ['Coral Grouper', 3, 2, 2500, 19000, 26, [106, 97, 93, 90, 60, 20], 15, 1],
  ['Ghost Snailfish', 4, 2, 300, 3200, 12, [376, 385, 390, 393, 453, 500], 10, 0],
  ['Obsidian Coelacanth', 4, 3, 16000, 72000, 42, [80, 80, 80, 80, 42, 0], 15, 1],
  ['HaWG', -1, 5, 55000, 130000, 450], // see HAWG below.
  ['The Shiny Shiba', -1, 5, 7000, 12500, 400],
  ['Mr Blobby', -1, 5, 1200, 9500, 250],
  ['The Mermaid', -1, 5, 42000, 78000, 350],
  // Those with a true at the end only live where Fronkonomy is an app. Chains with the games built in never have them.
  ['Glass Shrimp', 0, 1, 5, 60, 9, [120, 115, 112, 110, 98, 78], 14, 0, true],
  ['Mudclaw Crab', 1, 1, 250, 3200, 10, [120, 112, 108, 105, 84, 60], 13, 0, true],
  ['Lake Nautilus', 2, 2, 900, 6500, 25, [80, 68, 62, 57, 30, 12], 16, 1, true],
  ['Inkwell Octopus', 3, 3, 6000, 45000, 74, [26, 23, 21, 20, 6, 0], 18, 2, true],
  ['Velvet Squid', 3, 1, 3000, 28000, 13, [150, 152, 152, 153, 167, 156], 12, 0, true],
  ['Moon Jelly', 4, 2, 200, 2600, 12, [190, 194, 196, 198, 226, 250], 10, 0, true],
].map(([name, spot, rarity, min, max, points, share = [], lure = 10, boost = 0, app = false]) => ({ name, spot, rarity, min, max, points, share, lure, boost, ...(app && { app }) }));
const BUILT_IN = true; // the test that holds the app next to these rules turns this off
/** Whether a kind lives in the waters of these rules. */
export const lives = i => !SPECIES[i]?.app || !BUILT_IN;
/** Easter eggs, far rarer than anything else, and with the same odds wherever, with any rod and bait: one cast in
 * this many. The rarest first. Whoever lands HHC gets a hard hat to keep. */
export const HHC = 20, HAWG = 31, SHIBA = 32, BLOBBY = 33, MERMAID = 34, MYTHIC = 5;
export const FIRST_ODDS = { [HHC]: 40_000, [HAWG]: 30_000, [SHIBA]: 25_000, [MERMAID]: 20_000, [BLOBBY]: 10_000 }; // until REFIGHT_FROM
export const ODDS = Object.fromEntries(Object.entries(FIRST_ODDS).map(([i, n]) => [i, n * 5]));
/** Since REFIGHT_FROM (in chain.js) the best fish of the River and the Trench are harder to get, and worth more. The River
 * used to be the easiest place to complete, and the Trench was easier than the Deep Sea. Now each place is harder than the one before. */
const LATER = { 5: { share: [166, 154, 149, 145, 114, 80] }, 6: { share: [166, 154, 149, 145, 114, 80] }, 7: { share: [38, 28, 24, 20, 7, 0], points: 50, boost: 2 },
  17: { share: [95, 92, 90, 89, 44, 0] }, 30: { share: [94, 91, 90, 89, 43, 0] }, 19: { share: [15, 12, 10, 9, 2, 0], points: 280, boost: 3 } };
/** In the app the best ones are far rarer: people who fished all day had every kind in two days. Shares count forty times there, and these fewer. */
const EACH = 40, RARER = { 10: 7, 13: 8, 28: 8, 37: 12, 11: 12, 14: 9, 17: 4, 30: 4, 38: 16, 15: 8, 18: 3, 19: 6 };
const THEN = SPECIES.map((s, i) => ({ ...s, ...LATER[i] }));
export const APP_KINDS = THEN.map((s, i) => ({ ...s, share: s.share.map(x => x * (RARER[i] ?? EACH)) }));
const here_ = l => l.map((s, i) => (lives(i) ? s : { ...s, share: [0, 0, 0, 0, 0, 0] })), NOW = here_(BUILT_IN ? THEN : APP_KINDS), FIRST = here_(SPECIES);
export const kinds = later => (later ? NOW : FIRST);
export const MYTHICS = [HHC, HAWG, SHIBA, MERMAID, BLOBBY];
/** What somebody has caught is one number with a bit for each kind. JavaScript's own bit tricks stop at 32 kinds; this goes up to 52. */
export const hasSeen = (seen, i) => Math.floor(seen / 2 ** i) % 2 === 1;
export const markSeen = (seen, i) => (hasSeen(seen, i) ? seen : seen + 2 ** i);
/** The others by area, the most common first. */
export const APP_COLLECTION = SPECIES.map((_, i) => i).filter(i => SPECIES[i].rarity !== MYTHIC).sort((a, b) => SPECIES[a].spot - SPECIES[b].spot || SPECIES[a].rarity - SPECIES[b].rarity || a - b), COLLECTION = APP_COLLECTION.filter(lives);
export const JUNK = ['an old boot', 'a soggy log', 'an empty can', 'a tangled net', 'a lost alpaca sock'];

/** Each day's weather: what it does to the chance of a bite (% of it), and to the chance of rarer fish (%). */
export const WEATHER = [['Clear skies', 0, 0], ['Overcast', 5, 0], ['Light rain', 10, 5], ['Storm', -15, 20], ['Fog', -10, 10], ['Golden hour', 10, 10]].map(([name, bite, rare]) => ({ name, bite, rare }));

// ---------------------------------------------------------------- the ORE board
export const BOARD = 5;
/** The squares a cast covers: one, or the up to nine around it. */
export function covers(tile, wide) {
  if (!wide) return [tile];
  const near = n => [n - 1, n, n + 1].filter(x => x >= 0 && x < BOARD);
  return near(Math.floor(tile / BOARD)).flatMap(r => near(tile % BOARD).map(c => r * BOARD + c));
}
/** What a catch is worth, in quarters: on the very square you picked, and on a neighbor. The fewer squares you
 * cover the more, so that no choice is the best one everywhere. */
const SIZES = [1, 4, 6, 9];
export const OWN = { 1: 48, 4: 40, 6: 36, 9: 32 }, NEAR = { 4: 12, 6: 10, 9: 8 };
/** What today, the spot and the best rod do: to bites in %, to rare fish in %. */
const help = ({ rod, spot, day }) => { const w = WEATHER[day.weather], extra = (spot === day.hot ? 10 : 0) + (rod >= MAX_ROD ? 10 : 0); return [w.bite + extra, w.rare + extra]; };
/** The chance of a fish in hundredths of a percent: on a neighbor, and on a miss. On your own square it's certain. */
export function chances(cast) {
  const [bite] = help(cast), s = SPOTS[cast.spot], worm = cast.bait & 1;
  return [Math.min(9000, (s.near + (worm ? 15 : 0)) * (100 + bite)), Math.min(2500, (s.miss + (worm ? 5 : 0)) * (100 + bite))];
}

// ---------------------------------------------------------------- one cast
export function hook({ round, address, rod, spot, bait = 0, tile, wide, day, later = true, lode = false }) {
  const list = kinds(later), odds = later ? ODDS : FIRST_ODDS;
  // The board square a round lands on decides too, but only through the same unknown number.
  const luck = (what, n) => Number(BigInt(`0x${sha256(`fronk-fish:${what}:${round.id}:${round.rng}:${address}`).toString('hex')}`) % BigInt(n));
  const squares = covers(tile, wide), n = squares.length, own = lode || round.winningSquare === tile, near = !own && squares.includes(round.winningSquare);
  const boon = own ? OWN[n] : near ? NEAR[n] : 0, at = { boon, ...(near && { near }) };
  const value = (species, weight) => { const s = list[species], worth = s.points * (100 + Math.floor((weight - s.min) * 100 / (s.max - s.min))); return { species, weight, worth, points: boon ? Math.floor(worth * boon / 4) : worth }; };
  for (const i of MYTHICS) if (luck(`mythic ${i}`, odds[i]) === 0) return { ...at, ...value(i, SPECIES[i].min + luck('size', SPECIES[i].max - SPECIES[i].min + 1)) };
  if (!own && luck('bite', 10000) >= chances({ rod, spot, bait, day })[near ? 0 : 1]) return luck('junk', 10) ? at : { ...at, junk: luck('which', JUNK.length) };
  const column = own ? SIZES.indexOf(n) : near ? 4 : 5, [, rare] = help({ rod, spot, day });
  const here = list.map((s, i) => [i, s]).filter(([, s]) => s.spot === spot).map(([i, s]) => [i, s.share[column] * (100 + s.boost * rare) * (bait & 2 ? s.lure : 10)]);
  let ticket = luck('fish', here.reduce((t, [, c]) => t + c, 0));
  const [species] = here.find(([, c]) => (ticket -= c) < 0), s = list[species];
  let weight = s.min + luck('size', s.max - s.min + 1);
  const lunker = luck('lunker', 100) < (own ? 10 : 5);
  if (lunker) weight = Math.floor(weight * 3 / 2);
  // Size counts against its own kind, so a fine little fish is worth as much as a fine big one.
  return { ...at, lunker, ...value(species, weight) };
}

// ---------------------------------------------------------------- what the ledger keeps
/** address -> "rod|bait, with commas|casts|catches|junk|best species|its weight|species seen (bits)|last block used|when the last rod was bought|season|points in it" */
const NONE = BAITS.map(() => 0), FRESH = `1|${NONE}|0|0|0|-1|0|0|0|0|0|0`;
/** Somebody's gear and numbers as they are in the next block, with a worn rod and a new season taken in. */
export function angler(chain, address) {
  const h = chain.height + 1, now = seasonNow(chain, h), kept = chain.anglers.get(address);
  // What's left of the first game is thrown out in the block that starts this one.
  const [rod_, bait, ...rest] = (kept?.includes(',') ? kept : FRESH).split('|');
  let rod = Number(rod_), [casts, catches, junk, best, weight, seen, last, since, season, points] = rest.map(Number);
  if (season !== now) { points = 0; season = now; }
  if (rod === MAX_ROD && h - since >= WEAR) rod--;
  return { rod, bait: bait.split(',').map(Number), casts, catches, junk, best, weight, seen, last, since, season, points };
}
export const keepAngler = (chain, address, a) => chain.anglers.set(address, [a.rod, a.bait, a.casts, a.catches, a.junk, a.best, a.weight, a.seen, a.last, a.since, a.season, a.points].join('|'));
export const PODIUM = [50n, 30n, 20n];
/** Since the battle has a pool behind its board, ten people share a season's pot instead of three. */
export const prizesOf = chain => (chain.battle?.field ? [25n, 18n, 13n, 10n, 8n, 7n, 6n, 5n, 4n, 4n] : PODIUM);
/** The best of this season so far, by points. */
export function leaders(chain, height, n) {
  const now = seasonNow(chain, height), out = [];
  for (const [address, v] of chain.anglers) { const f = v.split('|'); if (Number(f[10]) === now && f[11] !== '0') out.push([address, Number(f[11])]); }
  return out.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
}

/** "number:species:weight:block:who caught it", and since LEAN_FROM, if there's more to say, ":the ORE round that made it shiny:1 if it was bought" */
export const readFish = text => { const [id, species, weight, block, by, shiny, bought] = text.split(':'); return { id: Number(id), species: Number(species), weight: Number(weight), block: Number(block), by, ...(shiny && { shiny }), ...(bought && { bought: true }) }; };
export const fishText = f => [f.id, f.species, f.weight, f.block, f.by, ...(f.shiny || f.bought ? [f.shiny ?? ''] : []), ...(f.bought ? ['1'] : [])].join(':');
/** address -> their trophy fish, with spaces between */
export const tankOf = (chain, address) => (chain.tanks.get(address) ?? '').split(' ').filter(Boolean).map(readFish);
export function keepTank(chain, address, fish) {
  if (fish.length) chain.tanks.set(address, fish.map(fishText).join(' ')); else chain.tanks.delete(address);
}
/** Shiny ones take no room, so nothing ever pushes them out. */
export const inTank = fish => fish.filter(f => !f.shiny).length;
/** What to call one, with how it got there. */
export const fishName = f => `${f.shiny ? 'Shiny ' : ''}${SPECIES[f.species].name.replace(/^The (?=Shiny)/, '')}`;
export const hasRoom = (chain, address, fish) => !!fish.shiny || inTank(tankOf(chain, address)) < tankRoom(chain);
/** What somebody bought is theirs as much as what they caught, since LEAN_FROM. That block marks what was bought before, as far as the ledger can tell. */
export function keepBought(chain) {
  for (const [a, had] of byKey(chain.bought)) { const fish = tankOf(chain, a); if (fish.length) keepTank(chain, a, fish.map(f => (f.by !== a && hasSeen(had, f.species) ? { ...f, bought: true } : f))); }
}
/** Worst first: rarity, then size for its kind, then the newest. No two are ever equal, so every node agrees. */
const size = f => { const s = SPECIES[f.species]; return Math.floor((f.weight - s.min) * 1000 / (s.max - s.min)); };
export const worst = (a, b) => SPECIES[a.species].rarity - SPECIES[b.species].rarity || size(a) - size(b) || b.id - a.id;

/** The best one of each kind: "who|weight|block|who caught the first" */
export const readRecord = v => { const [by, weight, block, first] = v.split('|'); return { by, weight: Number(weight), block: Number(block), first }; };

const newDay = (round, since) => { const h = sha256(`fronk-day:${round.id}:${round.rng}`); return { since, weather: h[0] % WEATHER.length, hot: h[1] % SPOTS.length, best: null }; };

/** The first game ends: its pot is paid out in full, everybody who fished gets remembered, and the water is empty. */
export function restock(chain, round, height) {
  const events = chain.fishDay ? payout(chain, round) : [];
  chain.veterans = new Map([...chain.anglers].map(([a, v]) => [a, Number(v.split('|')[3])]).filter(([, casts]) => casts > 0));
  chain.anglers = new Map(); chain.tanks = new Map(); chain.scores = new Map(); chain.records = new Map(); chain.seasons = new Map();
  chain.fishDay = newDay(round, height);
  if (chain.veterans.size) events.push({ type: 'extinct', anglers: chain.veterans.size, casts: [...chain.veterans.values()].reduce((a, b) => a + b, 0) });
  return events;
}

/** After the block's casts were paid for: what each of them caught, and at the end of a day, who shares the pot. */
export function reel(chain, round, casts, height) {
  chain.fishDay ??= newDay(round, height);
  const events = [], lode = hitLode(chain, round), room = tankRoom(chain);
  for (const { from, spot, bait, tile, wide } of casts) {
    const a = angler(chain, from), got = hook({ round, address: from, rod: a.rod, spot, bait, tile, wide, day: chain.fishDay, later: chain.refighting(height), lode }), shiny = lode && round.winningSquare === tile, e = { type: 'fish', address: from, spot, tile, wide, won: round.winningSquare, ...(got.boon && { boon: got.boon }), ...(got.near && { near: true }) };
    a.casts++;
    if (got.junk !== undefined) { a.junk++; e.junk = got.junk; }
    if (got.species !== undefined) {
      const { species, weight, worth, points } = got, key = String(species), old = chain.records.get(key), record = old && readRecord(old);
      a.catches++;
      // Their best is the one with the most points for its kind, not simply the heaviest.
      if (a.best < 0 || worst({ species: a.best, weight: a.weight, id: 1 }, { species, weight, id: 0 }) < 0) { a.best = species; a.weight = weight; }
      a.seen = markSeen(a.seen, species); a.points += points;
      Object.assign(e, { species, weight, points, ...(got.lunker && { lunker: true }) });
      if (!record || weight > record.weight) { chain.records.set(key, `${from}|${weight}|${height}|${record?.first ?? from}`); e[record ? 'record' : 'first'] = true; }
      if (shiny) e.shiny = round.id; // ORE's Motherlode was on the very square they picked
      if (shiny || SPECIES[species].rarity >= TROPHY) {
        const fish = [...tankOf(chain, from), { id: ++chain.fishCount, species, weight, block: height, by: from, ...(shiny && { shiny: round.id }) }];
        // Presents make way first, so nobody can fill up your tank to push out your own.
        const own = f => f.by === from || !!f.bought;
        if (inTank(fish) > room) fish.splice(fish.indexOf(fish.filter(f => !f.shiny).sort((x, y) => own(x) - own(y) || worst(x, y))[0]), 1);
        keepTank(chain, from, fish);
        if (fish.some(f => f.id === chain.fishCount)) e.trophy = chain.fishCount;
      }
      chain.scores.set(from, (chain.scores.get(from) ?? 0) + points);
      if (!chain.fishDay.best || worth > chain.fishDay.best[3]) chain.fishDay = { ...chain.fishDay, best: [from, species, weight, worth] };
    }
    keepAngler(chain, from, a);
    events.push(e);
    if (got.species === HHC && !chain.hats.has(from)) { chain.hats.set(from, chain.hats.size + 1); events.push({ type: 'hat', address: from, no: chain.hats.size }); }
  }
  if (dayEnds(chain, height)) { events.push(...payout(chain, round)); chain.fishDay = newDay(round, height + 1); }
  if (seasonEnds(chain, height)) { const no = seasonNow(chain, height); // the season's best three are remembered, and that's all that is
    const best = leaders(chain, height, 3);
    if (best.length) { chain.seasons.set(String(no), best.map(x => x.join(':')).join(' ')); events.push({ type: 'season', no, best }); }
    // Half of the season's pot for the winner, 30% and 20% for the next two. What nobody wins stays for the next season.
    const pot = chain.seasonPot;
    best.forEach(([address, points], i) => {
      const amount = pot * PODIUM[i] / 100n;
      if (!amount) return;
      chain.seasonPot -= amount; chain.balances.set(address, chain.balance(address) + amount);
      events.push({ type: 'seasonpot', address, amount: amount.toString(), place: i + 1, points, no });
    });
  }
  return events;
}

export const formatWeight = g => (g < 1000 ? `${g} g` : `${(g / 1000).toFixed(g < 100_000 ? 2 : 0)} kg`);
