// Copies of the whole ledger for a chain with very many people, since STACK_FROM in chain.js.
//
// A full copy used to be one long text that one node had to post by itself, and every small update after it waited for it.
// Now it's a cover and 64 shelves. The cover holds the short lists and the fingerprint of each shelf of the long ones. The
// lockers signed the ledger's fingerprint, that covers the cover, and the cover covers the shelves. So a shelf can come from
// anybody, a wrong one is noticed by itself, the lockers share the work of posting them, and it may take them hours.
// Meanwhile the updates go on: each thousandth block's holds what changed since the thousandth before it, and so on down.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { agreeValid, Book, Chain, decodePost, encodePost, groupOf, LONG, MAX_POST_BYTES, PER_SHELF, SHELVES, shareText } from './chain.js';
import { levelAddress, load, packPiece, pieceText, rest, tally, unpacked, fits, listFits, STRANGERS } from './checkpoint.js';
import { b58encode, sha256, sign, verify } from './crypto.js';
import { MAPS, SMALL } from './lists.js';
import { parse, text } from './notation.js';

export const COVER = 255;            // stands for the cover where the number of a shelf goes
export const SPARSE = 10_000;        // blocks between copies
export const crowd = { size: 1_200_000 }; // letters that the ledger takes up before copies are made this way. A small one still fits in a few hundred posts
const squeeze = promisify(zlib.brotliCompress), unsqueeze = promisify(zlib.brotliDecompress), { BROTLI_PARAM_QUALITY: QUALITY, BROTLI_PARAM_LGWIN: WINDOW } = zlib.constants;
const small = (t, quality) => squeeze(Buffer.from(t), { params: { [QUALITY]: quality, [WINDOW]: 24 } });
const breathe = () => new Promise(r => setImmediate(r));
/** The lists that go on shelves. Who has FRONK locked is on the cover, because that's what decides whom to believe. */
const SHELVED = LONG.filter(k => k !== 'locked' && MAPS.includes(k)), COVERED = MAPS.filter(k => !SHELVED.includes(k));
/** Where the shelves of the copy of this block go. The cover goes where everything about each ten-thousandth goes. */
export const copyAddress = (id, height) => b58encode(sha256(`fronkchain-copy-${height}:${id}`));

/** Whether the ledger has got too big for full copies in one piece. Stops counting as soon as it knows. */
export function crowded(chain) {
  let n = 0;
  for (const k of MAPS) for (const [key, v] of chain[k]) { n += key.length + (typeof v === 'string' ? v.length : 12) + 6; if (n > crowd.size) return true; }
  return false;
}

// ---------------------------------------------------------------- making one
/** The fingerprints of all shelves, taken when the ledger was fingerprinted, because a copy of it (see sketch) doesn't have them at hand. */
export const spines = chain => Object.fromEntries(LONG.map(k => [k, (chain[k] instanceof Book ? chain[k] : new Book(chain[k])).spines().toString('base64')]));
export function coverText(chain, shelves, more) {
  return text({ chain: chain.id, shelves, history: chain.history, crews: chain.crews, ...rest(chain), ...Object.fromEntries(COVERED.map(k => [k, [...chain[k]]])), ...Object.fromEntries(SMALL.map(k => [k, chain[k]])), ...more });
}
/** Deals everything out onto 64 shelves without holding up the node: { balances: [[address, amount], …], … } for each. */
export async function deal(chain) {
  const out = Array.from({ length: SHELVES }, () => ({})); let n = 0;
  for (const k of SHELVED) for (const e of [...chain[k]]) { const s = out[Math.floor(groupOf(e[0]) / PER_SHELF)]; (s[k] ??= []).push(e); if (++n % 20_000 === 0) await breathe(); }
  return out;
}
/** `best`: as small as it gets, for what goes to Solana. */
export const packShelf = (shelf, best = true) => small(text(shelf), best ? 9 : 4);
export const packCover = (chain, shelves) => small(coverText(chain, shelves), 11);

