// A running node: follows ORE and the inbox, makes blocks and checks when it's picked,
// and serves the wallet to this computer only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { isAddress, isWeak, newKey, sign } from './crypto.js';
import { OLD_GAMES } from './movein.js';
import * as P from './prices.js';
import * as GS from './gamesettings.js';
import { GAMES_NEWS } from './gamesnews.js';
import { BIG_POST_BYTES, Chain, decodePost, drawSeveral, SHELVES, FIELDS, genuine, electMiner, encodePost, formatAmount, agreeValid, inboxAddress, makeAgree, makeBlocks, makeConsent, makeProof, agreeSigned, MIN_LOCK, makeCheck, makeSwiftBlocks, MAIL_LIFE, MOVE_SAFE, MOVE_TIME, UNIT, opId, makeOp, MILESTONE, RETIRE_AT, MAX_SUPPLY, opText, parseAmount, FEE, together, unbundle } from './chain.js';
import * as checkpoint from './checkpoint.js';
import * as copies from './copies.js';
import { climb, land, stepOf, stepsAfter } from './climb.js';
import { Ledger } from './ledger.js';
import { tally } from './ore.js';
import { cleanName, nameKey } from './names.js';
import { away } from './phone.js';
import { deedsOf, iconOf, iconsOf, ICONS, ORE_ICON, ORE_NEEDED, checkPixels, CHRISTEN_PRICE, cleanText, covered, flaggers, FULL, hunger, LOOSE, MAX_PIXELS, MEAL, MEAL_PRICE, leastStep, petName, pixelStep, PLAY_KINDS, quote, readPixel, readPost, REPLY_PRICE, SIDE, SOCK_MEALS, TEXT_CHARS, TOPIC_PRICE, WEEK, waters } from './play.js';
import { APP_COLLECTION, baitName, BOARD, CAST_LIFE, chances, covers, dayLeft, FISH_KINDS, formatWeight, POND_PRICE, hasSeen, HHC, BLOBBY, HAWG, MERMAID, JUNK, MYTHIC, MYTHICS, NEAR, OWN, seasonLeft, seasonNow, SHIBA, WEAR, MAX_ROD, prizesOf, RARITY, readRecord, SPECIES, SPOTS, baitRoom, fishName, inTank, tankRoom, tackleName, tankOf, WEATHER, worst } from './fishing.js';
import { active, drawing, frozen, layOf, matchup, MONSTERS, movePrice, NEW, record, sideOf, SIDES, tilesOf, TURN_BLOCKS, turnBlocks, whyNot } from './battle.js';
import { matchup as firstMatchup } from './battle1.js';
import { LOW, requestSol } from './faucet.js';
import { OreNames } from './orenames.js';
import { KEPT as ROUNDS_KEPT, Mining } from './mining.js';
import { Faces, faceName, hogOf, LOOK } from './faces.js';
import { Parties } from './parties.js';
import { cutList, labelOf, ownersText, shareIn, sharesAt, votedText } from './shares.js';
import { OreChat, STICKERS } from './orechat.js';
import { Pictures } from './pictures.js';
import { newVault, seal, stretch, unseal } from './vault.js';
import { lockUp, open as openBackup } from './backup.js';
import { makeBeat, readBeat } from './device.js';
import * as history from './history.js';
import { gather, rebuild } from './lookup.js';
import { foodName, prepareRanch, RANCH_KINDS, boutView, fronklingView, raceView, ranchCard, ranchNeeds, ranchNews, ranchNotices, ranchResults, ranchSoon, ranchView } from './ranchview.js';
import { cupCard, cupNotices, cupView, prepareChampion } from './cupview.js';
import { asCall, dressed, sameGames, isGame, seen, shownBlock, suiteOf } from './suite.js';
import * as rules from './fronkonomy.js';
import { farmLevel, fishWay, RODS_AT } from './levels.js';
import { isCounted, kindOfFish, LOT, lotName, lotOf, roomFor, roomTaken, spare } from './trophies.js';
import * as farm from './farm.js';
import * as apps from './apps.js';
import { cleanServer, hostOf, tryServer } from './servers.js';
import { bagOf, charmOf, goodDay, PLACES, prepareTrip, TRIP_KINDS, tripView } from './trips.js';
import { canHelp, growingFields, helpNotices, prepareVillage, THINGS, thing, VILLAGE_KINDS, villageView } from './village.js';
import { farmCard, farmNews, farmNotices, farmResults, farmView, hatOf, kitchenView, MARKET_NEWS, marketView, mealName, soldName } from './farmview.js';
const { BUNDLE } = history;
import { Invites } from './invites.js';
import { cannot, DEVICE, download, released, stage, undone } from './updater.js';
import { compare, DOWNLOAD, encodeNotice, encodePin, LASTS, makeNotice, makePin, readNotice, readPin } from './update.js';

const QUEUE = 5000, PER_SENDER = 200, UNFUNDED = 500; // transfers kept waiting
const PACK = 200, KEEP = 100; // squeeze history in batches of 200 blocks, leaving the newest 100 as they are
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const LATE = 120; // seconds a post may be listed late and still be worth going back for
const CALM = 20_000; // milliseconds between two looks at ORE's board when its round has a while to go
const BUSY = 30; // seconds without a new piece of a checkpoint after which whoever was posting it must have stopped
const STILL = 8; // seconds after betting closes in which ORE never starts the next round (the soonest in 94 rounds was 11)
const SHOW = 200; // blocks the explorer covers
const RESTS = ['devnet', 'test', 'demo'];
const SHARE_TURN = 3 * 3600, SHARE_FOR = 6000; // seconds each has for posting a part of the whole ledger, and for how many blocks that's worth doing
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAILY = 1100;   // blocks: about a day
const JOURNAL = 3 * DAILY + 100;
/** What came out of one cast, with everything's name. */
const asCaught = (x, height, time) => ({ ...x, height, time, spot: SPOTS[x.spot].name, junk: JUNK[x.junk], ...(x.species !== undefined && { name: fishName(x), rarity: SPECIES[x.species].rarity, size: formatWeight(x.weight) }) });
const castRow = ({ height, name, size, points, junk, boon, near, won, spot, tile, wide, species, shiny }) => ({ height, name, shiny, species, tier: SPECIES[species]?.rarity ?? null, size, points, junk, spot, square: won ?? null, own: tile ?? null, wide: !!wide, hit: tile !== undefined && won != null ? (won === tile ? 'own' : covers(tile, wide).includes(won) ? 'near' : null) : boon ? (near ? 'near' : 'own') : null });
const BIG_SALE = 50n * UNIT; // makes the newspaper's front page
const CLOSES = 7;       // days whose last block we remember. The full history has all of them
const DAY_POTS = { cup: 'the season’s cup on the ranch', fishpot: 'the fishing pot', fightpot: 'the battle pot', harvestpot: 'the harvest pot', seasonpot: 'the fishing season’s pot', growpot: 'the farm season’s pot' };
/** Newspapers, like days on the chain, go from 0:00 UTC to 0:00 UTC. */
const dateOf = time => Math.floor(time / 86_400);
/** Whether a battle move knocked out the other side's monster. */
const scored = x => (x.down ? x.down.includes(1 - x.side) : x.fainted.includes(x.foe));
/** What else a battle move did, in words. */
function told(x) {
  const me = MONSTERS[x.monster].name, foe = MONSTERS[x.foe].name, gone = x.down?.includes(1 - x.side), us = SIDES[x.side], them = SIDES[1 - x.side], own = x.down?.includes(x.side);
  const SAY = { rage: 'Its next full hit is doubled', shield: 'It’s shielded', under: 'It went underground', dirt: `${foe} was underground, so it hit dirt`, stole: `It stole what ${foe} had going`, toast: 'It lands in two turns', hot: 'It overheated', wind: `${us} has a tailwind`, trap: `The floor is sharp for ${them}’s next monster`, rest: 'Now it has to rest a turn', shine: 'It’s shiny again',
    burn: gone ? null : `${foe} is burned`, haunt: gone ? null : `${foe} is haunted`, ice: gone ? null : 'Two rows of the board are closed for a turn', holes: gone ? null : `${foe}’s defense has holes in it`, jam: gone ? null : `${foe}’s last move crashed`, asleep: `${foe} fell asleep and misses a turn`, fetching: `${foe} is resting, so ${me} goes again`, drag: `${foe} dragged it down`, dragged: 'It dragged the winner down with it',
    level: 'Both now have the same share of their health', seed: gone ? null : `A seed took root in ${foe}`, numb: gone ? null : `${foe} went numb, and heals only half as much`, tooth: gone ? null : `${foe} lost a tooth, and hits softer from now on`,
    encore: gone ? null : `${foe} has to do its last move again`, loading: gone ? null : `${foe} is still loading, and misses a turn`, aim: 'It took aim', heard: `Now it knows where ${foe} is`, again: 'It gets another go', returned: gone ? null : `Everything that was wrong with it is now ${foe}’s`,
    rotted: 'What should have hurt turned into compost, and into health', toomany: 'That was one drink too many', dizzy: 'It was so dizzy that it hit itself', paidback: 'It paid back what it had saved', ringing: 'The alarm went off', broken: `${foe}’s chain broke`,
    spores: `It breathed in ${foe}’s spores`, back: 'Somebody came back from the dead', kept: 'It can’t faint before its best-before date', mate: 'Checkmate', reloaded: 'Three new bullets', wish: 'It blew out its candles', hotburn: 'The burn made it worse', pops: `${x.tile % 5 + 1} ${x.tile % 5 ? 'pops' : 'pop'}` };
  return [x.copied !== undefined ? `It copied ${MONSTERS[x.foe].moves[x.copied].name}` : null, ...x.notes.map(n => (own && ['rage', 'shield', 'under', 'rest', 'shine', 'aim', 'heard', 'reloaded'].includes(n) ? null : SAY[n])), x.toasted ? `The toast landed on it for ${x.toasted}` : null].filter(Boolean).join('. ') || null;
}
const KEPT = 10;        // of each kind of fish, the biggest ones that a wallet here caught
const LINES = 100;                // casts somebody can line up at once
const spell = s => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} minute${Math.round(s / 60) > 1 ? 's' : ''}` : s < 172_800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86_400)} days`);
/** What's said while ORE's rounds have stopped. */
const HOLDS = {
  idle: 'ORE is waiting for somebody to mine. FronkChain goes on with its next round', over: 'ORE’s round is over, but it hasn’t drawn a winner yet. FronkChain goes on as soon as it does',
  gone: 'ORE isn’t where it used to be, so FronkChain waits. It may take an update', unclear: 'ORE’s last round can’t be read yet. FronkChain waits until it can, and never guesses',
  solana: 'Solana has stopped for now, and ORE with it. FronkChain goes on when they do', server: 'Solana’s server isn’t answering. Your node keeps trying',
};
const QUIET = 3 * MILESTONE; // blocks a restored wallet has to be silent elsewhere before it signs here
const SPARE = 100_000n; // 0.1 FRONK of the rewards stays free when they're locked, for fees
const GATHER = 900; // ms to wait for more actions that can share a post
const SIGNING = new Set(['block', 'fees', 'check', 'agree', 'maker']); // what a node earns itself, as opposed to mining
/** Compares secrets without giving away how much of a guess was right. */
const same = (a, b) => { const h = x => crypto.createHash('sha256').update(String(x ?? '')).digest(); return typeof a === 'string' && crypto.timingSafeEqual(h(a), h(b)); };
const json = v => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));
/** Which place somebody has by points, or null without any. */
const placeIn = (l, a) => { const n = l.find(x => x[0] === a)?.[1] ?? 0; return n ? l.filter(x => x[1] > n).length + 1 : null; };
/** What a line about a newer kind of action needs to say. */
const extras = op => ({ app: op.app || undefined, pet: op.pet, turn: op.turn, monster: op.monster, move: op.move, post: op.post, on: op.on, parent: op.parent, text: op.text, squares: op.pixels?.length, spot: SPOTS[op.spot]?.name, bait: op.kind === 'bait' ? baitName(op.bait) : op.bait ? tackleName(op.bait) : undefined, level: op.level, count: op.count, times: op.times, fish: ['givefish', 'release'].includes(op.kind) ? op.fish : undefined, icon: ICONS[op.icon], no: op.kind === 'face' ? op.no : undefined, ...farmExtras(op) });
/** What the newest actions were about, in words. */
const farmExtras = op => (op.kind === 'farm' ? { plots: op.planted === null ? undefined : op.planted ?? farm.plotsIn(op.mask).length, some: op.planted === null || undefined, crop: op.crop === farm.NOTHING ? null : farm.CROPS[op.crop].name } : op.kind === 'compost' || op.kind === 'rent' ? { field: op.field + 1 } : op.kind === 'cook' ? { crops: [op.first, op.second, op.third].map(farm.cropName), pan: op.fish === farm.NOTHING ? null : SPECIES[op.fish].name, trophy: op.trophy || null }
  : op.kind === 'sell' ? { goods: op.what === LOT ? lotOf(op.item).kind : farm.GOODS[op.what], ...(op.what === LOT && { batch: lotName(`${op.item}:${op.many}`) }), ask: formatAmount(BigInt(op.price)), item: op.item } : op.kind === 'accept' ? { listing: op.listing, ask: formatAmount(BigInt(op.price)) } : ['buy', 'unsell', 'offer', 'unoffer'].includes(op.kind) ? { listing: op.listing } : op.kind === 'bid' ? { auction: op.auction } : op.kind === 'wear' ? { hat: op.hat } : RANCH_KINDS.includes(op.kind) ? { id: op.id, egg: op.egg, stat: op.stat, ate: op.kind === 'nourish' ? foodName(op) : undefined } : op.kind === 'heap' ? { field: op.field + 1, list: said(op.list) } : op.kind === 'gift' || op.kind === 'pack' ? { list: said(op.list) } : op.kind === 'charm' || op.kind === 'combine' ? { charm: op.charm ? charmOf(op.charm)?.name : null, id: op.id } : op.kind === 'order' ? { order: op.order + 1 } : op.kind === 'putup' ? { thing: THINGS[op.thing]?.name } : {});
const said = l => l.slice(0, 4).map(([c, n]) => { try { return `${n} × ${thing(c)}`; } catch { return ''; } }).filter(Boolean).join(', ') + (l.length > 4 ? ' and more' : '');
/** What brings somebody FRONK without them doing anything in that block. These get a line of their own in the activity. */
const HAT_SOON = 900; // seconds before the end of the hat auction in which the bell says so
const ASIDE = ['looking up ORE', 'looking up ORE names', 'looking up Hard Hats', 'looking up party shares', 'passing on the history', 'filling in older blocks'], PASSING = /^Solana RPC \w+ failed/; // jobs that nobody waits for, and trouble that passes
const INCOME = ['fishpot', 'fightpot', 'seasonpot', 'harvestpot', 'growpot', 'sold', 'outbid', 'offerback', 'raced', 'fought', 'cup', 'champion'], earns = e => INCOME.includes(e.type) && e.amount !== '0';
const incomeRow = (e, address, nameOf) => ({ kind: e.type, from: address, amount: formatAmount(BigInt(e.amount)), ...(e.by && { to: e.by, toName: nameOf(e.by) }), ...(e.type === 'outbid' && { auction: e.no }), ...(e.type === 'offerback' && { listing: e.listing, why: e.why }), ...(e.type === 'sold' && { goods: soldName(e).name }), ...(e.place && { place: e.place }) });
const reviveOp = op => ({ ...op, amount: BigInt(op.amount) });
const revivePost = p => (p.op ? { ...p, op: reviveOp(p.op) } : p.ops ? { ...p, ops: p.ops.map(reviveOp) } : p);

export class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* not ours to change */ } // nobody else on this computer needs to look
    this.dir = dir;
  }
  file(name) { return path.join(this.dir, name); }
  read(name, fallback) {
    return fs.existsSync(this.file(name)) ? JSON.parse(fs.readFileSync(this.file(name), 'utf8')) : fallback;
  }
  write(name, value) {
    this.replace(name, json(value));
  }
  /** Make sure it's really on the disk before swapping it in, so a power cut can't leave an empty file. */
  replace(name, content) {
    const fd = fs.openSync(this.file(name + '.tmp'), 'w', 0o600);
    try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(this.file(name + '.tmp'), this.file(name));
  }
  /** Two nodes sharing one folder would ruin each other's files. */
  lock() {
    const holder = fs.existsSync(this.file('running')) ? Number(fs.readFileSync(this.file('running'), 'utf8')) : 0;
    if (holder && holder !== process.pid) {
      let alive = true;
      try { process.kill(holder, 0); } catch (e) { alive = e.code === 'EPERM'; }
      // After a crash the computer may give that number to another program, so a running node also keeps the file fresh.
      if (Date.now() - fs.statSync(this.file('running')).mtimeMs > 90_000) alive = false;
      if (alive) throw new Error('FronkChain is already running from this folder. If you are sure it is not, delete the file called running in the data folder');
    }
    fs.writeFileSync(this.file('running'), String(process.pid));
    setInterval(() => { try { const now = new Date(); fs.utimesSync(this.file('running'), now, now); } catch { /* the folder is gone */ } }, 30_000).unref();
    process.on('exit', () => { try { if (Number(fs.readFileSync(this.file('running'), 'utf8')) === process.pid) fs.unlinkSync(this.file('running')); } catch { /* gone already */ } });
  }
  wallets() {
    let w = this.read('wallets.json', []);
    if (!w.length) { w = [{ name: 'My wallet', ...newKey() }]; this.write('wallets.json', w); }
    return w;
  }
  /** The archive holds every input, so replaying it re-checks the whole history. */
  replay(genesis, onBlock = () => {}) {
    let chain = new Chain(genesis), cursor, joined = null;
    let i = 0;
    const saved = this.savedState(genesis);
    if (saved) ({ chain, cursor } = saved);
    const use = line => {
      let rec;
      try {
        i++;
        rec = JSON.parse(line);
        if (rec.chain !== chain.id) throw new Error('it belongs to a different FronkChain');
        if (rec.round && BigInt(rec.round.id) < chain.nextRound) return; // packed twice, if we were interrupted
        if (rec.checkpoint && i === 1) {
          const from = checkpoint.restore(genesis, Buffer.from(rec.checkpoint, 'base64'));
          joined = { height: from.chain.height, by: rec.by, why: rec.why ?? 'founder' };
          if (!saved) ({ chain, cursor } = from);
          return;
        }
        chain.step(rec.round, rec.posts.map(revivePost));
        if (chain.fingerprint !== rec.fingerprint) throw Object.assign(new Error('its fingerprint is wrong'), { redo: rec.round });
        cursor = rec.cursor;
        onBlock(chain, cursor);
      } catch (e) { throw Object.assign(new Error(`Entry ${i} of the history in ${this.dir} is no good: ${e.message}`), { redo: e.redo ?? (/by an older version/.test(e.message) ? rec.round : undefined) }); }
    };
    for (const name of this.packs()) zlib.brotliDecompressSync(fs.readFileSync(path.join(this.file('history'), name))).toString().split('\n').filter(Boolean).forEach(use);
    this.lines().forEach(use);
    return { chain, cursor, joined };
  }
  /**
   * Every hundred blocks the whole ledger is saved, so starting up doesn't mean replaying
   * everything since the beginning. Uses one old enough to still show the last 200 blocks.
   */
  states() {
    if (!fs.existsSync(this.file('states'))) return [];
    return fs.readdirSync(this.file('states')).flatMap(n => (/^\d+\.br$/.test(n) ? [Number(n.slice(0, -3))] : [])).sort((a, b) => b - a);
  }
  savedState(genesis) {
    const lines = this.lines();
    let last;
    try { last = lines.length && JSON.parse(lines.at(-1)); } catch { return null; } // half-written
    if (!last?.round) return null;
    const tip = Number(BigInt(last.round.id) - BigInt(genesis.startRound)) + 1;
    for (const height of this.states().filter(h => h <= tip - SHOW)) {
      try {
        const got = checkpoint.restore(genesis, fs.readFileSync(path.join(this.file('states'), `${height}.br`)));
        if (got.chain.height === height) return got;
      } catch { /* try an older one, or replay it all */ }
    }
    return null;
  }
  saveState(chain, cursor) {
    fs.mkdirSync(this.file('states'), { recursive: true });
    const put = bytes => {
      this.replace(path.join('states', `${chain.height}.br`), bytes);
      const all = this.states(), copy = all.find(h => h % copies.SPARSE === 0); // that one until everybody can have it (see passLedger in the node)
      for (const h of all.slice(5)) if (h !== copy) fs.unlinkSync(path.join(this.file('states'), `${h}.br`));
    };
    if (!copies.crowded(chain)) { put(checkpoint.capture(chain, cursor, true)); return; }
    // With many people that takes seconds, so it's done bit by bit while the node goes on.
    const still = this.undone ??= { n: 0 }, n = still.n; copies.save(chain.sketch(), cursor).then(bytes => { if (still.n === n) put(bytes); }).catch(() => { /* the next one will do */ });
  }
  dropStates(from) { (this.undone ??= { n: 0 }).n++; for (const h of this.states()) if (h >= from) fs.unlinkSync(path.join(this.file('states'), `${h}.br`)); }
  /** Explorer details for blocks from before this node's checkpoint. */
  olderBlocks(genesis) {
    const map = new Map();
    const add = b => map.set(b.height, b);
    if (fs.existsSync(this.file('older-blocks.jsonl'))) {
      for (const l of fs.readFileSync(this.file('older-blocks.jsonl'), 'utf8').split('\n')) { try { add(checkpoint.parse(l)); } catch { /* half-written line */ } }
    } else { // a history this node set aside when it skipped ahead has them ready-made
      for (const name of fs.readdirSync(this.dir).filter(n => n.startsWith('old-history-before-block-'))) {
        try { new Store(this.file(name)).replay(genesis).chain.blocks.forEach(add); } catch { /* not usable */ }
      }
      if (map.size) this.saveOlder([...map.values()]);
    }
    return map;
  }
  /** A short account of each block, for the newspaper and the bell. */
  journal() {
    const map = new Map();
    if (fs.existsSync(this.file('journal.jsonl'))) for (const l of fs.readFileSync(this.file('journal.jsonl'), 'utf8').split('\n')) { try { const e = JSON.parse(l); map.set(e.h, e); } catch { /* half-written line */ } }
    const top = Math.max(0, ...map.keys());
    for (const h of map.keys()) if (h <= top - JOURNAL) map.delete(h);
    if (map.size) this.replace('journal.jsonl', [...map.values()].map(e => json(e) + '\n').join(''));
    return map;
  }
  addJournal(entries) { if (entries.length) fs.appendFileSync(this.file('journal.jsonl'), entries.map(e => json(e) + '\n').join('')); }
  saveOlder(blocks) { fs.appendFileSync(this.file('older-blocks.jsonl'), blocks.map(b => checkpoint.text(b) + '\n').join('')); }
  /** Histories set aside when this node skipped ahead, and explorer details nobody can see any more. */
  tidy(blocks) {
    for (const name of fs.readdirSync(this.dir).filter(n => n.startsWith('old-history-before-block-'))) { try { new Store(this.file(name)).squeeze(true); } catch { /* leave it as it is */ } }
    if (fs.existsSync(this.file('older-blocks.jsonl'))) this.replace('older-blocks.jsonl', blocks.map(b => checkpoint.text(b) + '\n').join(''));
  }
  packs() { return fs.existsSync(this.file('history')) ? fs.readdirSync(this.file('history')).filter(n => n.endsWith('.br')).sort() : []; }
  lines() { return fs.existsSync(this.file('archive.jsonl')) ? fs.readFileSync(this.file('archive.jsonl'), 'utf8').split('\n').filter(Boolean) : []; }
  /** Squeeze older blocks to about a twentieth of the size. */
  squeeze(all = false) {
    const lines = this.lines(), count = all ? lines.length : PACK;
    if (!lines.length || (!all && lines.length < PACK + KEEP)) return;
    fs.mkdirSync(this.file('history'), { recursive: true });
    const { BROTLI_PARAM_QUALITY: quality, BROTLI_PARAM_LGWIN: window } = zlib.constants;
    const bytes = zlib.brotliCompressSync(lines.slice(0, count).join('\n'), { params: { [quality]: 9, [window]: 24 } });
    const target = path.join(this.file('history'), String(this.packs().length + 1).padStart(6, '0') + '.br');
    fs.writeFileSync(target + '.tmp', bytes);
    fs.renameSync(target + '.tmp', target);
    fs.writeFileSync(this.file('archive.tmp'), lines.slice(count).map(l => l + '\n').join(''));
    fs.renameSync(this.file('archive.tmp'), this.file('archive.jsonl'));
  }
  /**
   * Replay, but if this node was updated after a rule change it should have had already,
   * drop the blocks it made under the old rules and let them be worked out again.
   */
  recover(genesis, onBlock, log) {
    try { return this.replay(genesis, onBlock); } catch (e) {
      const round = e.redo && this.lines().find(l => { try { return JSON.parse(l).round?.id === e.redo.id; } catch { return false; } });
      if (/different FronkChain/.test(e.message)) throw e;
      if (!round || BigInt(e.redo.id) - BigInt(genesis.startRound) + 1n < BigInt(new Chain(genesis).agreeFrom)) {
        log(`${e.message}. Setting it aside and reading the chain again from Solana. Your wallets are not affected`);
        this.setAside();
        return this.replay(genesis, onBlock);
      }
      const lines = this.lines(), at = lines.indexOf(round);
      fs.copyFileSync(this.file('archive.jsonl'), this.file('archive-before-update.jsonl'));
      fs.writeFileSync(this.file('archive.tmp'), lines.slice(0, at).map(l => l + '\n').join(''));
      fs.renameSync(this.file('archive.tmp'), this.file('archive.jsonl'));
      for (const l of lines.slice(at)) this.saveRound(JSON.parse(l).round);
      this.dropStates(Number(BigInt(e.redo.id) - BigInt(genesis.startRound)) + 1);
      log(`Redoing ${lines.length - at} blocks under the current rules`);
      return this.replay(genesis, onBlock);
    }
  }
  /** Start over with reading the chain. Keeps the old files, and never touches wallets or what they've signed. */
  setAside() {
    const aside = this.file(`old-history-set-aside-${Date.now()}`);
    fs.mkdirSync(aside, { recursive: true });
    for (const name of ['archive.jsonl', 'history', 'states', 'rounds.jsonl', 'older-blocks.jsonl']) if (fs.existsSync(this.file(name))) fs.renameSync(this.file(name), path.join(aside, name));
  }
  /** Undo the blocks that used posts recorded at or after `time`. Returns their ORE rounds. */
  rollback(time, produceBy) {
    const lines = this.lines(), at = lines.findIndex(l => { const r = JSON.parse(l); return r.round && (r.cut ?? r.round.time + produceBy) >= time; });
    if (at < 0) return [];
    const rounds = lines.slice(at).map(l => JSON.parse(l).round);
    for (const r of rounds) this.saveRound(r); // in case we're interrupted
    fs.writeFileSync(this.file('archive.tmp'), lines.slice(0, at).map(l => l + '\n').join(''));
    fs.renameSync(this.file('archive.tmp'), this.file('archive.jsonl'));
    return rounds;
  }
  /** Start the archive again from a checkpoint, keeping the old one to one side. */
  restart(chain, bytes, by, why) {
    const aside = this.file(`old-history-before-block-${chain.height}`);
    fs.mkdirSync(aside, { recursive: true });
    for (const name of ['archive.jsonl', 'history', 'states']) if (fs.existsSync(this.file(name))) fs.renameSync(this.file(name), path.join(aside, name));
    fs.writeFileSync(this.file('archive.jsonl'), json({ chain: chain.id, checkpoint: bytes.toString('base64'), by, why }) + '\n');
  }
  /** Rounds we've read but can't use yet, kept so a restart needn't read them again. */
  saveRound(round) { fs.appendFileSync(this.file('rounds.jsonl'), json(round) + '\n'); }
  savedRounds(from) {
    if (!fs.existsSync(this.file('rounds.jsonl'))) return [];
    const keep = fs.readFileSync(this.file('rounds.jsonl'), 'utf8').split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } })
      .filter(r => BigInt(r.id) >= from - BigInt(ROUNDS_KEPT)); // some older ones stay for the Mining page
    this.replace('rounds.jsonl', keep.map(r => json(r) + '\n').join(''));
    return keep.filter(r => BigInt(r.id) >= from);
  }
  archive(chain, round, posts, cursor) {
    fs.appendFileSync(this.file('archive.jsonl'), json({ chain: chain.id, round, posts, cursor, cut: chain.last?.cut, fingerprint: chain.fingerprint }) + '\n');
    if (chain.height % 20 === 0) this.squeeze();
    if (chain.height % 100 === 0) { this.saveState(chain, cursor); this.savedRounds(chain.nextRound); }
  }
}

const SOON = 4;    // water a crop may still need to count as nearly ripe: two good showers
const FIRST = 3.2; // seconds after we saw a round end, before its block can be complete
const SLOT = 0.22; // seconds per Solana slot, until we've seen enough of them to tell
const ROUND_SLOTS = 300; // how long an ORE round is open
const LAG = 0.4;   // a confirmed slot is this many seconds old by the time we hear of it

export class FronkNode {
  constructor({ dir, genesis, ore, postRpc, postRps = 2.5, poll = 4000, log = console.log, clock = () => Date.now() / 1000, full = false, lock = false, faucet = null, oreNames = null, oreSeed = null, core = false }) {
    this.core = core; // Core: the chain, the wallet and the explorer, without Fronkonomy's pages
    this.naps = new Map(); // what's resting until it's time to look again
    this.oreSeed = oreSeed; // hears which tile won before it's on Solana, only for the clock
    this.oreNames = genesis.oreNetwork === 'demo' ? null : oreNames; // usernames from ore.com, only for looks
    this.store = new Store(dir);
    if (lock) this.store.lock();
    this.wallets = this.store.wallets();
    this.milestones = new Map();
    // Saved ledgers are a shortcut. After an update, work everything out again under the current rules.
    if (this.store.read('version.json') !== VERSION) { this.store.dropStates(0); this.store.write('version.json', VERSION); }
    const { chain, cursor, joined } = this.store.recover(genesis, (c, at) => this.milestone(c, at), log);
    const postage = this.store.read('postage.json') ?? newKey();
    this.store.write('postage.json', postage);
    Object.assign(this, { ore, poll, log, clock, chain, genesis, postage, joined, full });
    this.ledger = new Ledger({ rpc: postRpc, rps: postRps, inbox: inboxAddress(chain.id), payer: postage });
    this.ownServers = genesis.oreNetwork === 'demo' ? null : this.store.read('servers.json', {}); // { ore, posts }: Solana servers of one's own
    if (this.ownServers) { if (this.ownServers.ore) ore?.own?.(this.ownServers.ore); if (this.ownServers.posts) this.ledger.own(this.ownServers.posts); }
    this.readTo = cursor;          // newest inbox message we've seen
    this.archivedTo = cursor;      // newest inbox message used by the chain
    this.inbox = [];               // seen, not used yet
    const kept = this.store.savedRounds(chain.nextRound - BigInt(ROUNDS_KEPT)); // the Mining page lists these
    this.rounds = new Map(this.store.savedRounds(chain.nextRound).map(r => [BigInt(r.id), r])); // read from ORE, not used yet
    for (const [id, r] of this.rounds) if (chain.lean(chain.heightOf(id)) && !Number.isSafeInteger(r.slot)) this.rounds.delete(id); // kept by an older version, which didn't write everything down
    this.mining = genesis.oreNetwork === 'demo' || !ore ? null : new Mining({ ore, past: kept });
    this.pictures = new Pictures();
    this.oreChat = new OreChat({ on: this.store.read('orechat.json', {}).on, save: x => this.store.write('orechat.json', x) });
    { const kept = this.store.read('parties.json', {}); this.parties = new Parties({ on: kept.on, faces: kept.faces, save: x => this.store.write('parties.json', x) }); }
    this.faces = new Faces({ call: async (method, params) => { await this.ore.spare?.(method); return this.ore.call(method, params, 3); } }); // whose Hard Hat is whose
    this.snapshots = new Map();
    fs.rmSync(path.join(this.store.dir, 'looked-up'), { recursive: true, force: true });
    this.older = this.store.olderBlocks(genesis); // blocks from before we joined, for the explorer only
    for (const h of this.older.keys()) if (h <= chain.height - SHOW) this.older.delete(h);
    this.store.tidy([...this.older.values()]);
    this.endings = new Map();      // how recent rounds ended, known before the full round is read
    this.early = new Map();        // a first look at rounds that just ended
    this.light = new Map();        // who made blocks we haven't worked out ourselves, going by the posts
    this.journal = this.store.journal();
    this.closes = this.store.read('closes.json', {});
    this.burns = this.store.read('burns.json', {}); // day -> what it destroyed, to know a record
    this.keepCloses([...this.journal.values()]);
    this.catches = this.store.read('catches.json', {});
    this.lodes = this.store.read('lodes.json', []); // the last few rounds that hit ORE's Motherlode, with everybody who was in them
    if (!Object.keys(this.catches).length) this.keepCatches([...this.journal.values()]);
    this.note(chain.blocks);
    this.seen_ = { bell: chain.height, battle: 0, fishing: chain.height, market: chain.height, forum: chain.postCount, news: this.today - 1, ...this.store.read('seen.json', {}) };
    this.seen_.read ??= this.seen_.forum; // topics with something newer get a dot until somebody opens them
    this.pending = this.store.read('pending.json', []).map(p => ({ ...p, op: reviveOp(p.op) }));
    this.done = new Set();         // duties already carried out
    this.problems = {};
    this.latest = null;            // newest finished ORE round
    this.sol = null;
    this.faucet = genesis.postNetwork === 'devnet' ? faucet : null; // asks for free test SOL, or null to leave that to people
    this.drip = this.store.read('faucet.json', {}); // when we may ask again, so that restarting doesn't pester it
    this.contacts = this.store.read('contacts.json', []);
    this.signed = this.store.read('signed.json', {}); // what we've signed for each checkpoint, so we never sign two things
    this.heard = new Map();        // recent checkpoint signatures by lockers, to catch anybody who signs two
    this.cheats = [];
    this.auto = this.store.read('autolock.json', {}); // wallet -> { on, at, earned, height, sent }, amounts in fronkles
    this.paused = this.store.read('paused.json', {}); // wallet -> { why, since }: don't sign with it, another device may be doing so
    this.ore_ = new Map();   // address -> { amount, at }: how much ORE we saw there, for the icon that goes with it
    this.callers = new Map(); // browser wallets that were connected lately -> when
    this.late = this.store.read('late.json', {}); // wallet -> plots that got ripe while seeds were on their way
    this.invites = new Invites(this);
    this.runs = this.store.read('runs.json', []); // casts in a row that finished lately, for the notifications
    this.lines = new Map(); // wallet -> casts that go out by themselves, one per block. Never kept: closing FronkChain ends them
    this.checked = new Set(); // wallets beat() has looked at since we started
    // Other programs on this device can reach the page's address too, even on a phone, where they can't
    // read our files. So every request needs this key. A browser gets it once, for a code this window shows.
    // It's a new one each time we start: while we're off, another program could take our place at that
    // address, and an open page would hand it the key. By the time we're back, that key is worth nothing.
    const letters = n => Array.from(crypto.randomBytes(n), x => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
    this.key = crypto.randomBytes(32).toString('hex'); this.store.write('access.json', { key: this.key });
    // The page that pressed Update got a secret before we stopped. It gets the new key by showing that it has the
    // secret, without ever sending it: whoever answered in our place meanwhile can't do anything with what it heard.
    const back = process.env.FRONK_AGAIN === '1' ? (() => { try { return this.store.read('again.json'); } catch { return null; } })() : null; fs.rmSync(path.join(this.store.dir, 'again.json'), { force: true });
    this.welcome = /^[0-9a-f]{64}$/.test(back?.secret ?? '') && Date.now() < back.until ? { ...back, nonce: crypto.randomBytes(32).toString('hex'), tries: 5 } : null;
    this.code = letters(10);
    this.ticket = { code: letters(20), until: Date.now() + 120_000 }; // for opening the browser ourselves: works once, as others may see which programs were started how
    this.guesses = [];
    this.uses = this.store.read('devices.json', {}); // locked wallet -> { since, last, beat }: when this device began using it, was last on, and last said so
    this.notice = this.store.read('update.json', null); // the founder's newest update notice
    this.coreNotice = this.store.read('update-core.json', null); // and the Core zip that goes with it
    this.pin = this.store.read('pin.json', null); // and the topic on top of the forum
    this.saved = this.store.read('backup.json', { wallets: [] }); // which wallets are in a backup
    this.bundles = new Map();      // the last hundred blocks and those before, from the block before them: { from, state, blocks }, to make packs of
    this.prints = new Map();       // what people were asked to sign lately, and until when
    this.posted = new Map();       // packs that are posted: `from:count` -> where they end, says whoever posted them
    this.past = { on: false, ...this.store.read('full.json', {}) }; // whether this node keeps everything since block 1
    this.asking = new Map(); this.asked = 0;
    this.openBundle();
    this.vault = null;             // the password's key, while protection is on and unlocked
  }

  /** Who painted over whom in the block that was just added. The chain only keeps the newest painter of a square, so we remember who had it. */
  covered(blocks) {
    const { world: chain } = this, o = this.owners, [b] = blocks, out = new Map();
    if (o?.chain !== chain || blocks.length !== 1 || b.height !== o.height + 1 || b.height !== chain.height) { // we weren't watching: start from what's there now
      const names = [...chain.artists].reduce((m, [a, n]) => m.set(n, a), new Map());
      this.owners = { chain, height: chain.height, of: new Map([...chain.wall].map(([pos, v]) => [Number(pos), names.get(readPixel(v).artist)])) };
      return [];
    }
    for (const op of b.ops) if (op.kind === 'paint') for (const [pos] of op.pixels) {
      const had = o.of.get(pos); o.of.set(pos, op.from);
      if (had && had !== op.from) out.set(`${op.from} ${had}`, (out.get(`${op.from} ${had}`) ?? 0) + 1);
    }
    o.height = b.height;
    return [...out].map(([k, n]) => { const [by, of] = k.split(' '); return { by, of, n }; });
  }
  /** Who an action is for. A tip only names the post since the games moved into an app, so it goes to whoever wrote that. */
  toWhom(op) { const post = !op.to && op.kind === 'tip' && this.world.forum.get(String(op.post)); return post ? readPost(post).by : op.to; }
  /** Write new blocks into the journal. */
  note(blocks) {
    if (this.chain.bare) blocks = blocks.map(b => shownBlock(b, this.suite));
    const fresh = [], covered = this.covered(blocks);
    if (blocks.length === 1 && blocks[0].height === this.world.height) this.reaped(blocks[0]);
    for (const b of blocks) {
      if (this.journal.get(b.height)?.f === b.fingerprint.slice(0, 8)) continue;
      const ids = new Map(); // of the posts in this block
      if (b.ops.some(o => o.kind === 'post')) for (const [id, v] of this.world.forum) { const p = readPost(v); if (p.height === b.height) ids.set(json([p.by, p.parent, p.text]), Number(id)); }
      const ops = b.ops.filter(o => !LOOSE.includes(o.kind)).map(o => ({ ...extras(o), squares: undefined, kind: o.kind, from: o.from, to: this.toWhom(o), amount: String(o.amount), name: o.name, n: o.pixels?.length, ...(o.kind === 'post' && { id: ids.get(json([o.from, o.parent, o.text])) ?? null }) }));
      const e = { h: b.height, t: b.time, f: b.fingerprint.slice(0, 8), by: b.producer, made: String(b.paid.filter(p => p[1] !== 'fees').reduce((n, p) => n + p[2], 0n)), miners: b.miners, ops, ev: b.events ?? [], ...(b.punished?.length && { lost: String(b.punished.reduce((n, p) => n + BigInt(p.lost), 0n)) }), ...(covered.length && { over: covered }) };
      this.journal.set(b.height, e); fresh.push(JSON.parse(json(e)));
      this.journal.set(b.height, fresh.at(-1));
    }
    this.store.addJournal(fresh);
    this.keepCatches(fresh);
    this.keepCloses(fresh);
    if (this.journal.size > JOURNAL + 500) { const top = Math.max(...this.journal.keys()); for (const h of this.journal.keys()) if (h <= top - JOURNAL) this.journal.delete(h); this.store.replace('journal.jsonl', [...this.journal.values()].map(e => json(e) + '\n').join('')); }
  }

  /** The blocks that ended a day (the first one after midnight UTC), kept longer than the journal. */
  keepCloses(entries) {
    let news = false;
    const day = t => Math.floor(t / 86_400);
    for (const h of new Set(entries.flatMap(e => [e.h, e.h + 1]))) { // a block that's filled in later also tells whether the next one ended a day
      const e = this.journal.get(h), before = this.journal.get(h - 1);
      if (!e) continue;
      const ev = e.ev.filter(x => x.type === 'hat sold' || Object.hasOwn(DAY_POTS, x.type)), was = this.closes[h];
      if (ev.length || (before && day(before.t) < day(e.t))) { const now = { t: e.t, by: e.by ?? null, ev }; if (json(was) !== json(now)) { this.closes[h] = now; news = true; } }
      else if (was && before) { delete this.closes[h]; news = true; }
    }
    const old = Object.keys(this.closes).map(Number).sort((a, b) => b - a).slice(CLOSES);
    for (const h of old) delete this.closes[h];
    if (news || old.length) this.store.write('closes.json', this.closes);
    if (!news) return;
    for (const no of new Set([...this.journal.values()].map(e => day(e.t)))) {
      const list = [...this.journal.values()].filter(e => day(e.t) === no), hs = list.map(e => e.h), from = Math.min(...hs), to = Math.max(...hs);
      // Only days this node saw from beginning to end.
      if (list.length === to - from + 1 && this.closes[from] && this.closes[to + 1]) this.burns[no] = String(this.burned(list).reduce((n, x) => n + x[1], 0n));
    }
    this.store.write('burns.json', this.burns);
  }

  /**
   * The biggest fish of each kind that the wallets here have caught. The chain only keeps rare ones, so
   * this list is this computer's own, and the only place that remembers the common ones.
   */
  keepCatches(entries) {
    let news = false;
    for (const { address } of this.wallets) {
      const known = this.catches[address], mine = this.catches[address] ??= {};
      for (const e of known ? entries : this.journal.values()) { // a wallet that's new here: from as far back as this node remembers
        if (e.h < this.world.refishFrom) continue;
        // A block that was replaced takes its fish with it.
        for (const k of Object.keys(mine)) { const n = mine[k].filter(([, h]) => h !== e.h); if (n.length !== mine[k].length) { mine[k] = n; news = true; } }
        for (const x of e.ev) if (x.type === 'fish' && x.address === address && x.species !== undefined) {
          const best = [...(mine[x.species] ?? []), [x.weight, e.h]].sort((a, b) => b[0] - a[0] || a[1] - b[1]);
          mine[x.species] = best.slice(0, KEPT); news = true;
        }
      }
    }
    if (news) this.store.write('catches.json', this.catches);
  }
  /** What a wallet caught before this computer started counting, once the full history is all here. Done once for each. */
  async fillCatches(address) {
    this.filled ??= new Set(this.store.read('catches-full.json', []));
    if (this.filled.has(address) || this.filling || !this.mine(address) || !this.historian || !this.past.have || this.past.since) return;
    this.filling = true;
    try {
      const all = []; let before; do { const x = await this.ask('past', { address, before, n: 500, suite: this.suite, only: 'fish' }); all.push(...x.rows); before = x.more; } while (before);
      const mine = this.catches[address] ??= {}, from = this.world.refishFrom ?? 0;
      for (const { height, event: { species, weight } } of all) if (species !== undefined && height >= from && !(mine[species] ??= []).some(([w, h]) => w === weight && h === height)) mine[species].push([weight, height]);
      for (const k of Object.keys(mine)) mine[k] = mine[k].sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, KEPT);
      this.store.write('catches.json', this.catches); this.filled.add(address); this.store.write('catches-full.json', [...this.filled]);
    } catch { /* the history is busy or closed: next time */ } finally { this.filling = false; }
  }
  /** Somebody's fish by kind, heaviest first: what the chain keeps, and what this computer has seen them catch. */
  catchesOf(address) {
    const kinds = {}, seen = new Set(), add = (species, weight, block, more = {}) => { const id = `${species}:${weight}:${block}`; if (!seen.has(id)) { seen.add(id); (kinds[species] ??= []).push({ weight, block, ...more }); } };
    const leaving = new Map(this.outlook().ready.filter(op => op.kind === 'givefish' && op.from === address).map(op => [op.fish, op.to])), gone = new Set(this.outlook().ready.filter(op => op.kind === 'release' && op.from === address).map(op => op.fish));
    for (const f of tankOf(this.world, address)) add(f.species, f.weight, f.block, { id: f.id, ...(f.shiny && { shiny: f.shiny }), ...(f.bought && { bought: true }), ...(spare(this.world, address, f) && { spare: true }), ...(gone.has(f.id) && { gone: true }), ...(leaving.has(f.id) && { to: { address: leaving.get(f.id), name: this.nameOf(leaving.get(f.id)) } }), by: f.by === address ? null : { address: f.by, name: this.nameOf(f.by) } });
    for (const [k, list] of Object.entries(this.catches[address] ?? {})) for (const [w, h] of list) add(Number(k), w, h);
    if (!this.catches[address]) for (const e of this.journal.values()) if (e.h >= this.world.refishFrom) for (const x of e.ev) if (x.type === 'fish' && x.address === address && x.species !== undefined) add(x.species, x.weight, e.h);
    for (const list of Object.values(kinds)) list.sort((a, b) => b.weight - a.weight || a.block - b.block);
    return Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, [...l.filter(x => x.id), ...l.filter(x => !x.id).slice(0, KEPT)].sort((a, b) => b.weight - a.weight || a.block - b.block).map(({ weight, ...x }) => ({ ...x, size: formatWeight(weight) }))]));
  }

  // ------------------------------------------------ password
  get sealed() { return this.wallets.some(w => !w.seed); }
  saveWallets() {
    if (this.sealed) throw new Error('Enter your password first');
    const list = this.vault ? this.wallets.map(w => seal(this.vault, w)) : this.wallets.map(({ name, address, seed }) => ({ name, address, seed }));
    // Losing a key to a mistake here would be for good, so make sure each one can be opened again.
    if (this.vault) list.forEach((w, i) => { if (unseal(this.vault, w).seed !== this.wallets[i].seed) throw new Error('Could not protect the wallet file'); });
    this.store.write('wallets.json', list);
  }
  openWallets(password) {
    if (!this.sealed) return;
    const { salt } = this.wallets.find(w => w.sealed), vault = this.guess(() => { const v = { salt, key: stretch(String(password ?? ''), salt) }; for (const w of this.wallets) if (!w.seed) unseal(v, w); return v; });
    this.wallets = this.wallets.map(w => (w.seed ? w : unseal(vault, w)));
    this.vault = vault;
  }
  /** Which Solana servers are in use, by name only: the rest of the address is as good as a password. */
  servers() {
    if (!this.ownServers) return { off: true };
    const one = (what, rpc) => { const own = this.ownServers[what]; return { own: own ? hostOf(own) : null, using: hostOf(rpc?.rpc), resting: !!own && rpc.rpc !== own, photos: !own || !rpc.refuses.has(`${own} getProgramAccounts`), shared: hostOf(rpc?.shared[0]) }; };
    return { ore: one('ore', this.ore), posts: one('posts', this.ledger) };
  }
  /** Try a server and use it for what it can do, or go back to the public one. */
  async setServer({ add, remove }) {
    if (!this.ownServers) throw new Error('The demo doesn’t use Solana');
    let tried = null;
    if (remove === 'ore' || remove === 'posts') delete this.ownServers[remove];
    else {
      const server = cleanServer(add);
      tried = await tryServer(server, { ore: this.genesis.oreNetwork, posts: this.genesis.postNetwork, inbox: this.ledger.inbox });
      for (const what of tried.uses) this.ownServers[what] = server;
    }
    this.store.write('servers.json', this.ownServers);
    for (const [what, rpc] of [['ore', this.ore], ['posts', this.ledger]]) if (rpc && (rpc.servers.length > rpc.shared.length ? rpc.servers[0] : undefined) !== this.ownServers[what]) rpc.own(this.ownServers[what]);
    if (tried && !tried.photos) this.ore.refuses.add(`${this.ownServers.ore} getProgramAccounts`);
    return { ...this.servers(), ...(tried && { added: tried.uses }) };
  }
  /** Turn protection on, change the password, or (with an empty one) turn it off. */
  setPassword({ password, next }) {
    if (this.sealed) throw new Error('Enter your password first');
    if (this.vault && !this.guess(() => stretch(String(password ?? ''), this.vault.salt).equals(this.vault.key))) throw new Error('That password isn’t right');
    next = String(next ?? '');
    if (next && next.length < 10) throw new Error('Use at least 10 characters');
    const before = this.vault, open = this.invites.list.map(x => (x.over ? null : this.invites.secret(x)));
    this.vault = next ? newVault(next) : null;
    try { this.saveWallets(); } catch (e) { this.vault = before; throw e; }
    this.invites.keep(open);
  }

  mine(address) { return this.wallets.find(w => w.address === address); }
  /** What to call an address: one of our wallets, or a name from the address book. */
  nameOf(address) {
    const own = this.mine(address), saved = this.contacts.find(c => c.address === address), chosen = address && this.world.publicName(address);
    if (own) return chosen || own.name;
    if (saved || !chosen) return saved?.name;
    // Somebody using the name of one of your wallets or contacts, or one that looks like it, gets their address next to it.
    const like = nameKey(chosen), taken = [...this.wallets, ...this.contacts].some(x => nameKey(x.name) === like || (this.world.publicName(x.address) ?? '') !== '' && nameKey(this.world.publicName(x.address)) === like);
    return taken ? `${chosen} (${address.slice(0, 4)}…${address.slice(-4)})` : chosen;
  }

  // ------------------------------------------------ reading
  /** Follow the live game and photograph each round in the short break after it. */
  /** The newest round's winning square, for the clock. It's known long before the round has been read. */
  wonBy(id, rng, lode = 0n) { if (!this.won || BigInt(id) > BigInt(this.won.round) || (id.toString() === this.won.round && BigInt(lode ?? 0) && !this.won.lode)) this.won = { round: id.toString(), square: Number(BigInt(rng) % 25n), lode: BigInt(lode ?? 0) ? Number(BigInt(lode) / 10n ** 9n) / 100 : null }; }
  /** While somebody is looking at the clock: which tile won, as soon as betting closes. */
  async hearTile() {
    const { board: b, slotSecs = SLOT } = this;
    if (!b || b.endSlot > 2n ** 60n || this.won?.round === b.roundId.toString() || !this.oreNames?.on || this.clock() - (this.watched ?? 0) > 20) return;
    const left = Number(b.endSlot - b.slot) * slotSecs - (this.clock() - b.at + LAG);
    if (left > 15 || left < -30) return;
    if (left > 0) return this.oreSeed.ready(b.endSlot);
    const rng = await this.oreSeed.number(b.endSlot);
    if (rng !== null) this.wonBy(b.roundId, rng);
  }
  async watchOre() {
    const b = await this.ore.board(), at = this.clock();
    // How fast Solana makes slots, over the last five minutes. Going by the last few seconds alone, a slow answer
    // from the server threw our countdown off by up to eight seconds.
    const seen = this.sights = (this.sights ?? []).filter(x => at - x.at < 300 && x.slot < b.slot);
    seen.push({ slot: b.slot, at });
    const slots = Number(b.slot - seen[0].slot);
    if (slots >= 40) this.slotSecs = Math.min(0.6, Math.max(0.05, (at - seen[0].at) / slots));
    // Did we get a photo of the round that just ended? One that we only joined halfway counts as well.
    if (this.board && b.roundId === this.board.roundId + 1n) this.photos = [...(this.photos ?? []), this.snapshots.has(this.board.roundId)].slice(-4);
    const turned = this.board && b.roundId !== this.board.roundId;
    // When something last moved there: a round that begins after a long wait isn't a wait any more
    if (!this.board || b.slot > this.board.slot) { if (at - (this.slotAt ?? at) > (this.holdAfter ?? 240) / 4) this.movedAt = at; this.slotAt = at; }
    if (b.endSlot !== this.board?.endSlot) this.movedAt = at; // (also at the first look: a node that has just started waits a while before it says anything)
    this.board = { ...b, at };
    const first = this.latest === null; this.latest = b.roundId - 1n; if (first) this.rouse('following the chain');
    if (turned) this.turned = at;
    // From when betting closes until the round has been read, older rounds let it go first. Half a minute at most: if ORE stops there, whoever has just come still has to read the last one.
    if (this.hold()) this.ore.rush = 0; else if (this.behind() <= 2) this.ore.rush = (b.slot >= b.endSlot && b.slot < b.endSlot + 90n) || (this.latest >= this.world.nextRound && !this.rounds.has(this.latest) && this.clock() - (this.turned ?? 0) < 20) ? Date.now() + 4000 : 0;
    if (turned) this.rouse('finishing rounds', 'making blocks');
    if (b.endSlot < 2n ** 60n && b.slot > b.endSlot + 3n && !this.snapshots.has(b.roundId)) {
      try { this.snapshots.set(b.roundId, await this.ore.snapshot(b.roundId, b.endSlot)); } catch { /* try again next time round, or do without */ }
    }
    const over = this.latest;
    if (over >= this.world.nextRound && !this.endings.has(over) && !this.early.has(over) && (this.behind() <= 2 || this.wallets.some(w => this.world.locked.has(w.address)))) { // block makers need it, and everybody's progress bar goes by it
      const first = await this.ore.peek(over, this.snapshots.get(over)).catch(() => null);
      if (first) { this.early.set(over, { ...first, held: this.ore.held + this.ledger.held }); this.wonBy(over, first.rng, first.motherlode); }
    }
  }

  /** Learn how recent rounds ended, and finish the ones we have photos of. */
  async readEndings() {
    if (this.latest === null) return;
    for (const map of [this.early, this.endings, this.snapshots, this.rounds]) for (const id of map.keys()) if (id < this.world.nextRound) map.delete(id);
    for (const id of new Set([this.latest, ...this.snapshots.keys()])) {
      if (id > this.latest || id < this.world.nextRound || this.endings.has(id)) continue;
      const end = await this.ore.readEnding(id);
      if (!end) continue; // not final yet
      this.endings.set(id, { id: id.toString(), time: end.time, rng: end.rng.toString() }); this.wonBy(id, end.rng, end.motherlode);
      if (this.snapshots.has(id) && !this.rounds.has(id)) {
        try { this.keep(tally(end, this.snapshots.get(id))); } catch { /* the photo was off; readOre does it the slow way */ }
      }
    }
  }

  keep(round) {
    this.rounds.set(BigInt(round.id), round); this.mining?.keep(round); this.hearLode(round);
    if (this.ore) this.ore.rush = 0;
    if (this.clock() - (this.turned ?? 0) > FIRST) this.rouse('following the chain');
    this.store.saveRound(round); if ((this.keptRounds = (this.keptRounds ?? 0) + 1) % 200 === 0) this.store.savedRounds(this.chain.nextRound); // or the file would only ever grow while it runs
  }

  /** Fill in rounds we weren't around for, the slow way. */
  async readOre() {
    if (this.latest === null) return false;
    let next = this.chain.nextRound;
    while (this.rounds.has(next)) next++;
    // The newest round may still be settling, and usually arrives by photo.
    if (next > this.latest || (next === this.latest && !this.endings.has(next))) return false;
    // With several missing, a checkpoint may be ahead of us that makes them unnecessary. Look for that first.
    if (!this.full && this.missing() >= 3 && this.looked === undefined) return false;
    const began = this.clock(), round = await this.ore.readRound(next, this.rounds.get(next - 1n)?.time ?? (next === this.chain.nextRound ? this.chain.last?.time : 0), () => next >= this.chain.nextRound && !this.rounds.has(next));
    if (!round) return true;
    this.keep(round);
    this.perRound = this.perRound ? (this.perRound + this.clock() - began) / 2 : this.clock() - began;
    return true;
  }

  async readInbox() {
    // What time it is there only matters while a round waits for its block. (It has to be asked before reading, so that nothing older can still turn up.) Otherwise once a minute will do.
    const asked = this.clock(), time = !this.solanaTime || this.rounds.has(this.chain.nextRound) || !(Math.abs(asked - this.solanaAt) < 60) ? await this.ledger.time() : 0;
    let late = null;
    for (const m of await this.ledger.read(this.readTo)) {
      const post = m.text && decodePost(m.text);
      if (m.text && !post) { this.hearNotice(m.text); this.hearBeat(m.text, m.time); }
      // Far too old to be new: the server has lost our place and is listing everything again.
      if (this.chain.usedUntil !== null && m.time <= this.chain.usedUntil - LATE) { this.readTo = m.signature; continue; }
      for (const one of unbundle(post)) { this.inbox.push({ signature: m.signature, time: m.time, post: one }); if (one?.type === 'mail') this.queue(one.op); }
      this.readTo = m.signature;
      if (post?.type === 'agree') { this.watch(post); this.spotTwin(post, m.time); }
      if (post && this.chain.usedUntil !== null && m.time <= this.chain.usedUntil && m.time > this.chain.usedUntil - LATE) late = Math.min(late ?? Infinity, m.time);
    }
    this.began ??= { time: time || this.clock(), height: Math.max(this.chain.height, this.latest === null ? 0 : this.chain.heightOf(this.latest)) };
    if (time) { this.solanaTime = time; this.solanaAt = asked; }
    if (this.unsaved) { this.store.write('pending.json', this.pending); this.unsaved = false; }
    // After going back, read those posts again before settling anything.
    if (late !== null && this.redo(late)) await this.readInbox();
  }

  /** Solana's own time right now, or slightly before it. */
  get ledgerNow() { return this.solanaTime ? this.solanaTime + Math.max(0, this.clock() - this.solanaAt) : 0; }

  /**
   * A block couldn't be worked out, which should never happen. Half of it may be in the ledger by now, and going on with that
   * would take this node somewhere nobody else is. So it goes back to the last good one, waits a while, and tries again.
   */
  startOver(round, why) {
    this.stuck = { id: round.id, until: this.clock() + 60 }; this.log(`Block ${this.chain.heightOf(round.id)} can’t be worked out (${why.message}). Going back to the one before`);
    this.milestones.clear(); const { chain, cursor } = this.store.replay(this.genesis, (c, at) => this.milestone(c, at)); this.chain = chain; this.readTo = this.archivedTo = cursor; this.inbox = [];
  }

  /** A server listed a post after we'd moved past it. Go back and take it into account. */
  redo(time) {
    const rounds = this.store.rollback(time, this.genesis.timing.produceBy);
    if (!rounds.length) return false;
    this.milestones.clear();
    const { chain, cursor } = this.store.replay(this.genesis, (c, at) => this.milestone(c, at));
    this.log(`Redoing blocks from ${chain.height + 1}, because Solana listed a post late`);
    this.bundles.clear(); this.openBundle(); this.historian?.postMessage({ do: 'undo', height: chain.height });
    this.chain = chain;
    for (const r of rounds) this.rounds.set(BigInt(r.id), r);
    this.readTo = this.archivedTo = cursor;
    this.inbox = [];
    return true;
  }

  /**
   * Keep a transfer that is genuine and not used yet, even if it can't go through right now:
   * the one it depends on may simply not have reached us.
   */
  /** Who has how much waiting. Counted once, not again for every new one, or a flood would keep a node busy for a long time. */
  line() {
    const { pending } = this; if (this.line_?.of === pending && this.line_.size === pending.length) return this.line_;
    const waiting = new Map(); for (const p of pending) waiting.set(p.op.from, (waiting.get(p.op.from) ?? 0) + 1);
    return this.line_ = { of: pending, size: pending.length, waiting, sigs: new Set(pending.map(p => p.op.sig)), unfunded(funded) { const n = new Set(); let all = 0; for (const [a, k] of waiting) if (!funded(a)) { n.add(a); all += k; } return all; } };
  }
  /**
   * The list is full. What can't go through as things are, because a number before it is missing, somebody can't pay for it
   * or the rules say no, costs its sender nothing, so it mustn't keep out what can. Only the newest few hundred of those stay.
   */
  tidyLine() {
    if (this.tidied === this.pending && this.line().size === this.tidiedAt) return;
    const real = new Set(this.outlook_().real), stuck = this.pending.filter(p => !p.sentAt && !real.has(p.op)), go = new Set(stuck.slice(0, Math.max(0, stuck.length - UNFUNDED)));
    if (go.size) this.pending = this.pending.filter(p => !go.has(p)); this.tidied = this.pending; this.tidiedAt = this.pending.length;
  }
  queue(op, own) {
    if (farm.FARM_KINDS.includes(op.kind) && !this.chain.refighting(this.chain.height + 1)) return false;
    if (op.kind === 'icon' ? !this.chain.refishing(this.chain.height + 1) : op.kind === 'move' ? !this.chain.fighting(this.chain.height + 1) || (op.monster >= NEW && !this.chain.refighting(this.chain.height + 1)) : FISH_KINDS.includes(op.kind) ? !this.chain.fishing(this.chain.height + 1) : PLAY_KINDS.includes(op.kind) && !this.chain.playing(this.chain.height + 1)) return false; // too early
    const next = LOOSE.includes(op.kind) ? 0 : this.chain.nonces.get(op.from) ?? 0;
    if (op.kind === 'move' && op.turn < this.chain.battle?.turn) return false;
    if (op.kind === 'play' && (!this.chain.apping(this.chain.height + 1) || !this.playWaits(op) || op.block > this.chain.height + 1 + apps.PLAY_LIFE)) return false;
    if (op.kind === 'cast' && (!this.castWaits(op) || op.block > this.chain.height + 1 + CAST_LIFE)) return false;
    if (this.line().sigs.has(op.sig) || op.nonce < next || op.nonce > next + PER_SENDER || !genuine(op, this.chain.id, this.lean)) return false;
    // Some actions carry no FRONK, and what's signed doesn't mention any. A copy with an amount added can't go through, so it mustn't take the real one's place.
    if (op.amount !== 0n && ['link', 'unlink', 'flag', 'givefish', 'icon', ...farm.FREE_KINDS].includes(op.kind) && !(op.kind === 'farm' && op.crop !== farm.NOTHING)) return false;
    if (!own) {
      // Room is kept for people who can pay. Others may be waiting for FRONK that's on its way, so
      // a few hundred of those are fine, but empty wallets can't fill the list.
      const funded = a => this.chain.balance(a) + this.chain.waitingSum(a) >= (this.chain.fee || 1n) || this.chain.locked.has(a);
      if (this.pending.length >= QUEUE) this.tidyLine();
      const { waiting } = this.line(), unfunded = funded(op.from) ? 0 : this.line().unfunded(funded);
      if ((waiting.get(op.from) ?? 0) >= PER_SENDER || (!funded(op.from) && unfunded >= UNFUNDED)) return false;
      if (this.pending.length >= QUEUE) { // full: whoever has the most waiting gives up their last one
        const others = this.pending.filter(p => !p.sentAt);
        const [busiest, count] = [...waiting].filter((of => ([a]) => of.has(a))(new Set(others.map(p => p.op.from)))).reduce((a, b) => (b[1] > a[1] ? b : a), [null, 0]);
        if (count <= (waiting.get(op.from) ?? 0) + 1) return false;
        const last = others.filter(p => p.op.from === busiest).reduce((a, b) => (b.op.nonce > a.op.nonce ? b : a));
        this.pending = this.pending.filter(p => p !== last);
      }
    }
    const line = this.line(); this.pending.push({ op, since: this.clock(), ...(own && { sentAt: this.clock() }) });
    line.sigs.add(op.sig); line.waiting.set(op.from, (line.waiting.get(op.from) ?? 0) + 1); line.size++;
    if (own) this.store.write('pending.json', this.pending); else this.unsaved = true;
    return true;
  }

  /**
   * The ledger as it will look once waiting transfers go through, and those transfers in a
   * working order. Senders take turns, so one person sending thousands can't push others back.
   */
  outlook() { return this.glancing ? this.glancing.at ??= this.outlook_() : this.outlook_(); }
  /** While something only looks, one copy of the ledger will do for all of it. With a hundred thousand accounts each takes a while. */
  glance(look) { if (this.glancing) return look(); this.glancing = {}; try { return look(); } finally { this.glancing = null; } }
  outlook_() {
    const chain = this.chain.sketch(), ready = [], queues = new Map(), failed = new Map();
    for (const { op } of this.pending) if (LOOSE.includes(op.kind)) try { chain.apply(op, false); ready.push(op); } catch { /* it missed its turn, or its block */ }
    for (const { op } of this.pending.filter(p => !LOOSE.includes(p.op.kind)).sort((a, b) => a.op.nonce - b.op.nonce)) queues.set(op.from, [...(queues.get(op.from) ?? []), op]);
    for (let before = -1; before !== ready.length;) {
      before = ready.length;
      for (const queue of queues.values()) {
        // Something that can't go through right now, like a meal when he's full, must not hold up
        // what its sender did instead. Whichever goes first uses up that number.
        const next = chain.nonces.get(queue[0]?.from) ?? 0;
        for (const op of queue.filter(o => o.nonce === next).slice(-4).filter(o => (failed.get(o) ?? 0) < 5)) {
          try { chain.apply(op, false); ready.push(op); queue.splice(queue.indexOf(op), 1); break; } catch { failed.set(op, (failed.get(op) ?? 0) + 1); /* maybe after somebody else's */ }
        }
      }
    }
    if (!this.core && !ready.some(op => ['call', 'play'].includes(op.kind))) sameGames(this.chain, chain);
    return { chain: this.core ? chain : dressed(chain), ready: ready.map(op => this.asGame(op)), real: ready };
  }
  projected() { return this.outlook().chain; }
  /** The chain as the pages know it, with Fronkonomy in it, wherever that really is. */
  /** Fronkonomy's number, or 0 if this chain has none or this client leaves it out. */
  get suite() { return this.core ? 0 : suiteOf(this.chain); }
  get world() { const { chain } = this; if (!chain.bare) return chain; if (this.worn_?.chain !== chain || this.worn_.no !== this.suite) this.worn_ = { chain, no: this.suite, world: this.core ? chain : dressed(chain) }; return this.worn_.world; }
  /** A planting on its way, with only the plots that are free right now. Those that may get ripe until then are paid ahead, and that comes back. */
  asSown(op) {
    if (op.kind !== 'farm' || op.crop === farm.NOTHING) return op; const { world: chain } = this, f = farm.farmer(chain, op.from), all = farm.plotsIn(op.mask), n = all.filter(i => !f.plots[i] || farm.ripe(chain, f.plots[i], i)).length, { price } = farm.CROPS[op.crop], free = all.length - Number(op.amount / price);
    return n ? { ...op, planted: n, amount: price * BigInt(Math.max(0, n - free)) } : op;
  }
  asGame(op) { return seen(op, this.suite); }

  // ------------------------------------------------ catching cheats
  /** Remember what each locker signed. Two different answers for one checkpoint are proof of cheating. */
  watch(post) {
    const { chain } = this, { by, height } = post, id = `${by}:${height}`;
    if (!chain.linking(height) || height % MILESTONE || height > chain.height + 2 * MILESTONE || height <= chain.height - chain.unlockRounds) return;
    if (!chain.locked.has(by) && !chain.unlocking.some(([a]) => a === by)) return;
    const first = this.heard.get(id);
    if (first?.answer === post.answer || this.cheats.some(c => c.id === id) || !agreeSigned(post, chain.id)) return;
    if (!first) {
      this.heard.set(id, post);
      if (this.heard.size > 20_000) this.heard.delete(this.heard.keys().next().value);
      return;
    }
    // Everyone notices, so wait a random moment to see whether somebody else reports it first.
    this.cheats.push({ id, proof: makeProof(first, post), at: this.clock() + Math.random() * this.genesis.timing.produceBy / 2, tries: 0 });
    this.log(`${this.nameOf(by) ?? by} signed two different answers for block ${height}`);
  }
  async reportCheats() {
    this.cheats = this.cheats.filter(c => !this.chain.guilty.has(c.id) && c.tries < 5);
    for (const c of this.cheats) {
      if (this.clock() < c.at || this.chain.height < c.proof.height) continue;
      c.at = this.clock() + this.genesis.timing.produceBy; c.tries++;
      if (!this.inbox.some(m => m.post?.type === 'proof' && `${m.post.by}:${m.post.height}` === c.id)) await this.ledger.post(encodePost(c.proof));
    }
  }

  // ------------------------------------------------ checkpoints
  /** Rounds between us and the newest one that we'd have to read the slow way. */
  missing() {
    let n = 0;
    for (let id = this.chain.nextRound; id <= (this.latest ?? 0n); id++) if (!this.rounds.has(id) && !this.snapshots.has(id)) n++;
    return n;
  }

  /** What this node already has reason to believe about the lockers. */
  trusted() {
    const list = this.chain.history.at(-1);
    return { weights: list?.length ? new Map(list) : null, retired: this.chain.retired };
  }

  /** If we're well behind, skip ahead to the newest checkpoint we can trust. */
  async skipAhead() {
    // Reading a missed round takes about a minute, because Solana hands out its miners' transactions one at a time.
    // Each tenth block has a checkpoint, so go and look whenever there's one ahead of us that should be ready.
    if (this.missing() < 2) this.looked = undefined; // caught up: next time look for a checkpoint first again
    if (this.full || this.latest === null || this.missing() < 2 || this.clock() < (this.lookAgain ?? 0)) return;
    const tip = this.chain.height + this.behind(), ahead = Math.floor(tip / MILESTONE) * MILESTONE;
    if (this.missing() <= 3 && ahead <= this.chain.height + 1) { this.looked = this.clock(); return; }
    this.lookAgain = this.clock() + this.genesis.timing.produceBy * 0.4;
    let found; try { ({ newest: found } = await this.findCheckpoint()); } finally { this.looked = this.clock(); }
    if (!found || found.chain.height <= this.chain.height + 1) return;
    const { by, why } = found, chain = found.chain.sketch(), cursor = await this.rewind({ chain, cursor: found.cursor }); // a copy, because later checkpoints build on this one as it was
    this.remember(this.chain.blocks);
    this.fill = undefined;
    this.store.restart(chain, copies.crowded(chain) ? await copies.save(chain, cursor) : checkpoint.capture(chain, cursor, true), by, why);
    this.chain = chain;
    this.readTo = this.archivedTo = cursor;
    this.inbox = [];
    this.milestones.clear();
    this.bundles.clear(); this.historian?.postMessage({ do: 'rejoined' });
    this.joined = { height: chain.height, by, why };
    this.openBundle();
    this.log(`Skipped ahead to block ${chain.height} using checkpoints ${why === 'lockers' ? 'agreed by the lockers' : 'signed by the founder'}`);
  }

  remember(blocks) {
    if (!blocks.length) return;
    for (const b of blocks) this.older.set(b.height, b);
    this.store.saveOlder(blocks);
  }

  /** The last blocks we know about, oldest first, including ones from before we joined. */
  known() {
    const own = this.chain.blocks, floor = this.chain.height - SHOW, from = own[0]?.height ?? Infinity;
    const all = [...[...this.older.values()].filter(b => b.height > floor && b.height < from).sort((a, b) => a.height - b.height), ...own]; return this.chain.bare ? all.map(b => shownBlock(b, this.suite)) : all;
  }

  /**
   * Fill in the blocks from before we joined, newest stretch first, one block at a time.
   * Each stretch is replayed from one checkpoint to the next, so this also proves that the
   * checkpoints we took on trust were honest.
   */
  async fillIn() {
    if (!this.joined || this.latest === null || this.missing() > 0 || this.behind() > 3 || this.fill?.finished) return false;
    if (!this.fill) {
      const end = this.joined.height, floor = Math.max(0, this.chain.height - SHOW), from = Math.floor(floor / BUNDLE) * BUNDLE; // where a pack begins
      // Everything is here already, from the last time it ran? Then there's nothing to ask for.
      const mine = new Set(this.known().map(b => b.height)); let lacks = false; for (let h = floor + 1; h <= end && !lacks; h++) lacks = !mine.has(h); if (!lacks) { this.fill = { finished: true }; return false; }
      const all = (await this.findCheckpoint(from, null)).steps, rounds = await this.packedRounds(all).catch(() => new Map());
      const below = all.filter(s => s.chain.height <= floor).at(-1), stops = all.filter(s => s === below || s.chain.height > floor).filter(s => s.chain.height <= end);
      const heights = new Set(this.known().map(b => b.height));
      if (stops[0] && stops[0].chain.height > floor && stops[0].chain.height <= SHOW) stops.unshift({ chain: new Chain(this.genesis), cursor: undefined });
      const has = (a, b) => { for (let h = a + 1; h <= b; h++) if (!this.older.has(h)) return false; return true; };
      const stretches = stops.slice(1).map((to, i) => ({ from: stops[i], to })).filter(s => !has(s.from.chain.height, s.to.chain.height)).reverse(), ready = s => rounds.has(s.from.chain.nextRound.toString()) && rounds.has((s.to.chain.nextRound - 1n).toString());
      const oldest_ = stretches.at(-1); stretches.sort((a, b) => ready(b) - ready(a) || b.to.chain.height - a.to.chain.height); // those that take no time first
      const oldest = oldest_?.from.chain, posts = !oldest ? [] : oldest.last ? await this.ledger.readBack(oldest.usedUntil - MAIL_LIFE) : await this.ledger.read(oldest_.from.cursor);
      this.fill = { stretches, rounds, posts: posts.flatMap(m => unbundle(m.text && decodePost(m.text)).map(post => ({ signature: m.signature, time: m.time, post }))) };
      for (const m of posts) if (m.text) this.hearNotice(m.text);
      // Working out old blocks takes a while. Who posted each one first is a good guess until then.
      for (const { time, post: p } of this.fill.posts) {
        const h = p?.type === 'block' && p.parts ? this.chain.heightOf(p.round) : 0;
        if (h > floor && h <= this.chain.height && !heights.has(h) && !this.light.has(h) && this.chain.locked.has(p.by) && this.chain.heard(p, p.by, p.round)) this.light.set(h, { height: h, time, producer: p.by });
      }
    }
    const s = this.fill.stretches[0];
    if (!s) { this.fill = { finished: true }; return false; }
    if (!s.chain) {
      s.chain = s.from.chain.sketch(); // the original is where the stretch before this one ends
      const used = s.chain.usedUntil;
      s.at = used ? this.fill.posts.findIndex(m => m.time > used) : s.from.cursor ? this.fill.posts.findLastIndex(m => m.signature === s.from.cursor) + 1 : 0;
      if (s.at < 0) s.at = this.fill.posts.length;
      if (used) s.chain.posts = s.chain.keep(this.fill.posts.slice(0, s.at).filter(m => m.post).map(m => ({ ...m.post, time: m.time })));
      s.blocks = [];
    }
    const { chain } = s, id = chain.nextRound;
    this.filling = chain.height + 1;
    const round = this.fill.rounds.get(id.toString()) ?? await this.ore.readRound(id, chain.last?.time, () => this.missing() <= 0, true); if (!round) return false; // the newest rounds go first
    const swift = chain.swift(chain.height + 1), posts = [], near = this.fill.posts.slice(s.at).filter(m => m.time <= round.time + this.genesis.timing.produceBy);
    const { cut } = chain.cutoff(round, near.filter(m => m.post).map(m => ({ ...m.post, time: m.time })));
    for (; s.at < this.fill.posts.length && this.fill.posts[s.at].time <= cut; s.at++) {
      const m = this.fill.posts[s.at];
      if (m.post && (swift || m.post.type !== 'mail')) posts.push({ ...m.post, time: m.time });
    }
    const block = chain.step(round, posts);
    this.note([block]);
    s.blocks.push(block);
    this.older.set(block.height, block);
    if (chain.height < s.to.chain.height) return true;
    this.fill.stretches.shift();
    if (chain.fingerprint !== s.to.chain.fingerprint) {
      this.fill = { finished: true };
      this.mismatch = chain.height;
      throw new Error(`the checkpoint of block ${chain.height} does not match its history`);
    }
    this.store.saveOlder(s.blocks);
    this.log(`Filled in blocks ${s.blocks[0].height} to ${chain.height}, and they match the checkpoint`);
    return true;
  }

  /**
   * ORE's rounds as the packs have them (see history.js), which is a small fraction of what reading them from Solana takes.
   * A pack only counts if playing it ends at the fingerprint of a checkpoint we trust. Returns a map from a round's number to the round.
   */
  async packedRounds(steps) {
    const at = new Map(steps.map(s => [s.chain.height, s.chain])), rounds = new Map(), wanted = [...at.keys()].filter(h => h % BUNDLE === 0 && at.has(h + BUNDLE));
    if (!wanted.length) return rounds;
    const c = new history.Collector(this.chain.id);
    for (const m of await this.ledger.back(history.historyAddress(this.chain.id), at.get(Math.min(...wanted)).last?.time ?? 0)) {
      const p = m.text && c.add(m.text, m.time), goal = p && at.get(p.from + p.count);
      if (!p || p.count !== BUNDLE || !wanted.includes(p.from) || p.end !== goal?.fingerprint || rounds.has((goal.nextRound - 1n).toString())) continue;
      const chain = at.get(p.from).sketch(), got = [];
      try { for (const { round, posts } of history.unpack(chain, p.bytes)) { got.push(round); chain.step(round, posts); await new Promise(r => setImmediate(r)); } } catch { continue; } finally { chain.retelling = false; }
      if (chain.fingerprint === goal.fingerprint) for (const r of got) rounds.set(r.id, r);
    }
    return rounds;
  }

  /** Read back through the checkpoint posts until they lead somewhere we can trust. */
  /**
   * Who had FRONK locked when this version came out. Everybody who runs it trusts it anyway, so newcomers start from
   * there instead of from the founder, whose role may have ended long ago. (See test/anchor.mjs.)
   */
  get anchor() {
    if (this.anchor_ === undefined) { let a = null; try { a = JSON.parse(fs.readFileSync(path.join(HERE, 'anchor.json'), 'utf8')); } catch { /* none */ } this.anchor_ = a?.chain === this.chain.id ? { height: a.height, time: a.time, weights: new Map(a.lockers.map(([x, n]) => [x, BigInt(n)])), retired: a.retired } : null; }
    return this.anchor_;
  }
  /**
   * The newest checkpoint we can trust, and those on the way to it. `floor` asks for all of them after that block,
   * trusting nobody but the founder at first.
   */
  async findCheckpoint(floor, known = this.trusted()) {
    const { id } = this.chain, all = [], fresh = !known?.weights;
    const before = known; if (fresh) known = this.anchor ?? known;
    const own = !fresh ? this.chain.last?.time ?? 0 : Math.max(0, (this.anchor?.time ?? 0) - 3600);
    const read = async (address, since) => {
      const messages = await this.ledger.back(address, since);
      for (const m of messages) if (m.text?.startsWith('RkE')) { const p = decodePost(m.text); if (p?.type === 'agree') this.watch(p); }
      return messages;
    };
    if (known?.weights && this.latest !== null && this.chain.stacked(this.top()) && this.chain.stacked(this.top() - checkpoint.LEVELS[1])) { const got = await this.findStacked(floor, known, own); if (got) return got; }
    // The big ones first. What they say about whom to trust is where the next level starts.
    let trust = known, newest = null, full = null;
    // What we accepted before needn't be read again.
    if (floor === undefined && this.trail) for (const x of this.trail.filter(x => x.chain.height > this.chain.height - checkpoint.FULL_EVERY * 2)) { all.push(x); newest = x; trust = { weights: new Map(x.chain.history.at(-1)?.length ? x.chain.history.at(-1) : trust?.weights ?? []), retired: x.chain.retired || !!trust?.retired }; }
    if (floor === undefined && !newest && known?.weights && this.latest !== null) { const jumped = await this.jump(known); if (jumped) return jumped; }
    const thousand = this.genesis.timing.produceBy * 576; // about how many seconds a thousand blocks take, and rather more
    for (const level of known?.weights ? checkpoint.LEVELS : []) { // (knowing nobody, only the whole trail will do)
      const since = Math.max(newest?.time ?? 0, own - (level === checkpoint.LEVELS[2] ? 0 : level / 1000 * thousand * 1.5)), stop = floor !== undefined && level < 10_000 ? Math.min(since, this.whenAbout(floor - level)) : since;
      if (newest && floor === undefined && this.top() - newest.chain.height < level) continue; // there can't be a newer one
      const messages = await read(checkpoint.levelAddress(id, level), stop);
      if (!messages.length) continue;
      const got = checkpoint.follow(messages, this.genesis, id, trust, floor ?? Infinity, { strict: true, bases: all.map(x => ({ ...x, trusted: x.chain.height >= (floor ?? Infinity) || floor === undefined })) });
      all.push(...got.accepted); if (got.accepted.length) trust = got.known;
      for (const x of got.accepted) if (!newest || x.chain.height > newest.chain.height) newest = x;
    }
    const start = newest;
    if (start) {
      // Then only the last few small ones.
      const last = floor === undefined ? start : [...all].filter(x => x.chain.height <= floor).sort((a, b) => b.chain.height - a.chain.height)[0];
      if (last) {
        const messages = await read(checkpoint.checkpointAddress(id), last.time - 1);
        const got = checkpoint.follow(messages, this.genesis, id, floor === undefined ? trust : { weights: new Map(last.chain.history.at(-1) ?? []), retired: last.chain.retired }, floor ?? Infinity, { bases: all.map(x => ({ ...x, trusted: x.chain.height <= last.chain.height })) });
        all.push(...got.accepted);
        for (const x of got.accepted) if (x.chain.height > newest.chain.height) newest = x;
        if (got.accepted.length || floor === undefined || newest.chain.height > floor) return this.found(all, newest, floor);
      }
    }
    if (fresh && this.anchor) {
      const messages = await read(checkpoint.checkpointAddress(id), floor === undefined ? own : Math.min(own, this.whenAbout(floor - checkpoint.FULL_EVERY))), got = checkpoint.follow(messages, this.genesis, id, known, floor);
      if (got.newest) return this.found(got.accepted, got.newest, floor, got.steps);
      // The last full copy can be older than that, so look further back.
    }
    // Before there were levels, or if they led nowhere.
    for (let max = 1000; ; max *= 4) {
      const messages = await this.ledger.read(undefined, checkpoint.checkpointAddress(id), max), everything = messages.length < max || max > 1_000_000;
      for (const m of messages) if (m.text?.startsWith('RkE')) { const p = decodePost(m.text); if (p?.type === 'agree') this.watch(p); }
      let found = checkpoint.follow(messages, this.genesis, id, known, floor);
      if (everything && !found.newest && known !== before && !this.anchor?.retired) found = checkpoint.follow(messages, this.genesis, id, before, floor); // our own list led nowhere, so start from the founder
      // A brand-new node reads the whole trail, to be sure whether the founder has been retired.
      if (everything || (known?.weights && found.newest && (floor === undefined || found.steps[0]?.chain.height <= floor))) return this.found(found.accepted, found.newest, floor, found.steps);
    }
  }
  /**
   * Straight to the newest checkpoint: the last full copy, the last hundredth, and the few small ones since. What came
   * before doesn't need checking, because their fingerprints cover it. It only works while enough of the lockers we
   * know are still around. Otherwise it's the long way.
   */
  async jump(known) {
    const { id } = this.chain, { produceBy } = this.genesis.timing, now = await this.ledger.time(), all = [];
    let trust = known;
    const [, thousand, hundred] = checkpoint.LEVELS;
    // Are enough of them still signing? That takes one look at the last few minutes.
    const signing = new Map();
    for (const m of await this.ledger.back(checkpoint.checkpointAddress(id), now - 3 * MILESTONE * produceBy * 0.65)) if (m.text?.startsWith('RkE')) { const p = decodePost(m.text); if (p?.type === 'agree') (signing.get(p.height) ?? signing.set(p.height, new Set()).get(p.height)).add(p.by); }
    const sum = l => l.reduce((n, [, x]) => n + x, 0n), locked = [...known.weights];
    if (![...signing.values()].some(s => sum(locked.filter(([a]) => s.has(a))) * 2n > sum(locked))) return null;
    // The posts of just the last one at each level. The newest may still be on its way, so take the one before as well.
    for (const [address, blocks] of [[checkpoint.levelAddress(id, thousand), thousand], [checkpoint.levelAddress(id, hundred), hundred], [checkpoint.checkpointAddress(id), 0]]) {
      const base = all.at(-1), since = blocks ? now - blocks * produceBy * 0.65 : (base?.time ?? 0) - 1;
      if (!blocks && !base) return null;
      const got = checkpoint.follow(await this.ledger.back(address, since), this.genesis, id, trust, undefined, { bases: all.map(x => ({ ...x, trusted: true })), strict: true });
      all.push(...got.accepted); if (got.accepted.length) trust = got.known;
    }
    const newest = all.at(-1);
    return newest ? this.found(all, newest) : null;
  }
  /** The same since STACK_FROM (see climb.js). */
  async findStacked(floor, known, since) {
    if (floor !== undefined) {
      // From what we landed on before, or else from the newest whole copy that's older than that. Otherwise every small post there ever was would have to be read.
      const steps = await stepsAfter(this, this.landed ?? [], floor) ?? await stepsAfter(this, [await land(this, known, since, floor)].filter(Boolean), floor);
      return steps?.length ? { newest: steps.at(-1), steps } : null;
    }
    // From what we accepted before, from what we worked out ourselves, or from a whole ledger that others posted.
    // (Ours count once others had time to post them, because newcomers need every step in between.)
    const top = this.top(), before = (this.landmarks ?? []).filter(x => x.chain.height <= top - checkpoint.LEVELS[2]); let got = null;
    for (const from of [this.trail, before]) {
      if (!from?.length || top - from.at(-1).chain.height > copies.SPARSE || !this.chain.stacked(from.at(-1).chain.height)) continue;
      got = await climb(this, from, known); if (top - got.newest.chain.height < 2 * checkpoint.LEVELS[2]) break; got = null;
    }
    if (!got) { const base = await land(this, known, since); if (!base) return null; got = await climb(this, [base], known); this.landed = got.all; }
    this.trail = [...new Set([got.thousand, got.hundred, got.newest])].filter(Boolean).sort((a, b) => a.chain.height - b.chain.height);
    return got;
  }
  /** Remembers the last few, to go on from next time. */
  found(all, newest, floor, steps) {
    all = [...new Map(all.map(x => [x.chain.height, x])).values()].sort((a, b) => a.chain.height - b.chain.height);
    const full = [...all].reverse().find(x => x.fullAt === x.chain.height) ?? null;
    if (floor === undefined && newest) this.trail = [...new Set([full, [...all].reverse().find(x => x.chain.height % checkpoint.LEVELS[2] === 0), newest])].filter(Boolean).sort((a, b) => a.chain.height - b.chain.height);
    const below = [...all].reverse().find(x => x.chain.height <= (floor ?? -1));
    return { newest, full, steps: steps ?? [...(below ? [below] : []), ...all.filter(x => x.chain.height > (floor ?? Infinity))] };
  }
  /** About when a block was made. */
  whenAbout(height) { const { last } = this.chain; return !last || height >= this.chain.height ? last?.time ?? 0 : last.time - (this.chain.height - height) * this.genesis.timing.produceBy * 0.6; }

  /**
   * A checkpoint says which inbox posts are used up, but nobody vouches for that part. So
   * work it out from Solana: posts recorded by that round's deadline have been used.
   */
  async rewind({ chain, cursor }) {
    if (!chain.last) return cursor;
    const deadline = chain.usedUntil, since = deadline - Math.max(MAIL_LIFE, 12 * this.genesis.timing.produceBy);
    const used = (await this.ledger.readBack(since)).filter(m => m.time <= deadline);
    chain.posts = chain.keep(used.flatMap(m => unbundle(m.text && decodePost(m.text)).map(p => ({ ...p, time: m.time }))).filter(p => p.type));
    return used.at(-1)?.signature;
  }

  /** Whether most lockers came to another result than we did. It's over once two thirds of them agree with a later block of ours. */
  compare(block) { for (const v of block.settled) if (v.outvoted) this.mismatch = v.height; else if (v.agreed && v.height > (this.mismatch ?? Infinity)) this.mismatch = null; }

  /** Remember each tenth block's ledger until its checkpoint is settled. */
  milestone(chain, cursor) {
    if (chain.height % MILESTONE) return;
    this.milestones.set(chain.height, { chain: chain.sketch(), cursor, vote: chain.votes.find(v => v.height === chain.height) });
    for (const h of [...this.milestones.keys()].slice(0, -3)) this.milestones.delete(h);
    if (!chain.stacked(chain.height) || chain.height % checkpoint.LEVELS[2]) return;
    // The last two hundredths and thousandths, to see whether the updates that others post are right and to build ours on.
    const m = this.milestones.get(chain.height), big = checkpoint.LEVELS[1], all = [...(this.landmarks ?? []).filter(x => x.chain.height < chain.height), { ...stepOf(m.chain), why: 'own' }];
    this.landmarks = [...new Set([...all.filter(x => x.chain.height % big === 0).slice(-2), ...all.slice(-2)])].sort((a, b) => a.chain.height - b.chain.height);
    if (chain.height % big === 0 && copies.crowded(chain)) { m.spines = copies.spines(chain); if (chain.height % copies.SPARSE === 0) this.share(m.chain, m.spines); }
  }

  /** Every post we've seen, used up or not. */
  seen(type, height) {
    return [...this.chain.posts, ...this.inbox.map(m => m.post && { ...m.post, time: m.time })].filter(p => p?.type === type && p.height === height);
  }

  /** Lockers sign what they worked out; then one of them posts the checkpoint. */
  async agree() {
    if (this.sealed || this.sol === null || this.sol < 0.001) return;
    const now = this.ledgerNow || this.clock(), both = [this.ledger.inbox, checkpoint.checkpointAddress(this.chain.id)], { produceBy } = this.genesis.timing;
    for (const [height, m] of [...this.milestones].reverse()) {
      if (m.vote && now < m.vote.agreeBy) {
        for (const w of this.wallets) {
          if (!this.mayUse(w.address)) continue;
          const id = `agree:${height}:${w.address}`;
          // Until retired, the founder co-signs even without locking, so newcomers can follow a change of lockers.
          const vouch = w.address === this.genesis.founder && !m.chain.retired;
          if (!(m.chain.locked.has(w.address) || vouch) || this.done.has(id)) continue;
          this.done.add(id);
          // Never sign two different answers, not even after a restart or from a second computer.
          const mine = makeAgree(w, { height, fingerprint: m.chain.fingerprint }, this.chain.id), key = `${w.address}:${height}`;
          if ((this.signed[key] ?? mine.answer) !== mine.answer || this.seen('agree', height).some(a => a.by === w.address && a.answer !== mine.answer && agreeSigned(a, this.chain.id))) {
            this.log(`Not signing block ${height} again, because this wallet already signed something else for it`);
            continue;
          }
          if (!this.signed[key]) {
            this.signed = { ...Object.fromEntries(Object.entries(this.signed).filter(([k]) => Number(k.split(':')[1]) > height - 3000)), [key]: mine.answer };
            this.store.write('signed.json', this.signed);
          }
          try { await this.ledger.post(encodePost(mine), [both[0], ...checkpoint.placesOf(this.chain.id, m.chain)]); } catch (e) { this.done.delete(id); throw e; }
        }
      }
      if (m.posted) continue;
      const founder = !this.chain.retired && this.mine(this.genesis.founder);
      let key = null;
      if (m.vote) {
        const agreed = new Set(this.seen('agree', height).filter(a => m.vote.weights.some(([x]) => x === a.by) && agreeValid(a, m.chain.fingerprint, this.chain.id)).map(a => a.by));
        const weigh = list => list.reduce((n, [, w]) => n + w, 0n), enough = weigh(m.vote.weights.filter(([a]) => agreed.has(a))) * 3n >= weigh(m.vote.weights) * 2n;
        if (enough) m.enoughAt ??= now;
        const taken = this.seen('notice', height).some(n => m.vote.makers.includes(n.by));
        const turn = m.vote.makers.findIndex((a, i) => this.mine(a) && m.enoughAt !== undefined && now >= m.enoughAt + i * produceBy / 3);
        if (turn >= 0 && !taken && now < m.vote.makeBy - produceBy / 5) key = this.mine(m.vote.makers[turn]);
        // Even if somebody announced it: postCheckpoint looks whether it's really there.
        if (!key && founder && now > m.vote.makeBy) key = founder;
      } else key = founder || null; // before the lockers took over, or with none around
      if (!key) continue;
      // Somebody before us may be at it still: a whole copy takes minutes. As long as pieces of theirs keep coming, ours would only cost postage.
      const ahead = m.vote && now < m.vote.makeBy ? m.vote.makers.slice(0, m.vote.makers.indexOf(key.address)).filter(a => !this.mine(a)) : [];
      if (ahead.length) {
        if (now < (m.again ?? 0)) continue;
        if ((await this.ledger.recent(checkpoint.checkpointAddress(this.chain.id))).some(x => now - x.time < BUSY && checkpoint.posterOf(x.text, ahead))) { m.again = now + BUSY / 3; continue; }
      }
      m.posted = true;
      try { await this.postCheckpoint(key, m, both); } catch (e) { m.posted = false; throw e; }
    }
  }

  /**
   * Every twenty blocks the lockers look up who owns the shares in ORE Party's parties. Where that changed they say so, and one of
   * them posts the lists that two thirds agree on. The ledger splits what a party mines by its list (see shares.js).
   */
  async shareWithOwners() {
    if (this.sealed || this.sol === null || this.sol < 0.001 || !this.ore?.partyLists || this.genesis.oreNetwork === 'demo') return;
    for (const [height, m] of this.milestones) {
      const now = this.ledgerNow || this.clock(), { vote } = m;
      if (!sharesAt(m.chain, height) || !vote || now >= vote.makeBy) continue;
      const own = vote.weights.map(([a]) => this.mayUse(a) && this.mine(a)).filter(Boolean); if (!own.length) continue;
      if (now < vote.agreeBy) {
        const quiet = own.filter(w => !this.done.has(`shares:${height}:${w.address}`) && !this.seen('shares', height).some(p => p.by === w.address));
        if (quiet.length && !m.lists) { if (now - (m.askedAt ?? 0) < 15) continue; m.askedAt = now; }
        if (quiet.length) m.lists ??= (await this.ore.partyLists(m.chain)).map(list => ({ list, label: labelOf(list) }));
        if (m.lists?.length) for (const w of quiet) {
          const id = `shares:${height}:${w.address}`, p = { type: 'shares', height, by: w.address, lists: m.lists.map(x => x.label) }; p.sig = sign(w.seed, votedText(p, this.chain.id)); this.done.add(id);
          try { await this.ledger.post(encodePost(p)); } catch (e) { this.done.delete(id); throw e; }
        }
      }
      // The same people in the same order as for the checkpoint, so usually only one of them posts the lists.
      const turn = vote.makers.findIndex(a => own.some(w => w.address === a)); if (turn < 0 || !m.lists?.length) continue;
      const votes = this.seen('shares', height), weight = new Map(vote.weights), all = vote.weights.reduce((n, [, w]) => n + w, 0n), late = this.genesis.timing.produceBy / 3;
      const agreed = m.lists.filter(({ label }) => [...new Set(votes.filter(p => p.lists.includes(label)).map(p => p.by))].reduce((n, a) => n + (weight.get(a) ?? 0n), 0n) * 3n >= all * 2n); if (!agreed.length) continue;
      m.sharesAt ??= now; if (now < m.sharesAt + turn * late) continue;
      for (const { list, label } of agreed) {
        const id = `owners:${height}:${label}`, pieces = cutList(list), there = this.seen('owners', height).filter(p => p.label === label); if (this.done.has(id) || pieces.every(x => there.some(p => p.part === x.part && p.parts === x.parts && p.chunk === x.chunk && p.by === there[0].by))) continue;
        this.done.add(id); const key = this.mine(vote.makers[turn]);
        try { for (const x of pieces) { const p = { type: 'owners', height, label, ...x, by: key.address }; p.sig = sign(key.seed, ownersText(p, this.chain.id)); await this.ledger.post(encodePost(p)); } } catch (e) { this.done.delete(id); throw e; }
      }
    }
  }

  async postCheckpoint(key, { chain, cursor, spines }, both) {
    // Build on the newest checkpoint others will accept, whoever posted it.
    const found = await this.findCheckpoint(), { newest } = found;
    if (newest && newest.chain.height >= chain.height) return;
    const from = checkpoint.baseFor(chain, found), places = checkpoint.homesOf(this.chain.id, chain, from);
    const { pieces, notice, full } = checkpoint.pack(key, chain, cursor, from, places.length);
    let i = 0;
    await Promise.all(Array.from({ length: 10 }, async () => { while (i < pieces.length) await this.ledger.post(pieces[i++], places); }));
    await this.ledger.post(notice, [both[0], ...places]);
    this.log(`Posted a ${full ? 'full checkpoint' : 'checkpoint update'} at block ${chain.height} (${pieces.length + 1} posts)`);
    if (from && spines) { // who the lockers are and what a whole copy must look like, for whoever comes after a long time
      const at = checkpoint.LEVELS.filter(l => l >= checkpoint.LEVELS[1] && chain.height % l === 0).map(l => checkpoint.levelAddress(this.chain.id, l));
      await this.postBatch(copies.toPosts(key, this.chain.id, chain.height, copies.COVER, await copies.packCover(chain, spines), chain.room), at, 10);
    }
    if (chain.height % BUNDLE === 0) await this.postPack(chain.height - BUNDLE, key);
  }

  /** Many posts of which the last one says that the others are there. */
  async postBatch(posts, places, hands, going = () => true) {
    let i = 0; const last = posts.length - 1;
    await Promise.all(Array.from({ length: hands }, async () => { while (i < last && going()) await this.ledger.post(posts[i++], places); }));
    if (going()) await this.ledger.post(posts[last], places);
  }

  // ------------------------------------------------ passing on the whole ledger
  /** Each ten-thousandth block the lockers post a copy of everything together, for newcomers. Each posts a few of its 64 shelves. */
  share(chain, spines) { this.sharing = { chain, spines, height: chain.height, have: null, read: undefined, vote: chain.votes.find(v => v.height === chain.height) }; }
  /** After a restart it goes on where it was. */
  async resumeShare() {
    const h = Math.floor(this.chain.height / copies.SPARSE) * copies.SPARSE;
    if (this.sharing || !h || !this.chain.stacked(h) || this.chain.height - h > SHARE_FOR || this.store.read('shared.json', {}).height === h) return;
    const file = path.join(this.store.file('states'), `${h}.br`); if (!fs.existsSync(file)) return;
    try { const { chain } = checkpoint.restore(this.genesis, fs.readFileSync(file)); if (copies.crowded(chain)) this.share(chain, copies.spines(chain)); } catch { /* then others do it */ }
  }
  /** Which of these wallets posts a shelf, and who does if they don't: a few in turn, and from then on anybody. */
  async passLedger() {
    if (!this.resumed) { this.resumed = true; await this.resumeShare(); }
    const s = this.sharing; if (!s?.vote || this.sealed || this.sol === null || this.sol < 0.01) return;
    if (this.chain.height - s.height > SHARE_FOR) { this.sharing = null; return; }
    const { id } = this.chain, now = this.ledgerNow || this.clock(), late = now - s.chain.last.time, address = copies.copyAddress(id, s.height); if (late < 120) return;
    if (!s.cover) { s.bytes = await copies.packCover(s.chain, s.spines); s.cover = copies.openCover(this.genesis, s.bytes); s.have = Array(SHELVES).fill(null); s.loose = []; }
    // What's there already, and whether it's right.
    const more = await this.ledger.read(s.read, address, 100_000); if (more.length) { s.read = more.at(-1).signature; s.loose.push(...more); await copies.shelvesFor(s.cover, s.loose, id, s.have); s.have = s.have.map(x => x && true); if (s.loose.length > 40_000) s.loose = s.loose.slice(-20_000); }
    if (s.have.every(Boolean)) { this.log(`The copy of block ${s.height} is complete`); this.store.write('shared.json', { height: s.height }); this.sharing = null; return; }
    s.shelves ??= await copies.deal(s.chain);
    for (let no = 0; no < SHELVES; no++) {
      if (s.have[no] || s.mine?.has(no)) continue;
      const order = drawSeveral(`fronk-copy-${no}`, 5, s.chain.last, s.vote.weights), turn = order.findIndex(a => this.mine(a) && this.mayUse(a)), open = late > SHARE_TURN * order.length && this.wallets.find(w => s.chain.locked.has(w.address) && this.mayUse(w.address));
      if (!(turn >= 0 && late >= turn * SHARE_TURN) && !open) continue;
      const key = turn >= 0 ? this.mine(order[turn]) : open;
      await this.postBatch(copies.toPosts(key, id, s.height, no, await copies.packShelf(s.shelves[no]), this.chain.room), [address], 4, () => this.sharing === s && !this.stopped);
      (s.mine ??= new Set()).add(no); this.log(`Posted part ${no + 1} of ${SHELVES} of the copy of block ${s.height}`);
      return true;
    }
  }

  // ------------------------------------------------ the whole history
  /** A hundred blocks begin after this one, if it's a hundredth itself. */
  openBundle() { const { chain } = this; if (chain.height % BUNDLE === 0) this.bundles.set(chain.height, { from: history.opening(chain), state: chain.sketch(), blocks: [] }); }
  /** Remember what went into each block until its hundred are packed. */
  record(round, posts, made) {
    const { chain } = this, at = chain.height, start = Math.floor((at - 1) / BUNDLE) * BUNDLE, b = this.bundles.get(start);
    if (b?.blocks.length === at - 1 - start) b.blocks.push({ round, posts, made, cut: chain.last.cut });
    for (const v of chain.votes) this.prints.set(v.height, { print: v.fingerprint, by: { agree: v.agreeBy, make: v.makeBy } });
    for (const h of this.prints.keys()) if (h < at - 3 * BUNDLE) this.prints.delete(h);
    if (at % BUNDLE === 0) {
      this.openBundle();
      if (b) Object.assign(b, { end: chain.fingerprint, time: round.time });
      for (const h of [...this.bundles.keys()].slice(0, -3)) this.bundles.delete(h);
    }
    this.tell([{ height: at, round, posts, print: chain.fingerprint }]);
  }
  /** Whether a pack leads from where these blocks begin to where they end. */
  async leads(b, bytes) {
    const chain = b.state.sketch();
    try { for (const { round, posts } of history.unpack(chain, bytes)) { chain.step(round, posts); await new Promise(r => setImmediate(r)); } } catch { return false; }
    return chain.fingerprint === b.end;
  }
  /** The pack of the hundred blocks after `start`, played back here first. Null if we haven't seen all of them. */
  async makePack(start) {
    const b = this.bundles.get(start);
    if (!b?.end || b.blocks.length !== BUNDLE) return null;
    for (const whole of b.from.lean ? [false, true] : [true]) {
      const bytes = await history.pack(b.from, b.blocks, this.prints, this.chain.id, whole);
      if (await this.leads(b, bytes)) return { from: start, count: BUNDLE, start: b.from.print, end: b.end, bytes };
    }
    return null;
  }
  async postPack(start, key) {
    const b = this.bundles.get(start);
    if (!b?.end || b.done) return false;
    b.done = true;
    try {
      const pack = await this.makePack(start), texts = pack && history.toPosts(key, pack, this.chain.id, this.chain.big(this.chain.height + 1));
      if (!texts) return false;
      await this.postAll(texts);
      this.log(`Posted the history of blocks ${start + 1} to ${start + BUNDLE} (${texts.length} posts)`);
      return true;
    } catch (e) { b.done = false; throw e; }
  }
  async postAll(texts) {
    const address = history.historyAddress(this.chain.id);
    let i = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (i < texts.length) await this.ledger.post(texts[i++], address); }));
  }
  /** Whoever posts a hundredth checkpoint posts its history as well. If they didn't, others do, one after another. */
  async fillPacks() {
    if (this.sealed || this.sol === null || this.sol < 0.005 || this.behind() > 3) return;
    const key = this.wallets.find(w => this.chain.locked.has(w.address) && this.mayUse(w.address)) ?? (this.chain.retired ? null : this.mine(this.genesis.founder));
    if (!key) return;
    const now = this.ledgerNow || this.clock(), rank = start => { const of = a => crypto.createHash('sha256').update(`${a}:${start}`).digest('hex'), me = of(key.address); return [...this.chain.locked.keys()].filter(a => of(a) < me).length; };
    const due = [...this.bundles].filter(([start, b]) => b.end && b.blocks.length === BUNDLE && !b.done && now > b.time + this.genesis.timing.produceBy * (4 + rank(start) / 2)).map(([start]) => start);
    if (due.length) {
      const packs = await this.seePacks(await this.ledger.back(history.historyAddress(this.chain.id), Math.min(...due.map(s => this.bundles.get(s).time))));
      for (const start of due) {
        const b = this.bundles.get(start);
        for (const p of packs) if (b && !b.done && p.from === start && p.count === BUNDLE && p.end === b.end && await this.leads(b, p.bytes)) b.done = true;
        await this.postPack(start, key);
      }
      return;
    }
    // Somebody with everything adds what was never posted, such as the first blocks. Only where posting is free.
    if (!this.past.on || !this.historian || this.genesis.postNetwork === 'mainnet' || !this.past.have || this.sol < 0.05) return;
    if (!this.lookedBack || this.clock() - this.lookedBack > 6 * 3600) { for (let before; ;) { const p = await this.ledger.page(history.historyAddress(this.chain.id), before); await this.seePacks(p.texts.map(text => ({ text }))); if (!p.next) break; before = p.next; } this.lookedBack = this.clock(); }
    const mine = await this.ask('packs'), ends = new Map(mine.map(p => [p.from + p.count, p.end])), limit = Math.floor((this.chain.height - 3 * BUNDLE) / BUNDLE) * BUNDLE, there = new Set();
    for (const [k, set] of this.posted) { const [from, count] = k.split(':').map(Number); if (set.has(ends.get(from + count))) for (let h = from; h < from + count; h += MILESTONE) there.add(h); }
    const gaps = mine.filter(p => p.from + p.count <= limit && !there.has(p.from));
    if (!gaps.length) return;
    const { from, count, end } = gaps[crypto.randomInt(Math.min(gaps.length, 20))], pack = await this.ask('pack', { from }), texts = pack && history.toPosts(key, { ...pack, bytes: Buffer.from(pack.bytes) }, this.chain.id, this.chain.big(this.chain.height + 1));
    this.seePosted({ from, count, end });
    if (!texts) return;
    await this.postAll(texts);
    this.log(`Posted the history of blocks ${from + 1} to ${from + count}, which nobody had (${gaps.length - 1} left)`);
    return gaps.length > 1;
  }
  seePosted({ from, count, end }) { const k = `${from}:${count}`, set = this.posted.get(k) ?? this.posted.set(k, new Set()).get(k); if (set.size < 50) set.add(end); }
  /** Reads packs and remembers which there are. */
  async seePacks(list) {
    const found = [], c = new history.Collector(this.chain.id); this.collector ??= new history.Collector(this.chain.id);
    for (const [i, { text }] of list.entries()) { const p = c.add(text); if (p) found.push(p); const q = this.collector.add(text) ?? p; if (q) this.seePosted(q); if (i % 100 === 99) await new Promise(r => setImmediate(r)); }
    return found;
  }

  /** Start or stop keeping everything since block 1. */
  startHistorian() {
    if (this.historian || !this.past.on) return;
    const dir = path.resolve(this.store.dir), worker = this.historian = new Worker(new URL('./historian.js', import.meta.url), { workerData: { dir, archive: dir, genesis: this.genesis, gift: this.shared } });
    worker.unref();
    worker.on('message', m => {
      if (this.historian !== worker) return;
      if (m.what === 'answer') { const q = this.asking.get(m.n); this.asking.delete(m.n); if (m.error) q?.no(new Error(m.error)); else q?.ok(m.value); }
      else if (m.what === 'at') { const { have, since, height, working, top, size, waiting, checkers } = m; Object.assign(this.past, { have, since, height, working, top, size, waiting, checkers, trouble: null }); }
      else if (m.what === 'want') this.wanted = { again: m.again, kind: 0 };
      else if (m.what === 'enough') this.wanted = null;
      else if (m.what === 'gift') this.past.gift = m.error ?? m.packs ? 'Found some history in the file' : 'There’s nothing in that file that’s missing here';
      else if (m.what === 'trouble') { this.past.trouble = m.message; this.log(`Problem (keeping the history): ${m.message}`); }
    });
    const gone = e => { if (this.historian !== worker) return; this.historian = null; for (const q of this.asking.values()) q.no(new Error('The history isn’t open')); this.asking.clear(); if (e instanceof Error) { this.past.trouble = e.message; this.log(`Problem (keeping the history): ${e.message}`); } };
    worker.on('error', gone); worker.on('exit', gone);
    this.tell([]);
  }
  async stopHistorian() { const w = this.historian; if (!w) return; this.wanted = null; const over = new Promise(r => w.once('exit', r)); w.postMessage({ do: 'stop' }); await Promise.race([over, new Promise(r => setTimeout(r, 5000))]); if (this.historian === w) { await w.terminate(); this.historian = null; } }
  tell(blocks) { this.historian?.postMessage({ do: 'news', top: this.chain.height, lockers: [...this.chain.locked.keys()], blocks }); }
  /** Something from the shelf. */
  ask(about, more) {
    if (!this.historian) return Promise.reject(new Error('This node only keeps the newest blocks. Turn on the full history under Settings to see older ones'));
    const n = ++this.asked;
    return new Promise((ok, no) => { this.asking.set(n, { ok, no }); this.historian.postMessage({ do: 'ask', about, ...more, n_: n }); });
  }
  /** Fetch posted packs for it, and full checkpoints to start from, a page at a time without getting in the way of anything else. */
  async fetchPast() {
    if (!this.wanted || !this.historian || this.behind() > 3) return;
    // Lately there are many places to start from. Long ago, every ten-thousandth block will do.
    const w = this.wanted, { id } = this.chain, [far, near] = checkpoint.LEVELS, since = this.clock() - 1.1 * far * this.genesis.timing.produceBy * 0.65;
    const [about, address, till] = [['starts', checkpoint.levelAddress(id, near), since], ['starts', checkpoint.levelAddress(id, far), 0], ['packs', history.historyAddress(id), 0]][w.kind];
    const p = await this.ledger.page(address, w.before), tops = this.pastTops ??= {}, known = w.again && tops[address] ? p.signatures.indexOf(tops[address]) : -1;
    if (this.wanted !== w) return; // it has had enough meanwhile
    if (!w.before) w.top = p.signatures[0];
    const n = known >= 0 ? known : p.texts.length, over = known >= 0 || !p.next || p.times.at(-1) < till, last = over && w.kind === 2;
    this.historian?.postMessage({ do: 'page', about, texts: p.texts.slice(0, n), times: p.times.slice(0, n), last });
    if (over) tops[address] = w.top;
    this.wanted = last ? null : over ? { again: w.again, kind: w.kind + 1 } : { ...w, before: p.next };
  }
  /** Where a file with the history goes, and where one is looked for. Not in the data folder, because that must never be shared. */
  get shared() { return path.join(path.dirname(path.resolve(this.store.dir)), 'FronkChain history.fronk'); }
  async setPast({ do: what, file }) { // (a path that starts with two slashes names another computer, and Windows would sign in to it)
    if (what === 'full' || what === 'light') { this.past = { on: what === 'full' }; this.store.write('full.json', this.past); if (this.past.on) this.startHistorian(); else { await this.stopHistorian(); fs.rmSync(path.join(this.store.dir, 'full'), { recursive: true, force: true }); } return {}; }
    if (what === 'save') return this.ask('save', { file: this.shared });
    if (what === 'load') { if (!this.historian) throw new Error('Turn on the full history first'); const f = path.resolve(String(file || this.shared)); if (/^[\\/]{2}/.test(f)) throw new Error('Copy the file to this computer first'); if (!fs.existsSync(f)) throw new Error(`There is no file at ${f}`); this.historian.postMessage({ do: 'gift', file: f }); return {}; }
    throw new Error('Unknown request');
  }
  history() { const { on, have = 0, since = 0, height = 0, working = 0, size = 0, waiting = false, trouble = null, gift = null } = this.past; return { on, have, since, height, working, top: this.chain.height, size, waiting, trouble, gift, file: this.shared }; }

  // ------------------------------------------------ the chain itself
  advance() {
    for (; ;) {
      const round = this.rounds.get(this.chain.nextRound);
      if (!round) return;
      if (this.stuck?.id === round.id && this.clock() < this.stuck.until) return;
      const all = this.inbox.filter(m => m.post).map(m => ({ ...m.post, time: m.time }));
      const { cut, made } = this.chain.cutoff(round, all), swift = this.chain.swift(this.chain.height + 1);
      // Once we've seen the winning block, look once more in case another landed in the same second.
      if (made && this.solanaTime <= cut + swift.lag) return;
      if (!made && !(this.solanaTime > cut + (swift ? swift.lag * 3 : this.settle))) return;
      let n = 0;
      while (n < this.inbox.length && this.inbox[n].time <= cut) n++;
      const used = this.inbox.slice(0, n);
      const posts = used.filter(m => m.post && (swift || m.post.type !== 'mail')).map(m => ({ ...m.post, time: m.time }));
      const cursor = used.at(-1)?.signature ?? this.archivedTo;
      let block; try { block = this.chain.step(round, posts); } catch (e) { this.startOver(round, e); throw e; }
      this.note([block]);
      this.store.archive(this.chain, round, posts, cursor);
      this.record(round, posts, block);
      this.inbox.splice(0, n);
      this.archivedTo = cursor;
      this.lastRound = round;
      const live = this.latest !== null && this.behind() <= 1;
      if (live) { // for the progress bar
        this.arrived = this.ledgerNow || this.clock();
        const took = this.arrived - round.time;
        // The first one after catching up was late because we were, so it says nothing about how long they take.
        if (this.wasLive && took > 0 && took < this.genesis.timing.produceBy / 2) this.delays = [...(this.delays ?? []), took].slice(-9);
      }
      this.wasLive = this.latest !== null && this.behind() <= 0;
      this.milestone(this.chain, this.archivedTo);
      this.compare(block);
      this.rounds.delete(BigInt(round.id)); this.mining?.keep(round); this.hearLode(round);
      const old = this.clock() - 48 * this.genesis.timing.produceBy;
      // A battle move that missed its turn never counts, and costs nothing.
      this.pending = this.pending.filter(p => p.since > old && !(this.chain.bare && PLAY_KINDS.includes(p.op.kind)) && (p.op.kind === 'play' ? this.playWaits(p.op) : p.op.kind === 'cast' ? this.castWaits(p.op) : p.op.kind === 'move' ? p.op.turn === this.chain.battle?.turn && !this.chain.battle.moves.some(([a]) => a === p.op.from) : p.op.nonce >= (this.chain.nonces.get(p.op.from) ?? 0)));
      this.store.write('pending.json', this.pending);
      const who = !block.producer ? 'nobody made the block' : `made by ${this.mine(block.producer)?.name ?? block.producer.slice(0, 6)}`;
      if (block.height % 100 === 0) this.nag();
      this.log(`Block ${block.height} (ORE round ${round.id}): ${who}, ${(b => `${b.ops.length} ${b.ops.length === 1 ? 'transaction' : 'transactions'}${b.later ? `, ${b.later} ${b.later === 1 ? 'cast' : 'casts'}` : ''}`)(shownBlock(block, this.suite))}, fingerprint ${block.fingerprint.slice(0, 8)}`);
    }
  }

  // ------------------------------------------------ duties
  async postBlocks(key, round, ops, swift) {
    // If posting was interrupted, finish the same block. Parts of two different ones don't fit together.
    const id = `${round}:${key.address}`;
    let blocks = this.half?.id === id ? this.half.blocks : null;
    if (blocks) { /* carry on */ } else if (swift) {
      // Point to transfers everyone can already see on Solana; include the rest whole.
      const fresh = [this.chain.playFrom, this.chain.fightFrom, this.chain.fishFrom, this.chain.refishFrom, this.chain.refightFrom, this.chain.leanFrom, this.chain.appsFrom, this.chain.stackFrom].includes(this.chain.heightOf(round)) ? this.chain.usedUntil : 0; // see mailFrom in step()
      const since = Math.max(this.chain.mailFrom ?? Infinity, fresh, this.ledgerNow - MAIL_LIFE * 0.8), posted = new Set();
      for (const m of [...this.chain.posts, ...this.inbox.map(m => ({ ...m.post, time: m.time }))]) if (m.type === 'mail' && m.time > since && ((!m.together && m.op.kind !== 'pause') || this.chain.stacked(this.chain.heightOf(round)))) posted.add(opId(m.op));
      blocks = makeSwiftBlocks(key, round, ops, posted, this.chain.id, this.chain.linking(this.chain.heightOf(round)), this.chain.big(this.chain.heightOf(round)) ? BIG_POST_BYTES : undefined);
    } else blocks = makeBlocks(key, round, ops, this.chain.id);
    this.half = { id, blocks: [...blocks] };
    const todo = [...blocks];
    const results = await Promise.allSettled(Array.from({ length: 5 }, async () => {
      for (let b; (b = todo.shift());) { await this.ledger.post(encodePost(b)); this.half.blocks = this.half.blocks.filter(x => x !== b); }
    }));
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async work() {
    if (this.sealed || (this.sol !== null && this.sol < 0.001)) return; // no password or postage; the wallet says so
    await this.reportCheats();
    const now = this.clock(), { timing } = this.genesis;
    for (const round of new Map([...this.early, ...this.endings, ...this.rounds]).values()) {
      const swift = this.chain.swift(this.chain.heightOf(round.id)), clock = swift ? this.ledgerNow : now;
      if (clock > round.time + (swift ? swift.giveUp * 0.9 : timing.produceBy * 0.87)) continue; // too late to land safely
      const d = this.chain.duties(round);
      if (!d) continue;
      const order = d.starts ? [...d.starts.keys()] : [d.runner, ...d.standIns], turns = d.starts ? null : swift ? this.chain.turns(d, this.chain.heightOf(round.id)) : timing.standIn;
      for (let i = 0; i < order.length; i++) {
        const key = this.mine(order[i]), id = `block:${round.id}:${order[i]}`;
        const start = round.time + (d.starts ? d.starts.get(order[i]) : i ? turns[i - 1] : 0);
        if (!key || !this.mayUse(key.address) || this.done.has(id) || clock < start) continue;
        // Somebody ahead of us may have posted in the last few seconds.
        const ahead = order.slice(0, i).filter(Boolean), posted = p => p?.type === 'block' && p.round === round.id && ahead.includes(p.by);
        if (ahead.length) {
          if (this.sawBlock?.round === round.id && clock < this.sawBlock.again) continue;
          // A whole one that counts is all it takes, however long it takes to become final here. Ours would only cost postage.
          const whole = l => !!swift && this.chain.offers(round, l, d, this.chain.open).some(o => o.by !== order[i]), own = this.inbox.filter(m => m.post?.type === 'block').map(m => ({ ...m.post, time: m.time }));
          if (whole(own)) { this.done.add(id); continue; }
          if (own.some(posted) && !swift) continue;
          const seen_ = (await this.ledger.recent()).map(m => ({ ...decodePost(m.text), time: m.time })).filter(p => p.type === 'block');
          if (whole([...own, ...seen_])) { this.sawBlock = { round: round.id, again: clock + 6 }; continue; } // not final yet, so look again in case it goes away
          // If theirs turns out to be missing pieces, step in after all.
          if ([...own, ...seen_].some(posted) && (!swift || clock < start + swift.turns[0])) continue;
        }
        this.done.add(id);
        // Everything still waiting goes in, even if another recent block has it too. That block
        // may not be the one that counts, and a transfer can't go through twice.
        const ops = this.outlook().real.filter(o => !LOOSE.includes(o.kind)); // those count by themselves
        const asked = this.ledgerNow;
        try { await this.postBlocks(key, round.id, ops, swift); } catch (e) { this.done.delete(id); throw e; }
        // How quick this node was, for its settings page.
        if (start === round.time && swift) this.reactions = [...(this.reactions ?? []), { height: this.chain.heightOf(round.id), secs: Math.max(0, Math.round((this.ledgerNow || asked) - round.time)), held: Math.round((this.ore.held + this.ledger.held - (this.early.get(BigInt(round.id))?.held ?? this.ore.held + this.ledger.held)) / 1000) }].slice(-20);
        break;
      }
    }
    // The chain has gone quiet and people are waiting: anyone may make the next block.
    const newest = [...this.endings.values()].at(-1);
    const rescue = newest && this.chain.swift(this.chain.heightOf(newest.id));
    if (this.chain.open && this.pending.length && rescue && this.ledgerNow >= newest.time + rescue.turns.at(-1) + 5 && this.ledgerNow < newest.time + rescue.giveUp * 0.9) {
      const id = `rescue:${newest.id}`;
      if (!this.done.has(id) && !this.inbox.some(m => m.post?.type === 'block' && m.post.round === newest.id)) {
        this.done.add(id);
        await this.postBlocks(this.wallets[0], newest.id, this.outlook().real.filter(o => !LOOSE.includes(o.kind)), rescue);
        this.log('Nobody has made a block for a while, so this node stepped in');
      }
    }
    // Remind the others about our own transfers if they're taking unusually long.
    const again = this.hold() ? [] : this.pending.filter(p => p.sentAt && now - p.sentAt >= timing.produceBy * 3); // nobody can take them while ORE has stopped for (const p of again) p.sentAt = now;
    for (const text of this.inPosts(again.map(p => p.op))) await this.ledger.post(text);
    for (const c of this.chain.checks) {
      const key = this.mine(c.checker), id = `check:${c.round}`;
      if (!key || this.done.has(id) || now > c.deadline) continue;
      const block = this.chain.blocks.find(b => b.round === c.round);
      if (!block) continue;
      this.done.add(id);
      try {
        await this.ledger.post(encodePost(makeCheck(key, { round: c.round, fingerprint: block.fingerprint }, this.chain.id)));
      } catch (e) { this.done.delete(id); throw e; }
    }
  }

  /** Whether test SOL should arrive any moment. */
  get coming() { return !!this.drip.ok && this.sol < LOW && this.clock() - this.drip.at < 600; }
  /** What this node's SOL looked like every hour of the last week. Only for saying how long it lasts. */
  burn(now) {
    if (this.sol === null || this.sol === undefined) return;
    const l = this.fuelLog ??= this.store.read('fuel.json', []); if (l.length && now - l.at(-1)[0] < 3600 && Math.abs(l.at(-1)[1] - this.sol) < 0.002) return;
    this.fuelLog = [...l.filter(([t]) => now - t < 7 * 86_400), [Math.floor(now), this.sol]].slice(-400); this.store.write('fuel.json', this.fuelLog);
  }
  /** How much of it goes in a day, going by the hours in which it only went down, and how many days are left. */
  fuel() {
    const l = this.fuelLog ?? []; let used = 0, over = 0;
    for (let i = 1; i < l.length; i++) { const [t, a] = l[i - 1], [u, b] = l[i]; if (b <= a && u - t < 4 * 3600) { used += a - b; over += u - t; } }
    const daily = over >= 6 * 3600 ? used / over * 86_400 : null;
    return { daily, days: daily > 0 && this.sol !== null ? this.sol / daily : null };
  }
  async checkPostage() {
    // It only changes when we post something, or when somebody sends some. Those who are out of it want to know soon.
    const at = this.clock(), posted = this.ledger.posted ?? 0; if (this.sol > LOW && this.solSeen?.posted === posted && Math.abs(at - this.solSeen.at) < 300) return;
    this.sol = await this.ledger.balance(); this.solSeen = { at, posted };
    const now = this.clock(); this.burn(now);
    if (!this.faucet || this.sol >= LOW || now < (this.drip.next ?? 0)) return;
    // Written down before asking, so even a crash can't make us ask over and over.
    this.store.write('faucet.json', this.drip = { next: now + 3600 });
    this.log('Running low on test SOL, so asking a faucet for some');
    this.drip = { ...await this.faucet(this.postage.address, now), at: now };
    this.store.write('faucet.json', this.drip);
    this.log(this.drip.ok ? 'The faucet is sending test SOL' : `No test SOL this time: ${this.drip.note}`);
  }

  // ------------------------------------------------ running
  /** How long to wait before looking again: briefly while a round is being decided, longer otherwise. */
  pace(ore) {
    const b = this.board, quick = this.poll / 4;
    if (this.hold()) return this.poll * 2; // no hurry, and the servers will be glad
    if (!b || !this.chain.swift(this.chain.heightOf(b.roundId)) || (!ore && this.behind() > 5)) return this.poll; // photos of live rounds matter most to those who are behind
    const left = (Number(b.endSlot - b.slot) * (this.slotSecs ?? SLOT)) - (this.clock() - b.at);
    if (ore && left <= 0 && left > -STILL && this.poll >= 1000 && b.endSlot < 2n ** 60n && this.snapshots.has(b.roundId)) return Math.max(quick, (STILL + left) * 1000); // betting has closed, we have our photo, and ORE takes its time
    if (ore) return b.endSlot > 2n ** 60n ? this.poll / 2 : left > 0 ? Math.max(Math.min(this.poll, Math.max(quick, left * 1000)), this.poll < 1000 ? 0 : Math.min(CALM, (left - 8) * 1000)) : quick; // nothing changes there while people are betting
    return this.behind() > 0 ? quick : this.poll;
  }

  /**
   * How long until the next look at the inbox. The public server allows ten in ten seconds for everybody in the
   * house, and nothing can be settled in the first seconds after a round, so don't waste any on those.
   */
  inboxPace() {
    const wait = this.pace(), left = this.ledger.left?.getSignaturesForAddress, since = this.clock() - (this.turned ?? 0);
    if (this.latest === null || this.poll < 1000 || this.behind() <= 0 || this.behind() > 5) return wait;
    return Math.max(wait, (FIRST - since) * 1000, left && left.n <= 3 && Date.now() - left.at < 10_000 ? 2500 : 0);
  }
  /** Get on with it right away: something these were waiting for just happened. */
  rouse(...names) { for (const n of names) this.naps.get(n)?.(); }

  start() {
    this.startHistorian();
    this.careful = true; this.checked.clear();
    const loop = async (name, job, every) => {
      while (!this.stopped) {
        let again = false;
        try { again = await job(); delete this.problems[name]; } catch (e) {
          if (this.problems[name] !== e.message && !this.held) this.log(`Problem (${name}): ${e.message}`);
          this.problems[name] = e.message;
        }
        let nap = this.poll; try { nap = every(); } catch { /* the usual pause, then */ } // nothing may ever end a loop
        if (!again) await new Promise(r => { const t = setTimeout(r, nap); this.naps.set(name, () => { clearTimeout(t); r(); }); });
      }
    };
    this.running = Promise.all([
      loop('watching ORE', () => this.watchOre(), () => this.pace(true)),
      ...(this.oreSeed ? [loop('hearing the winning tile', () => this.hearTile(), () => 600)] : []),
      loop('finishing rounds', () => this.readEndings(), () => this.pace()),
      loop('reading ORE', () => this.readOre(), () => this.poll),
      loop('following the chain', async () => {
        await this.skipAhead();
        // Just started? A checkpoint may make most posts since last time unnecessary, or all since the beginning, so that goes first.
        if (this.latest !== null || this.full) await this.readInbox();
        this.advance(); this.report();
      }, () => this.inboxPace()),
      loop('noticing when ORE stops', () => this.sayHold(), () => this.poll),
      loop('making blocks', () => this.work(), () => this.pace() / 2),
      loop('agreeing on checkpoints', () => this.agree(), () => this.poll),
      loop('looking up party shares', () => this.shareWithOwners(), () => this.poll),
      loop('passing on the ledger', () => this.passLedger(), () => this.poll * 40),
      loop('filling in older blocks', () => this.fillIn(), () => this.poll * 4),
      loop('looking for other devices', () => this.beat(), () => this.pace()),
      loop('passing on notices', () => this.passOn(), () => this.poll * 5),
      loop('locking rewards', () => this.lockRewards(), () => this.poll * 2),
      loop('looking up ORE', () => this.lookUpOre(), () => this.poll * 4),
      loop('looking up Hard Hats', () => this.lookUpFaces(), () => this.poll * 4),
      ...(this.oreNames ? [loop('looking up ORE names', () => this.lookUpNames(), () => 2000)] : []),
      loop('casting again', () => this.castAgain(), () => this.pace()),
      loop('looking after invites', () => this.invites.look(), () => this.poll * 4),
      loop('postage', () => this.checkPostage(), () => this.poll * 10),
      loop('passing on the history', () => this.fillPacks(), () => this.poll * 15),
      loop('fetching the history', () => this.fetchPast(), () => this.poll / 2),
    ]);
    return this.running;
  }
  async stop() { this.stopped = true; this.server?.close(); this.beside?.close(); await this.stopHistorian(); await this.running; }

  // ------------------------------------------------ wallet
  /** Check a request and work out the exact op to be signed. */
  prepare({ kind, from, to, name, amount, ...more }) {
    if (kind === 'claim') { // the smallest thing a miner can sign: a speck of FRONK to themselves
      if (!this.world.waiting.has(from)) throw new Error('There is nothing left to claim');
      kind = 'transfer'; to = from; amount = '0.000001';
    } else if (kind === 'transfer' && to === from) throw new Error('You cannot send FRONK to yourself');
    if (!Object.hasOwn(FIELDS, kind) && !RANCH_KINDS.includes(kind) && !VILLAGE_KINDS.includes(kind) && !TRIP_KINDS.includes(kind) && kind !== 'nocast' && kind !== 'champion' && kind !== 'face') throw new Error('Unknown action');
    if (!isAddress(from)) throw new Error('Choose a wallet first');
    if (kind === 'transfer' && !isAddress(to)) throw new Error('That is not a valid FRONK address');
    if (kind === 'transfer' && isWeak(to)) throw new Error('Nobody owns that address, and anybody could take FRONK sent to it');
    const plan = this.projected();
    if (this.rowing && (kind === 'nocast' || (kind === 'cast' && Number(more.times ?? 1) > 1))) {
      const n = Number(more.times); if (kind === 'cast' && (!Number.isInteger(n) || n > this.rowing)) throw new Error(`Choose 1 to ${this.rowing} casts`);
      if (kind === 'cast' && !SPOTS[Number(more.spot ?? 0)]) throw new Error('There is no such place to fish');
      const op = kind === 'nocast' ? { kind, amount: 0n } : { kind: 'casts', spot: Number(more.spot ?? 0), tile: Number(more.tile ?? 12), wide: !!more.wide, bait: Number(more.bait ?? 0), times: n, amount: this.rowPrice(n, more) };
      return this.prepare({ from, ...asCall(op, this.suite) });
    }
    if (kind === 'face') {
      const no = Number(more.no ?? 0); if (!this.mountain) throw new Error('Pictures come with the next games update'); if (!Number.isInteger(no) || no < 0 || no > 999_999) throw new Error('There is no such picture');
      if (no) { const has = this.faces.has(no, this.walletsOf(from)); if (!has) throw new Error(has === null ? `Solana didn’t say who has ${faceName(no)}. Try again in a minute` : `${faceName(no)} isn’t in your wallet`); }
      return this.prepare({ from, ...asCall({ kind, no, amount: 0n }, this.suite) });
    }
    if (kind === 'champion') return this.prepare({ from, ...asCall({ kind, amount: 0n, ...prepareChampion(this, plan, from, more) }, this.suite) });
    if (kind === 'little' && !this.newest) throw new Error('Little races open with the next games update');
    if (RANCH_KINDS.includes(kind)) { const { plan: moves, ...rest } = more; return this.prepare({ from, ...asCall({ kind, ...prepareRanch(plan, kind, from, { ...rest, name, plan: moves }) }, this.suite) }); }
    if (kind === 'help' && this.newest && !growingFields(plan, from)) throw new Error('Plant something at your own farm first');
    if (TRIP_KINDS.includes(kind)) return this.prepare({ from, ...asCall({ kind, ...prepareTrip(plan, kind, more) }, this.suite) });
    if (VILLAGE_KINDS.includes(kind)) return this.prepare({ from, ...asCall({ kind, ...prepareVillage(plan, kind, from, { ...more, to }) }, this.suite) });
    if (PLAY_KINDS.includes(kind)) return this.preparePlay(plan, { kind, from, to, name, amount, ...more });
    if (kind === 'call' || kind === 'play') { // a play is decided by the ORE round that's going on
      // How many steps it may take: what the website or person says, or else what a try takes here, and half as much again.
      if (String(more.data ?? '').length > apps.FITS * 2) throw new Error(`At most ${apps.FITS} bytes can go along with one call`);
      const given = more.steps !== undefined && more.steps !== null, limit = given ? Number(more.steps) : apps.CALL_STEPS / 1000;
      const op = { kind, from, app: Number(more.app), steps: limit, most: 4_000_000_000, data: String(more.data ?? ''), amount: typeof amount === 'bigint' ? amount : amount === undefined || amount === '' || Number(amount) === 0 ? 0n : parseAmount(amount), nonce: kind === 'play' ? 0 : plan.nonces.get(from) ?? 0, ...(kind === 'play' && { block: plan.height + 1 }) };
      const again = this.projected(), price = plan.stepsPrice; plan.stepsPrice = 1n; // (just a try, so a full limit needn't be affordable)
      plan.apply(op, false); plan.stepsPrice = price;
      // It would be accepted, but the app itself may still say no. Better to hear that before paying for it.
      const said = plan.happened.filter(e => e.app === op.app).at(-1); if (said?.type === 'app failed') throw new Error(op.app === this.suite ? said.why.replaceAll("'", '’') : `The app says: ${said.why}`);
      if (!given) op.steps = Math.min(limit, Math.max(100, Math.ceil(said.steps * 1.5 / 1000)));
      op.most = apps.mostFor(again, op.steps); again.apply(op, false);
      return op;
    }
    if (kind === 'upload') throw new Error('Use “publish” for that');
    if (kind === 'pause') { const op = { kind, from, app: Number(more.app), on: more.on === true, amount: 0n, nonce: plan.nonces.get(from) ?? 0 }; plan.apply(op, false); return op; }
    if (kind === 'name') name = cleanName(name);
    const nonce = plan.nonces.get(from) ?? 0, linking = kind === 'link' || kind === 'unlink', node = kind === 'link' && this.mine(to);
    if (kind === 'link' && !node) throw new Error('Choose a node wallet kept on this computer');
    if (node && !node.seed) throw new Error('Enter your password first');
    const op = {
      kind, from, ...((kind === 'transfer' || node) && { to }), ...(node && { consent: makeConsent(node, { from, nonce }, this.world.id) }), ...(kind === 'name' && { name }),
      amount: linking ? 0n : kind === 'name' ? (name ? plan.namePrice : 0n) : parseAmount(amount), nonce,
    };
    plan.apply(op, false); // a rehearsal: throws a readable reason if it can't work
    return op;
  }

  /** Whether the next block follows the rules of version 0.15.0. */
  get lean() { return this.world.lean(this.world.height + 1); }
  /** The fishing rules for the next block: the first game's, or today's. */
  /** The kinds of fish to collect here. Some only live where Fronkonomy is an app. */
  get collection() { return this.world.dressed ? APP_COLLECTION : this.water.COLLECTION; }
  get water() { return P.atPrices(waters(this.world, this.world.height + 1), this.world); }
  /** Whether a cast can still count. Afterwards it costs nothing. */
  playWaits(op) { return op.block + apps.PLAY_LIFE > this.world.height && op.block > (this.world.plays.get(apps.laneOf(op)) ?? 0); }
  castWaits(op) { return op.block + CAST_LIFE > this.world.height && op.block > this.water.angler(this.world, op.from).last; }

  /** Meals, posts, tips, flags, pixels and fishing. The prices come from the rules, not from the page. */
  preparePlay(plan, { kind, from, name, amount, text, parent, post, on, pixels, move, spot, tile, wide, bait, count, fish, to, icon, ...more }) {
    if (farm.FARM_KINDS.includes(kind)) Object.assign(more, { fish, amount, to });
    const height = plan.height + 1, base = { kind, from, nonce: plan.nonces.get(from) ?? 0 }, id = Number(post);
    let op;
    if (!plan.playing(height)) throw new Error(`That opens at block ${plan.playFrom}`);
    if (kind === 'feed') op = { ...base, pet: plan.pet?.n ?? 1, amount: P.priceOf(plan, P.MEAL) };
    else if (kind === 'christen') op = { ...base, pet: plan.pet?.n ?? 1, name: cleanName(name), amount: P.priceOf(plan, P.PUP) };
    else if (kind === 'post') {
      const topic = Number(parent ?? 0);
      op = { ...base, parent: topic, text: cleanText(String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()), amount: P.priceOf(plan, topic ? P.REPLY : P.TOPIC) };
    } else if (kind === 'tip') {
      const v = plan.forum.get(String(id));
      if (!v) throw new Error('That post is gone');
      op = { ...base, post: id, to: readPost(v).by, amount: parseAmount(amount) };
    } else if (kind === 'flag') op = { ...base, post: id, on: !!on, amount: 0n };
    else if (kind === 'icon' && Number(icon) === ORE_ICON && !this.hasOre(from)) throw new Error('you don’t have that one');
    else if (kind === 'icon') { const own = Number(icon) > 12 && [...(this.world.fronklings?.values() ?? [])].find(z => z.owner === from && z.body === Number(icon) - 8); op = { ...base, icon: Number(icon), amount: 0n, ...(own && { proof: own.id }) }; }
    else if (kind === 'move') {
      const b = plan.battle;
      if (!b) throw new Error(`The battle starts at block ${plan.fightFrom}`);
      if (drawing(b) !== null) throw new Error('ORE is picking the next monster. You can play right after');
      op = { ...base, nonce: 0, turn: b.turn, monster: active(b, b.side).m, move: Number(move), amount: P.priceOf(plan, P.TURN) };
    } else if (FISH_KINDS.includes(kind)) {
      if (!plan.fishing(height)) throw new Error(`Fishing opens at block ${plan.fishFrom}`);
      const { angler, BAITS, CAST_PRICE, MAX_BAIT, rodPrice, tackle } = P.atPrices(waters(plan, height), plan), { rod } = angler(plan, from), n = Number(count ?? 1);
      if (kind === 'cast') {
        if (!SPOTS[Number(spot ?? 0)]) throw new Error('There is no such place to fish');
        op = { ...base, nonce: 0, block: height, spot: Number(spot ?? 0), tile: Number(tile ?? 12), wide: !!wide, bait: tackle(Number(bait ?? 0), Number(spot ?? 0)) ? Number(bait ?? 0) : 0, amount: CAST_PRICE }; op.amount = this.castCost(op, plan);
      } else if (kind === 'rod') op = { ...base, level: rod + 1, amount: rodPrice(rod) };
      else if (kind === 'bait') {
        if (!BAITS[Number(bait)]) throw new Error('Choose a kind of bait');
        if (!Number.isInteger(n) || n < 1 || n > MAX_BAIT) throw new Error(`Buy 1 to ${MAX_BAIT} at a time`);
        op = { ...base, bait: Number(bait), count: n, amount: BAITS[Number(bait)].price * BigInt(n) };
      } else {
        if (!isAddress(to)) throw new Error('Choose who to give it to');
        op = { ...base, fish: Number(fish), to, amount: 0n };
      }
    } else if (farm.FARM_KINDS.includes(kind)) op = { ...base, ...this.prepareFarm(plan, kind, from, more) };
    else {
      checkPixels(pixels);
      // The most it can come to, in case somebody paints one of the same squares first.
      op = { ...base, pixels: pixels.map(([p, c]) => [p, c]), amount: quote(plan, from, pixels, height, P.priceOf(plan, P.PIXEL)) };
    }
    if (plan.dressed) return this.prepare({ from, ...asCall(op, this.suite) }); // the app has the last word
    plan.apply(op, false);
    return op;
  }

  /** Farm, kitchen, market and auction. */
  prepareFarm(plan, kind, from, { crop, plots, field, fish, trophy, crops, what, item, price, listing, auction, hat, amount, to, many }) {
    const n = x => { const v = Number(x ?? 0); if (!Number.isSafeInteger(v) || v < 0) throw new Error('Unclear'); return v; }, { NOTHING } = farm;
    if (!plan.refighting(plan.height + 1)) throw new Error(`That opens at block ${plan.refightFrom}`);
    if (kind === 'farm') {
      const list = [...new Set((Array.isArray(plots) ? plots : []).map(n))], c = list.length ? n(crop) : NOTHING, own = farm.store(plan, from).seeds[c] ?? 0;
      if (list.some(i => i > 124) || (list.length && !farm.CROPS[c])) throw new Error('Unclear');
      if (list.length && plan.lean(plan.height + 1)) {
        // What could get ripe on the way, on the same fields: planted again if it does, and left alone for nothing if it doesn't.
        const f = farm.farmer(plan, from), on = new Set(list.map(i => Math.floor(i / farm.PLOTS)));
        const soon = f.plots.flatMap((p, i) => { const more = p && !list.includes(i) && on.has(Math.floor(i / farm.PLOTS)) && !farm.ripe(plan, p, i) ? farm.CROPS[p.crop].water - farm.watered(plan, p, i) : Infinity; return more <= SOON ? [[more, i]] : []; }).sort((a, b) => a[0] - b[0]);
        // They're paid for up front and refunded if nothing gets ripe, so only as many as somebody can pay for. The ones they picked always come first.
        const have = plan.balance(from) + plan.waitingSum(from) - this.world.fee, price = P.priceOf(plan, P.SEEDS + c), can = own + Number((have > 0n ? have : 0n) / price);
        if (list.length > can) throw new Error(`That costs ${formatAmount(price * BigInt(list.length - own) + this.world.fee)} FRONK with the fee, and you have ${formatAmount(have + this.world.fee)}. Leave some plots out, or only harvest`);
        list.push(...soon.slice(0, can - list.length).map(x => x[1]));
      }
      return { crop: c, mask: farm.toMask(list), amount: list.length ? P.priceOf(plan, P.SEEDS + c) * BigInt(Math.max(0, list.length - own)) : 0n };
    }
    const one = x => (Number(x) < 0 && Number.isInteger(Number(x)) ? Number(x) : n(x)); // below zero: one of those that are only counted
    if (kind === 'compost') return { field: n(field), crop: fish ? NOTHING : n(crop), fish: one(fish), amount: 0n };
    if (kind === 'rent') { if (!farm.RENTS[n(field) - 1]) throw new Error('There is no such field'); return { field: n(field), amount: P.priceOf(plan, P.RENTS + n(field) - 1) }; }
    if (kind === 'cook') { const c = Array.isArray(crops) ? crops.map(n) : []; if (c.length !== farm.INGREDIENTS) throw new Error('A meal takes three crops'); return { pet: plan.pet?.n ?? 1, fish: fish === null || fish === undefined || trophy ? NOTHING : n(fish), trophy: one(trophy), first: c[0], second: c[1], third: c[2], amount: 0n }; }
    if (kind === 'sell') return { what: n(what), item: n(what) ? n(item) : one(item), price: Number(parseAmount(price)), amount: 0n, ...(n(what) === LOT && { many: n(many ?? 1) }) };
    if (kind === 'unsell') return { listing: n(listing), amount: 0n };
    if (kind === 'buy') { const v = plan.stalls.get(String(n(listing))); if (!v) throw new Error('Somebody else was faster, or it was taken back'); const { price } = farm.readStall(v), k = Math.max(1, n(many ?? 1)), p = price * BigInt(k); return { listing: n(listing), amount: p + farm.cut(p, P.priceOf(plan, P.CUT)), ...(k > 1 && { many: k }) }; }
    if (kind === 'offer') { const p = parseAmount(amount); return { listing: n(listing), amount: p + farm.cut(p, P.priceOf(plan, P.CUT)) }; }
    if (kind === 'unoffer') return { listing: n(listing), amount: 0n };
    if (kind === 'accept') return { listing: n(listing), to: String(to ?? ''), price: Number(parseAmount(price)), amount: 0n };
    if (kind === 'release') return { fish: one(fish), amount: 0n };
    if (kind === 'bid') return { auction: n(auction ?? plan.auction?.no), amount: parseAmount(amount) };
    return { hat: n(hat), amount: 0n };
  }

  /** Take a signed op, post it for block makers to pick up, and show it as waiting. */
  /** What was still growing when somebody sent their seeds. A harvest brings in whatever is ripe by the time it's in a block, and that can be more than they saw. */
  sowing(op) {
    if (op.kind !== 'farm' || op.crop === farm.NOTHING || this.lean) return; // since LEAN_FROM those are planted again right away
    const { chain } = this.outlook(), f = farm.farmer(chain, op.from);
    (this.sown ??= new Map()).set(`${op.from} ${op.nonce}`, { crop: op.crop, growing: f.plots.flatMap((p, i) => (p && farm.openField(f, Math.floor(i / farm.PLOTS), chain.height + 1) && !farm.ripe(chain, p, i) ? [i] : [])) });
    if (this.sown.size > 50) this.sown.delete(this.sown.keys().next().value);
  }
  /** After a block: the plots that got ripe on the way are empty now, and nobody planted anything there. */
  reaped(block) {
    let news = false;
    for (const op of block.ops) {
      const key = `${op.from} ${op.nonce}`, sent = op.kind === 'farm' && this.sown?.get(key); if (!sent) continue;
      this.sown.delete(key);
      const { plots } = farm.farmer(this.world, op.from), late = sent.growing.filter(i => !plots[i]);
      if (late.length) { this.late[op.from] = { height: block.height, time: block.time, crop: sent.crop, plots: [...new Set([...(this.late[op.from]?.plots ?? []).filter(i => !plots[i]), ...late])] }; news = true; }
    }
    if (news) this.store.write('late.json', this.late);
  }
  /** Those that are still empty, for the farm and the notifications. */
  lateOf(address) {
    const l = this.late[address]; if (!l) return null;
    const { chain } = this.outlook(), f = farm.farmer(chain, address), plots = l.plots.filter(i => !f.plots[i] && farm.openField(f, Math.floor(i / farm.PLOTS), chain.height + 1));
    return plots.length ? { ...l, plots } : null;
  }
  /** Several in one post, once everybody can read those. */
  inPosts(ops) { return this.chain.stacked(this.chain.height + 1) ? together(ops, this.chain.room) : ops.map(op => encodePost({ type: 'mail', op })); }
  /** Post an action. The first goes right away. More that come within a moment of it share a post, which saves postage. */
  async mailOut(op) {
    const now = Date.now(), text = encodePost({ type: 'mail', op });
    if (!this.chain.stacked(this.chain.height + 1) || text.length > 480 || (!this.bag && now - (this.mailedAt ?? 0) > GATHER * 3)) { this.mailedAt = now; return this.ledger.post(text); }
    this.bag ??= (() => { const ops = []; return { ops, sent: new Promise((ok, no) => setTimeout(() => { this.bag = null; this.mailedAt = Date.now(); Promise.all(together(ops, this.chain.room).map(t => this.ledger.post(t))).then(ok, no); }, GATHER)) }; })();
    this.bag.ops.push(op); return this.bag.sent;
  }
  async submit(op) {
    // Check it as others will read it. Something that can't be written down properly is never sent.
    let text; try { text = encodePost({ type: 'mail', op }); op = decodePost(text)?.op; } catch { op = null; }
    if (!op) throw new Error('Something in that isn’t right. Reload the page and try again');
    this.projected().apply(op);
    if (this.pending.some(p => p.op.sig === op.sig)) throw new Error('That is already waiting to go through');
    this.sowing(op);
    if (!this.queue(op, true)) throw new Error('Too many transfers are waiting. Try again soon');
    try { await this.mailOut(op); } catch (e) {
      this.pending = this.pending.filter(p => p.op.sig !== op.sig);
      this.store.write('pending.json', this.pending);
      throw e;
    }
  }

  /** A ledger from hours ago has other prices and other rules, so what's made with it may never go through, and nobody would hear about it. */
  notBehind() { if (typeof this.latest === 'bigint' && this.behind() > 12) throw new Error(`Your node is still catching up, at block ${this.world.height}. You can do this as soon as it’s done`); }
  async act(request) {
    this.notBehind();
    const key = this.mine(request.from);
    if (!key) throw new Error('That wallet is not on this computer');
    if (!key.seed) throw new Error('Enter your password first');
    if (request.kind === 'cast') return this.castLine(key, request);
    await this.submit(makeOp(key, this.prepare(request), this.world.id, this.world.fee, this.lean));
  }

  /** An app in as few pieces as go. If some of it is there already in smaller ones, the rest has to be cut the same way. */
  appPieces(from, wasm, { app = 0, open = false } = {}) {
    const small = apps.piecesOf(wasm, { app, open }), { code, parts } = small[0]; if (!this.world.big(this.world.height + 1)) return small;
    const begun = small.some((_, i) => Number(this.world.appParts.get(`${from}:${app}${open ? '+' : ''}:${code}:${i}`)?.split('|')[1]) === parts) || this.pending.some(q => q.op.kind === 'upload' && q.op.from === from && q.op.app === app && q.op.code === code && q.op.parts === parts);
    return begun ? small : apps.piecesOf(wasm, { app, open, size: apps.BIG_PIECE });
  }
  /** Put an app on the chain: all its pieces, one after another. */
  async publish(from, wasm, { app = 0, open = false, only = false } = {}) {
    const key = this.mine(from); if (!key?.seed) throw new Error(key ? 'Enter your password first' : 'That wallet is not on this computer');
    if (!this.world.apping(this.world.height + 1)) throw new Error('Apps aren’t open on this chain yet');
    // Pieces that got there before, when this was interrupted, don't have to go again.
    const whole = this.appPieces(from, wasm, { app, open }), there = p => this.world.appParts.has(`${from}:${app}${open ? '+' : ''}:${p.code}:${p.part}`) || this.pending.some(q => q.op.kind === 'upload' && q.op.from === from && q.op.app === app && q.op.code === p.code && q.op.part === p.part);
    const pieces = whole.filter(p => !there(p)), plan = this.projected(), price = pieces.reduce((n, p) => n + p.amount + this.world.fee, 0n), have = plan.balance(from) + plan.waitingSum(from);
    if (have < price) throw new Error(`That costs ${formatAmount(price)} FRONK, and you have ${formatAmount(have)}`);
    if (app) { const a = this.appInfo(app); if (a.by.address !== from) throw new Error('Only its author can update an app'); if (a.fixed) throw new Error('That app is fixed forever'); }
    if (only) return { pieces: pieces.length, price: formatAmount(price), code: whole[0].code }; // just asking
    for (const p of pieces) await this.submit(makeOp(key, { ...p, nonce: this.projected().nonces.get(from) ?? 0 }, this.world.id, this.world.fee, this.lean));
    return { pieces: pieces.length, price: formatAmount(price), code: whole[0].code };
  }
  /** Another website wants something. What saying yes would mean, worked out here and not taken from that website. */
  weighAsk({ kind, from, to, app, amount = '0', data = '', steps }) {
    if (!['call', 'play', 'transfer'].includes(kind)) throw new Error('That isn’t something a website can ask for');
    const app_ = kind === 'call' || kind === 'play';
    if (app_ && !this.world.apping(this.world.height + 1)) throw new Error('Apps aren’t open on this chain yet');
    const info = app_ ? this.appInfo(Number(app)) : null;
    const op = this.prepare(app_ ? { kind, from, app: Number(app), amount, data, steps } : { kind, from, to, amount });
    const run = app_ ? BigInt(op.most) * 1000n : 0n, plan = this.projected();
    return {
      app: info, to: kind === 'transfer' ? { address: op.to, name: this.nameOf(op.to) } : null, height: this.world.height,
      amount: formatAmount(op.amount), fee: formatAmount(this.world.fee), run: formatAmount(run), most: formatAmount(op.amount + this.world.fee + run), have: formatAmount(plan.balance(from) + plan.waitingSum(from)),
    };
  }
  /** Put Fronkonomy on a chain that has no games inside: the app, some FRONK to stay awake with, and a first nudge. For whoever starts the chain. */
  async openSuite(from, wasm, fund = '60') {
    if (from !== this.genesis.founder) throw new Error('Only the founder of this chain can open Fronkonomy');
    if (!this.suite) await this.publish(from, P.gamesFor(wasm, from), { open: true }); while (!this.suite) { if (this.stopped) return; await new Promise(ok => setTimeout(ok, this.poll)); }
    const no = this.suite;
    await this.act({ kind: 'transfer', from, to: this.appInfo(no).address, amount: fund }); await this.act({ kind: 'call', from, app: no, data: '09' });
  }
  /** Which games the chain runs. For about a day around an update they're still the ones before: `newRules` is what 0.17.1 brought, `newest` what 0.17.2 did, and `mountain` is the championship, from 0.17.3. */
  get gamesNow() { return this.suite ? OLD_GAMES.indexOf(apps.readApp(this.world, this.suite).code) : -1; }
  get newRules() { return this.gamesNow < 0 || this.gamesNow >= 4; }
  get newest() { return this.gamesNow < 0 || this.gamesNow >= 5; }
  /** Since the games after 0.17.3's, a cast in the pond costs the same with bait as without. */
  get pondFlat() { return this.gamesNow < 0 || this.gamesNow >= 7; }
  get mountain() { return (this.gamesNow < 0 || this.gamesNow >= 6) && !!this.world.ranch && !!this.world.calendar; }
  /** For the founder: a newer version of the games that came with this download, if the chain still has the one it follows. */
  gamesUpdate() {
    const no = this.suite, founder = this.genesis.founder; if (this.core || !no || !this.mine(founder)) return null;
    const a = apps.readApp(this.world, no); if (a.by !== founder || !a.open) return null; const file = this.gamesFile?.code !== a.code && this.gamesFile;
    if (!this.world.stacked(this.world.height + 1 + apps.UPDATE_WAIT)) return null; // older versions can't read what these games say, so they may only start once that block has left them behind
    const { brings } = file || GAMES_NEWS; if (a.next && (!file || a.next === file.code)) return { at: a.at, ...(a.next === this.newGames(true).code && { brings }) };
    if (!file && !OLD_GAMES.includes(a.code)) return { none: true }; // nothing new in this download, but there may be a file
    try { return { brings, file: !!file, instead: a.next ? a.at : null, price: this.newGames(true).price, sending: this.sendingGames ?? null }; } catch { return null; }
  }
  newGames(only) { const wasm = this.gamesFile?.wasm ?? (this.games_ ??= P.gamesFor(fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url)), this.genesis.founder)); if (only) return this.gamesPrice ??= (p => ({ code: p[0].code, pieces: p.length, price: formatAmount(p.reduce((n, x) => n + x.amount + this.world.fee, 0n)) }))(this.appPieces(this.genesis.founder, wasm, { app: this.suite, open: true })); return wasm; }
  /** One after another, which takes a few minutes. Asking again after trouble goes on where it stopped. */
  async sendGames() {
    if (this.sendingGames?.on) return; this.sendingGames = { on: true };
    try { await this.publish(this.genesis.founder, this.newGames(), { app: this.suite, open: true }); this.sendingGames = { sent: true }; } catch (e) { this.sendingGames = { trouble: e.message }; throw e; }
  }
  /** Apps that these wallets may pause or update. */
  myApps() { return this.chain.stacked(this.world.height + 1) ? this.appList().filter(a => !a.fixed && this.mine(a.by.address)).slice(0, 50).map(a => ({ no: a.no, by: a.by, games: a.no === this.suite, paused: a.paused, pauseFrom: a.pauseFrom > this.world.height && !a.paused ? a.pauseFrom : null, coming: this.pending.some(p => p.op.kind === 'pause' && p.op.app === a.no) })) : []; }
  /** Every app there is, or one of them. */
  appList() { return [...this.world.apps.keys()].map(no => this.appInfo(no)); }
  appInfo(no) {
    const a = apps.readApp(this.world, no); if (!a) throw new Error('There is no such app');
    return { no: a.no, address: a.address, by: { address: a.by, name: this.nameOf(a.by) }, since: a.height, holds: formatAmount(this.world.balance(a.address)), code: a.code, notes: a.room, hold: formatAmount(apps.holdFor(a.room)), wakes: a.wakes || null, fixed: !a.open, paused: apps.paused(a, this.world.height + 1) ? { until: a.since + apps.PAUSE } : null, pauseFrom: a.since ? a.since + apps.PAUSE_AGAIN : null, update: a.next && { code: a.next, at: a.at } };
  }
  /** What an app has to show, for a page. `data` is what the page asks it, both ways as hex. */
  appView(no, data = '', from = null) {
    if (!/^([0-9a-f]{2}){0,200}$/.test(data)) throw new Error('That isn’t something to ask an app');
    return { height: this.world.height, data: apps.view(this.world, no, Buffer.from(data, 'hex'), isAddress(from) ? from : null).toString('hex') };
  }

  /** How many casts the app takes in one order, or 0 while it doesn't do that yet. Asked once for each version of the app. */
  get rowing() {
    const no = this.suite, code = no && apps.readApp(this.world, no)?.code; if (!code) return 0;
    if (this.rows_?.code !== code) { let most = 0; try { const x = apps.view(this.world, no, Buffer.concat([Buffer.from([6]), Buffer.alloc(32)])); if (x.length >= 4) most = x.readInt32LE(0); } catch {} this.rows_ = { code, most }; }
    return this.rows_.most;
  }
  /** Paid ahead, with the same fee for each cast. The first one's is the ordinary fee for sending something. */
  /** What one cast costs. The pond is cheaper, and with older games only without bait. */
  castCost({ spot, bait } = {}, chain = this.world) { return chain.fightPot && !Number(spot ?? 0) && (this.pondFlat || !Number(bait ?? 0)) ? P.priceOf(chain, P.POND) : P.priceOf(chain, P.CAST); }
  rowPrice(n, how) { return this.castCost(how) * BigInt(n) + FEE * BigInt(n - 1); }
  /** One order for all of them. The app casts by itself after that, once a block, whether this node runs or not. */
  async castRow(key, request, n) {
    const { from, spot, tile, wide, bait } = request, plan = this.projected(), have = plan.balance(from) + plan.waitingSum(from), cost = this.rowPrice(n, request) + this.world.fee;
    if (this.lines.get(from)?.left) throw new Error('You still have casts to come. Stop those first');
    if (have < cost) throw new Error(`${n} casts cost ${formatAmount(cost)} FRONK with the fees, and you have ${formatAmount(have)}`);
    const op = this.prepare(request); await this.submit(makeOp(key, op, this.world.id, this.world.fee, this.lean));
    this.lines.set(from, { row: true, settings: { spot, tile, wide, bait }, of: n, left: n, start: op.block, why: null, out: [], failed: 0 });
  }
  /** What the app says about casts in a row, for the wallets on this computer. */
  followRows() {
    const runs = this.rowing ? dressed(this.world).runs : null; if (!runs) return;
    for (const w of this.wallets) { const x = runs.get(w.address); if (x && !this.lines.get(w.address)?.left) this.lines.set(w.address, this.rowLine(x)); }
    for (const [a, l] of this.lines) {
      if (!l.row || !l.left || this.pending.some(p => this.asGame(p.op).kind === 'casts' && p.op.from === a)) continue;
      const x = runs.get(a); if (x) { l.left = x.left; l.on = true; } else { l.left = 0; if (!l.on && l.start > this.world.height - 3 && this.latest !== null && this.behind() < 2) l.on = true; }
    }
  }
  rowLine(x) { return { row: true, on: true, settings: { spot: x.spot, tile: x.tile, wide: x.wide, bait: x.bait }, of: x.of, left: x.left, start: Math.max(1, (x.last || this.world.height + 1) - (x.of - x.left) + 1), why: null, out: [], failed: 0 }; }

  /** Cast now, and if asked, up to 99 more times with the same settings, each once the one before has landed. */
  async castLine(key, { kind, from, spot, tile, wide, bait, times = 1 }) {
    const n = Number(times), settings = { kind, from, spot, tile, wide, bait };
    if (!Number.isInteger(n) || n < 1 || n > (this.rowing || LINES)) throw new Error(`Choose 1 to ${this.rowing || LINES} casts`);
    if (this.gearComing(settings, n)) return this.holdCast(settings, n);
    if (n > 1 && this.rowing) return this.castRow(key, { ...settings, times: n }, n);
    if (this.lines.get(from)?.left) throw new Error('You still have casts to come. Stop those first');
    const op = this.prepare(settings), plan = this.projected(), have = plan.balance(from) + plan.waitingSum(from), { CAST_PRICE } = this.water, cost = BigInt(n) * (this.castCost(settings) + this.world.fee);
    if (have < cost) throw new Error(`${n === 1 ? 'That costs' : `${n} casts cost`} ${formatAmount(cost)} FRONK with the fee, and you have ${formatAmount(have)}`);
    const line = { settings, of: n, left: n - 1, start: op.block, until: op.block + n * (CAST_LIFE + 1) + 5, price: CAST_PRICE, why: null, out: [], failed: 0 };
    this.lines.set(from, line);
    try { await this.submit(makeOp(key, op, this.world.id, this.world.fee, this.lean)); } catch (e) { this.lines.delete(from); throw e; }
  }
  /** Is gear for these casts bought, but not in a block yet? Bait only counts when there isn't enough of it without. */
  gearComing({ from, spot, bait }, n) {
    const { angler, tackle } = this.water, own = angler(this.world, from).bait, need = tackle(Number(bait ?? 0), Number(spot ?? 0)) ?? [];
    return this.pending.some(p => { const op = this.asGame(p.op); return op.from === from && (op.kind === 'rod' || (op.kind === 'bait' && need.includes(op.bait) && !(own[op.bait] >= n))); });
  }
  /** Casts that wait here for that gear. Nothing is signed or paid until it has arrived. */
  holdCast(settings, n) {
    const { from } = settings; if (this.lines.get(from)?.left) throw new Error('You still have casts to come. Stop those first');
    this.prepare(settings); const plan = this.projected(), have = plan.balance(from) + plan.waitingSum(from), cost = n > 1 && this.rowing ? this.rowPrice(n, settings) + this.world.fee : BigInt(n) * (this.castCost(settings) + this.world.fee);
    if (have < cost) throw new Error(`${n === 1 ? 'That costs' : `${n} casts cost`} ${formatAmount(cost)} FRONK with the fee, and you have ${formatAmount(have)}`);
    this.lines.set(from, { held: true, settings, of: n, left: n, start: this.world.height + 1, until: this.world.height + 30, price: this.water.CAST_PRICE, why: null, out: [], failed: 0 });
  }
  async letGo(address, line) {
    if (this.latest === null || this.behind() > 1) return;
    const { settings, of } = line, late = this.world.height >= line.until; if (!late && this.gearComing(settings, of)) return;
    try {
      const key = this.mine(address), { angler, tackle, CAST_PRICE } = this.water, own = angler(this.world, address).bait;
      if (!key?.seed) throw new Error('your wallets are locked');
      if (late) throw new Error('your gear took too long to arrive');
      if (CAST_PRICE !== line.price) throw new Error('the price of a cast changed');
      if ((tackle(Number(settings.bait ?? 0), Number(settings.spot ?? 0)) ?? []).some(i => !(own[i] > 0))) throw new Error('the bait you bought didn’t arrive');
      this.lines.delete(address); await this.castLine(key, { ...settings, times: of });
    } catch (e) { this.lines.set(address, { ...line, held: false, left: 0, why: e.message }); this.log(`Didn’t cast: ${e.message}`); }
  }
  /** Bait that has run out comes off the hook, and the casts go on without it. */
  unbait(line) {
    const { settings } = line, { angler, BAITS, tackle } = this.water, owned = angler(this.projected(), settings.from).bait;
    for (const flag of [1, 2]) if (settings.bait & flag) for (const i of tackle(flag, Number(settings.spot)) ?? []) if (!owned[i]) { settings.bait &= ~flag; line.out.push(`${BAITS[i].name}s`); }
  }
  /** Send the next cast of everybody who has some to come. One that fails is skipped and not tried again, so it can never be more than they asked for. */
  async castAgain() {
    this.followRows(); this.finishRuns();
    for (const [address, line] of [...this.lines]) {
      if (line.held && line.left) { await this.letGo(address, line); continue; }
      if (line.row || !line.left || this.pending.some(p => this.asGame(p.op).kind === 'cast' && p.op.from === address)) continue;
      const key = this.mine(address);
      let op;
      try {
        if (!key?.seed) throw new Error('your wallets are locked');
        if (this.world.height >= line.until) throw new Error('it took too long');
        if (this.latest === null || this.behind() > 1) continue;
        if (this.water.CAST_PRICE !== line.price) throw new Error('the price of a cast changed');
        this.unbait(line);
        op = makeOp(key, this.prepare(line.settings), this.world.id, this.world.fee, this.lean);
      } catch (e) { line.left = 0; line.why = e.message; this.log(`Stopped casting: ${e.message}`); continue; }
      line.left--;
      // Solana can be busy for a moment. Several times in a row means something is really wrong.
      try { await this.submit(op); line.failed = 0; } catch (e) { line.missed = (line.missed ?? 0) + 1; if (++line.failed >= 5) { line.left = 0; line.why = e.message; this.log(`Stopped casting: ${e.message}`); } }
    }
  }
  async stopCasting({ from }) {
    const line = this.lines.get(from); if (!line?.left) return;
    if (!line.row) { line.left = 0; line.stopped = true; return; }
    const key = this.mine(from); if (!key?.seed) throw new Error('Enter your password first'); // what wasn't used comes back, so it takes a signature
    await this.submit(makeOp(key, this.prepare({ kind: 'nocast', from }), this.world.id, this.world.fee, this.lean)); line.stopped = true;
  }
  /** Casts in a row that have all landed, or stopped by themselves. Somebody who pressed Stop knows already. */
  finishRuns() {
    for (const [address, line] of this.lines) {
      if (line.of < 2 || line.left || line.told || this.latest === null || this.behind() > 1 || this.pending.some(p => this.asGame(p.op).kind === 'cast' && p.op.from === address)) continue;
      line.told = true; if (line.stopped) continue;
      const got = [...this.journal.values()].filter(e => e.h >= line.start).sort((x, y) => x.h - y.h).flatMap(e => e.ev.filter(x => x.type === 'fish' && x.address === address)).slice(0, line.of), fish = got.filter(x => x.species !== undefined), best = fish.reduce((m, x) => (!m || x.points > m.points ? x : m), null);
      this.runs = [...this.runs, { address, height: this.world.height, time: this.clock(), of: line.of, landed: got.length, fish: fish.length, best: best && { species: best.species, weight: best.weight }, why: line.why }].slice(-20);
      this.store.write('runs.json', this.runs);
    }
  }

  // ------------------------------------------------ backups, and wallets that are in two places
  backup({ password, current }) {
    if (this.sealed) throw new Error('Enter your password first');
    // Otherwise any program that can reach this page could copy keys that a password protects on disk.
    if (this.vault && !this.guess(() => stretch(String(current ?? ''), this.vault.salt).equals(this.vault.key))) throw new Error('Your wallet password isn’t right');
    const file = lockUp({ wallets: this.wallets.map(({ name, address, seed }) => ({ name, address, seed })), contacts: this.contacts }, password);
    if (openBackup(file, password).wallets.length !== this.wallets.length) throw new Error('The backup could not be read back, so don’t rely on it');
    this.saved = { at: this.clock(), wallets: this.wallets.map(w => w.address) };
    this.store.write('backup.json', this.saved);
    return { file, name: `FronkChain backup ${new Date().toISOString().slice(0, 10)}.json`, wallets: this.wallets.length };
  }
  restore({ file, password }) {
    if (this.sealed) throw new Error('Enter your password first');
    const got = openBackup(String(file ?? ''), password), added = got.wallets.filter(w => !this.mine(w.address)), before = this.wallets;
    if (before.length + added.length > 50) throw new Error('That would be more than 50 wallets');
    if (added.length) {
      // Written first: should anything go wrong after it, the new wallets don't sign.
      for (const w of added) this.paused[w.address] = { why: 'restored', since: this.latest === null ? null : this.top() };
      this.store.write('paused.json', this.paused);
      this.wallets = [...before, ...added];
      try { this.saveWallets(); } catch (e) { this.wallets = before; throw e; }
    }
    for (const c of got.contacts) try { if (!this.contacts.some(x => x.address === c.address)) this.saveContact({ name: c.name, address: c.address }); } catch { /* one that no longer fits */ }
    return { added: added.map(w => w.name), known: got.wallets.length - added.length };
  }
  /** The newest block there should be, whether or not we've caught up with it. */
  top() { return Math.max(this.world.height, this.latest === null ? 0 : this.world.heightOf(this.latest)); }
  /** A fresh checkpoint signature by one of our wallets that this node didn't make: another device has the same key. */
  spotTwin(post, time) {
    const w = this.mine(post.by), p = this.paused[post.by];
    if (!w || !agreeSigned(post, this.world.id) || (p ? p.since === null : !this.began)) return;
    // Old signatures, posted again by anybody, prove nothing.
    if (p ? post.height <= p.since : time <= this.began.time || post.height <= this.began.height || post.height <= this.world.height - QUIET || this.signed[`${post.by}:${post.height}`]) return;
    if (post.height > this.top() + MILESTONE) return;
    if (p?.why !== 'twin') this.log(`Another device is signing with ${w.name}, so this one has stopped using it for blocks and checkpoints`);
    this.paused[post.by] = { why: 'twin', since: Math.max(p?.since ?? 0, post.height) };
    this.store.write('paused.json', this.paused);
  }
  /** Whether this device may sign checkpoints and make blocks with a wallet. After starting it waits a moment, in case another one speaks up. */
  mayUse(a) {
    if (this.paused[a] || this.outdated) return false;
    // (What was written down before the last restart doesn't count until beat() has looked at it.)
    return !this.careful || !this.world.locked.has(a) || (this.checked.has(a) && this.ledgerNow >= (this.uses[a]?.ready ?? 0));
  }
  async say(w, use) {
    use.beat = this.top();
    await this.ledger.post(makeBeat(w, { device: this.postage.address, height: use.beat, since: use.since }, this.world.id));
  }
  /** Tell other devices with the same wallet that this one uses it: at the start, and every two hours or so. */
  async beat() {
    if (this.sealed || !this.began || this.latest === null || this.behind() > 1 || (this.sol !== null && this.sol < 0.001)) return;
    const now = this.top();
    for (const w of this.wallets) {
      if (!this.world.locked.has(w.address) || this.paused[w.address]) continue;
      const old = this.uses[w.address];
      if (old && now - old.last <= QUIET && now - old.beat < 100) { this.checked.add(w.address); if (now !== old.last) { old.last = now; this.store.write('devices.json', this.uses); } continue; }
      // Off for longer than that, another device may have taken over, so start from the back of the line.
      const use = old && now - old.last <= QUIET ? old : { since: now };
      if (use !== old) use.ready = Infinity;
      use.last = now;
      this.uses[w.address] = use; this.checked.add(w.address);
      try { await this.say(w, use); } catch (e) { delete this.uses[w.address]; this.checked.delete(w.address); throw e; }
      if (use !== old) use.ready = this.ledgerNow + this.genesis.timing.produceBy;
      this.store.write('devices.json', this.uses);
    }
  }
  hearBeat(text, time) {
    const b = readBeat(text, this.world.id, a => !!this.mine(a));
    if (!b || b.device === this.postage.address || !this.began) return;
    const w = this.mine(b.by), p = this.paused[b.by], top = this.top(), use = this.uses[b.by];
    // An old one, posted again by a stranger, proves nothing.
    if (b.height > top + MILESTONE || b.height < top - MILESTONE || (p ? p.since === null || b.height <= p.since : time < this.began.time)) return;
    if (!p && use && (use.since < b.since || (use.since === b.since && this.postage.address < b.device))) {
      if (top - (use.answered ?? -Infinity) >= 2) { use.answered = top; use.beat = 0; } // we were first: say so again
      return;
    }
    if (p?.why !== 'twin') this.log(`Another device is already using ${w.name}, so this one doesn’t sign with it`);
    this.paused[b.by] = { why: 'twin', since: Math.max(p?.since ?? 0, b.height) };
    this.store.write('paused.json', this.paused);
  }
  /** A restored wallet joins in once the old device has been silent for three checkpoints. */
  wake() {
    if (this.latest === null || this.behind() > 1) return;
    for (const [a, p] of Object.entries(this.paused)) {
      if (p.since === null) { p.since = this.top(); this.store.write('paused.json', this.paused); } // restored before we knew how far the chain is
      if (this.mine(a) && (p.why === 'twin' || this.world.height < p.since + QUIET + 5)) continue;
      delete this.paused[a];
      this.store.write('paused.json', this.paused);
      delete this.uses[a]; // introduce ourselves first
      if (this.mine(a)) this.log(`${this.mine(a).name} has been quiet everywhere else, so this node uses it from now on`);
    }
  }
  /** Somebody says the other device is off. It still has to prove quiet first. */
  useHere({ address }) {
    if (!Object.hasOwn(this.paused, String(address))) throw new Error('That wallet isn’t paused');
    this.paused[address] = { why: 'restored', since: this.latest === null ? null : this.top() };
    this.store.write('paused.json', this.paused);
  }

  // ------------------------------------------------ update notices
  hearNotice(text) {
    const pin = readPin(text, this.genesis.founder, this.world.id);
    if (pin && pin.no <= this.clock() + 86_400 && pin.no >= (this.pin?.no ?? 0)) { this.pin = { ...pin, heard: this.top() }; this.store.write('pin.json', this.pin); }
    const c = readNotice(text, this.genesis.founder, this.world.id, true);
    if (c && c.no <= this.clock() + 86_400 && c.no >= (this.coreNotice?.no ?? 0)) { this.coreNotice = c; this.store.write('update-core.json', c); }
    const n = readNotice(text, this.genesis.founder, this.world.id);
    if (!n || n.no > this.clock() + 86_400 || n.no < (this.notice?.no ?? 0)) return;
    const fresh = n.no > (this.notice?.no ?? 0);
    this.notice = { ...n, heard: this.top() };
    this.store.write('update.json', this.notice);
    if (fresh) this.nag();
  }
  /**
   * Whether a rule has changed, or is about to, that this version doesn't know. Then it stops making blocks and signing
   * checkpoints until it's updated, because its answers would be wrong and split the network. It goes by the founder's
   * word, so only on a test network: on a real one nobody should be able to put other people's nodes to rest.
   */
  get outdated() { const n = this.notice; return !!n?.before && RESTS.includes(this.genesis.postNetwork) && this.top() + 1 >= n.before && compare(n.version, VERSION) > 0; }
  coreOf(n) { const c = this.coreNotice; return c && c.no === n.no && c.version === n.version ? c : null; }
  /** What to tell the person, or null if they're up to date. */
  update() {
    const n = this.notice;
    if (!n || compare(n.version, VERSION) <= 0) return null;
    return { version: n.version, before: n.before || null, left: n.before ? n.before - this.world.height : null, late: !!n.before && this.world.height >= n.before, resting: this.outdated, link: DOWNLOAD, file: n.file, coreFile: this.coreOf(n)?.file ?? null, core: this.core, device: DEVICE, one: !!this.again && !this.cannot_ && !!this.zipOf(n), byHand: this.cannot_ ?? null, busy: this.upgrading?.step ?? null, done: this.upgrading?.done ?? null, trouble: this.upgrading?.trouble ?? (this.undone_ === n.version ? `Version ${n.version} didn’t start here, so the old one went back. You can try again, or update by hand` : null) };
  }
  /** The fingerprint of the zip that belongs to this edition. */
  zipOf(n) { const f = this.core ? this.coreOf(n)?.file : n.file; return f && !/^0+$/.test(f) ? f : null; }
  /** `root` is the folder this program is in, and `again` stops it and starts the new one. Without them there's no button. */
  canUpgrade(root, again) { this.root = root; this.cannot_ = cannot(root); this.undone_ = undone(root); this.again = again; }
  /** One click: get the version in the founder's notice, check that it's the real one, put it in place and start again. */
  /** For the page that asked for the update, so that it's let in again afterwards. */
  comeBack() { const secret = crypto.randomBytes(32).toString('hex'); this.store.write('again.json', { secret, until: Date.now() + 15 * 60_000 }); return secret; }
  async upgrade() {
    const n = this.notice, u = this.update(), hash = u && this.zipOf(n);
    if (!u) throw new Error('You have the newest version already');
    if (!u.one) throw new Error(this.cannot_ ?? 'That doesn’t work here, so update by hand');
    if (this.upgrading?.step) throw new Error('It’s on its way already');
    this.upgrading = { step: 'download', done: 0 };
    try {
      const bytes = await (this.fetchZip ?? download)(`FronkChain-${n.version}${this.core ? '-Core' : ''}.zip`, n.version, hash, done => { this.upgrading.done = done; });
      this.upgrading = { step: 'check' }; stage(this.root, bytes, { version: n.version, edition: this.core ? 'core' : 'suite' });
      this.upgrading = { step: 'restart' }; this.log(`Version ${n.version} is here and it’s the real one. Starting it now.`); await new Promise(r => setTimeout(r, 2500)); await this.again();
    } catch (e) { this.upgrading = { trouble: e.message }; this.log(`The update didn’t work: ${e.message}`); }
  }
  nag() {
    const u = this.update();
    if (u) this.log(`*** ${u.late ? `Version ${u.version} was needed from block ${u.before}. Until you update, these balances may be wrong${u.resting ? ', and this node rests: it makes no blocks and signs nothing' : ''}` : `Version ${u.version} is out${u.before ? `, and needed before block ${u.before}` : ''}`}. Get it at ${DOWNLOAD} ***`);
  }
  /** What's on GitHub under that version, so that a notice is only sent once everybody can really get it. */
  async lookAtRelease({ version }) {
    const v = String(version ?? '').trim(); if (!this.mine(this.genesis.founder)) throw new Error('Only the founder’s wallet can publish an update notice'); if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)) throw new Error('A version looks like 0.12.0');
    const get = this.fetchRelease ?? released, suite = await get(`FronkChain-${v}.zip`, v, 'suite'), core = await get(`FronkChain-${v}-Core.zip`, v, 'core').catch(e => ({ trouble: e.message })); return { version: v, suite, core };
  }
  async announce({ version, before, file, coreFile }) {
    const key = this.mine(this.genesis.founder);
    if (!key) throw new Error('Only the founder’s wallet can publish an update notice');
    if (!key.seed) throw new Error('Enter your password first');
    before = Number(before || 0);
    if (before && before <= this.top()) throw new Error(`Block ${before} has already been`);
    const tidy = x => String(x ?? '').trim().toLowerCase(), told = { no: Math.max(Math.floor(this.clock()), (this.notice?.no ?? 0) + 1, (this.coreNotice?.no ?? 0) + 1), at: this.top(), version: String(version ?? '').trim(), before };
    const n = makeNotice(key, { ...told, file: tidy(file) || '0'.repeat(64) }, this.world.id), text = encodeNotice(n), c = tidy(coreFile) && n.version !== '0.0.0' ? makeNotice(key, { ...told, file: tidy(coreFile) }, this.world.id, true) : null;
    if (n.version !== '0.0.0' && /^0+$/.test(n.file)) throw new Error('Add the file’s SHA-256, so people can check they have the real one');
    if (c && (c.file === n.file || /^0+$/.test(c.file))) throw new Error('The Core zip has a SHA-256 of its own, so the two can’t be the same');
    if (c) { await this.ledger.post(encodeNotice(c, true)); this.hearNotice(encodeNotice(c, true)); }
    await this.ledger.post(text);
    this.hearNotice(text);
  }
  /** The founder keeps one topic on top of everybody's forum, or takes it down again. */
  async pinTopic({ topic, on }) {
    const key = this.mine(this.genesis.founder);
    if (!key) throw new Error('Only the founder can pin a topic');
    if (!key.seed) throw new Error('Enter your password first');
    if (on && (!this.world.forum.has(String(topic)) || readPost(this.world.forum.get(String(topic))).parent)) throw new Error('That topic is gone');
    const text = encodePin(makePin(key, { no: Math.max(Math.floor(this.clock()), (this.pin?.no ?? 0) + 1), at: this.top(), topic: on ? Number(topic) : 0 }, this.world.id));
    await this.ledger.post(text);
    this.hearNotice(text);
  }
  /** Nodes that join later start from a checkpoint and never see old posts, so lockers repeat it now and then. */
  async passOn() {
    this.wake();
    const w = this.wallets.find(x => this.world.locked.has(x.address)), now = this.top();
    if (!w || this.latest === null || this.behind() > 1 || (this.sol !== null && this.sol < 0.001)) return;
    const due = n => n && now - n.heard >= 150 + (w.address.charCodeAt(5) + w.address.charCodeAt(9)) % 40, n = this.notice, p = this.pin; // not all at once
    if (due(n) && now <= Math.max(n.at, n.before) + LASTS) { this.notice = { ...n, heard: now }; const c = this.coreOf(n); if (c) await this.ledger.post(encodeNotice(c, true)); await this.ledger.post(encodeNotice(n)); }
    if (due(p) && (p.topic ? this.world.forum.has(String(p.topic)) : now <= p.at + LASTS)) { this.pin = { ...p, heard: now }; await this.ledger.post(encodePin(p)); }
  }

  // ------------------------------------------------ locking rewards by itself
  setAutolock({ address, on, at }) {
    if (!this.wallets.some(w => w.address === address)) throw new Error('Only a wallet kept in FronkChain can lock');
    const old = this.auto[address], amount = at === undefined || !on ? BigInt(old?.at ?? UNIT) : parseAmount(at);
    if (amount < UNIT / 10n) throw new Error('Choose at least 0.1 FRONK, or fees would eat into it');
    if (amount > 1_000_000n * UNIT) throw new Error('Choose a smaller amount');
    this.countRewards();
    // Only what is earned from now on counts. What the wallet holds already stays as it is.
    const fresh = { earned: '0', height: this.world.height };
    this.auto[address] = { ...(old?.on ? old : { ...fresh, ...(old?.sent && { sent: old.sent }) }), on: !!on, at: String(amount) };
    this.store.write('autolock.json', this.auto);
  }
  /** Add up what each wallet earned from blocks and checkpoints, and see what became of the last lock. */
  countRewards() {
    let changed = false;
    for (const a of Object.values(this.auto)) if (!a.on && !a.sent) a.height = this.world.height;
    for (const [address, a] of Object.entries(this.auto)) {
      const fresh = this.world.blocks.filter(b => b.height > a.height);
      if (a.on) for (const b of fresh) for (const [who, what, n] of b.paid) if (who === address && SIGNING.has(what)) { a.earned = String(BigInt(a.earned) + BigInt(n)); changed = true; }
      if (fresh.length) { a.height = this.world.height; changed = true; }
      if (a.sent) {
        const landed = this.world.blocks.some(b => b.ops.some(o => o.sig === a.sent.sig));
        if (landed) { delete a.sent; changed = true; } else if (!this.pending.some(p => p.op.sig === a.sent.sig)) {
          // It never made it into a block, so those rewards are still there to lock. After a long time
          // away we can't be sure of that, and then they're left alone.
          if (this.world.blocks[0]?.height <= a.sent.height + 1) a.earned = String(BigInt(a.earned) + BigInt(a.sent.amount));
          delete a.sent; changed = true;
        }
      }
    }
    if (changed) this.store.write('autolock.json', this.auto);
  }
  /** Lock rewards once enough have come in. Never more than was earned, and one lock at a time. */
  async lockRewards() {
    this.countRewards();
    if (this.sealed || !this.latest || this.behind() > 1 || (this.sol !== null && this.sol < 0.001)) return;
    for (const w of this.wallets) {
      const a = this.auto[w.address];
      // Somebody who has unlocked everything is on their way out, so leave their rewards alone.
      if (!a?.on || a.sent || !this.world.locked.has(w.address)) continue;
      const free = this.projected().balance(w.address), earned = BigInt(a.earned), have = earned < free ? earned : free;
      if (have < BigInt(a.at) + SPARE) continue;
      const amount = (have - SPARE) / 10_000n * 10_000n, op = makeOp(w, this.prepare({ kind: 'lock', from: w.address, amount: formatAmount(amount) }), this.world.id, this.world.fee, this.lean);
      await this.submit(op);
      a.sent = { sig: op.sig, amount: String(amount + this.world.fee), height: this.world.height };
      a.earned = String(earned - amount - this.world.fee);
      this.store.write('autolock.json', this.auto);
      this.log(`Locking ${formatAmount(amount)} FRONK of ${w.name}'s rewards`);
    }
  }

  /** For wallets like Phantom: hand over the words to sign, then accept the signature. */
  prepareOutside(request) {
    // Lockers have to sign blocks and checks by themselves at any hour, which these wallets can't.
    if (request.kind === 'lock' || request.kind === 'unlock') throw new Error('FRONK can only be locked by a wallet kept in FronkChain');
    this.notBehind(); const op = this.prepare(request);
    return { op, text: opText(op, this.world.id, this.world.fee, this.lean) };
  }
  async submitOutside({ op, sig }) {
    if (!Object.hasOwn(FIELDS, op?.kind) || op.kind === 'lock' || op.kind === 'unlock' || !/^\d{1,25}$/.test(op.amount) || !Number.isInteger(op.nonce) || typeof sig !== 'string') throw new Error('That transfer is malformed');
    if (op.kind === 'paint') checkPixels(op.pixels);
    await this.submit({ kind: op.kind, from: op.from, ...Object.fromEntries(FIELDS[op.kind].map(f => [f, op[f]])), amount: BigInt(op.amount), nonce: op.nonce, sig });
  }

  /** The blocks that ended a day, newest first, with who won what: the last seven, or all of them with the full history. */
  async dayCloses(before = Infinity) {
    const kept = Object.entries(this.closes).map(([h, x]) => ({ height: Number(h), time: x.t, by: x.by, ev: x.ev })).filter(x => x.height < before), full = this.historian && this.past.have ? await this.ask('closes', { before: Math.min(before, this.world.height + 1), n: 30, suite: this.suite }).catch(() => null) : null;
    const all = new Map([...kept.filter(x => !full?.more || x.height > full.rows.at(-1).height), ...(full?.rows ?? [])].map(x => [x.height, x]));
    const who = a => this.nameOf(a) ?? `${a.slice(0, 4)}…${a.slice(-4)}`, and = l => (l = [...new Set(l)], l.length > 3 ? `${l.slice(0, 2).join(', ')} and ${l.length - 2} others` : l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
    const rows = [...all.values()].map(({ height, time, by, ev }) => ({ height, time, producer: by, producerName: this.nameOf(by), said: [
      ...Object.entries(DAY_POTS).flatMap(([type, name]) => { const l = ev.filter(x => x.type === type); return l.length ? [`${and(l.map(x => who(x.address)))} won ${name}`] : []; }),
      ...ev.filter(x => x.type === 'hat sold').map(x => (x.address ? `${who(x.address)} won hat no. ${x.no} for ${formatAmount(x.amount)} FRONK` : `Nobody bid on hat no. ${x.no}`)),
    ] })).sort((a, b) => b.height - a.height);
    return { rows, more: !!full?.more };
  }
  /** Somebody's casts from before block `before`, from the full history. The first fishing game had other fish, so it ends where this one began. */
  async castsBefore(address, before) {
    if (!isAddress(address)) throw new Error('Enter a full address');
    const { rows, more } = await this.ask('past', { address, before, n: 100, suite: this.suite, only: 'fish' }), from = this.world.refishFrom ?? 0, list = rows.filter(x => x.height >= from);
    return { rows: list.map(x => castRow(asCaught(x.event, x.height, x.time))), more: list.length === rows.length ? more : null };
  }
  /** One line per block, newest first, for the explorer. */
  /** Older blocks than those, from the full history. */
  async olderBlocks(before) { return (await this.ask('back', { height: before - 1, n: 50 })).map(b => this.inList(shownBlock(b, this.suite))); }
  inList(b) {
    return {
      height: b.height, time: b.time, ops: b.ops.length, casts: b.later || undefined, producer: b.producer, producerName: this.nameOf(b.producer),
      created: formatAmount(b.paid.filter(p => p[1] !== 'fees').reduce((n, p) => n + p[2], 0n)),
      pots: (b.settled ?? []).filter(v => v.agreed).map(v => v.height),
    };
  }
  /** Everything an address did or was sent, as far back as this node knows. */
  async pastOf(address, before) {
    if (!isAddress(address)) throw new Error('Enter a full address');
    const { rows, more } = await this.ask('past', { address, before, n: 40, suite: this.suite }), row = x => ({ height: x.height, time: x.time, ...(x.op ? { kind: x.op.kind, ...extras(x.op), name: x.op.name, from: x.op.from, to: this.toWhom(x.op), fromName: this.nameOf(x.op.from), toName: this.nameOf(this.toWhom(x.op)), amount: formatAmount(x.op.amount) } : incomeRow(x.event, address, a => this.nameOf(a))) });
    return { rows: rows.filter(x => x.op || earns(x.event)).map(row), more, all: !this.past.since && !!this.past.have, since: this.past.since ?? 0 };
  }
  blockList() {
    const have = new Set(this.known().map(b => b.height)), light = [...this.light.values()].filter(b => b.height > this.world.height - SHOW && !have.has(b.height)).sort((a, b) => b.height - a.height);
    return [...this.known().reverse().map(b => this.inList(b)), ...light.map(b => ({ height: b.height, time: b.time, producer: b.producer, producerName: this.nameOf(b.producer), light: true, pots: [] }))].sort((a, b) => b.height - a.height);
  }

  /** Who holds, locks and does the most. Work is counted over the blocks this node still has. */
  leaderboard() {
    const { world: chain } = this, blocks = this.known(), held = new Map(chain.balances);
    for (const a of chain.waiting.keys()) held.set(a, (held.get(a) ?? 0n) + chain.waitingSum(a));
    const add = (map, a, n) => map.set(a, (map.get(a) ?? 0n) + n);
    for (const [a, n] of chain.locked) add(held, a, n);
    for (const [a, n] of chain.unlocking) add(held, a, n);
    const made = new Map(), signed = new Map();
    for (const b of blocks) {
      if (b.producer) add(made, b.producer, 1n);
      for (const a of new Set(b.paid.filter(p => p[1] === 'agree').map(p => p[0]))) add(signed, a, 1n);
    }
    const floor = chain.height - SHOW, have = new Set(blocks.map(b => b.height)), extra = [...this.light.values()].filter(b => b.height > floor && !have.has(b.height));
    for (const b of extra) add(made, b.producer, 1n);
    const board = (map, show) => {
      const all = [...map].filter(([, n]) => n > 0n).sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : x[0] < y[0] ? -1 : 1));
      const total = all.reduce((n, x) => n + x[1], 0n);
      // The first 50, and your own wallets wherever they are.
      return { count: all.length, rows: all.map(([address, n], i) => ({ rank: i + 1, address, n })).filter(r => r.rank <= 50 || this.mine(r.address))
        .map(r => ({ rank: r.rank, address: r.address, name: this.nameOf(r.address), yours: !!this.mine(r.address), amount: show(r.n), share: Number(r.n * 1000n / total) / 10 })) };
    };
    return {
      held: board(held, formatAmount), locked: { ...board(chain.locked, formatAmount), presence: Object.fromEntries([...chain.locked.keys()].map(a => [a, this.presence(a)])) }, blocks: board(made, Number), checkpoints: board(signed, Number),
      made: blocks.filter(b => b.producer).length + extra.length, agreed: blocks.reduce((n, b) => n + (b.settled ?? []).filter(v => v.agreed).length, 0), recent: blocks.length + extra.length, unchecked: extra.length,
    };
  }

  /** Whether a locker's node seems to be running, going by what it signs and posts. */
  presence(a) {
    const { world: chain } = this, benched = chain.benched(a), signed = chain.showed.get(a) ?? null, newest = Math.floor((chain.height - 3) / MILESTONE) * MILESTONE;
    return { on: !benched && !chain.away.has(a) && !(chain.missed.get(a) > 0), benched, away: chain.away.get(a) ?? null, signed, recent: signed !== null && signed >= newest - MILESTONE };
  }

  /** An old block that this node doesn't keep, fetched just to have a look at it. The last few places we looked stay for a while. */
  async lookUp(height) {
    const end = Math.ceil(height / BUNDLE) * BUNDLE, { world: chain } = this;
    this.lookups ??= new Map();
    if (chain.height < end + 10) return null;
    if (!this.lookups.has(end)) {
      if (this.looking) throw new Error('It’s still fetching another block. Try again in a moment');
      const blocks = chain.blocks, pace = blocks.length > 20 ? (blocks.at(-1).time - blocks[0].time) / (blocks.length - 1) : this.genesis.timing.produceBy * 0.65, dir = path.join(this.store.dir, 'looked-up', String(end));
      this.looking = true;
      try {
        const found = await gather(this.ledger, chain.id, height, { height: chain.height, time: chain.last.time }, pace, this.genesis);
        this.lookups.set(end, await rebuild(this.genesis, dir, found, [...chain.locked.keys()]));
      } finally { this.looking = false; }
      for (const old of [...this.lookups.keys()].slice(0, -5)) { this.lookups.delete(old); fs.rmSync(path.join(this.store.dir, 'looked-up', String(old)), { recursive: true, force: true }); }
    }
    return this.lookups.get(end).around(height);
  }

  /** Everything about one block, following that ORE round's FRONK to wherever it went. */
  async blockDetail(height) {
    let blocks = this.known();
    if (!blocks.some(x => x.height === height) && height >= 1 && height <= this.world.height && this.historian) blocks = (await this.ask('block', { height }))?.map(b => shownBlock(b, this.suite)) ?? blocks;
    let loose = false;
    if (!blocks.some(x => x.height === height) && height >= 1 && height <= this.world.height - SHOW && !this.historian) { blocks = await this.lookUp(height) ?? blocks; loose = true; }
    const b = blocks.find(x => x.height === height);
    if (!b && height > this.world.height) throw new Error(`There is no block ${height} yet`);
    if (!b) throw new Error(height > this.world.height - SHOW ? `Block ${height} hasn't been filled in yet` : this.past.on ? `Block ${height} isn’t here yet. The history is still coming in` : `This node keeps the last ${SHOW} blocks. Turn on the full history under Settings to see older ones`);
    const who = a => a && { address: a, name: this.nameOf(a) };
    const miners = b.paid.filter(p => p[1] === 'mining').sort((x, y) => (y[2] > x[2] ? 1 : y[2] < x[2] ? -1 : 0));
    const share = b.reward / 6n;
    const extra = new Map(b.paid.filter(p => p[1] === 'bonus').map(p => [p[0], p[2]])), bonus = [...extra.values()].reduce((n, x) => n + x, 0n);
    const maker = b.paid.find(p => p[1] === 'block');
    // The checker is judged a few blocks later, so look ahead for the verdict.
    const verdict = blocks.flatMap(x => x.checked.map(c => ({ ...c, at: x }))).find(c => c.round === b.round);
    const checkPaid = verdict?.ok ? verdict.at.paid.find(p => p[1] === 'check' && p[0] === b.checker)?.[2] ?? 0n : 0n;
    return {
      height: b.height, ...(loose && { loose }), fees: formatAmount(b.fees ?? 0n), ran: formatAmount(b.ran ?? 0n), later: b.later || undefined, feesOps: formatAmount((b.fees ?? 0n) - (b.ran ?? 0n) - FEE * BigInt(b.later ?? 0)), feesCasts: formatAmount(FEE * BigInt(b.later ?? 0)), feeToMaker: formatAmount((b.fees ?? 0n) / 2n), round: b.round, time: b.time, fingerprint: b.fingerprint, winningSquare: b.winningSquare,
      producer: who(b.producer), elected: who(b.elected), madeByElected: !!b.producer && b.producer === (b.linking ? b.runner : b.elected), linking: !!b.linking, runner: who(b.runner),
      punished: (b.punished ?? []).map(p => ({ ...who(p.address), height: p.height, lost: formatAmount(p.lost) })),
      onlyFounder: !!b.nobody && b.producer === this.genesis.founder,
      ore: Number(b.oreMinted) / 1e11, reward: formatAmount(b.reward),
      split: {
        miners: { offered: formatAmount(b.linking ? b.reward / 2n : b.reward - 2n * share), paid: formatAmount(miners.reduce((n, p) => n + p[2], 0n)), count: miners.length },
        ...(b.linking && { bonus: { offered: formatAmount(share), paid: formatAmount(bonus), count: extra.size } }),
        producer: { offered: formatAmount(share), paid: formatAmount(maker?.[2] ?? 0n) },
        ...(b.agreeing ? { pot: this.potDetail(b, blocks, formatAmount(share)) } : { checker: {
          offered: formatAmount(share), paid: formatAmount(checkPaid), who: who(b.checker),
          state: !b.checker ? 'none' : !verdict ? 'waiting' : verdict.ok ? 'paid' : 'missed', paidIn: verdict?.at.height,
        } }),
      },
      settled: (b.settled ?? []).map(v => ({
        ...v, maker: who(v.maker), absent: (v.absent ?? []).map(who), posting: formatAmount(b.paid.find(p => p[1] === 'maker')?.[2] ?? 0n),
        shares: b.paid.filter(p => p[1] === 'agree').sort((x, y) => (y[2] > x[2] ? 1 : y[2] < x[2] ? -1 : 0)).map(([address, , n]) => ({ ...who(address), amount: formatAmount(n) })),
        paid: formatAmount(b.paid.filter(p => p[1] === 'agree' || p[1] === 'maker').reduce((n, p) => n + p[2], 0n)),
      })),
      miners: miners.map(([address, , n]) => ({ ...who(address), amount: formatAmount(n + (extra.get(address) ?? 0n)), bonus: extra.has(address) ? formatAmount(extra.get(address)) : null })),
      events: (b.events ?? []).map(e => (e.type === 'party shared' ? { type: e.type, ...who(e.address), people: e.people, first: e.first, fronk: formatAmount(e.amount) } : { ...e, ...(e.address && who(e.address)), ...(e.type === 'fish' && { junk: JUNK[e.junk] }), ...(e.species !== undefined && e.weight !== undefined && { what: `${fishName(e)}, ${formatWeight(e.weight)}` }), ...(['fishpot', 'fightpot', 'seasonpot', 'harvestpot', 'growpot', 'hat sold'].includes(e.type) && e.amount !== undefined && { fronk: formatAmount(e.amount) }), ...(e.type === 'golden' && { what: farm.cropName(farm.GOLD + e.crop) }), ...((e.type === 'move' || e.type === 'draw') && { called: MONSTERS[e.monster].name, ...(e.type === 'move' && { foeCalled: MONSTERS[e.foe].name, fell: e.fainted.map(m => MONSTERS[m].name) }) }), ...(e.type === 'postcard' && (({ name, line, good }) => ({ name, line, good }))(PLACES[e.place - 1])), ...(e.type === 'sold' && { what: soldName(e).name, fronk: formatAmount(e.price), buyer: { address: e.by, name: this.nameOf(e.by) } }) })),
      ops: b.ops.map(op => ({ kind: op.kind, ...extras(op), claimed: op.name, from: who(op.from), to: who(op.to), amount: formatAmount(op.amount) })),
    };
  }

  potDetail(b, blocks, offered) {
    const milestone = Math.ceil(b.height / MILESTONE) * MILESTONE;
    const at = blocks.find(x => x.settled?.some(v => v.height === milestone)), v = at?.settled.find(x => x.height === milestone);
    return { offered, milestone, state: !v ? 'saving' : v.agreed ? 'agreed' : 'failed', paid: v?.agreed ? offered : '0', percent: v?.percent, paidIn: at?.height };
  }

  addressDetail(address) {
    if (!isAddress(address)) throw new Error('Enter a block number or a full address');
    const { world: chain } = this, blocks = this.known(), earned = { mining: 0n, bonus: 0n, block: 0n, check: 0n, agree: 0n, maker: 0n, fees: 0n };
    for (const b of blocks) for (const [a, what, n] of b.paid) if (a === address) earned[what] += n;
    return {
      address, name: this.mine(address) && this.nameOf(address), publicName: this.world.publicName(address), contact: this.contacts.find(c => c.address === address)?.name, founder: address === this.genesis.founder, link: this.linkOf(address), balance: formatAmount(chain.balance(address)),
      locked: formatAmount(chain.locked.get(address) ?? 0n), recent: blocks.length, yours: !!this.mine(address),
      waiting: { total: formatAmount(chain.waitingSum(address)), parts: chain.waitingFor(address).map(([b, n]) => ({ amount: formatAmount(n), at: chain.expiry(b), left: chain.expiry(b) - chain.height })) },
      claimed: chain.claimed(address), rules: chain.fighting(chain.height + 1), presence: chain.locked.has(address) ? this.presence(address) : null,
      blocks: blocks.filter(b => b.producer === address).length, signed: blocks.filter(b => b.paid.some(p => p[0] === address && p[1] === 'agree')).length,
      meals: chain.feeders.get(address) ?? 0, socks: chain.socks.get(address) ?? null, hat: chain.hats.get(address) ?? null, icon: iconOf(chain, address, this.hasOre(address)), pixels: chain.artists.has(address) ? [...chain.wall.values()].filter(v => readPixel(v).artist === chain.artists.get(address)).length : 0,
      posts: [...chain.forum].filter(([, v]) => readPost(v).by === address).length, tips: formatAmount([...chain.tips].reduce((n, [id, x]) => (chain.forum.has(id) && readPost(chain.forum.get(id)).by === address ? n + x : n), 0n)),
      side: SIDES[sideOf(address)], fought: record(chain, address), tickets: chain.fightPot?.of?.get(address) ?? 0, packed: chain.trip ? (b => ({ points: b.points, keepsakes: b.charms.reduce((n, x) => n + x, 0) }))(bagOf(chain, address)) : null, badges: this.badges(address), thirsty: chain.farms?.has(address) ? canHelp(this.outlook().chain, address) : 0, farm: farmCard(chain, address), ranch: ranchCard(chain, address), fishing: chain.anglers.has(address) ? this.anglerCard(address) : null,
      earned: { ...Object.fromEntries(Object.entries(earned).map(([k, n]) => [k, formatAmount(n)])), making: formatAmount(earned.block + earned.fees), checking: formatAmount(earned.check + earned.agree + earned.maker) },
    };
  }

  /**
   * People whose name has this in it, or whose address starts with it, the likeliest first. `fill` is
   * what stands for them when typed out in full. In a forum tag that's a public name or an address,
   * because nobody else knows what you call your contacts.
   */
  search(typed, tag) {
    const q = String(typed ?? '').trim().slice(0, 44), low = q.toLowerCase(), key = nameKey(q), found = new Map();
    if (!q) return [];
    const add = (address, name, kind) => {
      if (!name) return;
      const n = name.toLowerCase(), k = nameKey(name), rank = n === low ? 0 : n.startsWith(low) || k.startsWith(key) ? 1 : n.includes(low) || k.includes(key) ? 2 : null;
      if (rank !== null && !(found.get(address)?.rank <= rank)) found.set(address, { address, kind, rank });
    };
    for (const w of this.wallets) { add(w.address, w.name, 'yours'); add(w.address, this.world.publicName(w.address), 'yours'); }
    for (const c of this.contacts) { add(c.address, c.name, 'contact'); add(c.address, this.world.publicName(c.address), 'contact'); }
    for (const [address] of this.world.nameKeys) if (!this.mine(address) && !this.contacts.some(c => c.address === address)) add(address, this.world.publicName(address), 'public');
    if (q.length >= 3 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(q)) for (const map of [this.world.balances, this.world.locked, this.world.waiting]) for (const a of map.keys()) if (a.startsWith(q) && !found.has(a) && found.size < 60) found.set(a, { address: a, kind: this.mine(a) ? 'yours' : this.contacts.some(c => c.address === a) ? 'contact' : 'address', rank: 3 });
    const order = ['yours', 'contact', 'public', 'address'];
    return [...found.values()].map(x => ({ ...x, name: this.nameOf(x.address) ?? null, publicName: this.world.publicName(x.address) ?? null })).sort((a, b) => a.rank - b.rank || order.indexOf(a.kind) - order.indexOf(b.kind) || ((a.name ?? a.address) < (b.name ?? b.address) ? -1 : 1)).slice(0, 8)
      .map(({ rank, ...x }) => ({ ...x, fill: (tag ? [x.publicName] : [x.publicName, x.name]).find(n => { try { return n && (tag || this.resolve(n).address === x.address); } catch { return false; } }) ?? x.address }));
  }
  /** The people a forum post tags: @ and a whole public name or address. Up to five, so one post can't call everybody. */
  tags(text) {
    const out = [];
    for (const m of text.matchAll(/(?<![A-Za-z0-9@])@([A-Za-z0-9]{3,44})(?![A-Za-z0-9])/g)) {
      const who = m[1], by = isAddress(who) ? who : who.length <= 20 ? this.world.findName(who)?.by : null;
      if (!by || (by !== who && this.world.publicName(by)?.toLowerCase() !== who.toLowerCase())) continue;
      out.push({ at: m.index, size: m[0].length, address: by, name: this.nameOf(by) ?? null });
      if (out.length === 5) break;
    }
    return out;
  }

  /** What somebody has done, going by what the ledger remembers for good or what's true right now. */
  badges(address) {
    const { world: chain } = this, { angler } = this.water, COLLECTION = this.collection, a = angler(chain, address), [moves, kos] = record(chain, address), [posts, pixels, checks] = deedsOf(chain, address), any = (map, f) => [...map.values()].some(f), caught = i => hasSeen(a.seen, i);
    return [
      ['fish', 'First catch', 'Catch a fish', a.catches > 0], ['fish', 'Regular', 'Cast your line 100 times', a.casts >= 100], ['fish', 'Legendary', 'Catch a legendary fish', SPECIES.some((s, i) => s.rarity === 4 && caught(i))],
      ['fish', 'All of them', 'Catch every kind of fish', COLLECTION.every(caught)], ['fish', 'Record holder', 'Hold the size record for a fish', any(chain.records, v => readRecord(v).by === address)], ['fish', 'Podium', 'End a season in the top three', any(chain.seasons, v => v.split(' ').slice(0, 3).some(x => x.split(':')[0] === address))],
      ['battle', 'Into battle', 'Send a battle move', moves > 0], ['battle', 'Knockout', 'Land a knockout', kos > 0], ['battle', 'Heavyweight', 'Land 10 knockouts', kos >= 10],
      ['people', 'Known by name', 'Have a public name', !!chain.publicName(address)], ['people', 'Warm feet', 'Earn a pair of alpaca socks', chain.socks.has(address)], ['people', 'Artist', 'Paint on the pixel wall', chain.artists.has(address)],
      ['node', 'Locked in', 'Lock FRONK to help run the network', chain.locked.has(address)], ['node', 'Linked', 'Link mining to a node', chain.links.has(address) || !!chain.minerFor(address)],
      ...(f => [['farm', 'Green fingers', 'Bring in your first harvest', f.harvested > 0], ['farm', 'Gold rush', 'Grow a golden crop', f.golden > 0], ['farm', 'Halfway there', 'Reach farming level 50', farmLevel(chain, f.xp) >= 50], ['farm', 'Master farmer', 'Reach farming level 99', farmLevel(chain, f.xp) >= 99], ['farm', 'Chef', 'Cook 25 meals for Fronk', f.meals >= 25], ['people', 'One of a kind', 'Own a hat that nobody else has', [...chain.wardrobe.values()].some(v => farm.readHat(v).owner === address)]])(farm.farmer(chain, address)),
      ...(chain.hats.has(address) ? [['fish', 'Hats off', 'Caught HHC', true]] : []), ...(caught(HAWG) ? [['fish', 'Hog wild', 'Caught HaWG', true]] : []), ...(caught(SHIBA) ? [['fish', 'Good boy', 'Caught the Shiny Shiba', true]] : []), ...(caught(MERMAID) ? [['fish', 'A tale to tell', 'Caught the Mermaid', true]] : []), ...(caught(BLOBBY) ? [['fish', 'Under pressure', 'Caught Mr Blobby', true]] : []),
      // Secrets: nobody hears that there is such a thing until they have it.
      ...[
        ['fish', 'Fished to extinction', 'Fished in the first game, until there was nothing left to catch', chain.veterans.has(address)],
        ['fish', 'World tour', 'Caught something in every area', SPOTS.every((_, k) => SPECIES.some((s, i) => s.spot === k && caught(i)))],
        ['fish', 'Landfill', 'Pulled up 50 pieces of junk', a.junk >= 50],
        ['fish', 'One more cast', 'Cast 1,000 times', a.casts >= 1000],
        ['fish', 'Zookeeper', 'Caught all five Mythics', MYTHICS.every(caught)],
        ['battle', 'Warlord', 'Landed 100 knockouts', kos >= 100],
        ['people', 'Spammer', 'Posted 100 times on the forum', posts >= 100],
        ['people', 'Muralist', 'Painted 1,000 squares', pixels >= 1000],
        ['node', 'Signed and sealed', 'Signed 100 checkpoints', checks >= 100],
        ['node', 'Deep pockets', 'Connected a wallet with 100 ORE', this.hasOre(address)],
        ['people', 'Old master', 'One of the first ten to paint on the wall', (chain.artists.get(address) ?? 10) < 10],
        ['people', 'Good human', 'Fed a pup more than anybody else did, to the very end', [...chain.graves.values()].some(v => JSON.parse(v)[4][0]?.[0] === address)],
        ['node', 'Busy hands', 'Signed 500 things on FronkChain', (chain.nonces.get(address) ?? 0) >= 500],
      ].filter(x => x[3]),
    ].map(([group, name, how, got]) => ({ group, name, how, got: !!got }));
  }

  /** Turn what somebody typed into an address: an address, a wallet, a saved name or a public name. */
  resolve(typed) {
    typed = String(typed ?? '').trim();
    if (isAddress(typed)) return { address: typed, how: 'address', name: this.nameOf(typed) };
    if (!typed) throw new Error('Enter a name or an address');
    const same = n => n?.toLowerCase() === typed.toLowerCase();
    const own = this.wallets.filter(w => same(w.name) || same(this.world.publicName(w.address)));
    if (own.length === 1) return { address: own[0].address, how: 'own', name: this.nameOf(own[0].address) };
    const saved = this.contacts.find(c => same(c.name));
    if (saved) return { address: saved.address, how: 'saved', name: saved.name };
    const by = /^[A-Za-z0-9]{3,20}$/.test(typed) && this.world.findName(typed)?.by;
    // Only the exact name counts. A lookalike is more likely a typo than a match.
    if (by && same(this.world.publicName(by))) return { address: by, how: 'public', name: this.world.publicName(by) };
    // Part of a name never counts as the name, but it's enough to ask which one was meant.
    const near = [...new Set([...(by ? [this.world.publicName(by)] : []), ...this.search(typed).map(x => x.fill)])].slice(0, 3);
    throw new Error(`Nobody is called ${typed}${near.length ? `. Did you mean ${near.length > 1 ? `${near.slice(0, -1).join(', ')} or ` : ''}${near.at(-1)}?` : ''}`);
  }

  /** Add, rename or remove an address book entry. */
  saveContact({ name, address, remove }) {
    address = String(address ?? '').trim();
    if (!isAddress(address)) throw new Error('That is not a valid address');
    const others = this.contacts.filter(c => c.address !== address);
    if (!remove) {
      name = String(name ?? '').trim().slice(0, 32);
      if (!name) throw new Error('Give the address a name');
      if (this.mine(address)) throw new Error('That is already one of your own wallets');
      if (others.some(c => c.name.toLowerCase() === name.toLowerCase())) throw new Error(`You already have somebody called ${name}`);
      if (others.length >= 1000) throw new Error('The address book is full');
      others.push({ name, address });
    }
    this.contacts = others.sort((a, b) => a.name.localeCompare(b.name));
    this.store.write('contacts.json', this.contacts);
  }

  /** How an address is linked, seen from either side. */
  linkOf(address) {
    const { world: chain } = this, node = chain.links.get(address), miner = chain.minerFor(address), who = a => ({ address: a, name: this.nameOf(a) });
    if (node) return { node: who(node), working: chain.working(node), locked: (chain.locked.get(node) ?? 0n) >= MIN_LOCK };
    return miner ? { miner: who(miner), working: chain.working(address), locked: (chain.locked.get(address) ?? 0n) >= MIN_LOCK } : null;
  }

  /** ORE's Motherlode hit in this round. It's kept, as somebody may only look tonight. */
  hearLode(round) {
    if (!Number(round.lode ?? 0) || round.winningSquare === null || this.lodes.some(l => l.id === String(round.id))) return;
    this.lodes = [...this.lodes, { id: String(round.id), h: this.world.height, time: round.time, lode: String(round.lode), square: round.winningSquare, all: String(round.sol[round.winningSquare]), miners: round.miners }].slice(-5);
    this.store.write('lodes.json', this.lodes);
  }
  /** Those rounds, and what your ORE wallets got out of them: the linked ones and the connected one, or else the one on the Mining page. */
  lodeNews(outside) {
    const linked = [...this.wallets.map(w => this.linkOf(w.address)?.miner?.address), outside].filter(Boolean), own = new Set(linked.length ? linked : [this.oreAt].filter(Boolean));
    return this.lodes.map(l => {
      const mine = l.miners.filter(m => own.has(m[0])), on = mine.reduce((n, m) => n + BigInt(m[2]), 0n);
      return { kind: 'lode', height: l.h, time: l.time, round: l.id, square: l.square, lode: l.lode, in: mine.length > 0, rare: true, amount: (BigInt(l.all) ? BigInt(l.lode) * on / BigInt(l.all) : 0n).toString() };
    });
  }

  /** Everything about Fronk. */
  /** Whoever is feeding him or cooking for him right now, which takes a minute or two. `enough`: even if it burns, he isn't starving afterwards, so nobody else has to do it too. */
  cooks() {
    const { world: chain } = this, { pet } = chain; if (!pet) return []; const has = pet.food * 100 / FULL, row = (a, species, crops, fills) => ({ address: a, name: crops ? mealName(species, crops) : null, enough: has + fills >= 20 });
    const trophy = (a, no) => kindOfFish(chain, a, no), dish = (a, species, crops) => row(a, species, crops, Math.floor(farm.mealFills(species, crops) / 2));
    return [...(chain.oven ?? []).filter(x => x[0] === 'cook' && x[2] === pet.n).map(([, a, , species, crops]) => dish(a, species, crops)),
      ...this.outlook().ready.filter(o => ['cook', 'feed'].includes(o.kind) && o.pet === pet.n).map(o => (o.kind === 'feed' ? row(o.from, null, null, MEAL * 100 / FULL) : dish(o.from, o.trophy ? trophy(o.from, o.trophy) : o.fish === farm.NOTHING ? null : o.fish, [o.first, o.second, o.third])))];
  }
  fronk(address) {
    const { world: chain } = this, height = chain.height + 1, who = a => a && { address: a, name: this.nameOf(a), yours: !!this.mine(a) };
    if (!chain.pet) return { opens: chain.playFrom, left: chain.playFrom - chain.height };
    const { pet } = chain, age = chain.height - pet.born, eats = hunger(age), { chain: plan, ready } = this.outlook();
    const best = [...chain.feeders].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
    return {
      n: pet.n, name: petName(pet), named: !!pet.name, namedBy: who(pet.by), born: pet.born, age, food: Math.max(0, Math.round(pet.food * 1000 / FULL) / 10), left: Math.ceil(pet.food / eats),
      meals: pet.meals, last: who(plan.pet?.n === pet.n ? plan.pet.last : pet.last), full: (plan.pet?.food ?? pet.food) > FULL - MEAL, grown: age >= WEEK, sky: chain.fishDay?.weather ?? 0, trip: tripView(this, isAddress(address) ? address : this.wallets[0].address), week: Math.max(0, WEEK - age), hungrier: eats - 100,
      christening: ready.filter(op => op.kind === 'christen' && op.pet === pet.n).map(op => ({ by: who(op.from), as: op.name }))[0] ?? null,
      // Meals that are paid for and on Solana, but not in a block yet.
      coming: ready.filter(op => op.kind === 'feed' && op.pet === pet.n).map(op => who(op.from)), after: Math.min(100, Math.max(0, Math.round((plan.pet?.n === pet.n ? plan.pet.food : pet.food) * 1000 / FULL) / 10)),
      cooks: this.cooks().map(({ address: a, name, enough }) => ({ ...who(a), dish: name, enough })),
      feeders: best.slice(0, 20).map(([a, meals]) => ({ ...who(a), meals, socks: chain.socks.get(a) })), fed: chain.feeders.size,
      mine: this.wallets.map(w => ({ address: w.address, meals: chain.feeders.get(w.address) ?? 0, socks: chain.socks.get(w.address) })),
      socks: [...chain.socks].sort((a, b) => a[1] - b[1]).slice(0, 200).map(([a, no]) => ({ ...who(a), no })), given: chain.socks.size,
      graves: [...chain.graves].sort((a, b) => b[0] - a[0]).map(([n, v]) => { const [name, born, died, meals, top] = JSON.parse(v); return { n: Number(n), name, born, died, meals, top: top.map(([a, m]) => ({ ...who(a), meals: m })) }; }),
      kitchen: kitchenView(this, address), price: formatAmount(P.priceOf(chain, P.MEAL)), naming: formatAmount(P.priceOf(chain, P.PUP)), needed: SOCK_MEALS,
    };
  }

  /** Which block a battle move plays in: one posted now, and one of `address`'s that is already waiting. */
  moveLands(address, which = p => this.asGame(p.op).kind === 'move' && this.asGame(p.op).turn === this.world.battle.turn) {
    const { world: chain } = this, last = chain.last?.time, now = this.ledgerNow;
    if (!last || !now || this.latest === null || this.behind() > 1 || this.genesis.oreNetwork === 'demo') return null; // the demo's rounds are too short for this
    const cut = this.movesClose(now) ?? last + MOVE_TIME, at = t => chain.height + (t <= cut ? 1 : 2), left = Math.floor(cut - 3 - now); // posting takes a few seconds
    const own = this.pending.find(p => p.op.from === address && which(p));
    const seen = own && [...chain.posts, ...this.inbox.map(m => ({ ...m.post, time: m.time }))].find(m => m.type === 'mail' && m.op.sig === own.op.sig);
    return { next: left > 0 ? chain.height + 1 : chain.height + 2, left: Math.max(0, left), mine: own ? at(seen ? seen.time : own.since + now - this.clock() + 2) : null };
  }
  /** When moves and casts for the next block close, by the clock of the network our posts go to. Null before LEAN_FROM, when that was always MOVE_TIME after the last round. */
  movesClose(now) {
    const { world: chain, board: b, slotSecs = SLOT } = this;
    if (!this.lean || !Number.isSafeInteger(chain.last?.slot) || !b) return null;
    if (b.roundId !== chain.nextRound) return b.roundId > chain.nextRound ? 0 : now; // that round is over, or hasn't begun
    const left = b.endSlot > 2n ** 60n ? ROUND_SLOTS : Number(b.endSlot - b.slot); // nobody has mined yet, so it's all still to come
    return now + left * slotSecs - (b.endSlot > 2n ** 60n ? 0 : this.clock() - b.at + LAG) - (this.genesis.timing.safe ?? MOVE_SAFE);
  }
  /** Which monsters somebody here has met: whoever fought while they had the page open, and everybody they played a move with or against. */
  meet(on) {
    const met = new Set(this.seen_.met ?? []), had = met.size;
    for (const x of on) if (x) met.add(x.m - NEW);
    for (const e of this.journal.values()) if (e.h > (this.metUpTo ?? 0)) for (const x of e.ev) if (x.type === 'move' && x.tiles && x.address && this.mine(x.address)) { met.add(x.monster - NEW); met.add(x.foe - NEW); }
    this.metUpTo = this.world.height; if (met.size === had) return met;
    this.seen_.met = [...met].filter(n => n >= 0).sort((a, b) => a - b); this.store.write('seen.json', this.seen_); return met;
  }
  /** All the monsters there are. Of those nobody here has met, only that they exist. Their strengths stay out of it: nobody is told those. */
  monsterIndex() {
    const b = this.world.battle, met = this.meet([]), all = MONSTERS.slice(NEW, b?.field ? undefined : NEW + 25);
    const at = m => (b?.on?.some(x => x?.m === m) ? 'Fighting right now' : !b?.field ? null : b.field.board.includes(m) ? `On tile ${b.field.board.indexOf(m) + 1} of the board` : b.field.pool.includes(m) ? 'Waiting in the pool' : null);
    return all.map((x, i) => (met.has(i) ? { name: x.name, met: true, types: x.types, about: x.about ?? null, where: at(i + NEW), moves: x.moves.map(m => ({ name: m.name, about: m.about, ...layOf(m) })) } : { name: x.name, met: false }));
  }
  /** The battle, as one wallet sees it. */
  battle(address) {
    const { world: chain } = this, b = chain.battle;
    if (!b) return { opens: chain.fightFrom, left: chain.fightFrom - chain.height, monsters: MONSTERS.slice(NEW, NEW + 25).map(m => ({ name: m.name, types: m.types })) };
    const who = a => a && { address: a, name: this.nameOf(a), yours: !!this.mine(a) }, plan = this.outlook().chain.battle, mine = isAddress(address) ? address : this.wallets[0].address;
    // By the first rules moves had types, and both sides had three monsters. Now ORE's board decides who fights and how.
    const board = !!b.on, wait = drawing(b), me = active(b, b.side), foe = active(b, 1 - b.side), both = me && foe;
    const show = x => x && ({ ...x, name: MONSTERS[x.m].name, types: MONSTERS[x.m].types, max: MONSTERS[x.m].hp, trick: (this.pondFlat && MONSTERS[x.m].trick === 'clip' ? 'Three bullets, and each makes a shot 30% harder. A miss uses one too, and without any it can’t shoot until it reloads.' : MONSTERS[x.m].about) ?? null, way: MONSTERS[x.m].trick ?? null });
    const log = [...this.journal.values()].sort((x, y) => y.h - x.h).slice(0, 1500).flatMap(e => e.ev.filter(x => x.type === 'move' || x.type === 'draw').map(x => (x.type === 'draw'
      ? { draw: true, height: e.h, time: e.t, side: x.side, tile: x.tile, trapped: x.trapped, monster: MONSTERS[x.monster].name, next: x.next === undefined ? null : MONSTERS[x.next].name }
      : { ...x, did: x.tiles ? told(x) : null, height: e.h, time: e.t, by: who(x.address), monster: MONSTERS[x.monster].name, throws: !!MONSTERS[x.monster].special, types: MONSTERS[x.monster].types, foe: MONSTERS[x.foe].name, move: MONSTERS[x.monster].moves[x.move].name, fainted: x.fainted.map(m => MONSTERS[m].name) }))).slice(0, 12);
    return {
      turn: b.turn, side: b.side, ko: b.ko, bless: (b.bless ?? [0, 0]).map(n => Math.max(0, n)), teams: board ? b.on.map(x => [show(x)]) : b.teams.map(t => t.map(show)), trap: b.trap, auto: Math.max(0, turnBlocks(chain) - (chain.height - b.since)), autoIn: turnBlocks(chain), price: formatAmount(P.priceOf(chain, P.TURN)), potShare: Number(P.priceOf(chain, P.BATTLE)), log,
      pot: chain.fightPot && { amount: formatAmount(chain.fightPot.amount), left: dayLeft(chain), tickets: chain.fightPot.tickets, mine: chain.fightPot.of.get(mine) ?? 0, players: chain.fightPot.of.size, best: [...chain.fightPot.of].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 10).map(([a, n]) => ({ ...who(a), n, chance: Math.round(n * 1000 / chain.fightPot.tickets) / 10 })), last: chain.fightPot.last && { by: who(chain.fightPot.last.by), amount: formatAmount(chain.fightPot.last.amount) } },
      lands: wait === null ? this.moveLands(mine) : null, board, best: board && both ? matchup(me.m, foe.m) : 0, wind: b.wind ?? [0, 0], last: board && log[0]?.tiles ? log[0] : null,
      // Who ORE is about to pick, for which side. Every tile has its monster.
      draw: wait === null ? null : { side: wait, before: board && b.on.every(x => !x) }, drawn: board && log[0]?.draw ? log[0] : null, roster: board ? (b.field ? b.field.board.map(m => MONSTERS[m].name) : MONSTERS.slice(NEW, NEW + 25).map(m => m.name)) : null,
      pool: !!b.field, met: [...this.meet([])].map(n => MONSTERS[n + NEW].name), frozen: board && both ? (chain.dressed ? rules.frozen : frozen)(b) : [],
      renews: board || chain.refighting(chain.height + 1) ? null : { at: chain.refightFrom, left: chain.refightFrom - chain.height },
      // Who has a move in for this turn. Which one stays a surprise.
      coming: plan.turn === b.turn && drawing(plan) === null ? plan.moves.map(([a]) => who(a)) : [],
      yours: { side: sideOf(mine), picked: plan.turn === b.turn && drawing(plan) === null ? plan.moves.find(([a]) => a === mine)?.[1] ?? null : null, record: record(chain, mine) },
      moves: !both ? [] : MONSTERS[me.m].moves.map((m, i) => (board ? { name: m.name, about: m.about, tiles: (chain.dressed ? rules.tilesOf : tilesOf)(b, i), off: whyNot(b, i, this.pondFlat) } : { name: m.name, type: m.type, about: m.about, hits: m.hits, power: m.power, match: m.power ? firstMatchup(m.type, foe.m) : 2 })), against: foe ? MONSTERS[foe.m].name : null,
      fighters: [...chain.fighters].map(([a, v]) => ({ ...who(a), side: sideOf(a), moves: Number(v.split('|')[0]), kos: Number(v.split('|')[1]) })).sort((x, y) => y.kos - x.kos || y.moves - x.moves || (x.address < y.address ? -1 : 1)).slice(0, 10),
    };
  }

  hasOre(address) { return (this.ore_.get(address)?.amount ?? 0n) >= ORE_NEEDED; }
  /** Look up the ORE of browser wallets connected here, and of whoever wears the icon for it. One at a time, and rarely. */
  async lookUpOre() {
    if (!this.ore || this.genesis.oreNetwork === 'demo' || this.latest === null || this.behind() > 1) return;
    const now = Date.now(), wear = [...this.world.icons].filter(([, i]) => Number(i) === ORE_ICON).map(([a]) => a);
    for (const [a, at] of this.callers) if (now - at > 3_600_000) this.callers.delete(a);
    const due = [...new Set([...this.callers.keys(), ...wear])].filter(a => now - (this.ore_.get(a)?.at ?? 0) > 6 * 3_600_000)[0];
    if (!due) return;
    // If it fails, what we knew stays, and it's tried again in ten minutes.
    this.ore_.set(due, { amount: this.ore_.get(due)?.amount ?? 0n, at: now - 6 * 3_600_000 + 600_000 });
    this.ore_.set(due, { amount: await this.ore.oreOf(due), at: now });
    this.worn = null;
  }
  /** Somebody's wallets on Solana: the address itself, and the other side of a mining link. Both were proven with a signature. */
  walletsOf(a) { return [a, this.world.links.get(a), this.world.minerFor(a)].filter(Boolean); }
  /** While somebody is looking: whether everybody with a picture still has that Hard Hat. */
  async lookUpFaces() {
    if (!this.ore || this.genesis.oreNetwork === 'demo' || !this.world.faces?.size || this.latest === null || this.behind() > 1 || this.clock() - (this.watched ?? 0) > 60) return;
    const all = [...this.world.faces.values()], now = Date.now(); if (now - (this.facesAt ?? 0) < LOOK && all.every(n => this.faces.held.has(n))) return;
    if (now - (this.facesTried ?? 0) < 60_000) return; this.facesTried = now; await this.faces.look(all); this.facesAt = now;
  }
  /** Who shows which Hard Hat. Only what's true: whoever sold theirs isn't in here, whatever they once picked. Two linked wallets share a picture unless each has its own. */
  shownFaces() {
    const { world: chain } = this, out = {}; if (!chain.faces?.size) return out;
    for (const [a, no] of chain.faces) if (this.faces.has(no, this.walletsOf(a))) out[a] = no;
    for (const a of Object.keys(out)) { const other = chain.links.get(a) ?? chain.minerFor(a); if (other && !out[other] && !chain.faces.has(other)) out[other] = out[a]; }
    return out;
  }
  /** The Hard Hats that one wallet could show, straight from Solana. */
  async hatsFor(address) {
    if (!isAddress(address)) throw new Error('Choose a wallet first'); const linked = !!(this.world.links.get(address) ?? this.world.minerFor(address)), base = { linked, soon: !this.mountain };
    if (!this.ore?.call || this.genesis.oreNetwork === 'demo') return { ...base, off: true, numbers: [] };
    const own = this.walletsOf(address), [hats, hogs] = await Promise.allSettled([this.faces.everyone(), this.faces.hogsOf(own)]); if (hats.reason && hogs.reason) throw hats.reason;
    return { ...base, hogs: this.faces.hogs.size > 0, part: hats.reason ? 'Hard Hats' : hogs.reason ? 'hogs' : null, numbers: [...(hats.value ?? []).filter(x => own.includes(x[1])).map(x => x[0]), ...(hogs.value ?? [])] };
  }
  /** Who mines and holds here, a few at a time, so that the page can show their ORE usernames. */
  async lookUpNames() {
    const { world: chain, oreNames } = this;
    if (!oreNames.queue.size && oreNames.on && this.named !== chain.height && this.latest !== null && this.behind() <= 1) {
      this.named = chain.height;
      const blocks = this.known().slice(-200).reverse(), all = new Set((this.lastRound?.miners ?? []).map(m => m[0]));
      for (const b of blocks) { if (b.producer) all.add(b.producer); if (b.elected) all.add(b.elected); for (const p of b.paid) all.add(p[0]); }
      oreNames.want([...all].filter(a => !chain.publicName(a)));
    }
    await oreNames.step();
  }
  /** What everybody shows next to their name. Worked out once per block. */
  icons() {
    const { world: chain } = this;
    if (this.worn?.print !== chain.fingerprint || this.worn.height !== chain.height) {
      const some = new Set([...chain.socks.keys(), ...chain.hats.keys(), ...chain.icons.keys(), ...[...chain.anglers.keys(), ...chain.deeds.keys(), ...chain.fighters.keys(), ...chain.farms.keys()].filter(a => iconsOf(chain, a).length)]);
      this.worn = { print: chain.fingerprint, height: chain.height, list: Object.fromEntries([...some].map(a => [a, iconOf(chain, a, this.hasOre(a))]).filter(([, i]) => i)) };
    }
    return this.worn.list;
  }
  /** The numbers behind one angler, and their trophies with the best first. */
  anglerCard(address) {
    const { angler } = this.water, COLLECTION = this.collection, a = angler(this.world, address), secret = MYTHICS.filter(i => hasSeen(a.seen, i)).length, show = (species, weight) => ({ species, name: SPECIES[species].name, rarity: RARITY[SPECIES[species].rarity], size: formatWeight(weight) });
    return { rod: a.rod, place: placeIn([...this.world.anglers.keys()].map(k => [k, angler(this.world, k).points]), address), bait: a.bait, casts: a.casts, catches: a.catches, junk: a.junk, wears: a.rod > (this.water.oldPrice ? 1 : MAX_ROD - 1) ? a.since + WEAR - this.world.height - 1 : null, season: a.points, level: fishWay(this.world, address), trophies: roomTaken(this.world, address) + tankOf(this.world, address).filter(f => f.shiny).length, kinds: COLLECTION.filter(i => hasSeen(a.seen, i)).length + secret, of: COLLECTION.length + secret, best: a.best < 0 ? null : show(a.best, a.weight),
      tank: tankOf(this.world, address).sort((x, y) => worst(y, x)).map(f => ({ id: f.id, ...show(f.species, f.weight), name: fishName(f), ...(f.shiny && { shiny: f.shiny }), block: f.block, by: f.by === address ? null : { address: f.by, name: this.nameOf(f.by) } })) };
  }
  /** The water, as one wallet sees it. */
  fishing(address) {
    const { world: chain } = this, height = chain.height + 1;
    const { angler, BAITS, boonOf, CAST_PRICE, leaders, MAX_BAIT, rodPrice, WEATHER } = this.water, COLLECTION = this.collection, now = chain.refishing(height);
    if (!chain.fishing(height)) return { opens: chain.fishFrom, left: chain.fishFrom - chain.height, species: COLLECTION.map(i => SPECIES[i].name) };
    const mine = isAddress(address) ? address : this.wallets[0].address, who = a => a && { address: a, name: this.nameOf(a), yours: !!this.mine(a) }, plan = this.outlook().chain, a = angler(plan, mine), day = chain.fishDay;
    const pantry = farm.store(plan, mine).fish, sent = this.pending.map(p => ({ ...p, op: this.asGame(p.op) })).filter(p => p.op.from === mine), waiting = sent.find(p => p.op.kind === 'cast' || p.op.kind === 'casts');
    const news = [...this.journal.values()].filter(e => !now || e.h >= chain.refishFrom).sort((x, y) => y.h - x.h).slice(0, 1500).flatMap(e => e.ev.filter(x => x.type === 'fish').map(x => ({ ...asCaught(x, e.h, e.t), by: who(x.address) })));
    this.fillCatches(mine);
    const mineAll = [...this.journal.values()].filter(e => !now || e.h >= chain.refishFrom).flatMap(e => e.ev.filter(x => x.type === 'fish' && x.address === mine).map(x => asCaught(x, e.h, e.t))).sort((x, y) => y.height - x.height);
    const total = [...chain.scores.values()].reduce((n, x) => n + x, 0), sharing = [...chain.scores].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
    const chance = p => (total ? Math.round(p * 1000 / total) / 10 : 0); // percent
    return {
      opens: null, you: mine, price: formatAmount(CAST_PRICE), flat: this.pondFlat, cheap: chain.fightPot ? formatAmount(P.priceOf(chain, P.POND)) : null, fee: formatAmount(chain.fee), both: now, renews: now ? null : { at: chain.refishFrom, left: chain.refishFrom - chain.height }, veteran: chain.veterans.has(mine), baits: BAITS.map(b => b && { name: b.name, price: formatAmount(b.price), spot: b.spot ?? null }), maxBait: baitRoom(plan), perBuy: MAX_BAIT, maxRod: MAX_ROD, tankSize: roomFor(chain), rodLevel: chain.grown && a.rod < MAX_ROD ? RODS_AT[a.rod + 1] : null, inTank: roomTaken(plan, mine), canRelease: this.lean, cutSecs: this.lean ? null : MOVE_TIME, nextRod: a.rod < MAX_ROD ? formatAmount(rodPrice(a.rod)) : null,
      ...this.anglerCard(mine), rod: a.rod, bait: a.bait, buying: this.outlook().ready.filter(op => op.from === mine && (op.kind === 'rod' || op.kind === 'bait')).map(op => (op.kind === 'rod' ? { rod: a.rod } : { bait: baitName(op.bait), id: op.bait, count: op.count })), last: news.find(x => x.address === mine) ?? null, casting: waiting ? { spot: SPOTS[waiting.op.spot].name, tile: waiting.op.tile, wide: waiting.op.wide, block: waiting.op.block } : null, lands: this.castLands(mine), maxCasts: this.rowing || LINES, rows: !!this.rowing,
      line: (l => {
        if (!l || (l.of < 2 && !l.held && !l.why)) return null;
        const mine_ = news.filter(x => x.address === mine), run = l.row && chain.runs?.get(mine), got = run ? mine_.slice(0, run.of - run.left).reverse() : mine_.filter(x => x.height >= l.start).reverse().slice(0, l.of), fish = got.filter(x => x.name), best = fish.reduce((m, x) => (!m || x.points > m.points ? x : m), null);
        return { of: l.of, left: run?.left ?? l.left, row: !!l.row, held: !!(l.held && l.left), stopping: sent.some(p => p.op.kind === 'nocast'), now: l.left ? { spot: Number(l.settings.spot), tile: Number(l.settings.tile), wide: !!l.settings.wide, bait: Number(l.settings.bait) } : null, why: l.why, out: l.out, missed: l.missed ?? 0, landed: got.length, fish: fish.length, points: fish.reduce((n, x) => n + x.points, 0), best: best && `${best.name}, ${best.size}`, got: l.of > 5 ? [] : got.map(x => (x.name ? `${x.name}, ${x.size}` : x.junk ?? 'nothing')) };
      })(this.lines.get(mine) ?? (this.rowing && chain.runs?.has(mine) ? this.rowLine(chain.runs.get(mine)) : null)),
      day: { bites: now, weather: day ? WEATHER[day.weather].name : 'Unknown until the first block', bite: day ? WEATHER[day.weather].bite : 0, rare: day ? WEATHER[day.weather].rare : 0, hot: day?.hot ?? null, left: dayLeft(chain), utc: !!chain.calendar, best: day?.best ? { by: who(day.best[0]), species: day.best[1], name: SPECIES[day.best[1]].name, size: formatWeight(day.best[2]) } : null },
      pot: formatAmount(chain.fishPot), prize: formatAmount(chain.fishPot / 4n), mainPrize: formatAmount(chain.fishPot - chain.fishPot / 4n), chance: chance(chain.scores.get(mine) ?? 0), points: chain.scores.get(mine) ?? 0, allPoints: total, sharing: sharing.slice(0, 10).map(([x, p]) => ({ ...who(x), points: p, chance: chance(p) })), anglers: sharing.length,
      spots: SPOTS.map((s, i) => ({ name: s.name, rod: s.rod, open: s.rod <= a.rod, hot: i === day?.hot, fish: COLLECTION.filter(k => SPECIES[k].spot === i), ...(now && { bite: [0, 1].map(bait => chances({ rod: a.rod, spot: i, bait, day: day ?? { weather: 0, hot: -1 } }).map(x => x / 100)) }) })),
      board: { size: BOARD, last: chain.blocks.at(-1)?.winningSquare ?? null, at: chain.height, worth: Array.from({ length: BOARD * BOARD }, (_, i) => { const n = covers(i, true).length; return now ? [n, OWN[n] / 4, NEAR[n] / 4] : [n, boonOf(n) / 4]; }), single: now ? OWN[1] / 4 : boonOf(1) / 4 },
      result: (e => { if (!e) return null; const square = e.won ?? chain.blocks.find(b => b.height === e.height)?.winningSquare ?? null, op = chain.blocks.find(b => b.height === e.height)?.ops.find(o => o.kind === 'cast' && o.from === mine); return square === null ? null : { height: e.height, square, covered: op ? covers(op.tile, op.wide) : e.tile === undefined ? [] : covers(e.tile, e.wide), own: e.tile ?? op?.tile ?? null }; })(news.find(x => x.address === mine)),
      seasonNow: { pot: now ? formatAmount(chain.seasonPot) : null, prizes: prizesOf(chain).map(x => formatAmount(chain.seasonPot * x / 100n)), no: seasonNow(chain, height), left: seasonLeft(chain), best: leaders(chain, height, Math.max(5, prizesOf(chain).length)).map(([x, p]) => ({ ...who(x), points: p })) },
      pastSeasons: [...chain.seasons].slice(-6).reverse().map(([no, v]) => ({ no: Number(no), best: v.split(' ').map(t => { const [x, p] = t.split(':'); return { ...who(x), points: Number(p) }; }) })),
      caught: now ? this.catchesOf(mine) : {},
      species: [...COLLECTION, ...MYTHICS.filter(i => hasSeen(a.seen, i) || tankOf(chain, mine).some(f => f.species === i))].map(i => { const s = SPECIES[i], small = now && farm.pantryFish(i) ? pantry : null, more = chain.grown && isCounted(i) ? pantry.get(i) ?? 0 : null, v = chain.records.get(String(i)), r = v && readRecord(v); return { id: i, name: s.name, rarity: s.rarity, rarityName: RARITY[s.rarity], spot: SPOTS[s.spot]?.name ?? 'anywhere', seen: hasSeen(a.seen, i), have: small ? small.get(i) ?? 0 : null, ...(more !== null && { more }), record: r ? { by: who(r.by), size: formatWeight(r.weight), block: r.block } : null, first: r ? who(r.first) : null }; }),
      log: news.filter(x => x.species !== undefined).slice(0, 25), lastCasts: mineAll.slice(0, 100).map(castRow), olderCasts: !!(this.historian && this.past.have), remembers: JOURNAL,
    };
  }
  /** Which block a cast sent now is decided in, and the one that's waiting. */
  castLands(address) {
    const m = this.moveLands(address, p => ['cast', 'casts'].includes(this.asGame(p.op).kind));
    return m && { ...m, mine: m.mine && Math.max(m.mine, this.world.height + 1) };
  }

  /** What happened to your own wallets lately, newest first. */
  notices(outside, quieted = [], selected) {
    const least = Number(quieted.find(x => /^catch\d$/.test(x))?.slice(5) ?? 0); // the rarity somebody wants to hear about, or 0 for what's usual here
    const { world: chain } = this, own = a => !!a && (!!this.mine(a) || a === outside), who = a => ({ address: a, name: this.nameOf(a) }), out = [];
    for (const e of this.journal.values()) {
      const add = (kind, more) => out.push({ kind, height: e.h, time: e.t, fresh: e.h > this.seen_.bell && !(['sold', 'newhat', 'offer', 'offerback'].includes(kind) && e.h <= (this.seen_.of?.[more.to?.address]?.told ?? 0)), ...more });
      for (const o of e.ops) {
        if (own(o.from)) continue; helpNotices(o, own, add, who);
        if ((o.kind === 'tip' || o.kind === 'transfer') && own(o.to) && !this.invites.list.some(x => x.address === o.from)) add(o.kind, { to: who(o.to), from: who(o.from), amount: formatAmount(o.amount), post: o.post });
        if (o.kind === 'givefish' && own(o.to)) add('givefish', { to: who(o.to), from: who(o.from), fish: o.fish });
        if (o.kind === 'post' && o.parent && chain.forum.has(String(o.parent)) && own(readPost(chain.forum.get(String(o.parent))).by)) { if (!quieted.includes(o.from)) add('reply', { to: who(readPost(chain.forum.get(String(o.parent))).by), from: who(o.from), text: o.text.slice(0, 80), topic: o.parent }); }
        else if (o.kind === 'post' && o.text.includes('@') && !quieted.includes(o.from) && chain.forum.has(String(o.parent || o.id)) && this.tags(o.text).some(x => own(x.address))) add('mention', { to: who(this.tags(o.text).find(x => own(x.address)).address), from: who(o.from), text: o.text.slice(0, 80), topic: o.parent || o.id });
      }
      for (const x of e.over ?? []) if (own(x.of) && !own(x.by)) add('covered', { by: who(x.by), to: who(x.of), n: x.n });
      for (const x of e.ev) {
        if (x.type === 'party shared') for (const a of new Set([...this.wallets.map(w => w.address), outside].filter(Boolean))) { const got = shareIn(x, a); if (got) add('partyshare', { to: who(a), amount: formatAmount(got.amount), count: got.count, by: who(x.address) }); }
        if (x.type === 'trip left') add('tripoff', { no: x.no }); if (x.type === 'postcard') { const p = PLACES[x.place - 1]; add('postcard', { no: x.no, name: p.name, good: p.good }); }
        if (x.type === 'socks' && own(x.address)) add('socks', { to: who(x.address), no: x.no });
        if (x.type === 'extinct') for (const a of chain.veterans.keys()) if (own(a)) add('extinct', { to: who(a) });
        if (x.type === 'seasonpot' && own(x.address)) add('seasonpot', { to: who(x.address), amount: formatAmount(x.amount), place: x.place, no: x.no });
        if (x.type === 'hat' && own(x.address)) add('hat', { to: who(x.address), no: x.no });
        if (x.type === 'fightpot' && own(x.address)) add('fightpot', { to: who(x.address), amount: formatAmount(x.amount), tickets: x.points, of: x.of });
        if (x.type === 'fishpot' && own(x.address)) add('fishpot', { to: who(x.address), amount: formatAmount(x.amount), ...(x.species !== undefined && { fish: SPECIES[x.species].name, size: formatWeight(x.weight) }), chance: x.of ? Math.round(x.points * 1000 / x.of) / 10 : null });
        // Rare and better, or a hundred casts in a row would bury the rest. HHC has a notice of his own.
        if (x.type === 'fish' && own(x.address) && !quieted.includes('catch') && x.species !== undefined && x.species !== HHC && (x.shiny || SPECIES[x.species].rarity >= (least || 2))) add('catch', { to: who(x.address), fish: fishName(x), shiny: x.shiny, rarity: RARITY[SPECIES[x.species].rarity], size: formatWeight(x.weight) });
        farmNotices(x, own, add, who); ranchNotices(chain, x, own, add, who);
        if (x.type === 'move' && own(x.address) && scored(x)) add('ko', { to: who(x.address), monster: MONSTERS[x.monster].name, foe: MONSTERS[x.foe].name });
      }
    }
    for (const l of this.lodeNews(outside)) if (l.in) out.push({ ...l, fresh: l.height > this.seen_.bell });
    for (const x of this.invites.list) if (!x.mine && x.over === 'used' && own(x.from)) out.push({ kind: 'invited', height: x.height, time: x.time, fresh: x.height > this.seen_.bell, to: who(x.from), by: who(x.by), amount: x.amount });
    for (const r of this.runs) if (own(r.address)) out.push({ kind: 'castsdone', height: r.height, time: r.time, fresh: r.height > this.seen_.bell, to: who(r.address), of: r.of, landed: r.landed, fish: r.fish, best: r.best && `${SPECIES[r.best.species].name}, ${formatWeight(r.best.weight)}`, species: r.best?.species ?? null, why: r.why });
    // Said once each time a node drops out. It stays on the list until the node is back.
    const out_ = this.wallets.filter(w => chain.locked.has(w.address) && !this.presence(w.address).on), told = this.seen_.quiet = (this.seen_.quiet ?? []).filter(a => out_.some(w => w.address === a));
    const quiet = out_.map(w => ({ kind: 'quiet', address: w.address, name: this.nameOf(w.address), ...this.presence(w.address), fresh: !told.includes(w.address), height: chain.height }));
    return [...quiet, ...cupNotices(this, own, who), ...this.hatSoon(outside), ...this.turnNotice(outside, selected), ...out.sort((a, b) => b.height - a.height).slice(0, 40)];
  }
  /** How your latest casts and moves turned out, and what others sent you, for the pop-ups. Only the last few blocks. */
  results(outside, quieted = [], selected) {
    const { world: chain } = this, from = chain.height - 5, own = a => !!a && (!!this.mine(a) || a === outside), who = a => ({ address: a, name: this.nameOf(a) }), many = this.wallets.length + !!outside > 1, out = [];
    for (let h = from; h <= chain.height; h++) {
      const e = this.journal.get(h); if (!e) continue;
      const sent = new Set((chain.blocks.find(b => b.height === h)?.ops ?? []).filter(o => o.kind === 'move' && own(o.from)).map(o => o.from));
      for (const x of e.ev) {
        if (x.type === 'fish' && own(x.address)) out.push({ kind: 'fish', height: h, by: many ? who(x.address) : null, many: (this.lines.get(x.address)?.of ?? 1) > 1, ...(x.species !== undefined ? { name: fishName(x), rarity: RARITY[SPECIES[x.species].rarity], rare: !!x.shiny || SPECIES[x.species].rarity >= 2, tier: x.shiny ? 9 : SPECIES[x.species].rarity, shiny: x.shiny, species: x.species, size: formatWeight(x.weight), points: x.points } : { junk: JUNK[x.junk] ?? null }) });
        out.push(...farmResults(x, own, who, many, h), ...ranchResults(chain, x, own, who, many, h));
        if (x.type === 'move' && sent.size) out.push({ kind: 'move', height: h, picked: sent.has(x.address), monster: MONSTERS[x.monster].name, move: MONSTERS[x.monster].moves[x.move].name, foe: MONSTERS[x.foe].name, hit: !!x.hit, damage: x.damage ?? 0, healed: x.healed ?? 0, ko: scored(x) });
      }
    }
    const told = this.notices(outside, quieted, selected).filter(n => n.height >= from && ['tip', 'transfer', 'givefish', 'fishpot', 'fightpot', 'seasonpot', 'reply', 'mention', 'golden', 'harvestpot', 'growpot', 'sold', 'bought', 'outbid', 'newhat', 'castsdone', 'invited', 'offer', 'offerback', 'egg', 'hatched', 'grown', 'fought', 'cup', 'cupsoon', 'champion'].includes(n.kind));
    // Only a pop-up: the farm says it too, for as long as those plots are empty.
    for (const a of Object.keys(this.late)) { const l = own(a) && this.late[a].height >= from && this.lateOf(a); if (l) out.push({ kind: 'late', height: l.height, to: who(a), n: l.plots.length, crop: l.crop }); }
    out.push(...ranchSoon(chain, own, who, many)); out.push(...this.lodeNews(outside).filter(l => l.height >= from && this.clock() - l.time < 900));
    return [...out, ...told, ...[...this.hatSoon(outside), ...this.turnNotice(outside, selected)].map(n => ({ ...n, height: null }))];
  }
  /** Things somebody could do right now, for the line at the top. Only what they already take part in. */
  todo(outside, quieted, selected) {
    const { world: chain } = this, { chain: plan } = this.outlook(), now = this.attention(outside, quieted, selected), own = [...this.wallets.map(w => w.address), ...(outside ? [outside] : [])], h = chain.height + 1, has = (a, n) => plan.balance(a) + plan.waitingSum(a) >= n + chain.fee;
    const { angler, CAST_PRICE } = this.water, line = chain.fishing(h) && own.find(a => { const x = angler(chain, a); return x.casts > 0 && x.last > 0 && h - x.last < DAILY && !this.lines.get(a)?.left && !this.pending.some(p => this.asGame(p.op).kind === 'cast' && p.op.from === a) && has(a, CAST_PRICE); });
    return [
      ...(now.battle ? [{ id: `battle ${chain.battle.turn}`, kind: 'battle' }] : []),
      ...(chain.pet && (plan.pet?.food ?? chain.pet.food) < FULL / 2 && this.mayFeed(own, selected) && own.some(a => has(a, P.priceOf(chain, P.MEAL))) ? [{ id: 'fronk', kind: 'fronk', name: petName(chain.pet) }] : []),
      ...(line ? [{ id: 'fishing', kind: 'fishing' }] : []),
      ...(n => (n ? [{ id: `farm ${chain.height - chain.height % 20}`, kind: 'farm', n }] : []))(own.reduce((n, a) => n + this.ripeOf(a, plan), 0)),
      ...own.filter(a => plan.waitingSum(a) > 0n).map(a => ({ id: `claim ${a}`, kind: 'claim', address: a, amount: formatAmount(plan.waitingSum(a)) })),
    ];
  }
  /** How much is ripe on somebody's farm, apart from what they're bringing in right now. */
  ripeOf(address, chain = this.outlook().chain) {
    if (!chain.sky || !chain.farms.has(address)) return 0;
    const f = farm.farmer(chain, address);
    return f.plots.filter((p, i) => p && farm.openField(f, Math.floor(i / farm.PLOTS), chain.height + 1) && farm.ripe(chain, p, i)).length;
  }
  /** The newest finished newspaper, if this node saw some of it and nobody has opened it here yet. */
  unread() {
    const no = this.today - 1;
    return no > this.seen_.news && [...this.journal.values()].some(e => dateOf(e.t) === no) ? no : null;
  }
  /** The number of today's paper: days since 1970, by UTC. It goes by the newest block, so that it has something to write about. */
  get today() { return dateOf(this.world.last?.time ?? this.clock()); }
  /** Everything in a day's paper that could be its headline, the most important first. The page writes them out. */
  stories(n) {
    const out = [], tell = (is, what, key) => { if (is) out.push({ what, key }); }, legend = n.fishing?.legend, mythic = SPECIES[legend?.species]?.rarity === MYTHIC, [r, u] = n.battle?.ko ?? [0, 0], shiny = n.fishing?.shiny.at(-1), f = n.farming, golden = f?.golden.at(-1), crit = n.battle?.crit;
    tell(mythic, 'legend', `mythic ${legend?.h}`); tell(n.extinct, 'extinct', 'extinct'); tell(n.podium.length, 'season', `season ${n.podium[0]?.no}`); tell(f?.podium.length, 'farmseason', `farm season ${f?.podium[0]?.no}`);
    tell(n.died.length, 'died', `died ${n.died.at(-1)?.h}`); tell(n.trips.length, 'trip', `trip ${n.trips.at(-1)?.kind} ${n.trips.at(-1)?.no}`); tell(n.named, 'named', `named ${n.named?.name}`); tell(shiny, 'shiny', `shiny ${shiny?.h}`); tell(n.socks.length, 'socks', 'socks'); tell(legend && !mythic, 'legend', `fish ${legend?.h}`); tell(crit, 'crit', `crit ${crit?.h}`);
    const big = n.battle && (n.battle.turned || (Math.max(r, u) >= 3 && Math.max(r, u) >= 2 * Math.min(r, u))), battle = () => tell(r + u, 'battle', `battle ${big ? 'big ' : ''}${Math.sign(r - u)}`);
    if (big) battle();
    tell(golden, 'golden', `golden ${golden?.h}`); tell(f?.hat?.record, 'hat', `hat ${f?.hat?.no}`); tell(f?.dearest && parseAmount(f.dearest.price) >= BIG_SALE, 'sale', `sale ${f?.dearest?.price}`); tell(n.burned.record, 'burned', 'burned');
    tell(n.tip, 'tip', `tip ${n.tip?.amount} ${n.tip?.from.address}`); tell(n.names.length, 'names', `name ${n.names[0]?.as}`);
    if (!big) battle();
    return out;
  }
  /** The founder's changes of that day, without those that were taken back. */
  priceNews(ev) {
    const m = new Map(), names = GS.numbers(this); for (const e of ev) if (e.type === 'price') m.set(e.key, e); else if (e.type === 'price stays') m.delete(e.key);
    return [...m.values()].flatMap(e => { const x = names?.[e.key]; return x ? [{ group: x.group, name: x.name, percent: x.percent, was: x.percent ? String(e.was) : formatAmount(BigInt(e.was)), will: x.percent ? String(e.will) : formatAmount(BigInt(e.will)) }] : []; });
  }
  /** What today's headline is about, or null for a day with nothing special. */
  headline() {
    const { world: chain } = this;
    if (this.lead?.height === chain.height && this.lead.print === chain.fingerprint) return this.lead.key;
    const n = this.newspaper(this.today), keys = n.stories.map(x => `${n.no} ${x.key}`);
    this.lead = { height: chain.height, print: chain.fingerprint, key: keys[0] ?? null, keys };
    return this.lead.key;
  }
  /** Whether it changed since somebody last looked. The battle can go back and forth, so that counts every two hours at most. */
  newHeadline() {
    const key = this.headline(), { lead, leadAt } = this.seen_;
    if (lead === undefined) { this.seen_.lead = key; this.seen_.leadAt = this.world.height; this.store.write('seen.json', this.seen_); return false; } // just installed: nothing is news yet
    return !!key && key !== lead && !this.seen_.leads?.includes(key) && !(/ battle /.test(key) && / battle /.test(lead ?? '') && this.world.height - leadAt < TURN_BLOCKS);
  }
  /** Whether it's the turn of your side, you can pay for a move, and nobody on it has sent one yet. */
  canMove(outside, selected) {
    // Just the wallet somebody is playing as. With one on each side, it would be somebody's turn all the time.
    const own = selected ? [selected] : [...this.wallets.map(w => w.address), ...(outside ? [outside] : [])];
    const { world: chain } = this, plan = this.outlook().chain, b = chain.battle;
    return !!b && drawing(b) === null && plan.battle.turn === b.turn && !plan.battle.moves.length && own.some(a => sideOf(a) === b.side && plan.balance(a) + plan.waitingSum(a) >= P.priceOf(chain, P.TURN) + chain.fee);
  }
  /** The hat auction is about to end: from a quarter of an hour before, until it's over. Said once for each hat. */
  hatSoon(outside) {
    const { world: chain } = this, a = chain.auction, left = a ? a.ends - this.clock() : 0;
    if (!a || left <= 0 || left > HAT_SOON || !(this.clock() - (chain.last?.time ?? 0) < HAT_SOON)) return [];
    const next = this.outlook().chain.auction, lead = next?.no === a.no && next.by ? next : a, own = [...this.wallets.map(w => w.address), outside];
    return [{ kind: 'hatsoon', no: a.no, what: farm.hatName(a.look), ends: a.ends, bid: lead.by ? formatAmount(lead.bid) : null, leader: lead.by ? { address: lead.by, name: this.nameOf(lead.by) } : null, leading: !!lead.by && own.includes(lead.by), least: formatAmount(farm.leastBid(lead, P.priceOf(chain, P.BID))), height: chain.height, fresh: a.no > (this.seen_.hat ?? 0) }];
  }
  /** "It's your side's turn", from the block it starts in until somebody moves. */
  turnNotice(outside, selected) {
    if (!this.canMove(outside, selected)) return [];
    const { battle: b, height, blocks } = this.world, own = selected ? [selected] : [...this.wallets.map(w => w.address), ...(outside ? [outside] : [])];
    // What the other side just did, and whether one of these wallets took part in the last two hours.
    let last = null; for (let h = height; h > height - TURN_BLOCKS - 2 && !last; h--) last = this.journal.get(h)?.ev.find(x => x.type === 'move' && x.turn === b.turn - 1) ?? null;
    const playing = blocks.slice(-TURN_BLOCKS).some(x => x.ops.some(o => o.kind === 'move' && own.includes(o.from)));
    return [{ kind: 'turn', turn: b.turn, playing, last: last && { by: last.address ? { address: last.address, name: this.nameOf(last.address) } : null, monster: MONSTERS[last.monster].name, move: MONSTERS[last.monster].moves[last.move].name, foe: MONSTERS[last.foe].name, damage: last.damage ?? 0, missed: !last.hit, ko: scored(last) }, side: b.side, monster: MONSTERS[active(b, b.side).m].name, foe: MONSTERS[active(b, 1 - b.side).m].name, height, fresh: b.turn > Math.max(this.seen_.battle ?? 0, this.seen_.turn ?? 0) }];
  }
  /** Nobody feeds Fronk twice in a row. The wallet somebody is playing as counts, as in the battle. */
  mayFeed(own, selected) { if (this.world.trip?.left) return false; const { last } = this.world.pet; return !last || (selected ? selected !== last : !own.length || own.some(a => a !== last)); }
  /** What the dots in the menu are for. */
  attention(outside, quieted, selected) {
    const { world: chain } = this, { chain: plan, ready } = this.outlook(), own = [...this.wallets.map(w => w.address), ...(outside ? [outside] : [])], b = chain.battle;
    const newest = [...chain.forum].filter(([, v]) => !own.includes(readPost(v).by)).reduce((n, [id]) => Math.max(n, Number(id)), 0);
    // Farm, fishing, market and ranch belong to one wallet. The dots are about the wallet somebody plays as, and `by` says which others want something.
    const by = Object.fromEntries(own.map(a => [a, this.needs(a, chain, plan, ready)])), about = selected && by[selected] ? [by[selected]] : Object.values(by), any = k => about.some(x => x[k]);
    // Squares that others painted since somebody last looked. Not while a new node is still reading everything that's there.
    if (typeof this.latest === 'bigint' && this.behind() <= 2) this.seen_.wall ??= chain.height;
    const mark = `${chain.height} ${chain.fingerprint} ${this.seen_.wall} ${own}`; if (this.newPaint?.mark !== mark) { const mine = new Set(own.map(a => chain.artists.get(a))); this.newPaint = { mark, n: this.seen_.wall === undefined ? 0 : [...chain.wall.values()].map(readPixel).filter(p => p.at > this.seen_.wall && !mine.has(p.artist)).length }; }
    return {
      by, fishing: any('fishing'), fishingDone: any('fishingDone'), farm: any('farm'), market: any('market'), ranch: chain.ranch ? about.map(x => x.ranch).find(x => x) || null : undefined,
      bell: this.notices(outside, quieted, selected).filter(n => n.fresh).length,
      wall: this.newPaint.n > 0, wallNew: this.newPaint.n, wallSince: this.seen_.wall ?? null,
      fronk: !chain.pet || !this.mayFeed(own, selected) || this.cooks().some(c => c.enough) ? null : chain.pet.food < FULL * 0.2 ? 'red' : chain.pet.food < FULL * 0.9 ? 'yellow' : null, forum: newest > this.seen_.forum, news: this.unread() !== null || this.newHeadline(),
      battle: this.canMove(outside, selected) && b.turn > this.seen_.battle,
    };
  }
  /** When somebody last looked at one of the pages that belong to a wallet, as that wallet. */
  lookedAt(a, what) { return this.seen_.of?.[a]?.[what] ?? (what === 'farm' ? 0 : this.seen_[what] ?? this.world.height); }
  /** What waits for one wallet. `ripe`: how many crops. `fishing`: its rarest catch since it last looked, from 1. */
  needs(a, chain, plan, ready) {
    const since = this.lookedAt(a, 'fishing'), sold = this.lookedAt(a, 'market'), ripe = plan.sky ? this.ripeOf(a, plan) : 0, was = this.lookedAt(a, 'farm'); let top = 0, market = false;
    // Harvested, so it counts from nothing again.
    if (ripe < was) (this.seen_.of ??= {})[a] = { ...this.seen_.of?.[a], farm: ripe };
    for (const e of this.journal.values()) if (e.h > Math.min(since, sold)) for (const x of e.ev) if (x.address === a) {
      if (e.h > since && x.type === 'fish' && x.species !== undefined) top = Math.max(top, 1 + (x.shiny ? 9 : SPECIES[x.species].rarity));
      if (e.h > sold && MARKET_NEWS.includes(x.type)) market = true;
    }
    return {
      ripe, farm: ripe >= Math.min(ripe, was) + 5 || (ripe > Math.min(ripe, was) && farm.farmer(plan, a).plots.every((p, i) => !p || farm.ripe(plan, p, i))), // five more than when they last looked, or all they planted
      fishing: top, since, fishingDone: this.runs.some(r => r.height > since && r.address === a), market, ranch: chain.ranch ? ranchNeeds(chain, a, this.seen_.eggs, ready.filter(o => o.from === a && RANCH_KINDS.includes(o.kind))) : 0,
    };
  }
  look(what, wallet, topic) {
    const all = isAddress(wallet) ? [wallet] : this.wallets.map(w => w.address), mark = f => { const of = this.seen_.of ??= {}; for (const a of all) of[a] = { ...of[a], [what]: f(a) }; for (const a of Object.keys(of).slice(0, -200)) delete of[a]; };
    if (what === 'bell') { this.seen_.bell = this.world.height; this.seen_.turn = this.world.battle?.turn ?? 0; if (this.hatSoon().length) this.seen_.hat = this.world.auction.no; this.seen_.quiet = this.notices().filter(n => n.kind === 'quiet').map(n => n.address); }
    else if (what === 'forum') this.seen_.forum = this.world.postCount;
    // One topic, or all of them.
    else if (what === 'topic') { const n = Number(topic); if (!this.world.forum.has(String(n))) throw new Error('That topic is gone'); this.seen_.topics = Object.fromEntries([...Object.entries(this.seen_.topics ?? {}).filter(([id]) => this.world.forum.has(id)), [n, this.world.postCount]]); }
    else if (what === 'topics') { this.seen_.read = this.world.postCount; this.seen_.topics = {}; }
    else if (what === 'farm') { const { chain } = this.outlook(); mark(a => this.ripeOf(a, chain)); }
    // Whoever closes what the market says at the top has read it, so the bell doesn't count it again.
    else if (what === 'told') { const h = Math.min(this.world.height, Math.floor(Number(topic)) || 0); mark(a => Math.max(h, this.seen_.of?.[a]?.told ?? 0)); }
    else if (what === 'fishing' || what === 'market') mark(() => this.world.height);
    else if (what === 'wall') this.seen_.wall = this.world.height;
    else if (what === 'eggs') this.seen_.eggs = [...(isAddress(wallet) ? this.seen_.eggs ?? [] : []), ...all.flatMap(a => (this.world.nests?.get(a)?.eggs ?? []).map(x => x.no))].filter((x, i, l) => l.indexOf(x) === i).slice(-2000);
    else if (what === 'news') this.seen_.news = this.today - 1;
    else if (what === 'headline') { this.seen_.lead = this.headline(); this.seen_.leads = this.lead.keys; this.seen_.leadAt = this.world.height; }
    else if (what === 'battle') { this.seen_.battle = this.world.battle?.turn ?? 0; this.meet(this.world.battle?.on ?? []); }
    else throw new Error('Unknown page');
    this.store.write('seen.json', this.seen_);
  }

  /** How much FRONK was destroyed in these blocks and by what, from the journal. Most first. */
  burned(entries) {
    const { world: chain } = this, by = {}, add = (k, n) => { if (n > 0n) by[k] = (by[k] ?? 0n) + n; }, rest = (n, shares) => n - shares.reduce((a, b) => a + b, 0n);
    for (const e of entries) {
      const water = chain.fishing(e.h) && P.atPrices(waters(chain, e.h), chain, e.h), at = key => P.priceAt(chain, key, e.h);
      for (const o of e.ops) {
        const n = BigInt(o.amount);
        if (FISH_KINDS.includes(o.kind) && water && ['bait', 'rod'].includes(o.kind)) add('fishing', rest(n, water.potShares({ ...o, amount: n })));
        else if (o.kind === 'farm') add('farm', rest(n, P.potsOf(chain, n, e.h))); else if (['rent', 'putup'].includes(o.kind)) add('farm', n);
        else if (['name', 'christen'].includes(o.kind)) add('names', n); else if (o.kind === 'feed') add('fronk', n); else if (['race', 'fight'].includes(o.kind)) add('ranch', n * (100n - at(P.PRIZE) - at(P.CUP)) / 100n); else if (RANCH_KINDS.includes(o.kind)) add('ranch', n); else if (['post', 'paint'].includes(o.kind)) add(o.kind === 'post' ? 'forum' : 'wall', n - n / 2n);
        if (o.kind !== 'post' && chain.swift(e.h)) add('fees', FEE / 2n);
      }
      // Casts and moves are only in there as what came of them.
      for (const x of e.ev) if (x.type === 'fish' && water) { const amount = chain.fightPot && e.h >= chain.fightPot.since && !x.spot && !x.bait ? at(P.POND) : water.CAST_PRICE; add('fishing', rest(amount, water.potShares({ kind: 'cast', amount }))); add('fees', FEE / 2n); }
      else if (x.type === 'move' && x.address) { const n = BigInt(x.from ?? 1); add('battle', n * (e.h >= chain.refightFrom ? at(P.TURN) : movePrice({})) * (chain.fightPot && e.h > chain.fightPot.since ? 100n - at(P.BATTLE) : 100n) / 100n); add('fees', n * FEE / 2n); }
      else if (x.type === 'sold') add('market', 2n * farm.cut(BigInt(x.price), x.cut && BigInt(x.cut))); else if (x.type === 'hat sold' && x.amount) add('hats', BigInt(x.amount)); else if (x.type === 'expired') add('expired', BigInt(x.amount));
      add('penalties', BigInt(e.lost ?? 0));
    }
    return Object.entries(by).sort((a, b) => (b[1] > a[1] ? 1 : -1));
  }

  /** The Daily Fronk: what happened in one day's worth of blocks. */
  newspaper(edition) {
    const fresh = Number.isInteger(edition) ? null : this.unread();
    if (fresh) return { ...this.newspaper(fresh), fresh: true }; // the one they haven't read comes first
    const { world: chain } = this, today = this.today, written = [...this.journal.values()], early = (chain.last?.time ?? this.clock()) % 86_400 < 7200;
    // In the first two hours of a day, yesterday's paper is still the better read.
    const no = Number.isInteger(edition) ? Math.min(edition, today) : early && !this.newHeadline() && written.some(e => dateOf(e.t) === today - 1) ? today - 1 : today;
    const list = written.filter(e => dateOf(e.t) === no).sort((a, b) => a.h - b.h), from = list[0]?.h ?? chain.height, to = list.at(-1)?.h ?? chain.height;
    const who = a => a && { address: a, name: this.nameOf(a) }, ops = list.flatMap(e => e.ops.map(o => ({ ...o, h: e.h }))), ev = list.flatMap(e => e.ev.map(x => ({ ...x, h: e.h })));
    const most = xs => { const m = new Map(); for (const [k, n] of xs) m.set(k, (m.get(k) ?? 0) + n); return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)); };
    const of = k => ops.filter(o => o.kind === k), top = (xs) => xs.slice(0, 3).map(([a, n]) => ({ ...who(a), n }));
    const sum = xs => xs.reduce((n, o) => n + BigInt(o.amount), 0n), moves = ev.filter(e => e.type === 'move'), ko = [0, 0];
    for (const m of moves) for (const s of m.down ?? m.fainted.map(f => MONSTERS[f].side)) ko[1 - s]++;
    const posts = of('post'), tips = of('tip'), best = [...tips].sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1))[0];
    const talked = most(posts.filter(p => p.parent).map(p => [String(p.parent), 1])).map(([id, n]) => chain.forum.has(id) && !covered(chain, id) && { id: Number(id), n, text: readPost(chain.forum.get(id)).text, by: who(readPost(chain.forum.get(id)).by) }).filter(Boolean)[0] ?? null;
    const topics = posts.filter(p => !p.parent && p.id && chain.forum.has(String(p.id)) && !covered(chain, String(p.id))).slice(-3).map(p => ({ id: p.id, text: p.text, by: who(p.from) }));
    const after = written.filter(e => e.h > to).flatMap(e => e.ev), total = [0, 0].map((_, i) => (chain.battle?.ko[i] ?? 0) - after.filter(m => m.type === 'move').reduce((x, m) => x + (m.down ?? m.fainted.map(q => MONSTERS[q].side)).filter(z => 1 - z === i).length, 0)), lodes = moves.filter(m => m.lode && m.address && m.damage).sort((a, b) => b.damage - a.damage)[0];
    const paper = {
      no, newest: today, oldest: written.length ? dateOf(Math.min(...written.map(e => e.t))) : today, from, to, printing: no === today, have: list.length, of: to - from + 1, time: list.at(-1)?.t ?? no * 86_400, first: list[0]?.t ?? null,
      ...(b => { const made = list.reduce((n, e) => n + BigInt(e.made), 0n), total = b.reduce((n, x) => n + x[1], 0n); return { made: formatAmount(made), burned: { total: formatAmount(total), of: made ? Number(total * 1000n / made) / 10 : 0, record: no !== today && this.burns[no] !== undefined && Object.keys(this.burns).filter(d => Number(d) < no).length >= 3 && Object.entries(this.burns).every(([d, x]) => Number(d) >= no || BigInt(x) < total), by: b.map(([what, n]) => ({ what, amount: formatAmount(n), share: Number(n * 1000n / total) / 10 })) } }; })(this.burned(list)),
      players: new Set([...ops.map(o => o.from), ...ev.filter(e => ['fish', 'move'].includes(e.type)).map(e => e.address)].filter(Boolean)).size, makers: top(most(list.filter(e => e.by).map(e => [e.by, 1]))), missed: list.filter(e => !e.by).length, miners: list.length ? Math.round(list.reduce((n, e) => n + e.miners, 0) / list.length) : 0,
      pet: chain.pet && { name: petName(chain.pet), food: Math.round(chain.pet.food * 100 / FULL), age: Math.floor((chain.height - chain.pet.born) / 1108) }, meals: of('feed').length + ev.filter(e => e.type === 'meal').length, feeders: top(most([...of('feed').map(o => [o.from, 1]), ...ev.filter(e => e.type === 'meal').map(e => [e.address, 1])])),
      podium: ev.filter(e => e.type === 'seasonpot').map(e => ({ ...who(e.address), amount: formatAmount(e.amount), place: e.place, no: e.no })), extinct: ev.find(e => e.type === 'extinct') ?? null, died: ev.filter(e => e.type === 'died').map(e => ({ name: e.name, age: e.age, h: e.h })), trips: ev.filter(e => e.type === 'trip left' || e.type === 'postcard').map(e => ({ kind: e.type, no: e.no, h: e.h, packers: e.packers, ...(e.place && (({ name, line, good }) => ({ name, line, good }))(PLACES[e.place - 1])) })), named: of('christen').map(o => ({ name: o.name, by: who(o.from) })).at(-1) ?? null, socks: ev.filter(e => e.type === 'socks').map(e => ({ ...who(e.address), no: e.no })),
      battle: chain.battle && { ko, total, turned: total[0] !== total[1] && Math.sign(total[0] - total[1]) !== Math.sign(total[0] - ko[0] - total[1] + ko[1]), crit: lodes ? { by: who(lodes.address), h: lodes.h, damage: lodes.damage, down: !!lodes.fainted.length, move: MONSTERS[lodes.monster].moves[lodes.move].name, monster: MONSTERS[lodes.monster].name, foe: MONSTERS[lodes.foe].name } : null, moves: moves.filter(m => m.address).length, pot: ev.filter(e => e.type === 'fightpot').map(e => ({ by: who(e.address), amount: formatAmount(e.amount) })).at(-1) ?? null, best: top(most(moves.filter(m => m.address && scored(m)).map(m => [m.address, 1]))), hit: moves.filter(m => m.damage).sort((a, b) => b.damage - a.damage).slice(0, 1).map(m => ({ by: who(m.address), damage: m.damage, crit: m.crit, move: MONSTERS[m.monster].moves[m.move].name, monster: MONSTERS[m.monster].name, foe: MONSTERS[m.foe].name }))[0] ?? null },
      fishing: chain.fishDay && (xs => { const got = xs.filter(x => x.species !== undefined), best = got.reduce((m, x) => (!m || x.points > m.points ? x : m), null), paid = ev.filter(x => x.type === 'fishpot'), f = x => ({ by: who(x.address), fish: SPECIES[x.species].name, size: formatWeight(x.weight) });
        return { casts: xs.length, catches: got.length, best: best && { ...f(best), species: best.species }, shiny: got.filter(x => x.shiny).map(x => ({ ...f(x), species: x.species, h: x.h })), firsts: got.filter(x => x.first).map(f), legends: got.filter(x => SPECIES[x.species].rarity >= 4).sort((a, b) => b.points - a.points).slice(0, 4).map(f), legend: got.filter(x => SPECIES[x.species].rarity >= 4 && (x.first || x.record || SPECIES[x.species].rarity === MYTHIC)).map(x => ({ ...f(x), species: x.species, first: !!x.first, h: x.h })).sort((a, b) => (SPECIES[a.species].rarity === MYTHIC) - (SPECIES[b.species].rarity === MYTHIC)).at(-1) ?? null, records: got.filter(x => x.record && SPECIES[x.species].rarity > 1).slice(-3).map(f), paid: paid.length ? formatAmount(sum(paid)) : null, winner: paid.filter(x => x.species !== undefined).map(x => ({ ...f(x), species: x.species, amount: formatAmount(x.amount) })).at(-1) ?? null, drawn: paid.filter(x => x.of).map(x => ({ by: who(x.address), amount: formatAmount(x.amount), chance: Math.round(x.points * 1000 / x.of) / 10 })).at(-1) ?? null, busiest: top(most(xs.map(x => [x.address, 1]))) }; })(ev.filter(e => e.type === 'fish')),
      farming: farmNews(chain, ev, who, most), ranch: ranchNews(chain, ev, who), posts: posts.length, topics, talked, tips: tips.length, tipped: formatAmount(sum(tips)), tip: best ? { from: who(best.from), to: who(this.toWhom(best)) ?? null, amount: formatAmount(best.amount) } : null,
      pixels: of('paint').reduce((n, o) => n + o.n, 0), painters: top(most(of('paint').map(o => [o.from, o.n]))), names: of('name').filter(o => o.name).map(o => ({ ...who(o.from), as: o.name })), sent: of('transfer').length, moved: formatAmount(sum(of('transfer'))),
      prices: this.priceNews(ev), expired: ev.filter(e => e.type === 'expired').map(e => ({ amount: formatAmount(e.amount), people: e.people }))[0] ?? null,
    };
    return { ...paper, stories: this.stories(paper) };
  }

  /** The forum: every topic, or one topic with its replies. `wallet` is a browser wallet that's looking. */
  forum(topic, wallet) {
    const { world: chain } = this, pinned = this.pin?.topic || null;
    // What the reader wrote that isn't in a block yet. Nobody else is shown it before then.
    const { ready } = this.outlook(), waiting = ready.filter(op => op.kind === 'post' && (op.parent || 0) === (topic || 0) && (op.from === wallet || this.wallets.some(w => w.address === op.from))).map(op => ({ key: op.sig, address: op.from, name: this.nameOf(op.from), text: op.text, tags: this.tags(op.text) }));
    const row = (id, v) => {
      const p = readPost(v);
      return { id: Number(id), parent: p.parent, height: p.height, time: this.timeOf(p.height), text: p.text, tags: this.tags(p.text), address: p.by, name: this.nameOf(p.by), yours: !!this.mine(p.by), socks: chain.socks.get(p.by), tips: chain.tips.has(id) ? formatAmount(chain.tips.get(id)) : null, covered: covered(chain, id), flags: flaggers(chain, id).map(([a, n]) => ({ address: a, name: this.nameOf(a), weight: String(n) })), flagged: this.wallets.filter(w => chain.flags.has(`${id}:${w.address}`)).map(w => w.address),
        tipping: tipping.has(Number(id)) ? formatAmount(tipping.get(Number(id))) : null, flagging: ready.filter(op => op.kind === 'flag' && op.post === Number(id)).map(op => ({ address: op.from, on: op.on })) };
    };
    const tipping = new Map(); for (const op of ready) if (op.kind === 'tip') tipping.set(op.post, (tipping.get(op.post) ?? 0n) + op.amount);
    const rows = [...chain.forum].map(([id, v]) => row(id, v)), prices = { topic: formatAmount(P.priceOf(chain, P.TOPIC)), reply: formatAmount(P.priceOf(chain, P.REPLY)), chars: TEXT_CHARS, locked: String([...chain.locked.values()].reduce((n, x) => n + x, 0n)), opens: chain.playing(chain.height + 1) ? null : chain.playFrom, pinned, pins: !!this.mine(this.genesis.founder) };
    const fresh = (r, id) => !r.yours && r.address !== wallet && !r.covered && r.id > Math.max(this.seen_.read ?? 0, this.seen_.topics?.[id] ?? 0);
    if (topic) {
      const top = rows.find(r => r.id === topic && !r.parent);
      if (!top) throw new Error('That topic is gone. Topics last about a month after their newest reply');
      return { ...prices, waiting, fresh: rows.some(r => (r.id === topic || r.parent === topic) && fresh(r, topic)), topic: top, replies: rows.filter(r => r.parent === topic).sort((a, b) => a.id - b.id) };
    }
    const threads = new Map(rows.filter(r => !r.parent).map(r => [r.id, { ...r, replies: 0, newest: r.id, lastTime: r.time, lastBy: null, fresh: fresh(r, r.id) }]));
    for (const r of rows.sort((a, b) => a.id - b.id)) if (r.parent && threads.has(r.parent)) { const t = threads.get(r.parent); t.replies++; t.newest = r.id; t.lastTime = r.time; t.lastBy = r.name ?? r.address; t.fresh ||= fresh(r, t.id); }
    return { ...prices, waiting, topics: [...threads.values()].sort((a, b) => (b.id === pinned) - (a.id === pinned) || b.newest - a.newest) };
  }
  /** Roughly when a block was made. Exact for the blocks we have. */
  timeOf(height) {
    const at = this.world.last?.time ?? 0;
    return this.known().find(b => b.height === height)?.time ?? at - (this.world.height - height) * 78;
  }

  /** The wall as one string of colors, plus who painted what and for how much. */
  pixels() {
    const { world: chain } = this, height = chain.height + 1, squares = [], { chain: plan, ready } = this.outlook();
    // What people are painting right now, and what each square costs to paint over after that.
    const coming = ready.filter(op => op.kind === 'paint').map(op => ({ address: op.from, name: this.nameOf(op.from), yours: !!this.mine(op.from), squares: op.pixels.map(([p, c]) => [p, c, pixelStep(readPixel(plan.wall.get(String(p))), height + 1, leastStep(chain, height + 1))]) }));
    for (const [pos, v] of chain.wall) { const p = readPixel(v); squares.push([Number(pos), p.color, p.artist, pixelStep(p, height, leastStep(chain, height)), p.at]); }
    return { opens: chain.playing(height) ? null : chain.playFrom, height: chain.height, side: SIDE, max: MAX_PIXELS, floor: leastStep(chain, height) > 0, coming, squares, painted: squares.length, artists: [...chain.artists].sort((a, b) => a[1] - b[1]).map(([a]) => ({ address: a, name: this.nameOf(a), yours: !!this.mine(a) })) };
  }

  /** Live numbers for the tokenomics page. */
  economy() {
    const { world: chain } = this, last = chain.blocks.at(-1) ?? this.known().at(-1), recent = this.known();
    const holders = new Set([...chain.balances].filter(([, n]) => n > 0n).map(([a]) => a).concat([...chain.locked.keys(), ...chain.waiting.keys()])), unclaimed = [...chain.waiting.keys()].reduce((n, a) => n + chain.waitingSum(a), 0n);
    const locked = [...chain.locked.values()].reduce((a, b) => a + b, 0n), fees = recent.reduce((n, b) => n + (b.fees ?? 0n), 0n);
    return {
      holders: holders.size, unclaimed: formatAmount(unclaimed), unclaimers: chain.waiting.size, locked: formatAmount(locked), percent: Number(chain.supply * 1_000_000n / MAX_SUPPLY) / 10_000,
      perRound: last ? formatAmount(last.reward) : null, ore: last ? Number(last.oreMinted) / 1e11 : null,
      linked: chain.links.size, working: chain.crew().length,
      linkedSol: this.lastRound ? this.linkedSol(this.lastRound) : 0,
      destroyed: formatAmount(fees - fees / 2n + recent.reduce((n, b) => n + (b.punished ?? []).reduce((m, p) => m + p.lost, 0n), 0n) + recent.reduce((n, b) => n + b.ops.reduce((m, o) => (['name', 'feed', 'christen', 'move'].includes(o.kind) ? m + (o.kind === 'move' && chain.fightPot && b.height > chain.fightPot.since ? o.amount * (100n - P.priceAt(chain, P.BATTLE, b.height)) / 100n : o.amount) : FISH_KINDS.includes(o.kind) ? m + o.amount - P.atPrices(waters(chain, b.height), chain, b.height).potShares(o).reduce((x, y) => x + y, 0n) : o.kind === 'farm' ? m + o.amount - P.potsOf(chain, o.amount, b.height).reduce((x, y) => x + y, 0n) : o.kind === 'rent' ? m + o.amount : m), 0n), 0n) + recent.reduce((n, b) => n + (b.events ?? []).reduce((m, e) => (e.type === 'sold' ? m + 2n * farm.cut(BigInt(e.price), e.cut && BigInt(e.cut)) : e.type === 'hat sold' && e.amount ? m + BigInt(e.amount) : m), 0n), 0n)), names: chain.nameKeys.size, over: recent.length,
    };
  }

  /** What percentage of a round's SOL came from miners with a working node. */
  linkedSol(round) {
    const crew = new Set(this.world.crew().map(([m]) => m)), all = round.miners.reduce((n, m) => n + Number(m[2]), 0);
    return all ? Math.round(round.miners.reduce((n, m) => (crew.has(m[0]) ? n + Number(m[2]) : n), 0) * 1000 / all) / 10 : 0;
  }

  addWallet({ name }) {
    if (this.sealed) throw new Error('Enter your password first');
    name = String(name ?? '').trim().slice(0, 24);
    if (!name) throw new Error('Give the wallet a name');
    if (this.wallets.length >= 50) throw new Error('That is plenty of wallets');
    this.wallets = [...this.wallets, { name, ...newKey() }];
    this.saveWallets();
  }

  /** Say so in the terminal when we fall behind, make progress, or catch up. */
  report() {
    if (this.latest === null) return;
    const { catchingUp, message, paused } = this.status(); if (paused) return;
    if (catchingUp && this.clock() - (this.saidAt ?? 0) > 60) { this.log(message); this.saidAt = this.clock(); this.wasBehind = true; }
    if (!catchingUp && this.behind() <= 3) { if (this.wasBehind !== false) this.log(`Up to date at block ${this.world.height}`); this.wasBehind = false; }
  }
  /** And when ORE stops, and goes on. */
  sayHold() {
    const { message, paused } = this.status(), at = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (paused && !this.held) { this.held = paused; this.log(`${message}. Last heard at ${at(paused.since)}. Nothing is lost, and there’s nothing you need to do`); }
    if (!paused && this.held) { this.log(`${this.held.why === 'server' ? 'Solana’s server answers again' : 'ORE goes on, and so does FronkChain'}, after ${spell(this.clock() - this.held.since)}`); this.held = null; }
  }

  /** Leave a moment for Solana's listings to catch up before using them. */
  get settle() { return Math.max(1, this.genesis.timing.produceBy / 15); }

  /** The live ORE round, and what one address put in and got out. Asks Solana only while the page is open. */
  async miningView(address) {
    if (!this.mining) return { off: true };
    if (isAddress(address)) this.oreNames?.want([address], true); // for the name and picture
    const paid = new Map(); // what each round paid this address in FRONK, and which rounds have a block
    if (address) for (const b of this.known()) paid.set(String(b.round), b.paid.reduce((n, [a, what, x]) => (a === address && (what === 'mining' || what === 'bonus') ? n + x : n), 0n));
    return { ...await this.mining.view(address, (_, id) => (paid.has(id) ? formatAmount(paid.get(id)) : null)), won: this.won ?? null, clock: this.progress()?.ore ?? null };
  }
  /** Somebody's picture from ore.com, or a party's. Only ones that ORE or ORE Party told us about, never an address from the page. */
  async pictureFor(kind, of) {
    if (this.genesis.oreNetwork === 'demo') return null;
    if (kind === '/api/orestick') return this.oreChat.on ? this.pictures.sticker(Object.hasOwn(STICKERS, of) ? STICKERS[of] : null) : null;
    if (kind === '/api/face' && hogOf(Number(of))) return this.parties.on || this.parties.faces ? this.pictures.hog(hogOf(Number(of))) : null;
    if (kind === '/api/face') return this.pictures.party(await this.parties.hatPic(/^\d{1,6}$/.test(of) ? Number(of) : -1)); // (ORE Party can be off for everything else)
    if (kind === '/api/hatpic' && !this.parties.on) return null;
    if (kind === '/api/hatpic') return this.pictures.party(await this.parties.hatPic(/^\d{1,6}$/.test(of) ? Number(of) : -1));
    return kind === '/api/partypic' ? this.pictures.party(this.parties.pic(of)) : isAddress(of) ? this.pictures.face(of, this.oreChat.pic(of) ?? this.oreNames?.pic(of)) : null;
  }
  async partiesView(address) { return this.genesis.oreNetwork === 'demo' ? { off: true } : this.parties.view(address); }

  /** Where the live ORE round is, and when the next FronkChain block should arrive. */
  progress() {
    if (!this.board) return null;
    const now = this.clock(), { board: b, slotSecs = SLOT } = this, { produceBy } = this.genesis.timing;
    const slot = Number(b.slot) + (now - b.at + LAG) / slotSecs, start = Number(b.startSlot), end = Number(b.endSlot), pause = 60;
    const waiting = b.endSlot > 2n ** 60n, mining = !waiting && slot < end;
    const left = waiting ? 0 : Math.max(0, (mining ? end - slot : end + pause - slot) * slotSecs);
    const ore = {
      round: b.roundId.toString(), phase: waiting ? 'waiting' : mining ? 'mining' : 'drawing', left,
      done: waiting ? 0 : mining ? Math.max(0, Math.min(1, (slot - start) / (end - start))) : 1, total: waiting ? 0 : (end - start) * slotSecs, won: this.won ?? null,
    };
    // The next block shows up some time after its ORE round ends. How long depends on who makes it, on
    // Solana and on this computer's connection, so go by how long the last few took.
    const id = this.world.nextRound, swift = this.world.swift(this.world.height + 1), today = this.ledgerNow || now;
    const took = [...(this.delays ?? [])].sort((x, y) => x - y), usual = took.length ? took[(took.length - 1) >> 1] : swift ? swift.turns[0] + swift.lag * 6 : produceBy + this.settle + 2;
    // Keep the estimate once ORE moves on to its next round, or there'd be nothing to go by until the ending is read.
    if (!waiting && id === b.roundId) this.expected = { id, ended: today + (mining ? (end - slot + pause) * slotSecs : left) };
    const known = (this.endings.get(id) ?? this.rounds.get(id) ?? this.early.get(id))?.time;
    const ended = known ?? (this.expected?.id === id ? this.expected.ended : !waiting && id === b.roundId - 1n ? today - Math.max(0, slot - start) * slotSecs : null);
    const due = ended === null ? null : ended + usual, seconds = due === null ? null : Math.max(0, due - today);
    // The bar runs from when the last block showed up to when the next one should.
    const every = due === null ? 75 : Math.max(seconds, 1, Math.min(produceBy * 2, due - (this.arrived ?? due - 78)));
    return { ore, next: { height: this.world.height + 1, left: seconds, total: every } };
  }

  /** Why one of our own waiting transfers can't go through as things stand. */
  blocker(op, plan) {
    if (LOOSE.includes(op.kind)) return null;
    if (op.nonce > (plan.nonces.get(op.from) ?? 0)) return 'waiting for the one before it';
    if (op.nonce < (plan.nonces.get(op.from) ?? 0)) return 'something else was sent instead';
    try { plan.sketch().apply(op, false); return null; } catch (e) { return e.message; }
  }

  /** What a wallet earned in each stretch of ten blocks, oldest first. */
  earnings(address, blocks) {
    const sums = new Map();
    for (const b of blocks) {
      const to = Math.ceil(b.height / MILESTONE) * MILESTONE;
      sums.set(to, b.paid.reduce((n, p) => (p[0] === address ? n + p[2] : n), sums.get(to) ?? 0n));
    }
    return [...sums].map(([to, n]) => ({ from: to - MILESTONE + 1, to, amount: formatAmount(n) }));
  }

  /** The block a waiting transfer should land in. */
  landing(op) {
    const height = id => Number(BigInt(id) - BigInt(this.genesis.startRound)) + 1;
    const taken = this.inbox.find(m => m.post?.type === 'block' && m.post.ops.some(o => o.sig === op.sig));
    if (taken) return height(taken.post.round);
    if (this.latest === null) return null;
    const end = this.endings.get(this.latest), made = this.inbox.some(m => m.post?.type === 'block' && m.post.round === this.latest.toString());
    const stillOpen = end && !made && this.clock() < end.time + (this.world.swift(height(this.latest))?.turns ?? this.genesis.timing.standIn)[0] * 0.9;
    return Math.max(this.world.height + 1, height(this.latest) + (stillOpen ? 0 : 1));
  }

  /** How far the chain has come in not depending on the founder. */
  network() {
    const { world: chain } = this, lockers = [...chain.locked].filter(([a]) => chain.height + 1 < chain.agreeFrom || chain.active(a));
    const total = lockers.reduce((n, [, w]) => n + w, 0n), biggest = lockers.reduce((n, [, w]) => (w > n ? w : n), 0n);
    return {
      linkFrom: chain.linkFrom, linking: chain.linking(chain.height + 1), from: chain.agreeFrom, agreeing: chain.height + 1 >= chain.agreeFrom, lockers: lockers.length, needed: RETIRE_AT,
      biggest: total ? Number(biggest * 1000n / total) / 10 : 0, retired: chain.retired,
      last: this.known().flatMap(b => b.settled ?? []).at(-1) ?? null,
    };
  }

  behind() { return Number(this.latest - this.world.nextRound) + 1; }

  /**
   * ORE's rounds are this chain's clock. When they stop, for whatever reason, there's nothing wrong here and nothing to do: the
   * ledger stands still, and goes on with the next round by itself. Says since when and why, or null when everything runs.
   */
  hold() {
    const { board: b } = this, now = this.clock(), wait = this.holdAfter ?? 240; if (this.latest === null || !b) return null;
    const last = this.world.last?.time ?? 0, moved = Math.max(this.turned ?? 0, this.movedAt ?? 0, last), since = last || moved, id = this.world.nextRound;
    if (/^ORE was not found/.test(this.problems['watching ORE'] ?? '')) return { why: 'gone', since };
    if (now - last >= wait && /^Round \d+(:| has no ending)/.test(this.problems['reading ORE'] ?? '')) return { why: 'unclear', since };
    if (now - b.at > Math.max(wait / 3, this.poll / 250)) return { why: 'server', since: Math.floor(b.at) };
    if (now - moved < wait || this.behind() > 1 || (this.behind() === 1 && [this.early, this.endings, this.rounds].some(m => m.has(id)))) return null;
    if (now - (this.slotAt ?? now) > wait / 4) return { why: 'solana', since };
    if (b.endSlot > 2n ** 60n) return { why: 'idle', since };
    return b.slot > b.endSlot || this.behind() === 1 ? { why: 'over', since } : null; // a longer round is still a round
  }

  status() {
    const hold = this.hold(); if (hold) return { paused: hold, message: HOLDS[hold.why] };
    // Solana's server says no now and then, and it's asked again a moment later. That's only worth a word here while it keeps the chain
    // from being followed. (Everything that went wrong is in the window the node runs in.)
    const wrong = Object.entries(this.problems).filter(([job]) => !ASIDE.includes(job)).map(x => x[1]), problem = wrong.find(x => !PASSING.test(x)), busy = wrong.length > 0;
    if (problem) return { error: true, message: problem };
    if (this.latest === null) return busy ? { error: true, message: 'Solana isn’t answering yet. Trying again' } : { message: 'Connecting to Solana' };
    // Even a fully caught-up node waits about 2.5 minutes for each block's maker, so the
    // last three rounds are always still settling.
    const behind = this.behind(), missing = this.missing();
    if (behind > 3) {
      const goal = this.world.height + behind - (this.world.swift(this.world.height + 1) ? 0 : 2);
      return { catchingUp: true, message: `Catching up: block ${this.world.height} of ${goal}${missing ? `, ${missing} missed ${missing === 1 ? 'round' : 'rounds'} left to read${this.perRound && missing * this.perRound > 45 ? `, about ${Math.round(missing * this.perRound / 60) || 1} min` : ''}` : ''}${this.photos?.length > 2 && this.photos.filter(x => !x).length > 2 ? '. This connection also misses new rounds as they end, so it can hardly catch up. A slow or shared connection does that. The README says how to use a server of your own' : ''}${busy ? '. Solana’s server is busy, so it takes longer' : ''}` };
    }
    if (this.sealed) return { error: true, message: 'Following along, but needs your password to take part' };
    if (this.sol !== null && this.sol < 0.001) return { error: true, message: this.coming ? 'Following along, test SOL is on its way' : 'Following along, but needs test SOL to post' };
    return { message: 'Up to date', live: true };
  }

  /** `outside` is a connected browser wallet: { name, address }. `selected` is the wallet whose activity to show. */
  view(selected, outside, quieted) {
    const { world: chain } = this, { chain: plan, ready } = this.outlook();
    // What's yours to spend whatever happens, apart from FRONK that others have sent but isn't in a block yet.
    const purse = a => {
      const after = plan.balance(a), incoming = ready.reduce((n, op) => ((op.kind === 'transfer' || op.kind === 'tip') && op.to === a ? n + op.amount : n), 0n);
      const available = after > incoming ? after - incoming : 0n;
      return { available: formatAmount(available), arriving: formatAmount(after - available) };
    };
    const all = outside ? [...this.wallets, { ...outside, outside: true }] : this.wallets;
    const name = a => this.nameOf(a) ?? all.find(w => w.address === a)?.name;
    selected = all.some(w => w.address === selected) ? selected : this.wallets[0].address;
    const row = (op, height, time) => ({ kind: op.kind, ...extras(op), name: op.name, from: op.from, to: this.toWhom(op), fromName: name(op.from), toName: name(this.toWhom(op)), amount: formatAmount(op.amount), height, ...(time && { time }) }), dayOf = t => new Date(t * 1000).toDateString();
    const mine = op => op.from === selected || op.to === selected;
    // Rewards come almost every block, so a run of them between transfers becomes one line.
    const history = [], blocks = this.known();
    for (const b of [...blocks].reverse()) {
      for (const e of [...(b.events ?? [])].reverse()) if (e.address === selected && earns(e)) history.push({ ...incomeRow(e, selected, name), height: b.height, time: b.time });
      for (const e of b.events ?? []) { const got = e.type === 'party shared' && shareIn(e, selected); if (got) history.push({ kind: 'partyshare', from: selected, to: e.address, toName: name(e.address), amount: formatAmount(got.amount), count: got.count, height: b.height, time: b.time }); }
      for (const op of b.ops.filter(mine).reverse()) history.push(row(op, b.height, b.time));
      for (const [address, what, amount] of b.paid) {
        if (address !== selected || !amount) continue;
        let run = history.at(-1);
        if (run?.kind !== 'earned' || dayOf(run.time) !== dayOf(b.time)) history.push(run = { kind: 'earned', time: b.time, total: 0n, block: 0, check: 0, mining: 0, bonus: 0, agree: 0, maker: 0, fees: 0, height: b.height });
        run.total += amount; run[what]++; run.from = b.height;
      }
    }
    for (const h of history) if (h.kind === 'earned') { h.amount = formatAmount(h.total); delete h.total; }
    const activity = [
      // Other people's transfers only count once they can go through, so junk doesn't fill the list.
      ...this.pending.filter(p => p.op.from === selected || (p.op.to === selected && ready.includes(p.op))).map(p => ({ ...row(this.asSown(this.asGame(p.op)), null), landing: this.landing(p.op), ...(p.op.from === selected && !ready.includes(p.op) && { stuck: this.blocker(p.op, plan) }) })).reverse(),
      ...history,
    ].slice(0, 1000);
    const total = [...chain.locked.values()].reduce((a, b) => a + b, 0n);
    const share = this.wallets.reduce((n, w) => n + (chain.locked.get(w.address) ?? 0n), 0n);
    const r = this.lastRound;
    return {
      ...(this.starts && { starts: this.starts }),
      fronkAway: !!chain.trip?.left, goodDay: goodDay(chain) && (({ key, name, good, until }) => ({ key, name, good, until }))(goodDay(chain)), gamesUpdate: this.gamesUpdate(), gameNumbers: GS.box(this), priceNews: GS.coming(this), dayEnds: chain.dayEnds ?? 0, costs: this.suite ? { pixel: Number(P.priceOf(chain, P.PIXEL)), pup: formatAmount(P.priceOf(chain, P.PUP)), ...P.pageShares(chain) } : null, myApps: this.myApps(), gamesPaused: (this.suite && this.appInfo(this.suite).paused) || null, lean: this.lean, oreNames: this.oreNames?.stamp ?? 0, faces: this.shownFaces(), facesOn: this.parties.on || this.parties.faces, partiesOn: this.parties.on || undefined, icons: this.icons(), worn: Object.fromEntries([...chain.worn.keys()].map(a => [a, hatOf(chain, a)])), farmFrom: chain.refighting(chain.height + 1) ? null : chain.refightFrom, iconFrom: chain.refishing(chain.height + 1) ? null : chain.refishFrom, socks: Object.fromEntries(chain.socks), hats: Object.fromEntries(chain.hats), playFrom: chain.playing(chain.height + 1) ? null : chain.playFrom, fightFrom: chain.fighting(chain.height + 1) ? null : chain.fightFrom, fishFrom: chain.fishing(chain.height + 1) ? null : chain.fishFrom, update: this.update(), notice: this.mine(this.genesis.founder) ? { version: this.notice?.version ?? null, before: this.notice?.before ?? null } : null, backup: { at: this.saved.at ?? null, missing: this.wallets.filter(w => !this.saved.wallets.includes(w.address)).map(w => w.name) }, attention: this.attention(outside?.address, quieted, selected), history: this.history(), results: this.results(outside?.address, quieted, selected), todo: this.todo(outside?.address, quieted, selected), reactions: this.reactions ?? [], contacts: this.contacts, economy: this.economy(), version: VERSION, status: this.status(), fast: !!chain.swift(chain.height + 1), fee: formatAmount(chain.fee), progress: this.progress(), network: this.network(), demo: this.genesis.oreNetwork === 'demo', postNetwork: this.genesis.postNetwork,
      filling: this.joined && this.fill && !this.fill.finished ? this.filling : null, mismatch: this.mismatch,
      joined: this.joined && { height: this.joined.height, by: this.joined.by, agreed: this.joined.why === 'lockers' },
      bare: chain.bare || this.core || undefined, core: this.core || undefined, nogrant: this.genesis.grant === '0' || undefined, height: chain.height, fingerprint: chain.height ? chain.fingerprint.slice(0, 8) : null, supply: formatAmount(chain.supply), maxSupply: formatAmount(MAX_SUPPLY), namePrice: formatAmount(this.outlook().chain.namePrice),
      unlockRounds: chain.unlockRounds, password: { on: this.sealed || !!this.vault, needed: this.sealed },
      invites: this.invites.view(), download: DOWNLOAD,
      postage: { address: this.postage.address, network: this.genesis.postNetwork, ...this.fuel(), sol: this.sol, auto: !!this.faucet, coming: this.coming, note: this.drip.note ?? null, next: this.drip.next ?? null },
      pool: { lockers: chain.locked.size, total: formatAmount(total), share: total ? Number(share * 1000n / total) / 10 : 0 },
      earned: {
        blocks: blocks.filter(b => this.mine(b.producer)).length,
        history: this.earnings(selected, blocks),
        total: formatAmount(blocks.flatMap(b => b.paid).filter(p => p[0] === selected).reduce((n, p) => n + p[2], 0n)),
        agrees: blocks.flatMap(b => b.paid).filter(p => p[1] === 'agree' && this.mine(p[0])).length,
        checks: blocks.flatMap(b => b.checked).filter(c => c.ok && this.mine(c.checker)).length, recent: blocks.length,
      },
      wallets: all.map(w => ({
        name: name(w.address), publicName: this.world.publicName(w.address) ?? '', claiming: ready.filter(op => op.kind === 'name' && op.from === w.address).at(-1)?.name ?? null, address: w.address, outside: !!w.outside, iconComing: ready.some(op => op.kind === 'icon' && op.from === w.address), face: this.world.faces?.get(w.address) ?? null, faceGone: this.world.faces?.has(w.address) && this.faces.has(this.world.faces.get(w.address), this.walletsOf(w.address)) === false || undefined, faceComing: ready.some(op => op.kind === 'face' && op.from === w.address), linking: ready.filter(op => (op.kind === 'link' || op.kind === 'unlink') && op.from === w.address).map(op => (op.kind === 'link' ? { node: { address: op.to, name: name(op.to) } } : { off: true })).at(-1) ?? null, icon: iconOf(plan, w.address, this.hasOre(w.address)), icons: [...(this.hasOre(w.address) ? [ORE_ICON] : []), ...iconsOf(plan, w.address)], hats: farmCard(chain, w.address)?.hats ?? [], hatComing: ready.filter(op => op.kind === 'wear' && op.from === w.address).at(-1)?.hat ?? null, link: this.linkOf(w.address), benched: chain.benched(w.address), presence: chain.locked.has(w.address) ? this.presence(w.address) : null, paused: this.paused[w.address] ? { ...this.paused[w.address], until: (this.paused[w.address].since ?? this.top()) + QUIET + 5 } : null, autolock: w.outside ? null : { on: !!this.auto[w.address]?.on, at: formatAmount(BigInt(this.auto[w.address]?.at ?? UNIT)), earned: formatAmount(BigInt(this.auto[w.address]?.earned ?? 0)), sent: !!this.auto[w.address]?.sent }, waiting: formatAmount(chain.waitingSum(w.address)), expires: chain.waitingFor(w.address).length ? chain.expiry(chain.waitingFor(w.address)[0][0]) - chain.height : null, balance: formatAmount(chain.balance(w.address)), ...purse(w.address), after: formatAmount(plan.balance(w.address)),
        lockPending: plan.locked.get(w.address) !== chain.locked.get(w.address),
        locked: formatAmount(plan.locked.get(w.address) ?? 0n),
        unlocking: formatAmount(plan.unlocking.filter(u => u[0] === w.address).reduce((n, u) => n + u[1], 0n)),
      })),
      activity,
      round: r ? { id: r.id, sol: r.sol, winningSquare: r.winningSquare, miners: r.miners.length, elected: electMiner(r), runner: chain.blocks.at(-1)?.runner ?? null } : null,
      blocks: blocks.slice(-8).reverse().map(b => ({
        height: b.height, round: b.round, ops: b.ops.length, fingerprint: b.fingerprint.slice(0, 8), producer: b.producer, producerName: name(b.producer),
      })),
    };
  }

  /** Lets a browser in that knows the code. A handful of wrong tries a minute, and there are a million billion codes. */
  enter({ code, proof, again }) {
    const now = Date.now(); if (again === true) return { nonce: this.welcome?.nonce ?? null };
    if (proof !== undefined) {
      const w = this.welcome; if (!w || now > w.until || typeof proof !== 'string') throw new Error('Enter the code'); if (!same(proof, crypto.createHmac('sha256', Buffer.from(w.secret, 'hex')).update(w.nonce).digest('hex'))) { if (!--w.tries) this.welcome = null; throw new Error('Enter the code'); }
      this.welcome = null; return { key: this.key };
    }
    this.guesses = this.guesses.filter(t => now - t < 60_000);
    const typed = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    // The browser that FronkChain opened itself always gets in, however often something else guessed. (There are 32 to the 20th of these.)
    const ticket = this.ticket && Date.now() < this.ticket.until && same(typed, this.ticket.code);
    if (ticket) this.ticket = null; else if (this.guesses.length >= 8) throw new Error('Too many wrong codes. Wait a minute');
    if (!ticket && !same(typed, this.code)) { this.guesses.push(now); throw new Error('That isn’t the code. It’s in the window FronkChain runs in, and changes each time it starts'); }
    return { key: this.key };
  }
  /** What the page is told about a problem. Our own errors are written for people; anything else says too much about the inside. */
  explain(e) {
    if (e?.constructor === Error && !e.code) return e.message;
    this.log(`Problem (the page): ${e?.message ?? e}`);
    return e?.code && e.syscall ? `This device had trouble with its files (${e.code})` : 'That request makes no sense';
  }
  /** Checks a password, a few wrong ones a minute. Each check is slow on purpose, and would hold up the node. */
  guess(check) {
    const now = Date.now();
    this.tries = (this.tries ?? []).filter(t => now - t < 60_000);
    if (this.tries.length >= 10) throw new Error('Too many wrong passwords. Wait a minute');
    let right = false;
    try { return right = check(); } finally { if (!right) this.tries.push(now); }
  }
  linkWith(code) { return `http://localhost:${this.server.address().port}/${this.genesis.oreNetwork === 'demo' ? '' : `#code=${code}`}`; }
  get link() { return this.linkWith(this.code); }
  serve(port) {
    const page = fs.readFileSync(path.join(HERE, 'wallet.html'));
    // The browser only runs these very scripts. One that somebody managed to slip into the page wouldn't start.
    const scripts = [...page.toString().matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
    // What a browser needs to give FronkChain a window and an icon of its own. Nothing in here is private.
    const files = new Map(['icon-64', 'icon-180', 'icon-192', 'icon-512', 'icon-mask'].map(n => [`/${n}.png`, ['image/png', fs.readFileSync(path.join(HERE, 'icons', `${n}.png`))]]));
    for (const n of ['ore-black', 'ore-white']) files.set(`/${n}.svg`, ['image/svg+xml', fs.readFileSync(path.join(HERE, 'icons', `${n}.svg`))]);
    for (const [name, ground] of [['app', '#0e0e0e'], ['light', '#ffffff']]) files.set(`/${name}.webmanifest`, ['application/manifest+json', JSON.stringify({ id: '/', name: 'FronkChain', short_name: 'FronkChain', description: 'Your FronkChain node and wallet on this device', start_url: '/', scope: '/', display: 'standalone', background_color: ground, theme_color: ground,
      icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-mask.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] })]);
    files.set('/away.js', ['text/javascript', away(this.starts)]); // what the browser shows while the node is off
    let server;
    const answer = async (req, res) => {
      const reply = (code, body, type = 'application/json') => {
        const text = type === 'application/json' ? json(body) : body;
        res.writeHead(code, {
          'content-type': type.startsWith('image/') ? type : `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin-allow-popups', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), display-capture=()',
          'content-security-policy': `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; connect-src 'self'${/Android/.test(req.headers['user-agent'] ?? '') ? ' ws://localhost:*' : ''}; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
        });
        res.end(text);
      };
      try {
        // This server can spend from your wallets, so ignore other websites.
        const own = [`localhost:${server.address().port}`, `127.0.0.1:${server.address().port}`];
        const { host, origin, 'sec-fetch-site': site } = req.headers;
        if (!own.includes(host) || (origin && !own.some(h => origin === `http://${h}`))) return reply(403, { error: 'Forbidden' });
        const { pathname, searchParams } = new URL(req.url, 'http://localhost');
        // Browsers say where a request comes from. Only this page has any business here; a link to the page itself is fine.
        if (pathname !== '/' && site && site !== 'same-origin' && site !== 'none') return reply(403, { error: 'Forbidden' });
        if (req.method === 'GET' && files.has(pathname)) return reply(200, files.get(pathname)[1], files.get(pathname)[0]);
        // (The demo has nothing worth taking.)
        if (pathname !== '/' && pathname !== '/api/enter' && this.genesis.oreNetwork !== 'demo' && !same(req.headers['x-fronk-key'], this.key)) return reply(401, { error: 'This browser hasn’t been let in yet' });
        if (req.method === 'GET') {
          const quieted = (searchParams.get('muted') ?? '').split(',').filter(x => isAddress(x) || /^catch\d?$/.test(x)).slice(0, 101); // people this browser muted, and whether single catches are
          if (pathname === '/') return reply(200, page, 'text/html');
          if (pathname === '/api/state') {
            this.watched = this.clock();
            const outside = searchParams.get('outside');
            if (isAddress(outside)) this.callers.set(outside, Date.now());
            this.oreAt = isAddress(searchParams.get('ore')) ? searchParams.get('ore') : null; // whoever they are on the Mining page
            return reply(200, this.glance(() => this.view(searchParams.get('wallet'),
              isAddress(outside) && !this.mine(outside) ? { address: outside, name: (searchParams.get('name') || 'Browser wallet').slice(0, 24) } : undefined, quieted)));
          }
          if (pathname === '/api/link') return reply(200, { link: this.link, code: this.code });
          if (pathname === '/api/resolve') return reply(200, this.resolve(searchParams.get('name')));
          if (pathname === '/api/search') return reply(200, this.search(searchParams.get('q'), searchParams.get('tag') === '1'));
          if (pathname === '/api/leaderboard') return reply(200, this.leaderboard());
          if (pathname === '/api/apps') return reply(200, { open: this.world.apping(this.world.height + 1), apps: this.appList() });
          if (pathname === '/api/appview') return reply(200, this.appView(Number(searchParams.get('app')), searchParams.get('data') ?? '', searchParams.get('from')));
          if (pathname === '/api/mining') return reply(200, await this.miningView(searchParams.get('address') ?? ''));
          if (pathname === '/api/parties') return reply(200, await this.partiesView(searchParams.get('address') ?? ''));
          if (pathname === '/api/orechat') return reply(200, this.genesis.oreNetwork === 'demo' ? { off: true } : await this.oreChat.view(searchParams.get('address') ?? '', searchParams.get('seen')));
          if (['/api/orepic', '/api/partypic', '/api/hatpic', '/api/face', '/api/orestick'].includes(pathname)) { const p = await this.pictureFor(pathname, searchParams.get('of') ?? ''); return p ? reply(200, p.b, p.type) : reply(404, { error: 'No picture' }); }
          if (pathname === '/api/myhats') return reply(200, await this.hatsFor(searchParams.get('wallet') ?? ''));
          if (pathname === '/api/party') return reply(200, { party: await this.parties.detail(searchParams.get('id') ?? '') });
          if (pathname === '/api/servers') return reply(200, this.servers());
          if (pathname === '/api/orenames') return reply(200, this.oreNames?.list() ?? { on: false, stamp: 0, names: {}, never: true });
          if (pathname === '/api/fronk') return reply(200, this.glance(() => this.fronk(searchParams.get('wallet'))));
          if (pathname === '/api/ranch') return reply(200, { ...this.glance(() => ranchView(this, searchParams.get('wallet'))), cup: cupCard(this, searchParams.get('wallet')) });
          if (pathname === '/api/fronkling') return reply(200, fronklingView(this, searchParams.get('id'), searchParams.get('wallet')));
          if (pathname === '/api/cuptv') return reply(200, cupView(this, searchParams.get('wallet')));
          if (pathname === '/api/race') return reply(200, raceView(this, searchParams.get('no'), searchParams.get('little') === '1'));
          if (pathname === '/api/bouts') return reply(200, boutView(this, searchParams.get('no')));
          if (pathname === '/api/farm') return reply(200, this.glance(() => farmView(this, searchParams.get('wallet'))));
          if (pathname === '/api/market') return reply(200, this.glance(() => marketView(this, searchParams.get('wallet'))));
          if (pathname === '/api/battle') return reply(200, { ...this.battle(searchParams.get('wallet')), cup: cupCard(this, searchParams.get('wallet')) });
          if (pathname === '/api/fishing') return reply(200, this.glance(() => this.fishing(searchParams.get('wallet'))));
          if (pathname === '/api/news') return reply(200, this.newspaper(Number(searchParams.get('edition')) || null));
          if (pathname === '/api/notices') return reply(200, this.notices(isAddress(searchParams.get('outside')) ? searchParams.get('outside') : null, quieted, isAddress(searchParams.get('wallet')) ? searchParams.get('wallet') : undefined));
          if (pathname === '/api/monsters') return reply(200, this.monsterIndex());
          if (pathname === '/api/forum') return reply(200, this.forum(Number(searchParams.get('topic')) || null, searchParams.get('wallet')));
          if (pathname === '/api/wall') return reply(200, this.pixels());
          if (pathname === '/api/blocks') return reply(200, searchParams.has('closes') ? await this.dayCloses(Number(searchParams.get('before')) || undefined) : searchParams.has('before') ? await this.olderBlocks(Number(searchParams.get('before')) || 0) : this.blockList());
          if (pathname === '/api/casts') return reply(200, await this.castsBefore(searchParams.get('address') ?? '', Number(searchParams.get('before')) || undefined));
          if (pathname === '/api/past') return reply(200, await this.pastOf(searchParams.get('address') ?? '', Number(searchParams.get('before')) || undefined));
          if (pathname === '/api/block') return reply(200, await this.blockDetail(Number(searchParams.get('height'))));
          if (pathname === '/api/address') { const x = this.addressDetail(searchParams.get('address') ?? ''); if (!this.mine(x.address)) this.oreNames?.want([x.address], true); return reply(200, x); }
          return reply(404, { error: 'Not found' });
        }
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(415, { error: 'Unsupported request' });
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > (pathname === '/api/restore' || pathname === '/api/publish' || pathname === '/api/gamesfile' ? 400_000 : 10000)) { res.setHeader('connection', 'close'); return reply(413, { error: 'Too large' }); } }
        let input; try { input = JSON.parse(body); } catch { /* not even JSON */ }
        if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(400, { error: 'That request makes no sense' });
        if (pathname === '/api/enter') return reply(200, this.enter(input));
        if (pathname === '/api/act') await this.act(input);
        else if (pathname === '/api/opensuite') { if (this.core) throw new Error('This is the Core client, which leaves Fronkonomy out. Use the Suite'); if (!this.chain.bare || this.suite) throw new Error('Fronkonomy is on this chain already'); this.openSuite(this.genesis.founder, fs.readFileSync(new URL('../fronkonomy/fronkonomy.wasm', import.meta.url))).catch(e => this.log(`Fronkonomy didn’t open: ${e.message}`)); return reply(200, { ok: true }); }
        else if (pathname === '/api/sendgames') {
          if (!this.mine(this.genesis.founder)?.seed) throw new Error('Enter your password first');
          if (!this.gamesUpdate()?.price) throw new Error('There’s no update for the games to publish'); this.sendGames().catch(e => { this.log(`The games update stopped: ${e.message}`); });
        }
        else if (pathname === '/api/gamesfile') { if (input.forget) { this.gamesFile = null; this.gamesPrice = null; if (!this.sendingGames?.on) this.sendingGames = null; } else GS.takeFile(this, Buffer.from(String(input.file ?? ''), 'base64')); return reply(200, this.gamesUpdate() ?? {}); }
        else if (pathname === '/api/prices') await GS.change(this, input.changes);
        else if (pathname === '/api/publish') return reply(200, await this.publish(input.from, Buffer.from(String(input.wasm), 'base64'), { app: Number(input.app ?? 0), open: input.open === true, only: input.only === true }));
        else if (pathname === '/api/asked') return reply(200, this.weighAsk(input));
        else if (pathname === '/api/prepare') return reply(200, this.prepareOutside(input));
        else if (pathname === '/api/submit') await this.submitOutside(input);
        else if (pathname === '/api/seen') this.look(input.what, input.wallet, input.topic);
        else if (pathname === '/api/pin') await this.pinTopic(input);
        else if (pathname === '/api/orenames') { if (!this.oreNames) throw new Error('This node doesn’t use ORE names'); return reply(200, this.oreNames.turn(input.on === true)); }
        else if (pathname === '/api/orechat') return reply(200, this.oreChat.turn(input.on === true));
        else if (pathname === '/api/orechat/signin') return reply(200, await this.oreChat.signIn(input));
        else if (pathname === '/api/orechat/words') return reply(200, this.oreChat.words(input));
        else if (pathname === '/api/orechat/send') return reply(200, await this.oreChat.send(input));
        else if (pathname === '/api/orechat/react') return reply(200, await this.oreChat.react(input));
        else if (pathname === '/api/orechat/typing') return reply(200, await this.oreChat.type(input));
        else if (pathname === '/api/orechat/older') return reply(200, await this.oreChat.older());
        else if (pathname === '/api/faces') return reply(200, this.parties.turnFaces(input.on === true));
        else if (pathname === '/api/parties') return reply(200, this.parties.turn(input.on === true));
        else if (pathname === '/api/servers') return reply(200, await this.setServer(input));
        else if (pathname === '/api/history') return reply(200, await this.setPast(input));
        else if (pathname === '/api/contacts') this.saveContact(input);
        else if (pathname === '/api/invite') return reply(200, await this.invites.make(input));
        else if (pathname === '/api/invite/code') return reply(200, this.invites.code(input.address));
        else if (pathname === '/api/invite/back') await this.invites.takeBack(input);
        else if (pathname === '/api/invite/use') return reply(200, await this.invites.accept(input));
        else if (pathname === '/api/invite/forget') this.invites.forget(input);
        else if (pathname === '/api/stopcast') await this.stopCasting(input);
        else if (pathname === '/api/upgrade') { const u = this.update(); if (!u?.one || this.upgrading?.step) await this.upgrade(); else { const secret = this.comeBack(); this.upgrade(); return reply(200, { ok: true, secret }); } }
        else if (pathname === '/api/autolock') this.setAutolock(input);
        else if (pathname === '/api/backup') return reply(200, this.backup(input));
        else if (pathname === '/api/restore') return reply(200, this.restore(input));
        else if (pathname === '/api/use') this.useHere(input);
        else if (pathname === '/api/release') return reply(200, await this.lookAtRelease(input));
        else if (pathname === '/api/announce') await this.announce(input);
        else if (pathname === '/api/wallets') this.addWallet(input);
        else if (pathname === '/api/open') this.openWallets(input.password);
        else if (pathname === '/api/password') this.setPassword(input);
        else return reply(404, { error: 'Not found' });
        reply(200, { ok: true });
      } catch (e) { if (res.headersSent) res.destroy(); else reply(400, { error: this.explain(e) }); }
    };
    server = this.server = http.createServer(answer);
    const listen = (s, at, host) => new Promise((ok, fail) => s.once('error', fail).listen(at, host, () => ok(s)));
    return listen(server, port, '127.0.0.1').then(async () => {
      // "localhost" is also ::1, and some browsers try that first. Hold it too, or another program could pose as this page.
      const twin = http.createServer(answer), { port: at } = server.address();
      try { await listen(twin, at, '::1'); server.once('close', () => twin.close()); } catch (e) {
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') { server.close(); throw Object.assign(new Error(`Another program is using port ${at}, and could pose as FronkChain's page. Close it, or start FronkChain with --port and another number`), { code: 'TAKEN' }); }
      } // otherwise this computer has no ::1
      return server;
    });
  }
}
