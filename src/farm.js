// The Fronkonomy: Fronk Farm, his kitchen, the market and the daily hat. Like battle.js: no clock, no network, whole
// numbers only. It opens at REFIGHT_FROM (in chain.js).
//
// It rains on the tile ORE lands on, on everybody's field at once, and what grows there gets water. So nobody has to
// post anything for that.
// Whether a crop is golden, a meal burns or Fronk hands out a blessing is decided by the round after the one somebody
// acted in. Its random number doesn't exist yet at that time, so nobody can wait for a good one.
// Nothing here makes FRONK. It moves some between people, and destroys the rest.
import { sha256 } from './crypto.js';
import { drawing, hitLode, sideOf } from './battle.js';
import { angler, BAITS, DAY, dayEnds, formatWeight, keepAngler, keepTank, baitRoom, fishName, fishText, hasRoom, readFish, MIDNIGHT, newCalendar, nextMidnight, PODIUM, RARITY, seasonEnds, seasonNow, SPECIES, tankOf, turning, lives } from './fishing.js';

const UNIT = 1_000_000n, WEEK = 7 * DAY;
const must = (ok, why) => { if (!ok) throw new Error(why); };
const byKey = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));
const luck = (round, what, n) => Number(BigInt(`0x${sha256(`fronk-farm:${what}:${round.id}:${round.rng}`).toString('hex')}`) % BigInt(n));
export const FARM_KINDS = ['farm', 'compost', 'rent', 'cook', 'sell', 'unsell', 'buy', 'bid', 'wear', 'offer', 'unoffer', 'accept', 'release'];
export const FREE_KINDS = ['farm', 'compost', 'cook', 'sell', 'unsell', 'wear', 'unoffer', 'accept', 'release']; // these may carry no FRONK besides the fee

// ---------------------------------------------------------------- levels
/** Points it takes to reach each level, from 1 to 99. Written out, because computers don't all agree on powers. */
const NEED = [0, 0, 2, 12, 32, 66, 115, 182, 267, 373, 501, 652, 827, 1028, 1256, 1512, 1796, 2111, 2456, 2834, 3244, 3688, 4166, 4680, 5230, 5817, 6442, 7106, 7809, 8552, 9337, 10162, 11030, 11942, 12897, 13896, 14940, 16031, 17167, 18351, 19582, 20861, 22190, 23568, 24996, 26474, 28004, 29586, 31220, 32907, 34648, 36443, 38293, 40198, 42158, 44175, 46248, 48379, 50568, 52815, 55121, 57487, 59912, 62398, 64944, 67552, 70222, 72954, 75749, 78607, 81529, 84515, 87566, 90682, 93864, 97111, 100426, 103807, 107255, 110771, 114356, 118009, 121732, 125524, 129386, 133318, 137321, 141396, 145542, 149761, 154051, 158415, 162852, 167363, 171948, 176608, 181343, 186153, 191038, 196000];
export const TOP_LEVEL = 99;
export const level = xp => { let lo = 1, hi = TOP_LEVEL; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (NEED[m] <= xp) lo = m; else hi = m - 1; } return lo; };
/** The level, and how far it is to the next one. */
export const progress = xp => { const l = level(xp), next = NEED[l + 1]; return { level: l, have: xp - NEED[l], need: next === undefined ? 0 : next - NEED[l] }; };

// ---------------------------------------------------------------- the farm
/** Name, level it takes, water it needs, and price for one plot. Their numbers are written on Solana, so add new ones at the end only. */
export const CROPS = [['Carrot', 1, 4, 20], ['Potato', 8, 8, 40], ['Corn', 18, 16, 80], ['Tomato', 30, 24, 120], ['Pepper', 42, 36, 180], ['Pumpkin', 55, 60, 300], ['Moonmelon', 70, 90, 450], ['Fronkfruit', 85, 140, 700]].map(([name, level, water, price]) => ({ name, level, water, price: UNIT * BigInt(price) / 1000n }));
export const PLOTS = 25, NOTHING = 255, GOLD = 10; // a golden crop has 10 on top of its number
export const GOLDEN = 300;                    // one in this many
/** A week's rent for each extra field, all of it destroyed. */
export const RENTS = [15n, 40n, 100n, 250n].map(x => x * UNIT), FIELD_LEVEL = 20, FIELD_LEVELS = [20, 30, 40, 50];
const START = 1000;                           // rain is counted from here, so that compost can never take a plot below zero
export const newSky = () => ({ water: Array(PLOTS).fill(START), sol: '0', tile: null, hard: false });
/** Where the FRONK for seeds goes, in %: to the day's harvest pot and the season's. The rest is destroyed. */
const SHARES = [35n, 15n];
export const harvestShares = amount => SHARES.map(x => amount * x / 100n);

