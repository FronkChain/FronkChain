// The chat on ore.com: reading, and for a connected wallet also writing. Off until somebody turns it on, because ORE's
// server then sees this computer's internet address. It listens only while FronkChain's page is open.
// Everything in it is somebody else's text: only the fields below are kept, checked and cut to size.
//
// How it works follows the public guide at github.com/JussCubs/ore-chat-integration-docs (MIT), and the shapes in ORE's own
// ore-types package and github.com/regolith-labs/ore-starter-app.
import { b58decode, isAddress, verify } from './crypto.js';
import { plain } from './parties.js';
import { faceOf } from './pictures.js';
const API = 'https://api.ore.com', FRESH = 5_000, LIVE = 60_000, AWAY = 45_000, QUIET = 25_000, UNSURE = 15_000, DEAD = 120_000, GONE = 15_000, LAGS = 600_000, KEPT = 300, MOST = 1500, BIG = 1_000_000;
const FACES = { thumbs_up: '👍', heart: '❤️', laughing: '😂', surprised: '😮', sad: '😢', fire: '🔥' };
export const LONGEST = 150; // as in the guide
const whole = x => (Number.isSafeInteger(x) && x >= 0 ? x : null), shortOf = a => `${a.slice(0, 4)}...${a.slice(-4)}`;

/** What somebody signs to chat: ORE's own words, the same as on ore.com. It's a plain message, not a transaction. */
export const signInText = time => `Please sign this message to authenticate with ORE.\nTimestamp: ${time}`;

/** One message, or null if it isn't one. */
export function messageOf(m) {
  const id = whole(m?.id), time = whole(m?.ts), text = plain(m?.text, 1000, null); if (!id || !time || !text || typeof m.authority !== 'string' || !isAddress(m.authority)) return null;
  const back = plain(m.reply_to_text, 120, null);
  return {
    id, time, address: m.authority, name: plain(m.username, 24, null), pic: faceOf(m.profile_photo_url, m.authority), text, mod: m.role === 'mod',
    ...(back && { to: { id: whole(m.reply_to_id), name: plain(m.reply_to_username, 24, null), text: back } }),
    faces: Object.entries(FACES).map(([k, face]) => [face, whole(m.reactions?.[k])]).filter(([, n]) => n),
  };
}

/** Files that ORE calls something else in the chat. */
const CALLED = { solana: 'sol' };
/** Stickers people write as :name:. The chat only sends the name, so this says which file on ore.com it is. One that isn't here shows as a label. */
export const STICKERS = Object.fromEntries(`
  ore-dxh2c98a5c24cf43d5.png solana-dxh45a57c6c29e65788.png hhc-dxh4d4437e6d4b9c243.webp jesus-dxh7fefcbbd5fd24635.png keko.webp omega-dxh8ed5a9248ce929c2.webp
  giga-dxhcc527ee7b631.webp think-dxh30af1a4b964f66a3.webp rubhands.webp grogu.webp nfa-dxh9387abbb6da41296.webp look.webp
  xlmaooo.webp brain-dxh4f66c2317f1abc.webp miner.webp handshake-dxhcc74635f5465660.webp chad-dxh19cc8018c6887ef2.webp mystery.webp
  rage.webp angry.webp squirrel-dxha17431bf3f201fb4.webp wojackbull-dxhaf1286be7beaf4e.webp pickle-dxhb6f629312677d4e1.webp wow-dxh74e78b533ab53876.webp
  notes.webp saudi-dxh8d265c4d2b19e36d.webp jail-dxhb3b18017204eb4de.webp holdup.webp maths.webp hawg_fine.webp
  hawg_flying.webp hawg_mines.webp hawg_money.webp hawg_wings.webp weird-dxh53bec55e8bc4387e.webp`.trim().split(/\s+/).map(f => [CALLED[f.split('-')[0]] ?? f.replace(/(-dxh[0-9a-f]+)?\.\w+$/, ''), f]));

