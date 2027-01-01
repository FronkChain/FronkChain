// For the founder, in the settings: the numbers the games keep, and new games from a file. `node` is a FronkNode.
// Who may do it isn't decided here: the games only take new numbers from their author, and the chain only takes new games from theirs.
import * as apps from './apps.js';
import { formatAmount, parseAmount, FEE, makeOp } from './chain.js';
import * as P from './prices.js';

/** The numbers with their names, as the games on the chain tell them. null if those games can't change any. Asked again only when something changed. */
export function numbers(node) {
  const no = node.suite, { world } = node; if (!no) return null; const key = `${apps.readApp(world, no).code} ${JSON.stringify([world.prices?.now, world.prices?.next])}`;
  if (node.numbers_?.key !== key) { let list = null; try { list = P.readList(apps.view(world, no, Buffer.from([11]))); } catch { /* games from before that */ } node.numbers_ = { key, list }; }
  return node.numbers_.list;
}
const shown = (x, v) => (x.percent ? String(v) : formatAmount(v));
/** What everybody sees: which numbers change at the end of the day. */
export const coming = node => (numbers(node) ?? []).filter(x => x.next).map(x => ({ group: x.group, name: x.name, percent: x.percent, was: shown(x, x.now), will: shown(x, x.next) }));
/** What the founder's box shows. */
export function box(node) {
  const { founder } = node.genesis; if (node.core || !node.suite || !node.mine(founder) || apps.readApp(node.world, node.suite).by !== founder) return null; const list = numbers(node); if (!list) return null;
  const sent = node.pending.filter(p => p.op.kind === 'call' && p.op.app === node.suite && p.op.from === founder && p.op.data.startsWith('50')).length;
  return { sent, ends: node.world.dayEnds, fee: formatAmount(FEE), list: list.map(x => ({ key: x.key, group: x.group, name: x.name, percent: x.percent, now: shown(x, x.now), usual: shown(x, x.usual), next: x.next ? shown(x, x.next) : null })) };
}
/** [[which, "what it should be"], ...]. The games check it once more, and it's them who say no. */
export async function change(node, changes) {
  const { founder } = node.genesis, key = node.mine(founder), list = numbers(node); if (!key) throw new Error('Only the founder’s wallet can change these'); if (!key.seed) throw new Error('Enter your password first'); if (!list) throw new Error('The games on the chain can’t do that yet');
  if (!Array.isArray(changes) || !changes.length) throw new Error('Nothing is different yet');
  const out = changes.map(([k, v]) => { const x = list[Number(k)]; if (!x) throw new Error('There’s no such number'); const text = String(v).trim(); if (x.percent && !/^\d{1,3}$/.test(text)) throw new Error(`${x.name}: a share is a whole number of percent`); return [x.key, x.percent ? BigInt(text) : parseAmount(text)]; });
  const op = node.prepare({ kind: 'call', from: founder, app: node.suite, data: P.asCall(out), amount: '0' }), copy = (node.projected().sketch ?? (() => node.world.sketch())).call(node.projected()), was = copy.happened?.length ?? 0;
  copy.apply(op, false); const no = copy.happened.slice(was).find(e => e.type === 'app failed'); if (no) throw new Error(no.why);
  await node.submit(makeOp(key, op, node.world.id, node.world.fee, node.lean));
}

const MARK = 'FRONKGAMES1\n';
/** New games as one file: what they bring, for the box, and the games themselves. */
export const packGames = (wasm, brings) => { const head = Buffer.from(JSON.stringify({ brings })), n = Buffer.alloc(4); n.writeUInt32LE(head.length); return Buffer.concat([Buffer.from(MARK), n, head, wasm]); };
export function unpackGames(b) {
  if (b.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109]))) return { wasm: b, brings: [] };
  if (b.subarray(0, MARK.length).toString() !== MARK) throw new Error('That isn’t a file with games in it'); const at = MARK.length + 4, n = b.readUInt32LE(MARK.length);
  let head; try { head = JSON.parse(b.toString('utf8', at, at + n)); } catch { throw new Error('That file is damaged'); }
  return { wasm: Buffer.from(b.subarray(at + n)), brings: Array.isArray(head.brings) ? head.brings.filter(x => typeof x === 'string').slice(0, 12).map(x => x.slice(0, 400)) : [] };
}
/** Try them on a copy of the chain: ten blocks, as if they were on it already. Games that stop there would stop for everybody. */
function tryOut(node, code, squeezed) {
  const copy = node.chain.sketch(), no = node.suite, a = apps.readApp(copy, no); copy.appCode.set(code, squeezed); apps.keepApp(copy, { ...a, code, next: null, wakes: copy.height + 1 });
  const time = copy.last?.time ?? 0, more = Math.max(0, (node.world.dayEnds ?? 0) - time);
  for (let i = 1; i <= 10; i++) {
    const round = { id: String(copy.nextRound ?? i), time: time + i * 78 + (i > 5 ? more : 0), rng: String(123456789n * BigInt(i)), winningSquare: i * 7 % 25, sol: Array(25).fill('1000000'), miners: [], minted: '0', lode: '0' }; // five in this day, and then the end of it
    const e = apps.wakeApps(copy, round).find(x => x.app === no); if (!e || e.type !== 'app woke') throw new Error(`These games stop on a copy of the chain: ${e?.why ?? 'they don’t wake up'}`); copy.height++;
  }
  return P.readList(apps.view(copy, no, Buffer.from([11])));
}
/** Look at a file, and have the box offer it. Nothing goes out yet. */
export function takeFile(node, bytes) {
  const { founder } = node.genesis; if (!node.mine(founder)) throw new Error('Only the founder’s wallet can publish games'); const no = node.suite; if (!no || node.core) throw new Error('This chain has no games'); if (node.sendingGames?.on) throw new Error('Others are on their way already');
  const { wasm, brings } = unpackGames(bytes), own = P.gamesFor(wasm, founder); let pieces; try { pieces = apps.piecesOf(own, { app: no, open: true }); } catch (e) { throw new Error(`That isn’t a program for FronkChain: ${e.message}`); }
  const a = apps.readApp(node.world, no), { code } = pieces[0]; if (code === a.code) throw new Error('The chain has exactly these games already'); if (code === a.next) throw new Error('These are on their way already');
  const now = numbers(node), then = tryOut(node, code, apps.squeezeCode(own).toString('base64'));
  // Numbers that are different right away, because the file says so.
  const moved = (then ?? []).filter(x => now?.[x.key] && now[x.key].now !== x.now && now[x.key].next !== x.now).map(x => `${x.name}: ${shown(x, now[x.key].now)} → ${shown(x, x.now)}${x.percent ? '%' : ' FRONK'}`);
  node.gamesFile = { wasm: own, brings: [...brings, ...moved], code }; node.gamesPrice = null; node.sendingGames = null;
}
