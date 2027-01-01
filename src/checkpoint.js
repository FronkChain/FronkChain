// Checkpoints: copies of the ledger posted to Solana, so a new node can start from there
// instead of replaying everything since the beginning.
//
// About once a day there's a full copy. In between come small updates holding only what
// changed, each naming the one before it. A new node takes the newest full copy and applies
// the updates in order.
//
// A node only accepts a checkpoint if
//   - lockers holding two thirds of the locked FRONK signed that exact ledger, and enough of
//     them are lockers this node already had reason to trust; or
//   - the founder signed it, until the chain's own rules retire the founder.
// A brand-new node starts from the founder's signatures and follows the lockers from there.
import zlib from 'node:zlib';
import { readLean, writeLean } from './lean.js';
import { MAPS, SMALL } from './lists.js';
import { parse, text } from './notation.js';
import { b58decode, b58encode, sha256, sign, verify } from './crypto.js';
import { heldHere } from './farm.js';
import { crowded, isSaved, reopen, saveNow, SPARSE } from './copies.js';
import { agreeValid, Chain, decodePost, encodePost, MAX_POST_BYTES, MILESTONE, noticeText } from './chain.js';

export const EVERY = MILESTONE; // blocks between updates
export const FULL_EVERY = 1000; // blocks between full copies
const FOUNDER_GRACE = 3600;     // seconds after a block that the founder's own checkpoint of it counts
const CHUNK = 625, TAIL = 533, MAX_CHUNKS = 65535, MAX_BYTES = 500_000_000; // (much more than that doesn't fit in one piece of text)
/** Checkpoints live apart from the inbox, so ordinary nodes needn't read past them. */
export const checkpointAddress = id => b58encode(sha256(`fronkchain-checkpoints:${id}`));
/**
 * Every hundredth, thousandth and ten-thousandth checkpoint can be found at an address of its own as well. A newcomer
 * reads the few big ones first, to learn whom to trust, and then smaller ones from there. Otherwise they'd have to read
 * everything ever signed. It takes no extra posts, because one post can mention several addresses.
 */
export const LEVELS = [10_000, 1000, 100];
export const levelAddress = (id, level) => b58encode(sha256(`fronkchain-checkpoints-${level}:${id}`));
/** Where everything about the checkpoint of this block goes. */
export const placesOf = (id, chain) => [checkpointAddress(id), ...(chain.refighting(chain.height) ? LEVELS.filter(l => chain.height % l === 0).map(l => levelAddress(id, l)) : [])];
/** Where the checkpoint itself goes. Since STACK_FROM only full copies go where every ten-thousandth goes, with what lockers signed. */
export const homesOf = (id, chain, base) => (base && chain.stacked(chain.height) && chain.height % SPARSE === 0 ? placesOf(id, chain).filter(p => p !== levelAddress(id, SPARSE)) : placesOf(id, chain));
/** What the checkpoint at this height builds on: nothing for a full copy, else one of the accepted ones. */
export function baseFor(chain, { newest, full, thousand, hundred }) {
  if (chain.stacked(chain.height)) {
    // Each holds what changed since the last one of its own size, or a bigger one. Full copies go their own way once there are many people (see copies.js).
    if (!newest || newest.chain.height >= chain.height) return undefined;
    if (chain.height % LEVELS[1] === 0) return crowded(chain) ? asBase(thousand ?? newest) : undefined;
    return asBase(chain.height % LEVELS[2] === 0 ? hundred ?? newest : newest);
  }
  if (!newest || newest.chain.height >= chain.height || chain.height - newest.fullAt >= FULL_EVERY) return undefined;
  if (!chain.refighting(chain.height)) return asBase(newest);
  if (chain.height % LEVELS[1] === 0) return undefined;
  // Every hundredth holds what changed since the last full copy, so nobody has to go through those in between.
  return asBase(chain.height % LEVELS[2] === 0 && full ? full : newest);
}

