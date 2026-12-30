// Collects the whole history in threads of its own, so that the page and the making of blocks never
// wait for it. node.js tells it what's new and fetches what it asks for; it never touches the network
// or a wallet itself.
//
// The history is kept in stretches, each on a shelf of its own. One grows with the node's own blocks,
// whose signatures are checked again here. What came before it is filled in from the newest to the
// oldest, with packs that others posted to Solana, or from a file somebody handed on. Such a stretch
// can start at any full checkpoint, so several can be worked on at once (see checker.js).
//
// Nobody has to be trusted for that. A stretch counts once it ends exactly where one that counts begins:
// each block's fingerprint covers the whole ledger and the block before it, so then all of it was right,
// and so was the checkpoint it started from.
import { shownBlock } from './suite.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { Chain, MILESTONE } from './chain.js';
import { capture, Copies, LEVELS, restore } from './checkpoint.js';
import { BUNDLE, Collector, opening, pack, printOf, unpack } from './history.js';
import { DAY, MIDNIGHT } from './fishing.js';
import { Shelf } from './shelf.js';
import { byStart, route } from './route.js';

const { dir, genesis, archive, gift } = workerData, id = new Chain(genesis).id;
const pause = ms => new Promise(r => setTimeout(r, ms)), breathe = () => new Promise(r => setImmediate(r));
const say = (what, more) => parentPort.postMessage({ what, ...more });
const live = p => (p.op ? { ...p, op: { ...p.op, amount: BigInt(p.op.amount) } } : p.ops ? { ...p, ops: p.ops.map(o => ({ ...o, amount: BigInt(o.amount) })) } : p);
const cores = workerData.cores ?? os.availableParallelism(), gentle = cores <= 2; // on a small device, rest as long as we work
const HANDS = Math.max(1, Math.min(cores - 2, 6));        // stretches checked at the same time
export const MAGIC = Buffer.from('FRONKCHAIN HISTORY 1\n');

const full = path.join(dir, 'full'), listFile = path.join(full, 'stretches.json');
let list = { id, version: 2, own: null, stretches: [] };  // { name, from, start, end, print, ok, own }
const shelves = new Map();                                // name -> its shelf, once it's finished or our own
let shelf = null, chain = null, held = [], from, prints;  // the stretch that grows, its ledger, and the blocks since its last pack
const feed = new Map();                                   // height -> a block of our node
let lockers = new Set([genesis.founder]), top = 0, stopping = false, wake = () => {};

