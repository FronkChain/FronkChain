// The Ranch. Fronklings hatch out of eggs, eat fish and crops, train, race and fight, and after thirty days they go, and may leave an egg.
// src/ranch.js has the same rules in plain form, and test/ranch.test.js holds the two next to each other.
import * as price from "./prices";
import { caller, drop, fail, FRONK, height, i32At, i64At, keep, lode, more, name, named, number, part, put, put32, put64, read, square, time } from "../builders/lib/fronk";
import { costs, fill, free, payFrom, pot } from "./bank";
import { add, farming, GOLDEN_AT, has, keepStore, KIND_AT, pantry, SEED_AT, store as openStore } from "./farm";
import { day, fish, lastDay, PODIUM, take } from "./fishing";
import { luck } from "./luck";
import { best, byte, clearBest, climb, int, keepPerson, MOST, person, same, sameAt } from "./people";
import { s32, s64, s8, say, sWho } from "./say";
import { CROP } from "./tables";
import { addCharm, CHARM_ADDS, good, MINE, MOON, PLACES as SPOTS, rested } from "./trip";

const DAY = 1108, LIFE = 30, GROWN = 10, YOUNG = 3, NONE = 255;
const TALENT: StaticArray<i32> = [2, 3, 1, 2, 2, 2, 3, 1, 0, 3, 2, 1, 2, 0, 4, 1, 1, 2, 2, 3, 0, 1, 1, 3, 1, 1, 0, 4, 3, 1, 3, 1, 1, 1, 1, 3, 1, 1, 0, 4, 3, 1, 0, 3, 0, 2, 4, 1, 3, 1, 1, 3, 1, 1], GIFT: StaticArray<i32> = [3, 1, 5, 4, 0];
const TRAITS = 13, HELPS: StaticArray<i32> = [1, 0, 1, 3, 1, 5, 0, 4, 5, 3, 3, 4, 2];
/** What each food brings out, a bit for each trait, and what it adds to the six numbers. */
const BRINGS: StaticArray<i32> = [64, 128, 256, 512, 1024, 2048, 4096, 4961, 1, 2, 4, 24, 32];
// what a fish adds besides: for its water, and something of its own (src/ranch.js has both next to the names)
const WATER: StaticArray<i32> = [1, 0, 1, 3, 5], TWISTS: StaticArray<i32> = [3, 4, 3, 2, 1, 2, 3, 4, 0, 2, 3, 4, 0, 5, 0, 4, 0, 1, 3, 2, -1, 0, 5, 3, 5, 3, 5, 1, 4, 1, 4, -1, -1, -1, -1, 4, 4, 4, 5, 2, 2];
const ADDS: StaticArray<i32> = [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 4, 0, 0, 0, 1, 0, 0, 3, 1, 0, 0, 3, 0, 0, 0, 0, 0, 4, 0, 0, -1, 0, 0, 0, 5, 0, 0, 0, 5, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 3, 0, 0, 1, 0, 4, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, -1, 1, 0, 4, 0, 0, 0, 0, 0, 0, 0, 4];
const MEAL = 280, MEALS_FULL = 900, PET_WAIT = 185, LIGHT = 180, HARD = 320, BOND = 500;
const GROWTH: StaticArray<i32> = [55, 73, 94, 117, 142, 170], OPPOSITE: StaticArray<i32> = [4, 2, 1, 5, 0, 3], STEPS: StaticArray<i32> = [1, 2, 3, 4, 6, 7, 8, 9, 11, 12];
const WAS: i64 = FRONK * 3 / 10; // what one entry put into the prizes before that could change
const EVERY = 140, HERD = 3, NEST = 10, HEAT = 6, LEAST = 4, FIELD = 60, LEGS = 5, TURNS = 6, KEEP = 56, RACE_TIRES = 150, FIGHT_TIRES = 200;
const PLACES: StaticArray<i32> = [10, 6, 3, 1, 0, 0], FIGHT_POINTS: StaticArray<i32> = [2, 8], NEEDS: StaticArray<i32> = [0, 1, 3, 2];
const PRIZE = 5, CUP = 6;                                           // pots: what this race and these fights pay out, and the season's cup

// ---------------------------------------------------------------- a fronkling. Its owner (32) and its name (20) come after the numbers
@unmanaged class Z {
  id: i32; body: i32; kind: i32; gen: i32; parent: i32; seed: i32; like: i32; hate: i32; shiny: i32;
  g0: i32; g1: i32; g2: i32; g3: i32; g4: i32; g5: i32; s0: i32; s1: i32; s2: i32; s3: i32; s4: i32; s5: i32;
  t0: i32; t1: i32; t2: i32; t3: i32; t4: i32; t5: i32; t6: i32; t7: i32; t8: i32; t9: i32; t10: i32; t11: i32; t12: i32;
  energy: i32; mood: i32; full: i32; bond: i32; strain: i32; temper: i32; grew: i32; hard: i32; light: i32; played: i32;
  races: i32; wins: i32; fights: i32; victories: i32; points: i32; fades: i32; born: i32; seen: i32; pet: i32; gone: i32; letters: i32; egg: i32;
  sick: i32; sickAt: i32; tried: i32; nap: i32; warm: i32; hungry: i32; sad: i32;
}
const OWNER = 63 * 4, CALLED = OWNER + 32, LITTLE = CALLED + 20, CHARM = LITTLE + 4, PLAN = CHARM + 4, SIZE = PLAN + 4; // LITTLE: a bit for each day it had a little race on, and four higher up if it won that. Above those, 12 bits for each season's cup: the place, and which season. PLAN: 1 more than the last one it fought with
const z = (p: StaticArray<u8>): Z => changetype<Z>(changetype<usize>(p));
const grade = (p: StaticArray<u8>, i: i32): i32 => i32At(p, 36 + i * 4), stat = (p: StaticArray<u8>, i: i32): i32 => i32At(p, 60 + i * 4), trait = (p: StaticArray<u8>, i: i32): i32 => i32At(p, 84 + i * 4);
const setGrade = (p: StaticArray<u8>, i: i32, v: i32): void => put32(p, 36 + i * 4, v), setStat = (p: StaticArray<u8>, i: i32, v: i32): void => put32(p, 60 + i * 4, v), setTrait = (p: StaticArray<u8>, i: i32, v: i32): void => put32(p, 84 + i * 4, v);
const at = (id: i32): StaticArray<u8> => number(90, id), clamp = (n: i32, a: i32, b: i32): i32 => max(a, min(b, n)), levelOf = (n: i32): i32 => (n >= 15 ? 3 : n >= 8 ? 2 : n >= 3 ? 1 : 0);
/** The chain is the clock: everything here goes by blocks. */
const now = height, ends = (p: StaticArray<u8>): i32 => z(p).born + LIFE * DAY - z(p).strain * (DAY / 2);
const load_ = (id: i32): StaticArray<u8> => read(at(id), SIZE);
function save(p: StaticArray<u8>): void { keep(at(z(p).id), p); }
/** The luck of one fronkling. Wild ones have numbers below zero. */
let whose: StaticArray<u8> = new StaticArray<u8>(32);
function about(id: i32): void { whose = new StaticArray<u8>(32); put32(whose, 0, id); }
const roll = (what: i32, n: i32): i32 => i32(luck(whose, 5000 + what, n));