export { parse, text };
const { BROTLI_PARAM_QUALITY: QUALITY, BROTLI_PARAM_LGWIN: WINDOW } = zlib.constants;
/** As small as it gets for what goes to Solana, but the hardest setting takes seconds once there are thousands of accounts. A file on this disk just has to be quick. */
const squeeze = (v, local) => { const t = Buffer.isBuffer(v) ? v : Buffer.from(text(v)); return zlib.brotliCompressSync(t, { params: { [QUALITY]: local ? 5 : t.length < 400_000 ? 11 : 9, [WINDOW]: 24 } }); };
/** Real checkpoints shrink two or three times. Far more than that is somebody's trap. */
export const unpacked = b => zlib.brotliDecompressSync(b, { maxOutputLength: Math.min(MAX_BYTES, 1_000_000 + b.length * 40) });
const unsqueeze = b => parse(unpacked(b).toString());

const small = chain => Object.fromEntries(SMALL.map(k => [k, text(chain[k])]));
/** What an update builds on, for reading only: nothing is copied. */
const view = chain => ({ ...Object.fromEntries(MAPS.map(k => [k, chain[k]])), small: small(chain) });
const copy = chain => ({ ...Object.fromEntries(MAPS.map(k => [k, new Map(chain[k])])), small: small(chain) });
/** What lean updates go into one by one. Whoever reads them works out the fingerprint, so its beginning is enough to notice mistakes. */
const APPS = ['apps', 'appCode', 'appData', 'appParts', 'plays', 'signs', 'appCount', 'stepsPrice'], LEAN3 = { maps: MAPS, small: SMALL.filter(k => k !== 'fingerprint') }, LEAN2 = { ...LEAN3, maps: MAPS.filter(k => k !== 'rosters') };
/** Before there are apps, updates look the way they always did: versions without apps read and write them too. The first byte says which it is. */
const LEAN = { maps: LEAN2.maps.filter(k => !APPS.includes(k)), small: LEAN2.small.filter(k => !APPS.includes(k)) };

/** Leave out what a milestone does after its fingerprint is taken; loading does it again. */
export const rest = chain => ({ votes: chain.votes.filter(v => v.height !== chain.height), pot: chain.sealedPot, stake: chain.sealedStake, missed: [...chain.missed] });
export function load(chain, state) {
  // Checkpoints from before version 0.7 have fewer parts.
  for (const k of SMALL) if (state[k] !== undefined) chain[k] = state[k];
  chain.posts = state.posts ?? [];
  chain.votes = state.votes ?? [];
  chain.pot = state.pot ?? 0n;
  chain.stake = state.stake ?? null;
  chain.missed = new Map(state.missed ?? []);
}
/** Which lists hold amounts, and nothing else does. An amount and the same number as text have the same fingerprint, so this has to be looked at besides. */
const AMOUNTS = ['balances', 'locked', 'tips'], SUMS = ['supply', 'fishPot', 'seasonPot', 'harvestPot', 'growPot', 'stepsPrice', 'pot'];
const isAmount = x => typeof x === 'bigint', wrong = () => { throw new Error('This checkpoint has something else where an amount should be'); };
/** Whether there's an amount anywhere in there. */
const hides = x => isAmount(x) || (!!x && typeof x === 'object' && (Array.isArray(x) ? x : x instanceof Map ? [...x.values()] : Object.values(x)).some(hides));
export const listFits = (k, values) => { const should = AMOUNTS.includes(k); for (const v of values) if (should ? !isAmount(v) : typeof v === 'object' || isAmount(v) ? hides(v) : false) return false; return true; };
/** What the games used to keep in the chain itself. It's all empty since they are an app, and then the fingerprint no longer covers it. */
const GONE = ['pet', 'feeders', 'graves', 'socks', 'forum', 'postCount', 'tips', 'flags', 'wall', 'artists', 'battle', 'fighters', 'fishDay', 'fishPot', 'fishCount', 'anglers', 'tanks', 'scores', 'records', 'hats', 'seasons', 'veterans', 'icons', 'deeds', 'seasonPot', 'calendar', 'sky', 'farmDay', 'farms', 'stores', 'yields', 'oven', 'harvestPot', 'growPot', 'stalls', 'stallCount', 'bought', 'auction', 'wardrobe', 'worn', 'tenders'];
const empty = x => !x || (Array.isArray(x) ? !x.length : x instanceof Map && !x.size);
/** Everything in a ledger from somebody else has to be of the right kind, or it would work until the rules first count with it. */
export function fits(chain) {
  const pairs = l => l.every(x => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && isAmount(x[1])), { auction } = chain;
  if (!MAPS.every(k => listFits(k, chain[k].values())) || !SUMS.every(k => isAmount(chain[k])) || !chain.history.every(pairs) || (chain.stake && !pairs(chain.stake))) wrong();
  if (!chain.unlocking.every(x => isAmount(x[1]) && !hides([x[0], x[2]])) || !chain.votes.every(v => isAmount(v.pot) && pairs(v.weights) && !hides({ ...v, pot: 0, weights: 0 }))) wrong();
  if (auction && (!isAmount(auction.bid) || hides({ ...auction, bid: 0 }))) wrong();
  if (hides(chain.crews) || hides(chain.missed) || SMALL.some(k => !SUMS.includes(k) && k !== 'unlocking' && k !== 'auction' && hides(chain[k]))) wrong();
  if (chain.bare && chain.apping(chain.height) && !GONE.every(k => empty(chain[k]))) throw new Error('This checkpoint has something in it that no longer exists');
  return chain;
}
/** `print`: how the fingerprint should begin, when an update leaves the rest to us. */
function check(chain, print) {
  fits(chain);
  if (chain.height >= chain.agreeFrom) {
    // From here on the fingerprint covers the whole ledger, so nothing in it can be faked.
    const seal = chain.seal();
    if (print !== undefined && seal.startsWith(print) && print.length === 8) chain.fingerprint = seal;
    if (seal !== chain.fingerprint) throw new Error('This checkpoint does not match its fingerprint');
    if (chain.height % MILESTONE === 0) chain.openVote();
  }
  return tally(chain);
}
/** Every FRONK must be somewhere. */
export function tally(chain) {
  const sum = m => { let n = 0n; for (const x of m.values()) n += x; return n; };
  const waiting = [...chain.waiting.keys()].reduce((n, a) => n + chain.waitingSum(a), 0n);
  const total = sum(chain.balances) + waiting + sum(chain.locked) + chain.unlocking.reduce((n, u) => n + u[1], 0n) + chain.fishPot + chain.seasonPot + heldHere(chain);
  if (total !== chain.supply) throw new Error('This checkpoint does not add up');
  return chain;
}

