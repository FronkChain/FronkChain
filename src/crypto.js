// Base58, ed25519 and Solana address derivation. No dependencies.
import crypto from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function b58encode(bytes) {
  const buf = Buffer.from(bytes);
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  let n = buf.length ? BigInt('0x' + buf.toString('hex')) : 0n;
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  return '1'.repeat(zeros) + out;
}

export function b58decode(str) {
  let n = 0n;
  let zeros = 0;
  let leading = true;
  for (const c of str) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error('Not a valid base58 string');
    if (leading && i === 0) zeros++; else leading = false;
    n = n * 58n + BigInt(i);
  }
  let hex = n === 0n ? '' : n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')]);
}

export function isAddress(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  try { return b58decode(s).length === 32; } catch { return false; }
}

export const sha256 = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

// --- ed25519 (the same key type Solana wallets use) ---
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

const privateKey = seedHex => crypto.createPrivateKey({
  key: Buffer.concat([PKCS8, Buffer.from(seedHex, 'hex')]), format: 'der', type: 'pkcs8',
});

export function newKey(seedHex = crypto.randomBytes(32).toString('hex')) {
  const der = crypto.createPublicKey(privateKey(seedHex)).export({ format: 'der', type: 'spki' });
  return { address: b58encode(der.subarray(-32)), seed: seedHex };
}

export const signBytes = (seedHex, msg) => crypto.sign(null, Buffer.from(msg), privateKey(seedHex));
export const sign = (seedHex, msg) => b58encode(signBytes(seedHex, msg));

export function verifyBytes(address, msg, sig) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, b58decode(address)]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(msg), key, sig);
  } catch { return false; }
}
export function verify(address, msg, sig) {
  try { return verifyBytes(address, msg, b58decode(sig)); } catch { return false; }
}

/**
 * A handful of special addresses accept signatures that anybody can make up (points of small
 * order on the curve). One is Solana's system program, so somebody could send there by mistake.
 */
const WEAK = new Set(['00'.repeat(32), '01' + '00'.repeat(31), 'ec' + 'ff'.repeat(30) + '7f', 'ed' + 'ff'.repeat(30) + '7f', 'ee' + 'ff'.repeat(30) + '7f',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a']);
export function isWeak(address) {
  const b = b58decode(address);
  b[31] &= 0x7f;
  return WEAK.has(b.toString('hex'));
}

// --- Solana program-derived addresses ---
const P = 2n ** 255n - 19n;
function pow(b, e) {
  let r = 1n;
  for (b %= P; e > 0n; e >>= 1n) { if (e & 1n) r = r * b % P; b = b * b % P; }
  return r;
}
const D = (P - 121665n) * pow(121666n, P - 2n) % P;

export function onCurve(bytes) {
  const le = Buffer.from(bytes);
  le[31] &= 0x7f;
  const y = BigInt('0x' + Buffer.from(le).reverse().toString('hex')) % P;
  const y2 = y * y % P;
  const x2 = (y2 - 1n + P) * pow(D * y2 + 1n, P - 2n) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

export function findPda(seeds, programId) {
  const program = b58decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(...seeds, Buffer.from([bump]), program, 'ProgramDerivedAddress');
    if (!onCurve(h)) return b58encode(h);
  }
  throw new Error('No program address found');
}
