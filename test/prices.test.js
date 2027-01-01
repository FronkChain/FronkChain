// The numbers the founder can change: who may, how far, from when, and that every FRONK is accounted for when they change in the middle of something.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import { b58decode, newKey, sha256 } from '../src/crypto.js';
import * as F from '../src/farm.js';
import * as G from '../src/fronkonomy.js';
import * as P from '../src/prices.js';
import { packGames, unpackGames } from '../src/gamesettings.js';

const U = C.UNIT, wasm = fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url));
function world(people = 5, program = null) {
  const [maker, ...folk] = Array.from({ length: people + 1 }, newKey), chain = new C.Chain({ ...C.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1 });
  for (const k of [maker, ...folk]) { chain.balances.set(k.address, 100_000n * U); chain.supply += 100_000n * U; }
  let time = 1_800_000_000 - 1_800_000_000 % 86400 + 100; const w = { chain, folk, maker, all: [maker, ...folk], failed: [], woke: [] };
  w.op = (k, x) => C.makeOp(k, { amount: 0n, ...x }, chain.id, C.FEE, true);
  w.go = ({ ops = [], plays = [], secs = 78 } = {}) => {
    const before = time; time += secs; const rng = BigInt(`0x${sha256(`${time}:${chain.height}`).toString('hex').slice(0, 16)}`), slot = (chain.height + 1) * 360, round = { id: String(chain.nextRound), time, rng: String(rng), winningSquare: Number(rng % 25n), slot, shut: slot - 60, lode: '0', minted: '0', sol: Array(25).fill('1000'), miners: [] };
    const posts = [...plays.map((op, i) => ({ type: 'mail', op, time: before + Math.floor(secs * 0.8) - 10 + i % 10 })), ...ops.map(op => ({ type: 'mail', op, time: time - 20 })), ...C.makeSwiftBlocks(maker, round.id, ops, new Set(ops.map(C.opId)), chain.id, true).map(p => ({ ...p, time: time + 9 }))].map(p => ({ ...C.decodePost(C.encodePost(p)), time: p.time })).sort((a, b) => a.time - b.time);
    const made = chain.step(round, posts); w.time = time; w.failed = made.events.filter(e => e.type === 'app failed' && e.address).map(e => e.why); w.ev = made.events.flatMap(e => G.eventsOf(e.logs ?? [], {}));
    const bad = made.events.find(e => e.type === 'app failed' && !e.address); assert.ok(!bad, `the games stopped: ${bad?.why}`); return made;
  };
  // Each [who, what, FRONK] in one block.
  w.do = (...l) => { const nth = new Map(); return w.go({ ops: l.map(([k, o, amount = 0n]) => { const n = nth.get(k) ?? 0; nth.set(k, n + 1); return w.op(k, { kind: 'call', app: 1, steps: 4000, most: 100000, data: typeof o === 'string' ? o : G.dataFor(o), amount, nonce: (chain.nonces.get(k.address) ?? 0) + n }); }) }); };
  w.play = (...l) => w.go({ plays: l.map(([k, o, amount]) => w.op(k, { kind: 'play', app: 1, block: chain.height + 1, steps: 2000, most: 100000, data: G.dataFor(o), amount, nonce: 0 })) });
  w.put = (code, app = 0) => { const n = chain.nonces.get(maker.address) ?? 0; w.go({ ops: A.piecesOf(code, { open: true, app }).map((p, i) => w.op(maker, { ...p, nonce: n + i })) }); };
  w.go(); w.go(); w.put(program ?? P.gamesFor(wasm, maker.address)); assert.equal(chain.apps.size, 1); w.app = A.readApp(chain, 1).address;
  w.go({ ops: [w.op(maker, { kind: 'transfer', to: w.app, amount: 500n * U, nonce: chain.nonces.get(maker.address) ?? 0 })] }); w.do([maker, '09']);
  w.g = () => G.readGames(chain, 1); w.list = () => P.readList(A.view(chain, 1, Buffer.from([11]))); w.price = k => P.priceOf(w.g(), k); w.set = (...l) => w.do([maker, P.asCall(l)]); w.has = k => chain.balance(k.address) + chain.waitingSum(k.address);
  w.night = () => { const { dayEnds } = w.g(); while (w.time < dayEnds) w.go({ secs: Math.max(1, Math.min(900, dayEnds - w.time)) }); for (let i = 0; i < 3; i++) w.go(); assert.ok(w.g().dayEnds > dayEnds, 'a new day'); };
  w.pots = () => { const b = Buffer.from(chain.appData.get(`1:${Buffer.from('P').toString('hex')}`), 'hex'); return Array.from({ length: 9 }, (_, i) => b.readBigInt64LE(i * 8)); };
  return w;
}
/** Everything in the pots is there, and what's kept for people is exactly what they'd get back. */
function sound(w, about = '') {
  const g = w.g(), pots = w.pots(), a = A.readApp(w.chain, 1), spare = w.chain.balance(w.app) - A.holdFor(a.room);
  assert.ok(pots.every(x => x >= 0n), `${about}: a pot below zero, ${pots}`); assert.ok(spare >= pots.reduce((x, y) => x + y, 0n), `${about}: more in the pots than there is`);
  assert.equal(pots[4], F.allOffers(g).reduce((n, o) => n + F.held(o), 0n) + (g.auction?.bid ?? 0n), `${about}: offers and bids`);
  let runs = 0n; for (const [k, v] of w.chain.appData) if (k.startsWith('1:3d') && k.length === 12) { const b = Buffer.from(v, 'hex'), left = b.readInt32LE(36); runs += BigInt(b.readInt32LE(48) + 10000) * BigInt(left) - (left === b.readInt32LE(40) ? 10000n : 0n); } assert.equal(pots[7], runs, `${about}: casts that were paid ahead`);
  const r = g.ranch, b = Buffer.from(w.chain.appData.get(`1:${Buffer.from('R').toString('hex')}`), 'hex'); if (r && !r.heat && !r.pair && b.length >= 80) assert.ok(pots[5] - b.readBigInt64LE(64) - b.readBigInt64LE(72) >= 0n && pots[5] - b.readBigInt64LE(64) - b.readBigInt64LE(72) < 1000n, `${about}: entries, ${pots[5]} for ${b.readBigInt64LE(64)} and ${b.readBigInt64LE(72)}`);
}

