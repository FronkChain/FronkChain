// On a chain without built-in games, everything there is to do comes from the Fronkonomy app. The pages were made for a chain that
// had it all inside, and don't have to know the difference: this shows them such a chain. Only for looking at. What the ledger does, it does on the real one.
import { STEPS_PRICE } from './apps.js';
import { FEE } from './chain.js';
import { CROPS, plotsIn } from './farm.js';
import { priceAt, SEEDS } from './prices.js';
import { dataFor, eventsOf, GAME_KINDS, NOW_KINDS, opFrom, readGames } from './fronkonomy.js';

const made = new WeakMap(), shown = new WeakMap(), ops = new WeakMap(), NAMES = new Set(Object.keys(readGames({ appData: new Map() }, 0)));
const found = new WeakMap();
/** The prices as they were read last. A block that's shown for the first time long after a change needs those of its own day. */
let lately = { prices: null };
/** The app's number on this chain, or 0 if this chain has its games inside, or none yet. It's the first app that the chain's founder put there:
    anybody can put up an app, so going by the number alone would show people whichever came first. */
export function suiteOf(chain) {
  if (!chain.bare) return 0; if (chain.genesis.fronkonomy) return chain.apps.has(String(chain.genesis.fronkonomy)) ? chain.genesis.fronkonomy : 0;
  const had = found.get(chain); if (had?.size === chain.apps.size && had.count === chain.appCount) return had.no;
  const no = Math.min(...[...chain.apps].filter(([, v]) => v.split('|')[1] === chain.genesis.founder).map(([n]) => Number(n))); found.set(chain, { size: chain.apps.size, count: chain.appCount, no: Number.isFinite(no) ? no : 0 }); return Number.isFinite(no) ? no : 0;
}
/** Everything it keeps, read once for each state of the ledger. */
function games(chain, no) { const at = made.get(chain); if (at?.height === chain.height && at.count === chain.seen_) return at.games; const games = readGames(chain, no); lately = games; made.set(chain, { height: chain.height, count: chain.seen_, games }); return games; }
/** A copy of the ledger in which nobody did anything to the app has the same games in it. With many players, reading them again takes a while. */
export function sameGames(from, to) { const at = made.get(from); if (at?.height === from.height && at.count === from.seen_ && to.height === from.height) made.set(to, { height: to.height, count: to.seen_, games: at.games }); }
/** What somebody sent the app, as the action the pages know. Anything else stays as it is. */
export function seen(op, no) {
  if (!no || !['call', 'play'].includes(op?.kind) || op.app !== no) return op;
  if (!ops.has(op)) { const x = opFrom(op.data, op.amount); ops.set(op, x ? { ...x, amount: ['post', 'paint'].includes(x.kind) ? op.amount + FEE : op.amount, from: op.from, nonce: op.nonce, sig: op.sig, ...(op.block && { block: op.block }) } : op); }
  return ops.get(op);
}
/**
 * What really went into the ground. A planting also names the crops that may get ripe on the way, paid ahead, and the app gives
 * back what it didn't need. `planted` is null if only free seeds were used, because then it can't be told from the price.
 */
function sown(op, back, height) {
  if (!CROPS[op.crop]) return op; const price = priceAt(lately, SEEDS + op.crop, height ?? op.block ?? 1e9);
  const free = plotsIn(op.mask).length - Number(op.amount / price), cost = op.amount - back;
  return { ...op, amount: cost, planted: cost > 0n ? Number(cost / price) + free : null };
}
/** A block with what was done and what happened in Fronkonomy, instead of calls to an app. What the app refused isn't in it. */
export function shownBlock(block, no) {
  if (!no || !block) return block;
  if (!shown.has(block)) {
    const all = block.events ?? [], runs = all.filter(e => (e.type === 'app' || e.type === 'app failed') && e.address); let i = 0;
    const list = block.ops.flatMap(op => { if (!['call', 'play'].includes(op.kind)) return [op]; const run = runs[i++]; const x = op.app === no ? seen(op, no) : op; return op.app !== no ? [op] : run?.type !== 'app' ? [] : [x.kind === 'nocast' ? { ...x, amount: BigInt(run.paid?.[0]?.[1] ?? 0) } : x.kind === 'farm' ? sown(x, BigInt(run.paid?.[0]?.[1] ?? 0), block.height) : x]; }); // (stopping gives something back)
    // What the apps paid to be woken. It's in the block's fees too, but nobody's order. (At the usual price: it only goes up while blocks are more than half full.)
    const ran = all.reduce((n, e) => n + (/^app (woke|failed)$/.test(e.type) && !e.address && e.steps ? (BigInt(e.steps) * STEPS_PRICE + 999n) / 1000n : 0n), 0n);
    // Casts from a longer order pay as they come, without an order of their own.
    const later = all.length ? Math.max(0, Math.min(all.reduce((n, e) => n + (e.app === no && e.logs ? eventsOf(e.logs, { round: block.round }).filter(x => x.type === 'fish').length : 0), 0) - list.filter(o => o.kind === 'cast' || o.kind === 'casts').length, Number(((block.fees ?? 0n) - ran) / FEE) - block.ops.length)) : 0;
    shown.set(block, { ...block, later, ran: ran < (block.fees ?? 0n) ? ran : block.fees ?? 0n, ops: list, events: all.flatMap(e => (e.app === no && /^app( woke| failed)?$/.test(e.type) ? eventsOf(e.logs ?? [], { round: block.round }) : [e])) });
  }
  return shown.get(block);
}
/** The chain as the pages know it. */
export function dressed(chain) {
  const no = suiteOf(chain); if (!no || chain.dressed) return chain;
  return new Proxy(chain, { get(c, name) {
    if (name === 'dressed') return true; if (name === 'bare') return !games(c, no).pet; if (name === 'blocks') return c.blocks.map(b => shownBlock(b, no)); if (name === 'turning') return null;
    if (name === 'apply') return (op, check) => { c.seen_ = (c.seen_ ?? 0) + 1; return c.apply(op, check); }; if (name === 'sketch') return () => dressed(c.sketch());
    if (NAMES.has(name)) return games(c, no)[name]; const v = c[name]; return typeof v === 'function' ? v.bind(c) : v;
  } });
}
/** How to send the app something the pages want to do. */
export const asCall = (op, no) => ({ kind: NOW_KINDS.includes(op.kind) ? 'play' : 'call', app: no, data: dataFor(op), amount: ['post', 'paint'].includes(op.kind) ? op.amount - FEE : op.amount });
export const isGame = kind => GAME_KINDS.includes(kind);
