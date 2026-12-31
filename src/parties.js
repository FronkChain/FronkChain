// ORE Party: groups that mine ORE together, on ore.party. Read-only, and off until somebody turns it on,
// because looking a wallet up there tells that website the address and this computer's internet address.
// Everything it sends back is somebody else's text: only the fields below are kept, checked and cut to size.
import { isAddress } from './crypto.js';
import { decent } from './names.js';
import { partyPicOf } from './pictures.js';
const HOST = 'https://ore.party', FRESH = 60_000, BIG = 4_000_000;
/** The Hard Hat Collection is a party too, and each hard hat is a share in it. People collect these one by one, so they get a place of their own. */
const HATS = { slug: 'hardhatcollection', party: 'Bs1vKu1BVB7YQdCU1k2VQRVkjGr2W4zbvmqYbG9qXMce' };
const STATES = ['minting', 'mining', 'complete', 'dissolved', 'refunding', 'refunded'];

const whole = x => (Number.isSafeInteger(x) && x >= 0 ? x : null), amount = x => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 1e12 ? x : null);
const slugOf = x => (typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(x) ? x : null), addressOf = x => (typeof x === 'string' && isAddress(x) ? x : null);
const timeOf = x => { const t = typeof x === 'string' ? Date.parse(x) : NaN; return Number.isFinite(t) ? Math.round(t / 1000) : null; };
/** Plain words, without line breaks, invisible signs or text that runs backwards. `hidden` is what stands in for offensive ones, or null to leave them. */
export function plain(x, most = 40, hidden = 'Name hidden') {
  if (typeof x !== 'string') return null;
  const t = x.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\p{M}{3,}/gu, '').replace(/\s+/g, ' ').trim();
  if (!t) return null; if (hidden !== null && !t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every(decent)) return hidden;
  return [...t].length > most ? [...t].slice(0, most - 1).join('') + '…' : t;
}
const assetsOf = a => ({ sol: amount(a?.sol), unrefined: amount(a?.unrefinedOre), refined: amount(a?.refinedOre) });
function partyOf(p) {
  if (!p || typeof p !== 'object') return null;
  const slug = slugOf(p.slug);
  return { name: plain(p.name) ?? (p.private === true ? 'Private party' : 'Party without a name'), slug, pic: partyPicOf(p.imageUrl), id: addressOf(p.miningPda) ?? addressOf(p.party) ?? slug, vault: addressOf(p.vault), private: p.private === true, status: STATES.includes(p.status) ? p.status : null, ...assetsOf(p.assets), supply: whole(p.supply), minted: whole(p.minted), price: amount(p.mintPriceSol), closes: timeOf(p.mintClosesAt), made: timeOf(p.createdAt), owned: whole(p.nftsOwned) };
}
const tilesOf = x => (Array.isArray(x) ? x.filter(n => Number.isInteger(n) && n >= 0 && n < 25).slice(0, 25) : []);
function roundOf(r) {
  if (!r || typeof r !== 'object' || !/^\d{1,12}$/.test(String(r.roundId))) return null;
  return { id: String(r.roundId), sol: amount(r.solDeployed), tiles: tilesOf(r.squares).length || whole(r.squares), won: r.won === true, waiting: r.pending === true, solo: r.solo === true, lode: r.wonMotherlode === true, ore: amount(r.oreWon) };
}
function detailOf(d) {
  const p = partyOf(d), g = d?.miningLog, s = d?.strategy; if (!p) throw new Error('ORE Party sent something else than a party');
  return {
    ...p, deploy: amount(d.assets?.recentAvgDeployLamports) ? d.assets.recentAvgDeployLamports / 1e9 : null, shares: whole(d.nftsOutstanding), holders: (Array.isArray(d.holders) ? d.holders : []).slice(0, 500).map(h => ({ name: plain(h?.username, 24), address: addressOf(h?.wallet), owned: whole(h?.nftsOwned) })).filter(h => h.owned).sort((a, b) => b.owned - a.owned),
    plan: s && typeof s === 'object' ? { solo: whole(s.soloTiles), split: whole(s.splitTiles), sol: amount(s.solPerRound) } : null,
    log: g && typeof g === 'object' ? { rounds: whole(g.totalRounds), wins: whole(g.wins), solo: whole(g.soloWins), lode: whole(g.motherlodeWins), ore: amount(g.oreWon), rows: (Array.isArray(g.rows) ? g.rows : []).slice(0, 30).map(roundOf).filter(Boolean) } : null,
  };
}

