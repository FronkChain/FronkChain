// Fronk Farm and his kitchen. It rains on the tile ORE lands on, on everybody's field at once, so nobody has to do anything for that.
// Whether a crop is golden, a meal burns or Fronk hands out a blessing is decided by the round after the one somebody acted in.
import * as price from "./prices";
import { amount, caller, drop, FRONK, height, i32At, i64At, keep, lode, more, fail, name, number, part, put, put32, put64, read, sol, square, time } from "../builders/lib/fronk";
import { change, costs, fill, free, GROWERS, HARVEST, payFrom, pot } from "./bank";
import { blessed, canBless } from "./battle";
import { DESERT, good } from "./trip";
import { day, fish, PODIUM, take } from "./fishing";
import { KINDS } from "./fish";
import { luck, NOBODY } from "./luck";
import { best, byte, clearBest, climb, holder, int, lots, lotsIn, same } from "./people";
import { ate, canEat, eating, petNo } from "./pup";
import { s32, s64, s8, say, sBytes, sWho } from "./say";
import { ANY, CROP, EASY, NEED } from "./tables";

const PLOTS = 25, FIELDS = 5, CROPS = 8, GOLD = 10, NOTHING = 255, GOLDEN = 300, WEEK = 7 * 1108, START = 1000;
const LEVELS: StaticArray<i32> = [20, 30, 40, 50];
const FISH_FILLS: StaticArray<i32> = [5, 11, 22, 37, 57, 91], CROP_FILLS: StaticArray<i32> = [1, 1, 2, 2, 3, 3, 4, 4], GOLD_FILLS = 22;
export function level(xp: i64): i32 { let lo = 1, hi = 99; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (i64(NEED[m]) <= xp) lo = m; else hi = m - 1; } return lo; }

// ---------------------------------------------------------------- the sky, what he craves, and what's in the oven: one note for all
@unmanaged class Sky { sol: i64; people: i32; oven: i32; from: i32; dish: i32; crop: i32; dish2: i32; crop2: i32; tile: i32; hard: i32; lode: i32; }
const SKY = name(83), SKY_SIZE = 56, SOLS = SKY_SIZE + PLOTS * 4, MA = 10; // the rain on each tile comes after it, and then the SOL of this round and the ten before
let up: StaticArray<u8> | null = null;
function sky(): Sky { if (!up) { up = read(SKY, SOLS + 8 * (MA + 1)); if (i32At(up!, SKY_SIZE) == 0) { for (let i = 0; i < PLOTS; i++) put32(up!, SKY_SIZE + i * 4, START); crave(); } } return changetype<Sky>(changetype<usize>(up!)); }
const water = (i: i32): i32 => i32At(up!, SKY_SIZE + (i % PLOTS) * 4);
export function saveSky(): void { if (up) keep(SKY, up!); }
function crave(): void {
  const s = changetype<Sky>(changetype<usize>(up!)); if (!awake) return;
  s.dish = EASY[i32(luck(NOBODY, 30, EASY.length))]; s.crop = i32(luck(NOBODY, 31, 2)); s.dish2 = ANY[i32(luck(NOBODY, 32, ANY.length))]; s.crop2 = i32(luck(NOBODY, 33, 5));
}
let awake = false;
/** Only when the app wakes there's luck to decide things with. */
export function openFarm(): void { awake = true; const fresh = i32At(read(SKY, SKY_SIZE + 4), SKY_SIZE) == 0; sky(); if (fresh) crave(); }

