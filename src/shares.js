// FRONK that ORE Party's parties mine. A party mines ORE for everybody who has a share in it, at an address that belongs to ORE
// Party's program. Since STACK_FROM its part of a round counts as mined by the owners of its shares, each for their part, in that
// same round. What somebody does with their share later changes nothing about it, as with ORE.
//
// For that the ledger keeps a list of owners for each party that mines here. Who owns what is on Solana for all to see (see lookUp),
// but only as it is right now, so a node can't check an old list later. That's why the lockers compare the lists with Solana every
// twenty blocks, and a list changes once two thirds of them sign for the same new one. The most that a wrong answer could touch is
// what parties mine, because the ledger works out by itself which address is a party's.
import { b58decode, b58encode, findPda, isAddress, onCurve, sha256 } from './crypto.js';

export const PARTY_PROGRAM = '5Lhsg5ngxQGSJVi2ah2schompeqapbgHC7XD3fNnT2jd';
const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', SYSTEM = '11111111111111111111111111111111';
export const SHARE_EVERY = 20, SHARE_AT = 10;   // blocks between two of these, and which one of each twenty it is
export const PARTIES = 16;                      // at most so many new lists each time
export const MOST_OWNERS = 2000, CHUNK = 480;   // people in one party, and bytes of a list in one post
const vaults = new Map();
/** The address that earns a party's FRONK. */
export function vaultOf(party) { let v = vaults.get(party); if (!v) { v = findPda([Buffer.from('vault'), b58decode(party)], PARTY_PROGRAM); if (vaults.size > 20_000) vaults.clear(); vaults.set(party, v); } return v; }
export const sharesAt = (chain, height) => chain.stacked(height) && height % SHARE_EVERY === SHARE_AT;

/** A list of owners as bytes: the party, all its shares, and who has how many of them. There's only one way to write each. */
export function writeOwners({ party, total, owners }) {
  const n = Buffer.alloc(4); n.writeUInt32BE(total);
  return Buffer.concat([b58decode(party), n, ...[...owners].map(([a, k]) => [Buffer.from(b58decode(a)), k]).sort(([a], [b]) => Buffer.compare(a, b)).map(([a, k]) => { const c = Buffer.alloc(4); c.writeUInt32BE(k); return Buffer.concat([a, c]); })].map(x => Buffer.from(x)));
}
/** Null for anything that isn't exactly how it should be written. */
export function readOwners(b) {
  if (b.length < 36 || (b.length - 36) % 36 || b.length > 36 * (MOST_OWNERS + 1)) return null;
  const total = b.readUInt32BE(32), owners = []; let sum = 0, last = null;
  for (let i = 36; i < b.length; i += 36) { const a = b.subarray(i, i + 32), k = b.readUInt32BE(i + 32); if (!k || (last && Buffer.compare(last, a) >= 0)) return null; last = a; sum += k; owners.push([b58encode(a), k]); }
  return total > 0 && sum <= total ? { party: b58encode(b.subarray(0, 32)), total, owners } : null;
}
export const labelOf = bytes => sha256(bytes).subarray(0, 20).toString('hex');
export const votedText = (p, id) => `FronkChain party shares\nChain: ${id}\nBlock: ${p.height}\nLists: ${p.lists.join(' ')}`;
export const ownersText = (p, id) => `FronkChain party owners\nChain: ${id}\nBlock: ${p.height}\nList: ${p.label}\nPart: ${p.part + 1} of ${p.parts}\nContents: ${sha256(Buffer.from(p.chunk, 'base64')).toString('hex')}`;

/** What each owner gets of `pool`, as [address, amount]. */
const portions = (list, pool) => list.owners.map(([a, k]) => [a, pool * BigInt(k) / BigInt(list.total)]).filter(([, n]) => n > 0n);
/** What one address got in a 'party shared' event, and for how many shares. Null if nothing. */
export function shareIn(e, address) { if (e.pool === '0') return null; const l = readOwners(Buffer.from(e.list, 'base64')), k = l?.owners.find(([a]) => a === address)?.[1], n = k ? BigInt(e.pool) * BigInt(k) / BigInt(l.total) : 0n; return n ? { amount: n, count: k, total: l.total } : null; }

