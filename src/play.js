// The rules for Fronk the shared pet, the forum and the pixel wall. Like chain.js, no clock and
// no network: everything is counted in blocks, and a block takes about 78 seconds.
import { active, drawing, MONSTERS, movePrice, NEW, record, sideOf, SIDES, usable } from './battle.js';
import * as firstGame from './fishing1.js';
import * as game from './fishing.js';
import { FARM_KINDS, level, TOP_LEVEL, farmer, work } from './farm.js';
import { baitRoom, BOARD, CAST_LIFE, FISH_KINDS, hasRoom, keepTank, MAX_ROD, SPOTS, tankOf } from './fishing.js';
import { cleanName, decent, nameKey, RESERVED } from './names.js';

const UNIT = 1_000_000n;
export const DAY = 1108, WEEK = 7754, MONTH = 33_231; // in blocks
const must = (ok, why) => { if (!ok) throw new Error(why); };
const byKey = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

export const PLAY_KINDS = ['feed', 'christen', 'post', 'tip', 'flag', 'paint', 'move', ...FISH_KINDS, 'icon', ...FARM_KINDS]; // new ones at the end: their place is how they're written on Solana
/** These count by themselves, outside the sender's numbering. */
/** What somebody can wear next to their name, once they have it. The numbers are written on Solana. */
export const ICONS = ['nothing', 'the alpaca socks', 'the hard hat', 'HaWG', 'the Shiny Shiba', 'the Mermaid', 'Mr Blobby', 'the champion’s belt', 'an ORE nugget', 'a can of spam', 'a paintbrush', 'the seal', 'the farmer’s cape', 'a mythical shiba', 'Boarnfire', 'a mythical tardigrade', 'a mythical HaWG'];
/** The last icon that could still be picked with a kind of action of the chain itself. */
export const FIRST_ICONS = 12;
/** Anybody can say they have this one, because the ledger can't see ORE. Every node looks it up, and only shows it if it's true. */
export const ORE_ICON = 8, ORE_NEEDED = 100n * 10n ** 11n;
const BELT_KOS = 100, SPAM_POSTS = 100, BRUSH_PIXELS = 1000, SEAL_CHECKS = 100;
/** address -> "posts|pixels|checkpoints signed", counted from the second fishing game onwards */
export const deedsOf = (chain, address) => (chain.deeds.get(address) ?? '0|0|0').split('|').map(Number);
export const addDeed = (chain, address, which, n = 1) => { const d = deedsOf(chain, address); d[which] += n; chain.deeds.set(address, d.join('|')); };
/** What's on the forum and the wall when the counting starts counts too. */
export function startDeeds(chain) {
  for (const v of chain.forum.values()) addDeed(chain, readPost(v).by, 0);
  const artists = [...chain.artists].reduce((l, [a, i]) => { l[i] = a; return l; }, []);
  for (const v of chain.wall.values()) addDeed(chain, artists[readPixel(v).artist], 1);
}
export const iconsOf = (chain, address) => {
  const { seen } = game.angler(chain, address), [posts, pixels, checks] = deedsOf(chain, address);
  const myths = chain.myths?.get(address) ?? 0;
  return [...[16, 13, 14, 15].map(i => myths >> (i - 13) & 1 && i), chain.hats.has(address) && 2, game.hasSeen(seen, game.HAWG) && 3, game.hasSeen(seen, game.SHIBA) && 4, game.hasSeen(seen, game.MERMAID) && 5, game.hasSeen(seen, game.BLOBBY) && 6, level(farmer(chain, address).xp) >= TOP_LEVEL && 12, record(chain, address)[1] >= BELT_KOS && 7, pixels >= BRUSH_PIXELS && 10, posts >= SPAM_POSTS && 9, checks >= SEAL_CHECKS && 11, chain.socks.has(address) && 1].filter(Boolean); // the rarest first
};
/** What they picked, or else the rarest thing they have. 0 is nothing. `ore` is whether this node knows they have enough ORE. */
export const iconOf = (chain, address, ore = false) => { const own = iconsOf(chain, address), picked = Number(chain.icons.get(address) ?? -1); return picked === 0 || own.includes(picked) || (ore && picked === ORE_ICON) ? picked : own[0] ?? 0; };
/** The fishing rules that a block follows. */
export const waters = (chain, height) => (chain.refishing(height) ? game : firstGame);
export const LOOSE = ['move', 'cast', 'play'];

