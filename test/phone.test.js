// On a phone it's one word to start FronkChain again.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { away, oneWord, onPhone } from '../src/phone.js';

test('the word "fronk" on a phone: starts the right folder, passes commands on, reminds only when it’s needed, and leaves others’ files alone', { skip: process.platform === 'win32' }, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fronk-phone-')); t.after(() => fs.rmSync(base, { recursive: true, force: true })); const PREFIX = path.join(base, 'com.termux/files/usr'), root = path.join(base, "my phone's $HOME"), env = { ...process.env, PREFIX, PATH: `${PREFIX}/bin:${process.env.PATH}` };
  fs.mkdirSync(path.join(PREFIX, 'bin'), { recursive: true }); fs.mkdirSync(root); fs.symlinkSync('/bin/sh', path.join(PREFIX, 'bin/sh')); fs.writeFileSync(path.join(root, 'fronk.js'), 'console.log(process.cwd(), JSON.stringify(process.argv.slice(2)))'); fs.writeFileSync(path.join(PREFIX, 'bin/termux-wake-lock'), '#!/bin/sh\necho awake\n', { mode: 0o755 });
  assert.equal(onPhone({}), false); assert.equal(oneWord(root, {}), false); assert.equal(oneWord(root, { PREFIX: '/usr/local' }), false); assert.equal(oneWord(root, env), true); assert.equal(oneWord(root, env), true);
  const say = (...a) => execFileSync('fronk', a, { env, cwd: '/', encoding: 'utf8' }).trim(); assert.equal(say(), `awake\n${fs.realpathSync(root)} []`); assert.equal(say('send', 'Fronk’s friend', '5'), `${fs.realpathSync(root)} ["send","Fronk’s friend","5"]`);
  const hint = path.join(PREFIX, 'etc/profile.d/fronk.sh'), pg = path.join(PREFIX, 'bin/pgrep'), open = (...flags) => execFileSync('bash', ['--norc', '--noprofile', ...flags, '-c', `. ${hint}`], { env, encoding: 'utf8' }); fs.writeFileSync(pg, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); assert.match(open('-i'), /type {2}fronk {2}and press Enter/); assert.equal(open(), ''); fs.writeFileSync(pg, '#!/bin/sh\nexit 0\n', { mode: 0o755 }); assert.equal(open('-i'), '', 'it runs already');
  fs.writeFileSync(path.join(PREFIX, 'bin/fronk'), 'somebody else’s'); assert.equal(oneWord(root, env), false); assert.equal(fs.readFileSync(path.join(PREFIX, 'bin/fronk'), 'utf8'), 'somebody else’s');
});

test('the page a browser keeps for when the node is off: right words for each system, runs, and only its own script may run', () => {
  for (const [how, words] of [['fronk', /type <code>fronk<\/code>/], ['phone', /termux-wake-lock; node fronk\.js/], ['win32', /Start FronkChain \(Windows\)/], ['darwin', /\(Mac\)/], [undefined, /<code>node fronk\.js/]]) {
    const on = {}, js = away(how); new Function('addEventListener', 'skipWaiting', 'clients', js)((n, f) => { on[n] = f; }, () => {}, {}); assert.deepEqual(Object.keys(on), ['install', 'activate', 'fetch']);
    const page = JSON.parse(/^const page=(".*");$/m.exec(js)[1]), script = /<script>(.*?)<\/script>/.exec(page)[1]; assert.match(page, words); assert.ok(js.includes(`'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`));
    let took = false; on.fetch({ request: { mode: 'cors' }, respondWith() { took = true; } }); assert.equal(took, false, 'nothing but opening the page is touched');
  }
});
