// What all of Fronkonomy shares: its own books. Every FRONK in here is in a pot, in trust for somebody, set aside for
// what the app keeps, or in the reserve that pays for waking up. Whatever is left over gets destroyed.
import { amount, balance, burn, caller, fail, fee, FRONK, i64At, keep, name, pay, put64, read, spare } from "../builders/lib/fronk";
const RESERVE: i64 = 50 * FRONK, LEAST: i64 = 10 * FRONK;
/** The pots by number, all in one note. TRUST holds bids and offers, RUNS what was paid ahead for casts, FIGHTS is the battle's. (5 and 6 are the ranch's.) */
export const DAILY = 0, SEASONAL = 1, HARVEST = 2, GROWERS = 3, TRUST = 4, RUNS = 7, FIGHTS = 8, POTS = 9;
let book: StaticArray<u8> | null = null, before: i64 = 0;
function open(): StaticArray<u8> { if (!book) book = read(name(80), POTS * 8); return book!; }
function owed(): i64 { let n: i64 = 0; for (let i = 0; i < POTS; i++) n += pot(i); return n; }
export function pot(i: i32): i64 { return i64At(open(), i * 8); }
export function fill(i: i32, n: i64): void { put64(open(), i * 8, pot(i) + n); }
/** Pay somebody from a pot. Never more than there is. */
export function payFrom(i: i32, to: StaticArray<u8>, n: i64): i64 { let x = min(n, min(pot(i), spare())); if (x <= 0) return 0; if (i == TRUST && x < n) fail("the app is short of FRONK"); pay(to, x); fill(i, -x); return x; }
/** What came along has to be exactly this. */
export function costs(n: i64): void { if (amount() != n) fail("that's not the price"); }
export function free(): void { if (amount() != 0) fail("that's free"); }
/** They sent the most it could cost. What it didn't goes back. */
export function change(cost: i64): void { if (amount() < cost) fail("it costs more than that now"); if (amount() > cost) pay(caller(), amount() - cost); }
/** Half to whoever makes the block, half destroyed. What the app needs to keep things comes first. */
export function fees(n: i64): void { const x = min(n, spare() - owed() - LEAST); if (x > 0) fee(x); }
export function start(): void { before = spare() - amount() - owed(); }
/** At the end of every run. Nobody can use up what pays for waking: something that costs the app more than it brings waits until it has enough. */
export function close(called: bool): void {
  if (book) keep(name(80), book!);
  const over = spare() - owed(); if (called && over < LEAST && over < before) fail("the app is short of FRONK");
  if (over > RESERVE) burn(over - RESERVE);
}
