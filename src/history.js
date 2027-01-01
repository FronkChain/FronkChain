// The whole history, small enough to hand around: a hundred blocks at a time, squeezed into a pack.
//
// Whoever posts a hundredth checkpoint posts the pack of its hundred blocks too, at an address of its own,
// so that nobody else has to read past it. Somebody who wants everything since block 1 downloads all packs
// and plays them back. They needn't begin at block 1: every full checkpoint is a place to start as well.
//
// A pack leaves out signatures, which would be most of it. Instead, playing it back has to end at the
// fingerprint the network has. That covers every balance and, since REFIGHT_FROM, every detail of the
// blocks (see recordOf in chain.js). Blocks from before that go in whole, signatures and all.
//
// The signature on a pack's first piece doesn't prove that it's right. It only keeps strangers from
// wasting everybody's time with packs that aren't.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { b58decode, b58encode, sha256, sign, verify } from './crypto.js';
import { agreeSigned, checkAnswer, FIELDS, noticeText, swiftText } from './chain.js';
import { LOOSE } from './play.js';

export const historyAddress = id => b58encode(sha256(`fronkchain-history:${id}`));
const squeeze = promisify(zlib.brotliCompress), { BROTLI_PARAM_QUALITY: QUALITY, BROTLI_PARAM_LGWIN: WINDOW } = zlib.constants;
export const BUNDLE = 100;      // blocks in one pack, at most
const MAX_RAW = 200_000_000;    // what a pack may unfold to
const LEAN = 0, WHOLE = 1;
const KINDS = Object.keys(FIELDS);
const NUMBERS = new Set(['pet', 'post', 'parent', 'turn', 'monster', 'move', 'block', 'spot', 'tile', 'bait', 'count', 'level', 'fish', 'icon', 'crop', 'field', 'trophy', 'first', 'second', 'third', 'what', 'item', 'price', 'listing', 'auction', 'hat', 'part', 'parts', 'app', 'steps', 'most']);
const BYTES = new Set(['code', 'data']);
const YESNO = new Set(['on', 'open', 'wide']);
const EARLY = 30;               // how far past a pack's end a height can be, plus one

// ---------------------------------------------------------------- bytes
class Out {
  constructor() { this.b = []; }
  /** A number from 0 up, small ones in fewer bytes. */
  n(value) {
    let v = BigInt(value);
    if (v < 0n) throw new Error('A number below zero');
    do { this.b.push(Number(v & 127n) | (v > 127n ? 128 : 0)); v >>= 7n; } while (v);
  }
  raw(bytes) { for (const x of bytes) this.b.push(x); }
  text(t) { const b = Buffer.from(t); this.n(b.length); this.raw(b); }
  bits(list) { for (let i = 0; i < list.length; i += 8) this.b.push(list.slice(i, i + 8).reduce((n, x, k) => n | (x ? 1 << k : 0), 0)); }
}
const damaged = () => new Error('This piece of history is damaged');
class In {
  constructor(bytes) { this.bytes = bytes; this.at = 0; }
  big() {
    let v = 0n, shift = 0n, c;
    do { c = this.bytes[this.at++]; if (c === undefined || shift > 140n) throw damaged(); v |= BigInt(c & 127) << shift; shift += 7n; } while (c & 128);
    return v;
  }
  n(most = Number.MAX_SAFE_INTEGER) { const v = this.big(); if (v > BigInt(most)) throw damaged(); return Number(v); }
  raw(size) { if (this.at + size > this.bytes.length) throw damaged(); return this.bytes.subarray(this.at, this.at += size); }
  text() { return Buffer.from(this.raw(this.n(100_000))).toString(); }
  bits(count) { const b = this.raw(Math.ceil(count / 8)); return i => (b[i >> 3] >> (i % 8)) & 1; }
  get done() { return this.at === this.bytes.length; }
}
const TRACKS = 7;               // numbers of a kind lie together, which squeezes better
const json = v => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x));
const parse = t => JSON.parse(t, (k, x) => (k === 'amount' && typeof x === 'string' && /^\d{1,40}n$/.test(x) ? BigInt(x.slice(0, -1)) : x));

/** Everybody the ledger knows, in an order that every node agrees on. An address takes two bytes then, instead of 32. */
export const known = chain => [...new Set([...chain.balances.keys(), ...chain.waiting.keys(), ...chain.locked.keys(), ...chain.unlocking.map(u => u[0]), ...chain.links.keys(), ...chain.links.values()])].sort();

