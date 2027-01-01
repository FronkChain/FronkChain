// Reads real ORE rounds from Solana. Read-only: no wallet, no SOL.
//
// Layouts follow github.com/regolith-labs/ore at commit 0dcb5c7 (7 Dec 2026):
//   api/src/state/board.rs, api/src/state/miner.rs, api/src/event.rs
import { b58decode, b58encode, findPda } from './crypto.js';
import { lookUp } from './shares.js';

export const ORE_PROGRAM = 'oreV3EG1i9BEgiAJ8b177Z2S2rMarzak4NMv1kULvWv';
export const BOARD_ADDRESS = 'BrcSxdp1nXFzou1YyDnQJcPNBNHgoypZmTsyKBSLLXzi';
const BOARD_SIZE = 40, ROUND_SIZE = 952;
const ONE_DAY_SLOTS = 288000n;
const MINER_ROUND = 664; // where a miner account records the round it last played
const MINER_BYTES = 672;

export const roundAddress = id => {
  const le = Buffer.alloc(8);
  le.writeBigUInt64LE(BigInt(id));
  return findPda([Buffer.from('round'), le], ORE_PROGRAM);
};

// Everything one wallet can hold ORE in: the miner account, the two staking programs, and the three tokens
// (ORE, and the staking token of each program). The staking layouts were checked against real accounts on 25 Dec 2026.
const TOKENS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const STAKING = ['stakecNP3FpiExZPCgZfqRgumVzi6dNqnfrjwXyTgeH', 'STkEAu2cEyQp5ktgUauRVq8es6mEP2w6ixw4NEd5tDJ'];
const MINTS = ['oreoU2P8bN6jkk3jbaiVxYnG1dCXcYxwhwyK9jSybcp', 'storenSbvkfzircixnaosc5CbzNZVrHJ6S3EKrS1yqR', 'sTorERYB6xAZ1SSbwpK3zoK2EEwbBrc7TZAzg1uCGiH'];
export const orePlaces = address => { const a = b58decode(address); return [findPda([Buffer.from('miner'), a], ORE_PROGRAM), ...STAKING.map(p => findPda([Buffer.from('stake'), a], p)), ...MINTS.map(m => findPda([a, b58decode(TOKENS), b58decode(m)], ATA))]; };
/** Add up what's in them, in the smallest unit of ORE. An account that isn't what it should be counts as empty. */
export function oreHeld(address, accounts) {
  const me = b58decode(address), of = (i, owner, at) => { const x = accounts[i]; if (!x || x.owner !== owner) return null; const d = Buffer.from(x.data[0], 'base64'); return d.subarray(at, at + 32).equals(me) ? d : null; };
  const miner = of(0, ORE_PROGRAM, 8), u64 = (d, at) => (d && d.length >= at + 8 ? d.readBigUInt64LE(at) : 0n);
  return u64(miner, 696) + u64(miner, 704) + STAKING.reduce((n, p, i) => n + u64(of(1 + i, p, 8), 40), 0n) + MINTS.reduce((n, _, i) => n + u64(of(3 + i, TOKENS, 32), 64), 0n);
}

const u64s = (buf, at, n) => Array.from({ length: n }, (_, i) => buf.readBigUInt64LE(at + i * 8));
const changed = what => new Error(
  `${what} is not in the format FronkChain knows. ORE may have upgraded its program; src/ore.js needs updating.`);

export function decodeBoard(buf) {
  if (buf.length !== BOARD_SIZE || buf[0] !== 105) throw changed('The ORE board account');
  const [roundId, startSlot, endSlot] = u64s(buf, 8, 3);
  return { roundId, startSlot, endSlot };
}

/** Pull ORE's own log messages out of one Solana transaction. */
export function oreEvents(tx) {
  const keys = [
    ...tx.transaction.message.accountKeys,
    ...(tx.meta.loadedAddresses?.writable ?? []),
    ...(tx.meta.loadedAddresses?.readonly ?? []),
  ];
  const events = [];
  for (const group of tx.meta.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      // Only ORE's board can sign a Log instruction, so these can't be forged.
      if (keys[ix.programIdIndex] !== ORE_PROGRAM || keys[ix.accounts[0]] !== BOARD_ADDRESS) continue;
      const data = b58decode(ix.data);
      if (data[0] !== 8) continue;
      const ev = data.subarray(1);
      const u = i => ev.readBigUInt64LE(i * 8);
      if (ev.length === 120 && u(0) === 2n) {
        events.push({ type: 'deploy', miner: b58encode(ev.subarray(8, 40)), amount: u(5), mask: u(6), roundId: u(7) });
      } else if (ev.length === 144 && u(0) === 0n) {
        events.push({
          type: 'reset', roundId: u(1), winningSquare: u(4), shut: u(3), slot: tx.slot, miners: u(9), motherlode: u(10), deployed: u(11), minted: u(14),
          time: Number(ev.readBigInt64LE(15 * 8)), rng: u(16), deployedWinning: u(17),
        });
      }
    }
  }
  return events;
}