/** address -> "farm points|cook points|rented until, for each extra field|season|points in it|crops harvested|golden kinds grown (bits)|meals|plots", a plot being its crop and the rain so far when it was planted */
const FRESH = '0|0|0,0,0,0|0|0|0|0|0|';
export function farmer(chain, address) {
  const [xp, cook, until, season, points, harvested, golden, meals, plots] = (chain.farms.get(address) ?? FRESH).split('|'), now = seasonNow(chain, chain.height + 1), same = Number(season) === now;
  return { xp: Number(xp), cook: Number(cook), until: until.split(',').map(Number), season: now, points: same ? Number(points) : 0, harvested: Number(harvested), golden: Number(golden), meals: Number(meals),
    plots: Array.from({ length: PLOTS * (1 + RENTS.length) }, ((l) => (_, i) => { const p = l[i]; return p ? { crop: parseInt(p[0], 36), from: parseInt(p.slice(1), 36) } : null; })(plots ? plots.split(',') : [])) };
}
export function keepFarmer(chain, address, f) {
  chain.farms.set(address, [f.xp, f.cook, f.until.join(','), f.season, f.points, f.harvested, f.golden, f.meals, f.plots.map(p => (p ? p.crop.toString(36) + p.from.toString(36) : '')).join(',').replace(/,+$/, '')].join('|'));
}
/** How much water a plot has had, up to what it needs. */
export const watered = (chain, plot, i) => Math.min(CROPS[plot.crop].water, chain.sky.water[i % PLOTS] - plot.from);
export const ripe = (chain, plot, i) => watered(chain, plot, i) >= CROPS[plot.crop].water;
/** The first field is everybody's own. The others have to be rented. */
export const openField = (f, field, height) => field === 0 || f.until[field - 1] >= height;
const maskOf = mask => { const n = BigInt(`0x${mask || 0}`), out = []; for (let i = 0; i < 128; i++) if (n >> BigInt(i) & 1n) out.push(i); return out; };
export const toMask = plots => plots.reduce((n, i) => n | 1n << BigInt(i), 0n).toString(16).padStart(32, '0');
export const plotsIn = maskOf;

/** address -> "crops|golden crops|seeds|fish", what somebody has in store. Fish is "number:how many" for common and uncommon ones; the others are in their tank. */
export function store(chain, address) {
  const [crops, golden, seeds, fish] = (chain.stores.get(address) ?? '|||').split('|'), list = s => Array.from({ length: CROPS.length }, ((l) => (_, i) => Number(l[i] || 0))(s.split(',')));
  return { crops: list(crops), golden: list(golden), seeds: list(seeds), fish: new Map(fish ? fish.split(',').map(x => x.split(':').map(Number)) : []) };
}
const short = l => l.map(n => n || '').join(',').replace(/,+$/, '');
export function keepStore(chain, address, s) {
  const text = [short(s.crops), short(s.golden), short(s.seeds), [...s.fish].filter(([, n]) => n > 0).sort((a, b) => a[0] - b[0]).map(x => x.join(':')).join(',')].join('|');
  if (text === '|||') chain.stores.delete(address); else chain.stores.set(address, text);
}
/** Common and uncommon fish are kept too, for cooking. */
export const pantryFish = species => SPECIES[species]?.rarity < 2;
export function stockFish(chain, address, species) { const s = store(chain, address); s.fish.set(species, (s.fish.get(species) ?? 0) + 1); keepStore(chain, address, s); }

// ---------------------------------------------------------------- the kitchen
/** What each kind of fish adds to a meal, in % of a full belly, by rarity. Crops add 1 to 4 each. */
const FISH_FILLS = [5, 11, 22, 37, 57, 91], GOLD_FILLS = 22, CROP_FILLS = [1, 1, 2, 2, 3, 3, 4, 4];
export const INGREDIENTS = 3, BLESS_CHANCE = 5, BLESSED = 25; // crops in a meal; one craved meal in this many; and the turns of a team that a blessing lasts
export const cropFills = code => (code >= GOLD ? GOLD_FILLS : CROP_FILLS[code]);
export const mealFills = (species, crops) => Math.min(100, (species === null ? 0 : FISH_FILLS[SPECIES[species].rarity]) + crops.reduce((n, c) => n + cropFills(c), 0));
/** How often a cook burns a meal, in %. */
export const burns = cookXp => Math.max(2, 33 - Math.floor((level(cookXp) - 1) * 2 / 3));
const isCrop = code => !!CROPS[code] || (code >= GOLD && !!CROPS[code - GOLD]);
export const cropName = code => (code >= GOLD ? `Golden ${CROPS[code - GOLD].name.toLowerCase()}` : CROPS[code].name);
/** What Fronk craves today: two dishes, each a fish and a crop that has to be in it. The first is one that beginners can make. */
const EASY = SPECIES.map((s, i) => i).filter(i => lives(i) && pantryFish(i) && SPECIES[i].spot === 0), ANY = SPECIES.map((s, i) => i).filter(i => lives(i) && pantryFish(i) && SPECIES[i].spot > 0);
export const cravings = (round) => [[EASY[luck(round, 'fish', EASY.length)], luck(round, 'crop', 2)], [ANY[luck(round, 'fish 2', ANY.length)], luck(round, 'crop 2', 5)]];
export const craved = (day, species, crops) => !!day && day.craves.some(([f, c]) => f === species && crops.some(x => x % GOLD === c));

