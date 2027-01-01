// Reads what the Fronkonomy app keeps and says, in the shape the pages always knew: chain.anglers, chain.pet, chain.battle and so on.
// The rules are in the app itself (fronkonomy/*.ts). Nothing here decides anything, so a mistake here can only show something wrong.
import { tilesWith as boardTiles } from './battle.js';
import { bookOf } from './prices.js';
import { TRAITS } from './ranch.js';
import { isCounted } from './trophies.js';
import { b58decode, b58encode, sha256 } from './crypto.js';

const who = (b, at) => b58encode(b.subarray(at, at + 32)), i32 = (b, at) => b.readInt32LE(at), i64 = (b, at) => Number(b.readBigInt64LE(at)), big = (b, at) => b.readBigInt64LE(at), none = (b, at) => b.subarray(at, at + 32).every(x => !x);
const GOLD = 10, NEW = 6;
export const NOTES = ['stole', 'toast', 'dirt', 'hot', 'trap', 'rage', 'shield', 'wind', 'burn', 'haunt', 'ice', 'holes', 'under', 'rest', 'jam', 'shine', 'drag', 'dragged', 'asleep', 'fetching',
  'level', 'seed', 'numb', 'tooth', 'encore', 'loading', 'aim', 'heard', 'again', 'returned', 'rotted', 'toomany', 'dizzy', 'paidback', 'ringing', 'broken', 'spores', 'back', 'kept', 'mate', 'reloaded', 'wish', 'hotburn', 'pops'];
/** A fish as it is in a tank: "number:species:weight:block:who", and more if it's shiny or was bought. */
const fishAt = (b, at) => { const shiny = i64(b, at + 45), bought = b[at + 53]; return [i32(b, at), b[at + 4], i32(b, at + 5), i32(b, at + 9), who(b, at + 13), ...(shiny || bought ? [shiny || ''] : []), ...(bought ? ['1'] : [])].join(':'); };
/** A fronkling, with its numbers under the names src/ranch.js uses. */
const Z_HEAD = ['id', 'body', 'kind', 'gen', 'parent', 'seed', 'like', 'hate', 'shiny'], Z_REST = ['energy', 'mood', 'full', 'bond', 'strain', 'temper', 'grew', 'hard', 'light', 'played', 'races', 'wins', 'fights', 'victories', 'points', 'fades', 'born', 'seen', 'pet', 'gone', 'letters', 'egg', 'sick', 'sickAt', 'tried', 'nap', 'warm', 'hungry', 'sad'];
const sixOf = n => Array.from({ length: 6 }, (_, i) => Math.floor(n / 3 ** i) % 3);
export function fronklingAt(b) {
  const z = {}; Z_HEAD.forEach((n, i) => { z[n] = i32(b, i * 4); }); for (const [n, at, m] of [['grade', 9, 6], ['stats', 15, 6], ['traits', 21, TRAITS.length]]) z[n] = Array.from({ length: m }, (_, i) => i32(b, (at + i) * 4)); Z_REST.forEach((n, i) => { z[n] = i32(b, (34 + i) * 4); });
  z.shiny = !!z.shiny; z.owner = who(b, 252); z.name = z.letters ? b.toString('latin1', 284, 284 + z.letters) : null; delete z.letters; const more = b.length >= 308 ? i32(b, 304) : 0; if (more & 255) z.little = more & 255; const cups = [8, 20].map(at => more >>> at & 4095).filter(Boolean).map(x => ({ place: x & 15, no: x >> 4 })); if (cups.length) z.cups = cups; if (b.length >= 312 && i32(b, 308)) z.charm = i32(b, 308); if (b.length >= 316 && i32(b, 312)) z.plan = sixOf(i32(b, 312) - 1); return z;
}
const goodsAt = (what, b, at) => (what === 0 ? fishAt(b, at) : what >= 3 ? `${i32(b, at)}:${i32(b, at + 4)}` : i32(b, at));
const looksAt = (b, at) => { const id = i32(b, at + 1); return b[at] ? { wild: true, body: Math.floor((b[at] - 1) / 5), kind: (b[at] - 1) % 5, seed: id } : { id }; };
/** A race that was run: the course, and heats of runners with their five times. */
export function raceAt(b) { const n = b[5], heats = Math.ceil(n / 6), out = { course: [...b.subarray(0, 5)], heats: [] }; for (let h = 0, at = 6; h < heats; h++) { const size = Math.max(4, Math.floor(n / heats) + (h < n % heats ? 1 : 0)); out.heats.push(Array.from({ length: size }, () => { const raw = Array.from({ length: 5 }, (_, i) => b.readUInt16LE(at + 5 + i * 2)), x = { ...looksAt(b, at), times: raw.map(t => t & 32767), fell: [0, 1, 2, 3, 4].filter(i => raw[i] >> 15) }; at += 15; return x; })); } return out; }
/** Fights: the two, their health, and turns of [move, move, damage to the first, damage to the second, who saw it coming]. */
export const boutsAt = (b, windy) => Array.from({ length: b.length / 46 }, (_, k) => { const at = k * 46; return { a: looksAt(b, at), b: looksAt(b, at + 5), H: [b.readUInt16LE(at + 10), b.readUInt16LE(at + 12)], winner: b[at + 14], turns: Array.from({ length: b[at + 15] }, (_, t) => { const o = at + 16 + t * 5; return [b[o] & 3, b[o] >> 2 & 3, b.readUInt16LE(o + 1), b.readUInt16LE(o + 3), b[o] >> 4 & 3, ...(windy ? [b[o] >> 6] : [])]; }) }; });
/** The championship: the ranking when it closed, who's in it, and what happened block by block. States: 1 closed, 2 on their way, 3 over, 4 too few came. */
function cupAt(b, pieces) {
  const v = i => i32(b, i * 4), course = n => Array.from({ length: 10 }, (_, i) => n >>> i * 2 & 3), n = v(6), rounds = (n - 1) | 1, c = { season: v(0), state: v(1), step: v(2), from: v(3), pot: big(b, 16), n, up: course(v(8)), down: course(v(9)), ranking: Array.from({ length: v(7) }, (_, i) => [who(b, 40 + i * 40), i64(b, 72 + i * 40)]), in: [], steps: [] };
  for (let i = 0; i < n; i++) { const p = pieces.get(64 + i), at = 40 + 16 * 40 + i * 32; c.in.push({ ...fronklingAt(p), did: [1, 2, 3, 4].map(k => i32(b, at + k * 4)), sum: i32(b, at + 20), won: i32(b, at + 24), place: i32(b, at + 28) }); }
  for (let s = 0; s < c.step; s++) { const p = pieces.get(s), race = s < 5 || (s >= 5 + rounds && s < 10 + rounds); c.steps.push({ time: i32(p, 0), ...(race ? { times: c.in.map((_, i) => [0, 1].map(j => { const t = p.readUInt16LE(4 + i * 4 + j * 2); return [t & 32767, !!(t >> 15)]; })) } : { bouts: boutsAt(p.subarray(4), s < 5 + rounds).map((f, i) => ({ ...f, a: p[4 + i * 46], b: p[9 + i * 46] })) }) }); }
  return c;
}
const trim = l => l.map(n => n || '').join(',').replace(/,+$/, '');
/** The letter of what's only kept for old times' sake: casts in the very first fishing game. The app itself never looks at it. */
export const KEPT = '!';
export const MON = ['m', 'hp', 'rage', 'guard', 'under', 'burn', 'haunt', 'ice', 'heat', 'toast', 'toastIn', 'pollen', 'sleep', 'grow', 'holes', 'jam', 'last', 'streak', 'wool', 'shine', 'rest'];
/** What the second half of the monsters brought along, behind both of them in the note. `stuck` is 1 more than the move. */
export const MORE = ['candles', 'tipsy', 'dizzy', 'aim', 'saved', 'stuck', 'sharp', 'links', 'beat', 'seed', 'numb', 'teeth', 'keep', 'used', 'clip'];

