import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import zlib from 'node:zlib';
import { buildPost } from '../src/ledger.js';
import * as W from '../src/farm.js';
import { b58decode, b58encode, findPda, isAddress, isWeak, newKey, sign, signBytes, verify } from '../src/crypto.js';
import * as C from '../src/chain.js';
import * as K from '../src/checkpoint.js';
import { makeBeat, readBeat } from '../src/device.js';
import { compare, encodeNotice, encodePin, makeNotice, makePin, readNotice, readPin } from '../src/update.js';
import { lockUp, open as openBackup } from '../src/backup.js';
import { isCommand, keyFrom, perform, plain, words } from '../src/terminal.js';
import { DemoSolana } from '../src/demo-solana.js';
import { FronkNode, Store } from '../src/node.js';
import { history, ranchNeeds } from '../src/ranchview.js';
import { BOARD_ADDRESS, ORE_PROGRAM, OreReader, oreEvents, tallyEvents } from '../src/ore.js';

const { UNIT } = C;
const sum = xs => xs.reduce((a, b) => a + b, 0n);
const held = c => sum([...c.balances.values()]) + sum([...c.waiting.keys()].map(a => c.waitingSum(a))); // spendable, or waiting to be claimed
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// A made-up round for testing the rules without any network.
const round = (id, miners, over = {}) => ({
  id: String(id), time: id * 60, rng: '3', winningSquare: 3, minted: '120000000000',
  sol: Array.from({ length: 25 }, (_, i) => (i === 3 ? String(miners.reduce((n, m) => n + m[1], 0)) : '0')),
  miners: miners.map(([k, n]) => [k.address, String(n), String(n)]).sort(([a], [b]) => (a < b ? -1 : 1)), slot: id * 360, shut: id * 360 - 60, lode: '0', ...over,
});
function world(agreeFrom = 1e9, linkFrom = 1e9) {
  const founder = newKey(), miner = newKey(), friend = newKey();
  const genesis = C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' });
  genesis.agreeFrom = agreeFrom; genesis.linkFrom = linkFrom;
  const chain = new C.Chain(genesis);
  let id = 99;
  const post = (p, after = 10) => ({ ...p, time: id * 60 + after });
  const block = (key, ops = [], after = 70, part = 0) => post(C.makeBlock(key, { round: id, part, ops }, chain.id), after);
  const swift = (key, ops = [], after = 30, posted = new Set()) => C.makeSwiftBlocks(key, id, ops, posted, chain.id, chain.linking(chain.height + 1)).map(b => post(b, after));
  const step = (make = () => [], over) => { id++; return chain.step(round(id, [[miner, 5]], over), make()); };
  const op = (key, o) => C.makeOp(key, { nonce: chain.nonces.get(key.address) ?? 0, kind: 'transfer', ...o, amount: BigInt(o.amount) * UNIT }, chain.id);
  return { founder, miner, friend, chain, step, block, swift, post, op, now: () => id };
}

const CP = await import('../src/checkpoint.js'); // up here, or a test that starts early finds it missing
test('addresses derive exactly as in ORE\'s published constants', () => {
  assert.equal(findPda([Buffer.from('board')], ORE_PROGRAM), BOARD_ADDRESS);
  assert.equal(findPda([Buffer.from('treasury')], ORE_PROGRAM), '45db2FSR4mcXdSVVZbKbwojU6uYDpMyhpEi7cC8nHaWG');
});
test('base58 and signatures', () => {
  for (const h of ['', '00', '0000ff', 'ffffffff']) assert.equal(b58decode(b58encode(Buffer.from(h, 'hex'))).toString('hex'), h);
  const v = newKey('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'); // RFC 8032
  assert.equal(b58decode(v.address).toString('hex'), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  assert.ok(verify(v.address, 'hi', sign(v.seed, 'hi')) && !verify(v.address, 'ho', sign(v.seed, 'hi')));
});
test('ORE rounds are refused if any deployment is missing', () => {
  const sol = new DemoSolana({ seed: 'x' });
  const ev = sol.round(1000).txs.filter(t => t.tx).flatMap(t => oreEvents(t.tx));
  assert.ok(tallyEvents(1000, ev).miners.length > 10);
  assert.throws(() => tallyEvents(1000, ev.slice(1)), /by ORE's/);
});

test('rewards are 10 to 1, split 8 / 2 / 2', () => {
  const w = world();
  w.step(() => [w.block(w.founder)]);
  assert.equal(w.chain.balance(w.miner.address), 8n * UNIT);
  assert.equal(w.chain.balance(w.founder.address), 1002n * UNIT);
  const half = world();
  half.step(() => [], { minted: '60000000000' });
  assert.equal(half.chain.balance(half.miner.address), 4n * UNIT, 'FRONK follows when ORE pays less');
  const nobody = world();
  nobody.step(() => [], { minted: '0', winningSquare: null, sol: Array(25).fill('0'), miners: [] });
  assert.equal(nobody.chain.supply, C.FOUNDER_GRANT);
});
test('supply stops at 30 million', () => {
  const w = world();
  w.chain.supply = C.MAX_SUPPLY - 5n * UNIT;
  w.step(() => [w.block(w.founder)]);
  assert.equal(w.chain.supply, C.MAX_SUPPLY);
  w.step(() => [w.block(w.founder)]);
  assert.equal(w.chain.supply, C.MAX_SUPPLY);
});
test('transfers work, and forged, replayed or unaffordable ones are skipped', () => {
  const w = world();
  const good = w.op(w.founder, { to: w.friend.address, amount: 50 });
  const b = w.step(() => [w.block(w.founder, [
    { ...good, amount: 900n * UNIT }, w.op(w.friend, { to: w.founder.address, amount: 5 }), good, good,
    C.makeOp(w.founder, { kind: 'transfer', to: w.friend.address, amount: 5n, nonce: 1 }, 'some other chain'),
  ])]);
  assert.equal(b.ops.length, 1);
  assert.equal(w.chain.balance(w.friend.address), 50n * UNIT);
});
test('only the right people can make a block, in time, and the elected miner wins', () => {
  const w = world();
  const pay = () => [w.op(w.founder, { to: w.friend.address, amount: 1 })];
  assert.equal(w.step(() => [w.block(w.friend, pay())]).producer, null, 'a stranger');
  assert.throws(() => w.step(() => [w.block(w.founder, pay(), 151)]), /later than/);
  const x = world();
  const b = x.step(() => [x.block(x.founder, [], 70), x.block(x.miner, [], 120)]);
  assert.equal(b.producer, x.miner.address);
  assert.equal(x.chain.balance(x.miner.address), 10n * UNIT);
  const y = world();
  const forged = y.step(() => [{ ...y.block(y.friend), by: y.miner.address }]);
  assert.equal(forged.producer, null);
});
test('locking earns checks, wrong answers earn nothing, unlocking takes time', () => {
  const w = world();
  w.step(() => [w.block(w.founder, [w.op(w.founder, { to: w.friend.address, amount: 100 })])]);
  w.step(() => [w.block(w.founder, [w.op(w.friend, { kind: 'lock', amount: 60 })])]);
  assert.equal(w.chain.balance(w.friend.address), 40n * UNIT);
  let b;
  for (let i = 0; i < 5; i++) { b = w.step(); if (i < 4) assert.equal(b.checker, null, 'not before the lookback'); }
  assert.equal(b.checker, w.friend.address);
  assert.deepEqual(w.step().standIns, [w.friend.address], 'lockers replace the founder');
  const at = w.now(), fp = w.chain.fingerprint;
  // Answer the latest check correctly and the one before it with nonsense.
  w.step(() => [w.post(C.makeCheck(w.friend, { round: at, fingerprint: fp }, w.chain.id)),
    w.post(C.makeCheck(w.friend, { round: at - 1, fingerprint: 'nonsense' }, w.chain.id))]);
  const results = [];
  for (let i = 0; i < 4; i++) results.push(...w.step().checked);
  assert.deepEqual(results.filter(r => r.ok).map(r => r.round), [String(at)]);
  assert.equal(w.chain.balance(w.friend.address), 42n * UNIT);

  w.step(() => [w.block(w.friend, [w.op(w.friend, { kind: 'unlock', amount: 60 })])]);
  assert.equal(w.chain.balance(w.friend.address), 44n * UNIT);
  for (let i = 0; i < 100 - 1; i++) w.step();
  assert.equal(w.chain.balance(w.friend.address), 44n * UNIT);
  w.step();
  assert.equal(w.chain.balance(w.friend.address), 104n * UNIT);
  assert.equal(held(w.chain) + sum([...w.chain.locked.values()]), w.chain.supply, 'no FRONK appears or vanishes');
});
test('checkpoints carry on exactly, and only from people we trust', () => {
  const w = world();
  w.step(() => [w.block(w.founder, [w.op(w.founder, { to: w.friend.address, amount: 100 })])]);
  w.step(() => [w.block(w.founder, [w.op(w.friend, { kind: 'lock', amount: 60 })])]);
  for (let i = 0; i < 6; i++) w.step();
  // A post for a later round is waiting, so the checkpoint has to carry it.
  const early = C.makeBlock(w.friend, { round: w.now() + 2, part: 0, ops: [w.op(w.friend, { to: w.founder.address, amount: 7 })] }, w.chain.id);
  w.step(() => [w.post(early, 100)]);
  const say = (...texts) => texts.map(text => ({ text, time: w.now() * 60 + 160 }));
  const look = (list, id = w.chain.id) => K.follow(list, w.chain.genesis, id).newest;
  const p = K.pack(w.founder, w.chain, 'cursor'), fake = K.pack(newKey(), w.chain, 'cursor');
  assert.equal(look(say(...fake.pieces, fake.notice)), null, 'a stranger');
  assert.equal(look(say(...p.pieces.slice(1), p.notice)), null, 'a missing piece');
  assert.equal(look(say(...p.pieces, p.notice), 'another chain'), null);
  const junk = Buffer.from(p.pieces[0], 'base64'); junk[junk.length - 1] ^= 1;
  const { chain, cursor } = look(say('junk', null, junk.toString('base64'), ...[...p.pieces].reverse(), p.notice));
  assert.equal(cursor, 'cursor');
  chain.posts = [...w.chain.posts]; // a real node works these out from Solana
  for (let i = 0; i < 9; i++) {
    const r = round(w.now() + 1 + i, [[w.miner, 5]]);
    const [x, y] = [chain.step(r, []), w.chain.step(r, [])];
    assert.deepEqual(x, y);
  }
  assert.ok(chain.balance(w.founder.address) > 907n * UNIT, 'the waiting transfer went through');
});

test('checkpoint updates rebuild the ledger in order, and stop at a gap', () => {
  const w = world();
  const holders = Array.from({ length: 60 }, () => newKey());
  const list = [], heights = [], say = p => { list.push([...p.pieces, p.notice].map(text => ({ text, time: w.now() * 60 + 160 }))); heights.push(w.chain.height); return p.next; };
  w.step(() => [w.block(w.founder, [w.op(w.founder, { to: w.friend.address, amount: 300 })])]);
  let base = say(K.pack(w.founder, w.chain, 'c0'));
  for (let u = 1; u <= 4; u++) {
    for (let i = 0; i < 6; i++) {
      w.step(() => [w.block(u > 1 ? w.friend : w.founder, [
        w.op(w.friend, i === 2 && u < 3 ? { kind: 'lock', amount: 20 } : i === 2 ? { kind: 'unlock', amount: u === 3 ? 10 : 30 } : { to: holders[(u * 6 + i) % 60].address, amount: 1 }),
      ])]);
    }
    base = say(K.pack(w.founder, w.chain, 'c' + u, base));
  }
  const look = messages => K.follow(messages, w.chain.genesis, w.chain.id).newest;
  const found = look(list.flat());
  assert.deepEqual([found.chain.height, found.cursor], [w.chain.height, 'c4']);
  const plain = c => ({ ...c, balances: new Map([...c.balances].sort()), locked: new Map([...c.locked].sort()), nonces: new Map([...c.nonces].sort()), blocks: [] });
  assert.deepEqual(plain(found.chain), plain(w.chain));
  assert.equal(look([...list[0], ...list[1], ...list[3], ...list[4]]).chain.height, heights[1], 'one update missing');
  // Whoever posts can restart from what they find.
  w.step();
  const more = K.pack(w.founder, w.chain, 'c5', K.asBase(found));
  assert.equal(look([...list.flat(), ...[...more.pieces, more.notice].map(text => ({ text, time: w.now() * 60 + 165 }))]).chain.fingerprint, w.chain.fingerprint);
});

// Runs a chain under the agreement rules. `signers` are the lockers who sign each tenth block.
function agreeing(lockers, linkFrom) {
  const w = world(1, linkFrom), keys = Array.from({ length: lockers }, () => newKey()), list = [];
  let base, due = [];
  const all = [w.founder, ...keys];
  Object.assign(w, { keys, list });
  w.go = (signers = keys, { ops = [], silent = false, founderSigns = false } = {}) => {
    const block = w.step(() => {
      const posts = due.map(d => w.post(d, 5)); due = [];
      const { standIns } = w.chain.duties(round(w.now(), [[w.miner, 5]])), maker = all.find(k => k.address === standIns[0]);
      return [...posts, ...(maker && !silent ? w.swift(maker, ops) : [])];
    });
    const v = w.chain.votes.find(x => x.height === w.chain.height);
    if (v || (founderSigns && w.chain.height % 10 === 0)) {
      const agrees = v ? signers.map(k => C.makeAgree(k, { height: v.height, fingerprint: v.fingerprint }, w.chain.id)) : [];
      const p = K.pack(founderSigns ? w.founder : keys.find(k => v.makers.includes(k.address)), w.chain, undefined, base);
      base = p.next;
      due.push(...agrees, C.decodePost(p.notice));
      const time = w.now() * 60 + 65;
      list.push(...agrees.map(a => ({ text: C.encodePost(a), time })), ...[...p.pieces, p.notice].map(text => ({ text, time })));
    }
    return block;
  };
  const give = (k, nonce) => C.makeOp(w.founder, { kind: 'transfer', to: k.address, amount: 51n * UNIT, nonce }, w.chain.id);
  w.go([], { ops: keys.map(give) });
  w.go([], { ops: keys.map(k => C.makeOp(k, { kind: 'lock', amount: 50n * UNIT, nonce: 0 }, w.chain.id)) });
  while (!w.chain.votes.length) w.go(keys, { founderSigns: true });
  return w;
}
const nextSettled = (w, signers) => { for (; ;) { const [s] = w.go(signers).settled; if (s) return s; } };

test('lockers who agree share the pot, and those who miss three stop counting until they return', () => {
  const w = agreeing(3), [a, b, c] = w.keys;
  assert.equal(w.chain.votes[0].pot, 20n * UNIT);
  nextSettled(w, [a, b]);
  const s = nextSettled(w, [a, b]);
  assert.deepEqual([s.agreed, s.percent, s.signers, s.lockers], [true, 66, 2, 3]);
  const { paid } = w.chain.blocks.at(-1), total = what => sum(paid.filter(p => p[1] === what).map(p => p[2]));
  assert.equal(total('agree'), 15n * UNIT);
  assert.equal(total('maker'), s.maker ? 5n * UNIT : 0n);
  assert.ok(!paid.some(p => p[1] === 'agree' && p[0] === c.address));
  let next;
  do next = nextSettled(w, [a, b]); while (next.lockers === 3);
  assert.equal(next.percent, 100, 'a and b are everyone now');
  do next = nextSettled(w, [a, b, c]); while (next.lockers === 2);
  assert.equal(next.signers, 3, 'c is back');
  assert.equal(held(w.chain) + sum([...w.chain.locked.values()]), w.chain.supply);
});

test('below two thirds nothing is paid', () => {
  const w = agreeing(4);
  nextSettled(w, w.keys.slice(0, 2));
  const s = nextSettled(w, w.keys.slice(0, 2));
  assert.deepEqual([s.agreed, s.percent, s.maker], [false, 50, null]);
  assert.ok(!w.chain.blocks.at(-1).paid.some(p => p[1] === 'agree'));
});

test('fast blocks: the first complete one wins, ties go to whoever was drawn first', () => {
  const w = agreeing(4), key = a => w.keys.find(k => k.address === a);
  const turns = () => w.chain.duties(round(w.now(), [[w.miner, 5]])).standIns.map(key);
  let b = w.step(() => { const [x, y] = turns(); return [...w.swift(y, [], 14), ...w.swift(x, [], 15)].slice(0, 1); });
  assert.equal(b.time + 14, w.chain.usedUntil, 'settles the moment a block is complete');
  let first;
  b = w.step(() => { const [x, y] = turns(); first = x.address; return [...w.swift(y, [], 16), ...w.swift(x, [], 16)]; });
  assert.equal(b.producer, first, 'same second');
  b = w.step(() => { const [x, y] = turns(); first = y.address; return [...w.swift(x, [], 7), ...w.swift(y, [], 14)]; });
  assert.equal(b.producer, first, 'x posted before its turn');
  b = w.step(() => { // x is missing a piece, so y's whole block counts
    const [x, y] = turns(), ops = Array.from({ length: 6 }, (_, i) => w.op(w.founder, { to: w.friend.address, amount: 1, nonce: w.chain.nonces.get(w.founder.address) + i }));
    first = y.address;
    return [...w.swift(x, ops, 9).slice(1), ...w.swift(y, [], 14)];
  });
  assert.equal(b.producer, first);
  assert.throws(() => w.step(() => { const [x] = turns(); return [...w.swift(x, [], 9), w.post(C.makeAgree(x, { height: 1, fingerprint: 'x' }, w.chain.id), 10)]; }), /later than/);
});

test('a block can carry a thousand transfers by pointing to them', () => {
  const w = agreeing(3), first = w.chain.nonces.get(w.founder.address);
  const ops = Array.from({ length: 1000 }, (_, i) => C.makeOp(w.founder, { kind: 'transfer', to: w.friend.address, amount: 1n, nonce: first + i }, w.chain.id));
  let posts;
  const b = w.step(() => {
    const maker = w.keys.find(k => k.address === w.chain.duties(round(w.now(), [[w.miner, 5]])).standIns[0]);
    const mail = ops.map(op => w.post({ type: 'mail', op }, 1));
    // One sent whole because nobody has seen it, one that points to nothing, the rest by reference.
    posts = w.swift(maker, ops, 12, new Set(ops.slice(1).map(C.opId)));
    return [...mail.slice(1), ...posts];
  });
  assert.equal(b.ops.length, 1000);
  assert.equal(posts.length, 14);
  for (const p of posts) { assert.ok(C.encodePost(p).length <= 940); const { time, ...bare } = p; assert.deepEqual(C.decodePost(C.encodePost(p)), bare); }
  assert.equal(w.chain.balance(w.friend.address), 1000n);
  assert.equal(b.fees, 10n * UNIT);
  assert.equal(b.paid.find(p => p[1] === 'fees')[2], 5n * UNIT, 'half to the block maker');
  assert.equal(held(w.chain) + sum([...w.chain.locked.values()]), w.chain.supply, 'and half is gone');
});

test('ten lockers signing together retire the founder for good, and the chain can restart without them', () => {
  const nine = agreeing(9);
  for (let i = 0; i < 40; i++) nine.go();
  assert.equal(nine.chain.retired, false);
  const w = agreeing(10);
  while (!w.chain.retired) w.go();
  while (w.chain.history.at(-1).length) w.go([], { silent: true }); // everyone leaves
  const op = () => w.op(w.founder, { to: w.friend.address, amount: 1 });
  while (!w.chain.open) assert.equal(w.step(() => w.swift(w.founder, [op()])).producer, null, 'not even the founder');
  assert.equal(w.step(() => w.swift(w.friend, [op()])).producer, w.friend.address);
  assert.equal(w.chain.open, false);
});

test('newcomers follow the lockers, and the founder stops counting once retired', () => {
  const w = agreeing(10);
  while (!w.chain.retired || w.chain.height % 10) w.go();
  const read = list => K.follow(list, w.chain.genesis, w.chain.id).newest, got = read(w.list);
  assert.deepEqual([got.why, got.chain.height, got.chain.fingerprint], ['lockers', w.chain.height, w.chain.fingerprint]);
  got.chain.posts = [...w.chain.posts];
  const mine = w.chain.sketch(), theirs = got.chain;
  for (let i = 0; i < 9; i++) { const r = round(w.now() + 1 + i, [[w.miner, 5]]); assert.deepEqual(theirs.step(r, []), mine.step(r, [])); }
  // A made-up ledger, properly sealed and signed by the founder, is refused.
  const forged = w.chain.sketch();
  const extra = 5n * UNIT;
  forged.supply += extra; forged.balances.set(w.founder.address, forged.balance(w.founder.address) + extra);
  forged.pot = forged.sealedPot; forged.votes = forged.votes.filter(v => v.height !== forged.height);
  forged.fingerprint = forged.seal();
  const p = K.pack(w.founder, forged);
  assert.equal(K.restore(w.chain.genesis, K.capture(forged)).chain.supply, forged.supply, 'it is well formed');
  assert.equal(read([...w.list, ...[...p.pieces, p.notice].map(text => ({ text, time: w.now() * 60 + 65 }))]).chain.fingerprint, w.chain.fingerprint);
  // Changing something without redoing the fingerprint doesn't even load.
  const bad = w.chain.sketch(); bad.idle = 7;
  assert.throws(() => K.restore(w.chain.genesis, K.capture(bad)), /fingerprint/);
});

test('history is squeezed, and replays the same', t => {
  const w = world(), store = new Store(tmp(t));
  for (let i = 0; i < 520; i++) {
    const r = round(w.now() + 1 + i, [[w.miner, 5]]);
    w.chain.step(r, []);
    store.archive(w.chain, r, [], undefined);
  }
  assert.equal(store.packs().length, 2);
  assert.ok(store.lines().length < 320);
  assert.equal(store.replay(w.chain.genesis).chain.fingerprint, w.chain.fingerprint);
  // As if the power went out between writing the pack and trimming the file.
  const first = fs.readFileSync(path.join(store.file('history'), store.packs()[1]));
  fs.writeFileSync(path.join(store.file('history'), '000003.br'), first);
  assert.equal(store.replay(w.chain.genesis).chain.fingerprint, w.chain.fingerprint);
});

test('amounts can be typed the way people type them', () => {
  for (const [typed, units] of [['.05', 50_000n], ['1,000', 1000n * UNIT], ['1,234,567.5', 1_234_567_500_000n], ['0.000001', 1n], [' 7 ', 7n * UNIT]]) assert.equal(C.parseAmount(typed), units);
  for (const bad of ['', '.', '0', '-1', '1e9', '1,00', '1.0000001', 'abc']) assert.throws(() => C.parseAmount(bad), bad);
});

test('a post that Solana lists late is taken into account', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], miner = newKey();
  const genesis = { ...C.makeGenesis({ founder: me.address, startRound: 100, oreNetwork: 'x', postNetwork: 'x' }) };
  const make = d => new FronkNode({ dir: d, genesis, ore: {}, postRpc: 'http://x', log: () => {}, clock: () => 6400 });
  const node = make(dir), feed = [];
  const say = (time, p) => feed.push({ signature: 's' + feed.length, time, text: C.encodePost(p) });
  node.ledger.time = async () => 6350;
  node.ledger.read = async after => feed.slice(after ? feed.findIndex(m => m.signature === after) + 1 : 0);
  const mine = id => C.makeSwiftBlocks(me, id, [], new Set(), node.chain.id, true)[0];
  for (const id of [100, 101, 102]) node.rounds.set(BigInt(id), round(id, [[miner, 5]]));
  say(6010, mine(100));
  await node.readInbox(); node.advance();
  assert.deepEqual(node.chain.blocks.map(b => b.producer), [me.address, null, null], 'gave up on two');
  say(6071, mine(101)); // was there all along, but not listed
  await node.readInbox(); node.advance();
  assert.deepEqual(node.chain.blocks.map(b => b.producer), [me.address, me.address, null]);
  const honest = make(tmp(t));
  honest.ledger.time = node.ledger.time; honest.ledger.read = node.ledger.read;
  honest.wallets = [];
  assert.equal(honest.chain.id, node.chain.id);
  for (const id of [100, 101, 102]) honest.rounds.set(BigInt(id), round(id, [[miner, 5]]));
  await honest.readInbox(); honest.advance();
  assert.equal(honest.chain.fingerprint, node.chain.fingerprint);
});

test('the attacks from the audit all fail', () => {
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('./attacks.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stdout + out.stderr);
});

test('starting up from a saved ledger gives the same result as replaying everything', t => {
  const w = world(1), store = new Store(tmp(t));
  for (let i = 0; i < 640; i++) { const r = round(w.now() + 1 + i, [[w.miner, 5]]); w.chain.step(r, []); store.archive(w.chain, r, [], undefined); }
  assert.ok(store.states().length >= 4 && store.savedState(w.chain.genesis).chain.height === 400);
  const quick = store.replay(w.chain.genesis).chain;
  store.dropStates(0);
  const slow = store.replay(w.chain.genesis).chain;
  assert.equal(quick.fingerprint, slow.fingerprint);
  assert.equal(slow.fingerprint, w.chain.fingerprint);
  assert.ok(quick.blocks.length >= 200);
});

test('two nodes cannot run from the same folder', t => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'running'), String(process.ppid));
  assert.throws(() => new Store(dir).lock(), /already running/);
  fs.writeFileSync(path.join(dir, 'running'), '999999999');
  new Store(dir).lock();
});

test('draws follow the weights', () => {
  let b = 0;
  for (let i = 0; i < 4000; i++) if (C.draw('t', { id: i, rng: '9' }, [['a', 1n], ['b', 3n]]) === 'b') b++;
  assert.ok(b > 2880 && b < 3120);
});
test('posts survive the trip, big blocks split, junk is ignored', () => {
  const w = world();
  const ops = Array.from({ length: 9 }, (_, nonce) => C.makeOp(w.founder, { kind: 'transfer', to: w.friend.address, amount: 7n, nonce }, w.chain.id));
  const parts = C.makeBlocks(w.founder, 5, ops, w.chain.id);
  assert.deepEqual(parts.map(p => p.ops.length), [4, 4, 1]);
  for (const p of [...parts, { type: 'mail', op: ops[0] }, C.makeCheck(w.friend, { round: 5, fingerprint: 'x' }, w.chain.id)]) {
    assert.ok(Buffer.from(C.encodePost(p), 'base64').length <= C.MAX_POST_BYTES);
    assert.deepEqual(C.decodePost(C.encodePost(p)), p);
  }
  for (const junk of ['', 'hello', 'RkI=', 'RkJhYWFh', C.encodePost(parts[0]).slice(0, 80)]) assert.equal(C.decodePost(junk), null);
});

test('several nodes agree, take over from each other, and late joiners catch up', { timeout: 120000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'net', voidRounds: [1006] });
  const rpc = await sol.listen();
  const timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } };
  const nodes = [];
  const join = (dir, genesis, full) => {
    const n = new FronkNode({ dir, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 120, log: () => {}, full });
    nodes.push(n); n.start(); return n;
  };
  t.after(async () => { await Promise.all(nodes.map(n => n.stop())); sol.server.close(); });
  const until = async (what, ok) => { for (let i = 0; i < 600; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('timed out: ' + what); };
  const dirA = tmp(t), founder = new Store(dirA).wallets()[0];
  const genesis = C.makeGenesis({ founder: founder.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing });

  const a = join(dirA, genesis), b = join(tmp(t), genesis);
  const [you, friend] = [a.wallets[0].address, b.wallets[0].address];
  await a.act({ kind: 'transfer', from: you, to: friend, amount: '200' });
  await assert.rejects(a.act({ kind: 'transfer', from: you, to: friend, amount: '9999' }), /not enough/);
  await until('friend is paid', () => b.chain.balance(friend) === 200n * UNIT);
  await b.act({ kind: 'lock', from: friend, amount: '100' });
  await until('friend is paid for agreeing', () => a.chain.blocks.some(x => x.paid.some(p => p[1] === 'agree' && p[0] === friend)));
  // Several quick transfers from both sides, handed to the network at once and out of order.
  await a.act({ kind: 'lock', from: you, amount: '100' });
  await until('both can make blocks', () => new Set(a.chain.blocks.slice(-12).map(x => x.producer)).size > 1 && a.chain.history.at(-1).length === 2);
  const had = a.chain.nonces.get(you), sentAt = a.chain.height;
  for (let i = 0; i < 3; i++) { await a.act({ kind: 'transfer', from: you, to: friend, amount: '1' }); await b.act({ kind: 'transfer', from: friend, to: you, amount: '1' }); }
  await until('quick transfers all land', () => a.chain.nonces.get(you) === had + 3 && (a.chain.nonces.get(friend) ?? 0) === 4 && !a.pending.length && !b.pending.length);
  assert.ok(a.chain.height - sentAt <= 7, `took ${a.chain.height - sentAt} blocks`);
  await until('friend makes blocks', () => a.chain.blocks.some(x => x.producer === friend));

  const line = b.view().activity.find(x => x.kind === 'earned');
  assert.ok(line.block + line.agree > 0 && parseFloat(line.amount) > 0);
  const settled = a.chain.blocks.find(x => x.settled.some(v => v.agreed)), milestone = settled.settled[0].height;
  const detail = await a.blockDetail(milestone);
  assert.deepEqual([detail.reward, detail.split.pot.state, detail.split.pot.paidIn], ['12', 'agreed', settled.height]);
  assert.ok(parseFloat(detail.split.miners.paid) > 5.99 && detail.miners.length === detail.split.miners.count);
  assert.notEqual(b.addressDetail(friend).earned.checking, '0');
  await assert.rejects(() => a.blockDetail(99999), /no block/);
  const late = join(tmp(t), genesis, true); // reads everything from the start
  await until('late joiner catches up', () => late.chain.height >= a.chain.height && a.chain.height > 8);
  assert.equal(late.joined, null);
  const real = late.latest;
  late.latest = late.chain.nextRound + 9n;
  assert.match(late.status().message, /^Catching up: block \d+ of \d+/);
  late.latest = real;
  assert.ok(a.view(you).progress.next.left !== undefined);
  await until('two agreements have passed', () => a.chain.blocks.some(x => x.settled.some(v => v.height >= 20 && v.agreed)));
  const quick = join(tmp(t), genesis);
  await until('a new node skips ahead', () => quick.joined && quick.chain.height > quick.joined.height + 2);
  assert.ok(quick.joined.height >= 20, 'past the first agreement');
  await until('older blocks are filled in', () => quick.fill?.finished);
  assert.equal(quick.mismatch, undefined, 'and they match the checkpoints');
  assert.deepEqual(quick.known().map(x => x.height), Array.from({ length: quick.chain.height }, (_, i) => i + 1));
  const plain = x => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? String(v) : v));
  const seen = quick.known(); await until('the other one has them too', () => late.chain.height >= seen.at(-1).height); // on a busy computer it may be a block behind
  for (const x of seen) assert.equal(plain(x), plain(late.known().find(y => y.height === x.height)));
  assert.equal(new Store(quick.store.dir).olderBlocks(genesis).size >= quick.joined.height, true, 'kept for next time');
  assert.equal(fs.readFileSync(quick.store.file('older-blocks.jsonl'), 'utf8').trim().split('\n').length, quick.joined.height, 'each read once');
  assert.equal(new Store(quick.store.dir).replay(genesis).joined.height, quick.joined.height, 'and remembers after a restart');
  const h = Math.min(...nodes.map(n => n.chain.height));
  const prints = nodes.map(n => n.chain.blocks.find(x => x.height === h).fingerprint);
  assert.equal(new Set(prints).size, 1, 'every node has the same fingerprint');

  // Restarting replays the saved history and carries on.
  await b.stop();
  const replayed = new Store(b.store.dir).replay(genesis).chain;
  assert.equal(replayed.fingerprint, b.chain.fingerprint);
  fs.appendFileSync(path.join(b.store.dir, 'archive.jsonl'), '{"chain":"other"}\n');
  assert.throws(() => new Store(b.store.dir).replay(genesis), /no good/);
});

test('a node makes blocks even while full rounds are slow to read', { timeout: 60000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'slow' }), rpc = await sol.listen(), dir = tmp(t);
  sol.noSnapshots = true;
  const genesis = C.makeGenesis({
    founder: new Store(dir).wallets()[0].address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing: { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } },
  });
  const ore = new OreReader({ rpc, rps: 5000 }), read = ore.readRound.bind(ore);
  ore.readRound = async id => { await new Promise(r => setTimeout(r, 6000)); return read(id); }; // past the deadline
  const node = new FronkNode({ dir, genesis, ore, postRpc: rpc, postRps: 5000, poll: 120, log: () => {} });
  t.after(async () => { await node.stop(); sol.server.close(); });
  node.start();
  for (let i = 0; i < 300 && !node.chain.blocks.some(b => b.producer); i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(node.chain.blocks.some(b => b.producer));
});

test('the one-request photo of a round equals the slow reading, and a bad one is not used', { timeout: 60000 }, async t => {
  for (const bad of [false, true]) {
    const sol = new DemoSolana({ roundSecs: 2, seed: 'photo' }), rpc = await sol.listen(), dir = tmp(t);
    sol.badSnapshots = bad;
    const genesis = C.makeGenesis({
      founder: new Store(dir).wallets()[0].address, startRound: 1001, oreNetwork: 'test', postNetwork: 'test', timing: { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } },
    });
    const ore = new OreReader({ rpc, rps: 5000 }), read = ore.readRound.bind(ore);
    let slow = 0;
    ore.readRound = id => { slow++; return read(id); };
    const node = new FronkNode({ dir, genesis, ore, postRpc: rpc, postRps: 5000, poll: 120, log: () => {} });
    const kept = [];
    const keep = node.keep.bind(node);
    node.keep = r => { kept.push(r); keep(r); };
    node.start();
    for (let i = 0; i < 200 && kept.length < 3; i++) await new Promise(r => setTimeout(r, 100));
    await node.stop();
    assert.ok(kept.length >= 3);
    for (const r of kept) assert.deepEqual(r, await read(r.id));
    assert.equal(slow > 0, bad);
    sol.server.close();
  }
});

test('a browser wallet can send with only a signature, and nothing else gets through', async t => {
  const dir = tmp(t), founder = new Store(dir).wallets()[0], phantom = newKey();
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: founder.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  const posted = [];
  node.ledger.post = async p => { posted.push(C.decodePost(p)); };
  node.chain.balances.set(phantom.address, 9n * UNIT);
  const request = { kind: 'transfer', from: phantom.address, to: founder.address, amount: '2.5' };
  const { op, text } = JSON.parse(JSON.stringify(node.prepareOutside(request), (_, x) => (typeof x === 'bigint' ? String(x) : x)));
  assert.match(text, /Amount: 2\.5 FRONK\nFee: 0\.01 FRONK/);
  await assert.rejects(node.submitOutside({ op: { ...op, amount: '9000000' }, sig: sign(phantom.seed, text) }), /signature/);
  await assert.rejects(node.submitOutside({ op, sig: sign(newKey().seed, text) }), /signature/);
  await node.submitOutside({ op, sig: sign(phantom.seed, text) });
  assert.equal(posted[0].op.amount, 2_500_000n);
  assert.throws(() => node.prepareOutside({ ...request, amount: '100' }), /not enough/);
  assert.throws(() => node.prepareOutside({ ...request, kind: 'lock' }), /only be locked/);
  assert.match(node.prepareOutside({ kind: 'name', from: phantom.address, name: 'Phantom1' }).text, /Claim the name Phantom1\n\nPrice: 5 FRONK, destroyed/);
  const seen = node.view(phantom.address, { name: 'Phantom', address: phantom.address });
  assert.equal(seen.activity[0].fromName, 'Phantom');
});

test('names cost FRONK, belong to whoever claims them first, and survive checkpoints', () => {
  const w = agreeing(3), [bob, eve, amy] = w.keys;
  const claim = (k, name, more = {}) => C.makeOp(k, { kind: 'name', name, amount: name ? w.chain.namePrice : 0n, nonce: w.chain.nonces.get(k.address) ?? 0, ...more }, w.chain.id, C.FEE);
  const before = w.chain.balance(bob.address);
  let b = w.go(w.keys, { ops: [claim(bob, 'Fronk'), claim(eve, 'fr0nk')] });
  assert.deepEqual([w.chain.publicName(bob.address), w.chain.publicName(eve.address), b.ops.length], ['Fronk', undefined, 1]);
  assert.equal(before - w.chain.balance(bob.address) + sum(b.paid.filter(p => p[0] === bob.address).map(p => p[2])), w.chain.namePrice + C.FEE);
  const books = () => assert.equal(held(w.chain) + sum([...w.chain.locked.values()]), w.chain.supply, 'the FRONK is gone');
  books();
  for (const bad of ['a b', 'ab', '12345', 'x'.repeat(21), 'Founder', '<b>']) assert.equal(w.go(w.keys, { ops: [claim(eve, bad)] }).ops.length, 0, bad);
  assert.equal(w.go(w.keys, { ops: [claim(eve, 'Cheap', { amount: 1n })] }).ops.length, 0, 'has to pay in full');
  w.go(w.keys, { ops: [claim(bob, 'Bobby')] });
  assert.equal(w.go(w.keys, { ops: [claim(eve, 'Fronk')] }).ops.length, 0, 'a name given up is held for a while');
  assert.equal(w.chain.findName('Fronk'), null);
  assert.equal(w.chain.findName('b0bby').by, bob.address);
  w.go(w.keys, { ops: [claim(bob, 'Fronk')] });
  assert.equal(w.chain.publicName(bob.address), 'Fronk', 'but its old owner can have it back');
  w.go(w.keys, { ops: [claim(amy, 'Amy')] }); w.go(w.keys, { ops: [claim(amy, '')] });
  assert.equal(w.chain.publicName(amy.address), undefined);
  books();
  while (w.chain.height % 10 || !w.chain.votes.some(v => v.height === w.chain.height)) w.go();
  const got = K.follow(w.list, w.chain.genesis, w.chain.id).newest.chain;
  assert.deepEqual([got.height, got.fingerprint, got.publicName(bob.address)], [w.chain.height, w.chain.fingerprint, 'Fronk']);
  const op = claim(bob, 'Again'), back = C.decodePost(C.encodePost({ type: 'mail', op })).op;
  assert.deepEqual(back, op);
  const early = world(), first = C.makeOp(early.founder, { kind: 'name', name: 'Early', amount: early.chain.namePrice, nonce: 0 }, early.chain.id, C.FEE);
  assert.throws(() => early.chain.apply(first), /open at block/);
});

test('a node updated late redoes the blocks it got wrong', t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], miner = newKey(), store = new Store(dir);
  const genesis = C.makeGenesis({ founder: me.address, startRound: 100, oreNetwork: 'x', postNetwork: 'x' });
  const right = new C.Chain(genesis);
  for (let id = 100; id < 106; id++) {
    const r = round(id, [[miner, 5]]);
    right.step(r, []);
    store.archive({ id: right.id, height: 1, last: right.last, fingerprint: id < 103 ? right.fingerprint : 'made under old rules' }, r, [], undefined);
  }
  const node = new FronkNode({ dir, genesis, ore: {}, postRpc: 'http://x', log: () => {} });
  assert.equal(node.chain.height, 3);
  assert.deepEqual([...node.rounds.keys()], [103n, 104n, 105n], 'ready to be worked out again');
});

test('the address book names people and stays out of trouble', t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], [a, b] = [newKey().address, newKey().address];
  const make = () => new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  const node = make();
  node.saveContact({ name: 'Zed', address: a }); node.saveContact({ name: 'Amy', address: b });
  node.saveContact({ name: 'Zoe', address: a });
  assert.deepEqual(make().contacts.map(c => c.name), ['Amy', 'Zoe'], 'renamed, sorted and kept');
  assert.equal(node.addressDetail(a).contact, 'Zoe');
  assert.equal(node.addressDetail(a).name, undefined, 'not mistaken for our own wallet');
  assert.throws(() => node.saveContact({ name: 'amy', address: a }), /already/);
  assert.throws(() => node.saveContact({ name: 'x', address: 'nope' }), /valid/);
  assert.throws(() => node.saveContact({ name: 'x', address: me.address }), /your own/);
  node.saveContact({ address: a, remove: true });
  assert.equal(node.contacts.length, 1);
  assert.equal(node.economy().holders, 1);
});

test('a spammer cannot crowd out other people', t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], people = Array.from({ length: 3 }, () => newKey()), spammers = Array.from({ length: 30 }, () => newKey());
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  for (const k of [...people, ...spammers]) node.chain.balances.set(k.address, 10n * UNIT);
  const send = (k, nonce) => C.makeOp(k, { kind: 'transfer', to: me.address, amount: 1n, nonce }, node.chain.id, C.FEE);
  for (const k of spammers) for (let i = 0; i < 205; i++) node.queue(send(k, i));
  assert.equal(node.pending.length, 5000, 'full');
  for (const k of people) assert.ok(node.queue(send(k, 0)), 'there is still room for others');
  assert.equal(node.pending.length, 5000);
  const first = node.outlook().ready.slice(0, 40).map(o => o.from);
  assert.ok(people.every(k => first.includes(k.address)), 'and they go in the very next block');
});

test('unlocking everything works with no spare FRONK for the fee', () => {
  const w = agreeing(3), k = w.keys[0];
  w.chain.supply -= w.chain.balance(k.address); w.chain.balances.set(k.address, 0n);
  const locked = w.chain.locked.get(k.address);
  w.go(w.keys, { ops: [w.op(k, { kind: 'unlock', amount: locked / UNIT, ...{} })] });
  if (locked % UNIT === 0n) assert.equal(w.chain.locked.has(k.address), false);
  assert.equal(held(w.chain) + sum([...w.chain.locked.values()]) + sum(w.chain.unlocking.map(u => u[1])), w.chain.supply);
});

test('a transfer that arrives before the one it follows is kept, and goes in right after it', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], other = newKey();
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  const send = (k, to, nonce, amount) => C.makeOp(k, { kind: 'transfer', to: to.address, amount: BigInt(amount) * UNIT, nonce }, node.chain.id);
  const [first, second, back] = [send(me, other, 0, 5), send(me, other, 1, 5), send(other, me, 0, 8)];
  for (const op of [back, second]) assert.ok(node.queue(op));
  assert.equal(node.outlook().ready.length, 0);
  assert.ok(!node.queue({ ...first, amount: 6n }), 'not what was signed');
  node.queue(first);
  assert.deepEqual(node.outlook().ready.map(o => o.sig), [first, second, back].map(o => o.sig));
  assert.equal(node.projected().balance(other.address), 2n * UNIT - C.FEE);
});

test('transfers signed with the old wording still count', () => {
  const w = world(), op = { kind: 'transfer', from: w.founder.address, to: w.friend.address, amount: 5n * UNIT, nonce: 0 };
  const sig = sign(w.founder.seed, `FronkChain transfer\nChain: ${w.chain.id}\nFrom: ${op.from}\nTo: ${op.to}\nFronkles: ${op.amount}\nNonce: 0`);
  w.chain.apply({ ...op, sig });
  assert.equal(w.chain.balance(w.friend.address), 5n * UNIT);
});

test('the wallet server ignores other websites and never reveals keys', async t => {
  const dir = tmp(t), w = new Store(dir).wallets()[0];
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: w.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  const server = await node.serve(0);
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = headers => fetch(url + '/api/wallets', { method: 'POST', headers, body: '{"name":"Dave"}' }).then(r => r.status);
  assert.equal(await post({ 'content-type': 'application/json', origin: 'https://evil.example' }), 403);
  assert.equal(await post({ 'content-type': 'text/plain', 'x-fronk-key': node.key }), 415);
  assert.equal(await post({ 'content-type': 'application/json' }), 401);
  assert.equal(await post({ 'content-type': 'application/json', 'x-fronk-key': node.key }), 200);
  const state = await (await fetch(url + '/api/state', { headers: { 'x-fronk-key': node.key } })).text();
  assert.ok(!state.includes(node.key) && !state.includes(node.code));
  assert.ok(!node.wallets.some(x => state.includes(x.seed)) && !state.includes(node.postage.seed));
});

// ---------------------------------------------------------------- version 0.9: linking, bonus and penalty
const books = w => assert.equal(held(w.chain) + sum([...w.chain.locked.values()]) + sum(w.chain.unlocking.map(u => u[1])), w.chain.supply, 'no FRONK appears or vanishes');
/** Lockers, plus three ORE miners with 5%, 15% and 80% of the SOL. */
function linked(lockers = 4, linkFrom = 1) {
  const w = agreeing(lockers, linkFrom), miners = [newKey(), newKey(), newKey()];
  const over = () => { const r = round(w.now(), [[miners[0], 5], [miners[1], 15], [miners[2], 80]]); return { miners: r.miners, sol: r.sol }; };
  w.miners = miners;
  w.link = (miner, node, more = {}) => {
    const nonce = w.chain.nonces.get(miner.address) ?? 0;
    return C.makeOp(miner, { kind: 'link', to: node.address, consent: C.makeConsent(node, { from: miner.address, nonce }, w.chain.id), amount: 0, nonce, ...more }, w.chain.id, C.FEE);
  };
  let due = [];
  /** One round with everybody behaving, or as told. */
  w.run = ({ ops = [], extra = () => [], maker, after = 12, signers = w.keys } = {}) => {
    const b = w.step(() => {
      const posts = due.map(d => w.post(d, 1)); due = [];
      const d = w.chain.duties({ ...round(w.now(), []), ...over() });
      const key = maker === undefined ? [...w.keys, w.founder].find(k => k.address === d.runner) ?? [...w.keys, w.founder].find(k => k.address === d.standIns[0]) : typeof maker === 'function' ? maker(d) : maker;
      return [...posts, ...extra(), ...(key ? w.swift(key, ops, after) : [])];
    }, over());
    const v = w.chain.votes.find(x => x.height === w.chain.height);
    if (v) due.push(...signers.map(k => C.makeAgree(k, { height: v.height, fingerprint: v.fingerprint }, w.chain.id)));
    books(w);
    return b;
  };
  w.earn = (b, k, what) => sum(b.paid.filter(p => p[0] === k.address && p[1] === what).map(p => p[2]));
  for (let i = 0; i < 25; i++) w.run();
  return w;
}

test('rewards are 6 / 2 / 2 / 2, and the bonus never beats a miner\'s normal share', () => {
  const w = linked(), [small, mid, big] = w.miners, [a, b, c] = w.keys;
  let x = w.run();
  assert.deepEqual([small, mid, big].map(k => w.earn(x, k, 'mining')), [300_000n, 900_000n, 4_800_000n]);
  assert.ok(!x.paid.some(p => p[1] === 'bonus'), 'nobody has linked yet');
  assert.equal(x.paid.find(p => p[1] === 'block')[2], 2n * UNIT);
  w.run({ ops: [w.link(small, a)] });
  for (let i = 0; i < 5; i++) x = w.run();
  assert.equal(w.earn(x, small, 'bonus'), 300_000n, 'double, not the whole 2 FRONK');
  w.run({ ops: [w.link(mid, b), w.link(big, c)] });
  for (let i = 0; i < 5; i++) x = w.run();
  assert.deepEqual([small, mid, big].map(k => w.earn(x, k, 'bonus')), [100_000n, 300_000n, 1_600_000n], 'everybody linked: 2 shared by SOL');
  w.run({ signers: [] });
  let last; for (let i = 0; i < 50; i++) last = w.run({ signers: [b, c] });
  assert.equal(w.earn(last, small, 'bonus'), 0n, 'a node that stops signing stops earning');
  assert.ok(w.earn(last, mid, 'bonus') > 0n);
});

test('the elected miner\'s node goes first, and nobody waits when there isn\'t one', () => {
  const w = linked(), key = a => w.keys.find(k => k.address === a);
  let b = w.run({ maker: d => { assert.ok(d.starts.get(d.standIns[0]) === 0 && !d.runner); return key(d.standIns[0]); }, after: 0 });
  assert.equal(b.producer, b.standIns[0], 'a stand-in in the very first second');
  assert.equal(w.chain.usedUntil, b.time);
  b = w.run({ maker: d => key(d.standIns.find(s => s !== d.standIns[0])), after: 7 });
  assert.equal(b.producer, null, 'the second one still has to wait 8 seconds');
  const nodes = w.keys.slice(0, 3);
  w.run({ ops: w.miners.map((m, i) => w.link(m, nodes[i])) });
  for (let i = 0; i < 5; i++) w.run();
  b = w.run({ after: 0 });
  const node = nodes[w.miners.findIndex(m => m.address === b.elected)].address;
  assert.deepEqual([b.producer, b.runner], [node, node]);
  assert.equal(b.paid.find(p => p[1] === 'block')[0], node, 'the node keeps the 2 FRONK');
  const other = d => key(d.standIns.find(s => s !== d.runner));
  assert.equal(w.run({ maker: other, after: 7 }).producer, null, 'stand-ins can\'t jump ahead of a node');
  const late = w.run({ maker: other, after: 18 });
  assert.ok(late.producer && late.producer !== late.runner, 'but take over when it is silent');
  assert.equal(w.run({ maker: w.miners[2], after: 20 }).producer, null, 'the mining wallet itself has no turn');
});

test('links can\'t be forged, replayed, taken over or made without the node', () => {
  const w = linked(), [m, n] = w.miners, [a, b] = w.keys, eve = newKey();
  const good = w.link(m, a), tries = {
    'signed by somebody else': { ...w.link(eve, a), from: m.address },
    'pointed at another node afterwards': { ...good, to: b.address },
    'without the node agreeing': w.link(m, a, { consent: C.makeConsent(eve, { from: m.address, nonce: 0 }, w.chain.id) }),
    'with consent given to somebody else': w.link(m, a, { consent: C.makeConsent(a, { from: n.address, nonce: 0 }, w.chain.id) }),
    'from another FronkChain': C.makeOp(m, { kind: 'link', to: a.address, consent: good.consent, amount: 0, nonce: 0 }, 'elsewhere', C.FEE),
    'carrying FRONK': w.link(m, a, { amount: 5 }),
  };
  for (const [why, op] of Object.entries(tries)) { assert.equal(w.run({ ops: [op] }).ops.length, 0, why); assert.equal(w.chain.links.size, 0, why); }
  const text = C.opText(good, w.chain.id, C.FEE);
  assert.match(text, new RegExp(`Node wallet: ${a.address}`)); assert.match(text, /can't move my SOL, ORE or FRONK/);
  assert.deepEqual(C.decodePost(C.encodePost({ type: 'mail', op: good })).op, good);
  w.run({ ops: [good] });
  assert.equal(w.chain.links.get(m.address), a.address);
  assert.equal(w.run({ ops: [w.link(n, a)] }).ops.length, 0, 'one miner per node');
  w.run({ ops: [w.link(m, b)] });
  assert.equal(w.chain.links.get(m.address), b.address, 'changed');
  assert.equal(w.run({ ops: [good] }).ops.length, 0, 'the old link can\'t be posted again');
  assert.equal(w.run({ ops: [w.op(eve, { kind: 'unlink', amount: 0 })] }).ops.length, 0, 'strangers can\'t end it');
  w.run({ ops: [w.op(b, { kind: 'unlink', amount: 0 })] });
  assert.equal(w.chain.links.size, 0, 'the node can');
  w.run({ ops: [w.link(m, a)] }); w.run({ ops: [w.op(m, { kind: 'unlink', amount: 0 })] });
  assert.equal(w.chain.links.size, 0, 'and so can the miner');
});

test('signing two answers costs a tenth, once, and only with real proof', () => {
  const w = linked(), [a, b] = w.keys, h = Math.floor(w.chain.height / 10) * 10;
  const say = (k, height, fingerprint) => C.makeAgree(k, { height, fingerprint }, w.chain.id);
  const real = C.makeProof(say(a, h, 'x'), say(a, h, 'y')), lock = w.chain.locked.get(a.address);
  assert.deepEqual(C.decodePost(C.encodePost(real)), real);
  const send = p => w.run({ extra: () => [w.post(p, 5)] }).punished;
  for (const [why, p] of Object.entries({
    'blaming somebody else': { ...real, by: b.address }, 'the same answer twice': C.makeProof(say(a, h, 'x'), say(a, h, 'x')),
    'a made-up second answer': { ...real, two: { ...real.two, answer: '11'.repeat(32) } }, 'a different block': { ...real, height: h - 10 },
    'answers about different blocks': C.makeProof(say(a, h, 'x'), say(a, h - 10, 'y')), 'the future': C.makeProof(say(a, h + 100, 'x'), say(a, h + 100, 'y')),
    'a stranger with nothing locked': C.makeProof(say(w.miners[0], h, 'x'), say(w.miners[0], h, 'y')),
  })) assert.deepEqual(send(p), [], why);
  assert.equal(w.chain.locked.get(a.address), lock);
  // Half is already on its way out, which doesn't help.
  w.run({ ops: [w.op(a, { kind: 'unlock', amount: 20 })] });
  const before = w.chain.supply, [hit] = send(real);
  assert.equal(hit.lost, (lock - 20n * UNIT) / 10n + (20n * UNIT - 0n) / 10n - (w.chain.unlocking.length ? C.FEE / 10n : 0n));
  assert.ok(w.chain.supply < before + 12n * UNIT);
  assert.equal(w.chain.locked.has(a.address), false, 'out until they lock again');
  assert.deepEqual(send(real), [], 'only once');
  const [, , at] = w.chain.unlocking.at(-1);
  assert.equal(Number(BigInt(at) - w.chain.nextRound), 1098, 'the rest takes a day');
});

test('a cheat isn\'t paid from the pot even if one of their answers was right', () => {
  const w = linked(), a = w.keys[0];
  while (!w.chain.votes.some(v => v.height === w.chain.height)) w.run();
  const v = w.chain.votes.at(-1), proof = C.makeProof(C.makeAgree(a, v, w.chain.id), C.makeAgree(a, { height: v.height, fingerprint: 'other' }, w.chain.id));
  assert.equal(w.run({ extra: () => [w.post(proof, 6)] }).punished.length, 1);
  let b; do b = w.run(); while (!b.settled.length);
  assert.equal(b.settled[0].signers, 3);
  assert.ok(!b.paid.some(p => p[1] === 'agree' && p[0] === a.address));
});

test('crossing into the new rules changes nothing before the switch', () => {
  const w = linked(4, 60), [m] = w.miners, a = w.keys[0];
  assert.throws(() => w.chain.apply(w.link(m, a)), /linking opens at block 60/);
  let b = w.run({ ops: [w.op(a, { kind: 'unlock', amount: 10 })] });
  assert.equal(b.linking, undefined);
  assert.equal(Number(BigInt(w.chain.unlocking[0][2]) - BigInt(b.round)), 100, 'the old wait');
  assert.equal(w.earn(b, m, 'mining'), 400_000n);
  while (w.chain.height < 59) b = w.run();
  assert.equal(w.earn(b, m, 'mining'), 400_000n);
  b = w.run();
  assert.equal(w.earn(b, m, 'mining'), 300_000n);
  for (let i = 0; i < 20; i++) w.run();
  w.run({ ops: [w.link(m, a)] });
  for (let i = 0; i < 5; i++) b = w.run();
  assert.equal(w.earn(b, m, 'bonus'), 300_000n);
});

test('checkpoints carry links, working nodes and penalties exactly', () => {
  const w = linked(), bases = [];
  w.run({ ops: w.miners.map((m, i) => w.link(m, w.keys[i])) });
  while (w.chain.height % 10) w.run();
  let p = K.pack(w.founder, w.chain, 'c'), msgs = [...p.pieces, p.notice].map(text => ({ text, time: w.chain.last.time + 65 }));
  const h = w.chain.height;
  w.run({ extra: () => [w.post(C.makeProof(...['x', 'y'].map(fingerprint => C.makeAgree(w.keys[3], { height: h, fingerprint }, w.chain.id))), 5)] });
  w.run({ ops: [w.op(w.miners[0], { kind: 'unlink', amount: 0 })] });
  while (w.chain.height % 10) w.run();
  p = K.pack(w.founder, w.chain, 'c', p.next);
  msgs = [...msgs, ...[...p.pieces, p.notice].map(text => ({ text, time: w.chain.last.time + 65 }))];
  const got = K.follow(msgs, w.chain.genesis, w.chain.id).newest.chain;
  assert.deepEqual([got.height, got.fingerprint, got.links.size, got.guilty.size], [w.chain.height, w.chain.fingerprint, 2, 1]);
  assert.deepEqual(got.crews, w.chain.crews);
  got.posts = [...w.chain.posts];
  const mine = w.chain.sketch();
  for (let i = 0; i < 9; i++) { const r = round(w.now() + 1 + i, [[w.miners[1], 5]]); assert.deepEqual(got.step(r, []), mine.step(r, [])); }
});

test('a password protects the keys on disk, and nothing is signed without it', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], file = path.join(dir, 'wallets.json');
  const genesis = C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' });
  const make = () => new FronkNode({ dir, genesis, ore: {}, postRpc: 'http://x', log: () => {} });
  const node = make();
  assert.throws(() => node.setPassword({ next: 'short' }), /10 characters/);
  node.setPassword({ next: 'correct horse' });
  node.addWallet({ name: 'Second' });
  assert.ok(!fs.readFileSync(file, 'utf8').includes(me.seed) && !/"seed"/.test(fs.readFileSync(file, 'utf8')));
  const again = make();
  assert.ok(again.sealed);
  assert.match(again.view().status.message, /password|Connecting/);
  await assert.rejects(again.act({ kind: 'transfer', from: me.address, to: newKey().address, amount: '1' }), /password/);
  assert.throws(() => again.addWallet({ name: 'x' }), /password/);
  assert.throws(() => again.openWallets('wrong horse'), /right/);
  assert.ok(again.sealed);
  again.openWallets('correct horse');
  assert.deepEqual([again.sealed, again.wallets[0].seed, again.wallets.length], [false, me.seed, 2]);
  assert.throws(() => again.setPassword({ password: 'nope', next: '' }), /right/);
  again.setPassword({ password: 'correct horse', next: '' });
  assert.equal(make().wallets[0].seed, me.seed);
  // Swapping two sealed keys around in the file is noticed.
  again.setPassword({ next: 'correct horse' });
  const list = JSON.parse(fs.readFileSync(file, 'utf8')); [list[0].sealed, list[1].sealed] = [list[1].sealed, list[0].sealed];
  fs.writeFileSync(file, JSON.stringify(list));
  assert.throws(() => make().openWallets('correct horse'), /right/);
});

test('rounds that were used long ago don’t pile up on the disk while a node runs', t => {
  const w = linked(), n = new FronkNode({ dir: tmp(t), genesis: w.chain.genesis, ore: {}, postRpc: 'http://x', log: () => {} }), lines = () => fs.readFileSync(path.join(n.store.dir, 'rounds.jsonl'), 'utf8').trim().split('\n').map(l => Number(JSON.parse(l).id));
  n.chain = { nextRound: 0n, chain: 1 }; for (let i = 1; i <= 1000; i++) { n.chain.nextRound = BigInt(i - 3); n.keep({ id: String(i) }); }
  const l = lines(); assert.ok(l.length < 700, String(l.length)); assert.equal(l.at(-1), 1000); assert.deepEqual(l, [...l].sort((a, b) => a - b)); assert.ok(l.includes(998) && !l.includes(1));
});

test('the explorer calls the monsters of a battle by their own names', async t => {
  const { MONSTERS } = await import('../src/battle.js'), html = fs.readFileSync(new URL('../src/wallet.html', import.meta.url), 'utf8'), w = linked(), n = new FronkNode({ dir: tmp(t), genesis: w.chain.genesis, ore: {}, postRpc: 'http://x', log: () => {} }), at = x => MONSTERS.findLastIndex(m => m.name === x);
  n.chain = w.chain; const b = { ...w.chain.last, miners: [], ops: [], paid: [], reward: 0n, checked: [] }, ev = b.events; n.known = () => [b]; const by = w.keys[0].address; b.events = [...(ev ?? []), { type: 'move', address: by, monster: at('Birbshot'), foe: at('Cakewalk'), hit: false, damage: 0, notes: [], tiles: [1], fainted: [at('Cakewalk')] }, { type: 'draw', side: 1, monster: at('Geopoodle'), tile: 3 }];
  const e = (await n.blockDetail(b.height)).events, m = e.find(x => x.type === 'move'); b.events = ev; assert.deepEqual([m.called, m.foeCalled, m.fell, m.address], ['Birbshot', 'Cakewalk', ['Cakewalk'], by]); assert.notEqual(m.name, 'Birbshot', 'that’s where the player’s name goes'); assert.equal(e.find(x => x.type === 'draw').called, 'Geopoodle');
  assert.ok(!/MONSTERS\[/.test(html), 'the page has no list of its own that could be in another order');
});

test('whoever is next in line leaves a checkpoint to somebody who is still posting it', async t => {
  const w = linked(), dir = tmp(t), [a, b] = w.keys, [c] = w.miners; while (!w.chain.votes.some(v => v.height === w.chain.height)) w.run();
  let now = w.chain.last.time + 100, posts = 0, looks = 0, there = []; const h = w.chain.height, piece = (k, ago) => ({ text: K.packPiece(k, Buffer.alloc(32, 7), 3, Buffer.from('part of a ledger')), time: now - ago });
  fs.writeFileSync(path.join(dir, 'wallets.json'), JSON.stringify([{ name: 'b', ...b }]));
  const n = new FronkNode({ dir, genesis: w.chain.genesis, ore: {}, postRpc: 'http://x', log: () => {}, clock: () => now });
  n.chain = w.chain; n.sol = 1; n.milestone(w.chain); n.ledger.post = async () => {}; n.ledger.recent = async where => { assert.equal(where, K.checkpointAddress(w.chain.id)); looks++; return there; }; n.postCheckpoint = async () => { posts++; };
  const m = n.milestones.get(h), list = [a.address, b.address]; m.vote = { ...m.vote, makers: list, weights: [[a.address, 1n]], makeBy: w.chain.last.time + 270 }; n.inbox.push({ signature: 's', time: now, post: C.makeAgree(a, { height: h, fingerprint: m.chain.fingerprint }, w.chain.id) });
  await n.agree(); assert.equal(posts + looks, 0, 'not our turn yet'); now += 60; there = [piece(a, 5)];
  await n.agree(); assert.deepEqual([posts, looks], [0, 1]); await n.agree(); assert.equal(looks, 1, 'and it doesn’t ask all the time'); now += 11; there = [piece(a, 2)]; await n.agree(); assert.deepEqual([posts, looks], [0, 2]);
  // Pieces by a stranger, a forged one, and old ones don't hold anybody up.
  now += 11; const fake = Buffer.from(piece(a, 1).text, 'base64'); fake[fake.length - 1] ^= 1; there = [piece(c, 1), { text: fake.toString('base64'), time: now }, { text: '', time: now }, piece(a, 31)];
  await n.agree(); assert.deepEqual([posts, looks], [1, 3], 'then it’s our turn'); await n.agree(); assert.equal(posts, 1);
});

test('a node never signs two answers, and reports anybody who does', async t => {
  const w = linked(), dir = tmp(t), [a, b] = w.keys;
  fs.writeFileSync(path.join(dir, 'wallets.json'), JSON.stringify([{ name: 'a', ...a }]));
  while (!w.chain.votes.some(v => v.height === w.chain.height)) w.run();
  const make = () => {
    const n = new FronkNode({ dir, genesis: w.chain.genesis, ore: {}, postRpc: 'http://x', log: () => {}, clock: () => w.chain.last.time + 60 }), out = [];
    n.chain = w.chain; n.sol = 1; n.milestone(w.chain); n.ledger.post = async p => { out.push(C.decodePost(p)); };
    n.findCheckpoint = async () => ({ newest: null }); n.postCheckpoint = async () => {};
    return { n, out };
  };
  const one = make(); await one.n.agree();
  assert.equal(one.out.length, 1);
  const two = make(); two.n.milestones.get(w.chain.height).chain.fingerprint = 'worked out differently'; await two.n.agree();
  assert.equal(two.out.length, 0, 'remembered after a restart');
  const h = w.chain.height, { n, out } = make();
  for (const fingerprint of ['x', 'y']) n.watch(C.makeAgree(b, { height: h, fingerprint }, w.chain.id));
  n.watch(C.makeAgree(w.miners[0], { height: h, fingerprint: 'x' }, w.chain.id));
  n.clock = () => w.chain.last.time + 600; await n.reportCheats(); await n.reportCheats();
  assert.deepEqual(out.map(p => p.type), ['proof']);
  assert.equal(w.run({ extra: () => [w.post(out[0], 5)] }).punished[0].address, b.address);
});

test('a mining wallet in the browser can link with one signature', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], phantom = newKey();
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  node.ledger.post = async () => {};
  assert.throws(() => node.prepareOutside({ kind: 'link', from: phantom.address, to: me.address }), /not enough FRONK/);
  node.chain.balances.set(phantom.address, UNIT);
  assert.throws(() => node.prepareOutside({ kind: 'link', from: phantom.address, to: newKey().address }), /kept on this computer/);
  const { op, text } = JSON.parse(JSON.stringify(node.prepareOutside({ kind: 'link', from: phantom.address, to: me.address }), (_, x) => (typeof x === 'bigint' ? String(x) : x)));
  await assert.rejects(node.submitOutside({ op: { ...op, consent: sign(newKey().seed, 'x') }, sig: sign(phantom.seed, text) }), /agreed/);
  await node.submitOutside({ op, sig: sign(phantom.seed, text) });
  assert.equal(node.projected().links.get(phantom.address), me.address);
});

test('nobody can lock at the last moment and share a pot that others built up', () => {
  const w = linked(), late = w.miners[2], next = () => { let b; do b = w.run({ signers: [...w.keys, late] }); while (!b.settled.length); return b; };
  while (w.chain.height % 10 !== 2) w.run();
  w.run({ ops: [w.op(late, { kind: 'lock', amount: 40 })] });
  const first = Math.ceil(w.chain.height / 10) * 10;
  let b = w.run();
  do b = next(); while (b.settled[0].height < first);
  assert.equal(w.earn(b, late, 'agree'), 0n, 'locked for only part of those ten rounds');
  b = next();
  assert.ok(w.earn(b, late, 'agree') > 0n, 'but shares the next one');
  assert.deepEqual(b.settled[0].absent, []);
});

test('dropping in and out to hold up checkpoints gets a locker left out for longer and longer', () => {
  const w = linked(5), bad = w.keys[0], good = w.keys.slice(1);
  w.run({ ops: [C.makeOp(w.founder, { kind: 'transfer', to: bad.address, amount: 200n * UNIT, nonce: w.chain.nonces.get(w.founder.address) }, w.chain.id)] });
  w.run({ ops: [w.op(bad, { kind: 'lock', amount: 110 })] }); // now 160 of 360
  while (w.chain.height % 10 !== 5) w.run();
  // The attacker signs only when that's needed to get back in.
  let failed = 0, all = 0; const benches = new Set();
  for (let i = 0; i < 700; i++) {
    const b = w.run({ signers: (w.chain.missed.get(bad.address) ?? 0) >= 3 ? w.keys : good });
    for (const s of b.settled) { all++; if (!s.agreed) failed++; }
    if (w.chain.bench.has(bad.address)) benches.add(w.chain.bench.get(bad.address));
  }
  const times = [...benches].map(x => Number(x.split('|')[1]));
  assert.ok(times.length >= 4 && failed / all < 0.35, `${failed} of ${all} failed, benched ${times.length} times`);
  if (process.env.SHOW) console.log(failed, 'of', all, [...benches]);
  // An outage that takes out everybody blames nobody.
  const o = linked(4);
  for (let i = 0; i < 60; i++) o.run({ signers: [] });
  assert.equal(o.chain.bench.size, 0);
  for (let i = 0; i < 40; i++) o.run();
  assert.ok(o.chain.blocks.at(-1).producer && o.chain.history.at(-1).length === 4, 'and they all come straight back');
});

test('the wallet keeps FRONK that is still arriving apart from what is yours already', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0];
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  node.ledger.post = async () => {};
  node.addWallet({ name: 'second' });
  const b = node.wallets[1].address, see = () => { const w = node.view(b).wallets[1]; return [w.available, w.arriving, w.balance]; };
  node.chain.balances.set(b, 2_400_000n); node.chain.locked.set(b, 20n * UNIT);
  await node.act({ kind: 'transfer', from: me.address, to: b, amount: '2' });
  assert.deepEqual(see(), ['2.4', '2', '2.4']);
  await node.act({ kind: 'lock', from: b, amount: '2' });
  assert.deepEqual(see(), ['0.39', '2', '2.4']);
  await node.act({ kind: 'transfer', from: b, to: me.address, amount: '1' });
  assert.deepEqual(see(), ['0', '1.38', '2.4'], 'spending some of what is still arriving');
});

test('a waiting name that somebody else got first says why, and earnings add up', async t => {
  const dir = tmp(t), me = new Store(dir).wallets()[0], other = newKey();
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: me.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x' });
  node.ledger.post = async () => {};
  await node.act({ kind: 'name', from: me.address, name: 'Alpha' });
  assert.equal(node.view(me.address).activity[0].stuck, undefined);
  node.chain.names.set('alpha'.replace(/l/g, 'l'), `${other.address}|alpha|`); node.chain.nameChanges = 1;
  assert.match(node.view(me.address).activity[0].stuck, /Alpha is taken/);
  const w = linked(), k = w.keys[0], blocks = w.chain.blocks, h = node.earnings(k.address, blocks);
  assert.equal(sum(h.map(x => C.parseAmount(x.amount === '0' ? '0.000001' : x.amount) - (x.amount === '0' ? 1n : 0n))), sum(blocks.flatMap(b => b.paid).filter(p => p[0] === k.address).map(p => p[2])));
  assert.deepEqual([h[0].from, h[0].to, h[1].from], [1, 10, 11]);
});

test('the leaderboard counts everything people own and every job they did', t => {
  const w = linked(), dir = tmp(t); fs.writeFileSync(path.join(dir, 'wallets.json'), JSON.stringify([{ name: 'a', ...w.keys[0] }]));
  w.run({ ops: [w.op(w.keys[1], { kind: 'unlock', amount: 20 })] });
  const n = new FronkNode({ dir, genesis: w.chain.genesis, ore: {}, postRpc: 'http://x', log: () => {} }); n.chain = w.chain;
  const b = n.leaderboard(), row = (k, key) => b[k].rows.find(r => r.address === key.address);
  assert.ok(Math.abs(b.held.rows.reduce((x, r) => x + parseFloat(r.amount.replaceAll(',', '')), 0) - Number(w.chain.supply) / 1e6) < 1e-3, 'held adds up to every FRONK there is');
  assert.equal(b.locked.rows.length, 4);
  assert.equal(b.blocks.rows.reduce((x, r) => x + r.amount, 0), b.made);
  assert.ok(b.agreed > 0 && row('checkpoints', w.keys[0]).amount === b.agreed && row('held', w.keys[0]).yours);
  assert.ok(b.held.rows.every((r, i) => r.rank === i + 1));
});

// ---------------------------------------------------------------- Fronk, the forum and the wall (0.10)
const PLAYS = await import('../src/play.js');
const { decent } = await import('../src/names.js');
/** A chain under the newest rules, with some people who have FRONK. */
function playground(playFrom = 1, people = 4, fightFrom = 1, fishFrom = 1, refishFrom = 1, refightFrom = fightFrom) {
  const founder = newKey(), miner = newKey(), who = Array.from({ length: people }, newKey);
  const chain = new C.Chain({ ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), playFrom, fightFrom, fishFrom, refishFrom, refightFrom });
  for (const k of who) { chain.balances.set(k.address, 1000n * UNIT); chain.nonces.set(k.address, 0); chain.supply += 1000n * UNIT; } // they've claimed what they have
  let id = 99;
  const op = (key, kind, amount, more = {}, ahead = 0) => C.makeOp(key, { kind, amount, nonce: (chain.nonces.get(key.address) ?? 0) + ahead, ...more }, chain.id, C.FEE);
  const step = (...ops) => {
    id++;
    const r = round(id, [[miner, 5]]);
    const mail = ops.map(o => ({ ...C.decodePost(C.encodePost({ type: 'mail', op: o })), time: r.time }));
    const blocks = C.makeSwiftBlocks(founder, id, ops, new Set(ops.map(C.opId)), chain.id, true).map(b => ({ ...C.decodePost(C.encodePost(b)), time: r.time + 5 }));
    const made = chain.step(r, [...mail, ...blocks]);
    const all = m => [...m.values()].reduce((a, b) => a + b, 0n);
    assert.equal(held(chain) + all(chain.locked) + chain.unlocking.reduce((n, u) => n + u[1], 0n) + chain.fishPot + chain.seasonPot + W.heldHere(chain), chain.supply, 'every fronkle is accounted for');
    return made;
  };
  const refuse = (o, why) => assert.throws(() => chain.sketch().apply(o), why);
  const feed = (k, more) => op(k, 'feed', PLAYS.MEAL_PRICE, { pet: chain.pet?.n ?? 1, ...more });
  return { chain, who, founder, op, step, refuse, feed };
}

test('Fronk eats, turns people away when full or fed twice, and his meals are destroyed', () => {
  const w = playground(), { chain, who: [a, b] } = w;
  w.step();
  w.refuse(w.feed(a), /too full/);
  for (let i = 0; i < 100; i++) w.step();
  const before = chain.supply, had = chain.balance(a.address), food = chain.pet.food;
  const made = w.step(w.feed(a));
  assert.equal(made.ops.length, 1);
  assert.equal(had - chain.balance(a.address), UNIT / 2n + C.FEE);
  assert.equal(chain.supply - before, 6n * UNIT + 2n * UNIT - UNIT / 2n - C.FEE / 2n); // miners and the block maker, less what is destroyed
  assert.equal(chain.pet.food, food + PLAYS.MEAL - 100);
  w.refuse(w.feed(a), /somebody else/);
  w.refuse(w.op(b, 'feed', UNIT, { pet: 1 }), /wrong price/);
  w.refuse(w.op(b, 'feed', UNIT), /bad signature/);
  w.refuse(w.feed(b, { pet: 2 }), /earlier pup/);
  assert.equal(chain.pet.meals, 1);
});
test('Fronk dies when nobody feeds him, a new pup arrives, and meals for the old one are refused', () => {
  const w = playground(), { chain, who: [a] } = w;
  let died;
  for (let i = 0; i < 554; i++) died = w.step().events.find(e => e.type === 'died');
  assert.ok(died, 'a full belly lasts 554 blocks');
  assert.equal(chain.pet.n, 2);
  assert.equal(PLAYS.petName(chain.pet), 'Fronk the 2nd');
  assert.equal(JSON.parse(chain.graves.get('1'))[0], 'Fronk');
  w.refuse(w.feed(a, { pet: 1 }), /earlier pup/);
  assert.equal(chain.feeders.size, 0);
  assert.equal(PLAYS.hunger(PLAYS.WEEK * 2), 120);
});
test('ten meals and seven days earn socks once, kept after he dies', () => {
  const w = playground(), { chain, who: [a, b, c] } = w;
  w.step();
  chain.pet = { ...chain.pet, born: chain.height - PLAYS.WEEK + 3 };
  chain.feeders = new Map([[a.address, 10], [b.address, 12], [c.address, 9]]);
  w.step();
  assert.equal(chain.socks.size, 0, 'not a week old yet');
  w.step();
  const { events } = w.step();
  assert.deepEqual([...chain.socks], [[b.address, 2], [a.address, 3]], 'the best feeder first, and pair 1 stays aside');
  assert.ok(!events.some(e => e.address === c.address));
  chain.pet = { ...chain.pet, food: PLAYS.FULL / 2 };
  w.step(w.feed(c));
  assert.equal(chain.socks.get(c.address), 4, 'later feeders can still earn them');
  chain.pet = { ...chain.pet, food: 1 };
  w.step(); w.step();
  assert.equal(chain.socks.size, 3);
  assert.equal(chain.pet.n, 2);
});
test('naming Fronk works once per pup, with the username filter', () => {
  const w = playground(), { chain, who: [a, b] } = w, P = PLAYS.CHRISTEN_PRICE;
  w.step(w.op(b, 'name', C.NAME_PRICE, { name: 'Walrus' }));
  w.refuse(w.op(a, 'christen', P, { pet: 1, name: 'Walru5' }), /public name/);
  w.refuse(w.op(a, 'christen', P, { pet: 1, name: 'founder' }), /can’t be called/);
  w.refuse(w.op(a, 'christen', P, { pet: 1, name: 'Sh1tface' }), /can’t be called/);
  w.refuse(w.op(a, 'christen', P, { pet: 1, name: 'no spaces' }), /letters|name/i);
  w.refuse(w.op(a, 'christen', UNIT, { pet: 1, name: 'Biscuit' }), /wrong price/);
  w.step(w.op(a, 'christen', P, { pet: 1, name: 'Biscuit' }), w.op(b, 'christen', P, { pet: 1, name: 'Muffin' }));
  assert.equal(PLAYS.petName(chain.pet), 'Biscuit');
  assert.equal(chain.balance(a.address), 1000n * UNIT - P - C.FEE);
});
test('the word list catches disguises and leaves innocent names alone', () => {
  for (const ok of ['striders', 'SunnyAfternoon', 'Therapist', 'Assassin', 'Scunthorpe', 'Hancock', 'Grape', 'Sussex', 'Pakistan', 'Snigger', 'Analyst', 'Nazir', 'Dickens', 'Cassandra', 'Titanic', 'Swanky', 'Specials']) assert.ok(decent(ok), ok);
  for (const bad of ['5h1t', 'xxFUCKxx', 'fuuuuck', 'A5S', 'cunt99', 'dick7', 'N4zi', 'w1488w']) assert.ok(!decent(bad), bad);
});
test('new names pass the word list from the switch on, and names from before it stay', () => {
  const w = playground(5), { chain, who: [a, b] } = w;
  w.step(w.op(a, 'name', chain.namePrice, { name: 'Shithead' }));
  assert.equal(chain.publicName(a.address), 'Shithead');
  for (let i = 0; i < 6; i++) w.step();
  assert.equal(chain.publicName(a.address), 'Shithead');
  w.refuse(w.op(b, 'name', chain.namePrice, { name: 'Bullshit' }), /isn’t allowed/);
});
test('the forum: prices, replies, tips and tidy text', () => {
  const w = playground(), { chain, who: [a, b] } = w, had = chain.balance(a.address);
  const said = 'Hello 👋 café, <b>not bold</b>';
  const made = w.step(w.op(a, 'post', UNIT, { parent: 0, text: said }));
  assert.equal(had - chain.balance(a.address), UNIT);
  assert.ok(made.paid.some(p => p[1] === 'fees' && p[2] === UNIT / 2n));
  assert.equal(PLAYS.readPost(chain.forum.get('1')).text, said);
  w.step(w.op(b, 'post', UNIT / 4n, { parent: 1, text: 'Hi' }));
  w.refuse(w.op(b, 'post', UNIT / 4n, { parent: 2, text: 'x' }), /topic is gone/);
  w.refuse(w.op(b, 'post', UNIT / 4n, { parent: 0, text: 'x' }), /wrong price/);
  for (const text of ['', ' x', 'a\nb', 'x'.repeat(281), 'left\u202eright', 'z\u200bero', '\u0000']) w.refuse(w.op(b, 'post', UNIT, { parent: 0, text }));
  const was = chain.balance(a.address);
  w.step(w.op(b, 'tip', 3n * UNIT, { post: 1, to: a.address }));
  assert.equal(chain.balance(a.address) - was, 3n * UNIT);
  assert.equal(chain.tips.get('1'), 3n * UNIT);
  w.refuse(w.op(a, 'tip', UNIT, { post: 1, to: a.address }), /yourself/);
  w.refuse(w.op(a, 'tip', UNIT, { post: 2, to: a.address }), /somebody else/);
  const longest = w.op(a, 'post', UNIT, { parent: 0, text: '🐕'.repeat(140) });
  assert.ok(Buffer.from(C.encodePost({ type: 'mail', op: longest }), 'base64').length <= C.MAX_POST_BYTES);
  assert.equal(w.step(longest).ops.length, 1);
});
test('it takes three lockers with over half of the locked FRONK to cover a post', () => {
  const w = playground(), { chain, who: [a, b, c, d] } = w;
  w.step(w.op(a, 'post', UNIT, { parent: 0, text: 'Buy my coin' }), w.op(b, 'lock', 100n * UNIT), w.op(c, 'lock', 100n * UNIT), w.op(d, 'lock', 100n * UNIT));
  w.refuse(w.op(a, 'flag', 0n, { post: 1, on: true }), /locked/);
  w.step(w.op(b, 'flag', 0n, { post: 1, on: true }), w.op(c, 'flag', 0n, { post: 1, on: true }));
  assert.ok(!PLAYS.covered(chain, '1'));
  w.refuse(w.op(b, 'flag', 0n, { post: 1, on: true }), /already/);
  w.step(w.op(d, 'flag', 0n, { post: 1, on: true }));
  assert.ok(PLAYS.covered(chain, '1'));
  w.step(w.op(d, 'flag', 0n, { post: 1, on: false }));
  assert.ok(!PLAYS.covered(chain, '1'));
  // Somebody big with two tiny helpers doesn't get there without half of everything locked.
  chain.locked.clear(); const [big, s1, s2, other] = [b, c, d, a].map(k => k.address);
  for (const x of [big, s1, s2]) chain.flags.set(`1:${x}`, 1);
  chain.locked.set(big, 400n * UNIT); chain.locked.set(s1, 10n * UNIT); chain.locked.set(s2, 10n * UNIT); chain.locked.set(other, 420n * UNIT);
  assert.ok(!PLAYS.covered(chain, '1'), 'exactly half is not enough');
  assert.deepEqual(PLAYS.flaggers(chain, '1').map(([x]) => x), [big, ...[s1, s2].sort()], 'and everybody sees who tried');
  chain.locked.set(other, 419n * UNIT); assert.ok(PLAYS.covered(chain, '1'));
  chain.locked.delete(s1); assert.ok(!PLAYS.covered(chain, '1'), 'whoever unlocks stops counting');
});
test('old posts fade, and flooding one topic can\'t push out the others', () => {
  const chain = { forum: new Map([['1', JSON.stringify([0, 'a', 10, 'quiet'])]]), tips: new Map([['3', 1n]]), flags: new Map([['3:x', 1], ['1:x', 1]]) };
  for (let i = 2; i < 1500; i++) chain.forum.set(String(i), JSON.stringify([i === 2 ? 0 : 2, 'b', 20, 'x'.repeat(280)]));
  PLAYS.tidyForum(chain, 30);
  assert.ok(chain.forum.has('1') && chain.forum.has('2') && !chain.forum.has('3') && chain.forum.has('1499'));
  assert.ok([...chain.forum.values()].reduce((n, v) => n + PLAYS.readPost(v).text.length, 0) <= PLAYS.KEEP_BYTES);
  assert.deepEqual([[...chain.tips.keys()], [...chain.flags.keys()]], [[], ['1:x']]);
  PLAYS.tidyForum(chain, 21 + PLAYS.MONTH);
  assert.equal(chain.forum.size, 0);
});
test('pixels cost double to paint over, halve every day, and can never be overcharged', () => {
  const w = playground(), { chain, who: [a, b] } = w, p = UNIT / 20n;
  const paint = (k, amount, pixels) => w.op(k, 'paint', amount, { pixels });
  w.step(paint(a, 2n * p, [[0, 4], [9999, 15]]));
  assert.equal(chain.balance(a.address), 1000n * UNIT - 2n * p);
  assert.equal(PLAYS.quote(chain, b.address, [[0, 1]], chain.height + 1), 2n * p);
  assert.equal(PLAYS.quote(chain, a.address, [[0, 1]], chain.height + 1), p, 'your own is cheap to change');
  w.refuse(paint(b, p, [[0, 1]]), /costs 0.1/);
  w.step(paint(b, 50n * p, [[0, 1]]));
  assert.equal(chain.balance(b.address), 1000n * UNIT - 2n * p, 'only the real price is taken');
  assert.equal(PLAYS.quote(chain, a.address, [[0, 1]], chain.height + 1), 4n * p);
  assert.equal(PLAYS.quote(chain, a.address, [[0, 1]], chain.height + PLAYS.DAY), 2n * p);
  assert.equal(PLAYS.quote(chain, a.address, [[0, 1]], chain.height + 9 * PLAYS.DAY), 2n * p, 'somebody else’s never gets cheaper than this');
  assert.equal(PLAYS.quote(chain, a.address, [[777, 1]], chain.height + 1), p, 'an empty one does');
  { const old = Object.assign(Object.create(chain), { genesis: { ...chain.genesis, refightFrom: 99_999 } }); assert.equal(PLAYS.quote(old, a.address, [[0, 1]], chain.height + 9 * PLAYS.DAY), p, 'before the switch it did'); }
  for (const bad of [[], [[10000, 1]], [[1, 16]], [[1, 1], [1, 2]]]) w.refuse(paint(a, UNIT, bad));
  const most = paint(a, 8n * UNIT, Array.from({ length: PLAYS.MAX_PIXELS }, (_, i) => [i + 500, i % 16]));
  assert.ok(Buffer.from(C.encodePost({ type: 'mail', op: most }), 'base64').length <= C.MAX_POST_BYTES);
  assert.equal(w.step(most).ops.length, 1);
});
test('nothing new works before the switch block', () => {
  const w = playground(6), { chain, who: [a] } = w;
  const early = w.feed(a);
  assert.equal(w.step(early).ops.length, 0);
  assert.equal(chain.pet, null);
  while (chain.height < 6) w.step();
  assert.equal(chain.pet.n, 1);
});
test('changing any detail of a signed action breaks its signature', () => {
  const w = playground(), { chain, who: [a, b] } = w;
  w.step(w.op(b, 'post', UNIT, { parent: 0, text: 'one' }), w.op(b, 'post', UNIT, { parent: 0, text: 'two' }, 1));
  for (let i = 0; i < 60; i++) w.step();
  const tries = [[w.feed(a), { pet: 2 }], [w.op(a, 'post', UNIT, { parent: 0, text: 'yes' }), { text: 'no' }], [w.op(a, 'post', UNIT / 4n, { parent: 1, text: 'yes' }), { parent: 2 }],
    [w.op(a, 'tip', UNIT, { post: 1, to: b.address }), { post: 2 }], [w.op(a, 'paint', UNIT, { pixels: [[1, 1]] }), { pixels: [[1, 2]] }], [w.op(a, 'christen', PLAYS.CHRISTEN_PRICE, { pet: 1, name: 'Rex' }), { name: 'Max' }]];
  for (const [good, change] of tries) { chain.sketch().apply(good); w.refuse({ ...good, ...change }, /bad signature|earlier pup/); assert.deepEqual(C.decodePost(C.encodePost({ type: 'mail', op: good })).op, good); }
});
test('checkpoints carry Fronk, the forum and the wall exactly', () => {
  const w = playground(), { chain, who: [a, b, c] } = w, cursor = { sig: 'x' };
  for (let i = 0; i < 60; i++) w.step();
  w.step(w.feed(a), w.op(b, 'post', UNIT, { parent: 0, text: 'Hé' }), w.op(c, 'paint', UNIT, { pixels: [[5, 5], [6, 6]] }));
  while (chain.height % 10) w.step();
  chain.socks.set(a.address, 2); chain.fingerprint = chain.seal();
  const same = (x, y) => { for (const k of ['pet', 'feeders', 'graves', 'socks', 'forum', 'postCount', 'tips', 'flags', 'wall', 'artists', 'fingerprint']) assert.deepEqual(x[k], y[k], k); };
  const full = K.restore(chain.genesis, K.capture(chain, cursor)).chain;
  same(full, chain);
  const base = K.pack(a, chain, cursor).next;
  chain.pet = { ...chain.pet, food: PLAYS.FULL / 2 };
  w.step(w.feed(b), w.op(a, 'tip', UNIT, { post: 1, to: b.address }), w.op(b, 'paint', UNIT, { pixels: [[5, 9]] }, 1));
  while (chain.height % 10) w.step();
  same(K.applyUpdate(chain.genesis, base, K.captureUpdate(base, chain, cursor)).chain, chain);
});
test('only somebody who signed the checkpoint correctly is paid for posting it', () => {
  for (const [playFrom, paid] of [[1, false], [1e9, true]]) {
    const w = playground(playFrom), { chain, who } = w;
    for (const k of who) chain.locked.set(k.address, 100n * UNIT), chain.balances.set(k.address, 900n * UNIT);
    while (chain.height < 20) w.step();
    const v = chain.votes.at(-1), maker = who.find(k => k.address === v.makers[0]), at = chain.last.time + 20;
    chain.posts.push(...who.filter(k => k !== maker).map(k => ({ ...C.makeAgree(k, { height: v.height, fingerprint: v.fingerprint }, chain.id), time: at })));
    const n = { type: 'notice', height: v.height, count: 1, hash: 'ab'.repeat(32), parent: null, by: maker.address };
    chain.posts.push({ ...n, sig: sign(maker.seed, C.noticeText(n, chain.id)), time: at });
    const out = [];
    while (!out.length) out.push(...w.step().settled.filter(s => s.height === v.height));
    assert.equal(out[0].agreed, true);
    assert.equal(!!out[0].maker, paid);
    if (playFrom === 1) for (const k of who) assert.equal(PLAYS.deedsOf(chain, k.address)[2], k === maker ? 0 : 1, 'signing it right is counted, once');
  }
});
test('a node low on test SOL asks the faucet once, waits as told, and never off the test network', async t => {
  const { requestSol } = await import('../src/faucet.js');
  const reply = (status, body) => async (url, o) => { assert.equal(o.body, '{"devnet_address":"me"}'); return { status, body: [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))] }; };
  const at = s => new Date(s * 1000).toISOString();
  const good = await requestSol('me', 1000, reply(200, { network: 'devnet', devnet_address: 'me', next_available_at: at(90_000) }));
  assert.deepEqual([good.ok, good.next], [true, 90_030]);
  for (const [status, body, next] of [[429, { error: 'ip_limit', next_available_at: at(50_000) }, 50_030], [503, { error: 'sold_out_today', resets_at: at(9_000) }, 9_030], [428, { error: 'pow_required' }, 4_600], [429, 'slow down', 4_600], [200, 'null', 4_600], [403, { error: 'banned' }, 605_800], [429, { error: 'rate_limited', next_available_at: at(1e9) }, 605_800], [200, { network: 'mainnet', devnet_address: 'me' }, 4_600]]) {
    const r = await requestSol('me', 1000, reply(status, body));
    assert.deepEqual([r.ok, r.next], [false, next], JSON.stringify(body));
    assert.equal(typeof r.note, 'string');
  }
  for (const [net, times] of [['devnet', 2], ['mainnet', 0]]) {
    const dir = tmp(t); let now = 1000, asked = 0;
    const genesis = C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'test', postNetwork: net });
    const make = () => { const n = new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log() {}, clock: () => now, faucet: async (a, at) => { asked++; return { ok: false, note: 'busy', next: at + 5000 }; } }); n.ledger.balance = async () => 0.001; return n; };
    let n = make(); await n.checkPostage(); await n.checkPostage();
    n = make(); now += 4000; await n.checkPostage();
    now += 2000; await n.checkPostage();
    assert.equal(asked, times);
    n.ledger.balance = async () => 1; now += 9000; await n.checkPostage();
    assert.equal(asked, times);
  }
});
test('something stuck doesn\'t hold up what the same person does next', t => {
  const f = newKey(), a = newKey(), dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'wallets.json'), JSON.stringify([{ name: 'A', ...a }]));
  const genesis = C.makeGenesis({ founder: f.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' });
  const n = new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log() {} });
  n.chain.balances.set(a.address, 10n * UNIT); n.chain.supply += 10n * UNIT;
  const op = o => C.makeOp(a, { nonce: 0, ...o }, n.chain.id, C.FEE);
  n.queue(op({ kind: 'feed', pet: 1, amount: PLAYS.MEAL_PRICE }), true); // he's full
  assert.equal(n.outlook().ready.length, 0);
  n.queue(op({ kind: 'transfer', to: f.address, amount: UNIT }), true);
  assert.deepEqual(n.outlook().ready.map(o => o.kind), ['transfer']);
  assert.equal(n.outlook().chain.nonces.get(a.address), 1);
});
test('pair no. 1 of the alpaca socks arrives exactly at the switch block', () => {
  assert.ok(isAddress(C.FIRST_SOCKS) && !isWeak(C.FIRST_SOCKS));
  const f = newKey(), genesis = { ...C.makeGenesis({ founder: f.address, startRound: 1, oreNetwork: 'test', postNetwork: 'test' }) };
  delete genesis.playFrom; // like the live chain
  const chain = new C.Chain(genesis);
  while (chain.height < C.PLAY_FROM - 1) chain.step(round(chain.height + 1, [[f, 5]]), []);
  assert.equal(chain.socks.size, 0);
  chain.step(round(C.PLAY_FROM, [[f, 5]]), []);
  assert.deepEqual([...chain.socks], [[C.FIRST_SOCKS, 1]]);
  assert.equal(chain.pet.born, C.PLAY_FROM);
  assert.deepEqual([...K.restore(genesis, K.capture(chain, null)).chain.socks], [[C.FIRST_SOCKS, 1]]);
});
test('a block arranged to be slow can\'t keep nodes busy, and still counts', () => {
  const w = playground(1, 400), { chain, who } = w;
  w.step();
  const nonce = chain.nonces.get(w.founder.address) ?? 0;
  const backwards = Array.from({ length: 300 }, (_, i) => w.op(w.founder, 'transfer', 1n, { to: who[0].address }, 299 - i));
  assert.equal(nonce, 0);
  const never = who.map(k => w.op(k, 'transfer', 5000n * UNIT, { to: w.founder.address }));
  const t = performance.now(), made = w.step(...backwards, ...never);
  assert.ok(performance.now() - t < 3000);
  assert.equal(made.producer, w.founder.address);
  assert.equal(made.ops.length, 10);
});
test('actions posted before the switch can\'t be pointed to after it', () => {
  const w = playground(5), { chain, who: [a] } = w;
  while (chain.height < 4) w.step();
  const early = w.op(a, 'post', UNIT, { parent: 0, text: 'early' }), plain = w.op(a, 'transfer', UNIT, { to: w.founder.address });
  chain.posts.push(...[early, plain].map(op => ({ type: 'mail', op, time: chain.usedUntil - 5 })));
  const r = round(104, [[w.founder, 5]]);
  const point = C.makeSwiftBlocks(w.founder, 104, [early, plain], new Set([early, plain].map(C.opId)), chain.id, true).map(b => ({ ...b, time: r.time + 5 }));
  assert.equal(chain.step(r, point).ops.length, 0);
  assert.equal(chain.pet.n, 1);
});
test('damaged or edited files are set aside, and wallets are kept', t => {
  const dir = tmp(t), f = newKey();
  fs.writeFileSync(path.join(dir, 'wallets.json'), JSON.stringify([{ name: 'Mine', ...f }]));
  const genesis = C.makeGenesis({ founder: f.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), chain = new C.Chain(genesis), store = new Store(dir);
  for (let i = 100; i < 110; i++) { const r = round(i, [[f, 5]]); chain.step(r, []); store.archive(chain, r, [], null); }
  const file = path.join(dir, 'archive.jsonl'), good = fs.readFileSync(file, 'utf8');
  const open = () => new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log() {} });
  assert.equal(open().chain.fingerprint, chain.fingerprint);
  fs.writeFileSync(file, good + '{"half');
  const n = open();
  assert.equal(n.chain.height, 0);
  assert.equal(n.wallets[0].address, f.address);
  assert.ok(fs.readdirSync(dir).some(x => x.startsWith('old-history-set-aside-')));
  fs.writeFileSync(file, good);
  assert.throws(() => new FronkNode({ dir, genesis: { ...genesis, startRound: '101' }, ore: null, postRpc: 'http://127.0.0.1:1', log() {} }), /different FronkChain/);
});
test('the block progress bar keeps going when ORE moves on to its next round', t => {
  const genesis = { ...C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }) };
  let now = 1000;
  const n = new FronkNode({ dir: tmp(t), genesis, ore: null, postRpc: 'http://127.0.0.1:1', log() {}, clock: () => now });
  n.slotSecs = 0.4; n.delays = [20, 22, 21]; n.arrived = 995;
  const board = (roundId, start) => { n.board = { roundId, startSlot: start, endSlot: start + 160n, slot: start, at: now }; n.latest = roundId - 1n; };
  board(100n, 0n);
  let last = n.progress().next, full = 0;
  assert.ok(Math.abs(last.left - (64 + 24 + 21)) < 1);
  for (let i = 0; i < 105; i++) {
    now++;
    if (i === 88) board(101n, 220n); // the next round begins, and the last one's ending isn't read yet
    const p = n.progress().next;
    assert.ok(p.left !== null && p.left <= last.left + 1.5, `never jumps back (${last.left} to ${p.left})`);
    last = p; full = 1 - p.left / p.total;
  }
  assert.ok(full > 0.9);
});
test('other websites can neither read nor use the wallet page', async t => {
  const genesis = C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' });
  const n = new FronkNode({ dir: tmp(t), genesis, ore: null, postRpc: 'http://127.0.0.1:1', log() {} });
  const server = await n.serve(0), { port } = server.address(), http = await import('node:http');
  t.after(() => server.close());
  const ask = (url, headers = {}, method = 'GET', body) => new Promise((ok, no) => {
    const r = http.request({ port, host: '127.0.0.1', path: url, method, headers: { host: `localhost:${port}`, 'x-fronk-key': n.key, ...headers } }, x => { x.resume(); x.on('end', () => ok(x)); });
    r.on('error', no); r.end(body);
  });
  const js = { 'content-type': 'application/json' }, add = '{"name":"evil"}';
  assert.equal((await ask('/api/state', { 'sec-fetch-site': 'same-origin' })).statusCode, 200);
  assert.equal((await ask('/', { 'sec-fetch-site': 'cross-site' })).statusCode, 200);
  for (const site of ['cross-site', 'same-site']) assert.equal((await ask('/api/state', { 'sec-fetch-site': site })).statusCode, 403);
  assert.equal((await ask('/api/state', { host: 'evil.example' })).statusCode, 403);
  assert.equal((await ask('/api/wallets', { ...js, origin: 'https://evil.example' }, 'POST', add)).statusCode, 403);
  assert.equal((await ask('/api/wallets', { 'content-type': 'text/plain' }, 'POST', add)).statusCode, 415);
  assert.equal(n.wallets.length, 1);
  const { headers } = await ask('/');
  assert.equal(headers['access-control-allow-origin'], undefined);
  assert.match(headers['content-security-policy'], /connect-src 'self'.*frame-ancestors 'none'/);
});
test('what a wallet signs can never double as a Solana transaction', () => {
  const a = newKey().address, page = fs.readFileSync(new URL('../src/wallet.html', import.meta.url), 'utf8');
  const base = { from: a, to: a, nonce: 0, amount: 1n, pet: 1, name: 'abc', text: 'x', parent: 0, post: 1, on: true, pixels: [[1, 1]], turn: 1, monster: 0, move: 0, block: 1, spot: 0, tile: 0, wide: true, bait: 1, level: 2, count: 1, fish: 1, crop: 0, mask: '0'.repeat(32), field: 1, trophy: 0, first: 0, second: 0, third: 0, what: 0, item: 1, price: 10_000, listing: 1, auction: 1, hat: 1, code: '0'.repeat(64), part: 0, parts: 1, data: '00', app: 1, open: true, steps: 1, most: 1 };
  // Read as a transaction, the first letter would be how many signatures it needs. At most 19 fit.
  for (const kind of Object.keys(C.FIELDS)) assert.ok(C.opText({ ...base, kind }, 'X', C.FEE).charCodeAt(0) > 19, kind);
  assert.ok(!/signTransaction|signAndSend|signIn/.test(page), 'the page never asks for more than a plain message');
});

// ---------------------------------------------------------------- 0.11: fair turns, unclaimed FRONK and the battle
const B = await import('../src/battle.js'), B1 = await import('../src/battle1.js');
/** Lockers on a chain with the newest rules, drawn by chance like on the real one. */
function league(n = 4, over = {}) {
  const founder = newKey(), miner = newKey(), who = Array.from({ length: n }, newKey);
  const chain = new C.Chain({ ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), ...over });
  for (const k of who) { chain.locked.set(k.address, 100n * UNIT); chain.balances.set(k.address, 500n * UNIT); chain.nonces.set(k.address, 0); chain.supply += 600n * UNIT; }
  let id = 99;
  const next = make => { id++; const r = { ...round(id, [[miner, 5]]), rng: String(BigInt('0x' + Buffer.from(String(id * 7919)).toString('hex')) % (2n ** 63n)) }; const d = chain.duties(r); return chain.step(r, make ? make(d, r) : []); };
  const by = (a, r, after) => C.makeSwiftBlocks(who.find(k => k.address === a) ?? founder, r.id, [], new Set(), chain.id, true).map(b => ({ ...b, time: r.time + after }));
  return { chain, who, miner, founder, next, by };
}
test('backups wait 8 and 12 seconds, and nobody waits for a node that went quiet', () => {
  const w = league(), { chain } = w;
  for (let i = 0; i < 6; i++) w.next((d, r) => w.by(d.standIns[0], r, 3));
  let quiet, tooSoon;
  w.next((d, r) => { assert.deepEqual([...d.starts.values()], [0, 8, 12]); quiet = d.standIns[0]; tooSoon = d.standIns[1]; return [...w.by(d.standIns[1], r, 7), ...w.by(d.standIns[2], r, 13)]; });
  assert.notEqual(chain.blocks.at(-1).producer, tooSoon, 'a second early does not count');
  assert.equal(chain.away.size, 0, 'they get until the next block to show up');
  w.next((d, r) => w.by(d.standIns[0], r, 3));
  assert.ok(chain.away.has(quiet));
  assert.equal(chain.lead, null);
  // From now on nobody waits for them.
  for (let i = 0; i < 40; i++) {
    let seen;
    w.next((d, r) => { seen = d; const first = d.standIns.find(a => a !== quiet); return w.by(first, r, 1); });
    if (chain.away.has(quiet) && seen.standIns[0] === quiet) { assert.equal(seen.starts.get(seen.standIns[1]), 0); assert.equal(seen.starts.get(seen.standIns[2]), 8); assert.equal(chain.blocks.at(-1).producer, seen.standIns[1]); }
  }
  assert.ok(chain.away.has(quiet));
  // Any block or checkpoint answer after that brings them back; a copy of an old one doesn't.
  const key = w.who.find(k => k.address === quiet), since = chain.away.get(quiet);
  const agree = (height, fingerprint) => ({ ...C.makeAgree(key, { height, fingerprint }, chain.id) });
  w.next((d, r) => [...w.by(d.standIns.find(a => a !== quiet), r, 1), { ...agree(since - 1, 'x'), time: r.time }]);
  assert.ok(chain.away.has(quiet), 'an old answer proves nothing');
  w.next((d, r) => [...w.by(d.standIns.find(a => a !== quiet), r, 1), { ...agree(chain.height, 'x'), by: quiet, sig: agree(chain.height, 'y').sig, time: r.time }]);
  assert.ok(chain.away.has(quiet), 'nor does a forged one');
  w.next((d, r) => [...w.by(d.standIns.find(a => a !== quiet), r, 1), { ...agree(chain.height, 'x'), time: r.time }]);
  assert.ok(!chain.away.has(quiet));
});
test('posting late still counts as being there, and a dead network blames nobody', () => {
  const w = league(), { chain } = w;
  for (let i = 0; i < 6; i++) w.next((d, r) => w.by(d.standIns[0], r, 3));
  let slow, old;
  w.next((d, r) => { slow = d.standIns[0]; old = r; return w.by(d.standIns[1], r, 13); });
  w.next((d, r) => [...w.by(slow, old, 25), ...w.by(d.standIns[0], r, 3)]);
  assert.equal(chain.away.size, 0);
  for (let i = 0; i < 4; i++) w.next();
  assert.equal(chain.away.size, 0);
});
test('a node that has only seen the ending never thinks it may post too early', () => {
  const w = league(), { chain } = w;
  for (let i = 0; i < 7; i++) w.next((d, r) => w.by(d.standIns[0], r, 3));
  chain.away.set(chain.duties(round(107, [])).standIns[0], 5);
  const r = round(107, [[w.miner, 5]]), sure = chain.duties(r), early = chain.duties({ id: r.id, rng: r.rng, time: r.time });
  for (const [a, at] of early.starts) assert.ok(at >= sure.starts.get(a));
  const ahead = { ...r, id: '108' };
  for (const at of chain.duties(ahead).starts.values()) assert.ok([0, 8, 12].includes(at), 'further ahead, assume everybody is there');
});
test('mined FRONK waits to be claimed, and any first action claims all of it', () => {
  const w = playground(), { chain, who: [a] } = w, x = newKey();
  const mine = (id, k) => chain.step({ ...round(id, [[k, 5]]) }, []);
  mine(100, x); mine(101, x);
  assert.equal(chain.balance(x.address), 0n);
  assert.equal(chain.waitingSum(x.address), 12n * UNIT);
  assert.deepEqual(chain.waitingFor(x.address), [[0, 12n * UNIT]]);
  const op = C.makeOp(x, { kind: 'transfer', to: a.address, amount: 50n * UNIT, nonce: 0 }, chain.id, C.FEE);
  assert.throws(() => chain.apply(op), /not enough/);
  assert.equal(chain.waitingSum(x.address), 12n * UNIT, 'a failed action claims nothing');
  assert.ok(!chain.balances.has(x.address));
  chain.apply(C.makeOp(x, { kind: 'transfer', to: a.address, amount: 11n * UNIT, nonce: 0 }, chain.id, C.FEE)); chain.fees = 0n; chain.supply -= C.FEE;
  assert.equal(chain.balance(x.address), UNIT - C.FEE);
  mine(102, x);
  assert.equal(chain.balance(x.address), 7n * UNIT - C.FEE, 'new earnings are theirs at once');
  assert.equal(chain.waiting.size, 0);
  assert.equal(held(chain) + sum([...chain.locked.values()]), chain.supply);
});
test('unclaimed FRONK expires 100,000 rounds later, a bit at a time, and what was sent to somebody never does', () => {
  const w = playground(), { chain, who: [a] } = w, x = newKey(), at = h => { chain.height = h - 1; };
  chain.supply += 30n * UNIT;
  at(5); chain.await(x.address, 10n * UNIT);
  at(9999); chain.await(x.address, 5n * UNIT);
  at(10_000); chain.await(x.address, 15n * UNIT);
  chain.balances.set(x.address, 3n * UNIT); chain.supply += 3n * UNIT;
  assert.deepEqual(chain.waitingFor(x.address), [[0, 15n * UNIT], [1, 15n * UNIT]]);
  const before = chain.supply;
  assert.deepEqual(chain.expire(100_000), []);
  assert.equal(chain.expiry(0), 110_000);
  assert.ok(110_000 - 9999 >= C.KEEP_WAITING);
  assert.deepEqual(chain.expire(110_000), [{ type: 'expired', people: 1, amount: 15n * UNIT }]);
  assert.equal(before - chain.supply, 15n * UNIT);
  chain.expire(120_000);
  assert.equal(chain.waiting.size, 0);
  assert.equal(chain.balance(x.address), 3n * UNIT);
});
test('the battle’s first rules: everything adds up, whole numbers only, and it never gets stuck', () => {
  let seed = 7, b = B1.newBattle(1), ko = [0, 0];
  const luck = (l, n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
  for (let i = 0; i < 20_000; i++) {
    const before = JSON.stringify(b), side = b.side, { battle, out } = B1.playTurn(b, luck('', 4), luck);
    assert.equal(JSON.stringify(b), before, 'the old state is left alone');
    b = battle;
    assert.equal(b.side, 1 - side);
    for (const t of b.teams) { assert.deepEqual(t.map(x => x.m).sort(), t === b.teams[0] ? [0, 1, 2] : [3, 4, 5]); for (const x of t) assert.ok(Object.values(x).every(Number.isInteger) && x.hp > 0 && x.hp <= B1.MONSTERS[x.m].hp); for (const x of t.slice(1)) assert.equal(x.hp, B1.MONSTERS[x.m].hp, 'full health in the line'); }
    for (const m of out.fainted) ko[1 - B1.MONSTERS[m].side]++;
    assert.deepEqual(b.ko, ko);
  }
  assert.ok(Math.abs(ko[0] / (ko[0] + ko[1]) - 0.5) < 0.05, `random play is about even: ${ko}`);
});
const M = await import('../src/monsters.js');
/** Two monsters by name, with the first one's turn. */
const pit = (me, foe) => { const id = n => B.NEW + M.ROSTER.findIndex(x => x.name === n); let b = B.newBattle(1); b = B.drawOne(b, id(me) - B.NEW).battle; b = B.drawOne(b, id(foe) - B.NEW).battle; b.side = 0; return b; };
const slot = (monster, move) => M.ROSTER.find(x => x.name === monster).moves.findIndex(y => y.name === move);
const full = (b, k) => B.playTurn(b, k, B.tilesOf(b, k)[0]), weak = (b, k) => B.playTurn(b, k, null);
test('the 51 monsters: complete, all different, and the types are fair', () => {
  assert.equal(M.ROSTER.length, 51); assert.equal(B.MONSTERS.length, 57); assert.equal(B.FIRST_ONES, 31, 'the chain’s own battle keeps to the first 25');
  assert.equal(new Set(M.ROSTER.map(x => x.name)).size, 51); assert.equal(new Set(M.ROSTER.flatMap(x => x.moves.map(y => y.name))).size, 204); assert.equal(new Set(M.ROSTER.flatMap(x => x.moves.map(y => y.about))).size, 204);
  for (const x of M.ROSTER) { assert.equal(x.moves.length, 4); assert.equal(new Set(x.types).size, 2); assert.ok([x.hp, x.atk, x.def, x.spa, x.spd, x.strength].every(n => Number.isInteger(n) && n > 0)); assert.ok(x.moves.filter(m => m.hit && m.effect !== 'heal').length >= 2, 'it can always attack'); for (const m of x.moves) assert.ok(m.tiles >= 1 && m.tiles <= 25 && m.hit >= m.miss); }
  assert.equal(new Set(M.ROSTER.map(x => x.types.slice().sort().join())).size, 51, 'no two have the same pair of types');
  for (const row of M.LEVEL) assert.ok(row.every(n => n >= -2 && n <= 2) && new Set(row).size >= 3, 'some foes suit it and others don’t');
});
test('the battle engine: everything adds up, whole numbers only, and it never gets stuck', () => {
  let seed = 7, b = B.newBattle(1), ko = [0, 0], played = 0, draws = 0, last = 0, longest = 0;
  const luck = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); }, seen = new Set();
  for (let i = 0; i < 40_000; i++) {
    const before = JSON.stringify(b), side = B.drawing(b);
    if (side !== null) {
      const tile = luck(25), { battle, out } = B.drawOne(b, tile); draws++; last = played;
      assert.equal(JSON.stringify(b), before); assert.equal(out.monster, B.NEW + tile, 'every tile has its monster'); assert.equal(out.side, side); assert.equal(battle.on[side].m, out.monster); assert.equal(battle.turn, b.turn);
      if (B.drawing(battle) === null) assert.equal(battle.side, side, 'the new one moves first');
      seen.add(out.monster); b = battle; continue;
    }
    const can = [0, 1, 2, 3].filter(k => B.usable(b, k)); assert.ok(can.length >= 2);
    const move = can[luck(can.length)], tile = luck(100) ? luck(25) : null, tiles = B.tilesOf(b, move), me = b.side, { battle, out } = B.playTurn(b, move, tile); played++;
    assert.equal(JSON.stringify(b), before, 'the old state is left alone');
    assert.ok(new Set(tiles).size === tiles.length && tiles.every(t => Number.isInteger(t) && t >= 0 && t < 25) && !tiles.some(t => B.frozen(b).includes(t) && tiles.length < 25));
    assert.deepEqual(out.tiles, tiles, 'the tiles everybody saw are the ones that count'); assert.equal(out.lit, tiles.includes(tile));
    b = battle; assert.equal(b.turn, played + 1); assert.equal(out.side, me);
    b.on.forEach((x, k) => { if (out.down.includes(k)) assert.equal(x, null); else assert.ok(Object.values(x).every(Number.isInteger) && x.hp > 0 && x.hp <= B.MONSTERS[x.m].hp, JSON.stringify([x, out])); });
    for (const s of out.down) ko[1 - s]++;
    assert.deepEqual(b.ko, ko); longest = Math.max(longest, played - last);
  }
  assert.equal(seen.size, 25); assert.ok(longest < 120, `the longest fight took ${longest} turns`); assert.ok(Math.abs(ko[0] / (ko[0] + ko[1]) - 0.5) < 0.03, `random play is about even: ${ko}`);
});
test('battle moves do what their lines say, and matchups change the tiles', () => {
  const turn = (b, s = 0) => { const c = structuredClone(b); c.side = s; for (const x of c.on) if (x) x.last = -1; return c; };
  assert.deepEqual([2, 1, 0, -1].map(n => M.LEVEL.flat().includes(n)), [true, true, true, true]);
  assert.ok(B.tilesOf(pit('Anvulture', 'Glacierge'), 0).length !== B.tilesOf(pit('Anvulture', 'Sparkoi'), 0).length);
  let b = pit('Tidebell', 'Sockspook'), k = slot('Tidebell', 'Last Chime');
  assert.deepEqual(full(b, k).out.down, [1]); assert.deepEqual(weak(b, k).out.down, []); assert.equal(B.drawing(full(b, k).battle), 1);
  k = slot('Tidebell', 'Still Water'); assert.equal(full(b, k).out.healed, 0); b.on[0].hp = 100; assert.ok(full(b, k).out.healed > weak(b, k).out.healed); assert.equal(B.usable(turn({ ...full(b, k).battle }), k), true); { const c = full(b, k).battle; c.side = 0; assert.equal(B.usable(c, k), false, 'not twice in a row'); }
  b = pit('Quarrydrake', 'Mossbarge'); const plain = full(b, 0).out.damage; b = turn(full(b, slot('Quarrydrake', 'War Dig')).battle); assert.equal(weak(b, 0).battle.on[0].rage, 1, 'it waits for a full hit'); assert.equal(full(b, 0).out.damage, plain * 2); assert.equal(full(b, 0).battle.on[0].rage, 0);
  b = full(pit('Quarrydrake', 'Mossbarge'), slot('Quarrydrake', 'Gravel Trap')).battle; assert.equal(b.trap[1], 1); b.on[1] = null; { const { battle, out } = B.drawOne(b, 0); assert.equal(out.trapped, true); assert.ok(battle.on[1].hp < B.MONSTERS[B.NEW].hp); assert.equal(battle.trap[1], 0); }
  b = full(pit('Rivetle', 'Mossbarge'), slot('Rivetle', 'Shell Up')).battle; assert.ok(full(b, 0).out.back > 0); assert.ok(full(b, 0).out.damage < full(turn(pit('Rivetle', 'Mossbarge'), 1), 0).out.damage);
  assert.ok(full(pit('Rivetle', 'Mossbarge'), slot('Rivetle', 'All In')).out.back > 0); assert.equal(weak(pit('Rivetle', 'Mossbarge'), slot('Rivetle', 'All In')).out.back, 0);
  b = pit('Kilnback', 'Mossbarge'); const cold = full(b, 0).out.damage; b = turn(weak(b, 0).battle); b.on[1].hp = 385; assert.equal(b.on[0].heat, 1); assert.ok(full(b, 0).out.damage > cold); assert.equal(weak(b, slot('Kilnback', 'Open the Kiln')).battle.on[0].heat, 0);
  b = pit('Wickling', 'Mossbarge'); const whole = full(b, 0).out.damage; b.on[0].hp = 30; assert.ok(full(b, 0).out.damage > whole);
  b = weak(pit('Toasterror', 'Mossbarge'), slot('Toasterror', 'Pop-Up')).battle; assert.equal(b.on[1].toastIn, 2); assert.equal(b.on[1].hp, 385); b = weak(b, 0).battle; b.side = 1; assert.ok(weak(b, 0).out.toasted > 0);
  b = pit('Embee', 'Mossbarge'); { const t = B.tilesOf(b, 0), close = Array.from({ length: 25 }, (_, i) => i).map(i => B.playTurn(b, 0, i).out); assert.ok(close.some(o => o.near) && close.find(o => o.near).damage > weak(b, 0).out.damage && close.find(o => o.near).damage < full(b, 0).out.damage); assert.ok(t.length); }
  b = pit('Mossbarge', 'Cactusk'); b.on[0].hp = 200; { const o = full(b, slot('Mossbarge', 'Root Beer')).out; assert.ok(o.healed > 0 && o.back > 0, 'it drinks, and gets pricked'); }
  b = weak(pit('Mossbarge', 'Anvulture'), slot('Mossbarge', 'Bog Down')).battle; assert.equal(B.frozen(b).length, 10); assert.ok(!B.tilesOf(b, 0).some(t => B.frozen(b).includes(t)));
  b = pit('Petalisk', 'Mossbarge'); k = slot('Petalisk', 'Pollen Count'); b.on[1].pollen = 2; { const { battle, out } = full(b, k); assert.ok(out.notes.includes('asleep')); assert.equal(battle.side, 0, 'the sleeper misses a turn'); }
  b = weak(pit('Zapling', 'Mossbarge'), 0).battle; assert.equal(b.on[0].grow, 1); assert.equal(B.tilesOf(turn(b), 0).length, B.tilesOf(pit('Zapling', 'Mossbarge'), 0).length + 1);
  b = pit('Voltick', 'Quarrydrake'); b.on[1].rage = 1; b = weak(b, slot('Voltick', 'Short Circuit')).battle; assert.deepEqual([b.on[0].rage, b.on[1].rage], [1, 0]);
  b = pit('Frostbyte', 'Mossbarge'); b.on[1].last = 0; b = weak(b, slot('Frostbyte', 'System Crash')).battle; assert.equal(B.usable(b, 0), false); assert.equal(B.usable(b, 1), true);
  b = pit('Avalizard', 'Mossbarge'); k = slot('Avalizard', 'Snowball'); const small = full(b, k).out.damage; b.on[0].last = k; b.on[0].streak = 1; assert.ok(full(b, k).out.damage > small);
  b = pit('Mossbarge', 'Cumulamb'); const bare = full(b, 0).out.damage; b.on[1].wool = 3; assert.ok(full(b, 0).out.damage < bare); assert.equal(full(b, 0).battle.on[1].wool, 0); assert.equal(weak(b, 0).battle.on[1].wool, 3);
  b = weak(pit('Anvulture', 'Mossbarge'), slot('Anvulture', 'Drop It')).battle; b = weak(b, 0).battle; assert.equal(b.side, 1, 'it has to fetch the anvil');
  b = full(pit('Drillvole', 'Mossbarge'), slot('Drillvole', 'Go Under')).battle; assert.equal(full(b, 0).out.damage, 0);
  b = pit('Mimicart', 'Quarrydrake'); b.on[1].last = slot('Quarrydrake', 'War Dig'); { const { battle, out } = full(b, slot('Mimicart', 'Same to You')); assert.equal(battle.on[0].rage, 1); assert.equal(out.copied, b.on[1].last); }
  b = pit('Mothball', 'Mossbarge'); const solid = full(b, 0).out.damage; b.on[1].holes = 2; assert.ok(full(b, 0).out.damage > solid);
  b = pit('Mossbarge', 'Wreckoning'); b.on[1].hp = 1; { const o = full(b, 0).out; assert.deepEqual(o.down, [1]); assert.ok(o.back > 0, 'the wreck drags it down'); }
  b = pit('Mossbarge', 'Wreckoning'); b.on[1].hp = 1; b.on[0].hp = 5; { const { battle, out } = full(b, 0); assert.deepEqual(out.down, [1, 0]); assert.deepEqual(battle.ko, [1, 1]); assert.deepEqual(battle.on, [null, null]); }
  b = pit('Mossbarge', 'Geopoodle'); const shiny = full(b, 0).out.damage; b.on[1].shine = 0; assert.ok(full(b, 0).out.damage > shiny);
});
test('the switch to the new battle: scores stay, teams start healthy, and old moves can’t be used in it', () => {
  const w = playground(1, 24, 1, 1, 1, 12), { chain, who } = w, red = who.filter(k => B.sideOf(k.address) === 0), blue = who.filter(k => B.sideOf(k.address) === 1);
  const mail = (o, time) => ({ ...C.decodePost(C.encodePost({ type: 'mail', op: o })), time });
  const go = (...ops) => { const r = round(chain.height + 100, [[w.founder, 5]]), start = chain.last?.time ?? r.time; return chain.step(r, ops.map(([o, t]) => mail(o, start + t))).events.filter(e => e.type === 'move'); };
  const mv = (k, monster, move = 0, turn = chain.battle.turn) => w.op(k, 'move', monster < B.NEW ? B1.MOVE_PRICE : B.MOVE_PRICE, { turn, monster, move });
  const name = (k, n, amount) => C.makeOp(k, { kind: 'name', name: n, amount, nonce: chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE);
  w.step(); assert.ok(chain.battle.teams[0][0].m < B.NEW);
  assert.equal(go([mv(red[0], 6), 1]).length, 0, 'the new monsters aren’t there yet');
  while (chain.height < 9) assert.equal(go([mv(chain.battle.side ? blue[0] : red[0], chain.battle.teams[chain.battle.side][0].m, 1), 1]).length, 1);
  assert.equal(chain.namePrice, UNIT); w.refuse(name(who[5], 'Dearly', 5n * UNIT), /wrong price/); chain.sketch().apply(name(who[5], 'Cheaply', UNIT));
  while (chain.height < 11) go();
  assert.equal(chain.height, 11); assert.equal(chain.namePrice, 5n * UNIT, 'the next block has the new prices');
  const { ko, turn } = chain.battle, fought = chain.fighters.get(red[0].address);
  const old = mv(chain.battle.side ? blue[1] : red[2], chain.battle.teams[chain.battle.side][0].m), had = chain.balance(old.from);
  assert.equal(go([old, 1], [mv(red[2], 9, 0, turn + 1), 2]).length, 0, 'sent before the last block was settled'); assert.equal(chain.balance(old.from), had, 'and that costs nothing');
  // ORE's tiles bring in the first two monsters: this block's one was Red's, and the next one is Blue's.
  assert.equal(chain.battle.turn, turn + 1); assert.deepEqual(chain.battle.ko, ko); assert.equal(chain.battle.on[0].m, B.NEW + 3); assert.equal(B.drawing(chain.battle), 1);
  w.refuse(mv(red[1], B.NEW + 3), /ORE is picking/);
  const r2 = chain.step(round(chain.height + 100, [[w.founder, 5]]), []); assert.deepEqual(r2.events.find(e => e.type === 'draw'), { type: 'draw', side: 1, monster: B.NEW + 3, tile: 3, trapped: false }); assert.equal(B.drawing(chain.battle), null); assert.equal(chain.battle.side, 1, 'the last one in moves first');
  w.refuse(name(who[5], 'Cheaply', UNIT), /wrong price/); chain.sketch().apply(name(who[5], 'Dearly', 5n * UNIT)); w.refuse(w.op(blue[0], 'move', B1.MOVE_PRICE, { turn: turn + 1, monster: B.NEW + 3, move: 0 }), /wrong price/);
  chain.battle.side = 0;
  const [e] = go([mv(red[1], B.NEW + 3), 1]); assert.equal(e.address, red[1].address); assert.ok(e.tiles.length); assert.equal(e.monster, B.NEW + 3);
  const b = chain.battle; assert.equal(b.turn, turn + 2); assert.ok(ko[0] <= b.ko[0] && ko[1] <= b.ko[1]); assert.equal(chain.fighters.get(red[0].address), fought);
  const again = K.restore(chain.genesis, K.capture(chain, null)).chain; assert.deepEqual(again.battle, b); assert.equal(again.fingerprint, chain.fingerprint);
  w.refuse(mv(blue[0], 3), /isn’t fighting/);
  assert.equal(go([mv(blue[0], b.on[1].m, 0), 1])[0].address, blue[0].address);
});
test('battle moves: right side, right turn, once each, only from before the number exists, and never refunded', () => {
  const w = playground(1, 24), { chain, who } = w, P = B.MOVE_PRICE;
  w.step(); w.step(); chain.battle.side = 0; // both monsters are in, and it's Red's turn
  const red = who.filter(k => B.sideOf(k.address) === 0), blue = who.filter(k => B.sideOf(k.address) === 1), [a, b] = red;
  const move = (k, more = {}) => w.op(k, 'move', P, { turn: chain.battle.turn, monster: B.active(chain.battle, chain.battle.side).m, move: 0, ...more });
  w.refuse(move(blue[0]), /other side/);
  w.refuse(move(a, { turn: 2 }), /turn is over/);
  w.refuse(move(a, { monster: 7 }), /isn’t fighting/);
  w.refuse(move(a, { monster: 0 }), /isn’t fighting/);
  w.refuse(w.op(a, 'move', 5n * UNIT, { turn: 1, monster: 9, move: 0 }), /wrong price/);
  const had = chain.balance(a.address), supply = chain.supply, r = round(chain.height + 100, [[w.founder, 5]]);
  const mail = (o, t) => ({ ...C.decodePost(C.encodePost({ type: 'mail', op: o })), time: r.time + t });
  // Two in time, one of them twice, and one posted when the round's random number might be known.
  const start = chain.last.time, late = move(red[2]), at = (o, t) => ({ ...mail(o, 0), time: start + t });
  assert.ok(r.time - start >= 60);
  const made = chain.step(r, [at(move(a), 1), at(move(a), 5), at(move(b, { move: 1 }), start + Math.floor((r.time - start) * 5 / 6) - 8 - start), at(late, Math.floor((r.time - start) * 5 / 6) - 7), ...C.makeSwiftBlocks(w.founder, r.id, [late], new Set([C.opId(late)]), chain.id, true).map(x => ({ ...x, time: r.time + 5 }))]);
  assert.equal(made.ops.filter(o => o.kind === 'move').length, 2);
  assert.equal(had - chain.balance(a.address), P + C.FEE);
  const [e] = made.events.filter(x => x.type === 'move');
  assert.equal(e.from, 2);
  assert.ok([a.address, b.address].includes(e.address));
  assert.equal(chain.balance(red[2].address), 1000n * UNIT, 'too late costs nothing');
  assert.equal(chain.battle.turn, 2);
  assert.equal(chain.battle.side, 1);
  assert.deepEqual(B.record(chain, a.address)[0], 1);
  // It has no place in the sender's numbering, so a late one holds nothing up, and none can be used twice.
  assert.equal(chain.nonces.get(a.address), 0);
  w.refuse(move(a), /other side|turn/);
  assert.deepEqual(C.decodePost(C.encodePost({ type: 'mail', op: late })).op, late);
  assert.throws(() => chain.sketch().apply({ ...move(blue[0]), move: 1 }), /bad signature/);
});
test('after half an hour without a move the monster attacks by itself', () => {
  const w = playground(), { chain } = w;
  let first;
  for (let i = 0; i < 95 && !first; i++) first = w.step().events.find(e => e.type === 'move') && chain.height;
  assert.equal(first, 2 + B.turnBlocks(chain)); assert.equal(B.turnBlocks(chain), 23); assert.equal(B.turnBlocks(Object.assign(Object.create(chain), { lean: () => false })), 92);
  assert.equal(chain.battle.turn, 2);
});
test('crossing into 0.11: old balances start waiting, those who ever acted keep theirs, checkpoints agree', () => {
  const w = playground(1, 4, 24), idle = newKey(), { chain, who: [a] } = w;
  chain.balances.set(idle.address, 9n * UNIT); chain.supply += 9n * UNIT;
  while (chain.height < 20) w.step();
  assert.equal(chain.waiting.size, 0);
  const base = K.pack(a, chain, { sig: 'x' }).next, same = x => { for (const k of ['waiting', 'away', 'fighters', 'battle', 'lead', 'balances', 'fingerprint']) assert.deepEqual(x[k], chain[k], k); };
  while (chain.height < 30) w.step();
  assert.equal(chain.waitingSum(idle.address), 9n * UNIT);
  assert.ok(!chain.balances.has(idle.address));
  assert.ok(chain.balance(a.address) >= 1000n * UNIT);
  same(K.applyUpdate(chain.genesis, base, K.captureUpdate(base, chain, { sig: 'y' })).chain);
  same(K.restore(chain.genesis, K.capture(chain, { sig: 'y' })).chain);
});

test('the quick look at how a round ended matches the final record, and a second server takes over', { timeout: 30000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 1, seed: 'peek' }), rpc = await sol.listen();
  t.after(() => sol.server.close());
  const ore = new OreReader({ rpc, rps: 5000 });
  await new Promise(r => setTimeout(r, 4500));
  const id = (await ore.currentRound()) - 2n, end = await ore.readEnding(id), quick = await ore.peek(id);
  assert.equal(quick.rng, end.rng.toString());
  assert.equal(await ore.peek(id + 50n), null, 'a round that has not ended says nothing');
  const { createServer } = await import('node:http');
  const no = createServer((q, r) => { q.resume(); r.writeHead(403).end('no'); }); await new Promise(r => no.listen(0, '127.0.0.1', r));
  t.after(() => no.close());
  const two = new OreReader({ rpc: `http://127.0.0.1:${no.address().port},${rpc}`, rps: 5000 });
  assert.ok(await two.currentRound() > 0n, 'the first server refuses, so the second is asked');
  await assert.rejects(new OreReader({ rpc: `http://127.0.0.1:${no.address().port}`, rps: 5000 }).currentRound(), /refused/);
});

test('notices, dots and the newspaper', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  const me = node.wallets[0].address, friend = newKey().address, { chain } = node;
  chain.locked.set(me, 50n * UNIT);
  const quiet = () => node.notices().find(n => n.kind === 'quiet');
  chain.away.set(me, 0);
  assert.ok(quiet().fresh); assert.equal(node.attention().bell, 1);
  node.look('bell'); assert.equal(quiet().fresh, false); assert.equal(node.attention().bell, 0, 'said once, not forever');
  chain.away.delete(me); assert.equal(quiet(), undefined);
  chain.away.set(me, 0); assert.ok(quiet().fresh, 'and again the next time');
  chain.away.delete(me); node.notices();
  node.journal.set(1, { h: 1, t: 1000, made: '0', miners: 1, ops: [{ kind: 'transfer', from: friend, to: me, amount: 3n * UNIT }, { kind: 'transfer', from: me, to: friend, amount: UNIT }], ev: [] });
  const got = node.notices(); assert.equal(got.length, 1); assert.equal(got[0].kind, 'transfer'); assert.equal(got[0].amount, '3');
  assert.throws(() => node.look('x'));
  // A finished newspaper lights the dot until somebody opens it, and that's the one they get to see first.
  assert.equal(node.attention().news, false);
  let day = 100; node.clock = () => day * 86_400 + 40_000; node.seen_.news = 98; chain.height = 1500; assert.equal(node.attention().news, false); node.journal.set(2, { ...node.journal.get(1), h: 2, t: 99 * 86_400 }); assert.equal(node.attention().news, true); assert.deepEqual([node.newspaper().no, node.newspaper().fresh], [99, true]);
  node.look('news'); assert.equal(node.attention().news, false); assert.equal(node.newspaper().no, 100); assert.deepEqual([node.newspaper(99).no, node.newspaper(99).fresh, node.newspaper(500).no], [99, undefined, 100]);
  chain.battle = B.newBattle(0); day = 102; chain.height = 2300; assert.equal(node.attention().news, false, 'nothing to read about a day this node missed');
  node.journal.set(2000, { h: 2000, t: 102 * 86_400 - 1, made: '0', miners: 1, ops: [], ev: [] }); assert.equal(node.newspaper().no, 101); assert.equal(node.attention().news, true);
  node.look('news'); assert.equal(node.attention().news, false);
  // A new headline in today's paper does too, but not a dull one, nor the battle swinging back and forth.
  let print = 0; const today = e => { const h = ++chain.height; chain.fingerprint = `p${++print}`; node.journal.set(h, { h, t: day * 86_400 + 9, made: '0', miners: 1, by: me, ops: [], ev: [], ...e }); return node.attention().news; };
  assert.equal(today(), false); assert.equal(today({ ops: [{ kind: 'name', from: friend, name: 'Pal', amount: '1' }] }), true); assert.equal(node.newspaper().no, 102);
  node.look('headline'); assert.equal(node.attention().news, false); assert.equal(today({ ops: [{ kind: 'name', from: friend, name: 'Late', amount: '1' }] }), false, 'the headline is still the first one');
  const ko = m => ({ ev: [{ type: 'move', turn: 1, side: B.MONSTERS[m].side ^ 1, monster: m < 3 ? 3 : 0, foe: m, move: 0, hit: true, damage: 5, fainted: [m] }] });
  assert.equal(today(ko(3)), false, 'an even battle waits for its turn'); node.look('headline'); chain.battle.ko = [1, 0]; assert.equal(today(), true, 'Red takes the lead'); node.look('headline'); chain.battle.ko = [1, 1]; assert.equal(today(ko(0)), false, 'level again, so back to an older story'); chain.height += B.TURN_BLOCKS; assert.equal(today(), false);
  node.look('headline'); assert.equal(today({ ev: [{ type: 'died', name: 'Fronk', age: 5 }] }), true, 'this is always news');
  node.look('headline'); chain.fingerprint = ''; for (const h of [...node.journal.keys()]) if (h > 1) node.journal.delete(h); chain.height = 0;
  assert.equal(node.newspaper(1).no, 1);
  for (const odd of [0, -1, 1.5, NaN, 1e9, undefined]) assert.ok(node.newspaper(odd).no <= 102);
  chain.locked.delete(me);
});

test('leftover history is squeezed, still readable, and old explorer details are dropped', t => {
  const dir = tmp(t), genesis = C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 't', postNetwork: 't' });
  const chain = new C.Chain(genesis), old = new Store(path.join(dir, 'old-history-before-block-9'));
  for (let i = 0; i < 12; i++) { const r = round(100 + i, [[newKey(), 5]]); chain.step(r, []); fs.appendFileSync(old.file('archive.jsonl'), JSON.stringify({ chain: chain.id, round: r, posts: [], fingerprint: chain.fingerprint }) + '\n'); }
  const node = new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  assert.equal(old.lines().length, 0); assert.equal(old.packs().length, 1);
  assert.equal(old.replay(genesis).chain.fingerprint, chain.fingerprint, 'nothing was lost');
  new Store(dir).tidy([]); assert.equal(old.packs().length, 1, 'only once');
  assert.ok(node);
});

test('your biggest fish of each kind: ten at most, trophies in the same list, and replaced blocks take theirs back', t => {
  const dir = tmp(t), genesis = C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), make = () => new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  let node = make(); const me = node.wallets[0].address, pal = newKey().address, fish = (h, species, weight, address = me) => ({ h, ev: [{ type: 'fish', address, species, weight }] });
  node.keepCatches(Array.from({ length: 14 }, (_, i) => fish(i + 1, 0, 100 + i * 7 % 14)));
  node.keepCatches([fish(20, 1, 5, pal), { h: 21, ev: [{ type: 'fish', address: me, junk: 0 }] }]);
  let mine = node.catchesOf(me); assert.deepEqual(Object.keys(mine), ['0']); assert.equal(mine[0].length, 10);
  const top = mine[0][0].block; node.keepCatches([{ h: top, ev: [] }]); assert.ok(!node.catchesOf(me)[0].some(x => x.block === top));
  node.chain.tanks.set(me, `1:5:4000:30:${me} 2:5:9000:31:${pal}`); node.keepCatches([fish(30, 5, 4000), fish(32, 5, 6000)]);
  mine = node.catchesOf(me)[5]; assert.deepEqual(mine.map(x => x.block), [31, 32, 30]); assert.deepEqual(mine.map(x => x.id), [2, undefined, 1]); assert.equal(mine[0].by.address, pal);
  node = make(); assert.equal(node.catchesOf(me)[0].length, 9, 'it’s still there after a restart');
});

test('claiming is one small transfer to yourself, and other transfers to yourself are refused', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  const { chain } = node, me = node.wallets[0].address;
  chain.battle = B.newBattle(0); chain.waiting.set(me, `0:${3n * UNIT}`); chain.supply += 3n * UNIT;
  assert.throws(() => node.prepare({ kind: 'transfer', from: me, to: me, amount: '1' }), /to yourself/);
  const op = node.prepare({ kind: 'claim', from: me });
  chain.apply(C.makeOp(node.wallets[0], op, chain.id, chain.fee));
  assert.equal(chain.waiting.size, 0); assert.equal(chain.balance(me), 3n * UNIT - C.FEE); assert.ok(chain.claimed(me));
  assert.throws(() => node.prepare({ kind: 'claim', from: me }), /nothing left/);
});

test('a battle move sent late in a round is played by the next one, and never in a round’s last seconds', () => {
  const w = playground(1, 24), { chain, who } = w; w.step(); w.step(); chain.battle.side = 0;
  const k = who.find(x => B.sideOf(x.address) === 0), op = w.op(k, 'move', B.MOVE_PRICE, { turn: 1, monster: 9, move: 0 });
  const step = (time, posts = []) => chain.step({ ...round(chain.height + 100, [[w.founder, 5]]), time }, posts).events.filter(x => x.type === 'move').length;
  const t = chain.last.time, mail = { ...C.decodePost(C.encodePost({ type: 'mail', op })), time: t + 58 };
  assert.equal(step(t + 78, [mail]), 0, 'the number may be known by then');
  assert.equal(chain.balance(k.address), 1000n * UNIT, 'and nothing is charged yet');
  assert.equal(step(t + 156), 1, 'the next round plays it');
  assert.equal(chain.balance(k.address), 999n * UNIT - C.FEE);
  // Even a strangely short round leaves a gap.
  const b = who.find(x => B.sideOf(x.address) === 1), o2 = w.op(b, 'move', B.MOVE_PRICE, { turn: 2, monster: 9, move: 1 });
  assert.equal(step(t + 186, [{ ...C.decodePost(C.encodePost({ type: 'mail', op: o2 })), time: t + 174 }]), 0);
});

test('the page says which block a battle move will play in, and the rules agree', t => {
  let now = 10_000;
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {}, clock: () => now });
  const { chain } = node; let key; do key = newKey(); while (B.sideOf(key.address) !== 0);
  chain.balances.set(key.address, 100n * UNIT); chain.supply += 100n * UNIT; chain.nonces.set(key.address, 0);
  const step = posts => chain.step({ ...round(chain.height + 100, [[key, 5]]), time: 10_000 + 78 * chain.height }, posts ?? []);
  step(); step(); node.latest = 102n; node.behind = () => 0;
  for (const wait of [1, 20, 36, 50, 53, 55, 59, 70]) {
    for (let i = 0; i < 2000 && (B.drawing(chain.battle) !== null || chain.battle.side !== 0 || !B.usable(chain.battle, 0)); i++) step();
    now = chain.last.time + wait; node.solanaTime = now; node.solanaAt = now;
    { const start = BigInt(chain.last.slot); node.slotSecs = 78 / 360; node.board = { roundId: chain.nextRound, startSlot: start, endSlot: start + 300n, slot: start + BigInt(Math.floor((wait - 0.4) / (78 / 360))), at: now }; }
    const said = node.moveLands(key.address), op = C.makeOp(key, { kind: 'move', turn: chain.battle.turn, monster: B.active(chain.battle, 0).m, move: 0, amount: B.MOVE_PRICE, nonce: 0 }, chain.id, C.FEE);
    assert.equal(said.left > 0, wait < 54); assert.equal(said.mine, null);
    node.pending = [{ op, since: now }];
    const mine = node.moveLands(key.address).mine, mail = { ...C.decodePost(C.encodePost({ type: 'mail', op })), time: now + 2 };
    let played = step([mail]).events.some(e => e.address === key.address) && chain.height;
    { const start = BigInt(chain.last.slot); node.board = { roundId: chain.nextRound, startSlot: start, endSlot: start + 300n, slot: start, at: now }; }
    if (!played) { assert.equal(node.moveLands(key.address).mine, mine, 'still the same block later on'); played = step().events.some(e => e.address === key.address) && chain.height; }
    assert.equal(played, mine); assert.ok(said.next >= mine, 'never promised too early'); node.pending = [];
  }
});

test('the terminal commands: names, questions, moves by name, and hostile text', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  const { chain } = node, posted = []; node.ledger.post = async x => { posted.push(C.decodePost(x)); };
  while (![0, 1].every(s => node.wallets.some(w => B.sideOf(w.address) === s))) node.addWallet({ name: `W${node.wallets.length}` });
  for (const w of node.wallets) { chain.balances.set(w.address, 50n * UNIT); chain.supply += 50n * UNIT; chain.nonces.set(w.address, 0); }
  chain.battle = B.newBattle(0);
  const evil = 'hi\u001b[2J\u001b]0;pwned\u0007\r\u202eevil\u009b1A';
  chain.forum.set('1', JSON.stringify([0, node.wallets[0].address, 0, evil])); chain.postCount = 1;
  await new Promise((ok, no) => node.serve(0).then(ok, no)); t.after(() => node.server.close());
  await assert.rejects(perform(['balance'], node.server.address().port, { say() {} }), /same --data|in the folder/, 'not without the key'); keyFrom(() => node.key);
  const { port } = node.server.address(), red = node.wallets.find(w => B.sideOf(w.address) === 0), blue = node.wallets.find(w => B.sideOf(w.address) === 1);
  const run = async (line, answer = null) => { const out = []; await perform(words(line), port, { inside: true, say: l => out.push(l), ask: async () => answer, stopped: async () => {} }); return out.map(plain).join('\n'); };
  assert.match(await run('balance'), /50 FRONK/);
  assert.match(await run('help'), /send <who> <amount>/);
  assert.match(await run('help send'), /anna/);
  for (const bad of ['nonsense', 'constructor', '__proto__', 'help nonsense', 'send', 'send x', 'send x 0', 'send x -1', 'send x 1e9', 'block 0', 'block x', 'tip 1', 'reply 1', 'lock', 'balance --from ghost']) await assert.rejects(run(bad), Error, bad);
  await assert.rejects(run(`send "${blue.name}" 5 --from "${red.name}"`), /Nobody is here/);
  assert.match(await run(`send "${blue.name}" 5 --from "${red.name}"`, false), /Nothing was sent/); assert.equal(posted.length, 0);
  await run(`send "${blue.name}" 5 --from "${red.name}"`, true); assert.equal(posted[0].op.to, blue.address); assert.equal(posted[0].op.amount, 5n * UNIT);
  Object.assign(node.chain, { battle: B.newBattle(node.chain.height) }); assert.match(await run(`battle --from "${red.name}"`), /ORE is picking Red’s next monster/); await assert.rejects(run(`battle dive --from "${red.name}" --yes`), /ORE is picking/);
  node.chain.battle = pit('Quarrydrake', 'Mossbarge');
  await assert.rejects(run(`battle dive --from "${blue.name}" --yes`), /Red’s turn/);
  await assert.rejects(run(`battle dive --from "${red.name}" --yes`), /can’t do that/);
  assert.match(await run(`battle --from "${red.name}"`), /Lights tiles 1, 3, 5/);
  await run(`battle rock-bite --from "${red.name}" --yes`); assert.equal(posted[1].op.kind, 'move'); assert.equal(posted[1].op.move, 0); assert.equal(posted[1].op.monster, 6);
  const seen = await run('forum 1'); assert.match(seen, /hi.*evil/); assert.doesNotMatch(seen, /[\u001b\u0007\u202e\u009b\r]/);
  for (const look of ['status', 'who ' + red.address, 'blocks', 'leaderboard', 'fronk', 'battle', 'forum', 'bell', 'news', 'watch']) if (!(look === 'fronk' || look === 'news') || chain.pet) await run(look);
  assert.ok(isCommand('send') && isCommand('help') && !isCommand('start') && !isCommand('toString'));
});

test('rewards lock themselves: only what was earned, never the rest, one at a time, and it survives a restart', async t => {
  const dir = tmp(t), genesis = C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 't', postNetwork: 't' });
  const make = () => { const n = new FronkNode({ dir, genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); n.ledger.post = async () => {}; n.latest = 1n; n.behind = () => 0; return n; };
  let node = make(); const me = node.wallets[0].address, F = x => BigInt(Math.round(x * 1e6));
  node.chain.balances.set(me, F(500)); node.chain.supply += F(520); node.chain.locked.set(me, F(20)); node.chain.nonces.set(me, 0);
  const pay = (what, n, ops = []) => { const { chain } = node; chain.height++; chain.blocks = [...chain.blocks, { height: chain.height, paid: [[me, what, F(n)]], ops }]; chain.balances.set(me, chain.balance(me) + F(n)); };
  const locks = () => node.pending.filter(p => p.op.kind === 'lock').map(p => C.formatAmount(p.op.amount));
  pay('block', 50); node.setAutolock({ address: me, on: true });
  await node.lockRewards(); assert.deepEqual(locks(), [], 'nothing from before it was turned on, and not the 500 held');
  pay('mining', 9); pay('bonus', 9); await node.lockRewards(); assert.deepEqual(locks(), [], 'mining rewards are not touched');
  pay('block', 1); pay('fees', 0.09); await node.lockRewards(); assert.deepEqual(locks(), [], '1.09 is just short of 1 and the 0.1 for fees');
  pay('agree', 0.021); await node.lockRewards(); assert.deepEqual(locks(), ['1.01']);
  assert.equal(node.auto[me].earned, String(F(1.111) - F(1.02)));
  pay('maker', 5); await node.lockRewards(); await node.lockRewards(); assert.equal(locks().length, 1, 'one at a time');
  // It lands, and the next one covers what came in meanwhile, also after a restart.
  const [{ op }] = node.pending; node.pending = []; node.store.write('pending.json', []); node.chain.balances.set(me, node.chain.balance(me) - op.amount - C.FEE); node.chain.nonces.set(me, 1); pay('check', 0, [op]);
  node.countRewards(); assert.equal(node.auto[me].sent, undefined);
  const { chain } = node; node = make(); node.chain = chain; assert.equal(node.auto[me].on, true);
  await node.lockRewards(); assert.deepEqual(locks(), ['4.99']);
  // One that never lands is given back.
  const before = BigInt(node.auto[me].earned); node.pending = []; node.countRewards(); assert.equal(BigInt(node.auto[me].earned), before + F(5));
  await node.lockRewards(); node.pending = []; const left = BigInt(node.auto[me].earned), all = node.chain.blocks; node.chain.blocks = all.slice(-1).map(b => ({ ...b, height: b.height + 300, paid: [] })); node.chain.height += 300;
  node.countRewards(); assert.equal(BigInt(node.auto[me].earned), left, 'not after being away too long to know'); node.auto[me].earned = String(F(5.1));
  // Spent rewards are not locked again out of what was held... there is simply less to lock.
  node.chain.balances.set(me, F(0.5)); await node.lockRewards(); assert.deepEqual(locks(), []);
  node.chain.balances.set(me, F(500)); node.chain.locked.delete(me); await node.lockRewards(); assert.deepEqual(locks(), [], 'somebody who unlocked everything stays out');
  for (const at of ['0', '0.05', '-1', 'x', '2000000', '1e3']) assert.throws(() => node.setAutolock({ address: me, on: true, at }), Error, at);
  assert.throws(() => node.setAutolock({ address: newKey().address, on: true }));
  node.setAutolock({ address: me, on: true, at: '25' }); assert.ok(BigInt(node.auto[me].earned) > 0n, 'changing the amount keeps the count');
  node.setAutolock({ address: me, on: false, at: '0' }); assert.equal(node.auto[me].on, false, 'turning it off always works'); pay('block', 40); node.countRewards(); node.setAutolock({ address: me, on: true }); assert.equal(node.auto[me].earned, '0'); assert.equal(node.auto[me].at, String(F(25)));
});

const idle = (dir, founder = newKey(), clock) => { const n = new FronkNode({ dir, genesis: C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {}, ...(clock && { clock }) }); n.posted = []; n.ledger.post = async x => { n.posted.push(x); }; n.latest = 100n; n.behind = () => 0; return n; };

test('the clock hears who won a round before the round has been read, and never goes back', t => {
  const node = idle(tmp(t)); node.board = { roundId: 101n, slot: 10n, startSlot: 0n, endSlot: 100n, at: node.clock() }; assert.equal(node.progress().ore.won, null);
  node.wonBy(100n, '38'); assert.deepEqual(node.progress().ore.won, { round: '100', square: 13, lode: null }); node.wonBy(99n, 7n); assert.equal(node.progress().ore.won.round, '100'); node.wonBy(100n, 7n); assert.equal(node.progress().ore.won.square, 13); assert.equal(node.progress().ore.won.lode, null);
  node.wonBy(521157n, '2479769121482294962'); assert.equal(node.progress().ore.won.lode, null); node.wonBy(521157n, '2479769121482294962', '13680000000000'); assert.deepEqual(node.progress().ore.won, { round: '521157', square: 12, lode: 136.8 }, 'a real one, from 26 December 2026');
});
test('a pinned topic: only the founder’s counts, the newest wins, it stays on top, and new nodes hear of it', async t => {
  const founder = newKey(), other = newKey(), node = idle(tmp(t), founder), { chain } = node, now = Math.floor(Date.now() / 1000), pin = (more = {}, key = founder, id = chain.id) => encodePin(makePin(key, { no: now, at: 1, topic: 2, ...more }, id));
  const PL = await import('../src/play.js'); chain.playing = () => true; const put = (id, parent) => chain.forum.set(String(id), JSON.stringify([parent, other.address, id, `topic ${id}`])); [[1, 0], [2, 0], [3, 0], [4, 1]].forEach(x => put(...x)); assert.equal(PL.readPost(chain.forum.get('4')).parent, 1);
  const order = () => node.forum().topics.map(x => x.id); assert.deepEqual(order(), [1, 3, 2]); assert.equal(C.decodePost(pin()), null, 'the rules of the chain never see one'); assert.equal(readNotice(pin(), founder.address, chain.id), null);
  for (const bad of [pin({}, other), pin({}, founder, 'another chain'), pin().slice(4), pin() + 'AAAA', pin({ no: now + 200_000 }), 'RlQ', null]) { node.hearNotice(bad); assert.equal(node.forum().pinned, null); }
  const raw = Buffer.from(pin(), 'base64'); for (let i = 0; i < raw.length; i++) { const b = Buffer.from(raw); b[i] ^= 1; assert.equal(readPin(b.toString('base64'), founder.address, chain.id), null, `byte ${i}`); }
  node.hearNotice(pin()); assert.deepEqual(order(), [2, 1, 3]); assert.equal(node.forum().pinned, 2); node.hearNotice(pin({ no: now - 9, topic: 3 })); assert.equal(node.forum().pinned, 2, 'an old one posted again changes nothing');
  await assert.rejects(node.pinTopic({ topic: 3, on: true }), /Only the founder/); assert.equal(node.forum().pins, false); node.wallets = [{ ...founder, name: 'F' }]; assert.equal(node.forum().pins, true);
  await assert.rejects(node.pinTopic({ topic: 4, on: true }), /gone/); await node.pinTopic({ topic: 3, on: true }); assert.deepEqual(order(), [3, 1, 2]); assert.equal(node.posted.length, 1);
  chain.locked.set(founder.address, 50n * UNIT); node.latest = 400n; await node.passOn(); await node.passOn(); assert.deepEqual(node.posted, [node.posted[0], node.posted[0]], 'told again for whoever is new'); const late = idle(tmp(t), founder); late.chain.id = chain.id; late.hearNotice(node.posted[1]); assert.equal(late.pin.topic, 3);
  await node.pinTopic({ topic: 3, on: false }); assert.equal(node.forum().pinned, null); assert.deepEqual(order(), [1, 3, 2]);
});
test('update notices: only the founder’s count, the newest wins, and they can’t be bent', async t => {
  const founder = newKey(), node = idle(tmp(t), founder), id = node.chain.id, now = Math.floor(Date.now() / 1000), file = 'ab'.repeat(32);
  const n = (more = {}, key = founder, chain = id) => encodeNotice(makeNotice(key, { no: now, at: 1, version: '9.1.0', before: 5000, file, ...more }, chain));
  assert.ok(n().length <= C.MAX_POST_BYTES); assert.equal(C.decodePost(n()), null, 'the rules of the chain never see one');
  for (const bad of [n({}, newKey()), n({}, founder, 'another chain'), 'RlU', '', null, 7, n().slice(4), n() + 'AAAA', n({ no: now + 200_000 })]) { node.hearNotice(bad); assert.equal(node.update(), null); }
  const text = n();
  for (let i = 0; i < 113; i++) { const b = Buffer.from(text, 'base64'); b[i] ^= 1 << (i % 8); assert.equal(readNotice(b.toString('base64'), founder.address, id), null, `byte ${i}`); }
  node.hearNotice(text); assert.deepEqual([node.update().version, node.update().before, node.update().file, node.update().late], ['9.1.0', 5000, file, false]);
  node.hearNotice(n({ no: now - 5, version: '9.9.9' })); assert.equal(node.update().version, '9.1.0', 'an old one posted again changes nothing');
  node.chain.height = 5000; assert.equal(node.update().late, true); node.chain.height = 0;
  node.hearNotice(n({ no: now + 1, version: '0.0.1' })); assert.equal(node.update(), null, 'nothing to say to somebody who is up to date');
  node.hearNotice(text); assert.equal(node.update(), null);
  await assert.rejects(node.announce({ version: '9.2.0', before: 0, file }), /founder/);
  node.wallets.push({ name: 'F', ...founder });
  for (const odd of [{ version: '9', file }, { version: '9.2.0', file: 'x' }, { version: '9.2.0' }, { version: '9.2.0', before: 1.5, file }, { version: '999.1.1', file }]) await assert.rejects(node.announce(odd));
  assert.equal(node.posted.length, 0);
  await node.announce({ version: '9.2.0', before: '7000', file: file.toUpperCase() }); assert.equal(node.update().version, '9.2.0'); assert.equal(node.posted.length, 1);
  // A locker repeats it now and then for newcomers, but not all the time and not forever.
  node.chain.locked.set(founder.address, 50n * UNIT); await node.passOn(); assert.equal(node.posted.length, 1);
  node.latest = 400n; await node.passOn(); await node.passOn(); assert.equal(node.posted.length, 2); assert.equal(node.posted[1], node.posted[0]);
  node.latest = 100n + 12_100n; await node.passOn(); assert.equal(node.posted.length, 2);
  node.latest = 100n; await node.announce({ version: '0.0.0' }); assert.equal(node.update(), null);
  // The Core zip goes along in a notice of its own, and each edition is shown its own file first.
  const before = node.posted.length, other = 'cd'.repeat(32); await assert.rejects(node.announce({ version: '9.3.0', file, coreFile: file }), /can’t be the same/); await assert.rejects(node.announce({ version: '9.3.0', file, coreFile: 'x' }), /SHA-256/); assert.equal(node.posted.length, before);
  await node.announce({ version: '9.3.0', file, coreFile: other }); assert.equal(node.posted.length, before + 2); assert.deepEqual([node.update().file, node.update().coreFile], [file, other]);
  await node.announce({ version: '9.4.0', file }); assert.equal(node.update().coreFile, null, 'one that belongs to an older version isn’t shown');
  assert.ok(compare('0.11.2', '0.9.9') > 0 && compare('0.11.2', '0.11.2') === 0 && compare('0.11.2', '0.12.0') < 0);
});

test('backups: every wallet comes back, and wrong passwords, damage and doctored files don’t get in', async t => {
  const a = idle(tmp(t)), pass = 'a long enough one'; a.addWallet({ name: 'Second' }); a.contacts = [{ name: 'Pal', address: newKey().address }];
  assert.throws(() => a.backup({ password: 'short' }), /10 characters/);
  const { file, wallets } = a.backup({ password: pass }); assert.equal(wallets, 2);
  for (const w of a.wallets) { assert.ok(!file.includes(w.seed)); assert.ok(!file.includes(w.address)); }
  const b = idle(tmp(t)), own = b.wallets[0].address;
  for (const [f, p] of [[file, 'not the password'], [file, ''], ['{}', pass], ['nonsense', pass], ['null', pass], [file.replace('"version": 1', '"version": 2'), pass]]) assert.throws(() => b.restore({ file: f, password: p }));
  for (const k of ['salt', 'iv', 'tag', 'box']) { const x = JSON.parse(file), y = Buffer.from(x[k], 'base64'); y[0] ^= 1; x[k] = y.toString('base64'); assert.throws(() => b.restore({ file: JSON.stringify(x), password: pass }), /isn’t right/); }
  assert.throws(() => openBackup(lockUp({ wallets: [{ name: 'x', address: newKey().address, seed: newKey().seed }], contacts: [] }, pass), pass), /doesn’t fit/);
  assert.equal(b.wallets.length, 1);
  assert.deepEqual(b.restore({ file, password: pass }), { added: ['My wallet', 'Second'], known: 0 });
  assert.equal(b.wallets[0].address, own); assert.equal(b.wallets.length, 3); assert.equal(b.contacts.length, 1);
  assert.deepEqual(b.restore({ file, password: pass }), { added: [], known: 2 }, 'twice is harmless');
  assert.deepEqual(new Store(b.store.dir).wallets().map(w => w.address).sort(), b.wallets.map(w => w.address).sort(), 'and they are on disk');
  // With a wallet password on, a program on this computer can't take the keys through the page.
  a.setPassword({ next: 'wallet password' }); assert.throws(() => a.backup({ password: pass }), /isn’t right/); assert.throws(() => a.backup({ password: pass, current: 'guess' }), /isn’t right/); assert.ok(a.backup({ password: pass, current: 'wallet password' }).file);
});

test('one wallet on two devices: a restored one waits, and both stop when they notice each other', async t => {
  const one = idle(tmp(t)), two = idle(tmp(t)), pass = 'a long enough one', key = one.wallets[0], id = one.chain.id;
  two.genesis = one.genesis; two.chain = new C.Chain(one.genesis);
  two.restore({ file: one.backup({ password: pass }).file, password: pass });
  const agree = (height, fp = 'x') => C.makeAgree(key, { height, fingerprint: fp }, id), at = n => { for (const x of [one, two]) { x.chain.height = n; x.latest = 99n + BigInt(n); } };
  assert.equal(two.paused[key.address].why, 'restored'); const since = two.paused[key.address].since;
  at(since + 20); two.wake(); assert.ok(two.paused[key.address]);
  two.spotTwin({ ...agree(since + 20), sig: agree(since + 10).sig }, 1); assert.equal(two.paused[key.address].why, 'restored', 'a forged signature proves nothing');
  two.spotTwin(agree(since), 1); assert.equal(two.paused[key.address].why, 'restored', 'nor does one from before');
  two.spotTwin(agree(since + 20), 1); assert.equal(two.paused[key.address].why, 'twin', 'the old device is still going');
  at(since + 500); two.wake(); assert.equal(two.paused[key.address].why, 'twin', 'and only a person can end that');
  two.useHere({ address: key.address }); two.wake(); assert.ok(two.paused[key.address]); at(since + 536); two.wake(); assert.equal(two.paused[key.address], undefined);
  // Now the old one wakes up again and hears the new one sign.
  one.began = { time: 1000, height: since + 536 }; const h = Math.ceil((since + 537) / 10) * 10; at(h + 1);
  one.signed[`${key.address}:${h}`] = agree(h).answer; one.spotTwin(agree(h), 2000); assert.equal(one.paused[key.address], undefined, 'its own signature is no surprise');
  delete one.signed[`${key.address}:${h}`]; one.spotTwin(agree(h), 900); one.spotTwin(agree(h - 100), 2000); one.spotTwin(agree(h + 500), 2000); assert.equal(one.paused[key.address], undefined, 'old posts, repeated by a stranger, stop nobody');
  one.spotTwin(agree(h), 2000); assert.equal(one.paused[key.address].why, 'twin');
  assert.equal(new Store(one.store.dir).read('paused.json')[key.address].why, 'twin', 'also after a restart');
  // Paused really means it doesn't sign.
  one.sol = 1; one.solanaTime = 5000; one.solanaAt = one.clock(); one.chain.locked.set(key.address, 50n * UNIT);
  one.milestones.set(h, { chain: one.chain, vote: { agreeBy: 1e12, makeBy: 0, weights: [[key.address, 1n]], makers: [] }, posted: true });
  await one.agree(); assert.equal(one.posted.length, 0); delete one.paused[key.address]; await one.agree(); assert.equal(one.posted.length, 1);
});

test('devices with the same wallet introduce themselves, and the newer one steps aside before signing', async t => {
  let now = 1e6; const first = idle(tmp(t), newKey(), () => now), late = idle(tmp(t), newKey(), () => now), key = first.wallets[0], id = first.chain.id;
  late.genesis = first.genesis; late.chain = new C.Chain(first.genesis); late.wallets = [key];
  const both = [first, late], top = n => { for (const x of both) { x.chain.height = n; x.latest = 99n + BigInt(n); x.solanaTime = now; x.solanaAt = now; } };
  for (const x of both) { x.careful = true; x.chain.locked.set(key.address, 50n * UNIT); }
  top(100); first.began = { time: now, height: 100 };
  assert.equal(first.mayUse(key.address), false, 'nothing is signed before it has introduced itself');
  await first.beat(); assert.equal(first.posted.length, 1); assert.equal(first.mayUse(key.address), false, 'and listened for a moment');
  now += first.genesis.timing.produceBy + 1; assert.ok(first.mayUse(key.address)); await first.beat(); assert.equal(first.posted.length, 1);
  // Much later a second device starts.
  now += 1000; top(120); await first.beat(); late.began = { time: now, height: 120 }; await late.beat();
  first.hearBeat(late.posted[0], now + 1); assert.ok(first.mayUse(key.address), 'the one that was first carries on'); await first.beat(); assert.equal(first.posted.length, 2, 'and says so');
  late.hearBeat(first.posted[1], now + 2); assert.equal(late.paused[key.address].why, 'twin'); now += 1000; assert.equal(late.mayUse(key.address), false);
  await late.beat(); assert.equal(late.posted.length, 1, 'a paused one stays silent');
  // Strangers can repeat these, or make up their own, and nothing happens.
  const say = (k, more) => makeBeat(k, { device: newKey().address, height: 120, since: 1, ...more }, id);
  for (const x of [late.posted[0], first.posted[0], say({ ...newKey(), address: key.address }), say(newKey()), say(key, { height: 60 }), say(key, { height: 200 }), 'x', null, say(key).slice(8)]) first.hearBeat(x, now + 5);
  first.hearBeat(say(key), first.began.time - 1); assert.ok(first.mayUse(key.address));
  assert.equal(readBeat(makeBeat(key, { device: key.address, height: 5, since: 1 }, 'other chain'), id, () => true), null);
  assert.equal(C.decodePost(say(key)), null);
  first.hearBeat(say(key), now + 5); assert.equal(first.mayUse(key.address), false, 'a real one that was here longer does win');
  // A quick restart keeps its place. After a long time off, it goes to the back of the line.
  delete first.paused[key.address]; top(140); await first.beat(); assert.equal(first.uses[key.address].since, 100); top(200); await first.beat(); assert.equal(first.uses[key.address].since, 200);
});

test('other programs on the same device get nothing without the key, and guessing the code goes nowhere', async t => {
  const dir = tmp(t), node = idle(dir), server = await node.serve(0), url = `http://127.0.0.1:${server.address().port}`; t.after(() => server.close());
  const ask = (path, body, key) => fetch(url + path, { headers: { 'content-type': 'application/json', ...(key !== undefined && { 'x-fronk-key': key }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  const gets = ['state', 'link', 'resolve?name=x', 'leaderboard', 'fronk', 'battle', 'news', 'notices', 'forum', 'wall', 'blocks', 'address', 'block', 'nothing'], posts = ['act', 'prepare', 'submit', 'seen', 'contacts', 'autolock', 'backup', 'restore', 'use', 'announce', 'wallets', 'open', 'password', 'nothing'];
  for (const key of [undefined, '', 'x', node.key.slice(0, 63), node.key.toUpperCase(), '0'.repeat(64)]) { for (const p of gets) assert.equal((await ask('/api/' + p, null, key)).status, 401, p); for (const p of posts) assert.equal((await ask('/api/' + p, {}, key)).status, 401, p); }
  const html = await (await fetch(url)).text(); assert.ok(!html.includes(node.key) && !html.includes(node.code), 'the page itself gives nothing away');
  const enter = code => ask('/api/enter', { code }).then(async r => ({ status: r.status, ...await r.json() }));
  assert.equal((await enter(node.code.toLowerCase().replace(/(.....)/, '$1-'))).key, node.key, 'typed loosely');
  for (let i = 0; i < 8; i++) assert.match((await enter(['', null, 'WRONG', 7, {}, [], 'ABCDEFGHJK', true][i])).error, /isn’t the code/);
  assert.match((await enter(node.code)).error, /Wait a minute/, 'even the right one, after that');
  assert.equal((await ask('/api/state', null, node.key)).status, 200, 'and those who are in stay in');
  { const old = node.key, again = new FronkNode({ dir, genesis: node.genesis, ore: null, postRpc: 'x', log() {} }); assert.notEqual(again.key, old, 'a key somebody got hold of is worthless after a restart'); assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'access.json'), 'utf8')).key, again.key); } assert.notEqual(idle(tmp(t)).key, node.key);
  if (process.platform !== 'win32') { assert.equal(fs.statSync(path.join(dir, 'access.json')).mode & 0o77, 0); assert.equal(fs.statSync(dir).mode & 0o77, 0); }
});

// ---------------------------------------------------------------- Gone Fronkin' (0.12)
const F = await import('../src/fishing.js');
const [CAST_DAY, CAST_SEASON] = F.potShares({ kind: 'cast', amount: F.CAST_PRICE });
/** Rounds 78 seconds apart, with a square and a number of their own, and casts posted whenever. */
/** `blocks`: by the rules before REFIGHT_FROM, when a day was a number of blocks. */
function pond(people = 6, fishFrom = 1, refishFrom = 1, blocks = false) {
  const w = playground(1, people, 1, fishFrom, refishFrom), { chain } = w; if (blocks) chain.genesis = { ...chain.genesis, refightFrom: 1e9 }; const all = m => [...m.values()].reduce((a, b) => a + b, 0n);
  const at = () => chain.last?.time ?? 1_800_000_000, post = (op, s) => ({ ...C.decodePost(C.encodePost({ type: 'mail', op })), time: at() + s });
  const turn = (posts = [], more = {}) => {
    const h = chain.height + 1, made = chain.step({ ...round(h + 99, [[w.founder, 5]]), time: at() + 78, rng: String(sha(h)), winningSquare: h * 7 % 25, ...more }, posts);
    assert.equal(held(chain) + all(chain.locked) + chain.unlocking.reduce((n, u) => n + u[1], 0n) + chain.fishPot + chain.seasonPot + W.heldHere(chain), chain.supply, 'every fronkle is accounted for');
    return made;
  };
  const sha = h => BigInt('0x' + createHash('sha256').update('r' + h).digest('hex').slice(0, 15));
  const cast = (k, more = {}) => C.makeOp(k, { kind: 'cast', amount: F.CAST_PRICE, nonce: 0, block: chain.height + 1, spot: 0, tile: 12, wide: true, bait: 0, ...more }, chain.id, C.FEE);
  return { ...w, post, turn, cast, casts: k => F.angler(chain, k.address).casts };
}

test('casting costs what it says, and everybody sees the same catch', () => {
  const w = pond(), { chain, who: [a, b, c] } = w; w.turn();
  const had = chain.balance(a.address), before = chain.supply;
  const made = w.turn([w.post(w.cast(a), 5), w.post(w.cast(a, { tile: 3 }), 6), w.post(w.cast(b), 39)]);
  assert.equal(made.ops.filter(o => o.kind === 'cast').length, 2, 'one each per block');
  assert.equal(had - chain.balance(a.address), F.CAST_PRICE + C.FEE); assert.equal(chain.fishPot, 2n * CAST_DAY);
  assert.equal(made.events.filter(e => e.type === 'fish').length, 2); assert.ok(chain.supply > before - UNIT);
  w.refuse(w.cast(a, { spot: 1 }), /level 2 rod/); w.refuse(w.cast(a, { bait: 1 }), /out of worms/); w.refuse(w.cast(a, { bait: 2 }), /out of pond lures/); w.refuse(w.cast(a, { bait: 3 }), /out of worms/); w.refuse(w.cast(a, { amount: 1n }), /wrong price/); w.refuse(w.cast(a, { block: chain.height + 2 }), /another block/);
  assert.throws(() => C.decodePost(C.encodePost({ type: 'mail', op: w.cast(a, { tile: 25 }) })).op.kind);
  w.refuse({ ...w.cast(c), from: a.address }, /bad signature/); w.refuse({ ...w.cast(c), tile: 1 }, /bad signature/);
});

test('a copy of somebody’s cast never makes them pay again', () => {
  const w = pond(), { chain, who: [a] } = w; w.turn();
  const op = w.cast(a); w.turn([w.post(op, 5)]); const had = chain.balance(a.address);
  for (let i = 0; i < 12; i++) w.turn([w.post(op, 1), w.post(op, 20), w.post(op, 60)]);
  assert.equal(w.casts(a), 1); assert.equal(chain.balance(a.address), had);
  // Nor before it counted, or if a block maker puts it in a block.
  const next = w.cast(a, { block: chain.height + 1 }); w.turn([w.post(next, 45)]); w.turn([w.post(next, 2)]); w.turn([w.post(next, 2)]); assert.equal(w.casts(a), 2);
  const id = String(chain.height + 100), made = w.turn(C.makeSwiftBlocks(w.founder, id, [w.cast(a)], new Set(), chain.id, true).map(b => ({ ...C.decodePost(C.encodePost(b)), time: chain.last.time + 83 }))); assert.ok(made.producer); assert.equal(made.ops.length, 0);
});

test('a cast at any moment counts, except one that comes days late, and none can know the number', () => {
  const w = pond(), { chain, who: [a] } = w; w.turn(); let n = 0;
  for (let s = 0; s < 78; s += 3) { w.turn([w.post(w.cast(a), s)]); if (s > 57) { assert.equal(w.casts(a), n, `${s} s in is too late for this round`); w.turn(); } assert.equal(w.casts(a), ++n, `${s} s in`); }
  const late = w.cast(a), had = chain.balance(a.address); w.turn(); w.turn(); w.turn(); w.turn([w.post(late, 1)]); w.turn(); assert.equal(w.casts(a), n); assert.equal(chain.balance(a.address), had, 'and it costs nothing');
  w.turn([w.post(w.cast(a), 5)], { time: chain.last.time + 14 }); assert.equal(w.casts(a), n, 'never one from the end of a short round'); w.turn(); assert.equal(w.casts(a), n + 1);
});

test('rods and bait in order, at their price, and once each', () => {
  const w = pond(), { chain, who: [a] } = w, go = (kind, amount, more) => w.op(a, kind, amount, more); w.step(); assert.deepEqual([1, 2, 3, 4, 5].map(l => Number(F.rodPrice(l)) / 1e6), [2.5, 6, 16, 40, 100]);
  w.refuse(go('rod', F.rodPrice(2), { level: 3 }), /need another one first/); w.refuse(go('rod', UNIT, { level: 2 }), /wrong price/); w.refuse(go('bait', F.BAITS[1].price, { bait: 1, count: 2 }), /wrong price/); w.refuse(go('bait', F.BAITS[1].price * 101n, { bait: 1, count: 101 }), /up to 100/); w.refuse(go('bait', 1n, { bait: 1, count: 0 }), /up to 100/);
  const twice = go('rod', F.rodPrice(1), { level: 2 }); w.step(twice); w.refuse(twice, /already used/);
  for (let l = 3; l <= 6; l++) w.step(go('rod', F.rodPrice(l - 1), { level: l }));
  w.refuse(go('rod', 12n * UNIT, { level: 7 }), /best rod/); w.refuse(go('bait', F.BAITS[1].price, { bait: 7, count: 1 }), /wrong price/); w.refuse(go('bait', F.BAITS[1].price, { bait: 2, count: 1 }), /no such bait/); assert.throws(() => C.decodePost(C.encodePost({ type: 'mail', op: go('bait', 1n, { bait: 8, count: 1 }) })).op.kind); w.step(go('bait', F.BAITS[1].price * 3n, { bait: 1, count: 3 })); w.step(go('bait', F.BAITS[7].price * 2n, { bait: 7, count: 2 })); assert.deepEqual(F.BAITS.map(b => b && Number(b.price) / 1e6), [null, 0.05, null, 0.05, 0.1, 0.15, 0.2, 0.25]);
  const x = F.angler(chain, a.address); assert.deepEqual([x.rod, x.bait], [6, [0, 3, 0, 0, 0, 0, 0, 2]]);
  w.turn([w.post(w.cast(a, { spot: 4, bait: 1 }), 9)]); w.turn([w.post(w.cast(a, { spot: 4, bait: 2 }), 9)]); w.turn([w.post(w.cast(a, { spot: 4 }), 9)]); assert.deepEqual(F.angler(chain, a.address).bait, [0, 2, 0, 0, 0, 0, 0, 1]);
  w.refuse(w.cast(a, { spot: 3, bait: 2 }), /out of deep sea lures/); w.turn([w.post(w.cast(a, { spot: 4, bait: 3 }), 9)]); assert.deepEqual(F.angler(chain, a.address).bait, [0, 1, 0, 0, 0, 0, 0, 0], 'both on one cast');
});

test('trophies: no pushing out somebody’s own fish with presents, and no two orders', () => {
  const w = pond(), { chain, who: [a, b] } = w; w.step();
  const fish = (id, species, weight, by) => ({ id, species, weight, block: 1, by }), give = (k, id, to) => w.op(k, 'givefish', 0n, { fish: id, to: to.address });
  F.keepTank(chain, a.address, [fish(1, 3, 900, a.address), fish(2, 19, 900000, a.address)]); F.keepTank(chain, b.address, Array.from({ length: F.BIG_TANK - 1 }, (_, i) => fish(10 + i, 19, 1e6, b.address))); chain.fishCount = 90;
  w.refuse(give(a, 10, b), /isn’t in your tank/); w.refuse(give(a, 1, a), /already yours/);
  w.step(give(a, 1, b)); assert.equal(F.tankOf(chain, b.address).length, F.BIG_TANK); w.refuse(give(a, 2, b), /full/); assert.deepEqual(F.tankOf(chain, b.address).at(-1).by, a.address);
  // The present goes first, even though b's own new one is worth less than it would be.
  F.keepAngler(chain, b.address, { ...F.angler(chain, b.address), rod: 5 }); let got; for (let i = 0; i < 400 && !got; i++) got = w.turn([w.post(w.cast(b, { spot: 4 }), 3)]).events.find(e => e.trophy);
  const tank = F.tankOf(chain, b.address); assert.equal(tank.length, F.BIG_TANK); assert.ok(tank.every(f => f.by === b.address)); assert.ok(tank.some(f => f.id === got.trophy));
  const same = [fish(3, 7, 9000, 'x'), fish(1, 7, 9000, 'x'), fish(2, 7, 9000, 'x')]; assert.deepEqual([...same].sort(F.worst).map(f => f.id), [3, 2, 1]);
});

test('the pot goes out once a day, to that day’s anglers, to the last fronkle', () => {
  const w = pond(6, 1, 1, true), { chain, who: [a, b, c] } = w; let paid;
  while (chain.height < F.DAY - 60) w.turn();
  while (chain.height < F.DAY) { const pot = chain.fishPot, h = chain.height + 1, posts = [w.post(w.cast(a), 3), ...(h % 2 ? [w.post(w.cast(b), 4)] : [])], made = w.turn(posts); if (h === F.DAY) paid = [pot + CAST_DAY, made.events.filter(e => e.type === 'fishpot')]; else assert.ok(!made.events.some(e => e.type === 'fishpot')); }
  const [pot, list] = paid, sum = list.reduce((n, e) => n + BigInt(e.amount), 0n), drawn = list.filter(e => e.of);
  assert.equal(sum, pot, 'all of it goes out'); assert.equal(chain.fishPot, 0n); assert.equal(chain.scores.size, 0); assert.equal(chain.fishDay.since, F.DAY + 1); assert.equal(chain.fishDay.best, null);
  assert.equal(list.length, 2); assert.equal(drawn.length, 1, 'one angler wins the draw'); assert.equal(BigInt(drawn[0].amount), pot - pot / 4n); assert.ok(list.every(e => [a.address, b.address].includes(e.address)) && !list.some(e => e.address === c.address));
});

test('the pot’s draw is fair: chances follow the points', () => {
  const w = pond(6, 1, 1, true), { chain, who } = w, won = new Map(), pts = [100, 300, 600]; w.turn(); chain.height = F.DAY - 1; chain.supply += 10n ** 12n; chain.fishPot = 10n ** 12n;
  for (let i = 0; i < 4000; i++) { chain.fishPot = 400n; chain.scores = new Map(pts.map((p, k) => [who[k].address, p])); chain.fishDay = { since: 1, weather: 0, hot: 0, best: [who[0].address, 0, 100, 1] }; const e = F.reel(chain, { id: String(i), rng: String(i * 7919), winningSquare: 1 }, [], F.DAY).find(x => x.of); won.set(e.address, (won.get(e.address) ?? 0) + 1); }
  pts.forEach((p, k) => assert.ok(Math.abs(won.get(who[k].address) / 4000 - p / 1000) < 0.03, `${p} points won ${won.get(who[k].address)} of 4000`));
});

test('fishing opens at its block, not before, and nodes that join later agree', () => {
  const w = pond(6, 25), { chain, who: [a, b] } = w; for (let i = 0; i < 20; i++) w.turn();
  w.refuse(w.cast(a), /opens at block 25/); assert.ok(!chain.fishDay);
  const early = w.cast(a, { block: 25 }); while (chain.height < 23) w.turn(); w.turn([w.post(early, 5)]); w.turn(); assert.equal(chain.height, 25); assert.equal(w.casts(a), 0, 'nothing from before the switch, which older versions couldn’t read');
  for (let i = 0; i < 14; i++) w.turn([w.post(w.cast(a), 3), w.post(w.cast(b), 4)]); w.turn(); assert.equal(chain.height, 40);
  const base = K.restore(chain.genesis, K.capture(chain, null)).chain, first = { ...K.asBase({ hash: 'x', chain: base }) };
  for (let i = 0; i < 9; i++) w.turn([w.post(w.cast(a), 3)]); w.turn();
  const next = K.applyUpdate(chain.genesis, first, K.captureUpdate(first, chain, null)).chain;
  assert.equal(next.fingerprint, chain.fingerprint); assert.deepEqual(next.anglers, chain.anglers); assert.equal(next.fishPot, chain.fishPot);
  const r = { ...round(chain.height + 100, [[w.founder, 5]]), time: chain.last.time + 78 }, p = [w.post(w.cast(a), 5), w.post(w.cast(b), 5)]; next.posts = [...chain.posts]; chain.step(structuredClone(r), [...p]); next.step(structuredClone(r), [...p]); assert.equal(next.fingerprint, chain.fingerprint);
});

test('fishing from the page, a browser wallet and the terminal, and Fronk’s dot', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, posted = [], out = newKey(), me = node.wallets[0];
  node.ledger.post = async x => { posted.push(C.decodePost(x)); };
  for (const a of [me.address, out.address]) { chain.balances.set(a, 50n * UNIT); chain.supply += 50n * UNIT; chain.nonces.set(a, 0); }
  await node.act({ kind: 'cast', from: me.address, spot: 0, tile: 4, wide: true }); assert.deepEqual([posted[0].op.kind, posted[0].op.block, posted[0].op.tile, posted[0].op.wide, posted[0].op.bait], ['cast', 1, 4, true, 0]);
  await assert.rejects(node.act({ kind: 'cast', from: me.address, spot: 0, tile: 4 }), /already in the water/); await assert.rejects(node.act({ kind: 'cast', from: me.address, spot: 9 }), /no such place/); await assert.rejects(node.act({ kind: 'cast', from: me.address, tile: 'x' }), /can’t cast there/);
  // As the page does it for Phantom and Solflare.
  for (const more of [{ kind: 'cast', spot: 0, tile: 12 }, { kind: 'bait', bait: 3, count: 5 }, { kind: 'rod' }]) { const { op, text } = JSON.parse(JSON.stringify(node.prepareOutside({ from: out.address, ...more }), (_, x) => (typeof x === 'bigint' ? String(x) : x))); assert.match(text, /moves no SOL/); await node.submitOutside({ op, sig: sign(out.seed, text) }); }
  assert.equal(posted.length, 4); assert.equal(node.fishing(out.address).bait[3], 5); assert.ok(node.fishing(me.address).casting);
  F.keepTank(chain, me.address, [{ id: 7, species: 3, weight: 900, block: 1, by: me.address }]); await assert.rejects(node.act({ kind: 'givefish', from: me.address, fish: 7, to: 'nobody' }), /Choose who/); await node.act({ kind: 'givefish', from: me.address, fish: 7, to: out.address }); assert.equal(posted.at(-1).op.to, out.address);
  await new Promise(ok => node.serve(0).then(ok)); t.after(() => node.server.close()); keyFrom(() => node.key);
  const run = async line => { const o = []; await perform(words(line), node.server.address().port, { inside: true, say: l => o.push(l), ask: async () => true, stopped: async () => {} }); return o.join('\n'); };
  assert.match(await run('fish'), /level 1 rod/); assert.match(await run('bait worms 3'), /0.15 FRONK/); assert.match(await run('bait river 3'), /3 river lures for 0.3 FRONK/); assert.match(await run('bait sea lures 2'), /2 deep sea lures for 0.4 FRONK/); assert.match(await run('bait'), /trench +0.25 FRONK each/); await assert.rejects(run('bait lures 3'), /whose lures/); await assert.rejects(run('bait 3'), Error); await assert.rejects(run('cast swamp'), /Spots are pond, river, lake, sea, trench/); await assert.rejects(run('cast 26'), /1 to 25/); await assert.rejects(run('givefish 99 x'), Error); assert.match(await run('rod'), /level 2 rod for 2.5 FRONK/);
  // The easter egg stays out of the list for everybody except those who landed him.
  chain.records.set('20', `${me.address}|80000|1|${me.address}`); F.keepAngler(chain, me.address, { ...F.angler(chain, me.address), seen: 1 << F.HHC });
  const mine = node.fishing(me.address), theirs = node.fishing(out.address); assert.deepEqual([mine.species.length, mine.of, theirs.species.length, theirs.of], [31, 31, 30, 30]); assert.ok(!JSON.stringify(theirs.species).includes('HHC')); chain.records.delete('20');
  // A legendary first or record makes the headline and lights the News dot. An ordinary legendary only gets a line.
  chain.fishDay = { since: 1, weather: 0, hot: 0, best: null }; const day = (h, x) => { node.journal.set(h, { h, t: node.today * 86_400 + 9, made: '0', miners: 1, ops: [], ev: x ? [{ type: 'fish', address: me.address, spot: 4, points: 9000, ...x }] : [] }); chain.height = h; chain.fingerprint = 'f' + h; return node.newHeadline(); };
  day(1); node.look('headline'); assert.equal(day(2, { species: 18, weight: 70000 }), false); assert.equal(node.newspaper().fishing.legends.length, 1);
  assert.equal(day(3, { species: 19, weight: 900000, first: true }), true); assert.match(node.headline(), /fish 3/); assert.equal(node.newspaper().fishing.legend.fish, 'The Leviafronk'); node.look('headline'); assert.equal(day(4, { species: 16, weight: 900, record: true }), false);
  const dot = share => { chain.pet = { ...PLAYS.firstPup(1), food: Math.round(PLAYS.FULL * share) }; return node.attention().fronk; };
  assert.deepEqual([1, 0.9, 0.89, 0.2, 0.19, 0].map(dot), [null, null, 'yellow', 'yellow', 'red', 'red']);
  // Not while you were the last one to feed him. The wallet you're playing as decides.
  chain.pet = { ...PLAYS.firstPup(1), food: 0, last: me.address }; const all = node.wallets; node.wallets = [me]; assert.equal(node.attention().fronk, null); node.wallets = all; assert.equal(node.attention(null, [], me.address).fronk, null); assert.equal(node.attention(out.address, [], out.address).fronk, 'red'); assert.ok(!node.todo(null, [], me.address).some(x => x.kind === 'fronk'));
});

test('rods stay, except the best one, which lasts a week', () => {
  const w = pond(6, 1, 1, true), { chain, who: [a, b, c, d] } = w; w.step(); const rod = k => F.angler(chain, k.address).rod, jump = h => { chain.height = h - 1; };
  const buy = (k, l) => { const [day, season, supply] = [chain.fishPot, chain.seasonPot, chain.sketch()]; const op = w.op(k, 'rod', F.rodPrice(l - 1), { level: l }), before = chain.supply; supply.apply(op); return [supply.fishPot - day, supply.seasonPot - season, before - supply.supply]; };
  assert.deepEqual(buy(a, 2), [875_000n, 375_000n, 1_250_000n], '35%, 15%, and half destroyed');
  for (let l = 2; l <= 5; l++) w.step(w.op(a, 'rod', F.rodPrice(l - 1), { level: l })); assert.deepEqual(buy(a, 6), [30n * UNIT, 10n * UNIT, 60n * UNIT], '30%, 10%, and 60% destroyed');
  w.step(w.op(a, 'rod', F.rodPrice(5), { level: 6 })); const bought = chain.height; w.refuse(w.op(a, 'rod', F.rodPrice(5), { level: 6 }), /best rod/);
  jump(bought + F.WEAR - 1); assert.equal(rod(a), 6); F.keepAngler(chain, a.address, F.angler(chain, a.address)); jump(bought + F.WEAR); assert.equal(rod(a), 5); jump(bought + 9 * F.WEAR); assert.equal(rod(a), 5); chain.sketch().apply(w.op(a, 'rod', F.rodPrice(5), { level: 6 }));
  jump(4 * F.SEASON + 1); assert.equal(rod(a), 5, 'no season takes it away'); assert.equal(rod(b), 1);
  // The end of a season keeps the best three, pays them, and starts the points over.
  chain.fishDay = { since: 1, weather: 0, hot: 0, best: null }; jump(5 * F.SEASON); for (const [k, p] of [[a, 50], [b, 900], [c, 70], [d, 60]]) F.keepAngler(chain, k.address, { ...F.angler(chain, k.address), points: p });
  chain.supply += 1001n - chain.seasonPot; chain.seasonPot = 1001n; const had = [b, c, d, a].map(k => chain.balance(k.address)), e = F.reel(chain, { id: '1', rng: '1', winningSquare: 1 }, [], 5 * F.SEASON);
  assert.deepEqual(e.find(x => x.type === 'season').best, [[b.address, 900], [c.address, 70], [d.address, 60]]); assert.deepEqual([b, c, d, a].map((k, i) => chain.balance(k.address) - had[i]), [500n, 300n, 200n, 0n]); assert.equal(chain.seasonPot, 1n); assert.deepEqual(e.filter(x => x.type === 'seasonpot').map(x => x.place), [1, 2, 3]);
  jump(5 * F.SEASON + 1); assert.deepEqual(F.leaders(chain, chain.height + 1, 5), []); assert.equal(F.angler(chain, b.address).points, 0); assert.equal(rod(a), 5);
  jump(6 * F.SEASON); chain.seasonPot = 1000n; assert.equal(F.reel(chain, { id: '2', rng: '1', winningSquare: 1 }, [], 6 * F.SEASON).filter(x => x.type === 'seasonpot').length, 0); assert.equal(chain.seasonPot, 1000n, 'without anglers it waits');
});

test('HaWG: a little less rare than HHC, a secret until he’s caught, and then the headline', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, me = node.wallets[0].address, other = newKey().address, day = { weather: 0, hot: 0 };
  const bites = i => BigInt('0x' + createHash('sha256').update(`fronk-fish:mythic 31:${i}:7:${me}`).digest('hex')) % BigInt(F.ODDS[F.HAWG]) === 0n; let n = 0, hit; for (let i = 0; i < 2_000_000; i++) if (bites(i)) { n++; hit ??= i; } assert.ok(n > 1 && n < 40, `${n} in 2,000,000`); assert.ok(F.ODDS[F.HAWG] < F.ODDS[F.HHC]);
  const round = { id: String(hit), rng: '7', winningSquare: 3 }, got = F.hook({ round, address: me, rod: 1, spot: 0, bait: 0, tile: 20, wide: false, day }); assert.equal(got.species, F.HAWG); assert.equal(F.RARITY[F.SPECIES[F.HAWG].rarity], 'Mythic');
  assert.ok(!JSON.stringify(node.fishing(me)).includes('HaWG')); chain.fishDay = { since: 1, weather: 0, hot: 0, best: null };
  const ev = F.reel(chain, round, [{ from: me, spot: 0, bait: 0, tile: 20, wide: false }], 5), a = F.angler(chain, me); chain.height = 5; chain.fingerprint = 'x';
  assert.deepEqual(F.SPECIES.flatMap((_, i) => (F.hasSeen(a.seen, i) ? [i] : [])), [F.HAWG], 'nothing else looks caught'); assert.equal(ev.length, 1, 'no hard hat for this one');
  const mine = node.fishing(me), theirs = node.fishing(other); assert.deepEqual([mine.kinds, mine.of, mine.species.length, theirs.of, theirs.species.length], [1, 31, 31, 30, 30]); assert.equal(mine.species.at(-1).name, 'HaWG'); assert.ok(!JSON.stringify(theirs.species).includes('HaWG'));
  assert.ok(node.badges(me).some(b => b.name === 'Hog wild')); assert.ok(!node.badges(other).some(b => b.name === 'Hog wild')); node.journal.set(5, { h: 5, t: node.today * 86_400 + 9, made: '0', miners: 1, ops: [], ev }); assert.match(node.headline(), /mythic 5/); assert.equal(node.newspaper().fishing.legend.fish, 'HaWG');
  F.keepAngler(chain, me, { ...a, seen: [...F.COLLECTION, ...F.MYTHICS, F.SHIBA].reduce(F.markSeen, a.seen) }); assert.equal(node.fishing(me).of, 35); assert.equal(node.fishing(me).species.at(-1).name, 'Mr Blobby'); assert.deepEqual(F.MYTHICS.map(i => F.ODDS[i]), [200_000, 150_000, 125_000, 100_000, 50_000]);
  const luck = (i, x) => BigInt('0x' + createHash('sha256').update(`fronk-fish:mythic ${i}:${x}:7:${me}`).digest('hex')) % BigInt(F.ODDS[i]) === 0n; for (const i of F.MYTHICS) { let x = 0; while (!luck(i, x) || F.MYTHICS.some(j => j !== i && luck(j, x))) x++; const g = F.hook({ round: { id: String(x), rng: '7', winningSquare: 3 }, address: me, rod: 1, spot: 0, bait: 0, tile: 20, wide: false, day }); assert.equal(g.species, i); } assert.ok(node.badges(me).some(b => b.name === 'Good boy')); assert.ok(F.ODDS[F.SHIBA] < F.ODDS[F.HAWG]);
  const dog = i => BigInt('0x' + createHash('sha256').update(`fronk-fish:mythic 32:${i}:7:${me}`).digest('hex')) % BigInt(F.ODDS[F.SHIBA]) === 0n; let d = 0; while (!dog(d)) d++; assert.equal(F.hook({ round: { id: String(d), rng: '7', winningSquare: 3 }, address: me, rod: 1, spot: 0, bait: 0, tile: 20, wide: false, day }).species, F.SHIBA); while (chain.anglers.get(me).includes('e+')) assert.fail('written out in full'); assert.equal(F.angler(chain, me).seen, 2 ** 35 - 1); assert.ok(node.badges(me).find(b => b.name === 'All of them').got);
});

test('the icon next to a name: only what you have, the rarest until you pick', async t => {
  const w = pond(6, 1, 12), { chain, who: [a, b, c] } = w, go = (k, icon) => w.op(k, 'icon', 0n, { icon }); w.turn(); chain.socks.set(a.address, 3); assert.equal(PLAYS.iconOf(chain, a.address), 1);
  w.refuse(go(a, 1), /opens at block 12/); const early = C.makeSwiftBlocks(w.founder, String(chain.height + 100), [go(a, 0)], new Set(), chain.id, true).map(x => ({ ...C.decodePost(C.encodePost(x)), time: (chain.last?.time ?? 0) + 83 })); assert.equal(w.turn(early).producer, null, 'older versions couldn’t read it'); while (chain.height < 13) w.turn();
  for (const i of [2, 3, 4, 5, 6, 7, 9, 10, 11]) w.refuse(go(a, i), /don’t have that one/); w.refuse(go(b, 1), /don’t have that one/); assert.throws(() => C.decodePost(C.encodePost({ type: 'mail', op: go(a, 13) })).op.kind); w.refuse(w.op(a, 'icon', 5n, { icon: 1 }), /no FRONK/);
  const had = chain.balance(a.address); chain.apply(go(a, 0)); assert.equal(had - chain.balance(a.address), C.FEE); assert.equal(PLAYS.iconOf(chain, a.address), 0, 'nothing is a choice too');
  F.keepAngler(chain, a.address, { ...F.angler(chain, a.address), seen: [F.SHIBA, F.HAWG].reduce(F.markSeen, 0) }); assert.deepEqual(PLAYS.iconsOf(chain, a.address), [3, 4, 1]); for (const i of [4, 1, 3]) { chain.apply(go(a, i)); assert.equal(PLAYS.iconOf(chain, a.address), i); }
  chain.hats.set(b.address, 1); chain.socks.set(b.address, 4); assert.equal(PLAYS.iconOf(chain, b.address), 2, 'the rarest, until they pick'); assert.equal(PLAYS.iconOf(chain, c.address), 0);
  while (chain.height % 10) w.turn(); const again = K.restore(chain.genesis, K.capture(chain, null)).chain; assert.equal(again.fingerprint, chain.fingerprint); assert.deepEqual(again.icons, chain.icons);
  const node = new FronkNode({ dir: tmp(t), genesis: chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = chain; assert.deepEqual(node.icons(), { [a.address]: 3, [b.address]: 2 });
  const me = node.wallets[0].address; chain.balances.set(me, UNIT); chain.nonces.set(me, 0); chain.supply += UNIT; assert.deepEqual(node.view(me).wallets[0].icons, []); chain.socks.set(me, 5); node.ledger.post = async () => {}; await assert.rejects(node.act({ kind: 'icon', from: me, icon: 4 }), /don’t have/); await node.act({ kind: 'icon', from: me, icon: 0 }); assert.equal(node.view(me).wallets[0].icon, 0);
  assert.match(C.opText({ kind: 'icon', icon: 4, from: me, nonce: 0, amount: 0n }, 'id', C.FEE), /^Show the Shiny Shiba next to my name\n/);
});

test('icons for posts, pixels, checkpoints, knockouts and ORE', async t => {
  const O = await import('../src/ore.js'), w = pond(6, 1, 8), { chain, who: [a, b, c, d] } = w; w.turn();
  chain.forum.set('1', JSON.stringify([0, a.address, 1, 'hi'])); chain.artists.set(c.address, 0); chain.artists.set(a.address, 1); for (const i of [5, 6, 7]) chain.wall.set(String(i), '2|1|1|1'); const before = chain.sketch(); before.apply(w.op(b, 'post', PLAYS.TOPIC_PRICE, { parent: 0, text: 'hello' })); assert.equal(before.deeds.size, 0, 'nothing is counted before the switch');
  while (chain.height < 9) w.turn(); assert.deepEqual(PLAYS.deedsOf(chain, a.address), [1, 3, 0], 'what was there counts');
  chain.deeds.set(b.address, '98|990|0'); chain.apply(w.op(b, 'post', PLAYS.TOPIC_PRICE, { parent: 0, text: 'hello' })); assert.deepEqual(PLAYS.iconsOf(chain, b.address), []); chain.apply(w.op(b, 'post', PLAYS.TOPIC_PRICE, { parent: 0, text: 'again' })); assert.deepEqual(PLAYS.iconsOf(chain, b.address), [9]);
  const pixels = Array.from({ length: 10 }, (_, i) => [i + 50, 2]); chain.apply(w.op(b, 'paint', PLAYS.quote(chain, b.address, pixels, chain.height + 1), { pixels })); assert.deepEqual(PLAYS.deedsOf(chain, b.address), [100, 1000, 0]); assert.deepEqual(PLAYS.iconsOf(chain, b.address), [10, 9]);
  chain.deeds.set(c.address, '0|0|100'); chain.fighters.set(c.address, '300|100'); assert.deepEqual(PLAYS.iconsOf(chain, c.address), [7, 11]);
  // Checkpoints count when they're signed right.
  PLAYS.addDeed(chain, d.address, 2); assert.deepEqual(PLAYS.deedsOf(chain, d.address), [0, 0, 1]);
  // ORE: the ledger takes anybody's word, and a node only shows it when it has seen the ORE itself.
  chain.apply(w.op(d, 'icon', 0n, { icon: 8 })); assert.equal(PLAYS.iconOf(chain, d.address), 0); assert.equal(PLAYS.iconOf(chain, d.address, true), 8);
  const node = new FronkNode({ dir: tmp(t), genesis: { ...chain.genesis, oreNetwork: 'mainnet' }, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = chain; node.latest = 1; node.behind = () => 0; assert.equal(node.icons()[d.address], undefined);
  let asked = 0, amount = 99n * 10n ** 11n; node.ore = { oreOf: async x => { asked++; assert.equal(x, d.address); if (amount < 0n) throw new Error('busy'); return amount; } };
  await node.lookUpOre(); await node.lookUpOre(); assert.equal(asked, 1, 'not again for hours'); assert.equal(node.icons()[d.address], undefined); node.ore_.clear(); amount = 100n * 10n ** 11n; await node.lookUpOre(); assert.equal(node.icons()[d.address], 8); assert.ok(node.badges(d.address).some(x => x.name === 'Deep pockets')); assert.ok(!node.badges(c.address).some(x => x.name === 'Deep pockets'));
  node.ore_.get(d.address).at = 0; amount = -1n; await assert.rejects(node.lookUpOre(), /busy/); assert.equal(node.icons()[d.address], 8, 'a failed look changes nothing'); assert.throws(() => node.prepare({ kind: 'icon', from: a.address, icon: 8 }), /don’t have/);
  // Adding it up, from accounts laid out like the real ones. Somebody else's, or another program's, count for nothing.
  const me = d.address,  { b58decode } = await import('../src/crypto.js'), acc = (owner, size, at, who, nums) => { const buf = Buffer.alloc(size); b58decode(who).copy(buf, at); for (const [p, v] of nums) buf.writeBigUInt64LE(BigInt(v), p); return { owner, data: [buf.toString('base64'), 'base64'] }; }, T = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', S = 'stakecNP3FpiExZPCgZfqRgumVzi6dNqnfrjwXyTgeH';
  assert.equal(O.orePlaces(me).length, 6); assert.equal(O.oreHeld(me, [acc(O.ORE_PROGRAM, 752, 8, me, [[696, 3], [704, 40]]), acc(S, 120, 8, me, [[40, 500]]), null, acc(T, 165, 32, me, [[64, 6000]]), acc(T, 165, 32, me, [[64, 70000]]), null]), 76543n);
  assert.equal(O.oreHeld(me, [acc(O.ORE_PROGRAM, 752, 8, a.address, [[704, 40]]), acc(T, 120, 8, me, [[40, 500]]), null, null, null, null]), 0n);
  while (chain.height % 10) w.turn(); const again = K.restore(chain.genesis, K.capture(chain, null)).chain; assert.equal(again.fingerprint, chain.fingerprint); assert.deepEqual(again.deeds, chain.deeds);
});

test('secret badges: nobody hears of them before they have one', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, [a, b] = [newKey().address, newKey().address], got = x => node.badges(x).filter(y => y.got).map(y => y.name);
  assert.equal(node.badges(a).length, 20); assert.deepEqual(got(a), []);
  const kind = s => F.COLLECTION.find(i => F.SPECIES[i].spot === s), wear = more => F.keepAngler(chain, a, { ...F.angler(chain, a), ...more });
  wear({ casts: 999, catches: 4, junk: 49, seen: [0, 1, 2, 3].map(kind).reduce(F.markSeen, 0) }); chain.fighters.set(a, '120|99'); chain.nonces.set(a, 499); chain.artists.set(a, 10); chain.graves.set('1', JSON.stringify(['x', 1, 9, 3, [[b, 3], [a, 2]]])); chain.graves.set('2', JSON.stringify(['y', 9, 12, 0, []]));
  assert.equal(node.badges(a).length, 20, 'just short of all of them'); assert.deepEqual(got(b), ['Good human']);
  wear({ casts: 1000, junk: 50, seen: [...[0, 1, 2, 3, 4].map(kind), ...F.MYTHICS].reduce(F.markSeen, 0) }); chain.fighters.set(a, '120|100'); chain.nonces.set(a, 500); chain.artists.set(a, 9); chain.graves.set('3', JSON.stringify(['z', 12, 20, 5, [[a, 5]]])); chain.veterans.set(a, 3);
  const mine = got(a); for (const n of ['Fished to extinction', 'World tour', 'Landfill', 'One more cast', 'Zookeeper', 'Warlord', 'Old master', 'Good human', 'Busy hands']) assert.ok(mine.includes(n), n);
  for (const n of ['Landfill', 'Zookeeper', 'extinction', 'Mythic', 'Warlord']) assert.ok(!JSON.stringify(node.badges(newKey().address)).includes(n));
});

test('what a browser wallet signs stays the same for the first game', async () => {
  const old = await import('../src/fishing1.js'), from = newKey().address, text = op => C.opText({ from, nonce: 0, block: 9, spot: 0, tile: 3, wide: false, bait: 0, ...op }, 'id', C.FEE), pot = /half of it for the daily pot/;
  for (const op of [{ kind: 'cast', amount: old.CAST_PRICE, bait: 2 }, ...[2, 3, 4, 5, 6].map(level => ({ kind: 'rod', level, amount: old.rodPrice(level - 1) })), { kind: 'bait', bait: 1, count: 7, amount: old.BAITS[1].price * 7n }, { kind: 'bait', bait: 2, count: 3, amount: old.BAITS[2].price * 3n }]) assert.match(text(op), pot);
  for (const op of [{ kind: 'cast', amount: F.CAST_PRICE, bait: 3 }, ...[2, 3, 4, 5, 6].map(level => ({ kind: 'rod', level, amount: F.rodPrice(level - 1) })), { kind: 'bait', bait: 1, count: 7, amount: F.BAITS[1].price * 7n }, { kind: 'bait', bait: 5, count: 3, amount: F.BAITS[5].price * 3n }]) assert.match(text(op), /part of it for the pots/);
  assert.match(text({ kind: 'cast', amount: old.CAST_PRICE, bait: 2 }), /, with a lure\n/); assert.match(text({ kind: 'cast', amount: F.CAST_PRICE, bait: 3 }), /, with a worm and a lure\n/);
});

test('no two monsters are stuck with each other for good', () => {
  const N = B.MONSTERS.findIndex(m => m.name === 'Toasterror'), pick = b => { let top = -1, best = 0; for (let i = 0; i < 4; i++) { const m = B.MONSTERS[b.on[b.side].m].moves[i], n = B.usable(b, i) ? m.hit * B.tilesOf(b, i).length + m.miss * (25 - B.tilesOf(b, i).length) : -1; if (n > top) { top = n; best = i; } } return best; };
  for (const other of [N, B.NEW, B.NEW + 7]) { let b = B.newBattle(1); b = B.drawOne(b, N - B.NEW).battle; b = B.drawOne(b, other - B.NEW).battle; let turns = 0; while (B.drawing(b) === null && turns < 300) { b = B.playTurn(b, pick(b), turns++ * 7 % 25).battle; } assert.ok(turns < 100, `${B.MONSTERS[other].name}: ${turns} turns`); }
});
test('the River is no longer the easiest place to complete, and casts from before the switch come out as they did', async () => {
  for (const later of [false, true]) for (let spot = 0; spot < 5; spot++) for (let c = 0; c < 6; c++) { const sum = F.kinds(later).filter(s => s.spot === spot).reduce((n, s) => n + s.share[c], 0); assert.ok(Math.abs(sum - 1000) <= 3, `${spot} ${c}: ${sum}`); }
  const rarest = (spot, later) => { const l = (later === 'app' ? F.APP_KINDS : F.kinds(later)).filter((s, i) => s.spot === spot && s.share[0]); return Math.min(...l.map(s => s.share[0] * (s.boost ? 1 : 1))); }; assert.ok(rarest(1, false) > rarest(0, false)); for (let s = 1; s < 5; s++) for (const l of [true, 'app']) assert.ok(rarest(s, l) < rarest(s - 1, l), 'each place is harder than the one before');
  for (const s of F.APP_KINDS.filter(s => s.app)) assert.ok(!F.COLLECTION.some(i => F.SPECIES[i].name === s.name) && F.APP_COLLECTION.some(i => F.SPECIES[i].name === s.name), 'the new creatures only live where Fronkonomy is an app');
  const w = pond(6, 1, 1), { chain, who: [a] } = w; w.turn(); let differ = 0; const day = { weather: 0, hot: 9 }; for (let i = 0; i < 4000; i++) { const x = { round: { id: `r${i}`, rng: '5', winningSquare: 12 }, address: a.address, rod: 2, spot: 1, tile: 12, wide: false, day }; if (JSON.stringify(F.hook({ ...x, later: false })) !== JSON.stringify(F.hook(x))) differ++; } assert.ok(differ > 50);
});
// ---------------------------------------------------------------- the Fronkonomy (0.14)
/** People with FRONK, a farm level and goods, and a way to do one thing in a block. */
function market(level = 99) {
  const w = pond(5), { chain, who } = w, xp = [...Array(3_000_000 / 1000).keys()].map(i => i * 1000).find(x => W.level(x) >= level);
  for (const k of who) { chain.balances.set(k.address, chain.balance(k.address) + 5000n * UNIT); chain.supply += 5000n * UNIT; }
  w.turn(); for (const k of who) W.keepFarmer(chain, k.address, { ...W.farmer(chain, k.address), xp });
  const op = (k, kind, amount, more = {}) => C.makeOp(k, { kind, amount, nonce: chain.nonces.get(k.address) ?? 0, ...more }, chain.id, C.FEE);
  /** Puts these in the next block, with ORE on `tile` (from 0). */
  const go = (ops = [], tile = 24, more = {}) => { const r = { ...round(chain.height + 100, [[w.founder, 5]]), time: chain.last.time + 78, rng: String(BigInt('0x' + createHash('sha256').update(`m${chain.height}${more.salt ?? ''}`).digest('hex').slice(0, 15))), winningSquare: tile, ...more }, d = chain.duties(r), maker = [w.founder, ...who].find(k => k.address === (d.runner ?? d.standIns[0])) ?? w.founder, made = chain.step(r, C.makeSwiftBlocks(maker, r.id, [ops].flat(), new Set(), chain.id, true).map(b => ({ ...C.decodePost(C.encodePost(b)), time: r.time + (d.starts?.get(maker.address) ?? 0) + 2 })));
    assert.equal([...chain.balances.values(), ...chain.locked.values(), ...[...chain.waiting.keys()].map(a => chain.waitingSum(a)), ...chain.unlocking.map(u => u[1])].reduce((a, b) => a + b, 0n) + chain.fishPot + chain.seasonPot + W.heldHere(chain), chain.supply, 'every fronkle is accounted for'); return made; };
  const no = (o, why) => assert.throws(() => chain.sketch().apply(o), why), put = (k, change) => { const s = W.store(chain, k.address); change(s); W.keepStore(chain, k.address, s); };
  return { ...w, op, go, no, put };
}
const HARD = { sol: Array(25).fill('900') }, DRY = { sol: Array(25).fill('0') };
test('the farm: planting, rain, harvest, levels and where the FRONK goes', () => {
  const w = market(1), { chain, who: [a, b] } = w, all = W.toMask([...Array(25).keys()]), f = k => W.farmer(chain, k.address);
  w.no(w.op(a, 'farm', 0n, { crop: 255, mask: W.toMask([]) }), /nothing is ripe/); w.no(w.op(a, 'farm', W.CROPS[1].price, { crop: 1, mask: W.toMask([0]) }), /level 8/); w.no(w.op(a, 'farm', 1n, { crop: 0, mask: W.toMask([0]) }), /wrong price/);
  w.no(w.op(a, 'farm', W.CROPS[0].price, { crop: 0, mask: W.toMask([25]) }), /isn’t yours/); w.no(w.op(a, 'farm', 0n, { crop: 0, mask: W.toMask([]) }), /where to plant/);
  const had = chain.balance(a.address), [pot, season, supply] = [chain.harvestPot, chain.growPot, chain.supply], price = W.CROPS[0].price * 25n; w.go(w.op(a, 'farm', price, { crop: 0, mask: all }), 24, DRY);
  assert.equal(had - chain.balance(a.address) >= price, true); assert.equal(chain.harvestPot - pot, price * 35n / 100n); assert.equal(chain.growPot - season, price * 15n / 100n); w.no(w.op(a, 'farm', W.CROPS[0].price, { crop: 0, mask: W.toMask([3]) }), /growing there already/);
  // It rains on the tile ORE lands on, and twice as much when more SOL went in than the round before.
  const water = i => W.watered(chain, f(a).plots[i], i); assert.equal(water(3), 0); w.go([], 3, { sol: Array(25).fill('5') }); assert.equal(water(3), 2, 'more than none'); w.go([], 3, { sol: Array(25).fill('5') }); assert.equal(water(3), 3, 'the same again'); assert.equal(water(4), 0); assert.equal(W.ripe(chain, f(a).plots[3], 3), false);
  w.go([], null); assert.equal(water(3), 3, 'a round without a winner is dry'); w.go([], 3, HARD); assert.equal(water(3), 4, 'no more than it needs'); w.go([], 3, HARD); assert.equal(water(3), 4);
  // Only what's ripe comes in, everything else stays.
  const made = w.go(w.op(a, 'farm', W.CROPS[0].price, { crop: 0, mask: W.toMask([3]) })), e = made.events.find(x => x.type === 'harvest'); assert.equal(e.count, 1); assert.equal(e.xp, 4); assert.equal(W.store(chain, a.address).crops[0], 1); assert.equal(f(a).plots.filter(Boolean).length, 25); assert.equal(water(3), 0); assert.equal(chain.yields.get(a.address), 4); assert.deepEqual(chain.oven.length, 1);
  w.no(w.op(b, 'farm', 0n, { crop: 255, mask: all }), /what to plant/);
  // Seeds that turned up in battle don't cost anything again.
  w.put(b, s => { s.seeds[0] = 3; }); w.no(w.op(b, 'farm', W.CROPS[0].price, { crop: 0, mask: W.toMask([0, 1, 2, 3, 4]) }), /wrong price/); w.no(w.op(b, 'farm', W.CROPS[0].price * 6n, { crop: 0, mask: W.toMask([0, 1, 2, 3, 4]) }), /wrong price/); w.go(w.op(b, 'farm', W.CROPS[0].price * 2n, { crop: 0, mask: W.toMask([0, 1, 2, 3, 4]) })); assert.equal(W.store(chain, b.address).seeds[0], 0); assert.equal(f(b).plots.filter(Boolean).length, 5);
  for (let l = 1; l < 99; l++) { const p = W.progress([...Array(200)].map((_, i) => i * 1000).find(x => W.level(x) >= l) ?? 0); assert.ok(p.level >= l); } assert.equal(W.level(0), 1); assert.equal(W.level(196_000), 99); assert.equal(W.level(195_999), 98); assert.equal(W.level(1e9), 99);
  assert.deepEqual(W.plotsIn(W.toMask([0, 7, 124])), [0, 7, 124]);
});
test('extra fields, compost and golden crops', () => {
  const w = market(20), { chain, who: [a, b] } = w, f = k => W.farmer(chain, k.address), one = i => W.toMask([i]); w.no(w.op(a, 'rent', W.RENTS[1], { field: 2 }), /before it first/); w.no(w.op(a, 'rent', 1n, { field: 1 }), /wrong rent/); w.no(w.op(a, 'rent', W.RENTS[0], { field: 9 }), /no such field/);
  const supply = chain.supply; w.go(w.op(a, 'rent', W.RENTS[0], { field: 1 }), 24, DRY); const until = f(a).until[0]; assert.equal(until, chain.height - 1 + 7 * F.DAY); w.go(w.op(a, 'farm', W.CROPS[2].price, { crop: 2, mask: one(30) })); assert.ok(f(a).plots[30]);
  w.no(w.op(b, 'farm', W.CROPS[2].price, { crop: 2, mask: one(30) }), /isn’t yours/); w.go(w.op(a, 'rent', W.RENTS[0], { field: 1 })); assert.equal(f(a).until[0], until + 7 * F.DAY); w.no(w.op(a, 'rent', W.RENTS[0], { field: 1 }), /more than a week/);
  W.keepFarmer(chain, b.address, { ...f(b), xp: 0 }); w.no(w.op(b, 'rent', W.RENTS[0], { field: 1 }), /level 20/);
  // Compost gives everything on one field half of what it needs.
  w.no(w.op(a, 'compost', 0n, { field: 1, crop: 0, fish: 0 }), /don’t have/); w.put(a, s => { s.golden[0] = 3; }); w.no(w.op(a, 'compost', 0n, { field: 0, crop: 0, fish: 0 }), /nothing is growing/); w.go(w.op(a, 'compost', 0n, { field: 1, crop: 0, fish: 0 }), 24, DRY); assert.equal(W.watered(chain, f(a).plots[30], 30), 8); w.go(w.op(a, 'compost', 0n, { field: 1, crop: 0, fish: 0 }), 24, DRY); assert.ok(W.ripe(chain, f(a).plots[30], 30)); w.no(w.op(a, 'compost', 0n, { field: 1, crop: 0, fish: 0 }), /nothing is growing/); assert.equal(W.store(chain, a.address).golden[0], 1);
  // When the rent runs out, what's there waits.
  const c = chain.sketch(); W.keepFarmer(c, a.address, { ...f(a), until: [5, 0, 0, 0] }); assert.throws(() => c.apply(w.op(a, 'farm', 0n, { crop: 255, mask: one(1).replace(/./g, '0') })), /nothing is ripe/); w.go(w.op(a, 'farm', 0n, { crop: 255, mask: W.toMask([]) })); assert.equal(W.store(chain, a.address).crops[2], 1);
  // About one in 300, decided by the round after the harvest.
  let gold = 0; for (let i = 0; i < 60; i++) { chain.oven = [['harvest', a.address, [25, 25, 25, 25, 25, 25, 25, 25]]]; gold += w.go([], 24, { salt: i }).events.filter(e => e.type === 'golden').length; } assert.ok(gold > 15 && gold < 70, `${gold} of 12,000`); assert.ok(f(a).golden > 0);
});
test('the kitchen: better ingredients fill him more, cooks get better, and only cravings can bring a blessing', () => {
  const w = market(50), { chain, who } = w, [a, b] = who, stock = k => w.put(k, s => { s.crops = Array(8).fill(400); s.golden = Array(8).fill(40); s.fish = new Map(F.SPECIES.map((_, i) => [i, 400]).filter(([i]) => W.pantryFish(i))); }), hungry = () => { chain.pet = { ...chain.pet, food: 20_000, last: null }; }, cook = (k, more = {}) => w.op(k, 'cook', 0n, { pet: chain.pet.n, fish: 255, trophy: 0, first: 0, second: 0, third: 0, ...more }); who.forEach(stock); hungry();
  assert.deepEqual([[null, [0, 0, 0]], [0, [0, 0, 0]], [2, [0, 0, 0]], [3, [0, 0, 0]], [11, [0, 0, 0]], [15, [0, 0, 0]], [null, [7, 7, 7]], [F.HHC, [7, 7, 7]]].map(([f, c]) => W.mealFills(f, c)), [3, 8, 14, 25, 40, 60, 12, 100]);
  w.no(cook(a, { pet: 9 }), /earlier pup/); w.no(cook(a, { fish: 3 }), /isn’t a fish for the pan|unclear/); w.no(cook(a, { trophy: 5 }), /isn’t in your tank/); chain.pet = { ...chain.pet, food: chain.belly }; w.no(cook(a), /too full/); hungry();
  const day = chain.farmDay; chain.farmDay = { ...day, craves: [[0, 5], [4, 5]] };
  w.go(cook(a, { fish: 0 })); assert.equal(chain.pet.last, a.address); w.no(cook(a), /somebody else’s turn/); assert.equal(W.store(chain, a.address).fish.get(0), 399); assert.equal(W.store(chain, a.address).crops[0], 397); const food = chain.pet.food, m = w.go([]).events.find(e => e.type === 'meal'); assert.equal(m.fills, m.burnt ? 4 : 8); assert.equal(chain.pet.food, food + Math.floor(chain.belly * m.fills / 100) - 100); assert.ok(!m.craved && !m.rolled); assert.equal(W.farmer(chain, a.address).cook, m.fills * 100);
  // A rare one straight from the tank.
  F.keepTank(chain, a.address, [{ id: 7, species: 3, weight: 900, block: 1, by: a.address }]); hungry(); w.go(cook(a, { trophy: 7 })); assert.equal(F.tankOf(chain, a.address).length, 0); assert.ok([12, 25].includes(w.go([]).events.find(e => e.type === 'meal').fills));
  let burnt = 0, blessed = 0, rolled = 0, n = 0; for (let i = 0; i < 500; i++) { hungry(); chain.battle = { ...chain.battle, on: chain.battle.on, bless: [0, 0] }; chain.oven = [['cook', a.address, chain.pet.n, 0, [5, 0, 0]]]; W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), cook: 0 }); const e = w.go([], i % 25).events.find(x => x.type === 'meal'); n++; burnt += !!e.burnt; rolled += !!e.rolled; blessed += e.blessed !== undefined; assert.ok(e.craved); assert.ok(!e.burnt || !e.rolled); }
  assert.ok(burnt > 120 && burnt < 215, `${burnt} burnt`); assert.ok(blessed > rolled / 8 && blessed < rolled / 3, `${blessed} of ${rolled}`); assert.equal(W.burns(0), 33); assert.equal(W.burns(196_000), 2);
  // One at a time for each team, and it lights up two more tiles until its turns are over.
  let bt = B.newBattle(1); bt = B.drawOne(bt, 3).battle; bt = B.drawOne(bt, 9).battle; const plain = [0, 1, 2, 3].map(i => B.tilesOf(bt, i).length), on = { ...bt, bless: [0, 1].map(x => (x === bt.side ? 2 : 0)) }; plain.forEach((x, i) => assert.ok(B.tilesOf(on, i).length === Math.min(25, x + 2) || x === 25)); assert.equal(B.playTurn(on, 0, 3).battle.bless[bt.side], 1); assert.deepEqual(B.tilesOf({ ...bt, bless: [0, 1].map(x => (x === bt.side ? 0 : 9)) }, 0), B.tilesOf(bt, 0));
  chain.battle = { ...chain.battle, bless: [9, 9] }; for (let i = 0; i < 40; i++) { hungry(); chain.oven = [['cook', a.address, chain.pet.n, 0, [5, 0, 0]]]; chain.battle.bless = [9, 9]; assert.ok(!w.go([]).events.find(e => e.type === 'meal').rolled, 'no stacking'); }
});
test('the market: goods and FRONK change hands at once, and 5% from each side is destroyed', () => {
  const w = market(), { chain, who: [a, b, c] } = w, fish = { id: 41, species: 3, weight: 900, block: 1, by: a.address }; F.keepTank(chain, a.address, [fish]); w.put(a, s => { s.golden[2] = 1; }); chain.fishCount = 41;
  w.no(w.op(b, 'sell', 0n, { what: 0, item: 41, price: 10_000_000 }), /isn’t in your tank/); w.no(w.op(a, 'sell', 0n, { what: 0, item: 41, price: 5 }), /ask between/); w.no(w.op(a, 'sell', 0n, { what: 1, item: 3, price: 10_000_000 }), /don’t have/);
  w.go(w.op(a, 'sell', 0n, { what: 0, item: 41, price: 10_000_000 })); assert.equal(F.tankOf(chain, a.address).length, 0, 'it’s set aside'); w.no(w.op(a, 'givefish', 0n, { fish: 41, to: b.address }), /isn’t in your tank/); w.no(w.op(a, 'buy', 10_500_000n, { listing: 1 }), /selling that yourself/); w.no(w.op(b, 'buy', 10_000_000n, { listing: 1 }), /wrong price/);
  const [ha, hb, hc] = [a, b, c].map(k => chain.balance(k.address)), made = w.go([w.op(b, 'buy', 10_500_000n, { listing: 1 }), w.op(c, 'buy', 10_500_000n, { listing: 1 })]); assert.equal(made.ops.length, 1, 'the second one isn’t charged');
  const winner = made.ops[0].from === b.address ? b : c, other = winner === b ? c : b; assert.equal((winner === b ? hb : hc) - chain.balance(winner.address), 10_500_000n + C.FEE); assert.equal(chain.balance(a.address) - ha, 9_500_000n); assert.equal(chain.balance(other.address), winner === b ? hc : hb); assert.deepEqual(F.tankOf(chain, winner.address), [{ ...fish, bought: true }]);
  assert.equal(Math.floor(chain.bought.get(winner.address) / 8) % 2, 1, 'marked as bought'); assert.equal(F.angler(chain, winner.address).seen, 0, 'and not as caught'); assert.ok(made.events.some(e => e.type === 'sold' && e.address === a.address && e.amount === '9500000'));
  w.go(w.op(a, 'sell', 0n, { what: 1, item: 2, price: 2_000_000 })); assert.equal(W.store(chain, a.address).golden[2], 0); w.no(w.op(b, 'unsell', 0n, { listing: 2 }), /somebody else/); w.go(w.op(a, 'unsell', 0n, { listing: 2 })); assert.equal(W.store(chain, a.address).golden[2], 1); assert.equal(chain.stalls.size, 0);
  F.keepTank(chain, b.address, Array.from({ length: F.tankRoom(chain) }, (_, i) => ({ ...fish, id: 100 + i }))); F.keepTank(chain, a.address, [{ ...fish, id: 60 }]); w.go(w.op(a, 'sell', 0n, { what: 0, item: 60, price: 1_000_000 })); w.no(w.op(b, 'buy', 1_050_000n, { listing: 3 }), /tank is full/);
  for (let i = 0; i < W.STALLS - 1; i++) { w.put(a, s => { s.golden[0] = 1; }); chain.apply(w.op(a, 'sell', 0n, { what: 1, item: 0, price: 10_000 })); } w.put(a, s => { s.golden[0] = 1; }); w.no(w.op(a, 'sell', 0n, { what: 1, item: 0, price: 10_000 }), /up to 20/);
});
test('the farm page shows all five fields, and offers another week in the last two days of a rent', async t => {
  const { farmView } = await import('../src/farmview.js'), w = market(20), { chain, who: [a] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-fields-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'A' }];
  const see = () => farmView(node, a.address).fields, left = (i, n) => { const f = W.farmer(chain, a.address); W.keepFarmer(chain, a.address, { ...f, until: f.until.map((u, k) => (k === i ? chain.height + n : u)) }); };
  assert.deepEqual(see().map(x => x.need), [null, null, 30, 40, 50]); assert.deepEqual(see().map(x => x.can), [false, true, false, false, false]); assert.ok(see().every(x => !x.again));
  const rent = () => w.op(a, 'rent', W.RENTS[0], { field: 1 }); w.go(rent()); assert.equal(see()[1].open, true); assert.equal(see()[1].again, false, 'a whole week left'); left(0, 2 * F.DAY + 1); assert.equal(see()[1].again, false); left(0, 2 * F.DAY); assert.equal(see()[1].again, true);
  node.pending = [{ op: rent() }]; assert.deepEqual([see()[1].renting, see()[1].again], [true, false], 'on its way'); w.go(node.pending[0].op); node.pending = []; assert.equal(see()[1].left, 9 * F.DAY - 1, 'on top of what was left'); w.no(rent(), /more than a week/);
  left(1, 100); assert.equal(see()[2].again, true); left(0, -5); assert.equal(see()[2].again, false, 'not without the field before it');
});
test('the market page: a purchase stays in view until it is in a block, and the auction lists every bid', async t => {
  const { marketView } = await import('../src/farmview.js'), w = market(), { chain, who: [a, b, c] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-market-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...b, name: 'B' }];
  const wait = (...ops) => { node.pending = ops.map(op => ({ op })); }, go = (...ops) => { wait(); const e = w.go(ops); node.journal.set(chain.height, { h: chain.height, t: chain.last.time, made: '0', miners: 1, ops: ops.map(o => ({ kind: o.kind, from: o.from, amount: String(o.amount) })), ev: e.events }); return e; }, see = k => marketView(node, k.address);
  F.keepTank(chain, a.address, [{ id: 41, species: 3, weight: 900, block: 1, by: a.address }]); chain.fishCount = 41; go(w.op(a, 'sell', 0n, { what: 0, item: 41, price: 10_000_000 }));
  const buy = w.op(b, 'buy', 10_500_000n, { listing: 1 }), late = w.op(c, 'buy', 10_500_000n, { listing: 1 }); wait(buy);
  let v = see(b); assert.equal(v.list.length, 1); assert.equal(v.list[0].going.you, true); assert.equal(v.confirming.length, 1); v = see(c); assert.equal(v.list[0].going.you, false); assert.equal(v.list[0].going.by.address, b.address);
  go(buy); v = see(b); assert.equal(v.list.length + v.confirming.length, 0); const got = () => node.notices().find(n => n.kind === 'bought'); assert.equal(got(), undefined, 'at the asking price there’s nothing to tell');
  { const e = node.journal.get(chain.height).ev.find(x => x.type === 'sold'); e.offered = true; assert.equal(got().amount, '10.5'); assert.equal(got().put, 'tank'); assert.equal(got().by.address, a.address); delete e.offered; }
  wait(late); assert.equal(see(c).missed, 1, 'somebody was faster'); wait();
  // The auction.
  const bid = (k, n) => w.op(k, 'bid', n * UNIT, { auction: 1 }), list = k => see(k).auction.bids; assert.deepEqual(list(b), { rows: [], all: true });
  wait(bid(b, 10n)); assert.equal(list(b).rows[0].height, null, 'confirming'); go(bid(b, 10n)); const next = bid(c, 20n); wait(next);
  let x = see(b).auction; assert.ok(x.passing); assert.deepEqual(x.bids.rows.map(r => r.bid), ['20', '10']); assert.ok(!see(c).auction.passing); assert.ok(!node.notices().some(n => n.kind === 'outbid'), 'not until it’s in a block');
  go(next); x = see(b).auction; assert.ok(!x.passing && x.bids.all); assert.equal(node.notices().filter(n => n.kind === 'outbid').length, 1);
  // What the dot in the menu was for, until that wallet has looked.
  { const was = node.seen_; node.seen_ = { ...was, market: 0, of: {} }; node.wallets = [{ ...a, name: 'A' }, { ...b, name: 'B' }];
    assert.deepEqual(see(a).news.map(n => [n.kind, n.amount, n.by.address]), [['sold', '9.5', b.address]]); assert.deepEqual(see(b).news.map(n => [n.kind, n.bid]), [['outbid', '20']], 'a purchase of your own is no news'); assert.equal(see(c).news.length, 0);
    for (const k of [a, b, c]) assert.equal(see(k).news.length > 0, k !== c && node.attention(undefined, undefined, k.address).market, 'a dot always has something behind it');
    node.seen_.bell = 0; const bell = k => node.notices().filter(n => n.fresh && n.to?.address === k.address && ['sold', 'outbid'].includes(n.kind)).length; assert.deepEqual([bell(a), bell(b)], [1, 1]);
    node.look('told', a.address, see(a).news[0].height); assert.deepEqual([bell(a), bell(b)], [0, 1], 'closed is read, for that wallet'); node.look('told', b.address, chain.height); assert.equal(bell(b), 1, 'being outbid isn’t in that box');
    node.look('market', a.address); assert.equal(see(a).news.length, 0); assert.equal(see(b).news.length, 1, 'each wallet for itself'); node.seen_ = was; node.wallets = [{ ...b, name: 'B' }]; }
  // And in the activity: what came back, and what a sale brought in.
  chain.blocks.slice(-1)[0].events ??= []; const line = (k, kind) => { node.wallets = [{ ...k, name: 'x' }]; const l = node.view(k.address).activity.filter(y => y.kind === kind); node.wallets = [{ ...b, name: 'B' }]; return l; };
  const refund = line(b, 'outbid'); assert.equal(refund.length, 1); assert.equal(refund[0].amount, '10'); assert.equal(refund[0].auction, 1); assert.equal(refund[0].to, c.address); assert.equal(line(c, 'outbid').length, 0); const sale = line(a, 'sold'); assert.equal(sale[0].amount, '9.5'); assert.match(sale[0].goods, /900 g/);
  node.ask = async () => ({ more: null, rows: [{ height: 3, time: 9, event: { type: 'outbid', address: b.address, by: c.address, no: 1, amount: '10000000', bid: '20000000' } }, { height: 2, time: 8, event: { type: 'hat sold', no: 1, look: '0', address: b.address, amount: '5' } }] });
  assert.deepEqual((await node.pastOf(b.address)).rows.map(r => [r.kind, r.amount, r.auction]), [['outbid', '10', 1]], 'older ones say the same');
  node.journal.delete(Math.min(...x.bids.rows.map(r => r.height))); assert.equal(list(b).all, false, 'it says when it missed one');
  chain.auction = { ...chain.auction, ends: chain.last.time + 1 }; go(); assert.deepEqual(list(b), { rows: [], all: true }, 'a new hat starts empty');
  // A quarter of an hour before the end, the bell says so: once for each hat, with the bid to beat.
  const no = chain.auction.no, end = chain.last.time + 5000; chain.auction = { ...chain.auction, ends: end }; let t0 = end - 901; node.clock = () => t0; const soon = o => node.notices(o).find(n => n.kind === 'hatsoon'); chain.last = { ...chain.last, time: t0 };
  assert.ok(!soon()); t0 += 1; let h = soon(); assert.ok(h.fresh && !h.leader && !h.leading); assert.equal(h.least, '1'); assert.equal(h.no, no); assert.equal(node.attention().bell, node.notices().filter(n => n.fresh).length);
  node.look('bell'); assert.equal(soon().fresh, false, 'read'); assert.ok(node.results().some(n => n.kind === 'hatsoon' && n.height === null), 'a pop-up too');
  const theirs = w.op(c, 'bid', 20n * UNIT, { auction: no }); wait(theirs); h = soon(); assert.equal(h.bid, '20', 'bids on their way count'); assert.equal(h.least, '21'); assert.equal(h.leader.address, c.address); assert.equal(h.leading, false); assert.equal(soon(c.address).leading, true, 'the connected wallet leads');
  wait(); t0 = end; assert.ok(!soon(), 'over'); t0 = end - 500; chain.last = { ...chain.last, time: t0 - 1000 }; assert.ok(!soon(), 'not while catching up'); chain.auction = null; assert.ok(!soon(), 'no games, no hats');
});
test('your side’s turn: a notice from the block it starts in, until you move or it is over', t => {
  const w = market(), { chain, who } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-turn-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: who[0].address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.seen_.battle = 0;
  for (let i = 0; i < 6 && B.drawing(chain.battle) !== null; i++) w.go(); const b = chain.battle; assert.equal(B.drawing(b), null);
  const me = Array.from({ length: 40 }, (_, i) => newKey(createHash('sha256').update(`turn${i}`).digest('hex'))).find(k => B.sideOf(k.address) === b.side), foe = Array.from({ length: 40 }, (_, i) => newKey(createHash('sha256').update(`foe${i}`).digest('hex'))).find(k => B.sideOf(k.address) !== b.side);
  const turn = () => node.notices().filter(n => n.kind === 'turn'), rich = k => { chain.balances.set(k.address, 50n * UNIT); node.wallets = [{ ...k, name: 'x' }]; node.pending = []; };
  rich(foe); assert.equal(turn().length, 0, 'not their turn'); rich(me); assert.ok(turn()[0].fresh); assert.equal(turn()[0].monster, B.MONSTERS[B.active(b, b.side).m].name); assert.ok(node.results().some(n => n.kind === 'turn'), 'a pop-up too'); assert.ok(node.attention().battle, 'and the dot, all at once');
  node.look('bell'); assert.equal(turn()[0].fresh, false, 'said once'); chain.battle = { ...b, turn: b.turn + 1 }; assert.ok(turn()[0].fresh, 'and again next time'); chain.battle = b;
  const move = [0, 1, 2, 3].find(i => B.usable(b, i)); node.pending = [{ op: C.makeOp(me, { kind: 'move', nonce: 0, amount: B.movePrice(b), turn: b.turn, monster: B.active(b, b.side).m, move }, chain.id, C.FEE) }]; assert.equal(turn().length, 0, 'you’ve sent yours');
  // With a wallet on each side, only the one somebody plays as counts. And once your side has a move in, it's out of your hands.
  node.pending = []; chain.balances.set(foe.address, 50n * UNIT); node.wallets = [{ ...me, name: 'x' }, { ...foe, name: 'y' }]; const lit = k => { const v = node.view(k.address); return [v.attention.battle, v.results.some(y => y.kind === 'turn'), node.notices(null, [], k.address).some(y => y.kind === 'turn')]; };
  node.seen_.battle = 0; assert.deepEqual(lit(me), [true, true, true]); assert.deepEqual(lit(foe), [false, false, false]);
  const mate = Array.from({ length: 40 }, (_, i) => newKey(createHash('sha256').update(`mate${i}`).digest('hex'))).find(k => B.sideOf(k.address) === b.side); chain.balances.set(mate.address, 50n * UNIT);
  node.pending = [{ op: C.makeOp(mate, { kind: 'move', nonce: 0, amount: B.movePrice(b), turn: b.turn, monster: B.active(b, b.side).m, move }, chain.id, C.FEE) }]; assert.deepEqual(lit(me), [false, false, false], 'a teammate went already'); node.wallets = [{ ...me, name: 'x' }];
  // Back and forth: the moment the other side's move is in a block, that same block says it's your turn.
  node.pending = []; let asked = 0, drawn = 0; const mail = (o, time) => ({ ...C.decodePost(C.encodePost({ type: 'mail', op: o })), time }); assert.equal(turn()[0].playing, false);
  for (let i = 0; i < 24; i++) {
    const at = chain.battle, r = { ...round(chain.height + 100, [[w.founder, 5]]), time: chain.last.time + 78, winningSquare: (i * 7) % 25 }, side = at.side === b.side ? me : foe, ready = B.drawing(at) === null; for (const k of [me, foe]) chain.balances.set(k.address, 50n * UNIT);
    const op = ready && w.op(side, 'move', B.movePrice(at), { turn: at.turn, monster: B.active(at, at.side).m, move: [0, 1, 2, 3].find(j => B.usable(at, j)) }), made = chain.step(r, ready ? [mail(op, chain.last.time + 3)] : []); node.journal.set(chain.height, { h: chain.height, t: r.time, made: '0', miners: 1, ops: [], ev: made.events });
    const e = made.events.find(x => x.type === 'move'); if (ready) assert.equal(e.address, side.address, 'played in the block it came in');
    if (e && side === foe) { const now = turn(); if (B.drawing(chain.battle) !== null) { drawn++; assert.equal(now.length, 0, 'ORE picks the next monster first'); } else { asked++; assert.equal(now[0].last.by.address, foe.address); assert.equal(now[0].last.damage, e.damage ?? 0); assert.equal(now[0].turn, e.turn + 1); assert.ok(now[0].playing); } }
  }
  assert.ok(asked > 5, `${asked} answers`);
});
test('the farm’s dot: five more ripe crops, or everything somebody planted', t => {
  const w = market(), { chain, who: [a] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-ripe-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'A' }]; node.pending = [];
  const grow = (ripe, young) => { W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), plots: Array.from({ length: 125 }, (_, i) => (i < ripe ? { crop: 0, from: 900 } : i < ripe + young ? { crop: 0, from: 1000 } : null)) }); chain.sky = { ...chain.sky, water: Array(25).fill(1000) }; chain.fingerprint = `farm${ripe}${young}`; return node.attention(null); };
  let x = grow(2, 5); assert.deepEqual([x.farm, x.by[a.address].ripe], [false, 2]); assert.equal(grow(4, 5).farm, false); assert.equal(grow(5, 5).farm, true); node.look('farm'); assert.equal(grow(5, 5).farm, false, 'seen'); assert.equal(grow(9, 5).farm, false); assert.equal(grow(10, 5).farm, true, 'five more');
  grow(0, 8); assert.equal(grow(1, 7).farm, false, 'harvested, so it counts from nothing again'); assert.equal(grow(2, 0).farm, true, 'all two of them'); node.look('farm'); assert.equal(grow(2, 0).farm, false);
});
test('until the new games are on the chain, the pages tell the old rules', async t => {
  const { farmView } = await import('../src/farmview.js');
  const w = market(), { chain, who: [a] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-old-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'x' }]; node.pending = [];
  const level = n => { let xp = 0; while (W.level(xp) < n) xp += 50; W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), xp, until: [chain.height + 500, 0, 0, 0] }); chain.fingerprint = `o${Math.random()}`; }, third = now => { Object.defineProperty(node, 'newRules', { value: now, configurable: true }); return farmView(node, a.address).fields[2]; };
  level(22); assert.equal(third(false).can, true); assert.equal(third(false).need, null); assert.equal(third(true).can, false); assert.equal(third(true).need, 30);
});
test('nobody can order anything from a ledger of hours ago', async t => {
  const w = market(), { chain, who: [a, b] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-late-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'x' }]; node.pending = [];
  const send = { kind: 'transfer', from: a.address, to: b.address, amount: '1' }; node.latest = BigInt(chain.nextRound) + 40n; await assert.rejects(node.act(send), /still catching up/); assert.throws(() => node.prepareOutside(send), /still catching up/); assert.equal(node.pending.length, 0);
  node.latest = BigInt(chain.nextRound) + 3n; assert.ok(node.prepareOutside(send).text);
});
test('dots are about the wallet you play as, and say which other wallet wants something', t => {
  const w = market(), { chain, who: [a, b, c, foe] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-dots-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'x' }, { ...b, name: 'y' }]; node.pending = []; node.seen_.read = chain.postCount;
  const grow = (k, n) => { W.keepFarmer(chain, k.address, { ...W.farmer(chain, k.address), plots: Array.from({ length: 125 }, (_, i) => (i < n ? { crop: 0, from: 900 } : null)) }); chain.sky = { ...chain.sky, water: Array(25).fill(1000) }; chain.fingerprint = `d${Math.random()}`; }, at = k => node.attention(c.address, [], k.address);
  grow(b, 5); assert.equal(at(a).farm, false, 'not this one’s'); assert.equal(at(a).by[b.address].farm, true); assert.equal(at(b).farm, true);
  node.look('farm', a.address); assert.equal(at(b).farm, true, 'looking as somebody else doesn’t count'); node.look('farm', b.address); assert.equal(at(b).farm, false); assert.equal(at(a).by[b.address].farm, false);
  // A wallet from the browser, which this node doesn't keep.
  grow(c, 4); assert.equal(at(a).by[c.address].farm, true); node.look('farm', c.address); assert.equal(at(a).by[c.address].farm, false); grow(c, 0); at(a); grow(c, 3); assert.equal(at(c).farm, true, 'the next harvest');
  const sold = h => node.journal.set(h, { h, t: 9, f: '', by: a.address, made: '0', miners: 1, ops: [], ev: [{ type: 'sold', address: b.address, price: '5', amount: '5', to: a.address, good: 0, n: 1 }] }); node.seen_.market = 0; node.seen_.of = {}; sold(chain.height); assert.deepEqual([at(a).market, at(b).market], [false, true]); node.look('market', a.address); assert.equal(at(b).market, true); node.look('market', b.address); assert.equal(at(b).market, false);
  node.look('farm', 'nonsense'); assert.ok(!('nonsense' in node.seen_.of));
  // Topics keep their dot until somebody opens them.
  const put = (k, parent = 0) => { chain.forum.set(String(++chain.postCount), JSON.stringify([parent, k.address, chain.height, 'hi'])); return chain.postCount; }, lit = () => node.forum(null, c.address).topics.filter(x => x.fresh).map(x => x.id).sort();
  put(b); assert.deepEqual(lit(), [], 'your own'); const p = put(foe); const q = put(foe); assert.deepEqual(lit(), [p, q]); node.look('forum'); assert.deepEqual(lit(), [p, q], 'seeing the list isn’t reading them');
  node.look('topic', a.address, p); assert.deepEqual(lit(), [q]); assert.equal(node.forum(p, c.address).fresh, false); put(foe, p); assert.deepEqual(lit(), [p, q]); assert.equal(node.forum(p, c.address).fresh, true); put(c, q); node.look('topic', a.address, p); assert.deepEqual(lit(), [q]);
  node.look('topics'); assert.deepEqual(lit(), []); put(a, q); assert.deepEqual(lit(), []); put(foe, q); assert.deepEqual(lit(), [q]); assert.throws(() => node.look('topic', null, 999), /gone/);
});
test('the wall’s light: squares others painted since you looked, and a notice when they cover yours', t => {
  const w = market(), { chain, who: [a, b, c] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-paint-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'A' }]; node.pending = []; node.latest = BigInt(chain.nextRound); node.note(chain.blocks);
  const paint = (k, ...at) => { const pixels = at.map(p => [p, 4]); w.go(w.op(k, 'paint', PLAYS.quote(chain, k.address, pixels, chain.height + 1), { pixels })); node.latest = BigInt(chain.nextRound); node.note([chain.blocks.at(-1)]); return node.attention(null); }, bell = () => node.notices(null).filter(n => n.kind === 'covered');
  assert.equal(node.attention(null).wall, false, 'what was there is nothing new'); assert.equal(paint(a, 1, 2, 3).wall, false, 'your own'); assert.equal(bell().length, 0);
  let x = paint(b, 10, 11); assert.deepEqual([x.wall, x.wallNew], [true, 2]); assert.equal(bell().length, 0, 'an empty square is nobody’s'); x = paint(c, 2, 3, 12); assert.equal(x.wallNew, 5); assert.deepEqual(bell().map(n => [n.by.address, n.to.address, n.n, n.fresh]), [[c.address, a.address, 2, true]]);
  node.look('wall'); assert.equal(node.attention(null).wall, false); paint(b, 2, 13); assert.equal(bell().length, 1, 'that one was c’s by then'); assert.equal(node.attention(null).wallNew, 2); paint(a, 13); assert.equal(node.attention(null).wallNew, 1, 'yours now');
  const again = new FronkNode({ dir, genesis: node.genesis, ore: {}, postRpc: 'http://x', log: () => {} }); assert.equal([...again.journal.values()].flatMap(e => e.over ?? []).reduce((m, o) => m + o.n, 0), 4, 'and it’s remembered');
});
test('compost on its way is not a new planting', async t => {
  const { farmView } = await import('../src/farmview.js'), w = market(), { chain, who: [a] } = w, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-wetter-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'A' }]; node.pending = [];
  const now = i => chain.sky.water[i], put = l => W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), plots: Array.from({ length: 125 }, (_, i) => l[i] ?? null) }), see = i => { const { crop, coming, wetter, ripe } = farmView(node, a.address).fields[0].plots[i] ?? {}; return [crop, !!coming, !!wetter, !!ripe]; };
  put([{ crop: 5, from: now(0) - 1 }, { crop: 0, from: now(1) - 500 }]); w.put(a, x => { x.golden[0] = 1; }); assert.deepEqual([see(0), see(1)], [[5, false, false, false], [0, false, false, true]]);
  node.pending = [{ op: w.op(a, 'compost', 0n, { field: 0, crop: 0, fish: 0 }) }]; assert.deepEqual(see(0), [5, false, true, false], 'the same plant, with more water on the way'); assert.deepEqual(see(1), [0, false, false, true], 'it was ripe already');
  node.pending = [{ op: w.op(a, 'farm', 20_000n, { crop: 0, mask: W.toMask([1]) }) }]; assert.deepEqual(see(1), [0, true, false, false], 'the same crop again is a new planting'); node.pending = [{ op: w.op(a, 'farm', 20_000n, { crop: 0, mask: W.toMask([2]) }) }]; assert.deepEqual(see(2), [0, true, false, false]);
});
test('crops that get ripe while seeds are on their way: harvested too, and somebody hears their plots are empty', async t => {
  const w = market(), { chain, who: [a] } = w; chain.genesis = { ...chain.genesis, leanFrom: 1e9 }; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-late-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); node.chain = chain; node.wallets = [{ ...a, name: 'A' }]; node.pending = []; node.ledger.post = async () => {}; node.latest = 1n; node.behind = () => 0; node.seen_.bell = 0;
  const dry = chain.sky.water[0]; W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), plots: Array.from({ length: 125 }, (_, i) => (i < 5 ? { crop: 0, from: chain.sky.water[i] - 4 } : i === 7 ? { crop: 0, from: chain.sky.water[7] - 3 } : i < 10 ? { crop: 0, from: chain.sky.water[i] } : null)) }); assert.ok(dry > 0);
  const { farmView } = await import('../src/farmview.js'), plant = async (at, rain) => { const op = w.op(a, 'farm', BigInt(at.length) * 20_000n, { crop: 0, mask: W.toMask(at) }); await node.submit(op); const h = { ...chain.sky.water }; chain.sky = { ...chain.sky, water: chain.sky.water.map((x, i) => (i === rain ? x + 1 : x)) }; node.pending = []; w.go(op); node.note([chain.blocks.at(-1)]); return h; }, said = () => node.results(null).filter(n => n.kind === 'late');
  await plant([0, 1, 2, 3, 4], 7); assert.equal(chain.farms.size > 0, true); assert.equal(W.farmer(chain, a.address).plots[7], null, 'harvested as well'); assert.equal(W.store(chain, a.address).crops[0], 6, 'and not lost');
  assert.deepEqual(farmView(node, a.address).late.plots, [7]); assert.deepEqual(said().map(n => [n.n, n.crop]), [[1, 0]]); assert.ok(!node.notices(null).some(n => n.kind === 'late'), 'not in the bell');
  const again = new FronkNode({ dir, genesis: node.genesis, ore: {}, postRpc: 'http://x', log: () => {} }); assert.deepEqual(again.late[a.address].plots, [7], 'remembered');
  await plant([7], 24); assert.equal(farmView(node, a.address).late, null, 'planted again'); assert.equal(said().length, 0); await plant([20, 21], 24); assert.equal(farmView(node, a.address).late, null, 'nothing else was near');
});
test('the daily hat: the highest bid is destroyed, everybody else gets theirs back, and no two hats are the same', () => {
  const w = market(), { chain, who: [a, b, c] } = w; let x = chain.auction; assert.equal(x.no, 1); assert.match(W.hatName(x.look), /^[A-Z].* with a .* trim/); w.no(w.op(a, 'bid', 1n, { auction: 1 }), /at least 1 FRONK/); w.no(w.op(a, 'bid', UNIT, { auction: 2 }), /over/);
  const h = chain.balance(a.address); w.go(w.op(a, 'bid', 100n * UNIT, { auction: 1 })); assert.equal(h - chain.balance(a.address), 100n * UNIT + C.FEE); w.no(w.op(a, 'bid', 200n * UNIT, { auction: 1 }), /highest bid already/); w.no(w.op(b, 'bid', 104n * UNIT, { auction: 1 }), /at least 105/);
  const e = w.go(w.op(b, 'bid', 105n * UNIT, { auction: 1 })); assert.equal(h - chain.balance(a.address), C.FEE, 'back again'); assert.ok(e.events.some(q => q.type === 'outbid' && q.address === a.address));
  chain.auction = { ...chain.auction, ends: chain.last.time + 200 }; w.go(w.op(c, 'bid', 120n * UNIT, { auction: 1 })); assert.ok(chain.auction.ends < chain.last.time + 200, 'a late bid gives nobody more time'); const supply = chain.supply, look = chain.auction.look; while (chain.auction.no === 1) w.go();
  assert.equal(W.readHat(chain.wardrobe.get('1')).owner, c.address); assert.equal(W.readHat(chain.wardrobe.get('1')).look, look); assert.notEqual(chain.auction.look, look); w.no(w.op(b, 'wear', 0n, { hat: 1 }), /isn’t yours/); w.go(w.op(c, 'wear', 0n, { hat: 1 })); assert.equal(chain.worn.get(c.address), 1);
  w.go(w.op(c, 'sell', 0n, { what: 2, item: 1, price: 300_000_000 })); assert.equal(chain.worn.has(c.address), false, 'it comes off'); w.no(w.op(c, 'wear', 0n, { hat: 1 }), /isn’t yours/); w.go(w.op(a, 'buy', 315_000_000n, { listing: 1 })); const hat = W.readHat(chain.wardrobe.get('1')); assert.equal(hat.owner, a.address); assert.equal(hat.price, 300n * UNIT); assert.equal(hat.first, 120n * UNIT);
  assert.equal(chain.auction.ends % 86_400, 0, 'it ends when the day does'); assert.ok(chain.auction.ends - chain.last.time >= 21_600 && chain.auction.ends - chain.last.time <= 108_000);
  const looks = new Set(); for (let i = 0; i < 300; i++) { chain.wardrobe.set(String(i + 10), `${chain.auction.look}|${a.address}|1|1|1`); assert.ok(!looks.has(chain.auction.look)); looks.add(chain.auction.look); chain.auction = { ...chain.auction, ends: 0 }; w.go(); }
  for (const l of looks) { const [s, , , , , charm] = l.split('.').map(Number); assert.ok(charm !== 1 || s === 0 || s === 5, 'feathers only on hats that hold one'); }
});
test('a day ends with the first block after 0:00 UTC, and a season after thirty of them', () => {
  const w = market(), { chain, who: [a, b] } = w, at = t => w.go([], 3, { time: t }), day = t => Math.floor(t / 86_400); assert.deepEqual(chain.calendar, { season: 1, days: 0 });
  let midnight = (day(chain.last.time) + 1) * 86_400; chain.yields = new Map([[a.address, 5]]); chain.scores = new Map([[b.address, 7]]); chain.fishDay = { ...chain.fishDay, best: [b.address, 0, 100, 1] }; chain.harvestPot = 1000n; chain.fishPot = 1000n; chain.supply += 2000n; const craves = JSON.stringify(chain.farmDay), before = at(midnight - 30); assert.ok(!before.events.some(e => /pot/.test(e.type))); assert.equal(JSON.stringify(chain.farmDay), craves);
  const made = at(midnight + 40); assert.deepEqual(made.events.filter(e => /pot/.test(e.type)).map(e => [e.type, e.address]).sort(), [['fishpot', b.address], ['fishpot', b.address], ['harvestpot', a.address]]); assert.equal(chain.farmDay.since, chain.height + 1); assert.deepEqual(chain.calendar, { season: 1, days: 1 }); assert.equal(chain.fishDay.since, chain.height + 1); assert.ok(!at(midnight + 118).events.some(e => /pot/.test(e.type)));
  W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), points: 50 }); F.keepAngler(chain, b.address, { ...F.angler(chain, b.address), points: 60 }); chain.growPot = 1000n; chain.seasonPot = 1000n; chain.supply = [...chain.balances.values(), ...chain.locked.values(), ...[...chain.waiting.keys()].map(x => chain.waitingSum(x)), ...chain.unlocking.map(u => u[1])].reduce((x, y) => x + y, 0n) + chain.fishPot + chain.seasonPot + W.heldHere(chain);
  for (let i = 2; i <= 29; i++) { midnight += 86_400; const m = at(midnight); assert.ok(!m.events.some(e => /^(grow|season)pot/.test(e.type)), `day ${i}`); } assert.equal(chain.calendar.days, 29); const end = at(midnight += 86_400); assert.deepEqual(end.events.filter(e => /^(grow|season)pot/.test(e.type)).map(e => [e.type, e.address, e.amount, e.no]).sort(), [['growpot', a.address, '500', 1], ['seasonpot', b.address, '500', 1]]); assert.deepEqual(chain.calendar, { season: 2, days: 0 }); assert.equal(W.farmer(chain, a.address).points, 0); assert.equal(F.angler(chain, b.address).points, 0);
  // Servers that were down for days: that's still only one end of a day.
  const n = chain.calendar.days; at(midnight + 86_400 * 3 + 5); assert.equal(chain.calendar.days, n + 1);
});
test('the switch ends the old day: the pot goes out, and new days start at 0:00 UTC', () => {
  const w = playground(1, 6, 1, 1, 1), { chain } = w; chain.genesis = { ...chain.genesis, refightFrom: 12 }; const [a] = w.who; let t = 1_800_000_000;
  const go = () => { const h = chain.height + 1; return chain.step({ ...round(h + 99, [[w.founder, 5]]), time: t += 78, rng: String(h * 7919), winningSquare: h % 25 }, []); };
  while (chain.height < 10) go(); chain.scores = new Map([[a.address, 9]]); chain.fishDay = { ...chain.fishDay, best: [a.address, 0, 100, 1] }; chain.fishPot = 1000n; chain.supply += 1000n;
  assert.ok(!go().events.some(e => e.type === 'fishpot')); assert.equal(chain.calendar, null); const made = go(); assert.equal(chain.height, 12);
  assert.equal(made.events.filter(e => e.type === 'fishpot').reduce((n, e) => n + Number(e.amount), 0), 1000); assert.equal(chain.fishPot, 0n); assert.equal(chain.fishDay.since, 13); assert.deepEqual(chain.calendar, { season: 1, days: 1 }); assert.equal(chain.auction.ends % 86_400, 0); assert.equal(chain.auction.no, 1);
  assert.ok(!go().events.some(e => /pot/.test(e.type))); assert.deepEqual(chain.calendar, { season: 1, days: 1 });
});
test('battle drops are paid out of the move, and the harvest pots go to farmers', () => {
  const w = market(40), { chain, who } = w; let got = 0; const kinds = new Set();
  for (let i = 0; i < 400; i++) { const [f, s, h, g, supply] = [chain.fishPot, chain.seasonPot, chain.harvestPot, chain.growPot, chain.supply], e = W.drops(chain, { id: String(i), rng: '9' }, who.map(k => ({ from: k.address }))), value = e.reduce((n, x) => n + (x.seed !== undefined ? W.CROPS[x.seed].price : F.BAITS[x.bait].price), 0n), back = chain.fishPot + chain.seasonPot + chain.harvestPot + chain.growPot - f - s - h - g;
    got += e.length; for (const x of e) kinds.add(x.seed !== undefined ? 'seed' : x.bait === 1 ? 'worm' : 'lure'); assert.equal(chain.supply - supply, back); assert.ok(back <= value / 2n && back >= value / 2n - 10n, 'half of what it costs in the shop'); assert.ok(value <= BigInt(who.length) * B.MOVE_PRICE); }
  assert.ok(got > 140 && got < 270, `${got} of 2,000`); assert.equal(kinds.size, 3);
  chain.harvestPot = 9_000_000n; chain.supply += 9_000_000n - 0n; const base = chain.sketch(); base.yields = new Map([[who[0].address, 30], [who[1].address, 10]]); let won = 0; for (let i = 0; i < 400; i++) { const c = base.sketch(); c.calendar = null; c.auction = { ...c.auction, ends: 1e12 }; const e = W.dusk(c, { id: String(i), rng: '4' }, F.DAY * 3).find(x => x.type === 'harvestpot'); assert.equal(e.amount, String(9_000_000n)); assert.equal(c.harvestPot, 0n); assert.equal(c.yields.size, 0); if (e.address === who[0].address) won++; } assert.ok(won > 260 && won < 340, `${won} of 400`);
});
test('before the switch a block with anything from the Fronkonomy in it counts for nothing, as older versions can’t read it', () => {
  for (const early of [true, false]) { const w = playground(1, 4, 1, 1, 1), { chain, founder: k } = w; if (early) { chain.genesis = { ...chain.genesis, refightFrom: 50 }; } w.step(); if (!early) w.step();
    const make = ops => { const c = chain.sketch(), r = { ...round(c.height + 100, [[k, 5]]), time: c.last.time + 78 }, d = c.duties(r), posts = C.makeSwiftBlocks(k, r.id, ops, new Set(), c.id, true).map(b => ({ ...C.decodePost(C.encodePost(b)), time: r.time + (d.starts?.get(k.address) ?? 0) + 2 })); return c.step(r, posts).producer; };
    const op = (kind, more, amount = 0n) => C.makeOp(k, { kind, amount, nonce: chain.nonces.get(k.address) ?? 0, ...more }, chain.id, C.FEE), z = chain.balance(k.address);
    assert.equal(make([]), k.address); for (const o of [op('farm', { crop: 0, mask: W.toMask([1]) }, 20_000n), op('bid', { auction: 1 }, UNIT), op('wear', { hat: 0 }), op('icon', { icon: 12 }), op('cook', { pet: 1, fish: 255, trophy: 0, first: 0, second: 0, third: 0 })]) assert.equal(make([o]), early ? null : k.address, `${o.kind} ${early}`); assert.equal(make([op('icon', { icon: 0 })]), k.address); }
});
// Read off the odds sheet (FronkChain new fishing odds.xlsx), so a slip in the rules shows.
test('the odds are what they should be, on your square, next to it and on a miss', () => {
  const N = 60_000, near = (x, p, what) => assert.ok(Math.abs(x - p) < 0.004 + 3.5 * Math.sqrt(p * (1 - p) / N), `${what}: ${x} should be ${p}`);
  const run = (spot, won, tile, wide, more = {}) => { const got = new Map(), day = { weather: 0, hot: -1 }; let boon; for (let i = 0; i < N; i++) { const g = F.hook({ round: { id: `o${i}`, rng: '5', winningSquare: won }, address: `a${spot}`, rod: 1, spot, tile, wide, bait: 0, day, ...more }), k = g.species ?? (g.junk === undefined ? 'nothing' : 'junk'); got.set(k, (got.get(k) ?? 0) + 1); boon = g.boon; } return { of: k => (got.get(k) ?? 0) / N, boon }; };
  const name = n => F.SPECIES.findIndex(s => s.name === n), koi = name('Golden Koi'), levi = name('The Leviafronk'), whale = name('Fronk Whale');
  let r = run(0, 12, 12, false); near(r.of(koi), 0.048, 'koi, one square'); near(r.of(name('Reed Dace')), 0.199, 'dace'); assert.equal(r.of('nothing') + r.of('junk'), 0); assert.equal(r.boon, 48);
  r = run(0, 12, 12, true); near(r.of(koi), 0.025, 'koi, nine squares'); assert.equal(r.boon, 32); r = run(0, 0, 0, true); assert.equal(r.boon, 40); r = run(0, 2, 2, true); assert.equal(r.boon, 36);
  r = run(0, 6, 12, true); near(r.of('nothing') + r.of('junk'), 0.4, 'nothing on a neighbor'); near(r.of('junk'), 0.04, 'junk'); assert.equal(r.boon, 8); r = run(0, 6, 12, true, { bait: 1 }); near(r.of('nothing') + r.of('junk'), 0.25, 'with a worm');
  r = run(4, 0, 12, true); near(r.of(name('Glowfin')), 0.04, 'glowfin on a miss'); for (const i of F.COLLECTION.filter(i => F.SPECIES[i].rarity > 2)) assert.equal(r.of(i), 0, 'nothing big on a miss'); assert.equal(run(0, 0, 12, false).of(koi), 0);
  r = run(4, 12, 12, false, { bait: 2 }); near(r.of(levi), 30 / (752 + 189 * 1.5 + 59 * 2), 'leviafronk with a lure'); r = run(3, 12, 12, true, { bait: 3 }); near(r.of(whale), 24 / (498 + 275 * 1.2 + 180 * 1.5 + 35 * 1.8 + 24), 'whale with a lure'); r = run(4, 12, 12, true, { rod: 6, day: { weather: 3, hot: 4 } }); near(r.of(levi), 9 * 2.2 / (786 + 178 * 1.4 + 27 * 1.8 + 9 * 2.2), 'leviafronk in a storm, with everything');
  assert.deepEqual(F.chances({ rod: 6, spot: 0, bait: 1, day: { weather: 5, hot: 0 } }), [9000, 2470]); assert.deepEqual(F.chances({ rod: 5, spot: 4, bait: 0, day: { weather: 3, hot: 0 } }), [3400, 680]);
  for (const s of F.SPECIES) if (s.spot >= 0) assert.equal(s.share.length, 6); assert.equal(F.COLLECTION.length, 30); for (let s = 0; s < 5; s++) assert.equal(F.COLLECTION.filter(i => F.SPECIES[i].spot === s).length, 6);
});

test('the second game: the old pot goes out, everybody starts over, and they’re remembered', async t => {
  const w = pond(6, 1, 60), { chain, who: [a, b, c, d] } = w, old = await import('../src/fishing1.js'), v1 = (k, more) => w.cast(k, { amount: old.CAST_PRICE, ...more }); w.step();
  w.step(w.op(a, 'rod', 2n * UNIT, { level: 2 })); w.step(w.op(a, 'bait', UNIT, { bait: 2, count: 2 })); w.refuse(w.op(a, 'bait', UNIT / 4n, { bait: 5, count: 1 }), /no such bait/); w.refuse(w.cast(a), /wrong price/); w.refuse(v1(a, { bait: 3 }), /no such bait/);
  while (chain.height < 57) w.turn([w.post(v1(a, chain.height === 20 ? { bait: 2 } : {}), 3), ...(chain.height % 2 ? [w.post(v1(b), 4)] : []), ...(chain.height === 30 ? [w.post(v1(c), 5)] : [])]);
  chain.hats.set(b.address, chain.hats.get(b.address) ?? chain.hats.size + 1); assert.ok(chain.tanks.size + chain.records.size > 1); assert.equal(chain.veterans.size, 0);
  // A bait number that 0.12 couldn't read, in a block from before the switch, is ignored with the block it's in.
  const lure = w.op(d, 'bait', F.BAITS[7].price, { bait: 7, count: 1 }), sneaky = C.makeSwiftBlocks(w.founder, String(chain.height + 100), [lure], new Set(), chain.id, true).map(x => ({ ...C.decodePost(C.encodePost(x)), time: chain.last.time + 83 })); assert.equal(w.turn(sneaky).producer, null); w.turn(); assert.equal(chain.height, 59);
  const casts = [a, b, c].map(k => old.angler(chain, k.address).casts), pot = chain.fishPot, made = w.turn([w.post(w.cast(a, { block: 60 }), 3), w.post(w.cast(d, { block: 60 }), 3), w.post(v1(b, { block: 60 }), 3)]);
  assert.equal(chain.height, 60); assert.ok(pot > 0n); const paid = made.events.filter(e => e.type === 'fishpot'); assert.equal(paid.reduce((n, e) => n + BigInt(e.amount), 0n), pot, 'the whole old pot goes out'); assert.equal(chain.fishPot, 0n, 'casts from before the switch don’t count, and cost nothing');
  assert.deepEqual(made.events.find(e => e.type === 'extinct'), { type: 'extinct', anglers: 3, casts: casts.reduce((p, q) => p + q, 0) });
  assert.deepEqual([...chain.veterans.keys()].sort(), [a, b, c].map(k => k.address).sort()); assert.ok(chain.veterans.get(a.address) > 50); assert.equal(chain.seasons.size, 0); assert.ok(chain.hats.has(b.address), 'hats stay');
  for (const k of [a, b, c, d]) assert.equal(w.casts(k), 0); const first = w.turn([w.post(w.cast(a), 3), w.post(w.cast(d), 3), w.post(v1(b), 3)]); assert.equal(chain.fishPot, 2n * CAST_DAY, 'the new pot starts with the first two casts');
  assert.equal(F.angler(chain, a.address).rod, 1); assert.deepEqual(F.angler(chain, a.address).bait, Array(8).fill(0)); assert.equal(w.casts(a), 1); assert.equal(w.casts(d), 1); assert.equal(w.casts(b), 0, 'the old price no longer works'); assert.deepEqual(first.events.filter(e => e.type === 'fish').map(e => e.won), [first.winningSquare, first.winningSquare]);
  while (chain.height < 90) w.turn([w.post(w.cast(a), 3), w.post(w.cast(b), 3)]);
  const again = K.restore(chain.genesis, K.capture(chain, null)).chain; assert.equal(again.fingerprint, chain.fingerprint); assert.deepEqual(again.veterans, chain.veterans);
  const node = new FronkNode({ dir: tmp(t), genesis: chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = chain; const has = k => node.badges(k.address).filter(x => x.name === 'Fished to extinction').length; assert.deepEqual([a, b, c, d].map(has), [1, 1, 1, 0]);
  node.journal.set(60, { h: 60, t: 1, made: '0', miners: 1, ops: [], ev: made.events }); assert.equal(node.newspaper().extinct.anglers, 3); assert.match(node.headline(), /extinct/); assert.equal(node.fishing(a.address).both, true); assert.equal(node.fishing(a.address).veteran, true);
});

test('HHC turns up once in 200,000 casts anywhere, and leaves a hard hat', () => {
  const w = pond(), { chain, who: [a, b] } = w; w.turn(); const day = { weather: 0, hot: 0 }, at = (i, address, more = {}) => F.hook({ round: { id: String(i), rng: '7', winningSquare: 25 }, address, rod: 1, spot: 0, bait: 0, tile: 0, wide: false, day, ...more });
  const bites = (i, k) => BigInt('0x' + createHash('sha256').update(`fronk-fish:mythic 20:${i}:7:${k.address}`).digest('hex')) % BigInt(F.ODDS[F.HHC]) === 0n, find = (k, h) => { for (let i = h + 1; ; i++) if (bites(i, k)) return i; };
  let n = 0; for (let i = 0; i < 2_000_000; i++) if (bites(i, a)) n++; assert.ok(n > 0 && n < 36, `${n} in 2,000,000`); const hit = find(a, 0); assert.equal(at(hit, a.address).species, F.HHC); assert.notEqual(at(hit + 1, a.address).species, F.HHC);
  assert.equal(at(hit, a.address, { rod: 6, spot: 4, bait: 3 }).species, F.HHC, 'gear makes no difference'); assert.ok(at(hit, a.address).points >= 50_000); assert.equal(F.RARITY[F.SPECIES[F.HHC].rarity], 'Mythic');
  for (const s of F.SPECIES) if (s.spot >= 0) assert.ok(s.share[3] / 1000 / 25 >= 10 / F.ODDS[F.HHC], 'far rarer than anything else');
  const land = (k, h) => { const i = find(k, h); return F.reel(chain, { id: String(i), rng: '7', winningSquare: 25 }, [{ from: k.address, spot: 0, bait: 0, tile: 0, wide: false }], 5); };
  assert.equal(land(a, 0).find(e => e.type === 'hat').no, 1); assert.equal(land(a, hit).filter(e => e.type === 'hat').length, 0, 'one hat each'); assert.equal(land(b, 0).find(e => e.type === 'hat').no, 2); assert.equal(F.tankOf(chain, a.address).length, 2);
  while (chain.height % 10) w.turn(); assert.deepEqual(K.restore(chain.genesis, K.capture(chain, null)).chain.hats, chain.hats);
});

test('the page’s door, borrowed names, and copies with an amount added', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, a = newKey(), b = newKey(), imp = newKey();
  // The code for opening the browser works once.
  const ticket = node.ticket.code; assert.equal(node.enter({ code: ticket }).key, node.key); assert.throws(() => node.enter({ code: ticket }), /isn’t the code/); assert.equal(node.enter({ code: node.code }).key, node.key);
  node.ticket = { code: 'OLD', until: Date.now() - 1 }; assert.throws(() => node.enter({ code: 'OLD' }), /isn’t the code/);
  // Somebody claims the public name you gave a contact, or one that looks like it.
  for (const k of [a, b, imp]) { chain.balances.set(k.address, 50n * UNIT); chain.supply += 50n * UNIT; chain.nonces.set(k.address, 0); }
  node.saveContact({ name: 'Homebrew', address: a.address }); const claim = (k, name) => { chain.apply(C.makeOp(k, { kind: 'name', name, amount: C.NAME_PRICE, nonce: chain.nonces.get(k.address) }, chain.id, C.FEE)); };
  claim(imp, 'homebrew'); claim(b, 'Sally'); assert.equal(node.nameOf(a.address), 'Homebrew'); assert.match(node.nameOf(imp.address), /^homebrew \(.{4}….{4}\)$/); assert.equal(node.nameOf(b.address), 'Sally');
  // What's signed for a flag or a removed link names no amount, so a stranger could add one. That copy can't take the real one's place.
  const op = C.makeOp(a, { kind: 'unlink', amount: 0n, nonce: 0 }, chain.id, C.FEE); assert.equal(node.queue({ ...op, amount: 5n }), false); assert.equal(node.queue(op), true);
});

test('tags, names as you type, and achievements', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, me = node.wallets[0], [a, b, c, d] = [0, 0, 0, 0].map(() => newKey());
  const claim = (k, name) => { chain.balances.set(k.address, 50n * UNIT); chain.supply += 50n * UNIT; chain.apply(C.makeOp(k, { kind: 'name', name, amount: C.NAME_PRICE, nonce: chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE)); };
  claim(me, 'Boss'); claim(a, 'striders'); claim(b, 'striders2'); claim(c, 'Homebrew'); node.saveContact({ name: 'My buddy', address: d.address });
  const names = (q, tag) => node.search(q, tag).map(x => x.fill);
  assert.deepEqual(names('stri'), ['striders', 'striders2']); assert.deepEqual(names('DERS'), ['striders', 'striders2']); assert.deepEqual(names('striders2'), ['striders2']); assert.deepEqual(names('budd'), ['My buddy']); assert.deepEqual(names('budd', true), [d.address], 'others don’t know your contacts’ names'); assert.deepEqual(names(''), []); assert.deepEqual(names('zzz'), []);
  assert.ok(names(a.address.slice(0, 6)).includes('striders'));
  for (const x of ['stri', 'brew']) assert.throws(() => node.resolve(x), /Nobody is called .*Did you mean (striders or striders2|Homebrew)\?/, 'part of a name is never taken for the name');
  for (const q of ['<b>', '\\', '(', '*'.repeat(99), '%00', '@']) assert.ok(Array.isArray(node.search(q)));
  const who = s => node.tags(s).map(x => [s.slice(x.at, x.at + x.size), x.address]);
  assert.deepEqual(who('hi @striders, and @HOMEBREW! @stri @nobodyhere mail@striders @@striders @striders2x'), [['@striders', a.address], ['@HOMEBREW', c.address]]); assert.deepEqual(who(`@${d.address}.`), [[`@${d.address}`, d.address]]); assert.equal(node.tags('@striders '.repeat(9)).length, 5);
  assert.equal(node.tags('@str1gops').length, 0, 'a lookalike spelling tags nobody');
  // The bell: a tag anywhere, a reply only once, and nothing from people who were muted.
  chain.forum.set('1', JSON.stringify([0, a.address, 1, 'hey @boss look'])); chain.forum.set('2', JSON.stringify([0, me.address, 1, 'mine'])); chain.postCount = 3;
  const say = (h, o) => node.journal.set(h, { h, t: 1, f: String(h), made: '0', miners: 1, ev: [], ops: [{ kind: 'post', from: a.address, amount: '1', ...o }] }); node.seen_.bell = 0;
  say(1, { id: 1, parent: 0, text: 'hey @boss look' }); say(2, { id: 3, parent: 2, text: 'yes @Boss' }); say(3, { id: 4, parent: 1, text: 'hey @Homebrew' });
  assert.deepEqual(node.notices(null).map(n => [n.kind, n.topic]), [['reply', 2], ['mention', 1]]); assert.equal(node.attention().bell, 2); assert.equal(node.notices(null, [a.address]).length, 0);
  // Achievements, without a word about the one nobody should know of.
  const got = x => node.badges(x.address).filter(y => y.got).map(y => y.name); assert.deepEqual(got(me), ['Known by name']); assert.deepEqual(got(d), []); assert.ok(!/HHC|hard hat/i.test(JSON.stringify(node.badges(a.address))));
  F.keepAngler(chain, me.address, { ...F.angler(chain, me.address), casts: 100, catches: 60, seen: F.COLLECTION.reduce(F.markSeen, 0) }); chain.fighters.set(me.address, '12|10'); chain.locked.set(me.address, 10n * UNIT); chain.records.set('3', `${me.address}|900|1|x`); chain.seasons.set('1', `${a.address}:5 ${me.address}:4`); chain.hats.set(me.address, 1); chain.socks.set(me.address, 2); chain.artists.set(me.address, 0); chain.links.set(a.address, me.address);
  assert.equal(got(me).length, 17); assert.deepEqual(got(a), ['Podium', 'Known by name', 'Linked']);
});

test('casting with gear that was only just bought waits until the gear is in a block', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, from = node.wallets[0].address, sent = [];
  node.ledger.post = async x => { sent.push(C.decodePost(x).op); }; node.latest = 1; node.behind = () => 0; chain.balances.set(from, 50n * UNIT); chain.supply += 50n * UNIT;
  const kinds = () => sent.map(o => o.kind).join(), cast = more => node.act({ kind: 'cast', from, spot: 0, tile: 3, bait: 1, ...more }), have = n => F.keepAngler(chain, from, { ...F.angler(chain, from), bait: [0, n, 0, 0, 0, 0, 0, 0] }), clear = () => { node.pending = []; chain.height++; };
  await node.act({ kind: 'bait', from, bait: 1, count: 5 }); await cast(); await node.castAgain(); await node.castAgain(); assert.equal(kinds(), 'bait', 'nothing goes out yet');
  const l = node.fishing(from).line; assert.deepEqual([l.held, l.left, l.of, l.now.tile], [true, 1, 1, 3]); await assert.rejects(cast(), /still have casts/);
  have(5); clear(); await node.castAgain(); await node.castAgain(); assert.equal(kinds(), 'bait,cast'); assert.equal(sent[1].bait, 1); assert.equal(node.fishing(from).line, null); clear();
  // Enough of it in the box already, or other bait on the hook: no reason to wait.
  await node.act({ kind: 'bait', from, bait: 1, count: 5 }); await cast({ times: 2 }); assert.equal(kinds(), 'bait,cast,bait,cast'); node.lines.clear(); node.pending = node.pending.filter(p => p.op.kind === 'bait'); await cast({ bait: 0 }); assert.equal(sent.length, 5); node.lines.clear(); clear();
  // More casts than bait: wait for the rest.
  await node.act({ kind: 'bait', from, bait: 1, count: 5 }); await cast({ times: 9 }); assert.equal(sent.length, 6); await node.stopCasting({ from }); have(10); clear(); await node.castAgain(); assert.equal(sent.length, 6, 'called off');
  // Bait that never came means no cast, and it says why. So does a wait that takes too long. A rod is waited for too.
  have(0); await node.act({ kind: 'bait', from, bait: 1, count: 5 }); await cast(); clear(); await node.castAgain(); assert.equal(sent.length, 7); assert.match(node.fishing(from).line.why, /didn’t arrive/);
  await node.act({ kind: 'rod', from }); await cast({ bait: 0 }); await node.castAgain(); assert.equal(sent.length, 8); chain.height += 30; await node.castAgain(); assert.equal(sent.length, 8); assert.match(node.fishing(from).line.why, /too long/); clear(); await node.castAgain(); assert.equal(sent.length, 8);
});
test('ORE’s Motherlode: everybody hears of it, and miners what they got', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), [hit, missed, idle] = [0, 0, 0].map(() => newKey().address), sol = Array(25).fill('0'); sol[6] = '4000'; node.chain.height = 100;
  const round = { id: '77', time: node.clock(), lode: '20000000000000', winningSquare: 6, sol, miners: [[hit, '900', '1000'], [missed, '500', '0'], [newKey().address, '3000', '3000']] }, said = a => { node.oreAt = a; return [node.results(), node.notices()].map(l => l.filter(x => x.kind === 'lode')); };
  node.hearLode({ ...round, id: '76', lode: '0' }); node.hearLode(round); node.hearLode(round); assert.equal(node.lodes.length, 1);
  let [pop, bell] = said(hit); assert.deepEqual([pop[0].in, pop[0].amount, bell.length, bell[0].fresh], [true, '5000000000000', 1, true]);
  [pop, bell] = said(missed); assert.deepEqual([pop[0].in, pop[0].amount, bell.length], [true, '0', 1]);
  [pop, bell] = said(idle); assert.deepEqual([pop[0].in, bell.length], [false, 0], 'no bell for somebody who wasn’t mining');
  node.clock = () => round.time + 5000; assert.equal(said(hit)[0].length, 0, 'an old one doesn’t pop up'); assert.equal(said(hit)[1].length, 1);
  assert.equal(node.store.read('lodes.json', []).length, 1);
});
test('a fronkling’s history: what it ate and how its training went, but nothing of how it raced', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), me = node.wallets[0].address, op = (kind, more) => ({ kind, from: me, id: 7, ...more });
  const put = (h, ops, ev = []) => node.journal.set(h, { h, t: h * 10, ops, ev }); node.chain.height = 3000; put(100, [op('cuddle')]);
  put(2990, [op('nourish', { ate: 'Carrot' })]); put(2991, [op('nourish', { ate: 'Carrot' }), op('nourish', { ate: 'Potato', id: 8 })]); put(2992, [op('bed', { on: false })], [{ type: 'drill', address: me, id: 7, stat: 0, gain: 6 }, { type: 'raced', address: me, id: 7, race: 1, place: 1, of: 6 }]);
  assert.deepEqual(history(node, 7).map(x => [x.what, x.height, x.n ?? 1, x.ate ?? null, x.gain ?? null]), [['bed', 2992, 1, null, null], ['drill', 2992, 1, null, 6], ['nourish', 2991, 2, 'Carrot', null]], 'newest first, the same food once with a number');
});
test('single catches can be kept out of the notifications, and an egg somebody has seen needs no dot', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, me = node.wallets[0].address;
  const rare = F.SPECIES.findIndex((s, i) => s.rarity === 4 && i !== F.HHC); node.journal.set(5, { h: 5, time: 1, ops: [], ev: [{ type: 'fish', address: me, species: rare, weight: 900, points: 9 }] }); node.runs = [{ address: me, height: 6, time: 1, of: 9, landed: 9, fish: 1, best: null }]; node.seen_.bell = 0;
  assert.deepEqual(node.notices().map(n => n.kind).filter(k => k === 'catch' || k === 'castsdone').sort(), ['castsdone', 'catch']); assert.deepEqual(node.notices(null, ['catch']).map(n => n.kind).filter(k => k === 'catch' || k === 'castsdone'), ['castsdone']); { const seen = q => node.notices(null, q).filter(n => n.kind === 'catch').map(n => ['Rare', 'Epic', 'Legendary'].indexOf(n.rarity)); assert.ok(seen(['catch2']).length); assert.ok(seen(['catch3']).every(r => r !== 0), 'epic or better in the bell too'); }
  chain.ranch = { ...chain.ranch }; chain.nests = new Map([[me, { herd: [0, 0, 0], eggs: [{ no: 4, parent: 0 }], points: 0 }]]); assert.equal(ranchNeeds(chain, me), 'egg'); node.look('eggs'); assert.deepEqual(node.seen_.eggs, [4]); assert.equal(ranchNeeds(chain, me, node.seen_.eggs), 0);
  chain.nests.get(me).eggs.push({ no: 9, parent: 0 }); assert.equal(ranchNeeds(chain, me, node.seen_.eggs), 'egg', 'a new one does');
  { const z = { ...[...(chain.fronklings?.values() ?? [])][0] }; assert.equal(ranchNeeds(chain, me, node.seen_.eggs, [{ kind: 'hatch', egg: 9 }]), 0, 'not once it’s on its way'); void z; }
});
test('casts in a row: never more than asked for, and they stop when they should', async t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, me = node.wallets[0], from = me.address, sent = [];
  let fail = null; node.ledger.post = async x => { if (fail) throw new Error(fail); sent.push(C.decodePost(x).op); }; node.latest = 1; node.behind = () => 0;
  chain.balances.set(from, 5n * UNIT); chain.supply += 5n * UNIT;
  const land = () => { const c = node.pending.find(p => p.op.kind === 'cast'); chain.height++; F.keepAngler(chain, from, { ...F.angler(chain, from), last: c.op.block }); node.pending = []; }, cast = more => node.act({ kind: 'cast', from, spot: 0, tile: 3, ...more });
  for (const times of [0, 101, 1.5, -1, 'x', 1e9]) await assert.rejects(cast({ times }), /1 to 100/); await assert.rejects(cast({ times: 3, bait: 1 }), /worm/);
  await cast({ times: 5 }); await assert.rejects(cast(), /still have casts/); await node.castAgain(); assert.equal(sent.length, 1, 'one line at a time');
  const go = async n => { for (let i = 0; i < n; i++) { if (node.pending.length) land(); await node.castAgain(); await node.castAgain(); } };
  await go(9); assert.equal(sent.length, 5); assert.equal(new Set(sent.map(o => o.block)).size, 5); assert.ok(sent.every(o => o.tile === 3)); assert.equal(node.fishing(from).line.left, 0);
  const done = () => node.notices(null).filter(x => x.kind === 'castsdone'); assert.deepEqual(done().map(x => [x.of, x.why, x.fresh]), [[5, null, true]]); assert.equal(node.attention(null).fishingDone, true); assert.ok(node.results(null).some(x => x.kind === 'castsdone')); node.look('fishing'); assert.equal(node.attention(null).fishingDone, false);
  await cast({ times: 4 }); node.stopCasting({ from }); land(); await node.castAgain(); assert.equal(sent.length, 6, 'stopped by hand'); assert.equal(done().length, 1, 'which they know'); await cast(); land(); await node.castAgain(); assert.equal(done().length, 1, 'one cast is no run'); sent.pop();
  // A cast that can't be sent is skipped, never repeated. Five in a row is the end of it.
  await cast({ times: 4 }); land(); fail = 'Solana is busy'; await node.castAgain(); fail = null; await go(6); assert.equal(sent.length, 9); assert.equal(node.fishing(from).line.missed, 1); assert.equal(node.fishing(from).line.why, null);
  await cast({ times: 15 }); land(); fail = 'Solana is busy'; await go(9); fail = null; await go(9); assert.equal(sent.length, 10); assert.match(node.fishing(from).line.why, /busy/); assert.deepEqual(done().map(x => [x.of, x.why]).slice(0, 3).filter(x => x[1]), [[15, 'Solana is busy']]);
  await cast({ times: 4 }); land(); node.behind = () => 9; await node.castAgain(); assert.equal(sent.length, 11); chain.height += 60; await node.castAgain(); node.behind = () => 0; await node.castAgain(); assert.equal(sent.length, 11, 'not hours later');
  await cast({ times: 2 }); land(); const { seed } = me; me.seed = null; await node.castAgain(); me.seed = seed; await node.castAgain(); assert.equal(sent.length, 12); assert.match(node.fishing(from).line.why, /locked/);
  chain.balances.set(from, UNIT / 5n); await assert.rejects(cast({ times: 5 }), /not enough FRONK/); chain.balances.set(from, UNIT); await assert.rejects(cast({ times: 5 }), /1.3 FRONK with the fee, and you have 1/); node.stopCasting({ from: 'nobody' });
  // A hundred, with 7 worms and 4 lures: they're used while they last, and the rest go without.
  chain.balances.set(from, 100n * UNIT); F.keepAngler(chain, from, { ...F.angler(chain, from), bait: [0, 7, 0, 4, 0, 0, 0, 0] }); const was = sent.length, eat = () => { const c = node.pending.find(p => p.op.kind === 'cast'); if (!c) return; const a = F.angler(chain, from); chain.height++; F.keepAngler(chain, from, { ...a, last: c.op.block, bait: a.bait.map((x, i) => (F.tackle(c.op.bait, 0).includes(i) ? x - 1 : x)) }); node.pending = []; };
  await cast({ times: 100, bait: 3 }); for (let i = 0; i < 130; i++) { eat(); await node.castAgain(); } const run = sent.slice(was); assert.equal(run.length, 100); assert.deepEqual(run.map(o => o.bait), [3, 3, 3, 3, 1, 1, 1, ...Array(93).fill(0)]); assert.deepEqual(node.fishing(from).line.out, ['pond lures', 'worms']); assert.equal(new Set(run.map(o => o.block)).size, 100);
  // The first game's casts were cheaper, so a run doesn't go on into the second.
  chain.balances.set(from, 9n * UNIT); eat(); await node.castAgain(); await cast({ times: 2 }); const start = node.lines.get(from).start; [[3, 900], [null, 0]].forEach(([species, weight], i) => node.journal.set(start + i, { h: start + i, t: 1, f: 'x', made: '0', miners: 1, ops: [], ev: [{ type: 'fish', address: from, spot: 0, tile: 3, won: 1, ...(species !== null && { species, weight, points: 50 }) }] })); for (let i = 0; i < 4; i++) { eat(); await node.castAgain(); }
  const last = done().find(x => x.of === 2 && x.landed === 2); assert.deepEqual([last.fish, last.best, last.why], [1, `${F.SPECIES[3].name}, 900 g`, null]); node.journal.clear(); sent.splice(was + 100);
  await cast({ times: 9 }); eat(); node.lines.get(from).price = 1n; await node.castAgain(); assert.match(node.fishing(from).line.why, /price of a cast changed/); assert.equal(sent.length, was + 101);
});
test('Fronk’s page says whose meal is on its way', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, friend = newKey();
  chain.balances.set(friend.address, 9n * UNIT); chain.supply += 9n * UNIT; chain.pet = { ...PLAYS.firstPup(1), food: Math.floor(PLAYS.FULL * 0.85) };
  assert.deepEqual(node.fronk().coming, []);
  const feed = C.makeOp(friend, { kind: 'feed', pet: 1, amount: PLAYS.MEAL_PRICE, nonce: 0 }, chain.id, C.FEE); node.pending = [{ op: feed, since: node.clock() }];
  const f = node.fronk(); assert.deepEqual(f.coming.map(x => x.address), [friend.address]); assert.equal(f.food, 85); assert.ok(Math.abs(f.after - 95) < 0.2); assert.equal(f.full, true); assert.equal(f.last.address, friend.address);
  node.pending = [{ op: C.makeOp(friend, { kind: 'feed', pet: 2, amount: PLAYS.MEAL_PRICE, nonce: 0 }, chain.id, C.FEE), since: node.clock() }]; assert.deepEqual(node.fronk().coming, [], 'one for another pup doesn’t count');
});
test('your own forum posts show while they confirm, and nobody else’s do', () => {
  const dir = os.tmpdir() + '/fronk-wait-' + process.pid; fs.rmSync(dir, { recursive: true, force: true });
  const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), { chain } = node, friend = newKey(), me = node.wallets[0];
  for (const a of [me.address, friend.address]) { chain.balances.set(a, 9n * UNIT); chain.supply += 9n * UNIT; }
  chain.forum.set('1', JSON.stringify([0, friend.address, 1, 'hello'])); chain.postCount = 1;
  const post = (k, text, parent, nonce) => ({ op: C.makeOp(k, { kind: 'post', parent, text, amount: parent ? PLAYS.REPLY_PRICE : PLAYS.TOPIC_PRICE, nonce }, chain.id, C.FEE), since: node.clock() });
  node.pending = [post(me, 'my topic', 0, 0), post(me, 'my reply', 1, 1), post(friend, 'not yet', 0, 0)];
  assert.deepEqual(node.forum(null).waiting.map(x => x.text), ['my topic']); assert.deepEqual(node.forum(1).waiting.map(x => x.text), ['my reply']);
  assert.deepEqual(node.forum(null, friend.address).waiting.map(x => x.text).sort(), ['my topic', 'not yet'], 'a browser wallet sees its own');
  assert.equal(node.forum(null).topics.length, 1); fs.rmSync(dir, { recursive: true, force: true });
});
test('the pages show what’s on its way: paint, tips, flags, names, fish and moves', t0 => {
  const w = playground(1, 24), { chain, who } = w, [a, b] = who; w.step(); w.step(); chain.battle.side = 0;
  const node = new FronkNode({ dir: tmp(t0), genesis: chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), send = (...ops) => { node.pending = ops.map(op => ({ op, since: 0 })); };
  node.chain = chain; node.wallets = [a]; node.nameOf = x => (x === b.address ? 'Bee' : undefined); node.mine = x => x === a.address;
  const px = [[7, 3], [8, 3]], paint = w.op(b, 'paint', PLAYS.quote(chain, b.address, px, chain.height + 1), { pixels: px }); send(paint);
  const wall = node.pixels(); assert.deepEqual(wall.coming, [{ address: b.address, name: 'Bee', yours: false, squares: [[7, 3, 1], [8, 3, 1]] }]); assert.equal(wall.painted, 0, 'not on the wall yet');
  chain.forum.set('1', JSON.stringify([0, b.address, 1, 'hello'])); chain.locked.set(a.address, 20n * UNIT);
  const tip = w.op(a, 'tip', 2n * UNIT, { post: 1, to: b.address }), flag = C.makeOp(a, { kind: 'flag', post: 1, on: true, amount: 0n, nonce: 1 }, chain.id, C.FEE); send(tip, flag);
  const [t] = node.forum(null).topics; assert.equal(t.tipping, '2'); assert.equal(t.tips, null); assert.deepEqual(t.flagging, [{ address: a.address, on: true }]); assert.deepEqual(t.flagged, []);
  send(w.op(b, 'christen', PLAYS.CHRISTEN_PRICE, { pet: chain.pet.n, name: 'Biscuit' })); assert.equal(node.fronk().christening.as, 'Biscuit'); assert.equal(node.fronk().named, false); assert.equal(node.fronk().naming, '50');
  send(w.op(a, 'bait', 5n * UNIT / 20n, { bait: 1, count: 5 })); assert.deepEqual(node.fishing(a.address).buying.map(x => x.count), [5]); assert.equal(node.fishing(b.address).buying.length, 0);
  chain.tanks.set(a.address, `3:5:4000:1:${a.address}`); send(w.op(a, 'givefish', 0n, { fish: 3, to: b.address })); const [f] = node.catchesOf(a.address)[5]; assert.equal(f.to.name, 'Bee');
  const own = address => node.view(a.address).wallets.find(x => x.address === address);
  assert.equal(own(a.address).linking, null); assert.equal(own(a.address).claiming, null);
  send(w.op(a, 'link', 0n, { to: b.address, consent: C.makeConsent(b, { from: a.address, nonce: chain.nonces.get(a.address) ?? 0 }, chain.id) })); assert.equal(own(a.address).linking.node.address, b.address); assert.equal(own(a.address).link, null, 'not linked yet');
  send(w.op(a, 'name', chain.namePrice, { name: 'Aardvark' })); assert.equal(own(a.address).claiming, 'Aardvark'); assert.equal(own(a.address).publicName, '');
  const red = who.filter(k => B.sideOf(k.address) === 0); send(w.op(red[0], 'move', B.MOVE_PRICE, { turn: chain.battle.turn, monster: B.active(chain.battle, 0).m, move: 1 })); const seen = node.battle(red[1].address); assert.deepEqual(seen.coming.map(x => x.address), [red[0].address]); assert.equal(seen.yours.picked, null); assert.ok(!JSON.stringify(seen.coming).includes('move'), 'which one stays a surprise');
});
test('nobody can swap or take back a cast or a move once the ORE square is known', () => {
  const win = 3, lose = 20;
  const play = (extra = () => [], maker = () => []) => {
    const w = pond(), { chain, who: [a, b] } = w; w.turn(); const had = chain.balance(a.address), h = chain.height + 1, id = String(h + 99), out = { wide: false };
    const better = w.cast(a, { ...out, tile: win }), inBlock = maker(w, a, b, better);
    const block = inBlock.length ? C.makeSwiftBlocks(w.founder, id, inBlock, new Set(), chain.id, true).map(x => ({ ...C.decodePost(C.encodePost(x)), time: chain.last.time + 83 })) : [];
    // The swap comes first in the list, in case the order a node hears things in mattered.
    const made = w.turn([...extra(w, a, b, better), w.post(w.cast(a, { ...out, tile: lose }), 10), ...block], { winningSquare: win }), mine = made.events.filter(e => e.type === 'fish' && e.address === a.address);
    assert.equal(mine.length, 1); assert.equal(mine[0].tile, lose, 'the first one stands'); const paid = had - chain.balance(a.address);
    w.turn(); w.turn(); assert.equal(w.casts(a), 1, 'and the second never counts later either');
    return { paid, made };
  };
  const honest = play(); assert.equal(honest.paid, F.CAST_PRICE + C.FEE);
  for (const s of [11, 39, 41, 62, 70, 77]) { const r = play((w, a, b, better) => [w.post(better, s)]); assert.equal(r.paid, honest.paid, `a swap ${s} s in`); }
  // A block maker who's in on it, or who slips in a payment that empties the wallet so the cast can't be paid.
  const helped = play(undefined, (w, a, b, better) => [better]); assert.ok(helped.made.producer); assert.equal(helped.paid, honest.paid);
  const emptied = play(undefined, (w, a, b) => [w.op(a, 'transfer', w.chain.balance(a.address) - C.FEE, { to: b.address })]); assert.equal(emptied.made.ops.filter(o => o.kind === 'cast').length, 1, 'the cast is paid first'); assert.equal(emptied.made.ops.length, 1);
  const spent = play(undefined, (w, a, b) => [w.op(a, 'transfer', 5n * UNIT, { to: b.address })]); assert.equal(spent.made.ops.filter(o => o.kind === 'transfer').length, 1);
  // The same for battle moves: the first pick stands, and one that comes late does nothing.
  const w = playground(1, 24), { chain, who } = w; w.step(); w.step(); chain.battle.side = 0; const [a, b] = who.filter(k => B.sideOf(k.address) === 0), start = chain.last.time, monster = B.active(chain.battle, 0).m;
  const at = (k, move, t) => ({ ...C.decodePost(C.encodePost({ type: 'mail', op: w.op(k, 'move', B.MOVE_PRICE, { turn: chain.battle.turn, monster, move }) })), time: start + t }), made = chain.step(round(chain.height + 100, [[w.founder, 5]]), [at(b, 1, 45), at(a, 1, 30), at(a, 0, 5)]);
  assert.deepEqual(made.ops.filter(o => o.kind === 'move').map(o => [o.from, o.move]), [[a.address, 0]]);
  // A late block is given up on well before the next square can be known, so nothing can be undone in the block before either.
  assert.ok(C.SWIFT.giveUp + 5 < 60 && C.MOVE_TIME < 60);
});
test('results, things to do, catch notices and the app files', async t => {
  const w = pond(), { chain, who: [a, b] } = w; w.turn();
  const node = new FronkNode({ dir: tmp(t), genesis: chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = chain; node.wallets = [a]; node.seen_ = { bell: 0, battle: 0, fishing: 0, forum: 0, news: 0 };
  let caught = 0, missed = 0, rare = 0;
  for (let i = 0; i < 120; i++) { const made = w.turn([w.post(w.cast(a, { tile: i % 25 }), 3), w.post(w.cast(b), 4)]); node.note([made]);
    const r = node.results(null).filter(x => x.kind === 'fish' && x.height === chain.height); assert.equal(r.length, 1, `mine only: ${CP.text([i, made.ops, made.events, node.journal.get(chain.height), a.address])}`); if (r[0].name) { caught++; if (r[0].rare) rare++; assert.ok(r[0].size && r[0].points && r[0].rarity); } else missed++; }
  assert.ok(caught && missed); assert.equal(node.notices(null).filter(n => n.kind === 'catch').length, Math.min(rare, 40)); assert.ok(node.results(null).every(x => x.kind === 'turn' || x.height >= chain.height - 5));
  assert.equal(node.attention(null).fishing, true); assert.deepEqual(Object.entries(node.attention(null).by).filter(x => x[1].fishing).map(x => x[0]), [a.address]); assert.equal(node.attention(null).by[a.address].fishing - 1, Math.max(...[...node.journal.values()].flatMap(e => e.ev).filter(x => x.type === 'fish' && x.species !== undefined && x.address === a.address).map(x => F.SPECIES[x.species].rarity))); node.look('fishing'); assert.equal(node.attention(null).fishing, false);
  assert.ok(node.todo(null).some(x => x.kind === 'fishing')); node.wallets = [w.who[4]]; assert.ok(!node.todo(null).some(x => x.kind === 'fishing'), 'not for somebody who never fished');
  chain.pet.food = 1; assert.ok(node.todo(null).some(x => x.kind === 'fronk'));
  node.serve(0); await new Promise(r => setTimeout(r, 200)); const url = `http://localhost:${node.server.address().port}`;
  assert.equal((await (await fetch(url + '/light.webmanifest')).json()).theme_color, '#ffffff');
  const m = await (await fetch(url + '/app.webmanifest')).json(); for (const i of m.icons) { const r = await fetch(url + i.src); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await r.arrayBuffer()).readUInt32BE(16), Number(i.sizes.split('x')[0])); }
  assert.equal((await fetch(url + '/api/state')).status, 401, 'the rest still needs the key'); assert.equal((await fetch(url + '/wallets.json')).status, 401); node.server.close();
});

// ---------------------------------------------------------------- the whole history (0.14)
test('grouped fingerprints: the same however a list came about, and different for any change', () => {
  let seed = 5; const rnd = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n, plainMap = new Map(), book = new C.Book();
  for (let i = 0; i < 20_000; i++) { const k = `key${rnd(3000)}`; if (rnd(4)) { const v = rnd(3) ? BigInt(rnd(50)) : `t${rnd(9)}`; plainMap.set(k, v); book.set(k, v); } else { plainMap.delete(k); book.delete(k); } if (i % 1000 === 0) assert.equal(book.print(), new C.Book(plainMap).print()); }
  assert.equal(book.size, plainMap.size); assert.equal(book.print(), new C.Book([...plainMap].reverse()).print(), 'order doesn’t matter');
  const was = book.print(), [k, v] = [...book][7]; book.set(k, 'x'); assert.notEqual(book.print(), was); book.set(k, v); assert.equal(book.print(), was); book.delete(k); assert.notEqual(book.print(), was); book.set(k, v); assert.equal(book.print(), was);
  book.set('new', 1); assert.notEqual(book.print(), was); book.delete('new'); assert.equal(book.print(), was); book.clear(); assert.equal(book.print(), new C.Book().print());
  assert.notEqual(new C.Book([['a', '1']]).print(), new C.Book([['a', 1]]).print()); assert.notEqual(new C.Book([['ab', 'c']]).print(), new C.Book([['a', 'bc']]).print());
});
const H = await import('../src/history.js');
/** Something to do on the farm, in the kitchen, at the market or at the auction. A good part of it isn't allowed. */
function chores(chain, k, op, rnd, any) {
  const f = W.farmer(chain, k.address), s = W.store(chain, k.address), h = chain.height + 1, x = rnd(12), tank = F.tankOf(chain, k.address), have = s.crops.flatMap((n, i) => (n ? [i] : [])), gold = s.golden.flatMap((n, i) => (n ? [i] : [])), fish = [...s.fish.keys()];
  if (x < 4) { const crop = rnd(9) ? any(W.CROPS.map((_, i) => i).filter(i => W.CROPS[i].level <= W.level(f.xp))) : rnd(8), field = rnd(6) ? 0 : rnd(5), free = f.plots.flatMap((p, i) => ((p && !W.ripe(chain, p, i)) || Math.floor(i / 25) !== field ? [] : [i])).filter(() => rnd(6)), n = Math.max(0, free.length - s.seeds[crop]), idle = !free.length || !rnd(9); return op('farm', idle ? 0n : W.CROPS[crop].price * BigInt(n), { crop: idle ? 255 : crop, mask: W.toMask(idle ? [] : free) }); }
  if (x < 6) return op('cook', 0n, { pet: chain.pet.n, fish: fish.length && rnd(4) ? any(fish) : 255, trophy: !rnd(4) && tank.length ? any(tank).id : 0, first: have.length ? any(have) : 0, second: have.length ? any(have) : 1, third: gold.length && rnd(2) ? 10 + any(gold) : have.length ? any(have) : 2 });
  if (x === 6) return op('rent', W.RENTS[rnd(2)], { field: 1 + rnd(2) });
  if (x === 7) return tank.length && rnd(2) ? op('compost', 0n, { field: 0, crop: 255, fish: any(tank).id }) : op('compost', 0n, { field: 0, crop: gold.length ? any(gold) : 0, fish: 0 });
  if (x === 8) { const hats = [...chain.wardrobe].filter(([, v]) => W.readHat(v).owner === k.address), what = hats.length ? 2 : gold.length && rnd(2) ? 1 : 0; return op('sell', 0n, { what, item: what === 2 ? Number(any(hats)[0]) : what === 1 ? any(gold) : tank.length ? any(tank).id : 1, price: 10_000 + rnd(3e7) }); }
  if (x === 9 && chain.stalls.size) { const [no, v] = any([...chain.stalls]), y = W.readStall(v); return y.seller !== k.address ? op('buy', y.price + W.cut(y.price), { listing: Number(no) }) : op('unsell', 0n, { listing: Number(no) }); }
  if (x === 10) return op('bid', W.leastBid(chain.auction) + BigInt(rnd(1e6)), { auction: chain.auction.no });
  const mine = [...chain.wardrobe].filter(([, v]) => W.readHat(v).owner === k.address); return op('wear', 0n, { hat: mine.length && rnd(3) ? Number(any(mine)[0]) : 0 });
}
/** A chain where everything goes on at once, and much of it goes wrong. Calls `ten` after every tenth block. */
async function mess(blocks, seed, ten, { refightFrom = 1, leanFrom = refightFrom, people = 26, timing, appsFrom } = {}) {
  const rnd = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n, any = l => l[rnd(l.length)];
  const founder = newKey(), who = Array.from({ length: people }, newKey), miners = Array.from({ length: 30 }, newKey), keys = new Map([founder, ...who, ...miners].map(k => [k.address, k]));
  const chain = new C.Chain({ ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test', ...(timing && { timing }) }), refightFrom, leanFrom, ...(appsFrom && { appsFrom }) });
  for (const k of who) { chain.balances.set(k.address, 3000n * UNIT); chain.nonces.set(k.address, 0); chain.supply += 3000n * UNIT; }
  who.slice(0, 9).forEach((k, i) => { chain.locked.set(k.address, BigInt(10 + i * 3) * UNIT); chain.supply += BigInt(10 + i * 3) * UNIT; });
  for (const k of who.slice(0, 20)) { W.keepFarmer(chain, k.address, { ...W.farmer(chain, k.address), xp: 60_000, cook: 1000 }); W.keepStore(chain, k.address, { crops: [30, 30, 9, 9, 9, 9, 0, 0], golden: [2, 0, 1, 0, 0, 0, 0, 0], seeds: [4, 0, 3, 0, 0, 0, 0, 0], fish: new Map([[0, 9], [2, 9], [4, 9]]) }); }
  if (refightFrom === 1) chain.pet = { n: 1, born: 0, name: null, by: null, food: 9000, last: null, meals: 0 };
  if (refightFrom === 1) who.slice(0, 12).forEach((k, i) => chain.tanks.set(k.address, `${i + 1}:13:9000:0:${k.address}`)); chain.fishCount = 12;
  let time = 1_800_000_000, from = H.opening(chain), copy = CP.restore(chain.genesis, CP.capture(chain, 'x')).chain, held = [], n = 0, later = [];
  const prints = new Map(), seen = {}, rows = [];
  for (let i = 0; i < blocks; i++) {
    const h = chain.height + 1, id = chain.nextRound.toString(), posts = [], round_ = { ...(s => ({ slot: s, shut: s - 55 - rnd(20), lode: rnd(9) ? '0' : String(1e11 + rnd(1e9)) }))((chain.last?.slot ?? 400_000_000) + 330 + rnd(60)), id, time: time + 74 + rnd(12), rng: String(BigInt('0x' + createHash('sha256').update(`${h} ${rnd(1e6)}`).digest('hex').slice(0, 16))), winningSquare: rnd(40) ? rnd(25) : null, minted: String(100000000000 + rnd(1e9)), sol: Array.from({ length: 25 }, () => String(rnd(1e9))),
      miners: rnd(40) ? [...miners, ...who.slice(0, 6)].filter(() => rnd(3)).map(k => [k.address, String(1000 * (1 + rnd(4))), rnd(3) ? '0' : String(1 + rnd(5000))]).sort(([a], [b]) => (a < b ? -1 : 1)) : [] };
    if (!round_.miners.some(m => m[2] !== '0')) round_.miners = [];
    const r = round_, close = chain.usedUntil ?? time, add = (p, at) => { const d = C.decodePost(C.encodePost(p)); assert.ok(d, 'readable'); later.push({ ...d, time: Math.max(at, close + 1) }); };
    // Checkpoints: some sign wrongly, some late, some twice, some not at all.
    const v = chain.votes.find(x => x.height === chain.height);
    if (v) for (const k of who.slice(0, 11)) { const x = rnd(12); if (x === 0) continue; const good = { height: v.height, fingerprint: v.fingerprint }, bad = { height: v.height, fingerprint: 'nonsense' }; add(C.makeAgree(k, x === 1 ? bad : good, chain.id), time + (x === 2 ? 175 + rnd(12) : x === 3 ? 230 : 5 + rnd(120))); if (x === 4 && rnd(2)) { const two = C.makeAgree(k, bad, chain.id); add(two, time + 40); add(C.makeProof(C.makeAgree(k, good, chain.id), two), time + 90); } }
    if (v) for (const a of v.makers) if (rnd(3)) { const p = { type: 'notice', height: v.height, count: 3, hash: 'ab'.repeat(32), parent: null, by: a }; add({ ...p, sig: (await import('../src/crypto.js')).sign(keys.get(a).seed, C.noticeText(p, chain.id)) }, time + 150 + rnd(140)); }
    // What people do, one thing each, and some of it isn't allowed.
    const ops = [], nonce = new Map();
    for (const k of [...who, ...miners.slice(0, 5)]) for (let t = rnd(4) ? 1 : 2; t--;) {
      if (rnd(3)) continue;
      const own = nonce.get(k.address) ?? chain.nonces.get(k.address) ?? 0, op = (kind, amount, more = {}) => { nonce.set(k.address, own + 1); return C.makeOp(k, { kind, amount, nonce: own, ...more }, chain.id, C.FEE); }, x = rnd(20), to = any([...who, ...miners, rnd(9) ? any(who) : newKey()]).address, pet = chain.pet?.n ?? 1;
      let o = null;
      if (chain.lean(h) && !rnd(5)) {
        const up = [...chain.stalls].map(([no, v]) => ({ no: Number(no), ...W.readStall(v) })), theirs = up.filter(q => q.seller !== k.address), mine = chain.tenders.size ? W.allOffers(chain).filter(q => up.find(z => z.no === q.listing)?.seller === k.address) : [], f = F.tankOf(chain, k.address)[0], y = rnd(6);
        if (mine.length && y < 4) { const q = any(mine); o = op('accept', 0n, { listing: q.listing, to: q.by, price: Number(q.price) }); }
        else if (y < 4 && theirs.length) { const q = any(theirs), p = W.leastOffer(q.price) + BigInt(rnd(Number(q.price / 2n) || 1)); o = op('offer', p + W.cut(p), { listing: q.no }); }
        else if (y === 4 && chain.tenders.size) o = op('unoffer', 0n, { listing: any(W.allOffers(chain)).listing });
        else if (f) o = op('release', 0n, { fish: f.id });
      } else if (chain.sky && rnd(2)) o = chores(chain, k, op, rnd, any);
      else if (x < 5) o = C.makeOp(k, { kind: 'cast', amount: F.CAST_PRICE, nonce: 0, block: h, spot: rnd(3), tile: rnd(25), wide: !!rnd(2), bait: rnd(4) }, chain.id, C.FEE);
      else if (x < 8) { const b = chain.battle; if (b && B.sideOf(k.address) === b.side && !(b.on && B.drawing(b) !== null)) o = C.makeOp(k, { kind: 'move', amount: b.on ? B.MOVE_PRICE : B1.MOVE_PRICE, nonce: 0, turn: b.turn, monster: (b.on ? B.active(b, b.side) : B1.active(b, b.side)).m, move: rnd(4) }, chain.id, C.FEE); }
      else if (x === 8) o = op('transfer', BigInt(1 + rnd(5e6)), { to }); else if (x === 9) o = op('lock', BigInt(10 + rnd(20)) * UNIT); else if (x === 10) o = op('unlock', BigInt(1 + rnd(20)) * UNIT);
      else if (x === 11) o = op('name', rnd(4) ? chain.namePrice : 0n, { name: rnd(4) ? `N${rnd(60)}ame` : '' }); else if (x === 12) o = op('post', rnd(2) ? PLAYS.TOPIC_PRICE : PLAYS.REPLY_PRICE, { parent: rnd(2) ? 0 : rnd(chain.postCount + 1), text: `Hé “${rnd(1e6)}” 🐕 12n` });
      else if (x === 13) o = op('feed', PLAYS.MEAL_PRICE, { pet }); else if (x === 14 && chain.postCount) { const id = 1 + rnd(chain.postCount), p = chain.forum.get(String(id)); if (p) o = rnd(2) ? op('tip', BigInt(1 + rnd(1e6)), { post: id, to: JSON.parse(p)[1] }) : op('flag', 0n, { post: id, on: !!rnd(2) }); }
      else if (x === 15) { const px = [...new Map(Array.from({ length: 1 + rnd(30) }, () => [rnd(300), rnd(16)])).entries()]; o = op('paint', PLAYS.quote(chain, k.address, px, h), { pixels: px }); }
      else if (x === 16) o = op('bait', F.BAITS[1].price * 5n, { bait: 1, count: 5 }); else if (x === 17) o = op('rod', F.rodPrice(1), { level: 2 }); else if (x === 18) { const f = F.tankOf(chain, k.address)[0]; o = f ? op('givefish', 0n, { fish: f.id, to }) : op('christen', PLAYS.CHRISTEN_PRICE, { pet, name: `Pup${rnd(99)}` }); }
      else if (chain.links.has(k.address)) o = op('unlink', 0n); else { const node = any(who.slice(0, 9)); o = op('link', 0n, { to: node.address, consent: C.makeConsent(node, { from: k.address, nonce: own }, chain.id) }); }
      if (!o) continue;
      ops.push(o); if (rnd(6)) add({ type: 'mail', op: o }, time + rnd(75));
    }
    // The block: by whoever's turn it is, or a later one, or two in the same second, or half of one, or nobody.
    const d = chain.duties(r), list = [...new Set([d.runner, ...d.standIns].filter(Boolean))], main = ops.filter(o => !PLAYS.LOOSE.includes(o.kind));
    const make = (a, at, part) => { const bs = C.makeSwiftBlocks(keys.get(a), id, rnd(5) ? main : main.slice(rnd(3)), new Set(main.filter(() => rnd(5)).map(C.opId)), chain.id, true); for (const b of part ? bs.slice(0, Math.max(1, bs.length - 1)) : bs) add(b, at); return bs.length; };
    const first = rnd(8) ? 0 : 1, at = a => r.time + (d.starts?.get(a) ?? 0) + 1 + rnd(4);
    if (rnd(25) && list[first] !== undefined) { const t = at(list[first]); make(list[first], t); if (!rnd(3) && list[first + 1]) make(list[first + 1], Math.max(t, r.time + (d.starts?.get(list[first + 1]) ?? 0))); if (!rnd(4) && list[0] !== list[first]) make(list[0], t, true); }
    const { cut } = chain.cutoff(r, [...later].sort((a, b) => a.time - b.time)), used = later.filter(p => p.time <= cut).sort((a, b) => a.time - b.time); later = later.filter(p => p.time > cut);
    for (const p of used) seen[p.type] = (seen[p.type] ?? 0) + 1;
    const made = chain.step(r, used); assert.equal(chain.last.cut, cut);
    for (const e of made.events) seen[`e ${e.type}`] = (seen[`e ${e.type}`] ?? 0) + 1; for (const o of made.ops) seen[o.kind] = (seen[o.kind] ?? 0) + 1; assert.equal([...chain.balances.values(), ...chain.locked.values(), ...[...chain.waiting.keys()].map(a => chain.waitingSum(a)), ...chain.unlocking.map(u => u[1])].reduce((a, b) => a + b, 0n) + chain.fishPot + chain.seasonPot + W.heldHere(chain), chain.supply, 'every fronkle is accounted for'); if (!made.producer) seen.nobody = (seen.nobody ?? 0) + 1;
    for (const v of chain.votes) prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } });
    held.push({ round: r, posts: used, made, cut }); time = r.time;
    if (chain.height % 10 === 0) { n++; await ten({ chain, copy, from, held, prints, founder, rows, who }); held = []; from = H.opening(chain); }
  }
  assert.ok(n); return { chain, copy, seen, rows };
}
const sameBlocks = (a, b) => { const lean = l => l.map(x => CP.text({ ...x, ops: x.ops.map(({ sig, consent, ...o }) => o) })); assert.deepEqual(lean(a), lean(b)); };

test('the games move out of the chain and into an app: nothing gets lost, and history plays back across it', async () => {
  const { notesOf } = await import('../src/movein.js'), { readGames } = await import('../src/fronkonomy.js'), { dressed } = await import('../src/suite.js'), J = x => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? String(v) : v instanceof Map ? Object.fromEntries([...v].sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
  // The app counts signed checkpoints elsewhere, and a flag too many or one for a post that's gone isn't worth keeping.
  const LATER = ['candles', 'tipsy', 'dizzy', 'aim', 'saved', 'stuck', 'sharp', 'links', 'beat', 'seed', 'numb', 'teeth', 'keep', 'used', 'clip']; // what the second half of the monsters brought along
  const games = chain => { const x = {}; for (const k of ['anglers', 'tanks', 'scores', 'records', 'hats', 'seasons', 'farms', 'stores', 'yields', 'socks', 'feeders', 'graves', 'fighters', 'forum', 'tips', 'flags', 'wall', 'artists', 'stalls', 'tenders', 'wardrobe', 'worn', 'icons', 'deeds', 'bought', 'veterans', 'pet', 'fishDay', 'calendar', 'sky', 'farmDay', 'auction', 'fishPot', 'seasonPot', 'harvestPot', 'growPot', 'fishCount', 'postCount', 'stallCount', 'battle', 'oven']) x[k] = chain[k]; if (x.battle?.on) { const { field, ...b } = x.battle; x.battle = { ...b, on: b.on.map(m => m && Object.fromEntries(Object.entries(m).filter(([k]) => !LATER.includes(k)))) }; } const y = J(x); y.battle.bless ??= [0, 0]; if (y.sky) y.sky.tile ??= 0; for (const k of Object.keys(y.stores)) if (y.stores[k] === '|||') delete y.stores[k]; for (const k of Object.keys(y.fighters)) if (y.fighters[k].startsWith('0|')) delete y.fighters[k]; return y; };
  let checked = 0, across = 0;
  for (const seed of [4, 9]) await mess(100, seed, async ({ chain, copy, from, held, prints }) => {
    if (!chain.bare) { const notes = notesOf(chain), signs = new Map([...chain.deeds].map(([a, v]) => [a, Number(v.split('|')[2])]).filter(x => x[1])); assert.deepEqual(games(readGames({ appData: new Map([...notes].map(([k, v]) => [`1:${k}`, v])), signs }, 1)), games(chain), `block ${chain.height}`); checked++; }
    else { assert.equal(chain.apps.size, 1); assert.equal(chain.pet, null); const w = dressed(chain); assert.ok(w.pet && w.farms.size && w.forum.size); if (held.some(b => b.made.height === chain.appsFrom)) across++; }
    sameBlocks(H.playBack(copy, await H.pack(from, held, prints, chain.id), chain.fingerprint), held.map(b => b.made));
    const again = CP.restore(chain.genesis, CP.capture(chain, 'x')).chain; assert.equal(again.fingerprint, chain.fingerprint);
  }, { appsFrom: 56 });
  assert.equal(across, 2); assert.equal(checked, 10);
});

test('history packs: ten blocks at a time, played back exactly, whatever went wrong in them', async () => {
  let whole = 0, lean = 0, bytes = 0; const all = {};
  for (const seed of [1, 2, 3]) {
    const { chain, copy, seen } = await mess(150, seed, async ({ chain, copy, from, held, prints }) => {
      const packed = await H.pack(from, held, prints, chain.id); assert.equal(packed[0], 0, 'without signatures'); bytes += packed.length; lean++;
      const done = H.playBack(copy, packed, chain.fingerprint); sameBlocks(done, held.map(b => b.made)); assert.equal(copy.retelling, false);
      assert.equal(CP.text([...copy.balances]), CP.text([...copy.balances])); assert.equal(copy.supply, chain.supply);
    });
    assert.equal(copy.fingerprint, chain.fingerprint); for (const [k, v] of Object.entries(seen)) all[k] = (all[k] ?? 0) + v;
  }
  if (process.env.SEEN) console.log(JSON.stringify(all));
  assert.ok([...Object.keys(C.FIELDS).filter(k => !['icon', 'upload', 'call', 'play'].includes(k)), 'agree', 'notice', 'proof', 'nobody'].filter(k => !all[k]).length < 5, 'nearly everything happened');
  assert.ok(lean === 45 && bytes / 450 < 1500, `${bytes / 450} bytes a block`);
  // Across the switch, and before it: whole, with every signature.
  await mess(60, 4, async ({ chain, copy, from, held, prints }) => { const packed = await H.pack(from, held, prints, chain.id); assert.equal(packed[0], from.height >= 30 ? 0 : 1); whole += packed[0]; sameBlocks(H.playBack(copy, packed, chain.fingerprint), held.map(b => b.made)); }, { refightFrom: 25 });
  assert.equal(whole, 3);
  // And across the switch to 0.15.0.
  await mess(100, 5, async ({ chain, copy, from, held, prints }) => { sameBlocks(H.playBack(copy, await H.pack(from, held, prints, chain.id), chain.fingerprint), held.map(b => b.made)); }, { leanFrom: 43 });
});

test('history packs: a hundred blocks at a time, played from a checkpoint that lacks the waiting posts', async () => {
  let sum = 0, tens = 0, waited = 0;
  for (const seed of [11, 12]) {
    let from = null, held = [], start = null, bare = null; const prints = new Map(), next = [];
    const { chain, copy } = await mess(300, seed, async w => {
      from ??= w.from; start ??= CP.restore(w.chain.genesis, CP.capture(w.copy, 'x')).chain; held.push(...w.held); for (const [k, v] of w.prints) prints.set(k, v); tens += (await H.pack(w.from, w.held, w.prints, w.chain.id)).length;
      H.playBack(w.copy, await H.pack(w.from, w.held, w.prints, w.chain.id), w.chain.fingerprint);
      if (held.length < 100) return;
      const bytes = await H.pack(from, held, prints, w.chain.id), { chain } = w; assert.equal(bytes[0], 0); sum += bytes.length;
      sameBlocks(H.playBack(start.sketch(), bytes, chain.fingerprint), held.map(b => b.made));
      if (bare) { waited += from.waiting.length; sameBlocks(H.playBack(bare, bytes, chain.fingerprint), held.map(b => b.made)); next.push(chain.height); }
      // Through posts and back, in any order, with junk in between.
      const p = { from: from.height, count: 100, start: from.print, end: chain.fingerprint, bytes: next.length ? bytes : randomBytes(70_000 + seed) }, posts = H.toPosts(w.founder, p, chain.id), c = new H.Collector(chain.id); assert.ok(posts.every(x => Buffer.from(x, 'base64').length <= C.MAX_POST_BYTES));
      let got = null; const junk = Buffer.from(posts[5], 'base64'); junk[40] ^= 1; for (const x of [junk.toString('base64'), ...[...posts].sort(() => Math.random() - 0.5), ...posts]) { const d = c.add(x, 5); if (d) { assert.equal(got, null); got = d; } } assert.deepEqual(got.bytes, p.bytes); assert.equal(got.end, p.end);
      const k = new CP.Copies(chain.id), made = CP.pack(w.founder, chain, 'x', undefined, 3), all = [made.notice, ...made.pieces].sort(() => Math.random() - 0.5), full = all.flatMap(x => k.add(x, 9)); if (chain.height % 1000 === 0) assert.equal(full.length, 1); else assert.equal(full.length, 0);
      bare = CP.restore(chain.genesis, CP.capture(chain, 'x')).chain; assert.equal(bare.posts.length, 0);
      from = H.opening(chain); held = []; start = null;
    }, seed === 12 ? { timing: { ...C.makeGenesis({ founder: newKey().address, startRound: 1 }).timing, swift: { ...C.SWIFT, agree: 700, make: 950 } } } : {}); // the second has checkpoints that stay open for longer than ten blocks
    assert.equal(copy.fingerprint, chain.fingerprint); assert.deepEqual(next, [200, 300]);
  }
  assert.ok(waited > 5, `${waited} still waiting`); assert.ok(sum < tens * 0.95, `${sum} against ${tens}`);
});

test('nodes post the history as they go, and a newcomer rebuilds all of it', { timeout: 420000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'past' }), rpc = await sol.listen();
  const timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, early: 1, gap: 0.3, swift: { turns: [0.5, 1, 1.5], giveUp: 2.4, agree: 8, make: 12, lag: 0.3 } };
  const nodes = [], logs = [], join = (dir, genesis, set = () => {}) => { const n = new FronkNode({ dir, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 100, log: x => logs.push(x) }); set(n); nodes.push(n); n.start(); return n; };
  t.after(async () => { await Promise.all(nodes.map(n => n.stop())); sol.server.close(); });
  const until = async (what, ok, secs = 60) => { for (let i = 0; i < secs * 10; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`timed out: ${what}. ${JSON.stringify(nodes.map(n => [n.chain.height, n.past, n.problems]))} ${logs.filter(l => /Problem|history/.test(l)).slice(-6).join(' / ')}`); };
  const dirA = tmp(t), founder = new Store(dirA).wallets()[0], genesis = { ...C.makeGenesis({ founder: founder.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing }), refightFrom: 15 };
  const a = join(dirA, genesis, n => { n.past.on = true; }), b = join(tmp(t), genesis), you = a.wallets[0].address, friend = b.wallets[0].address;
  await a.act({ kind: 'transfer', from: you, to: friend, amount: '200' }); await until('friend is paid', () => b.chain.balance(friend) >= 200n * UNIT);
  await b.act({ kind: 'lock', from: friend, amount: '60' }); await a.act({ kind: 'lock', from: you, amount: '60' });
  await a.act({ kind: 'post', from: you, parent: 0, text: '@1f isn’t a number, and 12n isn’t either' });
  await until('a hundred blocks', async () => { if (a.chain.height % 5 === 2 && a.pending.length < 2) await a.act({ kind: 'transfer', from: you, to: friend, amount: '1' }).catch(() => {}); return a.chain.height >= 107; }, 260);
  await until('the first node keeps it all', () => a.past.height >= 80 && !a.past.since);
  await until('it’s posted', () => logs.some(l => /^Posted the history of blocks 1 to 100 /.test(l)));
  // Somebody new, who starts from a checkpoint and then wants everything.
  const c = join(tmp(t), genesis); await until('they join', () => c.joined && c.behind() <= 3); assert.ok(c.joined.height >= 100);
  await assert.rejects(() => c.ask('block', { height: 3 }), /Turn on the full history/);
  await c.setPast({ do: 'full' }); await until('they have it all', () => c.past.have >= 110 && !c.past.since && !c.past.trouble, 90);
  for (const h of [1, 2, 9, 10, 11, 14, 15, 16, 20, 29, 30, 99, 100]) { const [x, y] = await Promise.all([a, c].map(async n => (await n.ask('block', { height: h })).find(q => q.height === h))); assert.equal(CP.text(x), CP.text(y), `block ${h}`); assert.equal(x.fingerprint, y.fingerprint); }
  for (const b of a.chain.blocks.filter(b => b.height <= Math.min(a.past.height, c.past.height))) assert.equal((await c.ask('block', { height: b.height })).find(q => q.height === b.height).fingerprint, b.fingerprint);
  const mine = await c.pastOf(you), posted = []; for (let p = mine; ;) { posted.push(...p.rows); if (!p.more) break; p = await c.pastOf(you, p.more); }
  assert.equal(posted.find(r => r.kind === 'post').text, '@1f isn’t a number, and 12n isn’t either'); assert.equal(posted.filter(r => r.kind === 'lock').length, 1); assert.equal(new Set(posted.map(r => r.height)).size > 10, true);
  assert.ok((await c.olderBlocks(12)).map(b => b.height).join() === '11,10,9,8,7,6,5,4,3,2,1'); assert.equal((await c.blockDetail(5)).height, 5);
  // The same from a file, without Solana's copy.
  const d = join(tmp(t), genesis, n => { n.ledger.page = async () => ({ signatures: [], texts: [], times: [], next: null }); }); await until('another joins', () => d.joined && d.behind() <= 3); await d.setPast({ do: 'full' });
  await until('the file reaches far enough', () => c.past.height >= d.joined.height); await c.setPast({ do: 'save' }); assert.ok(fs.statSync(c.shared).size > 1000); fs.renameSync(c.shared, c.shared + '2'); await until('it has begun', () => d.past.have > 0); await d.setPast({ do: 'load', file: c.shared + '2' });
  await until('they have it from the file', () => d.past.have > 100 && !d.past.since, 40); assert.equal((await d.ask('block', { height: 7 })).find(q => q.height === 7).fingerprint, (await a.ask('block', { height: 7 })).find(q => q.height === 7).fingerprint); fs.rmSync(c.shared + '2');
  // Off and on again picks up where it was; Light throws it away.
  await c.stopHistorian(); const at = c.past.height; c.past.height = 0; c.startHistorian(); await until('it carries on', () => c.past.height >= at && !c.past.since); await c.setPast({ do: 'light' }); assert.ok(!fs.existsSync(path.join(c.store.dir, 'full')));
});

test('false history: a dishonest locker, strangers, junk and bombs never end up on the shelf', { timeout: 100000 }, async t => {
  const { Worker } = await import('node:worker_threads'), { Shelf } = await import('../src/shelf.js');
  const packs = []; let people, genesis;
  const { chain } = await mess(60, 9, async ({ chain, from, held, prints, who, copy }) => {
    people = who; genesis = chain.genesis; const bytes = await H.pack(from, held, prints, chain.id), p = { from: from.height, count: 10, start: from.print, end: chain.fingerprint, bytes };
    // The same ten blocks with one amount changed: it fits together perfectly, and ends somewhere else.
    const fake = copy.sketch(), lies = held.map(b => ({ ...b, round: { ...b.round, sol: b.round.sol.map((s, i) => (i ? s : String(BigInt(s) + 1n))) } })), made = [];
    fake.retelling = true; const right = new Map(prints); for (const b of lies) { const m = fake.step(b.round, b.posts); made.push({ ...b, made: m, cut: fake.last.cut }); for (const v of fake.votes) right.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } }); }
    packs.push({ ...p, opened: CP.restore(genesis, CP.capture(chain, 'x')).chain, lie: { ...p, end: fake.fingerprint, bytes: await H.pack(from, made, right, chain.id) }, bridge: { ...p, start: fake.fingerprint, from: from.height + 10 } }); H.playBack(copy, bytes, chain.fingerprint);
  });
  // mess() gives people FRONK by hand, so its chain can't start from nothing. Hand the worker its first ledger the way it would have saved it.
  const start = async (texts, { dir = tmp(t), first } = {}) => {
    const full = path.join(dir, 'full'), zero = H.printOf(new C.Chain(genesis)); fs.mkdirSync(full, { recursive: true });
    new Shelf(path.join(full, 'own-0'), chain.id).save(first.height, CP.capture(first, null, true), true); fs.writeFileSync(path.join(full, 'stretches.json'), JSON.stringify({ id: chain.id, version: 2, own: null, stretches: [{ name: 'own-0', from: 0, start: zero, end: first.height, print: first.fingerprint, ok: true, own: true }] }));
    fs.writeFileSync(path.join(dir, 'archive.jsonl'), JSON.stringify({ chain: chain.id, checkpoint: CP.capture(packs.at(-1).opened, 'x', true).toString('base64') }) + '\n'); // our own node only knows where it joined
    const w = new Worker(new URL('../src/historian.js', import.meta.url), { workerData: { dir, archive: dir, genesis, gift: null } }), seen = { trouble: [] };
    w.on('message', m => { if (m.what === 'at') seen.at = m; if (m.what === 'trouble') seen.trouble.push(m.message); if (m.what === 'want') { for (let i = 0; i < texts.length; i += 50) w.postMessage({ do: 'page', about: 'packs', texts: texts.slice(i, i + 50), times: texts.slice(i, i + 50).map((_, k) => 1e9 + i + k), last: i + 50 >= texts.length }); if (!texts.length) w.postMessage({ do: 'page', about: 'packs', texts: [], last: true }); } });
    return { w, seen, dir, tell: top => w.postMessage({ do: 'news', top, lockers: [...chain.locked.keys()], blocks: [] }), ask: more => new Promise(ok => { const n = Math.random(); w.on('message', m => m.what === 'answer' && m.n === n && ok(m)); w.postMessage({ do: 'ask', ...more, n_: n }); }) };
  };
  const good = chain.blocks, sign = (k, p) => H.toPosts(k, p, chain.id), stranger = newKey(), liar = people.find(k => chain.locked.has(k.address));
  assert.ok(liar, 'somebody dishonest has FRONK locked');
  const zlib = await import('node:zlib'), bomb = Buffer.concat([Buffer.from([0]), zlib.brotliCompressSync(Buffer.alloc(100_000_000))]), base = packs[1];
  const texts = [
    ...packs.slice(1).flatMap(p => sign(liar, p.lie)), ...packs.slice(1, -1).flatMap(p => sign(liar, p.bridge)), // a false branch, and claims that it leads back
    ...sign(liar, { ...base, bytes: bomb }), ...sign(liar, { ...base, bytes: Buffer.from('0102030405', 'hex') }), ...sign(liar, { ...base, bytes: packs[2].bytes }),
    ...sign(stranger, { ...base, bytes: Buffer.from([0, 1, 2]) }), '', 'RkhGSA==', 'RlA=', ...Array.from({ length: 40 }, (_, i) => Buffer.concat([Buffer.from('FP'), Buffer.alloc(16, i), Buffer.alloc(60, 7)]).toString('base64')),
    ...packs.slice(1).flatMap(p => sign(liar, p)), // and, somewhere behind all that, the truth
  ];
  assert.ok(texts.every(x => Buffer.from(x, 'base64').length <= C.MAX_POST_BYTES));
  const { opened } = packs[0]; // the ledger after ten blocks is where they start
  const a = await start(texts, { first: opened });
  a.tell(80); for (let i = 0; i < 600 && a.seen.at?.have !== 60; i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(a.seen.at.have, 60, JSON.stringify(a.seen)); assert.equal(a.seen.at.since, 0); assert.deepEqual(a.seen.trouble, []);
  for (const h of [11, 25, 40, 60]) { const { value } = await a.ask({ about: 'block', height: h }), b = value.find(x => x.height === h), real = good.find(x => x.height === h); assert.equal(b.fingerprint, real.fingerprint); }
  a.w.postMessage({ do: 'stop' }); await new Promise(r => a.w.once('exit', r));
  // Only lies: it waits, and nothing of theirs counts.
  const b = await start(packs.slice(1).flatMap(p => sign(liar, p.lie)), { first: opened }); b.tell(80); for (let i = 0; i < 100 && !b.seen.at?.waiting; i++) await new Promise(r => setTimeout(r, 100)); assert.equal(b.seen.at.have, 10); assert.equal(b.seen.at.waiting, true); await b.w.terminate();
  // A power cut at any moment: whatever was half written goes, and it carries on.
  const full = path.join(a.dir, 'full', fs.readdirSync(path.join(a.dir, 'full')).find(n => n.startsWith('part-'))); for (const f of fs.readdirSync(full)) if (/\.bin$/.test(f)) fs.appendFileSync(path.join(full, f), 'half a rec'); fs.writeFileSync(path.join(full, 'state-61.br'), 'x'); fs.writeFileSync(path.join(full, 'about.json.new'), '{');
  const again = new Shelf(full, chain.id); assert.equal(again.about.height, 60); assert.equal(again.around(33).find(x => x.height === 33).fingerprint, good.find(x => x.height === 33).fingerprint); assert.ok(!fs.existsSync(path.join(full, 'state-61.br')));
});

/** A few thousand blocks where nothing was given by hand, with the posts a node would have made about them. */
async function honest(blocks) {
  const founder = newKey(), miners = Array.from({ length: 6 }, newKey), genesis = { ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), refightFrom: 1 }, chain = new C.Chain(genesis);
  let time = 1_800_000_000, from = H.opening(chain), held = [], signed = []; const prints = new Map(), copies = [], packs = [], all = [], states = new Map(), log = [], odd = new Map();
  while (chain.height < blocks) {
    const h = chain.height + 1, r = round(Number(chain.nextRound), miners.map((k, i) => [k, 1 + ((h * 7 + i) % 9)]), { time: time + 79, rng: String(h * 7919 + 3), winningSquare: h % 25, minted: '120000000000000' }), posts = signed.map(p => ({ ...p, time: time + 20 })), k = miners[h % 6]; signed = [];
    const ops = []; if (chain.balance(k.address) + chain.waitingSum(k.address) > 30n * UNIT) ops.push(C.makeOp(k, h < 1200 && !chain.locked.has(k.address) ? { kind: 'lock', amount: 20n * UNIT, nonce: chain.nonces.get(k.address) ?? 0 } : { kind: 'transfer', to: miners[(h + 1) % 6].address, amount: BigInt(h), nonce: chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE));
    const d = chain.duties(r), maker = [...miners, founder].find(x => x.address === (d.runner ?? d.standIns[0])) ?? founder; for (const b of C.makeSwiftBlocks(maker, r.id, ops, new Set(), chain.id, true)) posts.push({ ...C.decodePost(C.encodePost(b)), time: r.time + 2 });
    const made = chain.step(r, posts); time = r.time; held.push({ round: r, posts, made, cut: chain.last.cut }); all.push(made); log.push({ chain: chain.id, round: r, posts, fingerprint: chain.fingerprint }); if (chain.height < 400) odd.set(chain.height, CP.capture(chain, 'x', true).toString('base64'));
    for (const v of chain.votes) prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } });
    if (chain.height % 10 === 0) { const v = chain.votes.find(x => x.height === chain.height); signed = (v?.weights ?? []).map(([a]) => C.makeAgree(miners.find(k => k.address === a) ?? founder, { height: chain.height, fingerprint: chain.fingerprint }, chain.id)); }
    if (chain.height % 100) continue;
    packs.push({ from: from.height, count: 100, start: from.print, end: chain.fingerprint, bytes: await H.pack(from, held, prints, chain.id) }); held = []; from = H.opening(chain);
    if (chain.height % 1000 === 0) { copies.push({ height: chain.height, chain: chain.sketch() }); }
    states.set(chain.height, chain.sketch());
  }
  return { chain, founder, miners, genesis, copies, packs, all, states, log, odd };
}
test('the history is filled in from the newest to the oldest, in several places at once, and false starting points lead nowhere', { timeout: 400000 }, async t => {
  const { Worker } = await import('node:worker_threads'), w = await honest(2340), { chain, genesis, founder, miners, packs, copies, all, states } = w, locker = miners.find(k => chain.locked.has(k.address)); assert.ok(locker, 'somebody has FRONK locked'); assert.ok(all.filter(b => b.ops.length).length > 500);
  const post = (k, c) => { const { pieces, notice } = CP.pack(k, c, 'x', undefined, 3); return [...pieces, notice]; }, start = async ({ dir = tmp(t), starts = [], texts = [], cores = 4, limit = Infinity } = {}) => {
    if (!fs.existsSync(path.join(dir, 'archive.jsonl'))) fs.writeFileSync(path.join(dir, 'archive.jsonl'), JSON.stringify({ chain: chain.id, checkpoint: CP.capture(states.get(2300), 'x', true).toString('base64') }) + '\n');
    const x = new Worker(new URL('../src/historian.js', import.meta.url), { workerData: { dir, archive: dir, genesis, gift: null, cores } }).setMaxListeners(99); t.after(() => x.terminate()); const seen = { trouble: [], order: [], most: 0 };
    x.on('message', m => { if (m.what === 'at') { seen.at = m; seen.most = Math.max(seen.most, m.checkers); if (m.have && seen.order.at(-1) !== m.since) seen.order.push(m.since); } if (m.what === 'trouble') seen.trouble.push(m.message); if (m.what === 'want') { const page = (about, l, last) => { for (let i = 0; i < l.length; i += 500) x.postMessage({ do: 'page', about, texts: l.slice(i, i + 500), times: l.slice(i, i + 500).map((_, k) => 2e9 - i - k), last: last && i + 500 >= l.length }); if (!l.length) x.postMessage({ do: 'page', about, texts: [], last }); }; page('starts', starts.slice(0, limit), false); page('packs', texts.slice(0, limit), true); } });
    x.postMessage({ do: 'news', top: 2345, lockers: [...chain.locked.keys()], blocks: [] });
    const until = async (what, ok) => { for (let i = 0; i < 500 && !ok(); i++) await new Promise(r => setTimeout(r, 100)); assert.ok(ok(), `${what}: ${JSON.stringify(seen)}`); };
    return { x, seen, dir, until, ask: more => new Promise(ok => { const n = Math.random(); x.on('message', m => m.what === 'answer' && m.n === n && ok(m)); x.postMessage({ do: 'ask', ...more, n_: n }); }) };
  };
  const right = async a => { for (const h of [1, 2, 99, 100, 101, 999, 1000, 1001, 1500, 1999, 2000, 2001, 2299, 2300]) { const { value } = await a.ask({ about: 'block', height: h }); assert.equal(CP.text(value.find(b => b.height === h)), CP.text({ ...all[h - 1], ops: all[h - 1].ops.map(({ sig, consent, ...o }) => o) }), `block ${h}`); } };
  // Newest first, as a server would list them.
  const truth = packs.slice(0, 23).reverse().flatMap(p => H.toPosts(locker, p, chain.id).reverse()), honestStarts = [...copies].reverse().flatMap(c => post(locker, c.chain).reverse());
  const a = await start({ starts: honestStarts, texts: truth }); await a.until('all of it', () => a.seen.at?.have === 2300 && a.seen.at.since === 0); assert.deepEqual(a.seen.trouble, []); await right(a);
  assert.ok(a.seen.most === 2, `${a.seen.most} at once`); assert.ok(a.seen.order.every((x, i, l) => !i || x <= l[i - 1]), `newest first: ${a.seen.order}`);
  const { value: rows } = await a.ask({ about: 'past', address: miners[1].address, n: 5000 }); const mine = all.filter(b => b.height <= 2300).flatMap(b => b.ops).filter(o => o.from === miners[1].address || o.to === miners[1].address); assert.equal(rows.rows.filter(r => r.op).length, mine.length); assert.equal(rows.more, null);
  const pages = []; for (let before; ;) { const { value: p } = await a.ask({ about: 'past', address: miners[1].address, n: 40, before }); pages.push(...p.rows); if (!p.more) break; before = p.more; } assert.equal(pages.length, rows.rows.length, 'the same, page by page');
  assert.deepEqual((await a.ask({ about: 'back', height: 2050, n: 120 })).value.map(b => b.height), Array.from({ length: 120 }, (_, i) => 2050 - i));
  // The blocks that ended a day, all at once and one by one, the same as from looking at every block.
  const ends = all.slice(0, 2300).filter((b, i) => i && Math.floor(b.time / 86400) !== Math.floor(all[i - 1].time / 86400)).map(b => b.height).reverse(), closing = []; assert.ok(ends.length >= 2);
  assert.deepEqual((await a.ask({ about: 'closes', before: 1e9, n: 30 })).value.rows.map(r => r.height).filter(h => h > 1), ends);
  for (let before = 1e9; ;) { const { value: p } = await a.ask({ about: 'closes', before, n: 1 }); closing.push(...p.rows); if (!p.more) break; before = p.rows[0].height; } assert.deepEqual(closing.map(r => r.height).filter(h => h > 1), ends); assert.deepEqual(closing[0].ev, all[ends[0] - 1].events ?? []);
  assert.ok(!fs.readdirSync(path.join(a.dir, 'full')).some(f => /^start-|found/.test(f)), 'what’s no longer needed is gone');
  const file = path.join(a.dir, 'x.fronk'), saved = await a.ask({ about: 'save', file }); assert.equal(saved.error, null); assert.equal(saved.value.since, 0); await a.x.terminate();
  // One core, from that file alone, and switched off halfway.
  const b = await start({ cores: 1 }); b.x.postMessage({ do: 'gift', file }); await b.until('it has begun', () => b.seen.at?.working > 300); await b.x.terminate();
  const c = await start({ cores: 8, dir: b.dir, starts: honestStarts, texts: truth }); await c.until('and it’s finished the next time', () => c.seen.at?.have === 2300 && c.seen.at.since === 0); await right(c); await c.x.terminate();
  // A ledger where somebody gave themselves a fortune, complete with its own correct fingerprint, and packs that claim to lead on from there.
  const rich = states.get(1000).sketch(); rich.votes = rich.votes.filter(v => v.height !== 1000); rich.pot = rich.sealedPot; rich.stake = rich.sealedStake; rich.balances.set(locker.address, rich.balance(locker.address) + 1000n * UNIT); rich.supply += 1000n * UNIT; rich.fingerprint = rich.seal(); rich.openVote();
  const lies = post(locker, rich), bridge = H.toPosts(locker, { ...packs[10], start: rich.fingerprint }, chain.id); assert.equal(CP.restore(genesis, CP.capture(rich, 'x')).chain.fingerprint, rich.fingerprint, 'it looks perfectly fine');
  const poor = post(newKey(), states.get(1000)).map(x => { const b = Buffer.from(x, 'base64'); b[90] ^= 1; return b.toString('base64'); });
  const d = await start({ starts: [...lies, ...poor, ...honestStarts], texts: [...bridge, ...truth] }); await d.until('the truth wins', () => d.seen.at?.have === 2300 && d.seen.at.since === 0); await right(d); await d.x.terminate();
  // With nothing but the false one, it goes all the way back to the start instead.
  const e = await start({ starts: [...lies], texts: [...bridge, ...truth] }); await e.until('without it', () => e.seen.at?.have === 2300 && e.seen.at.since === 0); await right(e); await e.x.terminate();
  // Something was never posted: it has what follows, and says so.
  const f = await start({ starts: honestStarts, texts: truth.filter(x => !H.toPosts(locker, packs[4], chain.id).includes(x)) }); await f.until('up to the hole', () => f.seen.at?.since === 1000 && f.seen.at.waiting); assert.equal(f.seen.at.have, 1300); assert.equal((await f.ask({ about: 'block', height: 700 })).value, null); await f.x.terminate();
});

test('a node’s own older blocks count too, set aside or not, and it may have joined at any height', { timeout: 60000 }, async t => {
  const { Worker } = await import('node:worker_threads'), zlib = await import('node:zlib'), { chain, genesis, packs, all, log, odd, miners } = await honest(400), dir = tmp(t), text = l => l.map(x => CP.text(x).replace(/"(\d+)n"/g, '"$1"')).join('\n') + '\n';
  const first = path.join(dir, 'old-history-before-block-281'), second = path.join(dir, 'old-history-before-block-291'); fs.mkdirSync(path.join(first, 'history'), { recursive: true }); fs.mkdirSync(path.join(second, 'history'), { recursive: true });
  fs.writeFileSync(path.join(first, 'history', '000001.br'), zlib.brotliCompressSync(text(log.slice(0, 277)))); fs.writeFileSync(path.join(first, 'archive.jsonl'), ''); fs.writeFileSync(path.join(second, 'history', '000001.br'), zlib.brotliCompressSync(JSON.stringify({ chain: chain.id, checkpoint: odd.get(281) }))); fs.writeFileSync(path.join(second, 'archive.jsonl'), '');
  fs.writeFileSync(path.join(dir, 'archive.jsonl'), JSON.stringify({ chain: chain.id, checkpoint: odd.get(291) }) + '\n' + text(log.slice(291)));
  const w = new Worker(new URL('../src/historian.js', import.meta.url), { workerData: { dir, archive: dir, genesis, gift: null, cores: 4 } }), seen = { trouble: [] }; t.after(() => w.terminate()); w.on('message', m => { if (m.what === 'at') seen.at = m; if (m.what === 'trouble') seen.trouble.push(m.message); if (m.what === 'want') w.postMessage({ do: 'page', about: 'packs', texts: H.toPosts(miners[0], packs[2], chain.id), last: true }); });
  w.postMessage({ do: 'news', top: 395, lockers: [], blocks: [] }); for (let i = 0; i < 300 && !(seen.at?.have === 380 && seen.at.since === 0); i++) await new Promise(r => setTimeout(r, 100)); assert.equal(seen.at.have, 380, JSON.stringify(seen)); assert.equal(seen.at.since, 0); assert.deepEqual(seen.trouble, []);
  for (const h of [1, 150, 277, 281, 291, 300, 301, 380]) { const n = Math.random(), value = await new Promise(ok => { w.on('message', m => m.n === n && ok(m.value)); w.postMessage({ do: 'ask', about: 'block', height: h, n_: n }); }); assert.equal(value.find(b => b.height === h).fingerprint, all[h - 1].fingerprint, `block ${h}`); }
});

test('a node that keeps only the newest blocks can open an old one', { timeout: 120000 }, async t => {
  const { chain, genesis, miners, packs, copies, all } = await honest(2340), locker = miners.find(k => chain.locked.has(k.address)), mail = new Map(); let pages = 0;
  const say = (place, texts, time) => { const l = mail.get(place) ?? mail.set(place, []).get(place); for (const text of texts) l.push({ text, time }); }, when = h => all[h - 1].time;
  for (const p of packs) { say(H.historyAddress(chain.id), H.toPosts(locker, p, chain.id), when(p.from + p.count) + 300); if (p.from === 1500) say(H.historyAddress(chain.id), H.toPosts(newKey(), { ...p, bytes: Buffer.from('rubbish') }, chain.id), when(1600) + 200); }
  for (const c of copies) { const { pieces, notice } = CP.pack(locker, c.chain, 'x', undefined, 3); say(CP.levelAddress(chain.id, 1000), [...pieces, notice], when(c.height) + 200); }
  const node = new FronkNode({ dir: tmp(t), genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = chain; node.past = { on: false };
  node.ledger = { signatureAt: async time => `at ${time}`, page: async (address, before) => { pages++; const l = [...mail.get(address) ?? []].reverse(), i = before?.startsWith('at ') ? l.findIndex(x => x.time < Number(before.slice(3))) : before ? Number(before) : 0, got = i < 0 ? [] : l.slice(i, i + 1000); return { signatures: got.map(() => ''), times: got.map(x => x.time), texts: got.map(x => x.text), next: got.length === 1000 ? String(i + 1000) : null }; } };
  for (const h of [1550, 1, 1001, 2000, 850]) { const b = await node.blockDetail(h), real = all[h - 1]; assert.equal(b.loose, true); assert.equal(b.fingerprint, real.fingerprint); assert.equal(b.ops.length, real.ops.length); assert.equal(b.time, real.time); }
  const was = pages; assert.equal((await node.blockDetail(1502)).fingerprint, all[1501].fingerprint); assert.equal(pages, was, 'the blocks around it are there already'); assert.ok(pages < 40, `${pages} pages`);
  assert.equal((await node.blockDetail(2330)).loose, undefined);
  mail.set(H.historyAddress(chain.id), mail.get(H.historyAddress(chain.id)).filter(x => x.time < when(1100) || x.time > when(1330))); node.lookups.clear(); await assert.rejects(() => node.blockDetail(1210), /couldn’t be fetched/);
  const at = async time => { const { Ledger } = await import('../src/ledger.js'), l = Object.create(Ledger.prototype); let n = 0; l.call = async (what, [slot]) => { n++; return what === 'getSlot' ? 9_000_000 : what === 'getBlockTime' ? Math.round(1e9 + slot * 0.24 + Math.sin(slot / 1e6) * 5000) : what === 'getBlocksWithLimit' ? [slot + 1] : { signatures: [String(slot)] }; }; const s = Number(await l.signatureAt(time)); assert.ok(Math.abs(1e9 + s * 0.24 + Math.sin(s / 1e6) * 5000 - time) < 100, `${n} calls`); assert.ok(n < 20); };
  for (const time of [1e9 + 2_100_000, 1e9 + 1_000_000, 1e9 + 90_000]) await at(time);
});

test('a node far behind still watches live rounds closely, and says so if it keeps missing them', async t => {
  const w = world(1, 1), node = new FronkNode({ dir: tmp(t), genesis: w.chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = w.chain;
  let id = BigInt(w.chain.nextRound) + 9n, slot = 0n, photo = false, clock = 1e6; node.clock = () => clock;
  node.ore = { board: async () => ({ roundId: id, slot, endSlot: 300n }), snapshot: async () => { if (!photo) throw new Error('too slow'); return []; }, peek: async () => null, held: 0 };
  const pass = async () => { slot = 200n; await node.watchOre(); clock += 20; slot = 310n; await node.watchOre(); clock += 5; assert.ok(node.behind() > 5); id++; slot = 0n; };
  for (let i = 0; i < 4; i++) await pass(); await node.watchOre(); slot = 310n; node.board.slot = 310n; assert.ok(node.pace(true) < node.poll, 'it looks often during the break'); assert.equal(node.pace(false), node.poll);
  assert.match(node.status().message, /misses new rounds as they end/); photo = true; for (let i = 0; i < 4; i++) await pass(); await node.watchOre(); assert.doesNotMatch(node.status().message, /misses new rounds/);
});

/** A chain whose checkpoints are posted as nodes post them, on every level. `crew(height)` says who has FRONK locked. */
function longChain(blocks, crew, { founderUntil = Infinity, refightFrom = 1 } = {}) {
  const founder = newKey(), miners = Array.from({ length: 5 }, newKey), genesis = { ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), refightFrom }, chain = new C.Chain(genesis), keys = new Map();
  const anchors = new Map(), mail = new Map(), say = (places, text, time) => { for (const p of places) (mail.get(p) ?? mail.set(p, []).get(p)).push({ signature: `${p.slice(0, 4)}${mail.get(p)?.length}`, text, time }); };
  let time = 1_800_000_000, due = null, found = { newest: null, full: null }; const biggest = [];
  while (chain.height < blocks) {
    const h = chain.height + 1;
    if (h % 10 === 1) { const now = crew(h); for (const k of now) keys.set(k.address, k); for (const a of [...chain.locked.keys()]) if (!now.some(k => k.address === a)) { chain.supply -= chain.locked.get(a); chain.locked.delete(a); } for (const k of now) if (!chain.locked.has(k.address)) { chain.locked.set(k.address, 20n * UNIT); chain.supply += 20n * UNIT; } }
    const r = round(Number(chain.nextRound), miners.map((k, i) => [k, 1 + ((h * 7 + i) % 9)]), { time: time + 79, rng: String(h * 7919 + 3), winningSquare: h % 25 }), posts = [];
    if (due) { for (const p of due) posts.push({ ...p, time: time + 20 }); due = null; }
    chain.step(r, posts); time = r.time;
    if (chain.height % 10) continue;
    anchors.set(chain.height, { height: chain.height, time, weights: new Map(chain.history.at(-1)), retired: chain.retired });
    const v = chain.votes.find(x => x.height === chain.height), places = CP.placesOf(chain.id, chain), signers = v ? v.weights.map(([a]) => keys.get(a)) : [];
    if (h <= founderUntil && !chain.retired && !signers.includes(founder)) signers.push(founder);
    due = signers.map(k => C.makeAgree(k, { height: chain.height, fingerprint: chain.fingerprint }, chain.id));
    for (const p of due) { const text = C.encodePost(p); say(places, text, time + 20); biggest.push([places.length + 1, text]); }
    const by = signers[0], base = CP.baseFor(chain, found), made = CP.pack(by, chain, null, base, places.length), hash = made.next.hash;
    for (const t of made.pieces) { say(places, t, time + 60); biggest.push([places.length, t]); } say(places, made.notice, time + 70); biggest.push([places.length + 1, made.notice]);
    const step = { chain: chain.sketch(), hash, height: chain.height, fullAt: base ? base.fullAt : chain.height }; found = { newest: step, full: base ? found.full : step };
  }
  /** A node that knows nothing but the genesis file, and a count of what it reads. */
  const newcomer = (anchor = 20) => { const n = Object.assign(Object.create(FronkNode.prototype), { anchor_: anchors.get(anchor) ?? null, chain: new C.Chain(genesis), genesis, latest: BigInt(genesis.startRound) + BigInt(chain.height), read: 0, watch() {} }); const all = a => mail.get(a) ?? [];
    n.ledger = { time: async () => time + 300, back: async (a, since = 0) => { const l = all(a).filter(m => m.time >= since); n.read += l.length; return l; }, read: async (_, a, max) => { const l = all(a).slice(-max); n.read += l.length; return l; } }; return n; };
  return { chain, genesis, founder, mail, say, newcomer, biggest, keys, time: () => time };
}
test('levels: a newcomer finds the newest checkpoint without reading everything, whoever came and went', { timeout: 120000 }, async () => {
  const crewA = Array.from({ length: 6 }, newKey), crewB = Array.from({ length: 6 }, newKey);
  // Everybody is replaced, one at a time over two hundred blocks, right between two thousandths. The founder has long stopped signing.
  const w = longChain(2370, h => crewA.map((k, i) => (h > 1300 + i * 30 ? crewB[i] : k)), { founderUntil: 1000 });
  const n = w.newcomer(), found = await n.findCheckpoint(), total = w.mail.get(CP.checkpointAddress(w.chain.id)).length;
  assert.equal(found.newest.chain.height, 2370); assert.equal(found.newest.chain.fingerprint, w.chain.fingerprint); assert.equal(found.newest.why, 'lockers');
  assert.ok(n.read < total * 0.6, `read ${n.read} of ${total}`);
  // With a starting point from a recent release it goes straight there: one full copy, one hundredth and a few small ones.
  const quick = w.newcomer(1800), at = await quick.findCheckpoint(); assert.equal(at.newest.chain.fingerprint, w.chain.fingerprint); assert.ok(quick.read < n.read / 1.5, `read ${quick.read} instead of ${n.read}`);
  // A second look only reads what's new. A node that was away for a while needs no more than a day's worth.
  n.read = 0; assert.equal((await n.findCheckpoint()).newest.chain.height, 2370); assert.ok(n.read < 60, `read ${n.read} again`);
  const back = w.newcomer(); back.chain = CP.restore(w.genesis, CP.capture(n.trail[0].chain, null)).chain; assert.ok(back.chain.height < 2370); assert.equal((await back.findCheckpoint()).newest.chain.height, 2370);
  // For filling in the last blocks: every checkpoint after 2,170, and the one before.
  const steps = (await w.newcomer().findCheckpoint(2175, null)).steps.map(s => s.chain.height); assert.deepEqual(steps, Array.from({ length: 21 }, (_, i) => 2170 + i * 10));
  // Everything fits in a Solana transaction, with all its addresses.
  const { buildPost } = await import('../src/ledger.js'); for (const [places, text] of w.biggest) { const b = buildPost({ payer: w.founder, inbox: Array.from({ length: places }, (_, i) => CP.levelAddress('x', i)), text, blockhash: w.founder.address }).bytes.length; assert.ok(b <= 1232, `${b} bytes with ${places} addresses`); }
});
test('a version with a fourth number counts as the one it belongs to', async () => {
  const { compare } = await import('../src/update.js'); assert.equal(compare('0.14.0', '0.14.0.1'), 0); assert.ok(compare('0.14.1', '0.14.0.1') > 0); assert.ok(compare('0.15.0', '0.14.0.1') > 0); assert.ok(compare('0.13.0', '0.14.0.1') < 0); assert.ok(compare('0.14.0', '0.13.0') > 0);
});
test('levels: a new release’s starting point works when the last full copy is far behind it, before and after the switch', { timeout: 120000 }, async () => {
  const old = Array.from({ length: 6 }, newKey), now = Array.from({ length: 6 }, newKey), crew = h => old.map((k, i) => (h > 300 + i * 20 ? now[i] : k));
  for (const [blocks, anchor] of [[1000, 990], [1000, 800], [1300, 990], [1310, 990], [1370, 990], [1420, 990]]) {
    const w = longChain(blocks, crew, { refightFrom: 1300 }), { newest } = await w.newcomer(anchor).findCheckpoint(); assert.equal(newest?.chain.fingerprint, w.chain.fingerprint, `${blocks} from ${anchor}`);
  }
  // A starting point nobody signs for any more: then it's the founder's trail again.
  const w = longChain(300, () => old), n = w.newcomer(290); n.anchor_ = { ...n.anchor_, weights: new Map(now.map(k => [k.address, 20n * UNIT])) }; if (!w.chain.retired) assert.equal((await n.findCheckpoint()).newest?.chain.fingerprint, w.chain.fingerprint);
});
test('levels: whoever used to matter can’t lead a newcomer astray', { timeout: 120000 }, async () => {
  const crew = Array.from({ length: 11 }, newKey), w = longChain(1250, () => crew); assert.ok(w.chain.retired, 'the founder has no special role any more');
  // The old founder makes up a ledger with a million FRONK for themselves, at every height that might do, and posts it everywhere.
  for (const height of [5, 90, 100, 110, 990, 1000, 1010, 1240, 1260, 2000, 10_000]) {
    const bad = new C.Chain(w.genesis); Object.assign(bad, { height, retired: false, last: { ...w.chain.last, id: String(99 + height), time: w.time() + 80 } }); bad.balances.set(w.founder.address, 1_000_000n * UNIT); bad.supply = 1_000_000n * UNIT; bad.nonces.set(w.founder.address, 0); const mine = [[w.founder.address, 100n * UNIT]]; bad.locked = new Map(mine); bad.supply += 100n * UNIT; bad.history = Array(5).fill(mine); bad.crews = Array(5).fill([]); bad.fingerprint = bad.seal();
    if (height % 10 === 0) bad.openVote(); const places = [CP.checkpointAddress(w.chain.id), ...CP.LEVELS.map(l => CP.levelAddress(w.chain.id, l))], made = CP.pack(w.founder, bad, null, undefined, 4); for (const t of [...made.pieces, made.notice, C.encodePost(C.makeAgree(w.founder, { height, fingerprint: bad.fingerprint }, w.chain.id))]) w.say(places, t, w.time() + 90);
  }
  // With a starting point from after the founder's time, from before it, and with none at all (which costs reading everything).
  for (const anchor of [1200, 200, 10, 0]) { const n = w.newcomer(anchor), { newest } = await n.findCheckpoint(); assert.equal(newest.chain.fingerprint, w.chain.fingerprint, `anchor ${anchor}`); }
});

// ---------------------------------------------------------------- what outside testers of nodes and wallets look for
const wholeState = c => CP.text(Object.fromEntries(Object.entries(c).filter(([k]) => !['posts', 'happened', 'genesis', 'keysFor'].includes(k)).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));
test('an action that is refused leaves no trace, whatever is wrong with it, and trying one on a copy never touches the original', () => {
  const w = market(60), { chain, who } = w; let n = 1; const rnd = k => ((n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8) % k, pick = l => l[rnd(l.length)];
  w.put(who[0], s => { s.golden[2] = 3; s.crops.fill(5); s.fish.set(0, 4); }); F.keepTank(chain, who[0].address, [{ id: 1, species: 3, weight: 9000, block: 1, by: who[0].address }]); w.go(w.op(who[0], 'sell', 0n, { what: 1, item: 2, price: 1_000_000 })); w.go(w.op(who[1], 'bid', 2n * UNIT, { auction: chain.auction.no }));
  const num = [0, 1, 2, 3, 5, 7, 20, 24, 25, 255, 65535, 4294967295, chain.auction.no, chain.stallCount, chain.pet?.n ?? 1], amounts = [0n, 1n, 10_000n, 250_000n, UNIT, 5n * UNIT, 1_050_000n, 15n * UNIT, 10n ** 15n, C.MAX_SUPPLY, C.MAX_SUPPLY + 1n], kinds = Object.keys(C.FIELDS).concat('transfer', 'lock', 'unlock', 'name', 'link', 'unlink'); let refused = 0, took = 0;
  const before = wholeState(chain);
  for (let i = 0; i < 6000; i++) {
    const k = pick(who), kind = pick(kinds), op = { kind, from: k.address, to: pick([...who.map(x => x.address), C.inboxAddress(chain.id)]), nonce: chain.nonces.get(k.address) ?? 0, amount: pick(amounts), name: pick(['', 'ab', 'Fronk', 'x'.repeat(21), 'Zed9']), text: pick(['', 'hi', 'x'.repeat(600)]), mask: W.toMask(Array.from({ length: rnd(5) }, () => rnd(128))), pixels: Array.from({ length: rnd(4) }, () => [rnd(12_000), rnd(20)]), on: !!rnd(2), wide: !!rnd(2), consent: 'x', sig: 'x' };
    for (const f of new Set(Object.values(C.FIELDS).flat())) if (!(f in op)) op[f] = pick(num);
    const trial = chain.sketch(), was = i % 40 ? null : wholeState(trial);
    try { trial.apply(op, false); took++; } catch (e) { refused++; assert.ok(!(e instanceof TypeError) && !(e instanceof RangeError), `${kind}: ${e.stack}`); if (was) assert.equal(wholeState(trial), was, `${kind} left something behind: ${e.message}`); else { const again = wholeState(trial); if (again !== before) assert.fail(`${kind} left something behind: ${e.message}`); } }
    assert.equal([...trial.balances.values()].some(v => v < 0n), false, kind);
  }
  assert.equal(wholeState(chain), before, 'the original never changed'); assert.ok(refused > 3000 && took > 100, `${refused} refused, ${took} allowed`);
});
test('odd signatures: none of the 196 known trick pairs passes, nor a real one that was bent', () => {
  // Every pair of low-order points, the way they're used to split networks (from ZIP 215's test set). They "sign" anything for some libraries.
  const points = ['0100000000000000000000000000000000000000000000000000000000000000', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', '0000000000000000000000000000000000000000000000000000000000000080', '0000000000000000000000000000000000000000000000000000000000000000', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', '0100000000000000000000000000000000000000000000000000000000000080', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'];
  for (const p of points) assert.ok(isWeak(b58encode(Buffer.from(p, 'hex'))), p);
  const w = market(1), { chain } = w; let passed = 0;
  for (const a of points) for (const r of points) { const from = b58encode(Buffer.from(a, 'hex')), op = { kind: 'transfer', from, to: w.who[0].address, amount: 1n, nonce: 0, sig: b58encode(Buffer.from(r + '00'.repeat(32), 'hex')) }, t = chain.sketch(); t.balances.set(from, UNIT); try { t.apply(op); passed++; } catch { /* as it should */ } }
  assert.equal(passed, 0);
  const k = newKey(), sig = b58decode(sign(k.seed, 'hello')), L = 2n ** 252n + 27742317777372353535851937790883648493n, le = b => BigInt('0x' + Buffer.from(b).reverse().toString('hex')), bent = Buffer.from(sig); Buffer.from((le(sig.subarray(32)) + L).toString(16).padStart(64, '0'), 'hex').reverse().copy(bent, 32);
  assert.ok(verify(k.address, 'hello', b58encode(sig))); assert.ok(!verify(k.address, 'hello', b58encode(bent)), 'the same signature in another shape'); for (const bad of [sig.subarray(0, 63), Buffer.concat([sig, Buffer.alloc(1)]), Buffer.alloc(64), Buffer.alloc(0)]) assert.ok(!verify(k.address, 'hello', b58encode(bad)));
});
test('bent posts: no byte that’s changed, cut or added makes a node stumble, and there is one way to write each post', () => {
  const w = market(60), { chain, who: [a, b] } = w, ops = [w.op(a, 'farm', 0n, { crop: 255, mask: W.toMask([]) }), w.op(a, 'cook', 0n, { pet: 1, fish: 255, trophy: 0, first: 1, second: 2, third: 3 }), w.op(a, 'bid', UNIT, { auction: 1 }), w.op(a, 'transfer', 5n, { to: b.address }), w.op(a, 'name', UNIT, { name: 'Zed9' }), w.op(a, 'post', UNIT, { text: 'İ 日本 🐕', parent: 0 }), w.op(a, 'paint', 50_000n, { pixels: [[5, 3]] }), w.op(a, 'sell', 0n, { what: 1, item: 2, price: 10_000 })];
  const good = [...ops.map(op => C.encodePost({ type: 'mail', op })), ...C.makeSwiftBlocks(a, '101', ops, new Set(), chain.id, true).map(C.encodePost), C.encodePost(C.makeAgree(a, { height: 10, fingerprint: 'ab'.repeat(32) }, chain.id))].map(t => Buffer.from(t, 'base64')); let n = 7, same = 0, read = 0; const rnd = k => (n = (n * 1103515245 + 12345) % 2147483648) % k, t0 = Date.now();
  for (let i = 0; i < 60_000; i++) {
    let x = Buffer.from(good[rnd(good.length)]); for (let j = 1 + rnd(3); j--;) { const at = rnd(x.length || 1), how = rnd(4); if (how === 0) x[at] = rnd(256); else if (how === 1) x[at] ^= 1 << rnd(8); else if (how === 2) x = x.subarray(0, at); else x = Buffer.concat([x.subarray(0, at), Buffer.alloc(rnd(9), rnd(256)), x.subarray(at)]); }
    const text = x.toString('base64'); let p; try { p = C.decodePost(text); } catch (e) { assert.fail(`${e.stack}\n${x.toString('hex')}`); }
    if (!p) continue; read++;
    if (p.type === 'mail') { let back; try { back = C.encodePost(p); } catch { continue; } if (back !== text) { same++; const t = chain.sketch(); let ok = true; try { t.apply(p.op); } catch { ok = false; } assert.ok(!ok, `another way to write a valid ${p.op.kind}`); } }
  }
  assert.ok(read > 2000, `${read} could still be read`); assert.ok(Date.now() - t0 < 60_000);
});
test('the rules use no clock, no chance, no language and no network, so every computer gets the same', () => {
  for (const f of ['chain', 'farm', 'battle', 'battle1', 'fishing', 'fishing1', 'monsters', 'play', 'names']) {
    const code = fs.readFileSync(new URL(`../src/${f}.js`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    for (const bad of [/Date\s*[.(]/, /Math\.(random|pow|exp|log|sin|cos|tan|sqrt|cbrt|hypot|atan)/, /random(Bytes|Int|UUID)/, /localeCompare|toLocale|Intl\./, /performance\.|process\./, /fetch\(|node:(net|http|fs|os)/]) assert.doesNotMatch(code, bad, f);
  }
});
test('the same made-up chain ends the same in another time zone and language', async () => {
  const { execFileSync } = await import('node:child_process'), run = env => execFileSync(process.execPath, [fileURLToPath(new URL('./same.mjs', import.meta.url)), '4', '120'], { env: { ...process.env, ...env } }).toString().split(' ')[1];
  assert.equal(run({ TZ: 'Asia/Kathmandu', LANG: 'tr_TR.UTF-8', LC_ALL: 'tr_TR.UTF-8' }), run({ TZ: 'America/New_York', LANG: 'C', LC_ALL: 'C' }));
});
test('the wallet’s page server: strangers get nothing at any address, nonsense gets an answer, and only our own scripts run', { timeout: 60000 }, async t => {
  const http = await import('node:http'), n = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 'test', postNetwork: 'test' }), ore: null, postRpc: 'http://127.0.0.1:1', log() {} }), sent = []; await n.serve(0); t.after(() => { n.server.close(); n.server.closeAllConnections?.(); });
  const { port } = n.server.address(), me = n.wallets[0].address, seeds = [...n.wallets.map(w => w.seed), n.postage.seed]; n.chain.balances.set(me, 10n ** 10n); n.ledger.post = async x => { const p = C.decodePost(x); assert.ok(p, 'only what others can read'); sent.push(p.op); };
  const ask = (method, path, headers = {}, body) => new Promise((ok, no) => { const r = http.request({ port, host: '127.0.0.1', method, path, headers: { host: `localhost:${port}`, ...headers } }, q => { let x = ''; q.setEncoding('utf8'); q.on('data', d => { x += d; }); q.on('end', () => ok({ s: q.statusCode, x, h: q.headers })); }); r.on('error', no); r.setTimeout(8000, () => r.destroy(new Error(`${path} hangs`))); r.end(body); });
  const key = { 'x-fronk-key': n.key }, json = { ...key, 'content-type': 'application/json' }, paths = [...new Set([...fs.readFileSync(new URL('../src/node.js', import.meta.url), 'utf8').matchAll(/pathname === '(\/api\/[a-z]+)'/g)].map(m => m[1]))]; assert.ok(paths.length > 30);
  for (const p of paths) {
    for (const h of [{ host: 'evil.example' }, { host: `localhost.evil.example:${port}` }, { host: `127.0.0.1:${port + 1}` }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://localhost:${port}.evil.example` }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) for (const m of ['GET', 'POST']) assert.equal((await ask(m, p, { ...json, ...h }, m === 'POST' ? '{}' : undefined)).s, 403, `${p} ${JSON.stringify(h)}`);
    if (p !== '/api/enter') for (const k of ['', 'a'.repeat(n.key.length), n.key.slice(1)]) assert.equal((await ask('GET', p, { 'x-fronk-key': k })).s, 401, p);
  }
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', '']) assert.equal((await ask('POST', '/api/act', { ...key, 'content-type': type }, '{}')).s, 415);
  let c = 5; const rnd = k => (c = (c * 1103515245 + 12345) % 2147483648) % k, pick = l => l[rnd(l.length)], junk = [null, true, 0, -1, 1.5, 1e308, '', ' ', 'x'.repeat(300), '__proto__', '../../etc/passwd', '\u0000', '🐕', [], [[]], {}, { a: 1 }, me, '1e9', '0x10', '-0', '<img src=x onerror=alert(1)>'], fields = [...new Set(Object.values(C.FIELDS).flat()), 'amount', 'plots', 'crops', 'times', 'op', 'sig', 'code', 'address', 'on', 'at'], kinds = [...Object.keys(C.FIELDS), 'transfer', 'lock', 'claim', 'constructor'];
  for (let i = 0; i < 1500; i++) {
    const p = pick(paths.filter(x => !/history|backup|password|open|restore|wallets/.test(x))), b = Object.fromEntries(fields.filter(() => rnd(2)).map(f => [f, pick(junk)])); b.from = me; b.kind = pick(kinds);
    const r = i % 2 ? await ask('GET', `${p}?${['wallet', 'address', 'before', 'height', 'edition', 'topic', 'q', 'name', 'outside', 'muted'].filter(() => rnd(2)).map(k => `${k}=${encodeURIComponent(String(pick(junk.filter(x => typeof x !== 'object'))))}`).join('&')}`, key) : await ask('POST', p, json, JSON.stringify(b).slice(0, rnd(20) ? undefined : 40));
    assert.ok([200, 400, 404, 413].includes(r.s), `${p} ${r.s}`); assert.ok(!seeds.some(s => r.x.includes(s)), `a key leaked at ${p}`);
  }
  assert.equal({}.a, undefined); assert.equal((await ask('POST', '/api/act', json, 'x'.repeat(200_000))).s, 413); const t0 = Date.now(); assert.equal((await ask('GET', '/api/state', key)).s, 200); assert.ok(Date.now() - t0 < 2000, 'and it goes on right away');
  const front = await ask('GET', '/'), policy = front.h['content-security-policy'], scripts = [...front.x.matchAll(/<script>([\s\S]*?)<\/script>/g)]; assert.doesNotMatch(policy, /script-src[^;]*unsafe/); assert.equal(scripts.length, [...policy.matchAll(/sha256-/g)].length); for (const [, code] of scripts) assert.ok(policy.includes(createHash('sha256').update(code).digest('base64'))); assert.doesNotMatch(front.x, /<[a-z][^>]* on[a-z]+=|innerHTML|insertAdjacentHTML|document\.write|\beval\(/);
});
test('a long game: every FRONK adds up in every block, and a node that keeps restarting ends up the same', { timeout: 120000 }, async () => {
  const { execFileSync } = await import('node:child_process'), run = env => execFileSync(process.execPath, [fileURLToPath(new URL('./same.mjs', import.meta.url)), '9', '300'], { env: { ...process.env, ...env } }).toString().trim();
  assert.equal(run({ RESTART: '10' }), run({ RESTART: '' }));
});

test('ORE names: only fitting ones, slowly, remembered, and quiet when switched off', async () => {
  const { OreNames, tidy } = await import('../src/orenames.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orenames-')), file = path.join(dir, 'n.json');
  assert.equal(tidy('Randomar'), 'Randomar'); assert.equal(tidy(' DC# '), 'DC#');
  for (const bad of ['48B6...LBKj', '', 'x', 'a'.repeat(25), '<b>hi</b>', 'abc\u202edef', 'Official', 'f0under', 'sh\u0456t', 'big fuck', null, 7, {}]) assert.equal(tidy(bad), null, String(bad));
  const [a, b, c, d] = [1, 2, 3, 4].map(() => newKey().address), asked = []; let now = 1000, answer;
  const say = (status, x, headers = {}) => ({ status, headers: new Headers(headers), body: [Buffer.from(typeof x === 'string' ? x : JSON.stringify(x))] });
  const get = async url => { const who = url.split('/').at(-1); asked.push(who); return answer(who); };
  const n = new OreNames({ file, get, now: () => now });
  n.want([a, a, 'nonsense', null, b]); n.want([c], true); assert.deepEqual([...n.queue], [c, a, b]);
  answer = who => say(200, { authority: who, username: who === c ? 'Cee' : '<i>', discord_user: 'private' });
  await n.step(); await n.step(); assert.deepEqual(n.list().names, { [c]: 'Cee' });
  answer = () => say(429, 'slow down', { 'retry-after': '500' }); await n.step(); const at = asked.length; await n.step(); now += 499; await n.step(); assert.equal(asked.length, at); // it waits as long as it's told
  now += 2; answer = who => say(200, { authority: a, username: 'Wrong' }); await n.step(); assert.equal(n.known.has(b), false); // an answer about somebody else
  now += 4000; answer = () => say(404, '"User not found"'); await n.step(); assert.deepEqual(n.known.get(b), [null, now, null]);
  n.want([a, b, c]); assert.equal(n.queue.size, 0); now += 100; await n.step();
  const saved = fs.readFileSync(file, 'utf8'); assert.match(saved, /Cee/); assert.doesNotMatch(saved, /private|discord/);
  assert.deepEqual(new OreNames({ file, get, now: () => now }).list().names, { [c]: 'Cee' });
  n.turn(false); n.want([d]); const before = asked.length; await n.step(); assert.equal(asked.length, before); assert.deepEqual(n.list().names, {}); assert.equal(new OreNames({ file, get }).on, false);
  now += 8 * 86400; n.turn(true); n.want([c]); assert.equal(n.queue.size, 1); // a week later it asks again
  fs.writeFileSync(file, '{"names":{"x":1,"__proto__":["a",1]'); assert.deepEqual(new OreNames({ file, get }).list().names, {});
});

// ------------------------------------------------ the security review of 26 December 2026
test('hostile actions, damaged posts and noise: nothing crashes, no FRONK appears, and a node from a checkpoint agrees', { timeout: 120000 }, async () => {
  const { execFileSync } = await import('node:child_process'), run = seed => execFileSync(process.execPath, [fileURLToPath(new URL('./hostile.mjs', import.meta.url)), String(seed), '40']).toString();
  for (const seed of [1, 2]) assert.ok(Number(/, (\d+) of them allowed/.exec(run(seed))[1]) > 200); // enough of it really reached the rules
});
test('a tiny piece of history can\'t unfold into something that keeps a node busy', async () => {
  const history = await import('../src/history.js'), { parse } = await import('../src/checkpoint.js'), quick = f => { const t = performance.now(); assert.throws(f); assert.ok(performance.now() - t < 1500); };
  const bomb = text => Buffer.concat([Buffer.from([1]), zlib.brotliCompressSync(Buffer.from(text), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })]), chain = { height: 0, refighting: () => true };
  quick(() => history.unpack(chain, bomb(`{"at":0,"blocks":[{"amount":"${'9'.repeat(3e7)}n"}]}`)).next());
  quick(() => history.unpack(chain, bomb('['.repeat(4e6))).next());
  quick(() => parse(`["${'9'.repeat(2e6)}n"]`));
  assert.deepEqual(parse('["340282366920938463463374607431768211455n","~5n"]'), [340282366920938463463374607431768211455n, '5n']);
});
test('a server can neither make a node wait for ever nor fill its memory', { timeout: 20000 }, async t => {
  const { Rpc, textOf } = await import('../src/ore.js');
  await assert.rejects(textOf({ body: (async function* () { for (;;) yield Buffer.alloc(1000); })() }, 50_000), /too long/);
  let asked = 0, longest = 0; const real = globalThis.fetch, timer = globalThis.setTimeout; t.after(() => { globalThis.fetch = real; globalThis.setTimeout = timer; });
  globalThis.setTimeout = (f, ms, ...x) => { longest = Math.max(longest, ms); return ms > 1000 ? null : timer(f, ms, ...x); }; // long waits never end here
  globalThis.fetch = async () => { asked++; return new Response('slow down', { status: 429, headers: { 'retry-after': '99999999' } }); };
  const r = new Rpc({ rpc: 'http://x', rps: 1000 }); r.call('getSlot', []).catch(() => {});
  await new Promise(ok => timer(ok, 300));
  assert.equal(asked, 1); assert.ok(longest > 50_000 && longest <= 60_000, String(longest));
});
test('the page gets clear refusals, never the inner workings, and passwords can\'t be tried without end', async t => {
  const dir = tmp(t), g = C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 't', postNetwork: 't' }), said = [], node = new FronkNode({ dir, genesis: g, ore: {}, postRpc: 'http://x', log: x => said.push(x) });
  const server = await node.serve(0), at = `http://localhost:${server.address().port}`; t.after(() => server.close());
  const ask = async (what, body, more = {}) => { const r = await fetch(at + what, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-fronk-key': node.key, ...(body !== undefined && { 'content-type': 'application/json' }), ...more }, body }); return [r.status, await r.json().catch(() => null), r.headers]; };
  const paths = ['act', 'prepare', 'submit', 'seen', 'history', 'contacts', 'stopcast', 'autolock', 'backup', 'restore', 'use', 'announce', 'wallets', 'open', 'password', 'enter', 'orenames'];
  for (const p of paths) for (const body of ['null', '[]', '1', '"x"', '{', '{"__proto__":{"address":1}}', '{"from":{"toString":1},"address":{"toString":1},"kind":"bait","bait":"constructor","count":1}']) {
    if (p === 'wallets' || p === 'password' || p === 'backup') if (body.startsWith('{"')) continue;
    const [code, said] = await ask('/api/' + p, body); assert.ok(code < 500);
    if (code !== 200) assert.doesNotMatch(said.error, /Cannot|undefined|destructure|BigInt|JSON|node:|[\\/]src|token|reading/, `${p} ${body}: ${said.error}`);
  }
  for (const address of ['__proto__', 'constructor', 'toString']) assert.equal((await ask('/api/use', JSON.stringify({ address })))[0], 400);
  assert.deepEqual(Object.keys(node.paused), []); assert.equal({}.why, undefined);
  node.past = { on: true }; node.historian = { postMessage() { throw new Error('it went there'); }, terminate() {} };
  for (const file of ['//evil/share/x', '\\\\\\\\evil\\\\share']) { const [code, x] = await ask('/api/history', JSON.stringify({ do: 'load', file: file.replaceAll('\\\\', '\\') })); assert.equal(code, 400); assert.doesNotMatch(x.error, /went there/); }
  node.historian = null;
  const [, , headers] = await ask('/api/state'); assert.match(headers.get('permissions-policy'), /camera=\(\)/); assert.match(headers.get('content-security-policy'), /default-src 'none'/); assert.equal(headers.get('access-control-allow-origin'), null);
  node.setPassword({ next: 'a long password' });
  for (let i = 0; i < 10; i++) assert.throws(() => node.backup({ current: 'wrong', password: 'something else' }), /isn’t right/);
  assert.throws(() => node.setPassword({ password: 'a long password', next: '' }), /Too many/); node.tries = [];
  node.setPassword({ password: 'a long password', next: '' }); assert.equal(node.vault, null);
});
test('nothing written by strangers can move the cursor, hide or reverse text in the terminal', async () => {
  const { plain } = await import('../src/terminal.js');
  for (const c of ['\u001b[2J', '\u202e', '\u061c', '\u00ad', '\u2066', '\u{e0041}', '\ufeff', '\u3164', '\u009b']) assert.doesNotMatch(plain(`a${c}b`), /[\u001b\u009b\u202e\u061c\u00ad\u2066\ufeff\u3164]|\u{e0041}/u);
  assert.equal(plain('Fronk 🐕 ist süß'), 'Fronk 🐕 ist süß');
});
test('the code itself: no secrets, no outside packages, and nothing on the page that could turn text into a program', () => {
  { const page = fs.readFileSync(new URL('../src/wallet.html', import.meta.url), 'utf8').replace(/<script>[^]*?<\/script>/g, ''), ids = [...page.matchAll(/\sid="([\w-]+)"/g)].map(m => m[1]); assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], 'every id on the page is used once'); }
  const root = fileURLToPath(new URL('..', import.meta.url)), files = [path.join(root, 'fronk.js'), ...fs.readdirSync(path.join(root, 'src')).filter(f => /\.(js|html)$/.test(f)).map(f => path.join(root, 'src', f))];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); assert.equal(pkg.dependencies ?? pkg.devDependencies ?? pkg.scripts.install ?? pkg.scripts.postinstall, undefined);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8'), name = path.basename(f);
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|srcdoc|\son(click|error|load)=["']/, name);
    assert.doesNotMatch(text, /-----BEGIN|api[_-]?key\s*[:=]\s*['"]\w|sk-[A-Za-z0-9]{20}|ghp_[A-Za-z0-9]{20}/i, name);
    if (name !== 'crypto.js') assert.doesNotMatch(text.replace(/^(const (MOVED|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH) =|  of:) '[0-9a-f]{64}'[;,]/gm, ''), // (nor are those secrets: they're what the app's programs come to)
      /['"][0-9a-f]{64}['"]/i, name); // that one lists points on the curve that nobody may use as an address
    if (f.endsWith('.js')) for (const [, from] of text.matchAll(/^import .*?from '([^']+)'/gm)) assert.match(from, /^(node:|\.\.?\/)/, name);
  }
});

test('lean updates say only what changed, come back exactly, and can’t be tampered with', () => {
  const w = pond(6), { chain, who: [a, b] } = w, cursor = { sig: 'x' }, key = newKey();
  assert.ok(chain.lean(1));
  const fish = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i, species: 3, weight: 900 + i, block: 5, by: i % 7 ? a.address : b.address }));
  for (let i = 0; i < 20; i++) w.turn(); while (chain.height % 10) w.turn();
  F.keepTank(chain, a.address, fish(100, 50)); chain.fingerprint = chain.seal();
  const start = K.restore(chain.genesis, K.capture(chain, cursor)).chain, base = K.asBase({ hash: 'ab'.repeat(32), chain: start, fullAt: chain.height });
  for (let i = 0; i < 9; i++) w.turn([w.post(w.cast(a), 3), w.post(w.cast(b), 3)]); w.turn();
  // One trophy goes and one comes; somebody's list disappears, another is new, with awkward text and a miner nobody saw before.
  F.keepTank(chain, a.address, [...fish(100, 50).filter((_, i) => i !== 20), { id: 900, species: 4, weight: 77, block: 29, by: a.address }]);
  chain.forum.set('9', '[0,"x",1,"Hé 😂 \\n 777n ~1n"]'); chain.waiting.set(newKey().address, '0:12 1:5'); chain.waiting.set(newKey().address, '0:7'); chain.wall.set('12', '1|2|3|4');
  chain.fingerprint = chain.seal();
  const all = m => [...m].sort(([x], [y]) => (x < y ? -1 : 1)), alike = got => { for (const k of ['balances', 'nonces', 'forum', 'waiting', 'wall', 'anglers', 'tanks', 'farms', 'scores', 'showed']) assert.deepEqual(all(got[k]), all(chain[k]), k); for (const k of ['fingerprint', 'supply', 'pet', 'battle', 'height', 'last', 'history', 'crews', 'votes', 'fishDay', 'auction', 'lead']) assert.deepEqual(got[k], chain[k], k); };
  // Added by hand, so the sums no longer match unless we count them.
  chain.supply += 24n; chain.fingerprint = chain.seal();
  const bytes = K.captureUpdate(base, chain, cursor), got = K.applyUpdate(chain.genesis, base, bytes);
  alike(got.chain); assert.deepEqual(got.cursor, cursor);
  const whole = Object.assign(Object.create(chain), { lean: () => false });
  assert.ok(bytes.length * 1.5 < K.captureUpdate(base, whole, cursor).length, 'much smaller than the older kind');
  alike(K.applyUpdate(chain.genesis, base, K.captureUpdate(base, whole, cursor)).chain);

  // The end rides along with the notice, and everything fits into Solana's transactions, whatever it mentions.
  const { pieces, notice } = K.pack(key, chain, cursor, base, 4), p = C.decodePost(notice);
  assert.equal(p.type, 'notice'); assert.ok(p.tail.length); assert.ok(!('tail' in JSON.parse(JSON.stringify(p))), 'not kept with the post');
  for (const [text, n] of [[notice, 5], ...pieces.map(x => [x, 4])]) assert.ok(buildPost({ payer: key, inbox: Array.from({ length: n }, () => newKey().address), text, blockhash: newKey().address }).bytes.length <= 1232);

  // Damage: never a wrong ledger, always an error.
  const raw = zlib.brotliDecompressSync(bytes), z = x => zlib.brotliCompressSync(x); let refused = 0;
  for (let i = 0; i < raw.length; i += 3) for (const x of [raw[i] ^ 1, 255]) {
    const bad = Buffer.from(raw); if (bad[i] === x) continue; bad[i] = x;
    let c; try { c = K.applyUpdate(chain.genesis, base, z(bad)).chain; } catch { refused++; continue; }
    assert.equal(c.fingerprint, chain.fingerprint, `byte ${i}`);
  }
  assert.ok(refused > raw.length / 2);
  for (const cut of [1, 2, 9, raw.length >> 1, raw.length - 1]) assert.throws(() => K.applyUpdate(chain.genesis, base, z(raw.subarray(0, cut))));
  assert.throws(() => K.applyUpdate(chain.genesis, base, z(Buffer.concat([raw, Buffer.from('x')]))));
  assert.throws(() => K.applyUpdate({ ...chain.genesis, leanFrom: 1e9 }, base, bytes), /opens later/);
});
test('a tank holds 20 trophies until the lean rules, and 50 since', () => {
  const w = pond(6), { chain, who: [a, b] } = w; w.step();
  const fish = (n, by) => Array.from({ length: n }, (_, i) => ({ id: 100 + i, species: 3, weight: 900, block: 1, by: by.address }));
  for (const [leanFrom, room] of [[1e9, 20], [1, 50]]) {
    chain.genesis = { ...chain.genesis, leanFrom }; assert.equal(F.tankRoom(chain), room);
    F.keepTank(chain, a.address, [{ ...fish(1, a)[0], id: 99 }]);
    F.keepTank(chain, b.address, fish(room, b)); w.refuse(w.op(a, 'givefish', 0n, { fish: 99, to: b.address }), /tank is full/);
    F.keepTank(chain, b.address, fish(room - 1, b)); w.step(w.op(a, 'givefish', 0n, { fish: 99, to: b.address }));
    assert.equal(F.tankOf(chain, b.address).length, room);
  }
});

// ---------------------------------------------------------------- version 0.15.0
test('offers: the FRONK is set aside, and either changes hands or comes back', () => {
  const w = market(), { chain, who: [a, b, c] } = w, bal = k => chain.balance(k.address), fee = C.FEE;
  F.keepTank(chain, a.address, [41, 42, 43].map(id => ({ id, species: 3, weight: 900 + id, block: 1, by: a.address }))); chain.fishCount = 43;
  for (const id of [41, 42, 43]) w.go(w.op(a, 'sell', 0n, { what: 0, item: id, price: 10_000_000 }));
  const offer = (k, listing, price) => w.op(k, 'offer', BigInt(price) + BigInt(price) * 5n / 100n, { listing });
  w.no(offer(a, 1, 6_000_000), /selling that yourself/); w.no(offer(b, 1, 4_999_999), /at least/); w.no(offer(b, 1, 10_000_000), /just buy it/); w.no(offer(b, 9, 6_000_000), /gone from the market/); w.no(w.op(b, 'offer', 6_300_020n, { listing: 1 }), /wrong amount/);
  let had = bal(b), e = w.go(offer(b, 1, 6_000_000)).events; assert.equal(had - bal(b), 6_300_000n + fee); assert.ok(e.some(x => x.type === 'offer' && x.address === a.address && x.by === b.address && x.amount === '6000000'));
  // A better one replaces it, and only the difference leaves.
  had = bal(b); w.go(offer(b, 1, 7_000_000)); assert.equal(had - bal(b), 1_050_000n + fee); assert.equal(chain.tenders.size, 1); w.no(offer(b, 1, 7_000_000), /already/);
  had = bal(b); w.go(offer(b, 1, 5_000_000)); assert.equal(bal(b) - had, 2_100_000n - fee, 'and a lower one gives some back');
  w.go(offer(c, 1, 8_000_000));
  w.no(w.op(c, 'accept', 0n, { listing: 1, to: b.address, price: 5_000_000 }), /somebody else is selling/); w.no(w.op(a, 'accept', 0n, { listing: 1, to: c.address, price: 9_000_000 }), /changed or taken back/);
  const [ha, hb, hc, supply] = [bal(a), bal(b), bal(c), chain.supply]; e = w.go(w.op(a, 'accept', 0n, { listing: 1, to: c.address, price: 8_000_000 })).events;
  assert.equal(bal(a) - ha, 7_600_000n - fee); assert.equal(bal(b) - hb, 5_250_000n, 'the other one gets it back'); assert.equal(bal(c), hc); assert.deepEqual(F.tankOf(chain, c.address).map(f => [f.id, f.bought]), [[41, true]]); assert.equal(chain.tenders.size, 0); assert.ok(chain.supply < supply + 200_000_000n); assert.ok(e.some(x => x.type === 'sold' && x.offered && x.amount === '7600000'));
  // Taking it back, or the thing being gone.
  had = bal(b); w.go(offer(b, 2, 6_000_000)); w.no(w.op(c, 'unoffer', 0n, { listing: 2 }), /no offer/); w.go(w.op(b, 'unoffer', 0n, { listing: 2 })); assert.equal(had - bal(b), 2n * fee);
  had = bal(b); w.go(offer(b, 2, 6_000_000)); w.go(w.op(a, 'unsell', 0n, { listing: 2 })); assert.equal(had - bal(b), fee);
  had = bal(b); w.go(offer(b, 3, 6_000_000)); w.go(w.op(c, 'buy', 10_500_000n, { listing: 3 })); assert.equal(had - bal(b), fee);
  // Ten at most, and the lowest makes room. After three days they end by themselves.
  w.go(w.op(a, 'sell', 0n, { what: 0, item: 42, price: 10_000_000 })); const no = chain.stallCount, many = Array.from({ length: W.OFFERS }, () => newKey());
  for (const [i, k] of many.entries()) { chain.balances.set(k.address, 20_000_000n); chain.supply += 20_000_000n; chain.apply(offer(k, no, 6_000_000 + i)); } chain.fees = 0n; chain.supply -= fee * BigInt(many.length);
  w.no(offer(b, no, 6_000_000), /better offers/); chain.apply(offer(b, no, 6_500_000)); chain.fees = 0n; chain.supply -= fee; assert.equal(chain.tenders.size, W.OFFERS); assert.equal(bal(many[0]), 20_000_000n - fee);
  for (const [k, v] of [...chain.tenders]) chain.tenders.set(k, `${v.split('|')[0]}|${chain.height + 2 - W.OFFER_LIFE}`); had = bal(b); w.go([]); w.go([]); assert.equal(chain.tenders.size, 0); assert.equal(bal(b) - had, 6_825_000n);
  const c2 = K.restore(chain.genesis, K.capture(chain, null)).chain; assert.equal(c2.fingerprint, chain.fingerprint);
  assert.throws(() => Object.assign(chain.sketch(), { lean: () => false }).apply(offer(b, no, 6_000_000)), /opens at block/);
});
test('ORE’s Motherlode: everything goes well that round, and your own square makes the fish shiny', () => {
  // Fishing: any square bites as if it were yours, but only the very square ORE lands on makes it shiny.
  const w = pond(6), { chain, who: [a, b, c] } = w; w.turn(); const at = (chain.height + 1) * 7 % 25;
  let r = w.turn([w.post(w.cast(a, { tile: at, wide: false }), 3), w.post(w.cast(b, { tile: (at + 12) % 25, wide: true }), 3)], { lode: '1368000000000' });
  const [x, y] = [a, b].map(k => r.events.find(e => e.type === 'fish' && e.address === k.address)); assert.ok(x.species !== undefined && y.species !== undefined); assert.equal(x.shiny, r.round); assert.equal(y.shiny, undefined);
  const [f] = F.tankOf(chain, a.address); assert.equal(f.shiny, r.round); assert.equal(F.fishName(f), `Shiny ${F.SPECIES[f.species].name}`); if (F.SPECIES[f.species].rarity < 2) assert.equal(W.store(chain, a.address).fish.size, 0, 'a trophy, not something for the pan');
  // It takes no room, is never pushed out, and can't end in a pan or on a field by mistake.
  const full = Array.from({ length: 50 }, (_, i) => ({ id: 500 + i, species: 3, weight: 900, block: 1, by: a.address })); F.keepTank(chain, a.address, [f, ...full]); chain.fishCount = 900; assert.equal(F.inTank(F.tankOf(chain, a.address)), 50);
  F.keepAngler(chain, a.address, { ...F.angler(chain, a.address), rod: 5 }); for (let i = 0, t; i < 300 && !t; i++) t = w.turn([w.post(w.cast(a, { spot: 4 }), 3)]).events.find(e => e.trophy); assert.ok(F.tankOf(chain, a.address).some(q => q.shiny)); assert.equal(F.inTank(F.tankOf(chain, a.address)), 50);
  F.keepTank(chain, b.address, full.map(q => ({ ...q, by: b.address, id: q.id + 100 }))); chain.apply(w.op(a, 'givefish', 0n, { fish: f.id, to: b.address })); assert.equal(F.tankOf(chain, b.address).length, 51);
  w.refuse(w.op(b, 'compost', 0n, { field: 0, crop: 255, fish: f.id }), /far too special/);
  chain.apply(w.op(b, 'release', 0n, { fish: 600 })); assert.equal(F.tankOf(chain, b.address).length, 50); w.refuse(w.op(b, 'release', 0n, { fish: 600 }), /isn’t in your tank/);
  // Rain everywhere, no burnt meals, and a sure blessing.
  const water = [...chain.sky.water]; chain.oven = Array.from({ length: 40 }, () => ['cook', c.address, chain.pet.n, chain.farmDay.craves[0][0], Array(3).fill(chain.farmDay.craves[0][1])]); r = w.turn([], { lode: '1' });
  assert.ok(chain.sky.water.every((n, i) => n > water[i])); const meals = r.events.filter(e => e.type === 'meal'); assert.equal(meals.length, 40); assert.ok(meals.every(e => !e.burnt)); assert.ok(meals.some(e => e.blessed !== undefined));
  // Battle: a full hit wherever ORE lands, and harder.
  const b0 = pit('Voltick', 'Quarrydrake'), i = 0, tiles = B.tilesOf(b0, i), miss = [...Array(25).keys()].find(t => !tiles.includes(t)), plain = B.playTurn(b0, i, tiles[0]).out, crit = B.playTurn(b0, i, miss, true).out; assert.ok(crit.lit && crit.lode); assert.ok(crit.damage > plain.damage || crit.fainted.length);
});
test('bought fish are yours, also those from before the switch, and presents still make way first', () => {
  const w = pond(6), { chain, who: [a, b] } = w; w.turn();
  F.keepTank(chain, a.address, [{ id: 1, species: 3, weight: 900, block: 1, by: b.address }, { id: 2, species: 7, weight: 9000, block: 1, by: b.address }]); chain.bought.set(a.address, 2 ** 3); F.keepBought(chain);
  assert.deepEqual(F.tankOf(chain, a.address).map(f => !!f.bought), [true, false]);
  const own = Array.from({ length: 48 }, (_, i) => ({ id: 10 + i, species: 19, weight: 1e6, block: 1, by: a.address })); F.keepTank(chain, a.address, [...F.tankOf(chain, a.address), ...own]); chain.fishCount = 90;
  F.keepAngler(chain, a.address, { ...F.angler(chain, a.address), rod: 5 }); for (let i = 0, t; i < 400 && !t; i++) t = w.turn([w.post(w.cast(a, { spot: 4 }), 3)]).events.find(e => e.trophy);
  const ids = F.tankOf(chain, a.address).map(f => f.id); assert.ok(ids.includes(1) && !ids.includes(2), 'the present went, the bought one stayed');
});
test('plots that get ripe while seeds are on their way are planted again, and the others cost nothing', () => {
  const w = market(), { chain, who: [a] } = w, price = W.CROPS[0].price; w.go(w.op(a, 'farm', price * 3n, { crop: 0, mask: W.toMask([0, 1, 2]) }), 24, DRY);
  const f = W.farmer(chain, a.address), back = (i, n) => ({ ...f.plots[i], from: chain.sky.water[i] - n }); W.keepFarmer(chain, a.address, { ...f, plots: f.plots.map((p, i) => (i === 0 || i === 1 ? back(i, 4) : i === 2 ? back(i, 1) : p)) });
  const had = chain.balance(a.address); w.go(w.op(a, 'farm', price * 3n, { crop: 0, mask: W.toMask([0, 1, 2]) }), 24, DRY);
  assert.equal(had - chain.balance(a.address), price * 2n + C.FEE); const g = W.farmer(chain, a.address); assert.equal(W.watered(chain, g.plots[2], 2), 1, 'left alone'); assert.ok([0, 1].every(i => W.watered(chain, g.plots[i], i) === 0));
});
test('a Ledger’s way of signing counts since the switch, and the new name of a move', () => {
  const w = playground(1, 4), { chain, who: [a, b] } = w, base = { kind: 'transfer', from: a.address, to: b.address, amount: 5n, nonce: 0 }; w.step();
  const sig = b58encode(signBytes(a.seed, C.wrapped(a.address, C.opText(base, chain.id, C.FEE)))), op = { ...base, sig };
  assert.ok(C.genuine(op, chain.id, true)); assert.ok(!C.genuine({ ...op }, chain.id)); chain.sketch().apply({ ...op });
  assert.throws(() => Object.assign(chain.sketch(), { lean: () => false }).apply({ ...op }), /bad signature/); assert.throws(() => chain.sketch().apply({ ...op, amount: 6n }), /bad signature/);
  const v = B.MONSTERS.findIndex(m => m.name === 'Voltick'), k = B.MONSTERS[v].moves.findIndex(m => m.name === 'Short Circuit'), move = { kind: 'move', turn: 1, monster: v, move: k, amount: B.MOVE_PRICE, nonce: 0 };
  assert.match(C.opText({ ...move, from: a.address }, chain.id, C.FEE), /Siphon/); assert.match(C.opText({ ...move, from: a.address }, chain.id, C.FEE, true), /Short Circuit/);
  assert.ok(C.genuine(C.makeOp(a, move, chain.id, C.FEE), chain.id)); assert.ok(!C.genuine(C.makeOp(a, move, chain.id, C.FEE, true), chain.id)); assert.ok(C.genuine(C.makeOp(a, move, chain.id, C.FEE, true), chain.id, true));
});
test('missing checkpoints only means sitting out when a checkpoint failed for it', () => {
  for (const [small, lean, out] of [[true, true, false], [true, false, true], [false, true, true]]) {
    const w = playground(1, 6), { chain, who } = w; if (!lean) chain.genesis = { ...chain.genesis, leanFrom: 1e9 };
    const locks = who.map((k, i) => [k, (i ? 100n : small ? 20n : 400n) * UNIT]); for (const [k, n] of locks) { chain.locked.set(k.address, n); chain.supply += n; chain.showed.set(k.address, 1); }
    let benched = false;
    for (let i = 0; i < 75; i++) { const v = chain.votes.at(-1), posts = v && v.height === chain.height ? who.slice(1).map(k => ({ ...C.makeAgree(k, { height: v.height, fingerprint: v.fingerprint }, chain.id), time: chain.last.time + 5 })) : [];
      chain.step({ ...round(chain.height + 100, [[w.founder, 5]]) }, posts); benched ||= chain.bench.has(who[0].address); }
    assert.equal(benched, out, `${small ? 'small' : 'big'}, ${lean ? 'new' : 'old'} rule`);
  }
});
test('the winning tile right when ORE closes: from a real round, and only if the secret is the one that was promised', async t => {
  const S = await import('../src/oreseed.js'), hex = x => Buffer.from(x, 'hex'), le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  assert.equal(S.keccak(Buffer.from('abc')).toString('hex'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  // ORE round 521421, as it was on 26 December 2026.
  const seed = [115, 151, 184, 178, 196, 40, 29, 1, 204, 249, 218, 211, 146, 140, 170, 214, 76, 218, 70, 71, 253, 165, 155, 76, 87, 98, 226, 232, 9, 202, 14, 216], end = 486379102n, answer = 8682857492556842440n;
  const v = Buffer.concat([Buffer.alloc(80), hex('54fc4ec3990c2b3a5cb1d307834c16cf77689932f9859514abdaf3b77732d4fa'), Buffer.alloc(96), hex('87e9070000000000'), le(1), le(0), le(end)]), hash = hex('5cee49ace31d6be2a72fe1f62fa6abc83d1ace3dad320bcda01d761799253ba9'), other = Buffer.alloc(32, 7);
  let list = Buffer.concat([le(end + 2n), other, le(end), hash, le(end - 1n), other]), say = { status: 200, text: JSON.stringify({ seed }) }, now = 1000, asked = 0;
  const ore = { call: async (m, [a, o]) => ({ value: { owner: a === S.VAR_ADDRESS ? S.ENTROPY_PROGRAM : 'x', data: [(a === S.VAR_ADDRESS ? v : list).toString('base64'), 'base64'] } }) }, get = async () => { asked++; return { status: say.status, body: [Buffer.from(say.text)] }; }, make = () => new S.OreSeed({ ore, get, now: () => now });
  assert.equal(await make().number(end), answer);
  say = { status: 400, text: '"Seed not revealed until slot 486379106. Please wait 1 more slots"' }; const early = make(); assert.equal(await early.number(end), null); assert.equal(early.resting, 0, 'just a moment early'); say = { status: 200, text: JSON.stringify({ seed }) }; assert.equal(await early.number(end), answer);
  for (const bad of [JSON.stringify({ seed: seed.map((n, i) => (i ? n : n + 1)) }), '{}', 'x'.repeat(9000), '{"seed":[1]}']) { say = { status: 200, text: bad }; const o = make(); assert.equal(await o.number(end), null); assert.ok(o.resting > now, 'and leaves it alone for a while'); const n = asked; assert.equal(await o.number(end), null); assert.equal(asked, n); }
  assert.equal(S.hashOf(Buffer.concat([le(end + 2n), other, le(end - 1n), other]), end).toString('hex'), S.keccak(le(end)).toString('hex'), 'a slot nobody made'); assert.equal(S.hashOf(Buffer.concat([le(end - 1n), other]), end), undefined);
  // The node asks only while somebody is looking, once per round, and what it hears is only for the clock.
  let clock = 5000; const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), ore: null, postRpc: 'http://127.0.0.1:1', log: () => {}, clock: () => clock, oreNames: { on: true, stamp: 1 }, oreSeed: { ready: async () => {}, number: async () => { asked++; return 38n; } } });
  asked = 0; node.board = { roundId: 100n, startSlot: 1000n, endSlot: 1300n, slot: 1301n, at: clock }; await node.hearTile(); assert.equal(asked, 0, 'nobody is looking'); node.watched = clock; await node.hearTile(); assert.deepEqual([node.won.round, node.won.square, node.won.lode], ['100', 13, null]); await node.hearTile(); assert.equal(asked, 1); assert.equal(node.chain.height, 0); assert.equal(node.rounds.size, 0);
  node.board = { ...node.board, roundId: 101n, slot: 1200n }; await node.hearTile(); assert.equal(asked, 1, 'betting is still open'); node.board.slot = 1301n; node.oreNames.on = false; await node.hearTile(); assert.equal(asked, 1, 'turned off');
  node.wonBy(100n, 38n, 136_8000_0000_000n); assert.equal(node.won.lode, 136.8);
});
test('the farm sends nearly ripe plots along by itself, and says nothing about late ones any more', async t => {
  const w = market(), { chain, who: [a] } = w, node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: a.address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} });
  node.chain = chain; node.wallets = [{ ...a, name: 'A' }]; node.pending = []; node.ledger.post = async () => {}; node.latest = 1n; node.behind = () => 0;
  const needs = [0, 1, 4, 2, 1]; // how much water each still needs: ripe, nearly, nearly, nearly, and one on another field
  W.keepFarmer(chain, a.address, { ...W.farmer(chain, a.address), until: [9e6, 0, 0, 0], plots: Array.from({ length: 125 }, (_, i) => (i < 4 ? { crop: 2, from: chain.sky.water[i] - 16 + needs[i] } : i === 4 ? { crop: 2, from: chain.sky.water[4] - 5 } : i === 30 ? { crop: 2, from: chain.sky.water[5] - 15 } : null)) });
  const op = node.prepare({ kind: 'farm', from: a.address, crop: 0, plots: [0] }); assert.deepEqual(W.plotsIn(op.mask), [0, 1, 2, 3], 'not the one that has far to go, nor other fields'); assert.equal(op.amount, W.CROPS[0].price * 4n);
  // Those extra ones only as far as the money goes, nearest to ripe first. What somebody picked themselves has to fit, or it says so.
  { const { price } = W.CROPS[0], had = node.world.balances.get(a.address), ask = n => { node.world.balances.set(a.address, price * n + node.world.fee); return node.prepare({ kind: 'farm', from: a.address, crop: 0, plots: [0] }); };
    assert.equal(ask(3n).amount, price * 3n); assert.equal(W.plotsIn(ask(3n).mask).length, 3); assert.equal(ask(1n).amount, price); assert.deepEqual(W.plotsIn(ask(1n).mask), [0]); assert.throws(() => ask(0n), /That costs .* you have .*only harvest/); if (had === undefined) node.world.balances.delete(a.address); else node.world.balances.set(a.address, had); }
  chain.sky = { ...chain.sky, water: chain.sky.water.map((x, i) => (i === 1 ? x + 1 : x)) }; const signed = w.op(a, 'farm', op.amount, { crop: op.crop, mask: op.mask }); node.sowing(signed); const had = chain.balance(a.address); w.go(signed, 24, DRY);
  assert.equal(had - chain.balance(a.address), W.CROPS[0].price * 2n + C.FEE); assert.deepEqual([0, 1, 2, 3].map(i => W.farmer(chain, a.address).plots[i].crop), [0, 0, 2, 2]); assert.equal(node.lateOf(a.address), null); assert.equal(node.sown?.size ?? 0, 0);
});
test('the explorer finds the blocks that ended a day, and remembers the last seven', async t => {
  const dir = tmp(t), genesis = C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), node = new FronkNode({ dir, genesis, ore: null, postRpc: 'http://x', log: () => {} }), [a, b, c] = Array.from({ length: 3 }, () => newKey().address), short = x => `${x.slice(0, 4)}…${x.slice(-4)}`, D = 86400;
  const put = (h, time, ...ev) => { const e = { h, t: time, f: 'x', by: a, made: '0', miners: 0, ops: [], ev }; node.journal.set(h, e); node.keepCloses([e]); }, seen = async () => (await node.dayCloses()).rows.map(r => [r.height, ...r.said]);
  put(5, D - 70); put(6, D + 8, { type: 'fishpot', address: a, amount: '1' }, { type: 'fishpot', address: b, amount: '3' }, { type: 'harvestpot', address: b, amount: '3' }, { type: 'hat sold', no: 2, look: '0.0.0.0.0.0', address: c, amount: '2000000' });
  put(7, D + 86, { type: 'golden', address: c, crop: 0 }); put(9, 2 * D + 5); assert.deepEqual((await seen()).map(r => r[0]), [6], 'without the block before it, nobody can tell');
  put(8, 2 * D - 60); put(20, 5 * D + 1, { type: 'hat sold', no: 3, look: '0.0.0.0.0.0' });
  const want = [[20, 'Nobody bid on hat no. 3'], [9], [6, `${short(a)} and ${short(b)} won the fishing pot`, `${short(b)} won the harvest pot`, `${short(c)} won hat no. 2 for 2 FRONK`]];
  assert.deepEqual(await seen(), want); node.journal.clear(); node.closes = node.store.read('closes.json', {}); assert.deepEqual(await seen(), want, 'also when the journal has forgotten them');
  for (let d = 6; d < 16; d++) put(d * 100, d * D + 2, { type: 'hat sold', no: d, look: '0.0.0.0.0.0' });
  assert.deepEqual((await seen()).map(r => r[0]), [1500, 1400, 1300, 1200, 1100, 1000, 900]);
});
test('the newspaper counts exactly what a block destroyed', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: null, postRpc: 'http://x', log: () => {} }), a = newKey().address, e = (ops, ev) => ({ h: 50, t: 5000, by: a, made: '10000000', miners: 1, ops, ev });
  const got = Object.fromEntries(node.burned([e([{ kind: 'bait', amount: '1000000' }, { kind: 'name', amount: '5000000' }, { kind: 'transfer', amount: '9000000' }, { kind: 'post', amount: '1000000' }], [{ type: 'fish', address: a }, { type: 'move', address: a, from: 2 }, { type: 'move' }, { type: 'hat sold', amount: '7000000' }, { type: 'hat sold', no: 2 }, { type: 'sold', price: '1000000' }])]).map(([k, n]) => [k, Number(n)]));
  assert.deepEqual(got, { hats: 7000000, names: 5000000, battle: 2000000, fishing: 625000, forum: 500000, market: 100000, fees: 30000 });
  assert.deepEqual(node.burned([]), []); assert.equal(node.newspaper().burned.total, '0');
});
test('the front page: the biggest story of the day first, whatever it’s about', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: null, postRpc: 'http://x', log: () => {} }), a = newKey().address, b = newKey().address, { chain } = node, D = 86_400, today = 100;
  chain.fishDay = { since: 1, weather: 0, hot: 0, best: null }; chain.battle = B.newBattle(0); chain.battle.ko = [6, 5]; chain.sky ??= W.newSky(); chain.farmDay ??= { since: 1, craves: [[0, 0], [5, 1]] }; chain.last = { time: today * D + 5000 }; chain.height = 900;
  const put = (h, ev = [], ops = [], no = today) => node.journal.set(h, { h, t: no * D + h, by: a, made: '10000000', miners: 1, ops, ev }), what = no => node.newspaper(no ?? today).stories.map(x => x.what), move = (side, more) => ({ type: 'move', address: a, side, monster: 26, foe: 27, move: 0, damage: 50, fainted: [], down: [], from: 1, ...more });
  put(1, [], [{ kind: 'tip', from: a, to: b, amount: '1000000' }]); assert.deepEqual(what(), ['tip']);
  put(2, [move(0, { down: [1], fainted: [27] })]); put(3, [move(1, { down: [0], fainted: [27] })]); assert.deepEqual(what(), ['tip', 'battle'], 'an even battle comes last');
  put(4, [move(0, { down: [1], fainted: [27] })]); assert.deepEqual(what(), ['battle', 'tip'], 'Red took the lead');
  put(4, [{ type: 'golden', address: a, crop: 1 }, { type: 'sold', address: a, by: b, what: 1, item: '1', price: '60000000' }, move(0, { lode: true, down: [1], fainted: [27] })]); put(5, [{ type: 'fish', address: b, species: 0, weight: 50, shiny: '7' }]);
  assert.deepEqual(what().slice(0, 2), ['shiny', 'crit']); assert.ok(what().includes('golden') && what().includes('sale')); assert.match(node.headline(), /shiny 5/);
  // A record: only once the day is over, seen from beginning to end, and with three earlier days to compare it with.
  assert.ok(!what().includes('burned')); node.burns = { 96: '1', 97: '2', 98: '3' }; put(0, [{ type: 'hat sold', no: 1 }], [], today); chain.last = { time: (today + 1) * D + 9 }; put(6, [{ type: 'hat sold', no: 2 }], [], today + 1); node.keepCloses([node.journal.get(0), node.journal.get(6)]);
  assert.ok(BigInt(node.burns[today]) > 3n); assert.ok(what(today).includes('burned')); node.burns[95] = '999999999999'; assert.ok(!what(today).includes('burned'));
});
test('the clock doesn’t take catching up after a start for the time a block needs', async t => {
  const w = world(2, 1), { chain } = w, node = new FronkNode({ dir: tmp(t), genesis: chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = new C.Chain(chain.genesis);
  const from = Number(node.chain.nextRound), T = 1_800_000_000, end = i => T + i * 78; let i = 0;
  const read = (late, behind) => { const id = BigInt(from + i), r = round(from + i, [[newKey(), 1]], { time: end(i) }); node.rounds.set(id, r); node.latest = id + BigInt(behind); const real = node.chain.cutoff.bind(node.chain); node.chain.cutoff = (q, all) => ({ ...real(q, all), cut: q.time, made: null }); node.solanaTime = end(i) + late; Object.defineProperty(node, "ledgerNow", { value: end(i) + late, configurable: true }); node.advance(); assert.equal(node.chain.height, ++i); };
  read(148, 3); read(149, 1); read(145, 1); read(146, 0); assert.equal(node.delays, undefined, 'all of these were late because we were');
  read(31, 0); read(29, 0); assert.deepEqual(node.delays, [31, 29]);
});
test('how a round ended is found without asking the server for more than it has at hand', async () => {
  const { OreReader, BOARD_ADDRESS, ORE_PROGRAM } = await import('../src/ore.js'), r = new OreReader({ rpc: 'http://x', rps: 1000 }), asked = [], id = 77n; let over = 900n, board = [];
  const account = () => { const b = Buffer.alloc(952); b[0] = 109; b.writeBigUInt64LE(id, 8); b.writeBigUInt64LE(over === null ? 2n ** 64n - 1n : over + 288000n, 648); return b.toString('base64'); };
  r.call = async (m, p) => { asked.push([m, p[0], p[1]?.limit]); return m === 'getAccountInfo' ? { value: { owner: ORE_PROGRAM, data: [account()] }, context: { slot: 1 } } : p[0] === BOARD_ADDRESS ? board : []; };
  r.events = async s => (s === 'end' ? [{ type: 'reset', roundId: id }] : [{ type: 'reset', roundId: 76n }]);
  over = null; assert.equal(await r.readEnding(id), null); assert.deepEqual(asked.map(a => a[0]), ['getAccountInfo'], 'a round that’s still going costs one request');
  over = 900n; asked.length = 0; board = [{ slot: 905, signature: 'x' }, { slot: 900, signature: 'no', err: {} }, { slot: 900, signature: 'end' }, { slot: 900, signature: 'other' }, { slot: 880, signature: 'x' }]; assert.equal((await r.readEnding(id)).roundId, id); assert.ok(asked.every(a => a[1] === BOARD_ADDRESS ? a[2] <= 50 : a[0] === 'getAccountInfo'));
  asked.length = 0; board = [{ slot: 9999, signature: 'x' }, { slot: 9000, signature: 'x' }]; assert.equal(await r.readEnding(id), null); assert.ok(asked.some(a => a[2] === 1000), 'an old one still goes the long way');
});
test('background work leaves some of the server’s allowance for the live round', async () => {
  const { OreReader } = await import('../src/ore.js'), r = new OreReader({ rpc: 'http://x' }), took = async () => { const t = Date.now(); await r.spare('getTransaction'); return Date.now() - t; };
  assert.ok(await took() < 50); r.left.getTransaction = { n: 9, at: Date.now() }; assert.ok(await took() < 50); r.left.getTransaction = { n: 1, at: Date.now() - 9700 }; assert.ok(await took() >= 250); r.left.getTransaction = null; r.rush = Date.now() + 300; assert.ok(await took() >= 240);
});
test('a Solana server of your own: tried first, never shown, and the public one steps in', async t => {
  const http = await import('node:http'), { OreReader, ORE_PROGRAM } = await import('../src/ore.js'), { cleanServer } = await import('../src/servers.js'), KEY = 'secretkey123456', asked = { own: [], pub: [] };
  const server = (name, net, opts = {}) => new Promise(ok => { const h = http.createServer(async (req, res) => { let b = ''; for await (const x of req) b += x; const { method } = JSON.parse(b); (asked[name] ??= []).push(method); const say = (code, x) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
    if (opts.key && !req.url.includes(KEY)) return say(401, {}); if (opts.busy?.()) return say(429, {});
    if (opts.without?.includes(method)) return say(200, { error: { message: `not on your plan, see ${req.url}` } });
    say(200, { result: { getGenesisHash: { main: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', dev: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' }[net] ?? 'x', getAccountInfo: { value: { owner: ORE_PROGRAM } }, getProgramAccounts: [], getSignaturesForAddress: [], getSlot: 7 }[method] ?? null }); }); h.listen(0, '127.0.0.1', () => { t.after(() => h.close()); ok(`http://127.0.0.1:${h.address().port}/`); }); });
  let busy = false; const pub = await server('pub', 'main'), own = await server('own', 'main', { key: true, busy: () => busy, without: ['getProgramAccounts'] }) + '?api-key=' + KEY, dev = await server('dev', 'dev') + 'v2/' + KEY, other = await server('other', 'zzz'), logs = [];
  const genesis = { ...C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'mainnet', postNetwork: 'devnet' }) }, dir = tmp(t), make = () => new FronkNode({ dir, genesis, ore: new OreReader({ rpc: pub, rps: 1000 }), postRpc: pub, postRps: 1000, log: x => logs.push(x) }), node = make();
  assert.equal(node.servers().ore.own, null);
  for (const [bad, why] of [['', /one server/], ['ftp://x.y', /https/], ['http://example.com/?api-key=1', /https/], ['https://a:b@x.y', /belong/], ['https://a.b,https://c.d', /one server/], [other, /another network/], [own.replace(KEY, 'wrong'), /refused/], ['http://127.0.0.1:1/', /Can’t reach/]]) await assert.rejects(node.setServer({ add: bad }), e => why.test(e.message) && !/wrong|api-key/.test(e.message), bad);
  assert.equal(node.servers().ore.own, null); assert.equal(cleanServer(' https://x.y/k '), 'https://x.y/k');
  const said = await node.setServer({ add: own }); assert.deepEqual(said.added, ['ore']); assert.equal(said.ore.photos, false); assert.equal(said.posts.own, null); assert.deepEqual((await node.setServer({ add: dev })).added, ['posts']);
  assert.ok(!JSON.stringify([said, node.servers(), node.view()]).includes(KEY)); if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'servers.json')).mode & 0o77, 0);
  // Used first, except for what it can't do; and while it's busy the public one does the work.
  asked.own = []; asked.pub = []; await node.ore.call('getSlot', []); await node.ore.call('getProgramAccounts', []); assert.deepEqual([asked.own, asked.pub], [['getSlot'], ['getProgramAccounts']]);
  busy = true; assert.equal(await node.ore.call('getSlot', []), 7); assert.equal(node.servers().ore.resting, true); busy = false; node.ore.movedAt -= 700_000; asked.own = []; await node.ore.call('getSlot', []); assert.deepEqual(asked.own, ['getSlot']); assert.equal(node.servers().ore.resting, false);
  assert.ok(!node.ore.hush(`no ${own} nor ${KEY} there`).includes(KEY)); assert.ok(!logs.join().includes(KEY));
  const again = make(); assert.equal(again.servers().ore.own, new URL(own).host); await again.setServer({ remove: 'ore' }); assert.equal(again.servers().ore.own, null); assert.equal(again.ore.rpc, pub); assert.ok(again.servers().posts.own); assert.equal(make().servers().ore.own, null);
});

test('a node whose posts answer before ORE does goes on waiting instead of stopping', async t => {
  const w = world(1, 1), node = new FronkNode({ dir: tmp(t), genesis: w.chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} });
  assert.equal(node.latest, null); assert.equal(node.inboxPace(), node.pace());
  node.poll = 1200; node.pace = () => { throw new Error('unexpected'); }; node.watchOre = () => new Promise(() => {}); node.readInbox = async () => {}; node.skipAhead = async () => {}; node.advance = () => {}; node.report = () => {}; let over = false;
  node.start().then(() => { over = true; }, () => { over = true; }); await new Promise(r => setTimeout(r, 300)); assert.equal(over, false); node.stopped = true; for (const n of node.naps.values()) n();
});

test('the warning about another result goes once the lockers agree with us again', () => {
  const n = Object.create(FronkNode.prototype), b = (...settled) => n.compare({ settled }); b({ height: 90, agreed: true }); assert.ok(!n.mismatch);
  b({ height: 100, agreed: false, outvoted: true }); assert.equal(n.mismatch, 100); b({ height: 90, agreed: true }); b({ height: 110, agreed: false }); b(); assert.equal(n.mismatch, 100); b({ height: 120, agreed: true }); assert.equal(n.mismatch, null);
});

test('a node that missed a required update rests until it has it, on a test network only', t => {
  const w = world(1, 1), { founder } = w, node = new FronkNode({ dir: tmp(t), genesis: w.chain.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }), me = node.wallets[0].address, id = node.world.id, at = node.top();
  const tell = (version, before, no) => node.hearNotice(encodeNotice(makeNotice(founder, { no, at, version, before, file: 'ab'.repeat(32) }, id))), now = Math.floor(node.clock()), may = () => { node.careful = false; return node.mayUse(me); };
  assert.equal(may(), true); tell('9.0.0', 0, now); assert.equal(may(), true, 'an optional one'); tell('9.0.0', at + 50, now + 1); assert.equal(may(), true, 'there is time');
  tell('9.0.0', at + 1, now + 2); assert.equal(may(), false); assert.equal(node.update().resting, true);
  const real = node.genesis; node.genesis = { ...real, postNetwork: 'mainnet' }; assert.equal(may(), true, 'never on a real network'); node.genesis = real;
  tell('0.0.1', at + 1, now + 3); assert.equal(may(), true, 'it has that one'); tell('9.0.0', at + 1, now + 4); assert.equal(may(), false); tell('0.0.0', 0, now + 5); assert.equal(may(), true, 'taken back');
});

test('the newspaper knows who got a tip, also when the tip only names a post, and one story that fails never blanks the page', async () => {
  const { FronkNode } = await import('../src/node.js'), to = 'FyoRLud4sB6yDDkoikPwxbzzoqvkpN63viqwBUgRvRrN';
  const node = Object.create(FronkNode.prototype); Object.defineProperty(node, 'world', { value: { forum: new Map([['46', JSON.stringify([0, to, 6434, 'hi'])]]) } });
  assert.equal(node.toWhom({ kind: 'tip', post: 46 }), to);
  assert.equal(node.toWhom({ kind: 'transfer', to: 'x' }), 'x'); assert.equal(node.toWhom({ kind: 'tip', to: 'y', post: 46 }), 'y'); assert.equal(node.toWhom({ kind: 'tip', post: 47 }), undefined);
  const page = fs.readFileSync(new URL('../src/wallet.html', import.meta.url), 'utf8'), news = page.slice(page.indexOf('async function news(){'), page.indexOf('// ---------- profiles, which'));
  assert.ok(news.includes('told=n.stories.map(x=>safe(')); for (const line of news.split('\n')) if (/(^|[^a-z])(card|win)\('|\bwin\(/.test(line) && !/const (wins|cols|front)=/.test(line)) assert.ok(line.trim().startsWith('safe('), line.slice(0, 80));
});
