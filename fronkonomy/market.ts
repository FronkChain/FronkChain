// The market, and the hat of the day.
import * as price from "./prices";
import { amount, caller, drop, fail, FRONK, height, i32At, i64At, keep, name, number, part, put, put32, put64, read, time } from "../builders/lib/fronk";
import { costs, fill, free, payFrom, TRUST } from "./bank";
import { add, GOLDEN_AT, has, keepStore, KIND_AT, SEED_AT, store } from "./farm";
import { KINDS } from "./fish";
import { counted, crowd, fish, ONE, place, ROOM, tank, spare, plainOne, take } from "./fishing";
import { luck, NOBODY } from "./luck";
import { addEgg, keepNest, nestFull, openNest, takeEgg } from "./ranch";
import { byte, int, keepPerson, person, same, sameAt } from "./people";
import { s32, s64, s8, say, sBytes, sWho } from "./say";
import { addCharm, CHARMS } from "./trip";

const LEAST: i64 = FRONK / 100, MOST: i64 = 10000000 * FRONK, STALLS = 20, OFFERS = 10, OFFER_LIFE = 3 * 1108;
@unmanaged class Books { stalls: i32; head: i32; tail: i32; none: i32; }
const AT = name(36); let page: StaticArray<u8> | null = null;
function books(): Books { if (!page) page = read(AT, 16); return changetype<Books>(changetype<usize>(page!)); }
export function saveMarket(): void { if (page) keep(AT, page!); if (stage) keep(HAT_AT, stage!); }
const cut = (n: i64, share: i64): i64 => n * share / 100, held = (n: i64, share: i64): i64 => n + cut(n, share);
/** What's destroyed from each side can change while an offer waits, so an offer remembers it: above its block, and only if it isn't 5%. */
const blockOf = (l: StaticArray<u8>, at: i32): i32 => i32At(l, at + 40) & 0xffffff, cutOf = (l: StaticArray<u8>, at: i32): i64 => { const n = u32(i32At(l, at + 40)) >> 24; return n ? n : 5; };

// ---------------------------------------------------------------- stalls: price 8, block 4, kind of goods 1, seller 32, and the goods: a fish as in the tank (a spare one of the very rarest, or from before), a number,
// or how many of something that's kept as a number: which 4, how many 4. For those the price is for one of them.
const HEAD = 45, FULL = HEAD + ONE;
let stall: StaticArray<u8> = new StaticArray<u8>(FULL);
function open(no: i32): void { stall = read(number(77, no), FULL); if (i64At(stall, 0) == 0) fail("it's gone from the market"); }
const priceOf = (): i64 => i64At(stall, 0), kindOf = (): i32 => i32(stall[12]);
function seller(): StaticArray<u8> { return part(stall, 13, 32); }
function goods(): StaticArray<u8> { return part(stall, HEAD, kindOf() == 0 ? ONE : kindOf() >= 3 ? 8 : 4); }
const LOT = 4, MOST_OF = 1000, CHARM_AT = 200, many = (): i32 => (kindOf() == LOT ? i32At(stall, HEAD + 4) : 1);
/** What can be sold like that: golden crops, and any fish that's only counted. What's on display belongs to whoever caught it. */
const charmOf = (i: i32): i32 => (i > CHARM_AT && i <= CHARM_AT + CHARMS ? i - CHARM_AT : 0),
  lotOk = (i: i32): bool => (i >= GOLDEN_AT && i < SEED_AT) || (i >= KIND_AT && i < KIND_AT + KINDS && fish(i - KIND_AT, 1) < 5) || charmOf(i) > 0;
/** A hat: what somebody paid 8, what the first one paid 8, block 4, look 6, owner 32 (nobody while it's for sale). */
const HAT = 58, hatKey = (no: i32): StaticArray<u8> => number(72, no);
function yourHat(no: i32, who: StaticArray<u8>): StaticArray<u8> { const h = read(hatKey(no), HAT); if (no < 1 || i32At(h, 16) == 0 || !sameAt(h, 26, who)) fail("that hat isn't yours"); return h; }