// ---------------------------------------------------------------- reading one
/** A list that's known only by the fingerprints of its shelves. */
class Shut extends Book {
  constructor(s) { super(); this.digests = Buffer.from(s, 'base64'); if (this.digests.length !== 32 * SHELVES) throw new Error('This copy is damaged'); }
  spines() { return this.digests ?? super.spines(); }
}
/** Opens a cover: a ledger whose long lists are still empty, but whose fingerprint has been worked out and can be compared with what the lockers signed. */
export function openCover(genesis, bytes) {
  const state = parse(unpacked(bytes).toString()), chain = new Chain(genesis);
  if (state.chain !== chain.id) throw new Error('This copy is for a different FronkChain');
  for (const k of COVERED) chain[k] = k === 'locked' ? new Book(state[k]) : new Map(state[k] ?? []);
  chain.history = state.history; chain.crews = state.crews ?? []; load(chain, state);
  fits(chain); if (!chain.stacked(chain.height)) throw new Error('That kind of copy opens later');
  for (const k of LONG) if (k !== 'locked') chain[k] = new Shut(state.shelves[k]);
  if (chain.locked.spines().toString('base64') !== state.shelves.locked) throw new Error('This copy contradicts itself');
  if (chain.seal() !== chain.fingerprint) throw new Error('This copy does not match its fingerprint');
  chain.openVote();
  return chain;
}
/** One shelf, if it's the one that the cover describes. */
export async function openShelf(cover, no, bytes) {
  const raw = await unsqueeze(bytes, { maxOutputLength: Math.min(400_000_000, 1_000_000 + bytes.length * 40) }), shelf = parse(raw.toString()), out = {};
  for (const k of SHELVED) {
    const l = shelf[k] ?? []; if (l.some(([key]) => typeof key !== 'string' || Math.floor(groupOf(key) / PER_SHELF) !== no) || !listFits(k, l.map(x => x[1]))) return null;
    const b = new Book(l); if (!b.spines().subarray(no * 32, no * 32 + 32).equals(cover[k].digests.subarray(no * 32, no * 32 + 32))) return null;
    out[k] = b;
  }
  return out;
}
/** Puts the shelves in. */
export function fill(cover, shelves) {
  for (const k of SHELVED) { const all = new Book(); for (const s of shelves) all.absorb(s[k]); cover[k] = all; }
  return tally(cover);
}

// ---------------------------------------------------------------- posting
/** The posts that make up one shelf or the cover: its pieces, and last of all a note saying what they are. */
export function toPosts(key, id, height, no, bytes, room = MAX_POST_BYTES) {
  const SIZE = room - 105;
  const hash = sha256(bytes), count = Math.ceil(bytes.length / SIZE); if (count > 65_535) throw new Error('A shelf has got too big');
  const n = { type: 'share', height, no, count, hash: hash.toString('hex'), by: key.address };
  return [...Array.from({ length: count }, (_, i) => packPiece(key, hash, i, bytes.subarray(i * SIZE, (i + 1) * SIZE))), encodePost({ ...n, sig: sign(key.seed, shareText(n, id)) })];
}
/** Puts the pieces of shelves and covers together again. Anybody can post some, so there may be several of each: { height, no, by, hash, bytes, time }. */
export function gather(messages, id, known = () => false) {
  const pieces = new Map(), notes = [], out = [];
  for (const m of messages) {
    const b = Buffer.from(m.text ?? '', 'base64'), tag = b.subarray(0, 2).toString('latin1');
    if (tag === 'FG' && b.length > 76) { const label = b.subarray(2, 10).toString('hex'), i = b.readUInt16BE(10), own = pieces.get(label) ?? pieces.set(label, new Map()).get(label), l = own.get(i) ?? own.set(i, []).get(i); l.push({ sig: b.subarray(12, 76), chunk: b.subarray(76) }); }
    else if (tag === 'FY') { const n = decodePost(m.text); if (n) notes.push({ ...n, time: m.time ?? Infinity }); }
  }
  // Anybody can post junk under the same label, so a piece only counts if whoever signed the note signed it too. Notes by people we know go first, and of strangers' not too many.
  const had = new Set(), tries = new Map();
  for (const n of [...notes.filter(n => known(n.by)), ...notes.filter(n => !known(n.by))]) {
    const own = pieces.get(n.hash.slice(0, 16)), key = `${n.height}:${n.no}:${n.hash}`; if (!own || own.size < n.count || had.has(key) || !verify(n.by, shareText(n, id), n.sig)) continue;
    if (!known(n.by)) { const t = (tries.get(key) ?? 0) + 1; tries.set(key, t); if (t > STRANGERS) continue; }
    const label = Buffer.from(n.hash, 'hex').subarray(0, 8), chunks = [];
    for (let i = 0; i < n.count; i++) { const l = own.get(i), p = l && (l.length === 1 ? l[0] : l.find(p => verify(n.by, pieceText(label, i, p.chunk), b58encode(p.sig)))); if (!p) break; chunks.push(p.chunk); }
    const bytes = Buffer.concat(chunks); if (chunks.length !== n.count || sha256(bytes).toString('hex') !== n.hash) continue;
    had.add(key); out.push({ height: n.height, no: n.no, by: n.by, hash: n.hash, time: n.time, bytes });
  }
  return out;
}

/**
 * The covers among these posts that we have reason to believe, oldest first. Each may tell of new lockers, and they count for
 * the next one. That takes no shelves, so somebody who was away for years gets from then to now in a moment.
 */
