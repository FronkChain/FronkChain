// One file with every wallet and the address book, locked with a password.
import crypto from 'node:crypto';
import { newKey } from './crypto.js';

// Fixed, and not read from the file, so a doctored file can't ask for hours of work.
const stretch = (password, salt) => crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 28 });
const KIND = 'FronkChain backup';

export function lockUp({ wallets, contacts }, password, now = new Date()) {
  if (String(password ?? '').length < 10) throw new Error('Use at least 10 characters. Anybody who finds the file could keep guessing');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', stretch(String(password), salt), iv);
  c.setAAD(Buffer.from(`${KIND} 1`));
  const box = Buffer.concat([c.update(JSON.stringify({ wallets, contacts })), c.final()]);
  return `${JSON.stringify({ kind: KIND, version: 1, made: now.toISOString().slice(0, 10), wallets: wallets.length, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), box: box.toString('base64') }, null, 2)}\n`;
}
/** Opens one again, and checks that every key really belongs to its address. */
export function open(text, password) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error('That is not a FronkChain backup'); }
  if (f?.kind !== KIND) throw new Error('That is not a FronkChain backup');
  if (f.version !== 1) throw new Error('A newer version of FronkChain made this backup. Update first');
  let got;
  try {
    const [salt, iv, tag, box] = ['salt', 'iv', 'tag', 'box'].map(k => Buffer.from(f[k], 'base64'));
    if (tag.length !== 16) throw new Error();
    const d = crypto.createDecipheriv('aes-256-gcm', stretch(String(password ?? ''), salt), iv, { authTagLength: 16 });
    d.setAAD(Buffer.from(`${KIND} 1`)); d.setAuthTag(tag);
    got = JSON.parse(Buffer.concat([d.update(box), d.final()]).toString());
  } catch { throw new Error('That password isn’t right, or the file is damaged'); }
  const wallets = got.wallets.map(({ name, address, seed }) => {
    if (!/^[0-9a-f]{64}$/.test(seed) || newKey(seed).address !== address) throw new Error('A key in this backup doesn’t fit its address');
    return { name: String(name).slice(0, 24), address, seed };
  });
  return { wallets, contacts: Array.isArray(got.contacts) ? got.contacts : [] };
}
