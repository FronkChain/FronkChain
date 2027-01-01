// FronkChain's rules. No network, no clock: the same inputs give every node the same balances.
//
// Inputs are (1) ORE rounds, one after another, and (2) messages posted to FronkChain's
// inbox on Solana, each stamped with the time Solana recorded it.
import { b58decode, b58encode, isAddress, isWeak, sha256, sign, verify, verifyBytes } from './crypto.js';
import { cleanName, decent, HOLD_BLOCKS, nameKey, RESERVED } from './names.js';
import { mined, PARTIES, sharesAt, takeLists } from './shares.js';
import { trimLogs, act as appAct, APP_KINDS, BLOCK_STEPS, DATA, laneOf, PLAY_LIFE, reprice, renew, STEPS_PRICE, tidyParts, wakeApps } from './apps.js';
import { fight, FIRST_ONES, MONSTERS, movePrice, NEW, newBattle, sideOf } from './battle.js';
import * as firstBattle from './battle1.js';
import { addDeed, firstPup, FIRST_ICONS, FULL, ICONS, live, LOOSE, play, PLAY_KINDS, startDeeds, tidyForum, waters } from './play.js';
import { CROPS, cropName, dawn, drops, dusk, FARM_KINDS, FREE_KINDS, GOLD, heldHere, NOTHING, openFarm, pantryFish, plotsIn, stockFish } from './farm.js';
import { baitName, BOARD, CAST_LIFE, FISH_KINDS, keepBought, restock, SPECIES, SPOTS, tackleName } from './fishing.js';
import { oldPrice } from './fishing1.js';
import { moveIn } from './movein.js';

export const UNIT = 1_000_000n;               // 1 FRONK = 1,000,000 fronkles
export const MAX_SUPPLY = 30_000_000n * UNIT; // ten times ORE's
export const FOUNDER_GRANT = 1_000n * UNIT;
export const MIN_LOCK = 10n * UNIT;
export const UNLOCK_ROUNDS = 1100;            // wait before unlocked FRONK can be spent: about a day (100 before LINK_FROM)
const ORE_PER_FRONKLE = 10_000n;              // ORE has 11 decimals, FRONK has 6, and we pay 10 to 1
const LOOKBACK = 5;                           // draws use the locked amounts from 5 rounds earlier
const STAND_INS = 3;
export const MAX_PARTS = 10;                  // Solana posts per block

// From this block, lockers agree on checkpoints together instead of single checkers being
// paid, and the founder's special role can expire. (New chains start this way.)
export const AGREE_FROM = 210;
export const MILESTONE = 10;    // blocks between agreements
const MISSES = 3;               // agreements in a row a locker can miss before they stop counting
export const RETIRE_AT = 10;    // lockers who must sign one agreement, none over a third, to retire the founder
// From this block, miners can link a node that makes their blocks and earns them a bonus, and
// signing two different answers for the same checkpoint costs FRONK. (New chains start this way.)
export const LINK_FROM = 500;
// From this block: Fronk the pet, the forum, the pixel wall, and no bad words in new names.
export const PLAY_FROM = 1500;
export const FIRST_SOCKS = '67dbgu3K7wViBsFGnDMoaVKv3baS7EANjFZZFhdSRoC9'; // alpaca socks no. 1, a gift from the founder
// From this block: backups wait longer, nobody waits for a node that has gone quiet, mined FRONK that
// nobody claims expires, and Red and Blue fight. (New chains start this way.)
export const FIGHT_FROM = 2000;
// From this block: Gone Fronkin'. (New chains start this way.)
export const FISH_FROM = 2000;
// From this block: the second fishing game, for everybody from scratch. (New chains start this way.)
export const REFISH_FROM = 2700;
// From this block: the battle on ORE's board, with new moves. (New chains start this way.)
export const REFIGHT_FROM = 3800;
// From this block: offers, shiny fish, bigger tanks, moves until shortly before ORE closes, and checkpoints that only say what changed. (New chains start this way.)
export const LEAN_FROM = 4900;
// From this block: apps. The games move out of the chain and become the first one (see movein.js).
export const APPS_FROM = 5200;
// From this block: the fingerprints of long lists are taken shelf by shelf, so that a copy of the whole ledger can be passed on and checked
// in parts (see copies.js), and full copies no longer hold up the small updates. (New chains start this way.)
export const STACK_FROM = 7400;
/** From this block, posts may be as large as Solana allows since it raised that to 4,096 bytes: blocks that hold more, apps in larger pieces, and checkpoints in fewer. */
export const BIG_FROM = 11_461;
/** Since LEAN_FROM moves and casts close this many seconds before ORE does. FRONK's posts and ORE's rounds may go by two networks' clocks, and those can differ a little. */
export const MOVE_SAFE = 8;
/** These kinds of action came with LEAN_FROM. */
export const LEAN_KINDS = ['offer', 'unoffer', 'accept', 'release'];
export const KEEP_WAITING = 100_000; // rounds that unclaimed FRONK lasts, at the least: about 91 days
const FORGED = new WeakSet();        // battle moves and casts with a bad signature, so that nobody checks them again every block
export const MOVE_TIME = 40;                // battle moves and casts posted this many seconds into a round are decided by that round
export const MOVE_GAP = 15;                 // and never ones from the last seconds before it ended
const BUCKET = 10_000;               // it is counted together per this many rounds
export const PENALTY = 10n;     // percent of a cheat's locked and unlocking FRONK that is destroyed
const FRESH = 3 * MILESTONE + 5; // a node counts as working if it signed a checkpoint at most this many blocks ago
const PASSES = 10;              // times a block's transfers are gone through, from PLAY_FROM
const EMERGENCY = 30;           // rounds without a block before anyone may make one

/** Seconds after an ORE round ends. */
export const TIMING = { standIn: [60, 80, 100], produceBy: 150, checkBy: 330 };
/**
 * From agreeFrom onwards a round settles as soon as a block for it is final. Each backup may
 * post a little later than the one before, and the first complete block wins.
 */
export const SWIFT = { turns: [8, 13, 18], giveUp: 45, agree: 180, make: 270, lag: 2 };
export const FEE = 10_000n;          // 0.01 FRONK each, half to the block maker and half burned
export const FIRST_NAME_PRICE = UNIT, NAME_PRICE = 5n * UNIT; // claiming a public name destroys this: 1 FRONK until REFIGHT_FROM, and 5 since
export const MAIL_LIFE = 1800;      // seconds a posted transfer can be pointed to by a block
export const SWIFT_PARTS = 14;      // Solana posts per block, for about 1,000 transfers

export function parseAmount(text) {
  const plain = String(text).trim().replace(/^(\d{1,3})((?:,\d{3})+)(?=\.|$)/, s => s.replaceAll(',', ''));
  if (/^\d*\.\d{7,}$/.test(plain)) throw new Error('FRONK has up to 6 decimal places');
  const m = /^(\d{0,12})(?:\.(\d{1,6}))?$/.exec(plain);
  if (!m || !plain) throw new Error('Enter an amount like 50, 12.5 or 0.000001');
  const units = BigInt(m[1] || 0) * UNIT + BigInt((m[2] ?? '').padEnd(6, '0'));
  if (units === 0n) throw new Error('Amount must be more than zero');
  return units;
}
export const formatAmount = units => {
  const n = BigInt(units);
  const frac = (n % UNIT).toString().padStart(6, '0').replace(/0+$/, '');
  return (n / UNIT).toString().replace(/\B(?=(\d{3})+$)/g, ',') + (frac && '.' + frac);
};
const canonical = v => Array.isArray(v) ? `[${v.map(canonical).join()}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join()}}`
    : JSON.stringify(v);

// ---------------------------------------------------------------- genesis
/** A chain with nothing built in but its own rules. Everything else is an app, and nobody starts with any FRONK. */
export const newGenesis = x => ({ ...makeGenesis(x), games: false, appsFrom: 1, grant: '0' });
export const makeGenesis = ({ founder, startRound, oreNetwork, postNetwork, timing = TIMING }) =>
  ({ chain: 'FronkChain', version: 2, founder, startRound: String(startRound), oreNetwork, postNetwork, timing, agreeFrom: 1, linkFrom: 1, playFrom: 1, fightFrom: 1, fishFrom: 1, refishFrom: 1, refightFrom: 1, leanFrom: 1, stackFrom: 1, bigFrom: 1 });
export const chainId = genesis => b58encode(sha256(canonical(genesis)));
/** An address nobody holds the key to. Posts mention it so nodes can find them. */
export const inboxAddress = id => b58encode(sha256(`fronkchain-inbox:${id}`));

