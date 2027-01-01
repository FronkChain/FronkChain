// Finding the newest checkpoint since STACK_FROM (see chain.js), when they build on each other like the hands of a clock: each
// thousandth on the thousandth before it, each hundredth on the hundredth before it, and the others on whichever is newest.
// Each says by its fingerprint which ledger it builds on. So it doesn't matter where somebody has that ledger from: worked out
// themselves, from the last update, or from a copy that many lockers posted together (see copies.js).
import { decodePost } from './chain.js';
import { checkpointAddress, Copies, follow, lead, levelAddress, LEVELS, restore } from './checkpoint.js';
import { believe, copyAddress, COVER, coverAddress, fill, gather, openCover, shelvesFor, SPARSE } from './copies.js';

const [, THOUSAND, HUNDRED] = LEVELS, high = l => l.reduce((a, b) => (b.chain.height > (a?.chain.height ?? -1) ? b : a), null), every = (l, n) => l.filter(x => x.chain.height % n === 0);
const trustOf = (x, old) => ({ weights: x.chain.history.at(-1)?.length ? new Map(x.chain.history.at(-1)) : old?.weights ?? null, retired: x.chain.retired || !!old?.retired });
/** One of our own ledgers, or one from a copy, as something to build on. */
export const stepOf = chain => ({ chain, hash: chain.fingerprint, time: chain.last?.time ?? 0, fullAt: chain.height, why: 'lockers' });