/**
 * What each note said the last time, so that only those that changed are read again. With ten thousand people playing, reading
 * all of them took seconds, and the page asks after every block. Nothing that comes out of a note may be changed in place.
 */
const known = new Map();
function noteOf(k, v) { let n = known.get(k); if (!n || n.v !== v) { n = { v, key: Buffer.from(k.slice(k.indexOf(':') + 1), 'hex'), b: Buffer.from(v, 'hex'), out: undefined }; known.set(k, n); } return n; }
/** The same for something worked out from one note alone. */
const once = (n, f) => (n.out === undefined ? (n.out = f(n.key, n.b)) : n.out);

/** A tank from before only the biggest of a kind was on display, the way the app will leave it once its owner does something with it: the fish that stay, and the kinds of the others. */
const neat = new Map();
function tidied(text) {
  let out = neat.get(text); if (out) return out; if (neat.size > 5000) neat.clear();
  const list = text.split(' ').filter(Boolean).map(t => [t, ...t.split(':')]), top = new Map(), plain = x => isCounted(Number(x[2])) && !x[6];
  for (const x of list) if (plain(x) && !(Number(top.get(x[2])?.[3]) >= Number(x[3]))) top.set(x[2], x);
  const more = list.filter(x => plain(x) && top.get(x[2]) !== x).map(x => Number(x[2])); out = [more.length ? list.filter(x => !plain(x) || top.get(x[2]) === x).map(x => x[0]).join(' ') : text, more]; neat.set(text, out); return out;
}