// ---------------------------------------------------------------- the daily hat
export const HAT_PARTS = { shape: ['top hat', 'beanie', 'cap', 'wizard hat', 'crown', 'cowboy hat', 'party hat', 'beret'], pattern: ['plain', 'striped', 'checked', 'dotted', 'halved'], color: ['red', 'gold', 'teal', 'navy', 'plum', 'cream', 'pink', 'moss', 'coal', 'sky'], charm: ['', 'a feather', 'a star', 'a flower'] };
const TALL = [0, 5]; // only these can hold a feather
export const LEAST_BID = UNIT;
export const leastBid = (a, first = LEAST_BID) => (a.by ? a.bid + (a.bid * 5n + 99n) / 100n : first);
export function hatName(look) {
  const [shape, pattern, a, b, t, charm] = look.split('.').map(Number), P = HAT_PARTS;
  const text = `${pattern ? `${P.color[a]} and ${P.color[b]}, ${P.pattern[pattern]}` : P.color[a]} ${P.shape[shape]} with a ${P.color[t]} trim${charm ? ` and ${P.charm[charm]}` : ''}`;
  return text[0].toUpperCase() + text.slice(1);
}
/** Auctions end together with the day, always, so that the next one can open. Only the very first one gets the next day as well if it would last less than six hours. */
const closing = time => nextMidnight(time + MIDNIGHT / 4);
/** Put together by ORE's random number. No two are ever the same. */
function newHat(chain, round) {
  const taken = new Set([...chain.wardrobe.values()].map(v => v.split('|')[0]));
  for (let i = 0; ; i++) {
    const r = n => luck(round, `hat ${i} ${n[0]}`, n[1]), shape = r(['shape', 8]), pattern = r(['pattern', 5]), [a, b, t] = [0, 1, 2].reduce((l, k) => { const left = HAT_PARTS.color.map((_, x) => x).filter(x => !l.includes(x)); return [...l, left[r([`color ${k}`, left.length])]]; }, []);
    let charm = r(['charm', 4]); if (charm === 1 && !TALL.includes(shape)) charm = 0;
    const look = [shape, pattern, a, pattern ? b : a, t, charm].join('.');
    if (!taken.has(look) || i > 1000) return { no: (chain.auction?.no ?? 0) + 1, look, ends: closing(round.time), bid: 0n, by: null };
  }
}
/** number -> "look|owner|what they paid|block they got it|what the first one paid". While it's for sale nobody owns it. */
export const readHat = v => { const [look, owner, price, block, first] = v.split('|'); return { look, owner: owner || null, price: BigInt(price), block: Number(block), first: BigInt(first) }; };
const keepHat = (chain, no, h) => chain.wardrobe.set(String(no), [h.look, h.owner ?? '', h.price, h.block, h.first].join('|'));

// ---------------------------------------------------------------- the market
export const GOODS = ['fish', 'golden crop', 'hat', 'egg', 'batch'], MARKET_FEE = 5n, LEAST_PRICE = UNIT / 100n, MOST_PRICE = 10_000_000n * UNIT, STALLS = 20;
export const cut = (price, percent = MARKET_FEE) => price * percent / 100n;
/** number -> "kind of goods|the goods|price|seller|block". Goods are out of the seller's hands as long as they're here. */
export const readStall = v => { const [what, item, price, seller, block] = v.split('|'); return { what: Number(what), item, price: BigInt(price), seller, block: Number(block) }; };
const parseFish = readFish;
export const stallFish = item => parseFish(item);
/** What it's called, for people. */
export function goodsName(what, item, chain) {
  if (what === 0) { const f = parseFish(item); return `${fishName(f)}, ${formatWeight(f.weight)}`; }
  return what === 1 ? cropName(GOLD + Number(item)) : `Hat no. ${item}`;
}
/**
 * "listing:address" -> "price|block". Whoever makes an offer hands over the price and the 5% on top right away. It
 * comes back when they take it back, when the thing is gone, when there are OFFERS better ones, or after OFFER_LIFE.
 */
