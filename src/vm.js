// Runs other people's code, the same way on every computer and never for longer than was paid for.
//
// Apps are WebAssembly, a common format that several languages can be turned into. We don't hand them to
// the computer's own WebAssembly engine, because that one can't count steps, and how deep calls may go
// differs from computer to computer. Instead they're read into a flat list of simple instructions, and
// a loop goes through them one at a time. That's slower, and much easier to be sure about.
//
// What isn't allowed: numbers with a point (computers don't all agree on those), threads,
// more than one memory, and anything newer than what's listed here. Everything an app can do besides
// working on its own memory goes through the few functions in `host`.
import { Buffer } from 'node:buffer';

export const PAGE = 65536, MAX_PAGES = 64;     // four megabytes for each run, and gone afterwards
export const MAX_CODE = 256 * 1024;            // bytes of one app
const MAX_FRAMES = 200, MAX_VALUES = 20_000;   // calls inside calls, and numbers being worked on
const MAX_LOCALS = 500, MAX_FUNCS = 3000, MAX_TABLE = 3000;

/** The app did something that isn't allowed, or gave up. Everything it did in this run is undone. */
export class Trap extends Error {}
const trap = why => { throw new Trap(why); };
const bad = why => { throw Object.assign(new Error(`This isn’t an app FronkChain can run: ${why}`), { misshapen: true }); };

const I32 = 0x7f, I64 = 0x7e;
// Our own names for a few instructions, next to WebAssembly's numbers.
const BR = 0x0c, BR_IF = 0x0d, BR_TABLE = 0x0e, RETURN = 0x0f, CALL = 0x10, CALL_INDIRECT = 0x11, BR_UNLESS = 0x100, HOST = 0x101, COPY = 0x102, FILL = 0x103;

/** What an instruction takes from the values being worked on, and what it leaves there. */
const SHAPES = new Map();
const shape = (from, to, takes, gives, cost = 1) => { for (let op = from; op <= to; op++) SHAPES.set(op, { takes, gives, cost }); };
shape(0x28, 0x28, 1, 1, 2); shape(0x29, 0x29, 1, 1, 6); shape(0x2c, 0x2f, 1, 1, 2); shape(0x30, 0x35, 1, 1, 6);  // reading memory
shape(0x36, 0x36, 2, 0, 2); shape(0x37, 0x37, 2, 0, 6); shape(0x3a, 0x3b, 2, 0, 2); shape(0x3c, 0x3e, 2, 0, 6);  // writing it
shape(0x45, 0x45, 1, 1); shape(0x46, 0x4f, 2, 1); shape(0x50, 0x50, 1, 1, 2); shape(0x51, 0x5a, 2, 1, 3);           // comparing
shape(0x67, 0x69, 1, 1, 2); shape(0x6a, 0x6c, 2, 1); shape(0x6d, 0x70, 2, 1, 2); shape(0x71, 0x78, 2, 1);         // 32 bits
shape(0x79, 0x7b, 1, 1, 12); shape(0x7c, 0x7e, 2, 1, 4); shape(0x7f, 0x82, 2, 1, 6); shape(0x83, 0x8a, 2, 1, 5);   // 64 bits
shape(0xa7, 0xa7, 1, 1, 3); shape(0xac, 0xad, 1, 1, 3); shape(0xc0, 0xc1, 1, 1); shape(0xc2, 0xc4, 1, 1, 4);       // from one to the other

class Reader {
  constructor(bytes, at = 0, end = bytes.length) { this.bytes = bytes; this.at = at; this.end = end; }
  u8() { if (this.at >= this.end) bad('it ends too early'); return this.bytes[this.at++]; }
  /** A whole number in WebAssembly's own notation, at most 32 bits. */
  u32() { let v = 0, shift = 0; for (; ;) { const b = this.u8(); if (shift === 28 && b > 15) bad('a number is too large'); v += (b & 127) * 2 ** shift; if (b < 128) return v; shift += 7; } }
  signed(bits) {
    let v = 0n, shift = 0n;
    for (; ;) { const b = this.u8(); v |= BigInt(b & 127) << shift; shift += 7n; if (b < 128) { if (b & 64) v |= -1n << shift; break; } if (shift >= BigInt(bits)) bad('a number is too large'); }
    if (BigInt.asIntN(bits, v) !== v) bad('a number is too large');
    return v;
  }
  take(n) { if (this.at + n > this.end) bad('it ends too early'); return this.bytes.subarray(this.at, this.at += n); }
  name() { return Buffer.from(this.take(this.u32())).toString('latin1'); }
  list(f, most = 100_000) { const n = this.u32(); if (n > most) bad('it has too many parts'); return Array.from({ length: n }, (_, i) => f(i)); }
}
const valueType = t => (t === I32 || t === I64 ? t : bad('it uses numbers with a point, or something newer'));