export class Parties {
  constructor({ on = false, faces = false, save = () => {}, get = fetch, now = () => Date.now() } = {}) { Object.assign(this, { on: on === true, faces: faces === true, save, get, now, kept: new Map(), rest: 0 }); }
  turn(on) { this.on = on === true; this.kept.clear(); this.save({ on: this.on, faces: this.faces }); return { on: this.on }; }
  /** Only the pictures of Hard Hats that people here show as their own. For those it doesn't have to know who's looking, or at whom. */
  turnFaces(on) { this.faces = on === true; this.save({ on: this.on, faces: this.faces }); return { on: this.faces }; }
  /** One question, remembered for a minute. After a refusal it leaves ORE Party alone for a while and shows what it had. */
  async ask(path, tidy, allowed = this.on) {
    if (!allowed) throw new Error('ORE Party is turned off');
    const had = this.kept.get(path); if (had && this.now() - had.at < FRESH) return had.got ?? had.value;
    if (this.now() < this.rest) { if (had) return had.value; throw new Error('ORE Party asked for a break. Try again in a minute'); }
    const got = (async () => {
      const res = await this.get(HOST + path, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) return null;
      if (res.status !== 200) { if (res.status === 429 || res.status >= 500) this.rest = this.now() + Math.min(600, Math.max(60, Number(res.headers?.get?.('retry-after')) || 0)) * 1000; throw new Error(res.status === 429 ? 'ORE Party asked for a break. Try again in a minute' : 'ORE Party didn’t answer properly. Try again in a minute'); }
      const parts = []; let size = 0; for await (const part of res.body) { size += part.length; if (size > BIG) throw new Error('ORE Party sent far too much'); parts.push(Buffer.from(part)); }
      let x; try { x = JSON.parse(Buffer.concat(parts).toString()); } catch { throw new Error('ORE Party sent something unreadable'); }
      return tidy(x);
    })();
    const entry = { at: this.now(), got, value: had?.value }; this.kept.delete(path); this.kept.set(path, entry); if (this.kept.size > 60) this.kept.delete(this.kept.keys().next().value);
    try { const value = await got; Object.assign(entry, { value, got: null, seen: this.now() }); return value; }
    catch (e) {
      if (had?.value !== undefined) { Object.assign(entry, { got: null, seen: had.seen }); return had.value; }
      this.kept.delete(path); throw /^ORE Party/.test(e.message) ? e : new Error('ORE Party can’t be reached right now');
    }
  }
  /** The picture of one hard hat, as its NFT says. They never change, so one look is enough. */
  async hatPic(no) {
    if (!(this.on || this.faces) || !Number.isInteger(no) || no < 0 || no > 100_000) return null; const had = (this.hats_ ??= new Map()).get(no); if (had) return had;
    const pic = await this.ask(`/api/nft/${HATS.party}/${no}`, x => partyPicOf(x?.image), true).catch(() => null); if (pic) { this.hats_.set(no, pic); if (this.hats_.size > 600) this.hats_.delete(this.hats_.keys().next().value); } return pic;
  }
  /** The name of a party's picture, from the list or its own page. */
  pic(slug) { return this.on ? this.kept.get('/api/parties')?.value?.find(p => p.slug === slug)?.pic ?? this.kept.get(`/api/parties/${slug}/mining?limit=30`)?.value?.pic ?? null : null; }
  all() { return this.ask('/api/parties', x => (Array.isArray(x?.parties) ? x.parties : []).slice(0, 500).map(partyOf).filter(p => p?.slug && !p.private)); }
  async detail(id) {
    if (!isAddress(id) && !slugOf(id)) throw new Error('That isn’t a party');
    // A party's own page leaves out its picture, price and number of shares, which the list has.
    const p = await this.ask(`/api/parties/${id}/mining?limit=30`, detailOf); if (!p || (p.pic && p.slug && p.price && p.supply)) return p;
    const q = (await this.all().catch(() => null))?.find(x => x.slug === id || x.id === id || (p.slug ? x.slug === p.slug : p.id && x.id === p.id)); return q ? { ...p, slug: p.slug ?? q.slug, pic: p.pic ?? q.pic, price: p.price ?? q.price, supply: p.supply ?? q.supply, minted: p.minted ?? q.minted } : p;
  }
  async view(address) {
    if (!this.on) return { on: false };
    if (address && !isAddress(address)) throw new Error('That isn’t a Solana address');
    const [all, own] = await Promise.all([this.all(), address ? this.ask(`/api/wallets/${address}/parties`, x => ({ name: plain(x?.username, 24), parties: (Array.isArray(x?.parties) ? x.parties : []).slice(0, 200).map(partyOf).filter(p => p?.owned) })) : null]);
    const known = new Map(all.map(p => [p.id, p])), mine = (own?.parties ?? []).map(p => { const q = known.get(p.id); return { ...p, pic: p.pic ?? q?.pic ?? null, price: p.price ?? q?.price ?? null, supply: q?.supply ?? null, minted: q?.minted ?? null }; }), worn = mine.find(p => p.slug === HATS.slug);
    // Which ones they are. Without that it still says how many.
    const numbers = worn ? await this.ask(`/api/wallets/${address}/nfts`, x => (Array.isArray(x?.nfts) ? x.nfts : []).slice(0, 2000).filter(n => n?.party === HATS.party).map(n => whole(Number(n.tokenNumber))).filter(n => n !== null).sort((a, b) => a - b)).catch(() => null) : null;
    return { on: true, address: address || null, name: own?.name ?? null, mine: address ? mine.filter(p => p !== worn) : null, hats: worn ? { ...worn, numbers: numbers ?? [] } : null, all, seen: Math.round((this.kept.get('/api/parties')?.seen ?? this.now()) / 1000) };
  }
}
