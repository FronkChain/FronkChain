// The day the games moved out of the chain and into an app. Up to then they were part of every node's own rules. From appsFrom onwards
// they are Fronkonomy, app number 1, by the same rules as anybody's app. This writes down everything they kept the way the app keeps it:
// every fish, field, hat and post. src/fronkonomy.js reads it back, and test/fronk.test.js holds the two next to each other.
import fs from 'node:fs';
import { appAddress, codeHash, holdFor, keepApp } from './apps.js';
import { NEW } from './battle.js';
import { b58decode } from './crypto.js';
import { bestFirst, held, readOffer } from './farm.js';
import { leaders, nextMidnight, tankOf } from './fishing.js';
import { KEPT, MON, nth } from './fronkonomy.js';
const byKey = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

const WEEK = 7754, SOCK_MEALS = 10, NOBODY = '1'.repeat(32), MOST_FLAGS = 30;
/** A note being written: numbers go in one after the other. */
class Note {
  constructor() { this.parts = []; }
  i32(...l) { for (const n of l) { const b = Buffer.alloc(4); b.writeInt32LE(Number(n)); this.parts.push(b); } return this; }
  i64(...l) { for (const n of l) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); this.parts.push(b); } return this; }
  u8(...l) { this.parts.push(Buffer.from(l.map(Number))); return this; }
  who(...l) { for (const a of l) this.parts.push(Buffer.from(b58decode(a ?? NOBODY))); return this; }
  text(t, size) { const b = Buffer.from(t ?? '', size ? 'latin1' : 'utf8'); this.parts.push(size ? Buffer.concat([b, Buffer.alloc(size - b.length)]) : b); return this; }
  get hex() { return Buffer.concat(this.parts).toString('hex'); }
}
const note = () => new Note(), num = n => note().i32(n).parts[0], fish = (n, f) => n.i32(f.id).u8(f.species).i32(f.weight, f.block).who(f.by).i64(f.shiny ?? 0).u8(f.bought ? 1 : 0);
/** Page after page of people and their points, as the app draws lots. */
function lots(keep, letter, list) {
  for (let p = 0; p * 25 < list.length; p++) { const n = note(), page = list.slice(p * 25, p * 25 + 25); for (const [a, points] of page) n.who(a).i64(points); n.parts.push(Buffer.alloc((25 - page.length) * 40)); keep(letter, Buffer.concat([Buffer.from([1]), num(p)]), n); }
  const pages = Math.ceil(list.length / 25); for (let q = 0; q * 125 < pages; q++) { const n = note(); for (let i = 0; i < 125; i++) n.i64(list.slice((q * 125 + i) * 25, (q * 125 + i + 1) * 25).reduce((x, y) => x + Number(y[1]), 0)); keep(letter, Buffer.concat([Buffer.from([2]), num(q)]), n); }
}
const top = (keep, letter, list) => { if (!list.length) return; const n = note().i32(list.length); for (const [a, points] of list) n.who(a).i64(points); n.parts.push(Buffer.alloc((10 - list.length) * 40)); keep(letter, null, n); };