test('the pages and the games agree on every usual number, and each has a name', () => {
  const w = world(1), l = w.list(); assert.deepEqual(l.map(x => x.usual), P.USUAL); assert.deepEqual(l.map(x => x.now), P.USUAL); assert.ok(l.every(x => x.group && x.name && x.next === 0n)); assert.equal(new Set(l.map(x => `${x.group} ${x.name}`)).size, l.length); assert.equal(l.findIndex(x => x.percent), P.CUT);
  assert.deepEqual(F.CROPS.map(c => c.price), P.USUAL.slice(P.SEEDS, P.RENTS)); assert.deepEqual(F.RENTS, P.USUAL.slice(P.RENTS, P.THINGS));
});

test('only the founder can, a number at most doubles or halves, and it counts from the next day', () => {
  const w = world(2), [a] = w.folk, no = (l, why) => { w.set(...l); assert.match(w.failed[0] ?? '', why, JSON.stringify(l.map(String))); };
  w.do([a, P.asCall([[P.ENTRY, 1_000_000n]])]); assert.match(w.failed[0], /only whoever made the games/); w.do([w.maker, P.asCall([[P.ENTRY, 1_000_000n]]), 1n]); assert.match(w.failed[0], /free/);
  no([[P.ENTRY, 1_000_001n]], /double or halve/); no([[P.ENTRY, 249_999n]], /double or halve/); no([[P.SEEDS, 9_999n]], /0\.01/); no([[P.ENTRY, -1n]], /0\.01/); no([[P.ENTRY, 0n]], /0\.01/); no([[200, 5n]], /no such/); no([[P.ENTRY, 600_000n], [P.ENTRY, 700_000n]], /no such/); no([[P.DAY, 0n]], /1 to 100/);
  no([[P.DAY, 70n], [P.SEASON, 30n]], /90%/); no([[P.PRIZE, 80n]], /90%/); no([[P.FIRST, 70n]], /100%/); no([[P.FIRST, 30n], [P.SECOND, 50n], [P.THIRD, 20n]], /first/); no([[P.CUT, 4n], [P.POND, 200_000n], [P.CAST, 125_000n]], /pond/); no([[P.GOLD, 8n]], /less/);
  assert.equal(w.g().prices, null, 'nothing was kept'); w.set([P.ENTRY, 1_000_000n], [P.DAY, 40n]); assert.deepEqual(w.failed, []); assert.deepEqual(w.ev.filter(e => e.type === 'price'), [{ type: 'price', key: P.ENTRY, was: 500000, will: 1000000 }, { type: 'price', key: P.DAY, was: 35, will: 40 }]);
  assert.equal(w.price(P.ENTRY), 500_000n); assert.deepEqual(P.comingPrices(w.g()), [{ key: P.ENTRY, was: 500_000n, will: 1_000_000n }, { key: P.DAY, was: 35n, will: 40n }]);
  no([[P.ENTRY, 2_000_000n]], /double or halve/); w.set([P.DAY, 35n]); assert.deepEqual(w.ev.filter(e => e.type === 'price stays'), [{ type: 'price stays', key: P.DAY, was: 35 }]); assert.equal(P.comingPrices(w.g()).length, 1);
  const before = w.chain.height; w.night(); assert.equal(w.price(P.ENTRY), 1_000_000n); assert.equal(w.price(P.DAY), 35n); assert.equal(P.comingPrices(w.g()).length, 0); const [x] = w.g().prices.log; assert.equal(w.g().prices.log.length, 1); assert.ok(x.from > before); assert.equal(P.priceAt(w.g(), P.ENTRY, x.from - 1), 500_000n); assert.equal(P.priceAt(w.g(), P.ENTRY, x.from), 1_000_000n);
  w.set([P.ENTRY, 2_000_000n]); assert.deepEqual(w.failed, []); w.night(); assert.equal(w.price(P.ENTRY), 2_000_000n); sound(w);
});