// ------------------------------------------------ the list of stretches
function saveList() {
  const text = JSON.stringify(list), fd = fs.openSync(listFile + '.new', 'w', 0o600);
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(listFile + '.new', listFile);
  holes.at = 0;
}
function openList() {
  let was = null;
  try { was = JSON.parse(fs.readFileSync(listFile, 'utf8')); } catch { /* nothing here yet */ }
  if (was?.id !== id || was.version !== 2) { fs.rmSync(full, { recursive: true, force: true }); fs.mkdirSync(full, { recursive: true, mode: 0o700 }); saveList(); return; }
  list = was;
  for (const s of [...list.stretches]) {
    try { shelves.set(s.name, new Shelf(path.join(full, s.name), id)); if (s.name !== list.own && shelves.get(s.name).about.height !== s.end) throw new Error('It’s incomplete'); }
    catch { drop(s); } // it's fetched again
  }
}
function drop(s) {
  list.stretches = list.stretches.filter(x => x !== s); shelves.delete(s.name); if (list.own === s.name) list.own = null;
  saveList(); fs.rmSync(path.join(full, s.name), { recursive: true, force: true });
}
const endOf = s => (s.name === list.own ? shelf?.about.height ?? s.end : s.end);
const counted = () => list.stretches.filter(s => s.ok && endOf(s) > s.from).sort((a, b) => a.from - b.from);
/** The fingerprint after a block, as far as we're certain. */
const sure = height => { for (const s of list.stretches) if (s.ok) { if (s.from === height) return s.start; if (height > s.from && height <= endOf(s)) return shelves.get(s.name).print(height); } return null; };
/** Stretches that end where one that counts begins, count too. One that ends elsewhere is wrong. */
function link() {
  for (let again = true; again;) {
    again = false;
    for (const s of list.stretches) {
      if (s.ok) continue;
      const print = sure(s.end);
      if (print === null) continue;
      if (print === s.print) { s.ok = true; again = true; } else { drop(s); again = true; break; }
    }
  }
  for (const s of list.stretches) if (s.ok && s.name !== list.own && list.stretches.some(x => x.ok && x !== s && x.from <= s.end && endOf(x) > s.end)) shelves.get(s.name).close();
  saveList();
}
/** How many blocks we have for certain, and from which one on there's no gap up to the newest. */
function reach() {
  let have = 0, end = 0, since = null;
  for (const s of counted()) { const a = Math.max(s.from, end), b = endOf(s); if (b <= end) continue; if (s.from > end || since === null) since = s.from; have += b - a; end = b; }
  return { have, since: since ?? 0, height: end };
}
let told = 0, waiting = false;
function report(more) {
  if (!more && Date.now() - told < 1000) return;
  told = Date.now();
  const r = reach(), size = [...shelves.values()].reduce((n, s) => n + s.size, 0), busy = [...hands.values()].reduce((n, h) => n + h.at - h.job.from, 0) + list.stretches.reduce((n, s) => n + (s.ok ? 0 : s.end - s.from), 0);
  say('at', { ...r, working: Math.min(top, r.have + busy), top, size, waiting: waiting && !hands.size, checkers: hands.size, ...more });
}