// ---------------------------------------------------------------- packing
/** Before the first block, the chain's name stands in for a fingerprint. That gets a proper one here. */
export const printOf = chain => (chain.height ? chain.fingerprint : sha256(chain.fingerprint).toString('hex'));
/** What the ledger was like before the first of the blocks, as far as packing needs it. */
export const opening = chain => ({ height: chain.height, time: chain.last?.time ?? 0, slot: chain.last?.slot ?? 0, last: chain.last?.id ?? '0', print: printOf(chain), known: known(chain), lean: chain.refighting(chain.height + 1), slots: Math.max(chain.leanFrom, chain.refightFrom), waiting: chain.posts.filter(p => p.type !== 'mail'), votes: chain.votes.map(v => [v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } }]) });
const breathe = () => new Promise(r => setImmediate(r));

/**
 * `from` is an opening(), `blocks` are what followed: { round, posts, made, cut }, with the block that step() returned.
 * `prints` maps the heights that people signed for to the right fingerprints.
 */
export async function pack(from, blocks, prints, id, whole = !from.lean) {
  prints = new Map([...from.votes, ...prints]);
  let body;
  if (whole) body = Buffer.from(json({ at: from.height, blocks: blocks.map(b => ({ round: b.round, posts: b.posts })) }));
  else {
    const tracks = Array.from({ length: TRACKS }, () => new Out()), [main, who, sums, squares, deeds, fresh, words] = tracks;
    const place = new Map(from.known.map((a, i) => [a, i]));
    const ref = a => { let i = place.get(a); if (i === undefined) { place.set(a, i = place.size); fresh.raw(b58decode(a)); } return i; };
    const end = from.height + blocks.length + EARLY;
    main.n(from.height); main.n(blocks.length);
    /** Everything about checkpoints and spare blocks among these posts. `now` is the round they came in, and `maker` whose block counted. */
    const signed = (posts, now, maker) => {
      // Who signed which checkpoint: in time and right, in time and wrong, or too late.
      const groups = new Map();
      for (const p of posts) {
        if (p.type !== 'agree' || !prints.has(p.height) || p.height > end || !agreeSigned(p, id)) continue;
        const { print, by } = prints.get(p.height), how = p.time > by.agree ? 2 : p.answer === checkAnswer(print, p.by) ? 1 : 0, key = `${p.height}|${how}`;
        if (!groups.has(key)) groups.set(key, new Set());
        groups.get(key).add(p.by);
      }
      deeds.n(groups.size);
      for (const [key, set] of groups) {
        const [height, how] = key.split('|').map(Number), list = [...set].map(ref).sort((a, b) => a - b);
        deeds.n(end - height); deeds.n(how); deeds.n(list.length);
        list.forEach((x, i) => deeds.n(i ? x - list[i - 1] : x));
      }
      // Blocks that weren't used, which show that their maker was there after all.
      const unused = [...new Map(posts.filter(p => p.type === 'block' && p.parts && !(p.by === maker && p.round === now) && BigInt(p.round) <= BigInt(now) + 5n && verify(p.by, swiftText(p, id, true), p.sig)).map(p => [p.by + p.round, p])).values()];
      deeds.n(unused.length);
      for (const p of unused) { deeds.n(ref(p.by)); deeds.n(BigInt(now) + 5n - BigInt(p.round)); }
      // Who said they had posted a checkpoint.
      const notices = [...new Map(posts.filter(p => p.type === 'notice' && p.height <= end && prints.has(p.height) && verify(p.by, noticeText(p, id), p.sig)).map(p => [p.by + p.height, p])).values()];
      deeds.n(notices.length);
      for (const p of notices) { deeds.n(ref(p.by)); deeds.n(end - p.height); deeds.n(p.time > prints.get(p.height).by.make ? 1 : 0); }
    };
    // A checkpoint doesn't hold the posts that are still waiting to be counted, and a pack may be played from one.
    if (from.height % BUNDLE === 0) signed(from.waiting, from.last, null);
    let time = from.time, slot = from.slot ?? 0, last = new Map();
    const wins = new Map();
    for (const { round, posts, made, cut } of blocks) {
      main.n(round.time - time); main.n(cut - round.time); main.n(round.minted); main.n(round.rng); main.n(round.winningSquare === null ? 0 : round.winningSquare + 1);
      time = round.time;
      if (made.height >= from.slots) { main.n(round.slot - slot); main.n(round.slot - round.shut); main.n(round.lode); slot = round.slot; }
      for (const s of round.sol) squares.n(s);
      // Most miners put in the same every round, so one bit says so. Then who won, and with how much.
      const now = new Map(round.miners.map(m => [m[0], m])), order = [...last.keys()].sort((a, b) => place.get(a) - place.get(b));
      who.bits(order.map(a => now.get(a)?.[1] === last.get(a)[1]));
      const others = [...now.values()].filter(m => last.get(m[0])?.[1] !== m[1]).sort((a, b) => (place.get(a[0]) ?? Infinity) - (place.get(b[0]) ?? Infinity) || (a[0] < b[0] ? -1 : 1));
      who.n(others.length);
      for (const [a, sol] of others) { who.n(ref(a)); sums.n(sol); }
      const all = [...now.values()].sort((a, b) => place.get(a[0]) - place.get(b[0]));
      who.bits(all.map(m => m[2] !== '0'));
      for (const [a, , won] of all) if (won !== '0') { sums.n(wins.get(a) === won ? 0 : won); wins.set(a, won); }
      last = now;
      deeds.n(made.producer ? 1 : 0); if (made.producer) deeds.n(ref(made.producer));
      deeds.n(made.ops.length);
      for (const op of made.ops) {
        deeds.n(KINDS.indexOf(op.kind)); deeds.n(ref(op.from)); deeds.n(op.amount);
        for (const f of FIELDS[op.kind]) {
          const v = op[f];
          if (f === 'consent') continue; // a signature
          if (f === 'to') deeds.n(ref(v));
          else if (f === 'pixels') { deeds.n(v.length); for (const [pos, color] of v) { deeds.n(pos); deeds.n(color); } }
          else if (YESNO.has(f)) deeds.n(v ? 1 : 0);
          else if (NUMBERS.has(f)) deeds.n(v);
          else if (BYTES.has(f)) { const b = Buffer.from(v, 'hex'); words.n(b.length); words.raw(b); }
          else words.text(v);
        }
      }
      signed(posts, round.id, made.producer);
      // Proofs of cheating, and the lists of owners that a party's FRONK was shared by. Who signed for those isn't kept.
      const rest = [...posts.filter(p => p.type === 'proof'), ...(made.events ?? []).filter(e => e.type === 'party shared').map(e => ({ type: 'shared', height: e.from, list: e.list, time: round.time }))];
      deeds.n(rest.length);
      for (const p of rest) words.text(json(p));
      await breathe(); // others want to use this thread too
    }
    const head = new Out(), parts = tracks.map(t => Buffer.from(t.b));
    for (const p of parts) head.n(p.length);
    body = Buffer.concat([Buffer.from(head.b), ...parts]);
  }
  return Buffer.concat([Buffer.from([whole ? WHOLE : LEAN]), await squeeze(body, { params: { [QUALITY]: body.length > 3_000_000 ? 7 : 10, [WINDOW]: 22 } })]);
}