export function sell(x: StaticArray<u8>): void {
  free(); if (x.length != 14 && (x.length != 18 || x[1] != LOT)) fail("say what, and for how much"); const who = caller(), what = i32(x[1]), item = int(x, 2), price = i64At(x, 6), b = books();
  if (price < LEAST || price > MOST) fail("ask between 0.01 and 10,000,000 FRONK"); if (what > LOT) fail("you can't sell that"); if (what == 0 && !spare(who, item)) fail("what's on display is yours for good");
  const s = new StaticArray<u8>(what == 0 ? FULL : what >= 3 ? HEAD + 8 : HEAD + 4); put64(s, 0, price); put32(s, 8, height()); s[12] = u8(what); put(s, 13, who);
  if (what == LOT) { const n = int(x, 14); if (!lotOk(item)) fail("you can't sell that"); if (n < 1 || n > MOST_OF) fail("sell 1 to 1,000 at a time"); if (charmOf(item)) addCharm(who, charmOf(item), -n); else { tank(who); store(who); if (has(item) < n) fail("you don't have that many"); add(item, -n); keepStore(who); } put32(s, HEAD, item); put32(s, HEAD + 4, n); }
  else if (what == 0) put(s, HEAD, take(who, item));
  else if (what == 1) { store(who); if (item < 0 || item > 7 || has(GOLDEN_AT + item) < 1) fail("you don't have that one"); add(GOLDEN_AT + item, -1); keepStore(who); put32(s, HEAD, item); }
  else if (what == 3) { openNest(who); const parent = takeEgg(item); if (!parent) fail("wild eggs can't be sold"); keepNest(who); put32(s, HEAD, item); put32(s, HEAD + 4, parent); }
  else { const h = yourHat(item, who); put(h, 26, NOBODY); keep(hatKey(item), h); put32(s, HEAD, item); }
  const p = person(who); if (p.selling >= STALLS) fail("you can have up to 20 things for sale"); p.selling++; if (what == 2 && p.worn == item) p.worn = 0; keepPerson(who);
  b.stalls++; keep(number(77, b.stalls), s); say(40); sWho(who); s32(b.stalls); s64(price); s8(what); sBytes(part(s, HEAD, s.length - HEAD));
}
/** Goods find their new owner, or go back to the old one if `price` is 0. */
function hand(to: StaticArray<u8>, price: i64, n: i32): void {
  const what = kindOf(), g = goods();
  if (what == LOT) { const i = i32At(g, 0); if (charmOf(i)) { addCharm(to, charmOf(i), n); return; } if (price && i >= KIND_AT && counted(i - KIND_AT) && crowd(to) + n > ROOM) fail("that's more trophies than somebody can have"); tank(to); store(to); add(i, n); keepStore(to); return; }
  if (what == 0) { if (price) { if (i64At(g, 45) == 0 && crowd(to) >= ROOM) fail("that's all the trophies somebody can have"); if (!sameAt(g, 13, to)) g[53] = 1; if (plainOne(g, 0)) put32(g, 0, 0); } place(to, g); }
  else if (what == 1) { store(to); add(GOLDEN_AT + i32At(g, 0), 1); keepStore(to); }
  else if (what == 3) { openNest(to); if (price && nestFull()) fail("the nest is full"); addEgg(i32At(g, 0), i32At(g, 4)); keepNest(to); }
  else { const h = read(hatKey(i32At(g, 0)), HAT); put(h, 26, to); if (price) { put64(h, 0, price); put32(h, 16, height()); } keep(hatKey(i32At(g, 0)), h); }
}
function leaves(no: i32, why: i32): void { const s = seller(), p = person(s); p.selling--; keepPerson(s); drop(number(77, no)); sendBack(no, why); }
/** The buyer's FRONK is here already. 5% from each side is destroyed. */
function sold(no: i32, to: StaticArray<u8>, price: i64, offered: i32, n: i32, share: i64): void {
  hand(to, price, n); const s = seller(), g = goods(); fill(TRUST, price - cut(price, share)); payFrom(TRUST, s, price - cut(price, share));
  const k = kindOf() == 0 ? i32(g[4]) : kindOf() == LOT && !charmOf(i32At(g, 0)) ? i32At(g, 0) - KIND_AT : -1, rest = many() - n; if (k >= 0) { const p = person(to); p.bought |= i64(1) << k; keepPerson(to); } if (kindOf() == LOT) put32(g, 4, n);
  say(41); sWho(s); sWho(to); s64(price); s8(offered | (share == 5 ? 0 : i32(share) << 1)); s8(kindOf()); sBytes(g);
  if (rest > 0) { put32(stall, HEAD + 4, rest); keep(number(77, no), part(stall, 0, HEAD + 8)); } else leaves(no, 1);
}
export function unsell(x: StaticArray<u8>): void { free(); const no = int(x, 1); open(no); if (!same(seller(), caller())) fail("somebody else is selling that"); hand(caller(), 0, many()); leaves(no, 1); }
/** Which listing, and how many of them if it's more than one. */
export function buy(x: StaticArray<u8>): void { const no = int(x, 1), n = x.length > 5 ? int(x, 5) : 1; open(no); if (same(seller(), caller())) fail("you're selling that yourself"); if (n < 1) fail("say how many"); if (n > many()) fail("there aren't that many left"); const all = priceOf() * n; const share = price.now(price.CUT); costs(held(all, share)); sold(no, caller(), all, 0, n, share); }

