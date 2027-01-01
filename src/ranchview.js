// What the page shows of the Ranch. The rules are in ranch.js, and what counts is in the Fronkonomy app. `node` is a FronkNode.
import * as P from './prices.js';
import { formatAmount, UNIT } from './chain.js';
import { isAddress } from './crypto.js';
import { holding } from './trophies.js';
import { charmOf, drawer, goodDay } from './trips.js';
import * as F from './farm.js';
import { fishName, formatWeight, prizesOf, RARITY, SPECIES, SPOTS, tankOf, worst } from './fishing.js';
import * as R from './ranch.js';

export const RANCH_KINDS = ['egg', 'hatch', 'nourish', 'cuddle', 'drill', 'callit', 'race', 'fight', 'goodbye', 'bed', 'warmmeal', 'medicine', 'setfree', 'little'];
export const FOODS = [...F.CROPS.map(c => c.name), ...SPOTS.map(s => `Fish from the ${s.name.replace(/^The /, '')}`)];
const PRICES = { egg: P.EGG, hatch: P.HATCH, drill: P.DRILL, name: P.NAMING, entry: P.ENTRY }, whoIn = node => a => a && { address: a, name: node.nameOf(a), yours: !!node.mine(a) };
const wallet = (node, address) => (isAddress(address) ? address : node.wallets[0].address), clock = chain => chain.height;
/** About when a block is, for the page's countdowns: the Ranch itself only knows blocks. */
const when = (chain, h) => (chain.last?.time ?? 0) + (h - chain.height) * R.BLOCK;
const left = (chain, at) => Math.max(1, at - chain.height);

/** One action, with the price from the rules. */
export function prepareRanch(plan, kind, from, { id, egg, food, trophy, stat, hard, name, plan: moves, on, fish, first, second, third }) {
  if (!plan.ranch) throw new Error('This chain has no ranch yet');
  const n = x => { const v = Number(x ?? 0); if (!Number.isSafeInteger(v) || v < 0) throw new Error('Unclear'); return v; };
  if (kind === 'egg') return { amount: P.priceOf(plan, P.EGG) };
  if (kind === 'setfree') { if (!plan.fightPot) throw new Error('That opens with the next games update'); const e = plan.nests.get(from)?.eggs.find(x => x.no === n(egg)); if (!e) throw new Error('you don’t have that egg'); if (e.parent) throw new Error('A fronkling left that one to you'); return { egg: e.no, amount: 0n }; }
  if (kind === 'hatch') { const e = plan.nests.get(from)?.eggs.find(x => x.no === n(egg)); if (!e) throw new Error('you don’t have that egg'); return { egg: e.no, amount: e.parent ? P.priceOf(plan, P.HATCH) : 0n }; }
  if (kind === 'nourish') return { id: n(id), food: trophy ? 255 : n(food), trophy: Number(trophy) < 0 && Number.isInteger(Number(trophy)) ? Number(trophy) : n(trophy), amount: 0n };
  if (kind === 'drill') return { id: n(id), stat: n(stat), hard: !!hard, amount: P.priceOf(plan, P.DRILL) };
  if (kind === 'callit') return { id: n(id), name: String(name ?? '').trim(), amount: P.priceOf(plan, P.NAMING) };
  if (kind === 'little') { const z = plan.fronklings.get(n(id)); if (!z) throw new Error('There is no such fronkling'); const d = R.ageOf(z, clock(plan)); if (d >= R.YOUNG) throw new Error('It’s big enough for the real races now'); if ((z.little ?? 0) >> d & 1) throw new Error('One race a day is plenty for a little one'); if (z.nap) throw new Error('It’s asleep'); if (z.sick) throw new Error('It’s ill'); return { id: z.id, amount: 0n }; }
  if (kind === 'race') return { id: n(id), amount: P.priceOf(plan, P.ENTRY) };
  if (kind === 'fight') { if (!Array.isArray(moves) || moves.length !== R.TURNS || moves.some(m => ![0, 1, 2].includes(m))) throw new Error('A plan takes six moves'); return { id: n(id), plan: moves, amount: P.priceOf(plan, P.ENTRY) }; }
  if (kind === 'bed') return { id: n(id), on: !!on, amount: 0n };
  if (kind === 'warmmeal' || kind === 'medicine') { // better to hear it here than to pay the fee for nothing
    const z = plan.fronklings.get(n(id)); if (kind === 'medicine' && !z?.sick) throw new Error('It isn’t ill');
    const s = F.store(plan, from), need = new Map(); for (const c of kind === 'warmmeal' ? [n(first), n(second), n(third)] : [...R.ILLS[z.sick][1], n(third)]) need.set(c, (need.get(c) ?? 0) + 1);
    for (const [c, m] of need) if (((c >= F.GOLD ? s.golden[c - F.GOLD] : s.crops[c]) ?? 0) < m) throw new Error(`You don’t have ${m} × ${F.cropName(c).toLowerCase()}`);
  }
  if (kind === 'warmmeal') return { id: n(id), fish: n(fish), first: n(first), second: n(second), third: n(third), amount: 0n };
  if (kind === 'medicine') return { id: n(id), fish: n(fish), third: n(third), amount: 0n };
  return { id: n(id), amount: 0n };
}
const WHY = [null, 'From training while it was worn out.', 'From going without food for a whole day.', 'From training hard while it was worn out.', 'From being sad for days.'], WATER = SPOTS.map(s => `a small fish from the ${s.name.replace(/^The /, '').toLowerCase()}`);
const illCard = (z, chain) => { const [name, crops, spot] = R.ILLS[z.sick], c = crops.map(i => F.CROPS[i].name.toLowerCase()); return { what: z.sick, name, why: WHY[z.sick], until: when(chain, z.sickAt + R.ILL * R.DAY), crops, spot, water: WATER[spot], needs: c[0] === c[1] ? `two ${c[0]}${/o$/.test(c[0]) ? 'es' : 's'}` : c.map(x => `one ${x}`).join(', '), tried: [0, 1, 2, 3].filter(i => z.tried >> i & 1).map(i => F.CROPS[i].name) }; };