// ---------------------------------------------------------------- what people sign
/** Plain text on purpose, so a Solana wallet can show it when asked to sign. */
const moveName = ({ monster, move }, renamed) => { const m = MONSTERS[monster].moves[move]; return renamed ? m.name : m.was ?? m.name; };
const potText = op => (oldPrice(op) ? 'half of it for the daily pot' : 'part of it for the pots that anglers win');
/** `renamed`: with the names that moves have since LEAN_FROM. */
export function opText(op, id, fee = 0n, renamed = false) {
  if (op.kind === 'name') {
    return `${op.name ? `Claim the name ${op.name}` : 'Give up my public name'}\n\n${op.name ? `Price: ${formatAmount(op.amount)} FRONK, destroyed\n` : ''}Fee: ${formatAmount(FEE)} FRONK\nFrom: ${op.from}\n\nThis moves no SOL.\nFronkChain ${id}, number ${op.nonce}`;
  }
  if (op.kind === 'link') {
    return `Link my mining wallet to a node\n\nNode wallet: ${op.to}\nFee: ${formatAmount(FEE)} FRONK\nFrom: ${op.from}\n\nThat node makes FronkChain blocks for me and keeps what they pay. It can't move my SOL, ORE or FRONK. I can change this at any time.\n\nThis moves no SOL.\nFronkChain ${id}, number ${op.nonce}`;
  }
  if (op.kind === 'unlink') return `Remove my link\n\nFee: ${formatAmount(FEE)} FRONK\nFrom: ${op.from}\n\nThis moves no SOL.\nFronkChain ${id}, number ${op.nonce}`;
  const end = `From: ${op.from}\n\nThis moves no SOL.\nFronkChain ${id}, number ${op.nonce}`, usual = `Fee: ${formatAmount(FEE)} FRONK\n`;
  if (op.kind === 'feed') return `Feed Fronk, pup number ${op.pet}\n\nPrice: ${formatAmount(op.amount)} FRONK, destroyed\n${usual}${end}`;
  if (op.kind === 'christen') return `Name Fronk, pup number ${op.pet}\n\nNew name: ${op.name}\nPrice: ${formatAmount(op.amount)} FRONK, destroyed\n${usual}${end}`;
  if (op.kind === 'post') return `${op.parent ? `Reply to topic ${op.parent}` : 'Start a topic'} on the FronkChain forum\n\n${op.text}\n\nThis is public and can't be deleted.\nPrice: ${formatAmount(op.amount)} FRONK\n${end}`;
  if (op.kind === 'tip') return `Tip the author of post ${op.post}\n\nAmount: ${formatAmount(op.amount)} FRONK\n${usual}To: ${op.to}\n${end}`;
  if (op.kind === 'flag') return `${op.on ? 'Flag' : 'Take my flag off'} post ${op.post}\n\n${usual}${end}`;
  if (op.kind === 'paint') return `Paint ${op.pixels.length} square${op.pixels.length === 1 ? '' : 's'} of the pixel wall\n\nPrice: at most ${formatAmount(op.amount)} FRONK\nDrawing: ${sha256(pixelBytes(op.pixels)).toString('hex')}\n${end}`;
  if (op.kind === 'move') return `Battle move for turn ${op.turn}\n\n${MONSTERS[op.monster].name} uses ${moveName(op, renamed)}\nPrice: ${formatAmount(op.amount)} FRONK, destroyed even if another move is picked\n${usual}${end}`;
  if (op.kind === 'cast') return `Cast my line in ${SPOTS[op.spot].name}\n\n${op.wide ? 'Squares around' : 'Square'} ${op.tile + 1} on the ORE board${op.bait ? `, with ${tackleName(op.bait)}` : ''}\nFor block ${op.block} or the ${CAST_LIFE} after it\nPrice: ${formatAmount(op.amount)} FRONK, ${potText(op)}\n${usual}${end}`;
  if (op.kind === 'rod') return `Buy a better fishing rod\n\nLevel: ${op.level}\nPrice: ${formatAmount(op.amount)} FRONK, ${potText(op)}\n${usual}${end}`;
  if (op.kind === 'bait') return `Buy ${op.count} ${baitName(op.bait)}${op.count === 1 ? '' : 's'}\n\nPrice: ${formatAmount(op.amount)} FRONK, ${potText(op)}\n${usual}${end}`;
  if (op.kind === 'icon') return `Show ${ICONS[op.icon]} next to my name\n\n${usual}${end}`;
  if (op.kind === 'givefish') return `Give away trophy fish number ${op.fish}\n\nTo: ${op.to}\n${usual}${end}`;
  if (op.kind === 'farm') { const plots = plotsIn(op.mask); return `Work on my farm\n\nBring in everything that's ripe${op.crop === NOTHING ? '' : `, then plant ${plots.length} ${cropName(op.crop).toLowerCase()}${plots.length === 1 ? '' : 's'}\nPlots: ${op.mask}\nPrice: ${formatAmount(op.amount)} FRONK, part of it for the pots that farmers win`}\n${usual}${end}`; }
  if (op.kind === 'compost') return `Compost ${op.fish ? `trophy fish number ${op.fish}` : `a ${cropName(GOLD + op.crop).toLowerCase()}`} on field ${op.field + 1}\n\n${usual}${end}`;
  if (op.kind === 'rent') return `Rent field ${op.field + 1} for a week\n\nPrice: ${formatAmount(op.amount)} FRONK, destroyed\n${usual}${end}`;
  if (op.kind === 'cook') return `Cook for Fronk, pup number ${op.pet}\n\nCrops: ${[op.first, op.second, op.third].map(cropName).join(', ')}\nFish: ${op.trophy ? `trophy number ${op.trophy}` : op.fish === NOTHING ? 'none' : SPECIES[op.fish].name}\n${usual}${end}`;
  if (op.kind === 'sell') return `Put ${op.what === 0 ? `trophy fish number ${op.item}` : op.what === 1 ? `a ${cropName(GOLD + op.item).toLowerCase()}` : `hat number ${op.item}`} on the market\n\nPrice: ${formatAmount(BigInt(op.price))} FRONK, and 5% of that is destroyed when it's sold\n${usual}${end}`;
  if (op.kind === 'unsell') return `Take number ${op.listing} back from the market\n\n${usual}${end}`;
  if (op.kind === 'buy') return `Buy number ${op.listing} on the market\n\nPrice: ${formatAmount(op.amount)} FRONK, with 5% on top that's destroyed\n${usual}${end}`;
  if (op.kind === 'bid') return `Bid on hat number ${op.auction}\n\nBid: ${formatAmount(op.amount)} FRONK. It's destroyed if I win, and comes back if somebody bids more\n${usual}${end}`;
  if (op.kind === 'wear') return `${op.hat ? `Wear hat number ${op.hat}` : 'Take my hat off'}\n\n${usual}${end}`;
  if (op.kind === 'offer') return `Make an offer for number ${op.listing} on the market\n\nOffer: ${formatAmount(op.amount)} FRONK, with 5% of the price in it that's destroyed\nIt's set aside until the seller accepts, and comes back if I take it back, somebody else gets it, or after three days\n${usual}${end}`;
  if (op.kind === 'unoffer') return `Take back my offer for number ${op.listing} on the market\n\n${usual}${end}`;
  if (op.kind === 'accept') return `Accept an offer for number ${op.listing} on the market\n\nPrice: ${formatAmount(BigInt(op.price))} FRONK, and 5% of that is destroyed\nBuyer: ${op.to}\n${usual}${end}`;
  if (op.kind === 'release') return `Release trophy fish number ${op.fish}\n\nIt's gone for good.\n${usual}${end}`;
  if (op.kind === 'upload') return `${op.app ? `Update app number ${op.app}` : 'Put an app on FronkChain'}, piece ${op.part + 1} of ${op.parts}\n\n${op.open ? 'I can update it later' : 'Fixed forever, nobody can change it later'}\nCode: ${op.code}\nPiece: ${sha256(Buffer.from(op.data, 'hex')).toString('hex')}\nPrice: ${formatAmount(op.amount)} FRONK\n${usual}${end}`;
  if (op.kind === 'pause') return `${op.on ? 'Pause' : 'Let'} app number ${op.app}${op.on ? '' : ' go on'}\n\n${op.on ? 'Nobody can use it until I let it go on, or three days are over' : 'People can use it again'}\n${usual}${end}`;
  if (op.kind === 'call' || op.kind === 'play') return `Use app number ${op.app}\n\n${op.kind === 'play' ? `For block ${op.block} or the ${PLAY_LIFE} after it\n` : ''}Sends it: ${formatAmount(op.amount)} FRONK\n${op.most ? `Running it costs at most: ${formatAmount(BigInt(op.most) * 1000n)} FRONK extra\n` : ''}Says to it: ${/^([2-6][0-9a-f]|7[0-9a-e])+$/.test(op.data) ? `“${Buffer.from(op.data, 'hex')}”` : op.data || 'nothing'}\n${usual}${end}`;
  const title = { transfer: 'Send FRONK', lock: 'Lock FRONK', unlock: 'Unlock FRONK' }[op.kind];
  const to = op.kind === 'transfer' ? `To: ${op.to}\n` : '';
  return `${title}\n\nAmount: ${formatAmount(op.amount)} FRONK\n${fee ? `Fee: ${formatAmount(fee)} FRONK\n` : ''}${to}From: ${op.from}\n\nThis moves no SOL.\nFronkChain ${id}, number ${op.nonce}`;
}
/** The wording used before version 0.6, which the chain's early transfers were signed with. */
function oldOpText(op, id) {
  const to = op.kind === 'transfer' ? `To: ${op.to}\n` : '';
  return `FronkChain ${op.kind}\nChain: ${id}\nFrom: ${op.from}\n${to}Fronkles: ${op.amount}\nNonce: ${op.nonce}`;
}
/** Remembers what it checked, so that a block made to be slow can't have the same signature checked over and over. */
const checkedOps = new WeakMap();
/** Whether the sender really signed this (in today's wording or an older one). */
export function genuine(op, id, lean = false) {
  let bytes;
  try { bytes = encodeOp(op).toString('latin1'); } catch { return false; } // something is missing from it
  const before = checkedOps.get(op); // changing it afterwards means checking again
  if (before?.id === id && before.bytes === bytes && before.lean === lean) return before.ok;
  const ok = signed(op, id) || (lean && signedLately(op, id));
  checkedOps.set(op, { id, bytes, ok, lean });
  return ok;
}
const signed = (op, id) => verify(op.from, opText(op, id, FEE), op.sig) || verify(op.from, opText(op, id), op.sig) || (['transfer', 'lock', 'unlock', 'name'].includes(op.kind) && verify(op.from, oldOpText(op, id), op.sig));
/**
 * Since LEAN_FROM: new names of moves, and Solana's standard for messages that hardware wallets such as Ledger sign
 * (docs.anza.xyz/proposals/off-chain-message-signing, version 1). It puts a few fixed bytes and the signer in front of the text.
 */
export const wrapped = (address, text) => Buffer.concat([Buffer.from([0xff]), Buffer.from('solana offchain'), Buffer.from([1, 1]), b58decode(address), Buffer.from(text)]);
function signedLately(op, id) {
  const text = opText(op, id, FEE, true);
  if (text !== opText(op, id, FEE) && verify(op.from, text, op.sig)) return true;
  try { return verifyBytes(op.from, wrapped(op.from, text), b58decode(op.sig)); } catch { return false; }
}
/** The node's own agreement to work for a miner, good for that one link only. */
const consentText = (op, id) => `FronkChain node\nChain: ${id}\nMiner: ${op.from}\nNode: ${op.to}\nNumber: ${op.nonce}`;
export const makeConsent = (nodeKey, { from, nonce }, id) => sign(nodeKey.seed, consentText({ from, to: nodeKey.address, nonce }, id));
/** What each kind of action carries besides an amount. */
// (New ones go at the end: history packs go by their place in this list.)
export const FIELDS = { icon: ['icon'], farm: ['crop', 'mask'], compost: ['field', 'crop', 'fish'], rent: ['field'], cook: ['pet', 'fish', 'trophy', 'first', 'second', 'third'], sell: ['what', 'item', 'price'], unsell: ['listing'], buy: ['listing'], bid: ['auction'], wear: ['hat'], transfer: ['to'], lock: [], unlock: [], name: ['name'], link: ['to', 'consent'], unlink: [], feed: ['pet'], christen: ['pet', 'name'], post: ['parent', 'text'], tip: ['post', 'to'], flag: ['post', 'on'], paint: ['pixels'], move: ['turn', 'monster', 'move'], cast: ['block', 'spot', 'tile', 'wide', 'bait'], rod: ['level'], bait: ['bait', 'count'], givefish: ['fish', 'to'], offer: ['listing'], unoffer: ['listing'], accept: ['listing', 'to', 'price'], release: ['fish'], upload: ['app', 'open', 'code', 'part', 'parts', 'data'], call: ['app', 'steps', 'most', 'data'], play: ['app', 'block', 'steps', 'most', 'data'], pause: ['app', 'on'] };
export function makeOp(key, { kind, amount, nonce, ...rest }, id, fee, renamed = false) {
  const op = { kind, from: key.address, ...Object.fromEntries(FIELDS[kind].map(f => [f, rest[f]])), amount: BigInt(amount), nonce };
  return { ...op, sig: sign(key.seed, opText(op, id, fee, renamed)) };
}
const blockText = (b, id) => `FronkChain block\nChain: ${id}\nRound: ${b.round}\nPart: ${b.part}\nContents: ${sha256(...b.ops.map(encodeOp)).toString('hex')}`;
const checkText = (c, id) => `FronkChain check\nChain: ${id}\nRound: ${c.round}\nAnswer: ${c.answer}`;
export function makeBlock(key, { round, part, ops }, id) {
  const b = { type: 'block', round: String(round), part, by: key.address, ops };
  return { ...b, sig: sign(key.seed, blockText(b, id)) };
}
/** Mixing in the checker's own address means an answer can't be copied from someone else. */
export const checkAnswer = (fingerprint, address) => sha256(`${fingerprint}:${address}`).toString('hex');
export function makeCheck(key, { round, fingerprint }, id) {
  const c = { type: 'check', round: String(round), by: key.address, answer: checkAnswer(fingerprint, key.address) };
  return { ...c, sig: sign(key.seed, checkText(c, id)) };
}

export function makeAgree(key, { height, fingerprint }, id) {
  const a = { type: 'agree', height, by: key.address, answer: checkAnswer(fingerprint, key.address) };
  return { ...a, sig: sign(key.seed, agreeText(a, id)) };
}
const agreeText = (a, id) => `FronkChain agree\nChain: ${id}\nBlock: ${a.height}\nAnswer: ${a.answer}`;
/** Two different answers from one locker about the same block, each properly signed. */
export const makeProof = (a, b) => ({ type: 'proof', height: a.height, by: a.by, one: { answer: a.answer, sig: a.sig }, two: { answer: b.answer, sig: b.sig } });
export const proofValid = (p, id) => p.one.answer !== p.two.answer && [p.one, p.two].every(x => verify(p.by, agreeText({ height: p.height, answer: x.answer }, id), x.sig));
export const agreeSigned = (a, id) => verify(a.by, agreeText(a, id), a.sig);
export const agreeValid = (a, fingerprint, id) => a.answer === checkAnswer(fingerprint, a.by) && verify(a.by, agreeText(a, id), a.sig);
/** Announces a checkpoint: its contents' hash, and for an update the checkpoint it follows. */
export const noticeText = (n, id) =>
  `FronkChain checkpoint${n.parent ? ' update' : ''}\nChain: ${id}\nBlock: ${n.height}\nContents: ${n.hash}${n.parent ? `\nAfter: ${n.parent}` : ''}`;

/** Announces one shelf of a copy of the whole ledger, or its cover (see copies.js). */
export const shareText = (n, id) => `FronkChain copy\nChain: ${id}\nBlock: ${n.height}\nPart: ${n.no}\nContents: ${n.hash}`;

/** A block under the fast rules: transfers posted earlier are pointed to, others are included whole. */
/** `exact` (from LINK_FROM) also signs how many of each there are, so a part can't be reread as something else. */
export const swiftText = (b, id, exact) => `FronkChain block\nChain: ${id}\nRound: ${b.round}\nPart: ${b.part + 1} of ${b.parts}\n${exact ? `Holds: ${b.ops.length} and ${b.refs.length}\n` : ''}Contents: ${sha256(...b.ops.map(op => encodeOp(op, exact)), Buffer.from(b.refs.join(''), 'hex')).toString('hex')}`;
export const opId = op => sha256(encodeOp(op)).subarray(0, 8).toString('hex');
/** `posted` holds the ids of transfers already on Solana. */
export function makeSwiftBlocks(key, round, ops, posted, id, exact = false, room = MAX_POST_BYTES) {
  const most = room - (room > MAX_POST_BYTES ? 112 : 110);
  const parts = [{ ops: [], refs: [] }];
  let size = 0;
  /**
   * The signature covers the transfers and the pointers as one run of bytes. If the last few
   * transfers in a part come to a multiple of 8 bytes, a stranger could repost the part with
   * them relabelled as pointers to nothing. So never make a part like that, until `exact` rules it out.
   */
  const relabels = list => { let sum = 0; return !exact && [...list].reverse().some(op => (sum += encodeOp(op).length) % 8 === 0); };
  for (const op of ops) {
    const ref = opId(op), whole = !posted.has(ref), n = whole ? encodeOp(op).length : 8;
    if (whole && n > most) continue; // too long to go in whole: it can as soon as it's on Solana by itself
    if (whole && relabels([op])) continue; // it can go in as soon as it's visible on Solana by itself
    if (size + n > most || (whole && relabels([...parts.at(-1).ops, op]))) {
      if (parts.length === SWIFT_PARTS) break;
      parts.push({ ops: [], refs: [] }); size = 0;
    }
    if (whole) parts.at(-1).ops.push(op); else parts.at(-1).refs.push(ref);
    size += n;
  }
  return parts.map((p, part) => {
    const b = { type: 'block', round: String(round), part, parts: parts.length, by: key.address, ...p, ...((p.ops.length > 255 || p.refs.length > 255 || room > MAX_POST_BYTES) && { big: true }) };
    return { ...b, sig: sign(key.seed, swiftText(b, id, exact)) };
  });
}