// ---------------------------------------------------------------- farmers. After this come their plots: a crop (1 to 8) times 2^24, and the rain when it was planted
@unmanaged class Farmer { xp: i64; cook: i64; points: i64; score: i64; u0: i32; u1: i32; u2: i32; u3: i32; season: i32; harvested: i32; golden: i32; meals: i32; scoreDay: i32; scoreAt: i32; }
const FARMER = 72;
let page: StaticArray<u8> = new StaticArray<u8>(FARMER + PLOTS * FIELDS * 4);
function farmer(who: StaticArray<u8>): Farmer { page = read(name(102, who), FARMER + PLOTS * FIELDS * 4); const f = changetype<Farmer>(changetype<usize>(page)); if (f.season != day().season) { f.season = day().season; f.points = 0; } return f; }
function keepFarmer(who: StaticArray<u8>): void { let n = FIELDS; while (n > 0) { let any = 0; for (let i = 0; i < PLOTS; i++) any |= plot((n - 1) * PLOTS + i); if (any) break; n--; } keep(name(102, who), part(page, 0, FARMER + n * PLOTS * 4)); }
const plot = (i: i32): i32 => i32At(page, FARMER + i * 4);
const setPlot = (i: i32, v: i32): void => { put32(page, FARMER + i * 4, v); };
const until = (i: i32): i32 => i32At(page, 32 + i * 4);
const cropOf = (p: i32): i32 => (p >> 24) - 1;
const ripe = (i: i32): bool => { const p = plot(i); return water(i) - (p & 0xffffff) >= CROP[cropOf(p) * 3 + 1]; };
const mine = (field: i32): bool => field == 0 || until(field - 1) >= height();
export function farming(who: StaticArray<u8>): i32 { return level(farmer(who).xp); }

// ---------------------------------------------------------------- what somebody has in store: 8 crops, 8 golden ones, 8 seeds, and fish for cooking by kind
export const KIND_AT = 24; const STORE = (KIND_AT + KINDS) * 4;
let shelf: StaticArray<u8> = new StaticArray<u8>(STORE);
export function store(who: StaticArray<u8>): void { shelf = read(name(99, who), STORE); }
export function keepStore(who: StaticArray<u8>): void { let n = STORE; while (n > 0 && i32At(shelf, n - 4) == 0) n -= 4; if (n) keep(name(99, who), part(shelf, 0, n)); else drop(name(99, who)); }
export const has = (i: i32): i32 => i32At(shelf, i * 4);
export const add = (i: i32, n: i32): void => { put32(shelf, i * 4, has(i) + n); };
export const GOLDEN_AT = CROPS, SEED_AT = 2 * CROPS;
export function stockFish(who: StaticArray<u8>, kind: i32): void { store(who); add(KIND_AT + kind, 1); keepStore(who); }
export const pantry = (kind: i32): bool => kind < KINDS && fish(kind, 0) >= 0 && fish(kind, 1) < 2;

