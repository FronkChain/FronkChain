// The endless battle between Red and Blue, since REFIGHT_FROM in chain.js. (The rules before that are in
// battle1.js.) Like chain.js: no clock, no network, whole numbers only. The monsters are in monsters.js.
//
// ORE's board of 25 tiles decides everything. When a monster faints, the tile ORE lands on next picks who comes
// in for it, from 25 monsters with a tile each. After that every move lights up some tiles: if ORE lands on a lit
// one it's a full hit, and anywhere else a weak one or a miss. Moves posted before betting closes in an ORE round
// (some seconds before, see movesBy in chain.js) are decided by that round, whose winning tile nobody can know until later. They're read straight from Solana, so
// whoever makes the block can't leave any out.
import { sha256 } from './crypto.js';
import * as first from './battle1.js';
import { LEVEL, ROSTER } from './monsters.js';

export { record, sideOf, SIDES, TURN_BLOCKS } from './battle1.js';
export const MOVE_PRICE = 1_000_000n; // 1 FRONK, destroyed. By the first rules it was 5
export const movePrice = battle => (battle.on ? MOVE_PRICE : first.MOVE_PRICE);
import { record, TURN_BLOCKS } from './battle1.js';
/** How many blocks a team has before its monster goes by itself: two hours, and half an hour since LEAN_FROM. */
export const turnBlocks = chain => (chain.lean(chain.height + 1) ? 23 : TURN_BLOCKS);
const CRITICAL = 150; // % of the usual damage in a round that hits ORE's Motherlode, when everything lands

export const TILES = 25;
/** Tiles that Fronk's blessing adds to every move of a team, while it lasts (see farm.js). */
export const BLESSING = 2;
/** These monsters are numbered from here, so a move for the old rules can never pass for one of these. */
export const NEW = 6;
/** Everybody who ever fought: 0 to 5 by the first rules, from 6 on by these. Old moves and news keep their names this way. */
// A games update may bring monsters that this version has never heard of. They get a stand-in, so that everything else keeps working.
const STRANGER = { name: 'Somebody new', types: [], hp: 300, atk: 100, def: 100, spa: 100, spd: 100, strength: 100, trick: null, about: 'This version doesn’t know it yet. A newer one does.', special: false, moves: Array.from({ length: 4 }, (_, i) => ({ name: `Move ${i + 1}`, tiles: 1, more: 0, hit: 1, miss: 0, shape: null, effect: null, about: 'Something new' })) };
export const MONSTERS = new Proxy([...first.MONSTERS, ...ROSTER], { get: (l, k) => (typeof k === 'string' && k >= l.length && /^\d+$/.test(k) ? STRANGER : l[k]) });
/** How many there were while battle moves were still a kind of action of the chain itself. Only those can be in one. */
export const FIRST_ONES = first.MONSTERS.length + 25;
/** -2 to 2: how well one monster does against another. */
export const matchup = (me, foe) => LEVEL[me - NEW]?.[foe - NEW] ?? 0;

