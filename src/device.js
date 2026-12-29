// "This device is using this wallet." Two devices with the same wallet give the same signatures, and
// anybody can post a copy of a signature. So each device says who it is, signed with the wallet's key,
// before it starts signing checkpoints. The one that has used the wallet the longest carries on.
import { b58decode, b58encode, sign, verify } from './crypto.js';

const words = (b, id) => `FronkChain device\nChain: ${id}\nWallet: ${b.by}\nDevice: ${b.device}\nBlock: ${b.height}\nIn use since block: ${b.since}`;
/** `device` is the address that pays for this device's posts. No two devices share one. */
export function makeBeat(key, { device, height, since }, id) {
  const b = { by: key.address, device, height, since }, n = Buffer.alloc(8);
  n.writeUInt32BE(height, 0); n.writeUInt32BE(since, 4);
  return Buffer.concat([Buffer.from('FW'), b58decode(b.by), b58decode(device), n, b58decode(sign(key.seed, words(b, id)))]).toString('base64');
}
/** Null for anything else. Checking the signature is left for wallets that are ours. */
export function readBeat(text, id, ours) {
  try {
    if (typeof text !== 'string' || text.length !== 184 || !text.startsWith('Rl')) return null;
    const x = Buffer.from(text, 'base64');
    if (x.length !== 138 || x.subarray(0, 2).toString('latin1') !== 'FW') return null;
    const b = { by: b58encode(x.subarray(2, 34)), device: b58encode(x.subarray(34, 66)), height: x.readUInt32BE(66), since: x.readUInt32BE(70) };
    return ours(b.by) && b.since <= b.height && verify(b.by, words(b, id), b58encode(x.subarray(74))) ? b : null;
  } catch { return null; }
}