// ---------------------------------------------------------------- what people do
/** Bring in whatever is ripe, and plant again: crop, and a bit for each of the 125 plots. */
export function farm(x: StaticArray<u8>): void {
  if (x.length != 18) fail("say what to plant, and where");
  const who = caller(), crop = i32(x[1]), f = farmer(who), got = new StaticArray<u8>(CROPS); sky(); store(who);
  if (crop != NOTHING && crop >= CROPS) fail("there is no such crop");
  let xp = 0, many = 0, rich = 0;
  for (let i = 0; i < PLOTS * FIELDS; i++) if (plot(i) && mine(i / PLOTS) && ripe(i)) { const c = cropOf(plot(i)); if (!many) yard(who); got[c]++; many++; xp += CROP[c * 3 + 1]; rich += plot_[YARD + i]; plot_[YARD + i] = 0; setPlot(i, 0); }
  xp -= rich * 9 / 10;                                             // of the water that was compost, a tenth counts
  if (many) keepYard(who);
  const was = level(f.xp); f.xp += xp; f.points += xp; f.harvested += many;
  let planted = 0, spots = 0;
  if (crop != NOTHING && level(f.xp) < CROP[crop * 3]) fail("you need a higher farming level for that");
  for (let i = 0; i < 128; i++) if (x[2 + (i >> 3)] >> u8(i & 7) & 1) {
    spots++; if (crop == NOTHING) fail("choose what to plant"); if (i >= PLOTS * FIELDS || !mine(i / PLOTS)) fail("that field isn't yours right now");
    if (plot(i)) continue;                                         // still growing after all. It's left alone, and costs nothing
    setPlot(i, (crop + 1) << 24 | water(i)); planted++;
  }
  if (crop != NOTHING && !spots) fail("choose where to plant");
  if (crop != NOTHING && !planted) fail("something is growing there already");
  if (!many && crop == NOTHING) fail("nothing is ripe yet");
  let cost: i64 = 0;
  if (crop != NOTHING) { const own = min(has(SEED_AT + crop), planted), each = price.now(price.SEEDS + crop); add(SEED_AT + crop, -own); cost = each * (planted - own); if (amount() > each * spots) fail("that's not the price"); }
  change(cost); fill(HARVEST, price.percent(cost, price.DAY)); fill(GROWERS, price.percent(cost, price.SEASON));
  for (let i = 0; i < CROPS; i++) add(i, got[i]);
  keepStore(who);
  if (many) {
    if (xp) tickets(who, f, xp); const y = yard(who); if (!y.known) { y.known = 1; grew(0, f.harvested - many); } for (let i = 0; i < CROPS; i++) grew(i, got[i]); keepYard(who);
    const o = new StaticArray<u8>(33 + CROPS); o[0] = 1; put(o, 1, who); put(o, 33, got); bake(o);
    say(10); sWho(who); sBytes(got); s32(xp); s8(level(f.xp) > was ? level(f.xp) : 0);
  }
  keepFarmer(who);
}
const GROWN = name(71);                                            // "G": the season's best farmers
/** Decided when the app wakes next. */
function bake(o: StaticArray<u8>): void { const s = sky(); keep(number(111, s.from + s.oven), o); s.oven++; }
/** Points count three times: for today's draw, for the season, and as experience (which whoever calls this has added already). */
function tickets(who: StaticArray<u8>, f: Farmer, xp: i32): void { const d = day(), s = sky(); if (f.scoreDay != d.no) { f.scoreDay = d.no; f.score = 0; f.scoreAt = s.people++; } f.score += xp; lots(121, f.scoreAt, who, f.score, xp); climb(GROWN, who, f.points); }
/** By rarity: rare, epic, legendary, and the ones nobody talks about, which ripen anything. */
const RICH: StaticArray<i32> = [12, 24, 60, 1000];
export function compost(x: StaticArray<u8>): void {
  free(); const who = caller(), field = byte(x, 1), crop = byte(x, 2), no = int(x, 3), f = farmer(who); sky();
  if (field >= FIELDS || !mine(field)) fail("that field isn't yours right now");
  if (no ? crop != NOTHING : crop >= CROPS) fail("choose a rare fish or a golden crop");
  let what = GOLD + crop, n = 24;                                   // water for each plot, like the heap gives: src/village.js has the same numbers
  if (no) { const one = take(who, no), k = i32(one[4]); if (i64At(one, 45)) fail("that one is far too special for that"); what = 100 + k; n = RICH[max(2, fish(k, 1)) - 2]; farmer(who); }
  else { store(who); if (has(GOLDEN_AT + crop) < 1) fail("you don't have that one"); add(GOLDEN_AT + crop, -1); keepStore(who); }
  yard(who); if (!pour(field * PLOTS, (field + 1) * PLOTS, n, true)) fail("nothing is growing there"); keepYard(who); keepFarmer(who); say(11); sWho(who); s8(field); s8(what);
}
export function rent(x: StaticArray<u8>): void {
  const who = caller(), field = byte(x, 1), f = farmer(who); if (field < 1 || field >= FIELDS) fail("there is no such field");
  // Whoever has it already may keep it, from before each field had a level of its own.
  if (level(f.xp) < LEVELS[field - 1] && !mine(field)) fail("that field takes a higher farming level"); if (field > 1 && !mine(field - 1)) fail("rent the one before it first");
  costs(price.now(price.RENTS + field - 1)); if (until(field - 1) >= height() + WEEK) fail("it's rented for more than a week already");
  put32(page, 32 + (field - 1) * 4, max(until(field - 1), height() - 1) + WEEK); keepFarmer(who);
}
/** Which pup, a fish by kind or a trophy by number, and three crops. */
export function cook(x: StaticArray<u8>): void {
  free(); if (x.length != 13) fail("a meal takes three crops"); const who = caller(), no = int(x, 6); let kind = i32(x[5]);
  canEat(int(x, 1), who, true); store(who); if (no && kind != NOTHING) fail("one fish is enough");
  for (let i = 10; i < 13; i++) { const c = i32(x[i]), gold = c >= GOLD, k = gold ? c - GOLD : c; if (k >= CROPS) fail("a meal takes three crops"); const j = gold ? GOLDEN_AT + k : k; if (has(j) < 1) fail("you're out of one of those"); add(j, -1); }
  if (kind != NOTHING) { if (!pantry(kind)) fail("that isn't a fish for the pan"); if (has(KIND_AT + kind) < 1) fail("you're out of that fish"); add(KIND_AT + kind, -1); }
  keepStore(who);
  if (no) { const one = take(who, no); if (i64At(one, 45)) fail("that one is far too special for that"); kind = i32(one[4]); }
  eating(who); const o = new StaticArray<u8>(41); o[0] = 2; put(o, 1, who); put32(o, 33, int(x, 1)); o[37] = u8(kind); put(o, 38, part(x, 10, 3)); bake(o);
}