// ---------------------------------------------------------------- bytes on Solana
const KINDS = ['transfer', 'lock', 'unlock', 'name', 'link', 'unlink', ...PLAY_KINDS, ...Array(12), ...APP_KINDS]; // with room for twelve more
const int = (n, size) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b.subarray(0, size); };
const pixelBytes = pixels => Buffer.from(pixels.flatMap(([pos, color]) => [pos & 255, pos >> 8, color]));
const short = text => { const b = Buffer.from(text, 'latin1'); return Buffer.concat([Buffer.from([b.length]), b]); };
/** How many bytes each number takes in the newest kinds of action, in the order of FIELDS. */
const SIZES = { farm: { crop: 1, mask: 'mask' }, compost: { field: 1, crop: 1, fish: 4 }, rent: { field: 1 }, cook: { pet: 4, fish: 1, trophy: 4, first: 1, second: 1, third: 1 }, sell: { what: 1, item: 4, price: 8 }, unsell: { listing: 4 }, buy: { listing: 4 }, bid: { auction: 4 }, wear: { hat: 4 }, offer: { listing: 4 }, unoffer: { listing: 4 }, release: { fish: 4 } };
/** The details of the newer kinds of action. */
const details = {
  ...Object.fromEntries(Object.entries(SIZES).map(([kind, sizes]) => [kind, op => Object.entries(sizes).map(([f, n]) => { if (n === 'mask') { const b = Buffer.from(op[f], 'hex'); must(b.length === 16, 'unclear'); return b; } must(Number.isSafeInteger(op[f]) && op[f] >= 0 && op[f] < 256 ** n, 'unclear'); return int(op[f], n); })])),
  upload: op => { const d = Buffer.from(op.data, 'hex'); must(/^[0-9a-f]{64}$/.test(op.code) && d.length * 2 === op.data.length, 'unclear'); return [int(op.app, 4), Buffer.from([op.open ? 1 : 0]), Buffer.from(op.code, 'hex'), Buffer.from([op.part, op.parts]), int(d.length, 2), d]; },
  call: op => { const d = Buffer.from(op.data, 'hex'); must(d.length * 2 === op.data.length && d.length <= DATA, 'unclear'); return [int(op.app, 4), int(op.steps, 2), int(op.most, 4), int(d.length, 2), d]; },
  play: op => { const d = Buffer.from(op.data, 'hex'); must(d.length * 2 === op.data.length && d.length <= DATA, 'unclear'); return [int(op.app, 4), int(op.block, 4), int(op.steps, 2), int(op.most, 4), int(d.length, 2), d]; },
  pause: op => [int(op.app, 4), Buffer.from([op.on ? 1 : 0])],
  feed: op => [int(op.pet, 4)], christen: op => [int(op.pet, 4), short(op.name)],
  post: op => { const b = Buffer.from(op.text); return [int(op.parent, 4), int(b.length, 2), b]; },
  tip: op => [int(op.post, 4), b58decode(op.to)], flag: op => [int(op.post, 4), Buffer.from([op.on ? 1 : 0])],
  move: op => [int(op.turn, 4), Buffer.from([op.monster, op.move])],
  paint: op => [Buffer.from([op.pixels.length]), pixelBytes(op.pixels)],
  cast: op => [int(op.block, 4), Buffer.from([op.spot, op.tile, (op.wide ? 1 : 0) + op.bait * 2])],
  icon: op => [int(op.icon, 1)], rod: op => [int(op.level, 1)], bait: op => [int(op.bait, 1), int(op.count, 1)], givefish: op => [int(op.fish, 4), b58decode(op.to)],
  accept: op => { must(Number.isSafeInteger(op.price) && op.price >= 0, 'unclear'); return [int(op.listing, 4), b58decode(op.to), int(op.price, 8)]; },
};
export function encodeOp(op, exact) {
  if (details[op.kind]) return Buffer.concat([Buffer.from([KINDS.indexOf(op.kind)]), b58decode(op.from), ...details[op.kind](op), int(op.amount, 8), int(op.nonce, 4), b58decode(op.sig)]);
  return Buffer.concat([
    Buffer.from([KINDS.indexOf(op.kind)]), b58decode(op.from), op.kind === 'transfer' ? b58decode(op.to) : op.kind === 'link' ? Buffer.concat([b58decode(op.to), b58decode(op.consent)])
      : op.kind === 'name' ? Buffer.concat([Buffer.from([op.name.length]), Buffer.from(op.name, exact ? 'latin1' : 'utf8')]) : Buffer.alloc(0),
    int(op.amount, 8), int(op.nonce, 4), b58decode(op.sig),
  ]);
}
const cropThere = (code, plain) => !(plain && code >= GOLD) && !!CROPS[code % GOLD] && code < 2 * GOLD;
class Bytes {
  constructor(buf) { this.buf = buf; this.at = 0; }
  take(n) { if (this.at + n > this.buf.length) throw new Error('too short'); return this.buf.subarray(this.at, this.at += n); }
  u8() { return this.take(1)[0]; }
  u16() { return this.take(2).readUInt16LE(); }
  u32() { return this.take(4).readUInt32LE(); }
  u64() { return this.take(8).readBigUInt64LE(); }
  key() { return b58encode(this.take(32)); }
  sig() { return b58encode(this.take(64)); }
  /** `before`: who sent the one before it, in a post with several. The top bit says it's the same sender, who isn't repeated then. */
  op(before) {
    const first = this.u8(), again = first > 127; if (again && !before) throw new Error('unclear');
    const kind = KINDS[first & 127];
    if (!kind) throw new Error('unknown kind');
    const from = again ? before : this.key(), to = kind === 'transfer' ? { to: this.key() } : kind === 'link' ? { to: this.key(), consent: this.sig() } : kind === 'name' ? { name: this.take(this.u8()).toString('latin1') } : {};
    if (kind === 'feed' || kind === 'christen' || kind === 'tip' || kind === 'flag' || kind === 'post') to[{ tip: 'post', flag: 'post', post: 'parent' }[kind] ?? 'pet'] = this.u32();
    if (kind === 'upload') { to.app = this.u32(); const open = this.u8(); if (open > 1) throw new Error('unclear'); to.open = open === 1; to.code = this.take(32).toString('hex'); to.part = this.u8(); to.parts = this.u8(); to.data = this.take(this.u16()).toString('hex'); }
    if (kind === 'pause') { to.app = this.u32(); const on = this.u8(); if (on > 1) throw new Error('unclear'); to.on = on === 1; }
    if (kind === 'call') { to.app = this.u32(); to.steps = this.u16(); to.most = this.u32(); to.data = this.take(this.u16()).toString('hex'); }
    if (kind === 'play') { to.app = this.u32(); to.block = this.u32(); to.steps = this.u16(); to.most = this.u32(); to.data = this.take(this.u16()).toString('hex'); }
    if (kind === 'christen') to.name = this.take(this.u8()).toString('latin1');
    if (kind === 'post') to.text = this.take(this.u16()).toString();
    if (kind === 'tip') to.to = this.key();
    if (kind === 'flag') { const on = this.u8(); if (on > 1) throw new Error('unclear'); to.on = on === 1; }
    if (kind === 'move') { to.turn = this.u32(); to.monster = this.u8(); to.move = this.u8(); if (to.monster >= FIRST_ONES || !MONSTERS[to.monster].moves[to.move]) throw new Error('unclear'); }
    if (kind === 'cast') {
      to.block = this.u32(); to.spot = this.u8(); to.tile = this.u8();
      const how = this.u8();
      if (how > 7 || !SPOTS[to.spot] || to.tile >= BOARD * BOARD) throw new Error('unclear');
      to.wide = !!(how & 1); to.bait = how >> 1;
    }
    if (SIZES[kind]) for (const [f, n] of Object.entries(SIZES[kind])) {
      if (n === 'mask') to[f] = this.take(16).toString('hex'); else to[f] = n === 1 ? this.u8() : n === 4 ? this.u32() : Number(this.u64());
      if (n === 8 && !Number.isSafeInteger(to[f])) throw new Error('unclear');
    }
    if (kind === 'cook' && ((to.fish !== NOTHING && !pantryFish(to.fish)) || [to.first, to.second, to.third].some(c => !cropThere(c)))) throw new Error('unclear');
    if ((kind === 'farm' && to.crop !== NOTHING && !cropThere(to.crop, true)) || (kind === 'compost' && (to.fish ? to.crop !== NOTHING : !cropThere(to.crop, true))) || (kind === 'sell' && (to.what > 2 || (to.what === 1 && !cropThere(to.item, true))))) throw new Error('unclear');
    if (kind === 'rod') to.level = this.u8();
    if (kind === 'bait') { to.bait = this.u8(); to.count = this.u8(); if (!baitName(to.bait)) throw new Error('unclear'); }
    if (kind === 'icon') { to.icon = this.u8(); if (to.icon > FIRST_ICONS) throw new Error('unclear'); }
    if (kind === 'givefish') { to.fish = this.u32(); to.to = this.key(); }
    if (kind === 'accept') { to.listing = this.u32(); to.to = this.key(); to.price = Number(this.u64()); if (!Number.isSafeInteger(to.price)) throw new Error('unclear'); }
    if (kind === 'paint') to.pixels = Array.from({ length: this.u8() }, () => [this.u16(), this.u8()]);
    return { kind, from, ...to, amount: this.u64(), nonce: this.u32(), sig: this.sig() };
  }
}
export function encodePost(p) {
  const be = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
  if (p.type === 'agree') return Buffer.concat([Buffer.from('FA'), be(p.height, 4), b58decode(p.by), Buffer.from(p.answer, 'hex'), b58decode(p.sig)]).toString('base64');
  if (p.type === 'proof') return Buffer.concat([Buffer.from('FX'), be(p.height, 4), b58decode(p.by), ...[p.one, p.two].flatMap(x => [Buffer.from(x.answer, 'hex'), b58decode(x.sig)])]).toString('base64');
  if (p.type === 'share') return Buffer.concat([Buffer.from('FY'), be(p.height, 4), be(p.no, 1), be(p.count, 2), Buffer.from(p.hash, 'hex'), b58decode(p.by), b58decode(p.sig)]).toString('base64');
  if (p.type === 'shares') return Buffer.concat([Buffer.from('FV'), be(p.height, 4), b58decode(p.by), be(p.lists.length, 1), ...p.lists.map(x => Buffer.from(x, 'hex')), b58decode(p.sig)]).toString('base64');
  if (p.type === 'owners') return Buffer.concat([Buffer.from('FO'), be(p.height, 4), Buffer.from(p.label, 'hex'), be(p.part, 1), be(p.parts, 1), b58decode(p.by), b58decode(p.sig), Buffer.from(p.chunk, 'base64')]).toString('base64');
  if (p.type === 'notice') {
    // With the end of the update itself. Nobody else can change it, because the hash in the signed part covers it.
    if (p.tail?.length) return Buffer.concat([Buffer.from('FL'), be(p.height, 4), be(p.count, 2), Buffer.from(p.hash, 'hex'), Buffer.from(p.parent, 'hex'), b58decode(p.by), b58decode(p.sig), p.tail]).toString('base64');
    return Buffer.concat([Buffer.from(p.parent ? 'FD' : 'FS'), be(p.height, 4), be(p.count, 2), Buffer.from(p.hash, 'hex'),
      ...(p.parent ? [Buffer.from(p.parent, 'hex')] : []), b58decode(p.by), b58decode(p.sig)]).toString('base64');
  }
  if (p.type === 'block' && p.parts) {
    return Buffer.concat([Buffer.from(p.big ? 'FZ' : 'FN'), int(p.round, 8), Buffer.from([p.part, p.parts]), b58decode(p.by), p.big ? Buffer.concat([be(p.ops.length, 2), be(p.refs.length, 2)]) : Buffer.from([p.ops.length, p.refs.length]),
      ...p.ops.map(encodeOp), Buffer.from(p.refs.join(''), 'hex'), b58decode(p.sig)]).toString('base64');
  }
  if (p.type === 'bundle') return Buffer.concat([Buffer.from([0x46, 0x51, p.ops.length]), ...p.ops.map((op, i) => nextTo(op, p.ops[i - 1]))]).toString('base64'); // FQ
  const body = p.type === 'mail' ? [Buffer.from('FM'), encodeOp(p.op)]
    : p.type === 'block' ? [Buffer.from('FB'), int(p.round, 8), Buffer.from([p.part]), b58decode(p.by), Buffer.from([p.ops.length]), ...p.ops.map(encodeOp), b58decode(p.sig)]
      : [Buffer.from('FC'), int(p.round, 8), b58decode(p.by), Buffer.from(p.answer, 'hex'), b58decode(p.sig)];
  return Buffer.concat(body).toString('base64');
}
/** Returns null for anything that isn't a well-formed FronkChain post. Anyone can write to the inbox. */
export function decodePost(text) {
  try {
    const buf = Buffer.from(text, 'base64');
    if (buf.toString('base64') !== text) return null;
    const r = new Bytes(buf), tag = r.take(2).toString();
    let p;
    if (tag === 'FM') p = { type: 'mail', op: r.op() };
    else if (tag === 'FQ') { const n = r.u8(); if (n < 2 || n > MOST_TOGETHER) return null; p = { type: 'bundle', ops: [] }; for (let i = 0; i < n; i++) p.ops.push(r.op(p.ops.at(-1)?.from)); }
    else if (tag === 'FB') {
      p = { type: 'block', round: r.u64().toString(), part: r.u8(), by: r.key() };
      p.ops = Array.from({ length: r.u8() }, () => r.op());
      p.sig = r.sig();
    } else if (tag === 'FN' || tag === 'FZ') {
      p = { type: 'block', round: r.u64().toString(), part: r.u8(), parts: r.u8(), by: r.key() };
      const big = tag === 'FZ', ops = big ? r.take(2).readUInt16BE() : r.u8(), refs = big ? r.take(2).readUInt16BE() : r.u8(); if (ops * 80 + refs * 8 > buf.length) return null;
      p.ops = Array.from({ length: ops }, () => r.op());
      p.refs = Array.from({ length: refs }, () => r.take(8).toString('hex'));
      if (big) p.big = true;
      p.sig = r.sig();
      if (!p.parts || p.parts > SWIFT_PARTS || p.part >= p.parts) return null;
    } else if (tag === 'FA') p = { type: 'agree', height: r.take(4).readUInt32BE(), by: r.key(), answer: r.take(32).toString('hex'), sig: r.sig() };
    else if (tag === 'FX') {
      p = { type: 'proof', height: r.take(4).readUInt32BE(), by: r.key() };
      for (const k of ['one', 'two']) p[k] = { answer: r.take(32).toString('hex'), sig: r.sig() };
    } else if (tag === 'FS' || tag === 'FD') {
      p = { type: 'notice', height: r.take(4).readUInt32BE(), count: r.take(2).readUInt16BE(), hash: r.take(32).toString('hex'), parent: tag === 'FD' ? r.take(32).toString('hex') : null };
      p.by = r.key(); p.sig = r.sig();
    } else if (tag === 'FL') {
      p = { type: 'notice', height: r.take(4).readUInt32BE(), count: r.take(2).readUInt16BE(), hash: r.take(32).toString('hex'), parent: r.take(32).toString('hex'), by: r.key(), sig: r.sig() };
      // Only for whoever is reading checkpoints: it needn't be kept with the post.
      Object.defineProperty(p, 'tail', { value: Buffer.from(r.take(buf.length - r.at)), configurable: true });
      if (!p.tail.length) return null;
    } else if (tag === 'FY') p = { type: 'share', height: r.take(4).readUInt32BE(), no: r.u8(), count: r.take(2).readUInt16BE(), hash: r.take(32).toString('hex'), by: r.key(), sig: r.sig() };
    else if (tag === 'FV') { p = { type: 'shares', height: r.take(4).readUInt32BE(), by: r.key() }; const n = r.u8(); if (n > PARTIES) return null; p.lists = Array.from({ length: n }, () => r.take(20).toString('hex')); p.sig = r.sig(); }
    else if (tag === 'FO') { p = { type: 'owners', height: r.take(4).readUInt32BE(), label: r.take(20).toString('hex'), part: r.u8(), parts: r.u8(), by: r.key(), sig: r.sig() }; p.chunk = r.take(buf.length - r.at).toString('base64'); if (p.part >= p.parts || !p.chunk) return null; }
    else if (tag === 'FC') p = { type: 'check', round: r.u64().toString(), by: r.key(), answer: r.take(32).toString('hex'), sig: r.sig() };
    return p && r.at === buf.length ? p : null;
  } catch { return null; }
}
export const MAX_POST_BYTES = 705; // what fits in one Solana transaction of the older kind
export const BIG_POST_BYTES = 2868; // and of the larger one, with a little to spare
const MOST_TOGETHER = 12;
/** An action in a post with several: the sender is only there if it isn't the one before's. */
function nextTo(op, before) { const b = encodeOp(op); return before?.from === op.from ? Buffer.concat([Buffer.from([b[0] | 128]), b.subarray(33)]) : b; }
/** What a post holds: itself, or since STACK_FROM several actions that were sent together. Each has its own signature, and counts as if it had come alone. */
export const unbundle = p => (p?.type === 'bundle' ? p.ops.map(op => ({ type: 'mail', op, together: true })) : [p]);
/** Actions in as few posts as possible, in the same order. */
export function together(ops, room = MAX_POST_BYTES) {
  const out = []; let size = 0;
  for (const op of ops) { const last = out.at(-1), n = nextTo(op, last?.at(-1)).length; if (last && last.length < MOST_TOGETHER && size + n <= room) { last.push(op); size += n; } else { out.push([op]); size = 3 + encodeOp(op).length; } }
  return out.map(l => encodePost(l.length > 1 ? { type: 'bundle', ops: l } : { type: 'mail', op: l[0] }));
}
/** Split transfers into as many signed posts as they need (always at least one). */
export function makeBlocks(key, round, ops, id) {
  const parts = [[]];
  let size = 0;
  for (const op of ops) {
    const n = encodeOp(op).length;
    if (size + n > MAX_POST_BYTES - 108) {
      if (parts.length === MAX_PARTS) break;
      parts.push([]); size = 0;
    }
    parts.at(-1).push(op); size += n;
  }
  return parts.map((part, i) => makeBlock(key, { round, part: i, ops: part }, id));
}