// ------------------------------------------------ our own node's blocks
/** Where the node's own archive starts: the ledger it joined with, or nothing at all. Null if there's no archive yet. */
function origin(archive_ = archive) {
  const file = path.join(archive_, 'archive.jsonl'), packs = path.join(archive_, 'history'), first = fs.existsSync(packs) ? fs.readdirSync(packs).filter(n => n.endsWith('.br')).sort()[0] : null;
  try {
    const text = first ? zlib.brotliDecompressSync(fs.readFileSync(path.join(packs, first))).toString() : fs.readFileSync(file, 'utf8'), r = JSON.parse(text.slice(0, text.indexOf('\n') + 1 || undefined));
    if (r.checkpoint) return restore(genesis, Buffer.from(r.checkpoint, 'base64')).chain;
    return new Chain(genesis);
  } catch { return null; } // none, or it's being written right now
}
let settled = false;
/** Carry on with our own stretch, or begin another one if the node skipped ahead of it. */
function settle() {
  if (settled) return true;
  const start = origin(), was = list.stretches.find(s => s.name === list.own);
  if (!start) return false;
  if (was) { shelf ??= shelves.get(was.name); if (shelf.about.height >= start.height) { load(); return settled = true; } }
  // Checkpoints from the chain's first days were at other heights. Go on to the next tenth block, with our own blocks.
  if (start.height % MILESTONE) {
    for (const r of archived(start)) { if (BigInt(r.round.id) !== start.nextRound) { if (BigInt(r.round.id) > start.nextRound) break; continue; } start.step(r.round, r.posts.map(live)); if (start.fingerprint !== r.fingerprint) return false; if (start.height % MILESTONE === 0) break; }
    if (start.height % MILESTONE) return false;
  }
  if (was) { if (shelf.about.height > was.from) { retreat(); Object.assign(was, { end: shelf.about.height, print: printOf(chain) }); } else drop(was); }
  const s = { name: `own-${start.height}-${printOf(start).slice(0, 8)}`, from: start.height, start: printOf(start), end: start.height, print: printOf(start), ok: true, own: true };
  fs.rmSync(path.join(full, s.name), { recursive: true, force: true });
  shelf = new Shelf(path.join(full, s.name), id);
  shelf.save(start.height, capture(start, null, true), true);
  shelves.set(s.name, shelf); list.stretches.push(s); list.own = s.name; saveList();
  load();
  return settled = true;
}
function load() { chain = restore(genesis, shelf.state()).chain; held = []; prints = new Map(); begin(); }
/** Everything from here until the next tenth block makes one pack. */
function begin() { from = opening(chain); held = []; look(); }
function look() { for (const v of chain.votes) prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } }); for (const h of prints.keys()) if (h < chain.height - 60) prints.delete(h); }
/** Start over from the last block that's certain. */
function retreat() { shelf.retreat(); load(); }
/** One block with its signatures. */
function step(round, posts, print) {
  posts = posts.map(live);
  const made = chain.step(round, posts);
  if (chain.fingerprint !== print) throw new Error(`Block ${chain.height} came out differently here`);
  held.push({ round, posts, made, cut: chain.last.cut }); look();
}
/** After a tenth block: make the pack, play it back to be sure, and put it all on the shelf. */
async function finish() {
  const before = restore(genesis, shelf.state()).chain;
  let bytes = null;
  for (const whole of from.lean ? [false, true] : [true]) {
    try { const p = await pack(from, held, prints, id, whole), c = before.sketch(); for (const b of unpack(c, p)) c.step(b.round, b.posts); if (c.fingerprint === chain.fingerprint) { bytes = p; break; } } catch { /* the longer way, then */ }
  }
  if (!bytes) throw new Error(`Blocks ${from.height + 1} to ${chain.height} don't fit in a pack`);
  shelf.addViews(held.map(b => b.made));
  shelf.addPack({ from: from.height, count: held.length, start: from.print, end: chain.fingerprint, bytes });
  shelf.save(chain.height, capture(chain, null, true), true); begin(); report();
}
/** Reads the node's archive from the block after ours on, if it reaches back that far. */
function* archived(chain_ = chain, archive_ = archive) {
  const next = () => chain_.nextRound, use = function* (text) { for (const l of text.split('\n')) if (l.includes('"round":')) { const r = JSON.parse(l); if (r.round && r.chain === id && BigInt(r.round.id) >= next()) yield r; } };
  const packs = path.join(archive_, 'history');
  // Each file holds many blocks. Skip those that end before ours without unpacking more than needed.
  const files = fs.existsSync(packs) ? fs.readdirSync(packs).filter(n => n.endsWith('.br')).sort() : [];
  for (const f of files) yield* use(zlib.brotliDecompressSync(fs.readFileSync(path.join(packs, f))).toString());
  if (fs.existsSync(path.join(archive_, 'archive.jsonl'))) yield* use(fs.readFileSync(path.join(archive_, 'archive.jsonl'), 'utf8'));
}
async function fromArchive(limit) {
  let n = 0;
  for (const r of archived()) {
    if (stopping || chain.height >= limit) break;
    if (BigInt(r.round.id) > chain.nextRound) break; // it starts after us
    if (BigInt(r.round.id) < chain.nextRound) continue;
    const t = Date.now();
    step(r.round, r.posts, r.fingerprint); n++;
    if (chain.height % MILESTONE === 0) await finish(); else await breathe();
    if (gentle) await pause(Date.now() - t);
  }
  return n;
}