// Shapes on the board: the tiles they light up first, and then the ones they grow into. Moves without one are
// scattered differently every turn. Tiles are numbered 1 to 25 here, row by row, as on the page.
const range = (a, b, by = 1) => Array.from({ length: Math.floor((b - a) / by) + 1 }, (_, i) => a + i * by);
const SHAPES = {
  odd: [...range(1, 25, 2), ...range(2, 24, 2)],
  even: [...range(2, 24, 2), ...range(1, 25, 2)],
  bottom: [23, 22, 24, 21, 25, 18, 17, 19, 16, 20, 13, 12, 14, 11, 15],
  top: [3, 2, 4, 1, 5, 8, 7, 9, 6, 10, 13, 12, 14, 11, 15],
  ring: [8, 12, 14, 18, 7, 9, 17, 19, 3, 11, 15, 23, 13, 2, 4, 22, 24, 6, 10, 16, 20],
  edge: [1, 5, 21, 25, 3, 11, 15, 23, 2, 4, 22, 24, 6, 10, 16, 20, 8, 12, 14, 18, 7, 9, 17, 19, 13],
  middle: [13, 8, 12, 14, 18, 7, 9, 17, 19, 3, 11, 15, 23, 2, 4],
  cross: [13, 7, 9, 17, 19, 1, 5, 21, 25, 8, 12, 14, 18, 3, 11, 15, 23],
  heart: [13, 8, 12, 14, 18, 7, 9, 2, 4, 6, 10, 3, 17, 19, 1, 5],
  sevens: [7, 14, 21, 25, 1, 11, 16, 5],
  cake: [13, 12, 14, 18, 17, 19, 8, 11, 15, 16, 20, 6, 10, 23, 22, 24, 21, 25, 3, 1, 5],
  glass: [3, 2, 4, 8, 13, 18, 23, 1, 5, 7, 9, 22, 24, 6, 10, 12, 14, 21, 25],
  bat: [13, 12, 14, 7, 9, 6, 10, 1, 5, 18, 11, 15, 8, 17, 19, 23],
  grin: [7, 9, 23, 22, 24, 16, 20, 2, 4, 21, 25, 17, 19, 18],
  bone: [13, 12, 14, 11, 15, 6, 10, 16, 20, 1, 5, 21, 25, 8, 18],
  heap: [23, 22, 24, 18, 13, 17, 19, 21, 25, 12, 14, 8, 16, 20, 3],
  blast: [13, 8, 12, 14, 18, 3, 11, 15, 23, 1, 5, 21, 25, 7, 9, 17, 19],
  snake: [13, 12, 14, 6, 20, 2, 24, 3, 23, 4, 22, 5, 21, 1, 25, 11, 15],
  bell: [3, 8, 13, 12, 14, 17, 18, 19, 7, 9, 23, 16, 20, 21, 25],
  coins: [1, 2, 6, 7, 4, 5, 9, 10, 18, 17, 23, 22, 19, 24],
  knight: [2, 4, 6, 10, 16, 20, 22, 24, 13, 8, 12, 14, 18],
  claw: [4, 3, 2, 6, 11, 16, 22, 23, 24, 10, 20, 7, 17, 1, 21, 12],
  wings: [13, 7, 9, 17, 19, 6, 10, 16, 20, 1, 5, 21, 25, 12, 14, 8, 18],
  cap: [3, 8, 13, 18, 2, 4, 7, 9, 6, 10, 23, 1, 5, 22, 24, 11, 15],
  leg: [4, 5, 9, 10, 3, 8, 14, 13, 17, 21, 16, 22, 15, 12, 18],
  barrel: [11, 12, 13, 14, 15, 10, 20, 9, 19, 5, 25, 16, 17, 18, 6, 7, 8],
  icicles: [3, 8, 13, 1, 5, 6, 10, 2, 4, 18, 11, 15, 7, 9, 12, 14],
  bolt: [13, 12, 14, 9, 17, 5, 21, 4, 22, 8, 18, 10, 16],
  geyser: [23, 18, 13, 8, 2, 4, 6, 10, 3, 1, 5, 22, 24, 11, 15, 17, 19],
  tooth: [8, 7, 9, 12, 14, 13, 17, 19, 22, 24, 6, 10, 2, 4, 11, 15],
  feather: [21, 17, 13, 9, 5, 12, 8, 18, 14, 4, 10, 22, 16, 3, 15],
  door: [8, 13, 18, 3, 23, 2, 4, 7, 12, 17, 22, 9, 19, 24, 14, 1, 21],
  links: [13, 7, 19, 2, 1, 6, 11, 12, 3, 8, 14, 15, 18, 20, 23, 24, 25],
  wifi: [23, 13, 12, 14, 3, 2, 4, 6, 10, 18, 1, 5, 11, 15, 22, 24],
  pistol: [7, 8, 9, 6, 10, 11, 12, 13, 16, 17, 21, 22, 14, 15, 1, 2, 3],
  splash: [18, 13, 17, 19, 23, 22, 24, 7, 9, 11, 15, 21, 25, 3, 1, 5],
  left: [...range(1, 21, 5), ...range(2, 22, 5), ...range(3, 23, 5), ...range(4, 24, 5)],
  right: [...range(5, 25, 5), ...range(4, 24, 5), ...range(3, 23, 5), ...range(2, 22, 5)],
};

