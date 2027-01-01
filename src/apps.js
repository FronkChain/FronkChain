// Apps: other people's code, with FRONK of its own, on everybody's node. (What runs the code is in vm.js.)
//
// An app has an address like anybody else, but nobody has the key to it: only its own code can pay from it.
// It sees who calls it and how much FRONK came along, keeps notes of its own, and can ask to be woken in a
// later block. Only then does it get to see a random number, made from the one ORE's round ended with. Nobody
// can know that number yet when a call is made, not even whoever makes the block.
//
// Whatever goes wrong in a call, all of it is undone, and only the steps that were used are paid for.
import zlib from 'node:zlib';
import { hitLode } from './battle.js';
import { b58decode, b58encode, sha256 } from './crypto.js';
import { cleanName, decent, nameKey, RESERVED } from './names.js';
import { load, MAX_CODE, run, Trap } from './vm.js';

const UNIT = 1_000_000n, must = (ok, why) => { if (!ok) throw new Error(why); };
export const PIECE = 480;                      // bytes of an app in one post
export const BIG_PIECE = 2700;                 // the same since BIG_FROM (see chain.js)
export const PIECES = 200;                     // at the most, squeezed
export const BYTE_PRICE = UNIT / 1000n;        // for putting an app on the chain: 0.001 FRONK a byte, squeezed
export const DATA = 600;                       // bytes that can go along with a call, by the rules
export const FITS = 570;                       // and how many fit into one post on Solana, whatever the numbers next to them are
export const CALL_STEPS = 5_000_000, BLOCK_STEPS = 20_000_000, WAKE_STEPS = 10_000_000; // one call, all calls in a block, and all apps that wake in it
export const STEPS_PRICE = 100n;               // millionths of a FRONK for each thousand steps, when it's quiet. Busy blocks make it climb: see `reprice`
export const KEEP_PRICE = 200n;                // millionths of a FRONK an app has to hold for each byte it keeps. Not a fee: it's free again once the note is gone
const WAKE_BASE = 5000;                        // steps for waking an app at all, besides one for each eight bytes of its program
const LOOK_STEPS = 2000;                       // for asking another app something, besides what that takes
export const CODE_ROOM = 700_000;               // letters of programs that the calls of one block may use, each counted once: about fifteen of the largest. More has to wait for the next block
export const UPDATE_WAIT = 1100;                // blocks before an update counts: about a day, so that people who don't like it can leave first
const PIECE_LIFE = 1100;                       // blocks an unfinished app is kept
const KEY = 64, VALUE = 1024, ROOM = 64 * 1024 * 1024; // bytes: one name, one note, and everything an app keeps
const LOGS = 64, LOG = 1024;
export const APP_KINDS = ['upload', 'call', 'play', 'pause'];
export const PAUSE = 3300, PAUSE_AGAIN = 10_000; // blocks: how long an author can pause an app at most, about three days, and how long after the last time began they can again
export const PLAY_LIFE = 2;                    // a play that comes too late for its block still counts in the next two

/** Which plays stand in each other's way: the same person, app and first byte. So one app can hold several games. */
export const laneOf = op => `${op.app}:${op.from}:${op.data.slice(0, 2)}`;
export const cost = (chain, steps) => (BigInt(steps) * chain.stepsPrice + 999n) / 1000n;
/** What a call costs on top of the ordinary fee. That one covers the first bit of running, which is all that most calls need. */
export const extra = (chain, steps, fee) => { const n = cost(chain, steps) - fee; return n > 0n ? n : 0n; };
/** What a call says it may cost to run, in thousandths of a FRONK. A good bit above today's price, because that can climb before the call gets its turn. */
export const mostFor = (chain, kilosteps) => { const c = cost(chain, kilosteps * 1000), n = c > chain.fee ? c * 3n / 2n - chain.fee : 0n; return n > 0n ? Number((n + 999n) / 1000n) : 0; };
export const holdFor = room => BigInt(room) * KEEP_PRICE;
/** After a block: an eighth dearer if it was full of calls, an eighth cheaper if there were none, and nothing below the quiet price. */
export function reprice(chain) {
  const half = BigInt(BLOCK_STEPS / 2), used = BigInt(Math.max(BLOCK_STEPS - chain.stepsLeft, chain.playSteps)), p = chain.stepsPrice, by = p * (used > half ? used - half : half - used) / half / 8n;
  chain.stepsPrice = used > half ? p + (by || 1n) : p - by < STEPS_PRICE ? STEPS_PRICE : p - by;
}
export const appAddress = (chain, no) => b58encode(sha256(`FronkChain app\nChain: ${chain.id}\nNumber: ${no}`));