/** What a page needs to draw it: fronk pictures come from these alone. */
export const looks = z => ({ body: z.body, kind: z.kind, seed: z.seed, shiny: !!z.shiny, fed: Object.fromEntries(R.TRAITS.map(([n], i) => [n, R.levelOf(z.traits[i])]).filter(x => x[1])) });
export const small = (z, now) => ({ id: z.id, name: R.nameOf(z), ...looks(z), stage: R.stageOf(z, z.gone || Math.min(now, R.lifeEnds(z))), gen: z.gen });
const wildLooks = x => ({ id: 0, name: `A wild ${R.BODIES[x.body].toLowerCase()}`, wild: true, body: x.body, kind: x.kind, seed: x.seed, shiny: false, fed: {}, stage: 2 });
function card(node, chain, raw, me) {
  const now = clock(chain), z = R.asOf(raw, now), ends = R.lifeEnds(z), over = !z.gone && now >= ends;
  return {
    ...small(z, now), cups: raw.cups ?? [], ...(z.charm && { charm: charmOf(z.charm) }), owner: whoIn(node)(z.owner), mine: z.owner === me, bodyName: R.BODIES[z.body], kindName: R.KINDS[z.kind], age: R.ageOf(z, z.gone || Math.min(now, ends)), leaves: when(chain, ends), left: Math.max(0, ends - now) * R.BLOCK, over, gone: z.gone || null, egg: z.egg || null, parent: z.parent || null,
    stats: R.STATS.map((name, i) => ({ name, n: z.stats[i], grade: z.grade[i], bonus: R.bonus(z, i) + R.charmed(z, i), worn: R.charmed(z, i), pace: Math.round(R.GROWTH[z.grade[i]] / R.GROWTH[2] * 100) - 100, costs: R.STATS[R.OPPOSITE[i]], foods: FOODS.filter((_, f) => R.FOOD[f][0].some(t => R.TRAITS[t][1] === i)) })), strength: R.rating(z), energy: z.energy, mood: z.mood, full: z.full, bond: z.bond, bonded: z.bond >= R.BOND, temper: z.temper, temperName: R.TEMPERS[z.temper],
    like: FOODS[z.like], hate: FOODS[z.hate], strain: z.strain, record: { races: z.races, wins: z.wins, fights: z.fights, victories: z.victories, points: z.points }, traits: R.TRAITS.map(([name, stat], i) => ({ name, stat, n: z.traits[i], level: R.levelOf(z.traits[i]) })).filter(t => t.n),
    hungry: z.full < R.MEALS_FULL, playAt: z.pet ? when(chain, z.pet + R.PET_WAIT) : 0, squares: R.luckySquares(z), old: R.ageOf(z, now) >= R.YOUNG, nap: !!z.nap, warmAt: z.warm ? when(chain, z.warm + R.DAY) : 0, ill: z.sick && !z.gone && !over ? illCard(z, chain) : null,
  };
}
/** Little races, for those too young for the big ones: one on each of their first three days. */
function littleCard(node, chain, z, me, busy) {
  if (!node.newest || z.gone) return null; const now = clock(chain), d = R.ageOf(z, now), last = [2, 1, 0].map(i => z.id * 4 + i).find(no => chain.littles.has(no)); if (d >= R.YOUNG && (last === undefined || d > R.YOUNG)) return null;
  const run = last === undefined ? null : (l => { const order = [...l].sort((a, b) => sum(a) - sum(b)), i = l.findIndex(x => x.id === z.id); return { no: last, place: order.indexOf(l[i]) + 1, of: l.length }; })(chain.littles.get(last).heats[0]);
  return { open: d < R.YOUNG, ran: !!((z.little ?? 0) >> d & 1), on: busy, next: d + 1 < R.YOUNG ? when(chain, z.born + (d + 1) * R.DAY) : null, run };
}
const eggCard = (node, chain, e, me) => ({ no: e.no, parent: e.parent ? card(node, chain, chain.fronklings.get(e.parent), me) : null });
const fresh = (plan, chain) => { const s = JSON.stringify; return z => s(chain.fronklings.get(z.id)) !== s(z); };