export function believe(messages, genesis, id, known, above = 0) {
  const agrees = new Map(), out = [], sum = l => l.reduce((n, [, x]) => n + x, 0n);
  let weights = known?.weights ?? null, retired = known?.retired ?? false;
  for (const m of messages) if (m.text?.startsWith('RkE')) { const p = decodePost(m.text); if (p?.type === 'agree') (agrees.get(p.height) ?? agrees.set(p.height, []).get(p.height)).push({ ...p, time: m.time }); }
  for (const c of gather(messages, id, a => !!weights?.has(a)).filter(c => c.no === COVER && c.height > above && c.height % 1000 === 0).sort((a, b) => a.height - b.height || a.time - b.time)) {
    if (out.at(-1)?.height >= c.height || !weights?.size) continue;
    // Cheap checks first: does anybody who matters stand behind that block at all?
    try {
    const near = agrees.get(c.height) ?? [], names = new Set(near.map(a => a.by)); if (sum([...weights].filter(([a]) => names.has(a))) * 2n <= sum([...weights])) continue;
    let chain; try { chain = openCover(genesis, c.bytes); } catch { continue; }
    if (chain.height !== c.height) continue;
    const vote = chain.votes.find(v => v.height === chain.height), by = (chain.last?.time ?? Infinity) + chain.swift(chain.height).agree;
    const signers = new Set(near.filter(a => a.time <= by && agreeValid(a, chain.fingerprint, id)).map(a => a.by));
    if (!vote || sum(vote.weights.filter(([a]) => signers.has(a))) * 3n < sum(vote.weights) * 2n || sum([...weights].filter(([a]) => signers.has(a))) * 2n <= sum([...weights])) continue;
    const next = chain.history.at(-1); if (next?.length) weights = new Map(next);
    retired ||= chain.retired;
    out.push({ height: c.height, chain, time: chain.last.time, by: c.by, known: { weights, retired } });
    } catch { /* an odd one is no reason to stop looking at the others */ }
  }
  return out;
}
/** Whichever shelves of this cover are among the posts, checked. */
export async function shelvesFor(cover, messages, id, have = Array(SHELVES).fill(null)) {
  for (const s of gather(messages, id, a => cover.locked.has(a))) if (s.height === cover.height && s.no < SHELVES && !have[s.no]) { try { have[s.no] = await openShelf(cover, s.no, s.bytes); } catch { /* junk */ } await breathe(); }
  return have;
}
/** Where the newest cover's address is, for whoever reads it. */
export const coverAddress = id => levelAddress(id, SPARSE);

// ---------------------------------------------------------------- in a file
const MAGIC = Buffer.from('FrC1'), u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
/** The same ledger for this computer only, with what others work out from Solana. It's written a shelf at a time, so the node goes on meanwhile. */
export async function save(chain, cursor) {
  const parts = [MAGIC], add = b => parts.push(u32(b.length), b);
  add(await small(headOf(chain, cursor), 4)); for (const s of await deal(chain)) { add(await packShelf(s, false)); await breathe(); }
  return Buffer.concat(parts);
}
/** The same in one go, for threads that have nothing else to do. */
export function saveNow(chain, cursor) {
  const out = Array.from({ length: SHELVES }, () => ({})), parts = [MAGIC], add = t => { const b = zlib.brotliCompressSync(Buffer.from(t), { params: { [QUALITY]: 4, [WINDOW]: 24 } }); parts.push(u32(b.length), b); };
  for (const k of SHELVED) for (const e of chain[k]) (out[Math.floor(groupOf(e[0]) / PER_SHELF)][k] ??= []).push(e);
  add(headOf(chain, cursor)); for (const s of out) add(text(s)); return Buffer.concat(parts);
}
const headOf = (chain, cursor) => text({ chain: chain.id, cursor, posts: chain.posts, history: chain.history, crews: chain.crews, ...rest(chain), ...Object.fromEntries(COVERED.map(k => [k, [...chain[k]]])), ...Object.fromEntries(SMALL.map(k => [k, chain[k]])) });
export const isSaved = bytes => bytes.subarray(0, 4).equals(MAGIC);
/** Reads it back: { chain, cursor }, with everything checked against the fingerprint by the caller. */
export function reopen(genesis, bytes) {
  let at = 4; const next = () => { const n = bytes.readUInt32LE(at), b = bytes.subarray(at + 4, at + 4 + n); at += 4 + n; if (b.length !== n) throw new Error('This file is damaged'); return parse(zlib.brotliDecompressSync(b).toString()); };
  const state = next(), chain = new Chain(genesis); if (state.chain !== chain.id) throw new Error('This checkpoint is for a different FronkChain');
  for (const k of COVERED) chain[k] = new Map(state[k] ?? []);
  for (const k of SHELVED) chain[k] = new Book();
  for (let i = 0; i < SHELVES; i++) { const s = next(); for (const k of SHELVED) for (const [key, v] of s[k] ?? []) chain[k].set(key, v); }
  chain.history = state.history; chain.crews = state.crews ?? []; load(chain, state);
  return { chain, cursor: state.cursor };
}