// ---------------------------------------------------------------- every block
/** Rain, and what came of what people did since the app last woke. */
export function dawn(): void {
  // It pours when miners put in more SOL than in the ten rounds before, on average.
  const s = sky(), tile = square(), total = sol(), sure = lode(); if (!i64At(up!, SOLS)) put64(up!, SOLS, s.sol);
  for (let i = MA; i > 0; i--) put64(up!, SOLS + i * 8, i64At(up!, SOLS + i * 8 - 8)); put64(up!, SOLS, total);
  let all: i64 = 0, n_: i64 = 0; for (let i = 1; i <= MA; i++) { const x = i64At(up!, SOLS + i * 8); if (x) { all += x; n_++; } }
  const hard = total * n_ > all;
  for (let i = 0; i < PLOTS; i++) if (i == tile || sure) put32(up!, SKY_SIZE + i * 4, water(i) + (hard ? 2 : 1));
  s.sol = total; s.tile = tile; s.hard = i32(hard); s.lode = i32(sure);
  if (!town().seed) newDay(); nextGoal();
  let n = 0;
  for (; n < s.oven && more(3000000); n++) {
    const key = number(111, s.from + n), o = read(key, 41), who = part(o, 1, 32); drop(key);
    if (o[0] == 1) {
      let found = 0; const f = farmer(who); store(who); yard(who); const extra = new StaticArray<i32>(CROPS); for (let c = 0; c < CROPS; c++) if (o[33 + c]) extra[c] = stars(c);
      const odds = good() == DESERT ? GOLDEN / 2 : GOLDEN;
      for (let c = 0; c < CROPS; c++) for (let k = 0; k < i32(o[33 + c]); k++) if (luck(who, 1 << 30 | n << 16 | c << 8 | k, odds) == 0 || (extra[c] && luck(who, 1 << 27 | n << 16 | c << 8 | k, odds * 10 / extra[c]) == 0)) { add(GOLDEN_AT + c, 1); f.golden |= 1 << c; found++; say(12); sWho(who); s8(c); }
      if (found) { keepStore(who); keepFarmer(who); }
      continue;
    }
    const f = farmer(who), kind = i32(o[37]), chance = max(2, 33 - (level(f.cook / 2) - 1) * 2 / 3), burnt = !sure && luck(who, 1 << 29 | n, 100) < chance;
    let full = kind == NOTHING ? 0 : FISH_FILLS[fish(kind, 1)], wanted = false;
    for (let i = 38; i < 41; i++) { const c = i32(o[i]); full += c >= GOLD ? GOLD_FILLS : CROP_FILLS[c]; if ((kind == s.dish && c % GOLD == s.crop) || (kind == s.dish2 && c % GOLD == s.crop2)) wanted = true; }
    full = min(100, full); const fills = burnt ? max(1, full / 2) : full, there = petNo() == i32At(o, 33);
    if (there) ate(who, fills);
    f.cook += fills * 100; f.meals++; keepFarmer(who);
    let rolled = 0, bless = 0; if (there && wanted && !burnt && canBless(who)) { rolled = 1; if (sure || luck(who, 1 << 28 | n, 5) == 0) bless = 1 + blessed(who); }
    say(13); sWho(who); s8(fills); s8(i32(burnt) | i32(wanted) << 1 | i32(there) << 2 | rolled << 3); s8(bless); s8(kind); sBytes(part(o, 38, 3));
  }
  s.from += n; s.oven -= n; if (!s.oven) s.from = 0;
}
export function farmDayOver(season: bool): void {
  const s = sky(), n = lotsIn(121, s.people);
  if (n && pot(HARVEST) > 0) { const w = holder(121, luck(NOBODY, 34, n)), who = part(w, 0, 32); say(14); sWho(who); s64(payFrom(HARVEST, who, pot(HARVEST))); s64(i64At(w, 32)); s64(n); }
  s.people = 0; crave(); newDay();
  if (season) { const l = best(GROWN), all = pot(GROWERS); for (let i = 0; i < min(i32At(l, 0), PODIUM.length); i++) { const who = part(l, 4 + i * 40, 32); say(15); sWho(who); s64(payFrom(GROWERS, who, all * PODIUM[i] / 100)); s8(i + 1); s64(i64At(l, 36 + i * 40)); s32(day().season); } clearBest(GROWN); }
}
export const farmersToday = (): i32 => sky().people;

