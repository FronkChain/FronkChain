// A pretend Solana for the demo and the tests. It plays made-up ORE rounds in ORE's exact
// byte format, and accepts FronkChain posts the way the real network does.
import crypto from 'node:crypto';
import http from 'node:http';
import { b58decode, b58encode, newKey, sha256, verifyBytes } from './crypto.js';
import { BOARD_ADDRESS, ORE_PROGRAM, roundAddress } from './ore.js';

const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const now = () => Date.now() / 1000;

export class DemoSolana {
  /** Rounds last `roundSecs`; round `firstRound` is already over when it starts. */
  constructor({ roundSecs = 12, firstRound = 1000, seed = crypto.randomBytes(8).toString('hex'), finality = 0.3, voidRounds = [] } = {}) {
    Object.assign(this, { roundSecs, firstRound, seed, finality, voidRounds, start: now(), cache: new Map(), byAddress: new Map(), posts: [] });
    this.miners = Array.from({ length: 40 }, (_, i) => newKey(sha256(`${seed}:miner:${i}`).toString('hex')));
  }
  get current() { return this.firstRound + 1 + Math.floor((this.oreNow - this.start) / this.roundSecs); }
  /** ORE's own time: it stands still while its rounds are frozen. */
  get oreNow() { return this.ice?.at ?? now(); }
  /** ORE stops, for a test: 'over' (a round has ended and nobody draws a winner), 'idle' (no miner for the next one), 'solana' (the whole network stands still) or 'silent' (the server doesn't answer). */
  freeze(how) {
    // In the break at the end of a round, or right at its beginning
    const t = now(), into = ((t - this.start) % this.roundSecs + this.roundSecs) % this.roundSecs; this.ice = { how, at: t - into + this.roundSecs * (how === 'idle' ? 0.02 : 0.8), slot: Math.floor(t * 10) };
  }
  /** And goes on, with the same round. */
  thaw() { const at = this.current, lost = now() - this.ice.at; this.ice = null; this.start += lost; for (const [id, r] of this.cache) if (id >= at) { this.cache.delete(id); this.byAddress.delete(roundAddress(id)); } }

  round(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    let c = 0;
    const rand = n => sha256(`${this.seed}:${id}:${c++}`).readUInt32LE(0) % n;
    const isVoid = this.voidRounds.includes(id);
    const rng = isVoid ? 0n : sha256(`${this.seed}:rng:${id}`).readBigUInt64LE(0);
    const win = Number(rng % 25n), sol = Array(25).fill(0n);
    const time = Math.floor(this.start + (id - this.firstRound) * this.roundSecs);
    const txs = [], deployed = [];
    let players = 0;
    for (const { address } of this.miners) {
      if (rand(3) === 0) continue;
      const amount = BigInt(1 + rand(200)) * 100_000n;
      let mask = 0n;
      const mine = Array(25).fill(0n);
      for (let s = 0; s < 25; s++) if (rand(4) === 0) { mask |= 1n << BigInt(s); sol[s] += amount; mine[s] = amount; }
      if (!mask) continue;
      players++;
      deployed.push([address, mine]);
      txs.push(this.tx([u64(2), b58decode(address), u64(amount), u64(mask), u64(id), b58decode(address), u64(2n ** 64n - 1n), u64(1), u64(0)], time - 1 - rand(5)));
    }
    txs.push({ sig: 'failed' + id, err: {}, time });
    const total = isVoid ? 0n : sol.reduce((a, b) => a + b);
    txs.push(this.tx([u64(0), u64(id), u64(0), u64(Math.floor((time - 0.25 * this.roundSecs) * 10)), u64(isVoid ? 2n ** 64n - 1n : win), Buffer.alloc(32), u64(players), u64(0), u64(total),
      u64(0), u64(0), u64(isVoid ? 0 : 120_000_000_000n), u64(time), u64(rng), u64(isVoid ? 0 : sol[win])], time));
    txs.push({ sig: 'payout' + id, err: null, time: time + 1,
      tx: { transaction: { message: { accountKeys: [] } }, meta: { innerInstructions: [] } } }); // a payout, to be ignored
    const r = { id, txs, deployed, ending: txs.at(-2) };
    this.cache.set(id, r);
    this.byAddress.set(roundAddress(id), r);
    return r;
  }