// ------------------------------------------------ packs and checkpoints from others
const spool = path.join(full, 'found.bin'), bad = new Set(), LOTS = 20;
let edges = new Map(), seen = new Set(), collector = new Collector(id), copies = new Copies(id), starts = new Map(), pages = { asked: false, done: false, at: 0 };
/** Whether any of these blocks are missing here. */
let holes = { at: 0, list: [] };
function lacking(a, b) {
  if (!list.own) return true;
  if (Date.now() - holes.at > 5000) holes = { at: Date.now(), list: gaps().map(g => [g.from, Math.max(...g.goals.map(x => x[0]))]) };
  return holes.list.some(([x, y]) => a < y && b > x);
}
/** Remembers a pack. `gift` means it's from a file, where anybody may have made it: it's tried last. */
function keep(p, file) {
  if (seen.has(p.label) || p.count < 1 || p.from % MILESTONE || !lacking(p.from, p.from + p.count)) return;
  const key = `${p.from}:${p.start}`, others = edges.get(key) ?? edges.set(key, []).get(key), known = lockers.has(p.by);
  // Strangers can post as many as they like, so only the earliest of theirs are kept. Nobody can post into the past.
  const strangers = others.filter(e => !e.gift && !lockers.has(e.by));
  if (file !== undefined ? others.length >= LOTS * 3 : !known && strangers.length >= LOTS) {
    const last = strangers.sort((a, b) => a.time - b.time).at(-1);
    if (!last || file !== undefined || last.time <= p.time) return;
    others.splice(others.indexOf(last), 1);
  }
  seen.add(p.label);
  if (file === undefined) { const head = Buffer.from(JSON.stringify({ ...p, bytes: undefined })), n = Buffer.alloc(8); n.writeUInt32LE(head.length); n.writeUInt32LE(p.bytes.length, 4); const at = fs.existsSync(spool) ? fs.statSync(spool).size : 0; fs.writeFileSync(spool, Buffer.concat([n, head, p.bytes]), { flag: 'a' }); file = spool; p = { ...p, at: at + 8 + head.length, size: p.bytes.length }; }
  others.push({ from: p.from, count: p.count, start: p.start, end: p.end, by: p.by, time: p.time ?? 0, label: p.label, file, at: p.at, size: p.size, gift: file !== spool });
}
function respool() {
  for (const f of fs.readdirSync(full)) if (/^start-\d+-/.test(f)) try { welcome(fs.readFileSync(path.join(full, f)), f, 0, null); } catch { fs.rmSync(path.join(full, f), { force: true }); }
  if (!fs.existsSync(spool)) return;
  const fd = fs.openSync(spool, 'r'), size = fs.fstatSync(fd).size, n = Buffer.alloc(8);
  let at = 0;
  try { while (at + 8 <= size) { fs.readSync(fd, n, 0, 8, at); const a = n.readUInt32LE(0), b = n.readUInt32LE(4), head = Buffer.alloc(a); if (at + 8 + a + b > size) break; fs.readSync(fd, head, 0, a, at + 8); keep({ ...JSON.parse(head), at: at + 8 + a, size: b }, spool); at += 8 + a + b; } } catch { /* start it again from there */ }
  fs.closeSync(fd);
  if (at < size) fs.truncateSync(spool, at);
}
/** A full checkpoint to start from. Unpacking it checks that it matches its own fingerprint. */
function welcome(bytes, name, time, by) {
  const { chain: c } = restore(genesis, bytes), print = printOf(c), at = starts.get(c.height) ?? starts.set(c.height, []).get(c.height);
  if (at.some(x => x.print === print) || c.height % LEVELS[1]) return;
  if (at.length >= LOTS) { const last = at.sort((a, b) => a.time - b.time).at(-1); if (last.time <= time) return; at.pop(); fs.rmSync(last.file, { force: true }); }
  const file = path.join(full, name ?? `start-${c.height}-${print.slice(0, 12)}`);
  if (!name) fs.writeFileSync(file, bytes);
  at.push({ height: c.height, print, file, time, by });
}
/** A file made by save(): the packs, one after another. */
function open(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, head = Buffer.alloc(MAGIC.length + 1 + id.length);
    fs.readSync(fd, head, 0, head.length, 0);
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('That isn’t a FronkChain history file');
    if (head.subarray(MAGIC.length + 1).toString() !== id) throw new Error('That file is for a different FronkChain');
    const h = Buffer.alloc(80);
    let at = head.length, n = 0;
    while (at + 80 <= size) {
      fs.readSync(fd, h, 0, 80, at);
      const [from, count, a, b] = [0, 4, 8, 12].map(i => h.readUInt32LE(i));
      if (a !== 64 || at + 16 + a + b > size) break;
      keep({ from, count, start: h.subarray(16, 48).toString('hex'), end: h.subarray(48, 80).toString('hex'), by: null, label: `file:${file}:${at}`, at: at + 80, size: b }, file);
      at += 16 + a + b; n++;
    }
    return n;
  } finally { fs.closeSync(fd); }
}

