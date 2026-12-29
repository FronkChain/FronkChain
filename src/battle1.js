// The battle's first rules, up to REFIGHT_FROM in chain.js. Every node replays them exactly, so nothing here may change.
// The rules since then are in battle.js. Like chain.js: no clock, no network, whole numbers only.
//
// Moves posted in the first 40 seconds of an ORE round are decided by the random number that round
// ends with, which doesn't exist until later. So nobody can know how a move will go.
// Moves are read straight from Solana, so whoever makes the block can't leave any out.
import { sha256 } from './crypto.js';

export const MOVE_PRICE = 5_000_000n; // 5 FRONK, destroyed
export const TURN_BLOCKS = 92;        // about two hours; then the monster attacks by itself
export const SIDES = ['Red', 'Blue'];
/** Which side somebody fights for: a hash of their address decides. */
export const sideOf = address => sha256(`fronk-side:${address}`)[0] & 1;

// Each move: name, type, power, chance to hit (%), 1 if it's physical, what else it does, how the page describes it.
export const MONSTERS = [
  { name: 'Quarrydrake', side: 0, types: ['Dragon', 'Ground'], hp: 295, atk: 130, def: 95, spa: 80, spd: 85, spe: 102, pct: 95, moves: [
    ['Cave-In', 'Ground', 100, 100, 1, null, 'Big hit'], ['Rock Bite', 'Dragon', 80, 100, 1, null, 'Solid hit'],
    ['War Dig', null, 0, 100, 1, 'rage', 'Doubles its attack until it faints'], ['Gravel Trap', 'Ground', 45, 100, 1, 'trap', 'Small hit, and hurts the next one in']] },
  { name: 'Tidebell', side: 0, types: ['Water', 'Fairy'], hp: 310, atk: 74, def: 74, spa: 126, spd: 116, spe: 60, pct: 105, moves: [
    ['Loud Chime', 'Normal', 90, 100, 0, null, 'Solid hit'], ['Moon Toll', 'Fairy', 95, 100, 0, null, 'Big hit'],
    ['Still Water', null, 0, 100, 0, 'calm', 'Raises its attack and defense until it faints'], ['Quick Splash', 'Water', 40, 100, 1, null, 'Small hit']] },
  { name: 'Rivetle', side: 0, types: ['Bug', 'Steel'], hp: 335, atk: 130, def: 100, spa: 55, spd: 80, spe: 65, pct: 105, moves: [
    ['Rivet Shot', 'Steel', 40, 100, 1, null, 'Small hit'], ['Scuttle', 'Bug', 70, 100, 1, 'dodge', 'Solid hit, and the next hit on it is weaker'],
    ['All In', 'Fighting', 120, 100, 1, 'open', 'Huge hit, but lowers its own defense'], ['Pry Loose', 'Dark', 65, 100, 1, null, 'Solid hit']] },
  { name: 'Gustwyrm', side: 1, types: ['Dragon', 'Flying'], hp: 350, atk: 134, def: 95, spa: 100, spd: 100, spe: 80, pct: 100, moves: [
    ['Tailwind', null, 0, 100, 1, 'boost', 'Raises its attack until it faints'], ['Dive', 'Normal', 80, 100, 1, null, 'Solid hit'],
    ['Landslide', 'Ground', 100, 100, 1, null, 'Big hit'], ['Hot Air', 'Fire', 75, 100, 1, null, 'Solid hit']] },
  { name: 'Sparkoi', side: 1, types: ['Electric', 'Water'], hp: 340, atk: 65, def: 107, spa: 105, spd: 107, spe: 86, pct: 105, moves: [
    ['Flood', 'Water', 110, 80, 0, null, 'Big hit, but can miss'], ['Jolt', 'Electric', 70, 100, 0, 'dodge', 'Solid hit, and the next hit on it is weaker'],
    ['Scald', null, 0, 85, 0, 'burn', 'Burns: weaker physical hits, and health lost every turn'], ['Bubble', null, 0, 100, 0, 'guard', 'Blocks most of the next hit']] },
  { name: 'Sockspook', side: 1, types: ['Ghost', 'Fairy'], hp: 340, atk: 90, def: 80, spa: 50, spd: 105, spe: 96, pct: 100, moves: [
    ['Rough Hug', 'Fairy', 90, 90, 1, null, 'Big hit, but can miss'], ['Cold Toe', 'Ghost', 70, 100, 1, null, 'Solid hit'],
    ['Sneak', 'Ghost', 40, 100, 1, null, 'Small hit'], ['Haunt', null, 0, 100, 1, 'rage', 'Doubles its attack until it faints']] },
].map(m => ({ ...m, moves: m.moves.map(([name, type, power, hits, physical, effect, about]) => ({ name, type, power, hits, physical: !!physical, effect, about })) }));

/** Attack type -> who it's strong (4) or weak (1) against, by monster. Everything else is 2: halves, so 4 doubles. */
const MATCH = {
  Dragon: { 0: 4, 1: 1, 2: 1, 3: 4, 5: 1 }, Fairy: { 0: 4, 2: 1, 3: 4 }, Fire: { 0: 1, 1: 1, 2: 4, 3: 1, 4: 1 }, Water: { 1: 1, 3: 1, 4: 1 }, Electric: { 1: 4 },
  Bug: { 1: 1, 2: 1, 3: 1, 5: 1 }, Fighting: { 1: 1, 3: 1, 5: 1 }, Dark: { 1: 1 }, Normal: { 2: 1, 5: 1 }, Steel: { 2: 1, 4: 1, 5: 4 }, Ground: { 3: 1, 4: 4 }, Ghost: { 5: 4 },
};
export const matchup = (type, monster) => (type ? MATCH[type]?.[monster] ?? 2 : 2);