// ---------------------------------------------------------------- offers, the best first: who 32, price 8, block 4. Their FRONK is kept here meanwhile
const BID = 44;
function offers(no: i32): StaticArray<u8> { const b = read(number(79, no), OFFERS * BID); let n = 0; while (n < OFFERS && i64At(b, n * BID + 32) > 0) n++; return part(b, 0, n * BID); }
function keepOffers(no: i32, l: StaticArray<u8>): void { if (l.length) keep(number(79, no), l); else drop(number(79, no)); }
function find(l: StaticArray<u8>, who: StaticArray<u8>): i32 { for (let i = 0; i < l.length; i += BID) if (sameAt(l, i, who)) return i; return -1; }
function cutOut(l: StaticArray<u8>, at: i32): StaticArray<u8> { const b = new StaticArray<u8>(l.length - BID); put(b, 0, part(l, 0, at)); put(b, at, part(l, at + BID, l.length - at - BID)); return b; }
/** 1: it's gone, 2: there were ten better ones, 3: it got too old, 0: they took it back. */
function back(l: StaticArray<u8>, at: i32, no: i32, why: i32): void { const who = part(l, at, 32), n = held(i64At(l, at + 32), cutOf(l, at)); payFrom(TRUST, who, n); if (why) { say(43); sWho(who); s32(no); s8(why); s64(n); } }
function sendBack(no: i32, why: i32): void { const l = offers(no); if (!l.length) return; for (let i = 0; i < l.length; i += BID) back(l, i, no, why); drop(number(79, no)); }
export function offer(x: StaticArray<u8>): void {
  const no = int(x, 1), who = caller(), b = books(); open(no); if (same(seller(), who)) fail("you're selling that yourself"); if (many() > 1) fail("there are several, so just buy as many as you like");
  const share = price.now(price.CUT); let ask = amount() * 100 / (100 + share); while (held(ask, share) < amount()) ask++; if (held(ask, share) != amount()) fail("that's not the price");
  if (ask >= priceOf()) fail("that's what it costs, so just buy it"); if (ask < max(priceOf() / 2, LEAST)) fail("offer at least half of what it costs");
  let l = offers(no); const old = find(l, who); if (old >= 0) { if (i64At(l, old + 32) == ask && cutOf(l, old) == share) fail("you offered that already"); back(l, old, no, 0); l = cutOut(l, old); }
  if (l.length == OFFERS * BID) { if (ask <= i64At(l, l.length - BID + 32)) fail("there are ten better offers already"); back(l, l.length - BID, no, 2); l = part(l, 0, l.length - BID); }
  fill(TRUST, amount()); let at = 0; while (at < l.length && i64At(l, at + 32) >= ask) at += BID;
  const all = new StaticArray<u8>(l.length + BID); put(all, 0, part(l, 0, at)); put(all, at, who); put64(all, at + 32, ask); put32(all, at + 40, height() | (share == 5 ? 0 : i32(share) << 24)); put(all, at + BID, part(l, at, l.length - at)); keepOffers(no, all);
  const e = new StaticArray<u8>(40); put32(e, 0, no); put32(e, 4, height()); put(e, 8, who); keep(number(69, b.tail), e); b.tail++;
  say(42); sWho(seller()); sWho(who); s32(no); s64(ask); s8(kindOf()); sBytes(goods());
}
export function unoffer(x: StaticArray<u8>): void { free(); const no = int(x, 1), l = offers(no), at = find(l, caller()); if (at < 0) fail("you have no offer on that"); back(l, at, no, 0); keepOffers(no, cutOut(l, at)); }
/** Which listing, the price they had in mind, and whose offer. */
export function accept(x: StaticArray<u8>): void {
  free(); if (x.length != 45) fail("say whose offer"); const no = int(x, 1), price = i64At(x, 5), to = part(x, 13, 32); open(no); if (!same(seller(), caller())) fail("somebody else is selling that");
  const l = offers(no), at = find(l, to); if (at < 0 || i64At(l, at + 32) != price) fail("that offer was changed or taken back"); const share = cutOf(l, at); keepOffers(no, cutOut(l, at)); fill(TRUST, -held(price, share)); sold(no, to, price, 1, 1, share);
}

