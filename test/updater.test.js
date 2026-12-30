// One click for a new version: only the founder's own file is ever used, and whatever goes wrong, the old version is still there.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { makeGenesis } from '../src/chain.js';
import { newKey } from '../src/crypto.js';
import { FronkNode } from '../src/node.js';
import * as U from '../src/updater.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-up-')), sha = b => crypto.createHash('sha256').update(b).digest('hex'), here = new URL('..', import.meta.url).pathname;
/** A zip with these files: [name, text, mode]. */
function zip(files, { how = 8, flags = 0 } = {}) {
  const parts = [], heads = []; let at = 0;
  for (const [name, text, mode = 0o100644, lie] of files) {
    const n = Buffer.from(name), b = Buffer.from(text), z = how ? zlib.deflateRawSync(b) : b, l = Buffer.alloc(30), c = Buffer.alloc(46); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(how, 8); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(flags, 8); c.writeUInt16LE(how, 10); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(lie ?? b.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE((mode << 16) >>> 0, 38); c.writeUInt32LE(at, 42); parts.push(l, n, z); heads.push(c, n); at += 30 + n.length + z.length;
  }
  const h = Buffer.concat(heads), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(h.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...parts, h, e]);
}
const pkg = (version, edition = 'suite') => JSON.stringify({ name: 'fronkchain', version, edition, type: 'module' }), good = (v, more = [], edition) => zip([['fronkchain/package.json', pkg(v, edition)], ['fronkchain/fronk.js', `new ${v}`], ['fronkchain/genesis.json', '{"a":1}'], ...more]);
const old = () => { const d = tmp(); fs.writeFileSync(path.join(d, 'package.json'), pkg('1.0.0')); fs.writeFileSync(path.join(d, 'fronk.js'), 'old'); fs.writeFileSync(path.join(d, 'genesis.json'), '{ "a": 1 }'); fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a.js'), 'old a'); fs.mkdirSync(path.join(d, 'data')); fs.writeFileSync(path.join(d, 'data', 'wallets.json'), 'mine'); return d; }, read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return null; } };

test('zips: a real one reads the same as with unzip, and tricks of all kinds are turned down', () => {
  const d = tmp(), z = path.join(d, 'x.zip'); fs.mkdirSync(path.join(d, 'fronkchain/src'), { recursive: true }); fs.writeFileSync(path.join(d, 'fronkchain/src/a.txt'), 'hello '.repeat(5000)); fs.writeFileSync(path.join(d, 'fronkchain/Start (Mac).command'), 'x', { mode: 0o755 }); execFileSync('zip', ['-qrX', z, 'fronkchain'], { cwd: d });
  assert.deepEqual(U.unzip(fs.readFileSync(z)).map(([n, b, x]) => [n, b.length, x]).sort(), [['Start (Mac).command', 1, true], ['src/a.txt', 30000, false]]);
  assert.equal(U.unzip(zip([['fronkchain/a', 'b']], { how: 0 }))[0][1].toString(), 'b');
  for (const bad of ['fronkchain/../../x', '/etc/passwd', 'other/x', 'fronkchain/src/../data/x', 'fronkchain/data/wallets.json', 'fronkchain/Data/wallets.json', 'fronkchain/.update/plan.json', 'fronkchain/.git/config', 'fronkchain/a\\..\\b', 'fronkchain/c:x', 'fronkchain//x', 'fronkchain/./x', 'fronkchain/data./x', 'fronkchain/data /x', 'fronkchain/ORE names.json', 'fronkchain/a\nb']) assert.throws(() => U.unzip(zip([[bad, 'x']])), /no place/, bad);
  assert.throws(() => U.unzip(zip([['fronkchain/l', '/etc/passwd', 0o120777]])), /wrong/); assert.throws(() => U.unzip(zip([['fronkchain/x', 'x']], { flags: 1 })), /wrong/); assert.throws(() => U.unzip(zip([['fronkchain/x', 'x'], ['fronkchain/X', 'y']])), /twice/); assert.throws(() => U.unzip(zip([['fronkchain/x', 'xxxx', 0o100644, 2]])), /./); assert.throws(() => U.unzip(zip([['fronkchain/x', 'x', 0o100644, 300 * 2 ** 20]])), /too big/);
  assert.throws(() => U.unzip(Buffer.from('nope')), /whole zip/); const whole = zip([['fronkchain/x', 'x'.repeat(999)]]); assert.throws(() => U.unzip(whole.subarray(0, 60)), /whole zip/);
});

test('only the file from the notice counts, wherever GitHub sends it from', async () => {
  const real = good('2.0.0'), fake = good('2.0.0', [['fronkchain/evil.js', '1']]), asked = [], answer = (b, ok = true) => ({ ok, headers: new Map([['content-length', String(b.length)]]), body: (async function* () { yield b.subarray(0, 10); yield b.subarray(10); })() });
  const get = list => async url => { asked.push(url); const x = list.shift(); if (x instanceof Error) throw x; return x; };
  assert.ok((await U.download('F.zip', '2.0.0', sha(real), () => {}, get([answer(real)]))).equals(real)); assert.equal(asked[0], 'https://github.com/FronkChain/FronkChain/releases/download/v2.0.0/F.zip');
  await assert.rejects(U.download('F.zip', '2.0.0', sha(real), () => {}, get([answer(fake), answer(fake), answer(fake)])), /thrown away/); await assert.rejects(U.download('F.zip', '2.0.0', sha(real), () => {}, get([answer(real, false), answer(real, false), answer(real, false)])), /doesn’t have it yet/); await assert.rejects(U.download('F.zip', '2.0.0', sha(real), () => {}, get([new Error('x'), new Error('x'), new Error('x')])), /didn’t answer/);
  assert.ok((await U.download('F.zip', '2.0.0', sha(real), () => {}, get([answer(fake), answer(real, false), answer(real)]))).equals(real)); assert.ok(asked.every(u => u.startsWith('https://github.com/FronkChain/FronkChain/releases/')));
  assert.deepEqual(await U.released('F.zip', '2.0.0', 'suite', get([answer(real)])), { file: sha(real), size: real.length }); await assert.rejects(U.released('F.zip', '2.1.0', 'suite', get([answer(real)])), /really version 2\.0\.0/); await assert.rejects(U.released('F.zip', '2.0.0', 'core', get([answer(real)])), /really version 2\.0\.0, suite/); await assert.rejects(U.released('F.zip', '2.0.0', 'suite', get([answer(Buffer.from('<html>'.repeat(9)))])), /can’t be used/);
  const huge = { ok: true, headers: new Map(), body: (async function* () { for (;;) yield Buffer.alloc(2 ** 20); })() }; await assert.rejects(U.download('F.zip', '2.0.0', sha(real), () => {}, get([huge])), /too big/);
});

test('swapping: new files in, old ones kept, the data folder untouched, and back again if it has to be', () => {
  const d = old(), z = good('2.0.0', [['fronkchain/src/a.js', 'new a'], ['fronkchain/src/b.js', 'b'], ['fronkchain/run.command', 'r', 0o100755]]); U.stage(d, z, { version: '2.0.0', edition: 'suite' }); assert.equal(read(d, 'fronk.js'), 'old', 'nothing has moved yet'); assert.equal(U.swapIn(d), '2.0.0'); assert.deepEqual([read(d, 'fronk.js'), read(d, 'src/a.js'), read(d, 'src/b.js'), read(d, 'data/wallets.json')], ['new 2.0.0', 'new a', 'b', 'mine']); assert.ok(fs.statSync(path.join(d, 'run.command')).mode & 0o100); assert.equal(U.swapIn(d), null, 'only once');
  assert.ok(U.swapBack(d)); assert.deepEqual([read(d, 'fronk.js'), read(d, 'src/a.js'), read(d, 'src/b.js'), read(d, 'run.command'), read(d, 'data/wallets.json')], ['old', 'old a', null, null, 'mine']); assert.equal(U.undone(d), '2.0.0'); assert.equal(U.swapBack(d), false);
  U.stage(d, z, { version: '2.0.0', edition: 'suite' }); U.swapIn(d); U.keep(d); assert.equal(U.tidy(d), false); assert.equal(read(d, 'fronk.js'), 'new 2.0.0'); assert.equal(U.undone(d), null);
  // The power goes out after each single step: the next start finds a whole old version.
  for (let stop = 0; stop < 12; stop++) { const e = old(); U.stage(e, z, { version: '2.0.0', edition: 'suite' }); const real = fs.renameSync; let n = 0; fs.renameSync = (...a) => { if (n++ >= stop) throw Object.assign(new Error('power'), { code: 'POWER' }); return real(...a); }; try { U.swapIn(e); } catch { /* it's dark */ } fs.renameSync = real; U.tidy(e); const now = read(e, 'fronk.js'); assert.ok(now === 'old', `stopped at ${stop}: ${now}`); assert.deepEqual([read(e, 'src/a.js'), read(e, 'src/b.js'), JSON.parse(read(e, 'package.json')).version, read(e, 'data/wallets.json')], ['old a', null, '1.0.0', 'mine'], `stopped at ${stop}`); }
  const e = old(); for (const [bytes, want] of [[good('3.0.0'), /something else/], [good('2.0.0', [], 'core'), /something else/], [zip([['fronkchain/package.json', pkg('2.0.0')], ['fronkchain/fronk.js', 'x'], ['fronkchain/genesis.json', '{"a":2}']]), /another chain/], [zip([['fronkchain/package.json', pkg('2.0.0')]]), /something else/]]) assert.throws(() => U.stage(e, bytes, { version: '2.0.0', edition: 'suite' }), want); assert.equal(U.swapIn(e), null);
  assert.match(U.cannot(e, {}), /fronk\.js/); assert.equal(U.cannot(e, { FRONK_LAUNCHED: '1' }), null); fs.mkdirSync(path.join(e, '.git')); assert.match(U.cannot(e, { FRONK_LAUNCHED: '1' }), /git pull/);
});

test('for real: the program starts, swaps itself for the next version, and goes back when that one doesn’t work', { timeout: 60_000 }, async () => {
  const root = tmp(), put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); }; for (const f of ['fronk.js', 'src/updater.js']) put(f, fs.readFileSync(path.join(here, f), 'utf8')); put('package.json', pkg('1.0.0')); put('genesis.json', '{"a":1}'); put('data/wallets.json', 'mine');
  // A stand-in for the node: says its version, and does what the last line of data/orders says.
  const cli = v => `import fs from 'node:fs'; import * as U from './updater.js'; const v='${v}', root=new URL('..', import.meta.url).pathname, order=()=>{try{return fs.readFileSync(root+'data/order','utf8')}catch{return ''}}; console.log('I am '+v+' '+process.argv.slice(2).join(' ')+' '+(process.env.FRONK_AGAIN??'first')+' '+(U.undone(root)??'')); ${v === '2.0.0' ? 'process.exit(3);' : "process.send({up:true}); setInterval(()=>{const o=order(); if(o){fs.rmSync(root+'data/order'); if(o==='bye')process.exit(0); U.stage(root, fs.readFileSync(o), {version:o.match(/data.v([0-9.]+)\\.zip$/)[1], edition:'suite'}); process.exit(U.AGAIN);}},50);"}`;
  put('src/cli.js', cli('1.0.0')); const make = v => { const f = path.join(root, `data/v${v}.zip`); fs.writeFileSync(f, zip([['fronkchain/package.json', pkg(v)], ['fronkchain/fronk.js', fs.readFileSync(path.join(here, 'fronk.js'))], ['fronkchain/genesis.json', '{"a":1}'], ['fronkchain/src/updater.js', fs.readFileSync(path.join(here, 'src/updater.js'))], ['fronkchain/src/cli.js', cli(v)]])); return f; };
  const p = spawn(process.execPath, ['fronk.js', '--port', '9'], { cwd: root }), said = []; let text = ''; p.stdout.on('data', b => { text += b; }); p.stderr.on('data', b => { text += b; }); const until = async s => { for (let i = 0; i < 400 && !text.includes(s); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(text.includes(s), `${s} in ${text}`); text = text.slice(text.indexOf(s) + s.length); said.push(s); };
  await until('I am 1.0.0 --port 9 first'); put('data/order', make('2.0.0')); await until('Starting version 2.0.0'); await until('I am 2.0.0 --port 9 1'); await until('the old one is back'); await until('I am 1.0.0 --port 9 1 2.0.0'); assert.equal(read(root, 'data/wallets.json'), 'mine');
  put('data/order', make('3.0.0')); await until('I am 3.0.0 --port 9 1'); assert.equal(JSON.parse(read(root, 'package.json')).version, '3.0.0'); put('data/order', make('4.0.0')); await until('I am 4.0.0'); put('data/order', 'bye'); const code = await new Promise(r => p.on('close', r)); assert.equal(code, 0); assert.equal(JSON.parse(read(root, 'package.json')).version, '4.0.0');
  // Stopping it from outside stops the node behind it as well.
  const q = spawn(process.execPath, ['fronk.js'], { cwd: root }); let t = ''; q.stdout.on('data', b => { t += b; }); for (let i = 0; i < 100 && !t.includes('I am 4'); i++) await new Promise(r => setTimeout(r, 50)); q.kill('SIGTERM'); await new Promise(r => q.on('close', r)); await new Promise(r => setTimeout(r, 200)); assert.doesNotMatch(execFileSync('ps', ['ax', '-o', 'args']).toString(), new RegExp(`${root}/src/cli`));
});