/** What a rate per day comes to between two ages in blocks. Nothing gets lost, however often somebody looks. */
const went = (from: i32, to: i32, rate: i32): i32 => to * rate / DAY - from * rate / DAY;
/** What time did to it since somebody last looked after it. */
function pass(p: StaticArray<u8>, t: i32): void {
  const a = z(p), from = a.seen - a.born, to = max(from, t - a.born), dt = to - from, empty = max(0, dt - a.full * DAY / 1000), e = to - empty;
  a.energy = min(1000, a.energy + went(from, to, a.nap ? 1500 : 1000) + rested(a.seen, t) * (a.nap ? 1500 : 1000) / DAY); a.full = max(0, a.full - went(from, to, 1000));
  const mood = a.mood - went(from, to, 220) - went(e, to, 300); a.mood = max(0, mood); a.bond = max(0, a.bond - went(e, to, 40)); a.seen = t;
  // A whole day without anything in its belly, or three days of being miserable, and it falls ill. Never out of bad luck alone.
  a.hungry = empty ? a.hungry + empty : 0; a.sad = mood < SAD ? a.sad + min(dt, (SAD - mood) * DAY / (empty ? 520 : 220)) : 0;
  if (a.sick) { a.hungry = a.sad = 0; if (t >= a.sickAt + ILL * DAY) { well(p, 2); a.strain++; } }
  else if (a.hungry >= DAY) fallIll(p, 2, t); else if (a.sad >= 3 * DAY) fallIll(p, 4, t);
  const fades = (t - a.born) / (2 * DAY), n = fades - a.fades; if (n > 0) { for (let i = 0; i < TRAITS; i++) setTrait(p, i, max(0, trait(p, i) - n)); a.fades = fades; }
  if (!a.temper && (t - a.born) / DAY >= GROWN) {
    const all = a.hard + a.light + a.played; a.temper = !all ? 3 : a.hard * 100 >= all * 45 ? 1 : a.played * 100 >= all * 40 ? 2 : 3;
    let b = 0; for (let i = 1; i < 6; i++) if (stat(p, i) > stat(p, b)) b = i; setGrade(p, b, min(5, grade(p, b) + 1)); a.grew = b; say(68); sWho(part(p, OWNER, 32)); s32(a.id); s8(a.temper); s8(b);
  }
}
// A cold and a sprain come from working while worn out, a tummy ache from starving, the blues from being sad for days. Medicine is a fish from the right water and three crops: two are known, and the third depends on its element
const SAD = 100, ILL = 2, WARMS = 250, CURES: StaticArray<i32> = [0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 1, 2, 3, 0];
function fallIll(p: StaticArray<u8>, what: i32, t: i32): void { const a = z(p); a.sick = what; a.sickAt = t; a.tried = a.hungry = a.sad = 0; say(69); sWho(part(p, OWNER, 32)); s32(a.id); s8(what); }
/** `how`: 0 if the medicine was the wrong one, 1 if it helped, 2 if time did it. */
function well(p: StaticArray<u8>, how: i32): void { const a = z(p); say(70); sWho(part(p, OWNER, 32)); s32(a.id); s8(a.sick); s8(how); if (how) a.sick = 0; }
function yours(id: i32): StaticArray<u8> {
  const p = load_(id); if (id < 1 || z(p).id != id || z(p).gone || !same(part(p, OWNER, 32), caller())) fail("that isn't your fronkling"); return p;
}
function living(id: i32): StaticArray<u8> { const p = yours(id); if (now() >= ends(p)) fail("its days are over. Say goodbye to it"); pass(p, now()); return p; }

// ---------------------------------------------------------------- what somebody has: the season and their points, three fronklings, and eggs (a number, and which one left it)
let nest: StaticArray<u8> = new StaticArray<u8>(24);
export function openNest(who: StaticArray<u8>): void { nest = read(name(78, who), 24 + 8 * 40); const s = season_(); if (i32At(nest, 0) != s) { put32(nest, 0, s); put32(nest, 4, 0); } }
export const eggs = (): i32 => i32At(nest, 20);
export function keepNest(who: StaticArray<u8>): void { keep(name(78, who), part(nest, 0, 24 + 8 * eggs())); }
export function addEgg(no: i32, parent: i32): void { const n = eggs(); if (n >= 40) fail("the nest is full"); put32(nest, 24 + n * 8, no); put32(nest, 28 + n * 8, parent); put32(nest, 20, n + 1); }
/** Takes an egg out, and says which fronkling left it: 0 if it's a wild one. */
export function takeEgg(no: i32): i32 {
  const n = eggs(); for (let i = 0; i < n; i++) if (i32At(nest, 24 + i * 8) == no) { const parent = i32At(nest, 28 + i * 8); for (let j = i; j < n - 1; j++) { put32(nest, 24 + j * 8, i32At(nest, 32 + j * 8)); put32(nest, 28 + j * 8, i32At(nest, 36 + j * 8)); } put32(nest, 20, n - 1); return parent; }
  fail("you don't have that egg"); return 0;
}
const NEST_ROOM = NEST;
export const nestFull = (): bool => eggs() >= NEST_ROOM;

// ---------------------------------------------------------------- the ranch's own book
@unmanaged class Ranch { born: i32; eggs: i32; from: i32; queue: i32; race: i32; raceAt: i32; runners: i32; heat: i32; course: i32; bout: i32; boutAt: i32; fighters: i32; pair: i32; none: i32; ahead: i32; pad: i32; raceIn: i64; fightIn: i64; }
const BOOK = name(82), BOOK_SIZE = 80; let book: StaticArray<u8> | null = null;
function ranch(): Ranch { if (!book) book = read(BOOK, BOOK_SIZE); return changetype<Ranch>(changetype<usize>(book!)); }
/** What the runners of the coming race paid into its prizes, all together, or the fighters into theirs. Entries can cost more or less by the time the last one comes. */
const paidIn = (n: i32, sum: i64): i64 => (sum ? sum : WAS * n);
/** The season that points count for: two hours before one ends its ranking is closed, and they count for the next. */
function season_(): i32 { return day().season + ranch().ahead; }
export function saveRanch(): void { if (book) keep(BOOK, book!); }
export const newEgg = (): i32 => ++ranch().eggs;
function later(o: StaticArray<u8>): void { const r = ranch(); keep(number(81, r.from + r.queue), o); r.queue++; }

