// The whole history on disk, for people who want everything since block 1. It's kept in stretches, each in a folder of
// its own like this (see historian.js):
//
//   views-000.bin   finished blocks, up to a hundred at a time, ready to be shown
//   packs-000.bin   the packs they came from (see history.js), to hand on to others
//   people.bin      every address, 32 bytes each. The files above use their number in here
//   tail-N.br       the newest blocks, until there are a hundred to squeeze together
//   state-N.br      the ledger after block N, to carry on from. Finished stretches don't need it
//   about.json      how much of all that counts. It's written last, so a power cut can't leave a mess
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { b58decode, b58encode } from './crypto.js';
import { eventsOf } from './fronkonomy.js';

/** Whom an app told something about, if it talks the way Fronkonomy does. Only for finding things again, so a wrong guess does no harm. */
const named = e => { if (!e.logs?.length) return []; try { return eventsOf(e.logs).map(x => x.address); } catch { return []; } };
const PER_FILE = 10_000;        // blocks
export const VIEW = 100;        // blocks squeezed together
const { BROTLI_PARAM_QUALITY: QUALITY, BROTLI_PARAM_LGWIN: WINDOW } = zlib.constants;
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class Shelf {
  constructor(dir, id) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dir = dir; this.cache = new Map();
    let about = null;
    try { about = JSON.parse(fs.readFileSync(this.file('about.json'), 'utf8')); } catch { /* nothing here yet */ }
    if (about?.id !== id || about.version !== 1) { for (const f of fs.readdirSync(dir)) if (/^(views|packs|people|state|tail|about)/.test(f)) fs.rmSync(this.file(f)); about = { id, version: 1, height: 0, sizes: {}, people: 0, state: null, tail: null, sure: null }; }
    this.about = about;
    this.settle();
  }
  file(name) { return path.join(this.dir, name); }
  /** Cut off whatever was written after the last time it was all in order, and read the lists. */
  settle() {
    const { about } = this, sizes = { ...about.sizes, 'people.bin': about.people * 32 };
    for (const f of fs.readdirSync(this.dir)) {
      if (/^(views|packs)-\d+\.bin$|^people\.bin$/.test(f)) { if (!sizes[f]) fs.rmSync(this.file(f)); else if (fs.statSync(this.file(f)).size > sizes[f]) fs.truncateSync(this.file(f), sizes[f]); }
      else if (/^(state|tail)-/.test(f) && ![about.state, about.tail, about.sure?.state, about.sure?.tail].includes(f)) fs.rmSync(this.file(f));
    }
    for (const [f, n] of Object.entries(sizes)) if (n && (!fs.existsSync(this.file(f)) || fs.statSync(this.file(f)).size !== n)) throw new Error('Part of the saved history is missing');
    const all = about.people ? fs.readFileSync(this.file('people.bin')) : Buffer.alloc(0);
    this.people = Array.from({ length: about.people }, (_, i) => b58encode(all.subarray(i * 32, i * 32 + 32)));
    this.numbers = new Map(this.people.map((a, i) => [a, i]));
    this.views = []; this.packs = []; this.cache.clear();
    for (const [f, size] of Object.entries(about.sizes).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const fd = fs.openSync(this.file(f), 'r'), head = Buffer.alloc(16), isView = f.startsWith('views');
      for (let at = 0; at < size;) {
        fs.readSync(fd, head, 0, 16, at);
        const [from, count, a, b] = [0, 4, 8, 12].map(i => head.readUInt32LE(i));
        (isView ? this.views : this.packs).push({ file: f, at, from, count, a, b });
        at += 16 + a + b;
      }
      fs.closeSync(fd);
    }
    this.tail = about.tail ? this.fromText(zlib.brotliDecompressSync(fs.readFileSync(this.file(about.tail))).toString()) : [];
  }
  append(name, bytes) {
    const at = this.about.sizes[name] ?? 0;
    fs.writeFileSync(this.file(name), bytes, { flag: 'a' });
    this.about.sizes[name] = at + bytes.length;
    return at;
  }
  number(address) {
    let i = this.numbers.get(address);
    if (i === undefined) { this.numbers.set(address, i = this.people.length); this.people.push(address); this.fresh = [...(this.fresh ?? []), b58decode(address)]; }
    return i;
  }

  // ------------------------------------------------ finished blocks
  /** As text, with everybody's number for their address. Anything else that starts with an @ gets another one. */
  toText(blocks) {
    return JSON.stringify(blocks, (_, x) => (typeof x === 'bigint' ? `${x}n` : typeof x !== 'string' ? x : ADDRESS.test(x) && b58decode(x).length === 32 ? `@${this.number(x).toString(36)}` : x.startsWith('@') ? `@@${x.slice(1)}` : /^~*\d+n$/.test(x) ? `~${x}` : x));
  }
  fromText(text) {
    return JSON.parse(text, (_, x) => (typeof x !== 'string' ? x : x.startsWith('@@') ? x.slice(1) : x.startsWith('@') ? this.people[parseInt(x.slice(1), 36)] : /^\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : /^~+\d+n$/.test(x) ? x.slice(1) : x));
  }
  /** Adds the blocks that follow. Finished hundreds are written once and never touched again. */
  addViews(blocks) {
    for (const b of blocks) {
      this.tail.push({ ...b, ops: b.ops.map(({ sig, consent, ...op }) => op) });
      if (b.height % VIEW) continue;
      const opts = { params: { [QUALITY]: 9, [WINDOW]: 24 } }, z = x => zlib.brotliCompressSync(x, opts);
      const a = z(JSON.stringify(this.who(this.tail).map((x, i, l) => (i ? x - l[i - 1] : x)))), body = z(this.toText(this.tail));
      const from = this.tail[0].height, count = this.tail.length, name = `views-${String(Math.floor((from - 1) / PER_FILE)).padStart(4, '0')}.bin`;
      const at = this.append(name, Buffer.concat([u32(from), u32(count), u32(a.length), u32(body.length), a, body]));
      this.views.push({ file: name, at, from, count, a: a.length, b: body.length });
      this.tail = [];
    }
  }
  /** Numbers of those who did something in these blocks, or were sent something, lowest first. */
  who(blocks) { return [...new Set(blocks.flatMap(b => [...b.ops.flatMap(op => [op.from, op.to]), ...(b.events ?? []).flatMap(e => [e.address, ...named(e)])]).filter(Boolean).map(a => this.number(a)))].sort((x, y) => x - y); }
  get all() { return this.tail.length ? [...this.views, { from: this.tail[0].height, count: this.tail.length, tail: true }] : this.views; }
  read(entry, from, size) { const b = Buffer.alloc(size), fd = fs.openSync(this.file(entry.file), 'r'); try { fs.readSync(fd, b, 0, size, entry.at + 16 + from); } finally { fs.closeSync(fd); } return b; }
  view(v) {
    if (v.tail) return this.tail;
    const had = this.cache.get(v.from);
    if (had?.count === v.count) return had.blocks;
    const blocks = this.fromText(zlib.brotliDecompressSync(this.read(v, v.a, v.b)).toString());
    this.cache.set(v.from, { count: v.count, blocks });
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    return blocks;
  }
  find(height, all = this.all) {
    let lo = 0, hi = all.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1, v = all[m]; if (height < v.from) hi = m - 1; else if (height >= v.from + v.count) lo = m + 1; else return m; }
    return -1;
  }
  /** The block at `height` and those around it, because some of what's shown about it happens a little later. */
  around(height) {
    const { all } = this, i = this.find(height, all);
    if (i < 0) return null;
    return [i - 1, i, i + 1].flatMap(k => (all[k] ? this.view(all[k]) : [])).filter(b => Math.abs(b.height - height) <= 40);
  }
  /** Blocks up to `height`, newest first. */
  back(height, n) {
    const out = [], { all } = this;
    for (let i = this.find(Math.min(height, this.about.height), all); i >= 0 && out.length < n; i--) for (const b of [...this.view(all[i])].reverse()) if (b.height <= height && out.length < n) out.push(b);
    return out;
  }
  /** What somebody did or was sent, newest first, from before block `before`. Or `only` one kind of event, such as their casts. */
  past(address, before, n, shown = b => b, only = null) {
    const me = this.numbers.get(address), rows = [], { all } = this;
    if (me === undefined) return { rows, more: null };
    for (let i = all.length - 1; i >= 0; i--) {
      const v = all[i];
      if (v.from >= before) continue;
      let sum = 0;
      if (!v.tail && !JSON.parse(zlib.brotliDecompressSync(this.read(v, 0, v.a)).toString()).some(d => (sum += d) === me)) continue;
      for (const b of [...this.view(v)].reverse().map(b => (b.height >= before ? b : shown(b)))) {
        if (b.height >= before) continue;
        const own = only ? (b.events ?? []).filter(e => e.type === only && e.address === address).map(e => ({ event: e })) : [...b.ops.filter(op => op.from === address || op.to === address).map(op => ({ op })), ...(b.events ?? []).filter(e => e.address === address && e.amount !== undefined).map(e => ({ event: e }))];
        for (const x of own.reverse()) rows.push({ height: b.height, time: b.time, ...x });
        if (rows.length >= n) return { rows, more: b.height };
      }
    }
    return { rows, more: null };
  }

  // ------------------------------------------------ packs
  addPack({ from, count, start, end, bytes }) {
    const name = `packs-${String(Math.floor(from / PER_FILE)).padStart(4, '0')}.bin`, a = Buffer.from(start + end, 'hex');
    const at = this.append(name, Buffer.concat([u32(from), u32(count), u32(a.length), u32(bytes.length), a, bytes]));
    this.packs.push({ file: name, at, from, count, a: a.length, b: bytes.length });
  }
  pack(from) {
    const p = this.packs.find(x => x.from === from);
    if (!p) return null;
    const a = this.read(p, 0, p.a).toString('hex');
    return { from, count: p.count, start: a.slice(0, 64), end: a.slice(64), bytes: this.read(p, p.a, p.b) };
  }

  endOf(p) { return this.read(p, 32, 32).toString('hex'); }

  // ------------------------------------------------ keeping it in order
  /** Everything so far counts. `sure`: it's known to be what really happened, not only that it fits together. */
  save(height, state, sure) {
    const { about } = this;
    const old = [about.state, about.tail, about.sure?.state, about.sure?.tail], name = `state-${height}.br`, tail = this.tail.length ? `tail-${height}.br` : null;
    this.put(name, state);
    if (tail) this.put(tail, zlib.brotliCompressSync(this.toText(this.tail), { params: { [QUALITY]: 5 } }));
    if (this.fresh) { fs.writeFileSync(this.file('people.bin'), Buffer.concat(this.fresh), { flag: 'a' }); this.fresh = null; }
    Object.assign(about, { height, state: name, tail, people: this.people.length });
    if (sure) about.sure = { height, state: name, tail, people: about.people, sizes: { ...about.sizes } };
    this.put('about.json', JSON.stringify(about));
    for (const f of old) if (f && ![about.state, about.tail, about.sure?.state, about.sure?.tail].includes(f)) fs.rmSync(this.file(f), { force: true });
  }
  put(name, content) {
    const fd = fs.openSync(this.file(name + '.new'), 'w', 0o600);
    try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(this.file(name + '.new'), this.file(name));
  }
  /** Nothing will follow on this stretch, so the ledger at its end can go. */
  close() {
    const { about } = this, old = [about.state, about.sure?.state];
    if (!about.state) return;
    about.state = null; if (about.sure) about.sure.state = null;
    this.put('about.json', JSON.stringify(about));
    for (const f of old) if (f) fs.rmSync(this.file(f), { force: true });
  }
  /** What the ledger's fingerprint was after a block. */
  print(height) { return this.around(height)?.find(b => b.height === height)?.fingerprint ?? null; }
  state() { return this.about.state ? fs.readFileSync(this.file(this.about.state)) : null; }
  /** Back to the last block that's certain. */
  retreat() {
    const { sure } = this.about;
    Object.assign(this.about, sure ? { height: sure.height, state: sure.state, tail: sure.tail, people: sure.people, sizes: { ...sure.sizes } } : { height: 0, state: null, tail: null, people: 0, sizes: {} });
    this.fresh = null;
    this.put('about.json', JSON.stringify(this.about));
    this.settle();
  }
  get size() { return Object.values(this.about.sizes).reduce((n, x) => n + x, 0) + this.about.people * 32; }
}
