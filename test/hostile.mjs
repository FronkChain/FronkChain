// Attacks the rules with things a stranger could really post: properly signed actions with absurd contents, damaged copies
// of real posts, and pure noise. Nothing may crash or stall a node, FRONK may never appear or vanish, and a node that starts
// from a checkpoint has to agree with one that saw it all: node test/hostile.mjs [seed] [blocks]
import { createHash } from 'node:crypto';
import * as C from '../src/chain.js';
import * as F from '../src/fishing.js';
import * as P from '../src/play.js';
import * as W from '../src/farm.js';
import * as K from '../src/checkpoint.js';
import { newKey } from '../src/crypto.js';

const seed = Number(process.argv[2] ?? 1), blocks = Number(process.argv[3] ?? 60), sha = x => createHash('sha256').update(`${seed}:${x}`).digest(), U = C.UNIT;
let n = 0; const rnd = max => sha(`n${n++}`).readUInt32BE(0) % max, pick = l => l[rnd(l.length)];
const who = Array.from({ length: 5 }, (_, i) => newKey(sha(`k${i}`).toString('hex'))), genesis = C.makeGenesis({ founder: who[0].address, startRound: 100, oreNetwork: 'same', postNetwork: 'same' });
let chain = new C.Chain(genesis);
for (const k of who) { chain.balances.set(k.address, chain.balance(k.address) + 20_000n * U); chain.supply += 20_000n * U; W.keepFarmer(chain, k.address, { ...W.farmer(chain, k.address), xp: 700_000 }); W.keepStore(chain, k.address, { crops: Array(8).fill(9), golden: Array(8).fill(2), seeds: Array(8).fill(4), fish: new Map([[0, 5], [1, 3], [4, 6]]) }); }
const WILD = [0, 1, 2, 3, 4, 5, 7, 8, 24, 25, 26, 99, 100, 101, 127, 128, 255, 256, 999, 65535, 65536, 2 ** 31, 2 ** 32 - 1], AMOUNTS = [0n, 1n, 50_000n, U, 5n * U, 100n * U, 25_000n * U, 2n ** 63n - 1n, 2n ** 63n, 2n ** 64n - 1n], TEXTS = ['hi', '', ' ', '__proto__', '123n', '~5n', '@@1', '@', '"]', '\\u0000', '\u202e', '🐕'.repeat(70), 'x'.repeat(280), '{"a":1}', 'constructor'];
// What it really costs, so that the rest of the action gets a look too.
const fair = (kind, o) => { try { return { transfer: 1n, lock: 10n * U, unlock: U, link: 0n, unlink: 0n, flag: 0n, wear: 0n, unsell: 0n, compost: 0n, cook: 0n, sell: 0n, icon: 0n, givefish: 0n, tip: 1n, name: chain.namePrice, feed: P.MEAL_PRICE, christen: P.CHRISTEN_PRICE, post: o.parent ? P.REPLY_PRICE : P.TOPIC_PRICE, rent: W.RENTS[o.field - 1], bait: F.BAITS[o.bait].price * BigInt(o.count), rod: F.rodPrice(o.level - 1), cast: F.CAST_PRICE, move: U, farm: W.CROPS[o.crop]?.price ?? 0n, bid: W.leastBid(chain.auction) }[kind] ?? 0n; } catch { return 0n; } };
const made = {}, landed = {}; let time = 1_800_000_000, slowest = 0, posted = 0, old = [];
for (let i = 0; i < blocks; i++) {
  const id = String(chain.nextRound), h = chain.height + 1, ops = [], mails = [], nonces = new Map(), trial = chain.sketch();
  for (let j = 0; j < 700; j++) {
    const k = pick(who), kind = pick(Object.keys(C.FIELDS)), to = pick([...who.map(w => w.address), newKey(sha('stranger').toString('hex')).address]), t = F.tankOf(chain, k.address), next = nonces.get(k.address) ?? chain.nonces.get(k.address) ?? 0;
    const rest = { to, name: pick(['__proto__', '777n', 'constructor', 'toString', 'abc', 'Zed', '']), text: pick(TEXTS), consent: '1'.repeat(64), pixels: Array.from({ length: rnd(4) }, () => [pick(WILD), pick(WILD)]), mask: W.toMask(Array.from({ length: rnd(9) }, () => rnd(25))), on: !!rnd(2), wide: !!rnd(2) };
    for (const f of ['icon', 'crop', 'field', 'pet', 'trophy', 'first', 'second', 'third', 'what', 'item', 'price', 'listing', 'auction', 'hat', 'parent', 'post', 'turn', 'monster', 'move', 'spot', 'tile', 'bait', 'level', 'count']) rest[f] = pick(WILD);
    rest.fish = pick([...WILD, t[0]?.id ?? 0]); rest.block = pick([h, h - 1, h + 1, ...WILD]); if (rnd(3)) rest.pet = chain.pet?.n ?? 1;
    try {
      const op = C.makeOp(k, { kind, nonce: rnd(8) ? next : pick([0, 2 ** 32 - 1, next + 1]), amount: rnd(2) ? pick(AMOUNTS) : fair(kind, rest), ...rest }, chain.id, C.FEE);
      if (!C.decodePost(C.encodePost({ type: 'mail', op }))) continue; // it can't even be written down
      made[kind] = (made[kind] ?? 0) + 1; if (!rnd(4)) { mails.push(op); continue; }
      try { trial.apply(op); ops.push(op); nonces.set(k.address, next + 1); } catch { if (!rnd(12)) ops.push(op); } // what the rules let through is the interesting part
    } catch { /* nor can this */ }
  }
  const round = { slot: (h + 1) * 360, shut: (h + 1) * 360 - 60, lode: h % 7 ? '0' : '900', id, time: time + 79, rng: String(sha(`r${h}`).readBigUInt64BE(0)), winningSquare: rnd(25), minted: '120000000000', sol: Array.from({ length: 25 }, () => String(rnd(4e9))), miners: who.slice(0, 4).map(k => [k.address, String(rnd(1e6)), String(1 + rnd(1e6))]) };
  const d = chain.duties(round), maker = who.find(k => k.address === (d.runner ?? d.standIns[0])) ?? who[0];
  const texts = [...mails.map(op => ({ type: 'mail', op })), ...C.makeSwiftBlocks(maker, id, ops.slice(0, 250), new Set(), chain.id, true)].flatMap(p => { try { return [C.encodePost(p)]; } catch { return []; } });
  for (let j = 0; j < 60; j++) { const b = Buffer.from(pick([...texts, ...old]) ?? 'Rk0=', 'base64'); for (let x = 1 + rnd(3); x--;) b[rnd(b.length)] = rnd(256); texts.push((rnd(4) ? b : b.subarray(0, rnd(b.length))).toString('base64')); } // damaged, or cut short
  for (let j = 0; j < 20; j++) texts.push(Buffer.concat([Buffer.from(pick(['FM', 'FB', 'FN', 'FA', 'FX', 'FS', 'FD', 'FC', 'zz'])), ...Array.from({ length: rnd(20) }, () => sha(`j${n++}`))]).toString('base64'));
  texts.push(...old.slice(0, 30)); old = texts.slice(-90); // and some from before, once more
  const heard = texts.flatMap(t => { const p = C.decodePost(t); return p ? [{ ...p, time: round.time + (p.type === 'block' ? 4 : p.type === 'mail' ? -rnd(60) : 5) }] : []; }), { cut } = chain.cutoff(round, heard), posts = heard.filter(p => p.time <= cut), twin = K.restore(chain.genesis, K.capture(chain, null)).chain; twin.posts = [...chain.posts];
  posted += posts.length; const before = performance.now(), b = chain.step(round, structuredClone(posts)); slowest = Math.max(slowest, performance.now() - before); time = round.time;
  for (const op of b.ops) landed[op.kind] = (landed[op.kind] ?? 0) + 1;
  const sum = l => [...l].reduce((x, y) => x + y, 0n), all = sum(chain.balances.values()) + sum(chain.locked.values()) + sum([...chain.waiting.keys()].map(x => chain.waitingSum(x))) + sum(chain.unlocking.map(u => u[1])) + chain.fishPot + chain.seasonPot + W.heldHere(chain);
  if (all !== chain.supply || [...chain.balances.values(), ...chain.locked.values()].some(v => v < 0n)) throw new Error(`block ${h}: ${all} in all, but ${chain.supply} should exist`);
  twin.step(round, structuredClone(posts)); if (twin.fingerprint !== chain.fingerprint) throw new Error(`block ${h}: a node that started from a checkpoint disagrees`);
  if (Object.prototype.a || Object.keys(Object.prototype).length) throw new Error('something changed every object');
}
if (slowest > 5000) throw new Error(`a block took ${Math.round(slowest)} ms`);
console.log(`${chain.height} blocks, ${posted} hostile posts, ${Object.values(landed).reduce((a, b) => a + b, 0)} of them allowed${process.env.SEEN ? `, slowest ${Math.round(slowest)} ms ${JSON.stringify({ made, landed })}` : ''}`);
