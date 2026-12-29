// A Solana server of your own, next to the public one. Its address usually has a private key in it, so it stays in
// the data folder: the page, the log and error messages only ever get the name of the server.
import { BOARD_ADDRESS, ORE_PROGRAM, textOf } from './ore.js';

/** The first block of each network says which one it is. */
const NETWORKS = { '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet', EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: 'devnet', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY': 'testnet' };
const HOME = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/;

/** The address as we'll use it, or a reason why not. */
export function cleanServer(text) {
  let url;
  text = String(text ?? '').trim();
  if (!text || text.length > 400 || /[\s,]/.test(text)) throw new Error('Paste one server address, starting with https://');
  try { url = new URL(text); } catch { throw new Error('Paste one server address, starting with https://'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && HOME.test(url.hostname))) throw new Error('The address has to start with https://, or your key could be read along the way');
  if (url.username || url.password || url.hash) throw new Error('That address has something in it that doesn’t belong in one');
  return url.href;
}
export const hostOf = server => { try { return new URL(server).host; } catch { return 'a server'; } };

/** One question, one answer, no second tries. */
async function ask(server, method, params = []) {
  let res;
  try { res = await fetch(server, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) }); } catch { throw new Error(`Can’t reach ${hostOf(server)}. Check the address`); }
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`The server ${hostOf(server)} refused. Check that the whole address is there, with your key`), { refused: true });
  if (res.status === 429) throw new Error(`The server ${hostOf(server)} is busy, or this month’s allowance is used up. Try again later`);
  let body = null;
  try { body = JSON.parse(await textOf(res, 8_000_000)); } catch { /* not Solana */ }
  if (body?.error) throw Object.assign(new Error(`The server ${hostOf(server)} can’t answer that`), { refused: true });
  if (!res.ok || body?.result === undefined) throw new Error(`The server ${hostOf(server)} doesn’t answer like a Solana server`);
  return body.result;
}

/** Which network a server is for, and whether it can do what we need there. */
export async function tryServer(server, { ore, posts, inbox }) {
  const network = NETWORKS[await ask(server, 'getGenesisHash')], uses = [...(network === ore ? ['ore'] : []), ...(network === posts ? ['posts'] : [])];
  if (!network || !uses.length) throw new Error(`The server ${hostOf(server)} is for ${network ? `Solana’s ${network}` : 'another network'}. FronkChain needs one for ${[...new Set([ore, posts])].join(' or ')}`);
  let photos = true;
  if (uses.includes('ore')) {
    if ((await ask(server, 'getAccountInfo', [BOARD_ADDRESS, { encoding: 'base64' }]))?.value?.owner !== ORE_PROGRAM) throw new Error(`The server ${hostOf(server)} doesn’t know ORE`);
    // Some free plans leave this one out. It finds nothing here, so it's a light one.
    try { await ask(server, 'getProgramAccounts', [ORE_PROGRAM, { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, filters: [{ dataSize: 40 }] }]); } catch (e) { if (!e.refused) throw e; photos = false; }
  }
  await ask(server, 'getSignaturesForAddress', [uses.includes('posts') ? inbox : BOARD_ADDRESS, { limit: 1 }]);
  return { uses, photos };
}
