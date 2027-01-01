// Gone Fronkin'. The same game as before, square by square and fish by fish; test/fronkonomy.test.js holds the two next to each other.
import * as price from "./prices";
import { amount, caller, drop, early, fail, FRONK, height, i32At, i64At, keep, lode, more, name, number, part, put, put32, put64, read, round, square, time } from "../builders/lib/fronk";
import { costs, DAILY, fees, fill, free, payFrom, pot, RUNS, SEASONAL } from "./bank";
import { COLS, FISH, KINDS } from "./fish";
import { BEACH, good } from "./trip";
import { luck, NOBODY } from "./luck";
import { add, has, keepStore, KIND_AT, level, stockFish, store as openStore } from "./farm";
import { found } from "./ranch";
import { best, byte, clearBest, climb, holder, int, keepPerson, lots, lotsIn, person, same, TOP } from "./people";
import { s32, s64, s8, say, sWho } from "./say";

export const ROOM = 100, MOST_BAIT = 500;
const MAX_ROD = 6, DAY = 1108, WEAR = 7 * DAY, TROPHY = 2, SEASON_DAYS = 30;
const NEAR: StaticArray<i32> = [60, 55, 50, 45, 40], MISS: StaticArray<i32> = [14, 12, 10, 9, 8];
const BITE: StaticArray<i32> = [0, 5, 10, -15, -10, 10], RARE: StaticArray<i32> = [0, 0, 5, 20, 10, 10]; // the weather
export const HHC = 20;
const MYTHICS: StaticArray<i32> = [20, 31, 32, 34, 33], ODDS: StaticArray<i32> = [200000, 150000, 125000, 100000, 50000];
export const fish = (i: i32, col: i32): i32 => FISH[i * COLS + col];

/** Everybody's day, and the season. */
@unmanaged export class Day {
  ends: i64; since: i32; weather: i32; hot: i32; no: i32;          // which day this is, counting from 1
  season: i32; days: i32; fish: i32; hats: i32; scorers: i32; queue: i32; from: i32; best: i32; weight: i32; worth: i32;
  era: i32; spare: i32;                                             // 1 since levels are the way they are now, so that pages can tell
}
const DAY_AT = name(68), DAY_SIZE = 72, BEST_AT = name(66);        // "D", and "B" for who has the day's best fish
let today: Day | null = null, page: StaticArray<u8> | null = null;
export function day(): Day { if (!today) { page = read(DAY_AT, DAY_SIZE); today = changetype<Day>(changetype<usize>(page!)); } return today!; }

@unmanaged export class Angler {
  seen: i64; points: i64; score: i64;                               // kinds seen, a bit for each; points this season; and today
  rod: i32; casts: i32; catches: i32; junk: i32; best: i32; weight: i32; since: i32; season: i32; scoreDay: i32; scoreAt: i32; waiting: i32; last: i32;
  b0: i32; b1: i32; b2: i32; b3: i32; b4: i32; b5: i32;             // worms, and the lure of each place
  before: i64;                                                      // points from seasons that are over
}
const ANGLER_SIZE = 104, SHOWN = 96, at = (who: StaticArray<u8>): StaticArray<u8> => name(97, who);
let gear: StaticArray<u8> = new StaticArray<u8>(ANGLER_SIZE);
/** Somebody's gear as it is right now, with a worn rod and a new season taken in. */
export function angler(who: StaticArray<u8>): Angler {
  gear = read(at(who), ANGLER_SIZE); const a = changetype<Angler>(changetype<usize>(gear)), d = day();
  if (a.rod == 0) { a.rod = 1; a.best = -1; }
  if (a.season != d.season) { a.before += a.points; a.season = d.season; a.points = 0; }
  if (a.rod == MAX_ROD && height() - a.since >= WEAR) a.rod--;
  return a;
}
const bait = (a: Angler, i: i32): i32 => load<i32>(changetype<usize>(a) + offsetof<Angler>("b0") + i * 4);
export const keepAngler = (who: StaticArray<u8>): void => { keep(at(who), gear); };
export const baits = (a: Angler, i: i32): i32 => bait(a, i);
export const setBait = (a: Angler, i: i32, n: i32): void => store<i32>(changetype<usize>(a) + offsetof<Angler>("b0") + i * 4, n);

