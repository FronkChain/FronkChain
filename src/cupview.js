// What the page shows of the championship: who's in it, whom they send, and everything that has happened so far. The rules are in ranch.js.
import * as P from './prices.js';
import { formatAmount } from './chain.js';
import { isAddress } from './crypto.js';
import { SEASON_DAYS } from './fishing.js';
import * as R from './ranch.js';
import { looks, small } from './ranchview.js';

const mineOf = (node, address) => (isAddress(address) ? address : node.wallets[0].address), who = node => a => ({ address: a, name: node.nameOf(a) });
/** When the ranking closes and when it begins, in seconds. On the last day that's certain, and before it goes by days. */
export function cupTimes(chain) { const ends = chain.dayEnds + Math.max(0, SEASON_DAYS - 1 - chain.calendar.days) * 86_400; return { closes: ends - R.CLOSES, starts: ends - R.STARTS, today: chain.calendar.days + 1 >= SEASON_DAYS }; }
/** far: some other day. today: the last one. closed: the ten are known. show: they're on their way, or it's over and the season isn't. few: too few came. */
export function phaseOf(chain) { const c = chain.cup, now = c?.season === chain.calendar.season; return !now ? (cupTimes(chain).today ? 'today' : 'far') : ['closed', 'closed', 'show', 'show', 'few'][c.state]; }
const able = (chain, z) => z && !z.gone && chain.height < R.lifeEnds(z) && R.ageOf(z, chain.height) >= R.YOUNG;
/** Whom a ranch sends as things stand: the one they picked, or else its most successful one. */
export function sendsNow(chain, address) {
  const w = chain.wishes.get(address), wish = w?.season === chain.calendar.season ? w : null, l = (chain.nests.get(address)?.herd ?? []).filter(Boolean).map(id => chain.fronklings.get(id)).filter(z => able(chain, z)); if (!l.length) return null;
  const z = l.find(z => z.id === wish?.id) ?? l.reduce((a, b) => (b.points > a.points ? b : a)); return { z, plan: z.id === wish?.id ? wish.plan : z.plan ?? R.FIRST_PLAN, picked: z.id === wish?.id };
}
const ranking = chain => (chain.cup?.season === chain.calendar.season ? chain.cup.ranking : chain.ranch.best);
/** Those who'd be in it now, in the order of the ranking. */
const line = chain => ranking(chain).map(([a, points]) => ({ a, points, sent: sendsNow(chain, a) })).filter(x => x.sent).slice(0, R.MOSTIN);

export function prepareChampion(node, plan, from, { id, plan: moves }) {
  if (!node.mountain) throw new Error('The championship opens with the next games update');
  if (!Array.isArray(moves) || moves.length !== R.TURNS || moves.some(m => ![0, 1, 2].includes(m))) throw new Error('A plan takes six moves');
  if (['show', 'few'].includes(phaseOf(node.world))) throw new Error('They are on their way already'); if (!ranking(node.world).some(([a]) => a === from)) throw new Error('Only the best ranches of the season are in it');
  const z = plan.fronklings.get(Number(id)); if (!z || z.owner !== from) throw new Error('That isn’t your fronkling'); if (!able(node.world, z)) throw new Error('That one can’t go'); return { id: z.id, plan: moves };
}
/** Whether somebody is in it, in a few words for the button. Null when there's nothing to show. */
export function cupCard(node, address) {
  if (!node.mountain) return null; const { world: chain } = node, me = mineOf(node, address), phase = phaseOf(chain), c = chain.cup, last = c?.steps.at(-1)?.time ?? 0;
  if (phase === 'few' || (phase === 'far' && !(c?.state === 3 && node.clock() - last < 3 * 86_400))) return null;
  const show = c && (phase === 'show' || phase === 'far'), l = show ? c.in.map(z => ({ a: z.owner, name: R.nameOf(z) })) : line(chain).map(x => ({ a: x.a, name: R.nameOf(x.sent.z) }));
  return { phase, now: node.clock(), no: phase === 'far' ? c.season : chain.calendar.season, ...cupTimes(chain), n: l.length, you: l.find(x => x.a === me)?.name ?? null, over: !!show && c.state === 3 && node.clock() - last > 150 };
}
/** Everything on Cup TV. */
export function cupView(node, address) {
  if (!node.mountain) return { none: true }; const { world: chain } = node, me = mineOf(node, address), phase = phaseOf(chain), c = chain.cup, name = who(node), pot = phase === 'far' || phase === 'today' || !c ? chain.cupPot : c.pot, coming = !['show', 'few'].includes(phase);
  const l = coming ? line(chain) : [], at = ranking(chain).findIndex(([a]) => a === me), sent = coming ? sendsNow(chain, me) : null, { ready } = node.outlook();
  return {
    you: me, now: node.clock(), phase, no: chain.calendar.season, ...cupTimes(chain), pot: formatAmount(pot), shares: P.cupShares(chain), prizes: P.cupShares(chain).map(x => formatAmount(pot * BigInt(x) / 100n)), fee: formatAmount(chain.fee), least: R.LEAST,
    ...(phase === 'closed' && { up: c.up, down: c.down }),
    line: l.map((x, i) => ({ place: i + 1, points: x.points, owner: name(x.a), mine: x.a === me, ...small(x.sent.z, chain.height), strength: R.rating(x.sent.z) })),
    mine: coming && at >= 0 ? { place: at + 1, picked: !!sent?.picked, id: sent?.z.id ?? null, plan: sent?.plan ?? R.FIRST_PLAN, coming: ready.some(o => o.from === me && o.kind === 'champion'), herd: (chain.nests.get(me)?.herd ?? []).filter(Boolean).map(id => chain.fronklings.get(id)).filter(z => able(chain, z)).map(z => ({ ...small(z, chain.height), points: z.points, strength: R.rating(z) })) } : null,
    show: c && c.state >= 2 && c.state < 4 ? {
      no: c.season, n: c.n, up: c.up, down: c.down, done: c.state === 3, prizes: P.cupShares(chain).map(x => formatAmount(c.pot * BigInt(x) / 100n)),
      in: c.in.map((z, i) => ({ i, id: z.id, name: R.nameOf(z), ...looks(z), stage: R.stageOf(z, c.from), owner: name(z.owner), mine: z.owner === me, blows: R.blows(z) })),
      steps: c.steps.map(s => ({ t: s.time, ...(s.times ? { times: s.times } : { bouts: s.bouts.map(f => ({ a: f.a, b: f.b, H: f.H, winner: f.winner, turns: f.turns })) }) })),
    } : null,
  };
}
/** The bell, on the last day: you're in it, and when it begins. */
export function cupNotices(node, own, who) {
  if (!node.mountain) return []; const { world: chain } = node, phase = phaseOf(chain), t = cupTimes(chain); if (!['today', 'closed', 'show'].includes(phase) || node.clock() > t.starts + 2700) return [];
  const l = phase === 'show' ? chain.cup.in.map(z => ({ a: z.owner, z })) : line(chain).map(x => ({ a: x.a, z: x.sent.z }));
  return l.filter(x => own(x.a)).map(x => ({ kind: 'cupsoon', height: chain.height, time: chain.last.time, fresh: false, to: who(x.a), id: x.z.id, name: R.nameOf(x.z), starts: t.starts, on: phase === 'show', no: chain.calendar.season }));
}