test('the node: the button is only there when it works, and only takes what the founder signed', async () => {
  const { FronkNode } = await import('../src/node.js'), P = FronkNode.prototype, said = [], hash = 'ab'.repeat(32), node = { __proto__: P, notice: { version: '99.0.0', before: 0, file: hash, no: 5 }, coreNotice: null, core: false, log: t => said.push(t), genesis: { postNetwork: 'devnet' } }; Object.defineProperty(node, 'world', { value: { height: 10 } }); node.top = () => 10;
  assert.equal(P.update.call(node).one, false, 'without the launcher there is no button'); await assert.rejects(P.upgrade.call(node), /by hand/); const root = old(); process.env.FRONK_LAUNCHED = '1'; let went = 0; P.canUpgrade.call(node, root, async () => { went++; }); delete process.env.FRONK_LAUNCHED; assert.equal(P.update.call(node).one, true);
  node.fetchZip = async (name, v, h) => { assert.deepEqual([name, v, h], ['FronkChain-99.0.0.zip', '99.0.0', hash]); throw new Error('GitHub doesn’t have it yet'); }; await P.upgrade.call(node); assert.match(P.update.call(node).trouble, /doesn’t have it/); assert.equal(went, 0); assert.equal(read(root, 'fronk.js'), 'old');
  node.fetchZip = async () => good('99.0.0'); const both = P.upgrade.call(node); await assert.rejects(P.upgrade.call(node), /on its way/); await both; assert.equal(went, 1); assert.equal(U.swapIn(root), '99.0.0'); node.core = true; assert.equal(P.update.call(node).one, false, 'Core waits for a notice of its own');
  node.notice = { ...node.notice, version: '0.0.1' }; assert.equal(P.update.call(node), null); await assert.rejects(P.upgrade.call(node), /newest/); node.mine = () => null; await assert.rejects(P.lookAtRelease.call(node, { version: '1.0.0' }), /founder/); node.mine = () => ({}); await assert.rejects(P.lookAtRelease.call(node, { version: '../x' }), /looks like/); node.fetchRelease = async (n, v, e) => { if (e === 'core') throw new Error('no'); return { file: hash }; }; assert.deepEqual(await P.lookAtRelease.call(node, { version: '1.0.0' }), { version: '1.0.0', suite: { file: hash }, core: { trouble: 'no' } });
});

