// Password protection for the wallet file. Each key is sealed on its own (scrypt, then
// AES-256-GCM), so names and addresses can still be shown before the password is typed.
import crypto from 'node:crypto';

const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
export const newVault = password => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, key: stretch(password, salt) }; };
export const stretch = (password, salt) => crypto.scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, COST);

export function seal({ salt, key }, { name, address, seed }) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(address));
  const body = Buffer.concat([c.update(Buffer.from(seed, 'hex')), c.final()]);
  return { name, address, salt, sealed: Buffer.concat([iv, c.getAuthTag(), body]).toString('base64') };
}
export function unseal({ key }, { name, address, sealed }) {
  const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAAD(Buffer.from(address));
  d.setAuthTag(b.subarray(12, 28));
  try { return { name, address, seed: Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('hex') }; } catch { throw new Error('That password isn’t right'); }
}
