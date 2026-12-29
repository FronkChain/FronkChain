// Apps: the engine that runs them, and everything one could try to do to the ledger.
// The two programs in test/apps were made from the .ts files next to them with AssemblyScript.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import * as CP from '../src/checkpoint.js';
import * as H from '../src/history.js';
import { b58decode, newKey } from '../src/crypto.js';
import * as V from '../src/vm.js';

const wasm = name => fs.readFileSync(new URL(`./apps/${name}.wasm`, import.meta.url)), U = C.UNIT, hex = (...b) => Buffer.from(b).toString('hex');
const sum = m => [...m.values()].reduce((a, b) => a + b, 0n);
const total = c => sum(c.balances) + [...c.waiting.keys()].reduce((n, a) => n + c.waitingSum(a), 0n) + sum(c.locked) + c.unlocking.reduce((n, u) => n + u[1], 0n) + c.fishPot + c.seasonPot + c.harvestPot + c.growPot;
/** A chain where apps are open from block 3, and people with FRONK. */
function world(over = {}) {
  const [maker, ...people] = Array.from({ length: 6 }, newKey), genesis = { ...C.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 3, ...over }, chain = new C.Chain(genesis), log = [];
  for (const k of people) { chain.balances.set(k.address, 500n * U); chain.supply += 500n * U; }
  let time = 1_800_000_000, next = {};
  const w = { chain, genesis, maker, people, log, op: (k, x) => { const nonce = next[k.address] ?? chain.nonces.get(k.address) ?? 0; next[k.address] = nonce + 1; return C.makeOp(k, { amount: 0n, ...x, nonce }, chain.id, C.FEE, true); },
    call: (k, app, data, amount = 0n, steps = 300, most = 100000) => w.op(k, { kind: 'call', app, data, amount, steps, most }),
    go(ops = [], { rng = 7n + BigInt(chain.height) * 104729n, none = false, plays = [], late = false, lode = '0' } = {}) {
      time += 78; next = {}; const n = chain.height + 1, slot = n * 360, round = { id: String(chain.nextRound), time, rng: String(rng), winningSquare: none ? null : Number(rng % 25n), slot, shut: slot - 60, lode, minted: none ? '0' : '120000000000', sol: Array(25).fill(none ? '0' : '40000000'), miners: none ? [] : [[people[0].address, '1000000000', '40000000']] };
      const posts = [...plays.map((op, i) => ({ type: 'mail', op, time: time - (late ? 1 : 60 - i) })), ...ops.map(op => ({ type: 'mail', op, time: time - 20 })), ...C.makeSwiftBlocks(maker, round.id, ops, new Set(ops.map(C.opId)), chain.id, true).map(p => ({ ...p, time: time + 9 }))].map(p => ({ ...C.decodePost(C.encodePost(p)), time: p.time }));
      const made = chain.step(round, posts); assert.equal(total(chain), chain.supply, 'it adds up'); log.push({ round, posts, made, cut: chain.last.cut }); return made;
    },
    publish(name, k = people[0]) { const ops = A.piecesOf(wasm(name)).map(p => w.op(k, p)), made = w.go(ops); assert.equal(made.ops.length, ops.length); return made.events.find(e => e.type === 'new app').app; } };
  w.go(); w.go(); return w;
}
const about = (made, type) => made.events.filter(e => e.type === type);

test('an app is put on the chain in pieces, and only a whole and working one counts', () => {
  const w = world(), [, a, b] = w.people, pieces = A.piecesOf(wasm('pond')), before = w.chain.balance(a.address) + w.chain.waitingSum(a.address);
  assert.ok(pieces.length > 1 && pieces.every(p => C.encodePost({ type: 'mail', op: w.op(a, p) }).length < 1000)); w.go();
  // Somebody else's pieces don't mix with ours, and don't stop them.
  w.go([w.op(b, pieces[0]), ...pieces.slice(1).map(p => w.op(a, p))]); assert.equal(w.chain.apps.size, 0); assert.equal(w.chain.appParts.size, pieces.length);
  const made = w.go([w.op(a, pieces[0])]); assert.equal(about(made, 'new app')[0].app, 1); assert.equal(w.chain.appParts.size, 1); assert.equal(A.readApp(w.chain, 1).by, a.address);
  { const paid = before - w.chain.balance(a.address), price = pieces.reduce((n, p) => n + p.amount, 0n); assert.ok(paid >= price && paid < price + U, `${paid} for ${price}`); }
  // Wrong price, wrong size, the wrong piece, the same one twice, and things that aren't apps.
  const no = x => assert.equal(w.go([w.op(a, x)]).ops.length, 0, `${x.kind} ${x.part} ${x.parts} ${x.amount}`); no({ ...pieces[0], amount: 1n }); no({ ...pieces[0], part: 9 }); w.go([w.op(a, pieces[1])]); no(pieces[1]); no({ ...pieces[0], parts: pieces.length + 1 });
  const junk = (bytes, code) => { const s = zlib.brotliCompressSync(bytes); return { kind: 'upload', app: 0, open: false, code: code ?? A.codeHash(s), part: 0, parts: 1, data: s.toString('hex'), amount: BigInt(s.length) * A.BYTE_PRICE }; };
  no(junk(Buffer.alloc(5_000_000))); no(junk(Buffer.from('hello'))); no(junk(Buffer.from('0061736d01000000', 'hex'))); no(junk(Buffer.from('hello'), '0'.repeat(64))); assert.equal(w.chain.apps.size, 1);
  const size = w.chain.appParts.size; assert.ok(size); w.chain.height += 1200; A.tidyParts(w.chain); assert.equal(w.chain.appParts.size, 0, 'what never got finished goes away'); w.chain.height -= 1200;
});