/** Everything the app keeps. `no` is the app's number. */
export function readGames(chain, no) {
  const g = { anglers: new Map(), tanks: new Map(), scores: new Map(), records: new Map(), hats: new Map(), seasons: new Map(), farms: new Map(), stores: new Map(), yields: new Map(), socks: new Map(), feeders: new Map(), graves: new Map(), fighters: new Map(), forum: new Map(), tips: new Map(), flags: new Map(), wall: new Map(), artists: new Map(), stalls: new Map(), tenders: new Map(), wardrobe: new Map(), worn: new Map(), icons: new Map(), faces: new Map(), deeds: new Map(), bought: new Map(), myths: new Map(),
    yards: new Map(), town: null, dayNo: 0, dayEnds: 0, veterans: new Map(), runs: new Map(), trip: null, prices: null, trips: new Map(), bags: new Map(), grown: false, fished: new Map(), fronklings: new Map(), nests: new Map(), races: new Map(), littles: new Map(), bouts: new Map(), ranch: null, cup: null, wishes: new Map(), cupPot: 0n, prizePot: 0n, fightPot: null, oven: [], pet: null, battle: null, fishDay: null, calendar: null, sky: null, farmDay: null, auction: null, fishPot: 0n, seasonPot: 0n, harvestPot: 0n, growPot: 0n, fishCount: 0, postCount: 0, stallCount: 0 };
  const start = `${no}:`, by = {}; let count = 0; for (const [k, v] of chain.appData) if (k.startsWith(start)) { const n = noteOf(k, v); count++; (by[String.fromCharCode(n.key[0])] ??= []).push(n); }
  if (known.size > count * 1.5 + 5000) for (const k of known.keys()) if (!chain.appData.has(k)) known.delete(k);
  const each = c => by[c] ?? [], all = c => each(c).map(n => [n.key, n.b]), one = c => all(c).find(([k]) => k.length === 1)?.[1] ?? null, number = k => i32(k, 1), person = k => who(k, 1);
  const p = one('P'); if (p) [g.fishPot, g.seasonPot, g.harvestPot, g.growPot] = [0, 8, 16, 24].map(at => big(p, at));
  // What things cost
  g.prices = bookOf(one('?'), all('?').filter(([k]) => k.length === 5).map(([k, b]) => [number(k), b]));
  // The Ranch
  if (p) { g.prizePot = big(p, 40); g.cupPot = big(p, 48); }
  const h = one('R'); if (h) { g.ranch = Object.fromEntries(['born', 'eggs', 'from', 'queue', 'race', 'raceAt', 'runners', 'heat', 'course', 'bout', 'boutAt', 'fighters', 'pair'].map((n, i) => [n, i32(h, i * 4)])); g.ranch.ahead = h.length >= 60 ? i32(h, 56) : 0; const l = (c, no, size) => { const b = all(c).find(([k]) => number(k) === no)?.[1]; return b ? Array.from({ length: b.length / size }, (_, i) => ({ id: i32(b, i * size), strength: i32(b, i * size + 4), ...(size > 8 && { plan: i32(b, i * size + 8) }) })) : []; }; g.ranch.inRace = l('A', g.ranch.race, 8); g.ranch.inArena = l('K', g.ranch.bout, 12); const c = one('C'); g.ranch.best = c ? Array.from({ length: i32(c, 0) }, (_, i) => [who(c, 4 + i * 40), i64(c, 36 + i * 40)]) : []; }
  // Fronk's trips: the one that's being packed or that he's on, all of them with their postcards, and what everybody packed and got
  const way = one('.'); if (way) { const v = i => i32(way, i * 4); g.trip = Object.fromEntries(['no', 'size', 'given', 'packers', 'began', 'left', 'card', 'seed', 'opens', 'took', 'rest0', 'rest1', 'until', 'good', 'last'].map((n, i) => [n, v(i)])); }
  for (const [k, b] of all('/')) g.trips.set(number(k), { no: number(k), left: i32(b, 0), place: i32(b, 4), size: i32(b, 8), packers: i32(b, 12), took: i32(b, 16), seed: i32(b, 20), hat: i32(b, 28), look: [...b.subarray(32, 38)].join('.'), pup: i32(b, 38), socks: !!b[42], called: b[43] ? b.toString('latin1', 44, 44 + b[43]) : null });
  for (const n of each('-')) g.bags.set(once(n, person), { trip: i32(n.b, 0), points: i32(n.b, 4), charms: Array.from({ length: 24 }, (_, i) => (n.b.length >= 12 + i * 4 ? i32(n.b, 8 + i * 4) : 0)) });
  for (const n of each('Z')) { const z = { ...once(n, (k, b) => fronklingAt(b)) }; if (g.trip?.rest1 > z.seen) z.rest = [g.trip.rest0, g.trip.rest1]; g.fronklings.set(z.id, z); }
  for (const n of each('N')) { const { b } = n; g.nests.set(once(n, person), { points: i32(b, 0) === (one('D') ? i32(one('D'), 24) : 0) + (h?.length >= 60 ? i32(h, 56) : 0) ? i32(b, 4) : 0, herd: [0, 1, 2].map(i => i32(b, 8 + i * 4)), eggs: Array.from({ length: i32(b, 20) }, (_, i) => ({ no: i32(b, 24 + i * 8), parent: i32(b, 28 + i * 8) })) }); }
  for (const [k, b] of all('T')) g.races.set(number(k), raceAt(b)); for (const [k, b] of all('J')) g.littles.set(number(k), raceAt(b)); for (const [k, b] of all('V').sort(([a], [b]) => number(a) - number(b))) { const no = number(k) >> 2; g.bouts.set(no, [...(g.bouts.get(no) ?? []), ...boutsAt(b)]); }
  const book = one('<'); if (book) g.cup = cupAt(book, new Map(all('>').map(([k, b]) => [number(k), b]))); for (const n of each('@')) g.wishes.set(once(n, person), { season: i32(n.b, 0), id: i32(n.b, 4), plan: sixOf(i32(n.b, 8) - 1) });
  for (const [, b] of all('Q')) { const x = b[0] === 1 ? { hatching: i32(b, 33) } : b[0] === 3 ? { little: i32(b, 33) } : { drill: i32(b, 33), stat: b[37], squares: Array.from({ length: 25 }, (_, i) => i).filter(i => i32(b, 47) >> i & 1) }; (g.ranch.jobs ??= []).push(x); }
  for (const [k, b] of all(KEPT)) g.veterans.set(person(k), i32(b, 0));
  // Fishing
  const d = one('D'); let dayNo = 0;
  if (d) {
    dayNo = g.dayNo = i32(d, 20); const best = one('B'); g.fishDay = { since: i32(d, 8), weather: i32(d, 12), hot: i32(d, 16), best: i32(d, 52) >= 0 && best ? [who(best, 0), i32(d, 52), i32(d, 56), i32(d, 60)] : null }; g.calendar = { season: i32(d, 24), days: i32(d, 28) }; g.fishCount = i32(d, 32); g.dayEnds = i64(d, 0);
    g.waiting_ = all('q').map(([, b]) => who(b, 0)); g.runs = new Map(all('=').filter(([k]) => k.length === 5).map(([, b]) => [who(b, 0), { spot: b[32], tile: b[33], wide: !!b[34], bait: b[35], left: i32(b, 36), of: i32(b, 40), last: i32(b, 44) }]));
  }
  g.grown = !!d && d.length >= 68 && !!i32(d, 64);
  for (const n of each('a')) { const [a, text, day, score, sum] = once(n, (k, b) => [person(k), [i32(b, 24), [0, i32(b, 72), 0, ...[1, 2, 3, 4, 5].map(i => i32(b, 72 + i * 4))], i32(b, 28), i32(b, 32), i32(b, 36), i32(b, 40), i32(b, 44), i64(b, 0), i32(b, 68), i32(b, 48), i32(b, 52), i64(b, 8)].join('|'), i32(b, 56), i64(b, 16), i64(b, 8) + (b.length >= 104 ? i64(b, 96) : 0)]); g.anglers.set(a, text); g.fished.set(a, sum); if (day === dayNo && score) g.scores.set(a, score); }
  const tanks = new Map(); for (const n of each('t')) { const [a, page, fish] = once(n, (k, b) => [person(k), k[33], Array.from({ length: b.readUInt16LE(0) }, (_, i) => fishAt(b, 2 + i * 54)).join(' ')]), l = tanks.get(a) ?? tanks.set(a, []).get(a); l[page] = fish; } for (const [a, l] of tanks) g.tanks.set(a, l.filter(Boolean).join(' '));
  for (const [k, b] of all('r')) g.records.set(String(number(k)), `${who(b, 0)}|${i32(b, 32)}|${i32(b, 36)}|${who(b, 40)}`);
  for (const [k, b] of all('W')) g.seasons.set(String(number(k)), Array.from({ length: Math.min(10, i32(b, 0)) }, (_, i) => `${who(b, 4 + i * 40)}:${i64(b, 36 + i * 40)}`).join(' '));
  // The farm and the kitchen
  const s = one('S'); if (s) { g.sky = { water: Array.from({ length: 25 }, (_, i) => i32(s, 56 + i * 4)), sol: String(big(s, 0)), ...(s.length >= 244 && { sols: Array.from({ length: 11 }, (_, i) => Number(big(s, 156 + i * 8)) / 1e9) }), tile: i32(s, 36), hard: !!i32(s, 40), ...(i32(s, 44) && { lode: true }) }; g.farmDay = { since: g.fishDay?.since ?? 0, craves: [[i32(s, 20), i32(s, 24)], [i32(s, 28), i32(s, 32)]] }; }
  for (const n of each('f')) {
    const [a, text, day, sum] = once(n, (k, b) => {
      const plots = Array.from({ length: 125 }, (_, i) => { const at = 72 + i * 4, v = at < b.length ? i32(b, at) : 0; return v ? ((v >> 24) - 1).toString(36) + (v & 0xffffff).toString(36) : ''; });
      return [person(k), [i64(b, 0), i64(b, 8), [32, 36, 40, 44].map(at => i32(b, at)).join(','), i32(b, 48), i64(b, 16), i32(b, 52), i32(b, 56), i32(b, 60), plots.join(',').replace(/,+$/, '')].join('|'), i32(b, 64), i64(b, 24)];
    });
    g.farms.set(a, text); if (day === dayNo && sum) g.yields.set(a, sum);
  }
  for (const x of each('c')) { const [a, text] = once(x, (k, b) => { const n = i => (i * 4 < b.length ? i32(b, i * 4) : 0), eight = at => trim(Array.from({ length: 8 }, (_, i) => n(at + i))); return [person(k), [eight(0), eight(8), eight(16), Array.from({ length: Math.max(0, b.length / 4 - 24) }, (_, i) => [i, n(24 + i)]).filter(x => x[1]).map(x => x.join(':')).join(',')].join('|')]; }); g.stores.set(a, text); }
  if (g.grown) for (const [a, text] of g.tanks) { const [kept, more] = tidied(text); if (more.length) { g.tanks.set(a, kept); const p = (g.stores.get(a) ?? '|||').split('|'), m = new Map(p[3].split(',').filter(Boolean).map(x => x.split(':').map(Number))); for (const k of more) m.set(k, (m.get(k) ?? 0) + 1); p[3] = [...m].sort((x, y) => x[0] - y[0]).map(x => x.join(':')).join(','); g.stores.set(a, p.join('|')); } }
  for (const n of each('(')) { const [a, y] = once(n, (k, b) => { const at = i => i32(b, i * 4); return [person(k), { grown: Array.from({ length: 8 }, (_, i) => at(i)), known: !!at(8), things: at(9), orderDay: at(10), orders: at(11), helpDay: at(12), helpedDay: at(13), helped: at(14), gave: at(15), gaveWeek: at(16), owed: b.length >= 72 ? at(17) : 0 }]; }); g.yards.set(a, y); }
  const hall = one(')'); if (hall) g.town = Object.fromEntries(['seed', 'week', 'crop', 'goal', 'given', 'stage', 'givers', 'lastGoal', 'lastGiven', 'reached', 'days', 'took', 'since', 'began', 'done'].map((n, i) => [n, i * 4 < hall.length ? i32(hall, i * 4) : 0]));
  g.oven = all('o').sort(([a], [b]) => number(a) - number(b)).map(([, b]) => (b[0] === 1 ? ['harvest', who(b, 1), [...b.subarray(33, 41)]] : ['cook', who(b, 1), i32(b, 33), b[37] === 255 ? null : b[37], [...b.subarray(38, 41)]]));
  // Fronk
  const pup = one('p'); if (pup) { const letters = i32(pup, 20); g.pet = { n: i32(pup, 0), born: i32(pup, 4), name: letters ? pup.toString('latin1', 96, 96 + letters) : null, by: letters ? who(pup, 64) : null, food: i32(pup, 8), last: none(pup, 32) ? null : who(pup, 32), meals: i32(pup, 12) }; for (const [k, b] of all('e')) if (i32(b, 0) === g.pet.n) g.feeders.set(person(k), i32(b, 4)); }
  for (const [k, b] of all('g')) { const n = number(k), letters = i32(b, 12); g.graves.set(String(n), JSON.stringify([letters ? b.toString('latin1', 16, 16 + letters) : n === 1 ? 'Fronk' : `Fronk the ${nth(n)}`, i32(b, 0), i32(b, 4), i32(b, 8), [0, 1, 2].filter(i => i32(b, 68 + i * 36)).map(i => [who(b, 36 + i * 36), i32(b, 68 + i * 36)])])); }
  // The battle
  const f = one('b'); if (f) {
    const mon = (at, more) => (i32(f, at + 84) ? Object.fromEntries(MON.map((n, i) => [n, i32(f, at + i * 4) + (n === 'm' ? NEW : 0)]).concat(MORE.map((n, i) => [n, 224 + 60 * more + 60 <= f.length ? i32(f, 224 + 60 * more + i * 4) : 0]))) : null), two = at => [i32(f, at), i32(f, at + 4)];
    g.battle = { turn: i32(f, 0), side: i32(f, 4), since: i32(f, 8), ko: two(16), trap: two(24), wind: two(32), bless: two(40), on: [mon(48, 0), mon(136, 1)], moves: all('v').sort(([a], [b]) => number(a) - number(b)).slice(0, i32(f, 12)).map(([, b]) => [who(b, 0), b[32]]) };
  }
  // Who's on the 25 tiles, and who's waiting behind them, the longest first. Before the pool there was always the same one on a tile.
  const field = one('+'); if (field && g.battle) g.battle.field = { board: [...field.subarray(0, 25)].map(m => m + NEW), pool: [...field.subarray(26, 26 + field[25])].map(m => m + NEW) };
  const fp = one('*'); if (fp && p) { const n = i32(fp, 0), held = all('*').filter(([k]) => k.length === 5 && number(k) < n).map(([, b]) => who(b, 0)); g.fightPot = { amount: p.length >= 72 ? big(p, 64) : 0n, tickets: n, of: held.reduce((m, a) => m.set(a, (m.get(a) ?? 0) + 1), new Map()), since: i32(fp, 4), last: i32(fp, 52) ? { by: who(fp, 8), amount: big(fp, 40), of: i32(fp, 48), h: i32(fp, 52) } : null }; }
  for (const n of each('n')) { const { b } = n; if (i32(b, 0)) g.fighters.set(once(n, person), `${i32(b, 0)}|${i32(b, 4)}`); }
  // The forum and the wall
  const t = one('&'); if (t) g.postCount = i32(t, 0);
  for (const [k, b] of all('#').sort(([a], [b]) => number(a) - number(b))) { const id = String(number(k)); g.forum.set(id, JSON.stringify([i32(b, 36), who(b, 0), i32(b, 32), b.toString('utf8', 56)])); if (big(b, 40)) g.tips.set(id, big(b, 40)); }
  for (const [k, b] of all('X')) for (let i = 0; i < b.length; i += 32) g.flags.set(`${number(k)}:${who(b, i)}`, 1);
  for (const [k, b] of all('I')) g.artists.set(who(b, 0), number(k) - 1);
  for (const [k, b] of all('%')) for (let i = 0; i < 100; i++) if (b[i * 10]) g.wall.set(String(Math.floor(k[1] / 10) * 1000 + Math.floor(i / 10) * 100 + k[1] % 10 * 10 + i % 10), `${b[i * 10] - 1}|${i32(b, i * 10 + 1) - 1}|${b[i * 10 + 5]}|${i32(b, i * 10 + 6)}`);
  // The market and the hats
  const m = one('$'); if (m) g.stallCount = i32(m, 0);
  for (const [k, b] of all('M').sort(([a], [b]) => number(a) - number(b))) g.stalls.set(String(number(k)), [b[12], goodsAt(b[12], b, 45), big(b, 0), who(b, 13), i32(b, 8)].join('|'));
  for (const [k, b] of all('O')) for (let i = 0; i < b.length; i += 44) g.tenders.set(`${number(k)}:${who(b, i)}`, `${big(b, i + 32)}|${i32(b, i + 40) & 0xffffff}${b[i + 43] ? `|${b[i + 43]}` : ''}`);
  for (const [k, b] of all('H')) g.wardrobe.set(String(number(k)), [[...b.subarray(20, 26)].join('.'), none(b, 26) ? '' : who(b, 26), big(b, 0), i32(b, 16), big(b, 8)].join('|'));
  const u = one('u'); if (u && i32(u, 16)) g.auction = { no: i32(u, 16), look: [...u.subarray(20, 26)].join('.'), ends: i64(u, 0), bid: big(u, 8), by: big(u, 8) ? who(u, 26) : null };
  for (const n of each('w')) { const { b } = n, a = once(n, person), set = (map, v) => { if (v) map.set(a, v); }; set(g.bought, i64(b, 0)); if (i32(b, 8) || i32(b, 12) || chain.signs?.get(a)) g.deeds.set(a, [i32(b, 8), i32(b, 12), chain.signs?.get(a) ?? 0].join('|')); if (i32(b, 16)) g.icons.set(a, String(i32(b, 16) - 1)); set(g.worn, i32(b, 20)); set(g.socks, i32(b, 24)); set(g.hats, i32(b, 28)); if (b.length > 40) set(g.myths, i32(b, 40)); if (b.length > 44) set(g.faces, i32(b, 44)); }
  for (const z of g.fronklings.values()) if (z.body > 4 && z.owner) g.myths.set(z.owner, (g.myths.get(z.owner) ?? 0) | 1 << (z.body - 5));
  for (const [a, n] of chain.signs ?? []) if (!g.deeds.has(a)) g.deeds.set(a, `0|0|${n}`);
  return g;
}
export const nth = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');

