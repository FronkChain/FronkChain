// The forum, the pixel wall, and what people wear next to their name.
import * as price from "./prices";
import { amount, caller, drop, fail, FRONK, height, i32At, i64At, keep, locked, name, number, part, pay, put, put32, put64, read, signed } from "../builders/lib/fronk";
import { change, costs, fees, free } from "./bank";
import { knockouts } from "./battle";
import { farming } from "./farm";
import { angler } from "./fishing";
import { bodyOf } from "./ranch";
import { byte, int, keepPerson, person, same, sameAt } from "./people";

const FEE: i64 = FRONK / 100;                                       // what every action costs anyway, so a topic is still 1 FRONK in all
const MONTH = 33231, HEAD = 56, MOST_POSTS = 3000;
@unmanaged class Books { posts: i32; first: i32; sweep: i32; kept: i32; artists: i32; none: i32; }
const AT = name(38); let page: StaticArray<u8> | null = null;
function books(): Books { if (!page) page = read(AT, 24); return changetype<Books>(changetype<usize>(page!)); }
export function saveTalk(): void { if (page) keep(AT, page!); }

// ---------------------------------------------------------------- posts: who 32, block 4, topic 4 (0 for a topic), tips 8, newest reply 4, replies 4, and the text
const post_ = (no: i32): StaticArray<u8> => read(number(35, no), HEAD + 560);
const there = (p: StaticArray<u8>): bool => i32At(p, 32) != 0;
function size(p: StaticArray<u8>): i32 { let n = p.length; while (n > HEAD && p[n - 1] == 0) n--; return n; }
/** One line of ordinary text: no line breaks, control characters, or invisible ones that can disguise what's written. */
function plain(t: StaticArray<u8>): void {
  let i = 0, chars = 0, last = 0; const n = t.length; if (n == 0 || n > 560) fail("write something, up to 280 characters");
  while (i < n) {
    const a = i32(t[i]); let c = a, more = 0; if (a >= 0xf0) { c = a & 7; more = 3; } else if (a >= 0xe0) { c = a & 15; more = 2; } else if (a >= 0xc0) { c = a & 31; more = 1; } else if (a >= 0x80) fail("that isn't text");
    if (i + more >= n) fail("that isn't text"); for (let k = 1; k <= more; k++) { const b = i32(t[i + k]); if ((b & 0xc0) != 0x80) fail("that isn't text"); c = c << 6 | (b & 63); }
    if ((more == 1 && c < 0x80) || (more == 2 && c < 0x800) || (more == 3 && (c < 0x10000 || c > 0x10ffff)) || (c >= 0xd800 && c < 0xe000)) fail("that isn't text");
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c == 0xad || c == 0x61c || c == 0x115f || c == 0x1160 || c == 0x180e || c == 0x200b || c == 0x200e || c == 0x200f || (c >= 0x2028 && c <= 0x202f) || (c >= 0x2060 && c <= 0x206f) || c == 0x3164 || c == 0xfeff || c == 0xffa0 || (c >= 0xfff0 && c <= 0xffff)) fail("that has characters the forum can't show");
    if (i == 0 && blank(c)) fail("that starts or ends with a space"); last = c; chars++; i += more + 1;
  }
  if (blank(last)) fail("that starts or ends with a space"); if (chars > 280) fail("write something, up to 280 characters");
}
const blank = (c: i32): bool => c == 0x20 || c == 0xa0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200a) || c == 0x205f || c == 0x3000;
export function post(x: StaticArray<u8>): void {
  const who = caller(), topic = int(x, 1), text = part(x, 5, x.length - 5), b = books(); costs(price.now(topic ? price.REPLY : price.TOPIC) - FEE); plain(text);
  if (topic) { const t = post_(topic); if (!there(t) || i32At(t, 36)) fail("that topic is gone"); put32(t, 48, height()); put32(t, 52, i32At(t, 52) + 1); keep(number(35, topic), part(t, 0, size(t))); }
  const p = new StaticArray<u8>(HEAD + text.length); put(p, 0, who); put32(p, 32, height()); put32(p, 36, topic); put32(p, 48, height()); put(p, HEAD, text); keep(number(35, ++b.posts), p); if (!b.first) b.first = 1; b.kept++;
  const me = person(who); me.posts++; keepPerson(who); fees(amount());
}
export function tip(x: StaticArray<u8>): void { const no = int(x, 1), p = post_(no); if (!there(p)) fail("that post is gone"); if (amount() <= 0) fail("tip something"); if (sameAt(p, 0, caller())) fail("you can't tip yourself"); pay(part(p, 0, 32), amount()); put64(p, 40, i64At(p, 40) + amount()); keep(number(35, no), part(p, 0, size(p))); }
/** Flags are for people with FRONK locked. Pages cover a post once those with more than half of it, and at least three, flagged it. */
const FLAGS = 30;
export function flag(x: StaticArray<u8>): void {
  free(); const no = int(x, 1), who = caller(), on = byte(x, 5), key = number(88, no); if (!there(post_(no))) fail("that post is gone"); if (locked(who) <= 0) fail("only people with FRONK locked can do that");
  const l = read(key, FLAGS * 32); let n = 0, at = -1, least = 0, fewest: i64 = i64.MAX_VALUE; for (; n < FLAGS && !blankAt(l, n * 32); n++) { if (sameAt(l, n * 32, who)) at = n; const has = locked(part(l, n * 32, 32)); if (has < fewest) { fewest = has; least = n; } }
  if (on ? at >= 0 : at < 0) fail(on ? "you already flagged it" : "you haven't flagged it");
  if (on) { if (n == FLAGS) { if (locked(who) <= fewest) fail("thirty people with more FRONK locked flagged it already"); n--; memory.copy(changetype<usize>(l) + least * 32, changetype<usize>(l) + n * 32, 32); } put(l, n * 32, who); n++; }
  else { n--; memory.copy(changetype<usize>(l) + at * 32, changetype<usize>(l) + n * 32, 32); }
  if (n) keep(key, part(l, 0, n * 32)); else drop(key);
}
function blankAt(l: StaticArray<u8>, at: i32): bool { for (let i = 0; i < 32; i += 8) if (i64At(l, at + i)) return false; return true; }
/** A few posts each block: replies last a month, and a topic lasts a month after its newest reply. When it's far too busy, replies go sooner. */
export function sweep(): void {
  const b = books(); for (let i = 0; i < 4 && b.first && b.first <= b.posts; i++) {
    if (b.sweep < b.first || b.sweep > b.posts) b.sweep = b.first; const no = b.sweep++, p = read(number(35, no), HEAD); let gone = !there(p);
    if (!gone) {
      const topic = i32At(p, 36), age = height() - i32At(p, topic ? 32 : 48), old = age > MONTH || (topic && b.kept > MOST_POSTS && age > 1108) || (topic && !there(read(number(35, topic), HEAD)));
      if (old) { drop(number(35, no)); drop(number(88, no)); b.kept--; gone = true; }
    }
    if (gone && no == b.first) b.first++;
  }
}

