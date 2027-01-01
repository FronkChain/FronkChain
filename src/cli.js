// Everything fronk.js can do. (fronk.js itself only starts this, and starts it again after an update.)
import { keepLines } from './lines.js';
import { requestSol } from './faucet.js';
import { OreSeed } from './oreseed.js';
import { OreNames } from './orenames.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chainId, decodePost, electMiner, formatAmount, inboxAddress, makeGenesis, newGenesis, TIMING } from './chain.js';
import { Ledger } from './ledger.js';
import { openGateway } from './gateway.js';
import { FronkNode, Store } from './node.js';
import { OreReader } from './ore.js';
import { oneWord, onPhone } from './phone.js';
import { AGAIN } from './updater.js';
import { isCommand, keyFrom, once, plain, Shell } from './terminal.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
/** Core is the chain, the wallet and the explorer. The Suite adds Fronkonomy's pages. It's one program: package.json says which one this is. */
const core = args.includes('--core') || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).edition === 'core';
const command = args[0] && !args[0].startsWith('--') ? args.shift() : 'start';
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };

const oreRpc = option('rpc', process.env.ORE_RPC || 'https://api.mainnet-beta.solana.com');
const postRpc = option('post-rpc', process.env.POST_RPC || 'https://api.devnet.solana.com');
const rps = Number(option('rps', 2.5));
const port = Number(option('port', 4040));
const dataDir = path.resolve(option('data', path.join(root, 'data')));
const genesisFile = path.resolve(option('genesis', path.join(root, 'genesis.json')));

const readGenesis = () => {
  if (!fs.existsSync(genesisFile)) {
    throw new Error('There is no genesis.json here yet.\n  Joining a friend\'s chain? Put the genesis.json they sent you in this folder.\n  Starting your own?     Run: node fronk.js create');
  }
  return JSON.parse(fs.readFileSync(genesisFile, 'utf8'));
};

// Commands can be typed in this window, if there is somebody to type them.
let shell = null;
const log = said => {
  const text = plain(String(said).slice(0, 2000).replace(/\s+/g, ' ')); // a server's error message can't play tricks with this window
  if (shell) shell.log(text); else console.log(text);
};

async function run(node) {
  const { FRONK_PASSWORD: password } = process.env; delete process.env.FRONK_PASSWORD; // the browser it opens later has no business knowing it
  if (password) node.openWallets(password);
  if (Number(process.versions.node.split('.')[0]) < 22) console.log(`Your Node.js (${process.versions.node}) no longer gets security fixes. Install the LTS version from https://nodejs.org when you can.`);
  if (process.send) { process.on('disconnect', () => process.exit(1)); node.canUpgrade(root, async () => { shell?.rl?.close(); await Promise.race([node.stop(), new Promise(r => setTimeout(r, 15_000))]); process.exit(AGAIN); }); }
  const word = node.genesis.oreNetwork !== 'demo' && oneWord(root); node.starts = onPhone() ? (word ? 'fronk' : 'phone') : process.platform;
  await node.serve(port);
  console.log(`FronkChain is running. Open ${node.link}  (Ctrl+C to stop)`);
  if (node.genesis.oreNetwork !== 'demo') console.log(`If the page asks for a code: ${node.code}`);
  keyFrom(() => node.key);
  if (word) console.log('Has your phone restarted? Open Termux and type  fronk  to start it again.');
  if (node.sealed) console.log('Your wallets are protected. Type your password on that page to start taking part.');
  process.send?.({ up: true }); // so that fronk.js knows this version works
  if (args.includes('--open') && process.env.FRONK_AGAIN !== '1') {
    const url = node.ticket ? node.linkWith(node.ticket.code) : node.link;
    const [cmd, list] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(cmd, list, { stdio: 'ignore' }).on('error', () => {}); // no browser? the address is printed above
  }
  if (option('site')) { const at = Number(option('site')), server = await openGateway(node, { port: at, app: Number(option('app')), from: option('from') }); node.beside = server; console.log(`Your website’s visitors can use app number ${option('app')} through http://localhost:${at}. See builders/README.md`); }
  console.log('');
  console.log('You can use FronkChain from the terminal too:');
  if (process.stdin.isTTY && process.stdout.isTTY) {
    console.log('  In this window      press Enter, then type for example  balance  or  help');
    console.log('  In another window   node fronk.js help');
    shell = new Shell({ port });
  } else console.log('  node fronk.js help');
  console.log('');
  await node.start();
}

