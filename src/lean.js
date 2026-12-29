// Lean checkpoint updates, since LEAN_FROM in chain.js. An update only has to say what is different from a ledger the
// reader already has. The older kind (see captureUpdate) repeats a whole value whenever any of it changed: a full tank
// of trophies for one new fish. This one compares piece by piece, and writes numbers as what was added to them.
//
// Unpacked, an update is: a 1, then how long the first part is, then
//   counts   how many entries changed in each list, which ones, and how much of the old text to keep
//   pieces   new text, each with its length in the counts
import { parse, text } from './notation.js';

const TOKENS = /[0-9A-Za-z]+|[^0-9A-Za-z]/gu, tokens = s => s.match(TOKENS) ?? [];
const MOST = 40_000; // comparisons for one value: beyond this we'd rather repeat the middle
const GONE = 0, SUM = 1, COUNT = 2, EDIT = 3, WHOLE = 4, SHARE = 5, MIXED = 6;
const zig = n => (n >= 0n ? n * 2n : -n * 2n - 1n), zag = n => (n & 1n ? -(n + 1n) / 2n : n / 2n);
/** "bucket:fronkles", what most miners who never linked have waiting. */
const share = v => { const m = typeof v === 'string' && /^(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(v); return m && { bucket: m[1], sum: BigInt(m[2]) }; };

class Writer {
  constructor() { this.bytes = []; this.pieces = []; }
  n(x) { for (x = BigInt(x); x > 127n; x >>= 7n) this.bytes.push(Number(x & 127n) | 128); this.bytes.push(Number(x)); }
  s(x) { const b = Buffer.from(x); this.n(b.length); this.pieces.push(b); }
  done() { const head = new Writer(); head.n(this.bytes.length); return Buffer.concat([Buffer.from([1, ...head.bytes]), Buffer.from(this.bytes), ...this.pieces]); }
}
class Reader {
  constructor(b) {
    this.b = b; this.at = 1; this.end = b.length;
    const size = this.n(); this.end = this.at + size; this.piece = this.end;
    if (this.end > b.length) throw new Error('Damaged checkpoint update');
  }
  big() {
    for (let x = 0n, shift = 0n; ; shift += 7n) {
      if (this.at >= this.end || shift > 700n) throw new Error('Damaged checkpoint update');
      const c = this.b[this.at++]; x |= BigInt(c & 127) << shift;
      if (c < 128) return x;
    }
  }
  n() { const x = this.big(); if (x > 0xffffffffn) throw new Error('Damaged checkpoint update'); return Number(x); }
  s() { const size = this.n(), from = this.piece; if (from + size > this.b.length) throw new Error('Damaged checkpoint update'); return this.b.toString('utf8', from, this.piece += size); }
  finish() { if (this.at !== this.end || this.piece !== this.b.length) throw new Error('Damaged checkpoint update'); }
}

/** How to get from one text to another: keep so many tokens, drop so many, put this in, and again. The rest stays. */
function edit(w, from, to) {
  const a = tokens(from), b = tokens(to), least = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < least && a[head] === b[head]) head++;
  while (tail < least - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail, steps = [];
  if (n * m > MOST) steps.push([head, n, b.slice(head, head + m).join('')]);
  else if (n || m) {
    // same[i][j]: how much the rest of both has in common
    const row = m + 1, same = new Uint16Array((n + 1) * row), alike = (i, j) => a[head + i] === b[head + j];
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) same[i * row + j] = alike(i, j) ? same[(i + 1) * row + j + 1] + 1 : Math.max(same[(i + 1) * row + j], same[i * row + j + 1]);
    let i = 0, j = 0, keep = head;
    while (i < n || j < m) {
      let drop = 0, put = '';
      while ((i < n || j < m) && !(i < n && j < m && alike(i, j))) {
        if (j >= m || (i < n && same[(i + 1) * row + j] >= same[i * row + j + 1])) { i++; drop++; } else put += b[head + j++];
      }
      steps.push([keep, drop, put]); keep = 0;
      while (i < n && j < m && alike(i, j)) { i++; j++; keep++; }
    }
  }
  w.n(steps.length);
  for (const [keep, drop, put] of steps) { w.n(keep); w.n(drop); w.s(put); }
}
function edited(r, from) {
  const a = tokens(from), out = []; let at = 0;
  for (let n = r.n(); n--;) { const keep = r.n(), drop = r.n(); if (at + keep + drop > a.length) throw new Error('Damaged checkpoint update'); for (const end = at + keep; at < end; at++) out.push(a[at]); out.push(r.s()); at += drop; }
  return out.concat(a.slice(at)).join('');
}