// ---------------------------------------------------------------- playing back
/**
 * Hands out one block at a time as { round, posts }. The caller has to step `chain` with it before asking for
 * the next. `chain` must be a copy that nothing else uses, because signatures aren't checked on it.
 */
export function* unpack(chain, bytes) {
  const raw = zlib.brotliDecompressSync(bytes.subarray(1), { maxOutputLength: Math.min(MAX_RAW, 5_000_000 + bytes.length * 200) }); // real ones unfold to about 30 times their size
  if (bytes[0] === WHOLE) {
    const d = parse(raw.toString());
    if (d.at !== chain.height || !Array.isArray(d.blocks) || !d.blocks.length || d.blocks.length > BUNDLE) throw damaged();
    chain.retelling = false; // these have their signatures
    for (const { round, posts } of d.blocks) yield { round, posts };
    return;
  }
  if (bytes[0] !== LEAN || !chain.refighting(chain.height + 1)) throw damaged();
  const head = new In(raw), sizes = Array.from({ length: TRACKS }, () => head.n(raw.length));
  let at = head.at;
  const tracks = sizes.map(n => new In(raw.subarray(at, at += n))), [main, who, sums, squares, deeds, fresh, words] = tracks;
  if (at !== raw.length) throw damaged();
  const list = known(chain);
  const name = i => {
    if (i < list.length) return list[i];
    if (i !== list.length) throw damaged();
    list.push(b58encode(fresh.raw(32)));
    return list[i];
  };
  if (main.n() !== chain.height) throw new Error('This piece of history starts at another block');
  const start = chain.height, count = main.n(BUNDLE), end = start + count + EARLY, wins = new Map();
  const prints = new Map(chain.votes.map(v => [v.height, v.fingerprint]));
  let time = chain.last?.time ?? 0, last = [], made = 0;
  // Stands in for a signature. Each sorts after the one before, as the order of moves in the same second goes by them.
  const mark = () => { const b = Buffer.alloc(64, 1); b.writeUInt32BE(++made, 60); return b58encode(b); };
  if (!count) throw damaged();
  /** `when(height, notice)` says what time to give those that came in time, and those that didn't. */
  const signed = (posts, now, when) => {
    for (let n = deeds.n(raw.length); n--;) {
      const height = end - deeds.n(), how = deeds.n(2);
      let x = 0;
      for (let i = deeds.n(raw.length); i--;) {
        x += deeds.n();
        const by = name(x);
        posts.push({ type: 'agree', height, by, answer: how === 0 ? '' : checkAnswer(prints.get(height) ?? '', by), sig: mark(), time: when(height)[how === 2 ? 1 : 0] });
      }
    }
    for (let n = deeds.n(raw.length); n--;) { const by = name(deeds.n()); posts.push({ type: 'block', round: String(BigInt(now) + 5n - deeds.big()), part: 0, parts: 2, by, ops: [], refs: [], sig: mark(), time: when(0)[1] }); } // half a block, so it's never taken for the one that counted
    for (let n = deeds.n(raw.length); n--;) { const by = name(deeds.n()), height = end - deeds.n(), after = deeds.n(1); posts.push({ type: 'notice', height, count: 0, hash: '', parent: null, by, sig: mark(), time: when(height, true)[after] }); }
  };
  if (start % BUNDLE === 0) {
    const till = chain.usedUntil ?? time, by = new Map(chain.votes.map(v => [v.height, [v.agreeBy, v.makeBy]]));
    chain.posts = [];
    signed(chain.posts, chain.last?.id ?? '0', (h, notice) => { const end = by.get(h)?.[notice ? 1 : 0] ?? till; return [Math.min(till, end), Math.max(till, end + 1)]; });
  }
  chain.retelling = true;
  for (let k = 0; k < count; k++) {
    const before = chain.usedUntil ?? 0, id = chain.nextRound.toString();
    const t = time + main.n(1e10), cut = t + main.n(1e6), minted = main.big().toString(), rng = main.big().toString(), square = main.n(25);
    const ends = chain.lean(chain.height + 1) ? (() => { const slot = (chain.last?.slot ?? 0) + main.n(); return { slot, shut: slot - main.n(), lode: main.big().toString() }; })() : {};
    time = t;
    const sol = Array.from({ length: 25 }, () => squares.big().toString()), miners = [];
    let place = new Map(list.map((a, i) => [a, i]));
    const order = [...last].sort((a, b) => place.get(a[0]) - place.get(b[0])), same = who.bits(order.length);
    order.forEach((m, i) => { if (same(i)) miners.push([m[0], m[1], '0']); });
    for (let n = who.n(raw.length); n--;) miners.push([name(who.n()), sums.big().toString(), '0']);
    place = new Map(list.map((a, i) => [a, i]));
    miners.sort((a, b) => place.get(a[0]) - place.get(b[0]));
    const won = who.bits(miners.length);
    miners.forEach((m, i) => { if (won(i)) { const v = sums.big().toString(); m[2] = v === '0' ? wins.get(m[0]) ?? '0' : v; wins.set(m[0], m[2]); } });
    miners.sort(([a], [b]) => (a < b ? -1 : 1));
    last = miners;
    const round = { id, time: t, rng, winningSquare: square ? square - 1 : null, minted, sol, miners, ...ends }, posts = [];
    const producer = deeds.n(1) ? name(deeds.n()) : null, ops = [], nonces = new Map();
    for (let n = deeds.n(raw.length); n--;) {
      const kind = KINDS[deeds.n(255)];
      if (!kind) throw damaged();
      const op = { kind, from: name(deeds.n()) }, amount = deeds.big();
      for (const f of FIELDS[kind]) {
        if (f === 'consent') op[f] = mark();
        else if (f === 'to') op[f] = name(deeds.n());
        else if (f === 'pixels') { op[f] = []; for (let i = deeds.n(1000); i--;) op[f].push([deeds.n(), deeds.n(255)]); }
        else if (YESNO.has(f)) op[f] = !!deeds.n(1);
        else if (NUMBERS.has(f)) op[f] = deeds.n();
        else if (BYTES.has(f)) op[f] = Buffer.from(words.raw(words.n(1000))).toString('hex');
        else op[f] = words.text();
      }
      op.amount = amount;
      if (LOOSE.includes(kind)) op.nonce = 0; else { op.nonce = nonces.get(op.from) ?? chain.nonces.get(op.from) ?? 0; nonces.set(op.from, op.nonce + 1); }
      op.sig = mark();
      ops.push(op);
    }
    // The first op of somebody who never signed anything starts at 0, and so does one after a claim: nonces has that right.
    const inTime = chain.movesBy(round);
    for (const op of ops) if (LOOSE.includes(op.kind)) posts.push({ type: 'mail', op, time: inTime });
    signed(posts, id, () => [before + 1, cut]);
    for (let n = deeds.n(raw.length); n--;) posts.push(parse(words.text()));
    if (producer) posts.push({ type: 'block', round: id, part: 0, parts: 1, by: producer, ops: ops.filter(op => !LOOSE.includes(op.kind)), refs: [], sig: mark(), time: cut });
    yield { round, posts, cut };
    prints.set(chain.height, chain.fingerprint);
  }
  if (!tracks.every(t => t.done)) throw damaged();
}