async function read(node, address, since) {
  const messages = await node.ledger.back(address, since);
  for (const m of messages) if (m.text?.startsWith('RkE')) { const p = decodePost(m.text); if (p?.type === 'agree') node.watch(p); }
  return messages;
}
/** From what we have on to the newest one: first in thousands, then in hundreds, then in tens. */
export async function climb(node, all, known) {
  const { id } = node.chain; all = [...all];
  for (const step of [THOUSAND, HUNDRED, 0]) {
    const base = high(step ? every(all, step) : all); if (!base || (step && node.top() - base.chain.height < step)) continue;
    const messages = await read(node, step ? levelAddress(id, step) : checkpointAddress(id), base.time - 1);
    all.push(...follow(messages, node.genesis, id, trustOf(base, known), undefined, { strict: !!step, bases: all.map(x => ({ ...x, trusted: x.chain.height <= base.chain.height })) }).accepted);
  }
  return { all, newest: high(all), thousand: high(every(all, THOUSAND)), hundred: high(every(all, HUNDRED)), full: null, steps: [] };
}
/** The newest thousandth ledger, for somebody who has none: { chain, … } or null. `since` is when `known` was true, and `most` the block that it mustn't be later than. */
export async function land(node, known, since, most = Infinity) {
  const { genesis } = node, { id } = node.chain, now = await node.ledger.time(), back = Math.min(since, now - 2.2 * SPARSE * genesis.timing.produceBy * 0.65); // a copy may take hours to complete, so there must be two
  let trust = known, best = null, covers = [], full = [];
  const before = most === Infinity ? l => l : l => l.filter(m => { let p = null; try { p = decodePost(m.text); } catch { /* something else */ } return !(p?.type === 'notice' && p.height > most); });
  const far = before(await read(node, coverAddress(id), back)), near = { at: null, list: [] }, all = () => far.concat(near.list).sort((a, b) => a.time - b.time);
  // First whom to believe. Each cover says who had FRONK locked, so that takes nothing else. The ten-thousandths may be too far
  // apart if the lockers changed meanwhile. Then the thousandths in between tell.
  for (let i = 0; i < 6; i++) {
    const was = trust, first = follow(all(), genesis, id, trust, undefined, { strict: true, bases: best ? [{ ...best, trusted: true }] : [] });
    for (const x of first.accepted) if (x.fullAt === x.chain.height && !full.some(y => y.chain.height === x.chain.height)) { full.push(x); if (!best || x.chain.height > best.chain.height) best = x; if (x.time > (covers.at(-1)?.time ?? 0)) trust = trustOf(x, trust); } // copies in one piece, from when there weren't many people
    const more = believe(all(), genesis, id, trust, covers.at(-1)?.height ?? 0).filter(x => x.height <= most); covers.push(...more); if (more.length) trust = more.at(-1).known;
    if (near.at !== null && was === trust) break;
    const from = Math.min(near.at ?? Infinity, Math.max(since, covers.at(-1)?.time ?? 0, best?.time ?? 0)) - 1; if (near.at === null) { near.at = from; near.list = before(await read(node, levelAddress(id, THOUSAND), Math.min(from, now - 2 * THOUSAND * genesis.timing.produceBy * 0.65))); }
  }
  const goal = covers.at(-1); if (!goal || (best?.chain.height ?? 0) >= goal.height) return best;
  // Then any whole ledger from before that, and the updates that lead from there to the one we believe in. Where that ends proves all of it.
  const start = high(full.filter(x => x.chain.height < goal.height)), options = gather(far, id).filter(c => c.no === COVER && c.height % SPARSE === 0 && c.height <= goal.height).sort((a, b) => b.height - a.height || trust.weights.has(b.by) - trust.weights.has(a.by) || a.time - b.time).slice(0, 20);
  const reach = async chain => (chain.height === goal.height ? (chain.fingerprint === goal.chain.fingerprint ? chain : null) : lead(await node.ledger.back(levelAddress(id, THOUSAND), chain.last.time), genesis, id, chain, goal.height, goal.chain.fingerprint, THOUSAND)), shelves = new Map();
  for (const c of options) {
    if (c.height <= (start?.chain.height ?? 0)) break;
    let cover; try { cover = openCover(genesis, c.bytes); } catch { continue; } if (cover.height !== c.height) continue;
    if (!shelves.has(c.height)) shelves.set(c.height, await node.ledger.back(copyAddress(id, c.height), c.time - 6 * 3600));
    const own = await shelvesFor(cover, shelves.get(c.height), id); if (!own.every(Boolean)) { node.log?.(`The copy of block ${c.height} isn't all there, so this node looks for an older one`); continue; }
    let whole; try { whole = fill(cover, own); } catch { continue; }
    const end = await reach(whole); if (end) return { ...stepOf(end), by: goal.by };
  }
  const end = start && await reach(start.chain); if (end) return { ...stepOf(end), by: goal.by };
  // The last copies in one piece may be from before what we read so far.
  const old = new Copies(id), whole = (await node.ledger.back(levelAddress(id, THOUSAND), now - 1.2 * SPARSE * genesis.timing.produceBy * 0.65)).flatMap(m => old.add(m.text, m.time)).filter(c => c.height < goal.height).sort((a, b) => b.height - a.height).slice(0, 20);
  for (const c of whole) { let chain; try { ({ chain } = restore(genesis, c.bytes)); } catch { continue; } const at = await reach(chain); if (at) return { ...stepOf(at), by: goal.by }; }
  return best;
}
/** The checkpoints after block `floor` and the one before them, starting from any we accepted. */
// What we know from after that is something to build on as well: a thousandth doesn't come from the block before it.
export async function stepsAfter(node, all, floor) {
  const later = (node.landed ?? []).filter(x => x.chain.height > floor).map(x => ({ ...x, trusted: true })), whole = l => [...new Map([...l, ...later].map(x => [x.chain.height, x])).values()].sort((a, b) => a.chain.height - b.chain.height);
  const { id } = node.chain, { genesis } = node; let base = high(all.filter(x => x.chain.height <= floor)); if (!base) return null;
  for (const [step, address] of [[THOUSAND, levelAddress(id, THOUSAND)], [HUNDRED, levelAddress(id, HUNDRED)], [0, checkpointAddress(id)]]) {
    if (step && (base.chain.height % step || floor - base.chain.height < step)) continue;
    const got = follow(await node.ledger.back(address, base.time - 1), genesis, id, trustOf(base), step ? Infinity : floor, { strict: !!step, bases: [{ ...base, trusted: true }] }), more = step || !later.length ? null : follow(await node.ledger.back(address, later[0].time - 1), genesis, id, trustOf(later.at(-1)), undefined, { bases: later });
    if (!step) return whole([...(got.steps[0]?.chain.height <= floor ? [] : [base]), ...got.steps, ...(more?.accepted ?? [])]);
    base = high([base, ...got.accepted.filter(x => x.chain.height <= floor)]);
  }
  return null;
}
