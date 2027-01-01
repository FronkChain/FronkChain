// The compost heap, orders, stars, helping a neighbor, things to put up and the town's goal: the app next to src/village.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import * as CP from '../src/checkpoint.js';
import { b58decode, newKey, sha256 } from '../src/crypto.js';
import * as F from '../src/farm.js';
import * as G from '../src/fronkonomy.js';
import * as V from '../src/village.js';
import * as S from '../src/fishing.js';
import { sideOf } from '../src/battle.js';
import { CATCH, farmLevel, fishWay, levelFor, NEED } from '../src/levels.js';
import * as T from '../src/trophies.js';

const U = C.UNIT, wasm = fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url));
function world(people = 5) {
  const [maker, ...folk] = Array.from({ length: people + 1 }, newKey), genesis = { ...C.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1 }, chain = new C.Chain(genesis); for (const k of folk) { chain.balances.set(k.address, 100_000n * U); chain.supply += 100_000n * U; }
  let time = 1_800_000_000 - 1_800_000_000 % 86400 + 100, tile = null;
  const w = { chain, genesis, folk, set tile(n) { tile = n; }, op: (k, o) => C.makeOp(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor({ amount: 0n, ...o }), amount: o.amount ?? 0n, nonce: chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE, true),
    go(ops = [], secs = 78) {
      const before = time; time += secs; let i = 0, rng; do rng = BigInt(`0x${sha256(`${time}:${chain.height}:${i++}`).toString('hex').slice(0, 16)}`); while (tile !== null && Number(rng % 25n) !== tile); const slot = (chain.height + 1) * 360, round = { id: String(chain.nextRound), time, rng: String(rng), winningSquare: Number(rng % 25n), slot, shut: slot - 60, lode: '0', minted: '0', sol: Array(25).fill('1000'), miners: [] };
      const posts = [...ops.map(op => ({ type: 'mail', op, time: time - 20 })), ...C.makeSwiftBlocks(maker, round.id, ops, new Set(ops.map(C.opId)), chain.id, true).map(p => ({ ...p, time: time + 9 }))].map(p => ({ ...C.decodePost(C.encodePost(p)), time: p.time })).sort((a, b) => a.time - b.time); w.before = before; return chain.step(round, posts);
    },
    /** What the app says to one action: null if it's fine. */
    do(k, o) { const made = w.go([w.op(k, o)]); assert.equal(made.ops.length, 1); return made.events.find(e => e.type === 'app failed')?.why ?? null; }, games: () => G.readGames(chain, 1),
    /** Straight into the app's notes, because growing it takes days. */
    note(letter, k, f) { const key = `1:${Buffer.concat([Buffer.from(letter), k ? b58decode(k.address) : Buffer.alloc(0)]).toString('hex')}`, b = Buffer.alloc(800); Buffer.from(chain.appData.get(key) ?? '', 'hex').copy(b); const size = f(b); chain.appData.set(key, b.subarray(0, size).toString('hex')); },
    stock(k, l) { w.note('c', k, b => { for (const [c, n] of l) b.writeInt32LE(n, c * 4); return 400; }); }, xp(k, n) { w.note('f', k, b => { b.writeBigInt64LE(BigInt(n), 0); return Math.max(72, 72 + 100); }); } };
  w.go(); w.go(); w.go(A.piecesOf(wasm, { open: true }).map((p, i) => C.makeOp(folk[0], { ...p, nonce: i }, chain.id, C.FEE, true))); const app = A.readApp(chain, 1).address; w.go([C.makeOp(folk[0], { kind: 'transfer', to: app, amount: 200n * U, nonce: chain.nonces.get(folk[0].address) }, chain.id, C.FEE, true)]);
  w.go([C.makeOp(folk[0], { kind: 'call', app: 1, steps: 3000, most: 100000, data: '09', amount: 0n, nonce: chain.nonces.get(folk[0].address) }, chain.id, C.FEE, true)]); w.go(); w.go(); return w;
}
const plant = (w, k, crop, n = 25, field = 0) => w.do(k, { kind: 'farm', crop, mask: F.toMask(Array.from({ length: n }, (_, i) => field * 25 + i)), amount: F.CROPS[crop].price * BigInt(n) }), waters = (w, k) => { const g = w.games(), f = F.farmer(g, k.address); return f.plots.map((p, i) => (p ? F.watered(g, p, i) : null)); };
const xpOf = level => { let lo = 0, hi = 20_000_000; while (lo < hi) { const m = (lo + hi) >> 1; if (levelFor(m) >= level) hi = m; else lo = m + 1; } return lo; };