const WIND = 3, WINDY = 3;   // more tiles, for this many moves
const SOAK = 35, SHELL = 40; // percent of a hit that still gets through a shield, and a shell
const BACK = 38;             // percent of it that a shell sends back
const TRAP = 10, RECOIL = 10, BURN = 6, PRICK = 5, DRAG = 22, SCORCH = 9; // percent of health lost
const HOLE = 15, FLUFF = 13; // percent more damage for every hole, and less for every layer of wool
const ONCE = ['shell', 'bubble', 'bubbleplain', 'under', 'heal', 'cool', 'polish', 'rage', 'wish', 'aim', 'keep', 'stun', 'reload']; // not twice running, or a fight could go on forever

const fresh = m => ({ m, hp: MONSTERS[m].hp, rage: 0, guard: 0, under: 0, burn: 0, haunt: 0, ice: 0, heat: 0, toast: 0, toastIn: 0, pollen: 0, sleep: 0, grow: 0, holes: 0, jam: -1, last: -1, streak: 0, wool: 0, shine: MONSTERS[m].trick === 'shiny' ? 1 : 0, rest: 0 });
/** Turns keep counting from the battle before, so that no old move can be used again. Its knockouts still count, too. */
export const newBattle = (height, old = null) => ({ turn: old ? old.turn + 1 : 1, side: 0, since: height, ko: old ? old.ko : [0, 0], trap: [0, 0], wind: [0, 0], on: [null, null], moves: [] });
/** Who's fighting for a side. Null while ORE picks the next one. */
export const active = (battle, side) => (battle.on ? battle.on[side] : battle.teams[side][0]);
/** The side that ORE picks a monster for next, or null if nobody is missing. */
export const drawing = b => (b.on ? (!b.on[b.side] ? b.side : !b.on[1 - b.side] ? 1 - b.side : null) : null);

/** A move that copies the other monster's last one does what that one does. */
function really(b, move) {
  const me = b.on[b.side], foe = b.on[1 - b.side], m = MONSTERS[me.m].moves[move], other = foe.last >= 0 ? MONSTERS[foe.m].moves[foe.last] : null;
  return m.effect === 'copy' && other && !['copy', 'up'].includes(other.effect) ? { ...other, more: m.more } : m;
}
/** Whether a move can be used this turn. */
/** Since the games after 0.17.3's, Birbshot can't shoot without bullets. */
export const dry = (b, move) => { const me = b.on[b.side], m = MONSTERS[me.m]; return m.trick === 'clip' && !me.clip && !['reload', 'freeze'].includes(m.moves[move].effect); };
/** Why a move can't be used this turn, or null. */
export const whyNot = (b, move, guns = true) => { const me = b.on[b.side]; if (guns && dry(b, move)) return 'Out of bullets'; if (guns && me.stuck && dry(b, me.stuck - 1)) return usable({ ...b, on: b.on.map((x, i) => (i === b.side ? { ...x, stuck: 0 } : x)) }, move) ? null : 'Not twice in a row'; return usable(b, move) ? null : me.stuck ? 'It has to repeat its last move' : me.jam === move ? 'Crashed for this turn' : 'Not twice in a row'; };
export const usable = (b, move) => { const me = b.on[b.side]; if (me.stuck) return me.stuck - 1 === move; return me.jam !== move && !(me.last === move && ONCE.includes(MONSTERS[me.m].moves[move].effect)); };

