// Only for tests: does what the first byte says, so that everything an app could try can be tried.
import { early, square, round, lode, put32, drop, look, spare, amount, balance, caller, fail, height, i32At, input, keep, log, name, number, output, pay, put64, random, wake, burn, read } from "./fronk";
export { whoops } from "./fronk";
export function call(): void {
  const x = input(), k = x.length ? x[0] : 0;
  if (k == 1) pay(caller(), balance() + 1);            // more than it has
  if (k == 2) { pay(caller(), balance()); fail("changed my mind"); } // and then fails
  if (k == 3) { random(); }                             // too early
  if (k == 4) wake(height());                           // right now
  if (k == 5) { for (let i = 0; i < 100000; i++) keep(number(1, i), new StaticArray<u8>(1000)); }
  if (k == 6) { const to = new StaticArray<u8>(32); pay(to, 1); } // an address anybody can sign for
  if (k == 7) burn(-5);
  if (k == 8) pay(caller(), -1);
  if (k == 9) while (true) {}
  if (k == 10) { for (let i = 0; i < 65; i++) log(name(65)); }
  if (k == 11) { const to = new StaticArray<u8>(32); memory.copy(changetype<usize>(to), changetype<usize>(x) + 1, 32); pay(to, amount()); } // passes it on
  if (k == 12) { keep(name(65), x); wake(height() + 1); }
  if (k == 13) pay(caller(), balance());                // gives everything away
  if (k == 14) { const a = memory.size(); memory.grow(70); if (memory.size() != a) unreachable(); fail("no more memory"); }
  if (k == 15) { const q = new StaticArray<u8>(1); q[0] = x[2]; const a = look(x[1], q, 100); log(a ? a : name(0)); } // asks another app, and tells
  if (k == 16) for (let i = 0; i < i32(x[1]); i++) keep(number(2, i), new StaticArray<u8>(956)); // each takes 1,001 bytes
  if (k == 18) { keep(name(65), x); wake(height() + i32(!early())); }
  if (k == 17) { for (let i = 0; i < i32(x[1]); i++) drop(number(2, i)); if (spare() > 0) pay(caller(), spare()); }
}
function up(): void { const x = read(name(65), 2); if (x[0] == 18) { const b = new StaticArray<u8>(20); put32(b, 0, height()); put32(b, 4, square()); put32(b, 8, i32(lode())); put64(b, 12, round()); log(b); return; } if (x[1] == 1) { while (true) {} } if (x[1] == 2) pay(caller(), balance()); wake(height() + 1); }
export { up as wake };
export function view(): void { const x = input(); if (x.length) { if (x[0] == 1) keep(name(65), x); if (x[0] == 2) pay(caller(), 1); if (x[0] == 3) wake(height() + 1); if (x[0] == 4) random(); if (x[0] == 5) { const a = look(1, name(0), 100); if (a) output(a); } if (x[0] == 6) while (true) {} if (x[0] == 7) output(caller()); if (x[0] == 7) return; } const b = new StaticArray<u8>(8); put64(b, 0, balance()); output(b); }
