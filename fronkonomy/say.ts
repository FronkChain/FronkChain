// What happened, for people's pages and the newspaper. Each starts with its number; src/fronkonomy.js knows the rest.
import { log, part, put, put32, put64 } from "../builders/lib/fronk";
let b: StaticArray<u8> = new StaticArray<u8>(1000), n = 0;
export function say(what: i32): void { if (n > 800) flush(); s8(what); }
export function s8(x: i32): void { b[n++] = u8(x); }
export function s32(x: i32): void { put32(b, n, x); n += 4; }
export function s64(x: i64): void { put64(b, n, x); n += 8; }
export function sWho(x: StaticArray<u8>): void { put(b, n, x); n += 32; }
export function sBytes(x: StaticArray<u8>): void { put(b, n, x); n += x.length; }
export function flush(): void { if (n) { log(part(b, 0, n)); n = 0; } }
