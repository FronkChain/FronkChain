// The championship on a season's last day: the app next to the same rules in plain form (src/ranch.js), and everything around it that could go wrong.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import * as CP from '../src/checkpoint.js';
import { b58decode, newKey, sha256 } from '../src/crypto.js';
import * as G from '../src/fronkonomy.js';
import * as R from '../src/ranch.js';

const U = C.UNIT, read = f => fs.readFileSync(new URL(`../fronkonomy/${f}.wasm`, import.meta.url)), wasm = read('fronkonomy');
function world(people = 5, over = {}, wasm_ = wasm) {
  const [maker, ...folk] = Array.from({ length: people + 1 }, newKey), chain = new C.Chain({ ...C.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 't', postNetwork: 't' }), games: false, appsFrom: 1, ...over });
  for (const k of folk) { chain.balances.set(k.address, 100_000n * U); chain.supply += 100_000n * U; }
  let time = 1_800_000_000 - 1_800_000_000 % 86400 + 100;
  const w = { chain, folk, maker, op: (k, x) => C.makeOp(k, { amount: 0n, ...x, nonce: x.kind === 'play' ? 0 : x.nonce ?? chain.nonces.get(k.address) ?? 0 }, chain.id, C.FEE, true),
    call: (k, data, amount = 0n) => w.op(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: Buffer.from(data).toString('hex'), amount }), play: (k, data, amount) => w.op(k, { kind: 'play', app: 1, block: chain.height + 1, steps: 1000, most: 100000, data: Buffer.from(data).toString('hex'), amount }),
    go({ ops = [], plays = [], secs = 78, lode = '0' } = {}) {
      const before = time; time += secs; const rng = BigInt(`0x${sha256(`${time}:${chain.height}`).toString('hex').slice(0, 16)}`), n = chain.height + 1, slot = n * 360, round = { id: String(chain.nextRound), time, rng: String(rng), winningSquare: Number(rng % 25n), slot, shut: slot - 60, lode, minted: '0', sol: Array.from({ length: 25 }, (_, i) => String((rng >> BigInt(i)) % 1000n)), miners: [] };
      const posts = [...plays.map((op, i) => ({ type: 'mail', op, time: before + Math.floor(secs * 0.8) - 10 + i % 10 })), ...ops.map(op => ({ type: 'mail', op, time: time - 20 })), ...C.makeSwiftBlocks(maker, round.id, ops, new Set(ops.map(C.opId)), chain.id, true).map(p => ({ ...p, time: time + 9 }))].map(p => ({ ...C.decodePost(C.encodePost(p)), time: p.time })).sort((a, b) => a.time - b.time);
      const made = chain.step(round, posts); w.time = time; round.before = before; round.seed = sha256(`FronkChain app random\nApp: 1\nRound: ${round.id}\nNumber: ${round.rng}`); w.last = round; return { made, round };
    } };
  w.go(); w.go(); const ops = A.piecesOf(wasm_, { open: true }).map((p, i) => C.makeOp(folk[0], { ...p, nonce: i }, chain.id, C.FEE, true)); w.go({ ops }); assert.equal(chain.apps.size, 1, `${ops.length} posts`);
  w.app = A.readApp(chain, 1).address; w.view = (...b) => A.view(chain, 1, Buffer.concat(b.map(x => (typeof x === 'number' ? Buffer.from([x]) : x)))); w.has = k => chain.balance(k.address) + chain.waitingSum(k.address); w.games = () => G.readGames(chain, 1); return w;
}
const fund = (w, n = 200n) => w.go({ ops: [w.op(w.folk[0], { kind: 'transfer', to: w.app, amount: n * U })] });
const failed = made => made.events.filter(e => e.type === 'app failed');
const dice = seed => { let s = seed; const roll = n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; roll.pick = l => l[roll(l.length)]; return roll; };