/** Read an app and get it ready to run. `host` says which outside functions there are: name -> { params, results }. */
export function load(bytes, host) {
  if (bytes.length > MAX_CODE) bad('it’s too large');
  const r = new Reader(bytes);
  if (Buffer.from(r.take(8)).toString('hex') !== '0061736d01000000') bad('it isn’t WebAssembly');
  const app = { size: bytes.length, types: [], imports: [], funcs: [], table: [], memory: null, globals: [], exports: new Map(), data: [] };
  const defined = [], bodies = [], elements = []; let last = 0, tables = 0, dataCount = null;
  const constant = () => { // a fixed starting value
    const op = r.u8(), v = op === 0x41 ? Number(r.signed(32)) : op === 0x42 ? r.signed(64) : bad('a starting value has to be a plain number');
    if (r.u8() !== 0x0b) bad('a starting value has to be a plain number');
    return v;
  };
  const ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 10]; // section numbers to their place in line
  while (r.at < r.end) {
    const id = r.u8(), size = r.u32(), end = r.at + size;
    if (end > r.end) bad('it ends too early');
    if (id === 0) { r.at = end; continue; } // notes for people
    if (id > 12 || ORDER[id] <= last) bad('its parts are out of order');
    last = ORDER[id];
    const whole = r.end; r.end = end;
    if (id === 1) app.types = r.list(() => { if (r.u8() !== 0x60) bad('it uses something newer'); const params = r.list(() => valueType(r.u8()), 50), results = r.list(() => valueType(r.u8()), 1); return { params, results }; }, 1000);
    else if (id === 2) app.imports = r.list(() => {
      const from = r.name(), name = r.name(); if (r.u8() !== 0) bad('it needs something from outside besides functions');
      const type = app.types[r.u32()], known = from === 'fronk' && Object.hasOwn(host, name) ? host[name] : bad(`it asks for “${name.slice(0, 40)}”, which there is none of`);
      if (!type || String(type.params) !== String(known.params) || String(type.results) !== String(known.results)) bad(`it uses “${name}” in a wrong way`);
      return { name, type };
    }, 100);
    else if (id === 3) defined.push(...r.list(() => app.types[r.u32()] ?? bad('a function has no type'), MAX_FUNCS));
    else if (id === 4) r.list(() => { if (r.u8() !== 0x70 || tables++) bad('it uses something newer'); const flags = r.u8(), min = r.u32(); if (flags > 1 || min > MAX_TABLE) bad('its table is too large'); if (flags) r.u32(); app.table = Array(min).fill(-1); }, 1);
    else if (id === 5) r.list(() => { const flags = r.u8(), min = r.u32(), max = flags === 1 ? r.u32() : MAX_PAGES; if (flags > 1 || min > MAX_PAGES) bad('it wants too much memory'); app.memory = { min, max: Math.min(max, MAX_PAGES) }; }, 1);
    else if (id === 6) app.globals = r.list(() => { const type = valueType(r.u8()), changes = r.u8(); if (changes > 1) bad('it uses something newer'); return { type, changes: !!changes, value: constant() }; }, 1000);
    else if (id === 7) r.list(() => { const name = r.name(), kind = r.u8(), i = r.u32(); if (kind === 0) app.exports.set(name, i); }, 1000);
    else if (id === 8) app.start = r.u32(); // gets things ready before every run, and those steps count as well
    else if (id === 9) r.list(() => { if (r.u32() !== 0) bad('it uses something newer'); elements.push([constant(), r.list(() => r.u32(), MAX_TABLE)]); }, 1000);
    else if (id === 10) bodies.push(...r.list(() => { const n = r.u32(), at = r.at; r.take(n); return [at, at + n]; }, MAX_FUNCS));
    else if (id === 11) app.data = r.list(() => { if (r.u32() !== 0) bad('it uses something newer'); return [constant(), Buffer.from(r.take(r.u32()))]; }, 10_000);
    else if (id === 12) dataCount = r.u32();
    if (r.at !== end) bad('a part has the wrong size');
    r.end = whole;
  }
  if (bodies.length !== defined.length || (dataCount !== null && dataCount !== app.data.length)) bad('its parts don’t belong together');
  app.count = app.imports.length;
  const types = [...app.imports.map(i => i.type), ...defined];
  for (const [at, list] of elements) list.forEach((f, i) => { if (typeof at !== 'number' || at < 0 || at + i >= app.table.length || !types[f]) bad('its table is wrong'); app.table[at + i] = f; });
  for (const [at, b] of app.data) if (typeof at !== 'number' || at < 0 || !app.memory || at + b.length > app.memory.min * PAGE) bad('its data doesn’t fit in its memory');
  app.funcs = bodies.map(([at, end], i) => flatten(app, types, defined[i], new Reader(bytes, at, end)));
  app.types_ = types;
  if (app.start !== undefined && (!app.funcs[app.start - app.count] || types[app.start].params.length || types[app.start].results.length)) bad('it starts in a wrong way');
  // Whether every instruction gets the kind of number it expects is something the computer's own engine is good at.
  // Only plain instructions are left by now, and what's right and wrong about those will never change.
  if (!WebAssembly.validate(bytes)) bad('its instructions don’t fit together');
  return app;
}