// ---------------------------------------------------------------- the wall: 100 pieces of ten by ten, with 10 bytes for each pixel: color + 1, artist 4, step 1, block 4
const DAY = 1108;
/** Up to 150 times a square (2 bytes) and a color. They send the most it may cost, and get back what's over. */
export function paint(x: StaticArray<u8>): void {
  const n = (x.length - 1) / 3, who = caller(), me = person(who), b = books(); if (n < 1 || n > 150 || x.length != 1 + n * 3) fail("paint 1 to 150 squares");
  const fresh = me.artist == 0; if (fresh) { me.artist = ++b.artists; keep(number(73, b.artists), who); } me.pixels += n; const artist = me.artist; keepPerson(who);
  const seen = new StaticArray<u8>(10000), sheets = new StaticArray<usize>(100); const each = price.now(price.PIXEL); let cost: i64 = 0;
  for (let i = 0; i < n; i++) {
    const pos = i32(load<u16>(changetype<usize>(x) + 1 + i * 3)), color = x[3 + i * 3]; if (pos >= 10000 || color >= 16) fail("that is outside the wall"); if (seen[pos]) fail("the same square is in there twice"); seen[pos] = 1;
    const r = pos / 100, c = pos % 100, s = r / 10 * 10 + c / 10, key = wall(s); if (!sheets[s]) sheets[s] = changetype<usize>(read(key, 1000));
    const at = sheets[s] + (r % 10 * 10 + c % 10) * 10, had = load<u8>(at) != 0;
    if (had && load<i32>(at + 1) == artist) { cost += each; store<u8>(at, color + 1); continue; }
    const step = had ? max(1, i32(load<u8>(at + 5)) + 1 - (height() - load<i32>(at + 6)) / DAY) : 0; cost += each << min(step, 40); store<u8>(at, color + 1); store<i32>(at + 1, artist); store<u8>(at + 5, u8(min(step, 200))); store<i32>(at + 6, height());
  }
  cost -= FEE; change(cost); for (let s = 0; s < 100; s++) if (sheets[s]) keep(wall(s), changetype<StaticArray<u8>>(sheets[s])); fees(cost);
}
function wall(s: i32): StaticArray<u8> { const b = new StaticArray<u8>(2); b[0] = 37; b[1] = u8(s); return b; }

// ---------------------------------------------------------------- what somebody can wear next to their name, once they have it
/** 1 socks, 2 the hard hat, 3 HaWG, 4 the Shiny Shiba, 5 the Mermaid, 6 Mr Blobby, 7 the belt, 8 a nugget (pages check that one: it depends on ORE), 9 spam, 10 a paintbrush, 11 the seal, 12 the cape, 13 to 16 the ones nobody talks about (`id`: one that hatched before anybody wrote it down). */
function earned(who: StaticArray<u8>, i: i32, id: i32): bool {
  const p = person(who); if (i == 0 || i == 8) return true; if (i == 1) return p.socks != 0; if (i == 2) return p.hard != 0; if (i == 9) return p.posts >= 100; if (i == 10) return p.pixels >= 1000;
  if (i >= 3 && i <= 6) return (angler(who).seen >> (i == 3 ? 31 : i == 4 ? 32 : i == 5 ? 34 : 33) & 1) != 0; if (i == 7) return knockouts(who) >= 100; if (i == 11) return signed(who) >= 100; if (i == 12) return farming(who) >= 99; if (i >= 13 && i <= 16) return (p.myths >> (i - 13) & 1) != 0 || bodyOf(id, who) == i - 8; return false;
}
export function icon(x: StaticArray<u8>): void { free(); const who = caller(), i = byte(x, 1); if (!earned(who, i, x.length == 6 ? int(x, 2) : 0)) fail("you don't have that one"); const p = person(who); p.icon = i + 1; keepPerson(who); }
/** The Hard Hat from ORE Party that somebody shows as their picture: its number, or nothing for none. Who has which one is on Solana, where an app can't look, so everybody's node checks that before it shows it. */
export function face(x: StaticArray<u8>): void { free(); const who = caller(), n = x.length > 1 ? int(x, 1) : 0; if (x.length != 1 && (x.length != 5 || n < 1 || n > 999999)) fail("there is no such Hard Hat"); const p = person(who); p.face = n; keepPerson(who); }
