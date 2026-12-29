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
const xpOf = level => { let lo = 0, hi = 20_000_000; while (lo < hi) { const m = (lo + hi) >> 1; if (F.level(m) >= level) hi = m; else lo = m + 1; } return lo; };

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
    w.xp(a, xpOf(level)); w.note('(', a, b => { b.writeInt32LE(0, 40); return 72; }); const g = w.games(), l = V.ordersFor(g.town.seed, F.level(F.farmer(g, a.address).xp)); assert.equal(l.length, 3);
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
  assert.match(w.do(a, { kind: 'help', to: b.address }), /already/); assert.equal(w.do(c, { kind: 'help', to: b.address }), null, 'without a farm of your own too'); assert.match(w.do(d, { kind: 'help', to: b.address }), /nothing is growing/, 'all ripe by now'); w.do(b, { kind: 'farm', crop: F.NOTHING, mask: F.toMask([]) }); w.xp(b, xpOf(20)); assert.equal(plant(w, b, 2, 20), null); assert.equal(w.do(d, { kind: 'help', to: b.address }), null); assert.match(w.do(e, { kind: 'help', to: b.address }), /enough/); assert.equal(w.do(e, { kind: 'help', to: a.address }), null); void f;
});

test('things to put up are paid once and destroyed', () => {
  const w = world(), [a] = w.folk, had = w.chain.balance(a.address), supply = w.chain.supply; assert.match(w.do(a, { kind: 'putup', thing: 0, amount: 4n * U }), /price/); assert.match(w.do(a, { kind: 'putup', thing: 8, amount: 5n * U }), /no such/);
  for (const [i, t] of V.THINGS.entries()) assert.equal(w.do(a, { kind: 'putup', thing: i, amount: t.price }), null); assert.match(w.do(a, { kind: 'putup', thing: 2, amount: 10n * U }), /already/); assert.equal(w.games().yards.get(a.address).things, 255);
  const all = V.THINGS.reduce((n, t) => n + t.price, 0n); assert.ok(had - w.chain.balance(a.address) >= all && had - w.chain.balance(a.address) < all + U); assert.ok(supply - w.chain.supply > all - 40n * U, 'all but what the app keeps to run on');
});

