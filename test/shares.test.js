// What ORE Party's parties mine counts as mined by whoever owns the shares (src/shares.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as C from '../src/chain.js';
import * as H from '../src/history.js';
import * as K from '../src/checkpoint.js';
import * as S from '../src/shares.js';
import { b58decode, b58encode, findPda, newKey, sha256, sign } from '../src/crypto.js';
import { FronkNode } from '../src/node.js';

const U = C.UNIT, CORE = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', key = n => newKey(sha256(`shares test ${n}`)), some = n => findPda([Buffer.from(String(n))], S.PARTY_PROGRAM);
const [ana, ben, cat, dan] = ['ana', 'ben', 'cat', 'dan'].map(key), P = some('party one'), Q = some('party two'), lone = some('nobody can use this');
/** Solana, as far as this needs it. */
function solana() {
  const at = new Map(), put = (a, owner, bytes) => at.set(a, { owner, data: [bytes.toString('base64'), 'base64'] }), share = (id, party, owner) => { const b = Buffer.alloc(96); b58decode(party).copy(b, 0); b58decode(owner).copy(b, 32); put(id, S.PARTY_PROGRAM, b); };
  for (const p of [P, Q]) put(p, S.PARTY_PROGRAM, Buffer.alloc(160));
  // Party one: Ana has two, Ben has one by way of an NFT, Cat has one that goes with a share of party two, and one belongs to no wallet.
  const nft = some('nft'), hat = some('hat'); put(nft, CORE, Buffer.concat([Buffer.from([1]), b58decode(ben.address), Buffer.alloc(40)])); share(hat, Q, cat.address);
  share(some('s1'), P, ana.address); share(some('s2'), P, ana.address); share(some('s3'), P, nft); share(some('s4'), P, hat); share(some('s5'), P, lone); share(some('s6'), Q, dan.address);
  const call = async (method, [first, o]) => {
    if (method === 'getMultipleAccounts') return { value: first.map(a => { const x = at.get(a); return x ? { owner: x.owner, data: [Buffer.from(x.data[0], 'base64').subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length).toString('base64'), 'base64'] } : null; }) };
    assert.equal(method, 'getProgramAccounts'); const size = o.filters[0].dataSize, cut = b => b.subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length);
    return [...at].filter(([, x]) => x.owner === S.PARTY_PROGRAM).map(([pubkey, x]) => [pubkey, Buffer.from(x.data[0], 'base64')]).filter(([, b]) => b.length === size).map(([pubkey, b]) => ({ pubkey, account: { owner: S.PARTY_PROGRAM, data: [cut(b).toString('base64'), 'base64'] } }));
  };
  return { call, share };
}
const LOCK = [key('l1'), key('l2'), key('l3'), key('l4')];
/** Blocks up to `to`. `say(chain)` gives the extra posts once block 30 is there, as [post, seconds after its round]. */
async function run(t, { to = 42, say = async () => [], stackFrom = 1, locks = [40n, 30n, 20n, 10n], sol, again, order = x => x } = {}) {
  const founder = key('founder'), genesis = { ...C.makeGenesis({ founder: founder.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1, stackFrom }, c = new C.Chain(genesis);
  LOCK.forEach((k, i) => { c.locked.set(k.address, locks[i] * U); c.supply += locks[i] * U; c.nonces.set(k.address, 1); }); c.nonces.set(ana.address, 1); c.balances.set(ana.address, 0n);
  let time = 1_800_000_000, later = []; const first = H.opening(c), start = c.sketch(), prints = new Map(), blocks = [], before = new Map();
  while (c.height < to) {
    const h = c.height + 1, miners = [[S.vaultOf(P), '3000000000', '0'], [S.vaultOf(Q), '1000000000', '0'], [dan.address, '1000000000', '0']].sort((a, b) => (a[0] < b[0] ? -1 : 1)), round = { id: String(c.nextRound), time: time += 79, rng: String(h * 7919 + 3), winningSquare: h % 25, minted: '120000000000', sol: ['5000000000', ...Array(24).fill('0')], miners, slot: h * 360, shut: h * 360 - 90, lode: '0' };
    const cut = time + 45, posts = order(later.filter(p => p.time <= cut)); later = later.filter(p => p.time > cut); for (const a of [S.vaultOf(P), S.vaultOf(Q), ana.address, ben.address, cat.address, dan.address]) before.set(a, c.balance(a) + c.waitingSum(a));
    const made = c.step(round, posts); for (const v of c.votes) prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } }); blocks.push({ round, posts, made, cut: made.cut ?? c.last.cut });
    if (h % 10 === 0 && c.votes.length) { const v = c.votes.at(-1); for (const k of LOCK) if (v.weights.some(([a]) => a === k.address)) later.push({ ...C.makeAgree(k, { height: h, fingerprint: c.fingerprint }, c.id), time: time + 50 }); }
    if (h === 30) for (const [p, after] of await say(c, c.sketch(), sol)) later.push({ ...p, time: time + after });
    if (h === 50 && again) for (const [p, after] of await again(c)) later.push({ ...p, time: time + after });
    const e = made.events.filter(x => x.type === 'party shared'); if (e.length) { t.shared = e; t.before = new Map(before); t.at = h; }
  }
  return { c, genesis, blocks, first, start, prints };
}
const vote = (c, k, lists, height = 30) => { const p = { type: 'shares', height, by: k.address, lists }; return { ...p, sig: sign(k.seed, S.votedText(p, c.id)) }; };
const deliver = (c, k, list, height = 30) => S.cutList(list).map(x => { const p = { type: 'owners', height, label: S.labelOf(list), ...x, by: k.address }; return { ...p, sig: sign(k.seed, S.ownersText(p, c.id)) }; });
const wire = p => { const q = C.decodePost(C.encodePost(p)); assert.deepEqual(q, p); return q; };