// ---------------------------------------------------------------- the yard: everything about a farm that came later. How many of each crop somebody ever grew comes first
@unmanaged class Yard { n0: i32; n1: i32; n2: i32; n3: i32; n4: i32; n5: i32; n6: i32; n7: i32; known: i32; things: i32; orderDay: i32; orders: i32; helpDay: i32; helpedDay: i32; helped: i32; gave: i32; gaveWeek: i32; owed: i32; }
// After that, one byte for each plot: how much of the water of what's growing there was compost. (`owed` is from 0.17.2's games, where it was taken off later harvests. It's forgotten now.)
const YARD = 72, FULL_YARD = YARD + PLOTS * FIELDS;
let plot_: StaticArray<u8> = new StaticArray<u8>(FULL_YARD);
function yard(who: StaticArray<u8>): Yard { plot_ = read(name(40, who), FULL_YARD); const y = changetype<Yard>(changetype<usize>(plot_)); y.owed = 0; return y; }
function keepYard(who: StaticArray<u8>): void { let n = FULL_YARD; while (n > YARD && plot_[n - 1] == 0) n--; keep(name(40, who), part(plot_, 0, n)); }
const grew = (c: i32, n: i32): void => { put32(plot_, c * 4, i32At(plot_, c * 4) + n); };
/** For the first star of each crop. The second takes four times as many, and the third twenty times. */
const STARS: StaticArray<i32> = [400, 250, 150, 120, 80, 50, 40, 25];
const stars = (c: i32): i32 => { const n = i32At(plot_, c * 4), one = STARS[c]; return n >= one * 20 ? 3 : n >= one * 4 ? 2 : n >= one ? 1 : 0; };

/** What a plain crop or a small fish is worth in the heap, in an order and to the town: the water it took. */
function worth(code: i32): i32 { if (code < CROPS) return CROP[code * 3 + 1]; if (code < KIND_AT || !pantry(code - KIND_AT)) fail("only plain crops and small fish"); return fish(code - KIND_AT, 1) ? 20 : 10; }
/** Takes a list of things, each a code (a crop, or 24 and up for a fish) and how many, out of the store that's open. Returns what they're worth. */
function handIn(x: StaticArray<u8>, at: i32, twice: i32): i32 {
  let all = 0; if (x.length <= at || (x.length - at) % 3) fail("say what, and how many");
  for (; at < x.length; at += 3) { const c = i32(x[at]), n = i32(x[at + 1]) | i32(x[at + 2]) << 8, w = worth(c); if (!n || has(c) < n) fail("you don't have that many"); add(c, -n); all += n * (c == twice ? 2 * w : w); if (all > 1000000) fail("that's too much at once"); }
  return all;
}
/** Everything that's still growing between two plots gets this much water. Compost is remembered, in the yard that's open: only a tenth of it is experience. */
function pour(from: i32, to: i32, n: i32, compost: bool = false): bool { let any = false; for (let i = from; i < to; i++) { const p = plot(i); if (p && !ripe(i)) { const c = CROP[cropOf(p) * 3 + 1], lacks = c - (water(i) - (p & 0xffffff)); const w = min(n, lacks); setPlot(i, p - w); if (compost) plot_[YARD + i] = u8(i32(plot_[YARD + i]) + w); any = true; } } return any; }
/** The heap: half of the water that went into what somebody throws on it comes back, spread over the 25 plots of a field. */
export function heap(x: StaticArray<u8>): void {
  free(); const who = caller(), field = byte(x, 1); farmer(who); sky(); if (field >= FIELDS || !mine(field)) fail("that field isn't yours right now");
  store(who); const n = handIn(x, 2, -1) / 50; if (!n) fail("that's too little to do anything"); yard(who); if (!pour(field * PLOTS, (field + 1) * PLOTS, n, true)) fail("nothing is growing there"); keepYard(who); keepStore(who); keepFarmer(who);
}