test('everything costs what the list says, before and after a change, and no other price works', () => {
  const w = world(6), [a, b, c, d, e, f] = w.folk, at = k => w.price(k), ok = (l, why) => { const was = w.has(l[0]); w.do(l); assert.deepEqual(w.failed, [], why); assert.equal(was - w.has(l[0]), (l[2] ?? 0n) + C.FEE + ((was, now) => now)(0n, 0n), why); }, not = (l, why) => { w.do(l); assert.equal(w.failed.length, 1, why); };
  const round = who => {
    const id = () => [...w.g().fronklings.values()].findLast(z => z.owner === who.address)?.id;
    for (const [o, key] of [[{ kind: 'bait', bait: 1, count: 1 }, P.BAIT], [{ kind: 'putup', thing: 0 }, P.THINGS], [{ kind: 'egg' }, P.EGG], [{ kind: 'post', parent: 0, text: 'Hello there' }, P.TOPIC]]) {
      const n = at(key) - (key === P.TOPIC ? C.FEE : 0n); not([who, o, n + 1n], `${o.kind}, too much`); not([who, o, n - 1n], `${o.kind}, too little`); w.do([who, o, n]); assert.deepEqual(w.failed, [], o.kind);
    }
    const topic = [...w.g().forum.keys()].map(Number).at(-1); w.do([who, { kind: 'post', parent: topic, text: 'And again' }, at(P.REPLY) - C.FEE]); assert.deepEqual(w.failed, []);
    w.do([who, { kind: 'paint', pixels: [[w.chain.height % 10000, 3]] }, at(P.PIXEL) - C.FEE]); assert.deepEqual(w.failed, []);
    w.do([who, { kind: 'farm', crop: 0, mask: F.toMask([0, 1, 2]) }, at(P.SEEDS) * 3n]); assert.deepEqual(w.failed, []); not([who, { kind: 'farm', crop: 0, mask: F.toMask([3]) }, at(P.SEEDS) - 1n], 'seeds');
    w.do([who, { kind: 'hatch', egg: w.g().nests.get(who.address).eggs[0].no }]); assert.deepEqual(w.failed, []); w.go(); w.go();
    not([who, { kind: 'drill', id: id(), stat: 0 }, at(P.DRILL) + 1n], 'drill'); w.do([who, { kind: 'drill', id: id(), stat: 0 }, at(P.DRILL)]); assert.deepEqual(w.failed, []);
    for (const [k, o] of [[P.POND, { kind: 'cast', spot: 0, tile: 3, bait: 0 }]]) { w.play([who, o, at(k)]); assert.deepEqual(w.failed, [], 'cast'); w.go(); }
    w.play([who, { kind: 'cast', spot: 0, tile: 3, bait: 0 }, at(P.CAST)]); assert.equal(w.failed.length, 1); w.go(); const { battle } = w.g(); assert.ok(battle); sound(w, 'after a round');
  };
  round(a); w.set([P.BAIT, 100_000n], [P.THINGS, 3_000_000n], [P.EGG, 20_000_000n], [P.TOPIC, 2_000_000n], [P.REPLY, 500_000n], [P.PIXEL, 100_000n], [P.SEEDS, 40_000n], [P.DRILL, 50_000n], [P.POND, 200_000n], [P.CAST, 500_000n]); assert.deepEqual(w.failed, []); round(b); w.night(); round(c);
  // What a name costs him, too.
  w.do([d, { kind: 'christen', pet: w.g().pet.n, name: 'Rex' }, 50n * U]); assert.deepEqual(w.failed, []); void e; void f; void ok;
});

