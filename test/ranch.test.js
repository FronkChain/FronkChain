// The Ranch: the app next to the same rules in plain form (src/ranch.js). Every fronkling, race, fight and millionth of a FRONK has to agree.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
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
/** The rules around the rules: who has what, when races are, and who gets how much. */
class Twin {
  constructor(w) { this.w = w; this.z = new Map(); this.nest = new Map(w.folk.map(k => [k.address, { herd: [0, 0, 0], eggs: [], points: 0 }])); this.store = new Map(); this.tank = new Map(); this.eggs = this.born = 0; this.jobs = []; this.race = { no: 1, at: 0, in: [] }; this.bout = { no: 1, at: 0, in: [] }; this.cup = this.prize = 0n; this.has = new Map(w.folk.map(k => [k.address, w.has(k)])); this.said = []; this.ran = null; }
  get(a, z) { this.has.set(a, this.has.get(a) + z); }
  /** What somebody does. Throws if it isn't allowed. */
  act(a, o, now) {
    const no = why => { throw new Error(why); }, costs = n => { if (o.amount !== n) no('price'); if (this.has.get(a) < n) no('poor'); }, nest = this.nest.get(a), mine = () => { const z = this.z.get(o.id); if (!z || z.gone || z.owner !== a) no('not yours'); return z; }, live = () => { const z = mine(); if (now >= R.lifeEnds(z)) no('over'); this.pass(z, now); return z; };
    if (o.kind === 'egg') { costs(R.EGG); if (nest.eggs.length >= R.NEST) no('full'); nest.eggs.push([++this.eggs, 0]); }
    else if (o.kind === 'hatch') { const i = nest.eggs.findIndex(e => e[0] === o.egg); if (i < 0) no('no egg'); const [, parent] = nest.eggs[i]; costs(parent ? R.HATCH : 0n); const s = nest.herd.indexOf(0); if (s < 0) no('three'); nest.eggs.splice(i, 1); nest.herd[s] = ++this.born; this.jobs.push({ hatch: this.born, parent, by: a }); }
    else if (o.kind === 'nourish') {
      const z = live(); costs(0n); if (z.full >= R.MEALS_FULL) no('full'); if (z.nap) no('asleep'); let food, times = 1, kind = -1;
      if (o.trophy) { const t = this.tank.get(a) ?? [], i = t.findIndex(f => f.no === o.trophy); if (i < 0) no('no fish'); const [f] = t.splice(i, 1); kind = f.kind; food = f.spot < 0 ? 7 : 8 + f.spot; times = 4; if (f.shiny && !z.shiny) { z.shiny = true; this.said.push(['glows', a, z.id]); } }
      else { const s = this.store.get(a), key = o.food; if (!(s.get(key) > 0)) no('out'); s.set(key, s.get(key) - 1); food = key < 8 ? key : key < 18 ? key - 10 : 8 + SPOT[key - 20]; if (key >= 10 && key < 18) times = 4; if (key >= 20) kind = key - 20; }
      R.eat(z, food, times, kind);
    } else if (o.kind === 'cuddle') { const z = live(); costs(0n); if (z.pet && now - z.pet < R.PET_WAIT) no('wait'); if (z.nap) no('asleep'); R.pet(z, now); }
    else if (o.kind === 'drill') { costs(R.DRILL); const z = live(); if (z.nap) no('asleep'); this.jobs.push({ job: R.beginDrill(z, o.stat, o.hard), id: z.id, by: a }); }
    else if (o.kind === 'callit') { costs(U); const z = mine(); if (o.name === 'fuck' || o.name.length < 1) no('name'); z.name = o.name; }
    else if (o.kind === 'race' || o.kind === 'fight') { const z = live(), l = o.kind === 'race' ? this.race.in : this.bout.in; costs(R.ENTRY); if (l.some(x => nest.herd.includes(x.id))) no('one'); if (R.ageOf(z, now) < R.YOUNG) no('young'); if (z.nap || z.sick) no('not now'); l.push({ id: z.id, strength: R.rating(z), plan: o.plan }); if (o.kind === 'fight') z.plan = o.plan; this.prize += R.ENTRY * 60n / 100n; this.cup += R.ENTRY * 20n / 100n; }
    else if (o.kind === 'bed') { const z = live(); costs(0n); if (!!z.nap === o.on) no('already'); z.nap = o.on ? now : 0; }
    else if (o.kind === 'warmmeal' || o.kind === 'medicine') {
      const z = live(), s = this.store.get(a), meal = o.kind === 'warmmeal', ill = R.ILLS[z.sick]; costs(0n); if (meal ? z.nap || (z.warm && now - z.warm < R.DAY) : !z.sick || o.third > 3 || z.tried >> o.third & 1 || SPOT[o.fish] !== ill[2]) no('not now');
      const need = new Map(); for (const k of [20 + o.fish, ...(meal ? [o.first, o.second] : ill[1]), o.third]) need.set(k, (need.get(k) ?? 0) + 1); for (const [k, n] of need) if (!(s.get(k) >= n)) no('out'); for (const [k, n] of need) s.set(k, s.get(k) - n);
      if (meal) R.warmMeal(z, now); else { const what = z.sick, ok = R.medicine(z, o.third); this.said.push(['medicine', a, z.id, what, ok ? 1 : 0]); }
    }
    else if (o.kind === 'goodbye') { costs(0n); const z = mine(), over = now >= R.lifeEnds(z); this.pass(z, over ? R.lifeEnds(z) : now); z.gone = now; z.egg = 0; if (over && z.bond >= R.BOND) { z.egg = ++this.eggs; nest.eggs.push([z.egg, z.id]); } nest.herd[nest.herd.indexOf(z.id)] = 0; this.said.push(['goodbye', a, z.id, z.egg]); }
    this.get(a, -o.amount);
  }
  pass(z, now) { const t = z.temper, ill = z.sick; R.pass(z, now); if (ill && !z.sick) this.said.push(['medicine', z.owner, z.id, ill, 2]); if (!ill && z.sick) this.said.push(['ill', z.owner, z.id, z.sick]); if (z.temper !== t) this.said.push(['grown', z.owner, z.id, z.temper]); }
  wake(round, h) {
    const now = h, tile = round.winningSquare, sure = round.lode !== '0', lode = sure, pts = (a, n) => { this.nest.get(a).points += n; };
    if (!this.race.at) { this.race.at = h + R.EVERY; this.bout.at = h + R.EVERY / 2; }
    for (const j of this.jobs.splice(0)) {
      if (j.hatch) { const L = luckOf(round, j.hatch), z = j.parent ? R.hatchLeft({ ...this.z.get(j.parent), id: j.parent }, L, now) : R.hatchWild(tile % 5, Math.floor(tile / 5), L, now, lode); if (lode) z.shiny = true; Object.assign(z, { id: j.hatch, owner: j.by, name: null, gone: 0, egg: 0 }); this.z.set(z.id, z); this.said.push(['hatched', j.by, z.id]); }
      else { const z = this.z.get(j.id), was = z.sick, gain = R.finishDrill(z, j.job, j.job.squares.includes(tile), luckOf(round, z.id), now, sure); if (z.sick !== was) this.said.push(['ill', z.owner, z.id, z.sick]); this.said.push(['drill', j.by, z.id, gain]); }
    }
    if (h >= this.race.at) {
      const l = [...this.race.in].sort((a, b) => b.strength - a.strength), course = R.course(this.race.no % 4, luckOf(round, 0)), heats = [];
      for (const [at, size] of R.heats(l.length)) {
        const run = l.slice(at, at + size).map(e => { const z = this.z.get(e.id); this.pass(z, Math.min(now, R.lifeEnds(z))); return { z, e }; }), strong = Math.trunc(run.reduce((n, x) => n + x.e.strength, 0) / size); for (let i = size; i < R.LEAST; i++) run.push({ z: R.wild(strong, luckOf(round, -i)), wild: -i });
        for (const x of run) { x.fell = []; x.times = R.run(x.z, course, luckOf(round, x.wild ?? x.z.id), x.fell); x.sum = x.times.reduce((a, b) => a + b, 0); } const order = [...run].sort((a, b) => a.sum - b.sum), pot = R.ENTRY * 60n / 100n * BigInt(size); this.prize -= pot; heats.push(run.map(x => [x.times, x.fell]));
        for (const x of run) if (!x.wild) { const p = order.indexOf(x), a = x.z.owner; x.z.nap = 0; x.z.races++; if (!p) x.z.wins++; x.z.energy = Math.max(0, x.z.energy - R.RACE_TIRES); x.z.mood = Math.min(1000, Math.max(0, x.z.mood + (p < 3 ? 60 : -20))); x.z.points += R.PLACES[p]; pts(a, R.PLACES[p]); const won = pot * [60n, 25n, 15n, 0n, 0n, 0n][p] / 100n; this.get(a, won); this.said.push(['raced', a, x.z.id, p + 1, String(won)]); }
      }
      if (l.length) { this.ran = { no: this.race.no, course, heats }; } this.race = { no: this.race.no + 1, at: h + R.EVERY, in: [] };
    }
    if (h >= this.bout.at) {
      if (this.bout.in.length) {
        const l = this.bout.in.map(e => ({ ...e, strength: Math.trunc(e.strength * (90 + luckOf(round, e.id)(95, 21)) / 100) })).sort((a, b) => b.strength - a.strength), six = n => Array.from({ length: 6 }, (_, i) => Math.trunc(n / 3 ** i) % 3); this.fought = [];
        for (let i = 0; i < l.length; i += 2) {
          const a = this.z.get(l[i].id); this.pass(a, Math.min(now, R.lifeEnds(a))); let b, plan, W = luckOf(round, -99); if (l[i + 1]) { b = this.z.get(l[i + 1].id); this.pass(b, Math.min(now, R.lifeEnds(b))); plan = l[i + 1].plan; } else { b = R.wild(l[i].strength, W); plan = six(W(94, 729)); }
          const r = R.fight(a, b, l[i].plan, plan, luckOf(round, a.id)), pot = R.ENTRY * 60n / 100n * (l[i + 1] ? 2n : 1n); this.prize -= pot; this.fought.push(r);
          for (const [z, s] of [[a, 0], [b, 1]]) if (!z.wild) { const won = r.winner === s, n = R.FIGHT_POINTS[won ? 1 : 0]; z.nap = 0; z.fights++; if (won) { z.victories++; this.get(z.owner, pot); } z.energy = Math.max(0, z.energy - R.FIGHT_TIRES); z.mood = Math.min(1000, Math.max(0, z.mood + (won ? 80 : -40))); z.points += n; pts(z.owner, n); this.said.push(['fought', z.owner, z.id, won, String(won ? pot : 0n)]); }
        }
        this.ended = this.bout.no; this.bout = { no: this.bout.no + 1, at: h + R.EVERY, in: [] };
      } else this.bout.at = h + R.EVERY;
    }
  }
  same(what) {
    const g = this.w.games(); for (const k of this.w.folk) assert.equal(this.w.has(k), this.has.get(k.address), `${what}: FRONK of ${this.w.folk.indexOf(k)}`);
    assert.equal(g.fronklings.size, this.z.size, what); for (const [id, z] of this.z) { const x = { ...g.fronklings.get(id) }, y = { ...z }; delete y.wild; delete x.cups; assert.deepEqual(x, y, `${what}: fronkling ${id}`); }
    for (const [a, n] of this.nest) { const x = g.nests.get(a) ?? { herd: [0, 0, 0], eggs: [], points: 0 }; assert.deepEqual([x.herd, x.eggs.map(e => [e.no, e.parent]), x.points], [n.herd, n.eggs, n.points], `${what}: nest`); }
    assert.equal(g.cupPot, this.cup, `${what}: cup`); assert.equal(g.prizePot, this.prize, `${what}: prizes`); if (g.ranch) assert.deepEqual(g.ranch.inRace.map(x => [x.id, x.strength]), this.race.in.map(x => [x.id, x.strength]), what);
    if (this.ran) { const r = g.races.get(this.ran.no); assert.deepEqual([r.course, r.heats.map(h => h.map(x => [x.times, x.fell]))], [this.ran.course, this.ran.heats], `${what}: the race`); this.ran = null; }
    if (this.fought) { assert.deepEqual(g.bouts.get(this.ended).map(b => [b.winner, b.H, b.turns]), this.fought.map(r => [r.winner, r.H, r.turns]), `${what}: fights`); this.fought = null; }
  }
}
const SPOT = Array.from({ length: 41 }, (_, i) => Number(/^\s*(-?\d+)/.exec(fs.readFileSync(new URL('../fronkonomy/fish.ts', import.meta.url), 'utf8').split('\n').filter(l => / \/\/ \d+ /.test(l))[i])[1]));

