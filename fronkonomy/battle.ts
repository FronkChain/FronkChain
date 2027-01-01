// The endless battle between Red and Blue. The tile ORE lands on picks who comes in for a monster that fainted, and whether a move hits.
// 25 monsters wait on the board, one on each tile, and the rest in a pool behind it. Whoever comes in to fight leaves a tile free,
// and somebody from the pool takes it: the longer one has waited there, the likelier. Whoever faints goes to the back of the pool.
import * as price from "./prices";
import { caller, drop, FRONK, height, i32At, i64At, keep, lode, more, fail, name, number, put, put32, put64, read, sha256, square } from "../builders/lib/fronk";
import { costs, DAILY, FIGHTS, fill, GROWERS, HARVEST, payFrom, pot, SEASONAL } from "./bank";
import { add, farming, keepStore, SEED_AT, store } from "./farm";
import { angler, baits, keepAngler, MOST_BAIT, setBait } from "./fishing";
import { CITY, good } from "./trip";
import { luck, NOBODY } from "./luck";
import { byte, int, same } from "./people";
import { s32, s64, s8, say, sWho } from "./say";
import * as T from "./tables";

const TILES = 25, WIND = 3, WINDY = 3, SOAK = 35, SHELL = 40, BACK = 38, TRAP = 10, RECOIL = 10, BURN = 6, PRICK = 5, DRAG = 22, SCORCH = 9, HOLE = 15, FLUFF = 13, BLESSING = 2, BLESSED = 25, CRITICAL = 150, AIM = 12, HEARD = 5, DIZZY = 12, SPROUT = 4, TOOTH = 12, LINK = 8, SAVED = 40, FRESH = 7, REGROWN = 3, SHARP = 135, FLAT = 65, RINGS = 170, HOTTER = 160, BULLET = 130, MATE = 40, WAIT = 23, CROWD = 1000;
@unmanaged class Mon { m: i32; hp: i32; rage: i32; guard: i32; under: i32; burn: i32; haunt: i32; ice: i32; heat: i32; toast: i32; toastIn: i32; pollen: i32; sleep: i32; grow: i32; holes: i32; jam: i32; last: i32; streak: i32; wool: i32; shine: i32; rest: i32; on: i32; }
const MON_SIZE = 88;
/** What came with the second half of the monsters. In the note it's behind both of them, so that notes from before still fit. `stuck` is the move plus 1. */
@unmanaged class More { candles: i32; tipsy: i32; dizzy: i32; aim: i32; saved: i32; stuck: i32; sharp: i32; links: i32; beat: i32; seed: i32; numb: i32; teeth: i32; keep: i32; used: i32; clip: i32; }
const MORE_SIZE = 60;
/** Then both monsters. */
@unmanaged class Battle { turn: i32; side: i32; since: i32; moves: i32; }
const HEAD = 16, KO = 16, TRAPS = 24, WINDS = 32, BLESS = 40, MONS = 48, MORES = MONS + 2 * MON_SIZE, SIZE = MORES + 2 * MORE_SIZE, AT = name(98);
let page: StaticArray<u8> | null = null;
function battle(): Battle { if (!page) { page = read(AT, SIZE); const b = changetype<Battle>(changetype<usize>(page!)); if (!b.turn) { b.turn = 1; b.since = height(); } } return changetype<Battle>(changetype<usize>(page!)); }
export function saveBattle(): void { if (page) keep(AT, page!); if (field) keep(FIELD, field!); }
const on = (side: i32): Mon => changetype<Mon>(changetype<usize>(page!) + MONS + side * MON_SIZE);
const extra = (side: i32): More => changetype<More>(changetype<usize>(page!) + MORES + side * MORE_SIZE);
const two = (what: i32, side: i32): i32 => i32At(page!, what + side * 4);
const set = (what: i32, side: i32, n: i32): void => { put32(page!, what + side * 4, n); };
const drawing = (): i32 => { const b = battle(); return !on(b.side).on ? b.side : !on(1 - b.side).on ? 1 - b.side : -1; };
const mon = (m: i32, what: i32): i32 => T.MON[m * 7 + what];
const HP = 0, ATK = 1, DEF = 2, SPA = 3, SPD = 4, STRENGTH = 5, TRICK = 6;
const mv = (m: i32, move: i32, what: i32): i32 => T.MOVE[(m * 4 + move) * 6 + what];
const LIT = 0, MORE = 1, HIT = 2, MISS = 3, SHAPE = 4, EFFECT = 5;
const part = (n: i32, percent: i32): i32 => n * percent / 100;