// ---------------------------------------------------------------- Fronk
export const MEAL_PRICE = UNIT / 2n, CHRISTEN_PRICE = 50n * UNIT;
export const FULL = 55_400;       // a full belly: 554 blocks, about 12 hours, for a young pup
export const MEAL = FULL / 10;
export const SOCK_MEALS = 10;     // meals in one life that earn alpaca socks, once he is a week old
export const hunger = age => 100 + 10 * Math.floor(age / WEEK); // eaten per block: a tenth more every week
const pup = (n, height) => ({ n, born: height, name: null, by: null, food: FULL, last: null, meals: 0 });
const nth = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
export const petName = pet => pet.name ?? (pet.n === 1 ? 'Fronk' : `Fronk the ${nth(pet.n)}`);

function giveSocks(chain, address, events) {
  if (chain.socks.has(address)) return;
  const no = Math.max(1, ...chain.socks.values()) + 1; // pair no. 1 is set aside
  chain.socks.set(address, no);
  events.push({ type: 'socks', address, no });
}
/** What happens to Fronk in a block, after everybody's meals. */
export function live(chain, height) {
  const events = [], pet = { ...chain.pet }, age = height - pet.born;
  if (age >= WEEK) for (const [a, meals] of byKey(chain.feeders).sort((x, y) => y[1] - x[1])) if (meals >= SOCK_MEALS) giveSocks(chain, a, events);
  pet.food -= hunger(age);
  chain.pet = pet;
  if (pet.food > 0) return events;
  const top = byKey(chain.feeders).sort((x, y) => y[1] - x[1]).slice(0, 3);
  chain.graves.set(String(pet.n), JSON.stringify([petName(pet), pet.born, height, pet.meals, top]));
  if (chain.graves.size > 100) chain.graves.delete(String(Math.min(...[...chain.graves.keys()].map(Number))));
  events.push({ type: 'died', n: pet.n, name: petName(pet), age });
  chain.pet = pup(pet.n + 1, height);
  chain.feeders = new Map();
  return events;
}
export const firstPup = height => pup(1, height);

// ---------------------------------------------------------------- the forum
export const TOPIC_PRICE = UNIT, REPLY_PRICE = UNIT / 4n;
export const TEXT_CHARS = 280, TEXT_BYTES = 560, KEEP_POSTS = 3000, KEEP_BYTES = 400_000;
const HIDERS = 3; // lockers it takes, at the least, to cover a post
/** One line of ordinary text: no line breaks, control characters, or invisible ones that can disguise what's written. */
export function cleanText(text) {
  text = String(text ?? '');
  must(text.trim() !== '' && text === text.trim(), 'Write something first');
  must([...text].length <= TEXT_CHARS && Buffer.byteLength(text) <= TEXT_BYTES, `Posts can have up to ${TEXT_CHARS} characters`);
  must(!/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028-\u202f\u2060-\u206f\u3164\ufeff\uffa0\ufff0-\uffff]/.test(text) && !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text), 'That has characters the forum can’t show');
  return text;
}
export const readPost = value => { const [parent, by, height, text] = JSON.parse(value); return { parent, by, height, text }; };
/** Who flagged a post and still has FRONK locked, the biggest first: [address, FRONK locked]. */
export const flaggers = (chain, id) => [...chain.locked].filter(([a]) => chain.flags.has(`${id}:${a}`)).sort(([a, x], [b, y]) => (x === y ? (a < b ? -1 : 1) : x > y ? -1 : 1));
/**
 * Covered once lockers with more than half of the locked FRONK, and at least three of them, have
 * flagged it. Wallets are free to make, so it's the half that counts. This is only about what
 * the page and terminal show: the post stays, everybody can see who flagged it, and readers can overrule it.
 */