/** What happened, out of what the app said in one block: the same events the pages always knew. `logs` are as the ledger keeps them. */
export function eventsOf(logs, about = {}) {
  const out = [];
  for (const text of logs) {
    const b = Buffer.from(text, 'hex'); let at = 0;
    const u8 = () => b[at++], n32 = () => i32(b, (at += 4) - 4), n64 = () => i64(b, (at += 8) - 8), b64 = () => String(big(b, (at += 8) - 8)), a = () => who(b, (at += 32) - 32), bytes = n => b.subarray(at, (at += n)), goods = what => { const x = String(goodsAt(what, b, at)); at += what === 0 ? 54 : what >= 3 ? 8 : 4; return x; };
    while (at < b.length) {
      const type = u8(); let e = null;
      if (type === 1) { const address = a(), spot = u8(), tile = u8(), wide = !!u8(), bait = u8(), won = u8(), boon = u8(), f = u8(), species = u8(), weight = n32(), points = n32(), junk = u8(), no = n32(); e = { type: 'fish', address, spot, tile, wide, won, ...(boon && { boon }), ...(f & 1 && { near: true }), ...(junk !== 255 && { junk }), ...(species !== 255 && { species, weight, points, ...(f & 2 && { lunker: true }), ...(f & 4 && { first: true }), ...(f & 8 && { record: true }), ...(f & 16 && { shiny: about.round ?? true }), ...(f & 64 && { trophy: no }) }), bait }; if (f & 32) out.push({ type: 'hat', address }); }
      else if (type === 2) e = { type: 'fishpot', address: a(), amount: b64(), species: u8(), weight: n32() };
      else if (type === 3) { e = { type: 'fishpot', address: a(), amount: b64(), points: n64(), of: n64() }; if (e.of >= 2 ** 40) e = { ...e, type: 'fightpot', of: e.of - 2 ** 40 }; } // the battle's pot is told the same way, with a mark
      else if (type === 4) e = { type: 'seasonpot', address: a(), amount: b64(), place: u8(), points: n64(), no: n32() };
      else if (type === 5) { e = { type: 'release', address: a(), species: u8(), weight: n32() }; const shiny = n64(); if (shiny) e.shiny = String(shiny); }
      else if (type === 6) e = { type: 'season', no: n32(), best: Array.from({ length: u8() }, () => [a(), n64()]) };
      else if (type === 10) { const address = a(), got = [...bytes(8)], xp = n32(), level = u8(); e = { type: 'harvest', address, got, count: got.reduce((x, y) => x + y, 0), xp, ...(level && { level }) }; }
      else if (type === 11) { const address = a(), field = u8(), what = u8(); e = { type: 'compost', address, field, ...(what >= 100 ? { species: what - 100 } : { crop: what }) }; }
      else if (type === 12) e = { type: 'golden', address: a(), crop: u8() };
      else if (type === 13) { const address = a(), fills = u8(), f = u8(), bless = u8(), species = u8(), crops = [...bytes(3)]; e = { type: 'meal', address, fills, ...(f & 1 && { burnt: true }), ...(f & 2 && { craved: true }), ...(species !== 255 && { species }), crops, ...(!(f & 4) && { late: true }), ...(f & 8 && { rolled: true }), ...(bless && { blessed: bless - 1 }) }; }
      else if (type === 14) e = { type: 'harvestpot', address: a(), amount: b64(), points: n64(), of: n64() };
      else if (type === 15) e = { type: 'growpot', address: a(), amount: b64(), place: u8(), points: n64(), no: n32() };
      else if (type === 20) e = { type: 'socks', address: a(), no: n32() };
      else if (type === 21) { const n = n32(), age = n32(), letters = u8(), name = bytes(20); e = { type: 'died', n, name: letters ? name.toString('latin1', 0, letters) : n === 1 ? 'Fronk' : `Fronk the ${nth(n)}`, age }; }
      else if (type === 30) {
        const turn = n32(), address = u8() ? a() : null, from = n32(), side = u8(), monster = u8() + NEW, foe = u8() + NEW, move = u8(), copied = b.readInt8(at++), tile = u8(), lit = n32(), f = u8(), [damage, back, healed, burned, toasted] = Array.from({ length: 5 }, n32), fell = u8(), notes = [...bytes(u8())].map(i => NOTES[i]), down = [1 - side, side].filter(s => fell >> s & 1);
        e = { type: 'move', turn, ...(address && { address }), from, side, monster, foe, move, ...(copied >= 0 && { copied }), tile, tiles: Array.from({ length: 25 }, (_, i) => i).filter(i => lit >> i & 1), lit: !!(f & 1), near: !!(f & 2), hit: !!(f & 4), damage, back, healed, burned, toasted, ...(f & 8 && { lode: true }), notes, fainted: down.map(s => (s === side ? monster : foe)), down };
      } else if (type === 31) { const side = u8(), tile = u8(); e = { type: 'draw', side, monster: tile + NEW, tile, trapped: !!u8() }; }
      else if (type === 33) { const side = u8(), tile = u8(), monster = u8() + NEW, next = u8() + NEW; e = { type: 'draw', side, monster, tile, next, trapped: !!u8() }; }
      else if (type === 32) { const address = a(), what = u8(); e = { type: 'drop', address, ...(what >= 100 ? { seed: what - 100 } : { bait: what ? what + 2 : 1 }) }; }
      else if (type === 40) { const address = a(), listing = n32(), price = b64(), what = u8(); e = { type: 'forsale', address, listing, what, item: goods(what), price }; }
      else if (type === 41) { const address = a(), by = a(), price = b64(), offered = u8(), what = u8(); e = { type: 'sold', address, by, what, item: goods(what), price, amount: String(BigInt(price) - BigInt(price) * BigInt(offered >> 1 || 5) / 100n), ...(offered & 1 && { offered: true }), ...(offered >> 1 && { cut: offered >> 1 }) }; }
      else if (type === 42) { const address = a(), by = a(), listing = n32(), amount = b64(), what = u8(); e = { type: 'offer', address, by, listing, what, item: goods(what), amount }; }
      else if (type === 43) { const address = a(), listing = n32(), why = ['', 'gone', 'topped', 'old'][u8()]; e = { type: 'offerback', address, listing, why, amount: b64() }; }
      else if (type === 44) e = { type: 'outbid', address: a(), by: a(), no: n32(), amount: b64(), bid: b64() };
      else if (type === 45) { const no = n32(), look = [...bytes(6)].join('.'), amount = b64(), by = a(); e = { type: 'hat sold', no, look, ...(amount !== '0' && { address: by, amount }) }; }
      else if (type === 60) e = { type: 'egg', address: a() };
      else if (type === 61) { e = { type: 'hatched', address: a(), id: n32(), body: u8(), kind: u8() }; if (u8()) e.shiny = true; e.gen = n32(); const parent = n32(); if (parent) e.parent = parent; }
      else if (type === 62) { e = { type: 'drill', address: a(), id: n32(), stat: u8() }; const f = u8(); if (f & 1) e.hard = true; if (f & 2) e.lucky = true; e.gain = u8(); }
      else if (type === 63) e = { type: 'raced', address: a(), id: n32(), race: n32(), heat: u8(), place: u8(), of: u8(), amount: b64(), points: u8() };
      else if (type === 64) e = { type: 'fought', address: a(), id: n32(), bout: n32(), won: !!u8(), foe: n32(), amount: b64(), points: u8() };
      else if (type === 65) e = { type: 'goodbye', address: a(), id: n32(), egg: n32(), days: u8() };
      else if (type === 66) e = { type: 'cup', address: a(), amount: b64(), place: u8(), points: n64(), no: n32() };
      else if (type === 67) e = { type: 'glows', address: a(), id: n32() };
      else if (type === 68) e = { type: 'grown', address: a(), id: n32(), temper: u8(), stat: u8() };
      else if (type === 69) e = { type: 'ill', address: a(), id: n32(), ill: u8() };
      else if (type === 70) e = { type: 'medicine', address: a(), id: n32(), ill: u8(), how: u8() };
      else if (type === 71) e = { type: 'littlerun', address: a(), id: n32(), race: n32(), place: u8(), of: u8() };
      else if (type === 72) e = { type: 'crowned', address: a(), id: n32(), place: u8(), no: n32() };
      else if (type === 73) e = { type: 'trip left', no: n32(), packers: n32(), size: n32() };
      else if (type === 74) e = { type: 'postcard', no: n32(), place: u8() };
      else if (type === 75) e = { type: 'trip over', no: n32() };
      else if (type === 76) e = { type: 'combined', address: a(), charm: u8() };
      else if (type === 77) e = { type: 'champion', address: a(), id: n32(), amount: b64(), place: u8(), points: u8(), no: n32() };
      else if (type === 80) e = { type: 'price', key: u8(), was: n32(), will: n32() };
      else if (type === 81) e = { type: 'price stays', key: u8(), was: n32() };
      else break; // a newer app says things this version hasn't heard of, and nobody knows how long they are. The rest of this line is left out, and everything else goes on
      out.push(e);
    }
  }
  return out;
}

