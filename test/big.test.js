// Larger posts, since BIG_FROM.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import * as K from '../src/checkpoint.js';
import * as S from '../src/copies.js';
import * as H from '../src/history.js';
import { newKey, b58encode } from '../src/crypto.js';
import { DemoSolana } from '../src/demo-solana.js';
import { buildPost, Ledger } from '../src/ledger.js';
import { FronkNode, Store } from '../src/node.js';
import { OreReader } from '../src/ore.js';

const U = C.UNIT, tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-big-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }, k = newKey(), addresses = n => Array.from({ length: n }, () => newKey().address);
const sizeOf = (text, places = 1) => buildPost({ payer: k, inbox: addresses(places), text, blockhash: k.address }).bytes.length;
const world = (bigFrom, people = 0) => {
  const f = newKey(), c = new C.Chain({ ...C.makeGenesis({ founder: f.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1, bigFrom }), folk = Array.from({ length: people }, newKey); let id = 100, time = 1_800_000_000;
  const round = () => ({ id: String(id++), time: time += 78, slot: time * 2, shut: time * 2 - 20, lode: '0', rng: '7', winningSquare: 3, minted: '1000000000000', sol: Array(25).fill('40000000'), miners: [[f.address, '1000000000', '40000000']] });
  return { f, c, folk, time: () => time, go(ops = [], mail = []) { const r = round(); ops = [...ops, ...mail]; const posts = [...mail.map(op => ({ type: 'mail', op, time: r.time - 30 })), ...C.makeSwiftBlocks(f, r.id, ops, new Set(mail.map(C.opId)), c.id, true, c.big(c.height + 1) ? C.BIG_POST_BYTES : undefined).map(p => ({ ...C.decodePost(C.encodePost(p)), time: r.time + 9 }))]; return c.step(r, posts); } };
};
test('small posts stay the older kind, large ones use the newer kind, and both ask for no more than they need', async () => {
  const at = text => buildPost({ payer: k, inbox: k.address, text, blockhash: k.address }).bytes; assert.equal(at('A'.repeat(900))[0], 1); assert.equal(at('A'.repeat(1200))[0], 0x81); assert.ok(at('A'.repeat(3824)).length <= 4096); assert.throws(() => at('A'.repeat(3900)), /too long/);
  for (let n = 100; n < 3824; n += 4) { const b = at('A'.repeat(n)); assert.ok(b[0] === 1 ? b.length <= 1232 : b.length > 1180, `${n}: ${b.length}`); }
  const demo = new DemoSolana({ roundSecs: 9, seed: 'x' }); for (const n of [4, 800, 940, 944, 2000, 3824]) demo.accept(at('A'.repeat(n)).toString('base64')); assert.deepEqual(demo.posts.map(p => p.memo.length), [8, 806, 946, 950, 2007, 3831]); assert.deepEqual(demo.posts[5].inboxes, [k.address]);
  const bent = at('A'.repeat(2000)); bent[900] ^= 1; assert.throws(() => demo.accept(bent.toString('base64')), /signature/);
});
test('blocks: five times as many actions, only from the switch on, and nothing slips in before it', () => {
  const refs = 6000, ops = Array.from({ length: refs }, (_, i) => ({ kind: 'transfer', from: k.address, to: k.address, amount: 1n, nonce: i, sig: b58encode(Buffer.alloc(64, 1 + i % 200)) })), posted = new Set(ops.map(C.opId));
  const old = C.makeSwiftBlocks(k, '5', ops, posted, 'x', true), big = C.makeSwiftBlocks(k, '5', ops, posted, 'x', true, C.BIG_POST_BYTES), n = l => l.reduce((s, b) => s + b.refs.length, 0); assert.deepEqual([old.length, n(old), big.length, n(big)], [14, 1036, 14, 14 * 344]);
  for (const b of [...old, ...big]) { assert.deepEqual(C.decodePost(C.encodePost(b)), b); assert.ok(sizeOf(C.encodePost(b)) <= 4096); }
  const raw = Buffer.from(C.encodePost(big[0]), 'base64'); for (let i = 0; i < raw.length; i += 97) assert.equal(C.decodePost(raw.subarray(0, i).toString('base64')), null); const lies = Buffer.from(raw); lies.writeUInt16BE(65535, 46); assert.equal(C.decodePost(lies.toString('base64')), null);
  const w = world(6), pay = () => C.makeOp(w.f, { kind: 'transfer', to: k.address, amount: 1n, nonce: w.c.nonces.get(w.f.address) ?? 0 }, w.c.id, C.FEE, true); while (w.c.height < 3) w.go();
  const early = (h, from) => { const r = { id: String(100 + h - 1), time: w.time() + 78 }, op = pay(), posts = C.makeSwiftBlocks(w.f, r.id, [op], new Set(), w.c.id, true, C.BIG_POST_BYTES).map(p => ({ ...C.decodePost(C.encodePost(p)), time: r.time + 9 })); return w.c.sketch().step({ ...r, slot: r.time * 2, shut: r.time * 2 - 20, lode: '0', rng: '7', winningSquare: 3, minted: '1000000000000', sol: Array(25).fill('40000000'), miners: [[w.f.address, '1000000000', '40000000']] }, posts).producer; };
  assert.equal(early(4), null); assert.equal(w.go([pay()]).ops.length, 1); w.go(); assert.equal(w.c.height, 5); assert.equal(early(6), w.f.address); assert.equal(w.go([pay()]).ops.length, 1);
});
test('apps: larger pieces from the switch on, for the same price, and what was begun in small ones can be finished', () => {
  const wasm = fs.readFileSync(new URL('./apps/pond.wasm', import.meta.url)), w = world(8), op = (p, i = 0) => C.makeOp(w.f, { ...p, nonce: (w.c.nonces.get(w.f.address) ?? 0) + i }, w.c.id, C.FEE, true); w.c.balances.set(w.f.address, 1000n * U); w.c.supply += 1000n * U;
  const small = A.piecesOf(wasm), big = A.piecesOf(wasm, { size: A.BIG_PIECE }), sum = l => l.reduce((n, p) => n + p.amount, 0n); assert.ok(big.length < small.length); assert.equal(sum(small), sum(big)); assert.equal(small[0].code, big[0].code);
  const wide = big.find(p => p.data.length > 960); w.go(); w.go(); assert.throws(() => w.c.sketch().apply(op(wide)), /wrong size/); w.go([], [op(small[0])]); while (w.c.height < 8) w.go();
  w.go([], small.slice(1).map(op)); assert.equal(w.c.apps.size, 1); w.go([], big.map(op)); assert.equal(w.c.apps.size, 2);
  assert.ok(sizeOf(C.encodePost({ type: 'mail', op: op({ kind: 'upload', app: 4e9, open: true, code: 'a'.repeat(64), part: 1, parts: 2, data: 'ab'.repeat(A.BIG_PIECE), amount: 2_700_000n }) })) <= 4096);
});
test('checkpoints, copies and history in larger posts come out the same, and the small ones can still be read', () => {
  const w = world(1); w.go(); const bytes = crypto.randomBytes(300_000), id = w.c.id, order = l => [...l].sort(() => Math.random() - 0.5);
  for (const big of [false, true]) {
    const room = big ? C.BIG_POST_BYTES : C.MAX_POST_BYTES, copy = S.toPosts(k, id, 1000, 3, bytes, room); assert.ok(copy.every(x => sizeOf(x, 2) <= (big ? 4096 : 1232))); assert.equal(copy.length, Math.ceil(300_000 / (room - 105)) + 1);
    assert.ok(S.gather(order(copy).map(text => ({ text, time: 1 })), id)[0].bytes.equals(bytes));
    const h = H.toPosts(k, { from: 0, count: 100, start: 'ab'.repeat(32), end: 'cd'.repeat(32), bytes }, id, big), c = new H.Collector(id), got = order(h).reduce((g, x) => c.add(x, 5) ?? g, null); assert.ok(got?.bytes.equals(bytes)); assert.equal(H.headOf(h[0]).to, 100); assert.ok(h.every(x => sizeOf(x) <= (big ? 4096 : 1232)));
  }
});
test('a post that got lost is stamped anew, but only once Solana says that the old one can’t land any more', async () => {
  const l = new Ledger({ inbox: k.address, payer: k, rpc: 'http://127.0.0.1:1', rps: 1000 }), sent = []; let tall = 100, stamp = 0, lands = null, asked = 0; const real = Date.now; let skip = 0; Date.now = () => real() + skip;
  try {
    l.call = async (m, p) => { if (m === 'getLatestBlockhash') { stamp++; return { value: { blockhash: newKey().address, lastValidBlockHeight: stamp * 150 } }; } if (m === 'sendTransaction') { sent.push([p[0], stamp]); return 'x'; } if (m === 'getBlockHeight') { asked++; return tall; } if (m === 'getSignatureStatuses') { skip += 1000; if (skip > 40_000) tall = Math.max(tall, 160); return { value: p[0].map(() => (lands && lands() ? { err: null, confirmationStatus: 'confirmed' } : null)) }; } };
    lands = () => stamp === 2; await l.post('AAAA'); assert.equal(stamp, 2); assert.equal(new Set(sent.map(x => x[0])).size, 2); assert.ok(skip > 40_000, 'not before it was over'); assert.ok(asked > 0 && asked < 12);
    lands = null; tall = 1e9; l.hash = null; await assert.rejects(l.post('AAAA'), /did not confirm/);
  } finally { Date.now = real; }
});
test('two nodes and a newcomer through the switch', { timeout: 150_000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'big' }), rpc = await sol.listen(), nodes = [], timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } };
  const until = async (what, ok) => { for (let i = 0; i < 700; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('timed out: ' + what); };
  const dir = tmp(t), me = new Store(dir).wallets()[0], genesis = { ...C.makeGenesis({ founder: me.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing }), appsFrom: 1, games: false, bigFrom: 13 };
  const join = (d, full) => { const n = new FronkNode({ dir: d, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 120, log: () => {}, full }); nodes.push(n); n.start(); return n; };
  t.after(async () => { await Promise.all(nodes.map(n => n.stop())); sol.server.close(); }); const a = join(dir), b = join(tmp(t));
  await until('blocks', () => a.chain.height >= 5); const longest = () => Math.max(...sol.posts.map(p => p.memo.length)); assert.ok(longest() < 960); await until('the switch', () => a.chain.height >= 14 && b.chain.height >= 14 && a.chain.balance(me.address) > 30n * U);
  const wasm = fs.readFileSync(new URL('./apps/pond.wasm', import.meta.url)); await a.publish(me.address, wasm, { open: true }); await until('the app', () => b.chain.apps.size === 1); assert.ok(longest() > 1000, String(longest()));
  const late = join(tmp(t), true); await until('they catch up', () => late.chain.height > 24 && a.chain.height > 24 && b.chain.height > 24); const h = Math.min(...nodes.map(n => n.chain.height)); assert.equal(new Set(nodes.map(n => n.chain.blocks.find(x => x.height === h).fingerprint)).size, 1); assert.equal(late.chain.apps.size, 1);
});