export const OFFERS = 10, OFFER_LIFE = 3 * DAY;
export const leastOffer = price => (price / 2n > LEAST_PRICE ? price / 2n : LEAST_PRICE);
/** The price somebody had in mind, from that with 5% on top. */
export const offerPrice = amount => { let p = amount * 100n / (100n + MARKET_FEE); while (p + cut(p) < amount) p++; return p; };
export const held = o => o.price + cut(o.price, o.cut);
export const readOffer = ([key, v]) => { const [listing, by] = key.split(':'), [price, block, cut] = v.split('|'); return { listing: Number(listing), by, price: BigInt(price), block: Number(block), ...(cut && { cut: BigInt(cut) }) }; };
export const bestFirst = (a, b) => (a.price > b.price ? -1 : a.price < b.price ? 1 : a.block - b.block || (a.by < b.by ? -1 : 1));
export const allOffers = chain => [...chain.tenders].map(readOffer);
/** What people offer for one listing, the best first. */
export const offersFor = (chain, listing) => allOffers(chain).filter(o => o.listing === listing).sort(bestFirst);
function giveBack(chain, listing, o, why, tell) {
  chain.tenders.delete(`${listing}:${o.by}`); chain.balances.set(o.by, chain.balance(o.by) + held(o));
  if (why) tell({ type: 'offerback', address: o.by, listing, why, amount: held(o).toString() });
}
const returnOffers = (chain, listing, why, tell) => { if (chain.tenders.size) for (const o of offersFor(chain, listing)) giveBack(chain, listing, o, why, tell); };
function hand(chain, to, what, item, price, height) {
  if (what === 0) { const f = parseFish(item); keepTank(chain, to, [...tankOf(chain, to), price !== null && chain.lean(height) && f.by !== to ? { ...f, bought: true } : f]); }
  else if (what === 1) { const s = store(chain, to); s.golden[Number(item)]++; keepStore(chain, to, s); }
  else { const h = readHat(chain.wardrobe.get(item)); keepHat(chain, item, { ...h, owner: to, ...(price !== null && { price, block: height }) }); }
}