/** number -> "code|author|block|wakes at|bytes of notes|1 if the author may update it|the next code|the block it starts in", and since STACK_FROM, if its author ever paused it, "|the block that began in|1 if it's on" */
export const readApp = (chain, no) => { const v = chain.apps.get(String(no)); if (!v) return null; const [code, by, height, wakes, room, open, next, at, since, off] = v.split('|'); return { no: Number(no), code, by, height: Number(height), wakes: Number(wakes), room: Number(room), open: open === '1', next: next || null, at: Number(at || 0), ...(since && { since: Number(since), off: off === '1' }), address: appAddress(chain, no) }; };
/** Whether its author has paused it. Ends by itself, and an app that's fixed forever can't be paused. */
export const paused = (a, height) => !!a.off && a.open && height < a.since + PAUSE;
export const keepApp = (chain, a) => chain.apps.set(String(a.no), [a.code, a.by, a.height, a.wakes, a.room, a.open ? 1 : 0, a.next ?? '', a.next ? a.at : '', ...(a.since ? [a.since, a.off ? 1 : 0] : [])].join('|'));

// ---------------------------------------------------------------- what an app can ask for
const P = 0x7f, L = 0x7e, fn = (params, results = []) => ({ params, results });
/** Everything there is besides an app's own memory. Numbers are places in its memory, except for amounts. */
export const HOST = {
  input_size: fn([], [P]), input: fn([P]), output: fn([P, P]), caller: fn([P]), self: fn([P]), amount: fn([], [L]), balance: fn([], [L]),
  height: fn([], [P]), time: fn([], [L]), random: fn([P]), get: fn([P, P, P, P], [P]), set: fn([P, P, P, P]), pay: fn([P, L]), burn: fn([L]), wake: fn([P]), log: fn([P, P]), fail: fn([P, P]), hash: fn([P, P, P]),
  early: fn([], [P]), square: fn([], [P]), lode: fn([], [P]), round: fn([], [L]), sol: fn([], [L]),
  locked: fn([P], [L]), signed: fn([P], [P]), named: fn([P, P, P], [P]), fee: fn([L]),
  left: fn([], [P]), spare: fn([], [L]), look: fn([P, P, P, P, P], [P]),
};
const READY = 5 * 1024 * 1024; // bytes of programs kept at hand. Once they're ready to run they take up about fifteen times as much
const ready = new Map(); // code we've already read, the newest last
export function codeOf(chain, hash) {
  if (ready.has(hash)) { const a = ready.get(hash); ready.delete(hash); ready.set(hash, a); return a; }
  const app = load(unpack(Buffer.from(chain.appCode.get(hash), 'base64')), HOST);
  ready.set(hash, app); let all = 0; for (const a of ready.values()) all += a.size; for (const [k, a] of ready) { if (all <= READY || k === hash) break; all -= a.size; ready.delete(k); }
  return app;
}
/** As it goes to Solana. */
export const squeezeCode = wasm => zlib.brotliCompressSync(wasm, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 18, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: wasm.length } });
/** Real programs shrink about three times. Much more than that is filler, made to keep every node busy for next to nothing. */
const SHRINK = 6;
const unpack = b => zlib.brotliDecompressSync(b, { maxOutputLength: Math.min(MAX_CODE, 2048 + b.length * SHRINK) });
export const codeHash = squeezed => sha256(squeezed).toString('hex');
/** The posts that put an app on the chain, or an update for app number `app`. `open`: the author may (still) update it later. */
export function piecesOf(wasm, { app: no = 0, open = false, size = PIECE } = {}) {
  const app = load(wasm, HOST); must(app.exports.has('call'), 'it needs a function called “call”');
  const b = squeezeCode(wasm), code = codeHash(b); must(wasm.length <= 2048 + b.length * SHRINK, 'it’s mostly filler: the same thing over and over'); const parts = Math.ceil(b.length / size); must(b.length <= PIECES * PIECE, 'it’s too large');
  return Array.from({ length: parts }, (_, part) => { const data = b.subarray(part * size, (part + 1) * size); return { kind: 'upload', app: no, open, code, part, parts, data: data.toString('hex'), amount: BigInt(data.length) * BYTE_PRICE }; });
}

