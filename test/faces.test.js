// Your Hard Hat as your picture: only while it's really yours, whoever claims what.
import assert from 'node:assert/strict';
import test from 'node:test';
import { b58decode, b58encode, newKey } from '../src/crypto.js';
import { Faces, HATS_PARTY, STALE } from '../src/faces.js';
import { dataFor, opFrom } from '../src/fronkonomy.js';
import { Parties } from '../src/parties.js';
import { PARTY_PROGRAM } from '../src/shares.js';

const CORE = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', SYSTEM = '11111111111111111111111111111111', any = () => newKey().address;
/** ORE Party's program on a pretend Solana. A hat is a record there: the party, who has it, its number. */
export function pretend() {
  const accounts = new Map(), s = { down: false, asked: 0, accounts };
  const share = (party, of, no) => { const b = Buffer.alloc(96); Buffer.from(b58decode(party)).copy(b, 0); Buffer.from(b58decode(of)).copy(b, 32); b.writeUInt32LE(no, 64); return { owner: PARTY_PROGRAM, b }; };
  s.hat = (no, of, key = any(), party = HATS_PARTY) => { accounts.set(key, share(party, of, no)); return key; };
  s.nft = (owner, key = any(), name = 'Hard Hat #7') => { const b = Buffer.concat([Buffer.from([1]), Buffer.from(b58decode(owner)), Buffer.from([2]), Buffer.from(b58decode(HATS_PARTY)), Buffer.from(name)]); accounts.set(key, { owner: CORE, b }); return key; };
  s.call = async (method, [first, how]) => {
    s.asked++; if (s.down) throw new Error('no answer'); const cut = b => ({ data: [b.subarray(how.dataSlice.offset, how.dataSlice.offset + how.dataSlice.length).toString('base64'), 'base64'] });
    if (method === 'getMultipleAccounts') return { value: first.map(a => { const x = accounts.get(a); return x ? { owner: x.owner, ...cut(x.b) } : null; }) };
    assert.equal(first, PARTY_PROGRAM); const only = how.filters.find(f => f.memcmp).memcmp; return [...accounts].filter(([, x]) => x.owner === PARTY_PROGRAM && x.b.length === how.filters[0].dataSize && b58encode(x.b.subarray(0, 32)) === only.bytes).map(([pubkey, x]) => ({ pubkey, account: cut(x.b) }));
  };
  return s;
}

test('who has which Hard Hat: in a wallet, as an NFT, sold, burned, faked, and when Solana doesn’t answer', async () => {
  const s = pretend(); let now = 1e12; const f = new Faces({ call: s.call, now: () => now }), [me, you] = [any(), any()];
  const plain = s.hat(3, me), nft = s.nft(me), wrapped = s.hat(7, nft); s.hat(8, s.hat(1, you, undefined, any())); s.hat(9, SYSTEM); s.hat(5, me, undefined, any()); s.nft(me, undefined, 'Hard Hat #11');
  assert.deepEqual((await f.everyone()).filter(x => x[1] === me).map(x => x[0]), [3, 7], 'a share in another party and an NFT that only says so don’t count'); assert.ok(f.has(3, [you, me])); assert.equal(f.has(3, [you]), false); assert.ok(f.has(8, [you])); assert.equal(f.has(9, [SYSTEM]), false); assert.equal(f.has(11, [me]), null);
  const before = s.asked; await f.look([3, 7]); assert.ok(s.asked - before <= 3, 'a few small questions');
  s.nft(you, nft); s.hat(3, you, plain); now += 6e5; await f.look([3, 7]); assert.equal(f.has(3, [me]), false, 'sold'); assert.equal(f.has(7, [me]), false, 'sold as an NFT'); assert.ok(f.has(7, [you]));
  s.accounts.delete(wrapped); now += 6e5; await f.look([7]); assert.equal(f.has(7, [you]), false, 'burned'); await f.look([999]); assert.equal(f.has(999, [me]), false, 'there is no such one');
  s.down = true; now += 6e5; await assert.rejects(f.look([3])); assert.ok(f.has(3, [you]), 'what was known stays for a while'); now += STALE; assert.equal(f.has(3, [you]), null);
  s.down = false; for (let i = 0; i < 6; i++) s.hat(100 + i, i ? s.nft(any()) : me); const loop = any(); s.nft(loop, loop); s.hat(200, loop); now += 1e6; assert.equal((await f.everyone()).find(x => x[0] === 200)[1], null, 'one that belongs to itself leads nowhere, and ends');
});

test('what goes to the games, and what a node asks ore.party for', async () => {
  for (const no of [1, 316, 999_999, 0]) assert.deepEqual(opFrom(dataFor({ kind: 'face', no }), 0n), { kind: 'face', no }); assert.equal(opFrom('2d0102', 0n), null);
  const asked = [], get = async url => { asked.push(url); return { status: 200, body: [Buffer.from(JSON.stringify({ image: `https://ore.party/hard-hat/a/${'ab'.repeat(16)}.jpg` }))] }; }; let kept;
  const p = new Parties({ get, save: x => { kept = x; } }); assert.equal(await p.hatPic(7), null); assert.equal(asked.length, 0, 'nothing until somebody turns it on'); p.turnFaces(true); assert.deepEqual(kept, { on: false, faces: true });
  assert.equal(await p.hatPic(7), `hard-hat/a/${'ab'.repeat(16)}.jpg`); assert.deepEqual(asked, [`https://ore.party/api/nft/${HATS_PARTY}/7`], 'a number, and no wallet'); await assert.rejects(p.ask('/api/parties', x => x), /turned off/); p.turnFaces(false); assert.equal(await p.hatPic(8), null);
});