// ---------------------------------------------------------------- draws
/** Weighted lottery using ORE's random number. entrants: [[address, weight]] in a fixed order. */
export function draw(label, round, entrants) {
  const pot = entrants.reduce((n, [, w]) => n + w, 0n);
  if (pot === 0n) return null;
  let ticket = BigInt('0x' + sha256(`${label}:${round.id}:${round.rng}`).toString('hex')) % pot;
  for (const [address, w] of entrants) { ticket -= w; if (ticket < 0n) return address; }
}
export const electMiner = round => draw('fronk-producer', round, round.miners.map(([a, , w]) => [a, BigInt(w)]));

/** Up to `n` different winners, in order. */
export function drawSeveral(label, n, round, entrants) {
  const won = [];
  for (let i = 0; i < n; i++) {
    const pick = draw(`${label}-${i}`, round, entrants.filter(([a]) => !won.includes(a)));
    if (pick) won.push(pick);
  }
  return won;
}
/** Everything as sorted, plain values, so that every node hashes exactly the same text. */
const plain = v => (typeof v === 'bigint' ? v.toString()
  : v instanceof Map ? byKey(v).map(plain)
    : Array.isArray(v) ? v.map(plain)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, plain(x)])) : v);

const must = (ok, why) => { if (!ok) throw new Error(why); };
const byKey = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

/**
 * Everything a block holds, down to what losing miners put in and where unlucky casts went. It's part of the
 * fingerprint since REFIGHT_FROM, so the history that others hand out (see history.js) can't be wrong about any of it.
 */
export const recordOf = (round, producer, ops, lean) => sha256(canonical(plain({
  round: { id: round.id, time: round.time, rng: round.rng, winningSquare: round.winningSquare, minted: round.minted, sol: round.sol, miners: round.miners, ...(lean && { slot: round.slot, shut: round.shut, lode: round.lode }) },
  producer: producer ?? null, ops: ops.map(({ sig, consent, ...op }) => op),
}))).toString('hex');

/**
 * A list that keeps its own fingerprint. The entries are dealt into groups, and only groups that changed are read
 * again, so a block doesn't take longer when there are a hundred thousand accounts. Values must never be changed in place.
 */
export const GROUPS = 4096, SHELVES = 64, PER_SHELF = GROUPS / SHELVES;
export const groupOf = key => { let h = 2166136261; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619); return (h >>> 0) % GROUPS; };
export class Book extends Map {
  constructor(entries) {
    super();
    this.groups = new Map(); this.prints = new Map(); this.stale = new Set(); this.moved = null; this.shelves = new Map();
    for (const [k, v] of entries ?? []) this.set(k, v);
  }
  set(key, value) {
    if (this.has(key) && this.get(key) === value) return this;
    const g = groupOf(key);
    if (!this.has(key)) { const own = this.groups.get(g); if (own) own.add(key); else this.groups.set(g, new Set([key])); }
    this.stale.add(g);
    return super.set(key, value);
  }
  delete(key) {
    if (!this.has(key)) return false;
    const g = groupOf(key), own = this.groups.get(g);
    own.delete(key); if (!own.size) this.groups.delete(g);
    this.stale.add(g);
    return super.delete(key);
  }
  clear() { super.clear(); this.groups.clear(); this.prints.clear(); this.stale.clear(); this.moved = null; this.shelves.clear(); }
  /** Takes in a book that has none of the same groups, with the fingerprints it worked out. */
  absorb(other) {
    other.tidy(); for (const [k, v] of other) super.set(k, v);
    for (const [g, own] of other.groups) this.groups.set(g, own); for (const [g, print] of other.prints) { this.prints.set(g, print); this.moved?.add(Math.floor(g / PER_SHELF)); }
  }
  /** Read the groups that changed again. */
  tidy() {
    for (const g of this.stale) {
      this.moved?.add(Math.floor(g / PER_SHELF));
      const own = this.groups.get(g);
      if (own) this.prints.set(g, sha256(canonical([...own].sort().map(k => [k, plain(this.get(k))])))); else this.prints.delete(g);
    }
    this.stale.clear();
  }
  /** The fingerprint of each shelf, which is 64 groups: 64 of 32 bytes each, all zeros where a shelf is empty. */
  spines() {
    this.tidy();
    for (const s of this.moved ?? Array.from({ length: SHELVES }, (_, i) => i)) {
      const l = []; for (let g = s * PER_SHELF; g < (s + 1) * PER_SHELF; g++) { const print = this.prints.get(g); if (print) l.push(Buffer.from([g >> 8, g & 255]), print); }
      if (l.length) this.shelves.set(s, sha256(...l)); else this.shelves.delete(s);
    }
    this.moved = new Set();
    return Buffer.concat(Array.from({ length: SHELVES }, (_, s) => this.shelves.get(s) ?? Buffer.alloc(32)));
  }
  /** `deep`: by way of the shelves, since STACK_FROM. */
  print(deep) {
    if (deep) return sha256('shelves', this.spines()).toString('hex');
    this.tidy();
    return sha256(...[...this.prints].sort(([a], [b]) => a - b).flatMap(([g, print]) => [Buffer.from([g >> 8, g & 255]), print])).toString('hex');
  }
}
/** The lists that can get long. */
export const LONG = ['apps', 'appCode', 'appData', 'appParts', 'farms', 'stores', 'wardrobe', 'balances', 'nonces', 'locked', 'names', 'links', 'showed', 'forum', 'tips', 'wall', 'artists', 'waiting', 'fighters', 'anglers', 'tanks', 'icons', 'deeds', 'rosters'];