const mixes = new Map();
function scattered(turn, monster, move) {
  const key = `${turn}:${monster}:${move}`;
  if (!mixes.has(key)) { if (mixes.size > 200) mixes.clear(); mixes.set(key, range(1, TILES).map(t => [sha256(`fronk-tiles:${key}:${t}`).toString('hex'), t]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1])); }
  return mixes.get(key);
}
/** The two rows of the board that are frozen this turn, if any. No move works there. */
export function frozen(b) {
  if (!b.on[b.side]?.ice) return [];
  const rows = scattered(b.turn, 'ice', 0).filter(t => t <= 5).slice(0, 2);
  return range(0, TILES - 1).filter(t => rows.includes(Math.floor(t / 5) + 1));
}
/** The tiles (0 to 24, in order) that a move by whoever's turn it is lights up this turn. Everyone can see them before picking. */
export const tilesOf = (b, move) => tilesWith(b, move, scattered, frozen(b));
/** The same with another order of tiles. */
export function tilesWith(b, move, order, ice) {
  const me = b.on[b.side], foe = b.on[1 - b.side], m = really(b, move);
  if (m.tiles === TILES) return range(0, TILES - 1);
  const better = matchup(me.m, foe.m);
  let n = m.tiles + (b.field && Math.abs(better) === 2 ? Math.trunc(m.more * better * 3 / 4) : m.more * better) + // since there's a pool, the most lopsided ones aren't quite as lopsided
    (b.wind[b.side] ? WIND : 0) + (MONSTERS[me.m].trick === 'grow' ? me.grow : 0) + (me.aim || 0); // only the newest monsters take aim
  if (b.bless?.[b.side] > 0) n += BLESSING;
  if (me.haunt) n = Math.floor(n / 2);
  n = Math.max(1, Math.min(TILES, n));
  const mixed = order(b.turn, me.m, move), shape = m.shape === 'flood' ? (mixed[0] % 2 ? SHAPES.left : SHAPES.right) : SHAPES[m.shape] ?? [];
  return [...new Set([...shape, ...mixed])].slice(0, n).map(t => t - 1).filter(t => !ice.includes(t)).sort((x, y) => x - y);
}
/** How a move lies on the board in an even match: the tiles it always has (or one of two sets of them), and how many tiles in all. */
export const layOf = m => ({ tiles: m.tiles, always: m.tiles === TILES ? [range(0, TILES - 1)] : (m.shape === 'flood' ? [SHAPES.left, SHAPES.right] : [SHAPES[m.shape] ?? []]).map(l => l.slice(0, m.tiles).map(t => t - 1)) });
const beside = (tile, tiles) => tiles.some(t => Math.abs(t % 5 - tile % 5) <= 1 && Math.abs(Math.floor(t / 5) - Math.floor(tile / 5)) <= 1);

/** Health a hit of this power takes, before anything else. */
export function damage(power, me, foe) {
  const a = MONSTERS[me], d = MONSTERS[foe];
  return power && Math.max(1, Math.floor(power * a.strength * 289 * ((a.special ? a.spa : a.atk) + 20) / (((a.special ? d.spd : d.def) + 20) * 10_000)));
}
const part = (n, percent) => Math.floor(n * percent / 100);

/** ORE landed on `tile`: whoever has that number comes in for the side that's missing one. They move first. */
export function drawOne(old, tile) {
  const b = structuredClone(old), side = drawing(b), x = b.on[side] = fresh(NEW + tile), trapped = !!b.trap[side];
  if (trapped) { x.hp -= part(x.hp, TRAP); b.trap[side] = 0; }
  b.side = drawing(b) ?? side; b.moves = [];
  return { battle: b, out: { side, monster: x.m, tile, trapped } };
}

