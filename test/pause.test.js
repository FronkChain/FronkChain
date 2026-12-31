// ORE's rounds are this chain's clock. When they stop, everything waits calmly, says so once, and goes on with the next round as if nothing had been.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as C from '../src/chain.js';
import { newKey } from '../src/crypto.js';
import { DemoSolana } from '../src/demo-solana.js';
import { FronkNode, Store } from '../src/node.js';
import { OreReader } from '../src/ore.js';

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-pause-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; }, wait = s => new Promise(r => setTimeout(r, s * 1000));
const SAYS = { over: /hasn’t drawn a winner/, idle: /waiting for somebody to mine/, solana: /Solana has stopped/, silent: /isn’t answering/ };
for (const how of Object.keys(SAYS)) test(`ORE stops (${how}): both nodes wait, say so once, and go on together`, { timeout: 180_000 }, async t => {
  const sol = new DemoSolana({ roundSecs: 2, seed: 'pause' + how }), rpc = await sol.listen(), timing = { standIn: [1, 1.7, 2.4], produceBy: 5, checkBy: 11, swift: { turns: [1, 2, 3], giveUp: 6, agree: 8, make: 12, lag: 0.5 } };
  const dir = tmp(t), me = new Store(dir).wallets()[0], genesis = C.makeGenesis({ founder: me.address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test', timing }), nodes = [], logs = [];
  t.after(async () => { if (sol.ice) sol.thaw(); await Promise.all(nodes.map(n => n.stop())); sol.server.close(); });
  const join = (d, i) => { const n = new FronkNode({ dir: d, genesis, ore: new OreReader({ rpc, rps: 5000 }), postRpc: rpc, postRps: 5000, poll: 120, log: x => logs[i].push(x) }); logs[i] = []; n.holdAfter = 6; nodes.push(n); n.start(); return n; }, until = async (what, ok) => { for (let i = 0; i < 700; i++) { if (ok()) return; await wait(0.1); } assert.fail('timed out: ' + what); };
  const a = join(dir, 0), b = join(tmp(t), 1), friend = b.wallets[0].address; await a.act({ kind: 'transfer', from: me.address, to: friend, amount: '200' }); await until('the friend is paid', () => b.chain.balance(friend) >= 200n * C.UNIT); await until('both are up to date', () => a.behind() <= 1 && b.behind() <= 1);
  sol.freeze(how); await until('they notice', () => a.hold() && b.hold()); const h = a.chain.height, posts = sol.posts.length; logs.forEach(l => { l.length = 0; });
  assert.match(a.status().message, SAYS[how]); assert.ok(a.status().paused && !a.status().error); assert.ok(a.view().status.paused, 'the page hears of it');
  if (how !== 'silent') await a.act({ kind: 'transfer', from: me.address, to: friend, amount: '7' }); // what somebody does now waits in line
  await wait(12); assert.equal(a.chain.height, h, 'no block without a round'); assert.ok(sol.posts.length - posts <= 3, `${sol.posts.length - posts} posts while there was nothing to do`); assert.ok(logs.every(l => l.length <= (how === 'silent' ? 6 : 1)), JSON.stringify(logs)); assert.ok(!logs.flat().some(x => x.startsWith('Problem') && how !== 'silent'), JSON.stringify(logs)); assert.ok(a.hold());
  // A node that is started in the middle of it understands as well
  if (how === 'over') { const c = join(tmp(t), 2); await until('a new one gets there', () => c.latest !== null && c.chain.height === h); await until('and sees that it’s ORE', () => c.hold()); assert.match(c.status().message, SAYS[how]); }
  sol.thaw(); await until('they go on', () => a.chain.height > h + 3 && b.chain.height > h + 3); assert.equal(a.hold(), null); assert.equal(a.status().paused, undefined);
  const both = Math.min(a.chain.height, b.chain.height), print = n => n.chain.blocks.find(x => x.height === both)?.fingerprint; assert.equal(print(a), print(b)); if (how !== 'silent') await until('what waited has arrived', () => b.chain.balance(friend) >= 207n * C.UNIT);
  assert.equal(logs[0].filter(x => /goes on, and so does|answers again/.test(x)).length, 1); assert.deepEqual(a.problems, {});
});

test('one question that Solana didn’t answer is no alarm, as long as the node keeps up', t => {
  const node = new FronkNode({ dir: tmp(t), genesis: C.makeGenesis({ founder: newKey().address, startRound: 1000, oreNetwork: 'test', postNetwork: 'test' }), ore: {}, postRpc: 'http://127.0.0.1:1', log: () => {} }), no = 'Solana RPC getSignaturesForAddress failed: rate limited';
  node.problems = { 'looking for other devices': no }; assert.deepEqual(node.status(), { error: true, message: 'Solana isn’t answering yet. Trying again' });
  node.latest = 999n; assert.deepEqual(node.status(), { message: 'Up to date', live: true }); node.problems['looking up Hard Hats'] = 'no answer'; assert.ok(node.status().live);
  node.latest = 1020n; assert.match(node.status().message, /^Catching up: block 0 of .*server is busy/); assert.ok(!node.status().error); node.problems.postage = 'The disk is full'; assert.deepEqual(node.status(), { error: true, message: 'The disk is full' });
});
