// The battle in the app next to test/pit.mjs: every monster against every other, with moves and tiles at random.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as B from '../src/battle.js';
import * as C from '../src/chain.js';
import { newKey, sha256 } from '../src/crypto.js';
import * as G from '../src/fronkonomy.js';
import { ROSTER } from '../src/monsters.js';
import { fresh, turnWith } from './pit.mjs';

const U = C.UNIT, wasm = fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url)), KEY = c => `1:${Buffer.from(c).toString('hex')}`;
function world() {
  const maker = newKey(), folk = Array.from({ length: 24 }, newKey), chain = new C.Chain({ ...C.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1 }); for (const k of folk) { chain.balances.set(k.address, 100_000n * U); chain.supply += 100_000n * U; }
  let time = 1_800_000_000 - 1_800_000_000 % 86400 + 100;
  const w = { chain, folk, games: () => G.readGames(chain, 1), op: (k, x) => C.makeOp(k, { amount: 0n, ...x, nonce: x.kind === 'play' ? 0 : chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE, true),
    go(ops = [], plays = []) { const before = time; time = time % 86400 > 80000 ? time + 86400 - time % 86400 + 100 : time + 78; const rng = BigInt(`0x${sha256(`${time}:${chain.height}`).toString('hex').slice(0, 16)}`), slot = (chain.height + 1) * 360, round = { id: String(chain.nextRound), time, rng: String(rng), winningSquare: Number(rng % 25n), slot, shut: slot - 60, lode: '0', minted: '0', sol: Array(25).fill('5'), miners: [] };
      const posts = [...plays.map(op => ({ type: 'mail', op, time: before + 20 })), ...ops.map(op => ({ type: 'mail', op, time: time - 20 })), ...C.makeSwiftBlocks(maker, round.id, ops, new Set(ops.map(C.opId)), chain.id, true).map(p => ({ ...p, time: time + 9 }))].map(p => ({ ...C.decodePost(C.encodePost(p)), time: p.time })).sort((a, b) => a.time - b.time); return { made: chain.step(round, posts), tile: round.winningSquare }; } };
  w.go(); w.go(); w.go(A.piecesOf(wasm, { open: true }).map((p, i) => C.makeOp(folk[0], { ...p, nonce: i }, chain.id, C.FEE, true))); w.go([w.op(folk[0], { kind: 'transfer', to: A.readApp(chain, 1).address, amount: 500n * U })]); w.go([w.op(folk[0], { kind: 'call', app: 1, steps: 3000, most: 100000, data: '09' })]); w.go(); return w;
}
const said = made => { const failed = made.events.find(e => e.type === "app failed"); assert.ok(!failed, JSON.stringify([failed, said.what])); return G.eventsOf(made.events.flatMap(e => e.logs ?? [])); };
const WHOLE = Buffer.from([...Array(25).keys(), 26, ...Array.from({ length: 26 }, (_, i) => 25 + i), ...Array(25).fill(0)]).toString('hex'); // the board as it always was, and everybody new in the pool
/** Writes the battle note: these two, and nobody missing. */
function put(w, on, turn, side = 0) {
  const b = Buffer.alloc(344); b.writeInt32LE(turn, 0); b.writeInt32LE(side, 4); b.writeInt32LE(w.chain.height, 8);
  on.forEach((x, s) => { G.MON.forEach((n, i) => b.writeInt32LE(x[n], 48 + s * 88 + i * 4)); b.writeInt32LE(1, 48 + s * 88 + 84); G.MORE.forEach((n, i) => b.writeInt32LE(n === 'stuck' ? x.stuck + 1 : x[n], 224 + s * 60 + i * 4)); }); w.chain.appData.set(KEY('b'), b.toString('hex')); w.chain.appData.set(KEY('+'), WHOLE);
}

test('every monster fights the way it was designed and balanced', () => {
  const w = world(), red = w.folk.find(k => B.sideOf(k.address) === 0), blue = w.folk.find(k => B.sideOf(k.address) === 1), N = ROSTER.length; let s = 7, turns = 0, turnNo = 1000; const roll = n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }, used = new Set(), seen = new Set();
  for (let g = 0; g < 260; g++) {
    const x = g < 2 * N ? g % N : roll(N), y = (x + 1 + roll(N - 1)) % N; put(w, [fresh(x), fresh(y)], turnNo += 200, g & 1); let mine = { turn: turnNo, side: g & 1, wind: [0, 0], trap: [0, 0], on: [fresh(x), fresh(y)] };
    for (let t = 0; t < 40; t++) {
      const b = w.games().battle; if (B.drawing(b) !== null) break; const can = [0, 1, 2, 3].filter(i => !B.whyNot(b, i)); assert.ok(can.length, 'there is always something to do'); const move = can[roll(can.length)], me = b.side ? blue : red, tiles = G.tilesOf(b, move);
      said.what = [ROSTER[b.on[b.side].m - 6].name, move, b.turn, w.chain.height, b.on.map(q => q.hp)]; const { made, tile } = w.go([], [w.op(me, { kind: 'play', app: 1, block: w.chain.height + 1, steps: 1000, most: 100000, data: G.dataFor({ kind: 'move', turn: b.turn, monster: b.on[b.side].m, move }), amount: U })]), e = said(made).find(q => q.type === 'move'); if (!made.ops.length) continue; assert.ok(e, 'it was played');
      const { b: next, out } = turnWith(() => tiles)(mine, move, tile), what = `${ROSTER[mine.on[mine.side].m].name}: ${ROSTER[mine.on[mine.side].m].moves[move].name} on ${ROSTER[mine.on[1 - mine.side].m].name}, tile ${tile}`; used.add(ROSTER[mine.on[mine.side].m].moves[move].name); e.notes.forEach(q => seen.add(q)); turns++;
      assert.deepEqual(e.tiles, tiles, what); assert.equal(e.lit, out.lit, what); const now = w.games().battle;
      next.on.forEach((q, i) => { const real = now.on[i]; if (q.hp <= 0) { assert.equal(real, null, what); return; } assert.ok(real, `${what}: ${JSON.stringify(q)}`); for (const n of [...G.MON, ...G.MORE]) assert.equal(real[n] - (n === 'm' ? 6 : 0), n === 'stuck' ? q.stuck + 1 : Number(q[n]), `${what}: ${n} of ${ROSTER[q.m].name}`); });
      assert.deepEqual([now.wind, now.trap], [next.wind.map((n, i) => (next.on[i].hp > 0 ? n : 0)), next.trap], what); assert.ok(e.damage >= 0 && e.back >= 0 && e.healed >= 0); if (next.on.some(q => q.hp <= 0)) break; assert.equal(now.side, next.side, what); mine = next;
    }
  }
  console.log(turns, 'turns,', used.size, 'of', N * 4, 'moves,', seen.size, 'of', G.NOTES.length, 'notes. Not seen:', G.NOTES.filter(n => !seen.has(n)).join()); assert.ok(used.size > N * 4 * .97);
});