/**
 * Combine what each miner deployed with how the round ended, and insist it matches
 * ORE's own closing totals. deployments: [[miner, 25 amounts]], repeats allowed.
 */
export function tally(end, deployments) {
  const base = { id: end.roundId.toString(), time: end.time, rng: end.rng.toString(), slot: Number(end.slot), shut: Number(end.shut), lode: String(end.motherlode ?? 0n) };
  // A void round: ORE found no random number and refunded everyone.
  if (end.winningSquare === 2n ** 64n - 1n) return { ...base, winningSquare: null, minted: '0', sol: Array(25).fill('0'), miners: [] };
  const win = Number(end.rng % 25n);
  const sol = Array(25).fill(0n);
  const miners = new Map();
  for (const [miner, amounts] of deployments) {
    const m = miners.get(miner) ?? { total: 0n, winning: 0n };
    amounts.forEach((n, s) => { sol[s] += n; m.total += n; });
    m.winning += amounts[win];
    if (m.total > 0n) miners.set(miner, m);
  }
  const same = (what, ours, ores) => {
    if (BigInt(ours) !== ores) throw new Error(`Round ${base.id}: ${what} is ${ours} by our count but ${ores} by ORE's`);
  };
  same('winning square', win, end.winningSquare);
  same('SOL deployed', sol.reduce((a, b) => a + b), end.deployed);
  same('SOL on the winning square', sol[win], end.deployedWinning);
  same('miner count', miners.size, end.miners);
  return {
    ...base, winningSquare: win, minted: end.minted.toString(), sol: sol.map(String),
    miners: [...miners].sort(([a], [b]) => (a < b ? -1 : 1)).map(([a, m]) => [a, m.total.toString(), m.winning.toString()]),
  };
}

