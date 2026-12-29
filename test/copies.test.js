// Checkpoints since STACK_FROM: updates that build on each other, and copies of the whole ledger that many lockers post together.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as C from '../src/chain.js';
import * as K from '../src/checkpoint.js';
import * as S from '../src/copies.js';
import { newKey } from '../src/crypto.js';
import { FronkNode } from '../src/node.js';
import { tower } from './tower.mjs';

const A = Array.from({ length: 6 }, newKey), B = Array.from({ length: 6 }, newKey), CROWD = { players: 300, busy: h => (h > 2500 ? 3 : 0), size: 10_000, crew: () => A };
/** Newcomers with starting points from these blocks end up with the very same ledger, and can fill in the last two hundred blocks. */
async function joins(w, anchors, most = Infinity) {
  for (const a of anchors) {
    const n = w.newcomer(a), { newest } = await n.findCheckpoint(); assert.equal(newest?.chain.fingerprint, w.c.fingerprint, `from ${a}`); assert.ok(n.read <= most, `read ${n.read}`);
    assert.deepEqual([...newest.chain.balances].sort(), [...w.c.balances].sort()); n.read = 0; assert.equal((await n.findCheckpoint()).newest.chain.height, w.c.height); assert.ok(n.read < 60);
    n.chain = newest.chain; const steps = (await n.findCheckpoint(w.c.height - 200, null)).steps.map(s => s.chain.height); assert.ok(steps[0] <= w.c.height - 200 && steps.at(-1) === w.c.height && steps.length >= 20, steps.join());
  }
}
test('a newcomer gets there from one shared copy and a few updates, though every locker was replaced within hours', { timeout: 200_000 }, async () => {
  await joins(await tower({ ...CROWD, blocks: 12_470, crew: h => A.map((k, i) => (h > 11_300 + i * 30 ? B[i] : k)) }), [12_400, 11_200, 990], 1700);
});
test('copies that nobody finished and checkpoints that nobody posted only cost a detour', { timeout: 200_000 }, async () => {
  await joins(await tower({ ...CROWD, blocks: 13_470, skip: h => h === 12_000 || h === 13_100 || h === 13_460 }), [13_400, 990], 700);
  await joins(await tower({ ...CROWD, blocks: 21_470, incomplete: (h, no) => h === 20_000 && no === 7 }), [21_400, 9000], 1000);
});
test('from before the switch to after it, and with a ledger that stays small', { timeout: 400_000 }, async () => {
  for (const blocks of [4210, 4990, 5010, 7470, 11_000]) await joins(await tower({ ...CROWD, blocks, stackFrom: 4200 }), [blocks - 10, 990]);
  for (const blocks of [6010, 6990, 7010, 11_010]) await joins(await tower({ ...CROWD, blocks, stackFrom: 6000 }), [blocks - 10, 990]);
  await joins(await tower({ ...CROWD, blocks: 11_470, size: 1e9 }), [11_400, 990], 400);
});
test('junk at every address, from somebody who made up lockers of their own, changes nothing', { timeout: 200_000 }, async () => {
  const w = await tower({ ...CROWD, blocks: 12_470 }), bad = newKey(), { c } = w, all = K.LEVELS.map(l => K.levelAddress(c.id, l));
  for (const h of [10_000, 11_000, 12_000, 12_100, 20_000]) {
    const f = c.sketch(); Object.assign(f, { height: h, votes: [], locked: new Map([[bad.address, 100n * C.UNIT]]), history: Array(5).fill([[bad.address, 100n * C.UNIT]]) }); f.balances.set(bad.address, 9_999_999n * C.UNIT); f.fingerprint = f.seal(); const spines = S.spines(f);
    for (const t of [...S.toPosts(bad, c.id, h, S.COVER, await S.packCover(f, spines)), C.encodePost(C.makeAgree(bad, { height: h, fingerprint: f.fingerprint }, c.id))]) w.say(all, t, w.time());
    const real = K.asBase({ hash: 'x', chain: c, fullAt: 0 }), up = K.pack(bad, f, null, real, 1); for (const t of [...up.pieces, up.notice]) w.say(all, t, w.time());
  }
  for (let no = 0; no < 64; no++) for (const t of S.toPosts(bad, c.id, 10_000, no, await S.packShelf({ balances: [[bad.address, 5n]] }))) w.say([S.copyAddress(c.id, 10_000)], t, w.time() - 3e5);
  for (const l of w.mail.values()) l.sort((a, b) => a.time - b.time); await joins(w, [12_400, 11_100, 990]);
});
test('the lockers share the work of posting a copy, notice wrong parts, and go on after a restart', { timeout: 200_000 }, async t => {
  let at = null; const w = await tower({ ...CROWD, blocks: 10_030, incomplete: () => true, on: c => { if (c.height === 10_000) at = { chain: c.sketch(), spines: S.spines(c) }; } }), { c } = w, address = S.copyAddress(c.id, 10_000), mail = w.mail, posts = [];
  assert.equal(mail.get(address), undefined); let now = at.chain.last.time + 200, sent = 0;
  const node = who => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-share-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const n = new FronkNode({ dir, genesis: w.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); Object.assign(n, { chain: c, wallets: who, sol: 5, clock: () => now, resumed: true, mayUse: () => true });
    n.ledger = { read: async after => { const l = mail.get(address) ?? [], i = after ? l.findIndex(m => m.signature === after) + 1 : 0; return l.slice(i); }, post: async (text, places) => { sent++; w.say(places, text, now); posts.push(who[0].address); } }; n.share(at.chain, at.spines); return n;
  };
  const nodes = A.map(k => node([k])), bad = newKey(); for (const x of S.toPosts(bad, c.id, 10_000, 3, await S.packShelf({ balances: [[bad.address, 5n]] }))) w.say([address], x, now);
  const turn = async list => { for (let k = 0; k < 70; k++) { let any = false; for (const n of list) any = (await n.passLedger()) || any; if (!any) return; } };
  await turn(nodes.slice(0, 5)); const first = sent; assert.ok(first > 50 && first < 64 * 12, `${first} posts`); assert.ok(new Set(posts).size === 5, 'everybody did some');
  assert.ok(nodes[0].sharing, 'the sixth one is offline, so its parts are missing'); now += 4 * 3600; await turn(nodes.slice(0, 5)); assert.equal(nodes[0].sharing, null, 'others did them later'); assert.deepEqual(nodes[0].store.read('shared.json', {}), { height: 10_000 });
  await joins(w, [10_020], 1200);
  // One that was off in the meantime goes by the file it saved, and sees that there's nothing left to do.
  const late = node([A[5]]); late.sharing = null; late.resumed = false; fs.mkdirSync(late.store.file('states')); fs.writeFileSync(path.join(late.store.file('states'), '10000.br'), await S.save(at.chain, 'x')); const was = sent; await late.passLedger(); assert.equal(sent, was); assert.equal(late.sharing, null);
});
test('an old block can still be looked up: from a shared copy and the updates of each thousand blocks', { timeout: 100_000 }, async () => {
  const prints = new Map(), w = await tower({ ...CROWD, blocks: 12_470, on: c => { if (c.height % 1000 === 0) prints.set(c.height, [c.fingerprint, c.last.time]); } }), { stacked } = await import('../src/lookup.js'), at = new Map([...w.mail].map(([a, l]) => [a, l.map((m, i) => ({ ...m, i }))])), all = [...at.values()].flat();
  const ledger = { signatureAt: async time => ({ time }), page: async (address, before) => { const l = (at.get(address) ?? []).filter(m => (before.time !== undefined ? m.time <= before.time : m.i < before.i)).slice(-1000).reverse(); return { texts: l.map(m => m.text), times: l.map(m => m.time), next: l.length === 1000 ? { i: l.at(-1).i } : null }; } }; assert.ok(all.length);
  for (const base of [10_000, 11_000, 12_000]) {
    const [print, time] = prints.get(base), [got] = await stacked(ledger, w.genesis, w.c.id, base, new Set(['00'.repeat(32), print]), time + 90, { height: w.c.height, time: w.time() }, 79); assert.equal(K.restore(w.genesis, got.bytes).chain.fingerprint, print, String(base));
  }
  assert.deepEqual(await stacked(ledger, w.genesis, w.c.id, 11_000, new Set(['00'.repeat(32)]), prints.get(11_000)[1], { height: w.c.height, time: w.time() }, 79), [], 'nothing leads to what never was');
});
test('a ledger saved shelf by shelf comes back the same, and a changed one is refused', { timeout: 60_000 }, async () => {
  const w = await tower({ ...CROWD, blocks: 3010 }), { c, genesis } = w, bytes = await S.save(c, 'here'), got = K.restore(genesis, bytes); assert.equal(got.cursor, 'here'); assert.equal(got.chain.fingerprint, c.fingerprint); assert.equal(K.restore(genesis, S.saveNow(c, 'x')).chain.fingerprint, c.fingerprint); assert.equal(K.restore(genesis, K.capture(c, 'x', true)).chain.fingerprint, c.fingerprint);
  const worse = c.sketch(); worse.balances.set(A[0].address, 1n); worse.supply = [...worse.balances.values()].reduce((a, b) => a + b, 0n); await assert.rejects(async () => K.restore(genesis, await S.save(worse, 'x'))); assert.throws(() => K.restore(genesis, bytes.subarray(0, bytes.length - 9)));
  const spines = S.spines(c), cover = S.openCover(genesis, await S.packCover(c, spines)), shelves = await S.deal(c), full = shelves.findIndex(s => s.balances?.length > 1);
  assert.ok(await S.openShelf(cover, full, await S.packShelf(shelves[full]))); for (const f of [s => { s.balances[0][1] += 1n; }, s => { s.balances.pop(); }, s => { s.balances.push(shelves[(full + 1) % 64].balances[0]); }]) { const s = { ...shelves[full], balances: shelves[full].balances.map(x => [...x]) }; f(s); assert.equal(await S.openShelf(cover, full, await S.packShelf(s)), null); }
});