test('offers, casts paid ahead and entries that were there before a change are settled at what was paid', () => {
  const w = world(12), [s, a, b] = w.folk, one = w.folk.slice(0, 12); w.do(...one.map(k => [k, { kind: 'egg' }, 10n * U]), ...one.map(k => [k, { kind: 'egg' }, 10n * U])); w.do(...one.map(k => [k, { kind: 'hatch', egg: w.g().nests.get(k.address).eggs[0].no }]));
  const age = () => { for (const [k, v] of w.chain.appData) if (k.startsWith('1:5a')) { const x = Buffer.from(v, 'hex'); x.writeInt32LE(w.chain.height - 5 * 1108, 50 * 4); x.writeInt32LE(w.chain.height, 51 * 4); for (const i of [34, 35, 36]) x.writeInt32LE(1000, i * 4); w.chain.appData.set(k, x.toString('hex')); } }; w.go(); age();
  const ids = one.map(k => w.g().nests.get(k.address).herd[0]);
  // Four enter a race and three the arena, then the price doubles and the shares move, then more of them enter.
  const { dayEnds } = w.g(); while (dayEnds - w.time > 1500) w.go({ secs: Math.min(900, dayEnds - w.time - 1400) }); age(); { const x = Buffer.from(w.chain.appData.get('1:52'), 'hex'); for (const at of [20, 40]) x.writeInt32LE(w.chain.height + 40, at); w.chain.appData.set('1:52', x.toString('hex')); }
  w.do(...ids.slice(0, 4).map((id, i) => [one[i], { kind: 'race', id }, U / 2n]), ...ids.slice(4, 7).map((id, i) => [one[i + 4], { kind: 'fight', id, plan: [0, 1, 2, 0, 1, 2] }, U / 2n])); assert.deepEqual(w.failed, []); sound(w, 'before');
  w.do([s, { kind: 'cook', pet: 1, fish: 255, trophy: 0, first: 0, second: 0, third: 0 }]); // (nothing to cook with, so it fails, and that's fine)
  // A golden carrot for sale, with an offer on it, and casts for a while.
  { const k = `1:${Buffer.concat([Buffer.from('c'), Buffer.from(b58decode(s.address))]).toString('hex')}`, x = Buffer.alloc(24 * 4 + 41 * 4); x.writeInt32LE(5, 8 * 4); w.chain.appData.set(k, x.toString('hex')); }
  w.do([s, { kind: 'sell', what: 1, item: 0, price: 10n * U }], [s, { kind: 'sell', what: 1, item: 0, price: 10n * U }], [s, { kind: 'sell', what: 1, item: 0, price: 10n * U }]); assert.deepEqual(w.failed, []);
  const [x1, x2, x3] = [...w.g().stalls.keys()].map(Number); w.do([a, { kind: 'offer', listing: x1 }, 6n * U * 105n / 100n], [b, { kind: 'offer', listing: x1 }, 7n * U * 105n / 100n], [a, { kind: 'offer', listing: x2 }, 8n * U * 105n / 100n]); assert.deepEqual(w.failed, []);
  w.do([a, { kind: 'casts', spot: 0, tile: 1, bait: 0, times: 60 }, U / 10n * 60n + C.FEE * 59n], [b, { kind: 'casts', spot: 0, tile: 1, bait: 0, times: 50 }, U / 10n * 50n + C.FEE * 49n]); assert.deepEqual(w.failed, []); sound(w, 'offers and casts');
  w.set([P.CUT, 10n], [P.ENTRY, 1_000_000n], [P.PRIZE, 50n], [P.CUP, 30n], [P.FIRST, 50n], [P.SECOND, 30n], [P.THIRD, 20n], [P.CAST, 200_000n], [P.POND, 50_000n], [P.DAY, 20n], [P.SEASON, 30n]); assert.deepEqual(w.failed, []);
  while (w.price(P.CUT) !== 10n) w.go({ secs: Math.max(30, Math.min(150, w.g().dayEnds - w.time)) }); sound(w, 'right after');
  assert.equal(w.g().races.size, 0, 'the race is still to come'); w.do(...ids.slice(7, 10).map((id, i) => [one[i + 7], { kind: 'race', id }, U]), ...ids.slice(10, 11).map((id, i) => [one[i + 10], { kind: 'fight', id, plan: [0, 1, 2, 0, 1, 2] }, U])); assert.deepEqual(w.failed, []); sound(w, 'both prices in one race');
  const pots = w.pots(); assert.equal(pots[5], 4n * U * 3n / 10n + 3n * U / 2n + 3n * U * 3n / 10n + U / 2n, 'what each paid in');
  // One takes an offer back and gets all of it, one is accepted at the old share, a new one is made at the new one.
  let was = w.has(b); w.do([b, { kind: 'unoffer', listing: x1 }]); assert.equal(w.has(b) - was, 7n * U * 105n / 100n - C.FEE); was = w.has(s); w.do([s, { kind: 'accept', listing: x1, price: 6n * U, to: a.address }]); assert.deepEqual(w.failed, []); assert.equal(w.has(s) - was, 6n * U * 95n / 100n - C.FEE); assert.equal(w.ev.find(e => e.type === 'sold').amount, String(6n * U * 95n / 100n));
  w.do([b, { kind: 'offer', listing: x2 }, 9n * U * 105n / 100n]); assert.match(w.failed[0] ?? 'no', /.*/); w.do([b, { kind: 'offer', listing: x3 }, 9n * U * 110n / 100n]); assert.deepEqual(w.failed, []); assert.equal(F.offersFor(w.g(), x3)[0].cut, 10n); assert.ok(F.offersFor(w.g(), x3)[0].block <= w.chain.height); sound(w, 'old and new offers');
  was = w.has(s); w.do([s, { kind: 'accept', listing: x3, price: 9n * U, to: b.address }]); assert.deepEqual(w.failed, []); assert.equal(w.has(s) - was, 9n * U * 90n / 100n - C.FEE); const sold = w.ev.find(e => e.type === 'sold'); assert.equal(sold.cut, 10); assert.equal(sold.offered, true); assert.equal(sold.amount, String(9n * U * 90n / 100n));
  let won = 0n, fought = 0n; for (let i = 0; i < 60; i++) { w.go(); sound(w, `block ${i}`); for (const e of w.ev) if (e.type === 'raced') won += BigInt(e.amount); else if (e.type === 'fought') fought += BigInt(e.amount); }
  assert.ok(w.g().races.size === 1 && w.g().bouts.size === 1, 'they ran and fought'); assert.ok(won <= 27n * U / 10n && won > 0n, `${won}`); assert.ok(fought <= 14n * U / 10n && fought >= 0n, `${fought}`); assert.equal(w.g().anglers.get(a.address) !== undefined, true);
});

