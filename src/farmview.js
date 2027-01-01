// What the page and the terminal show of the Fronkonomy. The rules are in farm.js. `node` is a FronkNode.
import * as P from './prices.js';
import { formatAmount } from './chain.js';
import { isAddress } from './crypto.js';
import { BAITS, DAY, formatWeight, hasSeen, prizesOf, RARITY, dayLeft, seasonLeft, seasonNow, fishName, inTank, SPECIES, SPOTS, tankOf, tankRoom, worst } from './fishing.js';
import * as F from './farm.js';
import { burnsAt, cookWay, farmWay } from './levels.js';
import { holding, isCounted, kindOfFish, LOT, lotName, lotOf, MOST_OF, roomFor, roomTaken, CHARM_AT, spare } from './trophies.js';
import { bagOf, charmOf } from './trips.js';
import { fronklingView } from './ranchview.js';
import { COMPOST, GOLDEN_COMPOST, starsOf, THINGS, villageView, yardOf } from './village.js';

const whoIn = node => a => a && { address: a, name: node.nameOf(a), yours: !!node.mine(a) };
const news = (node, types, most = Infinity) => [...node.journal.values()].sort((x, y) => y.h - x.h).slice(0, most).flatMap(e => e.ev.filter(x => types.includes(x.type)).map(x => ({ ...x, height: e.h, time: e.t })).reverse());
const trophy = f => ({ id: f.id, species: f.species, name: fishName(f), rarity: SPECIES[f.species].rarity, rarityName: RARITY[SPECIES[f.species].rarity], size: f.weight ? formatWeight(f.weight) : null, ...(f.many && { many: f.many }), ...(f.shiny && { shiny: f.shiny }) });
const wallet = (node, address) => (isAddress(address) ? address : node.wallets[0].address);
const waiting = (node, me, kinds) => node.outlook().ready.filter(op => op.from === me && kinds.includes(op.kind));
export const hatOf = (chain, address) => { const no = chain.worn.get(address); return no ? { no, look: F.readHat(chain.wardrobe.get(String(no))).look } : null; };
const opens = chain => (chain.refighting(chain.height + 1) && chain.sky ? null : { opens: chain.refightFrom, left: Math.max(1, chain.refightFrom - chain.height), crops: F.CROPS.map(c => c.name) });