  /** As on Solana, the transaction that ends a round is the first to mention the next one. */
  listed(r) {
    const before = this.cache.get(r.id - 1)?.ending;
    return (before ? [before, ...r.txs] : r.txs).filter(t => t.time <= this.oreNow);
  }

  tx(parts, time) {
    const data = Buffer.concat([Buffer.from([8]), ...parts]);
    return {
      time, err: null, sig: b58encode(sha256(data)),
      tx: {
        blockTime: time, slot: time * 10, transaction: { message: { accountKeys: [BOARD_ADDRESS] } },
        meta: { err: null, loadedAddresses: { writable: [], readonly: [ORE_PROGRAM] },
          innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, accounts: [0], data: b58encode(data) }] }] },
      },
    };
  }

  /** The larger kind of transaction: the signature comes last, and the limits are at the front. */
  acceptBig(raw) {
    if (raw.length > 4096) throw new Error('transaction too large'); const msg = raw.subarray(0, -64), sig = raw.subarray(-64), n = raw[41];
    if (raw[1] !== 1 || raw[2] !== 0 || raw[3] !== n - 1 || raw.readUInt32LE(4) !== 0b1100 || raw[40] !== 2 || n < 4) throw new Error('bad layout');
    const keys = Array.from({ length: n }, (_, i) => b58encode(raw.subarray(42 + i * 32, 74 + i * 32))); if (!verifyBytes(keys[0], msg, sig)) throw new Error('bad signature');
    let at = 42 + n * 32; const units = raw.readUInt32LE(at); at += 8; const heads = [0, 1].map(i => ({ program: raw[at + i * 4], accounts: raw[at + i * 4 + 1], size: raw.readUInt16LE(at + i * 4 + 2) })); at += 8; let memo;
    for (const h of heads) { at += h.accounts; if (keys[h.program].startsWith('Memo')) memo = msg.subarray(at, at + h.size).toString(); at += h.size; }
    if (at !== msg.length) throw new Error('trailing bytes'); if (units > 1_400_000 || units < 2500 + memo.length * 351) throw new Error('Computational budget exceeded');
    return this.keepPost(b58encode(sig), keys.slice(1, -2), memo);
  }

  /** Check a FronkChain post as strictly as Solana would: size, signature and layout. */
  accept(b64) {
    const raw = Buffer.from(b64, 'base64'); if (raw[0] === 0x81) return this.acceptBig(raw);
    if (raw.length > 1232) throw new Error('transaction too large');
    const sig = raw.subarray(1, 65), msg = raw.subarray(65);
    if (raw[0] !== 1 || msg[3] < 5 || msg[2] !== msg[3] - 1) throw new Error('bad layout');
    const keys = Array.from({ length: msg[3] }, (_, i) => b58encode(msg.subarray(4 + i * 32, 36 + i * 32)));
    if (!verifyBytes(keys[0], msg, sig)) throw new Error('bad signature');
    let at = 4 + keys.length * 32 + 32 + 1, memo;
    const len = () => { const a = msg[at++]; return a < 128 ? a : (a & 127) | (msg[at++] << 7); };
    for (let i = 0; i < 3; i++) {
      const program = msg[at++], accounts = len();
      at += accounts;
      const n = len();
      if (keys[program].startsWith('Memo')) memo = msg.subarray(at, at + n).toString();
      at += n;
    }
    if (at !== msg.length) throw new Error('trailing bytes');
    return this.keepPost(b58encode(sig), keys.slice(1, -3), memo);
  }
  keepPost(signature, inboxes, memo) {
    if (!this.posts.some(p => p.signature === signature)) {
      this.posts.push({ signature, inboxes, memo: `[${memo.length}] ${memo}`, at: now(), blockTime: Math.floor(now()), err: null });
    }
    return signature;
  }

  answer(method, [arg, opts = {}] = []) {
    const final = now() - this.finality; if (this.ice?.how === 'silent' && !['sendTransaction'].includes(method) && !(method === 'getSignaturesForAddress' && !this.byAddress.has(arg))) throw new Error('Node is behind'); const slot = this.ice?.how === 'solana' ? this.ice.slot : Math.floor(now() * 10);
    switch (method) {
      case 'getAccountInfo': {
        if (arg === 'SysvarC1ock11111111111111111111111111111111') { const b = Buffer.alloc(40); b.writeBigUInt64LE(BigInt(Math.floor(final * 10)), 0); b.writeBigInt64LE(BigInt(Math.floor(Math.floor(final * 10) / 10)), 32); return { context: { slot: Math.floor(final * 10) }, value: { owner: 'Sysvar1111111111111111111111111111111111111', data: [b.toString('base64'), 'base64'] } }; }
        const over = arg !== BOARD_ADDRESS && this.byAddress.get(arg);
        if (over) {
          if (over.id >= this.current) return { context: { slot }, value: null };
          const b = Buffer.alloc(952), isVoid = this.voidRounds.includes(over.id);
          b.writeBigUInt64LE(109n, 0); b.writeBigUInt64LE(BigInt(over.id), 8); b.writeBigUInt64LE(10n ** 9n, 648);
          if (!isVoid) b.writeBigUInt64LE(sha256(`${this.seed}:rng:${over.id}`).readBigUInt64LE(0), 616);
          return { context: { slot }, value: { owner: ORE_PROGRAM, data: [b.toString('base64'), 'base64'] } };
        }
        // Mining closes with a quarter of the round to go, like ORE's break between rounds.
        const end = Math.floor((this.start + (this.current - this.firstRound - 0.25) * this.roundSecs) * 10);
        return {
          context: { slot },
          value: { owner: ORE_PROGRAM, data: [Buffer.concat([u64(105), u64(this.current), u64(0), u64(this.ice?.how === 'idle' ? 2n ** 64n - 1n : end), u64(0)]).toString('base64'), 'base64'] },
        };
      }
      case 'getProgramAccounts': {
        if (this.noSnapshots) throw new Error('not supported by this server');
        const id = Number(b58decode(opts.filters[1].memcmp.bytes).readBigUInt64LE(0));
        const value = this.round(id).deployed.map(([address, sol]) => ({
          account: { data: [Buffer.concat([u64(103), b58decode(address), Buffer.alloc(24), ...sol.map(u64), Buffer.alloc(400), u64(id)]).toString('base64')] },
        }));
        return { context: { slot }, value: this.badSnapshots ? value.slice(1) : value };
      }
      case 'getSignaturesForAddress': {
        for (let i = this.firstRound; i <= this.current; i++) this.round(i);
        const rows = this.byAddress.has(arg) ? this.listed(this.byAddress.get(arg)).map(t => ({ signature: t.sig, err: t.err, blockTime: t.time }))
          : this.posts.filter(p => p.inboxes.includes(arg) && p.at <= (opts.commitment === 'confirmed' ? now() : final));
        const newest = [...rows].reverse();
        const from = opts.before ? newest.findIndex(x => x.signature === opts.before) + 1 : 0;
        const to = opts.until ? newest.findIndex(x => x.signature === opts.until) : -1;
        return newest.slice(from, to < 0 ? undefined : to).slice(0, opts.limit);
      }
      case 'getTransaction':
        for (const r of this.cache.values()) for (const t of r.txs) if (t.sig === arg) return t.tx;
        return null;
      case 'getLatestBlockhash': return { value: { blockhash: b58encode(sha256(String(Math.random()))) } };
      case 'sendTransaction': return this.accept(arg);
      case 'getSignatureStatuses': return { value: arg.map(s => (this.posts.some(p => p.signature === s) ? { err: null, confirmationStatus: 'confirmed' } : null)) };
      case 'getSlot': return Math.floor(final * 10);
      case 'getBlockTime': return Math.floor(arg / 10);
      case 'getBalance': return { value: 1e9 };
      default: return null;
    }
  }

  listen() {
    this.server = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      const { method, params } = JSON.parse(body);
      let out;
      try { out = { result: this.answer(method, params) ?? null }; } catch (e) { out = { error: { message: e.message } }; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...out }));
    });
    return new Promise(ok => this.server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${this.server.address().port}`)));
  }
}