export class OreChat {
  constructor({ on = false, save = () => {}, get = fetch, now = () => Date.now() } = {}) { Object.assign(this, { on: on === true, save, get, now, tokens: new Map(), people: new Map() }); this.clear(); }
  clear() { this.hangUp(); Object.assign(this, { list: [], touched: new Map(), more: true, at: -Infinity, rest: 0, trouble: null, typing: { at: 0, users: [] }, rev: (this.rev ?? 0) + 1, room: KEPT }); }
  turn(on) { this.on = on === true; this.clear(); if (!this.on) { this.tokens.clear(); this.people.clear(); } this.save({ on: this.on }); return { on: this.on }; }
  /** The name of somebody's picture, going by their newest message. */
  pic(address) { return this.list.findLast(m => m.address === address && m.pic)?.pic ?? this.people.get(address)?.pic ?? null; }

  // ---------- reading
  async fetch(url, most) {
    const res = await this.get(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (res.status !== 200) throw Object.assign(new Error('busy'), { wait: Number(res.headers?.get?.('retry-after')) || 0 });
    const parts = []; let size = 0; for await (const part of res.body) { size += part.length; if (size > most) throw new Error('too much'); parts.push(Buffer.from(part)); }
    return JSON.parse(Buffer.concat(parts).toString());
  }
  async read(before) {
    const x = await this.fetch(`${API}/chat/history?limit=50${before ? `&before=${before}` : ''}`, BIG); if (!Array.isArray(x?.messages)) throw new Error('something else');
    return { list: x.messages.slice(0, 200).map(messageOf).filter(Boolean), more: x.has_more === true };
  }
  /** The newest messages take the place of what we had from the same stretch, so one that ORE removed goes here as well.
   *  But ORE's history can be minutes behind its live feed. So what's newer than anything in it stays, and so do emojis we just heard of. */
  merge(fresh) {
    if (!fresh.length) return; const ids = fresh.map(m => m.id), from = Math.min(...ids), to = Math.max(...ids), had = new Map(this.list.map(m => [m.id, m])), now = this.now(); for (const [id, at] of this.touched) if (now - at > LAGS) this.touched.delete(id);
    const next = [...this.list.filter(m => m.id < from || m.id > to), ...fresh.map(m => (this.touched.has(m.id) && had.has(m.id) ? { ...m, faces: had.get(m.id).faces } : m))].sort((a, b) => a.id - b.id).slice(-this.room);
    if (JSON.stringify(next) !== JSON.stringify(this.list)) { this.list = next; this.rev++; }
  }
  /** Fifty more from before the oldest one we have. */
  async older() {
    if (!this.on || !this.list.length || !this.more || this.room >= MOST) return { more: false };
    const got = await this.read(this.list[0].id).catch(() => { throw new Error('ORE’s chat can’t be reached right now'); });
    const old = got.list.filter(m => m.id < this.list[0].id).sort((a, b) => a.id - b.id); this.more = got.more && old.length > 0; this.room = Math.min(MOST, this.room + old.length); this.list = [...old, ...this.list]; this.rev++; return { more: this.more };
  }

  // ---------- the live feed. Without it, the newest messages are asked for every few seconds.
  listen() {
    if (this.line || this.now() < (this.redial ?? 0)) return;
    const stop = new AbortController(), line = this.line = { stop, live: false }, began = this.now();
    (async () => {
      const res = await this.get(`${API}/connect`, { headers: { accept: 'text/event-stream' }, redirect: 'error', signal: stop.signal });
      if (res.status !== 200) throw new Error('busy'); let text = ''; const words = new TextDecoder(); line.live = true; line.heard = this.now();
      for await (const part of res.body) {
        if (this.line !== line || this.now() - (this.looked ?? 0) > AWAY) break; // turned off, or nobody is there any more
        line.heard = this.now(); text += words.decode(part, { stream: true }).replace(/\r/g, ''); if (text.length > BIG) throw new Error('too much');
        for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) this.hear(text.slice(0, i).split('\n').filter(x => x.startsWith('data:')).map(x => x.slice(5).trimStart()).join('\n'));
      }
    })().catch(() => {}).finally(() => { stop.abort(); if (this.line !== line) return; this.line = null; this.failed = this.now() - began > 60_000 ? 0 : (this.failed ?? 0) + 1; this.redial = this.now() + Math.min(600_000, 5000 * 2 ** this.failed); });
  }
  hangUp() { const l = this.line; this.line = null; l?.stop.abort(); }
  hear(text) {
    let x; try { x = JSON.parse(text); } catch { return; } if (!x || typeof x !== 'object') return;
    const said = [...(x.Chat ? [x.Chat] : []), ...(Array.isArray(x.ChatBatch) ? x.ChatBatch.slice(0, 200) : [])].map(messageOf).filter((m, i, all) => m && !this.list.some(y => y.id === m.id) && all.findIndex(y => y?.id === m.id) === i);
    if (said.length) { this.list = [...this.list, ...said].sort((a, b) => a.id - b.id).slice(-this.room); this.typing.users = this.typing.users.filter(u => !said.some(m => m.address === u.address)); this.rev++; }
    if (x.Reaction) { const { message_id: id, emoji, count } = x.Reaction, face = emoji === '❤' ? '❤️' : emoji, i = this.list.findIndex(m => m.id === id), n = whole(count); if (i >= 0 && n !== null && Object.values(FACES).includes(face)) this.face(i, face, n); }
    if (Array.isArray(x.Typing?.users)) { this.typing = { at: this.now(), users: x.Typing.users.slice(0, 20).filter(u => typeof u?.authority === 'string' && isAddress(u.authority)).map(u => ({ address: u.authority, name: plain(u.username, 24, null) ?? shortOf(u.authority) })) }; this.rev++; }
  }
  face(i, face, n) { this.touched.set(this.list[i].id, this.now()); const m = this.list[i], had = new Map(m.faces); if (n) had.set(face, n); else had.delete(face); this.list[i] = { ...m, faces: Object.values(FACES).filter(f => had.has(f)).map(f => [f, had.get(f)]) }; this.rev++; }