test('fishing as an app: people play, ORE decides, and the app pays its pot out by itself', () => {
  const w = world(), app = w.publish('pond'), { address } = A.readApp(w.chain, app); let paid = null, woke = 0;
  const wrong = w.go([w.call(w.people[1], app, 'ff', U / 4n), w.call(w.people[2], app, '01', U)]); assert.deepEqual(about(wrong, 'app failed').map(e => e.why), ['say which square, 0 to 24', 'a cast costs 0.25 FRONK']); assert.equal(w.chain.balance(address), 0n, 'they got their FRONK back');
  for (let i = 0; i < 104; i++) { const made = w.go(w.people.map((k, j) => w.call(k, app, hex((i * 3 + j) % 25), U / 4n))); assert.equal(made.ops.length, 5); assert.equal(about(made, 'app failed').length, 0); for (const e of about(made, 'app woke')) { woke++; if (e.paid) { assert.equal(paid, null); paid = e.paid; } } }
  assert.equal(woke, 103); assert.equal(paid.length, 1); assert.ok(BigInt(paid[0][1]) > 60n * U && w.people.some(k => k.address === paid[0][0]));
  const look = A.view(w.chain, app, Buffer.alloc(0), w.people[1].address); assert.equal(look.length, 56); assert.ok(look.readInt32LE(48) > 10); assert.ok(BigInt(look.readBigInt64LE(0)) <= w.chain.balance(address), 'it has what it says is in the pot');
});

test('what an app must never manage', () => {
  const w = world(), app = w.publish('bank'), { address } = A.readApp(w.chain, app), [a, b, c] = w.people, why = (data, amount = 5n * U, steps = 300) => { const have = w.chain.balance(b.address), made = w.go([w.call(b, app, data, amount, steps)]), [e] = about(made, 'app failed'); assert.ok(e, data); assert.equal(w.chain.balance(address), 100n * U, `${data} took nothing`); assert.ok(have - w.chain.balance(b.address) < U, 'and only the running was paid for'); return e.why; };
  w.go([w.op(a, { kind: 'transfer', to: address, amount: 100n * U })]); assert.equal(w.chain.balance(address), 100n * U);
  for (const [data, says] of [[hex(1), /doesn’t have/], [hex(2), /changed my mind/], [hex(3), /random/], [hex(4), /later block/], [hex(5), /steps|too much|has to hold|gave up/], [hex(6), /nobody owns/], [hex(7), /doesn’t have/], [hex(8), /doesn’t have/], [hex(9), /steps/], [hex(10), /too much/], [hex(14), /no more memory/]]) assert.match(why(data, 5n * U, 5000), says, data);
  assert.equal(w.chain.appData.size, 0, 'notes of a failed call are gone too');
  // More than the caller has, too few steps, apps that aren't there, and too much to say.
  for (const x of [w.call(b, app, '', 5000n * U), w.call(b, app, '', 0n, 0), w.call(b, app, '', 0n, 5001), w.call(b, 99, ''), w.call(b, app, 'aa'.repeat(201))]) assert.equal(w.go([x]).ops.length, 0);
  // It can pass on what came with a call, and it can give away what it has. That's up to its own code.
  const had = w.chain.balance(c.address); w.go([w.call(b, app, hex(11) + b58decode(c.address).toString('hex'), 3n * U)]); assert.equal(w.chain.balance(c.address), had + 3n * U);
  w.go([w.call(b, app, hex(13), 0n)]); assert.equal(w.chain.balance(address), 0n);
  // Looking changes nothing.
  for (const k of [1, 2, 3, 4]) assert.throws(() => A.view(w.chain, app, Buffer.from([k]), b.address), V.Trap); const print = w.chain.seal(); A.view(w.chain, app); assert.equal(w.chain.seal(), print);
});