test('after an update, the page that asked for it is let in by its secret: once, not later, and not without the update', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-again-')), make = again => { if (again) process.env.FRONK_AGAIN = '1'; try { return new FronkNode({ dir, genesis: makeGenesis({ founder: newKey().address, startRound: 1, oreNetwork: 'x', postNetwork: 'x' }), ore: {}, postRpc: 'http://x', log: () => {} }); } finally { delete process.env.FRONK_AGAIN; } };
  const proof = (secret, nonce) => crypto.createHmac('sha256', Buffer.from(secret, 'hex')).update(nonce).digest('hex'), a = make(), secret = a.comeBack(); assert.equal(a.welcome, null); assert.throws(() => a.enter({ proof: proof(secret, 'x') }), /code/);
  const b = make(true); assert.notEqual(b.key, a.key, 'the old key is worth nothing'); assert.ok(!fs.existsSync(path.join(dir, 'again.json')), 'gone from the disk'); assert.deepEqual(a.enter({ again: true }), { nonce: null }); assert.deepEqual(b.enter({ again: true }), { nonce: b.welcome.nonce }); assert.throws(() => b.enter({ proof: proof(secret, a.key) }), /code/); assert.throws(() => b.enter({ proof: 7 }), /code/); assert.throws(() => b.enter({ proof: '' }), /code/);
  const right = proof(secret, b.welcome.nonce); assert.equal(b.enter({ proof: right }).key, b.key); assert.throws(() => b.enter({ proof: right }), /code/, 'only once'); assert.equal(make(true).welcome, null, 'and only for one start');
  b.comeBack(); assert.equal(make().welcome, null, 'started by hand: the code as always'); assert.equal(make(true).welcome, null);
  b.store.write('again.json', { secret, until: Date.now() - 1 }); assert.equal(make(true).welcome, null, 'too late'); fs.writeFileSync(path.join(dir, 'again.json'), '{oh'); assert.equal(make(true).welcome, null);
  b.store.write('again.json', { secret, until: Date.now() + 60_000 }); const c = make(true); for (let i = 0; i < 5; i++) assert.throws(() => c.enter({ proof: 'no' })); assert.throws(() => c.enter({ proof: right }), /code/); assert.equal(c.welcome, null); fs.rmSync(dir, { recursive: true, force: true });
});
