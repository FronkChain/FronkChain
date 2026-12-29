// Posts FronkChain messages to Solana and reads them back.
import { b58decode, b58encode, signBytes } from './crypto.js';
import { Rpc } from './ore.js';

const SYSTEM = '11111111111111111111111111111111';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const COMPUTE = 'ComputeBudget111111111111111111111111111111';
const compact = n => Buffer.from(n < 128 ? [n] : [(n & 127) | 128, n >> 7]);

/** One Solana transaction: a zero-value transfer that mentions one or more addresses, plus a memo. */
export function buildPost({ payer, inbox, text, blockhash }) {
  const to = [inbox].flat(), n = to.length;
  const ix = (program, accounts, data) =>
    Buffer.concat([Buffer.from([program]), compact(accounts.length), Buffer.from(accounts), compact(data.length), data]);
  const limit = Buffer.alloc(5);
  limit[0] = 2; limit.writeUInt32LE(600_000, 1);
  const transfer = Buffer.alloc(12);
  transfer.writeUInt32LE(2, 0);
  const message = Buffer.concat([
    Buffer.from([1, 0, n + 3]), compact(n + 4), ...[payer.address, ...to, SYSTEM, MEMO, COMPUTE].map(b58decode), b58decode(blockhash), compact(3),
    ix(n + 3, [], limit), ix(n + 1, [0, 0, ...to.map((_, i) => i + 1)], transfer), ix(n + 2, [], Buffer.from(text)),
  ]);
  const sig = signBytes(payer.seed, message);
  return { signature: b58encode(sig), bytes: Buffer.concat([compact(1), sig, message]) };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Ledger extends Rpc {
  constructor({ inbox, payer, ...opts }) { super(opts); Object.assign(this, { inbox, payer }); }

  async post(text, address = this.inbox) {
    const { signature, bytes } = buildPost({ payer: this.payer, inbox: address, text, blockhash: await this.recentHash() });
    const send = () => this.call('sendTransaction', [bytes.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
    try { await send(); } catch (e) {
      if (/may not be used to pay|debit an account|insufficient|no record of a prior credit/i.test(e.message)) throw new Error('This node needs a little SOL for postage');
      throw e;
    }
    for (let i = 0; i < 40; i++) {
      await sleep(this.gap < 50 ? 100 : 800);
      const s = await this.status(signature);
      if (s?.err) throw new Error('Solana rejected the post');
      if (s && s.confirmationStatus !== 'processed') return signature;
      if (i % 10 === 9) await send().catch(() => {}); // dropped on the way? The same transaction can't land twice
    }
    throw new Error('Solana did not confirm the post in time');
  }

  /** Good for a minute or so. Posting many pieces at once doesn't need a new one for each. */
  async recentHash() {
    if (!this.hash || Date.now() - this.hash.at > 8000) { const at = Date.now(), one = this.hash = { at, value: this.call('getLatestBlockhash', [{ commitment: 'confirmed' }]).then(x => x.value.blockhash) }; one.value.catch(() => { if (this.hash === one) this.hash = null; }); }
    return this.hash.value;
  }
  /** Whether a post has arrived. Everybody who asks at about the same time shares one request. */
  status(signature) {
    if (!this.asking || this.asking.list.length >= 200) {
      const one = this.asking = { list: [] };
      // Those who come while we wait for our turn can still join in.
      const now = Date.now(), at = this.gap < 50 ? now + 5 : Math.max(now + 300, (this.askedAt ?? 0) + Math.max(this.gap, 1150));
      this.askedAt = at;
      one.answer = sleep(at - now).then(() => { if (this.asking === one) this.asking = null; return this.call('getSignatureStatuses', [one.list]); });
    }
    const one = this.asking, i = one.list.push(signature) - 1;
    return one.answer.then(x => x.value[i]);
  }

  /** Solana's own clock, at the newest block that can no longer change. */
  async time() {
    const slot = await this.call('getSlot', [{ commitment: 'finalized' }]);
    return this.call('getBlockTime', [slot]);
  }

  /** Every inbox message after `cursor`, oldest first. */
  async read(cursor, address = this.inbox, max) {
    const out = [];
    for (const s of await this.signatures(address, { until: cursor, max })) {
      // Everything depends on when Solana recorded a post, so never go on without that.
      if (typeof s.blockTime !== 'number') s.blockTime = await this.call('getBlockTime', [s.slot]);
      if (typeof s.blockTime !== 'number') throw new Error('The Solana server left out a timestamp. Trying again');
      let text = null;
      if (!s.err) {
        // Servers normally include the memo in the listing, as "[length] text".
        text = /^\[\d+\] ([A-Za-z0-9+/=]+)$/.exec(s.memo ?? '')?.[1];
      }
      out.push({ signature: s.signature, time: s.blockTime, text });
    }
    return out;
  }

  /** Every message at an address from `since` on, oldest first, and perhaps some earlier ones. */
  async back(address, since = 0) {
    const out = [];
    for (let before; ;) {
      const list = await this.call('getSignaturesForAddress', [address, { limit: 1000, commitment: 'finalized', ...(before && { before }) }]);
      for (const s of list) {
        if (typeof s.blockTime !== 'number') s.blockTime = await this.call('getBlockTime', [s.slot]);
        if (typeof s.blockTime !== 'number') throw new Error('The Solana server left out a timestamp. Trying again');
        out.push({ signature: s.signature, time: s.blockTime, text: s.err ? null : /^\[\d+\] ([A-Za-z0-9+/=]+)$/.exec(s.memo ?? '')?.[1] ?? null });
      }
      if (list.length < 1000 || list.at(-1).blockTime < since) return out.reverse();
      before = list.at(-1).signature;
    }
  }

  /** One page of an address's posts, newest first, and where the next one starts. */
  async page(address, before) {
    const list = await this.call('getSignaturesForAddress', [address, { limit: 1000, commitment: 'finalized', ...(before && { before }) }]);
    return { signatures: list.map(s => s.signature), times: list.map(s => s.blockTime ?? 0), texts: list.map(s => (s.err ? '' : /^\[\d+\] ([A-Za-z0-9+/=]+)$/.exec(s.memo ?? '')?.[1] ?? '')), next: list.length === 1000 ? list.at(-1).signature : null };
  }

  /** Any signature from about that time, to read an address backwards from there without going through all that came after. */
  async signatureAt(time) {
    let hi = await this.call('getSlot', [{ commitment: 'finalized' }]), now = await this.call('getBlockTime', [hi]), slot = hi, at = now, rate = 0.4; // seconds a slot takes
    for (let i = 0; i < 8 && Math.abs(at - time) > 90; i++) {
      const next = Math.max(1, Math.min(hi, Math.round(slot - (at - time) / rate)));
      const [found] = await this.call('getBlocksWithLimit', [next, 1, { commitment: 'finalized' }]) ?? [];
      if (found === undefined) break;
      const then = await this.call('getBlockTime', [found]);
      if (typeof then !== 'number') break;
      if (found !== slot && then !== at) rate = Math.min(5, Math.max(0.05, (at - then) / (slot - found)));
      slot = found; at = then;
    }
    const block = await this.call('getBlock', [slot, { transactionDetails: 'signatures', rewards: false, maxSupportedTransactionVersion: 0, commitment: 'finalized' }]);
    if (!block?.signatures?.length) throw new Error('The Solana server has nothing from that time');
    return block.signatures[0];
  }

  /** Every inbox message from `since` on, and perhaps some earlier ones. */
  async readBack(since) {
    for (let max = 1000; ; max *= 4) {
      const all = await this.read(undefined, this.inbox, max);
      if (all.length < max || all[0].time < since) return all;
    }
  }

  /** The latest few posts, a little before they're final. */
  async recent() {
    const list = await this.call('getSignaturesForAddress', [this.inbox, { limit: 25, commitment: 'confirmed' }]);
    return list.map(s => ({ text: s.err ? '' : /^\[\d+\] ([A-Za-z0-9+/=]+)$/.exec(s.memo ?? '')?.[1] ?? '', time: s.blockTime ?? Math.floor(Date.now() / 1000) }));
  }

  async balance() { return (await this.call('getBalance', [this.payer.address, { commitment: 'confirmed' }])).value / 1e9; }
}