const n32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; }, note = (letter, x) => `1:${Buffer.concat([Buffer.from(letter), x]).toString('hex')}`;
/** The luck of one fronkling in this round, worked out without the app. */
const luckOf = (round, id) => { const who = Buffer.alloc(32); who.writeInt32LE(id); return (what, n) => Number(sha256(Buffer.concat([round.seed, who, n32(5000 + what)])).readBigUInt64LE(0) % BigInt(n)); };

const SHARE = [25, 18, 13, 10, 8, 7, 6, 5, 4, 4], poke = (w, key, f) => { const b = Buffer.from(w.chain.appData.get(key), 'hex'); f(b); w.chain.appData.set(key, b.toString('hex')); };
const calls = (w, l) => { const nth = new Map(); return w.go({ ops: l.map(([k, o]) => { const n = nth.get(k) ?? 0; nth.set(k, n + 1); return w.op(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor(o), amount: o.amount ?? 0n, nonce: (w.chain.nonces.get(k.address) ?? 0) + n }); }) }).made; };
const book = w => w.games().cup, evs = made => made.events.flatMap(e => G.eventsOf(e.logs ?? [], {}));
/** So many ranches with one trained fronkling each, some points from real fights, on the morning of the season's last day. `extra`: how many have a second one. */
function ranches(n, seed = 5, extra = 0) {
  const w = world(n), r = dice(seed); fund(w, 500n); w.go({ ops: [w.call(w.folk[0], [9])] }); calls(w, w.folk.map(k => [k, { kind: 'egg', amount: R.EGG }])); const egg = k => w.games().nests.get(k.address).eggs[0].no; calls(w, w.folk.map(k => [k, { kind: 'hatch', egg: egg(k) }])); w.go();
  if (extra) { calls(w, w.folk.slice(0, extra).map(k => [k, { kind: 'egg', amount: R.EGG }])); calls(w, w.folk.slice(0, extra).map(k => [k, { kind: 'hatch', egg: egg(k) }])); w.go(); }
  for (const z of w.games().fronklings.values()) poke(w, note('Z', n32(z.id)), b => { b.writeInt32LE(w.chain.height - 6 * R.DAY, 50 * 4); b.writeInt32LE(w.chain.height, 51 * 4); for (let i = 0; i < 6; i++) b.writeInt32LE(120 + r(600), 60 + i * 4); for (let i = 0; i < 13; i++) b.writeInt32LE(r(3) ? 0 : 4 + r(16), 84 + i * 4); b.writeInt32LE(1000, 34 * 4); b.writeInt32LE(1000, 35 * 4); b.writeInt32LE(1000, 36 * 4); b.writeInt32LE(1 + r(3), 39 * 4); });
  w.first = k => w.games().nests.get(k.address).herd[0]; w.plans = new Map();
  for (let t = 0; t < 2; t++) { calls(w, w.folk.map(k => { const plan = Array.from({ length: 6 }, () => r(3)); w.plans.set(k.address, plan); return [k, { kind: 'fight', id: w.first(k), plan, amount: R.ENTRY }]; })); while (w.games().ranch.inArena.length) w.go(); }
  poke(w, note('D', Buffer.alloc(0)), b => b.writeInt32LE(29, 28)); const end = () => w.games().dayEnds; w.until = left => { while (end() - w.time > left + 78) w.go({ secs: Math.min(1500, Math.max(78, end() - w.time - left - 78)) }); }; w.r = r; return w;
}
const luckAt = (round, id) => luckOf(round, id), snap = z => ({ ...z });
/** Plays the whole thing next to the rules in plain form. Returns what came out. */
function follow(w, { secs = () => 78, ops } = {}) {
  let first = null, blocks = 0; while (!first) { const { round } = w.go({ secs: secs() }); if (book(w).state >= 2) first = round; assert.ok(blocks++ < 200); } const c0 = book(w); if (c0.state === 4) return { none: true, c: c0 };
  const n = c0.n, Z = c0.in.map(snap), did = Z.map(() => [0, 0, 0, 0]); let round = first; for (const z of Z) assert.deepEqual([z.energy, z.mood, z.sick, z.nap], [1000, 1000, 0, 0]);
  for (let s = 0; s < R.blocksOf(n); s++) {
    if (s) { const o = ops?.(s); const { made, round: now } = w.go({ secs: secs(), ops: o?.map(([k, x]) => w.op(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor(x), amount: x.amount ?? 0n })) ?? [] }); round = now; if (o) w.heard = failed(made).map(e => e.why); } const c = book(w); assert.equal(c.steps.length, s + 1, 'one step in every block'); const [stage, k] = R.partOf(s, n), was = c.steps[s]; assert.equal(was.time, round.time);
    if (stage % 2 === 0) { const mine = Z.map(z => R.sections(z, stage ? c.down : c.up, k, luckAt(round, z.id))); assert.deepEqual(was.times, mine, `race, ${s}`); mine.forEach((l, i) => { did[i][stage] += l[0][0] + l[1][0]; }); }
    else { const l = R.pairsOf(k, n); assert.deepEqual(was.bouts.map(f => [f.a, f.b]), l); l.forEach(([a, b], i) => { const f = R.fight(Z[a], Z[b], Z[a].plan, Z[b].plan, luckAt(round, Z[a].id), stage === 1), g = was.bouts[i]; assert.deepEqual([g.winner, g.H, g.turns], [f.winner, f.H, f.turns], `fight, ${s}`); did[a][stage] += (f.winner ? 0 : 100_000) + f.left[0]; did[b][stage] += (f.winner ? 100_000 : 0) + f.left[1]; }); }
  }
  const c = book(w), out = R.cupResult(did); assert.equal(c.state, 3); assert.deepEqual(c.in.map(x => [x.did, x.sum, x.won, x.place]), did.map((d, i) => [d, out.points[i], out.won[i], out.place[i]])); assert.deepEqual([...out.place].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1)); return { c, out, Z };
}

