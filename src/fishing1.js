// The first Gone Fronkin', kept as it was for the blocks before REFISH_FROM. Don't change anything here,
// or nodes that read those blocks again would disagree. Today's game is in fishing.js.
// Like battle.js: no clock, no network, whole numbers only.
//
// Casts posted in the first 40 seconds of an ORE round are decided by the random number that round
// ends with, which doesn't exist until later. So nobody can know what they'll catch.
// Casts are read straight from Solana, so whoever makes the block can't leave any out.
// Every cast names a block, and an angler can use each block number once. That stops anybody from
// posting a copy of somebody else's cast to make them pay again.
// First designed by a tester of 0.11.1.
import { sha256 } from './crypto.js';

const UNIT = 1_000_000n;
export const CAST_PRICE = UNIT / 10n;         // 0.1 FRONK
/** Half of everything spent here goes into the daily pot. The other half is destroyed.
 * None of it goes to block makers: they do nothing extra for it, and those who fish would get their own FRONK back. */
export const potShare = amount => amount / 2n;
/** 0 is no bait. Worms bring more bites, lures bring better fish.
 * `pull` is how much each rarity counts for in the draw. */
export const BAITS = [null, { name: 'worm', price: UNIT / 10n, bite: 20, pull: [1, 1, 1, 1, 1, 1] }, { name: 'lure', price: UNIT / 2n, bite: 0, pull: [2, 3, 6, 12, 20, 20] }], MAX_BAIT = 100; // of each
export const MAX_ROD = 6;
export const rodPrice = level => BigInt(level * 2) * UNIT; // to go from this level to the next one
export const FISH_KINDS = ['cast', 'rod', 'bait', 'givefish'];
export const CAST_LIFE = 2;                   // a cast that comes too late for its block still counts in the next two
export const TANK = 20;                       // trophy fish one angler can keep
/** Rods wear down one level a week after they're bought, and go back to the first one every season. Both are worked out when needed. */
// In blocks. A day here is the time between payouts, as in play.js.
export const DAY = 1108, WEAR = 7 * DAY, SEASON = 30 * DAY;
export const seasonOf = height => Math.floor((height - 1) / SEASON) + 1;
const TROPHY = 2;                             // rare ones and better are kept

export const RARITY = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'One of a kind'];
const CHANCE = [1000, 300, 80, 18, 3, 0];        // before anything improves the odds
const WORTH = [4, 7, 12, 26, 70, 500];             // points, before size

/** Where to fish: the rod it takes, and the chance (%) that something bites. */
export const SPOTS = [['The Pond', 1, 66], ['The River', 2, 60], ['The Lake', 3, 54], ['The Deep Sea', 4, 46], ['The Trench', 5, 34]].map(([name, rod, bite]) => ({ name, rod, bite }));

// Name, spot, rarity, smallest and largest usual weight in grams. Add new ones at the end only.
export const SPECIES = [
  ['Bronze Fronkfish', 0, 0, 40, 900], ['Mud Carp', 0, 0, 120, 2600], ['Lily Bass', 0, 1, 300, 3400], ['Golden Koi', 0, 2, 800, 6000],
  ['Silver Dace', 1, 0, 60, 700], ['Rapids Trout', 1, 1, 400, 3200], ['River Pike', 1, 1, 900, 7000], ['Jade Sturgeon', 1, 2, 4000, 24000],
  ['Lake Perch', 2, 0, 150, 1800], ['Moonfish', 2, 1, 700, 5200], ['Lunker Bass', 2, 2, 2500, 11000], ['Ancient Gar', 2, 3, 9000, 42000],
  ['Cobalt Tuna', 3, 1, 8000, 60000], ['Anglerfish', 3, 2, 1500, 9000], ['Swordfish', 3, 3, 20000, 110000], ['Fronk Whale', 3, 4, 120000, 480000],
  ['Glowfin', 4, 2, 600, 4000], ['Abyss Eel', 4, 3, 7000, 38000], ['Kraken Spawn', 4, 4, 60000, 260000], ['The Leviafronk', 4, 4, 300000, 1500000],
  ['HHC', -1, 5, 70000, 110000], // see HHC below
].map(([name, spot, rarity, min, max]) => ({ name, spot, rarity, min, max }));
/** An easter egg: one cast in 5,000, wherever, with any rod and bait. Whoever lands him gets a hard hat to keep. */
export const HHC = 20, HHC_ODDS = 5000;
export const JUNK = ['an old boot', 'a soggy log', 'an empty can', 'a tangled net', 'a lost alpaca sock'];

/** Each day's weather: what it does to the chance of a bite (%), and to the chance of rarer fish. */
export const WEATHER = [['Clear skies', 0, 0], ['Overcast', 6, 1], ['Light rain', 10, 2], ['Storm', -10, 6], ['Fog', -4, 3], ['Golden hour', 14, 4]].map(([name, bite, rare]) => ({ name, bite, rare }));