const compare = (file, days, all) => {
  const w = world(Number(process.env.PEOPLE ?? 9), {}, read(file)), r = dice(Number(process.env.SEED ?? 77)), t = new Twin(w); fund(w, 500n); w.go({ ops: [w.call(w.folk[0], [9])] }); for (const k of w.folk) t.has.set(k.address, w.has(k));
  const pan = SPOT.map((s, i) => [s, i]).filter(([s, i]) => s >= 0 && [0, 1].includes(Number(fs.readFileSync(new URL('../fronkonomy/fish.ts', import.meta.url), 'utf8').split('\n').filter(l => / \/\/ \d+ /.test(l))[i].split(',')[1]))).map(x => x[1]);
  // Plenty to eat, and a few special fish: put there by hand, because this isn't about farming.
  for (const k of w.folk) { const s = Buffer.alloc(65 * 4), have = new Map(); for (let i = 0; i < 8; i++) { s.writeInt32LE(500, i * 4); have.set(i, 500); s.writeInt32LE(40, (8 + i) * 4); have.set(10 + i, 40); } for (const i of pan) { s.writeInt32LE(300, (24 + i) * 4); have.set(20 + i, 300); } w.chain.appData.set(note('c', b58decode(k.address)), s.toString('hex')); t.store.set(k.address, have);
    const fish = Array.from({ length: 12 }, (_, i) => ({ no: 100 + i, kind: [3, 7, 10, 11, 13, 14, 17, 18, 19][i % 9], shiny: i > 8 })), b = Buffer.alloc(2 + 54 * 12); b.writeUInt16LE(12); fish.forEach((f, i) => { b.writeInt32LE(f.no, 2 + i * 54); b[6 + i * 54] = f.kind; b.writeInt32LE(1000, 7 + i * 54); if (f.shiny) b.writeBigInt64LE(5n, 47 + i * 54); f.spot = SPOT[f.kind]; }); w.chain.appData.set(note('t', Buffer.concat([b58decode(k.address), Buffer.from([0])])), b.toString('hex')); t.tank.set(k.address, fish); }
  const tally = {}, no = {}, steps = {}; let woke = 0, last = w.last;
  const wish = (k, now) => {
    const a = k.address, n = t.nest.get(a), herd = n.herd.filter(Boolean), id = r(25) || !t.z.size ? herd.length ? r.pick(herd) : 1 : 1 + r(t.z.size + 1), z = t.z.get(id), kind = r.pick(['egg', 'hatch', 'hatch', 'nourish', 'nourish', 'nourish', 'cuddle', 'drill', 'drill', 'drill', 'drill', 'race', 'fight', 'callit', 'goodbye', 'bed', 'bed', 'warmmeal', 'medicine', 'medicine']);
    if (kind === 'bed') return { kind, id, on: r(3) === 0, amount: 0n }; if (kind === 'warmmeal') return { kind, id, fish: r.pick(pan), first: r(9), second: 10 + r(9), third: r(8), amount: 0n }; if (kind === 'medicine') return z?.sick || !r(9) ? { kind, id, fish: r(4) ? r.pick(pan.filter(f => SPOT[f] === (R.ILLS[z?.sick || 1][2]))) : r.pick(pan), third: r(5), amount: 0n } : null;
    if (kind === 'egg') return r(4) ? null : { kind, amount: R.EGG - (r(20) ? 0n : 1n) }; if (kind === 'hatch') { const e = n.eggs.length ? r.pick(n.eggs) : [999, 0]; return { kind, egg: e[0], amount: e[1] ? R.HATCH : r(20) ? 0n : 1n }; }
    if (kind === 'nourish') { const s = t.store.get(a), tr = r(12) === 0, l = t.tank.get(a); return tr ? { kind, id, food: 255, trophy: l.length && r(9) ? r.pick(l).no : 55, amount: 0n } : { kind, id, food: r(30) ? r.pick([...s.keys()]) : r(60) + 60, trophy: 0, amount: 0n }; }
    if (kind === 'cuddle') return { kind, id, amount: 0n }; if (kind === 'drill') return r(3) === 0 || !z || z.energy > 300 ? { kind, id, stat: r(6), hard: !!r(2), amount: R.DRILL } : null; if (kind === 'callit') return r(12) ? null : { kind, id, name: r.pick(['Biscuit', 'Fluffy', 'fuck', 'Rex9']), amount: U };
    if (kind === 'race') return { kind, id, amount: R.ENTRY }; if (kind === 'fight') return { kind, id, plan: Array.from({ length: 6 }, () => r(3)), amount: R.ENTRY }; return z && (now >= R.lifeEnds(z) || r(400) === 0) ? { kind, id, amount: 0n } : null;
  };
  const end = w.chain.height + days * R.DAY;
  for (let i = 0; w.chain.height < end; i++) {
    const secs = r(8) ? 78 : 400 + r(1500), acts = []; for (const k of w.folk) { const about = w.folk.indexOf(k); if (r(3 + about) === 0) for (let j = 0; j <= r(3); j++) { const o = wish(k, w.chain.height); if (o) acts.push([k, o]); } }
    const many = new Map(), nth = k => { const n = many.get(k) ?? 0; many.set(k, n + 1); return n; }, price = w.chain.stepsPrice, { made, round } = w.go({ secs, lode: r(60) ? '0' : '5', ops: acts.map(([k, o]) => w.op(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor(o), amount: o.amount, nonce: (w.chain.nonces.get(k.address) ?? 0) + nth(k) })) }), h = w.chain.height;
    t.said = []; t.wake(round, h); const now = h; const runs = made.events.filter(e => (e.type === 'app' || e.type === 'app failed') && e.address), wk = made.events.find(e => e.type === 'app woke'); assert.ok(!made.events.some(e => e.type === 'app failed' && !e.address), JSON.stringify(made.events.find(e => e.type === 'app failed' && !e.address))?.slice(0, 300)); woke = Math.max(woke, wk?.steps ?? 0);
    acts.forEach(([k, o], j) => { const e = runs[j]; assert.equal(e.address, k.address); t.get(k.address, -C.FEE - A.extra({ stepsPrice: price }, e.steps, C.FEE)); let ok = true, why; const had = structuredClone(o.id ? t.z.get(o.id) ?? null : null), said = t.said.length; try { t.act(k.address, o, now); } catch (x) { ok = false; why = x.message; if (x instanceof TypeError || x instanceof RangeError) throw x; if (had) t.z.set(o.id, had); t.said.length = said; } assert.equal(e.type === 'app', ok, `block ${h} ${JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? String(v) : v))}: ${why ?? 'fine'} / ${e.why}`); (ok ? tally : no)[o.kind] = ((ok ? tally : no)[o.kind] ?? 0) + 1; steps[o.kind] = Math.max(steps[o.kind] ?? 0, e.steps); });
    const said = G.eventsOf(made.events.flatMap(e => e.logs ?? []), {}).filter(e => ['glows', 'goodbye', 'grown', 'hatched', 'drill', 'raced', 'fought', 'ill', 'medicine'].includes(e.type)).map(e => [e.type, e.address, e.id, ...{ ill: [e.ill], medicine: [e.ill, e.how], glows: [], hatched: [], goodbye: [e.egg], grown: [e.temper], drill: [e.gain], raced: [e.place, e.amount], fought: [e.won, e.amount] }[e.type]]); assert.deepEqual(said, t.said, `block ${h}: what happened`); for (const [x] of said) tally[x] = (tally[x] ?? 0) + 1; for (const e of said) if (e[0] === 'ill' || e[0] === 'medicine') tally[`${e[0]} ${e.slice(3)}`] = (tally[`${e[0]} ${e.slice(3)}`] ?? 0) + 1;
    if (made.events.some(e => e.type === 'app woke' && G.eventsOf(e.logs ?? [], {}).some(x => x.type === 'cup'))) { t.cup = w.games().cupPot; for (const k of w.folk) t.has.set(k.address, w.has(k)); for (const n of t.nest.values()) n.points = 0; tally.cup = (tally.cup ?? 0) + 1;
      // Everybody who won something: their best one that's still there keeps a cup
      const all = made.events.flatMap(e => G.eventsOf(e.logs ?? [], {})), won = all.filter(x => x.type === 'cup'), crowned = all.filter(x => x.type === 'crowned'), zs = w.games().fronklings; for (const x of won) { const mine = t.nest.get(x.address).herd.filter(id => t.z.get(id)?.points), c = crowned.find(e => e.address === x.address); assert.equal(!!c, mine.length > 0, 'a cup if there is somebody to have it'); if (!c) continue; assert.deepEqual([c.place, c.no], [x.place, x.no]); assert.equal(t.z.get(c.id).points, Math.max(...mine.map(id => t.z.get(id).points))); assert.deepEqual(zs.get(c.id).cups.at(-1), { place: x.place, no: x.no }); tally.crowned = (tally.crowned ?? 0) + 1; }
      assert.equal(crowned.length <= won.length, true); }
    if (i % 7 === 0 || t.ran || t.fought) t.same(`block ${h}`);
  }
  t.same('the end'); console.log(JSON.stringify({ allowed: tally, refused: no, steps, woke, bytes: A.readApp(w.chain, 1).room, gens: Math.max(...[...t.z.values()].map(z => z.gen)), shiny: [...t.z.values()].filter(z => z.shiny).length })); if (all) for (const k of ['egg', 'hatch', 'nourish', 'cuddle', 'drill', 'race', 'fight', 'callit', 'goodbye', 'raced', 'fought', 'grown', 'glows', 'bed', 'warmmeal', 'medicine', 'ill']) assert.ok(tally[k], `${k} never happened`);
};
test('the Ranch in the app is the same as its rules in plain form', { timeout: 1_200_000 }, () => compare('fronkonomy', Number(process.env.DAYS ?? 11), false));