// ---------------------------------------------------------------- what everybody shares: today's number that the orders come from, and what the town wants this week
@unmanaged class Town { seed: i32; week: i32; crop: i32; goal: i32; given: i32; stage: i32; givers: i32; lastGoal: i32; lastGiven: i32; reached: i32; days: i32; took: i32; since: i32; began: i32; done: i32; }
const TOWN = name(41), RAINS: StaticArray<i32> = [8, 16, 32], TOWN_SIZE = 60, FIRST_GOAL = 50000, LOWEST_GOAL = 4000;
let hall: StaticArray<u8> | null = null;
function town(): Town { if (!hall) hall = read(TOWN, TOWN_SIZE); return changetype<Town>(changetype<usize>(hall!)); }
const now = (): i32 => i32(time() / 60), ONE_DAY = 1440;            // in minutes
/** A goal has no deadline. How big the next one is depends on how long this one took: if everybody gives as much as they did, it takes a week. It never more than doubles or halves. */
function newDay(): void {
  const t = town(); t.days++; t.seed = 1 + i32(luck(NOBODY, 35, 2000000000));
  if (!t.since) { t.since = 1; begins(FIRST_GOAL); }
  // Too much for whoever is still around: after two weeks a tenth less every day, until it's done.
  else if (!t.done && now() - t.began > 14 * ONE_DAY) { t.goal = max(LOWEST_GOAL, t.goal / 10 * 9 / 100 * 100); marks(); }
  keep(TOWN, hall!);
}
function begins(goal: i32): void { const t = town(); t.goal = goal; t.week++; t.crop = i32(luck(NOBODY, 36, 4)); t.given = t.stage = t.givers = t.done = 0; t.began = now(); }
/** A day after a goal is reached the town wants something new. */
function nextGoal(): void {
  const t = town(); if (!t.done || now() - t.done < ONE_DAY) return; const goal = i64(t.goal);
  t.lastGoal = t.goal; t.lastGiven = t.given; begins(i32(min(max(min(goal * 7 * ONE_DAY / max(t.took, 1), goal * 2), goal / 2), 1000000000)) / 100 * 100); t.goal = max(t.goal, LOWEST_GOAL); keep(TOWN, hall!);
}
/** At a quarter, at half and at all of it, it rains on everybody. */
function marks(): void {
  const t = town(); while (t.stage < 3 && t.given >= (t.stage == 0 ? t.goal / 4 : t.stage == 1 ? t.goal / 2 : t.goal)) {
    for (let i = 0; i < PLOTS; i++) put32(up!, SKY_SIZE + i * 4, water(i) + (t.since ? RAINS[t.stage] : RAINS[t.stage] / 2)); if (++t.stage == 3 && t.since) { t.done = now(); t.took = max(1, t.done - t.began); t.reached++; }
  }
}
/** The same number everywhere, out of today's and which one it is. */
function mix(a: i32, b: i32): i32 { let h = a ^ (b + 1) * 0x5E3779B1; h = (h ^ (h >>> 15)) * 0x05EBCA6B; h = (h ^ (h >>> 13)) * 0x42B2AE35; return (h ^ (h >>> 16)) & 0x7fffffff; }
const few = (points: i32, each: i32): i32 => { const n = max(1, points / each); return n > 9 ? n / 5 * 5 : n; };
/** Today's three orders, by how many kinds of crops somebody can grow: first a lot of something simple, then fish, then both. They pay half of their worth in points, and half in seeds. */
export function order(x: StaticArray<u8>): void {
  free(); const who = caller(), no = byte(x, 1), f = farmer(who), y = yard(who), t = town(), d = day(); if (no > 2 || !t.seed) fail("there is no such order"); store(who);
  let top = 0; while (top < CROPS - 1 && CROP[(top + 1) * 3] <= level(f.xp)) top++;
  if (y.orderDay != d.no) { y.orderDay = d.no; y.orders = 0; } if (y.orders >> no & 1) fail("you filled that one today"); y.orders |= 1 << no;
  const budget = 100 + 80 * top; let all = 0;
  if (no != 1) { const c = mix(t.seed, no) % (no ? top + 1 : max(1, top)), n = few(no ? budget / 2 : budget, CROP[c * 3 + 1]); if (has(c) < n) fail("you don't have all of it yet"); add(c, -n); all += n * CROP[c * 3 + 1]; }
  if (no) { const kinds = no == 1 ? EASY : ANY, k = kinds[mix(t.seed, 10 + no) % kinds.length], n = no == 1 ? 3 + mix(t.seed, 20) % 4 : 1 + mix(t.seed, 21) % 2; if (has(KIND_AT + k) < n) fail("you don't have all of it yet"); add(KIND_AT + k, -n); all += n * worth(KIND_AT + k); }
  const half = all / 2; let s = top; while (s > 0 && CROP[s * 3 + 1] > half) s--; add(SEED_AT + s, half / CROP[s * 3 + 1]);
  f.xp += half; f.points += half; tickets(who, f, half); keepYard(who); keepStore(who); keepFarmer(who);
}
/** Once a day, water for somebody else's fields and as much at home. It's for as many of their fields as somebody has growing themselves,
    so a second wallet without a farm of its own is no help. A farm can be helped three times a day. */