test('waking: only with ORE’s number, paid by the app, and it can’t hold anybody up', () => {
  const w = world({ stackFrom: 1e9 }), app = w.publish('bank'), { address } = A.readApp(w.chain, app), [a, b] = w.people;
  w.go([w.call(b, app, hex(12, 0), U)]); assert.equal(about(w.go([], { none: true }), 'app woke').length, 0, 'no number, no waking'); assert.equal(about(w.go(), 'app woke').length, 1); assert.ok(w.chain.balance(address) < U);
  // One that never ends pays for all of it, and sleeps from then on.
  w.go([w.call(b, app, hex(12, 1), U)]); const have = w.chain.balance(address), [e] = about(w.go(), 'app failed'); assert.match(e.why, /steps/); assert.equal(e.steps, A.CALL_STEPS); assert.equal(have - w.chain.balance(address), 500_000n); assert.equal(about(w.go(), 'app failed').length, 0);
  // It can't pay away what the waking itself costs, and one with nothing left isn't woken.
  w.go([w.call(b, app, hex(12, 2), 0n)]); w.go(); assert.ok(w.chain.balance(address) >= 0n); w.chain.supply -= w.chain.balance(address); w.chain.balances.set(address, 0n); w.go([w.call(b, app, hex(12, 0), 0n)]); assert.match(about(w.go(), 'app failed')[0].why, /can’t pay/);
  // Four calls that use everything fill a block. The fifth isn't lost, it just isn't in there.
  const many = w.people.map(k => w.call(k, app, hex(9), 0n, 5000)), made = w.go(many); assert.equal(made.ops.length, 4); assert.equal(made.ops.reduce((n, o) => n + (o.kind === 'call'), 0), 4);
  const t = Date.now(); w.go(w.people.map(k => w.call(k, app, hex(9), 0n, 5000))); assert.ok(Date.now() - t < 5000);
  assert.equal(w.go([w.call(a, app, hex(9), 0n, 5000), w.op(b, { kind: 'transfer', to: a.address, amount: U })]).ops.length, 2, 'others get through');
});

test('ledgers with apps: checkpoints, history packs and nodes that start later all agree', async () => {
  const w = world({ timing: C.TIMING }), app = w.publish('pond'), packs = []; while (w.chain.height % 10) w.go();
  let base = CP.pack(w.maker, w.chain, 'x').next, copy = w.chain.sketch(), from = H.opening(w.chain); const start = w.chain.sketch(); w.log.length = 0;
  for (let i = 0; i < 30; i++) {
    w.go(w.people.slice(0, 2).map((k, j) => w.call(k, app, hex((i + j) % 25), U / 4n)), { plays: w.people.slice(2).map((k, j) => C.makeOp(k, { kind: 'play', app, block: w.chain.height + 1, steps: 300, most: 0, data: hex((i + j) % 25), amount: U / 4n, nonce: 0 }, w.chain.id, C.FEE, true)) });
    if (w.chain.height % 10) continue;
    const raw = CP.captureUpdate(base, w.chain, 'x'), got = CP.applyUpdate(w.genesis, base, raw).chain; assert.equal(got.fingerprint, w.chain.fingerprint); assert.deepEqual([...got.appData].sort(), [...w.chain.appData].sort());
    assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint); base = CP.pack(w.maker, w.chain, 'x', base).next;
    const p = await H.pack(from, w.log.splice(0), new Map(), w.chain.id); H.playBack(copy, p, w.chain.fingerprint); assert.equal(copy.fingerprint, w.chain.fingerprint); from = H.opening(w.chain); packs.push(p);
  }
  assert.equal(packs.length, 3); assert.ok(packs.every(p => p[0] === 0), 'the short way'); assert.equal(start.fingerprint === w.chain.fingerprint, false);
  // A notes entry that somebody changed is noticed.
  const bad = w.chain.sketch(), [k] = bad.appData.keys(); bad.appData.set(k, 'ff'); assert.throws(() => CP.restore(w.genesis, CP.capture(bad, 'x')), /fingerprint/);
});

test('before their block apps don’t exist, and the chain is the same with or without this code', () => {
  const w = world({ appsFrom: 8 }), [a] = w.people, piece = A.piecesOf(wasm('bank'));
  const made = w.go(piece.map(p => w.op(a, p))); assert.equal(made.ops.length, 0); assert.ok(!Object.keys(w.chain.apps).length && w.chain.appParts.size === 0);
  while (w.chain.height < 8) w.go(); assert.equal(w.publish('bank'), 1); assert.equal(new C.Chain({ ...w.genesis, appsFrom: undefined }).appsFrom, 5200, 'the real chain’s block');
});

test('the engine: steps, depth, memory and odd files', () => {
  const app = V.load(wasm('bank'), A.HOST), none = Object.fromEntries(Object.keys(A.HOST).map(k => [k, () => (A.HOST[k].results[0] === 0x7e ? 0n : 0)]));
  const one = V.run(app, 'call', 1e6, none), two = V.run(app, 'call', one.steps, none); assert.equal(one.steps, two.steps); assert.throws(() => V.run(app, 'call', one.steps - 1, none), e => e instanceof V.Trap && e.steps === one.steps - 1);
  assert.throws(() => V.run(app, 'nothing', 1e6, none), /has no/); const b = wasm('pond'); let odd = 0;
  for (let i = 8; i < b.length; i += 3) { const x = Buffer.from(b); x[i] ^= 1 << (i % 8); try { V.run(V.load(x, A.HOST), 'call', 50_000, none); } catch (e) { assert.ok(e instanceof V.Trap || /^This isn’t an app/.test(e.message), e.stack); odd++; } } assert.ok(odd > 100);
  for (const [x, why] of [[Buffer.alloc(V.MAX_CODE + 1), /large/], [Buffer.from('0061736d02000000', 'hex'), /WebAssembly/]]) assert.throws(() => V.load(x, A.HOST), why);
});