// ---------------------------------------------------------------- trophies: 18 on a page, 54 bytes each
// number, kind, weight, block, who caught it, the round that made it shiny, and 1 if it was bought
export const ONE = 54; const SHEET = 18;
const sheet = (who: StaticArray<u8>, i: i32): StaticArray<u8> => { const b = new StaticArray<u8>(34); b[0] = 116; put(b, 1, who); b[33] = u8(i); return b; };
function pages(who: StaticArray<u8>): StaticArray<u8> {
  let all = new StaticArray<u8>(0);
  for (let i = 0; i < 256; i++) {
    const p = read(sheet(who, i), 2 + ONE * SHEET), n = i32(load<u16>(changetype<usize>(p))); if (!n) return all;
    const more = new StaticArray<u8>(all.length + n * ONE); put(more, 0, all); memory.copy(changetype<usize>(more) + all.length, changetype<usize>(p) + 2, n * ONE); all = more;
    if (n < SHEET) return all;
  }
  return all;
}
/** `was`: how many there were. Pages that didn't change cost hardly anything. */
export function setTank(who: StaticArray<u8>, all: StaticArray<u8>, was: i32, first: i32 = 0): void {
  const n = all.length / ONE, pages = (max(n, was) + SHEET - 1) / SHEET;
  for (let i = first / SHEET; i < pages; i++) {
    const m = min(SHEET, n - i * SHEET); if (m <= 0) { drop(sheet(who, i)); continue; }
    const p = new StaticArray<u8>(2 + m * ONE); store<u16>(changetype<usize>(p), u16(m)); memory.copy(changetype<usize>(p) + 2, changetype<usize>(all) + i * SHEET * ONE, m * ONE); keep(sheet(who, i), p);
  }
}
const size = (kind: i32, weight: i32): i32 => i32(i64(weight - fish(kind, 2)) * 1000 / (fish(kind, 3) - fish(kind, 2)));
export function without(t: StaticArray<u8>, i: i32): StaticArray<u8> { const b = new StaticArray<u8>(t.length - ONE); memory.copy(changetype<usize>(b), changetype<usize>(t), i * ONE); memory.copy(changetype<usize>(b) + i * ONE, changetype<usize>(t) + (i + 1) * ONE, t.length - (i + 1) * ONE); return b; }
export function findFish(t: StaticArray<u8>, no: i32): i32 { for (let a = 0; a < t.length; a += ONE) if (i32At(t, a) == no) return a / ONE; fail("you don't have that fish"); return -1; }
/** Of rare, epic and legendary ones only the biggest of each kind is kept as it is. The others are just counted, next to the crops. Shiny ones and the very rarest are kept one by one. */
export const counted = (k: i32): bool => k < KINDS && fish(k, 1) >= TROPHY && fish(k, 1) < 5, plainOne = (t: StaticArray<u8>, a: i32): bool => counted(i32(t[a + 4])) && i64At(t, a + 45) == 0;
/** What somebody has one by one. Before all this, up to fifty were kept like that: whoever has several of a kind is put in order the first time. */
export function tank(who: StaticArray<u8>): StaticArray<u8> {
  const t = pages(who), top = new StaticArray<i32>(KINDS); let more_ = 0;
  for (let a = 0; a < t.length; a += ONE) if (plainOne(t, a)) { const k = i32(t[a + 4]), at_ = top[k] - 1; if (at_ < 0) top[k] = a + 1; else { more_++; if (i32At(t, a + 5) > i32At(t, at_ + 5)) top[k] = a + 1; } }
  if (!more_) return t;
  const b = new StaticArray<u8>(t.length - more_ * ONE); let n = 0; openStore(who);
  for (let a = 0; a < t.length; a += ONE) { const k = i32(t[a + 4]); if (plainOne(t, a) && top[k] != a + 1) { add(KIND_AT + k, 1); continue; } memory.copy(changetype<usize>(b) + n, changetype<usize>(t) + a, ONE); n += ONE; }
  keepStore(who); setTank(who, b, t.length / ONE); return b;
}
/** Take one out: by its number, or below zero one of those that are only counted, -1 for the first kind. Those have no number and no weight. */
export function take(who: StaticArray<u8>, no: i32): StaticArray<u8> {
  const t = tank(who); if (no >= 0) { const i = findFish(t, no), one = part(t, i * ONE, ONE); setTank(who, without(t, i), t.length / ONE, i); return one; }
  const k = -1 - no; if (!counted(k)) fail("you don't have that fish"); openStore(who); if (has(KIND_AT + k) < 1) fail("you don't have that fish"); add(KIND_AT + k, -1); keepStore(who); const one = new StaticArray<u8>(ONE); one[4] = u8(k); return one;
}
/** And put one in. Returns whether it's kept as it is. */
export function place(who: StaticArray<u8>, one: StaticArray<u8>): bool {
  const t = tank(who), n = t.length / ONE, k = i32(one[4]); let at_ = n;
  if (plainOne(one, 0)) { if (!i32At(one, 0)) { stockFish(who, k); return false; } for (let i = 0; i < n; i++) if (i32(t[i * ONE + 4]) == k && plainOne(t, i * ONE)) at_ = i; if (at_ < n) { stockFish(who, k); if (i32At(one, 5) <= i32At(t, at_ * ONE + 5)) return false; } }
  const all = new StaticArray<u8>(max(n, at_ + 1) * ONE); put(all, 0, t); put(all, at_ * ONE, one); setTank(who, all, n, at_); return true;
}