// ---------------------------------------------------------------- what people do
export function buyEgg(x: StaticArray<u8>): void { costs(price.now(price.EGG)); const who = caller(); openNest(who); if (nestFull()) fail("the nest is full"); addEgg(newEgg(), 0); keepNest(who); }
/** A wild egg nobody has a pen for goes back to where it came from, and what's in the nest there is a few seeds of the best crop they can grow. */
export function setFree(x: StaticArray<u8>): void { free(); const who = caller(); openNest(who); if (takeEgg(int(x, 1))) fail("that one was left to you by a fronkling"); keepNest(who); const lv = farming(who); let can = 0; while (can < 8 && CROP[can * 3] <= lv) can++; openStore(who); add(SEED_AT + can - 1, 5); keepStore(who); }
/** Its number is known right away. What comes out isn't, until ORE's next round is over. */
export function hatch(x: StaticArray<u8>): void {
  const who = caller(), r = ranch(); openNest(who); const parent = takeEgg(int(x, 1)); if (parent) costs(price.now(price.HATCH)); else free();
  let i = 0; while (i < HERD && i32At(nest, 8 + i * 4)) i++; if (i == HERD) fail("three fronklings are all you can look after"); r.born++; put32(nest, 8 + i * 4, r.born); keepNest(who);
  const o = new StaticArray<u8>(41); o[0] = 1; put(o, 1, who); put32(o, 33, r.born); put32(o, 37, parent); later(o);
}
/** Crops 0 to 7, golden ones 10 to 17, small fish 20 and up, or one out of the tank by its number. */
export function feed(x: StaticArray<u8>): void {
  free(); const who = caller(), p = living(int(x, 1)), a = z(p), what = byte(x, 5), no = int(x, 6); if (a.full >= MEALS_FULL) fail("it's full"); if (a.nap) fail("it's asleep");
  let food = 7, times = 1, kind = -1;
  if (no) {
    if (what != NONE) fail("one thing at a time"); const one = take(who, no), k = i32(one[4]), spot = fish(k, 0); kind = k; food = spot < 0 ? 7 : 8 + spot; times = 4;
    if (i64At(one, 45) && !a.shiny) { a.shiny = 1; say(67); sWho(who); s32(a.id); }
  } else {
    openStore(who); let j = 0;
    if (what < 8) { j = what; food = what; } else if (what >= 10 && what < 18) { j = GOLDEN_AT + what - 10; food = what - 10; times = 4; } else if (what >= 20 && pantry(what - 20)) { j = KIND_AT + what - 20; kind = what - 20; food = 8 + fish(kind, 0); } else fail("it can't eat that");
    if (has(j) < 1) fail("you're out of that"); add(j, -1); keepStore(who);
  }
  for (let i = 0; i < TRAITS; i++) if (BRINGS[food] >> i & 1) setTrait(p, i, min(25, trait(p, i) + (food == 7 ? (times > 1 ? 2 : 1) : times)));
  for (let i = 0; i < 6; i++) { const s = stat(p, i), n = food > 7 ? i32(WATER[food - 8] == i) * 3 + i32(TWISTS[kind] == i) : ADDS[food * 6 + i]; setStat(p, i, clamp(s + n * (times > 1 ? 2 : 1) * (s < 600 ? 1 : 0) - (n < 0 && s >= 600 ? -n : 0), 1, 999)); }
  a.full = min(1000, a.full + MEAL); a.mood = clamp(a.mood + (food == a.like ? 150 : food == a.hate ? -120 : 40), 0, 1000); a.bond = min(1000, a.bond + (food == a.like ? 8 : 4)); a.hungry = 0; save(p);
}
/** Into bed, or out of it. Asleep it recovers faster, and that's all it does. */
export function bed(x: StaticArray<u8>): void { free(); const p = living(int(x, 1)), a = z(p), on = byte(x, 5); if (i32(!!a.nap) == on) fail(on ? "it's asleep already" : "it's awake already"); a.nap = on ? now() : 0; save(p); }
function uses(kind: i32): i32 { if (!pantry(kind)) fail("that isn't a fish for the pan"); if (has(KIND_AT + kind) < 1) fail("you're out of that fish"); add(KIND_AT + kind, -1); return fish(kind, 0); }
function takes(crop: i32): void { const j = crop >= 10 ? GOLDEN_AT + crop - 10 : crop; if (crop % 10 >= 8 || crop >= 18) fail("that isn't a crop"); if (has(j) < 1) fail("you're out of one of those"); add(j, -1); }
/** A fish and three crops out of the kitchen, once a day: it gets some of its energy back right away. */
export function warmMeal(x: StaticArray<u8>): void {
  free(); if (x.length != 9) fail("a meal takes a fish and three crops"); const who = caller(), p = living(int(x, 1)), a = z(p); if (a.warm && now() - a.warm < DAY) fail("it had a warm meal already today"); if (a.nap) fail("it's asleep");
  openStore(who); uses(byte(x, 5)); for (let i = 6; i < 9; i++) takes(byte(x, i)); keepStore(who);
  a.energy = min(1000, a.energy + WARMS); a.full = min(1000, a.full + MEAL); a.mood = min(1000, a.mood + 60); a.bond = min(1000, a.bond + 4); a.warm = now(); a.hungry = 0; save(p);
}
/** The fish, and the third crop. The other two come out of the barn by themselves. */
export function medicine(x: StaticArray<u8>): void {
  free(); const who = caller(), p = living(int(x, 1)), a = z(p), crop = byte(x, 6); if (!a.sick) fail("it isn't ill"); if (crop > 3) fail("that isn't in any medicine"); if (a.tried >> crop & 1) fail("that one didn't help");
  openStore(who); if (uses(byte(x, 5)) != CURES[a.sick * 3 + 2]) fail("that fish comes from the wrong water"); takes(CURES[a.sick * 3]); takes(CURES[a.sick * 3 + 1]); takes(crop); keepStore(who);
  if (crop == (a.sick * 3 + a.kind) % 4) { well(p, 1); a.mood = min(1000, a.mood + 100); a.bond = min(1000, a.bond + 15); } else { well(p, 0); a.tried |= 1 << crop; } save(p);
}
export function playWith(x: StaticArray<u8>): void {
  free(); const p = living(int(x, 1)), a = z(p); if (a.nap) fail("it's asleep"); if (a.pet && now() - a.pet < PET_WAIT) fail("it has played enough for now");
  a.mood = min(1000, a.mood + 110); a.bond = min(1000, a.bond + 6); a.played++; a.pet = now(); save(p);
}
export function train(x: StaticArray<u8>): void {
  costs(price.now(price.DRILL)); const who = caller(), p = living(int(x, 1)), a = z(p), s = byte(x, 5), hard = byte(x, 6); if (s > 5 || hard > 1) fail("it can't train that"); if (a.nap) fail("it's asleep");
  const cost = hard ? HARD : LIGHT, tired = a.energy < cost, n = a.hard + a.light, slip = tired ? 45 : a.mood < 200 ? 25 : hard ? 8 : 3, from = (a.id * 7 + n * 11) % 25, by = STEPS[(a.id + n) % 10], many = 3 + a.mood / 250;
  let squares = 0; for (let i = 0; i < many; i++) squares |= 1 << ((from + i * by) % 25);
  const o = new StaticArray<u8>(56); o[0] = 2; o[55] = u8(i32(tired) | i32(a.sick != 0) << 1); put(o, 1, who); put32(o, 33, a.id); o[37] = u8(s); o[38] = u8(hard); put32(o, 39, a.mood); put32(o, 43, slip); put32(o, 47, squares); put32(o, 51, n); later(o);
  if (tired) a.strain++; a.energy = max(0, a.energy - cost); a.mood = max(0, a.mood - (hard ? 70 : 20)); if (hard) a.hard++; else a.light++; a.bond = min(1000, a.bond + 2); save(p);
}
export function call_(x: StaticArray<u8>): void {
  costs(price.now(price.NAMING)); const p = yours(int(x, 1)), a = z(p), text = part(x, 5, x.length - 5), owner = new StaticArray<u8>(32), w = text.length > 20 ? -1 : named(text, owner);
  if (w < 0) fail("it can't be called that"); if (w == 1 && !same(owner, caller())) fail("that is somebody's public name");
  a.letters = text.length; put(p, CALLED, new StaticArray<u8>(20)); put(p, CALLED, text); save(p);
}
/** Its last day is over, or somebody lets it go sooner. Only one that lived its whole life and was fond of them leaves an egg. */
export function goodbye(x: StaticArray<u8>): void {
  free(); const who = caller(), p = yours(int(x, 1)), a = z(p), over = now() >= ends(p); pass(p, over ? ends(p) : now()); a.gone = now(); openNest(who); for (let i = 0; i < YOUNG; i++) drop(number(74, runNo(a.id, i)));
  if (over && a.bond >= BOND) { a.egg = newEgg(); addEgg(a.egg, a.id); }
  for (let i = 0; i < HERD; i++) if (i32At(nest, 8 + i * 4) == a.id) put32(nest, 8 + i * 4, 0); keepNest(who); const c = i32At(p, CHARM); if (c) { put32(p, CHARM, 0); addCharm(who, c, 1); } save(p); say(65); sWho(who); s32(a.id); s32(a.egg); s8((a.seen - a.born) / DAY);
}

