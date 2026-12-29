// Run before a release: node test/anchor.mjs <data folder of a node that's up to date>
// Writes src/anchor.json, which lists who the lockers were at the newest agreed checkpoint. A new node of
// that release starts by trusting them (see `anchor` in node.js).
import fs from 'node:fs';
import { formatAmount } from '../src/chain.js';
import { Store } from '../src/node.js';

const dir = process.argv[2], genesis = JSON.parse(fs.readFileSync(new URL('../genesis.json', import.meta.url), 'utf8')), seen = new Map();
if (!dir) throw new Error('Which data folder?');
let best = null;
new Store(dir).replay(genesis, chain => {
  if (chain.height % 10 === 0) seen.set(chain.height, { chain: chain.id, height: chain.height, time: chain.last.time, retired: chain.retired, lockers: (chain.history.at(-1) ?? []).map(([a, n]) => [a, String(n)]) });
  for (const v of chain.blocks.at(-1)?.settled ?? []) if (v.agreed && seen.has(v.height)) best = { ...seen.get(v.height), percent: v.percent, signers: v.signers };
});
if (!best) throw new Error('No agreed checkpoint in there');
const { percent, signers, ...anchor } = best;
fs.writeFileSync(new URL('../src/anchor.json', import.meta.url), JSON.stringify(anchor, null, 1) + '\n');
console.log(`Block ${anchor.height}, agreed by ${signers} of ${anchor.lockers.length} lockers (${percent}%):`);
for (const [a, n] of anchor.lockers) console.log(`  ${a} ${formatAmount(BigInt(n))}`);