// ---------------------------------------------------------------- full copies
/** `local` copies are for this computer only, and include posts that others work out from Solana. */
export function capture(chain, cursor, local) {
  if (local && crowded(chain)) return saveNow(chain, cursor); // the whole text wouldn't fit in one piece
  const state = { ...(local && { posts: chain.posts }), chain: chain.id, cursor, history: chain.history, crews: chain.crews, ...rest(chain) };
  for (const k of MAPS) state[k] = [...chain[k]];
  for (const k of SMALL) state[k] = chain[k];
  return squeeze(state, local);
}
export function restore(genesis, bytes) {
  if (isSaved(bytes)) { const got = reopen(genesis, bytes); return { chain: check(got.chain), cursor: got.cursor }; }
  const state = unsqueeze(bytes), chain = new Chain(genesis);
  if (state.chain !== chain.id) throw new Error('This checkpoint is for a different FronkChain');
  for (const k of MAPS) chain[k] = new Map(state[k] ?? []);
  chain.history = state.history;
  chain.crews = state.crews ?? [];
  load(chain, state);
  return { chain: check(chain), cursor: state.cursor };
}

// ---------------------------------------------------------------- updates
/** What to change in `a` to get `b`. Known addresses shrink to their place in a's list. */
function diff(a, b, places) {
  const out = [], name = k => places?.get(k) ?? k;
  for (const [k, v] of b) if (a.get(k) !== v) out.push([name(k), v]);
  for (const k of a.keys()) if (!b.has(k)) out.push([name(k), null]);
  return out;
}
function patch(a, changes, names) {
  const b = new Map(a);
  for (const [k, v] of changes) {
    const key = typeof k === 'number' ? names[k] : k;
    if (typeof key !== 'string') throw new Error('Damaged checkpoint update');
    if (v === null) b.delete(key); else b.set(key, v);
  }
  return b;
}
const order = base => [...new Set([...base.balances.keys(), ...base.waiting.keys()])].sort();
const sorted = m => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