// ---------------------------------------------------------------- the board and the pool: 25 tiles, how many are waiting, and who, longest first
const FIELD = name(43), FIELD_SIZE = TILES + 1 + T.KINDS;
let field: StaticArray<u8> | null = null;
/** One from the pool. The one at the back has one ticket, the next one two, and so on. */
function fromPool(why: i32): u8 {
  const l = field!, n = i32(l[TILES]); let t = i32(luck(NOBODY, why, n * (n + 1) / 2)), k = 0; while (t >= n - k) { t -= n - k; k++; }
  const m = l[TILES + 1 + k]; for (let i = k; i < n - 1; i++) l[TILES + 1 + i] = l[TILES + 2 + i]; l[TILES + n] = 0; l[TILES] = u8(n - 1); return m;
}
/** The first time, everybody new is in the pool in an order that ORE shuffles, and the two who are fighting leave their tiles. */
function openField(): void {
  if (field) return; const had = read(FIELD, FIELD_SIZE); field = had; if (had[TILES] || had[0] || had[1]) return;
  const rest = T.KINDS - TILES; for (let i = 0; i < TILES; i++) had[i] = u8(i); for (let i = 0; i < rest; i++) had[TILES + 1 + i] = u8(TILES + i); had[TILES] = u8(rest);
  for (let i = rest - 1; i > 0; i--) { const j = i32(luck(NOBODY, 1000 + i, i + 1)), x = had[TILES + 1 + i]; had[TILES + 1 + i] = had[TILES + 1 + j]; had[TILES + 1 + j] = x; }
  for (let s = 0; s < 2; s++) if (on(s).on) { const m = on(s).m; for (let i = 0; i < TILES; i++) if (had[i] == m) { had[i] = fromPool(1100 + s); break; } }
}
function toPool(m: i32): void { openField(); const l = field!, n = i32(l[TILES]); if (n >= T.KINDS) return; l[TILES + 1 + n] = u8(m); l[TILES] = u8(n + 1); }

// ---------------------------------------------------------------- whose side somebody is on: the same as it always was, from their address as people write it
const LETTERS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function written(who: StaticArray<u8>): StaticArray<u8> {
  const d = new StaticArray<u8>(45); let n = 0, zeros = 0; while (zeros < 32 && who[zeros] == 0) zeros++;
  for (let i = zeros; i < 32; i++) { let c = u32(who[i]); for (let j = 0; j < n || c; j++) { if (j == n) n++; c += u32(d[j]) << 8; d[j] = u8(c % 58); c /= 58; } }
  const start = "fronk-side:", out = new StaticArray<u8>(start.length + zeros + n); for (let i = 0; i < start.length; i++) out[i] = u8(start.charCodeAt(i));
  for (let i = 0; i < zeros; i++) out[start.length + i] = 49; for (let i = 0; i < n; i++) out[start.length + zeros + i] = u8(LETTERS.charCodeAt(d[n - 1 - i])); return out;
}
/** A fighter: how many moves, how many knockouts, the last turn they picked one in, and their side plus 1. */
let me: StaticArray<u8> = new StaticArray<u8>(16);
function fighter(who: StaticArray<u8>): void { me = read(name(110, who), 16); if (!i32At(me, 12)) put32(me, 12, 1 + i32(sha256(written(who))[0] & 1)); }
export function knockouts(who: StaticArray<u8>): i32 { return i32At(read(name(110, who), 16), 4); }