// ---------------------------------------------------------------- how good it is on the day
function bonus(p: StaticArray<u8>, s: i32): i32 { let n = 0; for (let i = 0; i < TRAITS; i++) if (HELPS[i] == s) n += levelOf(trait(p, i)) * 6; return min(30, n); }
/** What a keepsake is good for: 4, 8 or 12% in one of the six, by the place it comes from. */
const SUITS: StaticArray<i32> = [1, 4, 5, 0, 2, 3], charmed = (p: StaticArray<u8>, s: i32): i32 => { const c = i32At(p, CHARM) - 1; return c >= 0 && SUITS[c % SPOTS] == s ? CHARM_ADDS[c / SPOTS] : 0; };
/** Puts a keepsake on one of the caller's own, and returns the one it had. */
export function wears(id: i32, c: i32): i32 { const p = yours(id), had = i32At(p, CHARM); put32(p, CHARM, c); save(p); return had; }
const able = (p: StaticArray<u8>, s: i32): i32 => stat(p, s) * (100 + bonus(p, s) + charmed(p, s)) / 100;
const form = (p: StaticArray<u8>, s: i32): i32 => able(p, s) * (70 + z(p).energy / 50 + z(p).mood / 100) / 100;
/** For putting even ones against each other: its three best count twice as much as the rest. */
function rating(p: StaticArray<u8>): i32 {
  const l = new StaticArray<i32>(6); for (let i = 0; i < 6; i++) { const v = able(p, i); let j = i; for (; j > 0 && l[j - 1] < v; j--) l[j] = l[j - 1]; l[j] = v; }
  return l[0] + l[1] + l[2] + (l[3] + l[4] + l[5]) / 2;
}
/** One that lives out there somewhere, about this strong. It fills up races and fights with too few in them. */
function wild(no: i32, strength: i32): StaticArray<u8> {
  about(-no); const p = new StaticArray<u8>(SIZE), a = z(p); a.id = -no; a.body = roll(90, 5); a.kind = roll(91, 5); const base = clamp(strength * (85 + roll(92, 21)) / 450, 25, 950); a.seed = roll(93, 2147483647);
  for (let i = 0; i < 6; i++) setStat(p, i, clamp(base * (70 + TALENT[a.body * 6 + i] * 20) / 100, 10, 999)); a.energy = 900; a.mood = 600; a.temper = 3; return p;
}

// ---------------------------------------------------------------- races and fights: every three hours or so, in turns. Whoever wants to enters before that
function enter(letter: u8, no: i32, n: i32, size: i32, p: StaticArray<u8>): StaticArray<u8> {
  const cost = price.now(price.ENTRY), in_ = price.percent(cost, price.PRIZE), r = ranch(); costs(cost); fill(PRIZE, in_); fill(CUP, price.percent(cost, price.CUP)); if (n >= FIELD) fail("it's full");
  if (letter == 65) r.raceIn = paidIn(n, r.raceIn) + in_; else r.fightIn = paidIn(n, r.fightIn) + in_;
  const a = z(p), l = read(number(letter, no), (n + 1) * size); openNest(caller()); for (let i = 0; i < n; i++) { const id = i32At(l, i * size); for (let j = 0; j < HERD; j++) if (id == i32At(nest, 8 + j * 4)) fail("one of yours is in it already"); }
  if (a.nap) fail("it's asleep"); if (a.sick) fail("it's ill"); if ((now() - a.born) / DAY < YOUNG) fail("it's too young for that"); put32(l, n * size, a.id); put32(l, n * size + 4, rating(p)); return l;
}
export function race(x: StaticArray<u8>): void { const r = ranch(), p = living(int(x, 1)); if (r.heat) fail("they are running already"); const l = enter(65, r.race, r.runners, 8, p); keep(number(65, r.race), l); r.runners++; save(p); }
/** Six moves, chosen before anybody knows who it's going to be: 0 strike, 1 trick, 2 block. */
export function fight(x: StaticArray<u8>): void {
  const r = ranch(), p = living(int(x, 1)); if (r.pair) fail("they are fighting already"); if (x.length != 5 + TURNS) fail("a plan takes six moves"); let plan = 0; for (let i = TURNS - 1; i >= 0; i--) { if (x[5 + i] > 2) fail("there's no such move"); plan = plan * 3 + x[5 + i]; }
  const l = enter(75, r.bout, r.fighters, 12, p); put32(l, r.fighters * 12 + 8, plan); keep(number(75, r.bout), l); r.fighters++; put32(p, PLAN, plan + 1); save(p);
}
/** The strongest first. Whoever entered sooner goes first if they're even. */
function sort(l: StaticArray<u8>, n: i32, size: i32): void {
  const one = new StaticArray<u8>(size), a = changetype<usize>(l), t = changetype<usize>(one);
  for (let i = 1; i < n; i++) { memory.copy(t, a + i * size, size); const v = i32At(one, 4); let j = i; for (; j > 0 && i32At(l, (j - 1) * size + 4) < v; j--) memory.copy(a + j * size, a + (j - 1) * size, size); memory.copy(a + j * size, t, size); }
}
function point(p: StaticArray<u8>, n: i32): void { const who = part(p, OWNER, 32); z(p).points += n; openNest(who); put32(nest, 4, i32At(nest, 4) + n); keepNest(who); if (n) climb(SEASON, who, i32At(nest, 4), MOST); }
const SEASON = name(67);                                            // "C": the season's best ranches
function looks(b: StaticArray<u8>, at: i32, p: StaticArray<u8>): void { const a = z(p); b[at] = a.id > 0 ? 0 : u8(1 + a.body * 5 + a.kind); put32(b, at + 1, a.id > 0 ? a.id : a.seed); }
function put16(b: StaticArray<u8>, at: i32, v: i32): void { store<u16>(changetype<usize>(b) + at, u16(v)); }