/**
 * One run. Nothing touches the ledger until it's over: `got` holds the notes it changed, `paid` what it wants to pay.
 * `random` is null except when it wakes, and `quiet` runs may only look.
 */
function attempt(chain, a, name, limit, { from = null, amount = 0n, input = Buffer.alloc(0), random = null, round = null, early = false, aside = 0n, base = 0, quiet = false, deep = false, height, time }) {
  const app = codeOf(chain, a.code), got = new Map(), paid = [], logs = [], trap = why => { throw new Trap(why); };
  const have = chain.balance(a.address); // a call's own FRONK is in there already
  let left = have, burned = 0n, fees = 0n, room = a.room, wakes = a.wakes, output = Buffer.alloc(0);
  const only = () => { if (quiet) trap('it tried to change something while only looking'); };
  const keyAt = (me, at, n) => { n >>>= 0; if (!n || n > KEY) trap('the name of a note has to be 1 to 64 bytes'); return `${a.no}:${me.slice(at, n).toString('hex')}`; };
  const note = k => (got.has(k) ? got.get(k) : chain.appData.get(k));
  const calls = {
    input_size: () => input.length, input: (me, at) => { me.use(input.length >> 3); input.copy(me.slice(at, input.length)); },
    output: (me, at, n) => { if (n >>> 0 > 60_000) trap('that’s too much to give back'); me.use(n >>> 3); output = Buffer.from(me.slice(at, n)); },
    caller: (me, at) => { me.slice(at, 32).set(from ? b58decode(from) : Buffer.alloc(32)); }, self: (me, at) => { me.slice(at, 32).set(b58decode(a.address)); },
    amount: () => amount, balance: () => left, height: () => height, time: () => BigInt(time),
    random: (me, at) => { if (!random) trap('there’s only a random number when an app wakes'); me.slice(at, 32).set(random); },
    get: (me, k, kn, v, most) => { me.use(200); const x = note(keyAt(me, k, kn)); if (x === undefined || x === null) return -1; const b = Buffer.from(x, 'hex'), n = Math.min(b.length, most >>> 0); me.use(n >> 3); b.copy(me.slice(v, n), 0, 0, n); return b.length; },
    set: (me, k, kn, v, n) => {
      only(); n >>>= 0; if (n > VALUE) trap('a note can’t be longer than 1,024 bytes');
      const key = keyAt(me, k, kn), was = note(key) ?? null, now = n ? me.slice(v, n).toString('hex') : null, size = x => (x === null ? 0 : (kn >>> 0) + x.length / 2 + 40), more = size(now) - size(was);
      me.use(300 + (n >> 1)); // (what's kept has a price of its own: see holdFor)
      if ((room += more) > ROOM) trap('it keeps too much');
      got.set(key, now);
    },
    pay: (me, to, n) => { only(); me.use(500); if (n <= 0n || n > left) trap('it doesn’t have that much FRONK'); const address = b58encode(me.slice(to, 32)); if (chain.weak(address)) trap('nobody owns that address'); if (paid.length >= 100) trap('that’s too many payments at once'); left -= n; paid.push([address, n]); },
    burn: (me, n) => { only(); me.use(100); if (n <= 0n || n > left) trap('it doesn’t have that much FRONK'); left -= n; burned += n; },
    // A play was sent before anybody could know how this round ends, so that one may be decided by it. Everything else waits for a later round.
    early: () => (early ? 1 : 0),
    square: () => (round ? round.winningSquare : trap('that’s only known when an app wakes')), lode: () => (round ? (hitLode(chain, round) ? 1 : 0) : trap('that’s only known when an app wakes')), round: () => (round ? BigInt(round.id) : trap('that’s only known when an app wakes')),
    sol: () => (round ? round.sol.reduce((n, x) => n + BigInt(x), 0n) : trap('that’s only known when an app wakes')),
    // What the chain knows about somebody: how much they have locked, and how many checkpoints they signed.
    locked: (me, at) => { me.use(200); return chain.locked.get(b58encode(me.slice(at, 32))) ?? 0n; }, signed: (me, at) => { me.use(200); return chain.signs.get(b58encode(me.slice(at, 32))) ?? 0; },
    /** Whose public name something is. 0: nobody's, 1: somebody's, whose address goes in `to`, -1: it can't be a name. */
    named: (me, at, n, to) => {
      if (n >>> 0 > 20) return -1; me.use(5000); const name = Buffer.from(me.slice(at, n)).toString('latin1'); try { if (!name || cleanName(name) !== name) return -1; } catch { return -1; }
      if (RESERVED.has(nameKey(name)) || !decent(name)) return -1; const e = chain.findName(name); if (e) me.slice(to, 32).set(b58decode(e.by)); return e ? 1 : 0;
    },
    /** Pay something as a fee: half goes to whoever makes the block, and half is destroyed. */
    fee: (me, n) => { only(); me.use(100); if (n <= 0n || n > left) trap('it doesn’t have that much FRONK'); left -= n; fees += n; },
    wake: (me, at) => { only(); if (at !== 0 && at < height + (early ? 0 : 1)) trap('it can only be woken in a later block'); wakes = at; },
    log: (me, at, n) => { if (n >>> 0 > LOG || logs.length >= (round && chain.stacked(height) ? LOGS * 4 : LOGS)) trap('that’s too much to say'); me.use(50 + (n >>> 0)); logs.push(me.slice(at, n).toString('hex')); },
    fail: (me, at, n) => trap(Buffer.from(me.slice(at, Math.min(n >>> 0, 120))).toString().replace(/[^\x20-\x7e]/g, '?') || 'it said no'),
    hash: (me, at, n, to) => { me.use(100 + (n >>> 3) * 4); const h = sha256(Buffer.from(me.slice(at, n))); me.slice(to, 32).set(h); },
  };
  // What it could still pay out, after what it has to hold for its notes.
  calls.left = me => me.steps;
  calls.spare = () => { const n = left - holdFor(room); return n > 0n ? n : 0n; };
  // Ask another app something. That one can only answer: it can't change or pay anything, or ask others in turn.
  calls.look = (me, no, at, n, to, most) => {
    if (deep) trap('it was only asked something, and can’t ask others in turn');
    me.use(LOOK_STEPS); n >>>= 0; no >>>= 0; if (n > 1024) trap('that’s too much to ask');
    const question = Buffer.from(me.slice(at, n)), b = no === a.no ? null : readApp(chain, no); if (!b) return -1;
    const its = codeOf(chain, b.code); if (chain.stacked(height)) me.use(its.size); if (!its.exports.has('view')) return -1; // (getting a program ready takes about as long as that many steps)
    let x; try { x = attempt(chain, b, 'view', me.steps, { from: a.address, input: question, quiet: true, deep: true, height, time }); } catch (e) { if (!(e instanceof Trap)) throw e; me.use(e.steps ?? me.steps); if (!me.steps) trap('it ran out of steps'); return -1; }
    const some = Math.min(x.output.length, most >>> 0); me.use(x.steps + (some >> 3)); x.output.copy(me.slice(to, some), 0, 0, some); return x.output.length;
  };
  const { steps } = run(app, name, limit, calls);
  // (What was put aside for waking it, and wasn't needed, is its own again.)
  if (left + (aside ? aside - cost(chain, steps + base) : 0n) < holdFor(room) && (left < have || room > a.room)) throw Object.assign(new Trap(`it has to hold ${Number(holdFor(room)) / 1e6} FRONK for what it keeps`), { steps });
  return { steps, output, logs, apply() {
    for (const [k, v] of got) if (v === null) chain.appData.delete(k); else chain.appData.set(k, v);
    chain.balances.set(a.address, left); chain.supply -= burned; chain.fees += fees;
    for (const [to, n] of paid) chain.balances.set(to, chain.balance(to) + n);
    keepApp(chain, { ...a, room, wakes });
  }, paid, burned };
}
/** What people see of a run. */
const told = (type, a, from, x) => ({ type, app: a.no, ...(from && { address: from }), steps: x.steps, ...(x.logs?.length && { logs: x.logs }), ...(x.paid?.length && { paid: x.paid.map(([to, n]) => [to, n.toString()]) }), ...(x.burned && { burned: x.burned.toString() }), ...(x.why && { why: x.why }) });
/** Run it and keep what it did, or keep nothing if it failed. A mistake of ours is not a failed call, so that isn't caught here. */
function settle(chain, a, type, name, limit, about) {
  try { const x = attempt(chain, a, name, limit, about); x.apply(); return { ok: true, steps: x.steps, event: told(type, a, about.from, x) }; } catch (e) {
    if (name === 'wake' && e.misshapen) e.steps = 0; else if (!(e instanceof Trap)) throw e;
    return { ok: false, steps: e.steps ?? limit, event: told('app failed', a, about.from, { steps: e.steps ?? limit, why: e.message }) };
  }
}