/** Tiles in the app's own order for each turn, monster (0 to 24, or 99 for ice) and move. */
export function scattered(turn, monster, move) {
  const keys = []; for (let i = 0; i < 25; i += 4) { const x = Buffer.alloc(16); [turn, monster, move, i / 4].forEach((n, j) => x.writeInt32LE(n, j * 4)); const h = sha256(x); for (let j = 0; j < 4 && i + j < 25; j++) keys.push([h.readBigUInt64LE(j * 8), i + j + 1]); }
  return keys.sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1]);
}

const RANGE = Array.from({ length: 25 }, (_, i) => i);
/** The two rows that are frozen this turn, and what a move lights up: like battle.js, with the app's own order of tiles. */
export const frozen = b => { if (!b.on[b.side]?.ice) return []; const rows = scattered(b.turn, 99, 0).filter(t => t <= 5).slice(0, 2); return RANGE.filter(t => rows.includes(Math.floor(t / 5) + 1)); };
export const tilesOf = (b, move) => boardTiles(b, move, (turn, monster, m) => scattered(turn, monster - NEW, m), frozen(b));

// ---------------------------------------------------------------- what to send the app for each thing people can do
const n32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(Number(n)); return b; }, n64 = n => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; }, key = b58decode, mask = m => Buffer.from(m || '0'.repeat(32), 'hex').reverse();
const list = l => l.flatMap(([code, n]) => [code, n & 255, n >> 8]), listAt = (b, at) => { if ((b.length - at) % 3) throw new Error('unclear'); return Array.from({ length: (b.length - at) / 3 }, (_, i) => [b[at + i * 3], b.readUInt16LE(at + 1 + i * 3)]); };
const SENDS = {
  cast: o => [1, o.spot, o.tile, o.wide ? 1 : 0, o.bait], casts: o => [6, o.spot, o.tile, o.wide ? 1 : 0, o.bait, o.times & 255, o.times >> 8], nocast: () => [7], rod: o => [2, o.level], bait: o => [3, o.bait === 1 ? 0 : o.bait - 2, o.count], givefish: o => [4, n32(o.fish), key(o.to)], release: o => [5, n32(o.fish)],
  move: o => [10, n32(o.turn), o.monster - NEW, o.move], farm: o => [11, o.crop, mask(o.mask)], compost: o => [12, o.field, o.crop, n32(o.fish)], rent: o => [13, o.field], cook: o => [14, n32(o.pet), o.fish, n32(o.trophy), o.first, o.second, o.third],
  heap: o => [15, o.field, ...list(o.list)], order: o => [16, o.order], help: o => [17, key(o.to)], putup: o => [18, o.thing], gift: o => [19, ...list(o.list)],
  feed: o => [20, n32(o.pet)], christen: o => [21, n32(o.pet), Buffer.from(o.name)], sell: o => [30, o.what, n32(o.item), n64(o.price), ...(o.what === 4 ? [n32(o.many)] : [])], unsell: o => [31, n32(o.listing)], buy: o => [32, n32(o.listing), ...(o.many > 1 ? [n32(o.many)] : [])], offer: o => [33, n32(o.listing)], unoffer: o => [34, n32(o.listing)], accept: o => [35, n32(o.listing), n64(o.price), key(o.to)],
  bid: o => [36, n32(o.auction)], wear: o => [37, n32(o.hat)], post: o => [40, n32(o.parent), Buffer.from(o.text)], tip: o => [41, n32(o.post)], flag: o => [42, n32(o.post), o.on ? 1 : 0], paint: o => [43, ...o.pixels.map(([p, c]) => Buffer.from([p & 255, p >> 8, c]))], icon: o => [44, o.icon, ...(o.proof ? [n32(o.proof)] : [])], face: o => (o.no ? [45, n32(o.no)] : [45]),
  egg: () => [50], hatch: o => [51, n32(o.egg)], nourish: o => [52, n32(o.id), o.food, n32(o.trophy)], cuddle: o => [53, n32(o.id)], drill: o => [54, n32(o.id), o.stat, o.hard ? 1 : 0], callit: o => [55, n32(o.id), Buffer.from(o.name)], race: o => [56, n32(o.id)], fight: o => [57, n32(o.id), ...o.plan], goodbye: o => [58, n32(o.id)], bed: o => [59, n32(o.id), o.on ? 1 : 0], warmmeal: o => [60, n32(o.id), o.fish, o.first, o.second, o.third], medicine: o => [61, n32(o.id), o.fish, o.third], setfree: o => [62, n32(o.egg)], little: o => [63, n32(o.id)],
  pack: o => [64, ...list(o.list)], charm: o => [65, n32(o.id), o.charm], combine: o => [66, o.charm], champion: o => [67, n32(o.id), ...o.plan],
};
export const GAME_KINDS = Object.keys(SENDS), NOW_KINDS = ['cast', 'casts', 'move'];
/** An action as the pages know it, as the bytes the app wants. */
export const dataFor = op => Buffer.concat(SENDS[op.kind](op).map(x => (typeof x === 'number' ? Buffer.from([x]) : x))).toString('hex');
/** And back: what the bytes somebody sent stand for, or null if nothing the pages know. */
export function opFrom(data, amount) {
  const b = Buffer.from(data, 'hex'), n = at => b.readInt32LE(at), to = at => who(b, at);
  try {
    switch (b[0]) {
      case 1: return { kind: 'cast', spot: b[1], tile: b[2], wide: !!b[3], bait: b[4] }; case 2: return { kind: 'rod', level: b[1] }; case 3: return { kind: 'bait', bait: b[1] ? b[1] + 2 : 1, count: b[2] }; case 4: return { kind: 'givefish', fish: n(1), to: to(5) }; case 5: return { kind: 'release', fish: n(1) }; case 6: return { kind: 'casts', spot: b[1], tile: b[2], wide: !!b[3], bait: b[4], times: b.readUInt16LE(5) }; case 7: return { kind: 'nocast' };
      case 10: return { kind: 'move', turn: n(1), monster: b[5] + NEW, move: b[6] }; case 11: return { kind: 'farm', crop: b[1], mask: Buffer.from(b.subarray(2, 18)).reverse().toString('hex') }; case 12: return { kind: 'compost', field: b[1], crop: b[2], fish: n(3) }; case 13: return { kind: 'rent', field: b[1] };
      case 14: return { kind: 'cook', pet: n(1), fish: b[5], trophy: n(6), first: b[10], second: b[11], third: b[12] };
      case 15: return { kind: 'heap', field: b[1], list: listAt(b, 2) }; case 16: return { kind: 'order', order: b[1] }; case 17: return b.length === 33 ? { kind: 'help', to: to(1) } : null; case 18: return { kind: 'putup', thing: b[1] }; case 19: return { kind: 'gift', list: listAt(b, 1) };
      case 20: return { kind: 'feed', pet: n(1) }; case 21: return { kind: 'christen', pet: n(1), name: b.toString('latin1', 5) };
      case 30: return { kind: 'sell', what: b[1], item: n(2), price: i64(b, 6), ...(b[1] === 4 && { many: n(14) }) }; case 31: return { kind: 'unsell', listing: n(1) }; case 32: return { kind: 'buy', listing: n(1), ...(b.length > 5 && { many: n(5) }) }; case 33: return { kind: 'offer', listing: n(1) }; case 34: return { kind: 'unoffer', listing: n(1) }; case 35: return { kind: 'accept', listing: n(1), price: i64(b, 5), to: to(13) };
      case 36: return { kind: 'bid', auction: n(1) }; case 37: return { kind: 'wear', hat: n(1) }; case 40: return { kind: 'post', parent: n(1), text: b.toString('utf8', 5) }; case 41: return { kind: 'tip', post: n(1) }; case 42: return { kind: 'flag', post: n(1), on: !!b[5] };
      case 43: return { kind: 'paint', pixels: Array.from({ length: (b.length - 1) / 3 }, (_, i) => [b.readUInt16LE(1 + i * 3), b[3 + i * 3]]) }; case 44: return { kind: 'icon', icon: b[1], ...(b.length === 6 && { proof: n(2) }) }; case 45: return b.length === 1 || b.length === 5 ? { kind: 'face', no: b.length === 5 ? n(1) : 0 } : null;
      case 50: return { kind: 'egg' }; case 51: return { kind: 'hatch', egg: n(1) }; case 52: return { kind: 'nourish', id: n(1), food: b[5], trophy: n(6) }; case 53: return { kind: 'cuddle', id: n(1) }; case 54: return { kind: 'drill', id: n(1), stat: b[5], hard: !!b[6] }; case 55: return { kind: 'callit', id: n(1), name: b.toString('latin1', 5) }; case 56: return { kind: 'race', id: n(1) }; case 57: return { kind: 'fight', id: n(1), plan: [...b.subarray(5, 11)] }; case 58: return { kind: 'goodbye', id: n(1) }; case 59: return { kind: 'bed', id: n(1), on: !!b[5] }; case 60: return { kind: 'warmmeal', id: n(1), fish: b[5], first: b[6], second: b[7], third: b[8] }; case 61: return { kind: 'medicine', id: n(1), fish: b[5], third: b[6] };
      case 62: return { kind: 'setfree', egg: n(1) }; case 63: return { kind: 'little', id: n(1) }; case 64: return { kind: 'pack', list: listAt(b, 1) }; case 65: return { kind: 'charm', id: n(1), charm: b[5] }; case 66: return b.length === 2 ? { kind: 'combine', charm: b[1] } : null; case 67: return b.length === 11 ? { kind: 'champion', id: n(1), plan: [...b.subarray(5, 11)] } : null;
      default: return null;
    }
  } catch { return null; }
}
