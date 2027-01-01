// What came to the farm later: the compost heap, daily orders, stars for each crop, helping a neighbor, things to put up, and the town's goal.
// The rules are in fronkonomy/farm.ts. This says the same for the pages, and test/village.test.js holds the two next to each other. `node` is a FronkNode.
import { formatAmount, UNIT } from './chain.js';
import { isAddress, sha256 } from './crypto.js';
import { SPECIES } from './fishing.js';
import { farmLevel } from './levels.js';
import * as F from './farm.js';
import { priceOf, THINGS as PUT_UP } from './prices.js';

export const VILLAGE_KINDS = ['heap', 'order', 'help', 'putup', 'gift'], FISH = 24; // fish have 24 on top of their number
export const STARS = [400, 250, 150, 120, 80, 50, 40, 25], STEPS = [1, 4, 20], HELPS = 3, WEEK = 7, MARKS = [4, 2, 1], RAINS = [8, 16, 32], BONUS = 10; // each star makes golden ones that much likelier, in %
export const THINGS = [['Scarecrow', 5], ['Flower bed', 8], ['Mushroom ring', 10], ['Beehives', 15], ['Duck pond', 20], ['Old tractor', 30], ['Windmill', 50], ['Statue of Fronk', 100]].map(([name, price]) => ({ name, price: BigInt(price) * UNIT }));
const EASY = [0, 1, 2, 21, 22, 35], ANY = [4, 5, 6, 8, 9, 12, 23, 24, 25, 26, 27, 36, 39], NEW = { grown: Array(8).fill(0), known: false, things: 0, orderDay: 0, orders: 0, helpDay: 0, helpedDay: 0, helped: 0, gave: 0, gaveWeek: 0 };
export const starsOf = (crop, n) => STEPS.filter(k => n >= STARS[crop] * k).length;
export const yardOf = (chain, address) => { const y = chain.yards?.get(address) ?? NEW; return y.known ? y : { ...y, grown: y.grown.map((n, i) => (i ? n : n + F.farmer(chain, address).harvested)) }; }; // all that was grown before counts as carrots
/** What one of something is worth in the heap, in an order and to the town: the water it took. */
export const worth = code => (code < FISH ? F.CROPS[code].water : SPECIES[code - FISH].rarity ? 20 : 10);
/** Water for each plot from one rare fish, by its rarity, or from one golden crop. */
export const COMPOST = [0, 0, 12, 24, 60, 1000], GOLDEN_COMPOST = 24;
export const thing = code => (code < 8 ? F.CROPS[code].name : code < 16 ? F.cropName(F.GOLD + code - 8) : SPECIES[code - FISH].name);
const mix = (a, b) => { let h = a ^ Math.imul(b + 1, 0x5E3779B1); h = Math.imul(h ^ h >>> 15, 0x05EBCA6B); h = Math.imul(h ^ h >>> 13, 0x42B2AE35); return (h ^ h >>> 16) & 0x7fffffff; };
const few = (points, each) => { const n = Math.max(1, Math.floor(points / each)); return n > 9 ? Math.floor(n / 5) * 5 : n; };
/** Today's three orders for a farmer of this level: what they take, the points they bring, and the seeds. */
export function ordersFor(seed, level) {
  const top = F.CROPS.findLastIndex(c => c.level <= level), budget = 100 + 80 * top;
  return [0, 1, 2].map(no => {
    const takes = []; if (no !== 1) { const c = mix(seed, no) % (no ? top + 1 : Math.max(1, top)); takes.push([c, few(no ? Math.trunc(budget / 2) : budget, F.CROPS[c].water)]); }
    if (no) { const kinds = no === 1 ? EASY : ANY; takes.push([FISH + kinds[mix(seed, 10 + no) % kinds.length], no === 1 ? 3 + mix(seed, 20) % 4 : 1 + mix(seed, 21) % 2]); }
    const points = Math.floor(takes.reduce((n, [c, k]) => n + worth(c) * k, 0) / 2); let s = top; while (s > 0 && F.CROPS[s].water > points) s--;
    return { no, takes, points, seeds: [s, Math.floor(points / F.CROPS[s].water)] };
  });
}

const whole = (x, why) => { const v = Number(x); if (!Number.isSafeInteger(v) || v < 0) throw new Error(why ?? 'Unclear'); return v; };
const listOf = l => { if (!Array.isArray(l)) throw new Error('Say what, and how many'); const out = l.map(([c, n]) => [whole(c), whole(n, 'Say how many')]).filter(x => x[1]); if (!out.length) throw new Error('Choose something first'); if (out.some(([c, n]) => c > 255 || n > 65535) || out.length > 100) throw new Error('That’s too much at once'); return out; };
export function prepareVillage(plan, kind, from, { field, list, order, to, thing: what }) {
  if (!plan.town) throw new Error('That opens with the next games update');
  if (kind === 'heap') return { field: whole(field), list: listOf(list), amount: 0n }; if (kind === 'gift') return { list: listOf(list), amount: 0n };
  if (kind === 'order') return { order: whole(order), amount: 0n }; if (kind === 'help') { if (!isAddress(to)) throw new Error('Whose farm?'); return { to, amount: 0n }; }
  const t = THINGS[whole(what)]; if (!t) throw new Error('There is no such thing'); return { thing: Number(what), amount: priceOf(plan, PUT_UP + Number(what)) };
}