/** Somebody's fields. What they just did shows right away, as `coming`. */
export function farmView(node, address) {
  const { world: chain } = node, soon = opens(chain), height = chain.height + 1, who = whoIn(node);
  if (soon) return soon;
  const me = wallet(node, address), { chain: plan } = node.outlook(), f = F.farmer(chain, me), p = F.farmer(plan, me), s = F.store(plan, me), lvl = farmWay(plan, p.xp), doing = waiting(node, me, ['farm', 'compost', 'rent']);
  const plot = (x, i) => { if (!x) return null; const was = f.plots[i], c = F.CROPS[x.crop]; return { crop: x.crop, water: Math.max(0, F.watered(plan, x, i)), need: c.water, ripe: F.ripe(plan, x, i), ...(!was || was.crop !== x.crop || x.from > was.from ? { coming: true } : x.from < was.from && !F.ripe(chain, was, i) && { wetter: true }) }; }; // planting starts it at today's water, so that number goes up. Compost brings it down: it's the same plant with more water on the way
  const total = [...chain.yields.values()].reduce((n, x) => n + x, 0), chance = n => (total ? Math.round(n * 1000 / total) / 10 : 0), best = [...chain.farms].map(([a, v]) => { const x = v.split('|'); return [a, Number(x[3]) === f.season ? Number(x[4]) : 0]; }).filter(x => x[1]).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  const levels = node.newRules ? F.FIELD_LEVELS : F.RENTS.map(() => F.FIELD_LEVEL); // the games on the chain may still be the ones from before
  const fields = Array.from({ length: 1 + F.RENTS.length }, (_, i) => ({ no: i, open: F.openField(p, i, height), left: i ? Math.max(0, p.until[i - 1] - chain.height) : null, rent: i ? formatAmount(P.priceOf(chain, P.RENTS + i - 1)) : null, need: i && lvl.level < levels[i - 1] ? levels[i - 1] : null, can: i > 0 && lvl.level >= levels[i - 1] && (i === 1 || F.openField(p, i - 1, height)) && p.until[i - 1] < height + 7 * DAY, renting: doing.some(o => o.kind === 'rent' && o.field === i),
    // For another week, offered in the last two days. (The rules allow it from the last week on, and only with the field before it.)
    again: i > 0 && F.openField(p, i, height) && p.until[i - 1] - chain.height <= 2 * DAY && (i === 1 || F.openField(p, i - 1, height)), plots: p.plots.slice(i * F.PLOTS, (i + 1) * F.PLOTS).map((x, k) => plot(x, i * F.PLOTS + k)) }));
  return {
    opens: null, you: me, ...lvl, xp: p.xp, points: f.points, harvested: f.harvested, fee: formatAmount(chain.fee), odds: F.GOLDEN, fieldLevel: F.FIELD_LEVEL, blockSecs: 78,
    crops: F.CROPS.map((c, i) => ({ id: i, name: c.name, level: c.level, water: c.water, price: formatAmount(P.priceOf(chain, P.SEEDS + i)), open: c.level <= lvl.level, have: s.crops[i], golden: s.golden[i], seeds: s.seeds[i], grown: hasSeen(f.golden, i) })),
    fields, ripe: fields.filter(x => x.open).reduce((n, x) => n + x.plots.filter(y => y?.ripe).length, 0), busy: doing.map(o => o.kind),
    late: node.lateOf(me),
    replants: chain.lean(height), gives: (now => ({ golden: now ? GOLDEN_COMPOST : null, fish: now ? COMPOST : null, richer: !!chain.fightPot, tenth: node.pondFlat }))(node.newRules), sky: { tile: chain.sky.tile, hard: chain.sky.hard, ...(chain.sky.sols && (mean => ({ sol: chain.sky.sols[0], mean: mean(chain.sky.sols.slice(1)), next: mean(chain.sky.sols.slice(0, 10)) }))(l => { const x = l.filter(Boolean); return x.length ? x.reduce((n, v) => n + v, 0) / x.length : 0; })), lode: !!chain.sky.lode, height: chain.height }, counts: chain.grown ? { compost: 10, owed: yardOf(plan, me).owed ?? 0 } : null, shinies: holding(plan, me).filter(x => x.shiny).length, compost: holding(plan, me).filter(x => !x.shiny).sort((x, y) => worst(x, y)).map(trophy),
    pot: { amount: formatAmount(chain.harvestPot), left: dayLeft(chain), mine: chain.yields.get(me) ?? 0, chance: chance(chain.yields.get(me) ?? 0), farmers: chain.yields.size, best: [...chain.yields].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 10).map(([a, n]) => ({ ...who(a), points: n, chance: chance(n) })) },
    season: { no: seasonNow(chain, height), pot: formatAmount(chain.growPot), prizes: prizesOf(chain).map(x => formatAmount(chain.growPot * x / 100n)), left: seasonLeft(chain), best: best.slice(0, Math.max(5, prizesOf(chain).length)).map(([a, n]) => ({ ...who(a), points: n })) },
    village: villageView(node, me),
  };
}

