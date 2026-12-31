import assert from 'node:assert/strict';
import test from 'node:test';
import { keccak256, Mining, payout, soloTiles } from '../src/mining.js';
import { Parties, plain } from '../src/parties.js';

const VAULT = 'DPG2kjndcq8UySNbmyeg1NEHFZWN6AZxd9k1f9vsHu6L', PDA = 'D61Y428v6orDKK5fP9VTSsi2HiKe6NeayD79SqANjGwv';
const answer = (x, status = 200) => ({ status, headers: new Headers(), body: [Buffer.from(typeof x === 'string' ? x : JSON.stringify(x))] });
const party = o => ({ name: 'Oil slick mining', slug: 'oilslickmining', private: false, status: 'mining', supply: 200, minted: 200, mintPriceSol: 0.1, mintClosesAt: null, createdAt: '2026-12-26T22:15:08Z', party: VAULT, vault: VAULT, miningPda: PDA, assets: { sol: 14.7, unrefinedOre: 6.4, refinedOre: 0.01 }, ...o });

test('ORE’s shuffle: known hashes, and ten different solo tiles in every round', () => {
  assert.equal(keccak256(Buffer.alloc(0)).toString('hex'), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(keccak256(Buffer.from('abc')).toString('hex'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  for (let id = 522000; id < 522100; id++) { const t = soloTiles(id); assert.equal(new Set(t).size, 10); assert.ok(t.every(x => x >= 0 && x < 25)); }
  assert.deepEqual(soloTiles(522379), [3, 4, 6, 8, 9, 13, 14, 18, 19, 22]); // as on mainnet
});
test('what comes back out of a round', () => {
  const sol = Array(25).fill(1000n), r = { square: 2, sol, prize: 100n, lode: 0n, split: true, winner: null, me: 'me' };
  assert.deepEqual(payout({ total: 500n, onWinner: 0n }, r), { back: 446n, ore: 0n, lode: 0n });
  assert.equal(payout({ total: 250n, onWinner: 250n }, r).ore, 25n);
  assert.equal(payout({ total: 250n, onWinner: 250n }, { ...r, lode: 400n }).lode, 100n);
  assert.equal(payout({ total: 250n, onWinner: 250n }, { ...r, split: false, winner: 'me' }).ore, 100n);
  assert.equal(payout({ total: 250n, onWinner: 250n }, { ...r, split: false, winner: 'you' }).ore, 0n);
  assert.equal(payout({ total: 250n, onWinner: 250n }, { ...r, split: false }).ore, null);
});
test('Mining refuses things that aren’t addresses', async () => { await assert.rejects(new Mining({ ore: { call: async () => assert.fail('asked') } }).view('nope'), /address/); });
test('ORE Party isn’t asked anything until it is turned on', async () => {
  let asked = 0, saved; const p = new Parties({ get: async () => { asked++; return answer({ parties: [] }); }, save: x => { saved = x; } });
  assert.deepEqual(await p.view(VAULT), { on: false }); await assert.rejects(p.detail(PDA), /turned off/); assert.equal(asked, 0);
  p.turn(true); assert.deepEqual(saved, { on: true, faces: false }); await p.view(VAULT); await p.view(VAULT); assert.equal(asked, 2, 'and then once a minute at most');
});
test('hostile answers from ORE Party', async () => {
  const bad = party({ name: 'a\u202Eb\n<b>' + 'x'.repeat(99), slug: '../../evil', status: '<b>', supply: -4, mintPriceSol: '1', assets: { sol: Infinity } });
  const p = new Parties({ on: true, get: async u => answer(u.includes('wallets') ? { parties: [party({ nftsOwned: 3 }), party({ nftsOwned: -1 }), null, 7] } : { parties: [bad, party(), null, 'x', party({ private: true })] }) });
  const v = await p.view(VAULT); assert.equal(v.all.length, 1); assert.equal(v.mine.length, 1); assert.equal(v.mine[0].supply, 200);
  assert.ok(!/[\u202E\n]/.test(plain(bad.name))); assert.ok([...plain(bad.name)].length <= 40);
  for (const id of ['../x', 'a/b', 'a?b', '', '%2e%2e']) await assert.rejects(p.detail(id), /isn’t a party/);
  for (const get of [async () => answer('{'), async () => answer('x'.repeat(4_000_001)), async () => answer({}, 500), async () => { throw new Error('secret inside'); }]) await assert.rejects(new Parties({ on: true, get }).view(null), /^Error: ORE Party/);
  const d = new Parties({ on: true, get: async () => answer({ ...party(), nftsOutstanding: 200, holders: [{ username: 'A', wallet: 'x', nftsOwned: 2 }, { username: 'B', wallet: VAULT, nftsOwned: 9 }, null], miningLog: { rows: [{ roundId: 1, won: true }, { roundId: '1;2' }, null] } }) });
  const x = await d.detail('oilslickmining'); assert.deepEqual(x.holders.map(h => [h.name, h.address]), [['B', VAULT], ['A', null]]); assert.equal(x.log.rows.length, 1);
});
test('a party’s own page borrows its picture from the list when it leaves it out', async () => {
  const pic = 'https://ore.party/images/a.png', p = new Parties({ on: true, get: async u => answer(u.endsWith('/api/parties') ? { parties: [{ name: 'A', slug: 'a', party: PDA, imageUrl: pic }] } : { name: 'A', party: PDA, holders: [] }) });
  const x = await p.detail('a'); assert.equal(x.pic, 'images/a.png'); assert.equal(x.slug, 'a'); assert.equal(p.pic('a'), 'images/a.png');
});
test('it keeps showing what it had when ORE Party has trouble', async () => {
  let t = 0, down = false; const p = new Parties({ on: true, now: () => t, get: async () => (down ? answer({}, 429) : answer({ parties: [party()] })) });
  assert.equal((await p.view(null)).all.length, 1); t = 70_000; down = true; assert.equal((await p.view(null)).all.length, 1); assert.ok(p.rest > t);
});

test('an update notice can carry the Core zip too, and older versions pass that part by', async () => {
  const { makeNotice, encodeNotice, readNotice } = await import('../src/update.js'), { newKey } = await import('../src/crypto.js'), { decodePost } = await import('../src/chain.js');
  const f = newKey(), n = { no: 5, at: 1, version: '9.1.0', before: 0, file: 'cd'.repeat(32) }, core = encodeNotice(makeNotice(f, n, 'x', true), true), main = encodeNotice(makeNotice(f, { ...n, file: 'ab'.repeat(32) }, 'x'));
  assert.equal(decodePost(core), null); assert.equal(readNotice(core, f.address, 'x'), null, 'the main reader ignores it'); assert.equal(readNotice(main, f.address, 'x', true), null);
  assert.equal(readNotice(core, f.address, 'x', true).file, n.file); assert.equal(readNotice(core, newKey().address, 'x', true), null);
  const b = Buffer.from(core, 'base64'); b[1] = 'U'.charCodeAt(0); assert.equal(readNotice(b.toString('base64'), f.address, 'x'), null, 'and it can’t be passed off as the main one');
});

// ---------- the miner chat
const person = (id, o = {}) => ({ id, ts: 1798405422, authority: VAULT, username: 'Fronk', text: `hi ${id}`, role: null, ...o });
const FACE = `https://ore-user-pfps.s3.us-east-1.amazonaws.com/profile-photos/${VAULT}/0a1b2c3d-0000-4000-8000-000000000001.png`;
const quiet = f => async (url, o) => (url.endsWith('/connect') ? answer({}, 503) : f(url, o)); // no live feed

test('the chat: off at first, odd messages left out, removed ones go, and trouble is waited out', async () => {
  const { OreChat, messageOf } = await import('../src/orechat.js');
  let t = 0, asked = 0, now = [person(3), person(2), person(1)], status = 200; const c = new OreChat({ now: () => t, get: quiet(async () => { asked++; return answer({ messages: now, has_more: true }, status); }) });
  assert.deepEqual(await c.view(''), { on: false }); assert.equal(asked, 0); c.turn(true);
  const a = await c.view(''); assert.deepEqual(a.messages.map(x => x.id), [1, 2, 3]); assert.equal(a.more, true); assert.deepEqual(await c.view('', a.stamp), { on: true, same: true }); assert.equal(asked, 1);
  t = 11_000; now = [person(4), person(2)]; assert.deepEqual((await c.view('')).messages.map(x => x.id), [1, 2, 4], 'ORE took the third one away');
  t = 22_000; status = 429; const v = await c.view(''); assert.equal(v.messages.length, 3); assert.match(v.trouble, /can’t be reached/); t = 33_000; await c.view(''); assert.equal(asked, 3, 'it waits');
  for (const bad of [null, {}, person(0), person('5'), person(5, { authority: 'x' }), person(5, { text: 7 }), person(5, { text: ' \u202E ' }), person(5, { ts: -1 })]) assert.equal(messageOf(bad), null);
  const x = messageOf(person(6, { text: '<b>\u202Eabc\n' + 'y'.repeat(5000), reactions: { heart: 2, fire: -1, evil: 9 }, reply_to_text: 'z', reply_to_username: null, profile_photo_url: FACE })); assert.equal([...x.text].length, 1000); assert.ok(!/[\u202E\n]/.test(x.text)); assert.deepEqual(x.faces, [['❤️', 2]]); assert.deepEqual(x.to, { id: null, name: null, text: 'z' }); assert.equal(x.pic, FACE.split('/').at(-1));
  { const rude = messageOf(person(6, { text: 'what the shit', username: 'shithead', reply_to_text: 'oh shit' })); assert.deepEqual([rude.text, rude.name, rude.to.text], ['what the shit', 'shithead', 'oh shit'], 'ORE looks after its own chat'); }
  for (const u of ['http://127.0.0.1/x.png', FACE.replace('https', 'http'), FACE.replace(VAULT, PDA), FACE + '?x', FACE.replace('0a1b', '../a'), 'https://evil.example/' + FACE, 7]) assert.equal(messageOf(person(6, { profile_photo_url: u })).pic, null);
});
test('the chat: earlier messages', async () => {
  const { OreChat } = await import('../src/orechat.js'), urls = [], c = new OreChat({ on: true, now: () => 0, get: quiet(async u => { urls.push(u); const b = Number(/before=(\d+)/.exec(u)?.[1] ?? 0); return answer({ messages: b ? [person(b - 1), person(b - 2)] : [person(9), person(8)], has_more: b !== 6 }); }) });
  await c.view(''); assert.deepEqual(await c.older(), { more: true }); assert.deepEqual(await c.older(), { more: false }); assert.deepEqual(await c.older(), { more: false }); assert.deepEqual((await c.view('')).messages.map(m => m.id), [4, 5, 6, 7, 8, 9]); assert.equal(urls.length, 3);
});
test('the chat: the live feed, cut anywhere, with rubbish in between', async () => {
  const { OreChat } = await import('../src/orechat.js'); let t = 0, push, history = 0; const enc = x => Buffer.from(x), feed = (async function* () { for (;;) { const x = await new Promise(go => { push = go; }); if (x === null) return; yield x; } })();
  const c = new OreChat({ on: true, now: () => t, get: async u => (u.endsWith('/connect') ? { status: 200, headers: new Headers(), body: feed } : (history++, answer({ messages: [person(1)], has_more: false }))) }), tell = async x => { push(enc(x)); await new Promise(r => setTimeout(r, 5)); };
  await c.view(''); await new Promise(r => setTimeout(r, 5));
  const two = `data: ${JSON.stringify({ Chat: person(2, { text: 'né' }) })}\r\n\r\n`; await tell(two.slice(0, 40)); assert.equal((await c.view('')).messages.length, 1); await tell(two.slice(40)); assert.deepEqual((await c.view('')).messages.map(m => m.text), ['hi 1', 'né']);
  await tell('event: x\ndata: {nope\n\ndata: null\n\ndata: {"Deploy":{"a":1}}\n\n: ping\n\n'); await tell(`data: ${JSON.stringify({ ChatBatch: [person(2), person(3), person(3), {}] })}\n\ndata: ${JSON.stringify({ Reaction: { message_id: 1, emoji: '❤', count: 4 } })}\n\ndata: ${JSON.stringify({ Reaction: { message_id: 1, emoji: '<b>', count: 4 } })}\n\ndata: ${JSON.stringify({ Typing: { users: [{ authority: PDA, username: 'Pal' }, { authority: 'x' }] } })}\n\n`);
  let v = await c.view(''); assert.deepEqual(v.messages.map(m => m.id), [1, 2, 3]); assert.deepEqual(v.messages[0].faces, [['❤️', 4]]); assert.deepEqual(v.typing, ['Pal']); assert.deepEqual((await c.view(PDA)).typing, [], 'not yourself');
  t = 9000; v = await c.view(''); assert.deepEqual(v.typing, []); assert.equal(history, 1, 'no need to ask while the feed runs'); t = 60_000; await tell(two); assert.equal(c.line, null, 'nobody looked for a while, so it hangs up');
});
test('chatting: only with a fitting signature, and the token never leaves the node', async () => {
  const { OreChat, signInText } = await import('../src/orechat.js'), { newKey, sign, verifyBytes } = await import('../src/crypto.js');
  const me = newKey(), calls = []; let status = 200, t = 1_798_400_000_000; const time = t, sig = (k = me, at = time) => sign(k.seed, signInText(at));
  const get = quiet(async (url, o) => { if (o.method !== 'POST') return answer(url.includes('/users/') ? { authority: me.address, username: 'Me', profile_photo_url: null } : { messages: [person(7, { username: null, text: 'hello', reactions: { fire: 1 } })] }); calls.push([url, JSON.parse(o.body), o.headers.authorization]); return answer(url.endsWith('/auth/login') ? { token: 'secret-token-1' } : { status: 'ok', action: 'added' }, status); });
  const c = new OreChat({ on: true, now: () => t, get }); assert.equal(c.words({ address: me.address }).text, signInText(time)); for (const f of [() => c.send({ address: me.address, text: 'hi' })]) await assert.rejects(f, /Sign in/);
  for (const bad of [{ signature: sig(newKey()) }, { signature: 'x' }, { time: time - 999_000, signature: sig(me, time - 999_000) }, { address: newKey().address, signature: sig() }]) await assert.rejects(c.signIn({ address: me.address, time, ...bad }));
  assert.equal(calls.length, 0); assert.deepEqual(await c.signIn({ address: me.address, time, signature: sig() }), { signedIn: true });
  const a = calls[0][1]; assert.deepEqual(Object.keys(a), ['message', 'client_pubkey', 'signature']); assert.ok(verifyBytes(me.address, Buffer.from(a.message, 'base64'), Buffer.from(a.signature, 'base64')));
  const v = await c.view(me.address); assert.equal(v.me.name, 'Me'); assert.ok(!JSON.stringify(v).includes('secret')); assert.equal((await c.view(newKey().address)).me, null);
  await c.send({ address: me.address, text: '  hi \n there ', reply: 7 }); assert.deepEqual(calls[1], ['https://api.ore.com/chat/send', { authority: me.address, text: 'hi there', id: 0, ts: 0, username: '', reply_to_id: 7, reply_to_text: 'hello', reply_to_username: 'DPG2...Hu6L' }, 'Bearer secret-token-1']);
  await c.view(''); await c.react({ address: me.address, id: 7, face: '🔥' }); assert.deepEqual(calls[2].slice(0, 2), ['https://api.ore.com/chat/react', { message_id: 7, emoji: '🔥' }]); assert.deepEqual((await c.view('')).messages[0].faces, [['🔥', 2]]); await c.type({ address: me.address, on: true }); assert.equal(calls[3][0], `https://api.ore.com/chat/typing/${me.address}`);
  for (const text of ['', ' ', 7, 'x'.repeat(151)]) await assert.rejects(c.send({ address: me.address, text }), /letters/); await assert.rejects(c.send({ address: me.address, text: 'x', reply: 99 }), /gone/); await assert.rejects(c.react({ address: me.address, id: 7, face: '💩' })); await assert.rejects(c.react({ address: me.address, id: 8, face: '🔥' })); assert.equal(calls.length, 4);
  status = 401; await assert.rejects(c.send({ address: me.address, text: 'x' }), /sign in again/); assert.equal((await c.view(me.address)).me, null); c.turn(false); assert.equal(c.tokens.size, 0);
});
test('pictures: only real ones, of a sensible size, from the two places we know', async () => {
  const { Pictures, pictureType, partyPicOf } = await import('../src/pictures.js'), png = (w, h) => { const b = Buffer.alloc(40); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  assert.equal(partyPicOf('https://ore.party/api/img/crew/nugsgambit?v=7d98cc92d5584065a65d3aaceee3b129'), 'api/img/crew/nugsgambit?v=7d98cc92d5584065a65d3aaceee3b129'); for (const bad of ['https://ore.party/api/img/crew/a/../b', 'https://ore.party/api/img/crew/a?v=1&u=x', 'https://ore.party/api/wallets/a', 'https://ore.party.evil.com/api/img/crew/a']) assert.equal(partyPicOf(bad), null);
  assert.equal(pictureType(png(90, 90)), 'image/png'); for (const b of [png(50_000, 50_000), png(0, 9), Buffer.from('<svg onload=alert(1)>'), Buffer.from('<html>'.repeat(20)), Buffer.alloc(0), Buffer.from([0xff, 0xd8, 0xff, 0xc0])]) assert.equal(pictureType(b), null);
  assert.equal(partyPicOf('https://ore.party/hard-hat/a/a87b.jpg'), 'hard-hat/a/a87b.jpg'); for (const u of ['https://ore.party/../x.jpg', 'https://ore.party//x.jpg', 'https://ore.party.evil/x.jpg', 'https://ore.party/x.svg', 'https://ore.party/a/%2e%2e/x.png', null]) assert.equal(partyPicOf(u), null);
  let asked = 0, t = 1; const p = new Pictures({ now: () => t, get: async u => { asked++; return u.includes('bad') ? answer('<html>') : { status: 200, body: [png(9, 9)] }; } });
  assert.equal((await p.party('a.png')).type, 'image/png'); await p.party('a.png'); assert.equal(asked, 1); assert.equal(await p.party('bad.png'), null); await p.party('bad.png'); assert.equal(asked, 2); t = 700_000; await p.party('bad.png'); assert.equal(asked, 3); assert.equal(await p.face(VAULT, null), null);
});
test('ORE’s autominer', async () => {
  const { readAutominer } = await import('../src/mining.js'), { b58decode } = await import('../src/crypto.js'), { ORE_PROGRAM } = await import('../src/ore.js'), make = (way, mask, o = {}) => { const b = Buffer.alloc(160); b[0] = 100; b.writeBigUInt64LE(5n, 8); Buffer.from(b58decode(VAULT)).copy(b, 16); b.writeBigUInt64LE(900n, 48); b.writeBigUInt64LE(BigInt(way), 96); b.writeBigUInt64LE(BigInt(mask), 104); b.writeBigUInt64LE(o.cost ?? 2n ** 64n - 1n, 136); b.writeUInt16LE(o.from ?? 0, 144); b.writeUInt16LE(o.to ?? 65535, 146); b.writeUInt16LE(o.split ?? 0, 148); b.writeUInt16LE(o.solo ?? 0, 150); return { owner: ORE_PROGRAM, data: [b.toString('base64')] }; };
  const mix = readAutominer(make(0, 0x7fffff, { split: 15, solo: 8 }), VAULT); assert.deepEqual([mix.way, mix.tiles, mix.solo, mix.split, mix.left, mix.dearest, mix.lodeFrom, mix.lodeTo], ['mix', 23, 8, 15, '900', null, null, null]);
  assert.deepEqual(readAutominer(make(1, 0b1011), VAULT).chosen, [0, 1, 3]); assert.equal(readAutominer(make(0, 0b111), VAULT).tiles, 3); const s = readAutominer(make(3, 0, { from: 20, to: 90, cost: 7n }), VAULT); assert.deepEqual([s.way, s.tiles, s.fee, s.lodeFrom, s.lodeTo, s.dearest], ['service', null, null, 20, 90, '7']);
  assert.equal(readAutominer(make(0, 1), PDA), null); assert.equal(readAutominer(null, VAULT), null);
});
test('stickers: each name is one file on ore.com, and nothing else can be asked for', async () => {
  const { STICKERS } = await import('../src/orechat.js'); assert.equal(Object.keys(STICKERS).length, 35); assert.equal(STICKERS.hawg_fine, 'hawg_fine.webp'); assert.equal(STICKERS.weird, 'weird-dxh53bec55e8bc4387e.webp'); assert.match(STICKERS.sol, /^solana-/, 'ORE calls it :sol:'); assert.equal(STICKERS.solana, undefined); assert.equal(STICKERS.jesus, 'jesus-dxh7fefcbbd5fd24635.png');
  for (const [n, f] of Object.entries(STICKERS)) { assert.match(n, /^[a-z_]{2,20}$/); assert.match(f, /^[a-z_]+(-dxh[0-9a-f]+)?\.(png|webp)$/); }
});
test('hard hats have a place of their own, with their numbers, and are never counted as a party too', async () => {
  const { Parties } = await import('../src/parties.js'), me = 'DPG2kjndcq8UySNbmyeg1NEHFZWN6AZxd9k1f9vsHu6L', HHC = 'Bs1vKu1BVB7YQdCU1k2VQRVkjGr2W4zbvmqYbG9qXMce', hat = { name: 'Hard Hat Collection', slug: 'hardhatcollection', private: false, status: 'complete', party: HHC, miningPda: 'H7vmjZkjwfHsf2DnGeQmRk36JQom1giPDagQvTQKgghM', assets: { sol: 0, unrefinedOre: 700, refinedOre: 20 } }; let broken = false;
  const get = async url => { if (broken && /nfts$/.test(url)) return { status: 503, body: [] }; const x = /nfts$/.test(url) ? { nfts: [{ party: HHC, tokenNumber: 202 }, { party: HHC, tokenNumber: 15 }, { party: HHC, tokenNumber: 'x' }, { party: me, tokenNumber: 3 }, null] } : /wallets/.test(url) ? { parties: [{ ...hat, nftsOwned: 2 }, { name: 'Other', slug: 'other', status: 'mining', nftsOwned: 1, miningPda: me, assets: {} }] } : { parties: [{ ...hat, supply: 500, minted: 483 }] }; return { status: 200, body: [Buffer.from(JSON.stringify(x))] }; };
  const v = await new Parties({ on: true, get }).view(me); assert.deepEqual([v.hats.owned, v.hats.numbers, v.hats.minted, v.mine.map(p => p.slug)], [2, [15, 202], 483, ['other']]);
  broken = true; const w = await new Parties({ on: true, get }).view(me); assert.deepEqual([w.hats.owned, w.hats.numbers], [2, []], 'still how many'); assert.equal((await new Parties({ on: true, get }).view(null)).hats, null);
});
test('each hard hat’s picture comes from its own NFT, is asked for once, and can’t be from anywhere else', async () => {
  const { Parties } = await import('../src/parties.js'), asked = [], good = 'hard-hat/a/09db84c0fd03a2692609bb4c39afa60d.jpg'; let image = 'https://ore.party/' + good; const get = async url => { asked.push(url); return { status: 200, body: [Buffer.from(JSON.stringify({ name: 'Hard Hat #15', image }))] }; };
  const p = new Parties({ on: true, get }); assert.equal(await p.hatPic(15), good); assert.equal(await p.hatPic(15), good); assert.equal(asked.length, 1); assert.match(asked[0], /\/api\/nft\/Bs1vKu1BVB7YQdCU1k2VQRVkjGr2W4zbvmqYbG9qXMce\/15$/);
  image = 'https://evil.com/a.jpg'; assert.equal(await p.hatPic(16), null); for (const bad of [-1, 1.5, NaN, 1e9, '15']) assert.equal(await p.hatPic(bad), null); assert.equal(asked.length, 2); assert.equal(await new Parties({ on: false, get }).hatPic(15), null);
});
test('refined ORE counts what came in since ORE last touched a miner’s account', async () => {
  const { readMinerAccount } = await import('../src/mining.js'), me = 'DPG2kjndcq8UySNbmyeg1NEHFZWN6AZxd9k1f9vsHu6L', { b58decode } = await import('../src/crypto.js'), { ORE_PROGRAM } = await import('../src/ore.js');
  const wrap = b => ({ owner: ORE_PROGRAM, data: [b.toString('base64')] }), m = Buffer.alloc(752), t = Buffer.alloc(48), put = (b, at, n) => { b.writeBigUInt64LE(n & (1n << 64n) - 1n, at); b.writeBigUInt64LE(n >> 64n, at + 8); }, ORE = 10n ** 11n, one = 1n << 48n;
  m[0] = 103; Buffer.from(b58decode(me)).copy(m, 8); m.writeBigUInt64LE(252n * ORE / 10n, 696); m.writeBigUInt64LE(1532n * ORE / 10n, 704); t[0] = 104; put(m, 672, 70_000n * one); put(t, 16, 70_000n * one + one * 53n / 1532n);
  const got = Number(readMinerAccount(wrap(m), me, wrap(t)).refined) / 1e11; assert.ok(Math.abs(got - 30.5) < 1e-6, String(got)); assert.equal(readMinerAccount(wrap(m), me).refined, 252n * ORE / 10n, 'without the treasury'); put(t, 16, 1n); assert.equal(readMinerAccount(wrap(m), me, wrap(t)).refined, 252n * ORE / 10n, 'never less');
});
test('the chat after a phone slept: a dead line isn’t trusted, and a short outage doesn’t make it wait long', async () => {
  const { OreChat } = await import('../src/orechat.js'); let t = 0, list = [person(1)], down = false, dials = 0, asked = 0; const nap = () => new Promise(r => setTimeout(r, 5)), dead = () => ({ status: 200, headers: new Headers(), body: (async function* () { yield Buffer.from(':\n\n'); await new Promise(() => {}); })() });
  const c = new OreChat({ on: true, now: () => t, get: async u => { if (down) throw new TypeError('fetch failed'); if (u.endsWith('/connect')) { dials++; return dead(); } asked++; return answer({ messages: list, has_more: false }); } });
  await c.view(''); await nap(); assert.ok(c.line.live); t = 20_000 - 6000; await c.view(''); assert.equal(asked, 1, 'a line that spoke a moment ago is enough'); list = [person(2), person(1)];
  t = 28_000; let v = await c.view(''); assert.equal(v.messages.length, 2, 'it has been quiet, so better ask'); assert.equal(dials, 1);
  list = [person(3), person(2), person(1)]; t = 300_000; v = await c.view(''); assert.equal(v.messages.length, 3, 'right away after a sleep'); await nap(); assert.equal(dials, 2, 'on a new line');
  down = true; for (let i = 0; i < 20; i++) { t += 10_000; await c.view(''); } down = false; list = [person(4), person(3), person(2), person(1)]; t += 21_000; v = await c.view(''); assert.equal(v.messages.length, 4, 'back within seconds'); c.hangUp();
});

test('the chat: ORE’s history lags behind its live feed, and that takes nothing away', async () => {
  const { OreChat } = await import('../src/orechat.js'), me = VAULT, m = (id, o) => ({ id, ts: 1_800_000_000 + id, authority: me, username: 'Me', text: 'Message ' + id, role: null, ...o }); let old = [m(3), m(2), m(1)], t = 0;
  const c = new OreChat({ on: true, now: () => t, get: async u => (u.endsWith('/connect') ? new Promise(() => {}) : answer({ messages: old, has_more: false })) }), ids = async () => (await c.view(me)).messages.map(x => x.id);
  assert.deepEqual(await ids(), [1, 2, 3]); c.hear(JSON.stringify({ Chat: m(4) })); c.hear(JSON.stringify({ Reaction: { message_id: 3, emoji: '🔥', count: 1 } }));
  t += 6000; assert.deepEqual(await ids(), [1, 2, 3, 4], 'the history doesn’t have the newest one yet'); assert.deepEqual((await c.view(me)).messages[2].faces, [['🔥', 1]]);
  old = [m(5), m(3), m(2)]; t += 6000; assert.deepEqual(await ids(), [1, 2, 3, 5], 'once it’s further on, one that ORE removed goes');
  t += 700_000; await ids(); t += 6000; assert.deepEqual((await c.view(me)).messages.find(x => x.id === 3).faces, [], 'and after a while its emojis count again');
});