test('actions keep their number in history packs', () => {
  assert.deepEqual(Object.keys(C.FIELDS).slice(0, 14), ['icon', 'farm', 'compost', 'rent', 'cook', 'sell', 'unsell', 'buy', 'bid', 'wear', 'transfer', 'lock', 'unlock', 'name']); assert.deepEqual(Object.keys(C.FIELDS).slice(-3), ['call', 'play', 'pause'], 'new ones go at the end, or every older pack becomes unreadable');
});

test('a chain with no games built in: only the core, and fishing comes as app number 1', async () => {
  const w = world({ games: false, appsFrom: 1 }), { chain } = w, [a, b, c] = w.people; assert.ok(chain.bare); assert.equal(w.publish('pond'), 1);
  // None of the built-in games are there, not even a trace of them.
  for (const x of [{ kind: 'feed', pet: 1, amount: U / 2n }, { kind: 'post', parent: 0, text: 'hello', amount: U }, { kind: 'rod', level: 2, amount: 5n * U / 2n }, { kind: 'bid', auction: 1, amount: U }, { kind: 'farm', crop: 0, mask: '1'.padStart(32, '0'), amount: 20_000n }]) assert.equal(w.go([w.op(a, x)]).ops.length, 0, x.kind);
  for (const k of ['pet', 'battle', 'sky', 'fishDay', 'farmDay', 'auction', 'calendar']) assert.equal(chain[k], null, k); for (const k of ['anglers', 'farms', 'forum', 'wall', 'fighters', 'deeds', 'socks', 'yields']) assert.equal(chain[k].size, 0, k); assert.equal(chain.fishPot + chain.seasonPot + chain.harvestPot + chain.growPot, 0n);
  // Everything about FRONK itself works: sending, names, locking, rewards, agreeing on checkpoints and claiming.
  assert.equal(w.go([w.op(a, { kind: 'transfer', to: b.address, amount: 5n * U }), w.op(b, { kind: 'name', name: 'Bob', amount: chain.namePrice }), w.op(c, { kind: 'lock', amount: 50n * U })]).ops.length, 3); assert.equal(chain.publicName(b.address), 'Bob'); assert.equal(chain.locked.get(c.address), 50n * U);
  const miner = newKey(); chain.waiting.set(miner.address, `${Math.floor(chain.height / 100)}:7000000`); if (chain.waitingSum(miner.address)) { chain.supply += chain.waitingSum(miner.address); w.go([w.op(miner, { kind: 'transfer', to: miner.address, amount: 1n })]); assert.ok(chain.balance(miner.address) > 6n * U); }
  let paid = 0; for (let i = 0; i < 108; i++) for (const e of about(w.go([a, b, c].map((k, j) => w.call(k, 1, hex((i + j * 5) % 25), U / 4n))), 'app woke')) paid += !!e.paid; assert.equal(paid, 1);
  // Checkpoints, histories and the ledger's fingerprint.
  assert.equal(CP.restore(w.genesis, CP.capture(chain, 'x')).chain.fingerprint, chain.fingerprint); while (chain.height % 10) w.go(); const base = CP.pack(w.maker, chain, 'x').next, from = H.opening(chain), copy = chain.sketch(); w.log.length = 0;
  for (let i = 0; i < 10; i++) w.go([w.call(a, 1, hex(i), U / 4n)]); assert.equal(CP.applyUpdate(w.genesis, base, CP.captureUpdate(base, chain, 'x')).chain.fingerprint, chain.fingerprint); H.playBack(copy, await H.pack(from, w.log, new Map(), chain.id), chain.fingerprint);
  assert.notEqual(chain.id, new C.Chain({ ...w.genesis, games: undefined }).id, 'it can’t be mixed up with one that has them');
});