/** The slow way: rebuild a round from its transactions' log messages. */
export function tallyEvents(id, events) {
  id = BigInt(id);
  const end = events.find(e => e.type === 'reset' && e.roundId === id);
  if (!end) throw new Error(`Round ${id} has no ending`);
  return tally(end, events.filter(e => e.type === 'deploy' && e.roundId === id)
    .map(e => [e.miner, Array.from({ length: 25 }, (_, s) => ((e.mask >> BigInt(s)) & 1n ? e.amount : 0n))]));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Milliseconds between two of these on the public servers, which allow fewer of them. Going over means a pause of ten seconds. */
const SLOWER = { sendTransaction: 550, getSignatureStatuses: 1100 };

const RESERVE = 1, WINDOW = 10_000; // whatever is urgent has its own say, see rush
const CROWDED = 3, BLOCKS = 6; // read a whole Solana block if this many of a round's transactions are in it, and at most so many for a round

/** A server's answer, but never more than fits in memory. */
export async function textOf(res, most = 64_000_000) {
  const parts = [];
  let size = 0;
  for await (const part of res.body) { if ((size += part.length) > most) throw new Error('the answer is far too long'); parts.push(part); }
  return Buffer.concat(parts).toString();
}

export class Rpc {
  constructor({ rpc, rps = 2.5 }) {
    // Solana limits each kind of request separately, so a busy kind never holds up the others.
    // One or more servers, separated by commas. When one is busy or down, the next one gets a turn.
    Object.assign(this, { servers: String(rpc).split(',').map(s => s.trim()).filter(Boolean), at: 0, movedAt: 0, gap: 1000 / rps, next: {}, held: 0, left: {}, rush: 0, refuses: new Set() });
    this.shared = this.servers; // the ones everybody uses
  }
  /** Put a server of one's own in front, or take it away again. The others stand by. */
  own(server) { Object.assign(this, { servers: [...(server ? [server] : []), ...this.shared], at: 0, next: {}, left: {}, refuses: new Set() }); }
  /** The one to ask: the first, unless it was busy in the last ten minutes or doesn't do this kind of request. */
  pick(method) {
    const all = this.servers, now = Date.now();
    if (this.at % all.length && now - this.movedAt > 600_000) this.at = 0;
    for (let i = 0; i < all.length; i++) if (!this.refuses.has(`${all[(this.at + i) % all.length]} ${method}`)) return all[(this.at + i) % all.length];
    return this.rpc;
  }
  move() { this.at++; this.movedAt = Date.now(); this.left = {}; }
  /** A server's own words, without the private part of anybody's address. */
  hush(text) { for (const s of this.servers) try { const u = new URL(s), secret = u.pathname.slice(1) + u.search; for (const part of [s, secret, ...secret.split(/[/?&=]/)]) if (part.length >= 8) text = String(text).replaceAll(part, '…'); } catch { /* not an address */ } return text; }
  /**
   * For work that can wait. The public servers allow about ten of a kind in ten seconds for everybody on the same
   * connection, and then nothing for ten seconds. They say how many are left, so leave some for the live round,
   * on this computer and on others in the house.
   */
  async spare(method) {
    for (; ;) {
      const now = Date.now(), left = this.left[method];
      if (this.rush > now) await sleep(250);
      else if (left && left.n <= RESERVE && now - left.at < WINDOW) await sleep(Math.min(1000, WINDOW - (now - left.at)));
      else return;
    }
  }

  get rpc() { return this.servers[this.at % this.servers.length]; }
  async call(method, params, tries = 7) {
    let why = '', limited = 0, refused = 0;
    for (let attempt = 0; attempt < tries; attempt++) {
      const now = Date.now();
      const at = Math.max(now, this.next[method] ?? 0);
      this.next[method] = at + (this.gap >= 400 ? Math.max(this.gap, SLOWER[method] ?? 0) : this.gap); // whoever asked for more has a server of their own
      await sleep(at - now);
      let wait = Math.min(500 * 2 ** attempt, 15000);
      const server = this.pick(method), refuse = () => { this.refuses.add(`${server} ${method}`); wait = 0; };
      try {
        const res = await fetch(server, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(30000),
        });
        const told = res.headers.get('x-ratelimit-method-remaining');
        if (told !== null && /^-?\d{1,9}$/.test(told)) this.left[method] = { n: Number(told), at: Date.now() };
        if (res.status === 429) {
          why = 'rate limited';
          // Pause every request of this kind, briefly at first, and don't count it as a failure.
          const others = limited < this.servers.length - 1, pause = others ? 0 : Math.min(60, Math.max(0, Number(res.headers.get('retry-after'))) || Math.min(8, 2 ** Math.min(limited, 3))) * 1000; // never longer than a minute, whatever it says
          this.move();
          this.held += pause;
          this.next[method] = Math.max(this.next[method], Date.now() + pause);
          wait = 0;
          if (++limited <= 30) attempt--;
        } else if ((res.status === 401 || res.status === 403) && ++refused < this.servers.length) {
          why = `HTTP ${res.status}`; refuse(); // the next server may allow it
        } else if (res.status === 401 || res.status === 403) {
          throw Object.assign(new Error(`Solana RPC refused the request (${res.status}). Try another --rpc.`), { fatal: true });
        } else if (!res.ok) {
          why = `HTTP ${res.status}`;
        } else {
          const body = JSON.parse(await textOf(res));
          if (!body.error) return body.result;
          why = this.hush(body.error.message);
          if (method === 'getProgramAccounts' && ++refused < this.servers.length) { refuse(); continue; } // not on every plan
          if (method === 'sendTransaction' || method === 'getProgramAccounts') throw Object.assign(new Error(why), { fatal: true });
        }
      } catch (e) {
        if (e.fatal) throw e;
        why = e.cause?.code ?? this.hush(e.message);
        this.move();
      }
      await sleep(wait);
    }
    throw new Error(`Solana RPC ${method} failed: ${why}`);
  }

  async signatures(address, { until, commitment = 'finalized', max = Infinity } = {}) {
    const out = [];
    for (let before; ;) {
      const page = await this.call('getSignaturesForAddress',
        [address, { limit: 1000, commitment, ...(before && { before }), ...(until && { until }) }]);
      out.push(...page);
      if (page.length < 1000 || out.length >= max) return out.reverse(); // oldest first
      before = page.at(-1).signature;
    }
  }

  async transaction(signature) {
    for (let i = 0; i < 5; i++) {
      if (i) await sleep(1000 * i);
      const tx = await this.call('getTransaction',
        [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 }]);
      if (tx) return tx;
    }
    throw new Error(`The Solana server could not supply transaction ${signature}`);
  }
}

export class OreReader extends Rpc {
  constructor(opts) { super(opts); this.cache = new Map(); this.resets = new Map(); }