export function covered(chain, id) {
  const by = flaggers(chain, id), total = [...chain.locked.values()].reduce((n, x) => n + x, 0n);
  return by.length >= HIDERS && by.reduce((n, [, x]) => n + x, 0n) * 2n > total;
}
function forget(chain, ids) {
  const gone = new Set(ids);
  for (const id of gone) { chain.forum.delete(id); chain.tips.delete(id); }
  for (const k of chain.flags.keys()) if (gone.has(k.split(':')[0])) chain.flags.delete(k);
}
/** Every ten blocks: replies last a month, and a topic lasts a month after its newest reply. */
export function tidyForum(chain, height) {
  const threads = new Map(), old = [];
  let count = 0, bytes = 0;
  for (const [id, v] of [...chain.forum].sort(([a], [b]) => a - b)) { // oldest first
    const p = readPost(v), key = p.parent ? String(p.parent) : id, t = threads.get(key) ?? threads.set(key, { id: Number(key), newest: 0, bytes: 0, replies: [] }).get(key);
    if (p.parent && height - p.height > MONTH) { old.push(id); continue; }
    const size = Buffer.byteLength(p.text);
    t.newest = Math.max(t.newest, p.height); t.bytes += size; bytes += size; count++;
    if (p.parent) t.replies.push([id, size]);
  }
  const drop = t => { old.push(String(t.id), ...t.replies.map(r => r[0])); threads.delete(String(t.id)); count -= 1 + t.replies.length; bytes -= t.bytes; };
  for (const t of [...threads.values()]) if (height - t.newest > MONTH) drop(t);
  // Far too busy for a month? The longest thread loses its oldest reply first, so that flooding
  // one topic can't push out everybody else's. With no replies left, the quietest topic goes.
  while (count > KEEP_POSTS || bytes > KEEP_BYTES) {
    const all = [...threads.values()], busy = all.filter(t => t.replies.length);
    if (!busy.length) { drop(all.reduce((x, t) => (t.newest < x.newest || (t.newest === x.newest && t.id < x.id) ? t : x))); continue; }
    const t = busy.reduce((x, y) => (y.bytes > x.bytes || (y.bytes === x.bytes && y.id < x.id) ? y : x)), [id, size] = t.replies.shift();
    old.push(id); t.bytes -= size; bytes -= size; count--;
  }
  if (old.length) forget(chain, old);
}

// ---------------------------------------------------------------- the pixel wall
export const SIDE = 100, COLORS = 16, MAX_PIXELS = 150;
const PIXEL_PRICE = UNIT / 20n;
export const readPixel = value => { const [color, artist, step, at] = value.split('|').map(Number); return { color, artist, step, at }; };
/** What the next person pays: 0.05 for a fresh one, else double the last price, halving every day. Since REFIGHT_FROM it stays at 0.1 or more. */
export function pixelStep(pixel, height, least = 0) { return pixel ? Math.max(least, pixel.step + 1 - Math.floor((height - pixel.at) / DAY)) : 0; }
export const leastStep = (chain, height) => (chain.refighting(height) ? 1 : 0);
export const stepPrice = (step, one = PIXEL_PRICE) => one << BigInt(Math.min(step, 60));
/** Your own pixels can be recolored for the lowest price, which doesn't change what others pay. */
export function quote(chain, from, pixels, height, one = PIXEL_PRICE) {
  const me = chain.artists.get(from);
  let total = 0n;
  for (const [pos] of pixels) { const v = chain.wall.get(String(pos)), p = v && readPixel(v); total += p && p.artist === me ? one : stepPrice(pixelStep(p, height, leastStep(chain, height)), one); }
  return total;
}
export function checkPixels(pixels) {
  must(Array.isArray(pixels) && pixels.length > 0, 'Paint at least one square');
  must(pixels.length <= MAX_PIXELS, `Paint up to ${MAX_PIXELS} squares at a time`);
  must(pixels.every(p => Array.isArray(p) && Number.isInteger(p[0]) && p[0] >= 0 && p[0] < SIDE * SIDE && Number.isInteger(p[1]) && p[1] >= 0 && p[1] < COLORS), 'That is outside the wall');
  must(new Set(pixels.map(p => p[0])).size === pixels.length, 'The same square is in there twice');
}