/** Plays a pack back on `chain`, a copy of its own, and returns the blocks. Throws unless it ends at `print`. */
export function playBack(chain, bytes, print) {
  const blocks = [];
  try { for (const { round, posts } of unpack(chain, bytes)) blocks.push(chain.step(round, posts)); } finally { chain.retelling = false; }
  if (chain.fingerprint !== print) throw new Error(`This isn't what happened up to block ${chain.height}`);
  return blocks;
}

// ---------------------------------------------------------------- posting
const u = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const HEAD = 'FH', PIECE = 'FP', BIG_HEAD = 'FI', BIG_PIECE = 'FJ', LABEL = 16, MARK = 8, CHUNK = 685, BIG_CHUNK = 2848, FIXED = 4 + 1 + 32 + 32 + 32 + 2;
const DIRECT = 60, PER_LIST = Math.floor(CHUNK / MARK), BIG_LIST = Math.floor(BIG_CHUNK / MARK);  // marks in the first post, and in a piece that's a list of them
export const MOST = DIRECT * PER_LIST;                   // pieces in one pack
const headText = (head, id) => `FronkChain history\nChain: ${id}\nPack: ${sha256(head).toString('hex')}`;
const markOf = c => sha256(c).subarray(0, MARK);
const cutUp = (b, size) => Array.from({ length: Math.ceil(b.length / size) }, (_, i) => b.subarray(i * size, (i + 1) * size));

