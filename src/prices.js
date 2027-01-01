// What things cost in the games, and where that FRONK goes. The games keep these numbers themselves (fronkonomy/prices.ts), and the founder can
// change them from one day to the next without new games. The pages always ask here, so nobody needs a new version for a new price.
// The old rules in farm.js, fishing.js, battle.js and play.js have the usual numbers, and never change.
import { b58decode } from './crypto.js';
export const CAST = 0, POND = 1, BAIT = 2, RODS = 3, SEEDS = 8, RENTS = 16, THINGS = 20, EGG = 28, HATCH = 29, DRILL = 30, NAMING = 31, ENTRY = 32, TURN = 33, TOPIC = 34, REPLY = 35, PIXEL = 36, MEAL = 37, PUP = 38, BID = 39,
  CUT = 40, DAY = 41, SEASON = 42, PRIZE = 43, CUP = 44, FIRST = 45, SECOND = 46, THIRD = 47, BATTLE = 48, GOLD = 49, SILVER = 50, BRONZE = 51;
/** The usual ones: millionths of a FRONK, and percentages from CUT on. A test compares them with what the games say. */
export const USUAL = [250000, 100000, 50000, 2500000, 6000000, 16000000, 40000000, 100000000, 20000, 40000, 80000, 120000, 180000, 300000, 450000, 700000, 15000000, 40000000, 100000000, 250000000,
  5000000, 8000000, 10000000, 15000000, 20000000, 30000000, 50000000, 100000000, 10000000, 2000000, 100000, 1000000, 500000, 1000000, 1000000, 250000, 50000, 500000, 50000000, 1000000,
  5, 35, 15, 60, 20, 60, 25, 15, 30, 15, 10, 5].map(BigInt);
/** The book the games keep, out of their notes: what's different from the usual now, what comes tomorrow, and every change there was. */
export function bookOf(b, notes) {
  if (!b) return null; const now = [], next = []; for (let i = 0; 4 + i * 8 + 8 <= b.length; i++) { now.push(b.readInt32LE(4 + i * 8)); next.push(b.readInt32LE(8 + i * 8)); }
  return { now, next, log: notes.map(([no, x]) => ({ no, key: x.readInt32LE(0), was: BigInt(x.readInt32LE(4)), will: BigInt(x.readInt32LE(8)), from: x.readInt32LE(12) })).sort((x, y) => x.no - y.no) };
}
/** What it costs, or what percentage it is, in the next block. */
export const priceOf = (chain, key) => BigInt(chain.prices?.now[key] || 0) || USUAL[key];
/** The same for a block from before. */
export function priceAt(chain, key, height) {
  const l = chain.prices?.log.filter(x => x.key === key); if (!l?.length) return priceOf(chain, key);
  return l.findLast(x => x.from <= height)?.will ?? l[0].was;
}
/** What changes at the end of the day: [{ key, was, will }]. */
export const comingPrices = chain => (chain.prices?.next ?? []).flatMap((n, key) => (n ? [{ key, was: priceOf(chain, key), will: BigInt(n) }] : []));
export const share = (n, percent) => n * percent / 100n;
/** The rules of the fishing pages with today's prices in them, or with those of a block from before. */
export function atPrices(water, chain, height = null) {
  if (!chain.prices) return water; const p = key => (height === null ? priceOf(chain, key) : priceAt(chain, key, height)), bait = p(BAIT);
  return { ...water, CAST_PRICE: p(CAST), rodPrice: level => (level ? p(RODS + level - 1) : 0n), BAITS: water.BAITS.map(b => b && { ...b, price: bait * BigInt((b.spot ?? 0) + 1) }),
    potShares: op => [DAY, SEASON].map(key => { const n = p(key) - (op.kind === 'rod' && op.level === water.MAX_ROD ? 5n : 0n); return n > 0n ? share(op.amount, n) : 0n; }) };
}
/** What a farm's or a kitchen's FRONK leaves for the two pots. */
export const potsOf = (chain, n, height) => [DAY, SEASON].map(key => share(n, priceAt(chain, key, height)));
/** How the box in the settings asks for changes: [[which, millionths or percent], ...]. */
export const asCall = list => Buffer.concat([Buffer.from([80]), ...list.map(([key, n]) => { const b = Buffer.alloc(5); b[0] = key; b.writeInt32LE(Number(n), 1); return b; })]).toString('hex');
/** The list the games give for that box: also what was added to it after this version came out. */
export function readList(b) {
  if (b.length < 2) return null; const out = []; let at = 2; for (let i = 0; i < b[0]; i++) { const n = b[at + 12], [group, name] = b.toString('utf8', at + 13, at + 13 + n).split('|'); out.push({ key: i, group, name, percent: i >= b[1], usual: BigInt(b.readInt32LE(at)), now: BigInt(b.readInt32LE(at + 4)), next: BigInt(b.readInt32LE(at + 8)) }); at += 13 + n; }
  return out;
}
/** The games know whose they are. On a chain somebody else starts, that's them. */
export const FOUNDER = 'BRrVEbaU35ACU5KzAQWj3EsQtqijRb6rMMwAUP4cg8St';
export function gamesFor(wasm, founder) {
  if (founder === FOUNDER) return wasm; const at = wasm.indexOf(b58decode(FOUNDER)); if (at < 0) return wasm;
  const own = Buffer.from(wasm); Buffer.from(b58decode(founder)).copy(own, at); return own;
}
/** The shares the pages tell people about. */
export const cupShares = chain => [GOLD, SILVER, BRONZE].map(k => Number(priceOf(chain, k)));
export const ranchShares = chain => ({ prizes: Number(priceOf(chain, PRIZE)), cup: Number(priceOf(chain, CUP)), places: [FIRST, SECOND, THIRD].map(k => Number(priceOf(chain, k))), champions: cupShares(chain) });
export const pageShares = chain => ({ day: Number(priceOf(chain, DAY)), season: Number(priceOf(chain, SEASON)), cut: Number(priceOf(chain, CUT)), battle: Number(priceOf(chain, BATTLE)) });
