import { level, progress } from './farm.js';
// How much experience each level takes, the same for farming, cooking and fishing. It gets steeper all the way: half of the way to 99 is level 83.
// (0.0496 times the level to the power of 3.85. Written out, because every computer has to get the same numbers.)
export const NEED = [0, 0, 1, 3, 10, 24, 49, 89, 149, 234, 351, 507, 708, 964, 1283, 1673, 2145, 2708, 3375, 4156, 5063, 6110, 7308, 8672, 10216, 11955, 13904, 16078, 18494, 21170, 24121, 27367, 30925, 34815, 39055, 43666, 48668, 54083, 59931, 66234, 73015, 80297, 88103, 96457, 105384, 114908, 125055, 135850, 147320, 159491, 172392, 186049, 200491, 215747, 231845, 248816, 266689, 285496, 305267, 326033, 347828, 370682, 394630, 419704, 445938, 473367, 502026, 531949, 563172, 595732, 629664, 665007, 701797, 740073, 779873, 821235, 864199, 908806, 955094, 1003104, 1052878, 1104457, 1157884, 1213200, 1270448, 1329672, 1390915, 1454222, 1519637, 1587206, 1656973, 1728984, 1803287, 1879927, 1958953, 2040411, 2124349, 2210817, 2299864, 2391537];
export const TOP = 99, MEAL = 2, CATCH = 200; // cooking counts half of what a meal is written down as, and fishing one for every 200 points
export const levelFor = xp => { let lo = 1, hi = TOP; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (NEED[m] <= xp) lo = m; else hi = m - 1; } return lo; };
/** Where somebody is on the way to the next one. */
export const wayFor = xp => { const n = levelFor(xp); return { level: n, have: Math.floor(xp) - NEED[n], need: n < TOP ? NEED[n + 1] - NEED[n] : 0 }; };
/** The level each rod takes, by its number. */
export const RODS_AT = [0, 1, 10, 20, 30, 40, 50];

// The games on the chain may still be the ones from before all this, with other levels: `grown` says which.
export const farmLevel = (chain, xp) => (chain.grown ? levelFor(xp) : level(xp)), farmWay = (chain, xp) => (chain.grown ? wayFor(xp) : progress(xp));
export const cookWay = (chain, xp) => (chain.grown ? wayFor(xp / MEAL) : progress(xp)), burnsAt = n => Math.max(2, 33 - Math.floor((n - 1) * 2 / 3));
export const fishWay = (chain, address) => (chain.grown ? wayFor(Math.floor((chain.fished.get(address) ?? 0) / CATCH)) : null);