/** Everything the chain's own games keep, as the app's notes. Changes nothing. */
export function notesOf(chain) {
  const notes = new Map(), h = chain.height + 1, now = chain.calendar.season, keep = (letter, about, n) => { const v = n.hex; if (v.length > 2048) throw new Error(`a note of ${letter} is too long`); notes.set(Buffer.concat([Buffer.from(letter), about ?? Buffer.alloc(0)]).toString('hex'), v); }, person = a => Buffer.from(b58decode(a));
  const offers = [...chain.tenders].map(readOffer), stalls = [...chain.stalls].map(([no, v]) => { const [what, goods, price, seller, block] = v.split('|'); return { no: Number(no), what: Number(what), goods, price, seller, block }; });
  const trust = BigInt(chain.auction?.bid ?? 0) + offers.reduce((n, o) => n + held(o), 0n);
  keep('P', null, note().i64(chain.fishPot, chain.seasonPot, chain.harvestPot, chain.growPot, trust, 0, 0, 0));
  // People, and the little things about them
  const everybody = new Set(['bought', 'deeds', 'icons', 'worn', 'socks', 'hats', 'artists'].flatMap(k => [...chain[k].keys()]).concat(stalls.map(s => s.seller)));
  for (const a of [...everybody].sort()) {
    const [posts, pixels] = (chain.deeds.get(a) ?? '0|0|0').split('|').map(Number), l = [chain.bought.get(a) ?? 0, posts, pixels, chain.icons.has(a) ? Number(chain.icons.get(a)) + 1 : 0, chain.worn.get(a) ?? 0, chain.socks.get(a) ?? 0, chain.hats.get(a) ?? 0, stalls.filter(s => s.seller === a).length, chain.artists.has(a) ? chain.artists.get(a) + 1 : 0];
    if (l.some(Number)) keep('w', person(a), note().i64(l[0]).i32(...l.slice(1)));
  }
  for (const [a, casts] of byKey(chain.veterans)) keep(KEPT, person(a), note().i32(casts));
  // Fishing. Today is the app's first day.
  const best = chain.fishDay.best, scorers = byKey(chain.scores), order = new Map(scorers.map(([a], i) => [a, i]));
  keep('D', null, note().i64(nextMidnight(chain.last.time)).i32(chain.fishDay.since, chain.fishDay.weather, chain.fishDay.hot, 1, now, chain.calendar.days, chain.fishCount, Math.max(0, ...chain.hats.values()), scorers.length, 0, 0, ...(best ? best.slice(1) : [-1, 0, 0])).i32(0, 0));
  if (best) keep('B', null, note().who(best[0]));
  for (const [a, v] of byKey(chain.anglers)) {
    const [rod, bait_, ...rest] = v.split('|'), [casts, catches, junk, top_, weight, seen, last, since, season, points] = rest.map(Number), bait = bait_.split(',').map(Number), today = chain.scores.get(a) ?? 0;
    keep('a', person(a), note().i64(seen, points, today).i32(rod, casts, catches, junk, top_, weight, since, season, today ? 1 : 0, order.get(a) ?? 0, 0, last, bait[1], ...[3, 4, 5, 6, 7].map(i => bait[i])));
  }
  lots(keep, 's', scorers); top(keep, 'L', leaders(chain, h, 10));
  for (const a of [...chain.tanks.keys()].sort()) { const l = tankOf(chain, a); for (let i = 0; i * 18 < l.length; i++) { const page = l.slice(i * 18, i * 18 + 18), n = note(); n.u8(page.length, 0); for (const f of page) fish(n, f); keep('t', Buffer.concat([person(a), Buffer.from([i])]), n); } }
  for (const [kind, v] of byKey(chain.records)) { const [by, weight, block, first] = v.split('|'); keep('r', num(kind), note().who(by).i32(weight, block).who(first)); }
  for (const [no, v] of byKey(chain.seasons)) { const l = v.split(' ').filter(Boolean).map(x => x.split(':')), n = note().i32(l.length); for (const [a, points] of l) n.who(a).i64(points); keep('W', num(no), n); }
  // The farm and the kitchen
  const { sky, farmDay } = chain, growers = byKey(chain.yields), [one, two] = farmDay.craves, place = new Map(growers.map(([a], i) => [a, i]));
  keep('S', null, note().i64(sky.sol).i32(growers.length, chain.oven.length, 0, one[0], one[1], two[0], two[1], sky.tile ?? 0, sky.hard ? 1 : 0, sky.lode ? 1 : 0, 0, 0, ...sky.water));
  const best_ = [];
  for (const [a, v] of byKey(chain.farms)) {
    const [xp, cook, until, season, points, harvested, golden, meals, plots] = v.split('|'), today = chain.yields.get(a) ?? 0, p = plots ? plots.split(',') : [], n = note().i64(xp, cook, points, today).i32(...until.split(','), season, harvested, golden, meals, today ? 1 : 0, place.get(a) ?? 0);
    const fields = Math.ceil(p.length / 25); for (let i = 0; i < fields * 25; i++) n.i32(p[i] ? (parseInt(p[i][0], 36) + 1) * 2 ** 24 + parseInt(p[i].slice(1), 36) : 0); keep('f', person(a), n); if (Number(season) === now && Number(points)) best_.push([a, Number(points)]);
  }
  lots(keep, 'y', growers); top(keep, 'G', best_.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 10));
  for (const [a, v] of byKey(chain.stores)) { const [crops, golden, seeds, pan] = v.split('|'), l = [crops, golden, seeds].flatMap(t => { const x = t.split(','); return Array.from({ length: 8 }, (_, i) => Number(x[i] || 0)); }); if (pan) for (const x of pan.split(',')) { const [k, n] = x.split(':').map(Number); while (l.length <= 24 + k) l.push(0); l[24 + k] = n; } while (l.length && !l.at(-1)) l.pop(); if (l.length) keep('c', person(a), note().i32(...l)); }
  chain.oven.forEach(([what, a, x, dish, crops], i) => keep('o', num(i), what === 'harvest' ? note().u8(1).who(a).u8(...x) : note().u8(2).who(a).i32(x).u8(dish ?? 255, ...crops)));
  // Fronk
  const { pet } = chain, friends = byKey(chain.feeders).sort((x, y) => y[1] - x[1]), fans = friends.filter(([a, n]) => n >= SOCK_MEALS && !chain.socks.has(a)), three = Array.from({ length: 3 }, (_, i) => friends[i] ?? [NOBODY, 0]);
  { const n = note().i32(pet.n, pet.born, pet.food, pet.meals, chain.height, pet.name ? pet.name.length : 0, fans.length, Math.max(1, ...chain.socks.values())).who(pet.last, pet.by).text(pet.name, 20); for (const [a, k] of three) n.who(a).i32(k); keep('p', null, n); }
  for (const [a, n] of friends) keep('e', person(a), note().i32(pet.n, n)); fans.forEach(([a], i) => keep('m', num(i), note().who(a)));
  for (const [no, v] of byKey(chain.graves)) { const [name, born, died, meals, best3] = JSON.parse(v), own = name === (Number(no) === 1 ? 'Fronk' : `Fronk the ${nth(Number(no))}`) ? '' : name, n = note().i32(born, died, meals, own.length).text(own, 20); for (let i = 0; i < 3; i++) n.who(best3[i]?.[0]).i32(best3[i]?.[1] ?? 0); keep('g', num(no), n); }
  // The battle
  const { battle } = chain, mon = m => note().i32(...(m ? MON.map(k => (k === 'm' ? m.m - NEW : m[k] ?? 0)) : MON.map(() => 0)), m ? 1 : 0).parts;
  { const n = note().i32(battle.turn, battle.side, battle.since, battle.moves.length, ...battle.ko, ...battle.trap, ...battle.wind, ...(battle.bless ?? [0, 0])); n.parts.push(...mon(battle.on[0]), ...mon(battle.on[1])); keep('b', null, n); }
  battle.moves.forEach(([a, move], i) => keep('v', num(i), note().who(a).u8(move)));
  const picked = new Set(battle.moves.map(([a]) => a)); for (const a of new Set([...chain.fighters.keys(), ...picked])) { const [moves, kos] = (chain.fighters.get(a) ?? '0|0').split('|'); keep('n', person(a), note().i32(moves, kos, picked.has(a) ? battle.turn : 0, 0)); }
  // The forum and the wall
  const posts = [...chain.forum].map(([no, v]) => [Number(no), JSON.parse(v)]).sort((a, b) => a[0] - b[0]);
  keep('&', null, note().i32(chain.postCount, posts[0]?.[0] ?? (chain.postCount ? chain.postCount + 1 : 0), 0, posts.length, chain.artists.size ? Math.max(...chain.artists.values()) + 1 : 0, 0));
  for (const [no, [topic, by, block, text]] of posts) { const under = topic ? [] : posts.filter(([, p]) => p[0] === no); keep('#', num(no), note().who(by).i32(block, topic).i64(chain.tips.get(String(no)) ?? 0).i32(Math.max(block, ...under.map(([, p]) => p[2])), under.length).text(text)); }
  { const flags = new Map(); for (const k of chain.flags.keys()) { const [no, a] = k.split(':'); if (chain.forum.has(no)) (flags.get(no) ?? flags.set(no, []).get(no)).push(a); } for (const [no, l] of flags) keep('X', num(no), note().who(...l.sort((a, b) => { const x = chain.locked.get(a) ?? 0n, y = chain.locked.get(b) ?? 0n; return y > x ? 1 : y < x ? -1 : a < b ? -1 : 1; }).slice(0, MOST_FLAGS))); }
  for (const [a, n] of chain.artists) keep('I', num(n + 1), note().who(a));
  { const pieces = new Map(); for (const [k, v] of chain.wall) { const at = Number(k), r = Math.floor(at / 100), c = at % 100, s = Math.floor(r / 10) * 10 + Math.floor(c / 10), [color, artist, step, block] = v.split('|').map(Number), b = pieces.get(s) ?? pieces.set(s, Buffer.alloc(1000)).get(s), i = (r % 10 * 10 + c % 10) * 10; b[i] = color + 1; b.writeInt32LE(artist + 1, i + 1); b[i + 5] = step; b.writeInt32LE(block, i + 6); } for (const [s, b] of pieces) { const n = note(); n.parts.push(b); keep('%', Buffer.from([s]), n); } }
  // The market and the hats
  const byAge = [...offers].sort((a, b) => a.block - b.block || a.listing - b.listing || (a.by < b.by ? -1 : 1));
  keep('$', null, note().i32(chain.stallCount, 0, byAge.length, 0));
  for (const s of stalls) { const n = note().i64(s.price).i32(s.block).u8(s.what).who(s.seller); if (s.what === 0) { const [id, species, weight, block, by, shiny, bought] = s.goods.split(':'); fish(n, { id, species, weight, block, by, shiny: shiny || 0, bought: !!bought }); } else n.i32(s.goods); keep('M', num(s.no), n); }
  for (const no of new Set(offers.map(o => o.listing))) { const n = note(); for (const o of offers.filter(x => x.listing === no).sort(bestFirst)) n.who(o.by).i64(o.price).i32(o.block); keep('O', num(no), n); }
  byAge.forEach((o, i) => keep('E', num(i), note().i32(o.listing, o.block).who(o.by)));
  for (const [no, v] of byKey(chain.wardrobe)) { const [look, owner, price, block, first] = v.split('|'); keep('H', num(no), note().i64(price, first).i32(block).u8(...look.split('.')).who(owner || NOBODY)); keep('U', Buffer.from(look.split('.').map(Number)), note().u8(1)); }
  if (chain.auction) { const a = chain.auction; keep('u', null, note().i64(a.ends, a.bid ?? 0).i32(a.no).u8(...a.look.split('.')).who(a.by)); }
  return notes;
}