/** His kitchen, as part of Fronk's page. */
export function kitchenView(node, address) {
  const { world: chain } = node, soon = opens(chain), who = whoIn(node);
  if (soon) return soon;
  const me = wallet(node, address), { chain: plan } = node.outlook(), f = F.farmer(chain, me), s = F.store(plan, me), dish = codes => codes.map(F.cropName), bless = chain.battle?.bless ?? [0, 0];
  const meal = e => ({ by: who(e.address), height: e.height, time: e.time, fills: e.fills, burnt: !!e.burnt, craved: !!e.craved, rolled: !!e.rolled, blessed: e.blessed ?? null, late: !!e.late, name: mealName(e.species, e.crops), species: e.species ?? null, crops: e.crops });
  const meals = news(node, ['meal'], 600).map(meal);
  // Bought meals belong in the same list, or nobody can see whose turn it is. In the same block they came after what was in the pan.
  const bought = [...node.journal.values()].filter(e => e.h > chain.height - 600).flatMap(e => e.ops.filter(o => o.kind === 'feed').map(o => ({ by: who(o.from), height: e.h, time: e.t, fills: 10, bought: true, blessed: null })));
  return {
    opens: null, you: me, hat: chain.auction.look, ...cookWay(chain, f.cook), burns: burnsAt(cookWay(chain, f.cook).level), cooked: f.meals, odds: F.BLESS_CHANCE, turns: F.BLESSED, bless,
    craves: chain.farmDay.craves.map(([fish, crop]) => ({ fish, crop, name: mealName(fish, [crop, crop, crop]), fishName: SPECIES[fish].name, spot: SPOTS[SPECIES[fish].spot].name, cropName: F.CROPS[crop].name, haveFish: s.fish.get(fish) ?? 0, haveCrop: s.crops[crop] + s.golden[crop] })), left: dayLeft(chain),
    crops: [...F.CROPS.map((c, i) => ({ code: i, name: c.name, have: s.crops[i] })), ...F.CROPS.map((c, i) => ({ code: F.GOLD + i, name: F.cropName(F.GOLD + i), have: s.golden[i], golden: true }))].filter(x => x.have).map(x => ({ ...x, fills: F.cropFills(x.code) })),
    fish: [...s.fish].filter(([id]) => F.pantryFish(id)).sort((a, b) => SPECIES[b[0]].rarity - SPECIES[a[0]].rarity || a[0] - b[0]).map(([id, have]) => ({ species: id, name: SPECIES[id].name, rarity: SPECIES[id].rarity, have, fills: F.mealFills(id, []) })), tank: holding(plan, me).filter(x => !x.shiny).sort((x, y) => worst(x, y)).map(x => ({ ...trophy(x), fills: F.mealFills(x.species, []) })),
    cooking: waiting(node, me, ['cook']).map(o => ({ name: mealName(o.trophy ? kindOfFish(chain, me, o.trophy) : o.fish === F.NOTHING ? null : o.fish, [o.first, o.second, o.third]) }))[0] ?? null,
    pan: chain.oven.filter(x => x[0] === 'cook').map(([, a, , species, codes]) => ({ by: who(a), name: mealName(species, codes) })), last: meals.find(x => x.by.address === me) ?? null, meals: [...bought.reverse(), ...meals].sort((a, b) => b.height - a.height).slice(0, 10),
  };
}
export function mealName(species, crops) {
  const kinds = [...new Set(crops.map(c => F.cropName(c).toLowerCase()))], list = kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0];
  return species === null || species === undefined ? `${list[0].toUpperCase()}${list.slice(1)} soup` : `${SPECIES[species].name} with ${list}`;
}

