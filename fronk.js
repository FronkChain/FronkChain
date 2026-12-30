#!/usr/bin/env node
// Starts FronkChain, and stays behind it to put a new version in place when somebody clicks Update. See src/updater.js.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGAIN, keep, swapBack, swapIn, tidy } from './src/updater.js';

const root = path.dirname(fileURLToPath(import.meta.url)), cli = path.join(root, 'src', 'cli.js'), args = process.argv.slice(2), first = args[0] && !args[0].startsWith('--') ? args[0] : 'start';
if (first !== 'start') await import(pathToFileURL(cli)); // everything else is over in a moment
else {
  if (tidy(root)) console.log('The last update didn’t finish, so the version before it is back.');
  const WORKS = 45_000; let child = null, again = false;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { if (s !== 'SIGINT' || !process.stdin.isTTY) child?.kill(s); }); // in a terminal, Ctrl+C reaches both by itself
  const run = trying => new Promise(done => {
    let up = false, timer = null; child = spawn(process.execPath, [...process.execArgv, cli, ...args], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, FRONK_LAUNCHED: '1', ...(again && { FRONK_AGAIN: '1' }) } });
    if (trying) timer = setTimeout(() => { if (!up) child.kill('SIGKILL'); }, 180_000);
    child.on('message', m => { if (m?.up && !up) { up = true; clearTimeout(timer); if (trying) timer = setTimeout(() => { keep(root); trying = false; }, WORKS); } });
    child.on('error', () => {}); child.on('close', (code, signal) => { clearTimeout(timer); done({ code, signal, failed: trying && code !== AGAIN && (code !== 0 || !up) && !['SIGINT', 'SIGTERM', 'SIGHUP'].includes(signal) }); });
  });
  for (let trying = false; ;) {
    const { code, signal, failed } = await run(trying); again = true;
    if (failed && swapBack(root)) { console.log('The new version didn’t start, so the old one is back. Your wallets are fine.'); trying = false; continue; }
    if (code !== AGAIN) { process.exitCode = signal ? 1 : code ?? 1; break; }
    keep(root); try { const v = swapIn(root); trying = !!v; if (v) console.log(`Starting version ${v}...`); } catch (e) { console.log(`The update didn’t work: ${e.message}. Nothing has changed.`); trying = false; }
  }
}