  async board(commitment = 'confirmed') {
    const r = await this.call('getAccountInfo', [BOARD_ADDRESS, { encoding: 'base64', commitment }]);
    if (r.value?.owner !== ORE_PROGRAM) throw new Error('ORE was not found. Is this a Solana mainnet server?');
    return { ...decodeBoard(Buffer.from(r.value.data[0], 'base64')), slot: BigInt(r.context.slot) };
  }
  /** How much ORE a wallet has: in the wallet, staked, and mined but not claimed. */
  async oreOf(address) { return oreHeld(address, (await this.call('getMultipleAccounts', [orePlaces(address), { encoding: 'base64', commitment: 'confirmed' }])).value); }
  /** Who owns the shares in a few parties with FRONK waiting (see shares.js). */
  partyLists(chain) { return lookUp(chain, async (method, params) => { await this.spare(method); return this.call(method, params, 4); }); }
  async currentRound() { return (await this.board('finalized')).roundId; }

  /**
   * The fast way: one request for every miner's deployments. It only works in the short
   * break between a round closing and the next one opening, before ORE reuses the accounts.
   */
  async snapshot(id, endSlot) {
    const le = Buffer.alloc(8);
    le.writeBigUInt64LE(BigInt(id));
    const r = await this.call('getProgramAccounts', [ORE_PROGRAM, {
      encoding: 'base64', commitment: 'confirmed', withContext: true, dataSlice: { offset: 0, length: MINER_BYTES },
      filters: [{ memcmp: { offset: 0, bytes: b58encode(Buffer.from([103])) } }, { memcmp: { offset: MINER_ROUND, bytes: b58encode(le) } }],
    }]);
    if (BigInt(r.context.slot) < endSlot) throw new Error('The Solana server is lagging');
    return r.value.map(a => {
      const d = Buffer.from(a.account.data[0], 'base64');
      return [b58encode(d.subarray(8, 40)), u64s(d, 64, 25)];
    });
  }

  async events(signature) {
    if (!this.cache.has(signature)) {
      if (this.cache.size > 5000) this.cache.clear();
      this.cache.set(signature, oreEvents(await this.transaction(signature)));
    }
    return this.cache.get(signature);
  }

  /** The slot a round ended in: ORE keeps a round's account for exactly one day after that. */
  async endSlot(id) {
    const r = await this.call('getAccountInfo', [roundAddress(id), { encoding: 'base64', commitment: 'finalized' }]);
    if (r.value?.owner !== ORE_PROGRAM) return null;
    const b = Buffer.from(r.value.data[0], 'base64');
    return b.length === ROUND_SIZE && b[0] === 109 && b.readBigUInt64LE(8) === BigInt(id) ? Number(b.readBigUInt64LE(648) - ONE_DAY_SLOTS) : null;
  }

  /**
   * A first look at how a round ended, a second or so after it did: ORE keeps the hash its random
   * number is made from in the round's own account. Not final yet, so this only tells block makers
   * when to start. Everything that is checked or paid still goes by the finished transactions.
   */
  async peek(id, deployments) {
    const r = await this.call('getAccountInfo', [roundAddress(id), { encoding: 'base64', commitment: 'confirmed' }]);
    if (r.value?.owner !== ORE_PROGRAM) return null;
    const b = Buffer.from(r.value.data[0], 'base64');
    if (b.length !== ROUND_SIZE || b[0] !== 109 || b.readBigUInt64LE(8) !== BigInt(id)) return null;
    const rng = u64s(b, 616, 4).reduce((x, y) => x ^ y, 0n);
    if (!rng) return null;
    const time = await this.call('getBlockTime', [r.context.slot]), win = Number(rng % 25n);
    if (typeof time !== 'number') return null;
    const miners = new Map();
    for (const [a, sol] of deployments ?? []) { const m = miners.get(a) ?? [0n, 0n]; m[0] += sol.reduce((x, y) => x + y, 0n); m[1] += sol[win]; if (m[0]) miners.set(a, m); }
    // What the round's Motherlode paid out. ORE writes it down only when it hits, about once in 500 rounds.
    return { id: id.toString(), time, rng: rng.toString(), motherlode: b.readBigUInt64LE(656).toString(), ...(deployments && { miners: [...miners].sort(([x], [y]) => (x < y ? -1 : 1)).map(([a, m]) => [a, ...m.map(String)]) }) };
  }