/** One function as a flat list: what to do, and up to three numbers that go with it. Jumps say where to and what to keep. */
function flatten(app, types, type, r) {
  const locals = [...type.params]; let total = locals.length;
  r.list(() => { const n = r.u32(), t = valueType(r.u8()); if ((total += n) > MAX_LOCALS) bad('a function has too many variables'); for (let i = 0; i < n; i++) locals.push(t); }, MAX_LOCALS);
  const op = [], a = [], b = [], c = [], cost = [];
  const emit = (o, x = 0, y = 0, z = 0, price = 1) => { op.push(o); a.push(x); b.push(y); c.push(z); cost.push(price); return op.length - 1; };
  let height = 0, most = 0, dead = 0; // dead: how many blocks deep we are in code that's never reached
  const blocks = [{ kind: 'func', height: 0, gives: type.results.length, jumps: [] }];
  const move = (takes, gives) => { height += gives - takes; if (height > most) most = height; if (height < blocks.at(-1).height) bad('its instructions don’t fit together'); };
  const stop = () => { dead = 1; height = blocks.at(-1).height; };
  const blockType = () => { const t = r.u8(); return t === 0x40 ? 0 : (valueType(t), 1); };
  /** Where a jump goes: back to the start of a loop, or past the end of a block, which isn't known yet. */
  const jump = (o, depth, price = 1) => {
    const to = blocks[blocks.length - 1 - depth] ?? bad('a jump leads nowhere'), loop = to.kind === 'loop', at = emit(o, loop ? to.start : -1, loop ? 0 : to.gives, to.height, price);
    if (!loop) to.jumps.push(at);
  };
  while (blocks.length) {
    const o = r.u8();
    if (dead) { // read past it, keeping count of blocks
      if (o === 0x02 || o === 0x03 || o === 0x04) { blockType(); dead++; continue; }
      if (o === 0x0b || o === 0x05) { if (dead > 1) { if (o === 0x0b) dead--; continue; } dead = 0; const k = blocks.at(-1); height = k.height + k.gives; if (height > most) most = height; } else { skip(o, r); continue; }
    }
    if (o === 0x0b) {
      const k = blocks.pop();
      if (k.kind === 'if' && k.gives) bad('its instructions don’t fit together');
      if (k.other !== undefined) a[k.other] = op.length;
      for (const j of k.jumps) if (Array.isArray(j)) j[0] = op.length; else a[j] = op.length;
      height = k.height + k.gives; if (height > most) most = height;
      if (!blocks.length) emit(RETURN, 0, type.results.length);
      continue;
    }
    if (o === 0x05) {
      const k = blocks.at(-1); if (k.kind !== 'if') bad('its instructions don’t fit together');
      if (op.length) k.jumps.push(emit(BR, -1, k.gives, k.height, 0));
      a[k.other] = op.length; k.other = undefined; k.kind = 'else'; height = k.height; continue;
    }
    if (o === 0x00) { emit(0x00); stop(); } else if (o === 0x01) { /* nothing */ } else if (o === 0x02) { const g = blockType(); blocks.push({ kind: 'block', height, gives: g, jumps: [] }); } else if (o === 0x03) { const g = blockType(); blocks.push({ kind: 'loop', height, gives: g, jumps: [], start: op.length }); } else if (o === 0x04) { const g = blockType(); move(1, 0); const other = emit(BR_UNLESS, -1); blocks.push({ kind: 'if', height, gives: g, jumps: [], other }); } else if (o === BR) { jump(BR, r.u32()); stop(); } else if (o === BR_IF) { move(1, 0); jump(BR_IF, r.u32()); } else if (o === BR_TABLE) {
      move(1, 0);
      const list = r.list(() => r.u32(), 2000), known = new Map(); list.push(r.u32());
      const ways = list.map(depth => { if (known.has(depth)) return known.get(depth); const to = blocks[blocks.length - 1 - depth] ?? bad('a jump leads nowhere'), loop = to.kind === 'loop', way = [loop ? to.start : -1, loop ? 0 : to.gives, to.height]; if (!loop) to.jumps.push(way); known.set(depth, way); return way; });
      emit(BR_TABLE, ways, 0, 0, 2); stop();
    } else if (o === RETURN) { emit(RETURN, 0, type.results.length); stop(); } else if (o === CALL) {
      const f = r.u32(), t = types[f] ?? bad('it calls a function that isn’t there');
      move(t.params.length, t.results.length);
      if (f < app.imports.length) emit(HOST, f, t.params.length, t.results.length, 10); else emit(CALL, f - app.imports.length, t.params.length, 0, 6);
    } else if (o === CALL_INDIRECT) { const t = app.types[r.u32()] ?? bad('a function has no type'); if (r.u8() !== 0 || !app.table) bad('it uses something newer'); move(t.params.length + 1, t.results.length); emit(CALL_INDIRECT, t, t.params.length, 0, 8); } else if (o === 0x1a) { move(1, 0); emit(o); } else if (o === 0x1b) { move(3, 1); emit(o); } else if (o >= 0x20 && o <= 0x22) { const i = r.u32(); if (i >= locals.length) bad('a variable isn’t there'); move(o === 0x20 ? 0 : 1, o === 0x21 ? 0 : 1); emit(o, i); } else if (o === 0x23 || o === 0x24) { const i = r.u32(), g = app.globals[i] ?? bad('a variable isn’t there'); if (o === 0x24 && !g.changes) bad('it changes something fixed'); move(o === 0x23 ? 0 : 1, o === 0x23 ? 1 : 0); emit(o, i); } else if (o >= 0x28 && o <= 0x3e && SHAPES.has(o)) { if (!app.memory) bad('it has no memory'); r.u32(); const offset = r.u32(), s = SHAPES.get(o); move(s.takes, s.gives); emit(o, offset, 0, 0, s.cost); } else if (o === 0x3f || o === 0x40) { if (r.u8() !== 0 || !app.memory) bad('it uses something newer'); move(o === 0x3f ? 0 : 1, 1); emit(o, 0, 0, 0, o === 0x40 ? 20 : 1); } else if (o === 0x41) { move(0, 1); emit(0x41, Number(r.signed(32))); } else if (o === 0x42) { move(0, 1); emit(0x41, r.signed(64)); } else if (o === 0xfc) {
      const n = r.u32(); if ((n !== 10 && n !== 11) || !app.memory) bad('it uses something newer');
      if (r.u8() !== 0 || (n === 10 && r.u8() !== 0)) bad('it uses something newer');
      move(3, 0); emit(n === 10 ? COPY : FILL, 0, 0, 0, 5);
    } else { const s = SHAPES.get(o); if (!s) bad('it uses numbers with a point, or something newer'); move(s.takes, s.gives); emit(o, 0, 0, 0, s.cost); }
  }
  if (r.at !== r.end) bad('a function has the wrong size');
  return { op: Uint16Array.from(op), a, b, c, cost: Uint16Array.from(cost), params: type.params.length, zeros: locals.slice(type.params.length).map(t => (t === I64 ? 0n : 0)), locals: locals.length, room: locals.length + most + 4, type };
}
/** Reads past what belongs to an instruction that's never reached, but only if it would have been allowed. */
function skip(o, r) {
  if (o === BR || o === BR_IF || o === CALL || (o >= 0x20 && o <= 0x24)) r.u32(); else if (o === BR_TABLE) { r.list(() => r.u32(), 2000); r.u32(); } else if (o === CALL_INDIRECT) { r.u32(); r.u8(); } else if (o >= 0x28 && o <= 0x3e && SHAPES.has(o)) { r.u32(); r.u32(); } else if (o === 0x3f || o === 0x40) r.u8(); else if (o === 0x41) r.signed(32); else if (o === 0x42) r.signed(64); else if (o === 0xfc) { const n = r.u32(); if (n === 10) r.take(2); else if (n === 11) r.u8(); else bad('it uses something newer'); } else if (![0x00, 0x01, RETURN, 0x1a, 0x1b].includes(o) && !SHAPES.has(o)) bad('it uses numbers with a point, or something newer');
}