/** One of the very rarest that somebody can do without: they have another of its kind that's at least as big. Shiny ones never are. */
export function spare(who: StaticArray<u8>, no: i32): bool {
  if (no < 0) return false; const t = tank(who), a = findFish(t, no) * ONE; if (fish(i32(t[a + 4]), 1) < 5 || i64At(t, a + 45) != 0) return false;
  for (let b = 0; b < t.length; b += ONE) if (b != a && t[b + 4] == t[a + 4] && i32At(t, b + 5) >= i32At(t, a + 5)) return true;
  return false;
}
/** How many trophies somebody has, on display and counted. Shiny ones take no room. */
export function crowd(who: StaticArray<u8>): i32 { const t = tank(who); let n = 0; for (let a = 0; a < t.length; a += ONE) if (i64At(t, a + 45) == 0) n++; openStore(who); for (let k = 0; k < KINDS; k++) if (counted(k)) n += has(KIND_AT + k); return n; }
/** One too many: the most common of those that are only counted swims off. What's on display always stays. */
function squeeze(who: StaticArray<u8>): void { if (crowd(who) <= ROOM) return; let out = -1; for (let k = 0; k < KINDS; k++) if (counted(k) && has(KIND_AT + k) > 0 && (out < 0 || fish(k, 1) < fish(out, 1))) out = k; if (out >= 0) { add(KIND_AT + out, -1); keepStore(who); } }