export function captureUpdate(base, chain, cursor) {
  const lean = chain.lean(chain.height), places = lean ? null : new Map(order(base).map((k, i) => [k, i]));
  const u = { chain: chain.id, cursor, ...rest(chain) };
  // The last few lists of locked amounts, newest first, each as changes from the one after it.
  let after = chain.locked;
  u.history = [...chain.history].reverse().map(h => { const m = new Map(h), d = diff(after, m); after = m; return d; });
  if (u.stake) u.stake = diff(chain.locked, new Map(u.stake), places);
  after = new Map(chain.crew());
  u.crews = [...chain.crews].reverse().map(c => { const m = new Map(c), d = diff(after, m, places); after = m; return d; });
  if (lean) { const apps = chain.apping(chain.height), b = writeLean(base, chain, { ...(chain.stacked(chain.height) ? LEAN3 : apps ? LEAN2 : LEAN), more: [chain.fingerprint.slice(0, 8), cursor, u.votes, u.pot, u.stake, u.missed, u.history, u.crews] }); if (apps) b[0] = chain.stacked(chain.height) ? 3 : 2; return squeeze(b); }
  for (const k of MAPS) u[k] = diff(base[k], chain[k], places);
  for (const k of SMALL) u[k] = chain[k];
  return squeeze(u);
}
export function applyUpdate(genesis, base, bytes) {
  const raw = unpacked(bytes), chain = new Chain(genesis);
  let u, names, print;
  if (raw[0] >= 1 && raw[0] <= 3) {
    const kind = raw[0], apps = kind > 1; raw[0] = 1; u = readLean(base, raw, [LEAN, LEAN2, LEAN3][kind - 1]);
    [print, u.cursor, u.votes, u.pot, u.stake, u.missed, u.history, u.crews] = u.more;
    for (const k of MAPS) if (u[k]) chain[k] = u[k];
    if (apps !== chain.apping(u.height) || (kind === 3) !== chain.stacked(u.height) || !chain.lean(u.height)) throw new Error('That kind of update opens later');
  } else {
    u = parse(raw.toString()); names = order(base);
    if (u.chain !== chain.id) throw new Error('This checkpoint is for a different FronkChain');
    for (const k of MAPS) chain[k] = patch(base[k], u[k] ?? [], names);
  }
  load(chain, { ...u, stake: u.stake && sorted(patch(chain.locked, u.stake, names)) });
  let after = chain.locked;
  chain.history = u.history.map(d => sorted(after = patch(after, d))).reverse();
  after = new Map(chain.crew());
  chain.crews = (u.crews ?? []).map(d => sorted(after = patch(after, d, names))).reverse();
  return { chain: check(chain, print), cursor: u.cursor };
}

// ---------------------------------------------------------------- posting
const u = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
/** Every piece is signed, so nobody can slip in junk under the same label. */
export const pieceText = (hash, i, chunk) => `FronkChain piece\n${hash.toString('hex')}\n${i}\n${sha256(chunk).toString('hex')}`;
export function packPiece(key, hash, i, chunk) {
  return Buffer.concat([Buffer.from('FG'), hash.subarray(0, 8), u(i, 2), b58decode(sign(key.seed, pieceText(hash.subarray(0, 8), i, chunk))), chunk]).toString('base64');
}

/** Which of these people posted this piece of a checkpoint, if it is one. */
export function posterOf(text, people) {
  const b = Buffer.from(text || '', 'base64'); if (b.length <= 76 || b.subarray(0, 2).toString('latin1') !== 'FG') return null;
  const words = pieceText(b.subarray(2, 10), b.readUInt16BE(10), b.subarray(76)), sig = b58encode(b.subarray(12, 76)); return people.find(a => verify(a, words, sig)) ?? null;
}

/**
 * Pieces first; the signed notice goes last, once all the pieces are safely posted.
 * With a `base` (the checkpoint before) this makes an update, without one a full copy.
 */
export function pack(key, chain, cursor, base, places = 1) {
  const more = chain.room - MAX_POST_BYTES;
  const bytes = base ? captureUpdate(base, chain, cursor) : capture(chain, cursor), hash = sha256(bytes);
  // Lean ones let their end ride along with the notice. Small updates then need no more than that one post, or one besides.
  const tail = base && chain.lean(chain.height) ? bytes.subarray(-Math.min(bytes.length, TAIL + more - 25 * places)) : null, main = tail ? bytes.subarray(0, bytes.length - tail.length) : bytes;
  const size = CHUNK + more - 25 * (places - 1), count = Math.ceil(main.length / size); // each more address takes room in a post
  if (count > MAX_CHUNKS) throw new Error('The ledger has outgrown this kind of checkpoint');
  const pieces = Array.from({ length: count }, (_, i) =>
    packPiece(key, hash, i, main.subarray(i * size, (i + 1) * size)));
  const hex = hash.toString('hex'), n = { type: 'notice', height: chain.height, count, hash: hex, parent: base ? (chain.stacked(chain.height) ? base.print : base.hash) : null, by: key.address };
  const notice = encodePost({ ...n, tail, sig: sign(key.seed, noticeText(n, chain.id)) });
  const next = { hash: hex, height: chain.height, fullAt: base ? base.fullAt : chain.height, print: chain.fingerprint, ...copy(chain) };
  return { pieces, notice, next, full: !base };
}