// ---------------------------------------------------------------- tiles: bit 0 to 24
let real = 0, realOf = 0;                                          // the move that counts, and whose it is: a copycat does what the other one did last
function really(move: i32): void { const b = battle(), x = on(b.side), foe = on(1 - b.side); real = move; realOf = x.m; if (mv(x.m, move, EFFECT) == T.E_COPY && foe.last >= 0) { const e = mv(foe.m, foe.last, EFFECT); if (e != T.E_COPY && e != T.E_UP) { real = foe.last; realOf = foe.m; } } }
/** Without bullets Birbshot can't shoot: it can only reload, or tell everybody not to move. */
function dry(s: i32, move: i32): bool { const m = on(s).m, e = mv(m, move, EFFECT); return mon(m, TRICK) == T.T_CLIP && !extra(s).clip && e != T.E_RELOAD && e != T.E_FREEZE; }
function usable(move: i32): bool { const s = battle().side, x = on(s), e = mv(x.m, move, EFFECT), stuck = extra(s).stuck; if (dry(s, move)) return false; if (stuck && !dry(s, stuck - 1)) return stuck - 1 == move; return x.jam != move && !(x.last == move && once(e)); }
/** Those can't be done twice running, so nobody can be made to. */
function once(e: i32): bool { return e == T.E_SHELL || e == T.E_BUBBLE || e == T.E_BUBBLEPLAIN || e == T.E_UNDER || e == T.E_HEAL || e == T.E_COOL || e == T.E_POLISH || e == T.E_RAGE || e == T.E_WISH || e == T.E_AIM || e == T.E_KEEP || e == T.E_STUN || e == T.E_RELOAD; }
/** The tiles in an order of their own for each turn, monster and move. Anybody can work it out beforehand: it isn't luck. */
function scattered(turn: i32, m: i32, move: i32): StaticArray<u8> {
  const key = new StaticArray<u64>(TILES), out = new StaticArray<u8>(TILES), q = new StaticArray<u8>(12); put32(q, 0, turn); put32(q, 4, m); put32(q, 8, move);
  // One hash is good for four tiles.
  for (let i = 0; i < TILES; i += 4) { const x = new StaticArray<u8>(16); put(x, 0, q); put32(x, 12, i / 4); const h = sha256(x); for (let j = 0; j < 4 && i + j < TILES; j++) key[i + j] = load<u64>(changetype<usize>(h) + j * 8); }
  for (let i = 0; i < TILES; i++) { let j = i; const k = key[i]; for (; j > 0 && key[j - 1] > k; j--) { key[j] = key[j - 1]; out[j] = out[j - 1]; } key[j] = k; out[j] = u8(i + 1); }
  return out;
}
function frozen(): i32 { const b = battle(); if (!on(b.side).ice) return 0; const s = scattered(b.turn, 99, 0); let bits = 0, n = 0; for (let i = 0; i < TILES && n < 2; i++) if (s[i] <= 5) { bits |= 31 << ((i32(s[i]) - 1) * 5); n++; } return bits; }
export function tilesOf(move: i32): i32 {
  const b = battle(), x = on(b.side), foe = on(1 - b.side); really(move); let n = mv(realOf, real, LIT); if (n == TILES) return (1 << TILES) - 1;
  const more = mv(realOf == x.m && real == move ? x.m : x.m, move, MORE);
  const better = i32(T.LEVEL[x.m * T.KINDS + foe.m]); n += (abs(better) == 2 ? more * better * 3 / 4 : more * better) + extra(b.side).aim + (two(WINDS, b.side) ? WIND : 0) + (mon(x.m, TRICK) == T.T_GROW ? x.grow : 0) + (two(BLESS, b.side) > 0 ? BLESSING : 0);
  if (x.haunt) n = n >= 0 ? n / 2 : (n - 1) / 2; n = max(1, min(TILES, n));
  const mixed = scattered(b.turn, x.m, move); let shape = mv(realOf, real, SHAPE); if (shape == T.FLOOD) shape = mixed[0] % 2 ? T.LEFT : T.RIGHT;
  let bits = 0, got = 0; if (shape) for (let i = T.SHAPE_AT[shape - 1]; i < T.SHAPE_AT[shape] && got < n; i++) { bits |= 1 << (T.SHAPE[i] - 1); got++; }
  for (let i = 0; i < TILES && got < n; i++) { const t = 1 << (mixed[i] - 1); if (!(bits & t)) { bits |= t; got++; } }
  return bits & ~frozen();
}
function beside(tile: i32, bits: i32): bool { for (let t = 0; t < TILES; t++) if (bits >> t & 1 && abs(t % 5 - tile % 5) <= 1 && abs(t / 5 - tile / 5) <= 1) return true; return false; }
function damage(power: i32, a: i32, d: i32): i32 {
  if (!power) return 0; const special = mon(a, SPA) > mon(a, ATK);
  return max(1, i32(i64(power) * mon(a, STRENGTH) * 289 * (mon(a, special ? SPA : ATK) + 20) / (i64(mon(d, special ? SPD : DEF) + 20) * 10000)));
}

// ---------------------------------------------------------------- one turn
const STOLE = 0, TOAST = 1, DIRT = 2, HOT = 3, TRAPPED = 4, RAGE = 5, SHIELD = 6, WINDS_ = 7, BURNS = 8, HAUNTS = 9, ICE = 10, HOLES = 11, UNDER = 12, REST = 13, JAM = 14, SHINE = 15, DRAGS = 16, DRAGGED = 17, ASLEEP = 18, FETCHING = 19,
  LEVELED = 20, SEEDED = 21, NUMBED = 22, PULLED = 23, ENCORE = 24, LOADING = 25, AIMED = 26, HEARS = 27, AGAIN = 28, RETURNED = 29, ROTTED = 30, ONE_TOO_MANY = 31, HIT_ITSELF = 32, PAID_BACK = 33, RINGING = 34, BROKEN = 35, SPORES = 36, CAME_BACK = 37, KEPT_ = 38, MATED = 39, RELOADED = 40, WISHED = 41, HOT_BURN = 42, POPPED = 43;
