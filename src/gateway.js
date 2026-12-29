// For people who make a website around their app: a small door of its own, off unless they open it with --site.
//
// Visitors' browsers can ask it what the app shows, and hand in calls to that app they signed in their own wallet.
// It never sees the node's own wallets or settings: there's no way from here to anything but what's below. It only
// listens on this computer. Whoever runs the website lets their own web server (with https) pass requests on to it.
import http from 'node:http';
import { isAddress } from './crypto.js';
import { formatAmount } from './chain.js';

const SENDS = 60, ASKS = 1200, BUSY = 6000; // a minute, for all visitors together. The last is how many milliseconds of it may go to working out what the app shows, or the node would have none left for blocks
const json = v => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
/** The websites that may use it: "https://a.com,https://b.org". Pages on this computer always may, for trying things out. */
export function sitesOf(list) {
  return String(list ?? '').split(',').map(x => x.trim()).filter(Boolean).map(x => { let u; try { u = new URL(x); } catch { /* below */ } if (!u || !/^https?:$/.test(u.protocol) || u.pathname !== '/' || u.search || u.hash) throw new Error(`A website’s address looks like https://my-site.com, not ${x}`); return u.origin; });
}
const near = origin => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname); } catch { return false; } };
export function openGateway(node, { port, app, from }) {
  const sites = sitesOf(from);
  if (!Number.isInteger(app) || app < 1) throw new Error('Say which app this website is for, for example: --site 4050 --app 1');
  let minute = 0, sends = 0, asks = 0, busy = 0;
  const mine = no => { if (Number(no) !== app) throw new Error(`This is only for app number ${app}`); };
  const about = (from, x) => { if (!isAddress(from)) throw new Error('Whose wallet is it?'); if (node.mine(from)) throw new Error('Not with a wallet of this node'); return { kind: x.now === true ? 'play' : 'call', from, app, amount: String(x.amount ?? '0'), data: String(x.data ?? ''), steps: x.steps === undefined ? undefined : Number(x.steps) }; };
  const answer = async (req, res) => {
    // Browsers say which website a page is from, and no page can change that. Without it, any page the owner visits could spend this node's postage.
    const origin = req.headers.origin, known = origin === undefined || near(origin) || sites.includes(origin);
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(known && origin && { 'access-control-allow-origin': origin }), vary: 'origin', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }); res.end(json(body)); };
    try {
      // (A picture or a link on some other page asks without saying where it's from, but browsers do say that it's another site.)
      if (origin === undefined && req.headers['sec-fetch-site'] === 'cross-site') return reply(403, { error: 'This node isn’t open to other websites' });
      if (!known) return reply(403, { error: `This node isn’t open to ${String(origin).slice(0, 100)}. Its owner can add it with --from` });
      if (req.method === 'OPTIONS') return reply(200, {});
      const now = Math.floor(Date.now() / 60_000); if (now !== minute) { minute = now; sends = asks = busy = 0; }
      if (++asks > ASKS) return reply(429, { error: 'Too busy. Try again in a minute' });
      const { pathname, searchParams: q } = new URL(req.url, 'http://localhost');
      if (req.method === 'GET') {
        if (pathname === '/app') return reply(200, { height: node.chain.height, ...node.appInfo(app) });
        if (pathname === '/view') { if (busy >= BUSY) return reply(429, { error: 'Too busy. Try again in a minute' }); const began = performance.now(); try { return reply(200, node.appView(app, q.get('data') ?? '', q.get('from'))); } finally { busy += performance.now() - began; } }
        if (pathname === '/balance') { const a = q.get('address'); if (!isAddress(a)) throw new Error('That isn’t an address'); return reply(200, { address: a, name: node.nameOf(a), balance: formatAmount(node.chain.balance(a) + node.chain.waitingSum(a)) }); }
        // What the app did lately, and why calls failed.
        if (pathname === '/events') return reply(200, node.chain.blocks.slice(-20).flatMap(b => (b.events ?? []).filter(e => e.app === app).map(e => ({ block: b.height, ...e }))));
        return reply(404, { error: 'Not found' });
      }
      if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] ?? '')) return reply(415, { error: 'Unsupported request' });
      let body = ''; for await (const x of req) { body += x; if (body.length > 6000) { res.setHeader('connection', 'close'); return reply(413, { error: 'Too large' }); } }
      let input; try { input = JSON.parse(body); } catch { /* not JSON */ } if (!input || typeof input !== 'object') return reply(400, { error: 'That request makes no sense' });
      // First what has to be signed, then the same thing with a signature. Nothing is kept in between.
      if (pathname === '/prepare') return reply(200, node.prepareOutside(about(input.from, input)));
      if (pathname === '/send') {
        const { op, sig } = input; if (op?.kind !== 'call' && op?.kind !== 'play') throw new Error('Only calls to the app can be sent here');
        mine(op.app); about(op.from, {}); if (++sends > SENDS) return reply(429, { error: 'Too busy. Try again in a minute' });
        await node.submitOutside({ op, sig }); return reply(200, { ok: true });
      }
      return reply(404, { error: 'Not found' });
    } catch (e) { if (res.headersSent) res.destroy(); else reply(400, { error: node.explain(e) }); }
  };
  const server = http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, answer); server.maxConnections = 200;
  return new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', () => ok(server)));
}
