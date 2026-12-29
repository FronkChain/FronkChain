// A small fishing game that runs as an app. A cast costs 0.25 FRONK: half goes in the pot, a tenth pays for the
// app's own running, and the rest is destroyed. ORE's next random number decides what bites. The biggest fish of
// each hundred blocks takes the pot, and nobody has to be trusted to hand it over.
import { amount, burn, caller, drop, fail, FRONK, height, i32At, i64At, input, keep, log, name, number, output, pay, put32, put64, random, read, wake, balance } from "../lib/fronk";
const CAST: i64 = FRONK / 4, DAY = 100;
const POOL = name(80), DAYS = name(68); // P: the pot. D: when the day ends, the biggest fish so far, and who has it
export function call(): void {
  const what = input(), who = caller();
  if (what.length != 1 || what[0] > 24) fail("say which square, 0 to 24");
  if (amount() != CAST) fail("a cast costs 0.25 FRONK");
  // Everybody waiting for this round: a count, and then who and where.
  const c = read(name(67), 4), n = i32At(c, 0);
  if (n >= 200) fail("the pond is full, try the next block");
  const line = read(name(76, who), 4);
  if (i32At(line, 0) == height()) fail("one line at a time");
  put32(line, 0, height()); keep(name(76, who), line);
  const cast = new StaticArray<u8>(33); memory.copy(changetype<usize>(cast), changetype<usize>(who), 32); cast[32] = what[0];
  keep(number(99, n), cast); put32(c, 0, n + 1); keep(name(67), c);
  const p = read(POOL, 8); put64(p, 0, i64At(p, 0) + CAST / 2); keep(POOL, p);
  burn(CAST * 4 / 10);
  const d = read(DAYS, 40); if (i32At(d, 0) == 0) { put32(d, 0, height() + DAY); keep(DAYS, d); }
  wake(height() + 1);
}
export { wakeUp as wake };
function wakeUp(): void {
  const r = random(), tile = i32((load<u64>(changetype<usize>(r)) % 25)), c = read(name(67), 4), n = i32At(c, 0), d = read(DAYS, 40);
  let seed = load<u64>(changetype<usize>(r) + 8), best = i32At(d, 4);
  for (let i = 0; i < n; i++) {
    const key = number(99, i), cast = read(key, 33); drop(key);
    seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17;
    const hit = cast[32] == tile, bites = hit || seed % 100 < 25;
    if (!bites) continue;
    const grams = i32((seed >> 20) % (hit ? 40000 : 3000)) + 50, who = new StaticArray<u8>(32); memory.copy(changetype<usize>(who), changetype<usize>(cast), 32);
    const mine = read(name(70, who), 8); put32(mine, 0, i32At(mine, 0) + 1); if (grams > i32At(mine, 4)) put32(mine, 4, grams); keep(name(70, who), mine);
    if (grams > best) { best = grams; put32(d, 4, grams); memory.copy(changetype<usize>(d) + 8, changetype<usize>(who), 32); keep(DAYS, d); const l = new StaticArray<u8>(36); memory.copy(changetype<usize>(l), changetype<usize>(who), 32); put32(l, 32, grams); log(l); }
  }
  put32(c, 0, 0); keep(name(67), c);
  if (height() >= i32At(d, 0)) {
    const p = read(POOL, 8), pot = i64At(p, 0);
    if (best > 0 && pot > 0) { const who = new StaticArray<u8>(32); memory.copy(changetype<usize>(who), changetype<usize>(d) + 8, 32); pay(who, pot); put64(p, 0, 0); keep(POOL, p); }
    drop(DAYS);
  } else wake(i32At(d, 0));
}
/** For the page: the pot, when it goes out, the biggest fish and who has it, and the caller's own numbers. */
export function view(): void {
  const b = new StaticArray<u8>(56), d = read(DAYS, 40), mine = read(name(70, caller()), 8);
  put64(b, 0, i64At(read(POOL, 8), 0)); memory.copy(changetype<usize>(b) + 8, changetype<usize>(d), 40); memory.copy(changetype<usize>(b) + 48, changetype<usize>(mine), 8); output(b);
}