test('the championship: ten go up the mountain, exactly as the rules say, and everybody gets their share', { timeout: 600_000 }, () => {
  const w = ranches(13, 5, 3), at = k => w.folk.findIndex(f => f.address === k);
  // Choosing: only those who are in it, only their own, and the last word counts
  w.until(20_000); const best = () => w.games().ranch.best; assert.equal(best().length, 13, 'the list has a few more than ten'); const [top] = best()[0], me = w.folk[at(top)], third = w.folk[at(best()[2][0])], other = w.folk[at(best()[1][0])];
  const why = made => failed(made)[0]?.why ?? null, plan = [2, 2, 1, 0, 1, 1]; assert.match(why(calls(w, [[me, { kind: 'champion', id: w.first(other), plan }]])), /isn't your/); assert.match(why(calls(w, [[me, { kind: 'champion', id: w.first(me), plan: [0, 1, 2, 3, 1, 1] }]])), /no such move/);
  assert.match(why(calls(w, [[w.maker, { kind: 'champion', id: 1, plan }]])) ?? 'only the best', /only the best|enough/); assert.equal(why(calls(w, [[me, { kind: 'champion', id: w.first(me), plan: [0, 0, 0, 0, 0, 0] }]])), null);
  w.until(7200); w.go(); w.go(); let c = book(w); assert.equal(c.state, 1); assert.equal(c.ranking.length, 13); assert.deepEqual([...c.up].sort(), [0, 0, 0, 1, 1, 1, 2, 2, 2, 2]); assert.deepEqual([...c.down].sort(), [0, 0, 1, 1, 1, 3, 3, 3, 3, 3]); assert.deepEqual([c.up[9], c.down[0]], [2, 3]);
  // Points from here on are for the next season, and what's paid in as well
  const ranked = c.ranking, pot = c.pot; assert.equal(best().length, 0); assert.equal(w.games().nests.get(top).points, 0);
  assert.equal(why(calls(w, [[me, { kind: 'champion', id: w.first(me), plan }]])), null, 'still time to think again');
  const gone = w.folk[at(ranked[4][0])]; assert.equal(why(calls(w, [[gone, { kind: 'goodbye', id: w.first(gone) }]])), null); const has2 = w.games().nests.get(gone.address).herd.some(Boolean);
  w.until(3600); const heard = [], { out, Z, c: over } = follow(w, { ops: s => { heard.push(...(w.heard ?? [])); w.heard = null; return s === 3 ? [[me, { kind: 'champion', id: w.first(me), plan: [0, 0, 0, 0, 0, 0] }]] : s === 8 ? [[me, { kind: 'race', id: w.first(me), amount: R.ENTRY }], [other, { kind: 'goodbye', id: w.first(other) }]] : null; } });
  assert.equal(heard.length, 1); assert.match(heard[0], /on their way/); // saying goodbye to one on the mountain, or racing it elsewhere, changes nothing up there
  assert.equal(over.n, 10); assert.deepEqual(Z.find(z => z.owner === top).plan, plan); const l = Z.map(z => z.owner), expect = ranked.map(x => x[0]).filter(a => a !== gone.address || has2).slice(0, 10); assert.deepEqual(l, expect, 'the next one in the ranking takes the place of one without a fronkling');
  assert.deepEqual(Z.find(z => z.owner === third.address).plan, w.plans.get(third.address), 'the last plan it fought with');
  // Before midnight nobody gets anything, and nothing is said. Then all of it at once
  const had = new Map(w.folk.map(k => [k.address, w.has(k)])); let made; do { ({ made } = w.go({ secs: 78 })); if (!evs(made).some(e => e.type === 'champion')) for (const k of w.folk) assert.equal(w.has(k), had.get(k.address)); } while (!evs(made).some(e => e.type === 'champion'));
  const ev = evs(made), champs = ev.filter(e => e.type === 'champion'), cups = ev.filter(e => e.type === 'cup'), got = new Map(); assert.equal(champs.length, 10); assert.equal(cups.length, 10); assert.equal(ev.filter(e => e.type === 'crowned').length, 0);
  champs.forEach((e, i) => { const won = out.place[i] <= 3 ? pot * BigInt([15, 10, 5][out.place[i] - 1]) / 100n : 0n; assert.deepEqual([e.address, e.id, e.place, e.points, BigInt(e.amount)], [Z[i].owner, Z[i].id, out.place[i], out.points[i], won]); got.set(e.address, (got.get(e.address) ?? 0n) + won); });
  cups.forEach((e, i) => { const won = pot * 70n * BigInt(SHARE[i]) / 10_000n; assert.deepEqual([e.address, BigInt(e.amount), e.place], [ranked[i][0], won, i + 1]); got.set(e.address, (got.get(e.address) ?? 0n) + won); });
  const other_ = new Map(ev.filter(e => !['cup', 'champion'].includes(e.type) && e.amount && e.address).map(e => [e.address, BigInt(e.amount)])); for (const k of w.folk) assert.equal(w.has(k) - had.get(k.address), (got.get(k.address) ?? 0n) + (other_.get(k.address) ?? 0n));
  const g = w.games(); for (const [i, z] of Z.entries()) assert.deepEqual(g.fronklings.get(z.id).cups, [{ place: out.place[i], no: 1 }]); assert.equal(g.calendar.season, 2); assert.equal(g.calendar.days, 0); assert.ok(book(w).steps.length === 28, 'the replay stays'); assert.equal(CP.restore(w.chain.genesis, CP.capture(w.chain, 'x')).chain.fingerprint, w.chain.fingerprint, 'and a checkpoint holds all of it');
});
test('fewer than ten, an odd number, and far too few', { timeout: 600_000 }, () => {
  for (const n of [4, 7, 9]) { const w = ranches(n, n); w.until(7200); w.go(); w.go(); w.until(3600); const { c } = follow(w); assert.equal(c.n, n); assert.equal(c.steps.length, R.blocksOf(n)); while (w.games().calendar.season === 1) w.go(); }
  const w = ranches(3, 3); w.until(7200); w.go(); w.go(); w.until(3600); assert.ok(follow(w).none); let made; do ({ made } = w.go()); while (w.games().calendar.season === 1); const cups = evs(made).filter(e => e.type === 'cup'), pot = book(w).pot; assert.deepEqual(cups.map(e => BigInt(e.amount)), SHARE.slice(0, 3).map(x => pot * BigInt(x) / 100n), 'then the ranking gets all of it'); assert.equal(evs(made).filter(e => e.type === 'crowned').length, 3); assert.ok(!evs(made).some(e => e.type === 'champion'));
});
test('rounds that come late, and a chain that slept through the evening: the season waits for its champion', { timeout: 600_000 }, () => {
  let w = ranches(10, 8); w.until(7200); w.go(); w.go(); w.until(3600); const r = dice(4); follow(w, { secs: () => 78 + r(200) }); let i = 0; while (w.games().calendar.season === 1) { w.go(); assert.ok(i++ < 60); }
  w = ranches(10, 9); w.until(9000); w.go({ secs: 9000 + 5000 }); assert.equal(w.games().calendar.season, 1, 'midnight is over, and the season is not'); follow(w); w.go(); if (w.games().calendar.season === 1) w.go(); assert.equal(w.games().calendar.season, 2); const s = w.games().calendar; assert.equal(s.days, 0);
  // And the next season has one of its own
  for (let t = 0; t < 2; t++) { calls(w, w.folk.map(k => [k, { kind: 'fight', id: w.first(k), plan: [0, 1, 2, 2, 1, 0], amount: R.ENTRY }])); while (w.games().ranch.inArena.length) w.go(); } assert.ok(w.games().ranch.best.length >= 9);
  poke(w, note('D', Buffer.alloc(0)), b => b.writeInt32LE(29, 28)); w.until(7200); w.go(); w.go(); assert.equal(book(w).season, 2); assert.equal(book(w).steps.length, 0); w.until(3600); follow(w); while (w.games().calendar.season === 2) w.go(); assert.ok([...w.games().fronklings.values()].some(z => z.cups?.length === 2));
});

/** What Cup TV shows is worked out in the page. Here it is by itself, with what the page gets. */
const TV = (() => { const s = fs.readFileSync(new URL('../src/wallet.html', import.meta.url), 'utf8'), a = s.indexOf('// <cup timeline'), b = s.indexOf('// </cup timeline>'); return new Function(`${s.slice(a, b)}; return { cupPlan, cupAt, cupResult, cupPairs, cupRounds, cupFight, cupTidy, cupLimit, CUP_ROUND, CUP_LATE };`)(); })();
const showOf = (c, upto = c.steps.length) => ({ no: c.season, n: c.n, up: c.up, down: c.down, done: c.state === 3, in: c.in.map((z, i) => ({ i, id: z.id })), steps: c.steps.slice(0, upto).map(s => ({ t: s.time, ...(s.times ? { times: s.times } : { bouts: s.bouts }) })) });
test('Cup TV shows what really happened, never has to stop, and everybody sees the same at the same time', { timeout: 600_000 }, () => {
  for (const [n, late] of [[10, 0], [7, 0], [4, 0], [10, 8]]) {
    const w = ranches(n, 20 + n + late), r = dice(n + late); w.until(7200); w.go(); w.go(); w.until(3600); const { c, out } = follow(w, { secs: () => 76 + r(5 + late) }), all = showOf(c), p = TV.cupPlan(all), R_ = TV.cupRounds(n); for (let k = 0; k < R_; k++) assert.deepEqual(TV.cupPairs(k, n), R.pairsOf(k, n));
    const res = TV.cupResult(all); assert.deepEqual(res.sum, out.points); assert.deepEqual(res.won, out.won); assert.deepEqual(res.rank.map(i => out.place[i]), Array.from({ length: n }, (_, i) => i + 1)); assert.deepEqual(res.P, out.places);
    // At any moment, with only the rounds that were in by then (they take up to fifteen seconds to get here): the same picture as in the replay
    let was = [0, 0]; for (let T = 41; T < p.to[4]; T += 3.7) {
      const have = c.steps.filter(s => s.time - p.A + 15 <= T).length, q = TV.cupPlan(showOf(c, have)), a = TV.cupAt(q, Math.min(T, TV.cupLimit(q, have))), b = TV.cupAt(p, T); assert.deepEqual(a, b, `${n} in it, second ${T}`);
      if (a.s === 1 || a.s === 3) { const x = q.rounds[a.s >> 1][a.k]; assert.ok(x.step < have, 'the round is in before it is shown'); assert.ok(Math.max(...c.steps[x.step].bouts.map(TV.cupFight)) + 3.5 + 18 + 8 <= TV.CUP_ROUND + 13, 'time for the fight, both pages and the next one'); }
      else if (a.s < 4) { const i = a.s >> 1, s = T - q.races[i].go, y = q.races[i].pace.clock(s), z = p.races[i].pace.clock(s); assert.ok(Math.abs(y - z) < 1, `one clock for all: ${y} and ${z}`); if (s > 10 && s < p.races[i].pace.secs - 1) assert.ok(z - was[1] > 5, 'it keeps moving'); assert.ok(z >= was[1] || was[0] !== i, 'and only ahead'); was = [i, z]; }
    }
    for (let have = 1; have < c.steps.length; have++) { const q = TV.cupPlan(showOf(c, have)), [stage, k] = R.partOf(have, n), a = TV.cupAt(q, Math.min(9e9, TV.cupLimit(q, have))); assert.deepEqual([a.s, stage % 2 ? a.k : 0], [stage, stage % 2 ? k : 0], 'nobody runs past what isn’t decided'); }
    const mins = p.to[4] / 60; assert.ok(mins < (late ? 48 : 41), `over after ${mins} minutes`); if (n === 10) console.log(JSON.stringify({ late, stages: p.from.map(x => Math.round(x / 6) / 10), over: Math.round(mins * 10) / 10 }));
  }
});
test('ORE stops for days, in the middle of a day and in the middle of the championship: everything goes on where it was', { timeout: 600_000 }, () => {
  const woke = made => assert.ok(!made.events.some(e => e.type === 'app failed' && !e.address), JSON.stringify(made.events).slice(0, 300));
  let w = ranches(10, 31); poke(w, note('D', Buffer.alloc(0)), b => b.writeInt32LE(11, 28)); calls(w, w.folk.map(k => [k, { kind: 'cast', spot: 0, tile: 3, wide: true, bait: 0, amount: U / 4n }])); calls(w, w.folk.map(k => [k, { kind: 'race', id: w.first(k), amount: R.ENTRY }]));
  for (const gap of [3 * 86_400, 86_400 + 7, 20 * 86_400]) { const was = w.games().calendar.days, { made } = w.go({ secs: gap }); woke(made); for (let i = 0; i < 3; i++) woke(w.go().made); assert.equal(w.games().calendar.days, was + 1, 'days without rounds don’t count'); assert.ok(w.games().dayEnds > w.time); }
  w = ranches(10, 32); w.until(7200); w.go(); w.go(); w.until(3600); let n = 0; const { c } = follow(w, { secs: () => (++n === 9 || n === 3 ? 3 * 86_400 : 78) }), all = showOf(c); assert.equal(TV.cupTidy(all.steps), 2 * (3 * 86_400 - 78)); assert.ok(TV.cupPlan(all).to[4] < 41 * 60, 'Cup TV leaves the wait out'); for (let i = 0; i < 3; i++) woke(w.go().made); assert.equal(w.games().calendar.season, 2);
});

test('a Hard Hat as a picture: the games only remember the number, and a node shows it to everybody while the wallet has it', async t => {
  const w = world(4), [me, miner, you, them] = w.folk, { FronkNode } = await import('../src/node.js'), os = await import('node:os'), dir = fs.mkdtempSync(`${os.tmpdir()}/fronk-face-`); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fund(w, 500n); w.go({ ops: [w.call(w.folk[0], [9])] }); const of = k => w.games().faces.get(k.address);
  assert.equal(failed(calls(w, [[me, { kind: 'face', no: 316 }], [you, { kind: 'face', no: 316 }]])).length, 0); assert.deepEqual([of(me), of(you), of(them)], [316, 316, undefined], 'anybody can claim one');
  for (const bad of [[45, 1], [45, 0, 0, 0, 0], [45, 255, 255, 255, 255], [45, 64, 66, 15, 0]]) assert.match(failed(w.go({ ops: [w.call(them, bad)] }).made)[0]?.why ?? '', /no such Hard Hat|something is missing/); assert.equal(of(them), undefined);
  calls(w, [[me, { kind: 'egg', amount: R.EGG }]]); assert.equal(of(me), 316, 'nothing else touches it');
  { const a = w.chain.apps.get('1').split('|'); a[1] = w.maker.address; w.chain.apps.set('1', a.join('|')); } // (the games are the founder's)
  // A node, and who really has them. The miner's wallet is linked to mine, and it's the one with the Hard Hat.
  const node = new FronkNode({ dir, genesis: w.chain.genesis, ore: {}, postRpc: 'http://127.0.0.1:1', log: () => {} }); node.chain = w.chain; node.latest = BigInt(w.chain.nextRound) - 1n; node.clock = () => w.time; node.wallets = [{ ...me, name: 'Me' }]; const now = Date.now(), held = (no, owner) => node.faces.held.set(no, { owner: owner && owner.address, at: now });
  assert.deepEqual(node.shownFaces(), {}, 'not before it was looked up'); held(316, miner); assert.deepEqual(node.shownFaces(), {}); w.chain.links.set(miner.address, me.address); assert.deepEqual(node.shownFaces(), { [me.address]: 316, [miner.address]: 316 }, 'mine, and not of whoever only says so'); const v = node.view(me.address); assert.deepEqual([v.faces[me.address], v.facesOn, v.wallets[0].face, v.wallets[0].faceGone], [316, false, 316, undefined]);
  held(7, miner); calls(w, [[miner, { kind: 'face', no: 7 }]]); assert.deepEqual(node.shownFaces(), { [me.address]: 316, [miner.address]: 7 }, 'each their own'); held(7, you); assert.deepEqual(node.shownFaces(), { [me.address]: 316 }, 'theirs is sold');
  held(316, you); assert.deepEqual(node.shownFaces(), { [you.address]: 316 }, 'sold to somebody who had picked it'); assert.equal(node.view(me.address).wallets[0].faceGone, true); assert.throws(() => node.prepare({ kind: 'face', from: me.address, no: 316 }), /isn’t in your wallet/); assert.throws(() => node.prepare({ kind: 'face', from: me.address, no: 8 }), /didn’t say/); assert.throws(() => node.prepare({ kind: 'face', from: me.address, no: -1 }), /no such/);
  held(5, me); const op = node.prepare({ kind: 'face', from: me.address, no: 5 }); assert.deepEqual([op.kind, op.data, op.amount], ['call', '2d05000000', 0n]); assert.equal(node.prepare({ kind: 'face', from: me.address, no: 0 }).data, '2d'); calls(w, [[me, { kind: 'face', no: 0 }]]); assert.equal(of(me), undefined, 'taken off');
});
