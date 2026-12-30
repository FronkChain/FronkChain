// Trophies. Of each rare, epic and legendary kind the biggest one is on display, with its weight and who caught it. All others of that kind
// are only counted, next to the crops. Shiny ones and the very rarest are always kept one by one. (The rules are in fronkonomy/fishing.ts.)
import { inTank, SPECIES, tankOf, tankRoom } from './fishing.js';
import { cropName, GOLD, store } from './farm.js';

export const isCounted = species => SPECIES[species]?.rarity >= 2 && SPECIES[species].rarity < 5;
/** Those that are only counted. They have no number of their own, so the app knows them by their kind: -1 for the first. */
export const loose = (chain, address) => (chain.grown ? [...store(chain, address).fish].filter(([k, n]) => n > 0 && isCounted(k)).map(([species, many]) => ({ id: -1 - species, species, weight: 0, block: 0, by: address, many })) : []);
/** Everything somebody has, those that are only counted first. */
export const holding = (chain, address) => [...loose(chain, address), ...tankOf(chain, address)];
/** One of the very rarest that somebody can do without, because they have another of its kind that's at least as big. Those can be sold and given away. */
export const spare = (chain, address, f) => !!chain.grown && f.id >= 0 && SPECIES[f.species]?.rarity >= 5 && !f.shiny && tankOf(chain, address).some(x => x.id !== f.id && x.species === f.species && x.weight >= f.weight);
export const kindOfFish = (chain, address, id) => (id < 0 ? -1 - id : tankOf(chain, address).find(f => f.id === id)?.species ?? null);
/** What's sold by the number: golden crops, and fish that are only counted. Their place in a store note says which: 8 and up, and 24 and up. */
export const LOT = 4, MOST_OF = 1000, CHARM_AT = 200, lotOf = item => { const [code, many] = String(item).split(':').map(Number); return code > CHARM_AT ? { kind: 'keepsake', charm: code - CHARM_AT, code, many } : code >= 24 ? { kind: 'fish', species: code - 24, code, many } : { kind: 'golden crop', crop: code - 8, code, many }; };
/** Filled in by trips.js, which knows what they're called. */
export const keepsakes = { name: c => `Keepsake no. ${c}` };
export const lotName = item => { const x = lotOf(item), name = x.charm ? keepsakes.name(x.charm) : x.kind === 'fish' ? SPECIES[x.species].name : cropName(GOLD + x.crop); return x.many === 1 ? name : `${x.many.toLocaleString('en-US')} ${name}`; };
/** For everybody the same, and shiny ones take none. It's there so that there aren't suddenly far more fish around than before. */
export const ROOM = 100;
export const roomFor = chain => (chain.grown ? ROOM : tankRoom(chain)), roomTaken = (chain, address) => inTank(tankOf(chain, address)) + loose(chain, address).reduce((n, x) => n + x.many, 0);