// ---------------------------------------------------------------- reading
/** How many strangers' notices for the same thing are looked at. */
export const STRANGERS = 50;
/** What's among these messages: who announced which checkpoint, who signed what, and what a checkpoint's pieces add up to. */
function sortOut(messages) {
  const pieces = new Map(), signed = new Map(), notices = [], agrees = new Map();
  for (const m of messages) {
    if (!m.text) continue;
    const b = Buffer.from(m.text, 'base64');
    if (b.length > 12 && b.subarray(0, 2).toString('latin1') === 'FK') {
      const id = `${b.subarray(2, 10).toString('hex')}:${b.readUInt16BE(10)}`;
      if (!pieces.has(id)) pieces.set(id, []);
      if (pieces.get(id).length < 4) pieces.get(id).push(b.subarray(12));
      continue;
    }
    if (b.length > 76 && b.subarray(0, 2).toString('latin1') === 'FG') {
      const id = `${b.subarray(2, 10).toString('hex')}:${b.readUInt16BE(10)}`;
      if (!signed.has(id)) signed.set(id, []);
      signed.get(id).push({ sig: b.subarray(12, 76), chunk: b.subarray(76) });
      continue;
    }
    const p = decodePost(m.text);
    if (p) p.time = m.time ?? Infinity;
    if (p?.type === 'notice') notices.push(p);
    if (p?.type === 'agree') agrees.set(p.height, [...(agrees.get(p.height) ?? []), p]);
  }
  const bytesOf = n => {
    const lists = [], label = Buffer.from(n.hash, 'hex').subarray(0, 8);
    for (let i = 0; i < n.count; i++) {
      const own = signed.get(`${n.hash.slice(0, 16)}:${i}`)?.find(p => verify(n.by, pieceText(label, i, p.chunk), b58encode(p.sig)));
      if (own) { lists.push([own.chunk]); continue; }
      const options = pieces.get(`${n.hash.slice(0, 16)}:${i}`);
      if (!options) return null;
      lists.push(options);
    }
    // Anyone can post junk under the same label; only the right pieces give the right hash.
    for (let k = 0; k < 4; k++) {
      const bytes = Buffer.concat([...lists.map(o => o[Math.min(k, o.length - 1)]), ...(n.tail ? [n.tail] : [])]);
      if (sha256(bytes).toString('hex') === n.hash) return bytes;
    }
    return null;
  };
  return { notices, agrees, bytesOf };
}
/**
 * Walk forward through every checkpoint in these messages, oldest first, accepting each one
 * only on the strength of those before it. Returns the newest accepted ledger (or null), plus
 * all the accepted ones after block `floor` and the last one at or before it.
 *   known: { weights: Map, retired } from this node's own ledger, if it has one
 *   bases: checkpoints accepted before, that these may build on. Those marked `trusted` aren't looked at again
 *   strict: once there are lockers we know, only they count and not the founder. For the levels, where much can
 *     happen between two checkpoints: if the lockers changed too much meanwhile, the level below settles it
 */
