// Updating with one click. The node downloads the new version from the one address that's written in update.js, and keeps it only if
// it's the very file in the founder's signed notice. Then it stops, and the small program that started it (fronk.js) puts the new
// files in place and starts it again. The data folder is never touched. If the new version doesn't come up, the old one goes back.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const AGAIN = 75;                         // how a node ends when it wants to be started again as the new version
const RELEASES = 'https://github.com/FronkChain/FronkChain/releases', MOST = 64 * 2 ** 20, UNPACKED = 256 * 2 ** 20, TOP = 'fronkchain/';
/** What this runs on. The zip is the same for all of them. */
export const DEVICE = { win32: 'Windows', darwin: 'Mac', android: 'Android' }[process.platform] ?? 'Linux';
const place = root => path.join(root, '.update'), planOf = root => path.join(place(root), 'plan.json');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/** Why this copy can't update itself, or null. */
export function cannot(root, env = process.env) {
  if (env.FRONK_LAUNCHED !== '1') return 'It wasn’t started with fronk.js';
  if (fs.existsSync(path.join(root, '.git'))) return 'This copy comes from git, so get the new one with git pull';
  try { fs.accessSync(root, fs.constants.W_OK); fs.accessSync(path.join(root, 'fronk.js'), fs.constants.W_OK); } catch { return 'This program may not write into its own folder'; }
  return null;
}

/** Everything in a zip: [name, bytes, may it be run]. Throws at anything that a FronkChain zip never has. */
export function unzip(b) {
  let end = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65_600) && end < 0; i--) if (b.readUInt32LE(i) === 0x06054b50) end = i;
  if (end < 0) throw new Error('That isn’t a whole zip');
  const n = b.readUInt16LE(end + 10); let at = b.readUInt32LE(end + 16), all = 0; const out = [], names = new Set(); if (n > 5000 || n === 0xffff) throw new Error('There are too many files in it');
  for (let i = 0; i < n; i++) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error('The zip is damaged');
    const flags = b.readUInt16LE(at + 8), how = b.readUInt16LE(at + 10), small = b.readUInt32LE(at + 20), size = b.readUInt32LE(at + 24), len = b.readUInt16LE(at + 28), mode = b.readUInt32LE(at + 38) >>> 16, from = b.readUInt32LE(at + 42), name = b.toString('utf8', at + 46, at + 46 + len);
    at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    if (flags & 1 || (mode & 0xf000) === 0xa000 || (how !== 0 && how !== 8)) throw new Error(`Something is wrong with ${name}`);
    const parts = name.split('/'); if (!name.startsWith(TOP) || /[\\:*?"<>|\0-\x1f]/.test(name) || parts.some((p, k) => p === '.' || p === '..' || (!p && k < parts.length - 1) || /[. ]$/.test(p))) throw new Error(`${name} has no place in it`);
    if (name.endsWith('/')) continue;
    const rel = name.slice(TOP.length), low = rel.toLowerCase(); if (names.has(low)) throw new Error(`${rel} is in it twice`); names.add(low);
    if (/^(data|\.update|\.git)(\/|$)/.test(low) || low === 'ore names.json') throw new Error(`${rel} has no place in it`);
    if ((all += size) > UNPACKED) throw new Error('It’s too big');
    if (b.readUInt32LE(from) !== 0x04034b50) throw new Error('The zip is damaged'); const start = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28), raw = b.subarray(start, start + small);
    const bytes = how ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : raw; if (bytes.length !== size) throw new Error('The zip is damaged');
    out.push([rel, Buffer.from(bytes), !!(mode & 0o111)]);
  }
  return out;
}

/** The new version's zip. GitHub sends the file from another server of its own, but only the right bytes count anyway. */
export async function download(name, version, hash, tell = () => {}, get = fetch) {
  let why = 'GitHub doesn’t have it yet';
  for (const url of [`${RELEASES}/download/v${version}/${name}`, `${RELEASES}/download/${version}/${name}`, `${RELEASES}/latest/download/${name}`]) {
    let r; try { r = await get(url, { redirect: 'follow', signal: AbortSignal.timeout(600_000) }); } catch (e) { why = `GitHub didn’t answer (${e.cause?.code ?? e.name})`; continue; }
    if (!r.ok) { await r.body?.cancel?.(); continue; }
    const all = Number(r.headers.get('content-length')) || 0, parts = []; let have = 0;
    for await (const part of r.body) { have += part.length; if (have > MOST) throw new Error('That file is far too big'); parts.push(part); tell(all ? Math.min(100, Math.floor(have * 100 / all)) : null); }
    const b = Buffer.concat(parts); if (hash === null || sha(b) === hash) return b; why = 'The file on GitHub isn’t the one from the founder’s notice, so it was thrown away';
  }
  throw new Error(why);
}

