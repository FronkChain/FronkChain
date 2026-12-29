// Turns apps/NAME.ts into out/NAME.wasm, checks that FronkChain can run it, and says what it costs.   node build.mjs [NAME ...]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEE, formatAmount } from '../src/chain.js';
import { piecesOf } from '../src/apps.js';

const here = path.dirname(fileURLToPath(import.meta.url)), asc = path.join(here, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
if (!fs.existsSync(asc)) { console.log('First run this once, in this folder: npm install'); process.exit(1); }
const names = process.argv.slice(2).map(n => path.basename(n, '.ts')), all = names.length ? names : fs.readdirSync(path.join(here, 'apps')).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3));
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
for (const name of all) {
  const made = spawnSync(process.execPath, [asc, `apps/${name}.ts`, '-o', `out/${name}.wasm`, '--runtime', 'stub', '-O3', '--noAssert', '--use', 'abort=lib/fronk/whoops'], { cwd: here, stdio: 'inherit' });
  if (made.status) process.exit(1);
  try {
    const wasm = fs.readFileSync(path.join(here, 'out', `${name}.wasm`)), pieces = piecesOf(wasm);
    console.log(`${name}: ${wasm.length.toLocaleString('en-US')} bytes. Putting it on the chain costs ${formatAmount(pieces.reduce((n, p) => n + p.amount + FEE, 0n))} FRONK, in ${pieces.length} posts.`);
  } catch (e) { console.log(`${name}: ${e.message}`); process.exit(1); }
}
