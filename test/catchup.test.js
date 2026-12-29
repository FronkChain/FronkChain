// Catching up after missed rounds: the crowded Solana blocks are read whole, and rounds nobody needs any more are let go.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoSolana } from '../src/demo-solana.js';
import { OreReader } from '../src/ore.js';

test('a missed round reads the same with whole blocks, without them, and stops when nobody needs it', async () => {
  const s = new DemoSolana({ roundSecs: 2, seed: 'catch' }), rpc = await s.listen(), ore = () => new OreReader({ rpc, rps: 500 });
  await new Promise(r => setTimeout(r, 9000)); const b = await ore().board(), id = b.roundId - 2n;
  const plain = ore(), calls = []; plain.crowds = () => new Map(); const whole = ore(), call = whole.call.bind(whole); whole.call = (m, p, n) => { calls.push(m); return call(m, p, n); };
  const [x, y] = [await plain.readRound(id), await whole.readRound(id)]; assert.deepEqual(y, x); assert.ok(x.miners.length > 0);
  // A server that answers whole blocks with nonsense, or not at all, only costs time.
  for (const bad of [() => { throw new Error('no'); }, async () => null, async () => ({ transactions: [] })]) { const o = ore(), c = o.call.bind(o); o.call = (m, p, n) => (m === 'getBlock' ? bad() : c(m, p, n)); assert.deepEqual(await o.readRound(id), x); }
  // The next one starts from where the last one ended.
  assert.ok(whole.resets.has(id)); assert.equal((await whole.readRound(id + 1n)).id, (id + 1n).toString());
  let n = 0; assert.equal(await ore().readRound(id, 0, () => n++ < 1), null);
});

test('whole blocks are only read where miners crowd together, and at most six for a round', async () => {
  const o = new OreReader({ rpc: 'http://127.0.0.1:1', rps: 500 }), asked = []; o.call = async (m, [slot]) => { asked.push(slot); return { blockTime: 1, transactions: [] }; };
  const sigs = Array.from({ length: 12 }, (_, i) => Array.from({ length: i }, (_, k) => ({ slot: 100 + i, signature: `${i}-${k}` }))).flat(), m = o.crowds(sigs); await Promise.all(m.values());
  assert.deepEqual(asked.sort(), [106, 107, 108, 109, 110, 111]); assert.equal(o.crowds(sigs.filter(x => x.slot < 103)).size, 0);
});
