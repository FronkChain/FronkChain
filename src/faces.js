// Profile pictures: somebody's Hard Hat from ORE Party, or their hog from the Hogshaft collection. The games only remember which number a person picked. Whether they really
// hold it, every node looks up on Solana by itself, again and again, so a picture is gone for everybody soon after its hat or hog is sold.
// It's only about looks: nothing on the chain depends on it.
import fs from 'node:fs';
import { b58decode, b58encode, isWeak, onCurve } from './crypto.js';
import { PARTY_PROGRAM } from './shares.js';

export const HATS_PARTY = 'Bs1vKu1BVB7YQdCU1k2VQRVkjGr2W4zbvmqYbG9qXMce';
const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', SYSTEM = '11111111111111111111111111111111';
export const LOOK = 5 * 60_000, ALL = 60_000, STALE = 24 * 3_600_000; // how often to look, how long the list of all hats is good for, and how long a picture stays when nobody answers
const at = (b, i) => b58encode(b.subarray(i, i + 32)), bytes = x => Buffer.from(x?.data?.[0] ?? '', 'base64');
/** One hat's record in ORE Party's program: who has it, and its number. An NFT that only says it's a Hard Hat has no such record. */
const hatOf = b => (b.length >= 68 && at(b, 0) === HATS_PARTY ? { no: b.readUInt32LE(64), of: at(b, 32) } : null);

/** Hogs have their number plus this in the games, where a Hard Hat has just its own. */
export const HOGS = 900_000, hogOf = no => (no > HOGS && no <= HOGS + 99_999 ? no - HOGS : 0), faceName = no => (hogOf(no) ? `Hogshaft #${hogOf(no)}` : `Hard Hat #${no}`);
/** Each hog's address on Solana, by its number. Those never change, so they came along, 32 bytes each, and nobody can pass off anything else as one. */
export const hogList = (file = new URL('./hogs.bin', import.meta.url)) => { let b; try { b = fs.readFileSync(file); } catch { return new Map(); } const out = new Map(); for (let i = 0; i + 32 <= b.length; i += 32) { const a = b.subarray(i, i + 32); if (a.some(Boolean)) out.set(HOGS + i / 32 + 1, b58encode(a)); } return out; };

export class Faces {
  /** `call` asks Solana. */
  constructor({ call, now = () => Date.now(), hogs = hogList() }) { Object.assign(this, { call, now, hogs, herd: null, records: new Map(), held: new Map(), all_: null }); } // records: number -> its account; held: number -> { owner, at }
  async accounts(list) {
    const out = [];
    for (let i = 0; i < list.length; i += 100) { const part = list.slice(i, i + 100), r = await this.call('getMultipleAccounts', [part, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 68 } }]); if (r?.value?.length !== part.length) throw new Error('The Solana server gave no answer about these pictures'); out.push(...r.value); }
    return out;
  }
  /** Follows each one, through the NFT it became or another share, to the wallet at the end. Null where there is none. */
  async ends(list) {
    const next = new Map(), done = new Map(), last = a => { for (let i = 0; i < 8; i++) { if (done.has(a)) return done.get(a); if (!next.has(a)) return a; a = next.get(a); } return null; };
    for (let deep = 0; deep < 6; deep++) {
      const ask = [...new Set(list.map(last))].filter(a => a && !done.has(a) && !next.has(a)); if (!ask.length) break;
      (await this.accounts(ask)).forEach((x, i) => {
        const a = ask[i], b = bytes(x);
        if (!x || x.owner === SYSTEM) done.set(a, onCurve(b58decode(a)) && !isWeak(a) ? a : null);
        else if (x.owner === CORE_PROGRAM && b[0] === 1 && b.length >= 33) next.set(a, at(b, 1));
        else if (x.owner === PARTY_PROGRAM && b.length >= 64) next.set(a, at(b, 32));
        else done.set(a, null);
      });
    }
    return new Map(list.map(a => { let x = a; for (let i = 0; i < 8 && !done.has(x) && next.has(x); i++) x = next.get(x); return [a, done.get(x) ?? null]; }));
  }
  /** Every hat there is, with whoever has it, as [number, wallet]. */
  async everyone() {
    if (this.all_ && this.now() - this.all_.at < ALL) return this.all_.got;
    const entry = { at: this.now() }; entry.got = (async () => {
      const list = (await this.call('getProgramAccounts', [PARTY_PROGRAM, { encoding: 'base64', commitment: 'confirmed', filters: [{ dataSize: 96 }, { memcmp: { offset: 0, bytes: HATS_PARTY } }], dataSlice: { offset: 0, length: 68 } }]) ?? []).map(x => ({ key: x.pubkey, ...hatOf(bytes(x.account)) })).filter(x => x.of);
      this.records = new Map(list.map(x => [x.no, x.key])); const ends = await this.ends(list.map(x => x.of)), now = this.now();
      const out = list.map(x => [x.no, ends.get(x.of)]).sort((a, b) => a[0] - b[0]); for (const [no, owner] of out) this.held.set(no, { owner, at: now }); return out;
    })();
    this.all_ = entry; try { return await entry.got; } catch (e) { if (this.all_ === entry) this.all_ = null; throw e; }
  }
  /** Looks up again who has these. Two small questions, however many there are (up to a hundred). */
  async look(numbers) {
    numbers = [...new Set(numbers)]; const hogs = numbers.filter(hogOf); numbers = numbers.filter(n => !hogOf(n));
    if (hogs.length) { const real = hogs.filter(n => this.hogs.has(n)), ends = await this.ends(real.map(n => this.hogs.get(n))), at = this.now(); for (const n of hogs) this.held.set(n, { owner: ends.get(this.hogs.get(n)) ?? null, at }); }
    if (!numbers.length) return;
    if (numbers.some(n => !this.records.has(n) && !(this.now() - (this.held.get(n)?.at ?? 0) < 3_600_000))) { await this.everyone(); for (const n of numbers) if (!this.records.has(n)) this.held.set(n, { owner: null, at: this.now() }); return; } // new to us
    const known = numbers.filter(n => this.records.has(n)), got = await this.accounts(known.map(n => this.records.get(n))), now = this.now();
    const hats = known.map((n, i) => { const h = got[i]?.owner === PARTY_PROGRAM ? hatOf(bytes(got[i])) : null; return [n, h?.no === n ? h.of : null]; }), ends = await this.ends(hats.map(x => x[1]).filter(Boolean));
    for (const [n, of] of hats) this.held.set(n, { owner: of && ends.get(of), at: now });
  }
  /** The hogs these wallets have. That takes a look at all of them, a hundred at a time, so what came out is good for a few minutes. */
  async hogsOf(wallets) {
    if (!this.hogs.size) return []; if (!this.herd || this.now() - this.herd.at > LOOK) {
      const entry = { at: this.now() }, all = [...this.hogs]; entry.got = this.accounts(all.map(x => x[1])).then(l => l.map((x, i) => { const b = bytes(x); return [all[i][0], x?.owner === CORE_PROGRAM && b[0] === 1 && b.length >= 33 ? at(b, 1) : null]; }));
      this.herd = entry; entry.got.catch(() => { if (this.herd === entry) this.herd = null; });
    }
    const mine = (await this.herd.got).filter(x => wallets.includes(x[1])).map(x => x[0]); if (mine.length) await this.look(mine.slice(0, 200)); return mine;
  }
  /** Whether one of these wallets has that hat: true, false, or null when nobody could tell lately. */
  has(no, wallets) { const h = this.held.get(no); return !h || this.now() - h.at > STALE ? null : !!h.owner && wallets.includes(h.owner); }
}