/** What it won in the last hour or so. The page only shows it to somebody who has seen the race or the fight. */
/** What a fronkling has been through in the last two days: the food, the care and how its training went. Races and fights have pages of their own, and nobody should read there how those went. */
export function history(node, id) {
  const mark = `${node.world.height} ${node.journal.size}`; if (node.pastOf_?.mark !== mark) node.pastOf_ = { mark, of: new Map() }; const had = node.pastOf_.of.get(id); if (had) return had;
  const out = [], put = (e, x) => { const last = out.at(-1); if (x.what === 'nourish' && last?.what === 'nourish' && last.ate === x.ate) last.n = (last.n ?? 1) + 1; else out.push({ ...x, height: e.h, time: e.t }); };
  for (const e of [...node.journal.values()].sort((a, b) => b.h - a.h)) {
    if (e.h <= node.world.height - 2216 || out.length > 40) break;
    for (const o of e.ops) if (o.id === id && ['nourish', 'warmmeal', 'cuddle', 'bed', 'callit'].includes(o.kind)) put(e, { what: o.kind, ...(o.ate && { ate: o.ate }), ...(o.kind === 'bed' && { on: !!o.on }), ...(o.name && { name: o.name }) });
    for (const x of e.ev) if (x.id === id && x.address) {
      if (x.type === 'drill') put(e, { what: 'drill', stat: R.STATS[x.stat], gain: x.gain, hard: !!x.hard, lucky: !!x.lucky });
      else if (['hatched', 'grown', 'glows'].includes(x.type)) put(e, { what: x.type, ...(x.temper && { temper: R.TEMPERS[x.temper] }) });
      else if (x.type === 'ill' || x.type === 'medicine') put(e, { what: x.type, ill: R.ILLS[x.ill]?.[0].toLowerCase(), how: x.how });
    }
  }
  return node.pastOf_.of.set(id, out.slice(0, 40)), out.slice(0, 40);
}
/** The name of something a fronkling eats, by its number. */
export const foodName = op => (op.trophy ? 'a trophy fish' : op.food >= 20 ? SPECIES[op.food - 20]?.name : op.food >= 10 ? F.cropName(F.GOLD + op.food - 10) : F.CROPS[op.food]?.name);
function lately(node, id) {
  for (let h = node.world.height, till = h - 60; h > till; h--) for (const x of node.journal.get(h)?.ev ?? []) if (x.id === id && x.type === 'raced' && x.place === 1) return `r${x.race}`; else if (x.id === id && x.type === 'fought' && x.won) return `f${x.bout}`;
  return null;
}
/** Everything on one page. */
export function ranchView(node, address) {
  const { world: chain } = node, me = wallet(node, address), who = whoIn(node); if (!chain.ranch) return { none: true, ...(!chain.bare && Number.isFinite(chain.appsFrom) && { opens: chain.appsFrom, left: Math.max(1, chain.appsFrom - chain.height) }) };
  const { chain: plan, ready } = node.outlook(), g = plan.ranch ? plan : chain, now = clock(chain), nest = g.nests.get(me) ?? { herd: [0, 0, 0], eggs: [], points: 0 }, was = chain.nests.get(me), doing = ready.filter(o => o.from === me && RANCH_KINDS.includes(o.kind)), h = g.ranch, changed = fresh(g, chain), store = F.store(g, me);
  const food = [...F.CROPS.flatMap((c, i) => [[i, store.crops[i], c.name, i, false], [10 + i, store.golden[i], F.cropName(F.GOLD + i), i, true]]), ...[...store.fish].filter(([k]) => F.pantryFish(k)).map(([k, n]) => [20 + k, n, SPECIES[k].name, 8 + SPECIES[k].spot, false])].filter(x => x[1]);
  const gives = (f, times, fish = -1) => ({ brings: R.FOOD[f][0].length > 3 ? ['a bit of everything'] : R.FOOD[f][0].map(t => R.TRAITS[t][0]), adds: (node.newRules ? R.addsOf(f, fish) : R.FOOD[f][1]).map(n => n * (times > 1 ? node.newRules ? R.RICH : 3 : 1)).map((n, i) => n && `${n > 0 ? '+' : ''}${n} ${R.STATS[i].toLowerCase()}`).filter(Boolean).slice(0, 3) });
  const entrants = l => l.map(x => { const z = g.fronklings.get(x.id); return z && { ...small(R.asOf(z, now), now), owner: who(z.owner), strength: x.strength, mine: z.owner === me }; }).filter(Boolean).sort((a, b) => b.strength - a.strength);
  const jobs = g.ranch.jobs ?? [];
  return {
    you: me, now, fee: formatAmount(chain.fee), price: Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, formatAmount(P.priceOf(chain, v))])), shares: P.ranchShares(chain), most: R.HERD, room: node.pondFlat ? R.NEST : 8, free: !!chain.fightPot, blockSecs: R.BLOCK,
    herd: nest.herd.filter(Boolean).map(id => { const z = g.fronklings.get(id); return z ? { ...card(node, g, z, me), coming: changed(z), won: lately(node, id), past: history(node, id), little: littleCard(node, g, z, me, jobs.some(j => j.little === id)), drills: jobs.filter(j => j.drill === id).map(j => ({ stat: j.stat, squares: j.squares })) } : { id, hatching: true }; }),
    eggs: nest.eggs.map(e => ({ ...eggCard(node, g, e, me), coming: !was?.eggs.some(x => x.no === e.no) })),
    food: food.map(([code, have, name, f, golden]) => ({ code, have, name, food: f, golden, ...(code >= 20 && { species: code - 20 }), ...(code < 20 && { crop: code >= 10 ? code : code }), ...gives(f, golden ? 4 : 1, code >= 20 ? code - 20 : -1) })),
    // Trophies of one kind are one entry, like everything else it eats. The smallest one goes first, and shiny ones stay apart.
    tank: [...holding(g, me).sort((x, y) => worst(x, y)).reduce((m, x) => { const k = `${x.species} ${!!x.shiny}`; if (m.has(k)) m.get(k).have += x.many ?? 1; else { const f = SPECIES[x.species].spot < 0 || SPECIES[x.species].spot === undefined ? 7 : 8 + SPECIES[x.species].spot; m.set(k, { id: x.id, have: x.many ?? 1, species: x.species, name: fishName(x), rarityName: RARITY[SPECIES[x.species].rarity], size: x.weight ? formatWeight(x.weight) : null, ...(x.shiny && { shiny: x.shiny }), food: f, ...gives(f, 4, x.species) }); } return m; }, new Map()).values()],
    day: R.DAY * R.BLOCK, names: F.CROPS.slice(0, 4).map(c => c.name), pan: { fish: food.filter(x => x[0] >= 20).map(([code, have, name, f]) => ({ species: code - 20, have, name, spot: f - 8 })), crops: food.filter(x => x[0] < 20).map(([code, have, name]) => ({ code, have, name })) },
    drawer: drawer(g, me), moon: goodDay(chain)?.key === 'moon', charming: ready.filter(o => o.from === me && ['charm', 'combine'].includes(o.kind)).map(o => o.id ?? null),
    busy: doing.map(o => ({ kind: o.kind, id: o.id ?? null, egg: o.egg ?? null })),
    newer: node.newRules, little: node.newest, race: { no: h.race, left: left(chain, chain.ranch.raceAt), theme: h.race % 4, stretch: R.STRETCH[h.race % 4], needs: R.STATS[R.NEEDS[h.race % 4]], next: [1, 2, 3].map(i => R.STRETCH[(h.race + i) % 4]), in: entrants(h.inRace), room: R.FIELD },
    arena: { no: h.bout, left: left(chain, chain.ranch.boutAt), in: entrants(h.inArena), plan: h.inArena.filter(x => nest.herd.includes(x.id)).map(x => Array.from({ length: R.TURNS }, (_, i) => Math.floor(x.plan / 3 ** i) % 3))[0] ?? null, room: R.FIELD },
    season: { no: (chain.calendar?.season ?? 1) + (chain.ranch.ahead ?? 0), mountain: node.mountain, replay: !!chain.cup?.steps.length, pot: formatAmount(node.mountain && chain.ranch.ahead ? chain.cupPot - chain.cup.pot : chain.cupPot), points: chain.nests.get(me)?.points ?? 0, prizes: prizesOf(chain).map(x => formatAmount((node.mountain && chain.ranch.ahead ? chain.cupPot - chain.cup.pot : chain.cupPot) * x * (node.mountain ? 70n : 100n) / 10_000n)), best: chain.ranch.best.slice(0, 10).map(([a, n]) => ({ ...who(a), points: n })) },
    ...replays(chain, me),
    past: [...chain.fronklings.values()].filter(z => z.owner === me && z.gone).sort((a, b) => b.gone - a.gone).slice(0, 12).map(z => ({ ...small(z, now), egg: z.egg || null, record: { wins: z.wins, victories: z.victories, points: z.points } })), alive: [...chain.nests.values()].reduce((n, x) => n + x.herd.filter(Boolean).length, 0),
  };
}
const best = l => l.reduce((m, x) => (sum(x) < sum(m) ? x : m)), sum = x => x.times.reduce((a, b) => a + b, 0);

