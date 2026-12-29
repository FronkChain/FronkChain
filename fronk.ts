// What a FronkChain app can ask for. Import this in your own app.
@external("fronk","input_size") declare function _inputSize(): i32;
@external("fronk","input") declare function _input(at: usize): void;
@external("fronk","output") declare function _output(at: usize, n: i32): void;
@external("fronk","caller") declare function _caller(at: usize): void;
@external("fronk","amount") export declare function amount(): i64;
@external("fronk","balance") export declare function balance(): i64;
@external("fronk","height") export declare function height(): i32;
@external("fronk","time") export declare function time(): i64;
@external("fronk","random") declare function _random(at: usize): void;
@external("fronk","get") declare function _get(k: usize, kn: i32, v: usize, most: i32): i32;
@external("fronk","set") declare function _set(k: usize, kn: i32, v: usize, n: i32): void;
@external("fronk","pay") declare function _pay(to: usize, n: i64): void;
@external("fronk","burn") export declare function burn(n: i64): void;
@external("fronk","wake") export declare function wake(at: i32): void;
@external("fronk","log") declare function _log(at: usize, n: i32): void;
@external("fronk","fail") declare function _fail(at: usize, n: i32): void;
@external("fronk","early") declare function _early(): i32;
@external("fronk","square") export declare function square(): i32;
@external("fronk","lode") declare function _lode(): i32;
@external("fronk","round") export declare function round(): i64;
@external("fronk","sol") export declare function sol(): i64;
@external("fronk","locked") declare function _locked(at: usize): i64;
@external("fronk","signed") declare function _signed(at: usize): i32;
@external("fronk","named") declare function _named(at: usize, n: i32, to: usize): i32;
@external("fronk","fee") export declare function fee(n: i64): void;
let said = 0, most = 0;                                           // notes to the outside in this run, and how many of the 64 we dare to use (four times that where blocks have room for more)
/** Whether there's room for another item of a long list: at least this many steps, memory to spare, and room to say what happened. Memory isn't handed back during a run. */
export function more(steps: i32): bool { if (!most) most = left() > 6000000 ? 220 : 55; return left() > steps && memory.size() < 48 && said < most; }
/** How many steps are left in this run. Long lists stop in time, and go on in the next block. */
@external("fronk","left") export declare function left(): i32;
@external("fronk","spare") export declare function spare(): i64;
@external("fronk","look") declare function _look(app: i32, q: usize, qn: i32, to: usize, most: i32): i32;
@external("fronk","self") declare function _self(at: usize): void;
@external("fronk","hash") declare function _hash(at: usize, n: i32, to: usize): void;
export const FRONK: i64 = 1000000;
export function input(): StaticArray<u8> { const b = new StaticArray<u8>(_inputSize()); _input(changetype<usize>(b)); return b; }
export function caller(): StaticArray<u8> { const b = new StaticArray<u8>(32); _caller(changetype<usize>(b)); return b; }
export function random(): StaticArray<u8> { const b = new StaticArray<u8>(32); _random(changetype<usize>(b)); return b; }
/** The name of a note: a letter, and whatever it's about. */
export function name(letter: u8, about: StaticArray<u8> | null = null): StaticArray<u8> { const n = about ? about.length : 0, b = new StaticArray<u8>(1 + n); b[0] = letter; if (about) memory.copy(changetype<usize>(b) + 1, changetype<usize>(about), n); return b; }
export function number(letter: u8, n: i32): StaticArray<u8> { const b = new StaticArray<u8>(5); b[0] = letter; store<i32>(changetype<usize>(b) + 1, n); return b; }
export function read(key: StaticArray<u8>, size: i32): StaticArray<u8> { const b = new StaticArray<u8>(size); _get(changetype<usize>(key), key.length, changetype<usize>(b), size); return b; }
export function keep(key: StaticArray<u8>, value: StaticArray<u8>): void { _set(changetype<usize>(key), key.length, changetype<usize>(value), value.length); }
export function drop(key: StaticArray<u8>): void { _set(changetype<usize>(key), key.length, 0, 0); }
export function pay(to: StaticArray<u8>, n: i64): void { _pay(changetype<usize>(to), n); }
export function output(b: StaticArray<u8>): void { _output(changetype<usize>(b), b.length); }
/** Whether this was sent before betting closed in ORE's round. Then the round can decide it: wake(height()) wakes the app in this very block. */
export function early(): bool { return _early() != 0; }
/** When the app wakes: whether ORE's Motherlode was hit. (And square() is ORE's winning square, 0 to 24.) */
export function lode(): bool { return _lode() != 0; }
/** How much FRONK somebody has locked, and how many checkpoints they signed. */
export function locked(who: StaticArray<u8>): i64 { return _locked(changetype<usize>(who)); }
export function signed(who: StaticArray<u8>): i32 { return _signed(changetype<usize>(who)); }
/** Whose public name something is: 0 for nobody's, 1 for somebody's (then `to` gets their address), -1 if it can't be a name. */
export function named(text: StaticArray<u8>, to: StaticArray<u8>): i32 { return _named(changetype<usize>(text), text.length, changetype<usize>(to)); }
export function log(b: StaticArray<u8>): void { said++; _log(changetype<usize>(b), b.length); }
/** This app's own address. */
export function self(): StaticArray<u8> { const b = new StaticArray<u8>(32); _self(changetype<usize>(b)); return b; }
export function sha256(what: StaticArray<u8>): StaticArray<u8> { const b = new StaticArray<u8>(32); _hash(changetype<usize>(what), what.length, changetype<usize>(b)); return b; }
/** Ask another app something: what its view answers, or null if there's no such app or it won't say. It can't change anything there. */
export function look(app: i32, question: StaticArray<u8>, most: i32): StaticArray<u8> | null { const b = new StaticArray<u8>(most), n = _look(app, changetype<usize>(question), question.length, changetype<usize>(b), most); if (n < 0) return null; if (n >= most) return b; const c = new StaticArray<u8>(n); memory.copy(changetype<usize>(c), changetype<usize>(b), n); return c; }
export function fail(why: string): void { const b = String.UTF8.encode(why); _fail(changetype<usize>(b), b.byteLength); unreachable(); }
export function i32At(b: StaticArray<u8>, at: i32): i32 { return load<i32>(changetype<usize>(b) + at); }
export function i64At(b: StaticArray<u8>, at: i32): i64 { return load<i64>(changetype<usize>(b) + at); }
export function put32(b: StaticArray<u8>, at: i32, v: i32): void { store<i32>(changetype<usize>(b) + at, v); }
export function put64(b: StaticArray<u8>, at: i32, v: i64): void { store<i64>(changetype<usize>(b) + at, v); }
export function whoops(m: usize, f: usize, l: u32, c: u32): void { unreachable(); }
/** Text as bytes, and back. */
export function bytes(text: string): StaticArray<u8> { const b = String.UTF8.encode(text), c = new StaticArray<u8>(b.byteLength); memory.copy(changetype<usize>(c), changetype<usize>(b), c.length); return c; }
/** A piece of some bytes. */
export function part(b: StaticArray<u8>, from: i32, size: i32): StaticArray<u8> { if (from < 0 || size < 0 || from + size > b.length) unreachable(); const c = new StaticArray<u8>(size); memory.copy(changetype<usize>(c), changetype<usize>(b) + from, size); return c; }
/** Put some bytes into others. */
export function put(b: StaticArray<u8>, at: i32, what: StaticArray<u8>): void { if (at < 0 || at + what.length > b.length) unreachable(); memory.copy(changetype<usize>(b) + at, changetype<usize>(what), what.length); }
/** One piece of a file that somebody sent with "sendfile": which file, which piece (from 1), how many there are, and what's in it. */
export class Piece { constructor(public file: i32, public no: i32, public parts: i32, public data: StaticArray<u8>) {} }
/** The input as such a piece. Stops if it isn't one. */
export function piece(): Piece {
  const b = input(); if (b.length < 9) fail("send it with: sendfile"); const at = changetype<usize>(b), no = load<u16>(at + 4), parts = load<u16>(at + 6);
  if (no < 1 || no > parts || parts > 100) fail("send it with: sendfile"); return new Piece(load<i32>(at), no, parts, part(b, 8, b.length - 8));
}
