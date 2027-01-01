// Fronkonomy, the app, next to the games it was made from. Both get the same actions and the same luck, and have to agree on everything:
// what's allowed and what isn't, every fish, crop, move, post and pixel, and every millionth of a FRONK.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as A from '../src/apps.js';
import * as C from '../src/chain.js';
import { b58decode, b58encode, newKey, sha256 } from '../src/crypto.js';
import * as G from '../src/fronkonomy.js';

const U = C.UNIT, POND = U / 10n, src = path.dirname(fileURLToPath(new URL('../src/x', import.meta.url))), wasm = fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url));
/** The old rules, word for word, except that they ask the same luck as the app does, and draw lots in the order people came. */
async function oldRules() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-old-')); fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const f of fs.readdirSync(src)) if (f.endsWith('.js')) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  const DRAW = "\nimport { b58decode as key_, sha256 as sha_ } from './crypto.js';\nconst draw = (round, who, what, n) => { const i = Buffer.alloc(4); i.writeInt32LE(what); return Number(sha_(Buffer.concat([round.seed, who ? key_(who) : Buffer.alloc(32), i])).readBigUInt64LE(0) % BigInt(n)); };\n";
  const swap = (f, pairs) => { const p = path.join(dir, f); let s = fs.readFileSync(p, 'utf8'); for (const [a, b] of pairs) { const was = a instanceof RegExp ? a.exec(s)?.[0] : a; assert.ok(was && s.includes(was), `${f}: ${a}`); s = s.replace(was, () => b); } fs.writeFileSync(p, s.includes(DRAW) ? s : s + DRAW); };
  swap('fishing1.js', [['[...chain.scores].sort(([a], [b]) => (a < b ? -1 : 1))', '[...chain.scores]'], [/Number\(BigInt\(`0x\$\{sha256\(`fronk-pot[^\n]*?% BigInt\(total\)\)/, 'draw(round, null, 9, total)']]);
  swap('fishing.js', [['const BUILT_IN = true', 'const BUILT_IN = false'], [/const luck = \(what, n\) =>[^\n]*/, "const luck = (what, n) => draw(round, address, { bite: 1, junk: 2, which: 3, fish: 4, size: 5, lunker: 6 }[what] ?? 100 + Number(what.split(' ')[1]), n);"], [/const h = sha256\(`fronk-day[^\n]*?\);/, ''], ['h[0] % WEATHER.length', 'draw(round, null, 7, 6)'], ['h[1] % SPOTS.length', 'draw(round, null, 8, 5)']]);
  swap('farm.js', [[/const luck = \(round, what, n\)[^\n]*/, `const luck = (round, what, n) => { const [w, ...x] = what.split(' '), simple = { fish: 30, crop: 31, 'fish 2': 32, 'crop 2': 33, 'harvest pot': 34 }[what];
    if (simple) return draw(round, null, simple, n); if (w === 'hat') return draw(round, null, 2000 + Number(x[0]) * 8 + ({ shape: 0, pattern: 1, charm: 5 }[x[1]] ?? 2 + Number(x[2])), n); if (w === 'golden') return draw(round, x[1], 1 << 30 | Number(x[0]) << 16 | Number(x[2]) << 8 | Number(x[3]), n);
    if (w === 'burn') return draw(round, x[1], 1 << 29 | Number(x[0]), n); if (w === 'bless') return draw(round, x[1], 1 << 28 | Number(x[0]), n); if (w === 'drop') return draw(round, x.at(-1), x.length === 1 ? 22 : x[0] === 'what' ? 23 : 24, n); throw new Error(what); };`], ['const all = byKey(chain.yields)', 'const all = [...chain.yields]']]);
  swap('battle.js', [[/luck = \(label, n\) =>[^\n]*;/, 'luck = (label, n) => draw(round, null, label === "pick" ? 20 : 21, n);'], [/mixes\.set\(key, range\(1, TILES\)[^\n]*?\)\); \}/, "mixes.set(key, order_(turn, monster === 'ice' ? 99 : monster - NEW, move)); }"], ["import { sha256 } from './crypto.js';", "import { scattered as order_ } from './fronkonomy.js';"]]);
  // What changed on purpose since: ten people share a season's pot, and the most lopsided matchups are a little less so. (The pool is for test/pit.test.js.)
  swap('battle.js', [['(b.field && Math.abs(better) === 2', '(Math.abs(better) === 2']]); swap('fishing.js', [['PODIUM = [50n, 30n, 20n]', 'PODIUM = [25n, 18n, 13n, 10n, 8n, 7n, 6n, 5n, 4n, 4n]'], ['leaders(chain, height, 3)', 'leaders(chain, height, 10)'], ['b[1] - a[1] || (a[0] < b[0] ? -1 : 1)', 'b[1] - a[1] || globalThis.tied(a[0], b[0])']]); swap('farm.js', [[/\(x\[0\] < y\[0\] \? -1 : 1\)\)\.slice\(0, 3\),/, 'globalThis.tied(x[0], y[0])).slice(0, 10),']]);
  // In the Pond a cast costs 0.1, bait or not, and what it's worth is two fifths, with the very rarest as much less likely.
  swap('play.js', [["must(amount === CAST_PRICE, 'wrong price for a cast');", "must(amount === (op.spot === 0 ? CAST_PRICE * 2n / 5n : CAST_PRICE), 'wrong price for a cast');"]]);
  swap('fishing.js', [['luck(`mythic ${i}`, odds[i]) === 0', 'luck(`mythic ${i}`, spot === 0 ? odds[i] * 5 / 2 : odds[i]) === 0'], ['const { species, weight, worth, points } = got,', 'const { species, weight } = got, two = n => (spot === 0 ? Math.max(1, Math.floor(n * 2 / 5)) : n), worth = two(got.worth), points = two(got.points),']]);
  // Levels that are harder to reach, rods that take a level, and trophies of which only the biggest of a kind is kept as it is: also on purpose. The others have a number below zero, for their kind.
  swap('fishing.js', [["export const tankOf = (chain, address) => (chain.tanks.get(address) ?? '').split(' ').filter(Boolean).map(readFish);", `import { keepStore as keepStore_, store as store_ } from './farm.js';
const NONE_ = '1'.repeat(32), plain_ = f => SPECIES[f.species].rarity >= 2 && SPECIES[f.species].rarity < 5 && !f.shiny;
export const tankOf = (chain, address) => [...[...store_(chain, address).fish].filter(([k]) => SPECIES[k].rarity >= 2).flatMap(([species, n]) => Array.from({ length: n }, () => ({ id: -1 - species, species, weight: 0, block: 0, by: NONE_ }))), ...(chain.tanks.get(address) ?? '').split(' ').filter(Boolean).map(readFish)];
export const without_ = (list, id) => list.toSpliced(list.findIndex(f => f.id === id), 1);`],
    ["export function keepTank(chain, address, fish) {", `export function keepTank(chain, address, all) {
  const fish = [], many = new Map(), more = k => many.set(k, (many.get(k) ?? 0) + 1);
  for (const f of all) { const i = plain_(f) ? fish.findIndex(x => plain_(x) && x.species === f.species) : -1; if (f.id <= 0) more(f.species); else if (i < 0) fish.push(f); else { more(f.species); if (f.weight > fish[i].weight) fish[i] = f; } }
  const s = store_(chain, address); s.fish = new Map([...[...s.fish].filter(([k]) => SPECIES[k].rarity < 2), ...many]); keepStore_(chain, address, s);`],
    [/        const fish = \[\.\.\.tankOf\(chain, from\), \{ id: \+\+chain[\s\S]*?e\.trophy = chain\.fishCount;/, `        keepTank(chain, from, [...tankOf(chain, from), { id: ++chain.fishCount, species, weight, block: height, by: from, ...(shiny && { shiny: round.id }) }]); let fish = tankOf(chain, from);
        if (fish.some(f => f.id === chain.fishCount)) e.trophy = chain.fishCount;
        if (!shiny && inTank(fish) > 100) { const out = fish.filter(f => f.id < 0).sort((x, y) => SPECIES[x.species].rarity - SPECIES[y.species].rarity || x.species - y.species)[0]; if (out) keepTank(chain, from, without_(fish, out.id)); }`],
    ['a.points += points;', 'a.points += points; chain.fished.set(from, (chain.fished.get(from) ?? 0) + points);'], ['BIG_TANK = 50', 'BIG_TANK = 100'], ["export const fishText = f => [f.id,", "export const fishText = f => [Math.max(0, f.id),"]]);
  swap('farm.js', [[/export const level = xp =>[^\n]*/, "import { levelFor as level } from './levels.js'; import { without_ } from './fishing.js'; export { level };"], ['(level(cookXp) - 1)', '(level(cookXp / 2) - 1)'], ['tankOf(chain, from).filter(x => x.id !== fish.id)', 'without_(tankOf(chain, from), fish.id)'], ['tankOf(chain, from).filter(x => x.id !== trophy.id)', 'without_(tankOf(chain, from), trophy.id)'],
    ["    keepFarmer(chain, from, { ...f, plots, xp: f.xp + xp, points", "    const was = f.xp; if (many) { const off = Math.min(chain.owed.get(from) ?? 0, xp); chain.owed.set(from, (chain.owed.get(from) ?? 0) - off); xp -= off; }\n    keepFarmer(chain, from, { ...f, plots, xp: f.xp + xp, points"], ['must(level(f.xp + xp) >= crop.level', 'must(level(f.xp + Math.max(0, xp - (chain.owed.get(from) ?? 0))) >= crop.level'],
    ["    must(plots.some((p, i) => p !== f.plots[i]), 'nothing is growing there');\n    spend(0n);", "    must(plots.some((p, i) => p !== f.plots[i]), 'nothing is growing there');\n    spend(0n); chain.owed.set(from, (chain.owed.get(from) ?? 0) + Math.floor(plots.reduce((n, p, i) => n + (p === f.plots[i] ? 0 : f.plots[i].from - p.from), 0) * 9 / 10));"]]);
  swap('farm.js', [['hard = sol > BigInt(sky.sol)', 'hard = chain.pours(sol)']]);
  swap('levels.js', [["import { level, progress } from './farm.js';", "const level = 0, progress = 0;"]]);
  // What’s on display belongs to whoever caught it: it can’t be sold or given away.
  swap('farm.js', [["must(GOODS[op.what], 'you can’t sell that');", "must(op.what === 1 || op.what === 2, 'you can’t sell that');"]]); swap('play.js', [["must(op.to !== from, 'it’s already yours');", "must(op.to !== from, 'it’s already yours'); must(op.fish < 0, 'yours for good');"]]);
  swap('play.js', [["must(amount === rodPrice(a.rod), 'wrong price for that rod');", "must(amount === rodPrice(a.rod), 'wrong price for that rod'); must(levelFor(Math.floor((chain.fished.get(from) ?? 0) / 200)) >= a.rod * 10, 'that rod takes a higher fishing level');"], ["import { baitRoom,", "import { levelFor } from './levels.js';\nimport { baitRoom,"]]);
  const at = f => import(pathToFileURL(path.join(dir, f))); const W = await at('farm.js'); return { F: await at('fishing.js'), W, B: await at('battle.js'), P: await at('play.js') };
}
function world(people = 5, over = {}) {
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
  w.go(); w.go(); const ops = A.piecesOf(over.wasm ?? wasm, { open: true }).map((p, i) => C.makeOp(folk[0], { ...p, nonce: i }, chain.id, C.FEE, true)); w.go({ ops }); assert.equal(chain.apps.size, 1, `${ops.length} posts`);
  w.app = A.readApp(chain, 1).address; w.view = (...b) => A.view(chain, 1, Buffer.concat(b.map(x => (typeof x === 'number' ? Buffer.from([x]) : x)))); w.has = k => chain.balance(k.address) + chain.waitingSum(k.address); w.games = () => G.readGames(chain, 1); return w;
}
const fund = (w, n = 200n) => w.go({ ops: [w.op(w.folk[0], { kind: 'transfer', to: w.app, amount: n * U })] });
const failed = made => made.events.filter(e => e.type === 'app failed');
const dice = seed => { let s = seed; const roll = n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; roll.pick = l => l[roll(l.length)]; return roll; };

const BOARD = Buffer.from([...Array(25).keys(), 26, ...Array.from({ length: 26 }, (_, i) => 25 + i), ...Array(25).fill(0)]).toString('hex');
/** The app and the old rules, side by side. */
class Both {
  constructor(w, old) {
    Object.assign(this, { w, ...old, steps: {}, took: {}, no: {} }); const { chain } = w;
    this.old = { ten: [], pours(sol) { const l = this.ten.filter(Boolean), yes = sol * BigInt(l.length) > l.reduce((n, x) => n + x, 0n); this.ten = [sol, ...this.ten].slice(0, 10); return yes; }, height: chain.height, last: null, lean: () => true, refighting: () => true, refishing: () => true, fighting: () => true, fishing: () => true, playing: () => true, turning: null, belly: this.P.FULL, happened: [], locked: chain.locked, supply: 0n, fees: 0n, stallCount: 0, postCount: 0, fishCount: 0, fishPot: 0n, seasonPot: 0n, harvestPot: 0n, growPot: 0n, pet: null, battle: null, sky: null, fishDay: null, auction: null, calendar: null, oven: [],
      findName: n => chain.findName(n), balances: new Map(w.folk.map(k => [k.address, w.has(k)])), balance(a) { return this.balances.get(a) ?? 0n; } };
    for (const m of ['anglers', 'tanks', 'scores', 'records', 'hats', 'seasons', 'farms', 'stores', 'yields', 'socks', 'feeders', 'graves', 'fighters', 'forum', 'tips', 'flags', 'wall', 'artists', 'stalls', 'tenders', 'wardrobe', 'worn', 'icons', 'deeds', 'bought', 'veterans', 'owed', 'fished']) this.old[m] = new Map();
  }
  /** One action by the old rules. True if it was allowed. If not, it still costs the fee, because the app only says no when its turn comes. */
  one(k, op, x) {
    const { old } = this, have = old.balance(k.address); let ok = true; const steps = x?.steps ?? 0, more = A.extra(this.w.price, steps, C.FEE);
    try { this.P.play(old, { ...op, from: k.address }, C.FEE, C.formatAmount); } catch (e) { if (e instanceof TypeError || e instanceof RangeError || e instanceof assert.AssertionError) throw e; ok = false; this.why = e.message; assert.equal(old.balance(k.address), have, op.kind); old.balances.set(k.address, have - C.FEE); }
    old.balances.set(k.address, old.balance(k.address) - more); this.steps[op.kind] = Math.max(this.steps[op.kind] ?? 0, steps); (ok ? this.took : this.no)[op.kind] = ((ok ? this.took : this.no)[op.kind] ?? 0) + 1; return ok;
  }
  /** A block with these actions: [who, action]. */
  go(acts = [], opts = {}) {
    // With the same points, whoever got there first is ahead. The old rules went by address, so they're told the app's order.
    const lists = [71, 76].map(c => { const v = this.w.chain.appData.get(`1:${c.toString(16)}`), b = Buffer.from(v ?? '00000000', 'hex'), n = b.length >= 4 ? b.readInt32LE(0) : 0; return Array.from({ length: n }, (_, i) => b58encode(b.subarray(4 + i * 40, 36 + i * 40))); });
    globalThis.tied = (a, b) => { for (const l of lists) { const x = l.indexOf(a), y = l.indexOf(b); if (x >= 0 && y >= 0) return x - y; } return a < b ? -1 : 1; };
    // The old rules had no stars, which make golden crops likelier. So nobody gets any here (test/village.test.js is for those).
    for (const [k, v] of this.w.chain.appData) if (k.startsWith('1:28')) { const b = Buffer.from(v, 'hex'); b.fill(0, 0, 32); b.writeInt32LE(1, 32); this.w.chain.appData.set(k, b.toString('hex')); }
    if (this.w.chain.appData.has('1:2b')) this.w.chain.appData.set('1:2b', BOARD); // everybody back on their own tile
    const { w, old, F, W, B, P } = this, { chain } = w, amount = o => (['post', 'paint'].includes(o.kind) ? o.amount - C.FEE : o.amount), sent = (k, o, i) => (G.NOW_KINDS.includes(o.kind) ? w.play(k, Buffer.from(G.dataFor(o), 'hex'), amount(o)) : w.op(k, { kind: 'call', app: 1, steps: 1500, most: 1_000_000, data: G.dataFor(o), amount: amount(o), nonce: (chain.nonces.get(k.address) ?? 0) + i }));
    const now = acts.filter(([, o]) => G.NOW_KINDS.includes(o.kind)), later = acts.filter(([, o]) => !G.NOW_KINDS.includes(o.kind)), many = new Map(), nth = k => { const n = many.get(k) ?? 0; many.set(k, n + 1); return n; };
    w.price = { stepsPrice: chain.stepsPrice }; const { made, round } = w.go({ ...opts, plays: now.map(([k, o]) => sent(k, o, 0)), ops: later.map(([k, o]) => sent(k, o, nth(k))) }), h = chain.height; assert.equal(made.ops.length, acts.length, `every one counts in block ${h}`);
    old.height = h - 1; old.last = { time: round.before }; const runs = made.events.filter(e => (e.type === 'app' || e.type === 'app failed') && e.address), woke = made.events.find(e => e.type === 'app woke'), trouble = made.events.find(e => e.type === 'app failed' && !e.address); assert.ok(woke && !trouble, `block ${h}: ${JSON.stringify(trouble ?? made.events.map(e => e.type))}`); this.steps.wake = Math.max(this.steps.wake ?? 0, woke.steps);
    let i = 0; const events = [], mine = [], logs = made.events.flatMap(e => e.logs ?? []), check = ([k, o]) => { const x = runs[i++]; assert.equal(x?.address, k.address); const ok = this.one(k, o, x); assert.equal(x.type === 'app', ok, `block ${h}: ${o.kind}: the app says ${x.why ?? 'yes'} (${x.steps} steps), the old rules say ${ok ? 'yes' : this.why}. ${JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 300)}`); };
    now.forEach(check);
    if (!old.sky) { W.openFarm(old, round, h); old.battle = B.newBattle(h); }
    events.push(...W.dawn(old, round, h), ...B.fight(old, round, h)); events.push(...W.drops(old, round, now.filter(([, o]) => o.kind === 'move' && o.fine !== false).map(([k]) => ({ from: k.address })).filter(x => made.events.some(e => e.type === 'app' && e.address === x.from && this.moved?.has(`${h}:${x.from}`)))));
    const caught = F.reel(old, round, now.filter(([k, o]) => o.kind === 'cast' && this.cast?.has(`${h}:${k.address}`)).map(([k, o]) => ({ ...o, from: k.address })), h); for (const e of caught) if (e.type === 'fish' && W.pantryFish(e.species) && !e.shiny) W.stockFish(old, e.address, e.species); events.push(...caught);
    if (old.pet) events.push(...P.live(old, h)); else old.pet = P.firstPup(h);
    events.push(...W.dusk(old, round, h)); old.happened = []; later.forEach(check); events.push(...old.happened); old.happened = [];
    old.height = h; old.last = { time: round.time };
    // The old rules had no battle pot (test/village.test.js is for that), so whoever won one just gets it.
    for (const e of G.eventsOf(logs, { round: round.id })) if (e.type === 'fightpot') old.balances.set(e.address, old.balance(e.address) + BigInt(e.amount));
    return { made, events, said: G.eventsOf(logs, { round: round.id }).filter(e => e.type !== 'fightpot').map(({ next, ...e }) => e), h };
  }
  same(what = '') {
    const { w, old } = this, g = w.games(), h = w.chain.height, map = (m, f = x => x) => [...m].map(([k, v]) => [String(k), f(v)]).sort(([a], [b]) => (a < b ? -1 : 1));
    for (const k of w.folk) assert.equal(w.has(k), old.balance(k.address), `block ${h}${what}: FRONK of person ${w.folk.indexOf(k)}`);
    for (const m of ['tanks', 'scores', 'records', 'seasons', 'stores', 'yields', 'feeders', 'fighters', 'tips', 'flags', 'wall', 'artists', 'tenders', 'wardrobe', 'worn', 'icons', 'bought', 'forum']) assert.deepEqual(map(g[m]), map(old[m]), `block ${h}${what}: ${m}`);
    const zero = v => { const f = v.split('|'); f[8] = '0'; return f.join('|'); }, season = String(old.calendar.season), farm = v => { const f = v.split('|'); if (f[3] !== season) f[3] = f[4] = '0'; return f.join('|'); }, angler = v => { const f = zero(v).split('|'); if (f[10] !== season) f[10] = f[11] = '0'; return f.join('|'); };
    assert.deepEqual(map([...g.anglers].filter(([, v]) => v[0] !== '0'), angler), map(old.anglers, angler), `block ${h}: anglers`); for (const [a, n] of old.fished) assert.equal(g.fished.get(a), n, `block ${h}: all their fishing`); for (const [a, n] of old.owed) assert.equal(g.yards.get(a)?.owed ?? 0, n, `block ${h}: water that doesn’t count`); assert.deepEqual(map(g.farms, farm), map(old.farms, farm), `block ${h}: farms`); assert.deepEqual(map(g.stalls), map(old.stalls), `block ${h}: stalls`);
    assert.deepEqual(map(g.deeds), map(old.deeds), 'deeds'); assert.deepEqual([...g.socks.keys()].sort(), [...old.socks.keys()].sort(), 'socks'); assert.deepEqual([...g.hats.keys()].sort(), [...old.hats.keys()].sort(), 'hard hats');
    assert.deepEqual([g.fishPot, g.seasonPot, g.harvestPot, g.growPot, g.fishCount, g.stallCount, g.postCount], [old.fishPot, old.seasonPot, old.harvestPot, old.growPot, old.fishCount, old.stallCount, old.postCount], `block ${h}: pots and counts`);
    assert.deepEqual(g.pet, old.pet, `block ${h}: Fronk`); assert.deepEqual({ ...g.fishDay, since: 0 }, { ...old.fishDay, since: 0 }, `block ${h}: the day`); assert.deepEqual(g.calendar, old.calendar); assert.deepEqual(g.farmDay.craves, old.farmDay.craves); assert.deepEqual(g.auction, old.auction, `block ${h}: the hat`);
    delete g.sky.sols; // how much it takes to pour: the ten rounds before
    assert.deepEqual(g.sky, { lode: undefined, ...old.sky }.lode ? old.sky : { ...old.sky }, `block ${h}: the sky`); assert.deepEqual(g.oven, old.oven.map(x => (x[0] === 'cook' ? x : x)), `block ${h}: the oven`); const plain = ({ field, ...b }) => ({ ...b, bless: b.bless ?? [0, 0], on: b.on.map(x => x && Object.fromEntries(G.MON.map(n => [n, x[n]]))) }); assert.deepEqual(plain(g.battle), plain(old.battle), `block ${h}: the battle`);
    for (const [n, v] of g.graves) { const [a, b, c, d, e] = JSON.parse(v), o = JSON.parse(old.graves.get(n)); assert.deepEqual([a, b, c, d, e.map(x => x[1])], [...o.slice(0, 4), o[4].map(x => x[1])], 'graves'); }
    const app = A.readApp(w.chain, 1), trust = (old.auction?.bid ?? 0n) + [...old.tenders.values()].reduce((n, v) => { const p = BigInt(v.split('|')[0]); return n + p + p * 5n / 100n; }, 0n), owes = old.fishPot + old.seasonPot + old.harvestPot + old.growPot + trust + (g.fightPot?.amount ?? 0n), holds = w.chain.balance(app.address) - A.holdFor(app.room) - owes; assert.ok(holds >= 0n && holds <= 201n * U, `block ${h}: ${C.formatAmount(holds)} left over`);
  }
}
// Composting and the levels that open a field have changed on purpose since: test/village.test.js looks at those.
const LATER_LEVELS = [20, 30, 40, 50];
/** Something somebody could want to do, often allowed and sometimes not. */
function wish(both, k, r) {
  const { old, F, W, B, P } = both, me = k.address, h = old.height + 1, others = both.w.folk.filter(x => x !== k), a = F.angler(old, me), f = W.farmer(old, me), s = W.store(old, me), tank = F.tankOf(old, me), stalls = [...old.stalls].map(([n, v]) => [Number(n), W.readStall(v)]), pick = l => (l.length ? r.pick(l) : null), some = (l, else_) => pick(l) ?? else_;
  const have = s.crops.flatMap((n, i) => (n ? [i] : [])), gold = s.golden.flatMap((n, i) => (n ? [i] : [])), hats = [...old.wardrobe].filter(([, v]) => v.split('|')[1] === me).map(([n]) => Number(n)), pan = [...s.fish].filter(x => x[1]).map(x => x[0]), odd = !r(12);
  const kind = r.pick(['cast', 'cast', 'cast', 'move', 'move', 'rod', 'bait', 'givefish', 'release', 'farm', 'farm', 'farm', 'rent', 'cook', 'cook', 'feed', 'christen', 'sell', 'sell', 'unsell', 'buy', 'offer', 'offer', 'unoffer', 'accept', 'accept', 'bid', 'wear', 'post', 'post', 'tip', 'flag', 'paint', 'icon']);
  const field = r(5), crop = r(20) ? pick(W.CROPS.map((_, i) => i).filter(i => W.CROPS[i].level <= W.level(f.xp))) : r(8), dish = old.farmDay ? r.pick(old.farmDay.craves) : [0, 0];
  switch (kind) {
    case 'cast': { const spot = odd ? r(5) : r(Math.min(5, a.rod)), bait = [0, 1, 2, 3][r(4)]; return { kind, block: h, spot, tile: r(25), wide: !!r(2), bait, amount: spot ? F.CAST_PRICE : F.CAST_PRICE * 2n / 5n }; }
    case 'move': { const b = old.battle; if (!b || B.drawing(b) !== null) return null; return { kind, turn: b.turn - (odd ? 1 : 0), monster: B.active(b, b.side).m, move: r(4), amount: B.movePrice(b) }; }
    case 'rod': return { kind, level: a.rod + 1 + (odd ? 1 : 0), amount: F.rodPrice(Math.min(5, a.rod)) || U };
    case 'bait': { const bait = r.pick([1, 3, 4, 5, 6, 7]), count = r.pick([1, 10, 100]); return { kind, bait, count, amount: F.BAITS[bait].price * BigInt(count) }; }
    case 'givefish': return { kind, fish: some(tank, { id: 3 }).id, to: odd ? me : r.pick(others).address, amount: 0n }; case 'release': return r(4) ? null : { kind, fish: some(tank, { id: 3 }).id, amount: 0n };
    case 'farm': { if (!r(4)) return { kind, crop: W.NOTHING, mask: W.toMask([]), amount: 0n }; const plots = Array.from({ length: 25 }, (_, i) => field * 25 + i).filter(() => r(3)), cost = W.CROPS[crop].price * BigInt(plots.length); return { kind, crop, mask: W.toMask(plots), amount: odd ? cost + 1n : cost }; }
    case 'compost': { const rare = tank.filter(x => F.SPECIES[x.species].rarity === 2), fish = r(2) && rare.length ? r.pick(rare).id : 0; return { kind, field: r(3) ? 0 : field, fish, crop: fish ? W.NOTHING : some(gold, 0), amount: 0n }; }
    case 'rent': { const n = 1 + r(4), l = LATER_LEVELS[n - 1]; if (W.level(f.xp) >= 20 && W.level(f.xp) < l) return null; return { kind, field: n, amount: W.RENTS[n - 1] }; }
    case 'cook': { const trophy = !r(3) && tank.length ? r.pick(tank).id : 0, fish = trophy ? W.NOTHING : r(2) ? some(pan, W.NOTHING) : s.fish.get(dish[0]) ? dish[0] : W.NOTHING, one = () => (!r(9) && gold.length ? r.pick(gold) + 10 : some(have, 0)); return { kind, pet: old.pet?.n ?? 1, fish, trophy, first: s.crops[dish[1]] ? dish[1] : one(), second: one(), third: one(), amount: 0n }; }
    case 'feed': return { kind, pet: (old.pet?.n ?? 1) - (odd ? 1 : 0), amount: P.MEAL_PRICE }; case 'christen': return r(20) ? null : { kind, pet: old.pet?.n ?? 1, name: r.pick(['Biscuit', 'fuck', 'ab', 'founder', 'Rex9']), amount: P.CHRISTEN_PRICE };
    case 'sell': { const what = r(3), item = what === 0 ? some(tank, { id: 9 }).id : what === 1 ? some(gold, 1) : some(hats, 1); return { kind, what, item, price: r.pick([10_000, 1_000_001, 7_777_777, 30_000_000]) + (odd ? -9999 : 0), amount: 0n }; }
    case 'unsell': return r(4) ? null : { kind, listing: some(stalls.filter(([, x]) => x.seller === me || odd), [1])[0], amount: 0n };
    case 'buy': { const x = pick(stalls); return x && { kind, listing: x[0], amount: x[1].price + W.cut(x[1].price) + (odd ? 1n : 0n) }; }
    case 'offer': { const x = pick(stalls); if (!x) return null; const p = x[1].price * BigInt(45 + r(60)) / 100n || 1n; return { kind, listing: x[0], amount: p + W.cut(p) + (odd ? 1n : 0n) }; }
    case 'unoffer': { const o = pick(W.allOffers(old).filter(o => o.by === me || odd)); return o && { kind, listing: o.listing, amount: 0n }; }
    case 'accept': { const o = pick(W.allOffers(old).filter(o => odd || old.stalls.get(String(o.listing))?.split('|').at(-2) === me)); return o && { kind, listing: o.listing, to: o.by, price: Number(o.price) + (odd ? 1 : 0), amount: 0n }; }
    case 'bid': { const x = old.auction; return x && { kind, auction: x.no - (odd ? 1 : 0), amount: W.leastBid(x) + (r(3) ? 0n : 123_456n) - (r(9) ? 0n : 1n) }; }
    case 'wear': return { kind, hat: r(3) ? some(hats, 2) : 0, amount: 0n };
    case 'post': { const parent = r(3) ? Number(some([...old.forum.keys()], 0)) : 0; return { kind, parent, text: r.pick(['gm', 'Hello 🐶 everybody', 'é'.repeat(280), 'x'.repeat(281), ' space', 'zero\u200bwidth', 'line\nbreak', '🐟'.repeat(140), '\u3000x', 'ok\ufeff', 'fine']), amount: parent ? P.REPLY_PRICE : P.TOPIC_PRICE }; }
    case 'tip': { const id = some([...old.forum.keys()], '999999'), v = old.forum.get(id); return { kind, post: Number(id), to: v ? P.readPost(v).by : me, amount: BigInt(1 + r(5_000_000)) }; }
    case 'flag': return { kind, post: Number(some([...old.forum.keys()], 1)), on: !!r(2), amount: 0n };
    case 'paint': { const at = r(9000), pixels = Array.from({ length: r.pick([1, 5, 40, 150]) }, (_, i) => [at + i * (1 + r(2) * 0), r(16)]); let cost; try { cost = P.quote(old, me, pixels, h); } catch { cost = U; } return { kind, pixels: odd ? [...pixels.slice(1), pixels.at(-1)] : pixels, amount: cost + (r(3) ? 0n : 77_777n) - (r(8) ? 0n : 1n) }; }
    default: return { kind: 'icon', icon: r(13), amount: 0n };
  }
}

test('Fronkonomy as an app is the same as Fronkonomy always was', { timeout: 1_200_000 }, async () => {
  const w = world(8), r = dice(Number(process.env.SEED ?? 4711)), dense = Number(process.env.BLOCKS ?? 1300), every = Number(process.env.EVERY ?? 5), both = new Both(w, await oldRules()); fund(w); const both_ = both; void both_; for (const k of w.folk) both.old.balances.set(k.address, w.has(k)); both.old.height = w.chain.height;
// Three of them have FRONK locked, as far as the app can tell. (Really locking it would make them block makers, who earn things on the side.)
  { const has = new Map(w.folk.slice(0, 3).map((k, i) => [k.address, BigInt(i + 1) * 500n * U])), l = w.chain.locked; l.get = a => has.get(a); l.has = a => has.has(a); }
  w.go({ ops: [w.call(w.folk[0], [9])] }); for (const k of w.folk) both.old.balances.set(k.address, w.has(k)); // somebody has to wake it the first time
  both.moved = new Set(); both.cast = new Set(); const play = both.P.play; both.P = { ...both.P, play: (c, op, ...x) => { play(c, op, ...x); if (op.kind === 'move') both.moved.add(`${c.height + 1}:${op.from}`); if (op.kind === 'cast') both.cast.add(`${c.height + 1}:${op.from}`); } };
  // The app and the old rules both wake for the first time in this block.
  const start = both.old; const run = (acts, o) => { const x = both.go(acts, o); return x; }; assert.ok(start);
  const tally = {}; let n = 0; const tell = (events, said, h) => {
    const plain = l => l.filter(e => !['extinct', 'egg'].includes(e.type)).map(e => { const { bait, won, tile, no, ...x } = e; return JSON.stringify(Object.fromEntries(Object.entries({ ...x, ...(e.type === 'hat sold' || e.type === 'outbid' || e.type === 'season' || e.type === 'seasonpot' || e.type === 'growpot' ? { no } : {}), ...(e.type === 'drop' && { bait }), ...(tile !== undefined && tile !== null && { tile }) }).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))); }).sort();
    // (The old paper left some numbers out that the app always gives.)
    assert.deepEqual(plain(said), plain(events), `block ${h}: what happened`); for (const e of events) tally[e.type] = (tally[e.type] ?? 0) + 1;
  };
  const step = (acts, o) => { const x = run(acts, o); if (w.asleep) return; tell(x.events, x.said.map(e => (e.type === 'release' || e.type !== 'fish' ? e : e)), x.h); if (++n % every === 0) both.same(); };
  step([]); both.same();
  // Some have farmed and cooked for years already.
  const know = (k, xp, cook) => { const key = `1:${Buffer.concat([Buffer.from('f'), b58decode(k.address)]).toString('hex')}`, b = Buffer.alloc(72); b.writeBigInt64LE(BigInt(xp), 0); b.writeBigInt64LE(BigInt(cook), 8); b.writeInt32LE(1, 48); w.chain.appData.set(key, b.toString('hex')); const f = both.W.farmer(both.old, k.address); both.W.keepFarmer(both.old, k.address, { ...f, xp, cook }); }; know(w.folk[1], 180_000, 0); know(w.folk[2], 3_000_000, 6_000_000); know(w.folk[3], 24_000, 50_000);
  // And others have fished for as long, so every rod is within their reach.
  for (const k of [2, 3, 4, 5, 6].map(i => w.folk[i])) { const key = `1:${Buffer.concat([Buffer.from('a'), b58decode(k.address)]).toString('hex')}`, b = Buffer.alloc(104); assert.ok(!w.chain.appData.has(key)); b.writeBigInt64LE(40_000_000n, 96); w.chain.appData.set(key, b.toString('hex')); both.old.fished.set(k.address, 40_000_000); }
  const crowd = busy => { const acts = [], used = new Set(); for (const k of w.folk) for (let i = 0; i < busy; i++) if (r(3)) { const o = wish(both, k, r); if (!o || (G.NOW_KINDS.includes(o.kind) && used.has(k.address + o.kind))) continue; used.add(k.address + o.kind); acts.push([k, o]); } return acts; };
  for (let i = 0; i < dense; i++) step(crowd(3), { secs: 2600, lode: r(12) ? '0' : '9' });
  for (let i = 0; i < Number(process.env.QUIET ?? 8500); i++) step(r(15) ? [] : crowd(1), { secs: 78, lode: r(400) ? '0' : '9' });
  // Two people keep him alive for more than a week, and then nobody does.
  if (process.env.QUIET !== '0') { for (let i = 0; i < 8200; i++) { const p = both.old.pet, k = w.folk.slice(0, 2).find(x => x.address !== p.last); step(p.food < 40_000 && both.old.fishDay ? [[k, { kind: 'feed', pet: p.n, amount: both.P.MEAL_PRICE }]] : r(60) ? [] : crowd(1).filter(([, o]) => o.kind !== 'cook')); } for (let i = 0; i < 700; i++) step([]); }
  both.same(); console.log(JSON.stringify({ allowed: both.took, refused: both.no, steps: both.steps, happened: tally, keeps: A.readApp(w.chain, 1).room, people: w.folk.length }));
  for (const t of ['fish', 'harvest', 'golden', 'meal', 'move', 'draw', 'drop', 'socks', 'died', 'sold', 'offer', 'offerback', 'outbid', 'hat sold', 'fishpot', 'seasonpot', 'harvestpot', 'growpot', 'season', 'release']) assert.ok(tally[t], `${t} never happened`);
});

test('the board a page shows is the one the app uses', async () => {
  const w = world(2); fund(w); w.go({ ops: [w.call(w.folk[0], [9])] }); const r = dice(5); for (let i = 0; i < 400; i++) {
    w.go({ secs: 78 }); const b = w.games().battle, v = w.view(10); if (!b.on[0] || !b.on[1]) { assert.ok(v.every(x => !x)); continue; }
    const key = `1:${Buffer.from('b').toString('hex')}`, raw = Buffer.from(w.chain.appData.get(key), 'hex'); for (const at of [48, 136]) { raw.writeInt32LE(r(2), at + 6 * 4); raw.writeInt32LE(r(3) ? 0 : 1, at + 7 * 4); raw.writeInt32LE(r(9), at + 13 * 4); raw.writeInt32LE(r(5) - 1, at + 16 * 4); } raw.writeInt32LE(r(3), 32); raw.writeInt32LE(r(3), 40); w.chain.appData.set(key, raw.toString('hex'));
    const now = w.games().battle, seen = w.view(10); for (let m = 0; m < 4; m++) assert.deepEqual(Array.from({ length: 25 }, (_, t) => t).filter(t => seen.readInt32LE(m * 4) >> t & 1), G.tilesOf(now, m), `turn ${now.turn} move ${m}`); assert.deepEqual(Array.from({ length: 25 }, (_, t) => t).filter(t => seen.readInt32LE(16) >> t & 1), G.frozen(now));
  }
});

test('a crowd, the very first casts, and an app that overslept', () => {
  const w = world(180), { chain, folk } = w, casts = () => { const a = w.games().anglers; return folk.map(k => Number((a.get(k.address) ?? '0|0|0').split('|')[2])); };
  // With next to nothing in the app, a cast for 0.1 doesn't pay for what it has to remember, so it's refused and comes back.
  const first = w.go({ plays: folk.slice(0, 3).map(k => w.play(k, [1, 0, 12, 1, 0], POND)) }); assert.ok(failed(first.made).length === 3 && failed(first.made).every(x => /short of FRONK/.test(x.why)));
  fund(w, 60n); w.go({ ops: [w.call(folk[3], [9])] }); w.go(); assert.deepEqual(casts().slice(0, 4), [0, 0, 0, 0]);
  for (let i = 0; i < 5; i++) { const { made } = w.go({ plays: folk.map(k => w.play(k, [1, 0, i, 1, 0], POND)), secs: 400 }); assert.equal(failed(made).length, 0); for (let j = 0; j < 12 && w.games().waiting_.length; j++) assert.equal(failed(w.go().made).length, 0); }
  assert.ok(casts().every(n => n === 5), 'nobody’s cast got lost');
  // And with everybody's tank as full as it gets.
  const one = Buffer.alloc(54); one[4] = 3; one.writeInt32LE(900, 5); for (const [j, k] of folk.entries()) for (let s = 0; s < 3; s++) { const n = s < 2 ? 18 : 14, sheet = Buffer.alloc(2 + n * 54); sheet.writeUInt16LE(n); for (let i = 0; i < n; i++) { one.writeInt32LE(100_000 + j * 100 + s * 18 + i); b58decode(k.address).copy(one, 13); one.copy(sheet, 2 + i * 54); } chain.appData.set(`1:${Buffer.concat([Buffer.from('t'), b58decode(k.address), Buffer.from([s])]).toString('hex')}`, sheet.toString('hex')); }
  fund(w, 300n); let longest = 0; w.go({ plays: folk.map(k => w.play(k, [1, 0, 7, 1, 0], POND)), secs: 400, lode: '9' }); for (let j = 0; j < 40 && w.games().waiting_.length; j++) { const { made } = w.go({ lode: '9' }); assert.equal(failed(made).length, 0, JSON.stringify(failed(made))); longest = Math.max(longest, made.events.find(e => e.type === 'app woke').steps); } assert.equal(w.games().waiting_.length, 0); assert.ok(longest < A.CALL_STEPS);
  // Free things wait until the app has something to pay for them with, and it never spends what keeps it awake.
  const y = world(3), [a] = y.folk; assert.match(failed(y.go({ ops: [y.call(a, [44, 0])] }).made)[0].why, /FRONK/); fund(y); assert.equal(failed(y.go({ ops: [y.call(a, [44, 0])] }).made).length, 0);
  // Something stopped it from waking. Anybody can wake it again, and Fronk is as hungry as he should be.
  y.go(); const food = y.games().pet.food, rec = y.chain.apps.get('1').split('|'); rec[3] = '0'; y.chain.apps.set('1', rec.join('|')); for (let i = 0; i < 9; i++) y.go(); assert.equal(y.games().pet.food, food); y.go({ ops: [y.call(a, [9])] }); y.go(); assert.equal(y.games().pet.food, food - 1100);
});

test('the forum forgets after a month, and lockers can cover something', () => {
  const w = world(6), [a, b, c] = w.folk, say = (k, t, text) => { const { made } = w.go({ ops: [w.call(k, Buffer.concat([Buffer.from([40]), Buffer.from([t, 0, 0, 0]), Buffer.from(text)]), (t ? U / 4n : U) - C.FEE)] }); assert.equal(failed(made).length, 0, failed(made)[0]?.why); }; fund(w, 300n);
  say(a, 0, 'one'); say(b, 1, 'reply'); say(c, 0, 'two'); const skip = n => { w.chain.height += n; const key = `1:${Buffer.from('p').toString('hex')}`, p = Buffer.from(w.chain.appData.get(key), 'hex'); p.writeInt32LE(p.readInt32LE(16) + n, 16); w.chain.appData.set(key, p.toString('hex')); }; const live = () => [...w.games().forum.keys()];
  skip(20_000); say(b, 1, 'still here'); skip(14_000); for (let i = 0; i < 4; i++) w.go(); assert.deepEqual(live(), ['1', '4']); skip(20_000); for (let i = 0; i < 4; i++) w.go(); assert.deepEqual(live(), []); assert.equal(w.games().postCount, 4); say(a, 0, 'again'); assert.deepEqual(live(), ['5']);
  const has = new Map(w.folk.map((k, i) => [k.address, i < 5 ? BigInt(i + 1) * U : 0n])); w.chain.locked.get = x => has.get(x) || undefined; const flag = (k, on) => failed(w.go({ ops: [w.call(k, [42, 5, 0, 0, 0, on])] }).made)[0]?.why ?? 'fine';
  assert.equal(flag(a, 1), 'fine'); assert.match(flag(a, 1), /already/); assert.equal(flag(b, 1), 'fine'); assert.match(flag(w.folk[5], 1), /locked/); assert.match(flag(c, 0), /haven't/); assert.equal(w.games().flags.size, 2); assert.equal(flag(a, 0), 'fine'); assert.deepEqual([...w.games().flags.keys()], [`5:${b.address}`]);
});

test('casts in a row: signed once, the same catches and the same FRONK as one by one', () => {
  const RUN = n => { const b = Buffer.from([6, 0, 7, 1, 0, 0, 0]); b.writeUInt16LE(n, 5); return b; }, price = n => (POND + C.FEE) * BigInt(n) - C.FEE, runsPot = w => Buffer.from(w.chain.appData.get(`1:${Buffer.from('P').toString('hex')}`), 'hex').readBigInt64LE(56);
  const w = world(6), [a, b, c, d, e, f] = w.folk; fund(w, 300n); w.go({ ops: [w.call(a, [9])] }); w.go(); const had = new Map(w.folk.map(k => [k.address, w.has(k)])), spent = k => had.get(k.address) - w.has(k);
  const why = (k, data, amount = 0n) => { const { made } = w.go({ plays: [w.play(k, data, amount)] }); return failed(made)[0]?.why; };
  assert.match(why(f, RUN(1), price(1)), /2 to 300/); assert.match(why(f, RUN(301), price(301)), /2 to 300/); assert.match(why(f, RUN(5), price(5) - 1n), /price/); assert.match(why(f, [6, 1, 7, 1, 0, 5, 0], price(5)), /better rod/); assert.match(why(f, [7]), /no casts to come/); assert.match(why(f, [6, 0, 25, 1, 0, 5, 0], price(5)), /not a way/);
  for (const k of w.folk) had.set(k.address, w.has(k));
  // a signs once and b casts by hand, 12 times.
  const caught = new Map(w.folk.map(k => [k.address, 0])), look = made => { for (const x of G.eventsOf(made.events.flatMap(x => x.logs ?? []), {})) if (x.type === 'fish') caught.set(x.address, caught.get(x.address) + 1); };
  look(w.go({ plays: [w.play(a, RUN(12), price(12)), w.play(b, [1, 0, 7, 1, 0], POND)] }).made); assert.equal(caught.get(a.address), 1, 'the first one counts at once');
  assert.match(why(a, [1, 0, 7, 1, 0], POND), /one line/); assert.match(why(a, RUN(3), price(3)), /one line/); caught.set(a.address, 3); had.set(a.address, had.get(a.address) - 2n * C.FEE);
  for (let i = 0; i < 9; i++) look(w.go({ plays: [w.play(b, [1, 0, 7, 1, 0], POND)] }).made); assert.equal(runsPot(w), 0n); w.go(); look(w.go({ plays: [w.play(b, [1, 0, 7, 1, 0], POND)] }).made); look(w.go({ plays: [w.play(b, [1, 0, 7, 1, 0], POND)] }).made);
  assert.equal(caught.get(a.address), 12); assert.equal(caught.get(b.address), 12); const casts = k => Number(w.games().anglers.get(k.address).split('|')[2]); assert.equal(casts(a), 12); assert.equal(casts(b), 12);
  assert.equal(spent(a), spent(b), 'and it costs the same');
  // Stopping gives back what wasn't used, wherever it is in the line. Bait runs out and the casts go on.
  w.go({ ops: [w.call(c, [3, 0, 2], U / 10n)] }); for (const k of w.folk) had.set(k.address, w.has(k));
  w.go({ plays: [w.play(c, [6, 0, 3, 0, 1, 50, 0], price(50)), w.play(d, RUN(300), price(300)), w.play(e, RUN(4), price(4))] }); w.go(); assert.equal(w.games().runs.size, 3); assert.equal(w.games().runs.get(d.address).left, 298);
  assert.equal(failed(w.go({ ops: [w.call(c, [7])] }).made).length, 0); assert.equal(spent(c), (POND + C.FEE) * 3n + C.FEE, 'three casts, and the fee for stopping'); assert.equal(w.games().anglers.get(c.address).split('|')[1].split(',')[1], '0');
  assert.equal(w.games().runs.size, 2); w.go(); assert.deepEqual([...w.games().runs.keys()], [d.address]); w.go(); assert.equal(w.games().runs.get(d.address).left, 295); assert.equal(runsPot(w), (POND + C.FEE) * 295n);
  assert.equal(failed(w.go({ plays: [w.play(d, [7], 0n)] }).made).length, 0); assert.equal(runsPot(w), 0n); assert.equal(spent(d), (POND + C.FEE) * 5n + C.FEE); assert.ok(![...w.chain.appData.keys()].some(k => k.startsWith('1:3d')), 'nothing is left behind');
  // Stopped before ORE's round was over: nothing was cast, and all of it comes back.
  const g = w.has(f); w.go({ ops: [w.call(f, RUN(10), price(10))] }); w.go({ plays: [w.play(f, [7], 0n)] }); assert.equal(g - w.has(f), 2n * C.FEE); assert.equal(casts(f), 0);
});

test('casts in a row: a crowd takes turns, and nobody waits because of them', () => {
  const w = world(400), { folk } = w, n = 40; fund(w, 300n); w.go({ ops: [w.call(folk[0], [9])] }); w.go(); const b = Buffer.from([6, 0, 7, 1, 0, n, 0]), left = () => { const r = w.games().runs; return folk.slice(0, 390).map(k => r.get(k.address)?.left ?? 0); };
  w.go({ plays: folk.slice(0, 390).map(k => w.play(k, b, (POND + C.FEE) * BigInt(n) - C.FEE)), secs: 1500 }); let most = 0, blocks = 0;
  for (; w.games().runs.size && blocks < 400; blocks++) { const one = blocks % 5 === 0 ? folk[390 + blocks % 10] : null, { made } = w.go({ plays: one ? [w.play(one, [1, 0, 7, 1, 0], POND)] : [] }); assert.equal(failed(made).length, 0, JSON.stringify(failed(made))); most = Math.max(most, made.events.find(e => e.type === 'app woke').steps); assert.equal(w.games().waiting_.length, 0, 'one cast goes before all those in a row'); const l = left().filter(Boolean); if (l.length > 300) assert.ok(Math.max(...l) - Math.min(...l) <= 1, `everybody gets as many turns: ${Math.min(...l)} to ${Math.max(...l)}`); }
  assert.ok(most <= A.CALL_STEPS * (w.chain.stacked?.(1) ? 4 : 1), String(most)); const a = w.games().anglers; assert.ok(folk.slice(0, 390).every(k => Number(a.get(k.address).split('|')[2]) === n)); console.log(JSON.stringify({ people: 390, casts: 390 * n, blocks, most, each: Math.round(390 * n / blocks) }));
});

test('the update: from the version the games moved into, with everything in it, to this one', () => {
  const old = zlib.brotliDecompressSync(fs.readFileSync(new URL('../fronkonomy/fronkonomy.br', import.meta.url))), w = world(6, { wasm: old }), [a, b, c] = w.folk; fund(w, 300n); w.go({ ops: [w.call(a, [9])] });
  const ask = Buffer.concat([Buffer.from([6]), b58decode(b.address)]); assert.equal(w.view(ask).length, 0, 'the old one doesn’t know about it, so nobody is offered it');
  for (let i = 0; i < 30; i++) w.go({ plays: [a, b, c].map(k => w.play(k, [1, 0, i % 25, 1, 0], U / 4n)), ops: [w.call(a, [3, 0, 3], BigInt(3) * U / 20n)].slice(0, i === 0 ? 1 : 0) });
  let nonce = w.chain.nonces.get(a.address); w.go({ ops: A.piecesOf(wasm, { app: 1, open: true }).map(p => C.makeOp(a, { ...p, nonce: nonce++ }, w.chain.id, C.FEE, true)) }); assert.equal(A.readApp(w.chain, 1).at, w.chain.height + A.UPDATE_WAIT);
  while (w.chain.height < A.readApp(w.chain, 1).at - 2) w.go(); const before = JSON.stringify([...w.games().anglers]); w.go({ plays: [w.play(c, [1, 0, 7, 1, 0], U / 4n)] }); assert.ok(A.readApp(w.chain, 1).next); w.go(); assert.ok(!A.readApp(w.chain, 1).next); assert.notEqual(JSON.stringify([...w.games().anglers]), before);
  assert.equal(w.view(ask).readInt32LE(0), 300); const { made } = w.go({ plays: [w.play(b, [6, 0, 7, 1, 0, 9, 0], (POND + C.FEE) * 9n - C.FEE)] }); assert.equal(failed(made).length, 0); assert.equal(w.games().runs.get(b.address).left, 8); assert.equal(Number(w.games().anglers.get(b.address).split('|')[2]), 31);
  assert.equal(failed(w.go({ plays: [w.play(a, [1, 0, 7, 1, 0], POND)] }).made).length, 0);
});
test('far more casts than one block can hold, with the limits before and after STACK_FROM: the rest wait their turn and nothing ever fails', () => {
  for (const stackFrom of [1e9, 1]) {
    const w = world(1500, { stackFrom }), { folk } = w; fund(w, 300n); w.go({ ops: [w.call(folk[0], [9])] }); w.go(); const n = 5, b = Buffer.from([6, 0, 7, 1, 0, n, 0]); let most = 0, casts = 0, blocks = 0;
    const count = made => { assert.equal(failed(made).length, 0, JSON.stringify(failed(made))); const e = made.events.find(e => e.type === 'app woke'); most = Math.max(most, e.logs.length); casts = Math.max(casts, G.eventsOf(e.logs, {}).filter(x => x.type === 'fish').length); };
    for (let k = 10; k < 1500; k += 300) count(w.go({ plays: folk.slice(k, k + 300).map(f => w.play(f, b, (POND + C.FEE) * BigInt(n) - C.FEE)), secs: 1000 }).made);
    while (w.games().runs.size && blocks++ < 100) count(w.go().made); assert.equal(w.games().runs.size, 0); const a = w.games().anglers; assert.ok(folk.slice(10, 1500).every(k => Number(a.get(k.address).split('|')[2]) === n));
    console.log(JSON.stringify({ stackFrom, blocks, most, casts }));
  }
});