/** One of them, with its family. */
export function fronklingView(node, id, address) {
  const { world: chain } = node, z = chain.fronklings.get(Number(id)); if (!z) throw new Error('There is no such fronkling'); const me = wallet(node, address), now = clock(chain), line = [];
  for (let p = z.parent; p && line.length < 12; p = chain.fronklings.get(p)?.parent) { const x = chain.fronklings.get(p); if (!x) break; line.push({ ...small(x, now), owner: whoIn(node)(x.owner), record: { wins: x.wins, victories: x.victories, points: x.points } }); }
  return { ...card(node, chain, z, me), line, children: [...chain.fronklings.values()].filter(x => x.parent === z.id).map(x => ({ ...small(x, now), owner: whoIn(node)(x.owner) })), hatchOdds: odds(z) };
}
/** What could come out of the egg that this one left, in percent. */
function odds(z) { return { body: z.body > 4 ? 5 : 84, kind: 76, shiny: z.shiny ? 25 : 0, better: z.stats.map(s => (s >= 700 ? 45 : s >= 400 ? 30 : 12)), start: z.stats.map(s => 30 + Math.trunc(s / 10)) }; }

/** What there is to watch: the last nights and races with everybody in them, and one's own from the whole week that the chain keeps. */
function replays(chain, me) {
  const own = x => !!x.id && chain.fronklings.get(x.id)?.owner === me, name = x => (x.wild ? wildLooks(x).name : R.nameOf(chain.fronklings.get(x.id))), latest = m => [...m].sort((a, b) => b[0] - a[0]), out = { races: [], myRaces: [], bouts: [], myBouts: [] };
  latest(chain.races).forEach(([no, r], i) => {
    const heats = r.heats.map((l, heat) => { const order = [...l].sort((a, b) => sum(a) - sum(b)); return { heat, in: l.map(x => ({ name: name(x), mine: own(x) })), won: name(order[0]), yours: order.map((x, k) => own(x) && { name: name(x), place: k + 1, of: l.length }).filter(Boolean) }; });
    if (i < 10) out.races.push({ no, runners: r.heats.flat().filter(x => x.id).length, heats }); for (const h of heats) if (h.yours.length && out.myRaces.length < 12) out.myRaces.push({ no, many: heats.length, ...h });
  });
  latest(chain.bouts).forEach(([no, l], i) => {
    const fights = l.map((b, k) => ({ fight: k, in: [b.a, b.b].map(x => ({ name: name(x), mine: own(x) })), won: b.winner }));
    if (i < 10) out.bouts.push({ no, fights }); for (const f of fights) if (f.in.some(x => x.mine) && out.myBouts.length < 12) out.myBouts.push({ no, many: fights.length, ...f });
  });
  return out;
}