// ---------------------------------------------------------------- the ledger
export class Chain {
  constructor(genesis) {
    must(genesis?.chain === 'FronkChain' && genesis.version === 2 && isAddress(genesis.founder), 'This genesis.json is not a FronkChain version 2 file');
    this.genesis = genesis;
    this.id = chainId(genesis);
    const grant = genesis.grant === undefined ? FOUNDER_GRANT : BigInt(genesis.grant); // new chains start with nothing at all
    this.balances = new Map(grant ? [[genesis.founder, grant]] : []);
    this.nonces = new Map();
    this.locked = new Map();
    this.unlocking = []; // [address, amount, round it is released]
    this.supply = grant;
    this.fees = 0n;      // collected in the block being made
    this.history = [];   // locked amounts after recent rounds
    this.posts = [];     // posts not used up yet
    this.checks = [];    // checkers whose answer is still awaited
    this.fingerprint = this.id;
    this.retelling = false;     // only for history.js: a block's signatures don't come along, so its fingerprint has to be right instead
    this.height = 0;
    this.blocks = [];
    // Used from agreeFrom onwards:
    this.pot = 0n;            // saved up for the next agreement
    this.sealedPot = 0n;
    this.votes = [];          // agreements still being collected
    this.missed = new Map();  // agreements in a row each locker has missed
    this.retired = false;     // whether the founder's special role is over
    this.idle = 0;            // rounds since somebody last made a block
    this.last = null;         // the newest round used
    this.previous = null;     // the fingerprint before this one
    this.names = new Map();   // name key -> "address|name as written|block it was given up"
    // Used from linkFrom onwards:
    this.links = new Map();   // miner -> the node wallet that works for them
    this.showed = new Map();  // locker -> the newest checkpoint they signed correctly
    this.guilty = new Map();  // "address:block" -> 1, so the same offence is only punished once
    this.stake = null;        // who had how much locked at the last milestone
    this.sealedStake = null;
    this.bench = new Map();   // locker who dropped out -> "block they may count again from|times it happened"
    this.rosters = new Map(); // where a party on ORE Party mines -> who owns its shares (see shares.js)
    this.crews = [];          // miners with a working node after recent rounds: [[miner, node]]
    // Used from playFrom onwards (the rules are in play.js):
    this.pet = null;            // the living Fronk
    this.feeders = new Map();   // meals each person gave him in this life
    this.graves = new Map();    // earlier ones: number -> [name, born, died, meals, best feeders]
    this.socks = new Map();     // address -> number of their pair of alpaca socks
    this.forum = new Map();     // post number -> [topic it answers or 0, author, block, text]
    this.postCount = 0;
    this.tips = new Map();      // post number -> FRONK it was given
    this.flags = new Map();     // "post number:locker" -> 1
    this.wall = new Map();      // square -> "color|artist|price step|block"
    this.artists = new Map();   // address -> their number on the wall
    // Used from fightFrom onwards (the battle's rules are in battle.js, and until refightFrom in battle1.js):
    this.waiting = new Map();   // miners who never signed anything -> "bucket:fronkles" they mined, oldest first
    this.away = new Map();      // node -> block they were drawn for and stayed silent
    this.lead = null;           // [who was first in turn last round, the round] while we haven't heard from them
    this.battle = null;
    this.fighters = new Map();  // address -> "moves submitted|knockouts landed"
    // Used from fishFrom onwards (the rules are in fishing.js):
    this.fishDay = null;        // the day's weather, hot spot and best catch
    this.fishPot = 0n;          // for the day's anglers
    this.seasonPot = 0n;        // for the season's best three, from refishFrom onwards
    this.fishCount = 0;         // trophy fish so far
    this.anglers = new Map();   // address -> their rod, bait and numbers
    this.tanks = new Map();     // address -> their trophy fish
    this.scores = new Map();    // address -> points today
    this.records = new Map();   // species -> the biggest, and who caught the first
    this.hats = new Map();      // address -> number of their hard hat
    this.seasons = new Map();   // season -> its best three: "address:points"
    this.icons = new Map();     // address -> the icon they picked to show next to their name, from refishFrom onwards
    this.deeds = new Map();     // address -> posts, pixels and signed checkpoints, counted from refishFrom onwards
    this.veterans = new Map();  // address -> casts in the first game, from refishFrom onwards
    // Used from refightFrom onwards (the rules are in farm.js):
    this.sky = null;            // how much rain fell on each tile so far
    this.farmDay = null;        // what Fronk craves today
    this.farms = new Map();     // address -> their fields and numbers
    this.stores = new Map();    // address -> crops, seeds and fish for the pan
    this.yields = new Map();    // address -> points for today's harvest pot
    this.oven = [];             // harvests and meals that the next round decides about
    this.harvestPot = 0n;       // for one of the day's farmers
    this.growPot = 0n;          // for the season's best three
    this.stalls = new Map();    // number -> what's for sale
    this.stallCount = 0;
    this.tenders = new Map();   // "listing:address" -> what they offered for it, since leanFrom
    this.apps = new Map();      // number -> an app: its code, author and so on (see apps.js), from appsFrom onwards
    this.appCode = new Map();   // hash -> the code itself
    this.appData = new Map();   // "number:name" -> what an app keeps
    this.appParts = new Map();  // pieces of apps that aren't complete yet
    this.appCount = 0;
    this.stepsPrice = STEPS_PRICE; // what running an app costs in the next block
    this.plays = new Map();    // "app:address" -> the last block they named in a play
    this.signs = new Map();    // address -> checkpoints signed, on a chain without built-in games (the others count them in deeds)
    this.playSteps = 0;        // what this block's plays took
    this.stepsLeft = BLOCK_STEPS; // for the calls in the block that's being made
    this.codes = [];              // and the programs they used: [hash, size]
    this.clock_ = 0;            // that block's time, while it's being made
    this.bought = new Map();    // address -> kinds of fish they bought (bits)
    this.auction = null;        // the hat that's up for auction
    this.wardrobe = new Map();  // number -> the hats that were sold
    this.worn = new Map();      // address -> number of the hat they wear
    this.belly = FULL;          // what Fronk can hold
    this.calendar = null;       // the season, and how many of its days are over
    this.turning = null;        // whether the block that's being made ends a day or a season
    this.moving = false;        // while the block is made in which the games move into an app
    this.happened = [];         // what the block's actions led to, for display
    this.mailFrom = null;     // blocks may point to transfers posted after this time
  }
  /** The rules for one block: the new ones settle fast. */
  swift(height) { return height >= this.agreeFrom ? this.genesis.timing.swift ?? SWIFT : null; }
  heightOf(roundId) { return Number(BigInt(roundId) - BigInt(this.genesis.startRound)) + 1; }
  /** Posts up to this time are used up. */
  get usedUntil() { return this.last ? this.last.cut ?? this.last.time + this.genesis.timing.produceBy : null; }
  get agreeFrom() { return this.genesis.agreeFrom ?? AGREE_FROM; }
  get linkFrom() { return this.genesis.linkFrom ?? LINK_FROM; }
  /** Whether a block follows the rules that came with linking. */
  linking(height) { return height >= this.linkFrom && height >= this.agreeFrom; }
  get playFrom() { return this.genesis.playFrom ?? PLAY_FROM; }
  playing(height) { return height >= this.playFrom && this.linking(height); }
  get fightFrom() { return this.genesis.fightFrom ?? FIGHT_FROM; }
  fighting(height) { return height >= this.fightFrom && this.playing(height); }
  get fishFrom() { return this.genesis.fishFrom ?? FISH_FROM; }
  fishing(height) { return height >= this.fishFrom && this.fighting(height); }
  get refishFrom() { return this.genesis.refishFrom ?? REFISH_FROM; }
  refishing(height) { return height >= this.refishFrom && this.fishing(height); }
  get refightFrom() { return this.genesis.refightFrom ?? REFIGHT_FROM; }
  /** What a public name costs in the next block. */
  get namePrice() { return this.refighting(this.height + 1) ? NAME_PRICE : FIRST_NAME_PRICE; }
  refighting(height) { return height >= this.refightFrom && this.fighting(height); }
  get leanFrom() { return this.genesis.leanFrom ?? LEAN_FROM; }
  /** A chain with nothing but the core: FRONK, blocks, names and apps. Its genesis says so with games: false. */
  get bare() { return this.genesis.games === false || this.moving || this.apping(this.height); }
  /** Whether the next block is the one in which the games move out of the chain and into an app. */
  get movesOut() { return !this.bare && this.apping(this.height + 1); }
  get appsFrom() { return this.genesis.appsFrom ?? APPS_FROM; }
  apping(height) { return height >= this.appsFrom && this.lean(height); }
  /** An address that FRONK shouldn't be sent to: it isn't one, or anybody could sign for it. */
  weak(address) { return !isAddress(address) || isWeak(address); }
  get stackFrom() { return this.genesis.stackFrom ?? STACK_FROM; }
  stacked(height) { return height >= this.stackFrom && this.apping(height); }
  get bigFrom() { return this.genesis.bigFrom ?? BIG_FROM; }
  big(height) { return height >= this.bigFrom && this.stacked(height); }
  /** Bytes in one post of ours right now. */
  get room() { return this.big(this.height + 1) ? BIG_POST_BYTES : MAX_POST_BYTES; }
  lean(height) { return height >= this.leanFrom && this.refighting(height); }
  get unlockRounds() { return this.linking(this.height + 1) ? UNLOCK_ROUNDS : 100; }
  /** Whether a node has FRONK locked and signed a checkpoint lately. */
  working(node) { return (this.locked.get(node) ?? 0n) >= MIN_LOCK && this.height - (this.showed.get(node) ?? -Infinity) <= FRESH; }
  crew() { return byKey(this.links).filter(([, node]) => this.working(node)); }
  minerFor(node) { for (const [miner, n] of this.links) if (n === node) return miner; }
  active(address) { return (this.missed.get(address) ?? 0) < MISSES && !this.benched(address); }
  /** The block until which a locker who keeps dropping out is left out, if they are. */
  benched(address) {
    const until = Number(this.bench.get(address)?.split('|')[0] ?? 0);
    return this.height < until ? until : null;
  }
  get nextRound() { return BigInt(this.genesis.startRound) + BigInt(this.height); }
  balance(a) { return this.balances.get(a) ?? 0n; }
  /** Whether somebody's mined FRONK is theirs for good: they've signed something at least once. */
  claimed(a) { return a === this.genesis.founder || this.nonces.has(a); }
  /** What a miner has waiting: [bucket, fronkles], oldest first. */
  waitingFor(a) { return (this.waiting.get(a) ?? '').split(' ').filter(Boolean).map(x => { const [b, n] = x.split(':'); return [Number(b), BigInt(n)]; }); }
  waitingSum(a) { return this.waitingFor(a).reduce((n, x) => n + x[1], 0n); }
  /** The block at which a bucket expires. */
  expiry(bucket) { return (bucket + 1) * BUCKET + KEEP_WAITING; }
  await(a, n) {
    const list = this.waitingFor(a), bucket = Math.floor((this.height + 1) / BUCKET), last = list.at(-1);
    if (last?.[0] === bucket) last[1] += n; else list.push([bucket, n]);
    this.waiting.set(a, list.map(x => x.join(':')).join(' '));
  }
  expire(height) {
    let gone = 0n, people = 0;
    for (const a of [...this.waiting.keys()]) {
      const list = this.waitingFor(a), keep = list.filter(([b]) => this.expiry(b) > height);
      if (keep.length === list.length) continue;
      for (const [b, n] of list) if (this.expiry(b) <= height) gone += n;
      people++;
      if (keep.length) this.waiting.set(a, keep.map(x => x.join(':')).join(' ')); else this.waiting.delete(a);
    }
    this.supply -= gone;
    return gone ? [{ type: 'expired', people, amount: gone }] : [];
  }

  /** Who may act for a round. Given only its ending, the elected miner is unknown (null).
   *  Needs this ledger to be within LOOKBACK rounds of it. */
  duties(round) {
    const back = Number(BigInt(round.id) - this.nextRound); // 0 for the very next round
    if (back < 0 || back >= LOOKBACK) return null;
    const pool = this.history[this.history.length - LOOKBACK + back] ?? [];
    const agreeing = this.height + 1 + back >= this.agreeFrom;
    const standIns = drawSeveral('fronk-standin', STAND_INS, round, pool);
    const nobody = !standIns.length;
    if (nobody && !this.retired) standIns.push(this.genesis.founder); // only until somebody locks FRONK
    const elected = round.miners ? electMiner(round) : null, linking = this.linking(this.height + 1 + back);
    // The elected miner's node goes first. If they have none there's nobody to wait for.
    const runner = linking ? elected && (new Map(this.crews[this.crews.length - LOOKBACK + back] ?? []).get(elected) ?? null) : elected;
    if (this.fighting(this.height + 1 + back)) {
      // In turn, and when each may post. The first gets a good head start and the next one a smaller
      // one, but nobody waits for a node that has gone quiet. Further ahead we can't know who has.
      const swift = this.swift(this.height + 1), first = swift.turns[0], more = (swift.turns[1] - swift.turns[0]) * 4 / 5; // 8 and 12 seconds
      const maybe = !round.miners && (this.crews[this.crews.length - LOOKBACK + back] ?? []).length > 0; // a linked node might come first
      const starts = new Map();
      let at = maybe ? first : 0, waited = maybe;
      for (const a of new Set([runner, ...standIns].filter(Boolean))) {
        starts.set(a, at);
        if (back || !this.away.has(a)) { at += waited ? more : first; waited = true; }
      }
      return { elected, runner, standIns, nobody, checker: null, starts, last: at };
    }
    return { elected, runner, hurry: linking && !!round.miners && !runner, standIns, nobody, checker: agreeing ? null : draw('fronk-checker', round, pool) };
  }
  /** How many seconds after the round each of the stand-ins may post. */
  turns(duties, height) {
    if (duties.starts) return duties.standIns.map(a => duties.starts.get(a));
    const { turns } = this.swift(height);
    return duties.hurry ? turns.map(t => t - turns[0]) : turns;
  }
  /** After a long silence anyone may make a block, so the chain can always restart. */
  get open() { return this.idle >= EMERGENCY; }

