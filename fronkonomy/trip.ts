// What everything else has to know about Fronk's trips: whether he's away, whose good day it is, and what somebody packed and got.
import { drop, fail, i32At, keep, name, number, put, put32, read, sha256, time } from "../builders/lib/fronk";

/** Where he can go, and what his good day does: 1 the beach (more bites), 2 the mountains (fronklings rest twice as fast), 3 the city (two tickets for a battle move),
    4 the desert (twice as many golden crops), 5 the moon (a wild egg may be shiny), 6 the ORE mine (every drill is a lucky one). */
export const BEACH = 1, MOUNTAINS = 2, CITY = 3, DESERT = 4, MOON = 5, MINE = 6, PLACES = 6, LEVELS = 4, CHARMS = PLACES * LEVELS;
/** What a keepsake adds, in percent, for each level. A fifth level only needs one more number here: it comes after all the others in what people have. */
export const CHARM_ADDS: StaticArray<i32> = [4, 7, 9, 10];
const EACH = 50; // points that are worth a keepsake
@unmanaged export class Trip { no: i32; size: i32; given: i32; packers: i32; began: i32; left: i32; card: i32; seed: i32; opens: i32; took: i32; rest0: i32; rest1: i32; until: i32; good: i32; last: i32; eased: i32; }
export const RECORD = 72; const AT = name(46), SIZE = 64, MINE_SIZE = 8 + CHARMS * 4;
let page: StaticArray<u8> | null = null;
export const now = (): i32 => i32(time() / 60);
export function trip(): Trip { if (!page) page = read(AT, SIZE); return changetype<Trip>(changetype<usize>(page!)); }
export function saveTrips(): void { if (page) keep(AT, page!); }
export const away = (): bool => trip().left > 0;
/** The place whose good day it is, or 0. */
export const good = (): i32 => { const t = trip(); return t.good && now() < t.until ? t.good : 0; };
/** How many of these blocks were good for resting. */
export function rested(from: i32, to: i32): i32 { const t = trip(); return max(0, min(to, t.rest1) - max(from, t.rest0)); }

/** What somebody packed for which trip, and their keepsakes: the six plain ones first, then the six of each next level. */
export let bagOf: StaticArray<u8> = new StaticArray<u8>(MINE_SIZE);
export function mine(who: StaticArray<u8>): void {
  bagOf = read(name(45, who), MINE_SIZE); const no = i32At(bagOf, 0), n = i32At(bagOf, 4); if (!no) return;
  const r = read(number(47, no), RECORD), place = i32At(r, 4); if (!place) return;
  // One for every 50 points, and for the rest a chance that was settled when the postcard came, so it doesn't matter when somebody looks.
  const b = new StaticArray<u8>(36); put(b, 0, who); put32(b, 32, i32At(r, 20)); const more = i32(load<u32>(changetype<usize>(sha256(b))) % u32(EACH)) < n % EACH ? 1 : 0;
  put32(bagOf, 0, 0); put32(bagOf, 4, 0); const i = 4 + place * 4; put32(bagOf, i, i32At(bagOf, i) + n / EACH + more);
}
export function keepMine(who: StaticArray<u8>): void { let any = false; for (let i = 0; i < MINE_SIZE; i += 4) if (i32At(bagOf, i)) any = true; if (any) keep(name(45, who), bagOf); else drop(name(45, who)); }
/** Keepsake 1 to 24: 1 to 6 are the plain ones by place, 7 to 12 the same one level up, and so on. */
export function addCharm(who: StaticArray<u8>, c: i32, n: i32): void { mine(who); const i = 4 + c * 4; if (c < 1 || c > CHARMS || i32At(bagOf, i) + n < 0) fail("you don't have that many"); put32(bagOf, i, i32At(bagOf, i) + n); keepMine(who); }