  /**
   * Just how a round ended: its random number and time. Quick, because the
   * transaction that ends a round is also the first to mention the next one.
   */
  async readEnding(id) {
    const at = await this.endSlot(id);
    if (at !== null && at > 2 ** 60) return null; // it isn't over yet
    // The server answers at once as long as it has as many as we ask for. Otherwise it goes through its whole archive
    // first, which takes ten seconds, and a round that just began has only a few. ORE's board always has plenty.
    for (let i = 0; at !== null && i < 3; i++) {
      if (i) await sleep(700);
      const newest = await this.call('getSignaturesForAddress', [BOARD_ADDRESS, { limit: 50, commitment: 'finalized' }]);
      if (newest.length && newest.at(-1).slot > at) break; // that was longer ago than these reach
      for (const s of newest.filter(s => !s.err && s.slot === at).reverse()) { const end = (await this.events(s.signature)).find(e => e.type === 'reset' && e.roundId === BigInt(id)); if (end) return end; }
      if (!newest.length || newest[0].slot > at + 8) break;
    }
    const list = (await this.signatures(roundAddress(BigInt(id) + 1n))).filter(s => !s.err);
    const look = async s => (await this.events(s.signature)).find(e => e.type === 'reset' && e.roundId === BigInt(id));
    const quick = list.length && await look(list[0]);
    if (quick || !list.length) return quick || null; // null: not final yet
    // Anyone can mention a round's address before it opens. ORE's own record of the round says
    // which slot it really ended in, so go straight to the transactions from that slot.
    const slot = await this.endSlot(id), there = slot ? list.filter(s => s.slot === slot) : [];
    for (const s of [...there, ...list.slice(1, 60)]) { const end = await look(s); if (end) return end; }
    return null;
  }

  /**
   * Miners' transactions come in crowds, and the free servers count whole blocks apart from single transactions.
   * So the fullest blocks are fetched whole, all at once, and only the rest one by one. If one doesn't come, no harm done.
   */
  crowds(sigs) {
    const slots = new Map(); for (const { slot, signature } of sigs) if (!this.cache.has(signature)) slots.set(slot, [...(slots.get(slot) ?? []), signature]);
    const full = [...slots].filter(([, l]) => l.length >= CROWDED).sort((a, b) => b[1].length - a[1].length).slice(0, BLOCKS);
    return new Map(full.map(([slot, wanted]) => [slot, (async () => {
      try {
        await this.spare('getBlock'); const block = await this.call('getBlock', [slot, { encoding: 'json', transactionDetails: 'full', rewards: false, commitment: 'finalized', maxSupportedTransactionVersion: 1 }], 1);
        for (const tx of block?.transactions ?? []) { const s = tx.transaction.signatures[0]; if (wanted.includes(s)) this.cache.set(s, oreEvents({ ...tx, slot, blockTime: block.blockTime })); }
      } catch { /* one by one, then */ }
    })()]));
  }

  /** Rebuild one finished round, however old, from finalized Solana transactions. */
  /** With `slow` it never fetches whole Solana blocks, which are big: for when nobody is waiting. `wanted` says whether anybody still needs it: after skipping ahead to a checkpoint, nobody does. */
  async readRound(id, after = 0, wanted = () => true, slow = false) {
    // Nothing from before the previous round ended can be part of this one.
    await this.spare('getSignaturesForAddress');
    // The transaction that ended the round before is the first to mention this one. Knowing it saves the server a search through its whole archive.
    const first = this.resets.get(BigInt(id) - 1n), sigs = (await this.signatures(roundAddress(id), first && { until: first })).filter(s => !s.err && !(s.blockTime < after - 5));
    const crowd = slow ? new Map() : this.crowds(sigs);
    const found = [];
    let next = 0, end = Infinity;
    // Read oldest first and stop at ORE's end-of-round message. Everything later is payouts.
    const worker = async () => {
      while (next < sigs.length && next < end && wanted()) {
        const i = next++, sent = sigs[i], block = crowd.get(sent.slot);
        if (block) await block;
        if (!this.cache.has(sent.signature)) await this.spare('getTransaction');
        if (i >= end) break;
        found[i] = await this.events(sent.signature);
        if (found[i].some(e => e.type === 'reset' && e.roundId === BigInt(id))) { end = Math.min(end, i); this.resets.set(BigInt(id), sent.signature); if (this.resets.size > 50) this.resets.delete(this.resets.keys().next().value); }
      }
    };
    await Promise.all(Array.from({ length: this.gap >= 400 ? 2 : 6 }, worker)); // more at once would run past what's left before they hear of it
    if (!wanted()) return null;
    const round = tallyEvents(id, found.slice(0, end + 1).flat());
    for (const s of sigs) this.cache.delete(s.signature);
    return round;
  }
}
