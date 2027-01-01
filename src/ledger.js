// Posts FronkChain messages to Solana and reads them back.
import { b58decode, b58encode, signBytes } from './crypto.js';
import { Rpc } from './ore.js';

const SYSTEM = '11111111111111111111111111111111';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const COMPUTE = 'ComputeBudget111111111111111111111111111111';
const compact = n => Buffer.from(n < 128 ? [n] : [(n & 127) | 128, n >> 7]);

/** Computing that a post may take. Solana's memo program needs about 350 units for each letter. */
const effort = text => Math.min(1_400_000, 40_000 + 360 * text.length);
/**
 * The same post in Solana's larger kind of transaction, up to 4,096 bytes for the same fee. The limits are at the front,
 * then what each instruction uses and its data, and the signature comes last.
 */
function bigPost({ payer, to, text, blockhash }) {
  const n = to.length, u32 = x => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; }, memo = Buffer.from(text), transfer = Buffer.alloc(12); transfer.writeUInt32LE(2, 0);
  const head = (program, accounts, size) => Buffer.from([program, accounts, size & 255, size >> 8]);
  const message = Buffer.concat([
    Buffer.from([0x81, 1, 0, n + 2]), u32(0b1100), b58decode(blockhash), Buffer.from([2, n + 3]), ...[payer.address, ...to, SYSTEM, MEMO].map(b58decode),
    u32(effort(text)), u32(1_000_000), head(n + 1, n + 2, 12), head(n + 2, 0, memo.length), Buffer.from([0, 0, ...to.map((_, i) => i + 1)]), transfer, memo,
  ]);
  const sig = signBytes(payer.seed, message), bytes = Buffer.concat([message, sig]);
  if (bytes.length > 4096) throw new Error('That is too long for one post');
  return { signature: b58encode(sig), bytes };
}

/** One Solana transaction: a zero-value transfer that mentions one or more addresses, plus a memo. */
export function buildPost({ payer, inbox, text, blockhash }) {
  const to = [inbox].flat(), n = to.length;
  if (4 + (n + 4) * 32 + text.length + 130 > 1232) return bigPost({ payer, to, text, blockhash });
  const ix = (program, accounts, data) =>
    Buffer.concat([Buffer.from([program]), compact(accounts.length), Buffer.from(accounts), compact(data.length), data]);
  const limit = Buffer.alloc(5);
  limit[0] = 2; limit.writeUInt32LE(effort(text), 1);
  const transfer = Buffer.alloc(12);
  transfer.writeUInt32LE(2, 0);
  const message = Buffer.concat([
    Buffer.from([1, 0, n + 3]), compact(n + 4), ...[payer.address, ...to, SYSTEM, MEMO, COMPUTE].map(b58decode), b58decode(blockhash), compact(3),
    ix(n + 3, [], limit), ix(n + 1, [0, 0, ...to.map((_, i) => i + 1)], transfer), ix(n + 2, [], Buffer.from(text)),
  ]);
  const sig = signBytes(payer.seed, message);
  return { signature: b58encode(sig), bytes: Buffer.concat([compact(1), sig, message]) };
}

const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const STAMPS = 2; // times a post is tried, about a minute in all
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Ledger extends Rpc {
  constructor({ inbox, payer, ...opts }) { super(opts); Object.assign(this, { inbox, payer }); }

  /**
   * A post is stamped with a recent block of Solana's and can only land for half a minute after that one. If it hasn't by then,
   * it gets a new stamp and goes again: never before Solana itself says that the old one is over, so it can't land twice.
   */
  async post(text, address = this.inbox) {
    for (let stamps = 1; ; stamps++) {
      const stamp = await this.recentHash(), { signature, bytes } = buildPost({ payer: this.payer, inbox: address, text, blockhash: stamp.blockhash });
      const send = () => this.call('sendTransaction', [bytes.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      try { await send(); } catch (e) {
        if (/may not be used to pay|debit an account|insufficient|no record of a prior credit/i.test(e.message)) throw new Error('This node needs a little SOL for postage');
        if (/blockhash not found/i.test(e.message) && stamps < STAMPS) { if (this.hash?.at === stamp.at) this.hash = null; await sleep(this.gap < 50 ? 100 : 800); continue; }
        throw e;
      }
      for (let i = 0; ; i++) {
        await sleep(this.gap < 50 ? 100 : 800);
        const over = await this.over(stamp), s = await this.status(signature); // in this order: once it's over, this is the last word
        if (s?.err) throw new Error('Solana rejected the post');
        if (s && s.confirmationStatus !== 'processed') { this.posted = (this.posted ?? 0) + 1; return signature; }
        if (over) break;
        if (i % 10 === 9) await send().catch(() => {}); // dropped on the way? The same transaction can't land twice
      }
      if (stamps >= STAMPS) throw new Error('Solana did not confirm the post in time');
    }
  }

  /** The newest block to stamp posts with: { blockhash, last, at }. Posting many pieces at once doesn't need a new one for each. */
  async recentHash() {
    if (!this.hash || Date.now() - this.hash.at > 8000) { const at = Date.now(), one = this.hash = { at, value: this.call('getLatestBlockhash', [{ commitment: 'confirmed' }]).then(x => ({ blockhash: x.value.blockhash, last: x.value.lastValidBlockHeight, at })) }; one.value.catch(() => { if (this.hash === one) this.hash = null; }); }
    return this.hash.value;
  }
  /** Whether posts with that stamp can't land any more. No need to ask in the first twenty seconds, and not everybody has to. */
  async over(stamp) {
    const now = Date.now(); if (now - stamp.at < 20_000) return false;
    if (typeof stamp.last !== 'number') return now - stamp.at > 90_000; // a server that doesn't say
    if ((this.tall ?? 0) > stamp.last) return true;
    if (now - (this.measured ?? 0) > 3000) { this.measured = now; this.tall = Math.max(this.tall ?? 0, await this.call('getBlockHeight', [{ commitment: 'finalized' }])); }
    return this.tall > stamp.last;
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
    // Solana keeps its clock in an account, so one question is enough instead of two. It says the same as the block does.
    if (!this.noClock) {
      const r = await this.call('getAccountInfo', [CLOCK, { encoding: 'base64', commitment: 'finalized' }]), b = Buffer.from(r?.value?.data?.[0] ?? '', 'base64');
      if (b.length === 40) return Number(b.readBigInt64LE(32));
      this.noClock = true; // a server that doesn't know it
    }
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
    const block = await this.call('getBlock', [slot, { transactionDetails: 'signatures', rewards: false, maxSupportedTransactionVersion: 1, commitment: 'finalized' }]);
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
  async recent(address = this.inbox) {
    const list = await this.call('getSignaturesForAddress', [address, { limit: 25, commitment: 'confirmed' }]);
    return list.map(s => ({ text: s.err ? '' : /^\[\d+\] ([A-Za-z0-9+/=]+)$/.exec(s.memo ?? '')?.[1] ?? '', time: s.blockTime ?? Math.floor(Date.now() / 1000) }));
  }

  async balance() { return (await this.call('getBalance', [this.payer.address, { commitment: 'confirmed' }])).value / 1e9; }
}
