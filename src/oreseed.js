// Which tile won, about a second after betting closes, for showing on the clock. ORE itself only writes it on Solana
// about 13 seconds later, when it ends the round. Blocks and everything in them go by that, never by this.
//
// ORE's random number is made of a hash that Solana comes up with in the round's last slot, and a secret that ORE
// promised beforehand by writing the secret's own hash on Solana. ORE's server gives the secret away once betting has
// closed. We check it against the promise and do the sum ourselves, so a wrong answer is noticed.
import { b58decode } from './crypto.js';

export const VAR_ADDRESS = 'BWCaDY96Xe4WkFq1M7UiCCRcChsJ3p51L5KrGzhxgm2E', ENTROPY_PROGRAM = '3jSkUuYBoJzQPMEzTvkDFXCZUBksPamrVhrnHR9igu2X';
const HASHES = 'SysvarS1otHashes111111111111111111111111111', SEED_URL = `https://entropy-api.onrender.com/var/${VAR_ADDRESS}/seed`;

const M = (1n << 64n) - 1n;
const PLACE = Array.from({ length: 24 }, (_, i) => i);
/** Keccak-256, the older sibling of SHA3 that Solana programs use. Node only has the newer one. */
const ROUNDS = (() => { // the 24 round constants, from the little counter that defines them
  let r = 1; const bit = () => { const b = r & 1; r = r & 0x80 ? ((r << 1) ^ 0x171) & 0xff : r << 1; return b; };
  return Array.from({ length: 24 }, () => { let c = 0n; for (let j = 0; j < 7; j++) if (bit()) c |= 1n << BigInt((1 << j) - 1); return c; });
})();
const roll = (x, n) => (n ? ((x << n) | (x >> (64n - n))) & M : x);
export function keccak(...parts) {
  const data = Buffer.concat(parts), RATE = 136, size = (Math.floor(data.length / RATE) + 1) * RATE, b = Buffer.alloc(size);
  data.copy(b); b[data.length] ^= 1; b[size - 1] ^= 0x80;
  const s = Array(25).fill(0n);
  for (let at = 0; at < size; at += RATE) {
    for (let i = 0; i < RATE / 8; i++) s[i] ^= b.readBigUInt64LE(at + i * 8);
    for (const c of ROUNDS) {
      const p = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
      for (let x = 0; x < 5; x++) { const d = p[(x + 4) % 5] ^ roll(p[(x + 1) % 5], 1n); for (let y = 0; y < 25; y += 5) s[x + y] ^= d; }
      const t = Array(25); let x = 1, y = 0, cur = 0n; t[0] = s[0];
      for (const i of PLACE) { cur += BigInt(i + 1); const nx = y, ny = (2 * x + 3 * y) % 5; t[nx + 5 * ny] = roll(s[x + 5 * y], cur % 64n); x = nx; y = ny; }
      for (let q = 0; q < 25; q += 5) for (let i = 0; i < 5; i++) s[q + i] = t[q + i] ^ (~t[q + (i + 1) % 5] & M & t[q + (i + 2) % 5]);
      s[0] ^= c;
    }
  }
  const out = Buffer.alloc(32); for (let i = 0; i < 4; i++) out.writeBigUInt64LE(s[i], i * 8); return out;
}

/** What ORE has on Solana about the number to come: the promise, and the slot whose hash goes into it. */
export function readVar(b) {
  if (b.length !== 240) return null;
  return { commit: b.subarray(80, 112), seed: b.subarray(112, 144), slotHash: b.subarray(144, 176), value: b.subarray(176, 208), samples: b.subarray(208, 216), endSlot: b.readBigUInt64LE(232) };
}
const none = b => b.every(x => x === 0);
export const numberOf = value => [0, 8, 16, 24].reduce((n, i) => n ^ value.readBigUInt64LE(i), 0n);
/** The number, if this really is the secret that was promised. Otherwise null. */
export const reveal = (v, seed, slotHash) => (seed.length === 32 && keccak(seed).equals(v.commit) ? numberOf(keccak(slotHash, seed, v.samples)) : null);
/** The hash of one slot, from Solana's list of the latest ones. Undefined if the list doesn't reach back that far or isn't there yet. */
export function hashOf(list, slot) {
  let low = null, top = null;
  for (let at = 0; at + 40 <= list.length; at += 40) { const n = list.readBigUInt64LE(at); if (n === slot) return list.subarray(at + 8, at + 40); top ??= n; low = n; }
  if (top === null || top < slot || low > slot) return undefined;
  const b = Buffer.alloc(8); b.writeBigUInt64LE(slot); return keccak(b); // nobody made that slot, and ORE takes this instead
}

export class OreSeed {
  constructor({ ore, get = fetch, now = () => Date.now() / 1000 }) { Object.assign(this, { ore, get, now, resting: 0, slow: 0 }); }
  async account(address, more = {}) {
    const r = await this.ore.call('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed', ...more }]);
    return r.value && { owner: r.value.owner, data: Buffer.from(r.value.data[0], 'base64') };
  }
  async secret() {
    const res = await this.get(SEED_URL, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(3000) });
    let text = ''; for await (const part of res.body) { text += Buffer.from(part).toString(); if (text.length > 5000) throw new Error('too long'); }
    if (res.status === 200) { const x = JSON.parse(text), s = x?.seed; if (Array.isArray(s) && s.length === 32 && s.every(n => Number.isInteger(n) && n >= 0 && n < 256)) return Buffer.from(s); if (typeof s === 'string') { try { const b = b58decode(s); if (b.length === 32) return b; } catch { /* not that either */ } } }
    if (/not revealed/i.test(text)) return null; // we're a moment early
    throw new Error('something else');
  }
  /** Read the promise ahead of time, so that only the secret is missing in the end. */
  async ready(endSlot) {
    if (this.v?.endSlot === endSlot || this.now() < this.resting) return;
    const a = await this.account(VAR_ADDRESS); this.v = a?.owner === ENTROPY_PROGRAM ? readVar(a.data) : null; this.hash = null;
  }
  /** The random number of the round that closes in `endSlot`, or null if it can't be known yet. After any trouble it keeps quiet for a while. */
  async number(endSlot) {
    if (this.now() < this.resting) return null;
    try {
      await this.ready(endSlot);
      const { v } = this; if (!v || v.endSlot !== endSlot) return null;
      if (!none(v.value)) return numberOf(v.value);
      const [seed, hash] = await Promise.all([this.secret(), this.hash ?? this.account(HASHES, { dataSlice: { offset: 8, length: 40 * 96 } }).then(a => a && hashOf(a.data, endSlot))]);
      this.hash = hash; if (!seed || !hash) return null;
      const n = reveal(v, seed, hash); if (n === null) throw new Error('not the secret that was promised');
      this.slow = 0; return n;
    } catch { this.slow = Math.min(3600, Math.max(30, this.slow * 2)); this.resting = this.now() + this.slow; return null; }
  }
}