let notes: StaticArray<u8> = new StaticArray<u8>(24), noted = 0;
function note(x: i32): void { for (let i = 0; i < noted; i++) if (notes[i] == x) return; if (noted < 24) notes[noted++] = u8(x); }
/** Health somebody loses, never more than they had. */
function hurt(x: Mon, n: i32): i32 { n = min(max(x.hp, 0), n); x.hp -= n; return n; }
/** Gets some health back, half as much while it's numb, and says how much. */
function heal(s: i32, n: i32): i32 { const x = on(s), had = x.hp; if (extra(s).numb) n /= 2; x.hp = min(mon(x.m, HP), x.hp + n); return max(0, x.hp - had); }
/** Whether something bad sticks to a monster. To one that composts it doesn't. */
function sticks(s: i32): bool { const x = on(s); if (mon(x.m, TRICK) != T.T_COMPOST) return true; if (x.hp > 0) heal(s, part(mon(x.m, HP), FRESH)); note(ROTTED); return false; }
function comeIn(s: i32, m: i32): void { const x = on(s); memory.fill(changetype<usize>(x), 0, MON_SIZE); memory.fill(changetype<usize>(extra(s)), 0, MORE_SIZE); x.on = 1; x.m = m; x.hp = mon(m, HP); x.jam = x.last = -1; if (mon(m, TRICK) == T.T_SHINY) x.shine = 1; if (mon(m, TRICK) == T.T_CLIP) extra(s).clip = 3; }
let fell = 0;                                                      // the sides whose monster fainted, for whoever picked the move: bit 0 and 1
function playTurn(move: i32, by: StaticArray<u8> | null, crowd: i32): void {
  const b = battle(), side = b.side, other = 1 - side, x = on(side), foe = on(other), y = extra(side), z = extra(other), tile = square(), sure = lode(), turn = b.turn, xm = x.m, fm = foe.m, was = foe.last;
  const tiles = tilesOf(move), e = mv(realOf, real, EFFECT), hit = mv(realOf, real, HIT), miss = mv(realOf, real, MISS), copied = real != move || realOf != xm ? was : -1;
  const lit = sure || (tiles >> tile & 1) != 0, near = !lit && e == T.E_NEAR && beside(tile, tiles), wasUnder = x.under, At = mon(xm, TRICK), Dt = mon(fm, TRICK), Ahp = mon(xm, HP), Dhp = mon(fm, HP);
  let dealt = 0, back = 0, healed = 0, burned = 0, toasted = 0; noted = 0;
  x.guard = 0; x.under = 0; y.keep = 0; y.aim = 0; y.stuck = 0; if (At == T.T_FOLD) y.sharp ^= 1; if (At == T.T_ALARM) y.beat = y.beat % 3 + 1;
  if (two(WINDS, side)) set(WINDS, side, two(WINDS, side) - 1);
  if (two(BLESS, side) > 0) set(BLESS, side, two(BLESS, side) - 1);
  if (e == T.E_PRY) { foe.guard = 0; foe.rage = 0; foe.wool = 0; foe.shine = 0; z.aim = 0; z.keep = 0; set(WINDS, other, 0); }
  if (e == T.E_STEAL && (foe.guard || foe.rage || foe.heat || two(WINDS, other) || foe.grow > 1 || foe.shine || foe.wool || z.candles > 1 || z.links > 1 || z.aim)) {
    if (foe.rage || foe.heat > 1 || foe.grow > 1 || z.candles > 1 || z.links > 1 || z.aim) x.rage = 1;
    if (two(WINDS, other)) set(WINDS, side, WINDY);
    foe.guard = foe.rage = foe.heat = foe.grow = foe.wool = foe.shine = z.candles = z.links = z.aim = 0; set(WINDS, other, 0); note(STOLE);
  }
  x.streak = x.last == move ? x.streak + 1 : 0; x.last = move; x.jam = -1; x.haunt = 0; x.ice = 0;
  const mate = e == T.E_FINISH && lit && foe.hp * 100 <= MATE * Dhp, whole = (e == T.E_OUT && lit) || mate; let power = lit ? hit : near ? (hit + miss) * 2 / 5 : miss; if (mate) note(MATED);
  // These two always hit, and ORE's tile says how hard: by its number, or by its column.
  if (e == T.E_NUMBER) power = 2 * (tile + 1); if (e == T.E_POPS) { power = 9 * (tile % 5 + 1); note(POPPED); }
  const shot = y.clip > 0 && !whole && e != T.E_FREEZE && e != T.E_RELOAD; if (shot) y.clip--; // a miss uses a bullet too
  if (e == T.E_HEAL || e == T.E_DRINK || e == T.E_KEEP || e == T.E_RELOAD) { healed = heal(side, part(Ahp, power)); if (e == T.E_RELOAD) { y.clip = 3; note(RELOADED); } }
  else if (e == T.E_LEVEL && lit) {                               // both end up with the same share of their health
    const mine = x.hp * 1000 / Ahp, theirs = foe.hp * 1000 / Dhp, v = (mine + theirs) / 2, a = max(1, Ahp * v / 1000), d = max(1, Dhp * v / 1000);
    if (a > x.hp) healed = a - x.hp; else back += x.hp - a; if (d < foe.hp) dealt = foe.hp - d; x.hp = a; foe.hp = d; note(LEVELED);
  }
  else if (power) {
    let n = whole ? Dhp : damage(power, xm, fm);
    if (x.rage && !whole) n *= 2;
    if (sure && !whole) n = part(n, CRITICAL);
    if (lit) x.rage = 0;
    if (At == T.T_HEAT) n = part(n, e == T.E_VENT ? 60 + 45 * x.heat : 100 + 14 * x.heat);
    if (At == T.T_WICK && e != T.E_OUT) n = part(n, 100 + 70 * (Ahp - x.hp) / Ahp);
    if (At == T.T_SNOW) n = part(n, 100 + 25 * min(3, x.streak));
    if (At == T.T_FOLD && y.sharp) n = part(n, SHARP);
    if (At == T.T_ALARM && y.beat == 3) { n = part(n, RINGS); note(RINGING); }
    if (At == T.T_LINKS) n = part(n, 100 + LINK * y.links);
    if (shot) n = part(n, BULLET);
    if (e == T.E_WISH) n = part(n, 40 + 28 * y.candles);
    if (e == T.E_SPICY && foe.burn) { n = part(n, HOTTER); note(HOT_BURN); }
    if (y.teeth && !whole) n = part(n, 100 - TOOTH * y.teeth);
    if (e == T.E_UP && wasUnder) n = part(n, 190);
    if (e == T.E_SHEAR) { n = part(n, 100 + 32 * x.wool); x.wool = 0; }
    if (e == T.E_CASH && lit && y.saved) { n += y.saved; y.saved = 0; note(PAID_BACK); }
    n = part(n, 100 + HOLE * foe.holes);
    if (e == T.E_DELAY) { foe.toast += n; if (!foe.toastIn) foe.toastIn = 2; note(TOAST); }
    else {
      const through = e == T.E_PIERCE; if (through) { foe.guard = 0; foe.shine = 0; if (lit) foe.wool = 0; }
      if (foe.wool) { n = part(n, 100 - FLUFF * foe.wool); if (lit) foe.wool = 0; }
      if (foe.shine) { n = part(n, 50); foe.shine = 0; }
      if (Dt == T.T_FOLD && foe.last >= 0 && !z.sharp && !through) n = part(n, FLAT);
      if (foe.under) { n = 0; note(DIRT); }
      else if (foe.guard) { if (foe.guard == 2) back += hurt(x, part(n, BACK)); n = part(n, foe.guard == 2 ? SHELL : SOAK); foe.guard = 0; }
      if (z.keep && n >= foe.hp) { n = foe.hp - 1; note(KEPT_); }
      dealt += hurt(foe, n);
      if (dealt) {
        if (Dt == T.T_THORN) back += hurt(x, part(Ahp, PRICK));
        if (Dt == T.T_BANK) z.saved += part(dealt, SAVED);
        if (Dt == T.T_LINKS && lit && z.links) { z.links = 0; note(BROKEN); }
        if (Dt == T.T_SPORE && sticks(side)) { note(SPORES); if (++x.pollen >= 3) { x.pollen = 0; x.sleep = 1; } }
      }
    }
  }
  if (At == T.T_HEAT) {
    if (e == T.E_VENT) x.heat = 0;
    else if (power && e != T.E_COOL) { x.heat = min(4, x.heat + 1); if (x.heat == 4) { back += hurt(x, part(Ahp, SCORCH)); note(HOT); } }
  }
  if (e == T.E_WISH) { healed += heal(side, part(Ahp, 3 * y.candles)); y.candles = 0; note(WISHED); } else if (At == T.T_CANDLES) y.candles = min(5, y.candles + 1);
  if (At == T.T_LINKS) y.links = min(6, y.links + 1);
  if (At == T.T_SONAR && !lit) { y.aim = HEARD; note(HEARS); }
  if (e == T.E_DRINK) { if (++y.tipsy >= 3) { y.tipsy = 0; y.dizzy = 2; note(ONE_TOO_MANY); } }
  else if (y.dizzy) { y.dizzy--; if (!lit) { back += hurt(x, part(Ahp, DIZZY)); note(HIT_ITSELF); } }
  else if (y.tipsy) y.tipsy--;
  if (e == T.E_DRAIN) healed += heal(side, part(dealt, 55));
  if (e == T.E_RECOIL && lit) back += hurt(x, part(Ahp, RECOIL));
  if (e == T.E_TRAP) { set(TRAPS, other, 1); note(TRAPPED); }
  if (e == T.E_RAGE) { x.rage = 1; note(RAGE); }
  if (e == T.E_SHELL) { x.guard = 2; note(SHIELD); }
  if (e == T.E_BUBBLE || e == T.E_BUBBLEPLAIN) { x.guard = 1; note(SHIELD); }
  if (e == T.E_COOL) { x.guard = 1; x.heat = max(0, x.heat - 2); healed += heal(side, part(Ahp, 6)); note(SHIELD); }
  if (e == T.E_WIND) { set(WINDS, side, WINDY); note(WINDS_); }
  if (e == T.E_BURN && sticks(other)) { foe.burn = 1; note(BURNS); }
  if (e == T.E_HAUNT && sticks(other)) { foe.haunt = 1; note(HAUNTS); }
  if (e == T.E_FREEZE && sticks(other)) { foe.ice = 1; note(ICE); }
  if (e == T.E_HOLES && sticks(other)) { foe.holes = min(3, foe.holes + (lit ? 2 : 1)); note(HOLES); }
  if (e == T.E_UNDER) { x.under = 1; note(UNDER); }
  if (e == T.E_REST) { x.rest = 1; note(REST); }
  if (e == T.E_JAM && foe.last >= 0) { foe.jam = foe.last; note(JAM); }
  if (e == T.E_POLISH) { x.shine = 1; note(SHINE); }
  if (e == T.E_POLLEN && lit && sticks(other) && ++foe.pollen >= 3) { foe.pollen = 0; foe.sleep = 1; }
  if (e == T.E_AIM) { y.aim = AIM; note(AIMED); }
  if (e == T.E_KEEP) { y.keep = 1; note(KEPT_); }
  if (e == T.E_SEED && sticks(other)) { z.seed = 1; note(SEEDED); }
  if (e == T.E_NUMB && sticks(other)) { z.numb = 3; note(NUMBED); }
  if (e == T.E_PULL && z.teeth < 3 && sticks(other)) { z.teeth++; note(PULLED); }
  if (e == T.E_ENCORE && foe.last >= 0 && foe.jam != foe.last && !dry(1 - side, foe.last) && !once(mv(fm, foe.last, EFFECT))) { z.stuck = foe.last + 1; note(ENCORE); }
  if (e == T.E_STUN && lit) { foe.sleep = 1; note(LOADING); }
  if (e == T.E_RETURN && (x.burn || x.holes || x.pollen || y.seed || y.numb || y.teeth)) {
    if (sticks(other)) { foe.burn |= x.burn; foe.holes = max(foe.holes, x.holes); foe.pollen = max(foe.pollen, x.pollen); z.seed |= y.seed; z.numb = max(z.numb, y.numb); z.teeth = max(z.teeth, y.teeth); note(RETURNED); }
    x.burn = x.holes = x.pollen = y.seed = y.numb = y.teeth = 0;
  }
  if (At == T.T_REGROW && x.hp > 0) healed += heal(side, part(Ahp, REGROWN));
  if (At == T.T_GROW) x.grow = min(8, x.grow + 1);
  if (At == T.T_WOOL) x.wool = min(4, x.wool + 1);
  if (x.toastIn && --x.toastIn == 0) { toasted = hurt(x, x.toast); x.toast = 0; }
  if (x.burn && x.hp > 0) burned = hurt(x, part(Ahp, BURN));
  if (y.seed && x.hp > 0) { const n = hurt(x, part(Ahp, SPROUT)); back += n; if (foe.hp > 0) heal(other, n); }
  if (y.numb) y.numb--;
  // One of them comes back once.
  for (let s = 0; s < 2; s++) if (on(s).hp <= 0 && mon(on(s).m, TRICK) == T.T_BACK && !extra(s).used) { const m = on(s).m; comeIn(s, m); extra(s).used = 1; on(s).hp = mon(m, HP) / 4; note(CAME_BACK); }
  if (foe.hp <= 0 && Dt == T.T_DRAG) { back += hurt(x, part(Ahp, DRAG)); note(DRAGS); }
  else if (x.hp <= 0 && At == T.T_DRAG) { dealt += hurt(foe, part(Dhp, DRAG)); note(DRAGGED); }
  fell = 0; for (let i = 0; i < 2; i++) { const s = i ? side : other; if (on(s).hp <= 0) { set(KO, 1 - s, two(KO, 1 - s) + 1); fell |= 1 << s; } }
  b.turn++; b.moves = 0; b.since = height(); b.side = other;
  if (!fell) {
    if (e == T.E_AGAIN && lit) { b.side = side; note(AGAIN); }
    else if (foe.sleep) { foe.sleep = 0; b.side = side; note(ASLEEP); }
    else if (foe.rest) { foe.rest = 0; b.side = side; note(FETCHING); }
    if (b.side == side && x.rest) x.rest = 0; else if (b.side == side && x.sleep) { x.sleep = 0; b.side = other; }
  } else { for (let i = 0; i < 2; i++) { const s = i ? side : other; if (fell >> s & 1) { toPool(on(s).m); on(s).on = 0; set(WINDS, s, 0); } } b.side = drawing(); }
  say(30); s32(turn); s8(by ? 1 : 0); if (by) sWho(by); s32(crowd); s8(side); s8(xm); s8(fm); s8(move); s8(copied); s8(tile); s32(tiles); s8(i32(lit) | i32(near) << 1 | i32(lit || near || miss > 0 || !hit) << 2 | i32(sure) << 3); s32(dealt); s32(back); s32(healed); s32(burned); s32(toasted); s8(fell); s8(noted); for (let i = 0; i < noted; i++) s8(notes[i]);
}
function drawOne(side: i32): void {
  const b = battle(), tile = square(), x = on(side), trapped = two(TRAPS, side); openField(); const m = i32(field![tile]); comeIn(side, m); const next_ = fromPool(25); field![tile] = next_;
  if (trapped) { x.hp -= part(x.hp, TRAP); set(TRAPS, side, 0); }
  const next = drawing(); b.side = next >= 0 ? next : side; b.moves = 0; b.since = height(); say(33); s8(side); s8(tile); s8(m); s8(next_); s8(trapped);
}

