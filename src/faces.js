// Profile pictures: somebody's Hard Hat from ORE Party. The games only remember which number a person picked. Whether they really
// hold it, every node looks up on Solana by itself, again and again, so a picture is gone for everybody soon after its hat is sold.
// It's only about looks: nothing on the chain depends on it.
import { b58decode, b58encode, isWeak, onCurve } from './crypto.js';
import { PARTY_PROGRAM } from './shares.js';

export const HATS_PARTY = 'Bs1vKu1BVB7YQdCU1k2VQRVkjGr2W4zbvmqYbG9qXMce';
const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d', SYSTEM = '11111111111111111111111111111111';
export const LOOK = 5 * 60_000, ALL = 60_000, STALE = 24 * 3_600_000; // how often to look, how long the list of all hats is good for, and how long a picture stays when nobody answers
const at = (b, i) => b58encode(b.subarray(i, i + 32)), bytes = x => Buffer.from(x?.data?.[0] ?? '', 'base64');
/** One hat's record in ORE Party's program: who has it, and its number. An NFT that only says it's a Hard Hat has no such record. */
const hatOf = b => (b.length >= 68 && at(b, 0) === HATS_PARTY ? { no: b.readUInt32LE(64), of: at(b, 32) } : null);

export class Faces {
  /** `call` asks Solana. */
  constructor({ call, now = () => Date.now() }) { Object.assign(this, { call, now, records: new Map(), held: new Map(), all_: null }); } // records: number -> its account; held: number -> { owner, at }
  async accounts(list) {
    const out = [];
    for (let i = 0; i < list.length; i += 100) { const part = list.slice(i, i + 100), r = await this.call('getMultipleAccounts', [part, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 68 } }]); if (r?.value?.length !== part.length) throw new Error('The Solana server gave no answer about Hard Hats'); out.push(...r.value); }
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
    numbers = [...new Set(numbers)]; if (!numbers.length) return;
    if (numbers.some(n => !this.records.has(n) && !(this.now() - (this.held.get(n)?.at ?? 0) < 3_600_000))) { await this.everyone(); for (const n of numbers) if (!this.records.has(n)) this.held.set(n, { owner: null, at: this.now() }); return; } // new to us
    const known = numbers.filter(n => this.records.has(n)), got = await this.accounts(known.map(n => this.records.get(n))), now = this.now();
    const hats = known.map((n, i) => { const h = got[i]?.owner === PARTY_PROGRAM ? hatOf(bytes(got[i])) : null; return [n, h?.no === n ? h.of : null]; }), ends = await this.ends(hats.map(x => x[1]).filter(Boolean));
    for (const [n, of] of hats) this.held.set(n, { owner: of && ends.get(of), at: now });
  }
  /** Whether one of these wallets has that hat: true, false, or null when nobody could tell lately. */
  has(no, wallets) { const h = this.held.get(no); return !h || this.now() - h.at > STALE ? null : !!h.owner && wallets.includes(h.owner); }
}
