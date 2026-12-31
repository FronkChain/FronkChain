// What the review of 0.17.0 found, one by one, so that none of it comes back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import * as K from '../src/checkpoint.js';
import * as S from '../src/copies.js';
import { newKey, sha256, sign } from '../src/crypto.js';
import { parse, text } from '../src/notation.js';
import { FronkNode } from '../src/node.js';
import { openGateway } from '../src/gateway.js';
import { tower } from './tower.mjs';

const U = C.UNIT, crew = Array.from({ length: 4 }, newKey), round = (c, o = {}) => ({ id: String(c.nextRound), time: (c.last?.time ?? 1_800_000_000) + 78, rng: '5', slot: (c.height + 2) * 360, shut: (c.height + 2) * 360 - 60, lode: '0', winningSquare: 3, minted: '120000000000', sol: Array(25).fill('40000000'), miners: [], ...o });
const small = o => tower({ crew: () => crew, blocks: 60, ...o });

test('1: a block with a kind of action that older versions can’t read isn’t one before the switch, and is after it', () => {
  const k = newKey(), made = stackFrom => {
    const c = new C.Chain({ ...C.makeGenesis({ founder: k.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), appsFrom: 1, games: false, stackFrom }), op = C.makeOp(k, { kind: 'pause', app: 1, on: true, amount: 0n, nonce: 0 }, c.id, C.FEE, true), r = round(c);
    return c.step(r, C.makeSwiftBlocks(k, r.id, [op], new Set(), c.id, true).map(p => ({ ...C.decodePost(C.encodePost(p)), time: r.time + 1 }))).producer;
  };
  assert.equal(made(50), null); assert.equal(made(1), k.address);
});

test('2: a ledger with text where an amount should be is refused, though its fingerprint is right', async () => {
  let { c, genesis } = await small(); const as = change => { const s = parse(zlib.brotliDecompressSync(K.capture(c, 'x')).toString()); change(s); return () => K.restore(genesis, zlib.brotliCompressSync(Buffer.from(text(s)))); };
  assert.equal(as(() => {})().chain.fingerprint, c.fingerprint);
  const list = l => { for (const x of l) x[1] = String(x[1]); };
  for (const [name, f] of Object.entries({ pot: s => { s.pot = String(s.pot); }, history: s => s.history.forEach(list), one: s => { s.history[0][0][1] = String(s.history[0][0][1]); }, stake: s => list(s.stake), price: s => { s.stepsPrice = String(s.stepsPrice); }, balances: s => list(s.balances), locked: s => list(s.locked), supply: s => { s.supply = String(s.supply); } })) assert.throws(as(f), /where an amount should be/, name);
  // The other way around: a number in a list of notes that looks like one.
  ({ c, genesis } = await small({ blocks: 63 })); c.appData.set('1:aa', '4242'); c.fingerprint = c.seal(); assert.ok(as(() => {})()); assert.throws(as(s => { s.appData[0][1] = 4242n; }), /where an amount should be/);
  // And what the games left behind isn't covered by the fingerprint any more, so it has to be empty.
  for (const f of [s => { s.pet = { n: 1 }; }, s => { s.farms = [['a', 'b']]; }, s => { s.oven = [[1]]; }]) assert.throws(as(f), /no longer exists/);
});

test('2: covers and shelves of a shared copy are looked at the same way', async () => {
  const { c, genesis } = await tower({ crew: () => crew, blocks: 60, players: 200, size: 2000 }), spines = S.spines(c), cover = S.openCover(genesis, await S.packCover(c, spines)), shelves = await S.deal(c), no = shelves.findIndex(s => s.balances?.length);
  assert.ok(await S.openShelf(cover, no, await S.packShelf(shelves[no]))); assert.equal(await S.openShelf(cover, no, await S.packShelf({ ...shelves[no], balances: shelves[no].balances.map(([a, n]) => [a, String(n)]) })), null);
  const s = parse(S.coverText(c, spines)); s.history.forEach(h => h.forEach(x => { x[1] = String(x[1]); })); assert.throws(() => S.openCover(genesis, zlib.brotliCompressSync(Buffer.from(text(s)))), /where an amount should be/);
});

test('3 and 4: odd checkpoints and junk pieces, posted first, don’t keep anybody from the right one', async () => {
  const w = await small({ stackFrom: 40 }), { c, mail } = w, address = K.checkpointAddress(c.id), all = mail.get(address).map(m => ({ ...m })), known = { weights: new Map(crew.map(k => [k.address, 100n * U])), retired: false };
  const right = K.follow(all, w.genesis, c.id, known).newest; assert.equal(right.chain.height, 60);
  // For each checkpoint: a doctored one by a stranger, right before the real one, and junk under the label of every piece.
  const junk = [], bad = newKey();
  for (const m of all) {
    const b = Buffer.from(m.text, 'base64'), p = C.decodePost(m.text);
    if (b.subarray(0, 2).toString() === 'FG') for (let i = 0; i < 6; i++) junk.push({ text: K.packPiece(newKey(), b.subarray(2, 10), b.readUInt16BE(10), Buffer.from(`junk ${i}`)), time: m.time - 1 });
    if (p?.type === 'notice' && !p.parent) { const s = parse(zlib.brotliDecompressSync(K.capture(right.chain, 'x')).toString()); s.history.forEach(h => h.forEach(x => { x[1] = String(x[1]); })); const bytes = zlib.brotliCompressSync(Buffer.from(text(s))), hash = sha256(bytes), n = { type: 'notice', height: 60, count: Math.ceil(bytes.length / 600), hash: hash.toString('hex'), parent: null, by: bad.address };
      for (let i = 0; i < n.count; i++) junk.push({ text: K.packPiece(bad, hash, i, bytes.subarray(i * 600, i * 600 + 600)), time: m.time - 1 }); junk.push({ text: C.encodePost({ ...n, sig: sign(bad.seed, C.noticeText(n, c.id)) }), time: m.time - 1 }); }
  }
  assert.ok(junk.length > 5); const got = K.follow([...junk, ...all].sort((a, b) => a.time - b.time), w.genesis, c.id, known).newest; assert.equal(got.chain.fingerprint, right.chain.fingerprint); assert.equal(typeof got.chain.history[0][0][1], 'bigint', 'and it’s the real one');
  // Somebody who took one in before would have stopped at the next. Whatever we start from, one that can’t be weighed is passed over.
  const odd = { weights: new Map([[crew[0].address, '5'], [crew[1].address, 5n]]), retired: false }; assert.doesNotThrow(() => K.follow(all, w.genesis, c.id, odd)); assert.doesNotThrow(() => S.believe(all, w.genesis, c.id, odd));
});

test('4: a piece of a copy counts if its signature fits, however much junk came before it', () => {
  const k = newKey(), id = 'x', bytes = Buffer.from(Array.from({ length: 2000 }, (_, i) => i * 7 & 255)), real = S.toPosts(k, id, 10_000, 3, bytes).map(text => ({ text, time: 9 })), hash = sha256(bytes), junk = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 40; j++) junk.push({ text: K.packPiece(newKey(), hash, i, Buffer.from(`${j}`)), time: 1 });
  assert.deepEqual(S.gather([...junk, ...real], id).map(x => x.bytes.equals(bytes)), [true]);
  // Notes by strangers for the very same thing: a locker's is looked at first, so they can't be used up.
  const copied = Array.from({ length: 80 }, () => { const s = newKey(); return { text: S.toPosts(s, id, 10_000, 3, bytes).at(-1), time: 1 }; }); assert.equal(S.gather([...junk, ...copied, ...real], id, a => a === k.address).length, 1);
});

