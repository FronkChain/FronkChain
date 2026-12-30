# FronkChain

A small blockchain with its own coin, FRONK. It gets its rhythm and its luck from [ORE](https://ore.com), a mining game on
Solana, and it runs on the computers of the people who use it. For fun.

> **This is a test version.** It posts to Solana's free test network (devnet). FRONK can't be bought and has no price, and
> balances may start over one day. It isn't made or endorsed by ORE. If somebody sells you a FRONK token, it's a fake.

![The battle](docs/battle.png)

## Get it

1. Download the newest zip from [Releases](https://github.com/FronkChain/FronkChain/releases/latest). Most people want
   `FronkChain-….zip`. The one with **Core** in its name leaves out the games.
2. Unzip it and follow **[the setup guide](SETUP.md)**. It works on Windows, Mac, Linux and Android.
3. If a friend invited you, paste their code on the wallet page.

You need [Node.js](https://nodejs.org) 18.17 or newer, and nothing else. There are no other packages.

**Updating?** See **HowToUpdate.txt**, and never delete or share your `data` folder. That's where your wallets are.

## What's in it

- **A wallet and a node in one program.** Everybody who runs it checks every block. Nobody has to be believed.
- **Real ORE rounds.** Each one makes a block, and its random number decides everything that takes luck.
- **Games:** farm, fish, raise a creature, fight for Red or Blue, trade, and paint on a wall together. They run as an app on the
  chain, by the same rules as anybody's app.
- **Apps by anybody.** `BUILD AN APP.txt` shows how to make one.

![The ranch](docs/ranch.png)

## Good to know

- `SECURITY.md` says how to report a problem in private, and what nobody will ever ask you for.
- `SPOILERS.md` lists the files that give away surprises.
- `CREDITS.md` says who made what. The code is under the MIT License.

The rest of this page is for people who want to know how it works, or start a chain of their own.

## Start a chain (one person does this)

Install [Node.js](https://nodejs.org) 18.17 or newer, open a terminal in this folder, then:

    node fronk.js create
    node fronk.js

Open http://localhost:4040. The node gets the test SOL it needs from the free faucet at 0tx.io (`--no-faucet` turns that off). If the wallet says it still needs some, click the cog on the wallet page and copy the address under **Fuel**.
Paste it into faucet.solana.com. It's free, and it isn't real SOL.

A new chain has nothing on it but its own rules, and nobody starts with any FRONK. Once the founder has earned about 100,
`node fronk.js openfronkonomy` puts Fronkonomy on it, as an app like any other.

There are two downloads of the same program. **Suite** has Fronkonomy's pages. **Core** is only the chain, the wallet and the
explorer (`"edition": "core"` in `package.json`, or start with `--core`). They run the same rules and agree on everything.

## Build an app

`BUILD AN APP.txt` is the short version, `builders/README.md` the whole guide. `src/vm.js` runs the apps and `src/apps.js`
has the rules around them. Fronkonomy's own source is in `fronkonomy/`.

## Join a friend's chain

Put the `genesis.json` they send you in this folder, then run `node fronk.js`.
Send them your address so they can send you some FRONK to lock.

**To invite people, send them the zip with your `genesis.json` in it. Never send your
`data` folder; it holds your keys.**

New nodes start from the latest **checkpoint**: a signed copy of every balance, stored on
Solana. They then only read the few rounds since. There's a full copy every 1,000 blocks
and a small update every 10. A new node begins by trusting the founder's signature, then
follows the lockers' signatures from one checkpoint to the next. Every 100th, 1,000th and 10,000th checkpoint is also listed
at an address of its own, so nobody has to read all of them (`LEVELS` in `src/checkpoint.js`). Each release says who the lockers were at
the time (`src/anchor.json`, made with `node test/anchor.mjs <data folder>`). If more than half of them, by locked FRONK, still
sign, a new node goes straight to the newest checkpoint. To trust nobody and re-read
every round since the beginning instead, run `node fronk.js --full` from a fresh folder. That reads each miner's
transactions from ORE, about a minute per round, so it's only practical for a young chain. See **The whole history** below
for the quick way.
That is slow: the free Solana server allows about one missed round a minute.

The **Explorer** tab shows who made each block, where its FRONK went, and any address's
balance, for the last 200 blocks. A node that started from a checkpoint fills in the older
ones in the background, about one a minute. Doing so replays them, which also checks that
those checkpoints were honest.

Everyone at the same block should see the same fingerprint in the wallet.

The same goes for rounds missed while your node was off. If catching up is too slow, make a free account with a Solana RPC provider and run
`node fronk.js --rpc https://your-mainnet-url`.

## The whole history

Nodes keep the last 200 blocks. **Settings, Blockchain history** (or `history full` in the terminal) keeps everything since
block 1 instead: any block in the explorer, and all that an address ever did on its profile.

- Whoever posts a hundredth checkpoint also posts the hundred blocks before it, squeezed into a *pack* of a few posts, at an
  address of its own (`src/history.js`). If they don't, other lockers do. A pack has no signatures, which would be most of it.
- A node that wants everything works its way back from the newest block (`src/historian.js`), 1,000 posts per request. The
  history can be picked up at any full checkpoint, so it's cut into stretches there, and several are checked at once, each in a
  thread of its own (`src/checker.js`). At most all cores but two are used, and never more than six.
- A stretch only counts once playing it back ends exactly where the one after it begins, up to the node's own chain. Every
  fingerprint covers the one before it, and since `REFIGHT_FROM` also every detail of the block (`recordOf` in
  `src/chain.js`), so neither the packs nor the checkpoint it started from can be wrong about anything. False ones are dropped
  and others are tried.
- Blocks from before `REFIGHT_FROM` go in whole, with their signatures. No blocks come
  with the program. A node with the full history posts any that were never posted, such as the first ones, and that takes only
  one node. Blocks that it set aside when it skipped ahead (`old-history-before-block-…`) count as well.
- A node that keeps only the newest blocks can still open an old one (`src/lookup.js`). It jumps to that moment on Solana, takes
  the last full checkpoint and at most ten packs, and plays them back. That shows that the block fits together, not that it's
  what really happened, and the page says so. It doesn't work for blocks from before the first full checkpoint under
  the new rules, except on a chain younger than 1,000 blocks.
- `src/shelf.js` keeps the result in `data/full`: finished blocks, a hundred squeezed together, and the packs. Measured on real
  blocks that's about 0.9 KB per block, so roughly 90 MB per 100,000 blocks.
- `history save` writes all packs to one file next to the data folder. It holds no keys. Anybody can load it, and their node
  checks every block in it.

Since `REFIGHT_FROM` the long lists in the ledger are fingerprinted in 4,096 groups, and only groups that changed are read
again (`Book` in `src/chain.js`). With 100,000 accounts a block takes about 0.1 seconds instead of 0.7.

## Already mined ORE?

Your FRONK is waiting at your Solana address. On the wallet page, open **Link mining** and
connect Phantom, Solflare, Backpack or any other browser wallet that supports Solana message
signing. FronkChain asks it to sign a short plain message for each transfer. That can't move
your SOL or tokens, and you never need to type your seed phrase. Hardware wallets such as
Ledger may not work, because they change the message before signing it.

## Link a node to your mining wallet

From block 500, a miner who runs a node earns up to twice the FRONK, and makes the block
when ORE picks them. To set it up:

1. Lock at least 10 FRONK in a wallet kept in FronkChain. That's your node wallet.
2. On the wallet page, open **Link mining** and connect your mining wallet.
   Choose your node wallet and press **Link with one signature**.
3. Approve one message in your wallet. It costs 0.01 FRONK and can be changed at any time.

The node can't move your SOL, ORE or FRONK, and your mining wallet's key never goes into
FronkChain. The bonus starts once the node has signed a checkpoint, usually within half an
hour. Your ORE bot or browser keeps mining as before. The 6 FRONK share and the bonus go to
the mining wallet, and the FRONK earned for securing the network (blocks and checkpoints) goes to the node wallet.

## Protect your keys

On the wallet page, click the cog, then **Password**. There you can encrypt the keys in `data/wallets.json`. You then
type the password each time FronkChain starts, and the node only takes part once you have.
Nobody can reset it. To start without typing, set `FRONK_PASSWORD` in the environment.

## Public names

From block 210 anyone can claim a public name of 3 to 20 letters and numbers. It costs 1 FRONK (5 from block 3,800),
which is destroyed, plus the usual fee. The first person to claim a name keeps it, and
lookalikes count as the same name. A name you give up is kept from others for 35,000 blocks,
about a month. You can send FRONK to a name, and the wallet shows the address before it sends.

## Just looking

    node fronk.js demo      # a pretend network with fast rounds
    node fronk.js doctor    # check that both Solana networks can be reached
    node fronk.js verify    # replay your history and re-check recent rounds on Solana
    npm test                # includes the attacks from the security audit

## The rules

- **Emissions:** 10 FRONK per ORE created, so 12 a round for now. Never more than 30 million.
  - 6 to that round's ORE miners, in proportion to the SOL they deployed
  - 2 to the miners among them with a linked, working node, also by SOL. Nobody's bonus can be
    more than their normal share, and what's left over is never created
  - 2 to whoever makes the block
  - 2 for agreeing on balances. Up to block 209, one checker per round earns it. From block
    210 it's saved up, and every ten blocks lockers holding two thirds of the locked FRONK
    have to sign the same balances. If they do, signers share 15 of the 20 FRONK and whoever
    posts the checkpoint gets 5. If they don't, it's never created. From block 500, only FRONK
    locked for all ten blocks counts
  - Before block 500: 8 to ORE miners, 2 to the block maker and 2 for agreeing
  - Rewards nobody earns are never created
- **Unclaimed FRONK:** from block 2,000, mined FRONK whose owner never signed anything is
  destroyed after 100,000 to 110,000 rounds. One signed action claims all of it for good.
- **Going silent:** from block 2,000, a drawn node that never posts its block is marked away, and
  nobody waits for it until it posts or signs again.
- **Founder:** starts with 1,000 FRONK. There is no other head start.
- **Making a block:** one ORE miner on the winning square is elected, and from block 500
  their linked node makes the block. If they have none, or it doesn't post, up to three
  stand-ins drawn from people who locked FRONK can. Until anyone
  locks, the founder is the stand-in.
- **Going quiet:** from block 210, a locker who misses three agreements in a row stops
  counting until they sign again. From block 500 they also sit out the next 3 agreements, and 6,
  12, 24, then 48 if it keeps happening. A clean day resets it. From block 4,900 that only happens
  if the agreement failed for want of the missing ones. It doesn't apply when half the
  locked FRONK drops out at once. After 30 rounds without a block, anyone may make one.
- **The founder's role ends.** From block 210 the founder is only a backup. Once ten active
  lockers sign the same agreement and none of them holds over a third, that ends for good.
- **Locking:** at least 10 FRONK. It counts in draws five rounds later. Unlocking takes
  1,100 rounds, about a day (100 rounds before block 500).
- **Locking rewards by itself:** optional, and up to each node. It counts what a wallet earns from blocks
  and checkpoints, and once that reaches the chosen amount plus 0.1 FRONK it sends an ordinary lock for
  everything but the 0.1. It pauses while a wallet has nothing locked.
- **Linking:** one miner per node, and one node per miner. Both wallets sign, and either can
  end it. A node is working if it has 10 FRONK locked and signed a checkpoint in the last 35 blocks.
- **Penalty:** from block 500, a wallet that signs two different answers for one checkpoint
  loses 10% of its locked and unlocking FRONK, which is destroyed, and the rest starts unlocking.
  Being offline is never punished.
- **Fee:** from block 210, each transfer, lock or unlock costs 0.01 FRONK. Half goes to the
  block maker and half is destroyed.
- **Timing:** from block 210, a round settles as soon as the first complete block for it is
  final. Stand-ins may post 8, 13 and 18 seconds after ORE announces the winner, or from block 500 after
  0, 5 and 10 seconds if the elected miner has no working node, and from block 2,000 after 0, 8 and 12. If nobody
  has after 45 seconds, the round has no block and transfers wait for the next one. (Before
  that, every round waits two and a half minutes.)
- **ORE data:** if a round's deployments don't add up to ORE's own totals, nodes stop
  rather than guess.

They live at the top of `src/chain.js`, and `VERSION LOG.txt` lists what changed when. Everyone must run the same rules, so changes
need everybody to update together.

## Honest limits

- **It's a toy.** Unless you set a password, keys are stored unencrypted in
  `data/wallets.json`. The test SOL key, which only holds test SOL, always is. Never put a real
  Solana key in there, and don't sell FRONK or treat it as worth money.
- **Cheating has limits, not proofs.** Lockers with two thirds of the locked FRONK could sign a
  false checkpoint and fool new nodes, though not ones already running. We also can't tell
  whether several nodes are really one person's.
- **Browser wallets can't lock FRONK or make blocks**, because those need signatures around the
  clock. Send FRONK to a wallet kept in FronkChain and lock it there.
- **Speed:** about 1,000 transfers per block at most, and one block per ORE round.
- **Whoever locks the most has the most say** in which transfers get in, though they
  can't fake transfers or balances.
- **Anyone can spam the inbox.** Junk is ignored, but it slows nodes down.
- **Devnet can be wiped** by Solana. Your node keeps its own history, squeezed
  to about half a kilobyte a block.

## From the terminal

Press Enter in the window FronkChain runs in, and type a command. `exit` goes back to the list of blocks,
and the node runs on. The same commands work from any other terminal while FronkChain is running:

```
node fronk.js help
node fronk.js balance
node fronk.js send anna 5
node fronk.js battle rock-bite
node fronk.js watch
```

Anything that costs FRONK asks first. `--yes` skips the question, `--from "wallet name"` uses another
wallet, and `--port` finds a node on another port. The code is in `src/terminal.js`.

## Who can reach your node

Nobody from outside. There is one listening socket, on 127.0.0.1, which other computers can't connect to,
and nodes never connect to each other: they only read and write posts on Solana. Requests that come from
another website are refused, and every request needs a key from the data folder, so other programs that
can't read that folder get nothing. A browser trades the code in FronkChain's window for that key.

The miner chat and ORE Party are off until you turn them on. The chat asks ore.com's server, and ORE Party asks ore.party, which then also sees the wallet address you look up. People's pictures come from ORE's picture store. The node fetches all of it, so your browser never talks to them itself. The Solana servers, the test SOL faucet, and ore.com (for ORE usernames and the winning tile, which you can turn off together in the settings), see the internet address of whoever asks, like any website. No
post contains it. Posts do show which address paid for them, so wallets on one device can be told to belong
together, and when a node is online can be seen from when it signs.

## Backups, and one wallet on two devices

`src/backup.js` locks the wallets and address book in one file with scrypt and AES-256-GCM. If a wallet
password is on, making a backup needs it too. A restored wallet can send at once, but only signs once no
other device has signed with it for 35 blocks. A node that sees a fresh signature by one of its own wallets
that it didn't make pauses that wallet until its owner picks a device.
Before signing, each device also posts a short signed note saying which device it is (`src/device.js`), and
the one that has used the wallet the longest carries on.

## Update notices

`src/update.js`. The founder's wallet can publish a version, the block it's needed by and the zip's SHA-256.
There are no words or links in it, nothing is downloaded by itself, and it has no effect on the chain. Lockers repeat
the newest one every 150 to 190 blocks until 5,000 blocks after its deadline, so that newcomers see it.

When somebody presses **Update now** (or types `update`), `src/updater.js` downloads the zip from this
repository's releases, the only address it knows, and keeps it only if its SHA-256 is the one the founder
signed. `fronk.js`, a small program that starts the node and watches over it, then swaps the files and starts
the new version. If that one doesn't come up, the old files go back. The `data` folder is never touched.

## Fronk, the forum and the wall

These open at block 1,500 (`PLAY_FROM` in `src/chain.js`). The rules are in `src/play.js`.

- **Fronk** is one pet for the whole chain. A meal costs 0.5 FRONK and fills him by a tenth, and
  nobody can feed him twice in a row. He eats a tenth more every week. When he runs empty he dies
  and a new pup moves in. Naming him costs 50 FRONK, once per pup. All of it is destroyed.
- **Alpaca socks** go to everybody who fed him ten times in one life, once he is seven days old.
- **The forum** charges 1 FRONK for a topic and 0.25 for a reply. The ledger keeps a topic for about
  a month after its newest reply, and at most 3,000 posts or 400 KB. The posts themselves stay on Solana.
- **The pixel wall** has 10,000 squares and 16 colors. A fresh square costs 0.05 FRONK. Painting
  over somebody costs double the last price, and that halves every day, but from block 3,800 never below 0.1.

## Fishing

It opened at block 2,000 (`FISH_FROM` in `src/chain.js`). A second game starts at block 2,700 (`REFISH_FROM`)
with the rules in `src/fishing.js`. The first game's are kept unchanged in `src/fishing1.js`, for reading older
blocks. The block that starts the second one pays out the pot, notes who fished (`veterans`), and clears the rest.

- Casts are collected like battle moves: straight from Solana, posted in the first 40 seconds of a round, decided by the number that round ends with. Later ones wait for the next block.
- A cast names a block and counts in that one or the two after it. An angler can use each block number once, so posting a copy of somebody's cast does nothing. One that comes too late costs nothing.
- Of what's spent on casts, rods and bait, 35% goes into the daily pot, 15% into the season's, and half is destroyed. For a level 6 rod it's 30%, 10% and 60%.
- The daily pot is its own number in the ledger, not an address. A quarter goes to the catch of the day. The rest goes to one angler, drawn with ORE's number of the day's last round, where every point is a ticket.
- Rods are kept for good, except level 6, which goes back to 5 after 7 days (worked out when needed). Every 30 days a season ends: its best three share the season's pot, 50%, 30% and 20%, and the points start over.
- A full tank refuses presents, and an angler's own catch pushes out presents first.

- The ledger can't see ORE. When you connect a browser wallet, your node looks up how much ORE it holds (liquid, staked and unclaimed) on Solana's main network, reading only, and shares it with nobody.

## The Fronkonomy

It starts at block 3,800 (`REFIGHT_FROM`) with the rules in `src/farm.js`. Until then, a block with any of these actions in it is ignored, because older versions can't read it.

- **Days** end at 0:00 UTC: with the first block whose ORE round ended after that, by Solana's clock. The ledger counts them (`calendar`), and 30 make a season. If ORE stood still for several days, that is one end of a day. Before block 3,800 a day was 1,108 blocks. The first block of the new rules ends the last of those days, so its pot goes out then. Rent and level 6 rods still last 7 × 1,108 blocks, about a week.
- **The farm.** A field has 25 plots, like ORE's board. Each round adds one water to the winning tile of every field, or two if miners put in more SOL than in the ten rounds before, on average. Rain is one running count per tile, so a plot only stores when it was planted, and rain costs the ledger the same for one farmer or ten thousand.
- **Luck is decided one round later.** Golden crops, burnt meals and blessings use the number of the round after the action, so nobody can wait for a good number and then act.
- **Seeds**: 35% to the day's harvest pot, 15% to the season's, half destroyed. The daily pot goes to one farmer, and every point is a ticket. The season's goes to the best three: 50%, 30% and 20%. Rent is destroyed.
- **The kitchen** takes a fish and three crops. One in five meals Fronk craves blesses the cook's team for 25 of its turns: two more tiles light up for each move. Blessings don't add up.
- **The market.** Goods leave the seller's store when they're listed. The buyer pays 5% on top, the seller gets 5% less, and both are destroyed.
- **The auction** holds the highest bid, and gives it back when somebody bids more, at least 5%. It closes at the end of the day, whenever the last bid came in, and the next one opens in the same block. A bid that gets into a block after that costs nothing. The winning bid is destroyed. A hat nobody bids on is gone.
- **Drops.** One battle move in ten turns up bait or a seed. The shop's price for it is taken out of that move's 1 FRONK, and half of that goes to the pots, as if it had been bought there.

## The battle

It opened at block 2,000 (`FIGHT_FROM` in `src/chain.js`) with the rules in `src/battle1.js`, which must stay as they are. New rules start at block 3,800 (`REFIGHT_FROM`), in `src/battle.js`. The 25 monsters are in `src/monsters.js`, numbered from 6, so a move for one game can't be used in the other. A hash of an address decides its side. A move costs 1 FRONK, destroyed except for the small part that pays for drops (5, all destroyed, by the first rules).

- Every tile has its monster. When one faints, the winning tile of the next ORE round picks who comes in (`drawOne`), and that side moves first. A round nobody won picks nobody, and the next one does.
- Every move lights up some of ORE's 25 tiles. The tile ORE lands on decides whether it's a full hit, or a weak one or a miss. `tilesOf` gives the same tiles to everyone before they pick. Scattered ones change every turn.
- Types change the number of tiles. Attack, defense and their special pair change how hard a hit lands. Shields, healing and boosts can't be used twice in a row, so a fight always ends.
- Moves posted in the first 40 seconds of an ORE round are decided by that round, and later ones by the next, so nobody can know beforehand. One that comes too late for its turn costs nothing.
- Nodes read moves straight from Solana, so a block maker can't leave one out. After 92 blocks without a move the monster attacks by itself.

If a node's ledger files are damaged or were edited, it sets them aside and reads the chain again.
`node fronk.js --rebuild` does the same on request. Wallets are never touched.