export function help(x: StaticArray<u8>): void {
  free(); if (x.length != 33) fail("whose farm?"); const who = caller(), them = part(x, 1, 32), d = day().no; sky(); if (same(who, them)) fail("that's your own farm");
  farmer(who); let mine_ = 0; for (let i = 0; i < FIELDS; i++) if (pour(i * PLOTS, (i + 1) * PLOTS, 0)) mine_++; if (!mine_) fail("grow something yourself first");
  farmer(them); let n = 0; for (let i = 0; i < FIELDS && n < mine_; i++) if (pour(i * PLOTS, (i + 1) * PLOTS, 2)) n++; if (!n) fail("nothing is growing there"); keepFarmer(them);
  const y = yard(them); if (y.helpedDay != d) { y.helpedDay = d; y.helped = 0; } if (y.helped >= 3) fail("that farm has had enough help today"); y.helped++; keepYard(them);
  const m = yard(who); if (m.helpDay == d) fail("you helped somebody today already"); m.helpDay = d; keepYard(who); farmer(who); if (pour(0, PLOTS * FIELDS, 2)) keepFarmer(who);
}
/** Things to put up around the farm. They're only pretty, and what they cost is destroyed. */
const THINGS = 8;
export function putUp(x: StaticArray<u8>): void { const who = caller(), i = byte(x, 1); if (i >= THINGS) fail("there is no such thing"); costs(price.now(price.THINGS + i)); const y = yard(who); if (y.things >> i & 1) fail("you have one already"); y.things |= 1 << i; keepYard(who); }
/** For the town's goal, and half of it is experience, also of what goes over the goal. What it wants most counts twice. */
export function give(x: StaticArray<u8>): void {
  free(); const who = caller(), t = town(), f = farmer(who); if (!t.goal) fail("the town needs nothing yet"); if (t.done) fail("the town has all it needs until tomorrow"); sky(); store(who); const n = handIn(x, 1, t.crop), y = yard(who); if (n < 2) fail("that's too little to do anything");
  if (y.gaveWeek != t.week) { y.gaveWeek = t.week; y.gave = 0; t.givers++; } y.gave += n; t.given += n;
  marks();
  const half = n / 2; f.xp += half; f.points += half; if (half) tickets(who, f, half); keep(TOWN, hall!); keepYard(who); keepStore(who); keepFarmer(who);
}
