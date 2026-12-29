// The Mining page: the live ORE round, and what one address put in and got out. Read-only.
// It only asks Solana while somebody has the page open, and it never signs or sends anything.
//
// Layouts and payouts follow github.com/regolith-labs/ore: api/src/state/{round,miner,treasury}.rs, program/src/checkpoint.rs
import { b58decode, b58encode, findPda, isAddress } from './crypto.js';
import { BOARD_ADDRESS, decodeBoard, ORE_PROGRAM, roundAddress } from './ore.js';

const SPLIT = 'SpLiT11111111111111111111111111111111111112', NOBODY = '11111111111111111111111111111111';
const TREASURY = findPda([Buffer.from('treasury')], ORE_PROGRAM), ROUND_SIZE = 952, MINER_SIZE = 752, AUTO_SIZE = 160;
export const KEPT = 120; // rounds kept for the list, about two and a half hours

// ---------- keccak-256, which ORE shuffles its tiles with. Node only has the later SHA-3, which pads differently.
const M = (1n << 64n) - 1n, rot = (x, n) => (n ? ((x << n) | (x >> (64n - n))) & M : x);
const [RC, ROT] = (() => {
  const rc = [], r = Array(25).fill(0n); let l = 1;
  for (let i = 0; i < 24; i++) { let c = 0n; for (let j = 0; j < 7; j++) { if (l & 1) c |= 1n << BigInt((1 << j) - 1); l = l & 128 ? ((l << 1) ^ 0x171) & 255 : l << 1; } rc.push(c); }
  for (let t = 0, x = 1, y = 0; t < 24; t++) { r[x + 5 * y] = BigInt(((t + 1) * (t + 2) / 2) % 64); [x, y] = [y, (2 * x + 3 * y) % 5]; }
  return [rc, r];
})();
export function keccak256(data) {
  const len = (Math.floor(data.length / 136) + 1) * 136, p = Buffer.alloc(len); Buffer.from(data).copy(p); p[data.length] ^= 1; p[len - 1] ^= 128;
  let s = Array(25).fill(0n);
  for (let at = 0; at < len; at += 136) {
    for (let i = 0; i < 17; i++) s[i] ^= p.readBigUInt64LE(at + i * 8);
    for (const c of RC) {
      const b = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]), d = b.map((_, x) => b[(x + 4) % 5] ^ rot(b[(x + 1) % 5], 1n)), t = Array(25);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) t[y + 5 * ((2 * x + 3 * y) % 5)] = rot(s[x + 5 * y] ^ d[x], ROT[x + 5 * y]);
      s = t.map((v, i) => { const y = i - (i % 5); return v ^ (~t[y + ((i + 1) % 5)] & M & t[y + ((i + 2) % 5)]); });
      s[0] ^= c;
    }
  }
  const out = Buffer.alloc(32); for (let i = 0; i < 4; i++) out.writeBigUInt64LE(s[i], i * 8); return out;
}
/** The 10 tiles of a round where one miner takes the whole prize. On the other 15 everybody on the tile shares it. */
export function soloTiles(id) {
  const le = Buffer.alloc(8); le.writeBigUInt64LE(BigInt(id));
  const tiles = [...Array(25).keys()]; let r = keccak256(le), at = 0;
  for (let i = 24; i > 0; i--) { if (at + 2 > r.length) { r = keccak256(r); at = 0; } const j = r.readUInt16LE(at) % (i + 1); [tiles[i], tiles[j]] = [tiles[j], tiles[i]]; at += 2; }
  return tiles.slice(0, 10).sort((a, b) => a - b);
}