  // ------------------------------------------------ public names
  nameEntry(key) {
    const [by, name, left] = this.names.get(key)?.split('|') ?? [];
    return by ? { by, name, left: left ? Number(left) : null } : null;
  }
  /** Address to name key, worked out again whenever names change. */
  get nameKeys() {
    if (this.keysFor?.names !== this.names || this.keysFor.size !== this.names.size || this.keysFor.at !== this.nameChanges) {
      const map = new Map();
      for (const key of this.names.keys()) { const e = this.nameEntry(key); if (e.left === null) map.set(e.by, key); }
      this.keysFor = { names: this.names, size: this.names.size, at: this.nameChanges, map };
    }
    return this.keysFor.map;
  }
  publicName(address) { return this.nameEntry(this.nameKeys.get(address))?.name; }
  findName(name) { const e = this.nameEntry(nameKey(name)); return e && e.left === null ? e : null; }
  claim(op) {
    const { from, name } = op, height = this.height + 1;
    must(cleanName(name) === name, 'invalid name');
    must(op.amount === (name ? this.namePrice : 0n), 'wrong price for a name');
    const mine = this.nameKeys.get(from), key = name && nameKey(name), taken = name && this.nameEntry(key);
    must(name || mine, 'you have no name to give up');
    must(!name || this.publicName(from) !== name, 'that is already your name');
    must(!name || !this.playing(height) || decent(name), 'that name isn’t allowed');
    if (name) must(!RESERVED.has(key) && (!taken || taken.by === from || (taken.left !== null && height > taken.left + HOLD_BLOCKS)), `${name} is taken, or too close to a name that is`);
    if (mine && mine !== key) this.names.set(mine, `${from}|${this.publicName(from)}|${height}`);
    if (name) this.names.set(key, `${from}|${name}|`);
    this.nameChanges = (this.nameChanges ?? 0) + 1;
    this.supply -= op.amount; // destroyed
  }

  /** What each transfer, lock or unlock costs in the next block. */
  get fee() { return this.swift(this.height + 1) ? FEE : 0n; }

  /** Throws, changing nothing, if the op isn't allowed. (Only a rehearsal may skip the signature.) */
  apply(op, check = true) {
    const { from } = op, waiting = this.waiting.get(from);
    if (!waiting) return this.act(op, check);
    // Somebody's first action claims everything they mined.
    const had = this.balances.get(from);
    this.balances.set(from, (had ?? 0n) + this.waitingSum(from));
    this.waiting.delete(from);
    try { this.act(op, check); } catch (e) {
      if (had === undefined) this.balances.delete(from); else this.balances.set(from, had);
      this.waiting.set(from, waiting);
      throw e;
    }
  }
  act(op, check) {
    must(isAddress(op.from), 'invalid address');
    must((op.amount > 0n || ['name', 'link', 'unlink', 'flag', 'givefish', 'icon', 'call', 'play', 'pause', ...FREE_KINDS].includes(op.kind)) && op.amount <= MAX_SUPPLY, 'invalid amount');
    // A battle move belongs to one turn, which is what stops it from being used twice. It has no place
    // in the sender's numbering, so one that comes too late can't hold up anything else. A cast names a block.
    must(op.nonce === (LOOSE.includes(op.kind) ? 0 : this.nonces.get(op.from) ?? 0), 'already used, or out of order');
    must(!check || this.retelling || genuine(op, this.id, this.lean(this.height + 1)), 'bad signature');
    const have = this.balance(op.from), { fee } = this, linking = this.linking(this.height + 1);
    must(!linking || (!isWeak(op.from) && !(op.to && isAddress(op.to) && isWeak(op.to))), 'anybody could sign for that address');
    if (PLAY_KINDS.includes(op.kind)) {
      must(!this.bare, 'this chain has no games built in');
      must(!this.movesOut, 'Fronkonomy is moving into its app right now. Try again in a minute or two');
      must(this.playing(this.height + 1), `that opens at block ${this.playFrom}`);
      must(op.kind !== 'move' || this.fighting(this.height + 1), `the battle starts at block ${this.fightFrom}`);
      must(!FARM_KINDS.includes(op.kind) || this.refighting(this.height + 1), `that opens at block ${this.refightFrom}`);
      must(!LEAN_KINDS.includes(op.kind) || this.lean(this.height + 1), `that opens at block ${this.leanFrom}`);
      must(!FISH_KINDS.includes(op.kind) || this.fishing(this.height + 1), `fishing opens at block ${this.fishFrom}`);
      play(this, op, fee, formatAmount); // takes its own fee
      this.nonces.set(op.from, LOOSE.includes(op.kind) ? this.nonces.get(op.from) ?? 0 : op.nonce + 1);
      return;
    }
    if (APP_KINDS.includes(op.kind)) {
      must(this.apping(this.height + 1), 'apps aren’t open yet');
      appAct(this, op, fee);
      this.nonces.set(op.from, op.kind === 'play' ? this.nonces.get(op.from) ?? 0 : op.nonce + 1);
      return;
    }
    if (op.kind === 'unlock') {
      const locked = this.locked.get(op.from) ?? 0n;
      must(locked >= op.amount, `only ${formatAmount(locked)} FRONK is locked`);
      must(op.amount > fee, `unlock more than the ${formatAmount(fee)} fee`);
      const left = locked - op.amount;
      must(left === 0n || left >= MIN_LOCK, `leave at least ${formatAmount(MIN_LOCK)} locked, or unlock everything`);
      if (left) this.locked.set(op.from, left); else this.locked.delete(op.from);
      // The fee comes out of what is being unlocked, so nobody can get stuck without spare FRONK.
      this.unlocking.push([op.from, op.amount - fee, (this.nextRound + BigInt(this.unlockRounds)).toString()]);
    } else {
      must(have >= op.amount + fee, `not enough FRONK (${formatAmount(have)} available${fee ? `, and the fee is ${formatAmount(fee)}` : ''})`);
      if (op.kind === 'lock') {
        const total = (this.locked.get(op.from) ?? 0n) + op.amount;
        must(total >= MIN_LOCK, `lock at least ${formatAmount(MIN_LOCK)} FRONK`);
        this.balances.set(op.from, have - op.amount - fee);
        this.locked.set(op.from, total);
      } else if (op.kind === 'name') {
        must(this.swift(this.height + 1), `public names open at block ${this.agreeFrom}`);
        this.claim(op);
        this.balances.set(op.from, have - op.amount - fee);
      } else if (op.kind === 'link' || op.kind === 'unlink') {
        must(linking, `linking opens at block ${this.linkFrom}`);
        must(op.amount === 0n, 'a link carries no FRONK');
        if (op.kind === 'link') {
          must(isAddress(op.to), 'invalid address');
          const other = this.minerFor(op.to);
          must(other !== op.from, 'already linked to that node');
          must(!other, 'that node already works for another miner');
          must(!check || this.retelling || verify(op.to, consentText(op, this.id), op.consent), 'the node has not agreed to this');
          this.links.set(op.from, op.to);
        } else {
          const miner = this.minerFor(op.from); // either side can end it
          must(miner || this.links.has(op.from), 'there is no link to remove');
          this.links.delete(op.from);
          if (miner) this.links.delete(miner);
        }
        this.balances.set(op.from, have - fee);
      } else {
        must(isAddress(op.to) && (op.to !== op.from || this.fighting(this.height + 1)), 'you cannot send FRONK to yourself'); // it's how miners claim
        this.balances.set(op.from, have - op.amount - fee);
        this.balances.set(op.to, this.balance(op.to) + op.amount);
      }
    }
    this.fees += fee;
    this.nonces.set(op.from, op.nonce + 1);
  }

  /**
   * A locker who signed two different answers for one checkpoint loses a tenth of what they
   * have locked or are unlocking. The rest starts unlocking, so they're out until they lock again.
   */
  punish(proof) {
    const { by, height } = proof, id = `${by}:${height}`;
    if (height % MILESTONE || height < this.linkFrom || height > this.height || height <= this.height - UNLOCK_ROUNDS || this.guilty.has(id)) return null;
    const locked = this.locked.get(by) ?? 0n, mine = this.unlocking.filter(([a]) => a === by);
    if ((!locked && !mine.length) || !proofValid(proof, this.id)) return null;
    const cut = n => n * PENALTY / 100n;
    let lost = cut(locked);
    this.unlocking = this.unlocking.map(u => { if (u[0] !== by) return u; lost += cut(u[1]); return [u[0], u[1] - cut(u[1]), u[2]]; });
    if (locked) this.unlocking.push([by, locked - cut(locked), (this.nextRound + BigInt(this.unlockRounds)).toString()]);
    this.locked.delete(by);
    this.supply -= lost;
    this.guilty.set(id, 1);
    return { address: by, height, lost };
  }

  mint(address, amount, later) {
    const n = amount < MAX_SUPPLY - this.supply ? amount : MAX_SUPPLY - this.supply;
    if (n <= 0n) return 0n;
    this.supply += n;
    if (later) this.await(address, n); else this.balances.set(address, this.balance(address) + n);
    return n;
  }

  /** A copy to try things out on. */
  sketch() {
    const c = Object.create(Chain.prototype);
    return Object.assign(c, this, {
      balances: new Map(this.balances), nonces: new Map(this.nonces), locked: new Map(this.locked), unlocking: [...this.unlocking], posts: [...this.posts], missed: new Map(this.missed), names: new Map(this.names), links: new Map(this.links), showed: new Map(this.showed), guilty: new Map(this.guilty), bench: new Map(this.bench), ...Object.fromEntries(['signs', 'plays', 'feeders', 'graves', 'socks', 'forum', 'tips', 'flags', 'wall', 'artists', 'waiting', 'away', 'fighters', 'anglers', 'tanks', 'scores', 'records', 'hats', 'seasons', 'veterans', 'icons', 'deeds', 'farms', 'stores', 'yields', 'stalls', 'bought', 'wardrobe', 'worn', 'tenders', 'apps', 'appCode', 'appData', 'appParts', 'rosters'].map(k => [k, new Map(this[k])])), crews: [...this.crews], votes: [...this.votes], checks: [...this.checks], history: [...this.history],
    });
  }

  /** Each candidate's complete, properly signed block for a round: when it was complete and what is in it. */
  offers(round, posts, duties, open) {
    const swift = this.swift(this.height + 1), order = [...new Set([duties.runner, ...duties.standIns].filter(Boolean))];
    const playing = this.playing(this.height + 1), fighting = this.fighting(this.height + 1), fishing = this.fishing(this.height + 1), again = this.refishing(this.height + 1), onBoard = this.refighting(this.height + 1), lean = this.lean(this.height + 1), tooNew = op => (op.kind === 'pause' ? !this.stacked(this.height + 1) : APP_KINDS.includes(op.kind) ? !this.apping(this.height + 1) : LEAN_KINDS.includes(op.kind) ? !lean : op.kind === 'move' ? !fighting || (!onBoard && op.monster >= NEW) : op.kind === 'icon' ? !again || (!onBoard && op.icon > 11) : FARM_KINDS.includes(op.kind) ? !onBoard : FISH_KINDS.includes(op.kind) ? !fishing || (!again && op.bait > 2) : PLAY_KINDS.includes(op.kind) ? !playing : (op.kind === 'link' || op.kind === 'unlink') && !exact);
    const exact = this.linking(this.height + 1), turns = this.turns(duties, this.height + 1);
    const from = by => {
      if (duties.starts) return duties.starts.has(by) ? round.time + duties.starts.get(by) : open ? round.time + duties.last + 5 : Infinity;
      if (by === duties.runner) return round.time;
      const k = duties.standIns.indexOf(by);
      return k >= 0 ? round.time + turns[k] : open ? round.time + swift.turns.at(-1) + 5 : Infinity;
    };
    const parts = new Map(), done = [];
    for (const p of posts) {
      if (p.type !== 'block' || !p.parts || p.round !== round.id || p.time < from(p.by) || p.time > round.time + swift.giveUp) continue;
      if ((exact && isWeak(p.by)) || p.ops.some(tooNew)) continue; // older versions can't read those
      const mine = parts.get(p.by) ?? parts.set(p.by, new Map()).get(p.by);
      if (mine.has(p.part) || (mine.size && [...mine.values()][0].parts !== p.parts) || !(this.retelling || verify(p.by, swiftText(p, this.id, exact), p.sig))) continue;
      mine.set(p.part, p);
      if (mine.size === p.parts) {
        const rank = order.indexOf(p.by);
        done.push({ by: p.by, at: p.time, rank: rank < 0 ? order.length : rank, parts: [...mine.values()].sort((a, b) => a.part - b.part) });
      }
    }
    return done.sort((a, b) => a.at - b.at || a.rank - b.rank || (a.by < b.by ? -1 : 1));
  }
  /** When this round's posts close: at the first complete block, or when time runs out. */
  cutoff(round, posts) {
    const swift = this.swift(this.height + 1);
    if (!swift) return { cut: round.time + this.genesis.timing.produceBy, made: null };
    const [made] = this.offers(round, [...this.posts, ...posts], this.duties(round), this.open);
    return { cut: made?.at ?? round.time + swift.giveUp, made };
  }