/** Play one turn, with ORE on `tile` (0 to 24, or null if the round had no winner). `lode`: ORE's Motherlode hit. Returns the new battle and what happened. */
export function playTurn(old, move, tile, lode = false) {
  const tiles = tilesOf(old, move), m = really(old, move), b = structuredClone(old), side = b.side, other = 1 - side, me = b.on[side], foe = b.on[other], A = MONSTERS[me.m], D = MONSTERS[foe.m], e = m.effect;
  const lit = lode || tiles.includes(tile), near = !lit && e === 'near' && tile !== null && beside(tile, tiles), notes = [];
  const out = { side, monster: me.m, foe: foe.m, move, ...(A.moves[move].effect === 'copy' && e !== 'copy' && { copied: foe.last }), tile, tiles, lit, near, hit: lit || near || m.miss > 0 || !m.hit, damage: 0, back: 0, healed: 0, burned: 0, toasted: 0, ...(lode && { lode: true }), notes, fainted: [], down: [] };
  const wasUnder = me.under, hurt = (x, n, key) => { n = Math.min(Math.max(x.hp, 0), n); x.hp -= n; out[key] += n; };
  me.guard = 0; me.under = 0; // both are for the one move that comes after them
  if (b.wind[side]) b.wind[side]--;
  if (b.bless?.[side] > 0) b.bless[side]--;
  if (e === 'pry') { foe.guard = 0; foe.rage = 0; foe.wool = 0; foe.shine = 0; b.wind[other] = 0; }
  if (e === 'steal' && (foe.guard || foe.rage || foe.heat || b.wind[other] || foe.grow > 1 || foe.shine || foe.wool)) {
    if (foe.rage || foe.heat > 1 || foe.grow > 1) me.rage = 1;
    if (b.wind[other]) b.wind[side] = WINDY;
    foe.guard = foe.rage = foe.heat = foe.grow = foe.wool = foe.shine = b.wind[other] = 0; notes.push('stole');
  }
  me.streak = me.last === move ? me.streak + 1 : 0; me.last = move; me.jam = -1; me.haunt = 0; me.ice = 0;
  const power = lit ? m.hit : near ? Math.floor((m.hit + m.miss) * 2 / 5) : m.miss, whole = e === 'out' && lit;
  if (e === 'heal') { const was = me.hp; me.hp = Math.min(A.hp, me.hp + part(A.hp, power)); out.healed = me.hp - was; }
  else if (power) {
    let n = whole ? D.hp : damage(power, me.m, foe.m);
    if (me.rage && !whole) n *= 2;
    if (lode && !whole) n = part(n, CRITICAL);
    if (lit) me.rage = 0;
    if (A.trick === 'heat') n = part(n, e === 'vent' ? 60 + 45 * me.heat : 100 + 14 * me.heat);
    if (A.trick === 'wick' && e !== 'out') n = part(n, 100 + Math.floor(70 * (A.hp - me.hp) / A.hp));
    if (A.trick === 'snow') n = part(n, 100 + 25 * Math.min(3, me.streak));
    if (e === 'up' && wasUnder) n = part(n, 190);
    if (e === 'shear') { n = part(n, 100 + 32 * me.wool); me.wool = 0; }
    n = part(n, 100 + HOLE * foe.holes);
    if (e === 'delay') { foe.toast += n; foe.toastIn ||= 2; notes.push('toast'); }
    else {
      if (foe.wool) { n = part(n, 100 - FLUFF * foe.wool); if (lit) foe.wool = 0; }
      if (foe.shine) { n = part(n, 50); foe.shine = 0; }
      if (foe.under) { n = 0; notes.push('dirt'); }
      else if (foe.guard) { if (foe.guard === 2) hurt(me, part(n, BACK), 'back'); n = part(n, foe.guard === 2 ? SHELL : SOAK); foe.guard = 0; }
      hurt(foe, n, 'damage');
      if (out.damage && D.trick === 'thorn') hurt(me, part(A.hp, PRICK), 'back');
    }
  }
  if (A.trick === 'heat') {
    if (e === 'vent') me.heat = 0;
    else if (power && e !== 'cool') { me.heat = Math.min(4, me.heat + 1); if (me.heat === 4) { hurt(me, part(A.hp, SCORCH), 'back'); notes.push('hot'); } }
  }
  if (e === 'drain') { const was = me.hp; me.hp = Math.min(A.hp, me.hp + part(out.damage, 55)); out.healed = Math.max(0, me.hp - was); }
  if (e === 'recoil' && lit) hurt(me, part(A.hp, RECOIL), 'back');
  if (e === 'trap') { b.trap[other] = 1; notes.push('trap'); }
  if (e === 'rage') { me.rage = 1; notes.push('rage'); }
  if (e === 'shell') { me.guard = 2; notes.push('shield'); }
  if (e === 'bubble' || e === 'bubbleplain') { me.guard = 1; notes.push('shield'); }
  if (e === 'cool') { const was = me.hp; me.guard = 1; me.heat = Math.max(0, me.heat - 2); me.hp = Math.min(A.hp, me.hp + part(A.hp, 6)); out.healed = me.hp - was; notes.push('shield'); }
  if (e === 'wind') { b.wind[side] = WINDY; notes.push('wind'); }
  if (e === 'burn') { foe.burn = 1; notes.push('burn'); }
  if (e === 'haunt') { foe.haunt = 1; notes.push('haunt'); }
  if (e === 'freeze') { foe.ice = 1; notes.push('ice'); }
  if (e === 'holes') { foe.holes = Math.min(3, foe.holes + (lit ? 2 : 1)); notes.push('holes'); }
  if (e === 'under') { me.under = 1; notes.push('under'); }
  if (e === 'rest') { me.rest = 1; notes.push('rest'); }
  if (e === 'jam' && foe.last >= 0) { foe.jam = foe.last; notes.push('jam'); }
  if (e === 'polish') { me.shine = 1; notes.push('shine'); }
  if (e === 'pollen' && lit && ++foe.pollen >= 3) { foe.pollen = 0; foe.sleep = 1; }
  if (A.trick === 'grow') me.grow = Math.min(8, me.grow + 1);
  if (A.trick === 'wool') me.wool = Math.min(4, me.wool + 1);
  if (me.toastIn && --me.toastIn === 0) { hurt(me, me.toast, 'toasted'); me.toast = 0; }
  if (me.burn && me.hp > 0) hurt(me, part(A.hp, BURN), 'burned');
  // A wreck drags the other one down with it.
  if (foe.hp <= 0 && D.trick === 'drag') { hurt(me, part(A.hp, DRAG), 'back'); notes.push('drag'); }
  else if (me.hp <= 0 && A.trick === 'drag') { hurt(foe, part(D.hp, DRAG), 'damage'); notes.push('dragged'); }
  for (const s of [other, side]) if (b.on[s].hp <= 0) { b.ko[1 - s]++; out.fainted.push(b.on[s].m); out.down.push(s); b.on[s] = null; b.wind[s] = 0; }
  b.turn++; b.moves = []; b.side = other;
  if (out.down.length) b.side = drawing(b); // ORE picks the next one
  else {
    // Whoever is asleep, or fetching an anvil, misses a turn.
    if (foe.sleep) { foe.sleep = 0; b.side = side; notes.push('asleep'); }
    else if (foe.rest) { foe.rest = 0; b.side = side; notes.push('fetching'); }
    if (b.side === side && me.rest) me.rest = 0; // both missed one, so that's even
  }
  return { battle: b, out };
}