test('the board and the pool: nobody is ever in two places, and who waited longest comes first most often', () => {
  const w = world(), N = ROSTER.length; let last = null, draws = 0, first = 0, tickets = 0; const waited = [];
  for (let i = 0; i < 900; i++) {
    const g = w.games().battle; if (g.on[0] && g.on[1]) { // somebody falls over
      const b = Buffer.from(w.chain.appData.get(KEY('b')), 'hex'); b.writeInt32LE(1, 48 + 4 + 88 * (1 - g.side)); b.writeInt32LE(0, 48 + 88 * (1 - g.side) + 8); b.writeInt32LE(w.chain.height - 40, 8); w.chain.appData.set(KEY('b'), b.toString('hex')); }
    const before = w.games().battle, { made } = w.go(), e = said(made).find(q => q.type === 'draw'), b = w.games().battle, all = [...b.field.board, ...b.field.pool, ...b.on.filter(Boolean).map(x => x.m)]; assert.equal(all.length, N); assert.equal(new Set(all).size, N, 'everybody is somewhere, once'); assert.equal(b.field.board.length, 25);
    if (e) { draws++; assert.equal(before.field.board[e.tile], e.monster); assert.equal(b.field.board[e.tile], e.next); const at = before.field.pool.indexOf(e.next), n = before.field.pool.length; assert.ok(at >= 0); waited.push(at / (n - 1)); if (at < n / 2) first++; tickets++; }
  }
  const mean = waited.reduce((a, b) => a + b, 0) / waited.length; console.log(draws, 'came in, on average from', (mean * 100).toFixed(0) + '% of the way back,', Math.round(first / tickets * 100) + '% from the front half'); assert.ok(draws > 60); assert.ok(mean < .42);
});

test('a battle from before the pool goes on, and the two who fight leave their tiles', () => {
  const w = world(); put(w, [fresh(3), fresh(20)], 5000); w.chain.appData.delete(KEY('+')); w.chain.appData.set(KEY('b'), w.chain.appData.get(KEY('b')).slice(0, 448)); // the note as it was: 224 bytes
  const old = w.games().battle; assert.equal(old.on[1].clip, 0); assert.equal(old.field, undefined); said(w.go().made); const b = w.games().battle; assert.equal(b.turn, 5000); assert.ok(!b.field.board.includes(9) && !b.field.board.includes(26)); assert.equal(b.field.pool.length, ROSTER.length - 27); assert.equal(b.field.board.filter(m => m >= 31).length, 2);
});

test('news from an app that is newer than this version is passed over', () => {
  assert.deepEqual(G.eventsOf(['c8010203']), []); assert.equal(B.MONSTERS[200].name, 'Somebody new'); assert.equal(B.MONSTERS.length, 57); assert.equal(B.matchup(200, 7), 0); assert.throws(() => { const m = C.decodePost(C.encodePost({ type: 'mail', op: C.makeOp(newKey(), { kind: 'move', turn: 1, monster: 31, move: 0, amount: U, nonce: 0 }, 'x', C.FEE, true) })); if (!m) throw new Error('unclear'); });
});