const sameType = (x, y) => x.params.length === y.params.length && x.results.length === y.results.length && x.params.every((t, i) => t === y.params[i]) && x.results.every((t, i) => t === y.results[i]);
const s64 = v => BigInt.asIntN(64, v), u64 = v => BigInt.asUintN(64, v);
const ctz32 = x => (x === 0 ? 32 : 31 - Math.clz32(x & -x)), pop32 = x => { let n = 0; for (let v = x >>> 0; v; v = (v & (v - 1)) >>> 0) n++; return n; };

/**
 * Run one of an app's functions from a clean start. `calls` does the work of the outside functions: name -> f(run, ...numbers).
 * Returns { value, steps }. Throws a Trap if the app gives up, does something it can't, or runs out of steps; `steps` is on the trap too.
 */
export function run(app, name, limit, calls = {}) {
  const start = app.exports.get(name), entry = start === undefined ? undefined : app.funcs[start - app.count];
  if (!entry || entry.type.params.length) bad(`it has no “${name}”`);
  const me = { steps: limit, globals: app.globals.map(g => g.value), memory: Buffer.alloc((app.memory?.min ?? 0) * PAGE), use(n) { if ((this.steps -= n) < 0) { this.steps = 0; trap('it ran out of steps'); } },
    /** A piece of the app's memory, for the outside functions. */
    slice(at, n) { at >>>= 0; n >>>= 0; if (at + n > this.memory.length) trap('it reached outside its memory'); return this.memory.subarray(at, at + n); } };
  try {
    me.use(100 + (app.memory?.min ?? 0) * 200 + app.data.reduce((n, d) => n + (d[1].length >> 3), 0));
    for (const [at, b] of app.data) b.copy(me.memory, at);
    if (app.start !== undefined) loop(app, app.funcs[app.start - app.count], me, calls);
    const value = loop(app, entry, me, calls);
    return { value, steps: limit - me.steps, memory: me.memory };
  } catch (e) {
    if (e instanceof Trap) e.steps = limit - me.steps;
    throw e;
  }
}

