// Lets a node that only keeps the newest blocks open an old one now and then. It jumps to that moment in Solana's
// history, takes the full checkpoint before the block and the packs since, and plays them back.
//
// That shows that the block fits together, but not that it's what really happened: for that somebody has to go
// through everything that came after it, which is what the full history does. The page says so.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Chain } from './chain.js';
import { capture, Copies, lead, levelAddress, LEVELS, restore } from './checkpoint.js';
import { copyAddress, COVER, fill, gather as joined, openCover, shelvesFor, SPARSE } from './copies.js';
import { BUNDLE, Collector, headOf, historyAddress, printOf } from './history.js';
import { byStart, route } from './route.js';
import { Shelf } from './shelf.js';

const FULL = LEVELS[1], sorry = () => new Error('That block couldn’t be fetched. Turn on the full history under Settings to keep them all');

/** What it takes to get to `height`: { base, copies, packs }. `now` is a block we know and when it was; `pace` is seconds per block. */
export async function gather(ledger, id, height, now, pace, genesis) {
  const end = Math.ceil(height / BUNDLE) * BUNDLE, base = Math.floor((height - 1) / FULL) * FULL, history = historyAddress(id);
  let guess = now.time - (now.height - end) * pace, at = null;
  for (let i = 0; i < 7 && at === null; i++) {
    const p = await ledger.page(history, await ledger.signatureAt(Math.min(guess + 900, now.time)));
    const heads = p.texts.map((t, k) => { const h = headOf(t); return h && { ...h, time: p.times[k] }; }).filter(Boolean), near = heads.sort((a, b) => Math.abs(a.to - end) - Math.abs(b.to - end))[0];
    if (!near) { guess += 5 * BUNDLE * pace; continue; } // before the first of them
    if (near.to === end) at = near.time; else guess = near.time + (end - near.to) * pace;
  }
  if (at === null) throw sorry();
  const packs = [], collector = new Collector(id), start = at - (end - base) * pace; // when the block at `base` was made, about
  for (let before = await ledger.signatureAt(Math.min(at + 1200, now.time)); before;) {
    const p = await ledger.page(history, before);
    p.texts.forEach((t, k) => { const x = collector.add(t, p.times[k]); if (x && x.from >= base && x.from + x.count <= end) packs.push(x); });
    const first = p.times.at(-1) ?? 0;
    if (first < start - 6 * BUNDLE * pace || packs.length > 200) break;
    before = p.next;
  }
  const copies = [];
  if (base) {
    const found = new Copies(id);
    for (let before = await ledger.signatureAt(Math.min(start + 20 * BUNDLE / 10 * pace, now.time)), i = 0; before && i < 6; i++) {
      const p = await ledger.page(levelAddress(id, FULL), before);
      p.texts.forEach((t, k) => copies.push(...found.add(t, p.times[k]).filter(c => c.height === base)));
      if (copies.length || (p.times.at(-1) ?? 0) < start - 5 * BUNDLE * pace) break;
      before = p.next;
    }
    if (!copies.length && genesis) copies.push(...await stacked(ledger, genesis, id, base, new Set(packs.filter(p => p.from === base).map(p => p.start)), start, now, pace));
    if (!copies.length) throw sorry();
  }
  return { base, end, copies, packs };
}

/** With many people there's a whole copy every ten thousand blocks only (see copies.js), and an update for each thousand in between. */
export async function stacked(ledger, genesis, id, base, prints, time, now, pace) {
  const from = async (address, since, until) => { const out = []; for (let before = await ledger.signatureAt(Math.min(until, now.time)), i = 0; before && i < 60; i++) { const p = await ledger.page(address, before); p.texts.forEach((text, k) => out.push({ text, time: p.times[k] })); if ((p.times.at(-1) ?? 0) < since) break; before = p.next; } return out.reverse(); };
  for (let h = Math.floor(base / SPARSE) * SPARSE; h > 0 && h > base - 3 * SPARSE; h -= SPARSE) {
    const then = time - (base - h) * pace, messages = await from(levelAddress(id, SPARSE), then - 3600, then + 200 * pace), posts = shelves => openAll(genesis, id, h, messages, shelves);
    const chain = await posts(() => from(copyAddress(id, h), then - 3600, then + 6000 * pace)); if (!chain) continue;
    if (h === base) return [{ height: base, bytes: capture(chain, null, true) }];
    const updates = await from(levelAddress(id, FULL), then - 3600, time + 200 * pace);
    for (const print of prints) { const end = lead(updates, genesis, id, chain, base, print, FULL); if (end) return [{ height: base, bytes: capture(end, null, true) }]; }
  }
  return [];
}
/** The first cover for this block whose shelves are all there. */
async function openAll(genesis, id, height, messages, shelves) {
  let parts = null;
  for (const c of joined(messages, id).filter(c => c.no === COVER && c.height === height).slice(0, 10)) { try { const cover = openCover(genesis, c.bytes); parts ??= await shelves(); const all = await shelvesFor(cover, parts, id); if (all.every(Boolean)) return fill(cover, all); } catch { /* the next one */ } }
  return null;
}

/** Plays it back in a thread of its own and returns a shelf with the blocks. */
export async function rebuild(genesis, dir, { base, end, copies, packs }, known) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = new Chain(genesis).id, file = path.join(dir, 'packs'), list = [];
  let at = 0;
  for (const p of packs) { fs.writeFileSync(file, p.bytes, { flag: 'a' }); list.push({ ...p, bytes: undefined, file, at, size: p.bytes.length }); at += p.bytes.length; }
  const starts = base ? copies.flatMap(c => { try { return [{ bytes: c.bytes, print: printOf(restore(genesis, c.bytes).chain) }]; } catch { return []; } }) : [{ bytes: null, print: printOf(new Chain(genesis)) }], ways = byStart(list);
  for (const s of starts) for (const goal of new Set(list.filter(p => p.from + p.count === end).map(p => p.end))) {
    if (!route(ways, { height: base, print: s.print }, new Map([[end, goal]]))) continue;
    const state = path.join(dir, 'start'), shelf = path.join(dir, 'blocks');
    if (s.bytes) fs.writeFileSync(state, s.bytes);
    const worker = new Worker(new URL('./checker.js', import.meta.url), { workerData: { dir: shelf, genesis, job: { from: base, start: s.print, state: s.bytes && { file: state }, goals: [[end, goal]], packs: list }, lockers: known, gentle: false } });
    const done = await new Promise(ok => { worker.on('message', m => m.over && ok(m.over.done)); worker.on('error', () => ok(false)); worker.on('exit', () => ok(false)); setTimeout(() => ok(false), 600_000).unref(); });
    await worker.terminate();
    if (done) return new Shelf(shelf, id);
  }
  throw sorry();
}