test('an author can update an app only if that was said at the start, and everybody gets a day’s notice', async () => {
  const w = world({ games: false, appsFrom: 1 }), [a, b, c] = w.people, put = (k, name, how) => { const ops = A.piecesOf(wasm(name), how).map(p => w.op(k, p)), made = w.go(ops); return [made.ops.length === ops.length, made]; }, at = no => A.readApp(w.chain, no);
  assert.ok(put(a, 'bank')[0]); assert.ok(put(a, 'bank', { open: true })[0]); assert.deepEqual([at(1).open, at(2).open], [false, true]); assert.equal(w.chain.appCode.size, 1, 'the same code is kept once');
  assert.ok(!put(a, 'pond', { app: 1, open: true })[0], 'fixed is fixed'); assert.ok(!put(b, 'pond', { app: 2, open: true })[0], 'not somebody else’s'); assert.ok(!put(a, 'pond', { app: 9 })[0]); assert.ok(!put(a, 'bank', { app: 2, open: true })[0]); assert.equal(w.chain.appParts.size, 0);
  w.go([w.call(c, 2, hex(12, 0), 3n * U)]); const holds = w.chain.balance(at(2).address), notes = [...w.chain.appData], [ok, made] = put(a, 'pond', { app: 2, open: false }); assert.ok(ok && notes.length); assert.equal(about(made, 'app update')[0].at, made.height + A.UPDATE_WAIT);
  assert.match(C.opText(w.op(a, A.piecesOf(wasm('pond'), { app: 2 })[0]), 'X', C.FEE), /^Update app number 2.*Fixed forever/s); w.go();
  assert.equal(at(2).code, at(1).code, 'still the old rules'); assert.ok(at(2).next); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
  // A day later.
  w.chain.apps.set('2', w.chain.apps.get('2').replace(/\d+$/, String(w.chain.height + 2))); w.go(); assert.ok(at(2).next); const then = w.go(); assert.equal(about(then, 'app updated')[0].app, 2); assert.notEqual(at(2).code, at(1).code); assert.equal(at(2).next, null); assert.equal(at(2).open, false, 'and it can be made fixed that way');
  assert.ok(w.chain.balance(at(2).address) > 0n && w.chain.balance(at(2).address) <= holds); for (const [k, v] of notes) assert.deepEqual(w.chain.appData.get(k), v, 'what it kept is still there'); assert.ok(!put(a, 'bank', { app: 2 })[0]);
  assert.equal(w.chain.appCode.size, 2); assert.equal(about(w.go([w.call(c, 2, '05', U / 4n)]), 'app').length, 1, 'the new rules work');
});