function loop(app, entry, me, calls) {
  const S = Array(MAX_VALUES).fill(0), globals = me.globals, frames = [], outside = app.imports.map(i => calls[i.name]);
  let f = entry, fp = 0, sp = 0, pc = 0, mem = me.memory;
  let { op, a, b, c, cost } = f;
  for (const z of f.zeros) S[sp++] = z;
  if (f.room > MAX_VALUES) trap('it went too deep');
  const at = (base, offset, n) => { const p = (base >>> 0) + offset; if (p + n > mem.length) trap('it reached outside its memory'); return p; };
  const enter = g => {
    if (frames.length >= MAX_FRAMES) trap('it went too deep');
    frames.push(f, fp, pc);
    fp = sp - g.params; if (fp + g.room > MAX_VALUES) trap('it went too deep');
    for (const z of g.zeros) S[sp++] = z;
    me.use(g.zeros.length); f = g; ({ op, a, b, c, cost } = f); pc = 0;
  };
  const go = (to, keep, height) => { const h = fp + f.locals + height; if (keep) S[h] = S[sp - 1]; sp = h + keep; pc = to; };
  for (; ;) {
    if ((me.steps -= cost[pc]) < 0) { me.steps = 0; trap('it ran out of steps'); }
    const i = pc++;
    switch (op[i]) {
      case 0x00: trap('it gave up'); break;
      case BR: go(a[i], b[i], c[i]); break;
      case BR_IF: if (S[--sp] !== 0) go(a[i], b[i], c[i]); break;
      case BR_UNLESS: if (S[--sp] === 0) pc = a[i]; break;
      case BR_TABLE: { const n = S[--sp] >>> 0, w = a[i][Math.min(n, a[i].length - 1)]; go(w[0], w[1], w[2]); break; }
      case RETURN: {
        const v = b[i] ? S[sp - 1] : undefined;
        sp = fp;
        if (!frames.length) return v;
        pc = frames.pop(); fp = frames.pop(); f = frames.pop(); ({ op, a, b, c, cost } = f);
        if (v !== undefined) S[sp++] = v;
        break;
      }
      case CALL: enter(app.funcs[a[i]]); break;
      case CALL_INDIRECT: {
        const n = S[--sp] >>> 0, g = app.table[n] ?? -1;
        if (g < 0 || !sameType(app.types_[g], a[i])) trap('it called something that isn’t there');
        if (g < app.count) { const v = outside[g](me, ...S.slice(sp - b[i], sp)); sp -= b[i]; mem = me.memory; if (a[i].results.length) S[sp++] = v; } else enter(app.funcs[g - app.count]);
        break;
      }
      case HOST: { const v = outside[a[i]](me, ...S.slice(sp - b[i], sp)); sp -= b[i]; if (c[i]) S[sp++] = v; break; }
      case 0x1a: sp--; break;
      case 0x1b: { const which = S[--sp]; sp--; if (which === 0) S[sp - 1] = S[sp]; break; }
      case 0x20: S[sp++] = S[fp + a[i]]; break;
      case 0x21: S[fp + a[i]] = S[--sp]; break;
      case 0x22: S[fp + a[i]] = S[sp - 1]; break;
      case 0x23: S[sp++] = globals[a[i]]; break;
      case 0x24: globals[a[i]] = S[--sp]; break;
      case 0x28: S[sp - 1] = mem.readInt32LE(at(S[sp - 1], a[i], 4)); break;
      case 0x29: S[sp - 1] = mem.readBigInt64LE(at(S[sp - 1], a[i], 8)); break;
      case 0x2c: S[sp - 1] = mem.readInt8(at(S[sp - 1], a[i], 1)); break;
      case 0x2d: S[sp - 1] = mem[at(S[sp - 1], a[i], 1)]; break;
      case 0x2e: S[sp - 1] = mem.readInt16LE(at(S[sp - 1], a[i], 2)); break;
      case 0x2f: S[sp - 1] = mem.readUInt16LE(at(S[sp - 1], a[i], 2)); break;
      case 0x30: S[sp - 1] = BigInt(mem.readInt8(at(S[sp - 1], a[i], 1))); break;
      case 0x31: S[sp - 1] = BigInt(mem[at(S[sp - 1], a[i], 1)]); break;
      case 0x32: S[sp - 1] = BigInt(mem.readInt16LE(at(S[sp - 1], a[i], 2))); break;
      case 0x33: S[sp - 1] = BigInt(mem.readUInt16LE(at(S[sp - 1], a[i], 2))); break;
      case 0x34: S[sp - 1] = BigInt(mem.readInt32LE(at(S[sp - 1], a[i], 4))); break;
      case 0x35: S[sp - 1] = BigInt(mem.readUInt32LE(at(S[sp - 1], a[i], 4))); break;
      case 0x36: { const v = S[--sp]; mem.writeInt32LE(v, at(S[--sp], a[i], 4)); break; }
      case 0x37: { const v = S[--sp]; mem.writeBigInt64LE(v, at(S[--sp], a[i], 8)); break; }
      case 0x3a: { const v = S[--sp]; mem[at(S[--sp], a[i], 1)] = v & 255; break; }
      case 0x3b: { const v = S[--sp]; mem.writeUInt16LE(v & 65535, at(S[--sp], a[i], 2)); break; }
      case 0x3c: { const v = S[--sp]; mem[at(S[--sp], a[i], 1)] = Number(v & 255n); break; }
      case 0x3d: { const v = S[--sp]; mem.writeUInt16LE(Number(v & 65535n), at(S[--sp], a[i], 2)); break; }
      case 0x3e: { const v = S[--sp]; mem.writeUInt32LE(Number(v & 0xffffffffn), at(S[--sp], a[i], 4)); break; }
      case 0x3f: S[sp++] = mem.length / PAGE; break;
      case 0x40: {
        const more = S[sp - 1] >>> 0, was = mem.length / PAGE;
        if (was + more > app.memory.max) { S[sp - 1] = -1; break; }
        me.use(more * 2000 + was * 200);
        if (more) { me.memory = Buffer.concat([mem], mem.length + more * PAGE); mem = me.memory; }
        S[sp - 1] = was; break;
      }
      case 0x41: S[sp++] = a[i]; break;
      case COPY: { const n = S[--sp] >>> 0, from = S[--sp], to = S[--sp]; me.use(n >>> 4); const x = at(from, 0, n), y = at(to, 0, n); mem.copy(mem, y, x, x + n); break; }
      case FILL: { const n = S[--sp] >>> 0, v = S[--sp], to = S[--sp]; me.use(n >>> 4); const y = at(to, 0, n); mem.fill(v & 255, y, y + n); break; }
      case 0x45: S[sp - 1] = S[sp - 1] === 0 ? 1 : 0; break;
      case 0x46: sp--; S[sp - 1] = S[sp - 1] === S[sp] ? 1 : 0; break;
      case 0x47: sp--; S[sp - 1] = S[sp - 1] !== S[sp] ? 1 : 0; break;
      case 0x48: sp--; S[sp - 1] = S[sp - 1] < S[sp] ? 1 : 0; break;
      case 0x49: sp--; S[sp - 1] = S[sp - 1] >>> 0 < S[sp] >>> 0 ? 1 : 0; break;
      case 0x4a: sp--; S[sp - 1] = S[sp - 1] > S[sp] ? 1 : 0; break;
      case 0x4b: sp--; S[sp - 1] = S[sp - 1] >>> 0 > S[sp] >>> 0 ? 1 : 0; break;
      case 0x4c: sp--; S[sp - 1] = S[sp - 1] <= S[sp] ? 1 : 0; break;
      case 0x4d: sp--; S[sp - 1] = S[sp - 1] >>> 0 <= S[sp] >>> 0 ? 1 : 0; break;
      case 0x4e: sp--; S[sp - 1] = S[sp - 1] >= S[sp] ? 1 : 0; break;
      case 0x4f: sp--; S[sp - 1] = S[sp - 1] >>> 0 >= S[sp] >>> 0 ? 1 : 0; break;
      case 0x50: S[sp - 1] = S[sp - 1] === 0n ? 1 : 0; break;
      case 0x51: sp--; S[sp - 1] = S[sp - 1] === S[sp] ? 1 : 0; break;
      case 0x52: sp--; S[sp - 1] = S[sp - 1] !== S[sp] ? 1 : 0; break;
      case 0x53: sp--; S[sp - 1] = S[sp - 1] < S[sp] ? 1 : 0; break;
      case 0x54: sp--; S[sp - 1] = u64(S[sp - 1]) < u64(S[sp]) ? 1 : 0; break;
      case 0x55: sp--; S[sp - 1] = S[sp - 1] > S[sp] ? 1 : 0; break;
      case 0x56: sp--; S[sp - 1] = u64(S[sp - 1]) > u64(S[sp]) ? 1 : 0; break;
      case 0x57: sp--; S[sp - 1] = S[sp - 1] <= S[sp] ? 1 : 0; break;
      case 0x58: sp--; S[sp - 1] = u64(S[sp - 1]) <= u64(S[sp]) ? 1 : 0; break;
      case 0x59: sp--; S[sp - 1] = S[sp - 1] >= S[sp] ? 1 : 0; break;
      case 0x5a: sp--; S[sp - 1] = u64(S[sp - 1]) >= u64(S[sp]) ? 1 : 0; break;
      case 0x67: S[sp - 1] = Math.clz32(S[sp - 1]); break;
      case 0x68: S[sp - 1] = ctz32(S[sp - 1]); break;
      case 0x69: S[sp - 1] = pop32(S[sp - 1]); break;
      case 0x6a: sp--; S[sp - 1] = (S[sp - 1] + S[sp]) | 0; break;
      case 0x6b: sp--; S[sp - 1] = (S[sp - 1] - S[sp]) | 0; break;
      case 0x6c: sp--; S[sp - 1] = Math.imul(S[sp - 1], S[sp]); break;
      case 0x6d: { const y = S[--sp], x = S[sp - 1]; if (y === 0) trap('it divided by zero'); if (y === -1 && x === -2147483648) trap('a number got too large'); S[sp - 1] = (x / y) | 0; break; }
      case 0x6e: { const y = S[--sp] >>> 0; if (y === 0) trap('it divided by zero'); S[sp - 1] = ((S[sp - 1] >>> 0) / y) | 0; if (y === 1) S[sp - 1] |= 0; break; }
      case 0x6f: { const y = S[--sp]; if (y === 0) trap('it divided by zero'); S[sp - 1] = (S[sp - 1] % y) | 0; break; }
      case 0x70: { const y = S[--sp] >>> 0; if (y === 0) trap('it divided by zero'); S[sp - 1] = ((S[sp - 1] >>> 0) % y) | 0; break; }
      case 0x71: sp--; S[sp - 1] &= S[sp]; break;
      case 0x72: sp--; S[sp - 1] |= S[sp]; break;
      case 0x73: sp--; S[sp - 1] ^= S[sp]; break;
      case 0x74: sp--; S[sp - 1] <<= S[sp]; break;
      case 0x75: sp--; S[sp - 1] >>= S[sp]; break;
      case 0x76: sp--; S[sp - 1] = (S[sp - 1] >>> S[sp]) | 0; break;
      case 0x77: { const n = S[--sp] & 31, x = S[sp - 1]; S[sp - 1] = n ? (x << n) | (x >>> (32 - n)) : x; break; }
      case 0x78: { const n = S[--sp] & 31, x = S[sp - 1]; S[sp - 1] = n ? (x >>> n) | (x << (32 - n)) : x; break; }
      case 0x79: { const x = u64(S[sp - 1]), h = Number(x >> 32n); S[sp - 1] = BigInt(h ? Math.clz32(h) : 32 + Math.clz32(Number(x & 0xffffffffn))); break; }
      case 0x7a: { const x = u64(S[sp - 1]), l = Number(x & 0xffffffffn) | 0; S[sp - 1] = BigInt(l ? ctz32(l) : 32 + ctz32(Number(x >> 32n) | 0)); break; }
      case 0x7b: { const x = u64(S[sp - 1]); S[sp - 1] = BigInt(pop32(Number(x & 0xffffffffn) | 0) + pop32(Number(x >> 32n) | 0)); break; }
      case 0x7c: sp--; S[sp - 1] = s64(S[sp - 1] + S[sp]); break;
      case 0x7d: sp--; S[sp - 1] = s64(S[sp - 1] - S[sp]); break;
      case 0x7e: sp--; S[sp - 1] = s64(S[sp - 1] * S[sp]); break;
      case 0x7f: { const y = S[--sp], x = S[sp - 1]; if (y === 0n) trap('it divided by zero'); if (y === -1n && x === -(2n ** 63n)) trap('a number got too large'); S[sp - 1] = x / y; break; }
      case 0x80: { const y = u64(S[--sp]); if (y === 0n) trap('it divided by zero'); S[sp - 1] = s64(u64(S[sp - 1]) / y); break; }
      case 0x81: { const y = S[--sp]; if (y === 0n) trap('it divided by zero'); S[sp - 1] %= y; break; }
      case 0x82: { const y = u64(S[--sp]); if (y === 0n) trap('it divided by zero'); S[sp - 1] = s64(u64(S[sp - 1]) % y); break; }
      case 0x83: sp--; S[sp - 1] &= S[sp]; break;
      case 0x84: sp--; S[sp - 1] |= S[sp]; break;
      case 0x85: sp--; S[sp - 1] ^= S[sp]; break;
      case 0x86: sp--; S[sp - 1] = s64(S[sp - 1] << (S[sp] & 63n)); break;
      case 0x87: sp--; S[sp - 1] >>= S[sp] & 63n; break;
      case 0x88: sp--; S[sp - 1] = s64(u64(S[sp - 1]) >> (S[sp] & 63n)); break;
      case 0x89: { const n = S[--sp] & 63n, x = u64(S[sp - 1]); S[sp - 1] = s64((x << n) | (x >> (64n - n))); break; }
      case 0x8a: { const n = S[--sp] & 63n, x = u64(S[sp - 1]); S[sp - 1] = s64((x >> n) | (x << (64n - n))); break; }
      case 0xa7: S[sp - 1] = Number(BigInt.asIntN(32, S[sp - 1])); break;
      case 0xac: S[sp - 1] = BigInt(S[sp - 1]); break;
      case 0xad: S[sp - 1] = BigInt(S[sp - 1] >>> 0); break;
      case 0xc0: S[sp - 1] = (S[sp - 1] << 24) >> 24; break;
      case 0xc1: S[sp - 1] = (S[sp - 1] << 16) >> 16; break;
      case 0xc2: S[sp - 1] = BigInt.asIntN(8, S[sp - 1]); break;
      case 0xc3: S[sp - 1] = BigInt.asIntN(16, S[sp - 1]); break;
      case 0xc4: S[sp - 1] = BigInt.asIntN(32, S[sp - 1]); break;
      default: throw new Error(`No such instruction: ${op[i]}`);
    }
  }
}
