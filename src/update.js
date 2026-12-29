// Update notices: the founder's wallet tells every node that a new version is out, and by which block
// it's needed. A notice is only ever these numbers. It has no words or links of its own, downloads
// nothing, and changes nothing about the chain.
import { b58decode, b58encode, sign, verify } from './crypto.js';

/** Where new versions are. It's part of the program: a notice never brings a link, so nobody can send people somewhere else. */
export const DOWNLOAD = 'https://github.com/FronkChain/FronkChain/releases/latest';
export const LASTS = 5000; // blocks after its deadline (or after it was written) that a notice is passed on for
const parse = v => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(v)); return m && m.slice(1).every(x => Number(x) < 256) ? m.slice(1).map(Number) : null; };
/** Below 0 if version `a` is older than `b`. A fourth number is a small fix for a few people, which counts as the version it belongs to. */
export const compare = (a, b) => { const [x, y] = [a, b].map(v => parse(String(v).replace(/^(\d+\.\d+\.\d+)\.\d+$/, '$1')) ?? [0, 0, 0]); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
// The Core zip (without Fronkonomy) has a file of its own, told in a second notice with the same number, just before
// the main one. Versions up to 0.16.0 don't know that one and pass it by.
const HEAD = core => (core ? 'FS' : 'FU');
const words = (n, id, core) => `FronkChain update${core ? ' for Core' : ''}\nChain: ${id}\nNumber: ${n.no}\nWritten at block: ${n.at}\nVersion: ${n.version}\nNeeded before block: ${n.before}\nFile: ${n.file}`;

/** `version` 0.0.0 takes the last notice back. `no` is the time it was written, so the newest one counts. */
export function makeNotice(key, { no, at, version, before, file }, id, core = false) {
  if (!parse(version)) throw new Error('A version looks like 0.12.0');
  if (!Number.isInteger(before) || before < 0 || before > 0xffffffff) throw new Error('The block has to be a whole number');
  if (!/^[0-9a-f]{64}$/.test(file)) throw new Error('The file’s SHA-256 is 64 letters and numbers. Get-FileHash shows it');
  const n = { no, at, version: parse(version).join('.'), before, file };
  return { ...n, sig: sign(key.seed, words(n, id, core)) };
}
export function encodeNotice(n, core = false) {
  const b = Buffer.alloc(49);
  b.write(HEAD(core)); b.writeUInt32BE(n.no, 2); b.writeUInt32BE(n.at, 6); parse(n.version).forEach((x, i) => { b[10 + i] = x; }); b.writeUInt32BE(n.before, 13); Buffer.from(n.file, 'hex').copy(b, 17);
  return Buffer.concat([b, b58decode(n.sig)]).toString('base64');
}
/** Returns null for anything but a notice the founder signed for this chain. */
export function readNotice(text, founder, id, core = false) {
  try {
    if (typeof text !== 'string' || text.length !== 152 || !text.startsWith('Rl')) return null;
    const b = Buffer.from(text, 'base64');
    if (b.length !== 113 || b.subarray(0, 2).toString('latin1') !== HEAD(core) || b.toString('base64') !== text) return null;
    const n = { no: b.readUInt32BE(2), at: b.readUInt32BE(6), version: `${b[10]}.${b[11]}.${b[12]}`, before: b.readUInt32BE(13), file: b.subarray(17, 49).toString('hex'), sig: b58encode(b.subarray(49)) };
    return verify(founder, words(n, id, core), n.sig) ? n : null;
  } catch { return null; }
}

// The topic the founder keeps at the top of the forum, told the same way. It's a number and nothing else, it
// changes nothing about the chain, and 0 takes it down again. Versions that don't know it pass it by.
const pinWords = (n, id) => `FronkChain pin\nChain: ${id}\nNumber: ${n.no}\nWritten at block: ${n.at}\nTopic: ${n.topic || 'none'}`;
export function makePin(key, { no, at, topic }, id) {
  if (!Number.isInteger(topic) || topic < 0 || topic > 0xffffffff) throw new Error('That isn’t a topic');
  return { no, at, topic, sig: sign(key.seed, pinWords({ no, at, topic }, id)) };
}
export function encodePin(n) {
  const b = Buffer.alloc(14);
  b.write('FT'); b.writeUInt32BE(n.no, 2); b.writeUInt32BE(n.at, 6); b.writeUInt32BE(n.topic, 10);
  return Buffer.concat([b, b58decode(n.sig)]).toString('base64');
}
export function readPin(text, founder, id) {
  try {
    if (typeof text !== 'string' || text.length !== 104 || !text.startsWith('Rl')) return null;
    const b = Buffer.from(text, 'base64');
    if (b.length !== 78 || b.subarray(0, 2).toString('latin1') !== 'FT' || b.toString('base64') !== text) return null;
    const n = { no: b.readUInt32BE(2), at: b.readUInt32BE(6), topic: b.readUInt32BE(10), sig: b58encode(b.subarray(14)) };
    return verify(founder, pinWords(n, id), n.sig) ? n : null;
  } catch { return null; }
}