// ---------------------------------------------------------------- doing any of it
/** Throws, changing nothing, if it isn't allowed. */
export function work(chain, op, { spend, height, format }) {
  const { from, kind, amount } = op, f = farmer(chain, from), whole = (n, max) => Number.isInteger(n) && n >= 0 && n < max;
  const free = () => must(amount === 0n, 'this carries no FRONK'), burn = n => { chain.supply -= n; }, tell = e => { chain.happened = [...chain.happened, e]; };
  /** Something changes hands. The buyer's FRONK is out of their hands already. */
  const sold = (to, listing, x, price, offered) => {
    burn(2n * cut(price));
    chain.balances.set(x.seller, chain.balance(x.seller) + price - cut(price));
    chain.stalls.delete(String(listing)); hand(chain, to, x.what, x.item, price, height);
    if (x.what === 0) { const { species } = parseFish(x.item), had = chain.bought.get(to) ?? 0; if (Math.floor(had / 2 ** species) % 2 === 0) chain.bought.set(to, had + 2 ** species); }
    tell({ type: 'sold', address: x.seller, by: to, what: x.what, item: x.item, price: price.toString(), amount: (price - cut(price)).toString(), ...(offered && { offered }) });
    returnOffers(chain, listing, 'gone', tell);
  };
  if (kind === 'farm') {
    must(op.crop === NOTHING || CROPS[op.crop], 'there is no such crop');
    must(/^[0-9a-f]{32}$/.test(op.mask), 'unclear which plots');
    const plots = [...f.plots], got = CROPS.map(() => 0), s = store(chain, from), spots = maskOf(op.mask);
    let xp = 0;
    f.plots.forEach((p, i) => { if (p && openField(f, Math.floor(i / PLOTS), height) && ripe(chain, p, i)) { got[p.crop]++; xp += CROPS[p.crop].water; plots[i] = null; } });
    const many = got.reduce((a, b) => a + b, 0), crop = CROPS[op.crop], lean = chain.lean(height);
    must(crop ? spots.length : !spots.length, crop ? 'choose where to plant' : 'choose what to plant');
    must(many || crop, 'nothing is ripe yet');
    if (crop) must(level(f.xp + xp) >= crop.level, `${crop.name} takes farming level ${crop.level}`);
    // Since LEAN_FROM the plots may include some that are still growing, in case they got ripe in the meantime. If not, they're left alone and cost nothing.
    let planted = 0;
    for (const i of spots) { must(i < plots.length && openField(f, Math.floor(i / PLOTS), height), 'that field isn’t yours right now'); if (lean && plots[i]) continue; must(!plots[i], 'something is growing there already'); plots[i] = { crop: op.crop, from: chain.sky.water[i % PLOTS] }; planted++; }
    must(!crop || planted, 'something is growing there already');
    const own = crop ? Math.min(s.seeds[op.crop], planted) : 0, cost = crop ? crop.price * BigInt(planted - own) : 0n;
    must(amount === cost || (lean && crop && amount > cost && amount <= crop.price * BigInt(spots.length)), 'wrong price for those seeds');
    spend(cost);
    if (own) s.seeds[op.crop] -= own;
    got.forEach((n, i) => { s.crops[i] += n; });
    if (own || many) keepStore(chain, from, s);
    keepFarmer(chain, from, { ...f, plots, xp: f.xp + xp, points: f.points + xp, harvested: f.harvested + many });
    const [day, season] = harvestShares(cost); chain.harvestPot += day; chain.growPot += season; burn(cost - day - season);
    if (many) { chain.yields.set(from, (chain.yields.get(from) ?? 0) + xp); chain.oven = [...chain.oven, ['harvest', from, got]]; tell({ type: 'harvest', address: from, got, count: many, xp, ...(level(f.xp + xp) > level(f.xp) && { level: level(f.xp + xp) }) }); }
  } else if (kind === 'compost') {
    free();
    const s = store(chain, from), fish = op.fish ? tankOf(chain, from).find(x => x.id === op.fish) : null;
    must(whole(op.field, 1 + RENTS.length) && openField(f, op.field, height), 'that field isn’t yours right now');
    must(op.fish ? op.crop === NOTHING : CROPS[op.crop], 'choose a rare fish or a golden crop');
    must(!fish?.shiny, 'that one is far too special for that');
    must(op.fish ? fish : s.golden[op.crop] > 0, op.fish ? 'that fish isn’t in your tank' : 'you don’t have that one');
    const plots = f.plots.map((p, i) => (p && Math.floor(i / PLOTS) === op.field && !ripe(chain, p, i) ? { ...p, from: p.from - Math.ceil(CROPS[p.crop].water / 2) } : p));
    must(plots.some((p, i) => p !== f.plots[i]), 'nothing is growing there');
    spend(0n);
    if (fish) keepTank(chain, from, tankOf(chain, from).filter(x => x.id !== fish.id)); else { s.golden[op.crop]--; keepStore(chain, from, s); }
    keepFarmer(chain, from, { ...f, plots });
    tell({ type: 'compost', address: from, field: op.field, ...(fish ? { species: fish.species } : { crop: GOLD + op.crop }) });
  } else if (kind === 'rent') {
    must(whole(op.field - 1, RENTS.length), 'there is no such field');
    must(level(f.xp) >= FIELD_LEVEL, `extra fields take farming level ${FIELD_LEVEL}`);
    must(op.field === 1 || openField(f, op.field - 1, height), 'rent the one before it first');
    must(amount === RENTS[op.field - 1], 'wrong rent for that field');
    must(f.until[op.field - 1] < height + WEEK, 'it’s rented for more than a week already');
    spend(amount); burn(amount);
    keepFarmer(chain, from, { ...f, until: f.until.map((u, i) => (i === op.field - 1 ? Math.max(u, height - 1) + WEEK : u)) });
  } else if (kind === 'cook') {
    free();
    const { pet } = chain, s = store(chain, from), codes = [op.first, op.second, op.third], need = new Map(), trophy = op.trophy ? tankOf(chain, from).find(x => x.id === op.trophy) : null;
    must(pet && op.pet === pet.n, 'that was for an earlier pup');
    must(pet.last !== from, 'you fed him last, so it’s somebody else’s turn');
    must(pet.food <= chain.belly * 9 / 10, 'he’s too full to eat right now');
    must(codes.every(isCrop), 'a meal takes three crops');
    must(!op.trophy || op.fish === NOTHING, 'one fish is enough');
    must(op.fish === NOTHING || pantryFish(op.fish), 'that isn’t a fish for the pan');
    must(!op.trophy || trophy, 'that fish isn’t in your tank');
    must(!trophy?.shiny, 'that one is far too special for that');
    must(op.fish === NOTHING || (s.fish.get(op.fish) ?? 0) > 0, 'you’re out of that fish');
    for (const c of codes) need.set(c, (need.get(c) ?? 0) + 1);
    for (const [c, n] of need) must((c >= GOLD ? s.golden[c - GOLD] : s.crops[c]) >= n, `you’re out of ${cropName(c).toLowerCase()}s`);
    spend(0n);
    for (const [c, n] of need) if (c >= GOLD) s.golden[c - GOLD] -= n; else s.crops[c] -= n;
    if (op.fish !== NOTHING) s.fish.set(op.fish, s.fish.get(op.fish) - 1);
    keepStore(chain, from, s);
    if (trophy) keepTank(chain, from, tankOf(chain, from).filter(x => x.id !== trophy.id));
    chain.pet = { ...pet, last: from };
    chain.oven = [...chain.oven, ['cook', from, pet.n, trophy ? trophy.species : op.fish === NOTHING ? null : op.fish, codes]];
  } else if (kind === 'sell') {
    free();
    const price = BigInt(op.price);
    must(price >= LEAST_PRICE && price <= MOST_PRICE, `ask between ${format(LEAST_PRICE)} and ${format(MOST_PRICE)} FRONK`);
    must(GOODS[op.what], 'you can’t sell that');
    must([...chain.stalls.values()].filter(v => readStall(v).seller === from).length < STALLS, `you can have up to ${STALLS} things for sale`);
    let item = String(op.item);
    if (op.what === 0) {
      const mine = tankOf(chain, from), fish = mine.find(x => x.id === op.item);
      must(fish, 'that fish isn’t in your tank');
      spend(0n); keepTank(chain, from, mine.filter(x => x !== fish)); item = fishText(fish);
    } else if (op.what === 1) {
      const s = store(chain, from);
      must(s.golden[op.item] > 0, 'you don’t have that one');
      spend(0n); s.golden[op.item]--; keepStore(chain, from, s);
    } else {
      const h = chain.wardrobe.get(item);
      must(h && readHat(h).owner === from, 'that hat isn’t yours');
      spend(0n); keepHat(chain, item, { ...readHat(h), owner: null }); if (chain.worn.get(from) === op.item) chain.worn.delete(from);
    }
    chain.stalls.set(String(++chain.stallCount), [op.what, item, price, from, height].join('|'));
    tell({ type: 'forsale', address: from, listing: chain.stallCount, what: op.what, item, price: price.toString() });
  } else if (kind === 'unsell') {
    free();
    const v = chain.stalls.get(String(op.listing)), x = v && readStall(v);
    must(x, 'it’s gone from the market'); must(x.seller === from, 'somebody else is selling that');
    spend(0n);
    chain.stalls.delete(String(op.listing)); hand(chain, from, x.what, x.item, null, height); returnOffers(chain, op.listing, 'gone', tell);
  } else if (kind === 'buy') {
    const v = chain.stalls.get(String(op.listing)), x = v && readStall(v);
    must(x, 'somebody else was faster, or it was taken back'); must(x.seller !== from, 'you’re selling that yourself');
    must(amount === x.price + cut(x.price), 'wrong price for that');
    must(x.what !== 0 || hasRoom(chain, from, parseFish(x.item)), 'your tank is full');
    spend(amount); sold(from, op.listing, x, x.price);
  } else if (kind === 'offer') {
    const v = chain.stalls.get(String(op.listing)), x = v && readStall(v), price = offerPrice(amount), all = offersFor(chain, op.listing), old = all.find(o => o.by === from), others = all.filter(o => o !== old);
    must(x, 'it’s gone from the market'); must(x.seller !== from, 'you’re selling that yourself');
    must(price + cut(price) === amount, 'wrong amount for an offer');
    must(price < x.price, 'that’s what it costs, so just buy it');
    must(price >= leastOffer(x.price), `offer at least ${format(leastOffer(x.price))} FRONK, half of what it costs`);
    must(old?.price !== price, 'you offered that already');
    must(others.length < OFFERS || price > others.at(-1).price, `there are ${OFFERS} better offers already`);
    spend(amount - (old ? held(old) : 0n));
    if (others.length >= OFFERS) { const last = others.at(-1); giveBack(chain, op.listing, last, 'topped', tell); }
    chain.tenders.set(`${op.listing}:${from}`, `${price}|${height}`);
    tell({ type: 'offer', address: x.seller, by: from, listing: op.listing, what: x.what, item: x.item, amount: price.toString() });
  } else if (kind === 'unoffer') {
    free();
    const mine = offersFor(chain, op.listing).find(o => o.by === from);
    must(mine, 'you have no offer on that');
    spend(0n); giveBack(chain, op.listing, mine, null, tell);
  } else if (kind === 'accept') {
    free();
    const v = chain.stalls.get(String(op.listing)), x = v && readStall(v), o = offersFor(chain, op.listing).find(y => y.by === op.to);
    must(x, 'it’s gone from the market'); must(x.seller === from, 'somebody else is selling that');
    must(o && o.price === BigInt(op.price), 'that offer was changed or taken back');
    must(x.what !== 0 || hasRoom(chain, op.to, parseFish(x.item)), 'their tank is full');
    spend(0n); chain.tenders.delete(`${op.listing}:${op.to}`); sold(op.to, op.listing, x, o.price, true);
  } else if (kind === 'release') {
    free();
    const mine = tankOf(chain, from), fish = mine.find(x => x.id === op.fish);
    must(fish, 'that fish isn’t in your tank');
    spend(0n); keepTank(chain, from, mine.filter(x => x !== fish));
    tell({ type: 'release', address: from, species: fish.species, weight: fish.weight, ...(fish.shiny && { shiny: fish.shiny }) });
  } else if (kind === 'bid') {
    const a = chain.auction;
    must(a && op.auction === a.no, 'that auction is over');
    must(a.by !== from, 'you have the highest bid already');
    must(amount >= leastBid(a), `bid at least ${format(leastBid(a))} FRONK`);
    spend(amount);
    if (a.by) { chain.balances.set(a.by, chain.balance(a.by) + a.bid); tell({ type: 'outbid', address: a.by, by: from, no: a.no, amount: a.bid.toString(), bid: amount.toString() }); }
    chain.auction = { ...a, bid: amount, by: from };
  } else { // wear
    free();
    const h = chain.wardrobe.get(String(op.hat));
    must(op.hat === 0 || (h && readHat(h).owner === from), 'that hat isn’t yours');
    spend(0n);
    if (op.hat) chain.worn.set(from, op.hat); else chain.worn.delete(from);
  }
}

