// Fronk's trips, as the pages show them. (The rules are in fronkonomy/trips.ts.)

import { b58decode, sha256 } from './crypto.js';
import * as F from './farm.js';
import { RARITY, SPECIES } from './fishing.js';
import { ADDS, STATS } from './ranch.js';
import { CHARM_AT, isCounted, keepsakes, loose } from './trophies.js';

export const TRIP_KINDS = ['pack', 'charm', 'combine'], EACH = 50, LEVELS = 4, WORTH = [0, 0, 1, 3, 10, 0], GOLD_WORTH = 3, DAY = 1440, GRADES = ['', 'Fine ', 'Grand ', 'Royal '];
/** Where he can go: the name, what he writes home, what his good day does, his keepsake, and which of the six numbers it helps. */
export const PLACES = [
  { key: 'beach', name: 'The beach', line: 'Dug a hole. Best hole of my life.', good: 'fish bite more everywhere', charm: 'Seashell', stat: 1 },
  { key: 'mountain', name: 'The mountains', line: 'It’s cold. I ate some of the snow.', good: 'fronklings rest twice as fast', charm: 'Snow globe', stat: 4 },
  { key: 'city', name: 'The city', line: 'A pigeon stole my sandwich. We’re friends now.', good: 'every battle move is two tickets for the day’s pot', charm: 'Tiny tower', stat: 5 },
  { key: 'desert', name: 'The desert', line: 'So much sand, and nobody buries a thing.', good: 'golden crops are twice as likely', charm: 'Lucky scarab', stat: 0 },
  { key: 'moon', name: 'The moon', line: 'Not cheese. I checked.', good: 'one wild egg in 25 hatches shiny', charm: 'Moon rock', stat: 2 },
  { key: 'mine', name: 'The ORE mine', line: 'They let me push the cart!', good: 'every drill is a lucky one', charm: 'Ore nugget', stat: 3 },
];
/** A keepsake by its number: 1 to 6 are the plain ones by place, 7 to 12 the same one level up, and so on. */
export const charmOf = c => { const p = PLACES[(c - 1) % PLACES.length], level = Math.floor((c - 1) / PLACES.length); return p && level < LEVELS && { no: c, place: p.key, level: level + 1, name: level ? GRADES[level] + p.charm.toLowerCase() : p.charm, stat: STATS[p.stat], by: ADDS[level] }; };
keepsakes.name = c => charmOf(c).name;
/** What somebody packed and has, with the keepsakes of a trip that has sent its postcard but that the app hasn't handed out yet. */
export function bagOf(chain, address) {
  const b = chain.bags?.get(address) ?? { trip: 0, points: 0, charms: Array(PLACES.length * LEVELS).fill(0) }, t = b.trip && chain.trips.get(b.trip); if (!t?.place) return b;
  const seed = Buffer.alloc(4); seed.writeInt32LE(t.seed); const more = sha256(Buffer.concat([b58decode(address), seed])).readUInt32LE(0) % EACH < b.points % EACH ? 1 : 0, charms = [...b.charms]; charms[t.place - 1] += Math.floor(b.points / EACH) + more; return { trip: 0, points: 0, charms };
}
const minute = chain => Math.floor((chain.last?.time ?? 0) / 60);
/** The place whose good day it is, or null. */
export const goodDay = chain => { const t = chain.trip; return t?.good && minute(chain) < t.until ? { ...PLACES[t.good - 1], no: t.good, until: t.until * 60 } : null; };

export function prepareTrip(plan, kind, { list, id, charm }) {
  if (!plan.trip) throw new Error('That opens with the next games update'); const n = x => { const v = Number(x ?? 0); if (!Number.isInteger(v) || v < 0) throw new Error('Unclear'); return v; };
  if (kind === 'pack') { const l = (Array.isArray(list) ? list : []).map(x => [n(x[0]), n(x[1])]).filter(x => x[1]); if (!l.length || l.length > 60 || l.some(([c, m]) => c > 255 || m > 65535)) throw new Error('Choose what to pack'); return { list: l, amount: 0n }; }
  if (kind === 'charm') return { id: n(id), charm: n(charm), amount: 0n }; if (!charmOf(n(charm))) throw new Error('There is no such keepsake'); return { charm: n(charm), amount: 0n };
}

const photo = t => ({ no: t.no, ...(p => p && { key: p.key, name: p.name, line: p.line, good: p.good })(PLACES[t.place - 1]), left: t.left * 60, packers: t.packers, took: Math.max(1, Math.round(t.took / DAY)), look: t.look, hat: t.hat, socks: t.socks, pup: t.pup, called: t.called });
/** For his page: the bag, or where he is, and his album. */
export function tripView(node, me) {
  const { world: chain } = node, t = chain.trip; if (!t) return null; const { chain: plan, ready } = node.outlook(), p = plan.trip ?? t, b = bagOf(plan, me), s = F.store(plan, me), now = minute(chain), day = goodDay(chain);
  const goods = [...loose(plan, me).filter(x => isCounted(x.species) && WORTH[SPECIES[x.species].rarity]).map(x => ({ code: 24 + x.species, species: x.species, name: SPECIES[x.species].name, kind: RARITY[SPECIES[x.species].rarity], have: x.many, worth: WORTH[SPECIES[x.species].rarity] })).sort((x, y) => y.worth - x.worth || x.code - y.code), ...s.golden.flatMap((have, i) => (have ? [{ code: 8 + i, crop: F.GOLD + i, name: F.cropName(F.GOLD + i), kind: 'Golden crop', have, worth: GOLD_WORTH }] : []))];
  return {
    no: t.no, size: p.size, given: p.given, packers: p.packers, mine: b.trip === p.no ? b.points : 0, each: EACH, goods, packing: ready.some(o => o.from === me && o.kind === 'pack'),
    away: t.left ? { left: t.left * 60, back: (t.left + DAY) * 60, card: t.card ? photo(chain.trips.get(t.no)) : null, cardAt: t.card ? null : (t.left + DAY / 2) * 60 } : null, rests: t.opens ? t.opens * 60 : null, days: Math.floor((now - t.began) / DAY), good: day && { name: day.name, good: day.good, until: day.until },
    album: [...chain.trips.values()].filter(x => x.place).sort((x, y) => y.no - x.no).map(photo),
  };
}
/** For the Ranch: the drawer with keepsakes, and what's possible with them. */
export const drawer = (chain, me) => (chain.trip ? bagOf(chain, me).charms.flatMap((have, i) => (have ? [{ ...charmOf(i + 1), have, joins: have >= 3 && i < PLACES.length * (LEVELS - 1) }] : [])).sort((x, y) => (x.no - 1) % PLACES.length - (y.no - 1) % PLACES.length || x.no - y.no) : null);
export const charmLot = code => (code > CHARM_AT ? charmOf(code - CHARM_AT) : null);