/**
 * When a node skips ahead, it puts its older blocks in a folder of their own. They may be the only copy of the first
 * blocks that anybody still has, so make packs of them, as if somebody had handed them on.
 */
async function setAside() {
  for (const name of fs.readdirSync(archive).filter(n => /^old-history-before-block-\d+$/.test(n)).sort((a, b) => Number(a.split('-').at(-1)) - Number(b.split('-').at(-1)))) {
    try {
      const c = origin(path.join(archive, name)); if (!c) continue;
      let from = null, blocks = [], prints = new Map(), begun = c.height;
      for (const r of archived(c, path.join(archive, name))) {
        if (stopping) return;
        if (BigInt(r.round.id) !== c.nextRound) { if (BigInt(r.round.id) > c.nextRound) break; continue; }
        if (c.height % MILESTONE === 0) { from = opening(c); blocks = []; }
        const posts = r.posts.map(live), made = c.step(r.round, posts);
        if (c.fingerprint !== r.fingerprint) break;
        for (const v of c.votes) prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } });
        if (from) blocks.push({ round: r.round, posts, made, cut: c.last.cut });
        if (from && c.height % MILESTONE === 0 && lacking(from.height, c.height)) keep({ from: from.height, count: blocks.length, start: from.print, end: c.fingerprint, by: null, time: 0, label: `aside:${from.height}:${c.fingerprint}`, bytes: await pack(from, blocks, prints, id) });
        await breathe(); if (gentle) await pause(4);
      }
      if (c.height > begun) manage();
    } catch { /* not usable */ }
  }
}

