// Every price and share that the founder may change without new games, in the cog under "Game settings". A change counts from the next
// day of the games, never sooner, and until then it can be taken back. It can at most double or halve a number each day, so that a slip
// of the finger can't do much. Nothing in here can touch what somebody has, or what's in a pot.
import { caller, early, height, FRONK, i32At, keep, name, number, put, put32, read, bytes, fail } from "../builders/lib/fronk";
import { free } from "./bank";
import { flush, s32, s8, say } from "./say";
/** Which is which. The numbers stay for good: new ones go behind the last. From CUT on they're percentages, and the ones before are millionths of a FRONK. */
export const CAST = 0, POND = 1, BAIT = 2, RODS = 3, SEEDS = 8, RENTS = 16, THINGS = 20, EGG = 28, HATCH = 29, DRILL = 30, NAMING = 31, ENTRY = 32, TURN = 33, TOPIC = 34, REPLY = 35, PIXEL = 36, MEAL = 37, PUP = 38, BID = 39,
  CUT = 40, DAY = 41, SEASON = 42, PRIZE = 43, CUP = 44, FIRST = 45, SECOND = 46, THIRD = 47, BATTLE = 48, GOLD = 49, SILVER = 50, BRONZE = 51, COUNT = 52;
const USUAL: StaticArray<i32> = [250000, 100000, 50000, 2500000, 6000000, 16000000, 40000000, 100000000, 20000, 40000, 80000, 120000, 180000, 300000, 450000, 700000, 15000000, 40000000, 100000000, 250000000,
  5000000, 8000000, 10000000, 15000000, 20000000, 30000000, 50000000, 100000000, 10000000, 2000000, 100000, 1000000, 500000, 1000000, 1000000, 250000, 50000, 500000, 50000000, 1000000,
  5, 35, 15, 60, 20, 60, 25, 15, 30, 15, 10, 5];