const commands = {
  async create() {
    if (fs.existsSync(genesisFile)) throw new Error('genesis.json already exists, so this chain has been created. Run: node fronk.js');
    if (fs.existsSync(path.join(dataDir, 'archive.jsonl'))) throw new Error('The data folder holds another chain. Move it away first.');
    const startRound = await new OreReader({ rpc: oreRpc, rps }).currentRound();
    const founder = new Store(dataDir).wallets()[0].address;
    fs.writeFileSync(genesisFile, JSON.stringify(newGenesis({ founder, startRound, oreNetwork: 'mainnet', postNetwork: 'devnet' }), null, 2) + '\n');
    console.log(`Created a new FronkChain, starting at ORE round ${startRound}.`);
    console.log('Next: node fronk.js\nIt has no games yet, and nobody has any FRONK. Once you have earned about 100 FRONK, open Fronkonomy with: node fronk.js openfronkonomy\nTo invite friends, send them the FronkChain zip and genesis.json. Never send your data folder.');
  },

  start: async () => {
    if (args.includes('--rebuild')) { const s = new Store(dataDir); s.lock(); s.setAside(); console.log('Reading the chain again from Solana. Your wallets are kept.'); }
    await keepLines(); const ore = new OreReader({ rpc: oreRpc, rps });
    await run(new FronkNode({ dir: dataDir, genesis: readGenesis(), ore, oreSeed: new OreSeed({ ore }), postRpc, postRps: rps, full: args.includes('--full'), lock: true, log, core, faucet: args.includes('--no-faucet') ? null : requestSol,
      // Next to the data folder and not in it, because this file is fine to pass on and that folder never is.
      oreNames: new OreNames({ file: path.join(path.dirname(path.resolve(dataDir)), 'ORE names.json'), seed: new URL('./ore-names.json', import.meta.url) }) }));
  },

  async demo() {
    const { DemoSolana } = await import('./demo-solana.js');
    const rpc = await new DemoSolana({ firstRound: 1 }).listen();
    const dir = path.join(root, 'demo-data');
    fs.rmSync(dir, { recursive: true, force: true });
    const store = new Store(dir);
    const timing = Object.fromEntries(Object.entries(TIMING).map(([k, v]) => [k, Array.isArray(v) ? v.map(x => x / 10) : v / 10]));
    timing.swift = { turns: [1, 2, 3], giveUp: 6, agree: 18, make: 27, lag: 0.5 };
    Object.assign(timing, { early: 7, gap: 2, safe: 1 }); // rounds last 12 seconds here, so battle moves and casts have less time
    const genesis = { ...makeGenesis({ founder: store.wallets()[0].address, startRound: 1, oreNetwork: 'demo', postNetwork: 'demo', timing }), appsFrom: 1, games: false };
    console.log('DEMO: the ORE rounds and the network are made up, and nothing is kept.');
    const node = new FronkNode({ dir, genesis, ore: new OreReader({ rpc, rps: 500 }), postRpc: rpc, postRps: 500, poll: 500, log, core }), me = genesis.founder;
    if (!core) { // Fronkonomy goes on this chain the way anybody's app does. It's there after a few blocks
      const { hurry } = await import('./ranch.js'); hurry(); console.log('Fronkonomy opens after a few blocks. On the Ranch, a day takes twelve minutes here.');
      const open = () => (node.chain.height < 3 ? setTimeout(open, 1000) : node.openSuite(me, fs.readFileSync(path.join(root, 'fronkonomy', 'demo.wasm'))).catch(e => log(`Fronkonomy didn’t open: ${e.message}`))); setTimeout(open, 1000);
    }
    await run(node);
  },

  async doctor() {
    const ore = new OreReader({ rpc: oreRpc, rps });
    const id = (await ore.currentRound()) - 1n;
    console.log(`Reading ORE round ${id} from Solana...`);
    const began = Date.now(), r = await ore.readRound(id);
    const sol = r.sol.reduce((n, s) => n + Number(s), 0) / 1e9;
    console.log(`  OK: ${r.miners.length} miners, ${sol.toFixed(2)} SOL, ${r.winningSquare === null ? 'void round' : `square ${r.winningSquare + 1} won`}, ${Number(r.minted) / 1e11} ORE created`);
    console.log(`  Our totals match ORE's. Took ${((Date.now() - began) / 1000).toFixed(0)} seconds.`);
    console.log(`  Elected miner: ${electMiner(r) ?? 'nobody'}`);
    const time = await new Ledger({ rpc: postRpc, rps }).time();
    console.log(`Solana's test network answers too. Its clock is ${Math.abs(Date.now() / 1000 - time).toFixed(0)} seconds from yours.`);
  },

  async verify() {
    const genesis = readGenesis(), { chain } = new Store(dataDir).replay(genesis);
    console.log(`Replayed ${chain.height} blocks. Supply ${formatAmount(chain.supply)} FRONK. Fingerprint ${chain.fingerprint.slice(0, 8)}`);
    if (!chain.height) return;
    const count = Number(option('rounds', 3));
    // (a chain that started from a checkpoint can only be re-checked from there on)
    const recs = fs.readFileSync(path.join(dataDir, 'archive.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(rec => rec.round).slice(-count);
    const ore = new OreReader({ rpc: oreRpc, rps });
    const listed = await new Ledger({ rpc: postRpc, rps, inbox: inboxAddress(chainId(genesis)) }).read();
    const onSolana = new Set(listed.map(m => m.text && decodePost(m.text)?.sig).filter(Boolean));
    for (const rec of recs) {
      const same = JSON.stringify(await ore.readRound(rec.round.id)) === JSON.stringify(rec.round);
      const posted = rec.posts.every(p => onSolana.has(p.sig));
      if (!same || !posted) process.exitCode = 1;
      console.log(`ORE round ${rec.round.id}: ${same ? 'matches Solana' : 'DOES NOT MATCH SOLANA'}, ${posted ? 'posts found' : 'POSTS MISSING'}`);
    }
  },
};

if (isCommand(command)) {
  keyFrom(() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'access.json'), 'utf8')).key; } catch { return null; } });
  await once([command, ...args], port);
  if (command === 'help' && !args.length) console.log('To run the node itself: node fronk.js [start | demo | create | doctor | verify] [--open] [--port N] [--full] [--no-faucet] [--rebuild] [--data DIR] [--rpc URL]');
  process.exit();
}
if (!Object.hasOwn(commands, command)) {
  console.log(`There is no command called ${command}. To see them all: node fronk.js help`);
  console.log('To run the node: node fronk.js [start | demo | create | doctor | verify] [--rpc URL] [--post-rpc URL] [--rps N] [--port N] [--data DIR] [--full] [--no-faucet] [--rebuild]');
  process.exit(1);
}
commands[command]().catch(e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Is FronkChain already running? Otherwise use --port` : e.message);
  process.exit(1);
});
