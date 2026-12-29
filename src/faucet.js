// Gets free test SOL when this node runs low, from a public faucet made for programs.
// Only used on Solana's test network, and it sends nothing but the node's public test SOL address.
const URL = 'https://0tx.io/drip/v1/sol'; // how it works: https://0tx.io/drip/llms.txt
export const LOW = 0.05; // enough for about 10,000 posts, and what it takes to pass on old history
const HOUR = 3600;

/**
 * Ask once. Returns what happened and when it's fine to ask again (in seconds since 1970).
 * The faucet says how long to wait, and we wait at least that long. If it wants anything more
 * than an address, people can still use a faucet by hand.
 */
export async function requestSol(address, now, get = fetch) {
  const wait = (note, until, least = HOUR) => {
    const at = Date.parse(until ?? '') / 1000;
    return { ok: false, note, next: Math.min(now + 7 * 24 * HOUR, Math.max(now + least, Number.isFinite(at) ? at + 30 : 0)) };
  };
  let res, body;
  try {
    res = await get(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ devnet_address: address }), signal: AbortSignal.timeout(60_000), redirect: 'error' });
    let text = '';
    for await (const part of res.body) { text += Buffer.from(part).toString(); if (text.length > 20_000) throw new Error('too long'); }
    body = JSON.parse(text);
  } catch { return wait(res?.status === 429 ? 'the faucet is busy' : 'the faucet didn’t answer'); }
  if (typeof body !== 'object' || !body) return wait('the faucet didn’t answer');
  if (res.status === 200 && body.network === 'devnet' && body.devnet_address === address) return { ...wait(null, body.next_available_at), ok: true };
  if (body.error === 'delivery_pending') return { ...wait(null), ok: true }; // it's on its way
  if (body.error === 'banned') return wait('the faucet turned this node away', null, 7 * 24 * HOUR);
  return wait({ ip_limit: 'the faucet has a daily limit', recipient_limit: 'the faucet has a daily limit', hourly_cap: 'the faucet is out for now', sold_out_today: 'the faucet is out for today', out_of_stock: 'the faucet is out for now' }[body.error] ?? 'the faucet said no', body.next_available_at ?? body.resets_at);
}
