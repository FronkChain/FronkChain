// Invites: some FRONK in a wallet of its own, and a code that opens it.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as C from '../src/chain.js';
import { DemoSolana } from '../src/demo-solana.js';
import { keyOf, readCode, writeCode } from '../src/invites.js';
import { FronkNode, Store } from '../src/node.js';
import { OreReader } from '../src/ore.js';

const U = C.UNIT, tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-inv-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
test('codes are read however they were typed, and typing mistakes are caught', () => {
  let slips = 0, tried = 0;
  for (let i = 0; i < 300; i++) {
    const s = i ? crypto.randomBytes(16) : Buffer.alloc(16), code = writeCode(s);
    assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
    for (const x of [code, code.toLowerCase(), ` ${code}\n`, code.replaceAll('-', ''), code.replaceAll('-', ' '), code.replaceAll('0', 'O').replaceAll('1', 'l'), `Here are 5 FRONK for you.\n1. Download it: https://github.com/FronkChain/FronkChain/releases/latest\n3. Paste this code:\n${code}\n\nIt’s a test version`]) assert.deepEqual(readCode(x), s, x);
    const at = i % 34, wrong = [...code]; if (wrong[at] !== '-' && wrong[at] !== undefined) { wrong[at] = wrong[at] === '7' ? '8' : '7'; tried++; if (readCode(wrong.join(''))) slips++; }
  }
  assert.ok(slips <= tried / 50, `${slips} of ${tried} typing mistakes got through`);
  for (const x of ['', null, undefined, {}, 'hello', 'A'.repeat(27), 'Z'.repeat(28), 'A'.repeat(1e5)]) assert.equal(readCode(x), null);
  const s = crypto.randomBytes(16); assert.notEqual(keyOf(s, 'one').address, keyOf(s, 'two').address, 'another chain, another wallet');
});
test('from one node to another, taken back, used twice, and with a password on', { timeout: 200_000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'inv' }), rpc = await sol.listen(), nodes = [], timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } };
  const until = async (what, ok) => { for (let i = 0; i < 600; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('timed out: ' + what); };
  const dir = tmp(t), me = new Store(dir).wallets()[0], genesis = { ...C.makeGenesis({ founder: me.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing }), appsFrom: 1, games: false, stackFrom: 5 };
  const join = d => { const n = new FronkNode({ dir: d, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 120, log: () => {} }); nodes.push(n); n.start(); return n; };
  t.after(async () => { await Promise.all(nodes.map(n => n.stop())); sol.server.close(); });
  const a = join(dir); await until('blocks', () => a.chain.height > 3);
  for (const amount of ['0', '0.05', '100.000001', '-1', 'x', '1e2']) await assert.rejects(a.invites.make({ from: me.address, amount }), Error, amount);
  await assert.rejects(a.invites.make({ from: C.makeGenesis.name, amount: '1' }));
  const one = await a.invites.make({ from: me.address, amount: '7' }), two = await a.invites.make({ from: me.address, amount: '3' });
  assert.equal(a.invites.code(one.address).code, one.code, 'it can be shown again'); assert.ok(!JSON.stringify(a.invites.view()).includes(one.code));
  // A friend starts from nothing and types the code before that node knows anything.
  const b = join(tmp(t)), friend = b.wallets[0].address; await assert.rejects(b.invites.accept({ code: 'nope', to: friend }), /complete code/); await b.invites.accept({ code: `hi! ${one.code} bye`, to: friend });
  await assert.rejects(b.invites.accept({ code: one.code, to: friend }), /already being used/);
  await until('it arrives', () => b.chain.balance(friend) === 7n * U); await until('both know', () => b.invites.view().got[0].over === 'got' && a.invites.view().sent.at(-1).over === 'used');
  const x = a.invites.view().sent.at(-1); assert.equal(x.by.address, friend); assert.ok(a.notices().some(n => n.kind === 'invited' && n.amount === '7' && n.by.address === friend)); assert.ok(!a.store.file || !fs.readFileSync(path.join(dir, 'invites.json'), 'utf8').includes(Buffer.from(readCode(one.code)).toString('hex')), 'a used code isn’t kept');
  // With a password the open one is locked up, and it still works afterwards.
  a.setPassword({ next: 'a long password' }); const secret = Buffer.from(readCode(two.code)).toString('hex'), file = () => fs.readFileSync(path.join(dir, 'invites.json'), 'utf8');
  assert.ok(!file().includes(secret) && a.invites.code(two.address).code === two.code); a.setPassword({ password: 'a long password', next: '' }); assert.ok(file().includes(secret)); a.setPassword({ next: 'another password' });
  await until('it’s there', () => a.chain.balance(two.address) > 0n); const had = a.chain.balance(me.address) + a.chain.waitingSum(me.address); await a.invites.takeBack({ address: two.address }); await assert.rejects(a.invites.takeBack({ address: two.address }));
  await until('it comes back', () => a.invites.view().sent.find(y => y.address === two.address).over === 'back'); assert.ok(a.chain.balance(me.address) + a.chain.waitingSum(me.address) >= had + 3n * U);
  // Used codes, and ones that never held anything.
  const gone = await b.invites.accept({ code: two.code, to: friend }); await until('nothing on it', () => b.invites.view().got.at(-1).over === 'gone'); assert.ok(gone);
  const total = [...a.chain.balances.keys()].filter(k => k === one.address || k === two.address).reduce((n, k) => n + a.chain.balance(k), 0n); assert.equal(total, 0n);
});