test('an egg that was left behind can be sold, and carries on the family', () => {
  const w = world(3), [a, b, c] = w.folk; fund(w); w.go({ ops: [w.call(a, [9])] });
  const now = (k, o, secs = 78) => { const { made } = w.go({ secs, ops: [w.op(k, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor(o), amount: o.amount ?? 0n })] }); return failed(made)[0]?.why ?? null; }, nest = k => w.games().nests.get(k.address), one = id => w.games().fronklings.get(id);
  assert.equal(now(a, { kind: 'egg', amount: R.EGG }), null); assert.match(now(a, { kind: 'sell', what: 3, item: 1, price: 5_000_000 }), /wild eggs/); assert.equal(now(a, { kind: 'hatch', egg: 1 }), null); w.go(); const z = one(1); assert.ok(z);
  // Fond of its owner, shiny, well trained and well fed: written in by hand, because that takes a month.
  const key = note('Z', n32(1)), was = Buffer.from(w.chain.appData.get(key), 'hex'); was.writeInt32LE(1, 32); for (let i = 0; i < 6; i++) was.writeInt32LE(800, 60 + i * 4); was.writeInt32LE(1000, 136 + 12); w.chain.appData.set(key, was.toString('hex')); assert.equal(one(1).bond, 1000); assert.ok(one(1).shiny);
  assert.equal(now(a, { kind: 'cuddle', id: 1 }), null); const aged = days => { const b = Buffer.from(w.chain.appData.get(key), 'hex'); b.writeInt32LE(w.chain.height - days * R.DAY, 50 * 4); b.writeInt32LE(w.chain.height, 51 * 4); b.writeInt32LE(900, 148); b.writeInt32LE(0, 52 * 4); w.chain.appData.set(key, b.toString('hex')); }; aged(29); assert.equal(now(a, { kind: 'cuddle', id: 1 }), null); aged(30); assert.match(now(a, { kind: 'cuddle', id: 1 }), /goodbye/);
  assert.equal(now(a, { kind: 'goodbye', id: 1 }), null);
  const egg = nest(a).eggs[0]; assert.deepEqual([egg.parent, nest(a).herd], [1, [0, 0, 0]]); assert.match(now(a, { kind: 'goodbye', id: 1 }), /isn't your/);
  // On the market: listed, taken back, listed again, offered for, and sold with 5% off each side.
  const list = () => [...w.games().stalls][0]; assert.equal(now(a, { kind: 'sell', what: 3, item: egg.no, price: 5_000_000 }), null); assert.equal(list()[1].split('|')[1], `${egg.no}:1`); assert.equal(nest(a).eggs.length, 0); assert.match(now(b, { kind: 'hatch', egg: egg.no, amount: R.HATCH }), /don't have/);
  assert.equal(now(a, { kind: 'unsell', listing: Number(list()[0]) }), null); assert.deepEqual(nest(a).eggs, [egg]); assert.equal(now(a, { kind: 'sell', what: 3, item: egg.no, price: 5_000_000 }), null); const no = Number(list()[0]);
  assert.equal(now(c, { kind: 'offer', listing: no, amount: 4_200_000n }), null); const had = w.has(b), sellers = w.has(a), others = w.has(c); assert.equal(now(b, { kind: 'buy', listing: no, amount: 5_250_000n }), null);
  assert.ok(had - w.has(b) >= 5_250_000n && had - w.has(b) < 5_300_000n); assert.equal(w.has(a) - sellers, 4_750_000n); assert.equal(w.has(c) - others, 4_200_000n, 'the offer came back'); assert.deepEqual(nest(b).eggs, [egg]); assert.equal(w.games().stalls.size, 0);
  assert.equal(now(b, { kind: 'hatch', egg: egg.no, amount: R.HATCH }), null); w.go(); const child = one(2); assert.deepEqual([child.parent, child.gen, child.owner], [1, 2, b.address]); assert.ok(child.stats.every(s => s >= 110), 'it starts out with some of what its parent knew');
  // A full nest takes no more, but gets its own back.
  for (let i = 0; i < R.NEST; i++) assert.equal(now(b, { kind: 'egg', amount: R.EGG }), null); assert.match(now(b, { kind: 'egg', amount: R.EGG }), /full/);
});

test('now and then something else comes out of an egg', () => {
  // The odds, with the same luck the app draws from.
  const luck = i => { const h = sha256(`rare ${i}`), at = new Map(); return (what, n) => { if (!at.has(what)) at.set(what, sha256(Buffer.concat([h, n32(what)])).readBigUInt64LE(0)); return Number(at.get(what) % BigInt(n)); }; }, kinds = [0, 0, 0, 0]; let n = 0, best = 0, usual = 0, many = 0;
  const top = z => z.grade.reduce((a, b) => a + b, 0); for (let i = 0; i < 200_000; i++) { const z = R.hatchWild(i % 5, i % 5, luck(i), 0); if (z.body > 4) { n++; kinds[z.body - 5]++; best += top(z); } else { usual += top(z); many++; } }
  assert.ok(n > 140 && n < 260, `${n} in 200,000`); assert.ok(kinds.every(k => k > 30), String(kinds)); assert.ok(Math.abs(best / n - usual / many) < 0.8, 'and no stronger than the others');
  const p = { ...R.hatchWild(0, 0, luck(1), 0), id: 1, body: 6 }; let again = 0; for (let i = 0; i < 20_000; i++) { const z = R.hatchLeft(p, luck(i), 0); if (z.body > 4) { assert.equal(z.body, 6); again++; } } assert.ok(again > 850 && again < 1150, `${again} in 20,000`);
  for (let i = 0; i < 20_000; i++) assert.ok(R.hatchLeft({ ...p, body: 2 }, luck(i), 0).body < 5);
  // And in the app: tries rounds until its luck says so, and holds what comes out next to the plain rules.
  const w = world(1), [a] = w.folk; fund(w); w.go({ ops: [w.call(a, [9])] }); const T = () => w.chain.nonces.get(a.address);
  w.go({ ops: [w.op(a, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor({ kind: 'egg' }), amount: R.EGG })] }); w.go({ ops: [w.op(a, { kind: 'call', app: 1, steps: 3000, most: 100000, data: G.dataFor({ kind: 'hatch', egg: 1 }), amount: 0n })] });
  const at = w.time, h = w.chain.height; let secs = 0; for (let s = 30; s < 40_000 && !secs; s++) { const rng = BigInt(`0x${sha256(`${at + s}:${h}`).toString('hex').slice(0, 16)}`), seed = sha256(`FronkChain app random\nApp: 1\nRound: ${w.chain.nextRound}\nNumber: ${rng}`); if (!luckOf({ seed }, 1)(7, 1000)) secs = s; }
  assert.ok(secs); const { round } = w.go({ secs }); let z = w.games().fronklings.get(1); if (!z) { w.go(); z = w.games().fronklings.get(1); } const x = R.hatchWild(round.winningSquare % 5, Math.floor(round.winningSquare / 5), luckOf(round, 1), w.chain.height); assert.ok(z.body > 4 && z.body < 9); assert.deepEqual([z.body, z.kind, z.grade, z.stats, z.seed], [x.body, x.kind, x.grade, x.stats, x.seed]);
});

test('and so it is in the demo, which is in a hurry: seventy-five days', { timeout: 1_200_000 }, () => { R.hurry(); compare('demo', Number(process.env.LONG ?? 75), true); });