test('the heap: plain crops and small fish bring water, half of what went into them', () => {
  const w = world(), [a, b] = w.folk; w.tile = 24; w.xp(a, xpOf(30)); assert.equal(plant(w, a, 2, 20), null); w.go(); w.stock(a, [[0, 150], [1, 10], [24, 5], [10, 1]]); const was = waters(w, a);
  assert.match(w.do(a, { kind: 'heap', field: 0, list: [[0, 151]] }), /that many/); assert.match(w.do(a, { kind: 'heap', field: 0, list: [[0, 5]] }), /too little/); assert.match(w.do(a, { kind: 'heap', field: 1, list: [[0, 100]] }), /isn't yours/); assert.match(w.do(a, { kind: 'heap', field: 0, list: [[10, 1]] }), /plain crops/); assert.match(w.do(a, { kind: 'heap', field: 0, list: [] }), /say what/); assert.match(w.do(b, { kind: 'heap', field: 0, list: [[0, 1]] }), /that many/);
  assert.equal(F.store(w.games(), a.address).crops[0], 150, 'nothing is lost when it says no'); assert.equal(w.do(a, { kind: 'heap', field: 0, list: [[0, 100], [24, 5]] }), null); // 400 and 50
  assert.deepEqual(waters(w, a).slice(0, 20), was.slice(0, 20).map(n => n + 9)); const s = F.store(w.games(), a.address); assert.deepEqual([s.crops[0], s.crops[1], s.fish.get(0) ?? 0, s.golden[2]], [50, 10, 0, 1]);
  w.stock(a, [[0, 5000]]); assert.equal(w.do(a, { kind: 'heap', field: 0, list: [[0, 5000]] }), null); assert.ok(waters(w, a).slice(0, 20).every(n => n === 16), 'ripe, and not more than that'); assert.match(w.do(a, { kind: 'heap', field: 0, list: [[1, 10]] }), /nothing is growing/);
  assert.ok(100 * V.worth(0) / 50 * 25 <= 100 * V.worth(0) / 2 + 25, 'growing carrots only to throw them on carrots loses');
});

test('orders: the page and the app ask for the same, each once a day, and they pay in points and seeds', () => {
  const w = world(), [a] = w.folk;
  for (const level of [1, 8, 20, 45, 72, 99]) {
    w.xp(a, xpOf(level)); w.note('(', a, b => { b.writeInt32LE(0, 40); return 72; }); const g = w.games(), l = V.ordersFor(g.town.seed, farmLevel(g, F.farmer(g, a.address).xp)); assert.equal(l.length, 3);
    for (const o of l) {
      const need = new Map(); for (const [c, n] of o.takes) need.set(c, (need.get(c) ?? 0) + n); assert.ok([...need].every(([c]) => c >= 24 || F.CROPS[c].level <= level), `level ${level}`);
      w.stock(a, [...Array(8).keys(), ...Array.from({ length: 40 }, (_, i) => 24 + i)].map(c => [c, 0])); w.stock(a, [...need].map(([c, n]) => [c, n - 1])); assert.match(w.do(a, { kind: 'order', order: o.no }), /all of it yet/); w.stock(a, [...need].map(([c, n]) => [c, n + 2]));
      const g0 = w.games(), f0 = F.farmer(g0, a.address), s0 = F.store(g0, a.address), y0 = g0.yields.get(a.address) ?? 0; assert.equal(w.do(a, { kind: 'order', order: o.no }), null, `level ${level}, order ${o.no}`); const g1 = w.games(), f1 = F.farmer(g1, a.address), s1 = F.store(g1, a.address);
      for (const [c] of need) assert.equal(c < 24 ? s1.crops[c] : s1.fish.get(c - 24), 2); assert.deepEqual([f1.xp - f0.xp, f1.points - f0.points, g1.yields.get(a.address) - y0], [o.points, o.points, o.points]); assert.equal(s1.seeds[o.seeds[0]] - s0.seeds[o.seeds[0]], o.seeds[1]);
      assert.match(w.do(a, { kind: 'order', order: o.no }), /today/); const paid = o.seeds[1] * F.CROPS[o.seeds[0]].water; assert.ok(paid <= o.points && o.points > 0, 'never more than half of what it took');
    }
  }
  assert.match(w.do(a, { kind: 'order', order: 3 }), /no such/);
});

test('stars: every crop ever grown counts, what was grown before counts as carrots, and golden ones get likelier', () => {
  const w = world(), [a, b] = w.folk; w.tile = null; assert.equal(plant(w, a, 0), null); w.note('f', a, x => { x.writeInt32LE(700, 52); return 172; }); // 700 harvested before there were stars
  assert.equal(V.yardOf(w.games(), a.address).grown[0], 700); w.note('S', null, s => { for (let i = 0; i < 25; i++) s.writeInt32LE(s.readInt32LE(56 + i * 4) + 9, 56 + i * 4); return 156; }); assert.equal(w.do(a, { kind: 'farm', crop: F.NOTHING, mask: F.toMask([]) }), null);
  const y = w.games().yards.get(a.address); assert.ok(y.known); assert.equal(y.grown[0], 725); assert.equal(V.starsOf(0, 725), 1); assert.deepEqual([V.starsOf(0, 399), V.starsOf(0, 1600), V.starsOf(0, 8000), V.starsOf(7, 25)], [0, 2, 3, 1]);
  // Three stars: 1 in 300 and another 1 in 1,000. Many harvests of 200 of each crop, straight into the oven.
  const golden = (k, n) => { let g = 0; for (let i = 0; i < n; i++) { w.note('o', null, () => 0); w.chain.appData.delete('1:6f'); const sky = Buffer.from(w.chain.appData.get('1:53'), 'hex'), at = sky.readInt32LE(16), one = Buffer.alloc(41); one[0] = 1; b58decode(k.address).copy(one, 1); for (let c = 0; c < 8; c++) one[33 + c] = 60; const key = Buffer.alloc(5); key[0] = 111; key.writeInt32LE(at, 1); w.chain.appData.set(`1:${key.toString('hex')}`, one.toString('hex')); sky.writeInt32LE(1, 12); w.chain.appData.set('1:53', sky.toString('hex')); const made = w.go(); assert.ok(!made.events.some(e => e.type === 'app failed'), JSON.stringify(made.events.find(e => e.type === 'app failed'))); g += G.eventsOf(made.events.flatMap(e => e.logs ?? [])).filter(e => e.type === 'golden').length; } return g; };
  w.note('(', b, x => { for (let c = 0; c < 8; c++) x.writeInt32LE(100_000, c * 4); x.writeInt32LE(1, 32); return 72; }); const plain = golden(w.folk[2], 250), starry = golden(b, 250); assert.ok(plain > 330 && plain < 480, `${plain} of about 400`); assert.ok(starry > 440 && starry < 610, `${starry} of about 520`);
});

test('helping a neighbor: once a day, three times for each farm, and it rains at home too', () => {
  const w = world(6), [a, b, c, d, e, f] = w.folk; w.tile = 24; for (const k of [a, b]) assert.equal(plant(w, k, 0, 20), null); const A0 = waters(w, a), B0 = waters(w, b);
  assert.match(w.do(a, { kind: 'help', to: a.address }), /your own/); assert.match(w.do(a, { kind: 'help', to: c.address }), /nothing is growing/); assert.equal(w.do(a, { kind: 'help', to: b.address }), null); assert.deepEqual([waters(w, a), waters(w, b)].map(l => l.slice(0, 20)), [A0, B0].map(l => l.slice(0, 20).map(n => n + 2)));
  assert.match(w.do(a, { kind: 'help', to: b.address }), /already/); assert.match(w.do(c, { kind: 'help', to: b.address }), /something yourself/, 'a wallet without a farm of its own is no help'); for (const k of [c, d, e]) { w.xp(k, xpOf(20)); assert.equal(plant(w, k, 2, 1), null); } assert.equal(w.do(c, { kind: 'help', to: b.address }), null); assert.match(w.do(d, { kind: 'help', to: b.address }), /nothing is growing/, 'all ripe by now'); w.do(b, { kind: 'farm', crop: F.NOTHING, mask: F.toMask([]) }); w.xp(b, xpOf(20)); assert.equal(plant(w, b, 2, 20), null); assert.equal(w.do(d, { kind: 'help', to: b.address }), null); assert.match(w.do(e, { kind: 'help', to: b.address }), /enough/); void f;
});

test('watering: as many of their fields as you have growing yourself, so more wallets don’t do much for one farm', () => {
  const w = world(6), [a, b, c] = w.folk; w.tile = 24; w.xp(b, xpOf(60)); assert.equal(w.do(b, { kind: 'rent', field: 1, amount: F.RENTS[0] }), null); for (const f of [0, 1]) assert.equal(plant(w, b, 4, 20, f), null); assert.equal(plant(w, a, 0, 1), null);
  const at = () => [0, 25].map(i => waters(w, b)[i]), was = at(); assert.equal(V.growingFields(w.games(), a.address), 1); assert.equal(V.growingFields(w.games(), b.address), 2); assert.equal(V.growingFields(w.games(), c.address), 0);
  assert.equal(w.do(a, { kind: 'help', to: b.address }), null); assert.deepEqual(at(), [was[0] + 2, was[1]], 'one field for one field');
  w.xp(c, xpOf(60)); assert.equal(w.do(c, { kind: 'rent', field: 1, amount: F.RENTS[0] }), null); for (const f of [0, 1]) assert.equal(plant(w, c, 0, 1, f), null); assert.equal(w.do(c, { kind: 'help', to: b.address }), null); assert.deepEqual(at(), [was[0] + 4, was[1] + 2], 'two for two');
});

test('six neighbors a day: the same ones all day, others tomorrow and for somebody else, and always some that can be watered', () => {
  const w = world(3), [a, b] = w.folk; w.tile = 24; for (const k of [a, b]) assert.equal(plant(w, k, 0, 20), null);
  const g = w.games(), farm = g.farms.get(b.address), many = Array.from({ length: 300 }, () => newKey().address), farms = new Map([...g.farms, ...many.map(x => [x, farm])]); let dayNo = g.dayNo; const yards = new Map(g.yards), plan = new Proxy({}, { get: (_, k) => { if (k === 'farms') return farms; if (k === 'dayNo') return dayNo; if (k === 'yards') return yards; const v = g[k] ?? w.chain[k]; return typeof v === 'function' ? v.bind(w.chain) : v; } });
  const node = { world: plan, outlook: () => ({ chain: plan, ready: [] }), nameOf: () => null, mine: () => false }, see = (k, n = node) => V.villageView(n, k.address).farms.map(f => f.address), first = see(a);
  assert.equal(first.length, V.NEIGHBORS); assert.equal(new Set(first).size, 6); assert.ok(!first.includes(a.address)); assert.deepEqual(see(a), first); assert.deepEqual(see(a, { ...node, nearby_: undefined }), first, 'after a restart too'); assert.notDeepEqual(see(b), first);
  for (let i = 0; i < 5; i++) farms.set(newKey().address, farm); assert.ok(see(a).filter(x => first.includes(x)).length >= 5, 'new farmers don’t shuffle everybody');
  const bare = first[2]; farms.set(bare, farm.split('|').slice(0, -1).concat('').join('|')); const now = see(a); assert.equal(now.length, 6); assert.ok(!now.includes(bare), 'nothing grows there, so somebody else is next');
  dayNo++; assert.ok(see(a).filter(x => first.includes(x)).length < 4, 'others tomorrow');
});

test('things to put up are paid once and destroyed', () => {
  const w = world(), [a] = w.folk, had = w.chain.balance(a.address), supply = w.chain.supply; assert.match(w.do(a, { kind: 'putup', thing: 0, amount: 4n * U }), /price/); assert.match(w.do(a, { kind: 'putup', thing: 8, amount: 5n * U }), /no such/);
  for (const [i, t] of V.THINGS.entries()) assert.equal(w.do(a, { kind: 'putup', thing: i, amount: t.price }), null); assert.match(w.do(a, { kind: 'putup', thing: 2, amount: 10n * U }), /already/); assert.equal(w.games().yards.get(a.address).things, 255);
  const all = V.THINGS.reduce((n, t) => n + t.price, 0n); assert.ok(had - w.chain.balance(a.address) >= all && had - w.chain.balance(a.address) < all + U); assert.ok(supply - w.chain.supply > all - 40n * U, 'all but what the app keeps to run on');
});

test('the town’s goal: everybody gives, it rains on everybody, and the next one fits how it went', () => {
  const w = world(), [a, b] = w.folk; w.tile = 24; w.xp(b, xpOf(90)); assert.equal(plant(w, b, 7, 20), null); const t = () => w.games().town; assert.equal(t().goal, 50000); w.note(')', null, n => { n.writeInt32LE(12000, 12); return 60; }); assert.equal(t().goal, 12000); assert.ok(t().crop < 4 && t().week === 1 && t().since === 1);
  const c = t().crop, other = (c + 1) % 4, each = F.CROPS[c].water * 2, was = waters(w, b), xp = F.farmer(w.games(), a.address).xp; w.stock(a, [[c, 5000], [other, 100]]); assert.equal(w.do(a, { kind: 'gift', list: [[other, 2]] }), null); assert.equal(t().given, F.CROPS[other].water * 2); assert.equal(t().stage, 0);
  assert.equal(w.do(a, { kind: 'gift', list: [[c, Math.ceil(6000 / each)]] }), null); assert.equal(t().stage, 2, 'two marks at once'); assert.deepEqual(waters(w, b).slice(0, 20), was.slice(0, 20).map(n => n + 24)); assert.ok(F.farmer(w.games(), a.address).xp - xp >= 3000); for (let i = 0; i < 3; i++) { w.go([], 86400); w.go(); } const two = waters(w, b);
  assert.equal(w.do(a, { kind: 'gift', list: [[c, Math.ceil(6000 / each)]] }), null); assert.equal(t().stage, 3); assert.ok(t().took > 3 * 1440 && t().took < 4 * 1440, 'three days and a bit'); const three = waters(w, b); assert.deepEqual(three.slice(0, 20), two.slice(0, 20).map(n => n + 32)); assert.equal(t().stage, 3); assert.equal(t().givers, 1); assert.deepEqual(waters(w, b)[0], three[0]);
  const seed = t().seed, y = w.games().yards.get(a.address); assert.equal(y.gave, t().given);
  // A day of rest, and the next goal is what the same pace would do in a week: four times 6,000 in four days, about.
  assert.match(w.do(a, { kind: 'gift', list: [[c, 10]] }), /until tomorrow/); w.go([], 80_000); assert.equal(t().week, 1); w.go([], 7000); w.go(); assert.equal(t().week, 2); assert.notEqual(t().seed, seed); assert.deepEqual([t().given, t().stage, t().givers, t().lastGoal, t().done], [0, 0, 0, 12000, 0]); assert.ok(t().goal > 26_000 / 4 * 3 && t().goal <= 24_000 && t().goal === Math.floor(Math.min(24_000, 12_000 * 7 * 1440 / t().took) / 100) * 100, `${t().goal}`);
  const fill = () => { w.stock(a, [[t().crop, 60000]]); assert.equal(w.do(a, { kind: 'gift', list: [[t().crop, Math.ceil((t().goal - t().given) / (F.CROPS[t().crop].water * 2))]] }), null); assert.equal(t().stage, 3); }, days = n => { for (let i = 0; i < n; i++) { w.go([], 86400); w.go(); } }, g2 = t().goal; fill(); days(2); assert.equal(t().goal, g2 * 2, 'done in no time, but never more than twice as big');
  // Nobody gives anything: after two weeks it shrinks a tenth a day, and whoever comes back can finish it. Then the next one is half as big at the least.
  const g3 = t().goal; days(12); assert.equal(t().goal, g3); days(4); assert.ok(t().goal < g3 && t().goal > g3 / 2); w.stock(a, [[t().crop, 60000]]); const some = Math.ceil(t().goal * 0.85 / (F.CROPS[t().crop].water * 2)); assert.equal(w.do(a, { kind: 'gift', list: [[t().crop, some]] }), null); assert.equal(t().stage, 2); const wet = waters(w, b)[0]; days(3); assert.equal(t().done > 0 || t().week > 3, true, 'it came down to what was there'); assert.ok(waters(w, b)[0] >= Math.min(140, wet + 32));
  days(2); assert.equal(t().week, 4); days(60); assert.equal(t().goal, 4000, 'and it never gets smaller than this');
  assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
  // What people send reads back the same, and garbage is nothing.
  for (const o of [{ kind: 'heap', field: 3, list: [[0, 300], [26, 2]] }, { kind: 'gift', list: [[7, 65535]] }, { kind: 'order', order: 2 }, { kind: 'help', to: a.address }, { kind: 'putup', thing: 5 }]) assert.deepEqual(G.opFrom(G.dataFor(o), 0n), o); assert.equal(G.opFrom('0f0001', 0n), null); assert.equal(G.opFrom('11aa', 0n), null);
  assert.match(w.do(a, { kind: 'gift', list: [[c, 0]] }), /that many/); { const op = { ...w.op(a, { kind: 'order', order: 0 }) }; void op; }
});
test('while somebody cooks for Fronk the light goes out, unless that isn’t enough', async () => {
  const { FronkNode } = await import('../src/node.js'), { FULL } = await import('../src/play.js'), cooks = (food, oven = [], ready = []) => FronkNode.prototype.cooks.call({ world: { pet: { n: 1, food: Math.round(food * FULL / 100) }, oven, tanks: new Map(), anglers: new Map() }, outlook: () => ({ ready }) });
  assert.deepEqual(cooks(50), []); assert.equal(cooks(50, [['cook', 'A', 1, null, [0, 0, 0]]])[0].enough, true); assert.equal(cooks(5, [['cook', 'A', 1, null, [0, 0, 0]]])[0].enough, false, 'a thin soup for a starving pup'); assert.equal(cooks(5, [['cook', 'A', 1, null, [10, 10, 10]]])[0].enough, true);
  assert.deepEqual(cooks(50, [['cook', 'A', 2, null, [0, 0, 0]], ['harvest', 'A', []]]), [], 'for another pup'); const [f] = cooks(1, [], [{ kind: 'feed', pet: 1, from: 'B' }]); assert.equal(f.address, 'B'); assert.equal(f.name, null); assert.match(cooks(50, [], [{ kind: 'cook', pet: 1, from: 'B', fish: 0, trophy: 0, first: 0, second: 1, third: 0 }])[0].name, /with carrot and potato/);
});

// ---------------------------------------------------------------- what came with 0.16.5
const fishFor = (w, k, species) => { const b = Buffer.alloc(2 + species.length * 54); b.writeUInt16LE(species.length, 0); species.forEach((s, i) => { const at = 2 + i * 54; b.writeInt32LE(900 + i, at); b[at + 4] = s; b.writeInt32LE(S.SPECIES[s].min + 1, at + 5); b.writeInt32LE(1, at + 9); Buffer.from(b58decode(k.address)).copy(b, at + 13); }); w.chain.appData.set(`1:${Buffer.concat([Buffer.from('t'), b58decode(k.address), Buffer.from([0])]).toString('hex')}`, b.toString('hex')); };
test('composting one fish gives water by its rarity: 12 for each plot from a rare one, 24 from an epic one or a golden crop, 60 from a legendary one', () => {
  const w = world(), [a] = w.folk, of = n => S.SPECIES.findIndex(s => s.rarity === n && s.spot >= 0); w.tile = 24; w.xp(a, xpOf(85)); fishFor(w, a, [of(2), of(3), of(4), of(4)]);
  const give = i => w.do(a, { kind: 'compost', field: 0, crop: F.NOTHING, fish: 900 + i }), first = () => waters(w, a)[0], clear = () => w.note('f', a, b => { for (let i = 0; i < 25; i++) b.writeInt32LE(0, 72 + i * 4); return 172; }), sow = crop => { clear(); assert.equal(plant(w, a, crop, 20), null); w.go(); };
  assert.deepEqual(V.COMPOST.slice(2, 5), [12, 24, 60]); sow(7); assert.equal(first(), 0); assert.equal(give(0), null); assert.equal(first(), 12); assert.equal(give(1), null); assert.equal(first(), 36); assert.equal(give(2), null); assert.equal(first(), 96);
  w.stock(a, [[11, 1]]); w.note('c', a, b => { b.writeInt32LE(1, 8 * 4); return 400; }); assert.equal(w.do(a, { kind: 'compost', field: 0, crop: 0, fish: 0 }), null); assert.equal(first(), 96 + V.GOLDEN_COMPOST);
  sow(0); assert.equal(w.do(a, { kind: 'compost', field: 0, crop: F.NOTHING, fish: -1 - of(4) }), null); assert.equal(first(), F.CROPS[0].water, 'never more than it takes'); sow(0); assert.match(give(9), /./);
});
test('a wild egg can go back for five seeds, but not one that a fronkling left', () => {
  const w = world(), [a, b] = w.folk; w.xp(a, xpOf(20)); w.note('N', a, x => { x.writeInt32LE(2, 20); x.writeInt32LE(5, 24); x.writeInt32LE(0, 28); x.writeInt32LE(6, 32); x.writeInt32LE(3, 36); return 88; });
  assert.match(w.do(b, { kind: 'setfree', egg: 5 }), /don't have that egg/); assert.match(w.do(a, { kind: 'setfree', egg: 6 }), /left to you/); assert.match(w.do(a, { kind: 'setfree', egg: 5, amount: U }), /free/); assert.equal(w.do(a, { kind: 'setfree', egg: 5 }), null);
  const g = w.games(); assert.deepEqual(g.nests.get(a.address).eggs, [{ no: 6, parent: 3 }]); assert.deepEqual(F.store(g, a.address).seeds.slice(0, 4), [0, 0, 5, 0], 'corn is the best they can grow'); assert.match(w.do(a, { kind: 'setfree', egg: 5 }), /don't have that egg/);
  assert.deepEqual(G.opFrom(G.dataFor({ kind: 'setfree', egg: 5 })), { kind: 'setfree', egg: 5 });
});
test('little races: one a day for the youngest, against wild ones, and nothing to win but a good mood', async () => {
  const { raceView, ranchView } = await import('../src/ranchview.js'), R = await import('../src/ranch.js'), w = world(3), [a, b] = w.folk, places = [0, 0, 0, 0]; let last, seen = 0;
  const herd = k => w.games().nests.get(k.address)?.herd.filter(Boolean) ?? [], z = id => w.games().fronklings.get(id), run = o => { const l = []; for (let i = 0; i < 2; i++) for (const e of w.go(i ? [] : o).events) if (e.logs) l.push(...G.eventsOf(e.logs)); return l; };
  for (const k of [a, b]) for (let i = 0; i < 3; i++) { assert.equal(w.do(k, { kind: 'egg', amount: 10n * U }), null); run([w.op(k, { kind: 'hatch', egg: w.games().nests.get(k.address).eggs[0].no })]); } const all = [a, b].flatMap(k => herd(k).map(id => [k, id])); assert.equal(all.length, 6);
  const [k0, one] = all[0]; assert.match(w.do(b, { kind: 'little', id: one }), /./, 'not somebody else’s'); assert.match(w.do(k0, { kind: 'little', id: one, amount: U }), /free/);
  for (let day = 0; day < 3; day++) {
    for (const k of [a, b]) w.stock(k, [[0, 500]]); for (const [k, id] of all) for (let i = 0; i < 3; i++) if (z(id).full < 900) w.do(k, { kind: 'nourish', id, food: 0, trophy: 0 });
    for (const [k, id] of all) {
      const was = R.asOf(z(id), w.chain.height), had = w.chain.balance(k.address), l = run([w.op(k, { kind: 'little', id })]), e = l.find(x => x.type === 'littlerun'), now = z(id); assert.ok(e, `day ${day}`); seen++; places[e.place - 1]++; assert.deepEqual([e.address, e.id, e.of, e.race], [k.address, id, 4, id * 4 + day]);
      assert.equal(had - w.chain.balance(k.address), C.FEE, 'only the fee'); assert.ok(now.mood > was.mood || now.mood >= 995); assert.ok(was.energy - now.energy > 50 && was.energy - now.energy <= 60 || was.energy === 1000); assert.deepEqual([now.races, now.wins, now.points, now.stats], [was.races, was.wins, was.points, was.stats]); assert.match(w.do(k, { kind: 'little', id }), /one race a day/);
      const world_ = new Proxy(w.chain, { get: (t, p) => { const g = w.games(); return p in g && g[p] !== undefined ? g[p] : typeof t[p] === 'function' ? t[p].bind(t) : t[p]; } }), node = { world: world_, newest: true, newRules: true, nameOf: () => null, mine: x => x === k.address, outlook: () => ({ chain: world_, ready: [] }), wallets: [{ address: k.address }], journal: new Map() };
      const v = raceView(node, e.race, true), q = v.heats[0].find(x => x.id === id), c = ranchView(node, k.address).herd.find(x => x.id === id).little; assert.equal(v.heats[0].length, 4); assert.equal(q.place, e.place); assert.equal(v.heats[0].filter(x => x.wild && x.stage === 0).length, 3); assert.deepEqual([c.open, c.ran, c.run.place, c.run.no], [true, true, e.place, e.race]);
      last = c;
    }
    assert.equal(w.games().races.size, [...w.games().races.keys()].filter(n => n < 1000).length); assert.equal(w.games().littles.size, 6, 'only the last one is kept'); while (R.ageOf(z(one), w.chain.height) === day) w.go(); for (let i = 0; i < 12; i++) w.go();
  }
  assert.equal(last.next, null); assert.match(w.do(k0, { kind: 'little', id: one }), /big enough/); assert.equal(seen, 18); console.log(`# places ${places}`);
  assert.equal(w.do(k0, { kind: 'goodbye', id: one }), null); assert.equal(w.games().littles.size, 5); assert.deepEqual(G.opFrom(G.dataFor({ kind: 'little', id: 7 }), 0n), { kind: 'little', id: 7 }); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
});
test('a season’s cup: whoever goes up the mountain keeps a cup or a ribbon for it, two at most', () => {
  const w = world(13), folk = w.folk, herd = k => w.games().nests.get(k.address).herd.filter(Boolean), z = id => w.games().fronklings.get(id);
  const hatch = l => { w.go(l.map(k => w.op(k, { kind: 'egg', amount: 10n * U }))); w.go(l.map(k => w.op(k, { kind: 'hatch', egg: w.games().nests.get(k.address).eggs[0].no }))); w.go(); w.go(); };
  hatch(folk); hatch(folk.slice(0, 1)); const two = herd(folk[0]); assert.equal(two.length, 2); w.go([w.op(folk[0], { kind: 'little', id: two[0] })]); w.go(); const ran = z(two[0]).little; assert.ok(ran & 1);
  const feed = () => { for (const k of folk) w.stock(k, [[1, 50]]); const g = w.games(); w.go(folk.map(k => [k, g.nests.get(k.address).herd.filter(Boolean)]).flatMap(([k, l]) => l.slice(-1).map(id => w.op(k, { kind: 'nourish', id, food: 1, trophy: 0 })))); };
  for (const till = z(two[1]).born + 3 * 1108 + 1; w.chain.height < till;) { feed(); for (let i = 0; i < 300; i++) w.go(); }
  const fights = () => { feed(); const l = folk.map((k, i) => [k, herd(k)[i ? 0 : 1]]), no = w.games().ranch.bout, made = w.go(l.map(([k, id]) => w.op(k, { kind: 'fight', id, plan: [0, 1, 2, 0, 1, 2], amount: U / 2n }))); assert.deepEqual(made.events.filter(x => x.type === 'app failed').map(x => x.why), []); while (w.games().ranch.bout === no) w.go(); };
  const end = () => { w.note('D', null, b => { b.writeInt32LE(29, 28); return 72; }); const l = []; const no = w.games().calendar.season; for (let i = 0; w.games().calendar.season === no; i++) for (const e of w.go([], i ? 78 : 86400).events) { if (e.type === 'app failed') assert.fail(e.why); if (e.logs) l.push(...G.eventsOf(e.logs)); } return l; };
  for (const season of [1, 2]) {
    fights(); const l = end(), won = l.filter(e => e.type === 'cup'), got = l.filter(e => e.type === 'champion'); assert.equal(won.length, 10); assert.equal(got.length, 10); assert.deepEqual(got.map(e => e.address), won.map(e => e.address)); assert.deepEqual(got.map(e => e.place).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); assert.ok(got.every(e => e.no === season));
    for (const e of got) { const best = Math.max(...herd({ address: e.address }).map(id => z(id).points)); assert.equal(z(e.id).points, best); assert.deepEqual(z(e.id).cups.at(-1), { place: e.place, no: season }); assert.ok(z(e.id).cups.length <= season); }
  }
  assert.ok([...w.games().fronklings.values()].some(x => x.cups?.length === 2), 'somebody won twice'); assert.equal(z(two[0]).cups, undefined, 'the one that did nothing gets nothing'); assert.equal(z(two[0]).little, ran);
});
test('the battle pot: 30% of every move, a ticket each, and one wins it all at midnight', () => {
  const w = world(6), { folk, chain } = w, mine = new Map(), won = []; let moves = 0;
  const side = k => { for (const n of [0, 1]) if (sideOf(k.address) === n) return n; }, turn = () => { const b = w.games().battle; if (!b || b.on.some(x => !x)) return w.go(); const k = folk.find(x => side(x) === b.side && !b.moves.some(m => m[0] === x.address)); if (!k) return w.go(); const why = w.do(k, { kind: 'move', turn: b.turn, monster: b.on[b.side].m, move: moves % 4, amount: U }); if (!why) { moves++; mine.set(k.address, (mine.get(k.address) ?? 0) + 1); } };
  while (moves < 30) turn(); const g = w.games(); assert.equal(g.fightPot.tickets, 30); assert.equal(g.fightPot.amount, 30n * U * 30n / 100n); assert.deepEqual([...g.fightPot.of].sort(), [...mine].sort());
  const had = new Map(folk.map(k => [k.address, chain.balance(k.address)])), end = w.go([], 86400); let said = G.eventsOf(end.events.flatMap(e => e.logs ?? []), {}); if (!said.some(e => e.type === 'fightpot')) said = G.eventsOf(w.go().events.flatMap(e => e.logs ?? []), {});
  const e = said.find(x => x.type === 'fightpot'); assert.ok(e, 'drawn'); assert.deepEqual([e.amount, e.points, e.of], [String(9n * U), mine.get(e.address), 30]); assert.equal(chain.balance(e.address) - had.get(e.address), 9n * U);
  const after = w.games().fightPot; assert.deepEqual([after.amount, after.tickets, after.last.by, after.last.amount, after.last.of], [0n, 0, e.address, 9n * U, 30]);
  w.go([], 86400); w.go(); assert.equal(w.games().fightPot.last.by, e.address, 'a day without moves draws nothing'); while (moves < 31) turn(); assert.equal(w.games().fightPot.tickets, 1);
});
test('Birbshot can’t shoot without bullets, and a miss uses one too: it reloads, or tells everybody not to move', async () => {
  const { MONSTERS, whyNot } = await import('../src/battle.js'), B = MONSTERS.findLastIndex(m => m.name === 'Birbshot'), w = world(6), at = k => [0, 1].find(n => sideOf(k.address) === n); let who;
  while (!w.games().battle || w.games().battle.on.some(x => !x)) w.go();
  // Birbshot is on, with this many bullets, against something healthy; `last`, `jam` and `stuck` as in the note.
  const put = (bullets, { last = -1, jam = -1, stuck = 0 } = {}) => { while (w.games().battle.on.some(x => !x) || !w.folk.some(k => at(k) === w.games().battle.side)) w.go(); const g = w.games().battle, s = g.side; who = w.folk.find(k => at(k) === s && !g.moves.some(m => m[0] === k.address));
    w.note('b', null, b => { const m = 48 + s * 88, o = 48 + (1 - s) * 88, x = 224 + s * 60, off = g.on[s].m - b.readInt32LE(m); b.fill(0, m, m + 88); b.fill(0, x, x + 60); b.writeInt32LE(B - off, m); b.writeInt32LE(300, m + 4); b.writeInt32LE(jam, m + 60); b.writeInt32LE(last, m + 64); b.writeInt32LE(1, m + 84); b.writeInt32LE(stuck, x + 20); b.writeInt32LE(bullets, x + 56); b.fill(0, o + 8, o + 60); b.writeInt32LE(5000, o + 4); return 344; });
    const now = w.games().battle; assert.equal(now.on[s].m, B); return now; };
  const go = move => { const b = w.games().battle, page = whyNot(b, move), why = w.do(who, { kind: 'move', turn: b.turn, monster: B, move, amount: U }); assert.equal(!!why, !!page, `move ${move}: ${why} / ${page}`); if (why) { assert.match(why, /can't be used/); return page; } const s = b.side; w.go(); const x = w.games().battle.on[s]; return x?.m === B ? x.clip : null; };
  for (const [move, left] of [[0, 2], [1, 3], [3, 3]]) { put(3); assert.equal(go(move), left, `move ${move} with three bullets`); }
  put(0); assert.equal(go(0), 'Out of bullets'); assert.equal(go(2), 'Out of bullets'); assert.equal(go(1), 0, 'nobody move works');
  put(0); assert.equal(go(3), 3, 'and so does reloading');
  let hits = 0, misses = 0; for (let i = 0; i < 60 && (hits < 2 || misses < 5); i++) { const was = put(3), foe = was.on[1 - was.side].hp; assert.equal(go(2), 2, 'Point Blank uses a bullet, hit or miss'); w.games().battle.on[1 - was.side].hp < foe ? hits++ : misses++; } assert.ok(hits && misses, `${hits} hits, ${misses} misses`);
  // Made to repeat its last shot without a bullet for it: then it may do something else. And whatever jams, something is left.
  put(0, { last: 2, stuck: 3 }); assert.equal(go(2), 'Out of bullets'); assert.equal(go(3), 3); put(1, { last: 2, stuck: 3 }); assert.equal(go(3), 'It has to repeat its last move'); put(0, { last: 1, jam: 1 }); assert.equal(go(1), 'Crashed for this turn'); assert.equal(go(3), 3);
  // With nobody playing, it reloads by itself.
  const b = put(0), s = b.side; for (let i = 0; i < 40 && w.games().battle.turn === b.turn; i++) w.go(); assert.equal(w.games().battle.on[s].clip, 3);
  assert.equal(whyNot(put(0), 2, false), null, 'with the games from before it still could');
});
test('the pond: 0.1 a cast with or without bait, always for two fifths of the points', () => {
  const w = world(6), [a, b, c] = w.folk, cast = (k, o) => w.do(k, { kind: 'cast', spot: 0, tile: 12, wide: true, bait: 0, ...o }), pot = () => w.games().fishPot;
  assert.equal(cast(a, { amount: U / 10n }), null); assert.match(cast(b, { amount: U / 5n }), /price/); assert.equal(w.do(b, { kind: 'bait', bait: 1, count: 60, amount: U * 3n }), null); assert.match(cast(b, { amount: U / 4n, bait: 1 }), /price/, 'the old price with a worm'); assert.match(cast(c, { amount: U / 4n }), /price/, 'and without');
  assert.equal(cast(b, { amount: U / 10n, bait: 1 }), null); w.go();
  for (const [k, bait] of [[a, 0], [b, 1]]) { const p = pot(), had = w.chain.balance(k.address); assert.equal(w.do(k, { kind: 'casts', spot: 0, tile: 12, wide: true, bait, times: 40, amount: U / 10n * 40n + U / 100n * 39n }), null); for (let i = 0; i < 45; i++) w.go(); assert.equal(had - w.chain.balance(k.address), U / 10n * 40n + U / 100n * 40n); assert.equal(pot() - p, U / 10n * 40n * 35n / 100n); assert.ok(!w.games().runs.size); }
  assert.match(w.do(a, { kind: 'casts', spot: 0, tile: 12, wide: true, bait: 0, times: 40, amount: U / 4n * 40n + U / 100n * 39n }), /price/);
  // What fish score with and without a worm: the same small share of what the kind is worth.
  const got = [[], []]; for (let i = 0; i < 500 && (got[0].length < 12 || got[1].length < 12); i++) { const k = i % 2 ? b : a; if (i % 40 === 1) w.do(b, { kind: 'bait', bait: 1, count: 30, amount: U * 3n / 2n }); const h = w.go([w.op(k, { kind: 'cast', spot: 0, tile: 12, wide: true, bait: i % 2, amount: U / 10n })]); for (const e of G.eventsOf([...h.events, ...w.go().events].flatMap(e => e.logs ?? []), {})) if (e.type === 'fish' && e.points && !e.boon) got[i % 2].push([e.species, e.points]); }
  assert.ok(got.every(l => l.length >= 12), got.map(l => l.length).join()); const most = l => { const m = new Map(); for (const [s, p] of l) m.set(s, Math.max(m.get(s) ?? 0, p)); return m; }, [x, y] = got.map(most), both = [...x.keys()].filter(s => y.has(s)); assert.ok(both.length); for (const s of both) assert.ok(x.get(s) / y.get(s) > 0.4 && x.get(s) / y.get(s) < 2.5, `${s}: ${x.get(s)} and ${y.get(s)}`);
});
test('the box for the games update says what these games bring', async () => {
  const { GAMES_NEWS } = await import('../src/gamesnews.js'), { OLD_GAMES } = await import('../src/movein.js'); assert.equal(GAMES_NEWS.of, sha256(wasm).toString('hex'), 'the games changed: rewrite src/gamesnews.js, then put the new hash there'); assert.ok(GAMES_NEWS.brings.length);
  assert.ok(!OLD_GAMES.includes(A.piecesOf(wasm, { open: true })[0].code)); assert.equal(new Set(OLD_GAMES).size, OLD_GAMES.length);
});

// ---------------------------------------------------------------- trophies: the biggest of each kind as it is, the others only counted
const RARE = S.SPECIES.map((_, i) => i).filter(T.isCounted), SMALL = i => S.SPECIES[i].min, fishes = (w, k, l, page = 0) => { const key = `1:${Buffer.concat([Buffer.from('t'), b58decode(k.address), Buffer.from([page])]).toString('hex')}`, b = Buffer.alloc(2 + l.length * 54); b.writeUInt16LE(l.length); l.forEach(([no, kind, weight, shiny], i) => { const at = 2 + i * 54; b.writeInt32LE(no, at); b[at + 4] = kind; b.writeInt32LE(weight, at + 5); b.writeInt32LE(3, at + 9); b58decode(k.address).copy(b, at + 13); if (shiny) b.writeBigInt64LE(77n, at + 45); }); w.chain.appData.set(key, b.toString('hex')); };
const has = (w, k) => { const g = w.games(); return { shown: S.tankOf(g, k.address).map(f => [f.id, f.species, f.weight]), more: Object.fromEntries(T.loose(g, k.address).map(x => [x.species, x.many])) }; };

test('a tank from before is put in order, and the page shows it like that before the app has touched it', () => {
  const w = world(), [a, b] = w.folk, [x, y] = RARE, mythic = S.MYTHICS[0]; w.go();
  fishes(w, a, [[1, x, 500], [2, y, 900], [3, x, 800], [4, x, 800], [5, mythic, 100], [6, mythic, 90], [7, x, 100, true], [8, y, 100], ...Array.from({ length: 10 }, (_, i) => [20 + i, x, 10 + i])]); fishes(w, a, [[40, y, 950], [41, x, 5]], 1);
  const want = { shown: [[3, x, 800], [5, mythic, 100], [6, mythic, 90], [7, x, 100], [40, y, 950]], more: { [x]: 13, [y]: 2 } }; assert.deepEqual(has(w, a), want); assert.equal(T.roomTaken(w.games(), a.address), 19);
  assert.match(w.do(a, { kind: 'release', fish: 1 }), /don't have that fish/, 'that one is only counted now'); assert.deepEqual(has(w, a), want); assert.equal(w.do(a, { kind: 'release', fish: -1 - x }), null); assert.equal(w.chain.appData.get(`1:${Buffer.concat([Buffer.from('t'), b58decode(a.address), Buffer.from([1])]).toString('hex')}`), undefined, 'one page is enough');
  assert.deepEqual(has(w, a), { ...want, more: { [x]: 12, [y]: 2 } }); assert.match(w.do(a, { kind: 'release', fish: -1 - mythic }), /don't have/); assert.match(w.do(a, { kind: 'release', fish: -200 }), /don't have/); assert.match(w.do(b, { kind: 'release', fish: -1 - x }), /don't have/);
  // The copy that others start from has it all.
  const back = CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain; assert.equal(back.fingerprint, w.chain.fingerprint);
});

test('trophies that are only counted do everything the others do: compost, kitchen, ranch, presents and the market', () => {
  const w = world(), [a, b] = w.folk, x = RARE.find(i => S.SPECIES[i].rarity === 2), top = RARE.find(i => S.SPECIES[i].rarity === 4); w.tile = 24; w.xp(a, xpOf(85)); w.stock(a, [[0, 20], [24 + x, 6], [24 + top, 1]]); fishes(w, a, [[1, x, 900]]); w.go();
  assert.equal(plant(w, a, 7, 20), null); w.go(); const dry = waters(w, a), xp0 = F.farmer(w.games(), a.address).xp; assert.equal(w.do(a, { kind: 'compost', field: 0, crop: F.NOTHING, fish: -1 - x }), null); assert.deepEqual(waters(w, a).slice(0, 20), dry.slice(0, 20).map(n => n + 12)); assert.equal(has(w, a).more[x], 5);
  w.note('p', null, p => { p.writeInt32LE(40_000, 8); return w.chain.appData.get('1:70').length / 2; });
  assert.equal(w.do(a, { kind: 'cook', pet: 1, fish: F.NOTHING, trophy: -1 - x, first: 0, second: 0, third: 0 }), null); assert.equal(has(w, a).more[x], 4); assert.match(w.do(a, { kind: 'cook', pet: 1, fish: x, trophy: 0, first: 0, second: 0, third: 0 }) ?? '', /./, 'not as a small fish');
  assert.match(w.do(a, { kind: 'heap', field: 0, list: [[24 + x, 4]] }), /plain crops|small fish/); assert.match(w.do(a, { kind: 'gift', list: [[24 + x, 4]] }) ?? 'ok', /./); assert.equal(has(w, a).more[x], 4, 'the heap and the town don’t take trophies');
  assert.equal(w.do(a, { kind: 'egg', amount: 10n * U }), null); assert.equal(w.do(a, { kind: 'hatch', egg: w.games().nests.get(a.address).eggs[0].no }), null); w.go(); w.go(); const id = w.games().nests.get(a.address).herd.find(Boolean); assert.match(w.do(a, { kind: 'nourish', id, food: 20 + x, trophy: 0 }), /./, 'only as a trophy'); assert.equal(w.do(a, { kind: 'nourish', id, food: 255, trophy: -1 - x }), null); assert.equal(has(w, a).more[x], 3);
  assert.equal(w.do(a, { kind: 'givefish', fish: -1 - x, to: b.address }), null); assert.deepEqual(has(w, b), { shown: [], more: { [x]: 1 } }); assert.equal(has(w, a).more[x], 2);
  assert.match(w.do(a, { kind: 'givefish', fish: 1, to: b.address }), /yours for good/); assert.match(w.do(a, { kind: 'sell', what: 0, item: 1, price: 1_000_000 }), /yours for good/); assert.deepEqual(has(w, a).shown, [[1, x, 900]]);
});

test('the market: any number of a fish or a golden crop at once, and a buyer takes one, some or all of them', () => {
  const w = world(), [a, b, c] = w.folk, x = RARE.find(i => S.SPECIES[i].rarity === 2), F1 = 24 + 1, amount = (price, n) => BigInt(price) * BigInt(n) * 105n / 100n, stall = no => { const v = w.games().stalls.get(String(no)); return v && F.readStall(v).item; }, sell = (k, item, many, price = 1_000_000) => w.do(k, { kind: 'sell', what: T.LOT, item, many, price }), buy = (k, listing, many, price = 1_000_000) => w.do(k, { kind: 'buy', listing, many, amount: amount(price, many) }), fish = (k, i) => F.store(w.games(), k.address).fish.get(i) ?? 0;
  w.stock(a, [[F1, 50], [8 + 2, 3], [24 + x, 8], [0, 9]]); w.go();
  for (const [item, many, why] of [[F1, 0, /1 to 1,000/], [F1, 1001, /1 to 1,000/], [F1, 51, /that many/], [0, 1, /can't sell that/], [16, 1, /can't sell that/], [24 + S.MYTHICS[0], 1, /can't sell that/], [24 + 41, 1, /can't sell that/], [-1, 1, /can't sell that/], [F1, -5, /1 to 1,000/]]) assert.match(sell(a, item, many), why, `${item} x ${many}`); assert.match(sell(a, F1, 1, 5), /between/); assert.equal(fish(a, 1), 50, 'a no costs nothing');
  assert.equal(sell(a, F1, 20), null); assert.equal(fish(a, 1), 30); assert.equal(stall(1), `${F1}:20`); assert.equal(T.lotName(stall(1)), `20 ${S.SPECIES[1].name}`);
  assert.match(buy(a, 1, 1), /yourself/); assert.match(buy(b, 1, 21), /that many left/); assert.match(w.do(b, { kind: 'buy', listing: 1, many: 5, amount: amount(1_000_000, 4) }), /./, 'paid for four'); assert.match(w.do(b, { kind: 'offer', listing: 1, amount: 700_000n }), /several/);
  const before = [w.chain.balance(a.address), w.chain.balance(b.address)], supply = w.chain.supply; const made = w.go([w.op(b, { kind: 'buy', listing: 1, many: 5, amount: amount(1_000_000, 5) })]), said = made.events.flatMap(e => G.eventsOf(e.logs ?? [])).find(e => e.type === 'sold');
  assert.deepEqual([said.item, String(said.price), said.what], [`${F1}:5`, '5000000', T.LOT]); assert.equal(w.chain.balance(a.address) - before[0], 4_750_000n); assert.equal(before[1] - w.chain.balance(b.address), 5_250_000n + C.FEE); assert.equal(stall(1), `${F1}:15`); assert.equal(fish(b, 1), 5);
  // Two at once want more than there are left: the second one keeps their FRONK.
  const both = w.go([w.op(b, { kind: 'buy', listing: 1, many: 10, amount: amount(1_000_000, 10) }), w.op(c, { kind: 'buy', listing: 1, many: 10, amount: amount(1_000_000, 10) })]); assert.equal(both.events.filter(e => e.type === 'app failed').length, 1); assert.equal(fish(b, 1) + fish(c, 1), 15); assert.equal(stall(1), `${F1}:5`);
  assert.equal(w.do(c, { kind: 'buy', listing: 1, many: 5, amount: amount(1_000_000, 5) }), null); assert.equal(stall(1), undefined, 'all gone'); assert.match(buy(b, 1, 1), /gone/); assert.equal(fish(b, 1) + fish(c, 1), 20);
  // Golden crops, taking back what’s left, and an offer once there’s only one.
  assert.equal(sell(a, 8 + 2, 3), null); assert.equal(buy(b, 2, 2), null); assert.equal(F.store(w.games(), b.address).golden[2], 2); assert.equal(w.do(c, { kind: 'offer', listing: 2, amount: 700_000n }), null); assert.equal(w.do(a, { kind: 'accept', listing: 2, to: c.address, price: [...w.games().tenders.values()][0].split('|')[0] }), null); assert.equal(F.store(w.games(), c.address).golden[2], 1); assert.equal(stall(2), undefined);
  assert.equal(sell(a, F1, 30), null); assert.equal(buy(b, 3, 4), null); assert.equal(w.do(a, { kind: 'unsell', listing: 3 }), null); assert.equal(fish(a, 1), 26); assert.equal(w.games().yards.size >= 0 && w.chain.supply < supply, true, '5% from each side is gone');
  // Bought trophies are only counted, and a hundred is still the limit.
  assert.equal(sell(a, 24 + x, 8), null); w.stock(b, [[24 + x, 95]]); assert.match(buy(b, 4, 6), /more trophies than/); assert.equal(buy(b, 4, 5), null); assert.deepEqual(has(w, b), { shown: [], more: { [x]: 100 } }); assert.equal(buy(c, 4, 3), null);
  const back = CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain; assert.equal(back.fingerprint, w.chain.fingerprint);
});

test('trophies that were for sale before can still be bought or taken back, but only shiny ones stay as they are', () => {
  const w = world(), [a, b] = w.folk, x = RARE.find(i => S.SPECIES[i].rarity === 2), put = (no, kind, weight, shiny) => { const key = Buffer.alloc(5); key[0] = 77; key.writeInt32LE(no, 1); const s = Buffer.alloc(99); s.writeBigInt64LE(1_000_000n, 0); s.writeInt32LE(w.chain.height, 8); b58decode(a.address).copy(s, 13); s.writeInt32LE(500 + no, 45); s[49] = kind; s.writeInt32LE(weight, 50); s.writeInt32LE(3, 54); b58decode(a.address).copy(s, 58); if (shiny) s.writeBigInt64LE(77n, 90); w.chain.appData.set(`1:${key.toString('hex')}`, s.toString('hex')); };
  w.go(); put(90, x, 800); put(91, x, 900, true); put(92, x, 700); for (const no of [90, 91]) assert.equal(w.do(b, { kind: 'buy', listing: no, amount: 1_050_000n }), null, `${no}`); assert.deepEqual(has(w, b), { shown: [[591, x, 900]], more: { [x]: 1 } }); assert.equal(w.do(a, { kind: 'unsell', listing: 92 }), null); assert.deepEqual(has(w, a), { shown: [[592, x, 700]], more: {} });
});

test('a hundred trophies for everybody: presents and the market stop there, and a catch pushes out the most common one', () => {
  const w = world(), [a, b] = w.folk, x = RARE.find(i => S.SPECIES[i].rarity === 2), top = RARE.find(i => S.SPECIES[i].rarity === 4); w.stock(b, [[24 + x, 60], [24 + top, 38]]); fishes(w, b, [[1, x, 900], [2, x, 900, true]]); w.stock(a, [[24 + x, 5]]); w.go();
  assert.equal(T.roomTaken(w.games(), b.address), 99); assert.equal(w.do(a, { kind: 'givefish', fish: -1 - x, to: b.address }), null); assert.match(w.do(a, { kind: 'givefish', fish: -1 - x, to: b.address }), /all the trophies/); assert.equal(w.do(a, { kind: 'sell', what: T.LOT, item: 24 + x, many: 1, price: 1_000_000 }), null); const no = Number([...w.games().stalls.keys()][0]); assert.match(w.do(b, { kind: 'buy', listing: no, amount: 1_050_000n }), /more trophies than/); assert.equal(has(w, a).more[x], 3);
  assert.equal(w.do(b, { kind: 'release', fish: -1 - top }), null); assert.equal(w.do(b, { kind: 'buy', listing: no, amount: 1_050_000n }), null); assert.equal(T.roomTaken(w.games(), b.address), 100);
  // Fishing on, with every place open, until something rare bites. There are never more than a hundred, and it's always one of the most common kind that goes.
  w.note('a', b, n => { n[24] = 5; n.writeInt32LE(1, 28); n.writeInt32LE(-1, 40); return 104; }); let rare = 0; const were = has(w, b);
  for (let i = 0; i < 1500 && rare < 12; i++) { const at = w.tile, made = w.go([C.makeOp(b, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor({ kind: 'cast', spot: 4, tile: 7, wide: false, bait: 0 }), amount: S.CAST_PRICE, nonce: w.chain.nonces.get(b.address) ?? 0 }, w.chain.id, C.FEE, true)]); void at; w.tile = 7; for (const e of made.events.flatMap(e => G.eventsOf(e.logs ?? []))) if (e.type === 'fish' && T.isCounted(e.species)) rare++; assert.equal(T.roomTaken(w.games(), b.address), 100); }
  const now = has(w, b); assert.ok(rare >= 12, `${rare} rare ones`); assert.ok(now.more[top] >= were.more[top], 'legendary ones stay'); assert.ok(Object.entries(now.more).filter(([k]) => S.SPECIES[k].rarity === 2).reduce((n, [, m]) => n + m, 0) < 61);
});

test('of the water that was compost a tenth counts, for the plants that got it, and nothing carries over to another harvest', () => {
  const w = world(), [a, b, c] = w.folk, bring = k => { const x = F.farmer(w.games(), k.address); assert.equal(w.do(k, { kind: 'farm', crop: F.NOTHING, mask: F.toMask([]) }), null); const y = F.farmer(w.games(), k.address); assert.equal(y.xp - x.xp, y.points - x.points); return [y.harvested - x.harvested, y.points - x.points]; };
  w.tile = 24; for (const k of [a, b, c]) { w.xp(k, xpOf(20)); w.stock(k, [[0, 5000], [13, 3], [18, 400]]); w.note('f', k, n => { n.writeInt32LE(w.chain.height + 5000, 32); return n.length; }); }
  // Corn that was only just planted, all compost: 25 times 16, and a tenth of that. Again and again it's the same.
  const corn = (k, field) => w.do(k, { kind: 'farm', crop: 2, mask: F.toMask(Array.from({ length: 24 }, (_, i) => field * 25 + i)), amount: 80_000n * 24n });
  for (let i = 0; i < 3; i++) { assert.equal(corn(a, 0), null); assert.equal(w.do(a, { kind: 'heap', field: 0, list: [[0, 300]] }), null); assert.deepEqual(bring(a), [24, 24 * 16 - Math.floor(24 * 16 * 9 / 10)]); }
  // Too little to ripen them. Something else brought in meanwhile counts in full, and these count by what each got.
  assert.equal(corn(b, 0), null); assert.equal(w.do(b, { kind: 'farm', crop: 0, mask: F.toMask([25, 26, 27]), amount: 20_000n * 3n }), null); assert.equal(w.do(b, { kind: 'compost', field: 0, crop: F.NOTHING, fish: -1 - RARE.find(i => S.SPECIES[i].rarity === 2) }) === null || w.do(b, { kind: 'heap', field: 0, list: [[0, 150]] }) === null, true);
  const water = n => { for (const t of [0, 1, 2]) { w.tile = t; for (let i = 0; i < n; i++) w.go(); } w.tile = 24; }; water(4); const [many, points] = bring(b); assert.equal(many >= 3, true); assert.ok(points >= 12, `${points}: three carrots in the rain are 12`);
  // And what 0.17.2's games wrote down is forgotten.
  w.note('(', c, n => { n.writeInt32LE(900, 68); return 72; }); assert.equal(w.do(c, { kind: 'farm', crop: 0, mask: F.toMask([0, 1, 2]), amount: 20_000n * 3n }), null); water(4); assert.deepEqual(bring(c), [3, 12]);
});

test('levels: one curve for all three, every rod has its own, and fishing counts what was caught in seasons before', () => {
  assert.deepEqual([10, 20, 30, 40, 50, 99].map(n => NEED[n]), [351, 5063, 24121, 73015, 172392, 2391537]); assert.ok(NEED.every((n, i) => i < 2 || n > NEED[i - 1]));
  const w = world(), [a] = w.folk, fished = n => w.note('a', a, b => { b.writeBigInt64LE(BigInt(n), 96); return 104; }), price = [...Array(6).keys()].slice(1).map(S.rodPrice); fished(NEED[10] * CATCH - 1); w.go(); assert.equal(fishWay(w.games(), a.address).level, 9);
  for (const [i, level] of [10, 20, 30, 40, 50].entries()) { fished(NEED[level] * CATCH - 1); assert.match(w.do(a, { kind: 'rod', level: i + 2, amount: price[i] }), /higher fishing level/); fished(NEED[level] * CATCH); assert.equal(fishWay(w.games(), a.address).level, level); assert.equal(w.do(a, { kind: 'rod', level: i + 2, amount: price[i] }), null, `rod ${i + 2}`); }
  assert.equal(S.angler(w.games(), a.address).rod, 6);
});

test('a gift that goes over the town’s goal counts in full', () => {
  const w = world(), [a, b] = w.folk; w.go(); w.note(')', null, n => { n.writeInt32LE(12000, 12); return 60; }); const t = w.games().town; assert.equal(t.goal, 12000); const c = (t.crop + 1) % 8, worth = V.worth(c), need = Math.ceil(t.goal / worth); w.stock(a, [[c, need + 200]]); w.stock(b, [[c, 200]]);
  const f0 = F.farmer(w.games(), a.address).xp; assert.equal(w.do(a, { kind: 'gift', list: [[c, need + 100]] }), null); const f1 = F.farmer(w.games(), a.address).xp; assert.equal(f1 - f0, (need + 100) * worth / 2); assert.equal(w.games().town.given >= t.goal, true);
  assert.match(w.do(b, { kind: 'gift', list: [[c, 100]] }), /until tomorrow/); assert.equal(F.store(w.games(), b.address).crops[c], 200, 'nothing is lost');
});

test('every cast somebody ever made comes out of the full history, page by page', async () => {
  const { Shelf } = await import('../src/shelf.js'), { shownBlock } = await import('../src/suite.js'), os = await import('node:os'), path = await import('node:path'), { FronkNode } = await import('../src/node.js');
  const w = world(), [a, b] = w.folk, all = [], cast = k => C.makeOp(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor({ kind: 'cast', spot: 0, tile: 7, wide: true, bait: 0 }), amount: S.CAST_PRICE * 2n / 5n, nonce: w.chain.nonces.get(k.address) ?? 0 }, w.chain.id, C.FEE, true);
  for (let i = 0; i < 260; i++) all.push(w.go(i % 3 ? [cast(a), ...(i % 5 ? [] : [cast(b)])] : [])); const own = all.flatMap(x => (shownBlock(x, 1).events ?? []).filter(e => e.type === 'fish' && e.address === a.address).map(() => x.height)).reverse(); assert.ok(own.length > 150);
  const shelf = new Shelf(fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-shelf-')), 'x'); shelf.addViews(all); const node = { suite: 1, world: { refishFrom: 0 }, ask: async (what, { address, before, n, suite, only }) => shelf.past(address, before ?? Infinity, n, x => shownBlock(x, suite), only) }, got = []; let before; do { const x = await FronkNode.prototype.castsBefore.call(node, a.address, before); assert.ok(x.rows.length <= 101); got.push(...x.rows); before = x.more; } while (before);
  assert.deepEqual(got.map(x => x.height), own); assert.ok(got.some(x => x.name && x.size && x.points > 0) && got.every(x => x.spot === S.SPOTS[0].name && x.square !== null)); await assert.rejects(FronkNode.prototype.castsBefore.call(node, 'nobody'), /full address/);
  // The collection's biggest ones come from there too, once for each wallet.
  const kept = {}; Object.assign(node, { catches: {}, past: { have: 1, since: 0 }, historian: {}, mine: x => x === a.address, store: { read: (_, d) => d, write: (n, v) => { kept[n] = v; } } }); await FronkNode.prototype.fillCatches.call(node, a.address); await FronkNode.prototype.fillCatches.call(node, b.address); assert.deepEqual(kept['catches-full.json'], [a.address]);
  const kinds = new Map(); for (const x of got) if (x.name) kinds.set(x.species, (kinds.get(x.species) ?? 0) + 1); for (const [k, n] of kinds) { const l = node.catches[a.address][k]; assert.ok(l.length === n || l.length === 10, `${k}: ${l.length} of ${n}`); assert.ok(l.every((x, i) => !i || l[i - 1][0] >= x[0])); }
});

// ---------------------------------------------------------------- Fronk's trips
test('a trip: everybody packs, he leaves for a day, writes home halfway, and those who packed get keepsakes', async () => {
  const P = await import('../src/trips.js'), R = await import('../src/ranch.js'), w = world(), [a, b, c] = w.folk, x = RARE.find(i => S.SPECIES[i].rarity === 2), top = RARE.find(i => S.SPECIES[i].rarity === 4), t = () => w.games().trip, set = l => w.note('.', null, n => { for (const [i, v] of l) n.writeInt32LE(v, i * 4); return 64; }), pack = (k, list) => w.do(k, { kind: 'pack', list }), bag = k => P.bagOf(w.games(), k.address);
  w.go(); assert.deepEqual([t().no, t().size, t().given, t().left], [1, 750, 0, 0]); w.stock(a, [[24 + x, 90], [24 + top, 9], [8 + 1, 4], [0, 50], [24 + 1, 5]]); w.stock(b, [[24 + top, 60]]); fishes(w, a, [[1, x, 900]]);
  for (const [list, why] of [[[[0, 1]], /only trophies/], [[[24 + 1, 1]], /only trophies/], [[[24 + S.MYTHICS[0], 1]], /only trophies/], [[[24 + x, 91]], /that many/], [[[16, 1]], /only trophies/], [[[24 + 60, 1]], /only trophies/]]) assert.match(pack(a, list), why); assert.equal(has(w, a).more[x], 90, 'nothing is lost when it says no');
  assert.equal(pack(a, [[24 + x, 75], [8 + 1, 2]]), null); assert.deepEqual([t().given, t().packers, bag(a).points], [81, 1, 81]); assert.equal(has(w, a).more[x], 15); assert.deepEqual(has(w, a).shown, [[1, x, 900]]); assert.equal(pack(a, [[24 + top, 1]]), null); assert.deepEqual([t().given, t().packers, bag(a).points], [91, 1, 91]);
  // The bag is smaller here, so that it can be filled. Only what still fits goes in.
  set([[1, 500]]); const food = () => w.games().pet.food; let eaten = food(); assert.equal(pack(b, [[24 + top, 60]]), null); assert.equal(has(w, b).more[top], 19, '41 were enough'); assert.equal(t().given, 501); assert.ok(t().left > 0 && !t().card); assert.equal(bag(b).points, 410); assert.match(pack(a, [[24 + x, 1]]), /away/);
  const g0 = w.games().trips.get(1); assert.deepEqual([g0.place, g0.packers, g0.size, g0.pup, g0.socks, g0.called], [0, 2, 500, 1, false, null]); assert.equal(g0.look, w.games().auction.look); assert.equal(g0.hat, w.games().auction.no);
  eaten = food(); assert.match(w.do(c, { kind: 'feed', pet: 1, amount: U / 2n }), /away/); w.go([], 40_000); assert.equal(food(), eaten, 'he isn’t hungry on the way'); assert.equal(w.games().trips.get(1).place, 0, 'no postcard yet'); assert.equal(P.goodDay(w.games()), null);
  w.go([], 5000); const card = w.games().trips.get(1); assert.ok(card.place >= 1 && card.place <= 6); assert.ok(P.goodDay(dressedLike(w))); const A = bag(a), B = bag(b), base = card.place - 1; assert.equal(A.charms.reduce((n, v) => n + v, 0) >= 1, true); assert.equal(B.charms[base] === 8 || B.charms[base] === 9, true, '410 points are eight, and maybe one more');
  // What the page works out is what the app hands out, whenever somebody looks.
  w.stock(b, [[24 + top, 1]]); const mine = [...A.charms]; w.note('-', a, n => { for (const i of [0, 1, 2, 3]) n.writeInt32LE(4, 8 + (base + i * 6) * 4); return 104; }); const now = bag(a).charms; assert.equal(now[base], mine[base] + 4);
  assert.equal(w.do(a, { kind: 'combine', charm: base + 1 }), null); assert.deepEqual([bag(a).charms[base], bag(a).charms[base + 6]], [mine[base] + 1, 5]); assert.equal(w.do(a, { kind: 'combine', charm: base + 7 }), null); assert.equal(w.do(a, { kind: 'combine', charm: base + 13 }), null); assert.deepEqual([1, 2, 3].map(i => bag(a).charms[base + i * 6]), [2, 2, 5]); assert.equal(w.games().bags.get(a.address).trip, 0, 'handed out now'); assert.match(w.do(a, { kind: 'combine', charm: base + 19 }), /nothing better/); assert.match(w.do(a, { kind: 'combine', charm: 0 }), /nothing better/); assert.match(w.do(c, { kind: 'combine', charm: 1 }), /that many/); assert.match(w.do(c, { kind: 'combine', charm: 25 }), /nothing better/);
  // Home again, a day of rest, and a bag that fits how long this one took: no time at all, so twice as big.
  w.go([], 45_000); assert.equal(t().left, 0); assert.equal(t().no, 2); assert.equal(t().size, 1000); assert.match(pack(b, [[24 + top, 1]]), /at home today/); assert.equal(w.games().pet.n, 1); w.go([], 80_000); assert.ok(t().opens); w.go([], 7000); assert.equal(t().opens, 0); assert.equal(pack(b, [[24 + top, 1]]), null); assert.deepEqual([bag(b).trip, bag(b).points], [2, 10]);
  // Nobody packs any more: after ten days it shrinks a little every day.
  w.pet?.(); for (let i = 0; i < 13; i++) { w.go([], 86_400); w.note('p', null, p => { p.writeInt32LE(50_000, 8); return w.chain.appData.get('1:70').length / 2; }); } assert.ok(t().size < 1000 && t().size > 500, `${t().size}`); w.go(); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
  for (const o of [{ kind: 'pack', list: [[26, 300], [8, 1]] }, { kind: 'charm', id: 7, charm: 18 }, { kind: 'combine', charm: 4 }]) assert.deepEqual(G.opFrom(G.dataFor(o), 0n), o); void R;
});
const dressedLike = w => ({ ...w.games(), last: w.chain.last });

test('keepsakes: one at a time, back in the drawer when it’s taken off or the fronkling goes, sold like everything else', async () => {
  const P = await import('../src/trips.js'), R = await import('../src/ranch.js'), w = world(), [a, b] = w.folk, bag = k => P.bagOf(w.games(), k.address).charms, z = id => w.games().fronklings.get(id); w.go();
  for (const k of [a, b]) { assert.equal(w.do(k, { kind: 'egg', amount: 10n * U }), null); assert.equal(w.do(k, { kind: 'hatch', egg: w.games().nests.get(k.address).eggs[0].no }), null); } w.go(); w.go(); const id = w.games().nests.get(a.address).herd.find(Boolean), other = w.games().nests.get(b.address).herd.find(Boolean); w.note('-', a, n => { n.writeInt32LE(5, 8); n.writeInt32LE(1, 8 + 19 * 4); return 104; }); assert.deepEqual([1, 7, 13, 19].map(c => [P.charmOf(c).name, P.charmOf(c).by]), [['Seashell', 4], ['Fine seashell', 7], ['Grand seashell', 9], ['Royal seashell', 10]]);
  assert.match(w.do(a, { kind: 'charm', id: other, charm: 1 }), /your fronkling/); assert.match(w.do(a, { kind: 'charm', id, charm: 2 }), /that many/); assert.match(w.do(a, { kind: 'charm', id, charm: 25 }), /no such/); assert.match(w.do(b, { kind: 'charm', id: other, charm: 1 }), /that many/); assert.equal(bag(a)[0], 5);
  const before = R.able({ ...z(id) }, 1); assert.equal(w.do(a, { kind: 'charm', id, charm: 1 }), null); assert.equal(z(id).charm, 1); assert.equal(bag(a)[0], 4); assert.equal(R.able(z(id), 1), Math.floor(z(id).stats[1] * (100 + R.bonus(z(id), 1) + 4) / 100)); assert.ok(R.able(z(id), 1) >= before); assert.equal(R.charmed(z(id), 0), 0);
  assert.equal(w.do(a, { kind: 'charm', id, charm: 20 }), null); assert.deepEqual([z(id).charm, bag(a)[0], bag(a)[19]], [20, 5, 0]); assert.equal(R.charmed(z(id), 4), 10); assert.deepEqual([2, 8, 14, 20].map(charm => R.charmed({ charm }, 4)), [4, 7, 9, 10]); assert.equal(w.do(a, { kind: 'charm', id, charm: 0 }), null); assert.deepEqual([z(id).charm, bag(a)[19]], [undefined, 1]); assert.equal(w.do(a, { kind: 'charm', id, charm: 0 }), null, 'taking off nothing does nothing');
  assert.equal(w.do(a, { kind: 'sell', what: T.LOT, item: 201, many: 3, price: 1_000_000 }), null); assert.equal(bag(a)[0], 2); const no = Number([...w.games().stalls.keys()].at(-1)); assert.equal(T.lotName(F.readStall(w.games().stalls.get(String(no))).item), '3 Seashell'); assert.equal(w.do(b, { kind: 'buy', listing: no, many: 2, amount: 2_100_000n }), null); assert.equal(bag(b)[0], 2); assert.equal(w.do(a, { kind: 'unsell', listing: no }), null); assert.equal(bag(a)[0], 3); assert.match(w.do(a, { kind: 'sell', what: T.LOT, item: 225, many: 1, price: 1_000_000 }), /can't sell/); assert.match(w.do(a, { kind: 'sell', what: T.LOT, item: 200, many: 1, price: 1_000_000 }), /can't sell/);
  assert.equal(w.do(b, { kind: 'charm', id: other, charm: 1 }), null); assert.equal(bag(b)[0], 1); assert.equal(w.do(b, { kind: 'goodbye', id: other }), null); assert.equal(bag(b)[0], 2, 'it stays with you'); assert.match(w.do(b, { kind: 'charm', id: other, charm: 1 }), /your fronkling/); assert.equal(bag(b)[0], 2);
});

test('six good days: more bites, better rest, two tickets, more gold, shiny eggs and lucky drills, each for a day', async () => {
  const P = await import('../src/trips.js'), R = await import('../src/ranch.js'), w = world(), [a, b] = w.folk, good = place => w.note('.', null, n => { n.writeInt32LE(place, 13 * 4); n.writeInt32LE(Math.floor(w.chain.last.time / 60) + 1440, 12 * 4); if (place === 2) { n.writeInt32LE(w.chain.height, 40); n.writeInt32LE(w.chain.height + 1108, 44); } return 64; }); w.go();
  // The city, and what a day without it is like
  const move = k => { const g = w.games().battle; return { kind: 'move', turn: g.turn, monster: g.on[g.side].m, move: 0, amount: U }; }, tickets = () => w.games().fightPot?.tickets ?? 0, play = () => { for (let i = 0; i < 40; i++) { const n = tickets(), m = w.games().battle; if (!m.on[m.side]) { w.go(); continue; } for (const k of w.folk) { w.go([C.makeOp(k, { kind: 'play', app: 1, block: w.chain.height + 1, steps: 1000, most: 100000, data: G.dataFor(move(k)), amount: U, nonce: 0 }, w.chain.id, C.FEE, true)]); if (tickets() > n) return tickets() - n; } } return 0; }; assert.equal(play(), 1); good(3); assert.equal(play(), 2); w.go(); w.go();
  // Rest: twice as much, and never for more than that day, the page and the app alike
  assert.equal(w.do(a, { kind: 'egg', amount: 10n * U }), null); assert.equal(w.do(a, { kind: 'hatch', egg: w.games().nests.get(a.address).eggs[0].no }), null); w.go(); w.go(); const id = w.games().nests.get(a.address).herd.find(Boolean), tire = () => w.note('Z', null, () => 0), key = `1:${Buffer.concat([Buffer.from('Z'), (() => { const n = Buffer.alloc(4); n.writeInt32LE(id); return n; })()]).toString('hex')}`; w.chain.appData.delete('1:5a'); void tire;
  const low = () => { const n = Buffer.from(w.chain.appData.get(key), 'hex'); n.writeInt32LE(100, 34 * 4); w.chain.appData.set(key, n.toString('hex')); }, energy = () => R.asOf(w.games().fronklings.get(id), w.chain.height).energy; low(); const e0 = energy(), h0 = w.chain.height; for (let i = 0; i < 60; i++) w.go(); const slow = energy() - e0; low(); w.do(a, { kind: 'cuddle', id }); low(); good(2); const e1 = energy(); for (let i = 0; i < 60; i++) w.go(); const quick = energy() - e1; assert.ok(quick >= slow * 2 - 2 && quick <= slow * 2 + 2, `${quick} for ${slow}`); assert.ok(h0 > 0); const said = energy(); assert.equal(w.do(a, { kind: 'bed', id, on: true }), null); assert.ok(Math.abs(w.games().fronklings.get(id).energy - said) <= 3, 'the app agrees');
  // Every drill is lucky at the mine
  assert.equal(w.do(a, { kind: 'bed', id, on: false }), null); good(6); let lucky = 0; for (let i = 0; i < 5; i++) { low(); const n = Buffer.from(w.chain.appData.get(key), 'hex'); n.writeInt32LE(900, 34 * 4); w.chain.appData.set(key, n.toString('hex')); assert.equal(w.do(a, { kind: 'drill', id, stat: 0, hard: false, amount: R.DRILL }), null); const ev = w.go().events.flatMap(e => G.eventsOf(e.logs ?? [])).find(e => e.type === 'drill'); lucky += ev.lucky ? 1 : 0; } assert.equal(lucky, 5);
  assert.deepEqual(P.PLACES.map(p => p.stat), R.CHARM_FOR); void b;
});

test('random orders of every kind: nothing goes missing, nothing below zero, and the app always answers', () => {
  const w = world(6), rounds = Number(process.env.FUZZ ?? 250); let q = Number(process.env.SEED ?? 11); const r = n => { q = q * 48271 % 2147483647; return q % n; }, n16 = n => [n & 255, n >> 8], n32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n | 0); return [...b]; }; w.go(); const why = {};
  for (const k of w.folk) { w.xp(k, xpOf(60)); w.stock(k, Array.from({ length: 65 }, (_, i) => [i, i >= 24 && S.SPECIES[i - 24]?.rarity >= 5 ? 0 : r(60)])); w.note('-', k, n => { for (let i = 0; i < 24; i++) n.writeInt32LE(r(7), 8 + i * 4); return 104; }); }
  const id = () => n32(r(12) ? 1 + r(14) : [-1, 0, 2147483647, -2147483648][r(4)]), code = () => (r(8) ? r(65) : r(256)), some = () => Array.from({ length: 1 + r(4) }, () => [code(), ...n16(r(6) ? r(30) : r(65536))]).flat();
  const make = [() => [64, ...some()], () => [65, ...id(), r(30)], () => [66, r(30)], () => [15, r(6), ...some()], () => [19, ...some()], () => [16, r(4)], () => [17, ...b58decode(w.folk[r(6)].address)], () => [18, r(10)], () => [12, r(6), r(12), ...n32(-1 - r(41))], () => [30, 4, ...n32(r(3) ? r(65) : 195 + r(35)), ...n32(1 + r(9) * 1e6), 0, 0, 0, 0, ...n32(r(20))], () => [32, ...n32(1 + r(60)), ...n32(1 + r(8))], () => [31, ...n32(1 + r(60))], () => [50], () => [51, ...id()], () => [58, ...id()], () => [63, ...id()], () => [54, ...id(), r(7), r(2)], () => [59, ...id(), r(2)], () => [14, ...n32(1), code(), ...n32(-1 - r(41)), r(20), r(20), r(20)], () => [r(70), ...Array.from({ length: r(40) }, () => r(256))]];
  for (let i = 0; i < rounds; i++) {
    const ops = w.folk.map(k => { const b = make[r(make.length)](), at = b[0]; const amount = at === 50 ? 10n * U : at === 54 ? U / 10n : at === 32 ? BigInt(1 + r(9)) * 1_050_000n * BigInt(1 + r(8)) : at === 18 ? BigInt(V.THINGS[b[1]]?.price ?? 0) : r(20) ? 0n : BigInt(r(1000)) * 10_000n; return C.makeOp(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: Buffer.from(b).toString('hex'), amount, nonce: w.chain.nonces.get(k.address) ?? 0 }, w.chain.id, C.FEE, true); });
    const made = w.go(ops, r(5) ? 78 : 4000); for (const e of made.events) if (e.type === 'app failed') why[e.why] = (why[e.why] ?? 0) + 1; else assert.notEqual(e.type, 'app asleep', JSON.stringify(e));
    if (i % 10) continue; const g = w.games(); for (const k of w.folk) { const s = F.store(g, k.address); for (const n of [...s.crops, ...s.golden, ...s.fish.values(), ...(g.bags.get(k.address)?.charms ?? [])]) assert.ok(n >= 0 && n < 1e6, `${n}`); assert.ok(T.roomTaken(g, k.address) >= 0); }
    const pots = g.fishPot + g.seasonPot + g.harvestPot + g.growPot + g.cupPot + g.prizePot + (g.fightPot?.amount ?? 0n) + (g.auction?.bid ?? 0n), purse = w.chain.balance(A.readApp(w.chain, 1).address); assert.ok(purse >= pots, `${purse} for pots of ${pots}`);
    let sum = 0n; for (const m of [w.chain.balances, w.chain.locked]) for (const n of m.values()) sum += n; for (const a of w.chain.waiting.keys()) sum += w.chain.waitingSum(a); assert.ok(sum <= w.chain.supply);
  }
  assert.ok(!Object.keys(why).some(x => /trap|unreachable|out of (bounds|memory)|steps|crash/i.test(x)), JSON.stringify(why)); if (process.env.FUZZ) console.log(JSON.stringify(why)); w.go(); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
});

test('spare Mythics: the biggest stays, the others can be sold and given away, as the fish they are', () => {
  const w = world(), [a, b, c] = w.folk, [m, n] = S.MYTHICS, x = RARE.find(i => S.SPECIES[i].rarity === 2), sell = (k, item, price = 1_000_000) => w.do(k, { kind: 'sell', what: 0, item, price }), last = () => Number([...w.games().stalls.keys()].at(-1)), spares = k => S.tankOf(w.games(), k.address).filter(f => T.spare(w.games(), k.address, f)).map(f => f.id); w.go();
  fishes(w, a, [[1, m, 100], [2, m, 300], [3, m, 300], [4, n, 50], [5, m, 40, true], [6, x, 900]]); assert.deepEqual(spares(a), [1, 2, 3], 'two the same: either one, but not both');
  for (const no of [4, 5, 6, 99, -1 - m, -1 - x]) assert.match(sell(a, no), /yours for good|don't have that fish/, `${no}`); assert.match(sell(b, 1), /don't have/); assert.match(w.do(a, { kind: 'givefish', fish: 4, to: b.address }), /yours for good/); assert.match(w.do(a, { kind: 'givefish', fish: 5, to: b.address }), /yours for good/);
  assert.equal(sell(a, 2), null); assert.deepEqual(spares(a), [1]); assert.match(sell(a, 3), /yours for good/, 'the last big one stays'); const no = last(); assert.match(F.readStall(w.games().stalls.get(String(no))).item, new RegExp(`^2:${m}:300:`));
  // Bought: it keeps its number, its weight and who caught it. It's the buyer's only one, so it isn't for sale again.
  assert.equal(w.do(b, { kind: 'buy', listing: no, amount: 1_050_000n }), null); const got = S.tankOf(w.games(), b.address); assert.deepEqual(got.map(f => [f.id, f.species, f.weight, f.by, !!f.bought]), [[2, m, 300, a.address, true]]); assert.match(sell(b, 2), /yours for good/); assert.equal(w.games().stalls.size, 0);
  // Given away, taken back, and an offer.
  assert.equal(w.do(a, { kind: 'givefish', fish: 1, to: b.address }), null); assert.deepEqual(has(w, b).shown, [[2, m, 300], [1, m, 100]]); assert.deepEqual(spares(b), [1]); assert.equal(sell(b, 1), null); assert.deepEqual(has(w, b).shown, [[2, m, 300]]); assert.equal(w.do(b, { kind: 'unsell', listing: last() }), null); assert.deepEqual(has(w, b).shown, [[2, m, 300], [1, m, 100]]);
  assert.equal(sell(b, 1), null); assert.equal(w.do(c, { kind: 'offer', listing: last(), amount: 700_000n }), null); assert.equal(w.do(b, { kind: 'accept', listing: last(), to: c.address, price: [...w.games().tenders.values()][0].split('|')[0] }), null); assert.deepEqual(has(w, c).shown, [[1, m, 100]]);
  // A full tank has no room for one more, and nobody loses anything.
  fishes(w, a, [[3, m, 300], [7, m, 200]]); assert.equal(sell(a, 7), null); w.stock(b, [[24 + x, 99]]); assert.match(w.do(b, { kind: 'buy', listing: last(), amount: 1_050_000n }), /all the trophies/); w.stock(b, [[24 + x, 98]]); assert.equal(w.do(b, { kind: 'buy', listing: last(), amount: 1_050_000n }), null); assert.equal(T.roomTaken(w.games(), b.address), 100); assert.deepEqual(has(w, b).shown, [[2, m, 300], [7, m, 200]]);
  w.go(); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
});

test('rain: it pours when there’s more SOL than in the ten rounds before, on average, and the page knows how much that takes', async () => {
  const { farmView } = await import('../src/farmview.js'), w = world(); void farmView; for (let i = 0; i < 40; i++) {
    const before = w.games().sky, n0 = before.water, made = w.go(), now = w.games().sky, sum = w.chain.last.sol?.reduce((n, x) => n + Number(x), 0) / 1e9; void made; assert.equal(now.sols.length, 11); if (Number.isFinite(sum)) assert.equal(now.sols[0], sum); assert.deepEqual(now.sols.slice(1), before.sols.slice(0, 10), 'one further every round');
    const old = now.sols.slice(1).filter(Boolean), mean = old.reduce((n, x) => n + x, 0) / old.length; if (old.length && Math.abs(now.sols[0] - mean) > 1e-9) assert.equal(now.hard, now.sols[0] > mean, `${now.sols}`); assert.equal(now.water[now.tile] - n0[now.tile], now.hard ? 2 : 1);
  }
  // The same amount every time is never more than the average, and one that's a bit more is.
  const set = l => w.note('S', null, b => { l.forEach((x, i) => b.writeBigInt64LE(BigInt(x), 156 + i * 8)); return 244; }); const last = Math.round(w.games().sky.sols[0] * 1e9); set(Array(11).fill(last + 1000)); w.go(); const s = w.games().sky; assert.equal(s.hard, s.sols[0] * 1e9 > last + 1000 + .5);
});
