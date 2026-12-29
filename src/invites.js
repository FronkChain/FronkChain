// Inviting somebody: some FRONK goes into a wallet of its own, and the code is that wallet's key. Whoever types the code
// into their FronkChain moves what's in it to a wallet of theirs. Until then whoever made it can take it back. A code
// opens that one wallet and nothing else, and to the chain all of this is just two ordinary transfers.
import crypto from 'node:crypto';
import { newKey, sha256 } from './crypto.js';
import { seal, unseal } from './vault.js';
import { formatAmount, makeOp, parseAmount, UNIT } from './chain.js';

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // without I, L, O and U, so nothing looks like something else
export const MOST = 100n * UNIT, LEAST = UNIT / 10n, OPEN = 20;
const PATIENCE = 45 * 60; // seconds to wait for the FRONK behind a code to show up, once this node has caught up
const check = secret => sha256('FronkChain invite', secret)[0];

/** 17 bytes as letters: 16 of secret and one that catches typing mistakes. */
export function writeCode(secret) {
  let n = BigInt('0x' + Buffer.concat([secret, Buffer.from([check(secret)])]).toString('hex')), s = '';
  for (let i = 0; i < 28; i++) { s = LETTERS[Number(n & 31n)] + s; n >>= 5n; }
  return s.match(/.{4}/g).join('-');
}
/** Reads a code however it was typed, also from the middle of a message. Null if it isn't one. */
export function readCode(text) {
  const clean = s => s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  text = String(text ?? '').slice(0, 4000);
  const found = /(?:[0-9a-z]{4}[-\s]){6}[0-9a-z]{4}/i.exec(text), s = clean(found ? found[0] : text);
  if (s.length !== 28) return null;
  let n = 0n; for (const c of s) { const i = LETTERS.indexOf(c); if (i < 0) return null; n = n << 5n | BigInt(i); }
  if (n >> 136n) return null;
  const b = Buffer.from(n.toString(16).padStart(34, '0'), 'hex'), secret = b.subarray(0, 16);
  return check(secret) === b[16] ? secret : null;
}
/** The one wallet a code opens. It's a different one on every chain. */
export const keyOf = (secret, chainId) => newKey(sha256('FronkChain invite wallet', chainId, secret).toString('hex'));

export class Invites {
  constructor(node) { this.node = node; this.list = node.store.read('invites.json', []); }
  save() { this.node.store.write('invites.json', this.list); }
  secret(x) { // with a password on, codes are locked up like the wallets
    if (x.secret) return Buffer.from(x.secret, 'hex');
    if (!this.node.vault) throw new Error('Enter your password first');
    return Buffer.from(unseal(this.node.vault, x).seed, 'hex');
  }
  /** Locks the codes with today's password, or none. `known` has them in the open while it changes. */
  keep(known = this.list.map(x => (x.over ? null : this.secret(x)))) {
    this.list = this.list.map((x, i) => { const { secret, sealed, salt, ...rest } = x; return known[i] ? { ...rest, ...(this.node.vault ? (({ salt, sealed }) => ({ salt, sealed }))(seal(this.node.vault, { address: x.address, seed: known[i].toString('hex') })) : { secret: known[i].toString('hex') }) } : rest; });
    this.save();
  }
  have(address) { return this.node.world.balance(address); }
  sendable(address) { const n = this.node.projected().balance(address) - this.node.world.fee; return n > 0n ? n : 0n; }