export function follow(messages, genesis, chainId, known, floor = Infinity, { bases = [], strict = false } = {}) {
  const { notices, agrees, bytesOf } = sortOut(messages);
  let weights = known?.weights ?? null, retired = known?.retired ?? false;
  const sum = m => [...m.values()].reduce((a, b) => a + b, 0n);

  /** How we know this ledger is right: 'lockers', 'founder', or null if we don't. */
  const reason = (chain, notice) => {
    // Solana's timestamps can't be backdated, so keys that mattered once can't rewrite the past later.
    const swift = chain.swift(chain.height), ended = chain.last?.time ?? Infinity, agreeBy = ended + (swift ? swift.agree : genesis.timing.checkBy);
    const inTime = (agrees.get(chain.height) ?? []).filter(a => a.time <= agreeBy);
    const vote = chain.votes.find(v => v.height === chain.height);
    if (vote && weights?.size) {
      const signers = new Set(inTime.filter(a => agreeValid(a, chain.fingerprint, chainId)).map(a => a.by));
      const said = sum(new Map(vote.weights.filter(([a]) => signers.has(a)))), all = sum(new Map(vote.weights));
      const familiar = sum(new Map([...weights].filter(([a]) => signers.has(a))));
      if (said * 3n >= all * 2n && familiar * 2n > sum(weights)) return 'lockers';
    }
    if (retired || (strict && weights?.size)) return null;
    if (notice.by === genesis.founder && notice.time <= ended + FOUNDER_GRACE) return 'founder';
    if (inTime.some(a => a.by === genesis.founder && agreeValid(a, chain.fingerprint, chainId))) return 'founder';
    return null;
  };
  /** Cheap checks before unpacking anything: the notice is signed, and somebody who matters stands behind that block. */
  const plausible = notice => {
    const key = `${notice.by}:${notice.hash}:${notice.height}`;
    if (!sound.has(key)) sound.set(key, verify(notice.by, noticeText(notice, chainId), notice.sig));
    if (!sound.get(key)) return false;
    if (!retired && notice.by === genesis.founder) return true;
    const backers = new Set((agrees.get(notice.height) ?? []).map(a => a.by));
    if (!retired && backers.has(genesis.founder)) return true;
    return !!weights?.size && sum(new Map([...weights].filter(([a]) => backers.has(a)))) * 2n > sum(weights);
  };
  const sound = new Map();
  const tries = new Map();
  /** One odd checkpoint is no reason to stop looking at the others. */
  const consider = (notice, make) => { try { return weigh(notice, make); } catch { return null; } };
  const weigh = (notice, make) => {
    if (!plausible(notice)) return null;
    // Anybody can sign a notice for the same contents. Those of strangers are only tried so many times.
    if (notice.by !== genesis.founder && !weights?.has(notice.by)) { const n = (tries.get(notice.hash) ?? 0) + 1; tries.set(notice.hash, n); if (n > STRANGERS) return null; }
    const bytes = bytesOf(notice);
    if (!bytes) return null;
    let got;
    try { got = make(bytes); } catch { return null; }
    if (got.chain.height !== notice.height) return null;
    const why = reason(got.chain, notice);
    if (!why) return null;
    const counting = got.chain.history.at(-1);
    if (counting?.length || !weights) weights = new Map(counting ?? []); // with nobody left, keep to those we knew
    retired ||= got.chain.retired;
    return { ...got, hash: notice.hash, by: notice.by, why };
  };

  let newest = null, below = null, top = Math.max(0, ...bases.filter(b => b.trusted).map(b => b.chain.height));
  const above = [], accepted = [];
  const accept = step => {
    accepted.push(step);
    if (!newest || step.chain.height > newest.chain.height) newest = step;
    if (step.chain.height > floor) above.push(step); else if (floor !== Infinity) below = step;
  };
  // In the order they were posted, which nobody can fake. By block number, a key that has lost its role could slip
  // something in just before the block where that happened.
  const states = new Map(bases.map(b => [b.hash, b]));
  // Since STACK_FROM they name the ledger that they build on, not the checkpoint.
  const same = print => [...states.values()].find(s => s.chain.fingerprint === print);
  for (const n of [...notices].sort((a, b) => a.time - b.time || a.height - b.height)) {
    if (n.height <= top) continue;
    const base = n.parent ? states.get(n.parent) ?? same(n.parent) : null;
    if (n.parent && !(base && n.height > base.chain.height)) continue;
    const now = consider(n, bytes => (base ? applyUpdate(genesis, view(base.chain), bytes) : restore(genesis, bytes)));
    if (!now) continue;
    now.fullAt = base ? base.fullAt : n.height;
    now.time = n.time;
    top = n.height;
    states.set(n.hash, now);
    // Later ones build on the one before, on the last hundredth, or on the last full copy.
    if (now.chain.stacked(n.height)) { const all = [...states.values()].map(x => x.chain.height).sort((a, b) => b - a), last = every => all.filter(x => x % every === 0).slice(0, 2), keep = new Set([...all.slice(0, 10), ...last(LEVELS[2]), ...last(LEVELS[1])]); for (const [h, x] of states) if (!keep.has(x.chain.height)) states.delete(h); }
    else for (const [h, x] of states) if (x !== now && x.chain.height < now.chain.height - 10 * EVERY && x.chain.height !== now.fullAt && x.chain.height % LEVELS[2]) states.delete(h);
    accept(now);
    if (accepted.length > 60 && floor === Infinity) { const kept = new Set(states.values()); accepted.splice(0, accepted.length, ...accepted.filter(x => kept.has(x))); } // each is a whole ledger
  }
  above.sort((a, b) => a.chain.height - b.chain.height);
  return { newest, steps: [...(below ? [below] : []), ...above], accepted, known: { weights, retired } };
}
/**
 * From one ledger to a later one whose fingerprint we know, by the updates that anybody posted in between. Nobody has to be
 * believed: if it ends where it should, everything on the way was right, and where it started too.
 */
