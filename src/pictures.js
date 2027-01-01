// Pictures from four places only: people's own and the chat's stickers on ore.com, parties' on ore.party, and hogs' where that collection keeps them. The node fetches them, so the page
// never talks to anybody else, and only a real picture of a sensible size gets through.
const PEOPLE = 'https://ore-user-pfps.s3.us-east-1.amazonaws.com/profile-photos/', PARTIES = 'https://ore.party/', STICKERS_AT = 'https://ore.com/assets/';
const MOST = 4_000_000, SHELF = 40_000_000;
/** Hog number 1 is file 0 there. That store passes requests on to the servers behind it, and only to those is it followed. */
const HOGS_AT = 'https://gateway.irys.xyz/EAwN9d4yHD7fE4UYbXsMaqaipbGBbyBTv5JwpSrygs8f/', BEHIND = /^([a-z0-9-]+\.)+(irys\.xyz|datasprite-cdn\.com|arweave\.net)$/;
/** The name of somebody's picture in ORE's picture store. An address anywhere else counts as none. */
export const faceOf = (url, address) => { const at = `${PEOPLE}${address}/`; return typeof url === 'string' && url.startsWith(at) && /^[0-9a-f-]{36}\.(jpe?g|png|webp|gif)$/i.test(url.slice(at.length)) ? url.slice(at.length) : null; };
export const partyPicOf = url => (typeof url === 'string' && url.startsWith(PARTIES) && /^(([a-z0-9_-]{1,60}\/){0,5}[a-z0-9_-]{1,80}\.(jpe?g|png|webp|gif)|api\/img\/crew\/[a-z0-9-]{1,64}(\?v=[0-9a-f]{1,64})?)$/i.test(url.slice(PARTIES.length)) ? url.slice(PARTIES.length) : null);

/** What kind of picture this is, or null when it isn't one, or would unfold into something huge. */
export function pictureType(b) {
  let type = null, w = 0, h = 0;
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) { type = 'image/png'; w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
  else if (b.length > 12 && b.toString('latin1', 0, 3) === 'GIF') { type = 'image/gif'; w = b.readUInt16LE(6); h = b.readUInt16LE(8); }
  else if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    type = 'image/webp'; const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') { w = b.readUIntLE(24, 3) + 1; h = b.readUIntLE(27, 3) + 1; } else if (kind === 'VP8 ') { w = b.readUInt16LE(26) & 0x3fff; h = b.readUInt16LE(28) & 0x3fff; } else if (kind === 'VP8L') { const x = b.readUInt32LE(21); w = (x & 0x3fff) + 1; h = ((x >>> 14) & 0x3fff) + 1; }
  } else if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    type = 'image/jpeg';
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) { const m = b[i + 1]; if (m === 0xff) { i++; continue; } if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; } i += 2 + b.readUInt16BE(i + 2); }
  }
  return type && w && h && w * h <= 40_000_000 ? type : null;
}

export class Pictures {
  constructor({ get = fetch, now = () => Date.now() } = {}) { Object.assign(this, { get, now, shelf: new Map(), size: 0, busy: 0, line: [] }); }
  face(address, name) { return name && this.fetch(`${PEOPLE}${address}/${name}`); }
  sticker(file) { return file && this.fetch(STICKERS_AT + file); }
  hog(no) { return Number.isInteger(no) && no > 0 && no < 100_000 ? this.fetch(`${HOGS_AT}${no - 1}.png`) : null; }
  party(name) { return name && this.fetch(PARTIES + name); }
  /** One picture, kept in memory. No more than four at once, and one that failed isn't tried again for ten minutes. */
  async fetch(url) {
    const had = this.shelf.get(url); if (had && !(had.failed && this.now() - had.failed > 600_000)) { this.shelf.delete(url); this.shelf.set(url, had); return had.got; }
    const entry = { n: 0 }; entry.got = this.load(url).then(x => { entry.n = x.b.length; this.size += entry.n; this.trim(); return x; }, () => { entry.failed = this.now(); return null; });
    this.shelf.set(url, entry); if (this.shelf.size > 500) this.drop(this.shelf.keys().next().value); return entry.got;
  }
  drop(url) { this.size -= this.shelf.get(url)?.n ?? 0; this.shelf.delete(url); }
  trim() { for (const url of this.shelf.keys()) { if (this.size <= SHELF) break; this.drop(url); } }
  async load(url) {
    if (this.busy >= 4) await new Promise(go => this.line.push(go)); this.busy++;
    try {
      const hog = url.startsWith(HOGS_AT), signal = AbortSignal.timeout(20_000); let res = await this.get(url, { redirect: hog ? 'manual' : 'error', signal });
      for (let i = 0; hog && i < 3 && res.status >= 300 && res.status < 400; i++) { const to = new URL(res.headers.get('location') ?? '', url); await res.body?.cancel?.(); if (to.protocol !== 'https:' || to.port || to.username || !BEHIND.test(to.hostname)) throw new Error('sent somewhere else'); res = await this.get(to.href, { redirect: 'manual', signal }); }
      if (res.status !== 200) throw new Error('none');
      const parts = []; let size = 0; for await (const part of res.body) { size += part.length; if (size > MOST) throw new Error('too big'); parts.push(Buffer.from(part)); }
      const b = Buffer.concat(parts), type = pictureType(b); if (!type) throw new Error('not a picture'); return { type, b };
    } finally { this.busy--; this.line.shift()?.(); }
  }
}