  /**
   * The last moment for battle moves and casts that this round decides. ORE's random number doesn't exist until
   * betting closes, so nobody can know it by then, even if the two networks' clocks differ a little.
   */
  movesBy(round) {
    const { early = MOVE_TIME, gap = MOVE_GAP, safe = MOVE_SAFE } = this.genesis.timing, before = this.last?.time ?? -Infinity, { slot } = this.last ?? {};
    const old = Math.min(before + early, round.time - gap);
    if (!this.lean(this.height + 1) || !(slot < round.shut && round.shut <= round.slot)) return old;
    // ORE writes down the slot that betting closed in. Solana made slots at some pace between the ends of two rounds, which says when that was.
    return Math.min(round.time, before + Math.floor((round.shut - slot) * (round.time - before) / (round.slot - slot))) - safe;
  }

  /**
   * Move the chain forward by one ORE round. `posts` are the inbox posts, in Solana's
   * order, that were recorded by this round's deadline and not passed in before.
   */
  step(round, posts) {
    if (!this.stacked(this.height + 1)) posts = posts.filter(p => !p.together && p.op?.kind !== 'pause'); // versions before 0.17 can't read those
    if (!this.big(this.height + 1)) posts = posts.filter(p => !p.big); // and versions before 0.18 can't read these
    must(BigInt(round.id) === this.nextRound, `expected ORE round ${this.nextRound}, got ${round.id}`);
    const { timing } = this.genesis;
    const { cut: deadline, made } = this.cutoff(round, posts), swift = this.swift(this.height + 1);
    must(posts.every(p => p.time <= deadline), 'a post is later than this round allows');
    if (swift) this.mailFrom ??= this.usedUntil ?? round.time - 1;
    let moved = null; if (this.movesOut) { moved = moveIn(this); this.moving = true; }
    // Versions before 0.10 couldn't read posts with the newer kinds of action. So nothing from before
    // the switch can be pointed to after it, or a node that updated late would be missing some.
    if (this.playing(this.height + 1) && !this.bare && !this.pet && this.last) this.mailFrom = this.usedUntil;
    const fighting = this.fighting(this.height + 1), starting = fighting && (this.bare ? this.height + 1 === Math.max(this.fightFrom, this.playFrom, this.linkFrom, this.agreeFrom) : !this.battle), games = !this.bare;
    if (starting && this.last) this.mailFrom = this.usedUntil; // the same, for battle moves
    const fishing = games && this.fishing(this.height + 1);
    if (fishing && !this.fishDay && this.last) this.mailFrom = this.usedUntil; // and for casts
    const water = waters(this, this.height + 1), restocking = fishing && this.height + 1 === this.refishFrom;
    if (restocking && this.last) this.mailFrom = this.usedUntil; // and for the new bait
    const onBoard = this.refighting(this.height + 1), rematch = games && onBoard && this.height + 1 === this.refightFrom && !starting;
    if (rematch && this.last) this.mailFrom = this.usedUntil; // and for the new moves
    const lean = this.lean(this.height + 1), leaning = lean && this.height + 1 === this.leanFrom;
    if (leaning && this.last) this.mailFrom = this.usedUntil; // and for offers
    const apping = this.apping(this.height + 1);
    if (apping && this.last && !this.apping(this.height)) this.mailFrom = this.usedUntil; // and for apps
    if (this.last && this.stacked(this.height + 1) && !this.stacked(this.height)) this.mailFrom = this.usedUntil; // and for several actions in one post
    this.stepsLeft = BLOCK_STEPS; this.codes = []; this.clock_ = round.time;
    must(!lean || (Number.isSafeInteger(round.slot) && Number.isSafeInteger(round.shut) && /^\d{1,30}$/.test(round.lode)), `round ${round.id} was read by an older version`);
    const { elected, runner, standIns, nobody, checker, starts } = this.duties(round), linking = this.linking(this.height + 1);
    const agreeing = this.height + 1 >= this.agreeFrom, open = agreeing && this.open;
    this.posts.push(...posts);

    this.unlocking = this.unlocking.filter(([a, n, at]) => {
      if (BigInt(at) > BigInt(round.id)) return true;
      this.balances.set(a, this.balance(a) + n);
      return false;
    });

    const playing = this.playing(this.height + 1);
    if (games && playing && !this.pet) {
      this.pet = firstPup(this.height + 1);
      if (FIRST_SOCKS && !this.genesis.playFrom) this.socks.set(FIRST_SOCKS, 1);
    }
    if (starting) {
      if (games) this.battle = (onBoard ? newBattle : firstBattle.newBattle)(this.height + 1);
      for (const [a, n] of byKey(this.balances)) if (!this.claimed(a)) { this.balances.delete(a); if (n) this.await(a, n); }
    }
    if (rematch) this.battle = newBattle(this.height + 1, this.battle);
    this.happened = moved ? [moved] : [];
    if (leaning && games) keepBought(this);
    if (onBoard && games) openFarm(this, round, this.height + 1);
    const early = onBoard && games ? dawn(this, round, this.height + 1) : [];
    if (apping) early.push(...renew(this));
    if (fighting) this.hear(posts);
    const punished = linking ? posts.filter(p => p.type === 'proof').map(p => this.punish(p)).filter(Boolean) : [];

    // The block: the elected miner's if they posted one, else the first stand-in's who did.
    const parts = new Map();
    for (const p of this.posts) {
      if (swift || p.type !== 'block' || p.parts || p.round !== round.id || p.time < round.time || p.part >= MAX_PARTS) continue;
      if (p.by !== elected && !standIns.includes(p.by) && !open) continue;
      if (!parts.has(p.by)) parts.set(p.by, new Map());
      if (!parts.get(p.by).has(p.part) && verify(p.by, blockText(p, this.id), p.sig)) parts.get(p.by).set(p.part, p.ops);
    }
    const producer = swift ? made?.by ?? null : [elected, ...standIns].find(a => a && parts.get(a)?.size) ?? null;
    this.idle = producer || !agreeing ? 0 : this.idle + 1;
    const applied = [], moves = [], casts = [], plays = [];
    let turn = [], caught = [];
    // Battle moves and casts, straight from Solana. Only those posted before ORE closes count (see movesBy). Later ones are kept for the next block. One each, and cheap checks come first.
    const collect = (kind, price, fits, into) => {
      const by = this.movesBy(round), done = new Set();
      const sent = this.posts.filter(p => p.type === 'mail' && p.op.kind === kind && p.time <= by && p.time > this.mailFrom && p.time > round.time - MAIL_LIFE && fits(p.op));
      for (const { op } of sent.sort((a, b) => a.time - b.time || (a.op.sig < b.op.sig ? -1 : 1))) {
        if (FORGED.has(op) || done.has(op.from) || this.balance(op.from) + this.waitingSum(op.from) < price + this.fee) continue;
        try { this.apply(op); into.push(op); done.add(op.from); } catch (e) { if (e.message === 'bad signature') FORGED.add(op); }
      }
    };
    if (fighting && games) {
      const now = this.battle, picked = new Set(now.moves.map(([a]) => a));
      collect('move', movePrice(now), op => op.turn === now.turn && sideOf(op.from) === now.side && !picked.has(op.from), moves);
      turn = (onBoard ? fight : firstBattle.fight)(this, round, this.height + 1);
      if (onBoard) turn.push(...drops(this, round, moves));
    }
    if (fishing) {
      const h = this.height + 1;
      if (restocking) { caught = restock(this, round, h); startDeeds(this); }
      collect('cast', water.CAST_PRICE, op => op.block <= h && op.block + CAST_LIFE >= h, casts);
      caught.push(...water.reel(this, round, casts, h));
      if (onBoard) for (const e of caught) if (e.type === 'fish' && pantryFish(e.species) && !e.shiny) stockFish(this, e.address, e.species);
    }
    if (apping) {
      // Plays, straight from Solana like casts, so whoever makes the block can't leave out the ones that lost. Then this round decides them.
      const by = this.movesBy(round), h = this.height + 1, done = new Set();
      for (const { op } of this.posts.filter(p => p.type === 'mail' && p.op.kind === 'play' && p.time <= by && p.time > this.mailFrom && p.time > round.time - MAIL_LIFE && p.op.block <= h && p.op.block + PLAY_LIFE >= h).sort((a, b) => a.time - b.time || (a.op.sig < b.op.sig ? -1 : 1))) {
        const who = laneOf(op); if (FORGED.has(op) || done.has(who)) continue;
        try { this.apply(op); plays.push(op); done.add(who); } catch (e) { if (e.message === 'bad signature') FORGED.add(op); }
      }
      this.playSteps = BLOCK_STEPS - this.stepsLeft; this.stepsLeft = BLOCK_STEPS;
      early.push(...this.happened, ...wakeApps(this, round)); this.happened = [];
    }
    if (swift && producer) {
      const mail = new Map();
      for (const p of this.posts) {
        if (p.type !== 'mail' || p.time <= this.mailFrom || p.time <= deadline - MAIL_LIFE) continue;
        const key = opId(p.op), old = mail.get(key);
        if (!old || p.time < old.time || (p.time === old.time && p.op.sig < old.op.sig)) mail.set(key, p);
      }
      let ops = made.parts.flatMap(p => [...p.ops, ...p.refs.map(x => mail.get(x)?.op).filter(Boolean)]).filter(op => !LOOSE.includes(op.kind));
      // Again and again, in case some depend on later ones. Honest makers list them in a working order,
      // so a few times is plenty, and a block can't be arranged to keep every node busy for a minute.
      let tries = this.playing(this.height + 1) ? PASSES : Infinity;
      for (let before = -1; before !== applied.length && tries--;) {
        before = applied.length;
        ops = ops.filter(op => { try { this.apply(op); applied.push(op); return false; } catch { return true; } });
      }
    } else if (producer) {
      for (const [, ops] of [...parts.get(producer)].sort(([a], [b]) => a - b)) {
        for (const op of ops) try { this.apply(op); applied.push(op); } catch { /* invalid ops are skipped */ }
      }
    }

    applied.unshift(...moves, ...casts, ...plays);
    const events = [...early, ...this.happened, ...(playing && games ? live(this, this.height + 1) : [])];
    if (onBoard && games) events.push(...dusk(this, round, this.height + 1));
    this.happened = []; this.turning = null;
    if (fighting) events.push(...turn, ...((this.height + 1) % BUCKET ? [] : this.expire(this.height + 1)));
    events.push(...caught);
    if (playing && games && (this.height + 1) % MILESTONE === 0) tidyForum(this, this.height + 1);
    if (apping && (this.height + 1) % MILESTONE === 0) tidyParts(this);
    if (apping) reprice(this);
    this.stepsLeft = BLOCK_STEPS; this.codes = []; this.playSteps = 0; this.clock_ = 0;

    // Rewards: 10 FRONK per ORE created, split 6 / 2 / 2 / 2 (before linking, 8 / 2 / 2).
    const paid = []; // for display: [address, what for, amount]
    const pay = (address, what, amount, later) => paid.push([address, what, this.mint(address, amount, later)]);
    const fees = this.fees, toMaker = producer ? fees / 2n : 0n;
    if (fees) {
      if (producer) {
        this.balances.set(producer, this.balance(producer) + toMaker);
        paid.push([producer, 'fees', toMaker]);
      }
      this.supply -= fees - toMaker; // burned
      this.fees = 0n;
    }
    const reward = BigInt(round.minted) / ORE_PER_FRONKLE;
    const deployed = round.sol.reduce((n, s) => n + BigInt(s), 0n);
    if (deployed && !linking) for (const [a, sol] of round.miners) pay(a, 'mining', reward * 2n / 3n * BigInt(sol) / deployed);
    if (deployed && linking) {
      const miners = this.stacked(this.height + 1) ? mined(this, round.miners) : round.miners;
      // Miners with a working node share a bonus, but nobody's can be more than their normal share.
      const crew = new Map(this.crews.length === LOOKBACK ? this.crews[0] : []), total = miners.reduce((n, [a, sol]) => (crew.has(a) ? n + BigInt(sol) : n), 0n);
      for (const [a, sol] of miners) pay(a, 'mining', reward / 2n * BigInt(sol) / deployed, fighting && !this.claimed(a));
      if (total) for (const [a, sol] of miners) if (crew.has(a)) {
        const share = reward / 2n * BigInt(sol) / deployed, bonus = reward / 6n * BigInt(sol) / total;
        pay(a, 'bonus', bonus < share ? bonus : share);
      }
    }
    if (producer) pay(producer, 'block', reward / 6n);
    if (fighting) {
      // Whoever was first in turn and hasn't posted a block gets until the next round's block to show up.
      const [lead] = [...starts.keys()].filter(a => !this.away.has(a));
      this.lead = producer && lead && lead !== producer && !this.posts.some(p => this.heard(p, lead, round.id)) ? [lead, round.id] : null;
    }

    // Pay earlier checkers whose time is up, if their answer was right.
    const checked = [];
    this.checks = this.checks.filter(c => {
      if (c.deadline > deadline) return true;
      const ok = this.posts.some(p => p.type === 'check' && p.round === c.round && p.by === c.checker && p.time <= c.deadline
        && p.answer === c.answer && verify(p.by, checkText(p, this.id), p.sig));
      if (ok) pay(c.checker, 'check', BigInt(c.reward));
      checked.push({ round: c.round, checker: c.checker, ok });
      return false;
    });

    const settled = agreeing ? this.settle(deadline, pay, events) : [];
    if (agreeing) this.pot += reward / 6n;
    this.last = { id: round.id, time: round.time, rng: round.rng, ...(swift && { cut: deadline }), ...(onBoard && { record: recordOf(round, producer, applied, lean) }), ...(lean && { slot: round.slot }) };
    this.previous = this.fingerprint;
    this.height++; this.moving = false;
    const lockers = byKey(this.locked).filter(([a]) => !agreeing || this.active(a));
    if (agreeing) {
      this.history = [...this.history, lockers].slice(-LOOKBACK);
      if (linking) {
        for (const a of this.showed.keys()) if (this.height - this.showed.get(a) > FRESH) this.showed.delete(a);
        for (const k of this.guilty.keys()) if (Number(k.split(':')[1]) <= this.height - UNLOCK_ROUNDS) this.guilty.delete(k);
        for (const [a, b] of this.bench) if (this.height > Number(b.split('|')[0]) + UNLOCK_ROUNDS) this.bench.delete(a); // a clean day
        this.crews = [...this.crews, this.crew()].slice(-LOOKBACK);
      }
      this.fingerprint = this.seal();
      if (this.height % MILESTONE === 0) this.openVote();
    } else this.fingerprint = sha256(canonical({
      previous: this.previous, round: round.id, supply: this.supply.toString(),
      balances: byKey(this.balances).map(([a, n]) => [a, n.toString()]), nonces: byKey(this.nonces),
      locked: byKey(this.locked).map(([a, n]) => [a, n.toString()]), unlocking: this.unlocking.map(([a, n, at]) => [a, n.toString(), at]),
    })).toString('hex');
    if (checker) {
      this.checks.push({
        round: round.id, checker, answer: checkAnswer(this.fingerprint, checker), reward: (reward / 6n).toString(), deadline: round.time + timing.checkBy,
      });
    }
    if (!agreeing) this.history = [...this.history, lockers].slice(-LOOKBACK);
    this.posts = this.keep(this.posts);
    trimLogs(events);
    const block = {
      height: this.height, round: round.id, time: round.time, fingerprint: this.fingerprint, elected, ...(linking && { linking, runner, punished }), ...(playing && { events }), standIns, nobody, producer, checker, checked, settled, agreeing, open, paid, reward, fees, oreMinted: round.minted, ops: applied,
      miners: round.miners.length, winningSquare: round.winningSquare,
    };
    this.blocks = [...this.blocks, block].slice(-200);
    return block;
  }