// ------------------------------------------------ filling in what's missing
const hands = new Map();                                  // name -> { job, at, worker }
/** What's missing, newest first: { from, to, goals, base } where base is how the ledger was there. */
function gaps() {
  const out = [], all = list.stretches.filter(s => s.ok).sort((a, b) => a.from - b.from);
  let end = 0, base = { print: printOf(new Chain(genesis)), state: null };
  for (const s of all) {
    if (s.from > end) {
      // Packs hold a hundred blocks, and ours may start in the middle of that. Then it's fine to end a little later.
      const later = Math.ceil((s.from + 1) / BUNDLE) * BUNDLE, goals = [[s.from, s.start]];
      if (s.from % BUNDLE && later <= endOf(s)) goals.push([later, shelves.get(s.name).print(later)]);
      out.unshift({ from: end, to: s.from, goals, base });
    }
    if (endOf(s) >= end) { end = endOf(s); const { about } = shelves.get(s.name); base = { print: s.name === list.own ? null : s.print, state: about.state && path.join(full, s.name, about.state) }; }
  }
  return out;
}
/** The stretches to check next. A hole is split wherever there's a full checkpoint, and each part is checked by itself. */
function plan() {
  const jobs = [], ways = byStart([...edges.values()].flat().filter(e => !bad.has(e.label)));
  let missing = false;
  for (const g of gaps()) {
    let goals = new Map(g.goals), to = g.to;
    while (to > g.from) {
      // What was checked already but doesn't count yet, because what follows isn't there.
      const had = list.stretches.find(s => !s.ok && goals.get(s.end) === s.print);
      if (had) { to = had.from; goals = new Map([[had.from, had.start]]); continue; }
      const busy = [...hands.values()].find(h => h.job.from >= g.from && h.job.to === to && h.job.goals.join() === [...goals].join()); // don't stop halfway because something nearer turned up
      if (busy && !busy.job.copy?.bad) { jobs.push(busy.job); to = busy.job.from; goals = new Map([[to, busy.job.start]]); continue; }
      const options = [...starts.keys()].filter(h => h > g.from && h < to).sort((a, b) => b - a).flatMap(h => starts.get(h).filter(x => !x.bad).sort((a, b) => lockers.has(b.by) - lockers.has(a.by) || a.time - b.time));
      if (g.base.print && (g.from === 0 || g.base.state)) options.push({ height: g.from, print: g.base.print, file: g.base.state, last: true });
      // Without a way from the nearest one, its packs may still be on their way here.
      const nearest = options[0]?.height, from = options.find(o => (pages.done || o.height === nearest) && route(ways, o, goals));
      if (!from) { missing = true; break; }
      jobs.push({ from: from.height, start: from.print, state: from.file ? { file: from.file } : null, goals: [...goals], to, copy: from.last ? null : from });
      to = from.height; goals = new Map([[from.height, from.print]]);
    }
  }
  return { jobs, missing };
}
const nameOf = j => `part-${j.from}-${j.start.slice(0, 8)}`;
function manage() { if (!stopping && shelf) try { handOut(); } catch (e) { say('trouble', { message: e.message }); } }
function handOut() {
  const { jobs, missing } = plan(), wanted = new Set(jobs.map(j => `${nameOf(j)}|${j.goals}`));
  // Anything that turned out to lead nowhere can stop.
  for (const [name, h] of hands) if (!wanted.has(`${name}|${h.job.goals}`)) { hands.delete(name); h.worker.terminate(); }
  for (const j of jobs) { if (hands.size >= HANDS) break; if (!hands.has(nameOf(j))) start(j); }
  waiting = missing && !hands.size;
  if (missing && !pages.asked && (!pages.done || Date.now() - pages.at > 300_000)) { pages.asked = true; say('want', { again: pages.done }); }
  if (!missing && pages.asked) { pages = { asked: false, done: false, at: Date.now() }; say('enough'); }
  if (!jobs.length && !missing && !gaps().length && (edges.size || starts.size)) { edges = new Map(); starts = new Map(); seen = new Set(); for (const f of fs.readdirSync(full)) if (/^start-|^found\.bin$/.test(f) || (/^part-/.test(f) && !shelves.has(f))) fs.rmSync(path.join(full, f), { recursive: true, force: true }); }
  report({});
}
function start(job) {
  const name = nameOf(job), most = Math.max(...job.goals.map(g => g[0])), packs = [...edges.values()].flat().filter(e => e.from >= job.from && e.from + e.count <= most && !bad.has(e.label));
  const worker = new Worker(new URL('./checker.js', import.meta.url), { workerData: { dir: path.join(full, name), genesis, job: { ...job, copy: undefined, packs }, lockers: [...lockers], gentle } }), hand = { job, at: job.from, worker };
  hands.set(name, hand);
  const over = r => {
    if (hands.get(name) !== hand) return;
    hands.delete(name); worker.terminate();
    for (const l of r.bad ?? []) bad.add(l);
    if (r.done) {
      for (const a of r.lockers) lockers.add(a);
      try { shelves.set(name, new Shelf(path.join(full, name), id)); list.stretches.push({ name, from: job.from, start: job.start, end: r.end, print: r.print, ok: false }); link(); } catch (e) { say('trouble', { message: e.message }); }
    } else {
      if (r.error) say('trouble', { message: r.error });
      if (job.copy && (r.worthless || !(r.bad ?? []).length)) job.copy.bad = true; // it's no use, so go further back for this stretch
    }
    if (r.error) setTimeout(manage, 20_000).unref(); else manage();
  };
  worker.on('message', m => { if (m.over) over(m.over); else { hand.at = m.at; report(); } });
  worker.on('error', e => over({ error: e.message })); worker.on('exit', () => over({ error: 'A checker stopped' }));
}