test('who owns the shares: wallets, NFTs, shares that go with others, and one that nobody can use', async () => {
  const { c } = await run({}, { to: 30 }), lists = (await S.lookUp(c, solana().call)).map(S.readOwners), one = lists.find(l => l.party === P);
  assert.equal(lists.length, 2); assert.equal(one.total, 5); assert.deepEqual(new Map(one.owners), new Map([[ana.address, 2], [ben.address, 1], [cat.address, 1]]));
});
test('two thirds agree: what had piled up goes to the owners, and every round from then on they earn it as if they had mined it', async () => {
  const say = async c => { const l = await S.lookUp(c, solana().call), labels = l.map(S.labelOf); return [...LOCK.slice(0, 3).map(k => [wire(vote(c, k, labels)), 60]), ...l.flatMap(x => deliver(c, LOCK[1], x).map(p => [wire(p), 90]))]; };
  const t = {}, w = await run(t, { say }), { c } = w, short = await run({}, { say, to: t.at }), then = short.c, vault = S.vaultOf(P);
  assert.equal(t.shared?.length, 2); const e = t.shared.find(x => x.party === P), pool = BigInt(e.pool); assert.ok(pool > 0n && e.first);
  assert.deepEqual([S.shareIn(e, ana.address).amount, S.shareIn(e, ben.address).amount, S.shareIn(e, dan.address)], [pool * 2n / 5n, pool / 5n, null]);
  // The next round: party one put in 3 of 5 SOL and has five shares, so one share is 3/25 of what miners get.
  const { reward } = w.blocks.at(-1).made, part = reward / 2n * 3n / 25n, paid = new Map(w.blocks.at(-1).made.paid.filter(p => p[1] === 'mining').map(p => [p[0], p[2]]));
  const near = (a, b) => assert.ok(a - b <= 1n && b - a <= 1n, `${a} and ${b}`); near(paid.get(ana.address), 2n * part); near(paid.get(ben.address), part); near(paid.get(cat.address), part + reward / 2n / 10n); near(paid.get(vault), part);
  near(paid.get(dan.address), reward / 2n * 3n / 10n); // his own SOL and one of the two shares in party two; Cat has the other
  assert.equal(c.waitingSum(ana.address), 0n); assert.ok(c.balance(ana.address) > then.balance(ana.address)); assert.ok(c.waitingSum(ben.address) > then.waitingSum(ben.address));
  assert.equal([...c.balances.values(), ...c.locked.values()].reduce((a, b) => a + b, 0n) + [...c.waiting.keys()].reduce((n, a) => n + c.waitingSum(a), 0n), c.supply, 'nothing appears or disappears');
  // Rebuilt from a piece of history without any of the signatures, from a full checkpoint, and from an update.
  const packed = await H.pack(w.first, w.blocks, w.prints, c.id), copy = w.start.sketch(); H.playBack(copy, packed, c.fingerprint); assert.deepEqual([...copy.rosters], [...c.rosters]);
  const { save } = await import('../src/copies.js'); for (const b of [K.capture(c, 'x'), await save(c, 'x')]) { const back = K.restore(w.genesis, b).chain; assert.equal(back.fingerprint, c.fingerprint); assert.deepEqual([...back.rosters].sort(), [...c.rosters].sort()); }
  const at30 = (await run({}, { to: 30 })).c, at40 = (await run({}, { say, to: 40 })).c, base = K.asBase({ hash: 'x', chain: at30, fullAt: 30 }), up = K.applyUpdate(w.genesis, base, K.captureUpdate(base, at40, 'x')).chain; assert.equal(up.fingerprint, at40.fingerprint); assert.equal(up.rosters.size, 2);
  const lie = w.blocks.map(b => ({ ...b, made: { ...b.made, events: b.made.events.map(x => (x.type === 'party shared' ? { ...x, list: S.writeOwners({ party: P, total: 1, owners: [[dan.address, 1]] }).toString('base64') } : x)) } }));
  const false_ = await H.pack(w.first, lie, w.prints, c.id); assert.throws(() => H.playBack(w.start.sketch(), false_, c.fingerprint));
});
test('a sold share: nothing changes about the rounds before, the new owner earns from then on, and lists that are right are left alone', async () => {
  const world = solana(), all = async c => { const l = await S.lookUp(c, world.call); return [...LOCK.map(k => [vote(c, k, l.map(S.labelOf), c.height), 60]), ...l.flatMap(x => deliver(c, LOCK[1], x, c.height).map(p => [p, 90]))]; };
  let seen = null; const t = {}, w = await run(t, { to: 62, say: all, again: async c => { seen = await S.lookUp(c, world.call); assert.equal(seen.length, 0, 'nothing to say when nothing changed'); world.share(some('s1'), P, dan.address); return all(c); } });
  assert.ok(seen); assert.equal(t.shared.length, 1); assert.equal(t.shared[0].first, false); assert.equal(t.shared[0].amount, '0');
  const got = (i, a) => w.blocks[i - 1].made.paid.find(p => p[0] === a && p[1] === 'mining')?.[2] ?? 0n, h = t.at; assert.equal(got(h, ana.address), got(h - 5, ana.address)); assert.ok(got(h + 1, ana.address) * 2n - got(h, ana.address) <= 1n); assert.ok(got(h + 1, dan.address) > got(h, dan.address));
  assert.ok(w.c.balance(ana.address) > t.before.get(ana.address), 'what she earned stays hers');
});
test('no money moves without two thirds, in time, with the whole list and real signatures', async () => {
  const L = async c => S.lookUp(c, solana().call), mine = S.writeOwners({ party: P, total: 1, owners: [[dan.address, 1]] }), label = S.labelOf(mine), stranger = key('stranger');
  const tries = {
    'too few': async c => { const l = await L(c); return [...LOCK.slice(1).map(k => [vote(c, k, l.map(S.labelOf)), 60]), ...l.flatMap(x => deliver(c, LOCK[1], x).map(p => [p, 90]))]; },
    'too late to vote': async c => { const l = await L(c); return [...LOCK.map(k => [vote(c, k, l.map(S.labelOf)), 181]), ...l.flatMap(x => deliver(c, LOCK[1], x).map(p => [p, 190]))]; },
    'the list came too late': async c => { const l = await L(c); return [...LOCK.map(k => [vote(c, k, l.map(S.labelOf)), 60]), ...l.flatMap(x => deliver(c, LOCK[1], x).map(p => [p, 271]))]; },
    'no list': async c => { const l = await L(c); return LOCK.map(k => [vote(c, k, l.map(S.labelOf)), 60]); },
    'another list': async c => { const l = await L(c); return [...LOCK.map(k => [vote(c, k, l.map(S.labelOf)), 60]), ...deliver(c, LOCK[1], mine).map(p => [{ ...p, label: S.labelOf(l[0]) }, 90]), ...deliver(c, LOCK[1], mine).map(p => [p, 90])]; },
    'made-up votes': async c => [...LOCK.map(k => [{ ...vote(c, stranger, [label]), by: k.address }, 60]), ...deliver(c, LOCK[3], mine).map(p => [p, 90])],
    'a stranger posts it': async c => [...LOCK.map(k => [vote(c, k, [label]), 60]), ...deliver(c, stranger, mine).map(p => [p, 90])],
    'one locker says it often': async c => [...Array.from({ length: 9 }, (_, i) => [vote(c, LOCK[0], [label, label]), 60 + i]), ...deliver(c, LOCK[0], mine).map(p => [p, 90])],
    'not a party with anything': async c => { const x = S.writeOwners({ party: dan.address, total: 1, owners: [[dan.address, 1]] }); return [...LOCK.map(k => [vote(c, k, [S.labelOf(x)]), 60]), ...deliver(c, LOCK[1], x).map(p => [p, 90])]; },
    'for another block': async c => [...LOCK.map(k => [vote(c, k, [label], 50), 60]), ...deliver(c, LOCK[1], mine, 50).map(p => [p, 90])],
    'the outcome itself, sent by somebody': async () => [[{ type: 'shared', height: 30, list: mine.toString('base64') }, 90]],
  };
  for (const [what, say] of Object.entries(tries)) { const t = {}; const { c } = await run(t, { say }); assert.equal(t.shared, undefined, what); assert.equal(c.balance(dan.address), 0n, what); }
  const t = {}; await run(t, { stackFrom: 1000, say: async c => { const l = await L(c); return [...LOCK.map(k => [vote(c, k, l.map(S.labelOf)), 60]), ...l.flatMap(x => deliver(c, LOCK[1], x).map(p => [p, 90]))]; } }); assert.equal(t.shared, undefined, 'before the switch');
});
test('a locker who says two things at once can’t make nodes disagree, whatever order the posts come in', async () => {
  const say = async c => { const l = await S.lookUp(c, solana().call), labels = l.map(S.labelOf), junk = '00'.repeat(20), pieces = l.flatMap(x => deliver(c, LOCK[1], x)); const bad = pieces.map(p => { const q = { ...p, chunk: Buffer.from('nonsense').toString('base64') }; return { ...q, sig: sign(LOCK[1].seed, S.ownersText(q, c.id)) }; });
    return [[vote(c, LOCK[0], labels), 60], [vote(c, LOCK[0], [junk]), 60], [vote(c, LOCK[1], labels), 60], [vote(c, LOCK[2], labels), 61], ...pieces.map(p => [p, 90]), ...bad.map(p => [p, 90])]; };
  const seen = new Set(); for (const order of [x => x, x => [...x].reverse(), x => [...x].sort((a, b) => (sha256(a.sig) < sha256(b.sig) ? -1 : 1))]) seen.add((await run({}, { say, order })).c.fingerprint); assert.equal(seen.size, 1);
});
test('lists have one way to be written, and anything else is refused', () => {
  const good = S.writeOwners({ party: P, total: 3, owners: [[ana.address, 1], [ben.address, 2]] }); assert.equal(S.readOwners(good).owners.length, 2);
  const parts = [good.subarray(0, 36), good.subarray(36, 72), good.subarray(72)]; for (const b of [good.subarray(1), Buffer.concat([parts[0], parts[2], parts[1]]), Buffer.concat([parts[0], parts[1], parts[1]]), Buffer.concat([good, Buffer.alloc(36)]), S.writeOwners({ party: P, total: 2, owners: [[ana.address, 3]] }), good.subarray(0, 32), Buffer.alloc(0)]) assert.equal(S.readOwners(b), null);
  for (const tag of ['FV', 'FO']) for (let n = 0; n < 200; n += 7) C.decodePost(Buffer.concat([Buffer.from(tag), Buffer.alloc(n, 255)]).toString('base64'));
});
test('the nodes do it by themselves: each votes once, one posts the lists, and one that’s away doesn’t matter', async t => {
  const all = {}, posts = []; let asked = 0;
  const say = async (c, at) => {
    const v = at.votes.at(-1); let now = at.last.time + 50; const inbox = [];
    const nodes = LOCK.slice(0, 3).map(k => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-owners-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const n = new FronkNode({ dir, genesis: c.genesis, ore: null, postRpc: 'http://127.0.0.1:1', log: () => {} }); Object.assign(n, { chain: c, wallets: [k], sol: 5, clock: () => now, resumed: true, mayUse: a => a === k.address, inbox, ore: { partyLists: chain => { asked++; return S.lookUp(chain, solana().call); } } });
      n.milestones.set(30, { chain: at, cursor: null, vote: v }); n.ledger = { post: async text => { const post = C.decodePost(text); inbox.push({ post, time: now, signature: String(inbox.length) }); posts.push([post, now - at.last.time]); } }; return n; });
    for (; now < v.makeBy; now += 5) for (const n of nodes) await n.shareWithOwners(); return posts;
  };
  await run(all, { say }); assert.equal(all.shared?.length, 2); assert.equal(asked, 3); assert.equal(posts.filter(([p]) => p.type === 'shares').length, 3); assert.equal(posts.filter(([p]) => p.type === 'owners').length, 2, 'only one of them posted the lists');
});
