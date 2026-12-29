// Put this file next to your own page. It lets people use your FronkChain app with their FRONK address.
//
//   import { Fronk } from './fronk-site.js';
//   const fronk = new Fronk({ app: 1, door: 'https://api.your-site.com' });   // `door` is your node's --site address
//
// A person comes in with FronkChain itself, or with a Solana wallet such as Phantom. In both cases they approve
// every payment there. This page never holds a key and can't spend anything by itself.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58 = bytes => { let n = 0n, z = 0, s = ''; for (const b of bytes) n = n * 256n + BigInt(b); while (z < bytes.length && !bytes[z]) z++; while (n) { s = B58[Number(n % 58n)] + s; n /= 58n; } return '1'.repeat(z) + s; };
export const hex = d => [...(typeof d === 'string' ? new TextEncoder().encode(d) : d ?? [])].map(b => b.toString(16).padStart(2, '0')).join('');
export const unhex = h => Uint8Array.from(h.match(/../g) ?? [], x => parseInt(x, 16));
export class Fronk {
  /** `home`: where people's own FronkChain runs. That's the same for nearly everybody. */
  constructor({ app, door = '', home = 'http://localhost:4040/' }) {
    Object.assign(this, { app, door: door.replace(/\/$/, ''), home, address: null, wallet: null, wallets: new Map() });
    // Solana wallets in this browser make themselves known this way.
    const register = (...ws) => { for (const w of ws) if (w.chains?.some(c => c.startsWith('solana:')) && w.features?.['standard:connect'] && w.features['solana:signMessage']) this.wallets.set(w.name, w); return () => {}; };
    addEventListener('wallet-standard:register-wallet', e => e.detail({ register })); dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register } }));
    try { this.address = localStorage.getItem('fronk-address'); } catch { /* private window */ }
    // Coming back from FronkChain: #fronk=ADDRESS, #fronk=sent or #fronk=no. `back` says which.
    this.back = new URLSearchParams(location.hash.slice(1)).get('fronk');
    if (this.back) { history.replaceState(null, '', location.pathname + location.search); if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(this.back)) this.#remember(this.back); }
  }
  #remember(a) { this.address = a; try { a ? localStorage.setItem('fronk-address', a) : localStorage.removeItem('fronk-address'); } catch { /* private window */ } }
  async #ask(path, body) {
    const r = await fetch(`${this.door}/${path}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), x = await r.json();
    if (!r.ok) throw new Error(x.error); return x;
  }
  #open(what, about = {}) { location.href = `${this.home}#ask/${what}?${new URLSearchParams({ ...about, back: location.origin + location.pathname + location.search })}`; }

  /** Ask for their address, in their own FronkChain. This leaves the page, and comes back to it. */
  connect() { this.#open('connect'); }
  /** Or with a Solana wallet: `name` is one of [...fronk.wallets.keys()]. */
  async connectWallet(name) { const w = this.wallets.get(name), { accounts } = await w.features['standard:connect'].connect(), account = accounts.find(a => a.chains.some(c => c.startsWith('solana:'))); if (!account) throw new Error(`${name} didn’t share an address`); this.wallet = { w, account }; this.#remember(account.address); return account.address; }
  leave() { this.wallet = null; this.#remember(null); }

  /** Ask for a payment to an address, without any app. They approve it in their own FronkChain, and come back with #fronk=sent or #fronk=no.
      Never hand anything over because of that word alone: anybody can type it. Look for the payment on the chain first. */
  pay(to, amount) { this.#open('pay', { to, amount: String(amount) }); }

  /** Use the app. `pay` in FRONK, `data` as text or bytes, `steps` in thousands if you know better than a try would tell. `now`: let the ORE round that's going on decide it, if the app can. It counts once it's in a block, in about a minute. */
  async use({ data = '', pay = 0, steps, now = false } = {}) {
    const about = { app: this.app, amount: String(pay), data: hex(data), ...(steps && { steps }), ...(now && { now: true }) };
    if (!this.wallet) return this.#open('call', about); // they approve it in FronkChain, and come back with #fronk=sent
    const { w, account } = this.wallet, { op, text } = await this.#ask('prepare', { from: account.address, ...about }), message = new TextEncoder().encode(text);
    const [r] = await w.features['solana:signMessage'].signMessage({ account, message }); await this.#ask('send', { op, sig: b58(r.signature) });
  }
  /** What the app shows, as bytes. */
  async view(data = '') { return unhex((await this.#ask(`view?${new URLSearchParams({ data: hex(data), ...(this.address && { from: this.address }) })}`)).data); }
  info() { return this.#ask('app'); }
  events() { return this.#ask('events'); }
  balance(address = this.address) { return this.#ask(`balance?address=${address}`); }
}