/** Who bid what on the hat that's up now, newest first. `all` is false when the auction began before this node's memory does. */
export function bidsOn(node, plan) {
  const { world: chain } = node, who = whoIn(node), log = [...node.journal.values()].sort((x, y) => y.h - x.h), since = log.find(e => e.ev.some(x => x.type === 'hat sold'))?.h ?? null;
  const row = (o, height, time) => ({ by: who(o.from), bid: formatAmount(BigInt(o.amount)), height, time });
  const done = log.filter(e => since === null || e.h > since).flatMap(e => e.ops.filter(o => o.kind === 'bid').reverse().map(o => row(o, e.h, e.t))), coming = plan.auction.no === chain.auction.no ? node.outlook().ready.filter(o => o.kind === 'bid').reverse().map(o => row(o, null, null)) : [];
  // Every bid but the first sends one back, so what came back tells how many there were.
  const back = log.filter(e => since === null || e.h > since).reduce((k, e) => k + e.ev.filter(x => x.type === 'outbid').length, 0);
  return { rows: [...coming, ...done].slice(0, 50), all: done.length >= back + (chain.auction.by ? 1 : 0) };
}
/** Everything for sale, the auction, and what you could sell yourself. */
export function marketView(node, address) {
  const { world: chain } = node, soon = opens(chain), who = whoIn(node);
  if (soon) return soon;
  const me = wallet(node, address), { chain: plan } = node.outlook(), s = F.store(plan, me), a = chain.auction, next = plan.auction, ends = Math.max(1, Math.ceil((a.ends - (chain.last?.time ?? 0)) / 78)), bought = i => hasSeen(chain.bought.get(me) ?? 0, i), caught = i => hasSeen(node.water.angler(chain, me).seen, i);
  const goods = (what, item) => { if (what === LOT) { const x = lotOf(item), f = x.kind === 'fish'; if (x.charm) return { kind: x.kind, name: charmOf(x.charm).name, charm: charmOf(x.charm), many: x.many, lot: true }; return { kind: x.kind, ...(f ? { ...trophy({ id: 0, species: x.species, weight: 0 }), have: caught(x.species) ? 'caught' : bought(x.species) ? 'bought' : null, counts: isCounted(x.species) } : { crop: x.crop, name: F.cropName(F.GOLD + x.crop) }), many: x.many, lot: true }; } if (what === 0) { const f = F.stallFish(item); return { ...trophy(f), have: caught(f.species) ? 'caught' : bought(f.species) ? 'bought' : null, by: f.weight ? who(f.by) : null, ...(chain.grown && f.weight && isCounted(f.species) && !f.shiny && { onlyCounts: true }) }; } if (what === 1) return { crop: Number(item), name: F.cropName(F.GOLD + Number(item)) }; if (what === 3) { const [no, parent] = item.split(':').map(Number); return { no, name: `Egg no. ${no}`, parent: fronklingView(node, parent, me) }; } const h = F.readHat(chain.wardrobe.get(item) ?? plan.wardrobe.get(item)); return { no: Number(item), look: h.look, name: F.hatName(h.look), first: formatAmount(h.first) }; };
  // Sales and take-backs that are still on their way into a block. Until then the item stays where everybody can see it.
  const going = new Map(node.outlook().ready.filter(o => ['buy', 'unsell', 'accept'].includes(o.kind) && chain.stalls.has(String(o.listing))).map(o => [String(o.listing), o])), shown = [...new Map([...plan.stalls, ...[...going.keys()].map(no => [no, chain.stalls.get(no)])])];
  const sold = news(node, ['sold', 'hat sold']), tax = P.priceOf(chain, P.CUT), mine = [...chain.wardrobe].filter(([, v]) => F.readHat(v).owner === me);
  return {
    // What happened to this wallet here since it last looked. That's what the dots in the menu were for.
    news: marketNews(node, me),
    opens: null, you: me, fee: formatAmount(chain.fee), cut: Number(tax), least: formatAmount(F.LEAST_PRICE), most: formatAmount(F.MOST_PRICE), stalls: F.STALLS, tankSize: roomFor(chain), tank: roomTaken(plan, me),
    offering: chain.lean(chain.height + 1), mostOffers: F.OFFERS, offerDays: Math.round(F.OFFER_LIFE / DAY),
    // What I offered, and what I'm offered. What was just sent shows right away.
    offers: F.allOffers(plan).filter(o => o.by === me && plan.stalls.has(String(o.listing))).map(o => { const x = F.readStall(plan.stalls.get(String(o.listing))), had = chain.tenders.get(`${o.listing}:${me}`), all = F.offersFor(plan, o.listing); return { listing: o.listing, kind: F.GOODS[x.what], ...goods(x.what, x.item), price: formatAmount(o.price), held: formatAmount(F.held(o)), asks: formatAmount(x.price), seller: who(x.seller), coming: had !== plan.tenders.get(`${o.listing}:${me}`), left: Math.max(1, F.OFFER_LIFE - (chain.height - o.block)), place: all.findIndex(y => y.by === me) + 1, of: all.length }; }),
    list: shown.map(([no, v]) => { const x = F.readStall(v); return { listing: Number(no), kind: F.GOODS[x.what], ...goods(x.what, x.item), price: formatAmount(x.price), total: formatAmount(x.price + F.cut(x.price, tax)), gets: formatAmount(x.price - F.cut(x.price, tax)), seller: who(x.seller), least: formatAmount(F.leastOffer(x.price)), offers: x.seller === me ? F.offersFor(plan, Number(no)).map(o => ({ by: who(o.by), price: formatAmount(o.price), gets: formatAmount(o.price - F.cut(o.price, o.cut)), coming: !chain.tenders.has(`${no}:${o.by}`) })) : F.offersFor(plan, Number(no)).length, offered: (o => (o ? formatAmount(o.price) : null))(F.offersFor(plan, Number(no)).find(o => o.by === me)), mine: x.seller === me, coming: !chain.stalls.has(no), going: going.has(no) ? (o => ({ back: o.kind === 'unsell', by: who(o.kind === 'accept' ? o.to : o.from), you: (o.kind === 'accept' ? o.to : o.from) === me }))(going.get(no)) : null, height: x.block }; }).sort((x, y) => y.listing - x.listing),
    buying: waiting(node, me, ['buy']).map(o => o.listing),
    missed: node.pending.map(p => ({ op: node.asGame(p.op) })).filter(p => p.op.kind === 'buy' && p.op.from === me && !chain.stalls.has(String(p.op.listing))).length,
    confirming: [...going].filter(([, o]) => o.kind !== 'unsell').map(([no, o]) => { const x = F.readStall(chain.stalls.get(no)), sold = o.kind === 'accept'; const some = x.what === LOT ? { item: `${lotOf(x.item).code}:${o.many ?? 1}` } : {}; return { ...soldName({ ...x, ...some }), price: formatAmount(sold ? BigInt(o.price) : x.price * BigInt(o.many ?? 1)), seller: who(x.seller), by: who(sold ? o.to : o.from) }; }),
    sell: { fish: holding(plan, me).sort((x, y) => SPECIES[y.species].rarity - SPECIES[x.species].rarity || x.species - y.species || worst(y, x)).map(trophy), golden: s.golden.map((n, i) => ({ crop: i, name: F.cropName(F.GOLD + i), have: n })).filter(x => x.have), hats: [...plan.wardrobe].filter(([, v]) => F.readHat(v).owner === me).map(([no, v]) => ({ no: Number(no), look: F.readHat(v).look, name: F.hatName(F.readHat(v).look) })) },
    // Everything that's counted, by the number. What's on display isn't for sale.
    lots: chain.grown ? { most: MOST_OF, spares: tankOf(plan, me).filter(f => spare(plan, me, f)).map(trophy), fish: [...s.fish].filter(([k, n]) => n > 0 && SPECIES[k].rarity < 5).sort((x, y) => SPECIES[y[0]].rarity - SPECIES[x[0]].rarity || x[0] - y[0]).map(([k, n]) => ({ ...trophy({ id: 0, species: k, weight: 0 }), item: 24 + k, have: n })), golden: s.golden.flatMap((n, i) => (n ? [{ crop: i, name: F.cropName(F.GOLD + i), item: 8 + i, have: n }] : [])), ...(plan.trip && { keepsakes: bagOf(plan, me).charms.flatMap((n, i) => (n ? [{ charm: charmOf(i + 1), name: charmOf(i + 1).name, item: CHARM_AT + i + 1, have: n }] : [])) }) } : null,
    eggs: (plan.nests?.get(me)?.eggs ?? []).filter(e => e.parent).map(e => ({ no: e.no, name: `Egg no. ${e.no}`, parent: fronklingView(node, e.parent, me) })), ranch: !!chain.ranch,
    auction: { no: a.no, look: a.look, name: F.hatName(a.look), ends, closes: a.ends, bid: a.by ? formatAmount(a.bid) : null, by: who(a.by), least: formatAmount(F.leastBid(next.no === a.no ? next : a, P.priceOf(chain, P.BID))), leading: a.by === me, coming: next.no === a.no && next.by && next.bid !== a.bid ? { bid: formatAmount(next.bid), by: who(next.by) } : null, passing: next.no === a.no && a.by === me && next.by !== me, bids: bidsOn(node, plan) },
    worn: chain.worn.get(me) ?? null, wearing: waiting(node, me, ['wear']).map(o => o.hat).at(-1) ?? null, wardrobe: mine.map(([no, v]) => { const h = F.readHat(v); return { no: Number(no), look: h.look, name: F.hatName(h.look), paid: formatAmount(h.price), first: formatAmount(h.first) }; }),
    hats: [...chain.wardrobe].slice(-24).reverse().map(([no, v]) => { const h = F.readHat(v); return { no: Number(no), look: h.look, name: F.hatName(h.look), owner: who(h.owner), paid: formatAmount(h.first), forSale: !h.owner }; }), hatCount: chain.wardrobe.size,
    sold: sold.filter(e => e.type === 'sold').slice(0, 12).map(e => ({ kind: e.what === LOT ? lotOf(e.item).kind : F.GOODS[e.what], ...soldName(e), price: formatAmount(e.price), seller: who(e.address), by: who(e.by), height: e.height, time: e.time })),
  };
}
export const MARKET_NEWS = ['sold', 'outbid', 'hat sold', 'offer', 'offerback'];
function marketNews(node, me) {
  const since = node.lookedAt(me, 'market'), out = [];
  for (const e of node.journal.values()) if (e.h > since) for (const x of e.ev) if (x.address === me && MARKET_NEWS.includes(x.type)) farmNotices(x, a => a === me, (kind, more) => { if (kind !== 'bought') out.push({ kind, height: e.h, time: e.t, ...more }); }, whoIn(node));
  // Of a hat that several people bid up, only the last time counts.
  return out.sort((a, b) => b.height - a.height).filter((n, i, l) => n.kind !== 'outbid' || l.findIndex(x => x.kind === 'outbid' && x.no === n.no) === i);
}
export const soldName = e => (e.what === LOT ? (x => ({ name: lotName(e.item), ...(x.charm ? { charm: charmOf(x.charm) } : x.kind === 'fish' ? { species: x.species } : { crop: x.crop }) }))(lotOf(e.item)) : e.what === 0 ? { name: `${fishName(F.stallFish(e.item))}${F.stallFish(e.item).weight ? `, ${formatWeight(F.stallFish(e.item).weight)}` : ''}`, species: F.stallFish(e.item).species, ...(F.stallFish(e.item).shiny && { shiny: F.stallFish(e.item).shiny }) } : e.what === 1 ? { name: F.cropName(F.GOLD + Number(e.item)), crop: Number(e.item) } : { name: `${e.what === 3 ? 'Egg' : 'Hat'} no. ${String(e.item).split(':')[0]}` });

