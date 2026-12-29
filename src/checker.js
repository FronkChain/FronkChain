// Checks one stretch of the history in a thread of its own: starts from a full checkpoint (or from nothing, or from
// where the stretch before it ended), plays the packs back one after another, and puts the blocks on a shelf.
// historian.js decides which stretches there are and whether they fit together.
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { Chain } from './chain.js';
import { capture, restore } from './checkpoint.js';
import { printOf, unpack } from './history.js';
import { Shelf } from './shelf.js';
import { byStart, route } from './route.js';

const { dir, genesis, job, lockers, gentle } = workerData, known = new Set(lockers), packs = byStart(job.packs);
const pause = ms => new Promise(r => setTimeout(r, ms));
const read = ({ file, at, size }) => { const b = Buffer.alloc(size), fd = fs.openSync(file, 'r'); try { fs.readSync(fd, b, 0, size, at); } finally { fs.closeSync(fd); } return b; };

async function check() {
  const begin = () => {
    if (!job.state) return new Chain(genesis);
    const { chain } = restore(genesis, job.state.size ? read(job.state) : fs.readFileSync(job.state.file));
    if (chain.height !== job.from || printOf(chain) !== job.start) throw new Error('It isn’t what it claims to be');
    return chain;
  };
  let first;
  try { first = begin(); } catch { return { worthless: true }; } // the checkpoint is no good
  const id = first.id, bad = new Set(), goals = new Map(job.goals), most = Math.max(...goals.keys());
  let shelf, chain;
  const fresh = () => { fs.rmSync(dir, { recursive: true, force: true }); shelf = new Shelf(dir, id); chain = first.sketch(); shelf.save(chain.height, capture(chain, null, true), true); };
  const resume = () => { chain = restore(genesis, shelf.state()).chain; };
  try { shelf = new Shelf(dir, id); if (!shelf.about.state) throw new Error('nothing yet'); resume(); } catch { fresh(); }
  let saved = Date.now(), unsaved = 0;
  while (goals.get(chain.height) !== printOf(chain)) {
    // Lockers of that time come first. Anybody else's packs are only tried when there's nothing better.
    const e = chain.height < most && route(packs, { height: chain.height, print: printOf(chain) }, goals, x => !bad.has(x.label), x => known.has(x.by) || chain.locked.has(x.by) || chain.unlocking.some(u => u[0] === x.by));
    if (!e) {
      if (chain.height === job.from) return { bad: [...bad] };
      fresh(); continue; // somewhere along the way there was a wrong turn
    }
    const start = printOf(chain), blocks = [], t = Date.now();
    try {
      for (const { round, posts } of unpack(chain, read(e))) {
        const s = Date.now(); blocks.push(chain.step(round, posts));
        if (gentle) await pause(Date.now() - s);
      }
      if (chain.fingerprint !== e.end || chain.height !== e.from + e.count) throw new Error('It ends differently');
    } catch { bad.add(e.label); resume(); continue; } finally { chain.retelling = false; }
    shelf.addViews(blocks); shelf.addPack({ from: e.from, count: e.count, start, end: e.end, bytes: read(e) });
    unsaved += Date.now() - t;
    if (unsaved > 20_000 || Date.now() - saved > 60_000 || goals.get(chain.height) === e.end) { shelf.save(chain.height, capture(chain, null, true), true); saved = Date.now(); unsaved = 0; }
    parentPort.postMessage({ at: chain.height });
  }
  if (shelf.about.height !== chain.height) shelf.save(chain.height, capture(chain, null, true), true);
  return { done: true, end: chain.height, print: printOf(chain), lockers: [...chain.locked.keys()], bad: [...bad] };
}
check().then(r => parentPort.postMessage({ over: r }), e => parentPort.postMessage({ over: { error: e.message } }));