const fresh = m => ({ m, hp: MONSTERS[m].hp, atk: 0, spa: 0, def: 0, burn: 0, guard: 0, dodge: 0 });
export const newBattle = height => ({ turn: 1, side: 0, since: height, ko: [0, 0], trap: [0, 0], teams: [[0, 1, 2].map(fresh), [3, 4, 5].map(fresh)], moves: [] });
export const active = (battle, side) => battle.teams[side][0];

/** Raised or lowered `n` steps: half as much again of the original for each step up. */
const step = (value, n) => (n >= 0 ? Math.floor(value * (2 + n) / 2) : Math.floor(value * 2 / (2 - n)));
/** `roll` gives the damage's luck in percent (85 to 100), `crit` whether it's half as big again. */
export function damage(move, me, foe, roll, crit) {
  if (!move.power) return 0;
  const a = MONSTERS[me.m], d = MONSTERS[foe.m];
  let attack = step((move.physical ? a.atk : a.spa) + 20, move.physical ? me.atk : me.spa);
  if (move.physical && me.burn) attack = Math.floor(attack / 2);
  const defense = step((move.physical ? d.def : d.spd) + 20, move.physical ? foe.def : foe.spa);
  let n = Math.floor(22 * move.power * attack / defense / 50) + 2;
  if (a.types.includes(move.type)) n = Math.floor(n * 3 / 2);
  n = Math.floor(n * matchup(move.type, foe.m) / 2);
  if (crit) n = Math.floor(n * 3 / 2);
  if (foe.guard) n = Math.floor(n * 35 / 100);
  if (foe.dodge) n = Math.floor(n * 70 / 100);
  return Math.max(1, Math.floor(n * a.pct * roll / 10_000));
}

/** Play one turn. `luck(label, n)` gives a number below n. Returns the new battle and what happened. */
export function playTurn(old, move, luck) {
  const b = structuredClone(old), side = b.side, other = 1 - side, me = active(b, side), foe = active(b, other), m = MONSTERS[me.m].moves[move];
  const out = { side, monster: me.m, foe: foe.m, move, hit: true, damage: 0, crit: false, burned: 0, fainted: [] };
  me.guard = 0; me.dodge = 0;
  out.hit = luck('hit', 100) < m.hits;
  if (out.hit) {
    if (m.power) {
      out.crit = luck('crit', 500) < MONSTERS[me.m].spe;
      out.damage = Math.min(foe.hp, damage(m, me, foe, 85 + luck('roll', 16), out.crit));
      foe.hp -= out.damage;
    }
    if (m.effect === 'rage') me.atk = Math.min(4, me.atk + 2);
    if (m.effect === 'boost') me.atk = Math.min(4, me.atk + 1);
    if (m.effect === 'calm') me.spa = Math.min(3, me.spa + 1);
    if (m.effect === 'open') me.def = Math.max(-2, me.def - 1);
    if (m.effect === 'trap') b.trap[other] = 1;
    if (m.effect === 'burn') foe.burn = 1;
    if (m.effect === 'guard') me.guard = 1;
    if (m.effect === 'dodge') me.dodge = 1;
  }
  if (me.burn) { out.burned = Math.min(me.hp, Math.floor(MONSTERS[me.m].hp / 16)); me.hp -= out.burned; }
  for (const s of [other, side]) {
    const down = active(b, s);
    if (down.hp > 0) continue;
    b.ko[1 - s]++;
    out.fainted.push(down.m);
    b.teams[s] = [...b.teams[s].slice(1), fresh(down.m)]; // back of the line, good as new
    if (b.trap[s]) { const next = active(b, s); next.hp -= Math.floor(MONSTERS[next.m].hp / 10); b.trap[s] = 0; }
  }
  b.turn++; b.side = other; b.moves = [];
  return { battle: b, out };
}

/** After a round's moves are in: play one of them, or let the monster go by itself if nobody has for two hours. */
export function fight(chain, round, height) {
  const b = chain.battle, luck = (label, n) => Number(BigInt('0x' + sha256(`fronk-battle:${label}:${round.id}:${round.rng}:${b.turn}`).toString('hex')) % BigInt(n));
  if (!b.moves.length && height - b.since < TURN_BLOCKS) return [];
  let by = null, move;
  if (b.moves.length) [by, move] = b.moves[luck('pick', b.moves.length)];
  else { const hits = MONSTERS[active(b, b.side).m].moves.map((m, i) => (m.power ? i : -1)).filter(i => i >= 0); move = hits[luck('alone', hits.length)]; }
  const { battle, out } = playTurn(b, move, luck);
  chain.battle = { ...battle, since: height };
  for (const [a] of b.moves) { const [n, ko] = record(chain, a); chain.fighters.set(a, `${n + 1}|${ko + (a === by && out.fainted.includes(out.foe) ? 1 : 0)}`); }
  return [{ type: 'move', turn: b.turn, ...(by && { address: by }), from: b.moves.length, ...out }];
}
/** Moves somebody has submitted, and knockouts their moves landed. */
export const record = (chain, address) => (chain.fighters.get(address) ?? '0|0').split('|').map(Number);