/** The bell: what others did, and what luck brought. */
export function farmNotices(x, own, add, who) {
  if (x.type === 'golden' && own(x.address)) add('golden', { to: who(x.address), what: F.cropName(F.GOLD + x.crop), crop: x.crop });
  if ((x.type === 'harvestpot' || x.type === 'growpot') && own(x.address)) add(x.type, { to: who(x.address), amount: formatAmount(x.amount), place: x.place, no: x.no, chance: x.of ? Math.round(x.points * 1000 / x.of) / 10 : null });
  if (x.type === 'sold' && own(x.address)) add('sold', { to: who(x.address), by: who(x.by), what: soldName(x).name, amount: formatAmount(x.amount) });
  // Whoever paid the asking price was there themselves, and needs no news of it.
  if (x.type === 'sold' && own(x.by) && x.offered) add('bought', { to: who(x.by), by: who(x.address), what: soldName(x).name, species: soldName(x).species, shiny: soldName(x).shiny, offered: x.offered, amount: formatAmount(BigInt(x.price) + F.cut(BigInt(x.price), x.cut && BigInt(x.cut))), put: x.what === LOT ? (y => (y.kind !== 'fish' ? 'barn' : isCounted(y.species) ? 'tank' : 'pantry'))(lotOf(x.item)) : ['tank', 'barn', 'wardrobe', 'nest'][x.what] });
  if (x.type === 'offer' && own(x.address)) add('offer', { to: who(x.address), by: who(x.by), listing: x.listing, what: soldName(x).name, species: soldName(x).species, amount: formatAmount(x.amount) });
  if (x.type === 'offerback' && own(x.address)) add('offerback', { to: who(x.address), listing: x.listing, why: x.why, amount: formatAmount(x.amount) });
  if (x.type === 'outbid' && own(x.address)) add('outbid', { to: who(x.address), by: who(x.by), no: x.no, bid: formatAmount(x.bid), amount: formatAmount(x.amount) });
  if (x.type === 'hat sold' && own(x.address)) add('newhat', { to: who(x.address), no: x.no, look: x.look, what: F.hatName(x.look), amount: formatAmount(x.amount) });
  if (x.type === 'meal' && x.blessed !== undefined && own(x.address)) add('blessed', { to: who(x.address), side: x.blessed, what: mealName(x.species, x.crops) });
}
/** Pop-ups for what just came of your own actions. */
export function farmResults(x, own, who, many, height) {
  if (!own(x.address)) return [];
  const by = many ? who(x.address) : null;
  if (x.type === 'meal') return [{ kind: 'meal', height, by, name: mealName(x.species, x.crops), fills: x.fills, burnt: !!x.burnt, craved: !!x.craved, rolled: !!x.rolled, blessed: x.blessed ?? null, species: x.species ?? null, crops: x.crops }];
  if (x.type === 'drop') return [{ kind: 'drop', height, by, what: x.seed !== undefined ? `${F.CROPS[x.seed].name.toLowerCase()} seed` : dropName(x.bait), crop: x.seed ?? null, bait: x.bait ?? null }];
  if (x.type === 'harvest' && x.level) return [{ kind: 'level', height, by, level: x.level, opens: F.CROPS.filter(c => c.level <= x.level).at(-1).level > 1 && F.CROPS.find(c => c.level === x.level)?.name || null }];
  return [];
}
const dropName = i => BAITS[i].name;