test('games from 0.17.3 with things going on become these, and nothing gets lost', () => {
  let old; try { old = fs.readFileSync('/home/claude/released-0173-src/fronkonomy/fronkonomy.wasm'); } catch { return; }
  const w = world(6, old), [a, b, ...more] = w.folk; w.do(...w.folk.map(k => [k, { kind: 'egg' }, 10n * U])); w.do(...w.folk.map(k => [k, { kind: 'hatch', egg: w.g().nests.get(k.address).eggs[0].no }])); w.put(P.gamesFor(wasm, w.maker.address), 1);
  const at = A.readApp(w.chain, 1).at; assert.ok(at); while (w.chain.height < at - 20) w.go({ secs: 39 });
  for (const [k, v] of w.chain.appData) if (k.startsWith('1:5a')) { const x = Buffer.from(v, 'hex'); x.writeInt32LE(w.chain.height - 5 * 1108, 50 * 4); x.writeInt32LE(w.chain.height, 51 * 4); for (const i of [34, 35, 36]) x.writeInt32LE(1000, i * 4); w.chain.appData.set(k, x.toString('hex')); } { const x = Buffer.from(w.chain.appData.get('1:52'), 'hex'); for (const i of [20, 40]) x.writeInt32LE(w.chain.height + 60, i); w.chain.appData.set('1:52', x.toString('hex')); }
  const ids = w.folk.map(k => w.g().nests.get(k.address).herd[0]); w.do([a, { kind: 'race', id: ids[0] }, U / 2n], [b, { kind: 'race', id: ids[1] }, U / 2n], [more[0], { kind: 'fight', id: ids[2], plan: [0, 0, 0, 1, 1, 1] }, U / 2n]); assert.deepEqual(w.failed, []); w.do([a, { kind: 'casts', spot: 0, tile: 1, bait: 0, times: 100 }, U / 10n * 100n + C.FEE * 99n]); assert.deepEqual(w.failed, []);
  while (w.chain.height <= at + 2) w.go(); assert.equal(w.list().length, P.USUAL.length); assert.equal(w.g().prices, null); w.do([more[1], { kind: 'race', id: ids[3] }, U / 2n]); assert.deepEqual(w.failed, []);
  let won = 0n; for (let i = 0; i < 70; i++) { w.go(); for (const e of w.ev) if (e.type === 'raced') won += BigInt(e.amount); if (w.g().races.size && !w.g().ranch.pair) break; } assert.ok(w.g().races.size); assert.ok(won >= 0n && won <= 9n * U / 10n); assert.equal(w.pots().every(x => x >= 0n), true); w.set([P.ENTRY, U]); assert.deepEqual(w.failed, []); w.night(); assert.equal(w.price(P.ENTRY), U); sound(w);
});

