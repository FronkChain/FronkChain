// Several actions in one post, since STACK_FROM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as C from '../src/chain.js';
import { newKey } from '../src/crypto.js';
import * as F from '../src/farm.js';
import { asCall, shownBlock } from '../src/suite.js';
import { DemoSolana } from '../src/demo-solana.js';
import { FronkNode, Store } from '../src/node.js';
import { OreReader } from '../src/ore.js';

const U = C.UNIT, tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-tog-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
test('they fit, keep their order, and come out just as they went in', () => {
  const a = newKey(), b = newKey(), ops = Array.from({ length: 23 }, (_, i) => C.makeOp(a, { kind: 'transfer', to: b.address, amount: BigInt(i + 1), nonce: i }, 'x', C.FEE, true)), posts = C.together(ops);
  assert.equal(posts.length, 4, 'six transfers in a post'); for (const p of posts) assert.ok(Buffer.from(p, 'base64').length <= C.MAX_POST_BYTES + 0);
  const back = posts.flatMap(p => C.unbundle(C.decodePost(p))).map(p => p.op); assert.deepEqual(back, ops.map(o => C.decodePost(C.encodePost({ type: 'mail', op: o })).op));
  const two = [ops[0], C.makeOp(b, { kind: 'transfer', to: a.address, amount: 1n, nonce: 0 }, 'x', C.FEE, true), ops[1]]; assert.deepEqual(C.unbundle(C.decodePost(C.together(two)[0])).map(p => p.op.sig), two.map(o => o.sig), 'from two wallets');
  const alone = Buffer.from(C.encodePost({ type: 'mail', op: ops[0] }), 'base64'); alone[2] |= 128; assert.equal(C.decodePost(alone.toString('base64')), null, 'nobody to repeat');
  assert.equal(C.decodePost(C.together(ops.slice(0, 1))[0]).type, 'mail'); assert.deepEqual(C.unbundle(null), [null]);
  const raw = Buffer.from(posts[0], 'base64'); for (const n of [0, 1, 13, 255]) { const x = Buffer.from(raw); x[2] = n; assert.equal(C.decodePost(x.toString('base64')), null); } for (let n = 3; n < raw.length; n += 11) assert.equal(C.decodePost(raw.subarray(0, n).toString('base64')), null);
});
test('nodes before and after the switch, with bursts of actions, junk in between and somebody who joins late', { timeout: 150_000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'tog' }), rpc = await sol.listen(), nodes = [], timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } };
  const until = async (what, ok) => { for (let i = 0; i < 700; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('timed out: ' + what); };
  const dir = tmp(t), me = new Store(dir).wallets()[0], genesis = { ...C.makeGenesis({ founder: me.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing }), appsFrom: 1, games: false, stackFrom: 13 };
  const join = (d, full) => { const n = new FronkNode({ dir: d, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 120, log: () => {}, full }); nodes.push(n); n.start(); return n; };
  t.after(async () => { await Promise.all(nodes.map(n => n.stop())); sol.server.close(); });
  const a = join(dir), b = join(tmp(t)), friend = b.wallets[0].address; let bundles = 0, all = 0; const post = a.ledger.post.bind(a.ledger); a.ledger.post = (text, ...x) => { const p = C.decodePost(text); if (p?.type === 'bundle') { bundles++; all += p.ops.length; } return post(text, ...x); };
  const burst = async n => { const l = []; for (let i = 0; i < n; i++) l.push(a.act({ kind: 'transfer', from: me.address, to: friend, amount: '1' })); await Promise.all(l); };
  await until('blocks', () => a.chain.height > 3); await burst(4); assert.equal(bundles, 0, 'not before the switch');
  // Somebody who posts them too early: nobody counts it, whichever version they run.
  const stray = newKey(); await post(C.encodePost({ type: 'bundle', ops: [0, 1].map(i => C.makeOp(me, { kind: 'transfer', to: stray.address, amount: 5n * U, nonce: 900 + i }, a.chain.id, C.FEE, true)) }));
  await until('all four', () => b.chain.balance(friend) === 4n * U + 0n || b.chain.balance(friend) + b.chain.waitingSum(friend) >= 4n * U);
  await until('the switch', () => a.chain.height >= 14 && b.chain.height >= 14); const had = a.chain.nonces.get(me.address);
  await burst(9); assert.ok(bundles >= 1 && all >= 7, `${bundles} posts for ${all} actions`); await until('all nine', () => b.chain.nonces.get(me.address) === had + 9 && !a.pending.length);
  await burst(6); const late = join(tmp(t), true), quick = join(tmp(t)); await until('they catch up', () => late.chain.height > 24 && quick.chain.height > 24 && a.chain.height > 24 && b.chain.height > 24);
  const h = Math.min(...nodes.map(n => n.chain.height)); assert.equal(new Set(nodes.map(n => n.chain.blocks.find(x => x.height === h).fingerprint)).size, 1); assert.equal(late.chain.nonces.get(me.address), had + 15);
  await a.stop(); assert.equal(new Store(dir).replay(genesis).chain.nonces.get(me.address), had + 15, 'and after a restart');
});
test('a planting shows what really went into the ground, not what was paid ahead', () => {
  const by = newKey().address, block = (plots, amount, paid) => shownBlock({ ops: [{ ...asCall({ kind: 'farm', crop: 2, mask: F.toMask(plots), amount }, 1), from: by }], events: [{ type: 'app', app: 1, address: by, ...(paid && { paid: [[by, String(paid)]] }) }] }, 1).ops[0], { price } = F.CROPS[2], all = [3, 4, 5, 6, 7];
  const look = o => [o.planted, o.amount]; assert.deepEqual(look(block(all, price * 5n, price * 4n)), [1, price]); assert.deepEqual(look(block(all, price * 5n, 0n)), [5, price * 5n]);
  assert.deepEqual(look(block(all, price * 3n, price * 2n)), [3, price], 'two free seeds and one paid for'); assert.deepEqual(look(block(all, price * 3n, price * 3n)), [null, 0n]);
});