// ---------------------------------------------------------------- what people do
function share(n: i64, top: bool): void { costs(n); fill(DAILY, n * max(price.now(price.DAY) - (top ? 5 : 0), 0) / 100); fill(SEASONAL, n * max(price.now(price.SEASON) - (top ? 5 : 0), 0) / 100); }
/** In the pond a cast costs less, with or without bait. Everything it can bring is that much less too: its points, and how likely the rarest things are. */
const inPond = (x: StaticArray<u8>): bool => x[1] == 0;
export function cast(x: StaticArray<u8>): i32 {
  if (x.length != 5 || x[1] > 4 || x[2] > 24 || x[3] > 1 || x[4] > 3) fail("that's not a way to cast");
  const who = caller(), spot = i32(x[1]), worm = x[4] & 1, lure = x[4] & 2, a = angler(who), d = day();
  if (a.waiting) fail("one line at a time");
  if (min(a.rod, 5) < spot + 1) fail("you need a better rod to fish there");
  if (worm) { if (bait(a, 0) < 1) fail("you have no worms left"); setBait(a, 0, bait(a, 0) - 1); }
  if (lure) { if (bait(a, 1 + spot) < 1) fail("you have no lure for there"); setBait(a, 1 + spot, bait(a, 1 + spot) - 1); }
  const cheap = inPond(x); share(price.now(cheap ? price.POND : price.CAST), false); a.waiting = 1; a.last = height(); keep(at(who), gear);
  const q = new StaticArray<u8>(37); put(q, 0, who); q[32] = x[1]; q[33] = x[2]; q[34] = x[3]; q[35] = x[4]; q[36] = u8(cheap);
  keep(number(113, d.from + d.queue), q); d.queue++;
  return early() ? height() : height() + 1;                         // when it has to be woken
}
export function rod(x: StaticArray<u8>): void {
  const who = caller(), a = angler(who); if (a.rod >= MAX_ROD) fail("there is no better rod");
  if (x.length != 2 || i32(x[1]) != a.rod + 1) fail("rods come one level at a time"); if (level((a.before + a.points) / 200) < a.rod * 10) fail("that rod takes a higher fishing level");
  share(price.now(price.RODS + a.rod - 1), a.rod + 1 == MAX_ROD); a.rod++; a.since = height(); keep(at(who), gear);
}
export function buyBait(x: StaticArray<u8>): void {
  if (x.length != 3 || x[1] > 5 || x[2] < 1 || x[2] > 100) fail("buy 1 to 100 at a time");
  const who = caller(), a = angler(who), i = i32(x[1]), n = i32(x[2]); if (bait(a, i) + n > MOST_BAIT) fail("you can carry 500 of each");
  share(price.now(price.BAIT) * max(i, 1) * n, false); setBait(a, i, bait(a, i) + n); keep(at(who), gear);
}
export function give(x: StaticArray<u8>): void {
  free(); if (x.length != 37) fail("say which fish, and to whom");
  const who = caller(), to = part(x, 5, 32); if (memory.compare(changetype<usize>(who), changetype<usize>(to), 32) == 0) fail("that's you");
  if (i32At(x, 1) >= 0 && !spare(who, i32At(x, 1))) fail("what's on display is yours for good"); const one = take(who, i32At(x, 1)); if (crowd(to) >= ROOM) fail("they have all the trophies somebody can have"); one[53] = 0; place(to, one);
}
export function release(x: StaticArray<u8>): void { free(); if (x.length != 5) fail("say which fish"); const who = caller(), t = take(who, i32At(x, 1)); say(5); sWho(who); s8(t[4]); s32(i32At(t, 5)); s64(i64At(t, 45)); }

