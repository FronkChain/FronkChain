// The little things about somebody that belong to no game in particular, the lists of the best, and drawing lots.
import { drop, fail, i32At, i64At, keep, name, part, put, put32, put64, read } from "../builders/lib/fronk";
@unmanaged export class Person { bought: i64; posts: i32; pixels: i32; icon: i32; worn: i32; socks: i32; hard: i32; selling: i32; artist: i32; myths: i32; face: i32; }
const SIZE = 48;
let page: StaticArray<u8> = new StaticArray<u8>(SIZE);
export function person(who: StaticArray<u8>): Person { page = read(name(119, who), SIZE); return changetype<Person>(changetype<usize>(page)); }
/** Keeps whoever was looked up last. */
export function keepPerson(who: StaticArray<u8>): void { keep(name(119, who), page); }
export function same(a: StaticArray<u8>, b: StaticArray<u8>): bool { return a.length == b.length && memory.compare(changetype<usize>(a), changetype<usize>(b), a.length) == 0; }
export function sameAt(a: StaticArray<u8>, at: i32, who: StaticArray<u8>): bool { return memory.compare(changetype<usize>(a) + at, changetype<usize>(who), 32) == 0; }
/** A number out of what somebody sent. */
export function int(x: StaticArray<u8>, at: i32): i32 { if (at + 4 > x.length) fail("something is missing"); return i32At(x, at); }
export function byte(x: StaticArray<u8>, at: i32): i32 { if (at >= x.length) fail("something is missing"); return i32(x[at]); }

// ---------------------------------------------------------------- the best ten of something: how many, and 40 bytes each
export const TOP = 10, MOST = 16;                                  // (the Ranch's list has a few more, for when somebody of the first ten can't come to the championship)
// What one run looks at again and again is only read once and written once, at the end (saveLists).
const lists = new StaticArray<StaticArray<u8> | null>(4), tops = new StaticArray<StaticArray<u8> | null>(4), risen = new StaticArray<bool>(4);
function place(list: StaticArray<u8>): i32 { let i = 0; while (lists[i] && lists[i] != list) i++; if (!lists[i]) { lists[i] = list; tops[i] = read(list, 4 + MOST * 40); risen[i] = false; } return i; }
export function best(list: StaticArray<u8>): StaticArray<u8> { return tops[place(list)]!; }
/** Start that list again. */
export function clearBest(list: StaticArray<u8>): void { const i = place(list); tops[i] = new StaticArray<u8>(4 + MOST * 40); risen[i] = false; drop(list); }
/** Numbers only ever go up. Whoever got there first stays ahead. */
export function climb(list: StaticArray<u8>, who: StaticArray<u8>, n: i64, room: i32 = TOP): void {
  const w = place(list), l = tops[w]!; let m = i32At(l, 0), i = 0;
  while (i < m && !sameAt(l, 4 + i * 40, who)) i++;
  if (i == m) { if (m < room) { m++; put32(l, 0, m); } else { i = room - 1; if (n <= i64At(l, 36 + i * 40)) return; } }
  for (; i > 0 && n > i64At(l, 36 + (i - 1) * 40); i--) memory.copy(changetype<usize>(l) + 4 + i * 40, changetype<usize>(l) + 4 + (i - 1) * 40, 40);
  put(l, 4 + i * 40, who); put64(l, 36 + i * 40, n); risen[w] = true;
}

// ---------------------------------------------------------------- drawing lots: a ticket for each point, however many people there are
// 25 people on a page, and the sums of 125 pages on a sheet. The next day writes over them, so there's nothing to clean up.
const ONE = 40, PAGE = 25, SHEET = 125;
function at(letter: u8, what: u8, i: i32): StaticArray<u8> { const b = new StaticArray<u8>(6); b[0] = letter; b[1] = what; put32(b, 2, i); return b; }
// The first 128 pages of each of the two games stay at hand until the end of a run. (3,200 people a day; anybody after that costs a few steps more.)
const HAND = 128, pages = new StaticArray<StaticArray<u8> | null>(2 * HAND), sums = new StaticArray<StaticArray<u8> | null>(4); let least = HAND * 2, most = -1;
const LETTERS: StaticArray<u8> = [115, 121];
/** Person number `i` of today now has `all` points, `more` of them new. */
export function lots(letter: u8, i: i32, who: StaticArray<u8>, all: i64, more: i64): void {
  const p = i / PAGE, k = i % PAGE, fresh = all == more;
  if (p < HAND) {
    const g = letter == LETTERS[0] ? 0 : 1, x = g * HAND + p, y = g * 2 + p / SHEET;
    let l = pages[x], s = sums[y];
    if (fresh && k == 0) l = new StaticArray<u8>(PAGE * ONE); else if (!l) l = read(at(letter, 1, p), PAGE * ONE);
    if (fresh && k == 0 && p % SHEET == 0) s = new StaticArray<u8>(SHEET * 8); else if (!s) s = read(at(letter, 2, p / SHEET), SHEET * 8);
    pages[x] = l; sums[y] = s; if (x < least) least = x; if (x > most) most = x;
    put(l, k * ONE, who); put64(l, k * ONE + 32, all); const o = (p % SHEET) * 8; put64(s, o, (fresh && k == 0 ? 0 : i64At(s, o)) + more); return;
  }
  const a = at(letter, 1, p), b = at(letter, 2, p / SHEET);
  const l = fresh && k == 0 ? new StaticArray<u8>(PAGE * ONE) : read(a, PAGE * ONE); put(l, k * ONE, who); put64(l, k * ONE + 32, all); keep(a, l);
  const s = fresh && k == 0 && p % SHEET == 0 ? new StaticArray<u8>(SHEET * 8) : read(b, SHEET * 8), o = (p % SHEET) * 8; put64(s, o, (fresh && k == 0 ? 0 : i64At(s, o)) + more); keep(b, s);
}
/** Writes down what changed. Also before anybody draws lots. */
function saveLots(): void {
  for (let x = least; x <= most; x++) if (pages[x]) { keep(at(LETTERS[x / HAND], 1, x % HAND), pages[x]!); pages[x] = null; }
  for (let y = 0; y < 4; y++) if (sums[y]) { keep(at(LETTERS[y / 2], 2, y % 2), sums[y]!); sums[y] = null; }
  least = HAND * 2; most = -1;
}
export function saveLists(): void { saveLots(); for (let i = 0; i < 4 && lists[i]; i++) if (risen[i]) { keep(lists[i]!, part(tops[i]!, 0, 4 + max(TOP, i32At(tops[i]!, 0)) * 40)); risen[i] = false; } }
export function lotsIn(letter: u8, people: i32): i64 { saveLots(); let n: i64 = 0; const pages = (people + PAGE - 1) / PAGE; for (let q = 0; q * SHEET < pages; q++) { const s = read(at(letter, 2, q), SHEET * 8); for (let j = 0; j < SHEET && q * SHEET + j < pages; j++) n += i64At(s, j * 8); } return n; }
/** Who holds a ticket: 32 bytes of address and 8 of points. */
export function holder(letter: u8, ticket: i64): StaticArray<u8> {
  for (let q = 0; q <= 100; q++) { const s = read(at(letter, 2, q), SHEET * 8); for (let j = 0; j < SHEET; j++) { const n = i64At(s, j * 8); if (ticket >= n) { ticket -= n; continue; } const l = read(at(letter, 1, q * SHEET + j), PAGE * ONE); for (let k = 0; k < PAGE; k++) { ticket -= i64At(l, k * ONE + 32); if (ticket < 0) return part(l, k * ONE, ONE); } } }
  unreachable(); return at(letter, 0, 0);
}
