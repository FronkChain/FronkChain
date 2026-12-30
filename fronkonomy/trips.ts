// Fronk's trips. Everybody packs his bag with trophies and golden crops. When it's full he leaves for a day, and ORE picks where he ends up.
// Halfway there's a postcard, and from then on it's a good day for everybody. Those who packed get keepsakes, which a fronkling can wear.
import { caller, fail, height, i32At, keep, number, put, put32, read } from "../builders/lib/fronk";
import { free } from "./bank";
import { add, GOLDEN_AT, has, keepStore, KIND_AT, SEED_AT, store as openStore } from "./farm";
import { counted, fish, tank } from "./fishing";
import { luck, NOBODY } from "./luck";
import { todaysHat } from "./market";
import { byte, int } from "./people";
import { likeness } from "./pup";
import { wears } from "./ranch";
import { s32, s8, say, sWho } from "./say";
import { addCharm, bagOf, CHARMS, keepMine, mine, MOUNTAINS, now, PLACES, RECORD, trip } from "./trip";

const A_DAY = 1440, FIRST_BAG = 750, LEAST_BAG = 200, FILL = 5;    // minutes; points; and how many days it should take to pack
const WORTH: StaticArray<i32> = [0, 0, 1, 3, 10, 0], GOLD = 3;
/** Any number of things: which one 1, how many 2. Once the bag is full, the rest stays at home. */
export function pack(x: StaticArray<u8>): void {
  free(); const who = caller(), t = trip(); if (t.left) fail("he's away on a trip"); if (t.opens) fail("he's staying at home today"); if (x.length < 4 || (x.length - 1) % 3) fail("say what to pack");
  tank(who); openStore(who); let points = 0;
  for (let a = 1; a < x.length && t.given + points < t.size; a += 3) {
    const i = i32(x[a]), kind = i - KIND_AT, golden = i >= GOLDEN_AT && i < SEED_AT; if (!golden && (kind < 0 || !counted(kind))) fail("only trophies and golden crops go in his bag");
    const each = golden ? GOLD : WORTH[fish(kind, 1)], want = i32(x[a + 1]) | i32(x[a + 2]) << 8, n = min(want, (t.size - t.given - points + each - 1) / each); if (want < 1) fail("say how many"); if (has(i) < want) fail("you don't have that many"); add(i, -n); points += n * each;
  }
  keepStore(who); mine(who); if (i32At(bagOf, 0) != t.no) { put32(bagOf, 0, t.no); put32(bagOf, 4, 0); t.packers++; } put32(bagOf, 4, i32At(bagOf, 4) + points); keepMine(who); t.given += points; full();
}
function full(): void {
  const t = trip(); if (t.given < t.size) return; t.left = now(); t.took = max(1, t.left - t.began); t.card = 0;
  const r = new StaticArray<u8>(RECORD); put32(r, 0, t.left); put32(r, 8, t.size); put32(r, 12, t.packers); put32(r, 16, t.took); put32(r, 24, 0); put(r, 28, todaysHat()); put(r, 38, likeness()); keep(number(47, t.no), r); say(73); s32(t.no); s32(t.packers); s32(t.size);
}
/** Every block: whether there's a postcard, whether he's back, and whether there's a new bag. */
export function travel(): void {
  const t = trip(), m = now(); if (!t.no) { t.no = 1; t.size = FIRST_BAG; t.began = m; }
  if (t.left) {
    if (!t.card && m - t.left >= A_DAY / 2) {
      const had = t.good, p = 1 + i32(luck(NOBODY, 37, had ? PLACES - 1 : PLACES)), place = had && p >= had ? p + 1 : p, key = number(47, t.no), r = read(key, RECORD); // never the same place twice in a row
      t.card = t.good = place; t.until = m + A_DAY; t.seed = 1 + i32(luck(NOBODY, 38, 2000000000)); if (place == MOUNTAINS) { t.rest0 = height(); t.rest1 = height() + 1108; }
      put32(r, 4, place); put32(r, 20, t.seed); keep(key, r); say(74); s32(t.no); s8(place);
    }
    if (m - t.left >= A_DAY) {
      const size = i64(t.size); t.last = t.size; t.size = max(LEAST_BAG, i32(min(max(min(size * FILL * A_DAY / t.took, size * 2), size / 2), 1000000000)) / 10 * 10);
      say(75); s32(t.no); t.no++; t.left = t.given = t.packers = t.eased = 0; t.opens = m + A_DAY;
    }
  } else if (t.opens) { if (m >= t.opens) { t.opens = 0; t.began = m; } }
  else { const d = (m - t.began) / A_DAY; if (d > 10 && d != t.eased) { t.eased = d; t.size = max(LEAST_BAG, t.size / 10 * 9 / 10 * 10); full(); } } // too much for whoever is still around
}
/** One of somebody's fronklings puts a keepsake on, or takes it off. What it had on goes back in the drawer. */
export function charm(x: StaticArray<u8>): void { free(); const who = caller(), c = byte(x, 5); if (c > CHARMS) fail("there's no such keepsake"); if (c) addCharm(who, c, -1); const had = wears(int(x, 1), c); if (had) addCharm(who, had, 1); }
/** Three that are the same make a better one. */
export function combine(x: StaticArray<u8>): void { free(); const who = caller(), c = byte(x, 1); if (c < 1 || c > CHARMS - PLACES) fail("there's nothing better than that"); addCharm(who, c, -3); addCharm(who, c + PLACES, 1); say(76); sWho(who); s8(c + PLACES); }