// ---------- reading ORE's accounts. One that isn't what it should be counts as missing.
const data = (x, size, type) => { if (x?.owner !== ORE_PROGRAM) return null; const b = Buffer.from(x.data[0], 'base64'); return b.length === size && b[0] === type ? b : null; };
const u64s = (b, at, n = 25) => Array.from({ length: n }, (_, i) => b.readBigUInt64LE(at + i * 8));
export function readRoundAccount(x, id) {
  const b = data(x, ROUND_SIZE, 109); if (!b || b.readBigUInt64LE(8) !== BigInt(id)) return null;
  const rng = u64s(b, 616, 4).reduce((p, q) => p ^ q, 0n), winner = b58encode(b.subarray(920, 952));
  return { id: String(id), sol: u64s(b, 16), miners: u64s(b, 416).map(Number), players: Number(b.readBigUInt64LE(912)), over: rng !== 0n, square: rng ? Number(rng % 25n) : null, lode: b.readBigUInt64LE(656), prize: u64s(b, 696).reduce((p, q) => p + q, 0n), split: winner === SPLIT, winner: winner === SPLIT || winner === NOBODY ? null : winner };
}
/** What ORE's refining has paid per ORE so far, a fraction with 48 bits behind the point. It's in the treasury, and each miner has the one from when it was last brought up to date. */
const factor = (b, at) => b.readBigUInt64LE(at) | b.readBigUInt64LE(at + 8) << 64n;
/** `treasury`: its account, to add the refined ORE that came in since the miner's own account was last touched. */
export function readMinerAccount(x, address, treasury) {
  const b = data(x, MINER_SIZE, 103); if (!b || !b.subarray(8, 40).equals(b58decode(address))) return null;
  const u = at => b.readBigUInt64LE(at), tr = data(treasury, 48, 104), since = tr ? factor(tr, 16) - factor(b, 672) : 0n;
  return { round: u(664), sol: u64s(b, 64), solWaiting: u(688), refined: u(696) + (since > 0n ? since * u(704) >> 48n : 0n), unrefined: u(704), oreEver: u(728), solEver: u(736), solBack: u(744) };
}
/** ORE's own autominer: what it has left, and how it plays. */
export function readAutominer(x, address) {
  const b = data(x, AUTO_SIZE, 100); if (!b || !b.subarray(16, 48).equals(b58decode(address))) return null;
  const u = at => b.readBigUInt64LE(at), way = Number(u(96)), mask = Number(u(104) & 0x1ffffffn), solo = b.readUInt16LE(150), split = b.readUInt16LE(148), any = 65535;
  const chosen = [...Array(25).keys()].filter(i => mask & (1 << i)), mix = way === 0 && (solo || split) && solo !== any && split !== any;
  return {
    left: u(48).toString(), each: u(8).toString(), way: way === 0 ? (mix ? 'mix' : 'random') : way === 1 ? 'chosen' : 'service', tiles: mix ? solo + split : way > 1 ? null : chosen.length,
    solo: mix ? solo : null, split: mix ? split : null, chosen: way === 1 ? chosen : null, reload: u(112) !== 0n, fee: way === 3 ? null : u(88).toString(), spent: u(120).toString(), earned: u(128).toString(),
    dearest: u(136) === 2n ** 64n - 1n ? null : u(136).toString(), lodeFrom: b.readUInt16LE(144) || null, lodeTo: b.readUInt16LE(146) === any ? null : b.readUInt16LE(146),
  };
}
/** What somebody got out of a finished round. `null` for the ORE when nobody has collected a solo prize yet, so it can't be known. */
export function payout({ total, onWinner }, round) {
  const all = round.sol[round.square], cut = n => n - n / 100n, lost = total - onWinner;
  const back = cut(onWinner) + (cut(lost) - cut(lost) / 10n);
  if (!onWinner || !all) return { back, ore: 0n, lode: 0n };
  const lode = round.lode * onWinner / all;
  return { back, ore: round.split ? round.prize * onWinner / all : round.winner ? (round.winner === round.me ? round.prize : 0n) : null, lode };
}