// ------------------------------------------------ the work
async function work() {
  openList(); respool();
  if (gift && fs.existsSync(gift)) try { say('gift', { packs: open(gift) }); } catch { /* it's for another chain, or damaged. Loading it by hand says so */ }
  let tried = -1, managed = 0, aside = false;
  while (!stopping) {
    try {
      if (!settle()) { await rest(1000); continue; }
      if (Date.now() - managed > 5000) { managed = Date.now(); manage(); }
      if (!aside) { aside = true; if (gaps().length) await setAside(); continue; }
      const h = chain.height, goal = top - 12; // the newest blocks can still be redone
      if (h >= goal) { report(); await rest(3000); continue; }
      if (feed.has(h + 1)) {
        const b = feed.get(h + 1); step(b.round, b.posts, b.print); feed.delete(h + 1);
        if (chain.height % MILESTONE === 0) await finish(); else await breathe();
        continue;
      }
      if (tried !== h) { tried = h; if (await fromArchive(goal)) continue; }
      if (h % MILESTONE) load(); // in the middle of ten blocks, and no more to come: begin them again
      report(); await rest(2000); tried = -1;
    } catch (e) { say('trouble', { message: e.message, height: chain?.height }); if (!stopping) { try { if (shelf) retreat(); } catch { drop(list.stretches.find(s => s.name === list.own)); shelf = null; settled = false; } tried = -1; await rest(20_000); } }
  }
  for (const h of hands.values()) await h.worker.terminate();
  say('stopped'); parentPort.close();
}
const rest = ms => new Promise(r => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });

/** Stretches around a block, or everything from the newest to the oldest, without what others hold already. */
const holding = height => counted().find(s => height > s.from && height <= endOf(s));
const days = new Map(); // which block was the first of a day, once we know
const lookups = {
  block({ height }) {
    const out = new Map();
    for (const h of [height, height - 40, height + 40]) { const s = holding(h); if (s) for (const b of shelves.get(s.name).around(Math.min(h, endOf(s))) ?? []) if (Math.abs(b.height - height) <= 40) out.set(b.height, b); }
    return out.has(height) ? [...out.values()].sort((a, b) => a.height - b.height) : null;
  },
  back({ height, n }) {
    const out = [];
    for (let h = height; out.length < n && h > 0;) { const s = holding(h); if (!s) break; const got = shelves.get(s.name).back(h, n - out.length); if (!got.length) break; out.push(...got); h = got.at(-1).height - 1; }
    return out;
  },
  /** The blocks before `before` that ended a day, newest first. `more` says whether to ask again. */
  closes({ before, n, suite = 0 }) {
    const at = h => { const s = h > 0 && holding(h); return s ? shelves.get(s.name).back(h, 1)[0] : null; }, day = b => Math.floor(b.time / MIDNIGHT), rows = [];
    for (let b = at(Math.min(before - 1, reach().height)); b && rows.length < n;) {
      let h = b.height;
      if (b.height > chain.refightFrom) {
        // Blocks are in order of time, so halve the search each time. About where it is follows from the hour.
        if (!days.has(day(b))) {
          let lo = b.height, step = Math.ceil((b.time - day(b) * MIDNIGHT) / 78) + 5, x = null, hi = b.height;
          do { lo = Math.max(chain.refightFrom, lo - step); x = at(lo); if (!x) return { rows, more: false }; if (day(x) === day(b)) hi = lo; step = Math.max(20, step >> 1); } while (day(x) === day(b) && lo > chain.refightFrom);
          while (hi - lo > 1) { const m = (lo + hi) >> 1; x = at(m); if (!x) return { rows, more: false }; if (day(x) === day(b)) hi = m; else lo = m; }
          days.set(day(b), day(at(lo)) === day(b) ? lo : hi);
        }
        h = days.get(day(b));
      } else if (h !== chain.refightFrom) h -= h % DAY; // in the chain's first days, a day was a number of blocks
      if (h < chain.fishFrom) return { rows, more: false };
      const e = at(h);
      if (!e) return { rows, more: false };
      rows.push({ height: h, time: e.time, by: e.producer ?? null, ev: shownBlock(e, suite).events ?? [] });
      b = at(h - 1);
    }
    return { rows, more: rows.length === n };
  },
  past({ address, before = Infinity, n, suite = 0, only = null }) {
    const rows = []; let more = null, at = before ?? Infinity;
    for (const s of counted().reverse()) {
      if (s.from >= at) continue;
      const got = shelves.get(s.name).past(address, Math.min(at, endOf(s) + 1), n - rows.length, b => shownBlock(b, suite), only);
      rows.push(...got.rows); at = Math.min(at, s.from + 1);
      if (got.more) { more = got.more; break; }
      if (rows.length >= n) { more = at; break; }
    }
    return { rows, more: more > 1 ? more : null };
  },
  pack({ from }) { for (const s of counted()) if (from >= s.from && from < endOf(s)) { const p = shelves.get(s.name).pack(from); if (p) return p; } return null; },
  /** Which packs we have, and where they end. */
  packs() { return counted().flatMap(s => shelves.get(s.name).packs.map(p => ({ from: p.from, count: p.count, end: shelves.get(s.name).endOf(p) }))); },
  save({ file }) { return give(file); },
};
const answers = {
  /** What our own node knows for certain, and its newest blocks. */
  news(m) {
    top = m.top; for (const a of m.lockers) lockers.add(a);
    for (const b of m.blocks) feed.set(b.height, b);
    if (chain) for (const h of feed.keys()) if (h <= chain.height) feed.delete(h);
    wake();
  },
  /** Our node skipped ahead to a checkpoint. */
  rejoined() { feed.clear(); settled = false; wake(); },
  undo(m) { for (const h of [...feed.keys()]) if (h > m.height) feed.delete(h); },
  /** A page of posts, newest first: packs, or full checkpoints. */
  page(m) {
    m.texts.forEach((t, i) => { const time = m.times?.[i] ?? 0; if (m.about === 'packs') { const p = collector.add(t, time); if (p) keep(p); } else for (const c of copies.add(t, time)) if (lacking(c.height, c.height + 1)) try { welcome(c.bytes, null, c.time, c.by); } catch { /* it's no good */ } });
    if (m.last) pages = { asked: false, done: true, at: Date.now() };
    manage(); wake();
  },
  failed() { pages.asked = false; },
  gift(m) { try { say('gift', { packs: open(m.file) }); bad.clear(); manage(); wake(); } catch (e) { say('gift', { error: e.message }); } },
  ask(m) {
    let value = null, error = null;
    try { value = lookups[m.about](m); } catch (e) { error = e.message; }
    parentPort.postMessage({ what: 'answer', n: m.n_, value, error });
  },
  stop() { stopping = true; wake(); },
};
/** Writes all packs into one file, for somebody else. */
function give(file) {
  const all = counted().filter(s => shelves.get(s.name).packs.length);
  if (!all.length) throw new Error('There is nothing to save yet');
  const out = fs.openSync(file + '.part', 'w');
  let n = 0;
  try {
    fs.writeSync(out, Buffer.concat([MAGIC, Buffer.from([10]), Buffer.from(id)]));
    for (const s of all) { const one = shelves.get(s.name), size = one.about.sure?.sizes ?? {}; for (const f of Object.keys(size).filter(f => f.startsWith('packs')).sort()) { const fd = fs.openSync(one.file(f), 'r'), b = Buffer.alloc(1 << 20); let at = 0; while (at < size[f]) { const got = fs.readSync(fd, b, 0, Math.min(b.length, size[f] - at), at); fs.writeSync(out, b, 0, got); at += got; n += got; } fs.closeSync(fd); } }
    fs.fsyncSync(out);
  } finally { fs.closeSync(out); }
  fs.renameSync(file + '.part', file);
  return { file, size: n, height: reach().height, since: reach().since };
}
parentPort.on('message', m => { try { answers[m.do]?.(m); } catch (e) { say('trouble', { message: e.message }); } });
work().catch(e => { say('trouble', { message: e.message, over: true }); });