// ---------------------------------------------------------------- the hat of the day: when it ends 8, the bid 8, number 4, look 6, whose bid 32
const HAT_AT = name(117), STAGE = 58; let stage: StaticArray<u8> | null = null;
function auction(): StaticArray<u8> { if (!stage) stage = read(HAT_AT, STAGE); return stage!; }
/** Its number 4, and what it looks like 6. */
export function todaysHat(): StaticArray<u8> { const a = auction(), b = new StaticArray<u8>(10); put32(b, 0, i32At(a, 16)); put(b, 4, part(a, 20, 6)); return b; }
/** No two are ever the same. */
function newHat(): void {
  const a = auction(), look = new StaticArray<u8>(6);
  for (let i = 0; i < 50; i++) {
    const r = (what: i32, n: i32, i: i32): i32 => i32(luck(NOBODY, 2000 + i * 8 + what, n)); look[0] = u8(r(0, 8, i)); look[1] = u8(r(1, 5, i)); const c = new StaticArray<i32>(3);
    for (let k = 0; k < 3; k++) { let n = r(2 + k, 10 - k, i); for (let q = 0; q < 10; q++) { let used = false; for (let j = 0; j < k; j++) if (c[j] == q) used = true; if (used) continue; if (n-- == 0) { c[k] = q; break; } } }
    look[2] = u8(c[0]); look[3] = u8(look[1] ? c[1] : c[0]); look[4] = u8(c[2]); look[5] = u8(r(5, 4, i)); if (look[5] == 1 && look[0] != 0 && look[0] != 5) look[5] = 0;
    if (read(name(85, look), 1)[0] == 0) break;
  }
  put32(a, 16, i32At(a, 16) + 1); put(a, 20, look); put64(a, 0, ((time() + 21600) / 86400 + 1) * 86400); put64(a, 8, 0); put(a, 26, NOBODY);
}
export function bid(x: StaticArray<u8>): void {
  const a = auction(), who = caller(), had = i64At(a, 8), n = amount(); if (int(x, 1) != i32At(a, 16) || i32At(a, 16) == 0) fail("that auction is over"); if (had && sameAt(a, 26, who)) fail("you have the highest bid already");
  const need = had ? had + (had * 5 + 99) / 100 : price.now(price.BID); if (need > n) fail("that's not enough to lead"); fill(TRUST, n);
  if (had) { const old = part(a, 26, 32); payFrom(TRUST, old, had); say(44); sWho(old); sWho(who); s32(i32At(a, 16)); s64(had); s64(n); } put64(a, 8, n); put(a, 26, who);
}
export function wear(x: StaticArray<u8>): void { free(); const who = caller(), no = int(x, 1); if (no) yourHat(no, who); const p = person(who); p.worn = no; keepPerson(who); }
/** At the end of a block: the hat, and offers that nobody answered. */
export function evening(): void {
  const a = auction(), b = books(); if (i32At(a, 16) == 0) newHat();
  else if (time() >= i64At(a, 0)) {
    const n = i64At(a, 8), no = i32At(a, 16), who = part(a, 26, 32), look = part(a, 20, 6); say(45); s32(no); sBytes(look); s64(n); sWho(who);
    if (n) { fill(TRUST, -n); const h = new StaticArray<u8>(HAT); put64(h, 0, n); put64(h, 8, n); put32(h, 16, height()); put(h, 20, look); put(h, 26, who); keep(hatKey(no), h); const one = new StaticArray<u8>(1); one[0] = 1; keep(name(85, look), one); }
    newHat();
  }
  for (let i = 0; i < 20 && b.head < b.tail; i++) {
    const key = number(69, b.head), e = read(key, 40); if (height() - i32At(e, 4) < OFFER_LIFE) break; drop(key); b.head++;
    const no = i32At(e, 0), l = offers(no), at = find(l, part(e, 8, 32)); if (at >= 0 && blockOf(l, at) == i32At(e, 4)) { back(l, at, no, 3); keepOffers(no, cutOut(l, at)); }
  }
}