/** Whose app this is: the founder of the chain. For any other chain, whoever opens it there puts their own address in its place (see src/prices.js). */
const OWNER: StaticArray<u8> = [154, 242, 195, 122, 75, 1, 122, 19, 209, 125, 212, 77, 201, 79, 22, 61, 152, 233, 226, 145, 52, 46, 224, 47, 137, 119, 148, 234, 37, 127, 18, 1];
/** "?": how many changes there have been, and then for each number what it is now and what it will be tomorrow, 4 each. 0 is the usual, and nothing coming. "?" with a number is a change that came: which 4, what it was 4, what it is 4, and the first block with it 4. */
const BOOK = name(63), HEAD = 4, SIZE = HEAD + COUNT * 8; let book: StaticArray<u8> | null = null;
function open(): StaticArray<u8> { if (!book) book = read(BOOK, SIZE); return book!; }
const at = (i: i32): i32 => HEAD + i * 8;
/** What it is today. */
export function now(i: i32): i64 { const n = i32At(open(), at(i)); return n ? n : USUAL[i]; }
export function percent(n: i64, i: i32): i64 { return n * now(i) / 100; }
/** What it will be tomorrow, as far as anybody knows. */
function soon(i: i32): i64 { const n = i32At(open(), at(i) + 4); return n ? n : now(i); }
const LEAST: i64 = FRONK / 100, MOST: i64 = 1000 * FRONK;
/** Which number 1 and what it should be 4, as many as they like. All of them together have to make sense. What it is today takes a change back. */
export function set(x: StaticArray<u8>): void {
  free(); const who = caller(); if (OWNER.length != 32 || memory.compare(changetype<usize>(who), changetype<usize>(OWNER), 32) != 0) fail("only whoever made the games can do that");
  const n = (x.length - 1) / 5, b = open(), told = new StaticArray<bool>(COUNT); if (n < 1 || x.length != 1 + n * 5) fail("say which number, and what it should be"); flush();
  for (let k = 0; k < n; k++) {
    const i = i32(x[1 + k * 5]), v: i64 = i32At(x, 2 + k * 5); if (i >= COUNT || told[i]) fail("there's no such number"); told[i] = true;
    if (v == now(i)) { if (i32At(b, at(i) + 4)) { put32(b, at(i) + 4, 0); say(81); s8(i); s32(i32(v)); flush(); } continue; }
    if (i < CUT ? v < LEAST || v > MOST : v < 1 || v > 100) fail(i < CUT ? "a price is 0.01 to 1,000 FRONK" : "a share is 1 to 100%"); if (v > now(i) * 2 || v * 2 < now(i)) fail("a number can at most double or halve in a day");
    if (v == soon(i)) continue; put32(b, at(i) + 4, i32(v)); say(80); s8(i); s32(i32(now(i))); s32(i32(v)); flush();
  }
  if (soon(POND) > soon(CAST)) fail("a cast in the pond can't cost more than one elsewhere"); if (soon(CUT) > 20) fail("the market can keep 20% at most"); if (soon(DAY) + soon(SEASON) > 90) fail("the day's and the season's pot can get 90% together at most");
  if (soon(PRIZE) + soon(CUP) > 90) fail("prizes and the season's cup can get 90% together at most"); if (soon(FIRST) + soon(SECOND) + soon(THIRD) != 100) fail("the three prizes of a race have to make 100% together"); if (soon(FIRST) < soon(SECOND) || soon(SECOND) < soon(THIRD)) fail("whoever comes first can't get less");
  if (soon(BATTLE) > 80) fail("the battle's pot can get 80% at most"); if (soon(GOLD) + soon(SILVER) + soon(BRONZE) > 60) fail("the championship's first three can get 60% together at most"); if (soon(GOLD) < soon(SILVER) || soon(SILVER) < soon(BRONZE)) fail("whoever comes first can't get less");
  keep(BOOK, b);
}
/** At the end of a day, after its prizes: what was announced counts from the next block on. */
export function tomorrow(): void {
  const b = open(); let any = false;
  for (let i = 0; i < COUNT; i++) {
    const v = i32At(b, at(i) + 4); if (!v) continue; const e = new StaticArray<u8>(16), n = i32At(b, 0); any = true;
    put32(e, 0, i); put32(e, 4, i32(now(i))); put32(e, 8, v); put32(e, 12, height() + 1); keep(number(63, n), e); put32(b, 0, n + 1); put32(b, at(i), v); put32(b, at(i) + 4, 0);
  }
  if (any) keep(BOOK, b);
}
/** For the box in the settings, so that it can show numbers that were added after it was made: how many there are, where the percentages start, and for each what's usual 4, now 4, tomorrow 4 (0 if nothing is coming), how long its name is 1, and its name. */
export function list(): StaticArray<u8> {
  const b = new StaticArray<u8>(3000); let n = 2; b[0] = u8(COUNT); b[1] = u8(CUT);
  for (let i = 0; i < COUNT; i++) { const t = bytes(NAMES[i]); put32(b, n, USUAL[i]); put32(b, n + 4, i32(now(i))); put32(b, n + 8, i32At(open(), at(i) + 4)); b[n + 12] = u8(t.length); put(b, n + 13, t); n += 13 + t.length; }
  const c = new StaticArray<u8>(n); memory.copy(changetype<usize>(c), changetype<usize>(b), n); return c;
}
/** What it's for, and then what it's about. */
const NAMES: StaticArray<string> = ["Fishing|One cast", "Fishing|One cast in the pond", "Fishing|One worm (lures cost 1 to 5 times that)", "Fishing|Rod, level 2", "Fishing|Rod, level 3", "Fishing|Rod, level 4", "Fishing|Rod, level 5", "Fishing|Rod, level 6",
  "Farm|Carrot seed", "Farm|Potato seed", "Farm|Corn seed", "Farm|Tomato seed", "Farm|Pepper seed", "Farm|Pumpkin seed", "Farm|Moonmelon seed", "Farm|Fronkfruit seed", "Farm|Rent for field 2, a week", "Farm|Rent for field 3, a week", "Farm|Rent for field 4, a week", "Farm|Rent for field 5, a week",
  "Decorations|Scarecrow", "Decorations|Flower bed", "Decorations|Mushroom ring", "Decorations|Beehives", "Decorations|Duck pond", "Decorations|Old tractor", "Decorations|Windmill", "Decorations|Statue of Fronk",
  "Ranch|Wild egg", "Ranch|Hatching an egg that was left behind", "Ranch|One drill", "Ranch|A name", "Ranch|Entering a race or the arena", "Battle|One turn", "Forum and wall|A topic", "Forum and wall|A reply", "Forum and wall|One fresh square", "Fronk|A bought meal", "Fronk|Naming a pup", "Market|Lowest bid for a hat",
  "Market|Destroyed from each side of a sale", "Fishing and farm|Into the day’s pot", "Fishing and farm|Into the season’s pot", "Races and arena|Of the entries: prizes", "Races and arena|Of the entries: the season’s cup", "Races and arena|Of a heat’s prizes: first", "Races and arena|Of a heat’s prizes: second", "Races and arena|Of a heat’s prizes: third",
  "Battle|Into the day’s pot", "Championship|Of the cup: first", "Championship|Of the cup: second", "Championship|Of the cup: third"];
