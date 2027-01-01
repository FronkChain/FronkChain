// FronkChain from the terminal. Every command asks the running node, the same way the wallet page
// does. They work in the window the node runs in (press Enter) and from any other one.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';

/** Names and posts come from strangers. Without this, one could hide text or move your cursor. */
/** What a cast costs: less in the pond, and in older games only without bait there. */
export const castFor = (f, spot, bait) => (f.cheap && !spot && (f.flat || !bait) ? f.cheap : f.price);
export const plain = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\u{e0000}-\u{e0fff}]/gu, '');
const short = a => `${a.slice(0, 4)}…${a.slice(-4)}`;
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
/** Casts from a fishing run pay their own way, but were ordered once, at the start. */
const orders = b => `${plural(b.ops, 'transaction')}${b.casts ? `, ${plural(b.casts, 'cast')}` : ''}`;
const placed = n => ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n - 1] ?? `${n}th`;
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** A trophy by its number, or by its name one of those that are only counted. */
const heldFish = (f, what) => f.tank?.find(x => String(x.id) === what) ?? (s => s && { id: -1 - s.id, name: s.name })(f.species?.find(x => x.more && slug(x.name) === slug(what))) ?? f.tank?.find(x => slug(x.name) === slug(what));
const num = s => Number(String(s).replaceAll(',', ''));
const person = p => (p ? p.name ?? short(p.address) : 'nobody');
const clock = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const time = n => { const h = n * 78 / 3600; return h < 1 ? plural(Math.max(1, Math.round(h * 60)), 'minute') : h < 48 ? plural(Math.round(h), 'hour') : plural(Math.round(h / 24), 'day'); };
const bar = (part, wide = 20) => { const n = Math.max(0, Math.min(wide, Math.round(part * wide))); return `[${'#'.repeat(n)}${'-'.repeat(wide - n)}]`; };
const SIDES = ['Red', 'Blue'];

const sentence = s => s.replace(/^./, c => c.toUpperCase()).replace(/([^.!?>\]])$/, '$1.');
class Oops extends Error {} // something to tell the person, as it is