// In the ledger: a party's mining address -> "party|all its shares|owner:shares owner:shares"
const read = new Map();
export function rosterOf(chain, vault) {
  const v = chain.rosters.get(vault); if (!v) return null; let l = read.get(v);
  if (!l) { const [party, total, owners] = v.split('|'); l = { party, total: Number(total), owners: owners.split(' ').map(x => { const [a, k] = x.split(':'); return [a, Number(k)]; }) }; if (read.size > 2000) read.clear(); read.set(v, l); }
  return l;
}
const written = ({ party, total, owners }) => `${party}|${total}|${owners.map(x => x.join(':')).join(' ')}`;
/** Who mined with how much SOL, as [address, SOL], with the owners of a party's shares in its place. Shares that nobody can use stay with the party. */
export function mined(chain, miners) {
  if (!chain.rosters.size) return miners; const sums = new Map(), add = (a, n) => { if (n) sums.set(a, (sums.get(a) ?? 0n) + n); };
  for (const [a, sol] of miners) { const l = rosterOf(chain, a); let left = BigInt(sol); if (l) for (const [b, n] of portions(l, left)) { add(b, n); left -= n; } add(a, left); }
  return [...sums].sort(([a], [b]) => (a < b ? -1 : 1));
}

/** The lists that two thirds of the lockers signed for and somebody posted in time. `v` is the vote on that block's checkpoint, which says who may have a say. */
function agreedLists(chain, v, posts, real) {
  // In a piece of history only the outcome is left. It has to lead to the right ledger, like everything else in there.
  if (chain.retelling) return posts.filter(p => p.type === 'shared' && p.height === v.height).map(p => Buffer.from(p.list, 'base64'));
  const weights = new Map(v.weights), said = new Map(), votes = new Map(), found = new Map(), parts = new Map(); let total = 0n; for (const x of weights.values()) total += x;
  // One say each: the first in time, and of two at the same moment the one that sorts first. Every node has to pick the same one, whatever order they came in.
  const those = (type, by) => posts.filter(p => p.type === type && p.height === v.height && p.time <= by && weights.has(p.by)).sort((a, b) => a.time - b.time || (a.sig < b.sig ? -1 : 1));
  for (const p of those('shares', v.agreeBy)) if (!said.has(p.by) && real(p, votedText)) said.set(p.by, new Set(p.lists));
  for (const [a, l] of said) for (const x of l) votes.set(x, (votes.get(x) ?? 0n) + weights.get(a));
  const won = new Set([...votes].filter(([, n]) => n * 3n >= total * 2n).map(x => x[0]));
  for (const p of those('owners', v.makeBy)) {
    if (!won.has(p.label) || found.has(p.label)) continue;
    // Whatever makes up a list with this label is the right one, so it doesn't matter who posted it or whether some of it is there twice.
    const key = `${p.by}:${p.label}:${p.parts}`, own = parts.get(key) ?? parts.set(key, new Map()).get(key); if (own.has(p.part) || !real(p, ownersText)) continue; own.set(p.part, p.chunk);
    if (own.size === p.parts) { const b = Buffer.concat(Array.from({ length: p.parts }, (_, i) => Buffer.from(own.get(i), 'base64'))); if (labelOf(b) === p.label) found.set(p.label, b); }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(x => x[1]);
}
/** Takes over the lists they agree on. What had piled up for a party before it had a list goes to the owners on its first one. Returns what happened. */
export function takeLists(chain, v, posts, real) {
  if (!sharesAt(chain, v.height)) return [];
  const done = [], had = new Set();
  for (const bytes of agreedLists(chain, v, posts, real)) {
    const all = readOwners(bytes); if (!all || !isAddress(all.party) || had.size === PARTIES) continue;
    const vault = vaultOf(all.party), first = !chain.rosters.has(vault), pool = first ? chain.waitingSum(vault) : 0n, list = { ...all, owners: all.owners.filter(([a]) => a !== vault && !chain.weak(a)) };
    if (had.has(vault) || !list.owners.length || (first && !pool)) continue; had.add(vault); chain.rosters.set(vault, written(list));
    const to = portions(list, pool), given = to.reduce((n, x) => n + x[1], 0n);
    if (given) {
      chain.waiting.delete(vault); if (pool > given) chain.await(vault, pool - given);
      for (const [a, n] of to) if (chain.claimed(a)) chain.balances.set(a, chain.balance(a) + n); else chain.await(a, n);
    }
    done.push({ type: 'party shared', party: list.party, address: vault, amount: given.toString(), pool: pool.toString(), people: list.owners.length, first, from: v.height, list: bytes.toString('base64') });
  }
  return done;
}

// ---------------------------------------------------------------- looking it up on Solana
/**
 * The owner lists that have to change, for parties that mine here. `call` asks Solana. All lockers do this at about the same
 * moment, and the round's random number says which come first if there are many.
 */
export async function lookUp(chain, call) {
  const get = async (size, slice) => (await call('getProgramAccounts', [PARTY_PROGRAM, { encoding: 'base64', commitment: 'finalized', filters: [{ dataSize: size }], dataSlice: slice }])) ?? [];
  const bytes = x => Buffer.from(x.data[0], 'base64'), at = (b, i) => b58encode(b.subarray(i, i + 32));
  const ours = p => { const v = vaultOf(p); return chain.rosters.has(v) || chain.waitingSum(v) > 0n; };
  const parties = new Set((await get(160, { offset: 0, length: 0 })).map(x => x.pubkey).filter(p => isAddress(p) && ours(p))); if (!parties.size) return [];
  const shares = new Map((await get(96, { offset: 0, length: 64 })).map(x => { const b = bytes(x.account); return [x.pubkey, [at(b, 0), at(b, 32)]]; }));
  // A share can belong to a wallet, to an NFT that somebody holds, or to another share, as those that go with a Hard Hat do.
  const next = new Map(), ends = new Set(), last = a => { for (let i = 0; i < 8; i++) { const to = shares.get(a)?.[1] ?? next.get(a); if (!to) return a; a = to; } return null; };
  const mine = [...shares.values()].filter(x => parties.has(x[0])); let ask = new Set(mine.map(x => last(x[1])).filter(Boolean));
  for (let deep = 0; ask.size && deep < 5; deep++) {
    const list = [...ask]; ask = new Set();
    for (let i = 0; i < list.length; i += 100) {
      const part = list.slice(i, i + 100), r = await call('getMultipleAccounts', [part, { encoding: 'base64', commitment: 'finalized', dataSlice: { offset: 0, length: 33 } }]); if (r?.value?.length !== part.length) throw new Error('The Solana server gave no answer about party shares');
      part.forEach((a, k) => {
        const x = r.value[k]; if (!x || x.owner === SYSTEM) { if (onCurve(b58decode(a)) && !chain.weak(a)) ends.add(a); return; }
        const b = bytes(x); if (x.owner !== CORE_PROGRAM || b[0] !== 1 || b.length < 33) return; next.set(a, at(b, 1)); const to = last(a); if (to && !next.has(to) && !ends.has(to)) ask.add(to);
      });
    }
  }
  const lists = new Map([...parties].map(p => [p, { party: p, total: 0, owners: new Map() }]));
  for (const [party, owner] of mine) { const l = lists.get(party), a = last(owner); l.total++; if (ends.has(a)) l.owners.set(a, (l.owners.get(a) ?? 0) + 1); }
  const luck = party => sha256(`FronkChain party\n${chain.last.rng}\n${party}`).toString('hex');
  return [...lists.values()].filter(l => l.owners.size && l.owners.size <= MOST_OWNERS).map(l => ({ l, bytes: writeOwners(l) })).filter(({ l, bytes }) => chain.rosters.get(vaultOf(l.party)) !== written(readOwners(bytes))).map(x => [luck(x.l.party), x.bytes]).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, PARTIES).map(x => x[1]);
}
/** A list in posts that fit on Solana. */
export const cutList = list => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i, n = Math.ceil(list.length / CHUNK)) => ({ part: i, parts: n, chunk: list.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64') }));
