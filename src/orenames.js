// The usernames people picked on ore.com, for showing next to addresses that have no FronkChain name.
// Only for looks: they aren't part of the chain, and nothing can be sent to one.
// It asks ORE for one public address at a time, slowly, and remembers the answers for a week.
import fs from 'node:fs';
import { decent, nameKey, RESERVED } from './names.js';
import { isAddress } from './crypto.js';
import { faceOf } from './pictures.js';
const URL_ = 'https://api.ore.com/users/', DAY = 86400, MOST = 20_000;

/** A name fit to show, or null. ORE allows more than we do, so anything odd is left out. */
export function tidy(name) {
  if (typeof name !== 'string') return null;
  const n = name.normalize('NFC').trim();
  if (!/^[A-Za-z0-9 _.\-#!$@&'()+]{2,24}$/.test(n) || !/[A-Za-z0-9]/.test(n)) return null;
  if (/^[A-Za-z0-9]{3,6}\.{2,3}[A-Za-z0-9]{3,6}$/.test(n)) return null; // ORE's stand-in for somebody without a name
  const plain = n.replace(/[^A-Za-z0-9]/g, '');
  return RESERVED.has(nameKey(plain)) || !decent(plain) || !n.split(/[^A-Za-z0-9]+/).filter(Boolean).every(decent) ? null : n;
}

export class OreNames {
  constructor({ file, seed, get = fetch, now = () => Date.now() / 1000 }) {
    Object.assign(this, { file, get, now, on: true, stamp: 1, next: 0, slow: 0, queue: new Set() });
    this.known = new Map(); // address -> [name or null, when we asked, the name of their picture or null]
    for (const from of [seed, file]) this.read(from);
  }
  read(file) {
    let x; try { x = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
    if (x?.on === false) this.on = false;
    for (const [a, v] of Object.entries(x?.names ?? {}).slice(0, MOST)) if (isAddress(a) && Array.isArray(v) && Number.isFinite(v[1])) this.known.set(a, [tidy(v[0]), Math.min(v[1], this.now()), ...(v[2] === null ? [null] : typeof v[2] === 'string' && /^[\w.-]{1,60}$/.test(v[2]) ? [v[2]] : [])]);
  }
  save() {
    this.savedAt = this.now(); this.unsaved = false;
    try { const t = this.file + '.new'; fs.writeFileSync(t, JSON.stringify({ about: 'Usernames from ore.com. Only public information.', on: this.on, names: Object.fromEntries(this.known) })); fs.renameSync(t, this.file); } catch { /* it asks again next time */ }
  }
  turn(on) { this.on = !!on; this.stamp++; this.queue.clear(); this.save(); return this.list(); }
  list() { return { on: this.on, stamp: this.stamp, names: this.on ? Object.fromEntries([...this.known].filter(([, v]) => v[0]).map(([a, v]) => [a, v[0]])) : {} }; }
  pic(a) { return this.on ? this.known.get(a)?.[2] ?? null : null; }
  due(a) { const v = this.known.get(a); return !v || this.now() - v[1] > 7 * DAY; }
  /** Ask about these when there's time. `first` for somebody being looked at right now. */
  want(addresses, first) {
    if (!this.on) return;
    const list = addresses.filter(a => a && (this.due(a) || (first && this.known.get(a)[2] === undefined)) && isAddress(a));
    if (first) this.queue = new Set([...list, ...this.queue]); else for (const a of list) if (this.queue.size < 2000) this.queue.add(a);
  }
  /** Ask about one address. After any trouble it waits, longer each time, up to an hour. */
  async step() {
    if (!this.on || this.now() < this.next) return;
    const [a] = this.queue; if (!a) { if (this.unsaved) this.save(); return; }
    try {
      const res = await this.get(URL_ + a, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      let text = ''; for await (const part of res.body) { text += Buffer.from(part).toString(); if (text.length > 20_000) throw new Error('too long'); }
      let name = null, pic = null;
      if (res.status === 200) { const x = JSON.parse(text); if (x && typeof x === 'object' && x.authority === a) { name = tidy(x.username); pic = faceOf(x.profile_photo_url, a); } else if (!/not found/i.test(text)) throw new Error('something else'); }
      else if (res.status !== 404) throw Object.assign(new Error('busy'), { wait: Number(res.headers?.get?.('retry-after')) || 0 });
      this.queue.delete(a); this.slow = 0; if (!this.on) return;
      if ((this.known.get(a)?.[0] ?? null) !== name) this.stamp++;
      if (!this.known.has(a) && this.known.size >= MOST) this.known.delete(this.known.keys().next().value);
      this.known.set(a, [name, Math.round(this.now()), pic]); this.unsaved = true;
      if (this.now() - (this.savedAt ?? 0) > 60) this.save();
    } catch (e) { this.slow = Math.min(3600, Math.max(60, this.slow * 2)); this.next = this.now() + Math.min(DAY, Math.max(this.slow, e.wait || 0)); }
  }
}