// ---------------------------------------------------------------- actions
/** An action about apps. Checks everything first and throws without a trace if it can't be done. */
export function act(chain, op, fee) {
  const { from, amount } = op, height = chain.height + 1, have = chain.balance(from);
  if (op.kind === 'upload') {
    must(/^[0-9a-f]{64}$/.test(op.code) && Number.isInteger(op.part) && op.parts >= 1 && op.parts <= PIECES && op.part < op.parts, 'that piece doesn’t belong anywhere');
    must(typeof op.data === 'string' && op.data.length && op.data.length <= (chain.big(height) ? BIG_PIECE : PIECE) * 2 && /^([0-9a-f]{2})+$/.test(op.data), 'that piece has the wrong size');
    const old = op.app ? readApp(chain, op.app) : null;
    if (op.app) { must(old, 'there is no such app'); must(old.by === from, 'only its author can update an app'); must(old.open, 'that app is fixed forever'); must(old.code !== op.code && old.next !== op.code, 'that’s what it is already'); }
    must(amount === BigInt(op.data.length / 2) * BYTE_PRICE, 'wrong price for a piece of an app');
    must(have >= amount + fee, 'not enough FRONK');
    const name = part => `${from}:${op.app}${op.open ? '+' : ''}:${op.code}:${part}`;
    must(!chain.appParts.has(name(op.part)), 'that piece is there already');
    const others = Array.from({ length: op.parts }, (_, i) => i).filter(i => i !== op.part).map(i => chain.appParts.get(name(i))?.split('|'));
    must(others.every(o => !o || Number(o[1]) === op.parts), 'that piece belongs to something else');
    let app = null;
    if (others.every(Boolean)) { // the last one: put it together, and only take it if it's an app
      const all = [...others.map(o => o[2])]; all.splice(op.part, 0, op.data);
      const b = Buffer.from(all.join(''), 'hex'); must(b.length <= PIECES * PIECE, 'it’s too large');
      must(codeHash(b) === op.code, 'the pieces don’t make what was promised');
      let wasm; try { wasm = unpack(b); } catch { throw new Error('the pieces don’t make an app'); }
      must(load(wasm, HOST).exports.has('call'), 'an app needs a function called “call”');
      app = b.toString('base64');
    }
    chain.balances.set(from, have - amount - fee); chain.fees += amount + fee;
    if (!app) { chain.appParts.set(name(op.part), `${height}|${op.parts}|${op.data}`); return; }
    for (let i = 0; i < op.parts; i++) chain.appParts.delete(name(i));
    if (!chain.appCode.has(op.code)) chain.appCode.set(op.code, app);
    if (old) {
      keepApp(chain, { ...old, open: op.open, next: op.code, at: height + UPDATE_WAIT }); if (old.next) forget(chain, old.next);
      chain.happened = [...chain.happened, { type: 'app update', app: old.no, address: from, at: height + UPDATE_WAIT }];
      return;
    }
    const no = ++chain.appCount;
    keepApp(chain, { no, code: op.code, by: from, height, wakes: 0, room: 0, open: op.open });
    chain.happened = [...chain.happened, { type: 'new app', app: no, address: from }];
    return;
  }
  const a = readApp(chain, op.app); must(a, 'there is no such app');
  if (op.kind === 'pause') { // the author stops it, or lets it go on. It can't be changed or pay anybody meanwhile, and whatever it holds stays
    must(chain.stacked(height), 'that opens later'); must(a.by === from, 'only its author can pause an app'); must(a.open, 'that app is fixed forever'); must(amount === 0n && typeof op.on === 'boolean', 'that’s free, besides the fee'); must(paused(a, height) !== op.on, op.on ? 'it’s paused already' : 'it isn’t paused');
    const fresh = !a.since || height >= a.since + PAUSE; must(!op.on || !fresh || !a.since || height >= a.since + PAUSE_AGAIN, `it can only be paused again from block ${(a.since ?? 0) + PAUSE_AGAIN}`); must(have >= fee, 'not enough FRONK');
    chain.balances.set(from, have - fee); chain.fees += fee; const next = { ...a, since: op.on && fresh ? height : a.since, off: op.on }; keepApp(chain, next);
    chain.happened = [...chain.happened, { type: op.on ? 'app paused' : 'app goes on', app: a.no, address: from, ...(op.on && { until: next.since + PAUSE }) }]; return;
  }
  must(!paused(a, height), `its author paused it, until block ${(a.since ?? 0) + PAUSE} at the latest`);
  must(typeof op.data === 'string' && op.data.length <= DATA * 2 && /^([0-9a-f]{2})*$/.test(op.data), `at most ${DATA} bytes can go along`);
  const early = op.kind === 'play', turn = laneOf(op);
  // A play has no number of its own. It names a block instead, and each block's can be used once for each app and each first byte of what's sent along, so nobody can send a copy of it to make them pay again.
  if (early) { must(Number.isInteger(op.block) && op.block + PLAY_LIFE >= height, 'that came too late'); must(op.block > (chain.plays.get(turn) ?? 0), 'you already played for that block'); }
  const limit = op.steps * 1000; must(Number.isInteger(op.steps) && limit >= 1000 && limit <= CALL_STEPS, 'that’s too few or too many steps');
  must(Number.isInteger(op.most) && op.most >= 0 && extra(chain, limit, fee) <= BigInt(op.most) * 1000n, 'running apps costs more than that at the moment');
  must(limit <= chain.stepsLeft, 'this block has no room left for that, so it’s for the next one');
  const fresh = chain.stacked(height) && !chain.codes.some(x => x[0] === a.code), its = chain.appCode.get(a.code).length;
  must(!fresh || chain.codes.reduce((n, x) => n + x[1], its) <= CODE_ROOM, 'this block has no room left for another app, so it’s for the next one');
  must(amount >= 0n && have >= amount + fee + extra(chain, limit, fee), 'not enough FRONK');
  // From here on it counts, whether the app likes it or not. Otherwise anybody could keep every node busy for free.
  if (fresh) chain.codes = [...chain.codes, [a.code, its]];
  chain.balances.set(from, have - amount); chain.balances.set(a.address, chain.balance(a.address) + amount);
  let x;
  try { x = settle(chain, a, 'app', 'call', limit, { from, amount, input: Buffer.from(op.data, 'hex'), early, height, time: chain.clock_ || (chain.last?.time ?? 0) }); } catch (e) { chain.balances.set(a.address, chain.balance(a.address) - amount); chain.balances.set(from, have); throw e; }
  if (early) chain.plays.set(turn, op.block);
  if (!x.ok) { chain.balances.set(a.address, chain.balance(a.address) - amount); chain.balances.set(from, chain.balance(from) + amount); }
  const price = extra(chain, x.steps, fee) + fee;
  chain.balances.set(from, chain.balance(from) - price); chain.fees += price; chain.stepsLeft -= x.steps;
  chain.happened = [...chain.happened, x.event];
}