  // ---------- writing
  async post(path, body, token) {
    let res, text = ''; try {
      res = await this.get(API + path, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15_000) });
      for await (const part of res.body ?? []) { text += Buffer.from(part).toString(); if (text.length > 100_000) throw new Error('too much'); }
    } catch { throw new Error('ORE’s chat can’t be reached right now'); }
    return { status: res.status, text };
  }
  /** The same, as somebody who signed in. */
  async as(address, path, body) {
    const token = this.tokens.get(address); if (!token) throw new Error('Sign in to the chat first');
    const got = await this.post(path, body, token);
    if (got.status === 401 || got.status === 403) { this.tokens.delete(address); this.rev++; throw new Error('ORE wants you to sign in again'); }
    if (got.status === 429) throw new Error('ORE asks you to slow down a little'); if (got.status < 200 || got.status > 299) throw new Error('ORE didn’t take that');
    return got;
  }
  /** The words to sign, made here so the page can't ask for anything else. */
  words({ address }) { if (!this.on) throw new Error('Turn the chat on first'); if (!isAddress(address)) throw new Error('Connect a wallet first'); const time = Math.floor(this.now()); return { time, text: signInText(time) }; }
  /** Swap a signed message for ORE's token. It stays in this program's memory: it's never saved, shown or logged. */
  async signIn({ address, time, signature }) {
    if (!this.on) throw new Error('Turn the chat on first');
    const message = signInText(time); if (!isAddress(address) || !Number.isSafeInteger(time) || Math.abs(time - this.now()) > 300_000) throw new Error('That sign-in is too old. Try again');
    if (typeof signature !== 'string' || !verify(address, message, signature)) throw new Error('That signature doesn’t fit your wallet');
    const { status, text } = await this.post('/auth/login', { message: Buffer.from(message).toString('base64'), client_pubkey: address, signature: Buffer.from(b58decode(signature)).toString('base64') });
    let token; try { token = JSON.parse(text).token; } catch { /* below */ }
    if (status < 200 || status > 299 || typeof token !== 'string' || !/^[\x21-\x7e]{10,4000}$/.test(token)) throw new Error('ORE didn’t accept the sign-in');
    this.tokens.set(address, token);
    try { const u = await this.fetch(`${API}/users/${address}`, 50_000); if (u?.authority === address) this.people.set(address, { name: plain(u.username, 24, null), pic: faceOf(u.profile_photo_url, address) }); } catch { /* no name there yet */ }
    this.rev++; return { signedIn: true };
  }
  async send({ address, text, reply }) {
    const said = typeof text === 'string' ? text.normalize('NFC').replace(/\s+/g, ' ').trim() : ''; if (!this.tokens.has(address)) throw new Error('Sign in to the chat first');
    if (!said || [...said].length > LONGEST) throw new Error(`A message has 1 to ${LONGEST} letters`);
    const to = whole(reply) && this.list.find(m => m.id === reply); if (reply != null && !to) throw new Error('The message you answer is gone');
    await this.as(address, '/chat/send', { authority: address, text: said, id: 0, ts: 0, username: '', reply_to_id: to?.id ?? null, reply_to_text: to?.text ?? null, reply_to_username: to ? to.name ?? shortOf(to.address) : null });
    this.at = -Infinity; return { sent: true };
  }
  /** Put an emoji under a message, or take yours away again: ORE turns it round each time. */
  async react({ address, id, face }) {
    if (!Object.values(FACES).includes(face) || !this.list.some(m => m.id === id)) throw new Error('That can’t be done');
    const got = await this.as(address, '/chat/react', { message_id: id, emoji: face }); let action; try { action = JSON.parse(got.text).action; } catch { /* the feed tells */ }
    if (!this.line?.live && ['added', 'removed'].includes(action)) { const i = this.list.findIndex(m => m.id === id), n = new Map(this.list[i]?.faces).get(face) ?? 0; if (i >= 0) this.face(i, face, Math.max(0, n + (action === 'added' ? 1 : -1))); }
    return { action: action === 'removed' ? 'removed' : 'added' };
  }
  async type({ address, on }) { if (this.tokens.has(address)) await this.as(address, `/chat/typing/${address}`, { typing: on === true }).catch(() => {}); return {}; }

  // ---------- what the page shows. `seen` is what it has already, so that nothing is sent twice.
  async view(address, seen) {
    if (!this.on) return { on: false };
    const now = this.now(), quiet = this.line?.live ? now - this.line.heard : 0;
    // A phone that slept or changed networks still holds a line that nobody is on, and never hears about it. So whoever comes back
    // starts over, a line that has gone quiet isn't trusted, and one that stays quiet is dropped.
    if (this.looked !== undefined && now - this.looked > GONE) { this.hangUp(); this.redial = this.failed = this.slow = 0; this.at = -Infinity; if (!this.told) this.rest = 0; } else if (quiet > DEAD) { this.hangUp(); this.redial = 0; }
    this.looked = now; this.listen();
    if (now - this.at >= (this.line?.live ? quiet > QUIET ? UNSURE : LIVE : FRESH) && now >= this.rest) {
      const first = !this.list.length; this.at = this.now();
      this.asking = this.read().then(x => { if (!this.on) return; this.merge(x.list); if (first) this.more = x.more; if (this.trouble) this.rev++; this.trouble = null; this.slow = 0; this.told = false; }, e => {
        this.told = e.wait !== undefined; // ORE said so itself. If it's only the connection here, that's soon back
        this.slow = Math.min(this.told ? 600 : 20, Math.max(this.told ? 30 : 5, (this.slow ?? 0) * 2)); this.rest = this.now() + Math.min(3600, Math.max(this.slow, e.wait || 0)) * 1000; if (!this.trouble) this.rev++; this.trouble = 'ORE’s chat can’t be reached right now. Trying again soon.';
      });
    }
    await this.asking; if (!this.on) return { on: false };
    if (this.typing.users.length && this.now() - this.typing.at > 8000) { this.typing.users = []; this.rev++; }
    const me = this.tokens.has(address) ? { address, ...this.people.get(address) } : null, stamp = `${this.rev}:${me ? address : ''}`; if (stamp === seen) return { on: true, same: true };
    return { on: true, stamp, messages: this.list, more: this.more && this.room < MOST, trouble: this.trouble, typing: this.typing.users.filter(u => u.address !== address).map(u => u.name), me, faces: Object.values(FACES), stickers: Object.keys(STICKERS), longest: LONGEST };
  }
}