// ---------------------------------------------------------------- when ORE's round is over
const OWN_: StaticArray<i32> = [48, 40, 36, 32], NEXT: StaticArray<i32> = [0, 12, 10, 8]; // what a catch is worth in quarters, by how many squares were covered: 1, 4, 6 or 9
const records = new StaticArray<StaticArray<u8> | null>(KINDS), shares = new StaticArray<i64>(120); let sharesOf = 0; // (how rare things are hangs on the day's weather and place as well)
let kind = -1, weight = 0, worth = 0, points = 0, boon = 0, flags = 0, trash = 0;
function value(k: i32, w: i32): void { kind = k; weight = w; worth = fish(k, 4) * (100 + (w - fish(k, 2)) * 100 / (fish(k, 3) - fish(k, 2))); points = boon ? worth * boon / 4 : worth; }
function hook(who: StaticArray<u8>, level: i32, spot: i32, with_: i32, tile: i32, wide: bool, won: i32, sure: bool, cheap: bool): void {
  const d = day(); kind = -1; weight = worth = points = boon = flags = 0; trash = 255;
  const r = tile / 5, c = tile % 5, tall = wide ? 1 + i32(r > 0) + i32(r < 4) : 1, broad = wide ? 1 + i32(c > 0) + i32(c < 4) : 1, n = tall * broad, s = n == 1 ? 0 : n == 4 ? 1 : n == 6 ? 2 : 3;
  const mine = sure || won == tile, next = !mine && wide && abs(won / 5 - r) <= 1 && abs(won % 5 - c) <= 1;
  boon = mine ? OWN_[s] : next ? NEXT[s] : 0; if (next) flags |= 1;
  for (let i = 0; i < 5; i++) if (luck(who, 100 + MYTHICS[i], cheap ? i64(ODDS[i]) * 5 / 2 : ODDS[i]) == 0) { const k = MYTHICS[i]; value(k, fish(k, 2) + i32(luck(who, 5, fish(k, 3) - fish(k, 2) + 1))); return; }
  if (sharesOf != d.no) { sharesOf = d.no; for (let i = 0; i < 120; i++) shares[i] = 0; }
  const extra = (spot == d.hot ? 10 : 0) + (level >= MAX_ROD ? 10 : 0) + (good() == BEACH ? 10 : 0), bite = BITE[d.weather] + extra, rare = RARE[d.weather] + extra;
  const chance = next ? min(9000, (NEAR[spot] + (with_ & 1 ? 15 : 0)) * (100 + bite)) : min(2500, (MISS[spot] + (with_ & 1 ? 5 : 0)) * (100 + bite));
  if (!mine && luck(who, 1, 10000) >= chance) { if (luck(who, 2, 10) == 0) trash = i32(luck(who, 3, 5)); return; }
  const col = 5 + (mine ? s : next ? 4 : 5), sort = ((spot * 6 + col - 5) * 2 + i32(level >= MAX_ROD)) * 2 + (with_ >> 1 & 1); let all = shares[sort];
  // Many people cast the same way in one block, so it only adds this up once for each.
  if (!all) { for (let k = 0; k < KINDS; k++) if (fish(k, 0) == spot) all += i64(fish(k, col)) * (100 + fish(k, 12) * rare) * (with_ & 2 ? fish(k, 11) : 10); shares[sort] = all; }
  let ticket = luck(who, 4, all), got = -1;
  for (let k = 0; k < KINDS && got < 0; k++) if (fish(k, 0) == spot) { ticket -= i64(fish(k, col)) * (100 + fish(k, 12) * rare) * (with_ & 2 ? fish(k, 11) : 10); if (ticket < 0) got = k; }
  let w = fish(got, 2) + i32(luck(who, 5, fish(got, 3) - fish(got, 2) + 1));
  if (luck(who, 6, 100) < (mine ? 10 : 5)) { flags |= 2; w = w * 3 / 2; }
  value(got, w);
}
const LEADERS = name(76);                                          // "L": the season's best
function tell(who: StaticArray<u8>, q: StaticArray<u8>, won: i32): void { say(1); sWho(who); s8(q[32]); s8(q[33]); s8(q[34]); s8(q[35]); s8(won); s8(boon); s8(flags); s8(kind); s32(weight); s32(points); s8(trash); s32(flags & 64 ? day().fish : 0); }