const ONE_RUN = 15, HEATS_AT = 6;                                   // a course of five, how many ran; then each: what it looks like if it's wild, its number, and five times
/** How long one stretch takes it. The top bit says that it tripped, for whoever watches. */
function stretch(p: StaticArray<u8>, c: i32, k: i32, wits: i32, spread: i32): i32 {
  let t = 4000000 / (900 + form(p, NEEDS[c])); t = t * (100 - spread / 2 - (z(p).temper == 2 && k >= 3 ? 4 : 0) + roll(70 + k, spread + 1)) / 100;
  const trips = roll(80 + k, 100) < max(2, 14 - wits / 60); if (trips) t = t * 118 / 100; return t | i32(trips) << 15;
}
// ---------------------------------------------------------------- little races: for those too young for the big ones, once a day, in the very next round. Nobody wins FRONK in them
const LITTLE_TIRES = 60, runNo = (id: i32, day: i32): i32 => id << 2 | day;
export function little(x: StaticArray<u8>): void {
  free(); const p = living(int(x, 1)), a = z(p), d = (now() - a.born) / DAY, had = i32At(p, LITTLE); if (d >= YOUNG) fail("it's big enough for the real races now");
  if (had >> d & 1) fail("one race a day is plenty for a little one"); if (a.nap) fail("it's asleep"); if (a.sick) fail("it's ill"); put32(p, LITTLE, had | 1 << d); save(p);
  const o = new StaticArray<u8>(41); o[0] = 3; put(o, 1, caller()); put32(o, 33, a.id); put32(o, 37, d); later(o);
}
/** Against three wild little ones that are about as good. */
function runLittle(o: StaticArray<u8>): void {
  const id = i32At(o, 33), d = i32At(o, 37), p = load_(id), a = z(p); if (a.gone) return; about(id);
  const main = (id + d) % 4, c = StaticArray.fromArray([main, roll(60, 4), main, roll(61, 4), main]), P = new StaticArray<StaticArray<u8>>(LEAST), T = new StaticArray<i32>(LEAST), b = new StaticArray<u8>(HEATS_AT + LEAST * ONE_RUN), good = rating(p); P[0] = p; for (let i = 1; i < LEAST; i++) P[i] = wild(1000 + id * LEAST + i, good);
  for (let k = 0; k < LEGS; k++) b[k] = u8(c[k]); b[5] = 1;
  for (let i = 0; i < LEAST; i++) { const q = P[i], wits = form(q, 5); about(z(q).id); looks(b, HEATS_AT + i * ONE_RUN, q); for (let k = 0; k < LEGS; k++) { const t = stretch(q, c[k], k, wits, 18); put16(b, HEATS_AT + i * ONE_RUN + 5 + k * 2, t); T[i] += t & 32767; } }
  let place = 0; for (let i = 1; i < LEAST; i++) if (T[i] < T[0]) place++;
  for (let i = 0; i < d; i++) drop(number(74, runNo(id, i))); keep(number(74, runNo(id, d)), b);
  a.energy = max(0, a.energy - LITTLE_TIRES); a.mood = min(1000, a.mood + (place ? 40 : 80)); a.bond = min(1000, a.bond + 6); if (!place) put32(p, LITTLE, i32At(p, LITTLE) | 16 << d); save(p);
  say(71); sWho(part(o, 1, 32)); s32(id); s32(runNo(id, d)); s8(place + 1); s8(LEAST);
}
function runRace(r: Ranch): void {
  const key = number(65, r.race), n = r.runners, l = read(key, n * 8), out = number(84, r.race);
  if (r.heat == 0) {                                                 // three stretches were known, and ORE picks the other two and the order
    about(0); const theme = r.race % 4, c = new StaticArray<i32>(5); c[0] = c[1] = c[4] = theme; c[2] = roll(60, 4); c[3] = roll(61, 4); const k = 1 + roll(62, 3), v = c[1]; c[1] = c[k]; c[k] = v;
    r.course = 0; for (let i = LEGS - 1; i >= 0; i--) r.course = r.course * 4 + c[i]; sort(l, n, 8); keep(key, l); r.heat = 1;
  }
  const heats = (n + HEAT - 1) / HEAT;
  for (; r.heat <= heats; r.heat++) {
    if (!more(1500000)) return;
    const h = r.heat - 1, size = n / heats + i32(h < n % heats), from = h * (n / heats) + min(h, n % heats), all = max(size, LEAST), P = new StaticArray<StaticArray<u8>>(all), T = new StaticArray<i32>(all); let strong = 0;
    const b = new StaticArray<u8>(all * ONE_RUN);
    for (let i = 0; i < size; i++) { const p = load_(i32At(l, (from + i) * 8)); pass(p, min(now(), ends(p))); P[i] = p; strong += i32At(l, (from + i) * 8 + 4); }
    for (let i = size; i < all; i++) P[i] = wild(i, strong / size);
    for (let i = 0; i < all; i++) {
      const p = P[i], a = z(p), wits = form(p, 5), spread = a.temper == 3 ? 12 : 18; about(a.id); let sum = 0, c = r.course; looks(b, i * ONE_RUN, p);
      for (let k = 0; k < LEGS; k++, c /= 4) {
        const t = stretch(p, c % 4, k, wits, spread); put16(b, i * ONE_RUN + 5 + k * 2, t); sum += t & 32767;
      }
      T[i] = sum;
    }
    const prize = paidIn(n, r.raceIn) * size / n; let left = prize;
    for (let i = 0; i < size; i++) {
      let place = 0; for (let j = 0; j < all; j++) if (T[j] < T[i] || (T[j] == T[i] && j < i)) place++;
      const p = P[i], a = z(p), who = part(p, OWNER, 32), won = place < 3 ? payFrom(PRIZE, who, price.percent(prize, price.FIRST + place)) : 0; left -= won;
      a.nap = 0; a.races++; if (!place) a.wins++; a.energy = max(0, a.energy - RACE_TIRES); a.mood = clamp(a.mood + (place < 3 ? 60 : -20), 0, 1000); point(p, PLACES[place]); save(p);
      say(63); sWho(who); s32(a.id); s32(r.race); s8(h); s8(place + 1); s8(all); s64(won); s8(PLACES[place]);
    }
    fill(PRIZE, -min(left, pot(PRIZE)));                          // what wild ones won is destroyed
    const had = r.heat == 1 ? new StaticArray<u8>(HEATS_AT) : read(out, HEATS_AT + r.none * ONE_RUN); if (r.heat == 1) { r.none = 0; let c = r.course; for (let k = 0; k < LEGS; k++, c /= 4) had[k] = u8(c % 4); had[5] = u8(n); }
    const sum = new StaticArray<u8>(had.length + b.length); put(sum, 0, had); put(sum, had.length, b); keep(out, sum); r.none += all;
  }
  drop(key); if (r.race >= KEEP) drop(number(84, r.race - KEEP)); r.race++; r.raceAt = height() + EVERY; r.runners = r.heat = r.none = 0; r.raceIn = 0;
}