/** Whether ORE's Motherlode hit in this round, which makes everything go well since LEAN_FROM. ORE writes down what it paid. */
export const hitLode = (chain, round) => chain.lean(chain.height + 1) && (round.winningSquare ?? null) !== null && round.lode !== '0';

/** After a round's moves are in: bring in the next monster, play one of the moves, or let the monster go by itself if nobody has for a while. */
export function fight(chain, round, height) {
  const b = chain.battle, tile = round.winningSquare ?? null, luck = (label, n) => Number(BigInt('0x' + sha256(`fronk-battle:${label}:${round.id}:${round.rng}:${b.turn}`).toString('hex')) % BigInt(n));
  if (drawing(b) !== null) {
    if (tile === null) return []; // nobody won that round, so the next one picks
    const { battle, out } = drawOne(b, tile);
    chain.battle = { ...battle, since: height };
    return [{ type: 'draw', ...out }];
  }
  if (!b.moves.length && height - b.since < turnBlocks(chain)) return [];
  let by = null, move;
  if (b.moves.length) [by, move] = b.moves[luck('pick', b.moves.length)];
  else { const hits = MONSTERS[active(b, b.side).m].moves.map((m, i) => (m.hit && m.effect !== 'heal' && usable(b, i) ? i : -1)).filter(i => i >= 0); move = hits[luck('alone', hits.length)]; }
  const { battle, out } = playTurn(b, move, tile, hitLode(chain, round));
  chain.battle = { ...battle, since: height };
  for (const [a] of b.moves) { const [n, ko] = record(chain, a); chain.fighters.set(a, `${n + 1}|${ko + (a === by && out.down.includes(1 - out.side) ? 1 : 0)}`); }
  return [{ type: 'move', turn: b.turn, ...(by && { address: by }), from: b.moves.length, ...out }];
}