function newDay(): void { const d = day(); d.ends = (time() / 86400 + 1) * 86400; d.since = height(); d.weather = i32(luck(NOBODY, 7, 6)); d.hot = i32(luck(NOBODY, 8, 5)); d.best = -1; d.no++; d.scorers = 0; drop(BEST_AT); }
/** What the ten best of a season get, in percent of its pot. Without that many, the rest waits for the next season. */
export const PODIUM: StaticArray<i64> = [25, 18, 13, 10, 8, 7, 6, 5, 4, 4];
/** The day's pot, and the season's if that ends too. */
export function dayOver(season: bool): void {
  const d = day();
  if (d.best >= 0 && pot(DAILY) > 0) {                             // a quarter for the best fish, and the rest by drawing lots: a ticket for each point
    const total = lotsIn(115, d.scorers), won = holder(115, luck(NOBODY, 9, total)), best = part(read(BEST_AT, 32), 0, 32), prize = pot(DAILY) / 4, rest = pot(DAILY) - prize;
    say(2); sWho(best); s64(payFrom(DAILY, best, prize)); s8(d.best); s32(d.weight);
    const winner = part(won, 0, 32); say(3); sWho(winner); s64(payFrom(DAILY, winner, rest)); s64(i64At(won, 32)); s64(total);
  }
  if (season) {
    const l = best(LEADERS), n = min(i32At(l, 0), PODIUM.length), all = pot(SEASONAL); if (n) keep(number(87, d.season), part(l, 0, 4 + n * 40));
    say(6); s32(d.season); s8(n); for (let i = 0; i < n; i++) { sWho(part(l, 4 + i * 40, 32)); s64(i64At(l, 36 + i * 40)); }
    for (let i = 0; i < n; i++) { const who = part(l, 4 + i * 40, 32); say(4); sWho(who); s64(payFrom(SEASONAL, who, all * PODIUM[i] / 100)); s8(i + 1); s64(i64At(l, 36 + i * 40)); s32(d.season); }
    clearBest(LEADERS);
  }
}
/** The day has turned: a new one, and maybe a new season. */
export function turn(season: bool): void { const d = day(); d.days++; if (season) { d.season++; d.days = 0; } newDay(); }
export function lastDay(): bool { return day().days + 1 >= SEASON_DAYS; }
export function begin(): void { const d = day(); if (d.no == 0) { d.season = 1; newDay(); } d.era = 1; }

/** One line comes out of the water. `q`: who, the place, the square, if it's wide, and what's on the hook. Whoever it is was looked up last. */
const EGGS = 120, ENOUGH = 600000;                                             // steps: far more than one cast takes, even with a full tank
function land(a: Angler, who: StaticArray<u8>, q: StaticArray<u8>, won: i32, sure: bool, cheap: bool): void {
    const d = day(), tile = i32(q[33]);
    hook(who, a.rod, i32(q[32]), i32(q[35]), tile, q[34] != 0, won, sure, cheap); a.casts++; if (trash != 255) a.junk++;
    if (kind >= 0) {
      if (cheap) { points = max(1, points * 2 / 5); worth = max(1, worth * 2 / 5); }
      const k = kind, w = weight, shiny = sure && won == tile, key = number(114, k); if (!records[k]) records[k] = read(key, 72); const old = records[k]!;
      a.catches++; a.points += points; a.seen |= i64(1) << k;
      if (a.best < 0 || fish(k, 1) > fish(a.best, 1) || (fish(k, 1) == fish(a.best, 1) && size(k, w) >= size(a.best, a.weight))) { a.best = k; a.weight = w; }
      // The best one of each kind: who, how heavy, when, and who caught the very first.
      const first = i32At(old, 32) == 0; if (first || w > i32At(old, 32)) { if (first) put(old, 40, who); put(old, 0, who); put32(old, 32, w); put32(old, 36, height()); keep(key, old); flags |= first ? 4 : 8; }
      if (shiny) flags |= 16;
      if (shiny || fish(k, 1) >= TROPHY) {
        const one = new StaticArray<u8>(ONE); d.fish++; put32(one, 0, d.fish); one[4] = u8(k); put32(one, 5, w); put32(one, 9, height()); put(one, 13, who); if (shiny) put64(one, 45, round()); if (place(who, one)) flags |= 64; if (!shiny) squeeze(who);
      }
      if (!shiny && fish(k, 1) < TROPHY) stockFish(who, k);         // the small ones are for the kitchen
      if (a.scoreDay != d.no) { a.scoreDay = d.no; a.score = 0; a.scoreAt = d.scorers++; }
      a.score += points; lots(115, a.scoreAt, who, a.score, points);
      if (d.best < 0 || worth > d.worth) { d.best = k; d.weight = w; d.worth = worth; keep(BEST_AT, who); }
      climb(LEADERS, who, a.points);
      if (k == HHC) { const p = person(who); if (!p.hard) { p.hard = ++d.hats; keepPerson(who); flags |= 32; } }
    }
    keep(at(who), gear); tell(who, q, won); if (luck(who, 5900, cheap ? EGGS * 5 / 2 : EGGS) == 0) found(who);
}
/** Reel everybody in, or as many as this block has room for. */
export function reel(): void {
  const d = day(), won = square(), sure = lode();
  let n = 0;
  for (; n < d.queue && more(ENOUGH); n++) {
    const key = number(113, d.from + n), q = read(key, 37), who = part(q, 0, 32), a = angler(who); drop(key);
    a.waiting = 0; land(a, who, q, won, sure, q[36] != 0);
  }
  d.from += n; d.queue -= n; if (d.queue == 0) d.from = 0;
}