const PAIRS = 20, ONE_BOUT = 46;
const health = (p: StaticArray<u8>): i32 => 260 + form(p, 4) / 6 + (form(p, 1) + form(p, 2)) / 8;
function runFights(r: Ranch): void {
  const key = number(75, r.bout), n = r.fighters, l = read(key, n * 12);
  if (!r.pair) { for (let i = 0; i < n; i++) { about(i32At(l, i * 12)); put32(l, i * 12 + 4, i32At(l, i * 12 + 4) * (90 + roll(95, 21)) / 100); } sort(l, n, 12); keep(key, l); r.pair = 1; }
  const pairs = (n + 1) / 2;
  for (; r.pair <= pairs; r.pair++) {
    if (!more(1500000)) return;
    const i = (r.pair - 1) * 2, a = load_(i32At(l, i * 12)); pass(a, min(now(), ends(a))); let b: StaticArray<u8>, other = 0;
    if (i + 1 < n) { b = load_(i32At(l, i * 12 + 12)); pass(b, min(now(), ends(b))); other = i32At(l, i * 12 + 20); } else { b = wild(99, i32At(l, i * 12 + 4)); other = roll(94, 729); }
    const o = new StaticArray<u8>(ONE_BOUT), won = bout(a, b, i32At(l, i * 12 + 8), other, o), prize = paidIn(n, r.fightIn) * (i + 1 < n ? 2 : 1) / n; done(a, won == 0, r.bout, z(b).id, prize); if (z(b).id > 0) done(b, won == 1, r.bout, z(a).id, prize); else if (won == 1) fill(PRIZE, -prize);
    const page = (r.pair - 1) / PAIRS, k = (r.pair - 1) % PAIRS, out = number(86, r.bout * 4 + page), had = read(out, k * ONE_BOUT), sum = new StaticArray<u8>(had.length + ONE_BOUT); put(sum, 0, had); put(sum, had.length, o); keep(out, sum);
  }
  drop(key); if (r.bout >= KEEP) for (let i = 0; i < 2; i++) drop(number(86, (r.bout - KEEP) * 4 + i)); r.bout++; r.boutAt = height() + EVERY; r.fighters = r.pair = 0; r.fightIn = 0;
}
function done(p: StaticArray<u8>, won: bool, no: i32, foe: i32, prize: i64): void {
  const a = z(p), who = part(p, OWNER, 32), got = won ? payFrom(PRIZE, who, prize) : 0, n = FIGHT_POINTS[i32(won)]; a.nap = 0; a.fights++; if (won) a.victories++; a.energy = max(0, a.energy - FIGHT_TIRES); a.mood = clamp(a.mood + (won ? 80 : -40), 0, 1000);
  point(p, n); save(p); say(64); sWho(who); s32(a.id); s32(no); s8(i32(won)); s32(max(foe, 0)); s64(got); s8(n);
}
function turned(plan: i32, by: i32): i32 { let first = 1; for (let i = 0; i < by; i++) first *= 3; return plan / first + plan % first * (729 / first); }
/** Strike beats trick, trick beats block, block beats strike. Whoever has more of their health left at the end wins. */
function bout(a: StaticArray<u8>, b: StaticArray<u8>, planA: i32, planB: i32, o: StaticArray<u8>, windy: bool = false): i32 {
  const Q = StaticArray.fromArray([a, b]), H = StaticArray.fromArray([health(a), health(b)]), hp = StaticArray.fromArray([H[0], H[1]]), m = new StaticArray<i32>(2), hit = new StaticArray<i32>(2);
  const wits = StaticArray.fromArray([form(a, 5), form(b, 5)]), wise = wits[0] >= wits[1] ? 0 : 1, sees = min(24, 4 + (wits[wise] - wits[1 - wise]) / 22);
  about(z(a).id); looks(o, 0, a); looks(o, 5, b); put16(o, 10, H[0]); put16(o, 12, H[1]); let t = 0;
  // Everybody can read a plan, so ORE picks the move it begins with. After the last one it goes on with the first.
  planA = turned(planA, roll(96, TURNS)); planB = turned(planB, roll(97, TURNS));
  for (; t < TURNS && hp[0] > 0 && hp[1] > 0; t++, planA /= 3, planB /= 3) {
    m[0] = planA % 3; m[1] = planB % 3; let seen = 0, blown = 0; if (roll(100 + t * 8, 100) < sees) { m[wise] = (m[1 - wise] + 2) % 3; seen = wise + 1; }
    for (let i = 0; i < 2; i++) {
      const p = Q[i], e = Q[1 - i], beats = (m[1 - i] - m[i] + 3) % 3 == 1, use = form(p, m[i] == 0 ? 3 : m[i] == 1 ? 5 : 4);
      let d = (24 + use / (m[i] == 2 ? 9 : 8)) * (beats ? 140 : m[0] == m[1] ? 85 : 52) / 100; d = d * (88 + roll(101 + t * 8 + i, 25)) / 100; if ((z(e).kind - z(p).kind + 5) % 5 == 1) d = d * 108 / 100; if (z(p).temper == 1) d = d * 106 / 100;
      if (roll(103 + t * 8 + i, 100) < clamp(8 + (form(e, 0) - form(p, 0)) / 18, 2, 32)) d = 0;
      if (windy && roll(700 + t * 2 + i, 100) < max(3, 30 - form(p, 5) / 14)) { d = 0; blown |= 1 << i; } hit[1 - i] = d;
    }
    hp[0] = max(0, hp[0] - hit[0]); hp[1] = max(0, hp[1] - hit[1]); o[16 + t * 5] = u8(m[0] | m[1] << 2 | seen << 4 | blown << 6); put16(o, 17 + t * 5, hit[0]); put16(o, 19 + t * 5, hit[1]);
  }
  const x = hp[0] * 1000 / H[0], y = hp[1] * 1000 / H[1], won = x > y ? 0 : y > x ? 1 : roll(99, 2); o[14] = u8(won); o[15] = u8(t); return won;
}

// ---------------------------------------------------------------- every block: eggs hatch, drills are over, and maybe there's a race
const MYTHS: StaticArray<i32> = [5, 6, 7, 8];
// Bodies 5 to 8 are the ones nobody talks about: one wild egg in a thousand, and one in twenty of the eggs that they leave behind. They're no stronger than others.
function comeOut(o: StaticArray<u8>): void {
  const who = part(o, 1, 32), id = i32At(o, 33), parent = i32At(o, 37), p = new StaticArray<u8>(SIZE), a = z(p), q = load_(parent); about(id); a.id = id; put(p, OWNER, who);
  if (!parent) {
    a.body = roll(7, 1000) ? square() % 5 : MYTHS[roll(8, 4)]; a.kind = square() / 5; a.gen = 1; a.shiny = i32(lode() || (good() == MOON && roll(16, 25) == 0)); for (let i = 0; i < 6; i++) setGrade(p, i, TALENT[a.body * 6 + i] + i32(GIFT[a.kind] == i));
    const x = roll(1, 6), y = roll(2, 6), w = roll(3, 6); setGrade(p, x, grade(p, x) + 1); setGrade(p, y, grade(p, y) + 1); setGrade(p, w, grade(p, w) - 1); for (let i = 0; i < 6; i++) setGrade(p, i, clamp(grade(p, i), 0, 5));
  } else {
    const rare = z(q).body > 4; a.body = rare ? (roll(15, 20) ? roll(11, 5) : z(q).body) : roll(10, 100) < 80 ? z(q).body : roll(11, 5); a.kind = roll(12, 100) < 70 ? z(q).kind : roll(13, 5); a.gen = z(q).gen + 1; a.parent = parent; a.shiny = i32(lode() || (z(q).shiny && roll(14, 4) == 0));
    for (let i = 0; i < 6; i++) { const from = a.body == z(q).body ? grade(q, i) : (grade(q, i) + TALENT[a.body * 6 + i] + 1) / 2, r = roll(20 + i, 100), up = stat(q, i) >= 700 ? 45 : stat(q, i) >= 400 ? 30 : 12; setGrade(p, i, clamp(from + (r < up ? 1 : r >= 82 ? -1 : 0), 0, 5)); }
  }
  for (let i = 0; i < 6; i++) setStat(p, i, 30 + grade(p, i) * 10 + roll(30 + i, 20) + (parent ? stat(q, i) / 10 : 0)); if (parent) for (let i = 0; i < TRAITS; i++) if (levelOf(trait(q, i)) >= 2 && roll(40 + i, 100) < 40) setTrait(p, i, 3);
  a.seed = roll(4, 2147483647); a.like = roll(5, 13); const h = roll(6, 12); a.hate = h >= a.like ? h + 1 : h; a.energy = 1000; a.mood = 600; a.full = 300; a.born = a.seen = now(); save(p); if (a.body > 4) { const x = person(who); x.myths |= 1 << (a.body - 5); keepPerson(who); }
  say(61); sWho(who); s32(id); s8(a.body); s8(a.kind); s8(a.shiny); s32(a.gen); s32(parent);
}
/** In the round that ORE's Motherlode hits in, every drill is a lucky one and nobody falls ill of it. */
function trained(o: StaticArray<u8>): void {
  const p = load_(i32At(o, 33)), a = z(p), s = i32(o[37]), hard = i32(o[38]), mood = i32At(o, 39), n = i32At(o, 51), sure = lode(), lucky = i32(sure || good() == MINE) | i32At(o, 47) >> square() & 1, c = 200 + n % 100 * 2; about(a.id); let gain = 0;
  if (!sure && o[55] & 1 && !a.sick && roll(c + 200, 100) < (hard ? 40 : 25)) fallIll(p, hard ? 3 : 1, now());
  if (!lucky && roll(c, 100) < i32At(o, 43)) a.mood = max(0, a.mood - 40);
  else {
    gain = (((hard ? 28 : 13) + roll(c + 1, hard ? 7 : 5)) * GROWTH[grade(p, s)] / 100 * (50 + mood / 14) / 100) * (lucky ? 160 : 100); gain = max(1, gain * (1150 - stat(p, s)) / (o[55] & 2 ? 420000 : 210000));
    setStat(p, s, min(999, stat(p, s) + gain)); if (hard) setStat(p, OPPOSITE[s], max(1, stat(p, OPPOSITE[s]) - 1));
    if (lucky) a.mood = min(1000, a.mood + 40);
  }
  save(p); say(62); sWho(part(o, 1, 32)); s32(a.id); s8(s); s8(hard | lucky << 1); s8(gain);
}
/** Which body one of somebody's own has. (To show one off that hatched before anybody wrote it down.) */
export function bodyOf(id: i32, who: StaticArray<u8>): i32 { if (id <= 0) return -1; const p = load_(id); return z(p).id == id && same(part(p, OWNER, 32), who) ? z(p).body : -1; }
export function morning(): void {
  const r = ranch(); if (!r.race) { r.race = r.bout = 1; r.raceAt = height() + EVERY; r.boutAt = height() + EVERY / 2; }
  if (lastDay() && time() >= day().ends - CLOSES) championship(r);
  let n = 0; for (; n < r.queue && more(1500000); n++) { const key = number(81, r.from + n), o = read(key, 56); drop(key); if (o[0] == 1) comeOut(o); else if (o[0] == 3) runLittle(o); else trained(o); } r.from += n; r.queue -= n; if (!r.queue) r.from = 0;
  if (height() >= r.raceAt) { if (r.runners) runRace(r); else { r.race++; r.raceAt = height() + EVERY; } }
  if (height() >= r.boutAt) { if (r.fighters) runFights(r); else r.boutAt = height() + EVERY; }
}
/** Sometimes there's an egg on the hook. */
export function found(who: StaticArray<u8>): void { openNest(who); if (nestFull()) return; addEgg(newEgg(), 0); keepNest(who); say(60); sWho(who); }

