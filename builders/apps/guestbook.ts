// A guest book. Anybody can leave a line for 0.1 FRONK, and it keeps the last twenty.
// Read this one first: it has everything most apps need, and nothing else.
import { amount, burn, caller, drop, fail, FRONK, height, i32At, input, keep, name, number, output, put, put32, read, spare } from "../lib/fronk";

const PRICE: i64 = FRONK / 10, KEPT = 20, LONGEST = 100;
const COUNT = name(67);                            // "C": how many lines there have been
const line = (n: i32): StaticArray<u8> => number(76, n); // "L" and a number: one line

/** Somebody uses the app. What they typed is in input(), what they paid in amount(), and who they are in caller(). */
export function call(): void {
  const text = input();
  if (amount() != PRICE) fail("a line costs 0.1 FRONK");
  if (text.length == 0 || text.length > LONGEST) fail("write 1 to 100 bytes");
  const count = read(COUNT, 4), n = i32At(count, 0) + 1;
  // One note for each line: who, the block, and the text.
  const note = new StaticArray<u8>(36 + text.length);
  put(note, 0, caller()); put32(note, 32, height()); put(note, 36, text);
  keep(line(n), note);
  put32(count, 0, n); keep(COUNT, count);
  if (n > KEPT) drop(line(n - KEPT));
  // The app has to hold a little FRONK for what it keeps. The rest is destroyed.
  if (spare() > 0) burn(spare());
}

/** What pages get to see: the last lines, newest first. Each starts with its length. Asking is free, and changes nothing. */
export function view(): void {
  const n = i32At(read(COUNT, 4), 0), all = new StaticArray<u8>(KEPT * (4 + 36 + LONGEST));
  let at = 0;
  for (let i = n; i > n - KEPT && i > 0; i--) {
    const note = read(line(i), 36 + LONGEST);       // shorter ones end in zeros
    let size = note.length; while (size > 36 && note[size - 1] == 0) size--;
    put32(all, at, size); memory.copy(changetype<usize>(all) + at + 4, changetype<usize>(note), size); at += 4 + size;
  }
  const out = new StaticArray<u8>(at); memory.copy(changetype<usize>(out), changetype<usize>(all), at); output(out);
}