/**
 * Texts to post for one pack: a signed first piece that lists the others, and those. A long pack has lists in between.
 * Null if it's too long.
 */
export function toPosts(key, { from, count, start, end, bytes }, id, big = false) {
  const chunks = cutUp(bytes, big ? BIG_CHUNK : CHUNK);
  if (!chunks.length || bytes.length > MOST * CHUNK) return null;
  const marks = Buffer.concat(chunks.map(markOf)), lists = chunks.length > DIRECT ? cutUp(marks, (big ? BIG_LIST : PER_LIST) * MARK) : [];
  const head = Buffer.concat([u(from, 4), u(count, 1), Buffer.from(start, 'hex'), Buffer.from(end, 'hex'), b58decode(key.address), u(chunks.length, 2), lists.length ? Buffer.concat(lists.map(markOf)) : marks]);
  const label = sha256(head).subarray(0, LABEL);
  return [Buffer.concat([Buffer.from(big ? BIG_HEAD : HEAD), b58decode(sign(key.seed, headText(head, id))), head]), ...[...lists, ...chunks].map((c, i) => Buffer.concat([Buffer.from(big ? BIG_PIECE : PIECE), label, u(i, 2), c]))].map(b => b.toString('base64'));
}
/** Which blocks a pack is about, if this is a pack's first piece. */
export function headOf(text) {
  const b = Buffer.from((text ?? '').slice(0, 200), 'base64');
  return b.length > 71 && [HEAD, BIG_HEAD].includes(b.subarray(0, 2).toString('latin1')) ? { from: b.readUInt32BE(66), to: b.readUInt32BE(66) + b[70] } : null;
}
/** Reads what toPosts wrote, whichever order it comes in. Junk is dropped. */
export class Collector {
  constructor(id) { this.id = id; this.open = new Map(); this.loose = new Map(); }
  /** Returns a finished pack, or null. `time` is when Solana recorded it. */
  add(text, time = 0) {
    const b = Buffer.from(text ?? '', 'base64'), tag = b.subarray(0, 2).toString('latin1');
    if (tag === HEAD || tag === BIG_HEAD) {
      const head = b.subarray(66);
      if (head.length < FIXED + MARK) return null;
      const pieces = head.readUInt16BE(FIXED - 2), lists = pieces > DIRECT ? Math.ceil(pieces / (tag === HEAD ? PER_LIST : BIG_LIST)) : 0, label = sha256(head).subarray(0, LABEL).toString('hex');
      if (!pieces || pieces > MOST || head.length !== FIXED + (lists || pieces) * MARK || this.open.has(label)) return null;
      const by = b58encode(head.subarray(69, 101));
      if (!verify(by, headText(head, this.id), b58encode(b.subarray(2, 66)))) return null;
      const p = { label, from: head.readUInt32BE(0), count: head[4], start: head.subarray(5, 37).toString('hex'), end: head.subarray(37, 69).toString('hex'), by, time, lists, marks: cutUp(head.subarray(FIXED), MARK).map(m => m.toString('hex')), chunks: Array(lists + pieces).fill(null), left: lists + pieces, early: [] };
      if (!p.count || p.count > BUNDLE || p.from + p.count > 0xffffffff) return null;
      this.open.set(label, p);
      if (this.open.size > 2000) this.open.delete(this.open.keys().next().value);
      const early = this.loose.get(label) ?? []; this.loose.delete(label);
      let done = null;
      for (const [i, c] of early) done = this.piece(p, i, c) ?? done;
      return done;
    }
    if ((tag === PIECE && b.length > 20 && b.length <= 20 + CHUNK) || (tag === BIG_PIECE && b.length > 20 && b.length <= 20 + BIG_CHUNK)) {
      const label = b.subarray(2, 18).toString('hex'), p = this.open.get(label), i = b.readUInt16BE(18), chunk = b.subarray(20);
      if (p) return this.piece(p, i, chunk);
      const list = this.loose.get(label) ?? this.loose.set(label, []).get(label);
      if (list.length < MOST) list.push([i, chunk]);
      if (this.loose.size > 2000) this.loose.delete(this.loose.keys().next().value);
    }
    return null;
  }
  piece(p, i, chunk) {
    if (p.left <= 0 || p.chunks[i] !== null) return null;
    // Until all the lists are here, nobody can tell which pieces are genuine.
    if (i >= p.lists && p.lists && p.marks.length === p.lists) { if (p.early.length < MOST) p.early.push([i, chunk]); return null; }
    if (markOf(chunk).toString('hex') !== p.marks[i]) return null;
    p.chunks[i] = chunk; p.left--;
    let done = null;
    if (p.lists && p.marks.length === p.lists && p.chunks.slice(0, p.lists).every(Boolean)) {
      const marks = cutUp(Buffer.concat(p.chunks.slice(0, p.lists)), MARK).map(m => m.toString('hex'));
      if (marks.length !== p.chunks.length - p.lists) { p.left = 0; return null; }
      p.marks.push(...marks);
      const early = p.early; p.early = [];
      for (const [k, c] of early) done = this.piece(p, k, c) ?? done;
      if (done) return done;
    }
    if (p.left) return null;
    const bytes = Buffer.concat(p.chunks.slice(p.lists));
    p.chunks = []; p.left = 0; // posted twice? once is enough
    return { label: p.label, from: p.from, count: p.count, start: p.start, end: p.end, by: p.by, time: p.time, bytes };
  }
}