// ---------------------------------------------------------------- the ORE board
export const BOARD = 5;
/** The squares a cast covers: one, or the up to nine around it. */
export function covers(tile, wide) {
  if (!wide) return [tile];
  const near = n => [n - 1, n, n + 1].filter(x => x >= 0 && x < BOARD);
  return near(Math.floor(tile / BOARD)).flatMap(r => near(tile % BOARD).map(c => r * BOARD + c));
}
/**
 * If ORE's winning square is one of them, something bites for sure, it's likelier to be rare, and it's
 * worth this many quarters of its points. The fewer squares, the more, so that no choice is the best one.
 */
export const boonOf = squares => (squares === 1 ? 60 : squares <= 4 ? 16 : squares <= 6 ? 12 : 8);

// ---------------------------------------------------------------- one cast
const between = (n, low, high) => Math.max(low, Math.min(high, n));
export function hook({ round, address, rod, spot, bait = 0, tile, wide, day }) {
  // The board square a round lands on decides too, but only through the same unknown number.
  const luck = (what, n) => Number(BigInt(`0x${sha256(`fronk-fish:${what}:${round.id}:${round.rng}:${address}`).toString('hex')}`) % BigInt(n));
  const squares = covers(tile, wide), boon = squares.includes(round.winningSquare) ? boonOf(squares.length) : 0;
  const value = (species, weight) => { const s = SPECIES[species], worth = WORTH[s.rarity] * (100 + Math.floor((weight - s.min) * 100 / (s.max - s.min))); return { species, weight, worth, points: boon ? Math.floor(worth * boon / 4) : worth }; };
  if (luck('hhc', HHC_ODDS) === 0) return { boon, ...value(HHC, SPECIES[HHC].min + luck('size', SPECIES[HHC].max - SPECIES[HHC].min + 1)) };
  const weather = WEATHER[day.weather], hot = spot === day.hot;
  if (!boon) {
    if (luck('bite', 100) >= between(SPOTS[spot].bite + rod * 2 + weather.bite + (BAITS[bait]?.bite ?? 0) + (hot ? 10 : 0), 10, 95)) return { boon };
    if (luck('junk', 100) < 15 - rod * 2) return { boon, junk: luck('which', JUNK.length) };
  }
  const better = rod + weather.rare + (hot ? 2 : 0) + (boon ? 6 : 0);
  const here = SPECIES.map((s, i) => [i, Math.floor(CHANCE[s.rarity] * (12 + s.rarity * better) * (BAITS[bait]?.pull[s.rarity] ?? 1) / 12), s]).filter(([, , s]) => s.spot === spot);
  let ticket = luck('fish', here.reduce((n, [, c]) => n + c, 0));
  const [species, , s] = here.find(([, c]) => (ticket -= c) < 0);
  let weight = s.min + luck('size', s.max - s.min + 1);
  const lunker = luck('lunker', 100) < 4 + rod + (boon ? 6 : 0);
  if (lunker) weight = Math.floor(weight * 3 / 2);
  // Size counts against its own kind, so a fine little fish is worth as much as a fine big one.
  return { boon, lunker, ...value(species, weight) };
}

// ---------------------------------------------------------------- what the ledger keeps
/** address -> "rod|worms|lures|casts|catches|junk|best species|its weight|species seen (bits)|last block used|rod's age counts from|season|points in it" */
const FRESH = '1|0|0|0|0|0|-1|0|0|0|0|0|0';
/** Somebody's gear and numbers as they are in the next block, with the rod's wear and a new season taken in. */
export function angler(chain, address) {
  const h = chain.height + 1, now = seasonOf(h);
  let [rod, worms, lures, casts, catches, junk, best, weight, seen, last, since, season, points] = (chain.anglers.get(address) ?? FRESH).split('|').map(Number);
  if (season !== now) { rod = 1; points = 0; season = now; }
  const worn = rod > 1 ? Math.min(rod - 1, Math.floor((h - since) / WEAR)) : 0;
  if (worn) { rod -= worn; since += worn * WEAR; }
  return { rod, bait: [0, worms, lures], casts, catches, junk, best, weight, seen, last, since, season, points };
}
export const keepAngler = (chain, address, a) => chain.anglers.set(address, [a.rod, a.bait[1], a.bait[2], a.casts, a.catches, a.junk, a.best, a.weight, a.seen, a.last, a.since, a.season, a.points].join('|'));
/** The best of this season so far, by points. */
export function leaders(chain, height, n) {
  const now = seasonOf(height), out = [];
  for (const [address, v] of chain.anglers) { const f = v.split('|'); if (Number(f[11]) === now && f[12] !== '0') out.push([address, Number(f[12])]); }
  return out.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
}

