// Plays the same made-up chain every time, with every kind of action in it, and prints its last fingerprint. Every computer
// has to print the same, whichever version of Node.js, time zone or language it has: node test/same.mjs [seed] [blocks]
import { createHash } from 'node:crypto';
import * as C from '../src/chain.js';
import * as B from '../src/battle.js';
import * as F from '../src/fishing.js';
import * as P from '../src/play.js';
import * as W from '../src/farm.js';
import * as K from '../src/checkpoint.js';
import { newKey } from '../src/crypto.js';

const seed = Number(process.argv[2] ?? 1), blocks = Number(process.argv[3] ?? 400), sha = x => createHash('sha256').update(`${seed}:${x}`).digest(), U = C.UNIT;
let n = 0; const rnd = max => sha(`n${n++}`).readUInt32BE(0) % max, pick = l => l[rnd(l.length)];
const who = Array.from({ length: 7 }, (_, i) => newKey(sha(`k${i}`).toString('hex'))); let chain = new C.Chain(C.makeGenesis({ founder: who[0].address, startRound: 100, oreNetwork: 'same', postNetwork: 'same' }));
for (const k of who) { chain.balances.set(k.address, chain.balance(k.address) + 20_000n * U); chain.supply += 20_000n * U; W.keepFarmer(chain, k.address, { ...W.farmer(chain, k.address), xp: 400_000 + 90_000 * n++ }); }
let time = 1_800_000_000; const seen = {};
for (let i = 0; i < blocks; i++) {
  const h = chain.height + 1, id = String(chain.nextRound), ops = [], loose = [];
  for (const k of who) for (let j = 0; j < 3; j++) {
    const me = k.address, to = pick(who).address, f = W.farmer(chain, me), s = W.store(chain, me), t = F.tankOf(chain, me), a = F.angler(chain, me), empty = f.plots.map((p, x) => (!p && W.openField(f, Math.floor(x / 25), h) ? x : -1)).filter(x => x >= 0), crop = rnd(8), some = empty.filter(() => rnd(2)), stall = pick([...chain.stalls.keys()].concat('0')), sold = chain.stalls.get(stall);
    const o = pick([
      () => ({ kind: 'transfer', to, amount: BigInt(1 + rnd(9e6)) }), () => ({ kind: pick(['lock', 'unlock']), amount: BigInt(10 + rnd(90)) * U }), () => ({ kind: 'name', name: `N${sha(me).toString('hex').slice(0, 5)}${rnd(9)}`, amount: chain.namePrice }),
      () => ({ kind: 'feed', pet: chain.pet?.n ?? 1, amount: P.MEAL_PRICE }), () => ({ kind: 'post', text: pick(['hi', 'İstanbul ßtraße', '日本 🐕', 'e\u0301']) + rnd(99), parent: 0, amount: U }), () => ({ kind: 'bait', bait: 1, count: 1 + rnd(9) }), () => ({ kind: 'rod', level: a.rod + 1, amount: a.rod < 6 ? F.rodPrice(a.rod) : 1n }),
      () => ({ kind: 'farm', crop, mask: W.toMask(some), amount: W.CROPS[crop].price * BigInt(Math.max(0, some.length - s.seeds[crop])) }), () => ({ kind: 'farm', crop: 255, mask: W.toMask([]), amount: 0n }), () => { const x = 1 + rnd(4); return { kind: 'rent', field: x, amount: W.RENTS[x - 1] }; },
      () => ({ kind: 'cook', pet: chain.pet?.n ?? 1, fish: [...s.fish.keys()][0] ?? 255, trophy: 0, first: rnd(8), second: rnd(8), third: rnd(8), amount: 0n }), () => ({ kind: 'compost', field: rnd(5), crop: t[0] ? 255 : rnd(8), fish: t[0]?.id ?? 0, amount: 0n }),
      () => ({ kind: 'sell', what: t.length ? 0 : 1, item: t[0]?.id ?? rnd(8), price: 10_000 * (1 + rnd(900)), amount: 0n }), () => ({ kind: 'buy', listing: Number(stall), amount: sold ? BigInt(sold.split('|')[2]) * 105n / 100n : 1n }), () => ({ kind: 'unsell', listing: Number(stall), amount: 0n }),
      () => ({ kind: 'bid', auction: chain.auction?.no ?? 1, amount: chain.auction ? W.leastBid(chain.auction) + BigInt(rnd(999)) : U }), () => ({ kind: 'wear', hat: rnd(5), amount: 0n }),
    ])();
    if (o.kind === 'bait') o.amount = F.BAITS[1].price * BigInt(o.count);
    ops.push({ k, o });
  }
  const trial = chain.sketch(), good = []; for (const { k, o } of ops) { const op = C.makeOp(k, { nonce: trial.nonces.get(k.address) ?? 0, ...o }, chain.id, C.FEE); try { trial.apply(op); good.push(op); seen[o.kind] = (seen[o.kind] ?? 0) + 1; } catch { /* not allowed right now */ } }
  for (const k of who) { loose.push(C.makeOp(k, { kind: 'cast', amount: F.CAST_PRICE, nonce: 0, block: h, spot: Math.min(4, F.angler(chain, k.address).rod - 1), tile: rnd(25), wide: !!rnd(2), bait: rnd(4) }, chain.id, C.FEE)); const m = chain.battle && B.active(chain.battle, chain.battle.side); if (m && B.sideOf(k.address) === chain.battle.side) loose.push(C.makeOp(k, { kind: 'move', amount: U, nonce: 0, turn: chain.battle.turn, monster: m.m, move: rnd(4) }, chain.id, C.FEE)); }
  const round = { slot: (h + 1) * 360, shut: (h + 1) * 360 - 60, lode: h % 7 ? '0' : '900', id, time: time + (rnd(40) ? 79 : 30_000), rng: String(sha(`r${h}`).readBigUInt64BE(0)), winningSquare: rnd(30) < 25 ? rnd(25) : null, minted: '120000000000', sol: Array.from({ length: 25 }, () => String(rnd(4e9))), miners: who.slice(0, 5).map(k => [k.address, String(rnd(1e6)), String(1 + rnd(1e6))]) };
  if (round.winningSquare === null) round.winningSquare = undefined;
  const d = chain.duties(round), maker = who.find(k => k.address === (d.runner ?? d.standIns[0])) ?? who[0], posts = [...loose.map((op, x) => ({ type: 'mail', op, t: round.time - 79 + 1 + x })), ...C.makeSwiftBlocks(maker, id, good, new Set(), chain.id, true).map(b => ({ ...b, t: round.time + 4 }))];
  for (const e of chain.step(round, posts.map(({ t: at, ...p }) => ({ ...C.decodePost(C.encodePost(p)), time: at }))).events) seen[`e ${e.type}`] = (seen[`e ${e.type}`] ?? 0) + 1; time = round.time;
  // Nothing may appear or vanish, and nobody may owe anything.
  const sum = l => [...l].reduce((x, y) => x + y, 0n), all = sum(chain.balances.values()) + sum(chain.locked.values()) + sum([...chain.waiting.keys()].map(x => chain.waitingSum(x))) + sum(chain.unlocking.map(u => u[1])) + chain.fishPot + chain.seasonPot + W.heldHere(chain);
  if (all !== chain.supply || [...chain.balances.values()].some(v => v < 0n)) throw new Error(`block ${h}: ${all} in all, but ${chain.supply} should exist`);
  // With RESTART set, the node starts over from a saved copy again and again. That must change nothing.
  if (process.env.RESTART && h % Number(process.env.RESTART) === 0) { const posts = chain.posts; chain = K.restore(chain.genesis, K.capture(chain, null)).chain; chain.posts = posts; }
}
console.log(chain.height, chain.fingerprint, process.env.SEEN ? JSON.stringify(seen) : '');