function kind(old, v) {
  if (v === undefined) return GONE;
  if (typeof v === 'bigint') return old === undefined || typeof old === 'bigint' ? SUM : WHOLE;
  if (Number.isSafeInteger(v)) return old === undefined || Number.isSafeInteger(old) ? COUNT : WHOLE;
  if (typeof v !== 'string') return WHOLE;
  const now = share(v), then = share(old);
  if (now && (old === undefined ? now.bucket === '0' : then?.bucket === now.bucket)) return SHARE;
  return EDIT;
}
function put(w, how, old, v) {
  if (how === SUM) w.n(zig(v - (old ?? 0n)));
  else if (how === COUNT) w.n(zig(BigInt(v) - BigInt(old ?? 0)));
  else if (how === SHARE) w.n(zig(share(v).sum - (share(old)?.sum ?? 0n)));
  else if (how === EDIT) edit(w, old ?? '', v);
  else if (how === WHOLE) w.s(text(v));
}
function take(r, how, old) {
  if (how === GONE) return undefined;
  if (how === SUM) { if (old !== undefined && typeof old !== 'bigint') throw new Error('Damaged checkpoint update'); return (old ?? 0n) + zag(r.big()); }
  if (how === COUNT) { const n = Number(BigInt(old ?? 0) + zag(r.big())); if (!Number.isSafeInteger(n)) throw new Error('Damaged checkpoint update'); return n; }
  if (how === SHARE) { const then = old === undefined ? { bucket: '0', sum: 0n } : share(old), sum = then && then.sum + zag(r.big()); if (!then || sum < 0n) throw new Error('Damaged checkpoint update'); return `${then.bucket}:${sum}`; }
  if (how === EDIT) { if (typeof (old ?? '') !== 'string') throw new Error('Damaged checkpoint update'); return edited(r, old ?? ''); }
  if (how === WHOLE) return parse(r.s());
  throw new Error('Damaged checkpoint update');
}

/** One list. Those that were in it already go by their place in it, and new ones by their place among `people` if they have one. */
function putList(w, a, b, people) {
  const changed = [...a.keys()].filter(k => a.get(k) !== b.get(k)), added = [...b.keys()].filter(k => !a.has(k));
  w.n(changed.length); w.n(added.length);
  if (!changed.length && !added.length) return;
  if (changed.length) {
    const set = new Set(changed); let last = -1;
    changed.length = 0;
    [...a.keys()].sort().forEach((k, i) => { if (set.has(k)) { w.n(i - last - 1); last = i; changed.push(k); } });
  }
  for (const k of added) { const i = people().get(k); w.n(i === undefined ? 0 : i + 1); if (i === undefined) w.s(k); }
  const all = [...changed, ...added], how = all.map(k => kind(a.get(k), b.get(k))), one = how.every(h => h === how[0]);
  w.n(one ? how[0] : MIXED);
  if (!one) for (const h of how) w.n(h);
  all.forEach((k, i) => put(w, how[i], a.get(k), b.get(k)));
}
function takeList(r, a, names) {
  const n = r.n(), m = r.n();
  if (!n && !m) return new Map(a);
  const b = new Map(a), all = [];
  if (n) { const old = [...a.keys()].sort(); for (let i = 0, at = -1; i < n; i++) { at += r.n() + 1; if (at >= old.length) throw new Error('Damaged checkpoint update'); all.push(old[at]); } }
  for (let i = 0; i < m; i++) { const at = r.n(), k = at ? names()[at - 1] : r.s(); if (k === undefined || b.has(k)) throw new Error('Damaged checkpoint update'); all.push(k); }
  const one = r.n(), how = all.map(() => (one === MIXED ? r.n() : one));
  all.forEach((k, i) => { const v = take(r, how[i], a.get(k)); if (v === undefined) b.delete(k); else b.set(k, v); });
  return b;
}

const everybody = base => [...new Set([...base.balances.keys(), ...base.waiting.keys()])].sort();
/** `maps` and `small`: the names of the lists and of the single values. `more`: anything else, written out in full. */
export function writeLean(base, now, { maps, small, more }) {
  const w = new Writer(); let index; const people = () => (index ??= new Map(everybody(base).map((k, i) => [k, i])));
  for (const k of maps) putList(w, base[k], now[k], people);
  for (const k of small) edit(w, base.small[k] ?? '', text(now[k]) ?? '');
  w.s(text(more));
  return w.done();
}
export function readLean(base, bytes, { maps, small }) {
  const r = new Reader(bytes), out = {}; let list; const names = () => (list ??= everybody(base));
  for (const k of maps) out[k] = takeList(r, base[k], names);
  for (const k of small) { const t = edited(r, base.small[k] ?? ''); out[k] = t === '' ? undefined : parse(t); }
  out.more = parse(r.s());
  r.finish();
  return out;
}