test('the town’s goal: everybody gives, it rains on everybody, and the next one fits how it went', () => {
  const w = world(), [a, b] = w.folk; w.tile = 24; w.xp(b, xpOf(90)); assert.equal(plant(w, b, 7, 20), null); const t = () => w.games().town; assert.equal(t().goal, 3000); assert.ok(t().crop < 4 && t().week === 1);
  const c = t().crop, other = (c + 1) % 4, each = F.CROPS[c].water * 2, was = waters(w, b), xp = F.farmer(w.games(), a.address).xp; w.stock(a, [[c, 5000], [other, 100]]); assert.equal(w.do(a, { kind: 'gift', list: [[other, 2]] }), null); assert.equal(t().given, F.CROPS[other].water * 2); assert.equal(t().stage, 0);
  assert.equal(w.do(a, { kind: 'gift', list: [[c, Math.ceil(1500 / each)]] }), null); assert.equal(t().stage, 2, 'two marks at once'); assert.deepEqual(waters(w, b).slice(0, 20), was.slice(0, 20).map(n => n + 12)); assert.ok(F.farmer(w.games(), a.address).xp - xp >= 750);
  assert.equal(w.do(a, { kind: 'gift', list: [[c, Math.ceil(1500 / each)]] }), null); assert.equal(t().stage, 3); assert.deepEqual(waters(w, b).slice(0, 20), was.slice(0, 20).map(n => n + 28)); assert.equal(w.do(a, { kind: 'gift', list: [[c, 10]] }), null); assert.equal(t().stage, 3); assert.equal(t().givers, 1); assert.deepEqual(waters(w, b)[0], was[0] + 28);
  const seed = t().seed, y = w.games().yards.get(a.address); assert.equal(y.gave, t().given);
  for (let i = 0; i < 7; i++) { w.go([], 86400); w.go(); } assert.equal(t().week, 2); assert.notEqual(t().seed, seed); assert.deepEqual([t().goal, t().given, t().stage, t().givers, t().lastGoal], [3700, 0, 0, 0, 3000]); for (let i = 0; i < 7; i++) { w.go([], 86400); w.go(); } assert.deepEqual([t().week, t().goal], [3, 2700], 'nobody gave anything, so it’s smaller');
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
  sow(0); assert.equal(give(3), null); assert.equal(first(), F.CROPS[0].water, 'never more than it takes'); sow(0); assert.match(give(9), /./);
});
test('a wild egg can go back for five seeds, but not one that a fronkling left', () => {
  const w = world(), [a, b] = w.folk; w.xp(a, xpOf(20)); w.note('N', a, x => { x.writeInt32LE(2, 20); x.writeInt32LE(5, 24); x.writeInt32LE(0, 28); x.writeInt32LE(6, 32); x.writeInt32LE(3, 36); return 88; });
  assert.match(w.do(b, { kind: 'setfree', egg: 5 }), /don't have that egg/); assert.match(w.do(a, { kind: 'setfree', egg: 6 }), /left to you/); assert.match(w.do(a, { kind: 'setfree', egg: 5, amount: U }), /free/); assert.equal(w.do(a, { kind: 'setfree', egg: 5 }), null);
  const g = w.games(); assert.deepEqual(g.nests.get(a.address).eggs, [{ no: 6, parent: 3 }]); assert.deepEqual(F.store(g, a.address).seeds.slice(0, 4), [0, 0, 5, 0], 'corn is the best they can grow'); assert.match(w.do(a, { kind: 'setfree', egg: 5 }), /don't have that egg/);
  assert.deepEqual(G.opFrom(G.dataFor({ kind: 'setfree', egg: 5 })), { kind: 'setfree', egg: 5 });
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
test('the pond without bait: 0.1 a cast for two fifths of the points, and the old price still works', () => {
  const w = world(6), [a, b, c] = w.folk, cast = (k, o) => w.do(k, { kind: 'cast', spot: 0, tile: 12, wide: true, bait: 0, ...o }), pot = () => w.games().fishPot;
  assert.equal(cast(a, { amount: U / 10n }), null); assert.match(cast(b, { amount: U / 5n }), /price/); assert.equal(w.do(b, { kind: 'bait', bait: 1, count: 5, amount: U / 4n }), null); assert.match(cast(b, { amount: U / 10n, bait: 1 }), /price/, 'not with a worm'); assert.equal(cast(b, { amount: U / 4n, bait: 1 }), null); assert.equal(cast(c, { amount: U / 4n }), null, 'what older versions send'); w.go();
  const p = pot(), had = w.chain.balance(a.address); assert.equal(w.do(a, { kind: 'casts', spot: 0, tile: 12, wide: true, bait: 0, times: 40, amount: U / 10n * 40n + U / 100n * 39n }), null); for (let i = 0; i < 45; i++) w.go(); assert.equal(had - w.chain.balance(a.address), U / 10n * 40n + U / 100n * 40n); assert.equal(pot() - p, U / 10n * 40n * 35n / 100n); assert.ok(!w.games().runs.size);
  assert.match(w.do(a, { kind: 'casts', spot: 0, tile: 12, wide: true, bait: 1, times: 40, amount: U / 10n * 40n + U / 100n * 39n }), /price/);
  // The same fish at both prices: what it scores.
  const full = new Map(), cheap = new Map(); for (let i = 0; i < 300; i++) { const l = [], k = i % 2 ? a : b; if (w.games().waiting_?.length) { w.go(); continue; } l.push(w.op(k, { kind: 'cast', spot: 0, tile: 12, wide: true, bait: 0, amount: i % 2 ? U / 10n : U / 4n })); const h = w.go(l); for (const e of G.eventsOf([...h.events, ...w.go().events].flatMap(e => e.logs ?? []), {})) if (e.type === 'fish' && e.points) (e.address === a.address ? cheap : full).set(`${e.species} ${e.weight} ${e.boon ?? 0}`, e.points); }
  const avg = m => [...m.values()].reduce((n, x) => n + x, 0) / m.size; assert.ok(cheap.size > 10 && full.size > 10); assert.ok(avg(cheap) / avg(full) > 0.2 && avg(cheap) / avg(full) < 0.8, `${avg(cheap)} and ${avg(full)}`);
});