// ---------------------------------------------------------------- every block
/** The first of these blocks: the sky clears, and there's a hat to bid on. */
export function openFarm(chain, round, height) {
  if (chain.sky) return;
  chain.sky = newSky(); chain.farmDay = { since: height, craves: cravings(round) }; chain.auction = newHat(chain, round); chain.calendar = newCalendar(height);
}
/** Before anybody's actions: rain, and what came of the ones in the block before. `belly` is what Fronk can hold. */
export function dawn(chain, round, height) {
  const events = [], { sky } = chain, sol = round.sol.reduce((n, s) => n + BigInt(s), 0n), tile = round.winningSquare ?? null, hard = sol > BigInt(sky.sol), lode = hitLode(chain, round);
  chain.turning = turning(chain, round.time);
  chain.sky = { water: tile === null ? sky.water : sky.water.map((w, i) => (i === tile || lode ? w + (hard ? 2 : 1) : w)), sol: sol.toString(), tile, hard, ...(lode && { lode: true }) };
  for (const [i, [what, address, a, species, codes]] of chain.oven.entries()) {
    if (what === 'harvest') {
      const s = store(chain, address), f = farmer(chain, address), found = [];
      a.forEach((n, crop) => { for (let k = 0; k < n; k++) if (luck(round, `golden ${i} ${address} ${crop} ${k}`, GOLDEN) === 0) { s.golden[crop]++; found.push(crop); if (Math.floor(f.golden / 2 ** crop) % 2 === 0) f.golden += 2 ** crop; } });
      if (found.length) { keepStore(chain, address, s); keepFarmer(chain, address, f); for (const crop of found) events.push({ type: 'golden', address, crop }); }
      continue;
    }
    const f = farmer(chain, address), burnt = !lode && luck(round, `burn ${i} ${address}`, 100) < burns(f.cook), full = mealFills(species, codes), fills = burnt ? Math.max(1, Math.floor(full / 2)) : full, wanted = craved(chain.farmDay, species, codes);
    const { pet } = chain, there = pet?.n === a, e = { type: 'meal', address, fills, ...(burnt && { burnt }), ...(wanted && { craved: true }), ...(species !== null && { species }), crops: codes, ...(!there && { late: true }) };
    if (there) {
      chain.pet = { ...pet, food: Math.min(chain.belly, pet.food + Math.floor(chain.belly * fills / 100)), meals: pet.meals + 1 };
      chain.feeders.set(address, (chain.feeders.get(address) ?? 0) + 1);
    }
    keepFarmer(chain, address, { ...f, cook: f.cook + fills * 100, meals: f.meals + 1 });
    const side = sideOf(address), b = chain.battle;
    if (there && wanted && !burnt && b?.on && !(b.bless?.[side] > 0)) {
      e.rolled = true;
      if (lode || luck(round, `bless ${i} ${address}`, BLESS_CHANCE) === 0) { e.blessed = side; chain.battle = { ...b, bless: [0, 1].map(x => (x === side ? BLESSED : b.bless?.[x] ?? 0)) }; }
    }
    events.push(e);
  }
  chain.oven = [];
  return events;
}
/**
 * Now and then a battle move turns up bait or seeds. They're paid for out of that move's own FRONK: what they'd cost
 * in the shop goes where it always does, so half of it to the pots, and the rest of the move is destroyed as usual.
 */