// ---------------------------------------------------------------- the championship: on a season's last day the ten best ranches each send one up the mountain
// Up (a race), the windy top (everybody against everybody), down (a race), and the arena (everybody against everybody). Points for each, and the most points win.
// Nothing about it is said anywhere until the day is over, so that nobody reads in the news what others are still watching.
const CLOSES = 7200, STARTS = 3600, SECTIONS = 10, MOSTIN = 10;       // seconds before the day ends: the ranking closes, and off they go
const WORTH: StaticArray<i32> = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1];
const UP: StaticArray<i32> = [2, 2, 2, 0, 0, 0, 1, 1, 1, 2], DOWN: StaticArray<i32> = [3, 3, 3, 3, 3, 1, 1, 1, 0, 0]; // three climbs, runs and swims in any order and then a last climb. A flight first, and then the rest in any order
@unmanaged class Cup { season: i32; state: i32; step: i32; from: i32; pot: i64; n: i32; listed: i32; up: i32; down: i32; }
const HEAD = 40, LISTED = HEAD + MOST * 40, ONE_IN = 32, CUP_SIZE = LISTED + MOSTIN * ONE_IN; // the ranking when it closed, and then for each that's in it: its number, and what it did in the four stages (time; wins and health; time; wins and health), its points, stages won and place
const CUPBOOK = name(60), CLOSED = 1, RUNS_ = 2, OVER = 3, NONE_ = 4; let cupbook: StaticArray<u8> | null = null;
function cupNote(): StaticArray<u8> { if (!cupbook) cupbook = read(CUPBOOK, CUP_SIZE); return cupbook!; }
const cup = (): Cup => changetype<Cup>(changetype<usize>(cupNote())), ofCup = (i: i32, k: i32): i32 => i32At(cupNote(), LISTED + i * ONE_IN + k * 4), setCup = (i: i32, k: i32, v: i32): void => put32(cupNote(), LISTED + i * ONE_IN + k * 4, v);
/** Whether a day still has to wait for it. */
export function cupOn(): bool { return lastDay() && cup().season == day().season && (cup().state == CLOSED || cup().state == RUNS_); }
const wishOf = (who: StaticArray<u8>): StaticArray<u8> => name(64, who);
/** Whom somebody sends, and with which plan. Until it starts, and only for those who are in it as things stand. */
export function champion(x: StaticArray<u8>): void {
  free(); if (x.length != 5 + TURNS) fail("a plan takes six moves"); const who = caller(), c = cup(), here = c.season == day().season; if (here && c.state > CLOSED) fail("they are on their way already");
  const l = here ? part(cupNote(), HEAD, MOST * 40) : part(best(SEASON), 4, MOST * 40), m = here ? c.listed : i32At(best(SEASON), 0); let i = 0; while (i < m && !sameAt(l, i * 40, who)) i++; if (i == m) fail("only the best ranches of the season are in it");
  const p = living(int(x, 1)); if ((now() - z(p).born) / DAY < YOUNG) fail("it's too young for that"); let plan = 0; for (let j = TURNS - 1; j >= 0; j--) { if (x[5 + j] > 2) fail("there's no such move"); plan = plan * 3 + x[5 + j]; }
  const w = new StaticArray<u8>(12); put32(w, 0, day().season); put32(w, 4, z(p).id); put32(w, 8, plan + 1); keep(wishOf(who), w);
}
/** Who goes for a ranch: the one they picked, or else their most successful one. Null if nobody there can. */
function sends(who: StaticArray<u8>): StaticArray<u8> | null {
  const n = read(name(78, who), 24), w = read(wishOf(who), 12), wish = i32At(w, 0) == day().season ? i32At(w, 4) : 0; let top: StaticArray<u8> | null = null, most = -1;
  for (let j = 0; j < HERD; j++) { const id = i32At(n, 8 + j * 4); if (!id) continue; const p = load_(id), a = z(p); if (a.id != id || a.gone || now() >= ends(p) || (now() - a.born) / DAY < YOUNG) continue; const good_ = id == wish ? 2147483647 : a.points; if (good_ > most) { most = good_; top = p; } }
  if (!top) return null; const p = top, a = z(p); pass(p, now()); save(p); a.energy = a.mood = 1000; a.sick = a.nap = 0; if (a.id == wish) put32(p, PLAN, i32At(w, 8)); if (!i32At(p, PLAN)) put32(p, PLAN, 589); return p; // (that's strike, trick, block, and again)
}
const piece_ = (i: i32): StaticArray<u8> => number(62, i), racer = (i: i32): StaticArray<u8> => read(piece_(64 + i), SIZE);
/** Everything about the last one goes when the next one begins. */
function sweep_(): void { for (let i = 0; i < 28 + MOSTIN; i++) drop(piece_(i < 28 ? i : 36 + i)); }
function mixed(all: StaticArray<i32>, from: i32, till: i32, salt: i32): i32 { const l = all.slice<StaticArray<i32>>(); for (let i = till; i > from; i--) { const j = from + roll(salt + i, i - from + 1), v = l[i]; l[i] = l[j]; l[j] = v; } let s = 0; for (let i = SECTIONS - 1; i >= 0; i--) s = s * 4 + l[i]; return s; }
function championship(r: Ranch): void {
  const c = cup(), s = day().season;
  if (c.season != s) {                                              // the ranking closes, and from here on points count for the next season
    sweep_(); cupbook = new StaticArray<u8>(CUP_SIZE); const b = cupNote(), d = cup(), l = best(SEASON); d.season = s; d.state = CLOSED; d.pot = pot(CUP); d.listed = i32At(l, 0); put(b, HEAD, part(l, 4, MOST * 40));
    about(0); d.up = mixed(UP, 0, 8, 800); d.down = mixed(DOWN, 1, 9, 820); clearBest(SEASON); r.ahead = 1; keep(CUPBOOK, b); return;
  }
  if (c.state == CLOSED && time() >= day().ends - STARTS) {
    for (let i = 0; i < c.listed && c.n < MOSTIN; i++) { const p = sends(part(cupNote(), HEAD + i * 40, 32)); if (!p) continue; keep(piece_(64 + c.n), p); setCup(c.n, 0, z(p).id); c.n++; }
    c.from = height(); c.state = c.n < LEAST ? NONE_ : RUNS_; if (c.state == NONE_) keep(CUPBOOK, cupNote());
  }
  if (c.state != RUNS_ || !more(1500000)) return;
  // Five blocks for a race, two sections in each. One for every round in between: with nine others, nine
  const n = c.n, rounds = (n - 1) | 1, st = c.step, stage = st < 5 ? 0 : st < 5 + rounds ? 1 : st < 10 + rounds ? 2 : 3, k = stage == 0 ? st : stage == 1 ? st - 5 : stage == 2 ? st - 5 - rounds : st - 10 - rounds, P = new StaticArray<StaticArray<u8>>(n); for (let i = 0; i < n; i++) P[i] = racer(i);
  let out: StaticArray<u8>;
  if (stage % 2 == 0) {
    out = new StaticArray<u8>(4 + n * 4); const course = stage ? c.down : c.up;
    for (let i = 0; i < n; i++) { const p = P[i], wits = form(p, 5); about(z(p).id); let sum = 0; for (let j = 0; j < 2; j++) { const at = k * 2 + j, t = stretch(p, course >> at * 2 & 3, (at < 6 ? 0 : 3) + j, wits, z(p).temper == 3 ? 12 : 18); put16(out, 4 + i * 4 + j * 2, t); sum += t & 32767; } setCup(i, stage + 1, ofCup(i, stage + 1) + sum); }
  } else {
    const m = rounds + 1, pairs = m / 2, w = stage + 1; out = new StaticArray<u8>(4); // everybody stays in a circle but the first, which turns by one each round. With an odd number, whoever meets nobody has a break
    for (let i = 0; i < pairs; i++) {
      const x = i ? 1 + (i - 1 + rounds - k % rounds) % rounds : 0, y = 1 + (m - 2 - i + rounds - k % rounds) % rounds, a = k & 1 ? y : x, b = k & 1 ? x : y; if (a >= n || b >= n) continue;
      const o = new StaticArray<u8>(ONE_BOUT), won = bout(P[a], P[b], i32At(P[a], PLAN) - 1, i32At(P[b], PLAN) - 1, o, stage == 1); o[0] = u8(a); o[5] = u8(b); let ha = i32(load<u16>(changetype<usize>(o) + 10)), hb = i32(load<u16>(changetype<usize>(o) + 12)); const Ha = ha, Hb = hb;
      for (let t = 0; t < i32(o[15]); t++) { ha = max(0, ha - i32(load<u16>(changetype<usize>(o) + 17 + t * 5))); hb = max(0, hb - i32(load<u16>(changetype<usize>(o) + 19 + t * 5))); }
      setCup(a, w, ofCup(a, w) + (won ? 0 : 100000) + ha * 1000 / Ha); setCup(b, w, ofCup(b, w) + (won ? 100000 : 0) + hb * 1000 / Hb); const sum = new StaticArray<u8>(out.length + ONE_BOUT); put(sum, 0, out); put(sum, out.length, o); out = sum;
    }
  }
  put32(out, 0, i32(time())); keep(piece_(st), out); c.step++;
  if (c.step == 10 + rounds * 2) {
    const last = new StaticArray<i32>(n);
    for (let g = 0; g < 4; g++) for (let i = 0; i < n; i++) { let place = 0; const v = ofCup(i, g + 1); for (let j = 0; j < n; j++) { const u = ofCup(j, g + 1); if (j != i && (u == v ? j < i : g & 1 ? u > v : u < v)) place++; } setCup(i, 5, ofCup(i, 5) + WORTH[place]); if (!place) setCup(i, 6, ofCup(i, 6) + 1); if (g == 3) last[i] = place; }
    for (let i = 0; i < n; i++) { let place = 1; for (let j = 0; j < n; j++) if (j != i) { const p = ofCup(j, 5) - ofCup(i, 5), q = ofCup(j, 6) - ofCup(i, 6); if (p > 0 || (!p && (q > 0 || (!q && last[j] < last[i])))) place++; } setCup(i, 7, place); }
    c.state = OVER;
  }
  keep(CUPBOOK, cupNote());
}
export function ranchDayOver(season: bool): void {
  if (!season) return; const c = cup(), s = day().season, r = ranch(), b = cupNote(), over = c.season == s && c.state == OVER; if (c.season != s) return; // (it always closed two hours ago, or in this very block)
  if (over) for (let i = 0; i < c.n; i++) { const place = ofCup(i, 7), p = racer(i), who = part(p, OWNER, 32), id = z(p).id, won = place <= 3 ? payFrom(CUP, who, price.percent(c.pot, price.GOLD + place - 1)) : 0; say(77); sWho(who); s32(id); s64(won); s8(place); s8(ofCup(i, 5)); s32(s); keepsCup(id, place); }
  for (let i = 0; i < min(c.listed, PODIUM.length); i++) { const who = part(b, HEAD + i * 40, 32); say(66); sWho(who); s64(payFrom(CUP, who, c.pot * (over ? 100 - price.now(price.GOLD) - price.now(price.SILVER) - price.now(price.BRONZE) : 100) * PODIUM[i] / 10000)); s8(i + 1); s64(i64At(b, HEAD + 32 + i * 40)); s32(s); if (!over) crown(who, i + 1); }
  r.ahead = 0;
}
/** The one that brought in the most, of those still with somebody who won something, keeps a cup for good. Two at most: nobody lives through more. */
function crown(who: StaticArray<u8>, place: i32): void {
  const n = read(name(78, who), 24); let top = 0, id = 0; for (let j = 0; j < HERD; j++) { const k = i32At(n, 8 + j * 4); if (!k) continue; const a = z(load_(k)); if (a.id && a.points > top) { top = a.points; id = k; } }
  if (id) { keepsCup(id, place); say(72); sWho(who); s32(id); s8(place); s32(day().season); }
}
function keepsCup(id: i32, place: i32): void {
  const p = load_(id), had = i32At(p, LITTLE), to = had >> 8 & 15 ? 20 : 8; put32(p, LITTLE, had & ~(4095 << to) | (place | (day().season & 255) << 4) << to); save(p);
}
