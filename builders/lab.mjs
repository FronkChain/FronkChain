// A pretend FronkChain in memory, with the real rules, for testing apps. Nothing here is real, and a block takes no time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chain from '../src/chain.js';
import * as apps from '../src/apps.js';
import { newKey } from '../src/crypto.js';

const here = path.dirname(fileURLToPath(import.meta.url)), UNIT = Number(chain.UNIT);
const bytes = d => (typeof d === 'string' ? Buffer.from(d) : Buffer.from(d ?? []));
export class Lab {
  /** `people`: how many, each with 500 FRONK. */
  constructor({ people = 5 } = {}) {
    const [maker, ...others] = Array.from({ length: people + 1 }, newKey);
    this.maker = maker; this.people = others; this.time = 1_800_000_000; this.waiting = [];
    this.chain = new chain.Chain({ ...chain.makeGenesis({ founder: maker.address, startRound: 100, oreNetwork: 'lab', postNetwork: 'lab' }), games: false, appsFrom: 1 });
    this.block(); // (so that what everybody starts with is theirs right away)
    for (const p of others) { this.chain.balances.set(p.address, 500n * chain.UNIT); this.chain.supply += 500n * chain.UNIT; }
  }
  #sign(who, op) { const nonce = (this.chain.nonces.get(who.address) ?? 0) + this.waiting.filter(o => o.from === who.address).length; const o = chain.makeOp(who, { amount: 0n, ...op, nonce }, this.chain.id, chain.FEE, true); this.waiting.push(o); return o; }
  /** Put an app on the chain, and get its number. `file` is a name from the out folder, or a path. */
  publish(who, file, { app = 0, updatable = false } = {}) {
    const at = fs.existsSync(file) ? file : path.join(here, 'out', `${file}.wasm`);
    if (!fs.existsSync(at)) throw new Error(`There is no ${at}. Build it first: node build.mjs ${file}`);
    for (const p of apps.piecesOf(fs.readFileSync(at), { app, open: updatable })) this.#sign(who, p);
    const e = this.block().events.find(x => x.type === 'new app' || x.type === 'app update'); if (!e) throw new Error('It didn’t get on the chain'); return e.app;
  }
  /** Use an app in the next block. `pay` in FRONK, `data` as text or bytes, `steps` in thousands. */
  call(who, app, { data = '', pay = 0, steps = 1000 } = {}) { if (bytes(data).length > apps.FITS) throw new Error(`At most ${apps.FITS} bytes can go along with one call`); return this.#sign(who, { kind: 'call', app, steps, most: 100_000, data: bytes(data).toString('hex'), amount: BigInt(Math.round(pay * UNIT)) }); }
  /** Make the next block. `random` decides ORE's number, if you want the same one every time. Returns the block; what apps did is in `events`. */
  block({ random = BigInt(`0x${Buffer.from(newKey().address).subarray(0, 8).toString('hex')}`) } = {}) {
    this.time += 78; const ops = this.waiting; this.waiting = []; const c = this.chain, slot = (c.height + 1) * 360, id = String(c.nextRound);
    const round = { id, time: this.time, rng: String(random), winningSquare: Number(BigInt(random) % 25n), slot, shut: slot - 60, lode: '0', minted: '0', sol: Array(25).fill('0'), miners: [] };
    const posts = [...ops.map(op => ({ type: 'mail', op, time: this.time - 20 })), ...chain.makeSwiftBlocks(this.maker, id, ops, new Set(ops.map(chain.opId)), c.id, true).map(p => ({ ...p, time: this.time + 9 }))].map(p => ({ ...chain.decodePost(chain.encodePost(p)), time: p.time }));
    return c.step(round, posts);
  }
  blocks(n) { let b; while (n-- > 0) b = this.block(); return b; }
  /** What an app shows. */
  view(app, data = '', from = null) { return apps.view(this.chain, app, bytes(data), from?.address ?? null); }
  /** Why the calls in a block failed, if any did. */
  static failed(block) { return block.events.filter(e => e.type === 'app failed').map(e => e.why); }
  balance(who) { return Number(this.chain.balance(who.address)) / UNIT; }
  app(no) { const a = apps.readApp(this.chain, no); return { ...a, balance: Number(this.chain.balance(a.address)) / UNIT }; }
}
