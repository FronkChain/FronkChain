// Fronk, the pup everybody shares.
import * as price from "./prices";
import { caller, drop, fail, FRONK, height, i32At, keep, name, named, number, part, put, put32, read } from "../builders/lib/fronk";
import { costs } from "./bank";
import { int, keepPerson, person, same, sameAt } from "./people";
import { s32, s8, say, sBytes, sWho } from "./say";
import { away } from "./trip";

const WEEK = 7754, FULL = 55400, MEAL = FULL / 10, SOCK_MEALS = 10;
/** After these: who fed him last (32), who named him (32), his name (20), and his three best friends (36 each: who, and how many meals). */
@unmanaged class Pup { n: i32; born: i32; food: i32; meals: i32; seen: i32; letters: i32; fans: i32; socks: i32; }
const HEAD = 32, LAST = 32, NAMER = 64, NAME = 96, TOP3 = 116, SIZE = 224, AT = name(112);
let page: StaticArray<u8> | null = null;
function pup(): Pup { if (!page) { page = read(AT, SIZE); const p = changetype<Pup>(changetype<usize>(page!)); if (p.n == 0) { p.n = 1; p.born = p.seen = height(); p.food = FULL; p.socks = 1; } } return changetype<Pup>(changetype<usize>(page!)); }
export function savePup(): void { if (page) keep(AT, page!); }
export const petNo = (): i32 => pup().n;
/** `cooked`: a meal from the kitchen may be a bit more than he has room for. */
export function canEat(n: i32, who: StaticArray<u8>, cooked: bool): void {
  const p = pup(); if (n != p.n) fail("that was for an earlier pup"); if (away()) fail("he's away on a trip"); if (sameAt(page!, LAST, who)) fail("you fed him last, so it's somebody else's turn");
  if (p.food > (cooked ? FULL * 9 / 10 : FULL - MEAL)) fail("he's too full to eat right now");
}
export function eating(who: StaticArray<u8>): void { pup(); put(page!, LAST, who); }
function giveSocks(who: StaticArray<u8>): void { const x = person(who); if (x.socks) return; x.socks = ++pup().socks; keepPerson(who); say(20); sWho(who); s32(x.socks); }
/** One more meal from somebody. After ten in one life they get alpaca socks, once he is a week old. */
function friend(who: StaticArray<u8>): void {
  const p = pup(), key = name(101, who), f = read(key, 8), n = i32At(f, 0) == p.n ? i32At(f, 4) + 1 : 1; put32(f, 0, p.n); put32(f, 4, n); keep(key, f); p.meals++;
  let i = 0; while (i < 3 && !sameAt(page!, TOP3 + i * 36, who)) i++;
  if (i == 3) { if (n > i32At(page!, TOP3 + 2 * 36 + 32)) i = 2; }
  if (i < 3) { for (; i > 0 && n > i32At(page!, TOP3 + (i - 1) * 36 + 32); i--) memory.copy(changetype<usize>(page!) + TOP3 + i * 36, changetype<usize>(page!) + TOP3 + (i - 1) * 36, 36); put(page!, TOP3 + i * 36, who); put32(page!, TOP3 + i * 36 + 32, n); }
  if (n == SOCK_MEALS) { keep(number(109, p.fans), who); p.fans++; }
}
export function ate(who: StaticArray<u8>, percent: i32): void { const p = pup(); p.food = min(FULL, p.food + FULL * percent / 100); friend(who); }
export function feed(x: StaticArray<u8>): void { costs(price.now(price.MEAL)); const who = caller(); canEat(int(x, 1), who, false); pup().food += MEAL; eating(who); friend(who); }
export function christen(x: StaticArray<u8>): void {
  costs(price.now(price.PUP)); const p = pup(), who = caller(), owner = new StaticArray<u8>(32); if (int(x, 1) != p.n) fail("that was for an earlier pup"); if (p.letters) fail("he already has a name");
  const called = part(x, 5, x.length - 5), whose = named(called, owner); if (whose < 0) fail("he can't be called that"); if (whose == 1 && !same(owner, who)) fail("that is somebody's public name");
  p.letters = called.length; put(page!, NAME, called); put(page!, NAMER, who);
}
/** What a photo of him shows, besides his hat: which pup 4, whether he has his socks on 1, and his name, how long 1 and 20. */
export function likeness(): StaticArray<u8> { const p = pup(), b = new StaticArray<u8>(26); put32(b, 0, p.n); b[4] = u8(height() - p.born >= WEEK); b[5] = u8(p.letters); put(b, 6, part(page!, NAME, 20)); return b; }
/** What happens to him in a block. */
export function live(): void {
  const p = pup(), age = height() - p.born; if (height() == p.seen) return;
  if (age >= WEEK && p.fans) { const n = min(p.fans, 40); for (let i = 0; i < n; i++) { const key = number(109, --p.fans); giveSocks(read(key, 32)); drop(key); } }
  if (away()) { p.seen = height(); return; }                          // somebody is feeding him wherever he is
  p.food -= (100 + 10 * (age / WEEK)) * (height() - p.seen); p.seen = height();
  if (p.food > 0) return;
  const g = new StaticArray<u8>(144); put32(g, 0, p.born); put32(g, 4, height()); put32(g, 8, p.meals); put32(g, 12, p.letters); put(g, 16, part(page!, NAME, 20)); put(g, 36, part(page!, TOP3, 108)); keep(number(103, p.n), g); if (p.n > 100) drop(number(103, p.n - 100));
  say(21); s32(p.n); s32(age); s8(p.letters); sBytes(part(page!, NAME, 20));
  for (let i = 0; i < p.fans; i++) drop(number(109, i));
  const n = p.n + 1, socks = p.socks; page = new StaticArray<u8>(SIZE); const q = changetype<Pup>(changetype<usize>(page!)); q.n = n; q.born = q.seen = height(); q.food = FULL; q.socks = socks;
}