/** For the founder, before a notice goes out: what people would really get from GitHub. */
export async function released(name, version, edition, get = fetch) {
  const b = await download(name, version, null, () => {}, get); let is; try { is = JSON.parse(unzip(b).find(f => f[0] === 'package.json')[1].toString()); } catch (e) { throw new Error(`${name} on GitHub can’t be used: ${e.message}`); }
  if (is.version !== version || is.edition !== edition) throw new Error(`${name} on GitHub is really version ${is.version}${is.edition === edition ? '' : `, ${is.edition}`}`); return { file: sha(b), size: b.length };
}

/** Puts a zip's files next to the program, ready to be swapped in. */
export function stage(root, bytes, { version, edition }) {
  const files = unzip(bytes), find = n => files.find(f => f[0] === n)?.[1], is = JSON.parse(find('package.json')?.toString() ?? '{}');
  if (!find('fronk.js') || is.name !== 'fronkchain' || is.version !== version || is.edition !== edition) throw new Error('That zip is something else');
  if (!find('genesis.json') || (fs.existsSync(path.join(root, 'genesis.json')) && JSON.stringify(JSON.parse(find('genesis.json'))) !== JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'genesis.json'), 'utf8'))))) throw new Error('That version is for another chain');
  const dir = place(root); fs.rmSync(dir, { recursive: true, force: true }); const list = [];
  for (const [rel, b, run] of files) {
    const here = path.join(root, rel), same = (() => { try { return fs.readFileSync(here).equals(b); } catch { return false; } })(); if (same) continue;
    if (process.platform === 'win32' && /\.bat$/i.test(rel) && fs.existsSync(here)) continue; // Windows is still reading that one, line by line
    const to = path.join(dir, 'new', rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, b, { mode: run ? 0o755 : 0o644 }); list.push(rel);
  }
  fs.writeFileSync(planOf(root), JSON.stringify({ version, files: list, state: 'ready' }));
}

const readPlan = root => { try { const p = JSON.parse(fs.readFileSync(planOf(root), 'utf8')); return Array.isArray(p.files) && p.files.every(f => typeof f === 'string' && !f.split('/').includes('..')) ? p : null; } catch { return null; } };
const note = (root, plan) => { const f = planOf(root); fs.writeFileSync(f + '.new', JSON.stringify(plan)); fs.renameSync(f + '.new', f); };
const move = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); for (let i = 0; ; i++) try { return fs.renameSync(from, to); } catch (e) { if (i > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); } }; // a virus scanner may be looking at it
/** The new files go in, and the old ones are kept. */
export function swapIn(root) {
  const plan = readPlan(root); if (plan?.state !== 'ready') return null;
  note(root, { ...plan, state: 'moving' });
  try { for (const f of plan.files) { const here = path.join(root, f); if (fs.existsSync(here)) move(here, path.join(place(root), 'old', f)); move(path.join(place(root), 'new', f), here); } }
  catch (e) { swapBack(root); throw e; }
  note(root, { ...plan, state: 'trying' }); return plan.version;
}
/** Everything as it was before. It's also what happens after the power went out halfway. */
export function swapBack(root) {
  const plan = readPlan(root); if (!plan || !['moving', 'trying'].includes(plan.state)) return false;
  for (const f of plan.files) { const here = path.join(root, f), old = path.join(place(root), 'old', f), fresh = path.join(place(root), 'new', f); if (fs.existsSync(old)) { fs.rmSync(here, { force: true }); move(old, here); } else if (!fs.existsSync(fresh)) fs.rmSync(here, { force: true }); } // (without an old one, and gone from the new ones: it was added)
  note(root, { ...plan, state: 'undone' }); return true;
}
export const keep = root => { const plan = readPlan(root); if (plan?.state === 'trying') note(root, { ...plan, state: 'done' }); };
/** What became of the last try, for the page: said once by the node that starts after it. */
export const undone = root => { const plan = readPlan(root); return plan?.state === 'undone' ? plan.version : null; };
/** A start after a swap that never got to its end. */
export function tidy(root) { const plan = readPlan(root); return !!plan && ['moving', 'trying'].includes(plan.state) && swapBack(root); }
