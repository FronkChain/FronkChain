# Build an app on FronkChain

An app is a small program that lives on the chain. It can hold FRONK, take payments, pay people out, remember things, use ORE's random number and do things later by itself. Every node runs it and gets the same result, so nobody has to trust you, and nobody has to approve it either.

An app has two halves:

- **Its rules** are the program on the chain.
- **Its pages** are your own website, wherever you like. They don't go into FronkChain. People come to you, and approve every payment in their own wallet.

Apps are open on the demo chain, and on every chain made with version 0.16.0 or later.

Short on time? `BUILD AN APP.txt` in the main folder says the same in two pages.

## Ten minutes to your first app

You need [Node.js](https://nodejs.org) 22 or newer. In the FronkChain folder:

```
cd builders
npm install        (once)
npm run build      turns apps/*.ts into out/*.wasm, and says what each one costs
npm test           runs them on a pretend chain in memory
```

Now try it for real, on a demo chain with made-up rounds and made-up FRONK. In the FronkChain folder:

```
node fronk.js demo --core --site 4050 --app 1
```

In a second window, once it has made a few blocks:

```
node fronk.js publish builders/out/guestbook.wasm updatable
node fronk.js apps                (a minute later: your app has a number)
node builders/serve.mjs           (shows builders/site at http://localhost:4060)
```

Open http://localhost:4060, connect, and sign the guest book.

## Writing the rules

Apps are written in [AssemblyScript](https://www.assemblyscript.org), which looks like TypeScript. Start from `apps/guestbook.ts`. `apps/pond.ts` is a small game with a pot, luck and a daily winner. Other languages work too if they make plain WebAssembly without floating point numbers.

An app has up to three functions:

| Function | When it runs |
|---|---|
| `call()` | Somebody uses the app. Required. |
| `wake()` | In a later block, if the app asked for it. Only here there's a random number. |
| `view()` | A page wants to show something. Free, and it can't change anything. |

What it can do, from `lib/fronk.ts`:

| | |
|---|---|
| `caller()`, `amount()`, `input()` | who, how much FRONK they sent (in millionths), and up to 600 bytes they sent along |
| `keep(name, value)`, `read(name, size)`, `drop(name)` | its notes: names up to 64 bytes, values up to 1,024 |
| `pay(who, amount)`, `burn(amount)` | its own FRONK only |
| `balance()`, `spare()` | what it holds, and what it could still pay out |
| `wake(block)`, `random()` | come back later, and 32 random bytes from ORE when it does |
| `square()`, `lode()`, `round()` | in `wake()`: ORE's winning square, whether the Motherlode was hit, and which round it was |
| `early()` | whether this was sent before betting closed in ORE's round. Then `wake(height())` lets that very round decide |
| `look(app, question, size)` | read what another app shows |
| `sol()` | in `wake()`: all the SOL in ORE's round, in billionths |
| `locked(who)`, `signed(who)`, `named(text, to)` | FRONK somebody has locked, checkpoints they signed, and whose public name something is |
| `fee(amount)` | pay some of its FRONK as a fee: half goes to the block maker, half is destroyed |
| `left()`, `more(steps)` | how many steps this run still has, and whether there's room for another item of a long list |
| `height()`, `time()`, `self()`, `sha256(bytes)` | |
| `fail(why)` | stop, and undo everything. People see why |

**If anything goes wrong in a call, all of it is undone** and the person gets their FRONK back, except for the fee.

## What it costs

| | |
|---|---|
| Using an app | 0.01 FRONK, like any other transaction. Up to 100,000 steps are included. |
| More steps than that | 0.1 FRONK for each million. The price climbs while blocks are more than half full, and comes down again after. |
| Being woken | The same price for steps, paid by the app itself, plus about 0.0005 FRONK each time. |
| Putting it on the chain | 0.001 FRONK a byte, after squeezing. |
| Keeping notes | Free, but the app has to hold 0.0002 FRONK for each byte. That's free again when the note is dropped. |

Limits: 5 million steps a call, 20 million a block, 256 KB of program, 4 MB of memory. In your tests, a block's `events` say how many steps each call took.

## Your website

Copy `site/fronk-site.js` next to your page and look at `site/index.html`.

```js
const fronk = new Fronk({ app: 1, door: 'https://api.your-site.com' });
fronk.connect();                                // their address, from their own FronkChain
fronk.connectWallet('Phantom');                 // or from a Solana wallet
fronk.use({ data: 'gm', pay: 0.1 });            // they approve it, and it counts in about a minute
await fronk.view();                             // the bytes your app shows
```

`door` is how your page reads the chain. Run a node on your server with `--site 4050 --app YOUR_NUMBER --from https://your-site.com`, and let your web server pass `https://api.your-site.com` on to `http://localhost:4050`. `--from` names the websites whose pages may use it, with commas in between; pages on your own computer always may. Pass on nothing else: port 4040 is your own wallet and must never be reachable from outside.

People with FronkChain post their own calls. For people with only a Solana wallet your node posts them, which costs your node a little SOL each time.

**An address is not a login.** Anybody can claim to be any address on your page. Never show something private, or hand anything out, because of an address alone. Let the app's rules decide: there, `caller()` is always real.

## Before you publish

- **Fixed or updatable?** Fixed means nobody can ever change the rules, including you, also not to repair a mistake. Updatable means you can. People see which one it is when they pay. An update counts about a day after you publish it.
- **You can stop an updatable app in an emergency.** `node fronk.js pause <app number>`, or Settings, Your apps. From the next block nobody can use it, it isn't woken, and no FRONK moves in or out, not even back to people. The fix still takes its day. Let it go on with `resume <app number>`. It goes on by itself after 3,300 blocks, about three days, and you can pause it again 10,000 blocks after the last time began. An app that's fixed forever can't be paused.
- **Everything is public**, including every note and every call. Don't keep secrets in an app.
- **Don't make luck from anything but `random()`.** Block numbers and times can be known in advance.
- **Take the bet first.** Decide with the random number in `wake()`, and never let people back out after they could know it.
- **A `wake()` that runs out of steps is undone, and nothing wakes the app again** until somebody calls it. Check `more(steps)` in long lists, and go on in the next block.
- **Leave FRONK for its notes and wakes.** An app that can't pay for being woken sleeps until somebody calls it again.
- **Lists that grow forever** get slow and dear. Keep the last twenty, not all of them.
- **Anything people can add to for almost nothing, somebody will fill up.** A thousand tiny notes by one stranger can make a list too long to go through, or use up the FRONK your app needs to hold. Charge for it, or limit it for each person.
- **An update keeps the notes.** If the new version writes them differently, it has to be able to read the old ones too.
- **Test the mean things**: paying too little, paying twice, calling twice in one block, sending garbage.
- If your app will hold a lot of other people's FRONK, let somebody else read it first.