/** A race or a night at the arena, to watch again. */
export function raceView(node, no, little) {
  const { world: chain } = node, r = (little ? chain.littles : chain.races).get(Number(no)), now = clock(chain); if (!r) throw new Error('That race is no longer kept');
  return { no: Number(no), course: r.course.map(c => R.STRETCH[c]), heats: r.heats.map(l => { const order = [...l].sort((a, b) => sum(a) - sum(b)); return l.map(x => ({ ...runner(node, chain, x, now, little), times: x.times, fell: x.fell, total: sum(x), place: order.indexOf(x) + 1 })); }) };
}
export const runner = (node, chain, x, now, little) => { if (x.wild) return { ...wildLooks(x), ...(little && { stage: 0 }) }; const z = chain.fronklings.get(x.id); return { ...small(R.asOf(z, now), now), owner: whoIn(node)(z.owner), mine: !!node.mine(z.owner) }; };
export function boutView(node, no) {
  const { world: chain } = node, l = chain.bouts.get(Number(no)), now = clock(chain); if (!l) throw new Error('Those fights are no longer kept');
  return { no: Number(no), bouts: l.map(b => ({ a: runner(node, chain, b.a, now), b: runner(node, chain, b.b, now), H: b.H, winner: b.winner, turns: b.turns })) };
}