test('no function of a node replaces another one with the same name', () => {
  const text = fs.readFileSync(new URL('../src/node.js', import.meta.url), 'utf8'), names = text.slice(text.indexOf('export class FronkNode')).split('\n').map(l => /^  (?:async |static )?([a-zA-Z_]+)\(.*\{/.exec(l)?.[1]).filter(Boolean); assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test('no value of a node hides one of its own functions', async () => {
  const { FronkNode } = await import('../src/node.js'), text = fs.readFileSync(new URL('../src/node.js', import.meta.url), 'utf8'), own = new Set([...text.matchAll(/this\.(\w+) = /g)].map(m => m[1]));
  assert.deepEqual(Object.getOwnPropertyNames(FronkNode.prototype).filter(n => own.has(n) && typeof Object.getOwnPropertyDescriptor(FronkNode.prototype, n).value === 'function'), []);
});

test('running costs: 0.01 FRONK for an ordinary call, dearer when blocks are full, and never above what was agreed', () => {
  const w = world(), app = w.publish('pond'), bank = w.publish('bank', w.people[1]), [, , c, d] = w.people, F = C.FEE, all = k => w.chain.balance(k.address) + w.chain.waitingSum(k.address), spent = f => { const have = all(c); f(); return have - all(c); };
  w.go(); assert.equal(w.chain.stepsPrice, A.STEPS_PRICE);
  assert.equal(spent(() => assert.equal(w.go([w.call(c, bank, hex(0), 0n, 50, 0)]).ops.length, 1)), F, 'nothing on top');
  // Heavy ones pay for what's above that, and fill the block.
  const heavy = () => Array.from({ length: 4 }, (_, i) => w.call(w.people[i % 2], bank, hex(9), 0n, 5000)), prices = [];
  for (let i = 0; i < 12; i++) { w.go(heavy()); prices.push(w.chain.stepsPrice); } assert.ok(prices.every((p, i) => !i || p > prices[i - 1])); assert.ok(prices.at(-1) > 350n && prices.at(-1) < 450n, `${prices.at(-1)}`);
  assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.stepsPrice, prices.at(-1)); assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint);
  assert.equal(w.go([w.call(d, bank, hex(0), 0n, 5000, 400)]).ops.length, 0, 'more than they agreed to, so it doesn’t happen');
  const have = all(d); w.go([w.op(d, { kind: 'transfer', to: c.address, amount: U })]); assert.equal(have - all(d), U + F, 'sending stays the same');
  for (let i = 0; i < 40; i++) w.go(); assert.equal(w.chain.stepsPrice, A.STEPS_PRICE, 'and back');
});

test('an app holds FRONK for what it keeps, and gets it back', () => {
  const w = world(), app = w.publish('bank'), { address } = A.readApp(w.chain, app), [, b] = w.people, call = (data, amount = 0n) => { const made = w.go([w.call(b, app, data, amount, 5000)]); return about(made, 'app failed')[0]?.why ?? 'fine'; };
  assert.match(call(hex(16, 20), U), /has to hold 4\.004 FRONK/); assert.equal(w.chain.appData.size, 0); assert.equal(w.chain.balance(address), 0n);
  assert.equal(call(hex(16, 20), 5n * U), 'fine'); assert.equal(A.readApp(w.chain, app).room, 20 * 1001); assert.match(call(hex(13)), /has to hold/); assert.equal(w.chain.balance(address), 5n * U);
  assert.equal(call(hex(17, 10)), 'fine'); assert.equal(w.chain.balance(address), 2_002_000n, 'half of the notes, half of the hold'); assert.equal(call(hex(17, 20)), 'fine'); assert.equal(w.chain.balance(address), 0n); assert.equal(A.readApp(w.chain, app).room, 0);
});

test('an app can ask another app something, and nothing more', () => {
  const w = world(), one = w.publish('bank'), two = w.publish('pond', w.people[1]), [a, b] = w.people, said = (app, no, q, steps = 300) => { const made = w.go([w.call(b, app, hex(15, no, q), 0n, steps)]); const e = made.events.find(x => x.app === app && /^app( failed)?$/.test(x.type)); return e.why ?? e.logs[0]; };
  w.go([w.op(a, { kind: 'transfer', to: A.readApp(w.chain, one).address, amount: 7n * U })]);
  const three = w.publish('bank', w.people[2]), seven = Buffer.alloc(8); seven.writeBigInt64LE(7n * U);
  assert.equal(said(three, one, 0), seven.toString('hex'), 'its balance'); assert.equal(said(three, two, 0).length, 112, 'and what the pond shows');
  assert.equal(said(three, one, 7), b58decode(A.readApp(w.chain, three).address).toString('hex'), 'it sees who asks');
  for (const q of [1, 2, 3, 4, 5]) assert.equal(said(three, one, q), '00', `changing, paying, waking, luck, asking on: ${q}`);
  assert.equal(said(three, three, 0), '00', 'not itself'); assert.equal(said(three, 99, 0), '00'); assert.match(said(three, one, 6), /out of steps/); assert.equal(w.chain.balance(A.readApp(w.chain, one).address), 7n * U); assert.equal(w.chain.appData.size, 0);
});

test('what people sign says in plain words what they send along, when it is words', () => {
  const w = world(), say = data => C.opText(w.call(w.people[1], 1, data, U, 100, 0), 'X', C.FEE);
  assert.match(say(Buffer.from('gm all').toString('hex')), /\nSays to it: “gm all”\nFee/); assert.match(say(Buffer.from('a\nFee: 0').toString('hex')), /Says to it: 610a4665653a2030\n/); assert.match(say(''), /Says to it: nothing/); assert.doesNotMatch(say(''), /extra/);
});

test('a play is decided by the round it was sent in, once, and nobody can leave it out', async () => {
  const w = world(), app = w.publish('bank'), [, b, c] = w.people, play = (k, block, data = hex(18), steps = 300) => C.makeOp(k, { kind: 'play', app, block, steps, most: 100000, data, amount: 0n, nonce: 0 }, w.chain.id, C.FEE, true), next = () => w.chain.height + 1;
  const told = made => { const e = about(made, 'app woke')[0]; if (!e?.logs) return null; const x = Buffer.from(e.logs[0], 'hex'); return [x.readInt32LE(0), x.readInt32LE(4), x.readInt32LE(8), Number(x.readBigInt64LE(12))]; };
  w.go([w.op(w.people[0], { kind: 'transfer', to: A.readApp(w.chain, app).address, amount: 9n * U })]); const start = w.chain.height, nonce = w.chain.nonces.get(b.address) ?? 0, one = play(b, next()), made = w.go([], { plays: [one], lode: '5' }); // the block maker didn't list it
  assert.equal(made.ops.length, 1); assert.equal(w.chain.nonces.get(b.address) ?? 0, nonce); assert.deepEqual(told(made), [start + 1, made.winningSquare, w.chain.lean(w.chain.height) ? 1 : 0, Number(w.log.at(-1).round.id)]);
  // The same again, or a copy, does nothing. Nor do two for one block.
  assert.equal(w.go([], { plays: [one] }).ops.length, 0); { const two = [play(b, next()), play(b, next(), hex(18, 1)), play(b, next(), hex(0))]; assert.equal(w.go([], { plays: two }).ops.length, 2, 'one for each first byte, so a game with two parts can have both'); }
  // Too late for its round: the next one decides. And one that waited too long never counts.
  const late = play(c, next()); assert.equal(w.go([], { plays: [late], late: true }).ops.length, 0); const then = w.go(); assert.equal(then.ops.length, 1); assert.equal(told(then)[0], w.chain.height);
  assert.equal(w.go([], { plays: [play(c, next() - 3)] }).ops.length, 0); const soon = play(c, next() + 1); assert.equal(w.go([], { plays: [soon] }).ops.length, 0); assert.equal(w.go().ops.length, 1);
  // An ordinary call still has to wait for a later round, and ORE without a winner decides nothing.
  assert.equal(told(w.go([w.call(b, app, hex(18))])), null); assert.equal(told(w.go())[0], w.chain.height); assert.equal(told(w.go([], { plays: [play(b, next())], none: true })), null); assert.equal(told(w.go())[0], w.chain.height);
  assert.ok(w.chain.plays.size); const same = CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain; assert.equal(same.fingerprint, w.chain.fingerprint); assert.deepEqual([...same.plays], [...w.chain.plays]);
  for (let i = 0; i < 14; i++) w.go(); assert.equal(w.chain.plays.size, 0, 'what can’t be used any more is forgotten');
  assert.match(C.opText(one, 'X', C.FEE), /For block \d+ or the 2 after it/);
});

test('big apps are fine, and filler made to keep nodes busy isn’t', () => {
  const u = n => { const o = []; do { const b = n & 127; n >>>= 7; o.push(n ? b | 128 : b); } while (n); return o; }, sec = (id, b) => [id, ...u(b.length), ...b];
  /** An app of about this size, with the same thing all over or something else each time. */
  const make = (size, real) => { const body = [0]; let s = 7; while (body.length < size - 60) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; body.push(0x41, ...(real ? u(s >>> 8 & 0x1fffff).map((x, i, l) => (i === l.length - 1 ? x & 63 : x)) : [1]), 0x1a); } body.push(0x0b); const head = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, [1, 0x60, 0, 0]), ...sec(3, [1, 0]), ...sec(7, [1, 4, 0x63, 0x61, 0x6c, 0x6c, 0, 0])], one = [...u(body.length), ...body]; return Buffer.concat([Buffer.from([...head, 10, ...u(one.length + 1), 1]), Buffer.from(one)]); };
  const big = make(120_000, true), pieces = A.piecesOf(big); assert.ok(pieces.length > 100 && pieces.length <= A.PIECES); assert.throws(() => A.piecesOf(make(200_000, false)), /filler/); assert.throws(() => V.load(make(300_000, false), A.HOST), /too large/);
  const w = world(), [, a] = w.people, made = w.go(pieces.map(p => w.op(a, p))); assert.equal(about(made, 'new app').length, 1); const again = w.go([w.call(a, 1, '')]); assert.equal(about(again, 'app').length, 1);
  // The same filler, sent by somebody who wrote their own tools.
  const s = zlib.brotliCompressSync(make(200_000, false)), op = { kind: 'upload', app: 0, open: false, code: A.codeHash(s), part: 0, parts: 1, data: s.toString('hex'), amount: BigInt(s.length) * A.BYTE_PRICE }; assert.equal(w.go([w.op(a, op)]).ops.length, 0); assert.equal(w.chain.apps.size, 1);
});