export class Mining {
  constructor({ ore, past = [], now = () => Date.now() }) { Object.assign(this, { ore, now, past: new Map(), ends: new Map(), live: new Map() }); for (const r of past) this.keep(r); }
  /** Remember a round the node has read. Void rounds count too, as nothing happened in them. */
  keep(r) {
    this.past.set(String(r.id), r);
    if (this.past.size > KEPT) for (const id of [...this.past.keys()].sort((a, b) => Number(a) - Number(b)).slice(0, this.past.size - KEPT)) { this.past.delete(id); this.ends.delete(id); }
  }
  async accounts(list) { return (await this.ore.call('getMultipleAccounts', [list, { encoding: 'base64', commitment: 'confirmed' }], 3)).value; }
  /** The board as it is now, at most one request every three seconds however many tabs are open. */
  async now_(address) {
    const key = address ?? '', had = this.live.get(key); if (had && this.now() - had.at < 3000) return had.got;
    const got = this.look(address), entry = { at: this.now(), got }; this.live.set(key, entry); if (this.live.size > 20) this.live.delete(this.live.keys().next().value);
    got.catch(() => { if (this.live.get(key) === entry) this.live.delete(key); }); return got;
  }
  async look(address) {
    const [minerAt, autoAt] = address ? ['miner', 'automation'].map(x => findPda([Buffer.from(x), b58decode(address)], ORE_PROGRAM)) : [];
    for (let i = 0; i < 2; i++) {
      const id = this.id, [b, t, m, r, a] = await this.accounts([BOARD_ADDRESS, TREASURY, minerAt ?? TREASURY, id ? roundAddress(id) : TREASURY, ...(autoAt ? [autoAt] : [])]);
      if (b?.owner !== ORE_PROGRAM) throw new Error('ORE was not found on this Solana server');
      const board = decodeBoard(Buffer.from(b.data[0], 'base64')); this.id = board.roundId;
      if (id !== board.roundId) continue; // the round moved on, so ask for the right one
      const round = readRoundAccount(r, id); if (!round) throw new Error('This ORE round could not be read');
      const tr = data(t, 48, 104);
      return { round, pot: tr ? tr.readBigUInt64LE(8) : null, miner: address ? readMinerAccount(m, address, t) : null, auto: address ? readAutominer(a, address) : null };
    }
    throw new Error('ORE is between two rounds. Trying again');
  }
  /** How the kept rounds ended: the prize, the Motherlode and who won alone. Asked for once each, as it never changes afterwards. */
  async endings() {
    const last = this.id ? Array.from({ length: 40 }, (_, i) => String(this.id - 1n - BigInt(i))) : []; // also a few from before this node was following
    const ids = new Set([...this.past.values()].filter(r => r.winningSquare !== null).map(r => String(r.id)).concat(last.filter(id => !this.past.has(id))));
    for (const id of this.ends.keys()) if (this.id && BigInt(id) < this.id - 200n) this.ends.delete(id);
    const need = [...ids].sort((a, b) => Number(a) - Number(b)).filter(id => { const e = this.ends.get(id); return !e || (!e.gone && !e.split && !e.winner && this.now() - e.at > 60_000 && e.tries < 5); }).slice(-60);
    if (!need.length) return;
    const got = await this.accounts(need.map(roundAddress));
    need.forEach((id, i) => { const r = readRoundAccount(got[i], id), before = this.ends.get(id); if (!got[i]) this.ends.set(id, { gone: true }); else if (r?.over) this.ends.set(id, { ...r, at: this.now(), tries: (before?.tries ?? 0) + 1 }); });
  }
  async view(address, fronkOf = () => null) {
    if (address && !isAddress(address)) throw new Error('That isn’t a Solana address');
    const live = await this.now_(address || null); await (this.asking ??= this.endings().catch(() => {}).finally(() => { this.asking = null; }));
    const { round, miner } = live, playing = miner && miner.round === BigInt(round.id);
    const unread = [...this.ends].filter(([id, e]) => e.over && !this.past.has(id) && this.id && BigInt(id) >= this.id - 40n).map(([id, e]) => ({ id, unread: true, square: e.square, solo: !e.split, sol: e.sol.reduce((n, x) => n + x, 0n).toString(), miners: e.players, lode: e.lode ? e.lode.toString() : null, winner: e.winner }));
    const rows = [...this.past.values()].sort((a, b) => Number(b.id) - Number(a.id)).map(r => {
      const e = this.ends.get(String(r.id)), solo = r.winningSquare === null ? null : soloTiles(r.id).includes(r.winningSquare), mine = address ? r.miners.find(m => m[0] === address) : null;
      const row = { id: String(r.id), time: r.time, square: r.winningSquare, solo, sol: r.sol.reduce((n, x) => n + BigInt(x), 0n).toString(), miners: r.miners.length, lode: e?.lode ? e.lode.toString() : null, winner: solo ? e?.winner ?? null : null };
      if (!mine) return row;
      const total = BigInt(mine[1]), onWinner = BigInt(mine[2]);
      const p = r.winningSquare === null ? { back: total, ore: 0n, lode: 0n } : e && !e.gone ? payout({ total, onWinner }, { ...e, me: address }) : null;
      return { ...row, you: { in: mine[1], back: p?.back.toString() ?? null, ore: p?.ore == null ? null : (p.ore + p.lode).toString(), hit: onWinner > 0n, fronk: fronkOf(address, String(r.id)) } };
    });
    return {
      round: { id: round.id, sol: round.sol.map(String), miners: round.miners, solo: soloTiles(round.id), square: round.square },
      pot: live.pot?.toString() ?? null, address: address || null,
      you: !address ? null : { known: !!miner, auto: live.auto, sol: playing ? miner.sol.map(String) : null, ...(miner && { solWaiting: miner.solWaiting.toString(), refined: miner.refined.toString(), unrefined: miner.unrefined.toString(), oreEver: miner.oreEver.toString(), solEver: miner.solEver.toString(), solBack: miner.solBack.toString() }) },
      rows: address ? [...rows.filter(r => r.you), ...rows.filter(r => !r.you), ...unread].sort((a, b) => !!b.you - !!a.you || b.id - a.id).slice(0, 200) : [...rows, ...unread].sort((a, b) => b.id - a.id).slice(0, 200),
    };
  }
}