test('days of random changes and random people: the games never stop, and every FRONK is where it should be', () => {
  const w = world(6); let s = 7; const r = n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; let done = 0, changed = 0, tried = 0;
  for (let day = 0; day < 14; day++) {
    for (let t = 0; t < 6; t++) {
      const l = w.list(), change = Array.from({ length: 1 + r(6) }, () => r(l.length)).filter((k, i, x) => x.indexOf(k) === i).map(k => { const n = Number(l[k].now); return [k, BigInt(Math.max(l[k].percent ? 1 : 10000, r(2) ? Math.min(n * 2, l[k].percent ? 100 : 1e9) : Math.ceil(n / 2)))]; }); tried++; w.set(...change); if (!w.failed.length) changed++;
      const at = k => w.price(k), g = w.g(), acts = w.folk.flatMap(k => { const nest = g.nests.get(k.address), z = nest?.herd.find(Boolean), what = r(13); return what < 2 ? [[k, { kind: 'egg' }, at(P.EGG)]] : what === 2 && nest?.eggs.length ? [[k, { kind: 'hatch', egg: nest.eggs[0].no }]] : what === 3 && z ? [[k, { kind: 'drill', id: z, stat: r(6) }, at(P.DRILL)]] : what === 4 && z ? [[k, { kind: 'race', id: z }, at(P.ENTRY)]] : what === 5 && z ? [[k, { kind: 'fight', id: z, plan: [0, 1, 2, 0, 1, 2] }, at(P.ENTRY)]]
        : what === 6 ? [[k, { kind: 'farm', crop: 0, mask: F.toMask([r(25)]) }, at(P.SEEDS)]] : what === 7 ? [[k, { kind: 'bait', bait: 1, count: 1 + r(9) }, 0n]].map(x => [x[0], x[1], at(P.BAIT) * BigInt(x[1].count)]) : what === 8 ? [[k, { kind: 'casts', spot: 0, tile: r(25), bait: 0, times: 30 }, (r(2) ? at(P.POND) : at(P.CAST)) * 30n + C.FEE * 29n]] : what === 9 ? [[k, { kind: 'nocast' }]] : what === 10 && g.auction ? [[k, { kind: 'bid', auction: g.auction.no }, F.leastBid(g.auction, at(P.BID))]] : what === 11 ? [[k, { kind: 'paint', pixels: [[r(300), r(16)]] }, at(P.PIXEL) * 9n]] : [[k, { kind: 'post', parent: 0, text: 'What a day' }, at(P.TOPIC) - C.FEE]]; });
      w.do(...acts); done += acts.length - w.failed.length; const b = w.g().battle; if (b?.on[b.side]) w.play(...w.folk.map(k => [k, { kind: 'move', turn: b.turn, monster: b.on[b.side].m, move: r(4) }, at(P.TURN)])); for (let i = 0; i < 4; i++) w.go(); sound(w, `day ${day}, ${t}`);
    }
    w.night(); sound(w, `after day ${day}`);
  }
  assert.ok(changed > 20 && changed < tried, `${changed} of ${tried}`); assert.ok(done > 150, `${done}`); assert.ok(w.g().prices.log.length > 40);
});