// ---------------------------------------------------------------- what people do, and every block
// The day's pot: 30% of every move, and each move is a ticket. "*" says how many there are, since when there's been a pot, and who won the last
// one, how much, out of how many, and when. "*" with a number is who holds that ticket. The next day writes over them.
const POT = name(42), POT_SIZE = 60;
function ticket(who: StaticArray<u8>): void { const p = read(POT, POT_SIZE), n = i32At(p, 0), many = good() == CITY ? 2 : 1; for (let i = 0; i < many; i++) keep(number(42, n + i), who); put32(p, 0, n + many); keep(POT, p); fill(FIGHTS, price.percent(price.now(price.TURN), price.BATTLE)); }
/** At midnight. Without any tickets it waits for the next day. */
export function battleDayOver(): void {
  const p = read(POT, POT_SIZE), n = i32At(p, 0); if (!n || pot(FIGHTS) <= 0) return;
  const who = read(number(42, i32(luck(NOBODY, 24, n))), 32); put(p, 8, who); put64(p, 40, payFrom(FIGHTS, who, pot(FIGHTS))); put32(p, 48, n); put32(p, 52, height()); put32(p, 0, 0); keep(POT, p);
  let mine = 0; for (let i = 0; i < n && more(1000000); i++) if (same(read(number(42, i), 32), who)) mine++;
  // Said like the fishing pot, so that every version of the pages understands it. The big number on top of the tickets says which pot it was.
  say(3); sWho(who); s64(i64At(p, 40)); s64(mine); s64(i64(n) + (i64(1) << 40));
}
/** The turn, the monster (so that nobody plays for one that's gone), and one of its four moves. */
export function move(x: StaticArray<u8>): void {
  costs(price.now(price.TURN)); const b = battle(), who = caller(), n = byte(x, 6); if (int(x, 1) != b.turn) fail("that turn is over"); if (drawing() >= 0) fail("ORE is picking the next monster");
  fighter(who); if (i32At(me, 12) - 1 != b.side) fail("it's the other side's turn"); if (i32(x[5]) != on(b.side).m || n > 3) fail("that monster isn't fighting"); if (!usable(n)) fail("that move can't be used this turn");
  if (i32At(me, 8) == b.turn) fail("you already picked a move this turn"); if (b.moves >= CROWD) fail("too many people this turn");
  put32(me, 8, b.turn); put32(me, 0, i32At(me, 0) + 1); keep(name(110, who), me);
  const m = new StaticArray<u8>(33); put(m, 0, who); m[32] = u8(n); keep(number(118, b.moves), m); b.moves++; ticket(who);
}
/** Whether a monster would try this move by itself: anything that hurts. */
function strikes(m: i32, i: i32): bool { const e = mv(m, i, EFFECT); return e != T.E_HEAL && e != T.E_DRINK && e != T.E_KEEP && e != T.E_RELOAD && usable(i); }
/** Bring in the next monster, play one of the moves, or let the monster go by itself if nobody has for a while. */
export function fight(): void {
  const b = battle(), missing = drawing(); if (missing >= 0) { drawOne(missing); return; }
  const crowd = b.moves, turn = b.turn; if (!crowd && height() - b.since < WAIT) return;
  if (!crowd) { let can = 0; const m = on(b.side).m; if (mon(m, TRICK) == T.T_CLIP && !extra(b.side).clip) for (let i = 0; i < 4; i++) if (mv(m, i, EFFECT) == T.E_RELOAD && usable(i)) { playTurn(i, null, 0); return; } for (let i = 0; i < 4; i++) if (mv(m, i, HIT) && strikes(m, i)) can++; let k = i32(luck(NOBODY, 21, can)); for (let i = 0; i < 4; i++) if (mv(m, i, HIT) && strikes(m, i) && k-- == 0) { playTurn(i, null, 0); break; } return; }
  const p = read(number(118, i32(luck(NOBODY, 20, crowd))), 33), by = new StaticArray<u8>(32), side = b.side; memory.copy(changetype<usize>(by), changetype<usize>(p), 32);
  playTurn(i32(p[32]), by, crowd); if (fell >> (1 - side) & 1) { fighter(by); put32(me, 4, i32At(me, 4) + 1); keep(name(110, by), me); }
  // Now and then a move turns up bait or seeds, paid for out of that move's own FRONK.
  for (let i = 0; i < crowd; i++) { const key = number(118, i), q = read(key, 33), who = new StaticArray<u8>(32); memory.copy(changetype<usize>(who), changetype<usize>(q), 32); drop(key); if (more(2000000) && luck(who, 22, 10) == 0) find(who); }
}
/** Into the pots, as if it had been bought. Never more than what that move brought in and the battle's own pot left over. */
function pays(n: i64, day: i32, season: i32): void { n = min(n, price.now(price.TURN) * (95 - price.now(price.BATTLE)) / (price.now(price.DAY) + price.now(price.SEASON))); fill(day, price.percent(n, price.DAY)); fill(season, price.percent(n, price.SEASON)); }
function find(who: StaticArray<u8>): void {
  const roll = i32(luck(who, 23, 100));
  if (roll >= 60) { const lv = farming(who); let can = 0; while (can < 8 && T.CROP[can * 3] <= lv) can++; const c = i32(luck(who, 24, can)); store(who); add(SEED_AT + c, 1); keepStore(who); pays(price.now(price.SEEDS + c), HARVEST, GROWERS); say(32); sWho(who); s8(100 + c); return; }
  const i = roll < 30 ? 0 : 1 + i32(luck(who, 24, 5)), a = angler(who); if (baits(a, i) >= MOST_BAIT) return; setBait(a, i, baits(a, i) + 1); keepAngler(who); pays(price.now(price.BAIT) * max(i, 1), DAILY, SEASONAL); say(32); sWho(who); s8(i);
}
/** Fronk's blessing, for the team of whoever cooked. */
export function canBless(who: StaticArray<u8>): bool { fighter(who); return page != null && two(BLESS, i32At(me, 12) - 1) <= 0; }
export function blessed(who: StaticArray<u8>): i32 { fighter(who); const s = i32At(me, 12) - 1; set(BLESS, s, BLESSED); return s; }
/** For pages: what each of the four moves lights up this turn, and the frozen tiles. */
export function board(): StaticArray<u8> { const out = new StaticArray<u8>(20); if (drawing() >= 0) return out; for (let i = 0; i < 4; i++) put32(out, i * 4, tilesOf(i)); put32(out, 16, frozen()); return out; }
export function openBattle(): void { battle(); openField(); const p = read(POT, POT_SIZE); if (!i32At(p, 4)) { put32(p, 4, height()); keep(POT, p); } }