// ---------------------------------------------------------------- and the move itself
/** The app as every node has it on the day, squeezed. It can never be another one: this is what it comes to. */
const MOVED = 'de7aeab9b9d440c151a6da446d08d1e36d5ee64a7a57d35979467fb1a6bfd863';
const SECOND = 'e3d9a0c863ef4af7d0a57fc960001c8bf6602a7f36c5940a8e17da6df7ef529f';
export { MOVED };
/** Versions of the games that the one in this download may replace. These are the chain's own codes, of the squeezed file (apps.codeHash), not those of the .wasm file. */
const THIRD = '297aa51d8a684a81d2bb624bef3599ecb2cdf0f4d288e6f2905490c8a57a2f2e'; // what 0.16.5 brought, in case its update was published
const FOURTH = 'a0816976afff5aaa87d3201493b26a8cfbbdc3d4c31c9018498bc85e6a50ddff'; // what 0.17.0 brought
const FIFTH = '19a125c4ce49584b231b19fa87aa78ed88d910b4972a1f0e740f0698bf342485'; // what 0.17.1 brought
const SIXTH = '43454c2e44aba7e19fd790e2eb067c79cf8e98bda037cd4d763088287025f406'; // what 0.17.2 brought
const SEVENTH = 'f1047d2de2770ecf189b7f5bf3934629ff7bbec5e7b35afe00dbfad0fc19deb2'; // what 0.17.3 brought
export const OLD_GAMES = [MOVED, SECOND, THIRD, FOURTH, FIFTH, SIXTH, SEVENTH];
let code = null;
function program() {
  if (!code) { const b = fs.readFileSync(new URL('../fronkonomy/fronkonomy.br', import.meta.url)); if (codeHash(b) !== MOVED) throw new Error('The file fronkonomy/fronkonomy.br is damaged. Download FronkChain again'); code = b; }
  return code;
}
/** What the app starts out with besides the pots: for what it has to hold for its notes, and for waking up. It comes from the founder, as on any new chain. */
const FLOAT = 50_000_000n;
const MAPS = ['feeders', 'graves', 'socks', 'forum', 'tips', 'flags', 'wall', 'artists', 'fighters', 'anglers', 'tanks', 'scores', 'records', 'hats', 'seasons', 'veterans', 'icons', 'deeds', 'farms', 'stores', 'yields', 'stalls', 'bought', 'wardrobe', 'worn', 'tenders'];
/** At the start of the block it happens in. No FRONK appears or disappears: the pots, bids and offers go to the app's address. */
export function moveIn(chain) {
  if (!chain.calendar || !chain.fishDay || !chain.battle || !chain.pet || !chain.sky) return null; // nothing to move yet
  const notes = notesOf(chain), no = ++chain.appCount, b = program(), pots = chain.fishPot + chain.seasonPot + chain.harvestPot + chain.growPot + [...chain.tenders].map(readOffer).reduce((n, o) => n + held(o), BigInt(chain.auction?.bid ?? 0)), { founder } = chain.genesis;
  let room = 0; for (const [k, v] of notes) { chain.appData.set(`${no}:${k}`, v); room += k.length / 2 + v.length / 2 + 40; }
  const need = holdFor(room) + FLOAT, had = chain.balance(founder), gives = had < need ? had : need;
  chain.balances.set(founder, had - gives); chain.supply += need - gives; // (whatever the founder doesn't have is made)
  chain.balances.set(appAddress(chain, no), chain.balance(appAddress(chain, no)) + pots + need);
  chain.appCode.set(MOVED, b.toString('base64')); keepApp(chain, { no, code: MOVED, by: founder, height: chain.height + 1, wakes: chain.height + 1, room, open: true });
  chain.signs = new Map(byKey(chain.deeds).map(([a, v]) => [a, Number(v.split('|')[2])]).filter(x => x[1]));
  for (const k of MAPS) chain[k] = new Map();
  Object.assign(chain, { pet: null, postCount: 0, battle: null, fishDay: null, fishPot: 0n, seasonPot: 0n, fishCount: 0, sky: null, farmDay: null, oven: [], harvestPot: 0n, growPot: 0n, stallCount: 0, auction: null, calendar: null, turning: null });
  return { type: 'moved in', app: no, notes: notes.size, float: need.toString() };
}