  /** Posts that could still matter to a later round. */
  keep(posts) {
    const checks = new Set(this.checks.map(c => c.round)), votes = new Set(this.votes.map(v => v.height));
    return posts.filter(p => (p.type === 'proof' ? false : p.type === 'block' ? BigInt(p.round) > BigInt(this.last.id) && BigInt(p.round) <= BigInt(this.last.id) + 5n && (!p.big || this.big(this.heightOf(p.round))) // later ones can't be genuine yet
      : p.type === 'mail' ? this.mailFrom !== null && ((!p.together && p.op.kind !== 'pause') || this.stacked(this.height + 1)) && p.time > this.mailFrom && p.time > this.usedUntil - MAIL_LIFE
      : p.type === 'check' ? BigInt(p.round) > BigInt(this.last.id) || checks.has(p.round)
      : p.type === 'shares' || p.type === 'owners' ? votes.has(p.height) && sharesAt(this, p.height)
        : votes.has(p.height) || (p.height > this.height && p.height <= this.height + 2 * MILESTONE)));
  }

  /** Whether a post is somebody's own block for a round. */
  heard(p, by, round) { return p.type === 'block' && p.by === by && p.round === round && !!p.parts && (this.retelling || verify(by, swiftText(p, this.id, true), p.sig)); }
  /**
   * Notice who has gone quiet, and who is back. Being drawn and posting nothing at all, not even
   * late, marks a node as away. Any later block or checkpoint answer of theirs ends that.
   */
  hear(posts) {
    if (this.lead) {
      const [by, round] = this.lead;
      if (!posts.some(p => this.heard(p, by, round))) this.away.set(by, this.heightOf(round));
      this.lead = null;
    }
    for (const [by, since] of [...this.away]) {
      const back = p => (p.type === 'block' ? this.heightOf(p.round) > since && this.heightOf(p.round) <= this.height + 1 && this.heard(p, by, p.round)
        : p.type === 'agree' && p.by === by && p.height > since && p.height <= this.height && (this.retelling || verify(by, agreeText(p, this.id), p.sig)));
      if (!this.locked.has(by) || posts.some(back)) this.away.delete(by);
    }
  }

  /** A fingerprint of everything a node needs to carry on from here. */
  seal() {
    this.sealedPot = this.pot;
    this.sealedStake = this.stake;
    const { previous, height, last, supply, balances, nonces, locked, unlocking, history, pot, missed, retired, idle, votes, checks, mailFrom, names } = this;
    const games = !this.bare;
    const all = { previous, height, last, supply, balances, nonces, locked, unlocking, history, pot, missed, retired, idle, votes, checks, mailFrom, names, ...(this.linking(height) && { links: this.links, showed: this.showed, guilty: this.guilty, bench: this.bench, crews: this.crews, stake: this.stake }), ...(games && this.playing(height) && { pet: this.pet, feeders: this.feeders, graves: this.graves, socks: this.socks, forum: this.forum, postCount: this.postCount, tips: this.tips, flags: this.flags, wall: this.wall, artists: this.artists }), ...(this.fighting(height) && { waiting: this.waiting, away: this.away, lead: this.lead }), ...(games && this.fighting(height) && { battle: this.battle, fighters: this.fighters }), ...(games && this.fishing(height) && { fishDay: this.fishDay, fishPot: this.fishPot, fishCount: this.fishCount, anglers: this.anglers, tanks: this.tanks, scores: this.scores, records: this.records, hats: this.hats, seasons: this.seasons }), ...(games && this.refishing(height) && { veterans: this.veterans, icons: this.icons, deeds: this.deeds, seasonPot: this.seasonPot }), ...(games && this.refighting(height) && { calendar: this.calendar, sky: this.sky, farmDay: this.farmDay, farms: this.farms, stores: this.stores, yields: this.yields, oven: this.oven, harvestPot: this.harvestPot, growPot: this.growPot, stalls: this.stalls, stallCount: this.stallCount, bought: this.bought, auction: this.auction, wardrobe: this.wardrobe, worn: this.worn }), ...(games && this.lean(height) && { tenders: this.tenders }), ...(this.apping(height) && { apps: this.apps, appCode: this.appCode, appData: this.appData, appParts: this.appParts, appCount: this.appCount, stepsPrice: this.stepsPrice, plays: this.plays, ...(this.bare && { signs: this.signs }) }), ...(this.stacked(height) && { rosters: this.rosters }) };
    // Since REFIGHT_FROM the long lists only count by their own fingerprints.
    if (this.refighting(height)) for (const k of LONG) if (all[k]) { if (!(this[k] instanceof Book)) this[k] = new Book(this[k]); all[k] = this[k].print(this.stacked(height)); }
    return sha256(canonical(plain(all))).toString('hex');
  }

  /** Ask the lockers to agree on this block. They share the pot if two thirds of them do. */
  openVote() {
    const swift = this.swift(this.height);
    let weights = this.history.length === LOOKBACK ? this.history[0] : [];
    if (this.linking(this.height)) {
      // If every locker dropped out, say because Solana was down, ask all of them, or none could ever return.
      if (!this.history.at(-1).length) weights = byKey(this.locked);
      // The pot built up over ten rounds, so only FRONK that was locked the whole time counts.
      if (this.stake) {
        const then = new Map(this.stake);
        weights = weights.map(([a, n]) => [a, n < (then.get(a) ?? 0n) ? n : then.get(a) ?? 0n]).filter(([, n]) => n > 0n);
      }
      this.stake = byKey(this.locked);
    }
    if (weights.length) {
      this.votes = [...this.votes, {
        height: this.height, fingerprint: this.fingerprint, weights, pot: this.pot, makers: drawSeveral('fronk-maker', STAND_INS, this.last, weights),
        agreeBy: this.last.time + swift.agree, makeBy: this.last.time + swift.make,
      }];
    }
    this.pot = 0n;
  }

  settle(deadline, pay, shared) {
    const settled = [];
    this.votes = this.votes.filter(v => {
      if (v.makeBy > deadline) return true;
      const voters = new Set(v.weights.map(([a]) => a)), said = new Map(); // who posted a properly signed answer in time, and whether it was right
      for (const p of this.posts) {
        if (p.type !== 'agree' || p.height !== v.height || p.time > v.agreeBy || said.get(p.by)) continue;
        if (!voters.has(p.by) && !this.missed.has(p.by) && !this.benched(p.by)) continue; // nobody whose answer matters
        if (this.guilty.has(`${p.by}:${v.height}`)) continue; // signed something else as well
        if (this.retelling || verify(p.by, agreeText(p, this.id), p.sig)) said.set(p.by, p.answer === checkAnswer(v.fingerprint, p.by));
      }
      const signers = v.weights.filter(([a]) => said.get(a)), weigh = list => list.reduce((n, [, w]) => n + w, 0n);
      const total = weigh(v.weights), got = weigh(signers), agreed = got * 3n >= total * 2n;
      if (this.linking(this.height + 1)) {
        // Whoever has now missed three in a row sits out for 3 agreements, then 6, 12, and so on, so
        // nobody can keep dropping in and out to hold the others up. When half the network is gone
        // at once something bigger is wrong, and then nobody is blamed.
        const dropped = v.weights.filter(([a]) => !said.get(a) && (this.missed.get(a) ?? 0) === MISSES - 1);
        // Since LEAN_FROM only if the checkpoint failed for want of the missing ones: a short nap harms nobody.
        const needed = !this.lean(this.height + 1) || (!agreed && (got + weigh(v.weights.filter(([a]) => !said.has(a)))) * 3n >= total * 2n);
        if (needed && weigh(dropped) * 2n < total) for (const [a] of dropped) {
          const times = Number(this.bench.get(a)?.split('|')[1] ?? 0) + 1;
          this.bench.set(a, `${this.height + 1 + MISSES * MILESTONE * 2 ** Math.min(times - 1, 4)}|${times}`);
        }
      }
      for (const [a] of v.weights) if (said.get(a)) this.missed.delete(a); else this.missed.set(a, Math.min(MISSES, (this.missed.get(a) ?? 0) + 1));
      for (const a of [...this.missed.keys()]) if (said.get(a) || !this.locked.has(a)) this.missed.delete(a); // welcome back
      if (this.linking(this.height + 1)) for (const [a, right] of said) if (right && this.locked.has(a)) { this.showed.set(a, v.height); if (this.bare) this.signs.set(a, (this.signs.get(a) ?? 0) + 1); else if (this.refishing(this.height + 1)) addDeed(this, a, 2); }
      let maker = null;
      if (agreed) {
        for (const [a, w] of signers) pay(a, 'agree', v.pot * 3n / 4n * w / got);
        maker = v.makers.find(a => (!this.playing(this.height + 1) || said.get(a)) && this.posts.some(p => p.type === 'notice' && p.by === a && p.height === v.height && p.time <= v.makeBy && (this.retelling || verify(a, noticeText(p, this.id), p.sig)))) ?? null;
        if (maker) pay(maker, 'maker', v.pot / 4n);
        if (signers.length >= RETIRE_AT && signers.every(([, w]) => w * 3n <= got)) this.retired = true;
      }
      const against = weigh(v.weights.filter(([a]) => said.get(a) === false));
      shared?.push(...takeLists(this, v, this.posts, (p, words) => this.retelling || verify(p.by, words(p, this.id), p.sig)));
      settled.push({ height: v.height, agreed, percent: Number(got * 100n / total), signers: signers.length, lockers: v.weights.length, maker, absent: v.weights.filter(([a]) => !said.get(a)).map(([a]) => a), outvoted: against * 2n > total });
      return false;
    });
    return settled;
  }
}