/** The node only answers to whoever can read its data folder. */
let readKey = () => null;
export const keyFrom = f => { readKey = f; };
/** Ask the node on this computer. */
function call(port, path, body) {
  return new Promise((ok, fail) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/api/${path}`, method: body ? 'POST' : 'GET', headers: { host: `localhost:${port}`, 'x-fronk-key': readKey() ?? '', ...(body && { 'content-type': 'application/json' }) }, timeout: 60_000 }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', d => { text += d; }).on('end', () => {
        let j;
        try { j = JSON.parse(text); } catch { return fail(new Oops(`Something else is running on port ${port}, not FronkChain`)); }
        if (res.statusCode === 401) return fail(new Oops('Run this in the folder of the FronkChain that is running. If it uses --data, add the same --data here'));
        if (res.statusCode >= 400) fail(new Oops(sentence(j.error ?? 'That did not work'))); else ok(j);
      });
    });
    req.on('timeout', () => req.destroy(new Oops('The node did not answer. Try again')));
    req.on('error', e => fail(e.code === 'ECONNREFUSED' ? new Oops(`FronkChain isn’t running. Start it with: node fronk.js${port === 4040 ? '' : `\nLooked on port ${port}. Use --port if it runs on another one`}`) : e));
    req.end(body && JSON.stringify(body));
  });
}

/** name: [how to use it, what it does, a longer explanation]. In the order that help shows them. */
const HELP = {
  'Look around': {
    page: ['page', 'A link that opens the wallet page', 'Each browser needs this once. The code in it works on this device only, and changes each time\nFronkChain starts.'],
    status: ['status', 'How your node and the chain are doing'],
    balance: ['balance [who]', 'Your FRONK, or somebody else’s', 'Without a name it shows every wallet on this computer.\nWho can be a public name, a wallet of yours, a saved contact or an address.'],
    who: ['who <name or address>', 'Everything about somebody: FRONK, node, battle side, posts', 'Works for any Solana address, so ORE miners can see what is waiting for them.'],
    blocks: ['blocks [how many]', 'The newest blocks'],
    block: ['block <number>', 'What happened in one block'],
    leaderboard: ['leaderboard [held | locked | blocks | checkpoints]', 'The top ten'],
    news: ['news', 'Today’s Daily Fronk'],
    bell: ['bell', 'Replies, tips and FRONK you received'],
    watch: ['watch', 'Follow new blocks as they arrive', 'Shows who made each block, what you earned and what happened in the battle.\nPress Enter or Ctrl+C to stop watching.'],
  },
  'Your FRONK': {
    send: ['send <who> <amount>', 'Send FRONK', 'For example: send anna 5\nWho can be a public name, a wallet of yours, a saved contact or an address.\nIt shows you the full address and asks before sending.'],
    invite: ['invite [amount | back <number>]', 'Give a friend some FRONK to start with', 'For example: invite 5\nIt shows a message to send to a friend, with a code in it. The code is like cash: whoever uses it first gets the FRONK.\nOn its own it lists your invites. Until one is used, you can take it back: invite back 1'],
    code: ['code <code>', 'Use the code from an invite'],
    lock: ['lock <amount>', 'Lock FRONK to make blocks and earn from checkpoints'],
    unlock: ['unlock <amount>', 'Unlock it again. Takes about a day'],
    autolock: ['autolock [on | off] [amount]', 'Lock what you earn by itself', 'Only what a wallet earns from blocks and checkpoints. The rest of its FRONK is never touched.\nautolock on      locks each time you have earned 1 FRONK\nautolock on 25   waits until it is 25\nautolock off     leaves new rewards free to spend\nIt keeps 0.1 FRONK of the rewards free for fees.'],
    claim: ['claim', 'Claim what a wallet on this computer mined', 'For a wallet such as Phantom, use the page: Wallet, Link mining.'],
    update: ['update', 'Install the newest version', 'It’s downloaded from FronkChain’s GitHub page, checked against what the founder signed, and started. Your wallets stay.'],
    backup: ['backup [where]', 'Save all your wallets in one file, locked with a password', 'Where can be a folder or a file name. Without it, the file goes in your home folder.\nOn Android, try: backup ~/storage/downloads\nIf you forget the password, nobody can open the file.'],
    restore: ['restore <file>', 'Add the wallets from a backup', 'Turn FronkChain off on the old device first. A restored wallet can send right away,\nand starts signing after about 45 minutes, once no other device uses it.'],
    history: ['history [full | light | save | load] [file]', 'Keep every block since block 1, or only the newest', 'history          how far it is\nhistory full     collect and keep everything, in the background\nhistory light    keep the last 200 blocks, and delete the rest\nhistory save     put it all in one file, which you can give to anybody\nhistory load     read such a file. Every block in it is checked'],
    name: ['name <new name>', 'Claim a public name'],
  },
  'Join in': {
    fronk: ['fronk', 'How the pup is doing'],
    feed: ['feed', 'Feed him for 0.5 FRONK'],
    pack: ['pack [what] [how many]', 'Pack something for Fronk’s next trip', 'On its own it shows his bag and what you could pack. It goes with him and is gone for good.\nFor example: pack glowfin 5   or: pack golden-corn 2'],
    battle: ['battle [move]', 'See the battle, or play a move', 'battle on its own shows the monsters and the moves you can play.\nThen for example: battle rock-bite   (or its number: battle 2)'],
    fish: ['fish', 'Your rod, the water today and the daily pot'],
    cast: ['cast [spot] [square] [wide] [worm | lure] [x2 to x300]', 'Cast your line', 'Spots are pond, river, lake, sea and trench. Without one it uses the best your rod can reach.\nThe square is 1 to 25 on the ORE board. If ORE lands on yours, a fish always bites.\nAdd wide to take the squares around it too. Add worm, lure or both to use them.\nAdd x2 to x300 to cast that many times, one block after another. It’s one signature, paid ahead, and it goes on by itself. Bait that runs out is left off.\nStop early with: cast stop\nFor example: cast river 13 wide worm x5'],
    rod: ['rod', 'Buy the next fishing rod'],
    bait: ['bait <worms | spot> <how many>', 'Buy worms, or lures for one spot', 'Worms bring more bites everywhere. A lure brings better fish in its own spot.\nWithout anything it shows what you have and what they cost.\nFor example: bait worms 10, or bait river 5 for river lures'],
    farm: ['farm', 'Your fields, your barn and the harvest pot'],
    plant: ['plant <crop> [how many] [field number]', 'Bring in what’s ripe and plant again', 'Everything ripe is harvested first. Without a number it fills the whole field.\nFor example: plant carrot   or: plant corn 10 2'],
    harvest: ['harvest', 'Bring in everything that’s ripe'],
    rentfield: ['rentfield <field number>', 'Rent an extra field for a week'],
    cook: ['cook <crop> <crop> <crop> [with <fish>]', 'Cook a meal for Fronk', 'On its own it shows what he craves and what you have.\nFor example: cook carrot carrot corn with mud carp   (add golden for a golden crop: cook golden-corn corn corn)'],
    ranch: ['ranch [egg | hatch | release | feed | play | train | little | race | arena | name | bed | wake | cook | medicine | cup | goodbye] ...', 'Your fronklings', 'ranch on its own shows them, with a number for each pen, and what they can eat.\nranch egg                         get a wild egg\nranch hatch                       hatch your first egg, or ranch hatch 12\nranch feed 1 carrot               feed the one in pen 1\nranch play 1                      play with it\nranch train 1 speed hard          speed, swimming, flying, power, guard or wits\nranch little 1                    a little race, once a day until it’s three days old\nranch race 1                      enter the next race\nranch arena 1 strike trick block strike trick block\nranch name 1 Biscuit\nranch bed 1                       asleep it recovers faster. Then: ranch wake 1\nranch cook 1 mud-carp carrot potato corn\n                                  a warm meal, once a day\nranch medicine 1 mud-carp corn    a fish, and the crop you want to try\nranch cup                         the championship on the season’s last day, and who goes for you\nranch cup 1 strike trick block strike trick block\n                                  send the one in pen 1, with this plan\nranch goodbye 1                   when its thirty days are over'],
    market: ['market', 'What’s for sale'],
    buy: ['buy <number> [how many]', 'Buy something on the market'],
    sell: ['sell fish <name> <price> <how many>, sell golden <crop> <price> <how many> or sell hat <number> <price>', 'Put something up for sale', 'The price is for one of them. A small part is destroyed from your side, and as much from the buyer’s'],
    unsell: ['unsell <number>', 'Take something back from the market'],
    offer: ['offer <number> <amount>', 'Offer less than what something on the market costs', 'It’s set aside until the seller accepts. It comes back if you take it back, somebody else gets it, or after three days.\nFor example: offer 12 40'],
    unoffer: ['unoffer <number>', 'Take your offer back'],
    offers: ['offers', 'Offers you made, and what others offer you'],
    accept: ['accept <number> [which offer]', 'Sell something to whoever offered', 'Without a second number it takes the best offer.'],
    auction: ['auction [amount]', 'See today’s hat, or bid on it', 'The highest bid is destroyed. Everybody else gets theirs back.'],
    hat: ['hat [number]', 'Your hats, or put one on', 'hat 0 takes it off'],
    icon: ['icon [number]', 'What shows next to your name', 'On its own it lists what you can wear. Then for example: icon 1'],
    picture: ['picture [number | hog number | off]', 'Your Hard Hat or hog as your picture', 'On its own it lists those in your wallet. Then for example: picture 316, or picture hog 728'],
    givefish: ['givefish <fish number or name> <who>', 'Give away a trophy fish', 'By number: the one on display. By name: one of those that are only counted.'],
    release: ['release <fish number or name>', 'Let a trophy fish go, to make room', 'It’s gone for good.'],
    forum: ['forum [topic number] [all]', 'List the topics, or read one', 'Posts that lockers flagged are hidden, with the names of who flagged them.\nAdd all to read them anyway: forum all, or forum 5 all'],
    post: ['post <text>', 'Start a topic for 1 FRONK'],
    reply: ['reply <topic number> <text>', 'Reply to a topic for 0.25 FRONK'],
    tip: ['tip <post number> <amount>', 'Tip whoever wrote a post'],
  },
  'Build apps': {
    apps: ['apps', 'Every app on the chain'],
    openfronkonomy: ['openfronkonomy', 'Put Fronkonomy on a chain that doesn’t have it yet', 'Only the founder of the chain can. It costs about 90 FRONK, of which the app keeps 60 to run on.'],
    publish: ['publish <file.wasm> <fixed | updatable> [app number]', 'Put your app on the chain, or update it', 'Fixed means nobody can ever change it, not even you. Updatable means you can,\nand everybody sees that. An update counts about a day after you publish it.\nFor example: publish builders/out/guestbook.wasm fixed\nTo update app 5:  publish builders/out/guestbook.wasm updatable 5\nThe guide is in builders/README.md'],
    use: ['use <app number> <text> [FRONK]', 'Use an app: send it a text, and FRONK if it wants some', 'A text can be up to 570 bytes. Put it in quotes if it has spaces.\nFor example: use 1 "Hello from me" 0.1'],
    sendfile: ['sendfile <app number> <file> [FRONK]', 'Send an app a whole file, in as many calls as it takes', 'You say yes once. Every 562 bytes are one call and cost the usual fee, up to 100 calls.\nFor example: sendfile 1 article.txt\nFRONK goes along with the first piece: sendfile 1 article.txt 2\nIf it stops halfway, it says how to go on, such as: sendfile 1 article.txt --piece 8\nThe app has to know how to put the pieces together: see builders/README.md'],
    pause: ['pause <app number>', 'Stop your own updatable app right away, for up to three days', 'For emergencies: nobody can use it, and nothing in it can move, not even to people who want\ntheir FRONK back. Let it go on with: resume <app number>\nIt goes on by itself after 3,300 blocks. You can pause it again 10,000 blocks after the last time began.'],
    resume: ['resume <app number>', 'Let your paused app go on'],
  },
};
const ALL = Object.assign({}, ...Object.values(HELP));
const ALIAS = { '?': 'help', look: 'who', find: 'who', top: 'leaderboard', wallet: 'balance', wallets: 'balance', fight: 'battle', fishing: 'fish', pet: 'fronk', paper: 'news', notices: 'bell', topics: 'forum', info: 'status' };
export const isCommand = w => w === 'help' || Object.hasOwn(ALL, w) || Object.hasOwn(ALIAS, w);

const hooked = x => (x.name ? `${x.name}, ${x.size}, ${x.points.toLocaleString('en-US')} points${x.boon ? ', on ORE’s square' : ''}${x.record || x.first ? '. A record!' : ''}` : x.junk ? x.junk : 'nothing bit');
function help(io, what) {
  const lead = io.inside ? '' : 'node fronk.js ';
  if (what) {
    const w = ALIAS[what] ?? what;
    if (!Object.hasOwn(ALL, w)) throw new Oops(`There is no command called ${what}. Type ${lead}help to see them all`);
    const [use, does, more] = ALL[w];
    io.say(`${lead}${use}`); io.say(`  ${does}`);
    for (const l of (more ?? '').split('\n').filter(Boolean)) io.say(`  ${l}`);
    return;
  }
  for (const [group, list] of Object.entries(HELP)) {
    io.say(''); io.say(group);
    for (const [use, does] of Object.values(list)) if (use.length > 26) { io.say(`  ${use}`); io.say(`  ${' '.repeat(26)}  ${does}`); } else io.say(`  ${use.padEnd(26)}  ${does}`);
  }
  io.say('');
  if (io.inside) { io.say('This window'); io.say(`  ${'exit'.padEnd(26)}  Back to the list of blocks`); io.say(`  ${'quit'.padEnd(26)}  Stop FronkChain`); io.say(''); }
  io.say(`More about one of them: ${lead}help battle`);
  io.say('Add --from "wallet name" to use another wallet, or --yes to skip the question.');
  if (!io.inside) io.say('FronkChain has to be running. You can also press Enter in its own window and type commands there.');
}

export const FILE_PIECE = 562, FILE_PIECES = 100;
/** A file as calls to an app. Each starts with 8 bytes: which file (the start of its SHA-256), which piece from 1, and how many there are. */
export function cutFile(b) {
  const n = Math.ceil(b.length / FILE_PIECE), id = createHash('sha256').update(b).digest().subarray(0, 4);
  return Array.from({ length: n }, (_, i) => { const head = Buffer.alloc(4); head.writeUInt16LE(i + 1, 0); head.writeUInt16LE(n, 2); return Buffer.concat([id, head, b.subarray(i * FILE_PIECE, (i + 1) * FILE_PIECE)]); });
}

/** Split what somebody typed, keeping "quoted parts" together. */
export const words = line => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);

/** Do one command. `io` has say(line), ask(question) -> whether they agreed, or null if nobody can answer, and stopped() -> a promise. */
export async function perform(argv, port, io) {
  const args = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--yes' || argv[i] === '-y') opts.yes = true;
    else if (argv[i] === '--from') { opts.from = argv[++i]; if (!opts.from) throw new Oops('Which wallet? For example: --from "My wallet"'); }
    else if (argv[i] === '--piece') opts.piece = argv[++i];
    else if (argv[i] === '--port' || argv[i] === '--data') i++;
    else args.push(argv[i]);
  }
  const typed = (args.shift() ?? 'help').toLowerCase(), cmd = ALIAS[typed] ?? typed;
  if (cmd === 'help') return help(io, args[0]?.toLowerCase());
  if (!Object.hasOwn(ALL, cmd)) throw new Oops(`There is no command called ${typed}. Type help to see them all`);
  const { say } = io;
  if (cmd === 'page') { const { link, code } = await call(port, 'link'); say(link); return say(`If the page asks for a code: ${code}`); }
  const get = path => call(port, path), use = () => { throw new Oops(`Use it like this: ${io.inside ? '' : 'node fronk.js '}${ALL[cmd][0]}`); };
  const count = x => { const n = Number(x); if (!Number.isInteger(n) || n < 1) use(); return n; };
  const amount = x => { if (!/^\d[\d,]*(\.\d{1,6})?$/.test(x ?? '') || !num(x)) use(); return x.replaceAll(',', ''); };
  const state = await get('state'), own = state.wallets.filter(w => !w.outside);
  const pick = opts.from ? own.find(w => [w.name, w.publicName, w.address].some(n => n && n.toLowerCase() === opts.from.toLowerCase())) : own[0];
  if (!pick) throw new Oops(`You have no wallet called ${opts.from} on this computer`);
  if (state.status.catchingUp) say(`Still catching up, so this may be out of date. ${state.status.message}`);

  /** Say what is about to happen, ask, and do it. */
  const act = async (what, body, done) => {
    if (state.password.needed) throw new Oops(`Your wallets are locked. Type your password on the page first: http://localhost:${port}`);
    say(`${what}${own.length > 1 ? `, from ${pick.name}` : ''}.`);
    if (!opts.yes) {
      const yes = await io.ask('Go ahead? (y/n) ');
      if (yes === null) throw new Oops('Nobody is here to say yes. Add --yes to do it without asking');
      if (!yes) return say('Nothing was sent.');
    }
    await call(port, 'act', { from: pick.address, ...body });
    say(done);
  };
  const secret = async q => { const p = await io.secret(q); if (p === null) throw new Oops('This needs somebody to type a password'); return p; };
  const home = p => p.replace(/^~(?=$|[\\/])/, os.homedir());
  const soon = 'It’s on its way, and should be in a block in a minute or two.', fee = `plus a ${state.fee} fee`;
  const find = async who => get(`resolve?name=${encodeURIComponent(who)}`);
  const table = rows => { const wide = rows[0]?.map((_, i) => Math.max(...rows.map(r => plain(r[i]).length))) ?? []; for (const r of rows) say(`  ${r.map((c, i) => plain(c).padEnd(wide[i])).join('  ').trimEnd()}`); };
  const played = e => e.draw ? `ORE landed on ${e.tile + 1}, so ${e.monster} came in for ${SIDES[e.side]}` : `${e.monster} used ${e.move}${e.tiles ? `${e.tile === null ? '' : `, ORE landed on ${e.tile + 1}`}${!e.hit ? ', and it missed' : e.damage ? `, a ${e.lit ? 'full' : 'weak'} hit on ${e.foe} for ${e.damage}${e.healed ? `, and it healed ${e.healed}` : ''}` : e.healed ? `, and it healed ${e.healed}` : ''}${e.did ? `. ${e.did}` : ''}` : e.hit ? (e.damage ? ` on ${e.foe} for ${e.damage}${e.crit ? ', a critical hit' : ''}` : '') : ', and missed'}${e.fainted.length ? `. ${e.fainted.join(' and ')} fainted` : ''}`;

  if (cmd === 'status') {
    const p = state.progress, n = state.network;
    say(`FronkChain ${state.version}, block ${state.height}. ${sentence(state.status.message)}`);
    if (p) say(`Next block: ${p.next.left == null ? 'waiting for its ORE round' : `in about ${Math.ceil(p.next.left)} seconds`}`);
    say(`People running the network: ${n.lockers}`);
    if (n.last) say(`Last checkpoint: block ${n.last.height}, ${n.last.percent}% ${n.last.agreed ? 'agreed' : 'agreed, which was not enough'}`);
    for (const w of own) if (w.presence) say(`${w.name}: ${w.locked} FRONK locked, ${w.presence.benched ? `sitting out until block ${w.presence.benched}` : w.presence.on ? 'taking part' : 'not drawn right now, back once it signs a checkpoint'}`);
    if (state.postage.sol != null) say(`Fuel, test SOL for posting: ${state.postage.sol.toFixed(4)}`);
    if (state.update) say(state.update.late ? `UPDATE NOW: version ${state.update.version} was needed from block ${state.update.before}, so these balances may be wrong` : `Version ${state.update.version} is out${state.update.before ? `. You need it before block ${state.update.before}, in about ${time(state.update.left)}` : ''}`);
    if (state.update) say(`  The real zip has this SHA-256: ${state.update.file}`);
    for (const w of own) if (w.paused) say(w.paused.why === 'twin' ? `${w.name} is being used by another device, so this one doesn’t sign with it. Turn FronkChain off on one of them, then choose here on the page` : `${w.name} was restored, and starts signing around block ${w.paused.until}`);
    if (state.backup.missing.length) say(`Not backed up: ${state.backup.missing.join(', ')}. Type backup`);
    if (state.fightFrom) say(`The battle starts at block ${state.fightFrom}`);
    say(`The wallet page: http://localhost:${port}   (type page if it asks for a code)`);
  } else if (cmd === 'balance' && !args.length) {
    for (const w of own) say(`${w.name}: ${w.available} FRONK${[w.locked !== '0' && `${w.locked} locked`, w.arriving !== '0' && `${w.arriving} arriving`, w.unlocking !== '0' && `${w.unlocking} unlocking`, w.waiting !== '0' && `${w.waiting} to claim (type claim)`].filter(Boolean).map(x => `, ${x}`).join('')}`);
  } else if (cmd === 'balance' || cmd === 'who') {
    if (!args.length) use();
    const at = (await find(args.join(' '))).address, a = await get(`address?address=${at}`);
    say(`${a.publicName ?? a.name ?? a.contact ?? short(at)}  ${at}`);
    say(`  FRONK: ${a.balance}${a.locked !== '0' ? `, and ${a.locked} locked` : ''}`);
    if (a.waiting.total !== '0') say(`  Waiting to be claimed: ${a.waiting.total}. The oldest part expires in about ${time(a.waiting.parts[0].left)}`);
    if (cmd === 'who') {
      if (a.presence) say(`  Node: ${a.presence.benched ? `left out until block ${a.presence.benched}` : a.presence.away != null ? 'seems to be offline' : a.presence.recent ? 'online' : 'hasn’t signed lately'}`);
      say(`  Last ${plural(a.recent, 'block')}: made ${a.blocks}, signed ${plural(a.signed, 'checkpoint')}`);
      say(`  Battle: ${a.side}, ${plural(a.fought[0], 'move')}, ${plural(a.fought[1], 'knockout')}`);
      say(`  Forum posts: ${a.posts}. Squares on the wall: ${a.pixels}. Meals for this pup: ${a.meals}${a.socks ? `. Alpaca socks no. ${a.socks}` : ''}${a.hat ? `. Hard hat no. ${a.hat}` : ''}`);
      const won = a.badges.filter(b => b.got);
      say(`  Achievements: ${won.length} of ${a.badges.length}${won.length ? `. ${won.map(b => b.name).join(', ')}` : ''}`);
    }
  } else if (cmd === 'blocks') {
    const list = (await get('blocks')).slice(0, Math.min(200, args[0] ? count(args[0]) : 10));
    if (!list.length) say('No blocks yet.');
    table(list.map(b => [b.height, clock(b.time), b.producer ? b.producerName ?? short(b.producer) : 'nobody made it', b.light ? 'still being checked' : `${orders(b)}${b.pots.length ? ', pot paid out' : ''}`]));
  } else if (cmd === 'block') {
    const b = await get(`block?height=${count(args[0])}`), verb = { transfer: 'sent', lock: 'locked', unlock: 'unlocked', name: 'claimed the name', link: 'linked to a node', unlink: 'removed a link', feed: 'fed the pup', christen: 'named the pup', post: 'wrote on the forum', tip: 'tipped', flag: 'changed a flag', paint: 'painted on the wall', move: 'sent a battle move', cast: 'cast a line', casts: 'started casts in a row', nocast: 'stopped their casts in a row', egg: 'got a wild egg', hatch: 'hatched an egg', nourish: 'fed a fronkling', cuddle: 'played with a fronkling', drill: 'trained a fronkling', callit: 'named a fronkling', race: 'entered a race', fight: 'entered the arena', goodbye: 'said goodbye to a fronkling', call: 'used an app', play: 'used an app', pause: 'paused an app or let it go on', heap: 'filled their compost heap', order: 'filled a farm order', help: 'watered a neighbor’s farm', putup: 'put something up at their farm', gift: 'gave crops to the town', upload: 'put an app on the chain', icon: 'picked an icon', face: 'changed their picture', champion: 'sent a fronkling to the championship', rod: 'bought a better rod', bait: 'bought bait', givefish: 'gave a fish away', bed: 'put a fronkling to bed', warmmeal: 'cooked for a fronkling', medicine: 'gave a fronkling medicine', setfree: 'gave an egg back to the wild', little: 'let a little one race', farm: 'worked on the farm', compost: 'composted a field', rent: 'rented a field', cook: 'cooked for Fronk', sell: 'put something up for sale', unsell: 'took something off the market', buy: 'bought on the market', bid: 'bid on a hat', wear: 'changed hats', offer: 'made an offer', unoffer: 'took an offer back', accept: 'accepted an offer', release: 'released a fish' };
    say(`Block ${b.height}, ${new Date(b.time * 1000).toLocaleString()}, ORE round ${b.round}`);
    if (b.loose) say('  From a copy that was posted at the time. This node hasn’t checked it against everything since');
    say(`  Made by ${person(b.producer)}`);
    say(`  ${b.split.miners.paid} FRONK to ${plural(b.split.miners.count, 'miner')}, ${b.split.producer.paid} to the block maker`);
    for (const o of b.ops) say(`  ${person(o.from)} ${verb[o.kind] ?? o.kind}${o.claimed ? ` ${o.claimed}` : ''}${o.amount !== '0' && o.kind !== 'name' ? ` ${o.amount} FRONK` : ''}${o.to && ['transfer', 'tip', 'link', 'givefish'].includes(o.kind) ? ` to ${person(o.to)}` : ''}`);
    if (!b.ops.length && b.later) say(`  Nothing new was ordered. ${plural(b.later, 'cast')} came from fishing runs that started earlier`);
    if (b.fees !== '0') {
      const parts = [b.feesOps !== '0' && `${b.feesOps} for ${b.ops.length ? plural(b.ops.length, 'transaction') : 'orders the games turned down'}`, b.later && `${b.feesCasts} for ${plural(b.later, 'cast')} from fishing runs`, b.ran !== '0' && `${b.ran} the games paid to run`].filter(Boolean);
      say(`  Fees: ${b.fees} FRONK, half to the block maker and half destroyed`); for (const x of parts) say(`    ${x}`);
    }
    say(`  Fingerprint ${b.fingerprint.slice(0, 8)}`);
  } else if (cmd === 'leaderboard') {
    const k = (args[0] ?? 'held').toLowerCase(), l = await get('leaderboard');
    if (!['held', 'locked', 'blocks', 'checkpoints'].includes(k)) use();
    say({ held: 'FRONK held', locked: 'FRONK locked', blocks: `Blocks made in the last ${l.recent}`, checkpoints: `Checkpoints signed in the last ${l.recent} blocks` }[k]);
    table(l[k].rows.slice(0, 10).map(r => [r.rank, r.name ?? short(r.address), r.amount, `${r.yours ? 'yours' : ''}`]));
  } else if (cmd === 'news') {
    const n = await get('news');
    await call(port, 'seen', { what: n.no === n.newest ? 'headline' : 'news' });
    say(`THE DAILY FRONK, ${new Date(n.no * 86_400_000).toLocaleDateString([], { timeZone: 'UTC', dateStyle: 'long' })}, blocks ${n.from} to ${n.to}${n.printing ? ', still being written' : ''}`);
    if (n.pet) say(`  ${n.pet.name} is ${n.pet.food}% full and had ${plural(n.meals, 'meal')}`);
    for (const d of n.died) say(`  ${d.name} died at block ${d.h}`);
    if (n.battle) say(`  Battle: Red ${n.battle.ko[0]}, Blue ${n.battle.ko[1]}. Overall ${n.battle.total[0]} to ${n.battle.total[1]}`);
    if (n.fishing?.best) say(`  Fishing: ${plural(n.fishing.catches, 'fish', 'fish')} caught. The best was ${person(n.fishing.best.by)}’s ${n.fishing.best.fish}, ${n.fishing.best.size}`);
    for (const x of n.fishing?.legends ?? []) say(`    Legendary: ${x.fish}, ${x.size}, by ${person(x.by)}`);
    say(`  Forum: ${plural(n.posts, 'new post')}${n.talked ? `. Most talked about: "${n.talked.text.slice(0, 80)}" (forum ${n.talked.id})` : ''}`);
    if (n.names.length) say(`  New names: ${n.names.slice(0, 8).map(x => x.as).join(', ')}`);
    say(`  ${n.made} FRONK created, ${plural(n.sent, 'transfer')}, ${plural(n.pixels, 'square')} painted${n.missed ? `, ${plural(n.missed, 'round')} without a block` : ''}`);
    if (n.makers.length) say(`  Most blocks: ${n.makers.map(m => `${person(m)} ${m.n}`).join(', ')}`);
  } else if (cmd === 'bell') {
    const l = await get('notices');
    if (!l.length) say('Nothing yet. Replies, tips and FRONK people send you show up here.');
    for (const x of l.slice(0, 20)) say(`${x.fresh ? '* ' : '  '}${{ mention: () => `${person(x.from)} mentioned you: ${x.text} (forum ${x.topic})`, reply: () => `${person(x.from)} replied: ${x.text} (forum ${x.topic})`, tip: () => `${person(x.from)} tipped you ${x.amount} FRONK`, transfer: () => `${person(x.from)} sent you ${x.amount} FRONK`, fishpot: () => (x.fish ? `Catch of the day: ${x.fish}, ${x.size}. It won ${x.amount} FRONK` : `You won the fishing pot, with a ${x.chance}% chance: ${x.amount} FRONK`), givefish: () => `${person(x.from)} gave you a trophy fish`, seasonpot: () => `Season ${x.no}: ${person(x.to)} came ${placed(x.place)} and won ${x.amount} FRONK`, extinct: () => `${person(x.to)} helped fish the water empty. See the profile for the achievement`, hat: () => `You caught HHC! Hard hat no. ${x.no} is yours to keep`, socks: () => `You earned alpaca socks, pair no. ${x.no}`, ko: () => `Your move with ${x.monster} knocked out ${x.foe}`, quiet: () => `${x.name ?? short(x.address)} missed a turn or a checkpoint. Keep this node running`, invited: () => `${x.by ? person(x.by) : 'Somebody'} used your invite and got ${x.amount} FRONK`, hatched: () => `${x.name} hatched: a ${x.shiny ? 'shiny ' : ''}${x.what}`, egg: () => 'There was an egg on your hook. It’s in your nest on the ranch', castsdone: () => (x.why ? `Your casts stopped after ${x.landed} of ${x.of}: ${x.why}` : `Your ${x.of} casts are done: ${plural(x.fish, 'fish', 'fish')}${x.best ? `, the best was a ${x.best}` : ''}`), covered: () => `${person(x.by)} painted over ${plural(x.n, 'square')} of yours on the wall`, turn: () => `It's your side's turn in the battle: ${x.monster} against ${x.foe}`, catch: () => `You caught ${x.fish}, ${x.size}`, golden: () => `One of your crops turned out golden: ${x.what}`, harvestpot: () => `You won the harvest pot: ${x.amount} FRONK`, growpot: () => `Season ${x.no} on the farm: you came ${placed(x.place)} and won ${x.amount} FRONK`, sold: () => `${person(x.by)} bought your ${x.what}. You got ${x.amount} FRONK`, bought: () => `${x.what} is yours. You paid ${x.amount} FRONK, and it's in your ${x.put}`, outbid: () => `${person(x.by)} bid ${x.bid} FRONK on hat no. ${x.no}. Your ${x.amount} FRONK came back`, hatsoon: () => `The hat auction ends in about ${Math.max(1, Math.round((x.ends - Date.now() / 1000) / 60))} minutes. Hat no. ${x.no} ${x.leading ? `is yours for ${x.bid} FRONK if nobody bids more` : x.leader ? `is at ${x.bid} FRONK, bid by ${person(x.leader)}. Bid ${x.least} or more: auction ${x.least}` : `has no bids yet. Bid ${x.least} or more: auction ${x.least}`}`, newhat: () => `Hat no. ${x.no} is yours, for ${x.amount} FRONK: ${x.what}`, blessed: () => `Fronk loved your ${x.what} and blessed the ${x.side ? 'Blue' : 'Red'} team` }[x.kind]?.() ?? 'Something new. Open the page to read it'}${x.time ? `, block ${x.height}` : ''}`);
    await call(port, 'seen', { what: 'bell' });
  } else if (cmd === 'watch') {
    say(`Watching from block ${state.height}. Press ${io.inside ? 'Enter' : 'Ctrl+C'} to stop.`);
    let at = state.height, stop = false, down = false;
    const over = io.stopped().then(() => { stop = true; });
    while (!stop) {
      await Promise.race([over, new Promise(r => setTimeout(r, 2000))]);
      if (stop) break;
      try {
        const fresh = (await get('blocks')).filter(b => b.height > at && !b.light).reverse();
        if (down) { say('The node is back.'); down = false; }
        for (const b of fresh) {
          const d = await get(`block?height=${b.height}`), b2 = d.miners.filter(m => own.some(w => w.address === m.address)).reduce((n, m) => n + num(m.amount), 0) + (own.some(w => w.address === b.producer) ? num(d.split.producer.paid) + num(d.feeToMaker) : 0);
          say(`Block ${b.height}, ${clock(b.time)}: ${b.producer ? `made by ${b.producerName ?? short(b.producer)}` : 'nobody made it'}, ${orders(b)}${b2 ? `, you earned ${b2.toLocaleString('en-US', { maximumFractionDigits: 6 })} FRONK` : ''}${b.pots.length ? ', pot paid out' : ''}`);
          at = b.height;
        }
        if (fresh.length && !state.fightFrom) for (const e of (await get('battle')).log?.filter(e => fresh.some(b => b.height === e.height)).reverse() ?? []) say(`  Battle: ${played(e)}`);
      } catch (e) { if (!down) say(e.message); down = true; }
    }
  } else if (cmd === 'send') {
    if (args.length < 2) use();
    const n = amount(args.pop()), to = await find(args.join(' '));
    await act(`Send ${n} FRONK to ${to.name ? `${to.name}, ` : ''}${to.address}, ${fee}`, { kind: 'transfer', to: to.address, amount: n }, soon);
  } else if (cmd === 'invite') {
    const l = state.invites.sent, word = args[0]?.toLowerCase();
    if (!word) return l.length ? table(l.map((x, i) => [i + 1, `${x.amount} FRONK`, { used: `used${x.by ? ` by ${x.by.name ?? short(x.by.address)}` : ''}`, back: 'taken back', never: 'never left your wallet' }[x.over] ?? (x.back ? 'on its way back' : 'not used yet')])) : say('No invites yet. For example: invite 5');
    if (word === 'back') { const x = l[count(args[1]) - 1]; if (!x) use(); await call(port, 'invite/back', { address: x.address }); return say(`${x.amount} FRONK are on their way back.`); }
    const n = amount(args[0]); say(`Put ${n} FRONK in an invite, plus two ${state.fee} fees.`);
    if (!opts.yes) { const yes = await io.ask('Go ahead? (y/n) '); if (yes === null) throw new Oops('Nobody is here to say yes. Add --yes to do it without asking'); if (!yes) return say('Nothing was sent.'); }
    const x = await call(port, 'invite', { from: pick.address, amount: n });
    say(`Send this to one friend, in private. Whoever uses the code first gets the FRONK.\n\nHere are ${x.amount} FRONK for you, to try FronkChain.\nDownload it: ${state.download}\nPaste this code when it asks who invited you: ${x.code}`);
  } else if (cmd === 'code') {
    if (!args.length) use();
    await call(port, 'invite/use', { code: args.join(' '), to: pick.address }); say('Got it. The FRONK move to your wallet as soon as this node has caught up. To see them: balance');
  } else if (cmd === 'lock' || cmd === 'unlock') {
    const n = amount(args[0]);
    await act(cmd === 'lock' ? `Lock ${n} FRONK, ${fee}` : `Unlock ${n} FRONK, with a ${state.fee} fee taken out of it. It’s yours to spend about a day later`, { kind: cmd, amount: n }, soon);
  } else if (cmd === 'update') {
    const u = (await get('state')).update; if (!u) return say('You have the newest version.');
    if (!u.one) return say(`Version ${u.version} is out, but it can’t be installed from here${u.byHand ? `: ${u.byHand}` : ''}. Get it at ${u.link}`);
    await call(port, 'upgrade', {}); say(`Getting version ${u.version}. FronkChain starts again by itself in a minute or two.`);
  } else if (cmd === 'autolock') {
    const word = args[0]?.toLowerCase(), show = w => { const a = w.autolock; say(`${w.name}: ${a.on ? `on, locks each time it has earned ${a.at} FRONK. ${a.sent ? `A lock is on its way, and ${a.earned} counts toward the next one` : `${a.earned} earned so far`}${w.locked === '0' ? '. Paused until it has FRONK locked' : ''}` : 'off'}`); };
    if (!word) { for (const w of own) show(w); return say('Change it with: autolock on, autolock on 25, or autolock off'); }
    if (!['on', 'off'].includes(word) || (word === 'off' && args.length > 1)) use();
    await call(port, 'autolock', { address: pick.address, on: word === 'on', ...(args[1] && { at: amount(args[1]) }) });
    show((await get('state')).wallets.find(w => w.address === pick.address));
  } else if (cmd === 'history') {
    const word = args.shift()?.toLowerCase(), h = state.history, mb = n => (n < 1e5 ? 'less than 1 MB' : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
    if (!word) {
      if (!h.on) return say('This node keeps the last 200 blocks. To keep everything since block 1: history full');
      if (h.trouble) say(`Something went wrong: ${h.trouble}. It tries again by itself.`);
      if (!h.have) return say('It has just started.');
      if (!h.since) return say(`It has everything up to block ${h.height}, ${mb(h.size)}.`);
      return say(`It has every block from ${h.since + 1} to ${h.height}, and works its way back from there. ${Math.max(h.working, h.have)} of ${h.top} are checked, ${mb(h.size)}.${h.waiting ? ' Nobody has posted the ones before that yet, so it keeps looking.' : ''}`);
    }
    if (!['full', 'light', 'save', 'load'].includes(word) || (args.length && word !== 'load')) use();
    if (word === 'light' && h.on) say('Going back to the last 200 blocks. The rest is deleted here, and can be collected again.');
    const r = await call(port, 'history', { do: word, ...(word === 'load' && args.length && { file: path.resolve(home(args.join(' '))) }) });
    say(word === 'full' ? 'It’s collecting them in the background. To see how far it is: history' : word === 'light' ? 'Done.' : word === 'save' ? `Saved blocks ${r.since + 1} to ${r.height}, ${mb(r.size)}, to ${r.file}` : 'Found it. Every block in it is checked now.');
  } else if (cmd === 'backup') {
    let to = path.resolve(home(args.join(' ') || '~'));
    const current = state.password.on ? await secret('Your wallet password: ') : undefined, password = await secret('Choose a password for the backup (at least 10 characters): ');
    if (password !== await secret('Type it again: ')) throw new Oops('Those two passwords are different');
    const b = await call(port, 'backup', { password, current });
    if (fs.existsSync(to) && fs.statSync(to).isDirectory()) to = path.join(to, b.name);
    for (let i = 2, { dir, name, ext } = path.parse(to); fs.existsSync(to); i++) to = path.join(dir, `${name} ${i}${ext}`); // never over another file
    fs.writeFileSync(to, b.file, { mode: 0o600, flag: 'wx' });
    say(`Saved ${plural(b.wallets, 'wallet')} to ${to}`); say('Now copy it somewhere safe, away from this device.');
  } else if (cmd === 'restore') {
    if (!args.length) use();
    const from = path.resolve(home(args.join(' ')));
    if (!fs.existsSync(from) || fs.statSync(from).size > 300_000) throw new Oops(`There is no backup at ${from}`);
    const r = await call(port, 'restore', { file: fs.readFileSync(from, 'utf8'), password: await secret('The backup’s password: ') });
    say(r.added.length ? `Restored ${r.added.join(', ')}. They start signing in about 45 minutes, if no other device uses them.` : 'Every wallet in that backup is already here.');
  } else if (cmd === 'claim') {
    if (pick.waiting === '0') return say(`${pick.name} has nothing to claim.`);
    await act(`Claim ${pick.waiting} FRONK for good, for a ${state.fee} fee`, { kind: 'claim' }, soon);
  } else if (cmd === 'name') {
    if (args.length !== 1) use();
    await act(`Claim the public name ${args[0]} for 1 FRONK, ${fee}`, { kind: 'name', name: args[0] }, soon);
  } else if (cmd === 'fronk') {
    const f = await get('fronk');
    if (f.opens) return say(`The pup moves in at block ${f.opens}.`);
    say(`${f.name}  ${bar(f.food / 100)} ${f.food}% full`);
    say(`  ${f.meals ? `${plural(f.meals, 'meal')} so far, the last from ${person(f.last)}` : 'Nobody has fed him yet'}. He runs empty in about ${time(f.left)}.`);
    for (const x of f.coming) say(`  ${x.address === pick.address ? 'Your meal is' : `${person(x)} has a meal`} on its way. He gets it in the next block or two.`);
    say(`  ${f.full ? f.coming.length ? 'He’ll be too full for another one after that.' : 'He’s too full to eat right now.' : f.last?.address === pick.address ? 'You fed him last, so it’s somebody else’s turn.' : `Type feed to give him a meal for ${f.price} FRONK.`}`);
  } else if (cmd === 'pack') {
    const t = (await get(`fronk?wallet=${pick.address}`)).trip; if (!t) return say('Fronk’s trips start with the next games update.');
    if (t.away) return say(`Fronk is on trip ${t.no}. ${t.away.card ? `He’s at ${t.away.card.name.replace('The', 'the')}: “${t.away.card.line}”` : 'Nobody knows where he is until his postcard comes.'}`);
    if (t.rests) return say('He’s just back, and stays at home today.');
    if (!args.length) { say(`His bag  ${bar(Math.min(1, t.given / t.size))} ${t.given} of ${t.size} points. You packed ${t.mine}.`); for (const x of t.goods) say(`  ${slug(x.name).padEnd(22)} ${String(x.have).padStart(5)}, worth ${x.worth} each`); return say(t.goods.length ? 'For example: pack ' + slug(t.goods[0].name) + ' 1' : '  You have nothing for his bag: he takes rare fish that aren’t on display, and golden crops.'); }
    const many = args.length > 1 && /^\d+$/.test(args.at(-1)) ? Number(args.at(-1)) : 1, name = args.slice(0, args.length > 1 && /^\d+$/.test(args.at(-1)) ? -1 : undefined).join(' '), x = t.goods.find(q => slug(q.name) === slug(name));
    if (!x || many < 1) throw new Oops(`You have nothing like that for his bag. Type pack to see what you have`); if (many > x.have) throw new Oops(`You have ${x.have}`);
    await act(`Pack ${many} × ${x.name}, worth ${many * x.worth} points, ${fee}. It’s gone for good`, { kind: 'pack', list: [[x.code, many]] }, soon);
  } else if (cmd === 'feed') {
    const f = await get('fronk');
    if (f.opens) return say(`The pup moves in at block ${f.opens}.`);
    if (f.trip?.away) return say('He’s on a trip, and doesn’t get hungry there. Type pack to see where he is.');
    if (f.full) return say(f.coming.length ? `${f.coming[0].address === pick.address ? 'Your meal is' : `${person(f.coming[0])} has a meal`} on its way, and then ${f.name} is full.` : `${f.name} is too full to eat right now.`);
    await act(`Feed ${f.name} for ${f.price} FRONK, ${fee}`, { kind: 'feed' }, `Yum! ${soon}`);
  } else if (cmd === 'battle') {
    const b = await get(`battle?wallet=${pick.address}`);
    if (b.opens) return say(`Red and Blue start fighting at block ${b.opens}, in about ${time(b.left)}.`);
    const mine = b.yours.side === b.side, turn = SIDES[b.side];
    if (args.length) {
      const want = slug(args.join('-')), i = /^[1-4]$/.test(want) ? Number(want) - 1 : b.moves.findIndex(m => slug(m.name) === want);
      if (!mine && !b.draw) throw new Oops(`It’s ${turn}’s turn, and ${pick.name} fights for ${SIDES[b.yours.side]}. Yours comes right after`);
      if (b.yours.picked != null) throw new Oops(`You already played ${b.moves[b.yours.picked].name} this turn`);
      if (b.draw) throw new Oops(`ORE is picking ${SIDES[b.draw.side]}’s next monster. You can play right after`);
      if (i < 0) throw new Oops(`${b.teams[b.side][0].name} can’t do that. Try ${b.moves.map(m => slug(m.name)).join(', ')}`);
      await act(`Play ${b.moves[i].name} against ${b.against} for ${b.price} FRONK, ${fee}`, { kind: 'move', move: i }, 'Your move is in!');
      const after = (await get(`battle?wallet=${pick.address}`)).lands;
      return after?.mine ? say(`It plays in block ${after.mine}.`) : undefined;
    }
    say(`Red ${b.ko[0]} : ${b.ko[1]} Blue. ${b.draw ? `ORE is picking ${SIDES[b.draw.side]}’s next monster` : `${turn}’s turn`}`);
    if (b.renews) say(`New battle rules start at block ${b.renews.at}, in about ${time(b.renews.left)}.`);
    for (const s of [0, 1]) { const m = b.teams[s][0], next = b.teams[s].slice(1).map(x => x.name).join(', '); say(m ? `  ${SIDES[s].padEnd(4)}  ${m.name.padEnd(11)} ${bar(m.hp / m.max)} ${m.hp} of ${m.max}${m.burn ? ', burned' : ''}${next ? `   next: ${next}` : ''}` : `  ${SIDES[s].padEnd(4)}  ORE’s next tile picks its monster`); }
    if (b.log[0]) say(`  Last: ${played(b.log[0])}`);
    if (b.yours.picked != null) say(`You picked ${b.moves[b.yours.picked].name}.${b.lands?.mine ? ` Block ${b.lands.mine} decides.` : ''} If teammates picked too, ORE’s random number chooses one.`);
    else if (b.draw) say(`${pick.name} fights for ${SIDES[b.yours.side]}. ${SIDES[b.draw.side]} moves first when it’s there.`);
    else if (!mine) say(`${pick.name} fights for ${SIDES[b.yours.side]}. Your turn comes right after theirs.`);
    else {
      say(`${pick.name} fights for ${turn}. Your moves, for ${b.price} FRONK each:`);
      table(b.moves.map((m, i) => [i + 1, slug(m.name), m.off ? m.off : m.tiles ? `${m.about} Lights ${m.tiles.length === 25 ? 'every tile' : `tiles ${m.tiles.map(t => t + 1).join(', ')}`}` : `${m.type ? `${m.type}. ` : ''}${m.about}${m.match === 4 ? `. Strong against ${b.against}` : m.match === 1 ? `. Weak against ${b.against}` : ''}`]));
      say(`For example: ${io.inside ? '' : 'node fronk.js '}battle ${slug(b.moves[0].name)}${b.lands ? `   (${b.lands.left > 0 ? `within ${b.lands.left} seconds it plays in block ${b.lands.next}` : `sent now, it plays in block ${b.lands.next}`})` : ''}`);
    }
  } else if (cmd === 'fish') {
    const f = await get(`fishing?wallet=${pick.address}`);
    if (f.opens) return say(`Fishing opens at block ${f.opens}, in about ${time(f.left)}.`);
    say(`${pick.name} has ${f.level ? `fishing level ${f.level.level} and ` : ''}a level ${f.rod} rod. ${plural(f.casts, 'cast')}, ${plural(f.catches, 'fish', 'fish')}, ${f.kinds} of ${f.of} kinds.`);
    say(`  Bait: ${f.baits.flatMap((b, i) => (b && f.bait[i] ? [plural(f.bait[i], b.name)] : [])).join(', ') || 'none'}`);
    if (f.renews) say(`  A new fishing game starts at block ${f.renews.at}, in about ${time(f.renews.left)}. Everybody starts from scratch then.`);
    if (f.result) say(`  In block ${f.result.height} ORE landed on ${f.result.square + 1}, ${f.result.square === f.result.own ? 'right on your square' : f.result.covered.includes(f.result.square) ? 'in your fishing range' : 'outside your fishing range'}.`);
    say(`  Today: ${f.day.weather.toLowerCase()}${f.day.hot === null ? '' : `, and they’re biting best in ${f.spots[f.day.hot].name}`}.`);
    say(`  The pot holds ${f.pot} FRONK and goes out in about ${time(f.day.left)}. You have ${f.points.toLocaleString('en-US')} points today, a ${f.chance}% chance to win ${f.mainPrize} of it.`);
    if (f.wears) say(`  Your rod ${f.both ? 'is worn out in' : 'drops a level in'} about ${time(f.wears)}${f.both ? ', and then you have level 5 again' : ''}.`);
    say(`  Season ${f.seasonNow.no} ends in about ${time(f.seasonNow.left)}. You have ${f.season.toLocaleString('en-US')} points in it.${f.seasonNow.pot ? ` Its pot holds ${f.seasonNow.pot} FRONK for the best ${f.seasonNow.prizes.length > 3 ? 'ten' : 'three'}.` : ''}${f.seasonNow.best[0] ? ` ${person(f.seasonNow.best[0])} leads with ${f.seasonNow.best[0].points.toLocaleString('en-US')}.` : ''}`);
    if (f.day.best) say(`  Catch of the day: ${person(f.day.best.by)}’s ${f.day.best.name}, ${f.day.best.size}`);
    if (f.casting) say(`  Your line is in the water at ${f.casting.spot}.${f.lands?.mine ? ` Block ${f.lands.mine} decides.` : ''}`);
    if (f.line?.left) say(`  ${plural(f.line.left, 'more cast')} to come.`);
    if (f.line?.landed && f.line.of > 1) say(`  This run: ${f.line.landed} of ${f.line.of} landed, ${plural(f.line.fish, 'fish', 'fish')}, ${f.line.points.toLocaleString('en-US')} points${f.line.best ? `. Best: ${f.line.best}` : ''}`);
    if (f.line?.out.length) say(`  You ran out of ${f.line.out.join(' and ')}, so it went on without.`);
    if (f.line?.why) say(`  Your casts stopped early: ${f.line.why}.`);
    if (f.lastCasts.length) { say('  Your last casts:'); table(f.lastCasts.slice(0, 10).map(x => [`block ${x.height}`, hooked(x)])); }
    table(f.spots.map(s => [slug(s.name).split('-').at(-1), s.name, s.open ? (s.hot ? 'biting best today' : 'open') : `needs a level ${s.rod} rod`]));
    if (f.tank.length) { say('Your tank:'); table(f.tank.slice(0, 20).map(x => [x.id, x.name, x.size, x.rarity])); }
    const more = f.species.filter(s => s.more); if (more.length) { say('And only counted:'); table(more.map(s => [slug(s.name), s.name, `${s.more} more`, s.rarityName])); }
    say(`Cast with: ${io.inside ? '' : 'node fronk.js '}cast`);
  } else if (cmd === 'apps') {
    const { open, apps } = await get('apps'); if (!open) return say('Apps aren’t open on this chain yet.');
    if (!apps.length) return say('There are no apps yet.');
    table(apps.map(a => [String(a.no), `by ${a.by.name ?? a.by.address}`, `since block ${a.since}`, `holds ${a.holds} FRONK`, a.paused ? `paused until block ${a.paused.until} at the latest` : a.fixed ? 'fixed' : a.update ? `changes at block ${a.update.at}` : 'updatable']));
  } else if (cmd === 'ranch') {
    const r = await get(`ranch?wallet=${pick.address}`); if (r.none) return say('There’s no ranch on this chain.');
    const what = (args.shift() ?? '').toLowerCase(), z = r.herd[count(args[0] ?? 1) - 1], mine = () => { if (!z || z.hatching) throw new Oops('There’s nobody in that pen. To see them: ranch'); return z; };
    if (!what) {
      if (!r.herd.length) say('Your pens are empty.'); r.herd.forEach((x, i) => { if (x.hatching) return say(`  ${i + 1}  hatching`); say(`  ${i + 1}  ${x.name}, ${x.shiny ? 'shiny ' : ''}${x.kindName.toLowerCase()} ${x.bodyName.toLowerCase()}, ${x.over ? 'its days are over' : `${x.age} days old, ${Math.floor(x.left / 86400)} left`}`); say(`     food ${x.full / 10}%, energy ${x.energy / 10}%, mood ${x.mood / 10}%, bond ${x.bond / 10}%${x.nap ? ', asleep' : ''}${x.ill ? `, ill: ${x.ill.name.toLowerCase()}` : ''}`); say(`     ${x.stats.map(q => `${q.name.toLowerCase()} ${q.n} (${'EDCBAS'[q.grade]})`).join(', ')}`); });
      if (r.eggs.length) say(`Eggs: ${r.eggs.map(e => `${e.no}${e.parent ? `, left by ${e.parent.name}` : ', a wild one'}`).join('; ')}`); if (r.food.length) say(`Food: ${r.food.map(f => `${f.name.toLowerCase()} ×${f.have}`).join(', ')}`);
      return say(`Race ${r.race.no} is mostly to ${r.race.stretch.toLowerCase()} and starts in about ${time(r.race.left)}. The arena opens in about ${time(r.arena.left)}.`);
    }
    if (what === 'egg') return act(`Get a wild egg for ${r.price.egg} FRONK, ${fee}`, { kind: 'egg' }, soon);
    if (what === 'release') { const e = args[0] ? r.eggs.find(x => x.no === count(args[0])) : r.eggs.find(x => !x.parent); if (!e) throw new Oops('You don’t have that egg'); return act(`Give wild egg ${e.no} back for five seeds, ${fee}`, { kind: 'setfree', egg: e.no }, soon); }
    if (what === 'hatch') { const e = args[0] ? r.eggs.find(x => x.no === count(args[0])) : r.eggs[0]; if (!e) throw new Oops('You don’t have that egg'); return act(`Hatch egg ${e.no}${e.parent ? ` for ${r.price.hatch} FRONK` : ''}, ${fee}`, { kind: 'hatch', egg: e.no }, soon); }
    if (what === 'feed') { const x = mine(), w = slug(args.slice(1).join(' ')), f = r.food.find(q => slug(q.name) === w); if (!f) throw new Oops(r.food.length ? `You have ${r.food.map(q => q.name.toLowerCase()).join(', ')}` : 'You have nothing it eats'); return act(`Feed ${x.name} a ${f.name.toLowerCase()}, ${fee}`, { kind: 'nourish', id: x.id, food: f.code }, soon); }
    if (what === 'play') return act(`Play with ${mine().name}, ${fee}`, { kind: 'cuddle', id: z.id }, soon);
    if (what === 'train') { const x = mine(), i = x.stats.findIndex(q => q.name.toLowerCase() === (args[1] ?? '').toLowerCase()), hard = args[2]?.toLowerCase() === 'hard'; if (i < 0) throw new Oops('Train speed, swimming, flying, power, guard or wits'); return act(`Train ${x.name}’s ${x.stats[i].name.toLowerCase()}, ${hard ? 'hard' : 'lightly'}, for ${r.price.drill} FRONK${x.energy < (hard ? 320 : 180) ? '. It’s worn out, so this costs it half a day of its life' : ''}, ${fee}`, { kind: 'drill', id: x.id, stat: i, hard }, soon); }
    if (what === 'bed' || what === 'wake') return act(what === 'bed' ? `Put ${mine().name} to bed` : `Wake ${mine().name} up`, { kind: 'bed', id: z.id, on: what === 'bed' }, soon);
    if (what === 'cook' || what === 'medicine') {
      const x = mine(), f = r.pan.fish.find(q => slug(q.name) === slug(args[1] ?? '')), c = args.slice(2).map(w => r.pan.crops.find(q => slug(q.name) === slug(w))?.code), more = what === 'cook' ? 3 : 1; if (what === 'medicine' && !x.ill) throw new Oops(`${x.name} isn’t ill`); if (what === 'medicine') say(`It needs ${x.ill.needs}, ${x.ill.water}, and one crop you have to find out.`);
      if (!f || c.length !== more || c.includes(undefined)) throw new Oops(`Name a fish and ${more === 3 ? 'three crops' : 'one crop'}. You have ${[...r.pan.fish, ...r.pan.crops].map(q => slug(q.name)).join(', ') || 'nothing for the kitchen'}`);
      return act(what === 'cook' ? `Cook a warm meal for ${x.name}, ${fee}` : `Give ${x.name} its medicine, ${fee}`, more === 3 ? { kind: 'warmmeal', id: x.id, fish: f.species, first: c[0], second: c[1], third: c[2] } : { kind: 'medicine', id: x.id, fish: f.species, third: c[0] }, soon);
    }
    if (what === 'little') return act(`Let ${mine().name} run a little race, ${fee}`, { kind: 'little', id: z.id }, soon);
    if (what === 'race') return act(`Enter ${mine().name} in race ${r.race.no} for ${r.price.entry} FRONK, ${fee}`, { kind: 'race', id: z.id }, soon);
    if (what === 'cup') {
      const c = await get(`cuptv?wallet=${pick.address}`), at = t => new Date(t * 1000).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }); if (c.none) return say('The championship comes with the next games update.');
      if (args.length) { const x = mine(), plan = args.slice(1).map(m => ['strike', 'trick', 'block'].indexOf(m.toLowerCase())); if (plan.length !== 6 || plan.includes(-1)) throw new Oops('A plan is six moves out of strike, trick and block'); return act(`Send ${x.name} to the championship, ${fee}`, { kind: 'champion', id: x.id, plan }, soon); }
      if (c.phase === 'show') return say(`The championship of season ${c.no} ${c.show?.done ? 'is over' : 'is on'}. To watch it, open Cup TV in the wallet: this would only give it away.`); if (c.phase === 'few') return say('Too few ranches had a fronkling that could go, so there’s no championship this season.');
      say(`The championship of season ${c.no} starts ${at(c.starts)}. The ranking closes an hour before, and the first ten ranches are in it by themselves.`); c.line.forEach(x => say(`  ${x.place}  ${x.name}, ${x.mine ? 'yours' : person(x.owner)}, ${x.points} points`));
      if (c.mine) say(c.mine.id ? `You’re in ${c.mine.place}${['th', 'st', 'nd', 'rd'][c.mine.place > 3 ? 0 : c.mine.place]} place, and send ${c.mine.herd.find(z => z.id === c.mine.id)?.name}: ${c.mine.plan.map(m => ['strike', 'trick', 'block'][m]).join(', ')}.` : 'You’re in it, but have no fronkling that can go.'); return;
    }
    if (what === 'arena') { const x = mine(), plan = args.slice(1).map(m => ['strike', 'trick', 'block'].indexOf(m.toLowerCase())); if (plan.length !== 6 || plan.includes(-1)) throw new Oops('A plan is six moves out of strike, trick and block'); return act(`Send ${x.name} into the arena for ${r.price.entry} FRONK, ${fee}`, { kind: 'fight', id: x.id, plan }, soon); }
    if (what === 'name') return act(`Call it ${args[1]} for ${r.price.name} FRONK, ${fee}`, { kind: 'callit', id: mine().id, name: args[1] ?? '' }, soon);
    if (what === 'goodbye') { const x = mine(); return act(`Say goodbye to ${x.name}${x.over ? '' : '. Its days aren’t over yet, and it won’t leave an egg'}, ${fee}`, { kind: 'goodbye', id: x.id }, soon); }
    use();
  } else if (cmd === 'openfronkonomy') {
    if (state.password.needed) throw new Oops(`Your wallets are locked. Type your password on the page first: http://localhost:${port}`);
    say('This puts Fronkonomy on the chain as an app, for about 90 FRONK. You can update it later, with a day’s notice to everybody.');
    if (!opts.yes) { const yes = await io.ask('Go ahead? (y/n) '); if (yes === null) throw new Oops('Nobody is here to say yes. Add --yes to do it without asking'); if (!yes) return say('Nothing was sent.'); }
    await call(port, 'opensuite', {}); say('On its way. The pages for it show up in a few minutes.');
  } else if (cmd === 'pause' || cmd === 'resume') {
    const no = count(args[0]), a = (await get('apps')).apps.find(x => x.no === no); if (!a) throw new Oops(`There’s no app ${no}`);
    const mine = own.find(w => w.address === a.by.address); if (!mine) throw new Oops(`Only its author can ${cmd} an app`);
    return act(cmd === 'pause' ? `Pause app ${no} for everybody, for up to three days, ${fee}` : `Let app ${no} go on, ${fee}`, { from: mine.address, kind: 'pause', app: no, on: cmd === 'pause' }, soon);
  } else if (cmd === 'use') {
    const app = count(args[0]), text = args[1], pay = args[2] === undefined ? '0' : amount(args[2]); if (text === undefined || args.length > 3) use();
    const data = Buffer.from(text); if (data.length > 570) throw new Oops('That’s more than 570 bytes. Put it in a file, and use: sendfile');
    const body = { kind: 'call', app, data: data.toString('hex'), amount: pay }, x = await call(port, 'asked', { from: pick.address, ...body });
    return act(`Send app number ${app}, made by ${x.app.by.name ?? short(x.app.by.address)}, ${data.length ? `“${plain(text)}”` : 'nothing'}${pay === '0' ? '' : ` and ${pay} FRONK`}, for at most ${x.most} FRONK in all`, body, soon);
  } else if (cmd === 'sendfile') {
    const app = count(args[0]), [, file] = args, pay = args[2] === undefined ? '0' : amount(args[2]); if (!file || args.length > 3) use();
    let b; try { b = fs.readFileSync(home(file)); } catch { throw new Oops(`There’s no file ${file}`); }
    if (!b.length) throw new Oops('That file is empty'); if (b.length > FILE_PIECE * FILE_PIECES) throw new Oops(`That file is too large. At most ${(FILE_PIECE * FILE_PIECES).toLocaleString('en-US')} bytes fit, and it has ${b.length.toLocaleString('en-US')}`);
    const all = cutFile(b), from = opts.piece ? count(opts.piece) : 1; if (from > all.length) throw new Oops(`It only has ${plural(all.length, 'piece')}`);
    const one = i => ({ kind: 'call', app, data: all[i].toString('hex'), amount: i === from - 1 ? pay : '0' }), x = await call(port, 'asked', { from: pick.address, ...one(from - 1) }), n = all.length - from + 1;
    if (state.password.needed) throw new Oops(`Your wallets are locked. Type your password on the page first: http://localhost:${port}`);
    say(`Send ${path.basename(file)} (${b.length.toLocaleString('en-US')} bytes) to app number ${app}, made by ${x.app.by.name ?? short(x.app.by.address)}${own.length > 1 ? `, from ${pick.name}` : ''}.`);
    say(`That takes ${plural(n, 'call')} and costs about ${Number((n * (num(x.most) - num(pay))).toFixed(6))} FRONK in fees${pay === '0' ? '' : `, and the app gets ${pay} FRONK`}. Everybody can read it on the chain, for good.`);
    if (!opts.yes) { const yes = await io.ask('Go ahead? (y/n) '); if (yes === null) throw new Oops('Nobody is here to say yes. Add --yes to do it without asking'); if (!yes) return say('Nothing was sent.'); }
    for (let i = from - 1; i < all.length; i++) {
      try { await call(port, 'act', { from: pick.address, ...one(i) }); } catch (e) { throw new Oops(`Piece ${i + 1} of ${all.length} didn’t go: ${e.message}${i >= from ? ` The ones before it are on their way.` : ''} Go on later with: sendfile ${app} ${/\s/.test(file) ? `"${file}"` : file} --piece ${i + 1}`); }
      if ((i + 1) % 10 === 0 && i + 1 < all.length) say(`  ${i + 1} of ${all.length} sent`);
    }
    return say(`All of it is on its way, and should be in a block in a minute or two${n > 10 ? ', maybe a few more' : ''}.`);
  } else if (cmd === 'publish') {
    const [file, how, no] = args; if (!file || !['fixed', 'updatable'].includes(how)) use();
    let wasm; try { wasm = fs.readFileSync(home(file)); } catch { throw new Oops(`There’s no file ${file}`); }
    if (wasm.length > 280_000) throw new Oops('That file is too large');
    const body = { wasm: wasm.toString('base64'), open: how === 'updatable', app: no ? count(no) : 0 }, p = await call(port, 'publish', { from: pick.address, ...body, only: true });
    say(how === 'fixed' ? 'Nobody can change it afterwards, not even you.' : 'You can change it later, and everybody who uses it sees that.');
    if (state.password.needed) throw new Oops(`Your wallets are locked. Type your password on the page first: http://localhost:${port}`);
    say(`${no ? `Update app ${no}` : 'Put this app on the chain'} for ${p.price} FRONK, fees included${own.length > 1 ? `, from ${pick.name}` : ''}.`);
    if (!opts.yes) { const yes = await io.ask('Go ahead? (y/n) '); if (yes === null) throw new Oops('Nobody is here to say yes. Add --yes to do it without asking'); if (!yes) return say('Nothing was sent.'); }
    await call(port, 'publish', { from: pick.address, ...body }); say(`On its way in ${p.pieces} posts. In a few minutes, see its number with: apps`);
  } else if (['farm', 'plant', 'harvest', 'rentfield'].includes(cmd)) {
    const f = await get(`farm?wallet=${pick.address}`), one = w => { const i = f.crops.findIndex(c => slug(c.name) === slug(w).replace(/(?<=o)es$|s$/, '')); if (i < 0) throw new Oops(`There’s no such crop. There are ${f.crops.map(c => c.name.toLowerCase()).join(', ')}`); return i; };
    if (f.opens) return say(`Fronk Farm opens at block ${f.opens}, in about ${time(f.left)}.`);
    if (cmd === 'harvest') { if (!f.ripe) return say('Nothing is ripe yet.'); return act(`Harvest ${plural(f.ripe, 'crop')}, ${fee}`, { kind: 'farm', plots: [] }, soon); }
    if (cmd === 'rentfield') { const x = f.fields.find(q => q.no === count(args[0]) - 1 && q.rent); if (!x) throw new Oops('You can rent field 2, then 3, 4 and 5'); return act(`Rent field ${x.no + 1} for a week for ${x.rent} FRONK, which is destroyed, ${fee}`, { kind: 'rent', field: x.no }, soon); }
    if (cmd === 'plant') {
      if (!args.length) use();
      const crop = one(args[0]), c = f.crops[crop], field = f.fields[(args[2] ? count(args[2]) : 1) - 1];
      if (!field?.open) throw new Oops('That field isn’t yours right now');
      const free = field.plots.flatMap((p, i) => (!p || p.ripe ? [field.no * 25 + i] : [])).slice(0, args[1] ? count(args[1]) : 25);
      if (!free.length) return say('Everything on that field is still growing.');
      return act(`${f.ripe ? `Harvest ${f.ripe} and plant` : 'Plant'} ${plural(free.length, c.name.toLowerCase(), c.name.toLowerCase() + (/o$/.test(c.name) ? 'es' : 's'))} ${free.length > c.seeds ? `for ${Number((num(c.price) * (free.length - c.seeds)).toFixed(6))} FRONK` : 'from the seeds you have'}, ${fee}`, { kind: 'farm', crop, plots: free }, soon);
    }
    say(`${pick.name} has farming level ${f.level}${f.need ? `, ${f.have} of ${f.need} to the next` : ''}. ${plural(f.harvested, 'crop')} harvested.`);
    for (const x of f.fields) if (x.open) { say(`  Field ${x.no + 1}${x.no ? `, ${time(x.left)} left` : ''}:`); for (let r = 0; r < 5; r++) say('    ' + x.plots.slice(r * 5, r * 5 + 5).map(p => (p ? `${f.crops[p.crop].name.slice(0, 6)} ${p.ripe ? 'ripe' : `${p.water}/${p.need}`}` : '-').padEnd(14)).join('')); } else say(`  Field ${x.no + 1}: ${x.rent} FRONK a week${x.can ? '' : `, from level ${x.need ?? f.fieldLevel}`}`);
    if (f.sky.tile !== null) say(`  ORE landed on ${f.sky.tile + 1}, so it ${f.sky.hard ? 'poured' : 'rained'} there.`);
    say(`  Barn: ${f.crops.flatMap(c => [c.have && `${c.have} ${c.name.toLowerCase()}`, c.golden && `${c.golden} golden ${c.name.toLowerCase()}`]).filter(Boolean).join(', ') || 'empty'}`);
    say(`  Harvest pot: ${f.pot.amount} FRONK in ${time(f.pot.left)}. You have ${plural(f.pot.mine, 'point')}, a ${f.pot.chance}% chance.`);
  } else if (cmd === 'cook') {
    const { kitchen: k, name } = await get(`fronk?wallet=${pick.address}`);
    if (!k || k.opens) return say(k ? `The kitchen opens at block ${k.opens}, in about ${time(k.left)}.` : 'There is no pup yet.');
    if (!args.length) { say(`${name} craves ${k.craves.map(c => c.name).join(' and ')}. Serve that and there’s a 1 in ${k.odds} chance of a blessing for your team.`); say(`  Crops: ${k.crops.map(c => `${c.have} ${slug(c.name)} (+${c.fills}%)`).join(', ') || 'none'}`); return say(`  Fish: ${[...k.fish.map(x => `${x.have} ${slug(x.name)} (+${x.fills}%)`), ...k.tank.map(x => `${x.many ? `${x.many} ${slug(x.name)}` : `${slug(x.name)} no. ${x.id}`} (+${x.fills}%)`)].join(', ') || 'none'}`); }
    const at = args.findIndex(a => a.toLowerCase() === 'with'), words = (at < 0 ? args : args.slice(0, at)).map(slug), want = at < 0 ? null : slug(args.slice(at + 1).join(' '));
    if (words.length !== 3) throw new Oops('A meal takes three crops, for example: cook carrot carrot corn');
    const crops = words.map(w => { const c = k.crops.find(x => slug(x.name) === w); if (!c) throw new Oops(`You have no ${w}`); return c.code; }), fish = want && k.fish.find(x => slug(x.name) === want), trophy = want && !fish && k.tank.find(x => slug(x.name) === want || String(x.id) === want);
    if (want && !fish && !trophy) throw new Oops(`You have no ${want}`);
    await act(`Cook ${words.join(', ')}${want ? ` with ${(fish || trophy).name}` : ''} for ${name}, ${fee}`, { kind: 'cook', crops, ...(fish && { fish: fish.species }), ...(trophy && { trophy: trophy.id }) }, soon);
  } else if (['market', 'buy', 'sell', 'unsell', 'auction', 'hat', 'offer', 'unoffer', 'offers', 'accept'].includes(cmd)) {
    const m = await get(`market?wallet=${pick.address}`), what = x => (x.kind === 'hat' ? `Hat no. ${x.no}, ${x.name.toLowerCase()}` : x.kind === 'fish' && !x.lot ? `${x.name}${x.size ? `, ${x.size}` : ''}` : x.many > 1 ? `${x.many} ${x.name}, each` : x.name);
    if (m.opens) return say(`The market opens at block ${m.opens}, in about ${time(m.left)}.`);
    if (cmd === 'market') return m.list.length ? table(m.list.map(x => [String(x.listing), what(x), `${x.total} FRONK`, x.mine ? 'yours' : person(x.seller)])) : say('Nothing is for sale right now.');
    if (cmd === 'auction') { const a = m.auction; if (!args.length) { say(`Hat no. ${a.no}: ${a.name}`); return say(`  ${a.by ? `${a.bid} FRONK by ${person(a.by)}` : 'Nobody has bid yet'}. It ends in about ${time(Math.max(1, a.ends))}. Bid ${a.least} or more.`); } return act(`Bid ${args[0]} FRONK on hat no. ${a.no}, ${fee}. If you win it’s destroyed, otherwise it comes back`, { kind: 'bid', auction: a.no, amount: args[0] }, soon); }
    if (cmd === 'hat') { if (!args.length) return m.wardrobe.length ? table(m.wardrobe.map(h => [String(h.no), h.name, h.no === m.worn ? 'you wear it' : ''])) : say('You don’t have a hat yet. Win one: auction'); const no = args[0] === '0' ? 0 : count(args[0]); return act(`${no ? `Put on hat no. ${no}` : 'Take your hat off'}, ${fee}`, { kind: 'wear', hat: no }, soon); }
    if (cmd === 'sell' && m.lots && ['fish', 'golden'].includes(args[0]?.toLowerCase())) {
      const kind = args[0].toLowerCase(), many = args.length > 3 && /^\d+$/.test(args.at(-1)) ? count(args.pop()) : 1, price = args.at(-1), which = slug(args.slice(1, -1).join(' ')); if (args.length < 3) use();
      const g = m.lots[kind].find(x => slug(x.name) === (kind === 'golden' ? `golden-${which}` : which)), z = kind === 'fish' && !g && m.lots.spares.find(x => slug(x.name) === which || String(x.id) === which);
      if (z) return act(`Put your spare ${z.name}, ${z.size}, up for sale for ${price} FRONK, ${fee}`, { kind: 'sell', what: 0, item: z.id, price }, soon);
      if (!g) throw new Oops(`You have no ${args.slice(1, -1).join(' ')} to sell. What’s on display is yours for good`);
      return act(`Put ${many} ${g.name} up for sale for ${price} FRONK each, ${fee}`, { kind: 'sell', what: 4, item: g.item, many, price }, soon);
    }
    if (cmd === 'sell') {
      const kind = args[0]?.toLowerCase(), price = args.at(-1), which = args.slice(1, -1).join(' '); if (args.length < 3 || !['fish', 'golden', 'hat'].includes(kind)) use();
      const g = kind === 'golden' && m.sell.golden.find(x => slug(x.name) === `golden-${slug(which)}`); if (kind === 'golden' && !g) throw new Oops(`You have no golden ${which}`);
      return act(`Put ${kind === 'golden' ? g.name.toLowerCase() : `${kind} number ${which}`} up for sale for ${price} FRONK, ${fee}`, { kind: 'sell', what: ['fish', 'golden', 'hat'].indexOf(kind), item: g ? g.crop : count(which), price }, soon);
    }
    if (cmd === 'offers') {
      const got = m.list.filter(x => x.mine && x.offers.length).flatMap(x => x.offers.map((o, i) => [String(x.listing), what(x), `${i + 1}. ${o.price} FRONK`, person(o.by)]));
      if (got.length) { say('For your things:'); table(got); }
      if (m.offers.length) { say('Made by you:'); table(m.offers.map(o => [String(o.listing), what(o), `${o.price} FRONK`, `asks ${o.asks}`])); }
      return got.length || m.offers.length ? undefined : say('No offers right now. To make one: offer <number> <amount>');
    }
    const x = m.list.find(q => q.listing === count(args[0])); if (!x) throw new Oops('That isn’t for sale. To see what is: market');
    if (cmd === 'offer') { if (args.length < 2) use(); return act(`Offer ${args[1]} FRONK for ${what(x)}, plus ${m.cut}% that’s destroyed if they accept, ${fee}`, { kind: 'offer', listing: x.listing, amount: args[1] }, soon); }
    if (cmd === 'unoffer') return act(`Take back your offer for ${what(x)}, ${fee}`, { kind: 'unoffer', listing: x.listing }, soon);
    if (cmd === 'accept') { const o = x.mine && x.offers[args[1] ? count(args[1]) - 1 : 0]; if (!o) throw new Oops('There’s no such offer. To see them: offers'); return act(`Sell ${what(x)} to ${person(o.by)} for ${o.price} FRONK. You get ${o.gets}, ${fee}`, { kind: 'accept', listing: x.listing, to: o.by.address, price: o.price }, soon); }
    const many = cmd === 'buy' && args[1] ? count(args[1]) : 1; if (many > (x.many ?? 1)) throw new Oops(`There ${x.many > 1 ? `are only ${x.many}` : 'is only one'}`);
    await act(cmd === 'buy' ? `Buy ${x.lot ? `${many} ${x.name}` : what(x)} for ${x.total} FRONK${many > 1 ? ' each' : ''}, ${fee}` : `Take ${what(x)} back, ${fee}`, { kind: cmd, listing: x.listing, ...(many > 1 && { many }) }, soon);
  } else if (cmd === 'cast') {
    const f = await get(`fishing?wallet=${pick.address}`), words = args.map(a => a.toLowerCase()), has = w => { const i = words.indexOf(w); return i >= 0 && !!words.splice(i, 1); };
    if (f.opens) return say(`Fishing opens at block ${f.opens}, in about ${time(f.left)}.`);
    if (words[0] === 'stop') { await call(port, 'stopcast', { from: pick.address }); return say(f.line?.row ? 'Stopping. What you didn’t use comes back.' : 'No more casts after the one in the water.'); }
    const many = words.findIndex(w => /^x\d+$/.test(w)), times = many < 0 ? 1 : Number(words.splice(many, 1)[0].slice(1));
    if (times < 1 || times > f.maxCasts) throw new Oops(`Up to x${f.maxCasts} at a time`);
    const bait = (has('worm') ? 1 : 0) + (has('lure') ? 2 : 0), wide = has('wide'), number = words.findIndex(w => /^\d+$/.test(w)), tile = number < 0 ? 13 : Number(words.splice(number, 1)[0]), names = f.spots.map(s => slug(s.name).split('-').at(-1));
    const want = words.filter(w => !['the', 'deep'].includes(w)), spot = want.length ? names.indexOf(want.join(' ')) : f.spots.findLastIndex(s => s.open);
    if (spot < 0) throw new Oops(`Spots are ${names.join(', ')}`);
    if (tile < 1 || tile > 25) throw new Oops('Squares go from 1 to 25');
    await act(`Cast in ${f.spots[spot].name} on ${wide ? 'the squares around' : 'square'} ${tile}${bait ? `, with ${['', 'a worm', 'a lure', 'a worm and a lure'][bait]},` : ''} for ${castFor(f, spot, bait)} FRONK${times > 1 ? ` each, ${times} times` : ''}, ${fee}`, { kind: 'cast', spot, tile: tile - 1, wide, bait, ...(times > 1 && { times }) }, 'Your line is in the water.');
    const after = (await get(`fishing?wallet=${pick.address}`)).lands;
    return say(`${after?.mine ? `Block ${after.mine} decides what bites.` : 'The next block or the one after decides what bites.'} See it with: fish`);
  } else if (cmd === 'rod') {
    const f = await get(`fishing?wallet=${pick.address}`);
    if (f.opens) return say(`Fishing opens at block ${f.opens}, in about ${time(f.left)}.`);
    if (!f.nextRod) return say('You already have the best rod there is.');
    await act(`Buy a level ${f.rod + 1} rod for ${f.nextRod} FRONK, ${fee}`, { kind: 'rod' }, soon);
  } else if (cmd === 'bait') {
    const f = await get(`fishing?wallet=${pick.address}`), spots = f.spots?.map(s => slug(s.name).split('-').at(-1));
    if (f.opens) return say(`Fishing opens at block ${f.opens}, in about ${time(f.left)}.`);
    if (!args.length) return table(f.baits.flatMap((b, i) => (b ? [[b.spot === null ? `${b.name}s` : spots[b.spot], `${b.price} FRONK each`, `you have ${f.bait[i]}`, b.spot === null ? (i === 1 ? 'more bites' : 'better fish') : `better fish in ${f.spots[b.spot].name}`]] : [])));
    const n = count(args.pop()), word = args.filter(a => !/^(lures?|the|deep)$/i.test(a)).join(' ').toLowerCase(), lure = args.some(a => /^lures?$/i.test(a));
    const bait = /^worms?$/.test(word) ? 1 : f.both ? 3 + spots.indexOf(word) : lure ? 2 : 0;
    if (!f.baits[bait]) throw new Oops(f.both ? `Say worms, or whose lures you want: ${spots.join(', ')}` : 'Say worms or lures');
    await act(`Buy ${plural(n, f.baits[bait].name)} for ${Number((num(f.baits[bait].price) * n).toFixed(6))} FRONK, ${fee}`, { kind: 'bait', bait, count: n }, soon);
  } else if (cmd === 'picture') {
    const h = await get(`myhats?wallet=${pick.address}`), now = state.faces?.[pick.address], hog = /^hog(shaft)?$/i.test(args[0] ?? ''), word = (args[hog ? 1 : 0] ?? '').replace(/^#/, ''), called = n => (n > 9e5 ? `Hogshaft #${n - 9e5}` : `Hard Hat #${n}`); if (word === 'off') return act(`Take your picture off, ${fee}`, { kind: 'face', no: 0 }, soon);
    if (h.off) return say('This is the practice network, which has no real Hard Hats.'); if (!h.numbers.length) return say(`There’s no Hard Hat from ORE Party and no hog in this wallet.${h.linked ? '' : ' If yours is in your Solana wallet, link that wallet first.'}`);
    if (!args.length) return table(h.numbers.map(n => [called(n), n === now ? 'your picture now' : ''])); const no = count(word) + (hog ? 9e5 : 0); if (!h.numbers.includes(no)) throw new Oops('That one isn’t in your wallet. To see yours: picture');
    await act(`Show ${called(no)} as your picture, ${fee}`, { kind: 'face', no }, soon);
  } else if (cmd === 'icon') {
    const w = state.wallets.find(x => x.address === pick.address), names = ['Nothing', 'Alpaca socks', 'Hard hat', 'HaWG', 'The Shiny Shiba', 'The Mermaid', 'Mr Blobby', 'The champion’s belt', 'ORE nugget', 'A can of spam', 'Paintbrush', 'The seal', 'The farmer’s cape', 'A mythical shiba', 'Boarnfire', 'A mythical tardigrade', 'A mythical HaWG'], own = [...w.icons, 0];
    if (!w.icons.length) return say('You don’t have anything to wear next to your name yet.');
    if (!args.length) return table(own.map((x, i) => [i + 1, names[x], x === w.icon ? 'showing now' : '']));
    if (state.iconFrom) return say(`You can pick from block ${state.iconFrom}.`);
    const i = own[count(args[0]) - 1];
    if (i === undefined) throw new Oops(`Choose 1 to ${own.length}`);
    await act(`Show ${names[i].toLowerCase() === 'nothing' ? 'nothing' : names[i]} next to your name, ${fee}`, { kind: 'icon', icon: i }, soon);
  } else if (cmd === 'release') {
    const f = await get(`fishing?wallet=${pick.address}`), t = heldFish(f, args.join(' ')), id = t?.id;
    if (!t) throw new Oops('That fish isn’t in your tank. To see it: fish');
    await act(`Release your ${t.name}${t.size ? `, ${t.size}` : ''}. It’s gone for good, ${fee}`, { kind: 'release', fish: id }, soon);
  } else if (cmd === 'givefish') {
    if (args.length < 2) use();
    const which = args.shift(), to = await find(args.join(' ')), f = heldFish(await get(`fishing?wallet=${pick.address}`), which), id = f?.id;
    if (!f) throw new Oops(`You have no trophy fish ${which}. To see them: fish`);
    await act(`Give your ${f.name}${f.size ? `, ${f.size},` : ''} to ${to.name ? `${to.name}, ` : ''}${to.address}, ${fee}`, { kind: 'givefish', fish: id, to: to.address }, soon);
  } else if (cmd === 'forum') {
    const all = args.at(-1)?.toLowerCase() === 'all' && !!args.pop(), hidden = p => `(hidden, flagged by ${p.flags.slice(0, 5).map(person).join(', ')}${p.flags.length > 5 ? ` and ${p.flags.length - 5} more` : ''})`;
    const f = await get(`forum${args[0] ? `?topic=${count(args[0])}` : ''}`), who = p => p.name ?? short(p.address);
    if (f.opens) return say(`The forum opens at block ${f.opens}.`);
    if (!f.topic?.id) {
      if (!f.topics.length) say('No topics yet. Start one with: post <text>');
      for (const p of f.topics.slice(0, 15)) say(`  ${String(p.id).padStart(4)}  ${p.id === f.pinned ? '(pinned) ' : ''}${p.covered && !all ? hidden(p) : p.text.slice(0, 90)}  by ${who(p)}, ${plural(p.replies, 'reply', 'replies')}`);
      if (f.topics.length) say(`Read one with: forum ${f.topics[0].id}`);
    } else for (const p of [f.topic, ...f.replies]) { say(`${p.parent ? '  ' : ''}${p.id}. ${who(p)}, block ${p.height}${p.tips ? `, ${p.tips} FRONK in tips` : ''}`); say(`${p.parent ? '  ' : ''}   ${p.covered && !all ? hidden(p) : p.text}`); }
  } else if (cmd === 'post' || cmd === 'reply') {
    const parent = cmd === 'reply' ? count(args.shift()) : 0, text = args.join(' ').trim(), f = await get('forum');
    if (!text) use();
    if ([...text].length > f.chars) throw new Oops(`That is ${[...text].length} characters, and ${f.chars} fit`);
    await act(`${parent ? `Reply to topic ${parent}` : 'Start a topic'} for ${parent ? f.reply : f.topic} FRONK. Everybody can read it: "${text}"`, { kind: 'post', text, ...(parent && { parent }) }, soon);
  } else if (cmd === 'tip') {
    const post = count(args[0]), n = amount(args[1]);
    await act(`Tip whoever wrote post ${post} with ${n} FRONK, ${fee}`, { kind: 'tip', post, amount: n }, soon);
  }
}

/** The same screen, except that it can stop showing what is typed. */
function quietly(output) {
  const out = new Writable({ write(d, e, done) { if (!this.muted) output.write(d, e); done(); } });
  Object.defineProperties(out, { columns: { get: () => output.columns }, rows: { get: () => output.rows }, isTTY: { value: true } });
  output.on?.('resize', () => out.emit('resize'));
  return out;
}
const yes = a => /^y(es)?$/i.test(a.trim());
/** One command from another window: node fronk.js send anna 5 */
export async function once(argv, port) {
  const io = {
    inside: false, say: l => console.log(plain(l)), stopped: () => new Promise(() => {}), // Ctrl+C ends the program
    secret: q => new Promise(ok => {
      if (!process.stdin.isTTY) return ok(null);
      const out = quietly(process.stdout), rl = readline.createInterface({ input: process.stdin, output: out, terminal: true, historySize: 0 });
      rl.on('close', () => ok(null)); process.stdout.write(q); out.muted = true; rl.question('', a => { ok(a); rl.close(); process.stdout.write('\n'); });
    }),
    ask: q => new Promise(ok => {
      if (!process.stdin.isTTY) return ok(null);
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.on('close', () => ok(false)); rl.question(q, a => { ok(yes(a)); rl.close(); });
    }),
  };
  try { await perform(argv, port, io); } catch (e) { console.error(e instanceof Oops ? sentence(e.message) : e.message); process.exitCode = 1; }
}

/**
 * The window FronkChain runs in. It lists blocks as they're made. Enter opens the commands and holds
 * the list back, and `exit` brings it back. The node runs on all the while.
 */
export class Shell {
  constructor({ port, input = process.stdin, output = process.stdout, quit = () => process.exit(0) }) {
    Object.assign(this, { port, output, quit, inside: false, held: [], lines: 0 });
    this.view = quietly(output);
    this.rl = readline.createInterface({ input, output: this.view, terminal: true, prompt: '', historySize: 100, completer: l => { const c = [...Object.keys(ALL), 'help', 'exit', 'quit'].filter(x => x.startsWith(l)); return [c, l]; } });
    this.queue = Promise.resolve();
    this.rl.on('line', l => {
      if (this.waiting) { const w = this.waiting; this.waiting = null; return w(l); }  // an answer, or the end of `watch`
      this.queue = this.queue.then(() => this.line(l));
    });
    // Without a keyboard (Ctrl+D, say) this goes back to being a plain list of blocks.
    this.rl.on('close', () => { this.closed = true; this.waiting?.(''); if (this.inside) this.leave(); });
    this.rl.on('SIGINT', () => {
      if (this.waiting) { const w = this.waiting; this.waiting = null; this.output.write('\n'); w(''); }
      else if (this.inside) { this.output.write('\n'); this.leave(); }
      else this.quit();
    });
  }
  hint() { if (!this.closed) this.print('Press Enter for commands like balance, send and battle. FronkChain keeps running.'); }
  print(l) { this.output.write(`${plain(l)}\n`); }
  /** What the node has to say. Kept for later while somebody is typing. */
  log(text) {
    if (this.inside) { this.held.push(text); if (this.held.length > 500) this.held.shift(); return; }
    this.print(text);
    if (++this.lines % 25 === 0) this.hint();
  }
  /** A password: not shown, and not left behind for the up arrow. */
  async secret(q) {
    this.output.write(q); this.view.muted = true;
    try { const a = await this.next(); if (a && this.rl.history) this.rl.history = this.rl.history.filter(h => h !== a); return a || null; } finally { this.view.muted = false; this.output.write('\n'); }
  }
  next() { return new Promise(ok => { this.waiting = ok; }); }
  async line(text) {
    text = text.trim();
    if (!this.inside) {
      this.inside = true;
      this.rl.setPrompt('fronk> ');
      this.print('The list of blocks is paused, and FronkChain is still running.');
      this.print('Try: balance, send anna 5, battle, watch. Type help for all of them, or exit for the blocks.');
    }
    const w = words(text), first = w[0]?.toLowerCase();
    if (['exit', 'back', 'close'].includes(first)) return this.leave();
    if (first === 'quit' || first === 'stop') {
      this.output.write('Stop FronkChain? Your node stops earning until you start it again. (y/n) ');
      if (yes(await this.next())) return this.quit();
    } else if (first) {
      // People paste what the notes say, so let them.
      if (first === 'node' && /fronk\.js$/.test(w[1] ?? '')) w.splice(0, 2);
      try {
        await perform(w, this.port, { inside: true, say: l => this.print(l), ask: async q => { this.output.write(q); return yes(await this.next()); }, secret: q => this.secret(q), stopped: () => this.next() });
      } catch (e) { this.print(e instanceof Oops ? sentence(e.message) : e.message); }
    }
    if (!this.closed && this.inside) this.rl.prompt();
  }
  leave() {
    this.inside = false;
    this.rl.setPrompt('');
    const held = this.held.splice(0), last = held.slice(-15);
    this.print(held.length ? `Back to the blocks. ${held.length > last.length ? `The last ${last.length} lines` : 'What you missed'}:` : 'Back to the blocks.');
    for (const l of last) this.print(l);
    this.hint();
  }
}