test('a new chain starts with nothing, and only its founder can open Fronkonomy on it', async () => {
  const { suiteOf } = await import('../src/suite.js'), { restore, snapshot } = await import('../src/checkpoint.js'); void restore; void snapshot;
  const [founder, rogue] = [newKey(), newKey()], g = C.newGenesis({ founder: founder.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), chain = new C.Chain(g);
  assert.equal(chain.supply, 0n); assert.equal(chain.balance(founder.address), 0n); assert.equal(chain.bare, true); assert.equal(suiteOf(chain), 0);
  // Somebody else's app that got there first isn't taken for Fronkonomy.
  const app = by => ['', by, 1, 0, 0, 1, '', ''].join('|'); chain.apps.set('1', app(rogue.address)); chain.appCount = 1; assert.equal(suiteOf(chain), 0); chain.apps.set('2', app(founder.address)); chain.appCount = 2; assert.equal(suiteOf(chain), 2);
});
test('the door for a website only opens to the websites its owner named', async () => {
  const { openGateway, sitesOf } = await import('../src/gateway.js'), node = { chain: { height: 7 }, appInfo: () => ({ name: 'x' }), explain: e => e.message }; assert.deepEqual(sitesOf('https://a.com, http://b.org:81/'), ['https://a.com', 'http://b.org:81']); for (const bad of ['a.com', 'https://a.com/x', 'ftp://a.com']) assert.throws(() => sitesOf(bad), /looks like/);
  const s = await openGateway(node, { port: 0, app: 1, from: 'https://a.com' }), ask = (origin, method = 'GET') => fetch(`http://127.0.0.1:${s.address().port}/app`, { method, headers: origin ? { origin } : {} });
  try { for (const [o, code] of [['https://a.com', 200], ['http://localhost:9', 200], [null, 200], ['https://evil.com', 403], ['null', 403], ['https://a.com.evil.com', 403], ['http://a.com', 403], ['http://localhost.evil.com', 403]]) { const r = await ask(o); assert.equal(r.status, code, String(o)); assert.equal(r.headers.get('access-control-allow-origin'), code === 200 ? o : null); assert.equal((await ask(o, 'OPTIONS')).status, code); } } finally { s.close(); }
});
test('an author can pause an updatable app right away, for three days at most, and can’t keep doing it', () => {
  const w = world({ games: false, appsFrom: 1, stackFrom: 1 }), [a, b, c] = w.people, put = (k, name, how) => w.go(A.piecesOf(wasm(name), how).map(p => w.op(k, p))), at = no => A.readApp(w.chain, no), turn = (k, app, on) => w.go([w.op(k, { kind: 'pause', app, on })]), cast = () => w.go([w.call(c, 1, '05', U / 4n)]);
  put(a, 'pond', { open: true }); put(a, 'bank'); assert.equal(about(cast(), 'app').length, 1); const plain = w.chain.apps.get('1');
  for (const [k, app, on] of [[b, 1, true], [a, 2, true], [a, 9, true], [a, 1, false]]) assert.equal(turn(k, app, on).ops.length, 0); assert.equal(w.chain.apps.get('2').split('|').length, 8);
  const op = w.op(a, { kind: 'pause', app: 1, on: true }); assert.deepEqual(C.decodePost(C.encodePost({ type: 'mail', op })).op, op); assert.match(C.opText(op, 'X', C.FEE), /^Pause app number 1\n/); w.go();
  const holds = () => w.chain.balance(at(1).address), was = holds(), made = turn(a, 1, true), start = made.height; assert.equal(about(made, 'app paused')[0].until, start + A.PAUSE); assert.equal(turn(a, 1, true).ops.length, 0, 'twice');
  assert.ok(at(1).wakes || plain); const held = holds(), rich = w.chain.balance(c.address); for (let i = 0; i < 4; i++) { const m = cast(); assert.equal(m.ops.length, 0, 'not even for the fee'); assert.equal(about(m, 'app woke').length, 0, 'it sleeps'); } assert.equal(w.chain.balance(c.address), rich); assert.equal(holds(), held); assert.ok(was >= held);
  assert.equal(CP.restore(w.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint); assert.ok(A.view(w.chain, 1, Buffer.alloc(0), c.address).length, 'one can still look');
  // An update can be put up meanwhile. On and off within the three days is fine, and then it's over by itself.
  assert.ok(put(a, 'bank', { app: 1, open: true }).ops.length); assert.ok(at(1).next && at(1).off); assert.equal(turn(a, 1, false).ops.length, 1); assert.equal(about(cast(), 'app').length, 1, 'open again'); assert.equal(turn(a, 1, true).ops.length, 1); assert.equal(at(1).since, start);
  const shift = n => { const l = w.chain.apps.get('1').split('|'); l[8] = String(w.chain.height + 1 - n); w.chain.apps.set('1', l.join('|')); }; shift(A.PAUSE - 1); assert.equal(cast().ops.length, 0); shift(A.PAUSE); assert.equal(about(cast(), 'app').length, 1, 'it goes on by itself');
  assert.equal(turn(a, 1, true).ops.length, 0, 'not again so soon'); shift(A.PAUSE_AGAIN); assert.equal(turn(a, 1, true).ops.length, 1); assert.ok(at(1).off);
  // Before the switch nobody can, and the ledger doesn't know about it.
  const old = world({ games: false, appsFrom: 1, stackFrom: 1e9 }), [d] = old.people; old.go(A.piecesOf(wasm('pond'), { open: true }).map(p => old.op(d, p))); assert.equal(old.go([old.op(d, { kind: 'pause', app: 1, on: true })]).ops.length, 0); assert.equal(old.chain.apps.get('1').split('|').length, 8);
});

test('a call that is as big as the guide allows still fits into one post on Solana, and a file is cut to fit', async () => {
  const { buildPost } = await import('../src/ledger.js'), C = await import('../src/chain.js'), { newKey } = await import('../src/crypto.js'), A = await import('../src/apps.js'), { cutFile, FILE_PIECE, FILE_PIECES } = await import('../src/terminal.js'), k = newKey(), payer = newKey(), big = 4_000_000_000;
  for (const kind of ['call', 'play']) { const op = C.makeOp(k, { kind, app: big, steps: 5000, most: big, data: 'fe'.repeat(A.FITS), amount: 29_999_999_999_999n, nonce: kind === 'play' ? 0 : big, ...(kind === 'play' && { block: big }) }, 'x'.repeat(64), C.FEE, true); assert.ok(buildPost({ payer, inbox: newKey().address, text: C.encodePost({ type: 'mail', op }), blockhash: newKey().address }).bytes.length <= 1232); }
  const file = Buffer.from(Array.from({ length: 9000 }, (_, i) => i * 7 % 251)), l = cutFile(file); assert.equal(l.length, 17); assert.ok(l.every(b => b.length <= A.FITS && b.readUInt16LE(6) === 17 && b.subarray(0, 4).equals(l[0].subarray(0, 4)))); assert.deepEqual(l.map(b => b.readUInt16LE(4)), l.map((_, i) => i + 1)); assert.ok(Buffer.concat(l.map(b => b.subarray(8))).equals(file));
  assert.equal(cutFile(file.subarray(0, FILE_PIECE)).length, 1); assert.equal(cutFile(Buffer.alloc(FILE_PIECE * FILE_PIECES)).length, 100); assert.ok(!cutFile(file.subarray(1))[0].subarray(0, 4).equals(l[0].subarray(0, 4)));
});