/**
 * What apps say is only for showing, and it isn't part of the fingerprint. The last two hundred blocks stay in memory, so of a block
 * that's full of it only so much is kept: whoever said the least first.
 */
export const LOG_ROOM = 500_000; // letters
export function trimLogs(events) {
  const size = e => e.logs.reduce((n, l) => n + l.length, 0); let left = LOG_ROOM;
  for (const [e, n] of events.filter(e => Array.isArray(e.logs)).map(e => [e, size(e)]).sort((x, y) => x[1] - y[1])) { if (n > left) { delete e.logs; left = 0; } else left -= n; }
}

/** Code that no app uses any more. */
function forget(chain, code) { for (const no of chain.apps.keys()) { const a = readApp(chain, no); if (a.code === code || a.next === code) return; } chain.appCode.delete(code); }
/** Updates whose day has come. Everything the app kept and holds stays. */
export function renew(chain) {
  const events = [], height = chain.height + 1;
  for (const no of chain.apps.keys()) { const a = readApp(chain, no); if (!a.next || a.at > height) continue; keepApp(chain, { ...a, code: a.next, next: null }); forget(chain, a.code); events.push({ type: 'app updated', app: a.no }); }
  return events;
}
/** Before a block's actions: wake whoever asked for it, in order. They pay for it themselves. Returns what happened. */
export function wakeApps(chain, round) {
  const height = chain.height + 1, events = [], due = [];
  if ((round.winningSquare ?? null) === null) return events; // ORE had no number this time, so they sleep on
  for (const no of chain.apps.keys()) { const a = readApp(chain, no); if (a.wakes && a.wakes <= height && !paused(a, height)) due.push(a); }
  // Four times as much since STACK_FROM. A phone does all of it in a second or two, and there's more than a minute between blocks.
  const more = chain.stacked(chain.height + 1) ? 4 : 1, each = CALL_STEPS * more; let left = WAKE_STEPS * more;
  for (const a of due.sort((x, y) => x.wakes - y.wakes || x.no - y.no)) {
    const have = chain.balance(a.address), spare = have - holdFor(a.room), can = spare > 0n ? spare * 1000n / chain.stepsPrice : 0n, afford = Number(can > BigInt(each) ? each : can), limit = Math.min(each, afford);
    if (left < each) break; // the others are first in line next time
    keepApp(chain, { ...a, wakes: 0 });
    const now = { ...a, wakes: 0 }, random = sha256(`FronkChain app random\nApp: ${a.no}\nRound: ${round.id}\nNumber: ${round.rng}`);
    if (limit < 1000 || !codeOf(chain, a.code).exports.has('wake')) { events.push(told('app failed', a, null, { steps: 0, why: limit < 1000 ? 'it can’t pay to be woken' : 'it has nothing to do when it wakes' })); continue; }
    const base = WAKE_BASE + (codeOf(chain, a.code).size >> 3); if (limit <= base) { events.push(told('app failed', a, null, { steps: 0, why: 'it can’t pay to be woken' })); continue; }
    // Set the most it may cost aside first, so that it can't pay that away.
    const most = cost(chain, limit); chain.balances.set(a.address, have - most);
    const x = settle(chain, now, 'app woke', 'wake', limit - base, { base, random, round, aside: most, height, time: round.time }), price = cost(chain, x.steps + base);
    chain.balances.set(a.address, chain.balance(a.address) + most - price); chain.fees += price; left -= x.steps + base; x.event.steps += base;
    events.push(x.event);
  }
  return events;
}
export function tidyParts(chain) { for (const [k, b] of chain.plays) if (b + PLAY_LIFE <= chain.height) chain.plays.delete(k); for (const [k, v] of chain.appParts) if (Number(v.split('|')[0]) <= chain.height + 1 - PIECE_LIFE) chain.appParts.delete(k); }

/** Ask an app something, on this computer only. Nothing is kept and nobody pays. */
export function view(chain, no, input = Buffer.alloc(0), from = null, limit = CALL_STEPS) {
  const a = readApp(chain, no); must(a, 'there is no such app'); must(codeOf(chain, a.code).exports.has('view'), 'this app has nothing to show');
  return attempt(chain, a, 'view', limit, { from, input, quiet: true, height: chain.height + 1, time: chain.last?.time ?? 0 }).output;
}