// ---------------------------------------------------------------- doing any of it
/** Throws, changing nothing, if it isn't allowed. */
export function play(chain, op, fee, format) {
  const { from, kind, amount } = op, have = chain.balance(from), height = chain.height + 1;
  const share = ([day, season]) => { chain.fishPot += day; chain.seasonPot += season; chain.supply -= amount - day - season; }; // the rest is destroyed
  const afford = cost => must(have >= cost, `not enough FRONK (${format(have)} available, and this costs ${format(cost)})`);
  const spend = cost => { afford(cost); chain.balances.set(from, have - cost); };
  if (kind === 'feed' || kind === 'christen') {
    const pet = chain.pet ?? firstPup(height);
    must(op.pet === pet.n, 'that was for an earlier pup');
    if (kind === 'feed') {
      must(amount === MEAL_PRICE, 'wrong price for a meal');
      must(pet.last !== from, 'you fed him last, so it’s somebody else’s turn');
      must(pet.food <= FULL - MEAL, 'he’s too full to eat right now');
      spend(amount + fee);
      chain.pet = { ...pet, food: pet.food + MEAL, last: from, meals: pet.meals + 1 };
      chain.feeders.set(from, (chain.feeders.get(from) ?? 0) + 1);
    } else {
      const { name } = op, key = nameKey(name), owner = chain.findName(name);
      must(amount === CHRISTEN_PRICE, 'wrong price for naming him');
      must(!pet.name, 'he already has a name');
      must(name && cleanName(name) === name, 'invalid name');
      must(!RESERVED.has(key) && decent(name), 'he can’t be called that');
      must(!owner || owner.by === from, 'that is somebody’s public name');
      spend(amount + fee);
      chain.pet = { ...pet, name, by: from };
    }
    chain.supply -= amount; // destroyed
    chain.fees += fee;
  } else if (kind === 'post') {
    const topic = op.parent ? chain.forum.get(String(op.parent)) : null;
    must(cleanText(op.text) === op.text, 'invalid text');
    must(!op.parent || (topic && !readPost(topic).parent), 'that topic is gone');
    must(amount === (op.parent ? REPLY_PRICE : TOPIC_PRICE), 'wrong price for a post');
    spend(amount); // the price is the fee: half to the block maker, half destroyed
    chain.fees += amount;
    if (chain.refishing(height)) addDeed(chain, from, 0);
    chain.forum.set(String(++chain.postCount), JSON.stringify([op.parent, from, height, op.text]));
  } else if (kind === 'tip') {
    const v = chain.forum.get(String(op.post));
    must(v, 'that post is gone');
    must(readPost(v).by === op.to, 'somebody else wrote that');
    must(op.to !== from, 'you can’t tip yourself');
    must(amount > 0n, 'invalid amount');
    spend(amount + fee);
    chain.balances.set(op.to, chain.balance(op.to) + amount);
    chain.tips.set(String(op.post), (chain.tips.get(String(op.post)) ?? 0n) + amount);
    chain.fees += fee;
  } else if (kind === 'flag') {
    const id = `${op.post}:${from}`;
    must(amount === 0n, 'a flag carries no FRONK');
    must(chain.forum.has(String(op.post)), 'that post is gone');
    must(chain.locked.has(from), 'only people with FRONK locked can do that');
    must(chain.flags.has(id) !== op.on, op.on ? 'you already flagged it' : 'you haven’t flagged it');
    spend(fee);
    if (op.on) chain.flags.set(id, 1); else chain.flags.delete(id);
    chain.fees += fee;
  } else if (kind === 'move') {
    const b = chain.battle;
    must(b, 'the battle hasn’t started');
    must(op.turn === b.turn, 'that turn is over');
    must(drawing(b) === null, 'ORE is picking the next monster');
    must(sideOf(from) === b.side, `it’s ${SIDES[b.side]}’s turn, and you’re on the other side`);
    must(op.monster === active(b, b.side).m && MONSTERS[op.monster].moves[op.move], 'that monster isn’t fighting');
    must(op.monster < NEW || usable(b, op.move), 'that move can’t be used this turn');
    must(!b.moves.some(([a]) => a === from), 'you already picked a move this turn');
    must(amount === movePrice(b), 'wrong price for a move');
    spend(amount + fee);
    chain.battle = { ...b, moves: [...b.moves, [from, op.move]] };
    chain.supply -= amount; // destroyed
    chain.fees += fee;
  } else if (kind === 'cast') {
    const { angler, BAITS, CAST_PRICE, keepAngler, potShares, tackle } = waters(chain, height), a = angler(chain, from), used = tackle(op.bait, op.spot), whole = (n, max) => Number.isInteger(n) && n >= 0 && n < max;
    must(whole(op.spot, SPOTS.length) && whole(op.tile, BOARD * BOARD), 'you can’t cast there');
    must(op.block <= height && op.block + CAST_LIFE >= height, 'that was for another block');
    must(op.block > a.last, 'your line is already in the water');
    must(SPOTS[op.spot].rod <= a.rod, `${SPOTS[op.spot].name} takes a level ${SPOTS[op.spot].rod} rod`);
    must(used, 'there is no such bait');
    for (const i of used) must(a.bait[i] > 0, `you’re out of ${BAITS[i].name}s`);
    must(amount === CAST_PRICE, 'wrong price for a cast');
    spend(amount + fee);
    keepAngler(chain, from, { ...a, bait: a.bait.map((n, i) => (used.includes(i) ? n - 1 : n)), last: op.block });
    share(potShares(op));
    chain.fees += fee;
  } else if (kind === 'rod' || kind === 'bait') {
    const { angler, BAITS, keepAngler, MAX_BAIT, potShares, rodPrice } = waters(chain, height), a = angler(chain, from), most = baitRoom(chain);
    if (kind === 'rod') {
      must(a.rod < MAX_ROD, 'you already have the best rod there is');
      must(op.level === a.rod + 1, 'you already have that rod, or need another one first');
      must(amount === rodPrice(a.rod), 'wrong price for that rod');
    } else {
      must(BAITS[op.bait], 'there is no such bait');
      must(Number.isInteger(op.count) && op.count > 0 && op.count <= MAX_BAIT, `buy up to ${MAX_BAIT} at a time`);
      must(a.bait[op.bait] + op.count <= most, `you can hold up to ${most} of each bait`);
      must(amount === BAITS[op.bait].price * BigInt(op.count), 'wrong price for bait');
    }
    spend(amount + fee);
    keepAngler(chain, from, kind === 'rod' ? { ...a, rod: a.rod + 1, since: height } : { ...a, bait: a.bait.map((n, i) => (i === op.bait ? n + op.count : n)) });
    share(potShares(op));
    chain.fees += fee;
  } else if (kind === 'icon') {
    must(chain.refishing(height), `that opens at block ${chain.refishFrom}`);
    must(amount === 0n, 'an icon carries no FRONK');
    must(ICONS[op.icon] && (op.icon === 0 || op.icon === ORE_ICON || iconsOf(chain, from).includes(op.icon)), 'you don’t have that one');
    spend(fee);
    chain.icons.set(from, String(op.icon));
    chain.fees += fee;
  } else if (kind === 'givefish') {
    const mine = tankOf(chain, from), fish = mine.find(f => f.id === op.fish), theirs = tankOf(chain, op.to);
    must(amount === 0n, 'a present carries no FRONK');
    must(fish, 'that fish isn’t in your tank');
    must(op.to !== from, 'it’s already yours');
    must(hasRoom(chain, op.to, fish), 'their tank is full');
    spend(fee);
    keepTank(chain, from, mine.filter(f => f !== fish));
    const { bought, ...present } = fish; // it's a present now
    keepTank(chain, op.to, [...theirs, present]);
    chain.fees += fee;
  } else if (FARM_KINDS.includes(kind)) {
    work(chain, op, { spend: cost => spend(cost + fee), height, format });
    chain.fees += fee;
  } else {
    checkPixels(op.pixels);
    const least = PIXEL_PRICE * BigInt(op.pixels.length); // quick to check, before looking up every square
    must(least <= amount, `that costs at least ${format(least)} FRONK`);
    afford(least);
    const cost = quote(chain, from, op.pixels, height);
    must(cost <= amount, `that costs ${format(cost)} FRONK now`);
    spend(cost); // like a post, the price is the fee
    chain.fees += cost;
    if (chain.refishing(height)) addDeed(chain, from, 1, op.pixels.length);
    if (!chain.artists.has(from)) chain.artists.set(from, chain.artists.size);
    const me = chain.artists.get(from);
    for (const [pos, color] of op.pixels) {
      const v = chain.wall.get(String(pos)), p = v && readPixel(v);
      chain.wall.set(String(pos), p && p.artist === me ? `${color}|${me}|${p.step}|${p.at}` : `${color}|${me}|${pixelStep(p, height, leastStep(chain, height))}|${height}`);
    }
  }
}