/** For the newspaper. */
export function farmNews(chain, ev, who, most) {
  const of = t => ev.filter(e => e.type === t), meals = of('meal'), harvests = of('harvest'), sold = of('sold'), hats = of('hat sold').filter(e => e.address);
  if (!chain.sky) return null;
  return {
    crops: harvests.reduce((n, e) => n + e.count, 0), farmers: most(harvests.map(e => [e.address, e.count])).slice(0, 3).map(([a, n]) => ({ ...who(a), n })), golden: of('golden').map(e => ({ by: who(e.address), crop: e.crop, h: e.h, what: F.cropName(F.GOLD + e.crop) })).slice(-4),
    meals: meals.length, burnt: meals.filter(e => e.burnt).length, blessings: [0, 1].map(s => meals.filter(e => e.blessed === s).length), chef: most(meals.map(e => [e.address, 1])).slice(0, 1).map(([a, n]) => ({ ...who(a), n }))[0] ?? null,
    sales: sold.length, dearest: sold.sort((a, b) => (BigInt(b.price) > BigInt(a.price) ? 1 : -1)).slice(0, 1).map(e => ({ what: soldName(e).name, price: formatAmount(e.price), by: who(e.by), seller: who(e.address) }))[0] ?? null,
    hat: hats.map(e => ({ no: e.no, record: e.no > 2 && [...chain.wardrobe].every(([no, v]) => Number(no) >= e.no || F.readHat(v).first < BigInt(e.amount)), look: e.look, name: F.hatName(e.look), by: who(e.address), amount: formatAmount(e.amount) })).at(-1) ?? null, craves: chain.farmDay.craves.map(([fish, crop]) => `${SPECIES[fish].name} with ${F.CROPS[crop].name.toLowerCase()}`),
    pot: of('harvestpot').map(e => ({ by: who(e.address), amount: formatAmount(e.amount) })).at(-1) ?? null, podium: of('growpot').map(e => ({ ...who(e.address), amount: formatAmount(e.amount), place: e.place, no: e.no })),
  };
}
/** For profiles. */
export function farmCard(chain, address) {
  if (!chain.farms.has(address) && ![...chain.wardrobe.values()].some(v => F.readHat(v).owner === address)) return null;
  const f = F.farmer(chain, address);
  const all = [...chain.farms.keys()].map(a => F.farmer(chain, a).points); return { way: farmWay(chain, f.xp), cookWay: cookWay(chain, f.cook), burns: chain.grown ? burnsAt(cookWay(chain, f.cook).level) : null, season: f.points, place: f.points ? all.filter(n => n > f.points).length + 1 : null, level: farmWay(chain, f.xp).level, harvested: f.harvested, cook: cookWay(chain, f.cook).level, meals: f.meals, ...(chain.town && { stars: yardOf(chain, address).grown.reduce((n, g, c) => n + starsOf(c, g), 0), things: THINGS.map((_, i) => i).filter(i => yardOf(chain, address).things >> i & 1) }), golden: F.CROPS.filter((_, i) => hasSeen(f.golden, i)).length, of: F.CROPS.length, hats: [...chain.wardrobe].filter(([, v]) => F.readHat(v).owner === address).map(([no, v]) => ({ no: Number(no), look: F.readHat(v).look, name: F.hatName(F.readHat(v).look), worn: chain.worn.get(address) === Number(no) })) };
}