export function lead(messages, genesis, chainId, from, height, print, every) {
  const { notices, bytesOf } = sortOut(messages); let tries = 0;
  const on = at => {
    if (at.height === height) return at.fingerprint === print ? at : null;
    const next = notices.filter(n => n.parent === at.fingerprint && n.height > at.height && n.height <= height && n.height % every === 0).sort((a, b) => b.height - a.height || a.time - b.time), had = new Set();
    for (const n of next) {
      if (had.has(n.hash) || ++tries > 100 || !verify(n.by, noticeText(n, chainId), n.sig)) continue; had.add(n.hash);
      const bytes = bytesOf(n); let got; try { got = bytes && applyUpdate(genesis, view(at), bytes).chain; } catch { continue; }
      const end = got && got.height === n.height && on(got); if (end) return end;
    }
    return null;
  };
  return on(from);
}
export const asBase = found => ({ hash: found.hash, height: found.chain.height, fullAt: found.fullAt, print: found.chain.fingerprint, ...copy(found.chain) });

/** Finds the full copies among the posts of a level, whichever order they come in. For history, which may start from any of them. */
export class Copies {
  constructor(id) { this.id = id; this.notices = new Map(); this.pieces = new Map(); }
  /** Returns the copies that this post completes: { height, by, hash, bytes, time }. */
  add(post, time = 0) {
    const b = Buffer.from(post ?? '', 'base64');
    if (b.length > 76 && b.subarray(0, 2).toString('latin1') === 'FG') {
      const label = b.subarray(2, 10).toString('hex'), i = b.readUInt16BE(10), list = this.pieces.get(label) ?? this.pieces.set(label, new Map()).get(label);
      if (!list.has(i)) list.set(i, []);
      if (list.get(i).length < 2000) list.get(i).push({ sig: b.subarray(12, 76), chunk: b.subarray(76) });
      if (this.pieces.size > 500) this.pieces.delete(this.pieces.keys().next().value);
      return (this.notices.get(label) ?? []).map(n => this.finish(label, n)).filter(Boolean);
    }
    const n = b.length < 400 ? decodePost(post ?? '') : null;
    if (n?.type !== 'notice' || n.parent || n.height % LEVELS[1] || !n.count || !verify(n.by, noticeText(n, this.id), n.sig)) return [];
    const label = n.hash.slice(0, 16), list = this.notices.get(label) ?? this.notices.set(label, []).get(label);
    if (list.length >= 20 || list.some(x => x.by === n.by && x.height === n.height)) return [];
    list.push({ ...n, time });
    if (this.notices.size > 500) this.notices.delete(this.notices.keys().next().value);
    const done = this.finish(label, list.at(-1));
    return done ? [done] : [];
  }
  finish(label, n) {
    const list = this.pieces.get(label);
    if (n.done || !list || list.size < n.count) return null;
    const chunks = [], hash = Buffer.from(n.hash, 'hex').subarray(0, 8);
    for (let i = 0; i < n.count; i++) { const own = list.get(i)?.find(p => verify(n.by, pieceText(hash, i, p.chunk), b58encode(p.sig))); if (!own) return null; chunks.push(own.chunk); }
    const bytes = Buffer.concat(chunks);
    if (sha256(bytes).toString('hex') !== n.hash) return null;
    n.done = true;
    return { height: n.height, by: n.by, hash: n.hash, time: n.time, bytes };
  }
}