export const DROP = 10; // one move in this many
export function drops(chain, round, moves) {
  const events = [];
  for (const { from } of moves) {
    if (luck(round, `drop ${from}`, DROP)) continue;
    const roll = luck(round, `drop what ${from}`, 100), seed = roll >= 60, a = angler(chain, from), f = farmer(chain, from);
    const crops = CROPS.map((_, i) => i).filter(i => CROPS[i].level <= level(f.xp)), pick = seed ? crops[luck(round, `drop which ${from}`, crops.length)] : roll < 30 ? 1 : 3 + luck(round, `drop which ${from}`, 5), price = seed ? CROPS[pick].price : BAITS[pick].price;
    if (seed) { const s = store(chain, from); s.seeds[pick]++; keepStore(chain, from, s); }
    else { if (a.bait[pick] >= baitRoom(chain)) continue; keepAngler(chain, from, { ...a, bait: a.bait.map((n, i) => (i === pick ? n + 1 : n)) }); }
    const [day, season] = harvestShares(price); // the same split as for bait
    if (seed) { chain.harvestPot += day; chain.growPot += season; } else { chain.fishPot += day; chain.seasonPot += season; }
    chain.supply += day + season; // the move's FRONK was destroyed as a whole, so this part comes back
    events.push({ type: 'drop', address: from, ...(seed ? { seed: pick } : { bait: pick }) });
  }
  return events;
}
/** After everybody's actions: the end of an auction, of a day and of a season. */
export function dusk(chain, round, height) {
  const events = [], a = chain.auction, pay = (address, n) => chain.balances.set(address, chain.balance(address) + n);
  if (round.time >= a.ends) {
    if (a.by) { chain.supply -= a.bid; keepHat(chain, a.no, { look: a.look, owner: a.by, price: a.bid, block: height, first: a.bid }); }
    events.push({ type: 'hat sold', no: a.no, look: a.look, ...(a.by && { address: a.by, amount: a.bid.toString() }) });
    chain.auction = newHat(chain, round);
  }
  if (chain.tenders.size) for (const o of allOffers(chain).filter(x => height - x.block >= OFFER_LIFE).sort((x, y) => x.listing - y.listing || bestFirst(x, y))) giveBack(chain, o.listing, o, 'old', e => events.push(e));
  if (dayEnds(chain, height)) {
    const all = byKey(chain.yields), sum = all.reduce((n, [, x]) => n + x, 0), pot = chain.harvestPot;
    if (sum && pot) {
      let ticket = luck(round, 'harvest pot', sum);
      const [address, points] = all.find(([, x]) => (ticket -= x) < 0);
      chain.harvestPot = 0n; pay(address, pot); events.push({ type: 'harvestpot', address, amount: pot.toString(), points, of: sum });
    }
    chain.yields = new Map();
    chain.farmDay = { since: height + 1, craves: cravings(round) };
  }
  if (seasonEnds(chain, height)) {
    const now = seasonNow(chain, height), best = [...chain.farms].map(([address, v]) => { const x = v.split('|'); return [address, Number(x[3]) === now ? Number(x[4]) : 0]; }).filter(x => x[1]).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 3), pot = chain.growPot;
    best.forEach(([address, points], i) => { const amount = pot * PODIUM[i] / 100n; if (!amount) return; chain.growPot -= amount; pay(address, amount); events.push({ type: 'growpot', address, amount: amount.toString(), place: i + 1, points, no: now }); });
  }
  if (chain.turning?.season) chain.calendar = { season: chain.calendar.season + 1, days: 0 }; else if (chain.turning?.day) chain.calendar = { ...chain.calendar, days: chain.calendar.days + 1 };
  return events;
}
/** FRONK that's in nobody's hands here, for adding everything up. */
export const heldHere = chain => (chain.harvestPot ?? 0n) + (chain.growPot ?? 0n) + (chain.auction?.bid ?? 0n) + allOffers(chain).reduce((n, o) => n + held(o), 0n);
export const rarityName = i => RARITY[SPECIES[i].rarity];
export { drawing };