// ---------------------------------------------------------------- casts in a row: signed once, paid ahead, one in every block
// "=" has how many runs there are and whose turn it is, and "=" with a number is one of them: like a cast, and then how many are left,
// how many it was, the last block, what each one costs 4, and whether that was the pond's price 4 (1: yes, 2: no, 0: from before prices could change). They sit close together: when one ends, the last one takes its place.
const RUN = 56, HEAD = name(61), MOST = 300, FEE: i64 = FRONK / 100, RUNNING = 2; // somebody's `waiting` is 1 for one cast, and 2 or more for a run
const slot = (i: i32): StaticArray<u8> => number(61, i);
/** The first one goes with the fee everybody pays for sending something. Each of the others pays the same fee when it's cast. */
export function start(x: StaticArray<u8>): void {
  if (x.length != 7 || x[1] > 4 || x[2] > 24 || x[3] > 1 || x[4] > 3) fail("that's not a way to cast");
  const who = caller(), n = i32(x[5]) | i32(x[6]) << 8, a = angler(who); if (n < 2 || n > MOST) fail("2 to 300 casts in a row");
  if (a.waiting) fail("one line at a time");
  if (min(a.rod, 5) < i32(x[1]) + 1) fail("you need a better rod to fish there");
  const pond = price.now(price.POND), cheap = inPond(x), each = cheap ? pond : price.now(price.CAST), all = each * n + FEE * (n - 1), head = read(HEAD, 8), i = i32At(head, 0); costs(all); fill(RUNS, all);
  const q = new StaticArray<u8>(RUN); put(q, 0, who); q[32] = x[1]; q[33] = x[2]; q[34] = x[3]; q[35] = x[4]; put32(q, 36, n); put32(q, 40, n); put32(q, 48, i32(each)); put32(q, 52, cheap ? 1 : 2);
  keep(slot(i), q); put32(head, 0, i + 1); keep(HEAD, head); a.waiting = RUNNING + i; a.last = height(); keep(at(who), gear);
}
/** Take run i out. What was paid for casts that never happened goes back. */
function end(i: i32, q: StaticArray<u8>, head: StaticArray<u8>): void {
  const who = part(q, 0, 32), left = i32At(q, 36), last = i32At(head, 0) - 1, a = angler(who); a.waiting = 0; keep(at(who), gear);
  if (left) payFrom(RUNS, who, (i64(i32At(q, 48)) + FEE) * left - (left == i32At(q, 40) ? FEE : 0));
  if (i != last) { const l = read(slot(last), RUN), other = part(l, 0, 32); keep(slot(i), l); angler(other).waiting = RUNNING + i; keep(at(other), gear); }
  drop(slot(last)); put32(head, 0, last); if (last) keep(HEAD, head); else drop(HEAD);
}
export function stop(x: StaticArray<u8>): void {
  free(); const who = caller(), i = angler(who).waiting - RUNNING; if (x.length != 1 || i < 0) fail("you have no casts to come");
  end(i, read(slot(i), RUN), read(HEAD, 8));
}
/** A cast for everybody who has some to come, or for as many as this block has room for. The next block goes on after the last one, so everybody gets their turn. */
export function runs(): void {
  const head = read(HEAD, 8), todo = i32At(head, 0); if (!todo) return;
  const d = day(), won = square(), sure = lode(), h = height(); let i = i32At(head, 4), off: i64 = 0;
  for (let done = 0; done < todo && more(ENOUGH);) {
    if (i >= i32At(head, 0)) i = 0;
    const q = read(slot(i), RUN); if (i32At(q, 44) == h) { i++; continue; }      // had a turn, and moved here since
    const who = part(q, 0, 32), a = angler(who), spot = i32(q[32]), cost: i64 = i32At(q, 48), how = i32At(q, 52), left = i32At(q, 36), first = left == i32At(q, 40); done++;
    // What's on the hook is used up like in any other cast. When there's no more, it goes on without.
    let bare = q[35]; if (bare & 1) { if (bait(a, 0) > 0) setBait(a, 0, bait(a, 0) - 1); else bare &= 2; } if (bare & 2) { if (bait(a, 1 + spot) > 0) setBait(a, 1 + spot, bait(a, 1 + spot) - 1); else bare &= 1; } q[35] = bare;
    fill(RUNS, -cost); fill(DAILY, price.percent(cost, price.DAY)); fill(SEASONAL, price.percent(cost, price.SEASON)); if (!first) { fill(RUNS, -FEE); off += FEE; }
    a.last = h; land(a, who, q, won, sure, how ? how == 1 : cost == FRONK / 10); put32(q, 36, left - 1); put32(q, 44, h);
    if (left > 1) { keep(slot(i), q); i++; } else end(i, q, head);
  }
  if (off) fees(off);
  if (i32At(head, 0)) { put32(head, 4, i); keep(HEAD, head); }
}
export function waiting(): bool { return day().queue > 0; }
export function save(): void { if (today) keep(DAY_AT, page!); }