const growing = (chain, f) => f.plots.filter((p, i) => p && !F.ripe(chain, p, i)).length, bits = n => THINGS.map((_, i) => i).filter(i => n >> i & 1);
/** On how many fields something is growing. That's how many of somebody else's fields can be watered. */
export const growingFields = (chain, a) => new Set(F.farmer(chain, a).plots.flatMap((p, i) => (p && !F.ripe(chain, p, i) ? [Math.floor(i / 25)] : []))).size;
export const NEIGHBORS = 6;
/** How many plots somebody could water there today, or 0. */
export const canHelp = (chain, a) => { if (!chain.town) return 0; const y = yardOf(chain, a); return y.helpedDay === chain.dayNo && y.helped >= HELPS ? 0 : growing(chain, F.farmer(chain, a)); };
/** The same all day, also when new farmers join: each has their own place in line. */
function nearby(node, me, key, ok) {
  const all = node.nearby_ ??= new Map(); let l = all.get(me);
  const size = node.world.farms.size;
  if (l?.key !== key || l.size !== size) { if (all.size > 200) all.clear(); const rank = a => sha256(Buffer.from(`${key} ${me} ${a}`)).toString('hex'); l = { key, size, order: [...node.world.farms.keys()].filter(a => a !== me).map(a => [rank(a), a]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1]) }; all.set(me, l); }
  const out = []; for (const a of l.order) { if (ok(a)) out.push(a); if (out.length === NEIGHBORS) break; } return out;
}
export function villageView(node, address, me = address) {
  const { world: chain } = node; if (!chain.town) return null; const { chain: plan, ready } = node.outlook(), doing = ready.filter(o => o.from === me && VILLAGE_KINDS.includes(o.kind)), who = a => ({ address: a, name: node.nameOf(a), yours: !!node.mine(a) });
  const s = F.store(plan, me), y = yardOf(plan, me), was = yardOf(chain, me), t = plan.town, day = plan.dayNo, have = code => (code < FISH ? s.crops[code] : s.fish.get(code - FISH) ?? 0), item = code => ({ code, name: thing(code), have: have(code), worth: worth(code), ...(code < FISH ? { crop: code } : { species: code - FISH }) }), today = (d, n) => (d === day ? n : 0);
  // Six a day, drawn for each wallet anew. If nothing grows at one of them any more, or it had enough water, the next one in line takes its place.
  const farms = nearby(node, me, `${day} ${t.seed}`, a => canHelp(plan, a)).map(a => { const f = F.farmer(plan, a), x = yardOf(plan, a); return { ...who(a), level: farmLevel(plan, f.xp), growing: growing(plan, f), helped: today(x.helpedDay, x.helped), stars: x.grown.reduce((n, g, c) => n + starsOf(c, g), 0), things: bits(x.things), crops: [...new Set(f.plots.filter(Boolean).map(p => p.crop))].slice(0, 4) }; });
  return {
    orders: ordersFor(t.seed, farmLevel(plan, F.farmer(plan, me).xp)).map(o => ({ no: o.no, points: o.points, seeds: { crop: o.seeds[0], name: F.CROPS[o.seeds[0]].name, n: o.seeds[1] }, takes: o.takes.map(([c, n]) => ({ ...item(c), n })), done: !!(today(y.orderDay, y.orders) >> o.no & 1), coming: doing.some(d => d.kind === 'order' && d.order === o.no) })),
    stars: F.CROPS.map((c, i) => { const n = y.grown[i], k = starsOf(i, n); return { crop: i, name: c.name, n, stars: k, next: k < 3 ? STARS[i] * STEPS[k] : null }; }), bonus: BONUS, steps: STARS.map(n => STEPS.map(k => n * k)),
    town: { crop: t.crop, name: F.CROPS[t.crop].name, goal: t.goal, given: t.given, stage: t.stage, givers: t.givers, days: WEEK - (t.days - 1) % WEEK, mine: y.gaveWeek === t.week ? y.gave : 0, last: t.lastGoal ? { goal: t.lastGoal, given: t.lastGiven } : null, reached: t.reached, ...(t.began && { flows: { days: Math.floor((plan.last.time / 60 - t.began) / 1440), left: t.done ? Math.max(1, Math.ceil((t.done + 1440 - plan.last.time / 60) * 60)) : null, took: t.took ? Math.max(1, Math.round(t.took / 1440)) : null } }), capped: !!plan.grown && !node.pondFlat, eases: 14, marks: MARKS.map((k, i) => ({ at: Math.floor(t.goal / k), water: t.since ? RAINS[i] : RAINS[i] / 2 })), giving: doing.some(d => d.kind === 'gift') },
    stock: [...F.CROPS.map((_, i) => i), ...[...s.fish.keys()].filter(F.pantryFish).sort((a, b) => a - b).map(k => FISH + k)].map(item).filter(x => x.have > 0), heaping: doing.filter(d => d.kind === 'heap').map(d => d.field),
    things: THINGS.map((x, i) => ({ no: i, name: x.name, price: formatAmount(priceOf(chain, PUT_UP + i)), have: !!(y.things >> i & 1), coming: !!(y.things >> i & 1) && !(was.things >> i & 1) })),
    help: { used: y.helpDay === day, most: HELPS, fields: node.newest ? growingFields(plan, me) : null }, farms, others: Math.max(0, chain.farms.size - farms.length - (chain.farms.has(me) ? 1 : 0)),
  };
}
/** For the bell: somebody watered your farm. */
export function helpNotices(op, own, add, who) { if (op.kind === 'help' && own(op.to) && !own(op.from)) add('helped', { to: who(op.to), by: who(op.from) }); }