/** address -> their trophy fish, "number:species:weight:block:who caught it" with spaces between */
export const tankOf = (chain, address) => (chain.tanks.get(address) ?? '').split(' ').filter(Boolean).map(f => { const [id, species, weight, block, by] = f.split(':'); return { id: Number(id), species: Number(species), weight: Number(weight), block: Number(block), by }; });
export function keepTank(chain, address, fish) {
  if (fish.length) chain.tanks.set(address, fish.map(f => [f.id, f.species, f.weight, f.block, f.by].join(':')).join(' ')); else chain.tanks.delete(address);
}
/** Worst first: rarity, then size for its kind, then the newest. No two are ever equal, so every node agrees. */
const size = f => { const s = SPECIES[f.species]; return Math.floor((f.weight - s.min) * 1000 / (s.max - s.min)); };
export const worst = (a, b) => SPECIES[a.species].rarity - SPECIES[b.species].rarity || size(a) - size(b) || b.id - a.id;

/** The best one of each kind: "who|weight|block|who caught the first" */
export const readRecord = v => { const [by, weight, block, first] = v.split('|'); return { by, weight: Number(weight), block: Number(block), first }; };

const newDay = (round, since) => { const h = sha256(`fronk-day:${round.id}:${round.rng}`); return { since, weather: h[0] % WEATHER.length, hot: h[1] % SPOTS.length, best: null }; };

/** After the block's casts were paid for: what each of them caught, and at the end of a day, who shares the pot. */
export function reel(chain, round, casts, height) {
  chain.fishDay ??= newDay(round, height);
  const events = [];
  for (const { from, spot, bait, tile, wide } of casts) {
    const a = angler(chain, from), got = hook({ round, address: from, rod: a.rod, spot, bait, tile, wide, day: chain.fishDay }), e = { type: 'fish', address: from, spot, ...(got.boon && { boon: got.boon }) };
    a.casts++;
    if (got.junk !== undefined) { a.junk++; e.junk = got.junk; }
    if (got.species !== undefined) {
      const { species, weight, worth, points } = got, key = String(species), old = chain.records.get(key), record = old && readRecord(old);
      a.catches++;
      // Their best is the one with the most points for its kind, not simply the heaviest.
      if (a.best < 0 || worst({ species: a.best, weight: a.weight, id: 1 }, { species, weight, id: 0 }) < 0) { a.best = species; a.weight = weight; }
      a.seen |= 1 << species; a.points += points;
      Object.assign(e, { species, weight, points, ...(got.lunker && { lunker: true }) });
      if (!record || weight > record.weight) { chain.records.set(key, `${from}|${weight}|${height}|${record?.first ?? from}`); e[record ? 'record' : 'first'] = true; }
      if (SPECIES[species].rarity >= TROPHY) {
        const fish = [...tankOf(chain, from), { id: ++chain.fishCount, species, weight, block: height, by: from }];
        // Presents make way first, so nobody can fill up your tank to push out your own.
        if (fish.length > TANK) fish.splice(fish.indexOf([...fish].sort((x, y) => (x.by === from) - (y.by === from) || worst(x, y))[0]), 1);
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
  if (height % DAY === 0) { events.push(...payout(chain, round)); chain.fishDay = newDay(round, height + 1); }
  if (height % SEASON === 0) { // the season's best three are remembered, and that's all that is
    const best = leaders(chain, height, 3);
    if (best.length) { chain.seasons.set(String(seasonOf(height)), best.map(x => x.join(':')).join(' ')); events.push({ type: 'season', no: seasonOf(height), best }); }
  }
  return events;
}

/**
 * A quarter of the pot for the catch of the day. The rest goes to one angler, drawn by chance like block
 * makers are: every point is a ticket, so splitting up over many wallets changes nothing.
 */
export function payout(chain, round) {
  const { best } = chain.fishDay, pot = chain.fishPot, scores = [...chain.scores].sort(([a], [b]) => (a < b ? -1 : 1));
  chain.scores = new Map();
  if (!best || !pot) return [];
  const total = scores.reduce((n, [, s]) => n + s, 0), events = [], prize = pot / 4n;
  let ticket = Number(BigInt(`0x${sha256(`fronk-pot:${round.id}:${round.rng}`).toString('hex')}`) % BigInt(total));
  const [winner, points] = scores.find(([, s]) => (ticket -= s) < 0);
  const pay = (address, amount, more) => { if (!amount) return; chain.fishPot -= amount; chain.balances.set(address, chain.balance(address) + amount); events.push({ type: 'fishpot', address, amount: amount.toString(), ...more }); };
  pay(best[0], prize, { species: best[1], weight: best[2] });
  pay(winner, pot - prize, { points, of: total });
  return events;
}
export const formatWeight = g => (g < 1000 ? `${g} g` : `${(g / 1000).toFixed(g < 100_000 ? 2 : 0)} kg`);
/** So the rest of FronkChain can ask both games the same things. */
export const tackle = bait => (bait === 0 ? [] : BAITS[bait] ? [bait] : null);
export const COLLECTION = SPECIES.map((_, i) => i).filter(i => i !== HHC);
export const potShares = op => [potShare(op.amount), 0n];
/** Whether something was bought at this game's prices. What people sign has to stay the same for older blocks. */
export const oldPrice = op => (op.kind === 'cast' ? op.amount === CAST_PRICE : op.kind === 'rod' ? op.amount === rodPrice(op.level - 1) : op.bait === 2 || op.amount === BAITS[1].price * BigInt(op.count));