// ---------------------------------------------------------------- for pages
export function show(x: StaticArray<u8>): StaticArray<u8> | null {
  if (x[0] == 1) { const b = new StaticArray<u8>(DAY_SIZE + 48); put(b, 0, read(DAY_AT, DAY_SIZE)); put(b, DAY_SIZE, read(BEST_AT, 32)); put64(b, DAY_SIZE + 32, pot(DAILY)); put64(b, DAY_SIZE + 40, pot(SEASONAL)); return b; }
  if (x[0] == 2 && x.length == 33) { const who = part(x, 1, 32); angler(who); const t = pages(who), b = new StaticArray<u8>(SHOWN + t.length); put(b, 0, part(gear, 0, SHOWN)); put(b, SHOWN, t); return b; }
  if (x[0] == 3) { const b = new StaticArray<u8>(KINDS * 72); for (let i = 0; i < KINDS; i++) put(b, i * 72, read(number(114, i), 72)); return b; }
  if (x[0] == 4) return best(LEADERS);
  if (x[0] == 5 && x.length == 5) return read(number(87, i32At(x, 1)), 124);
  if (x[0] == 6 && x.length == 33) { const w = angler(part(x, 1, 32)).waiting - RUNNING, b = new StaticArray<u8>(4 + (w >= 0 ? RUN : 0)); put32(b, 0, MOST); if (w >= 0) put(b, 4, read(slot(w), RUN)); return b; }
  return null;
}