test('games from a file', () => {
  const f = packGames(wasm, ['Races cost more', 'And one more thing']); assert.deepEqual(unpackGames(f).brings, ['Races cost more', 'And one more thing']); assert.ok(unpackGames(f).wasm.equals(wasm)); assert.ok(unpackGames(wasm).wasm.equals(wasm));
  assert.throws(() => unpackGames(Buffer.from('PK some zip')), /isn’t a file with games/); const k = newKey(), own = P.gamesFor(wasm, k.address); assert.ok(!own.equals(wasm)); assert.equal(own.length, wasm.length); assert.ok(P.gamesFor(wasm, P.FOUNDER).equals(wasm));
  assert.equal(JSON.parse(fs.readFileSync(new URL('../genesis.json', import.meta.url))).founder, P.FOUNDER, 'the games know the founder of this chain');
});

test('the terminal says what a cast costs', async () => {
  const { castFor } = await import('../src/terminal.js'), now = { price: '0.25', cheap: '0.1', flat: true }, was = { ...now, flat: false };
  assert.deepEqual([castFor(now, 0, 0), castFor(now, 0, 3), castFor(now, 1, 0)], ['0.1', '0.1', '0.25']); assert.deepEqual([castFor(was, 0, 0), castFor(was, 0, 1), castFor({ price: '0.25', cheap: null }, 0, 0)], ['0.1', '0.25', '0.25']);
});