const called = (chain, id) => { const z = chain.fronklings?.get(id); return z ? R.nameOf(z) : `Fronkling ${id}`; }, face = (chain, id) => { const z = chain.fronklings?.get(id); return z ? small(z, clock(chain)) : null; };
/** For the bell. */
export function ranchNotices(chain, x, own, add, who) {
  if (!own(x.address)) return; const to = who(x.address), name = x.id && called(chain, x.id);
  if (x.type === 'egg') add('egg', { to }); if (x.type === 'hatched') add('hatched', { to, id: x.id, name, what: `${R.KINDS[x.kind].toLowerCase()} ${R.BODIES[x.body].toLowerCase()}`, shiny: !!x.shiny });
  if (x.type === 'grown') add('grown', { to, id: x.id, name, what: R.TEMPERS[x.temper].toLowerCase(), stat: R.STATS[x.stat].toLowerCase() });
  if (x.type === 'ill') add('ill', { to, id: x.id, name, what: R.ILLS[x.ill][0].replace(/^./, c => c.toLowerCase()) }); if (x.type === 'medicine' && x.how) add('well', { to, id: x.id, name, itself: x.how === 2 });
  if (x.type === 'raced') add('raced', { to, id: x.id, name, race: x.race, place: x.place, of: x.of, amount: formatAmount(x.amount) });
  if (x.type === 'littlerun') add('littlerun', { to, id: x.id, name, race: x.race, place: x.place, of: x.of });
  if (x.type === 'fought') add('fought', { to, id: x.id, name, bout: x.bout, won: x.won, foe: x.foe ? called(chain, x.foe) : 'a wild one', amount: formatAmount(x.amount) });
  if (x.type === 'crowned') add('crowned', { to, id: x.id, name, place: x.place, no: x.no });
  if (x.type === 'champion') add('champion', { to, id: x.id, name, place: x.place, points: x.points, amount: formatAmount(x.amount), no: x.no });
  if (x.type === 'cup') add('cup', { to, amount: formatAmount(x.amount), place: x.place, no: x.no });
}
/** Pop-ups for what just came of your own actions. */
export const SOON = 4;
/** A few blocks before a race or the fights that one of yours is in. */
export function ranchSoon(chain, own, who, many) {
  if (!chain.ranch) return []; const h = chain.height, now = clock(chain);
  return [['race', chain.ranch.raceAt, chain.ranch.inRace, chain.ranch.race], ['arena', chain.ranch.boutAt, chain.ranch.inArena, chain.ranch.bout]].flatMap(([what, at, l, no]) => (at > h && at - h <= SOON ? l.map(x => chain.fronklings.get(x.id)).filter(z => z && own(z.owner)).map(z => ({ kind: 'soon', height: at - SOON, by: many ? who(z.owner) : null, what, no, id: z.id, name: R.nameOf(z), looks: small(z, now) })) : []));
}
export function ranchResults(chain, x, own, who, many, height) {
  if (!own(x.address)) return []; const by = many ? who(x.address) : null, name = x.id && called(chain, x.id), looks = x.id && face(chain, x.id);
  if (x.type === 'drill') return [{ kind: 'drill', height, by, id: x.id, name, looks, stat: R.STATS[x.stat], gain: x.gain, lucky: !!x.lucky, hard: !!x.hard }];
  if (x.type === 'raced') return [{ kind: 'ran', height, by, id: x.id, name, looks, race: x.race, place: x.place, of: x.of, amount: formatAmount(x.amount) }];
  if (x.type === 'littlerun') return [{ kind: 'ran', height, by, id: x.id, name, looks, race: x.race, little: true }];
  if (x.type === 'medicine' && x.how < 2) return [{ kind: 'cure', height, by, id: x.id, name, looks, ok: x.how === 1 }];
  if (x.type === 'glows') return [{ kind: 'glows', height, by, id: x.id, name, looks }];
  return [];
}
/** For the newspaper. */
export function ranchNews(chain, ev, who) {
  if (!chain.ranch) return null; const of = t => ev.filter(e => e.type === t), said = e => ({ by: who(e.address), id: e.id, name: called(chain, e.id), looks: face(chain, e.id), h: e.h }), raced = of('raced'), wins = new Map(); for (const e of raced) if (e.place === 1) wins.set(e.id, (wins.get(e.id) ?? 0) + 1);
  const star = [...wins].sort((a, b) => b[1] - a[1])[0], left = of('goodbye').map(e => ({ ...said(e), days: e.days, egg: !!e.egg, won: (chain.fronklings.get(e.id)?.wins ?? 0) + (chain.fronklings.get(e.id)?.victories ?? 0) }));
  return { hatched: of('hatched').length, shiny: of('hatched').filter(e => e.shiny).map(said), races: new Set(raced.map(e => e.race)).size, fights: of('fought').filter(e => e.won).length, star: star ? { ...said(raced.find(e => e.id === star[0])), n: star[1] } : null, farewell: left.sort((a, b) => b.won - a.won)[0] ?? null, drills: of('drill').length, champion: of('champion').sort((a, b) => a.place - b.place).slice(0, 3).map(e => ({ ...said(e), place: e.place, points: e.points, no: e.no })), cup: of('cup').map(e => ({ ...who(e.address), amount: formatAmount(e.amount), place: e.place, no: e.no })) };
}
/** For profiles. */
export function ranchCard(chain, address) {
  const nest = chain.nests?.get(address), all = [...chain.fronklings?.values() ?? []].filter(z => z.owner === address); if (!all.length) return null; const now = clock(chain);
  return { herd: (nest?.herd ?? []).filter(Boolean).map(id => chain.fronklings.get(id)).filter(Boolean).map(z => ({ ...small(R.asOf(z, now), now), strength: R.rating(z) })), raised: all.length, wins: all.reduce((n, z) => n + z.wins, 0), victories: all.reduce((n, z) => n + z.victories, 0), points: nest?.points ?? 0, place: nest?.points ? [...chain.nests.values()].filter(x => x.points > nest.points).length + 1 : null };
}
/** What needs somebody: 'red' if one is about to go hungry or its days are over. */
/** What wants attention on somebody's ranch. Whoever is training, or has something on order that isn't in a block yet, isn't bored. */
export function ranchNeeds(chain, address, looked = [], doing = []) {
  const busy = new Set([...doing.map(o => o.id), ...(chain.ranch?.jobs ?? []).map(j => j.drill)]), going = new Set(doing.map(o => o.egg));
  const nest = chain.nests?.get(address); if (!nest) return 0; const now = clock(chain); let need = 0;
  for (const id of nest.herd.filter(Boolean)) { const raw = chain.fronklings.get(id); if (!raw) continue; const z = R.asOf(raw, now); if (now >= R.lifeEnds(z)) return 'over'; if (z.sick) need = 'ill'; else if (z.nap && z.energy < 1000) continue; else if (need !== 'ill' && z.full < 150) need = 'hungry'; else if (!need && !busy.has(id) && (z.energy >= 900 || z.mood < 300)) need = 'idle'; }
  return need || (nest.eggs.some(x => !looked.includes(x.no) && !going.has(x.no)) && nest.herd.some(x => !x) ? 'egg' : 0);
}