/** An app of about this size that can be asked something. `n` makes each a different one. */
function bulky(size, n) {
  const u = v => { const o = []; do { const b = v & 127; v >>>= 7; o.push(v ? b | 128 : b); } while (v); return o; }, sec = (id, b) => [id, ...u(b.length), ...b], body = [0]; let s = n * 7919 + 7;
  while (body.length < size - 90) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; body.push(0x41, ...u(s >>> 8 & 0x1fffff).map((x, i, l) => (i === l.length - 1 ? x & 63 : x)), 0x1a); } body.push(0x0b);
  const quick = [0, 0x0b], code = [3, ...u(body.length), ...body, quick.length, ...quick, quick.length, ...quick], name = t => [t.length, ...Buffer.from(t)];
  return Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, [1, 0x60, 0, 0]), ...sec(3, [3, 0, 0, 0]), ...sec(7, [2, ...name('call'), 0, 1, ...name('view'), 0, 2]), ...sec(10, code)]);
}
/** A chain with these programs on it already, and somebody with FRONK. */
function shop(programs, stackFrom = 1) {
  const k = newKey(), c = new C.Chain({ ...C.makeGenesis({ founder: k.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), appsFrom: 1, games: false, stackFrom }); c.step(round(c), []);
  for (const w of programs) { const b = A.squeezeCode(w), code = A.codeHash(b), no = ++c.appCount; c.appCode.set(code, b.toString('base64')); A.keepApp(c, { no, code, by: k.address, height: 1, wakes: 0, room: 0, open: false }); }
  return { c, k, call: (app, nonce, data = '', steps = 1000) => C.makeOp(k, { kind: 'call', app, data, steps, most: 1_000_000, amount: 0n, nonce }, c.id, C.FEE, true) };
}
test('6: the calls of one block use only so many different programs, each counted once', () => {
  const programs = Array.from({ length: 9 }, (_, i) => bulky(120_000, i + 1)), run = stackFrom => { const { c, call } = shop(programs, stackFrom); let n = 0, why = ''; for (let app = 1; app <= 9; app++) try { c.apply(call(app, n)); n++; } catch (e) { why ||= e.message; } if (n) { c.apply(call(1, n)); } return { n, why, c }; };
  const now = run(1), before = run(1000); assert.equal(before.n, 9, 'as it was until the switch'); assert.ok(now.n >= 4 && now.n < 9, `${now.n}`); assert.match(now.why, /no room left for another app/);
  now.c.step(round(now.c), []); assert.equal(now.c.codes.length, 0, 'the next block starts afresh');
  const twin = now.c.sketch(); twin.codes = [...twin.codes, ['x', 1]]; assert.equal(now.c.codes.length, 0);
});
test('6: asking another app something costs as much as getting it ready takes', () => {
  const bank = fs.readFileSync(new URL('./apps/bank.wasm', import.meta.url)), big = bulky(100_000, 3), used = stackFrom => { const { c, call } = shop([bank, big], stackFrom); c.apply(call(1, 0, Buffer.from([15, 2, 0]).toString('hex'), 1000)); const e = c.happened.at(-1); assert.equal(e.type, 'app', e.why); return e.steps; };
  assert.equal(used(1) - used(1000), big.length);
});

test('9: of a block that’s full of what apps say, only so much is kept, and the shortest first', () => {
  const l = n => [Array(n).fill('a').join('')], ev = [{ type: 'app', app: 1, logs: l(900) }, { type: 'app', app: 2, logs: l(A.LOG_ROOM - 1000) }, { type: 'app', app: 3, logs: l(A.LOG_ROOM) }, { type: 'pot' }, { type: 'app woke', app: 1, logs: l(50) }];
  A.trimLogs(ev); assert.deepEqual(ev.map(e => !!e.logs), [true, true, false, false, true]);
});

test('10: owners of party shares count by their list’s own fingerprint', async () => {
  const { c, genesis } = await small({ blocks: 63 }); assert.ok(C.LONG.includes('rosters')); const was = c.fingerprint; c.rosters.set(crew[0].address, `${crew[1].address}|10|${crew[2].address}:10`); c.fingerprint = c.seal(); assert.notEqual(c.fingerprint, was);
  assert.deepEqual([...K.restore(genesis, K.capture(c, 'x')).chain.rosters], [...c.rosters]); const spines = S.spines(c), cover = S.openCover(genesis, await S.packCover(c, spines)); assert.equal(cover.fingerprint, c.fingerprint); assert.equal(cover.rosters.size, 0, 'it’s on a shelf');
  const shelves = await Promise.all((await S.deal(c)).map(async (s, no) => S.openShelf(cover, no, await S.packShelf(s)))); assert.deepEqual([...S.fill(cover, shelves).rosters], [...c.rosters]);
});

test('8: visitors of an app’s website can’t take up all of a node’s time', async () => {
  let n = 0; const node = { chain: { height: 7 }, appView: () => { n++; const t = performance.now(); while (performance.now() - t < 700); return {}; }, explain: e => e.message }, s = await openGateway(node, { port: 0, app: 1, from: 'https://a.com' }), ask = headers => fetch(`http://127.0.0.1:${s.address().port}/view`, { headers });
  if (Date.now() % 60_000 > 48_000) await new Promise(r => setTimeout(r, 60_500 - Date.now() % 60_000)); // it counts by the minute
  try { assert.equal((await ask({ 'sec-fetch-site': 'cross-site' })).status, 403); assert.equal(n, 0); const codes = []; for (let i = 0; i < 12; i++) codes.push((await ask({ origin: 'https://a.com' })).status); assert.ok(codes.includes(429), codes.join()); assert.ok(n <= 10); } finally { s.close(); }
});

test('11: wrong codes from another program don’t keep the owner’s own browser out', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-door-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const node = new FronkNode({ dir, genesis: C.makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }), { code } = node.ticket;
  for (let i = 0; i < 8; i++) assert.throws(() => node.enter({ code: 'WRONG' }), /isn’t the code/); assert.throws(() => node.enter({ code: node.code }), /Too many/); assert.equal(node.enter({ code }).key, node.key); assert.throws(() => node.enter({ code }), /Too many/, 'it works once');
});