  async make({ from, amount }) {
    const { node } = this, n = parseAmount(amount);
    if (n < LEAST || n > MOST) throw new Error(`An invite holds ${formatAmount(LEAST)} to ${formatAmount(MOST)} FRONK`);
    if (this.list.filter(x => !x.over && !x.mine).length >= OPEN) throw new Error('That’s a lot of open invites. Take one back first');
    if (!node.mine(from)) throw new Error('Choose a wallet that’s kept in FronkChain');
    const secret = crypto.randomBytes(16), key = keyOf(secret, node.world.id), x = { address: key.address, from, amount: formatAmount(n), at: node.clock(), height: node.world.height, secret: secret.toString('hex') };
    this.list.push(x); this.keep(); // written down before any FRONK goes there, or a crash could lose it
    // The fee for moving on goes along, so whoever gets it gets all of the amount.
    try { await node.act({ kind: 'transfer', from, to: key.address, amount: formatAmount(n + node.world.fee) }); } catch (e) { this.list = this.list.filter(y => y.address !== key.address); this.save(); throw e; }
    return { code: writeCode(secret), address: key.address, amount: x.amount };
  }
  code(address) { const x = this.list.find(y => y.address === address && !y.mine); if (!x) throw new Error('That invite isn’t here'); return { code: writeCode(this.secret(x)), amount: x.amount }; }
  async empty(x, to) {
    const { node } = this, n = this.sendable(x.address);
    if (!n) throw new Error('There’s nothing left on that code');
    const key = keyOf(this.secret(x), node.world.id);
    await node.submit(makeOp(key, node.prepare({ kind: 'transfer', from: key.address, to, amount: formatAmount(n) }), node.world.id, node.world.fee, node.lean));
  }
  async takeBack({ address }) {
    const x = this.list.find(y => y.address === address && !y.mine && !y.over);
    if (!x) throw new Error('That invite is over');
    if (x.back) throw new Error('It’s already on its way back');
    await this.empty(x, x.from); x.back = true; this.save();
  }
  /** Somebody typed a code. What it holds may not have arrived yet, or this node may still be catching up, so keep trying. */
  async accept({ code, to }) {
    const { node } = this, secret = readCode(code);
    if (!secret) throw new Error('That isn’t a complete code. It’s seven groups of four letters and numbers');
    if (!node.mine(to)) throw new Error('Choose a wallet that’s kept in FronkChain');
    if (node.sealed) throw new Error('Enter your password first');
    const { address } = keyOf(secret, node.world.id);
    if (this.list.some(y => y.address === address && y.mine && !y.over)) throw new Error('That code is already being used here');
    this.list = this.list.filter(y => !(y.address === address && y.mine)); // it may be tried again
    this.list.push({ mine: true, address, to, at: node.clock(), secret: secret.toString('hex') }); this.keep();
    await this.look().catch(() => {});
    return this.view().got.at(-1);
  }
  forget({ address }) { const x = this.list.find(y => y.address === address && y.over); if (x) { this.list = this.list.filter(y => y !== x); this.save(); } }

  /** Now and then: move what arrived, and see which ones were used. Only once this node knows where the chain is. */
  async look() {
    const { node } = this, open = this.list.filter(x => !x.over);
    if (!open.length || node.latest === null || node.behind() > 1 || node.sealed) return;
    let changed = false; const now = node.clock(), set = (x, y) => { Object.assign(x, y); changed = true; };
    try {
      for (const x of open) {
        const has = this.have(x.address), used = (node.world.nonces.get(x.address) ?? 0) > 0, waits = node.pending.some(p => p.op.from === x.address);
        if ((has > 0n || used) && !x.seen) set(x, { seen: true, ...(x.mine && has > 0n && { amount: formatAmount(has > node.world.fee ? has - node.world.fee : 0n) }) });
        if (x.mine) {
          if (has > node.world.fee) { if (node.sol !== null && node.sol < 0.0001) { if (!x.trouble) set(x, { trouble: 'This node needs a little SOL before it can move it' }); } else if (!waits) try { await this.empty(x, x.to); set(x, { sent: true, trouble: undefined }); } catch (e) { if (x.trouble !== e.message) set(x, { trouble: e.message }); } }
          else if (x.sent) { if (!waits) set(x, { over: 'got', height: node.world.height }); }
          else if (x.seen) set(x, { over: 'gone' });
          else { if (!x.since) set(x, { since: now }); if (now - x.since > PATIENCE) set(x, { over: 'gone' }); }
        } else if (x.seen && has <= node.world.fee) {
          const op = node.world.blocks.flatMap(b => b.ops).find(o => o.kind === 'transfer' && o.from === x.address);
          set(x, { over: x.back && (!op || op.to === x.from) ? 'back' : 'used', height: node.world.height, time: now, ...(op && { by: op.to }) });
        } else if (!x.seen && now - x.at > 86_400 && !node.pending.some(p => p.op.to === x.address)) set(x, { over: 'never' }); // it never left
      }
    } finally { if (changed) { const done = this.list.filter(x => x.over).slice(0, -30); this.list = this.list.filter(x => !done.includes(x)); for (const x of this.list) if (x.over) for (const k of ['secret', 'sealed', 'salt']) delete x[k]; this.save(); } }
  }
  /** For the page. Never the codes themselves, only on request. */
  view() {
    const who = a => a && { address: a, name: this.node.nameOf(a) };
    return {
      most: formatAmount(MOST),
      sent: this.list.filter(x => !x.mine).map(x => ({ address: x.address, amount: x.amount, from: who(x.from), at: x.at, over: x.over ?? null, by: who(x.by) ?? null, back: !!x.back, coming: !x.seen && !x.over })).reverse(),
      got: this.list.filter(x => x.mine).map(x => ({ address: x.address, amount: x.amount ?? null, to: who(x.to), at: x.at, over: x.over ?? null, sent: !!x.sent, trouble: x.trouble ?? null })),
    };
  }
}
