# Set up FronkChain

It takes about 5 minutes, plus up to 15 minutes in which your node catches up by itself. Everything on it is free.

**Before you start**
- FronkChain **never** needs a recovery phrase or a private key. Nobody who helps you needs one either.
- It never asks a Solana wallet to approve a transaction, only to **sign a message**. If your wallet shows a transaction, cancel it.
- It's a test version. FRONK can't be bought and has no price.

[Windows](#windows) · [Mac](#mac) · [Linux](#linux) · [Android](#android) · [Get your first FRONK](#get-your-first-fronk) · [If something doesn't work](#if-something-doesnt-work)

iPhones and iPads can't run it.

## Windows

1. Download **FronkChain-0.17.3.zip** from [Releases](https://github.com/FronkChain/FronkChain/releases/latest), under **Assets**. Not the one with Core in its name, and not "Source code".
2. Right-click the zip, choose **Extract All**, and pick your personal folder (`C:\Users\yourname`). Desktop and Documents often sync to OneDrive, which can damage FronkChain's files.
3. Open the new `fronkchain` folder and double-click **Start FronkChain (Windows)**. If Windows shows a warning, choose **More info**, then **Run anyway**.
4. If it asks to install Node.js, press **Y**. That's the free program FronkChain runs on.
5. Your wallet opens in the browser. If the page asks for a code, it's in the black window.
6. Leave the black window open. Closing it stops your node.

## Mac

1. Install the **LTS** version of [Node.js](https://nodejs.org).
2. Download **FronkChain-0.17.3.zip** from [Releases](https://github.com/FronkChain/FronkChain/releases/latest) and open it to unzip it. Keep the folder out of iCloud, for example in your home folder.
3. Right-click **Start FronkChain (Mac)** and choose **Open**. If it's blocked, allow it in **System Settings > Privacy & Security**.
4. Your wallet opens in the browser. If the page asks for a code, it's in the terminal window. Leave that window open.

## Linux

Install Node.js 18.17 or newer, unzip the download, and run `node fronk.js` in the `fronkchain` folder. Open the link it shows.

## Android

1. Install **Termux** from [F-Droid](https://f-droid.org). The Play Store version is more limited.
2. Download **FronkChain-0.17.3.zip** from [Releases](https://github.com/FronkChain/FronkChain/releases/latest) in your phone's browser.
3. Open Termux, paste this whole line and press Enter. It installs what's needed and starts FronkChain, which takes a few minutes. Allow access to files when it asks.

   ```
   pkg update -y; apt-get full-upgrade -y -o Dpkg::Options::=--force-confold; pkg install -y nodejs-lts unzip && { [ -d ~/storage/downloads ] || termux-setup-storage; until ls ~/storage/downloads >/dev/null 2>&1; do sleep 1; done; cd ~; if [ -d fronkchain/data ]; then echo "FronkChain is here already. To update it, see HowToUpdate.txt"; else Z=$(ls -t ~/storage/downloads/FronkChain-[0-9]*zip | grep -v Core | head -1) && unzip -tq "$Z" && unzip -oq "$Z" && cd fronkchain && { termux-wake-lock; node fronk.js; }; fi; }
   ```

4. Termux shows a link that starts with `http://localhost:4040`. Hold your finger on it to open it in Chrome.
5. So that Android doesn't stop it: **Settings > Apps > Termux > Battery > Unrestricted**.

**Has your phone restarted?** Open Termux, type `fronk` and press Enter. Termux reminds you of that each time you open it. Then open the new link it shows, because the code in it changes with every start.

To have it start by itself after a restart, install **Termux:Boot** from F-Droid, open it once, and enter this in Termux: `mkdir -p ~/.termux/boot && ln -sf $PREFIX/bin/fronk ~/.termux/boot/fronk`

Uninstalling Termux deletes your wallets, so make a backup first: press Enter in Termux while FronkChain runs and type `backup ~/storage/downloads`

## Get your first FRONK

Wait until the top of the page says that your node has caught up. Then use whichever fits you:

**You've mined ORE since 23 December 2026.** You probably have FRONK waiting. To look, paste your mining address into the **Explorer**. To claim it:
1. Open FronkChain's page in the browser that has your Solana wallet.
2. Go to **Wallet > Link mining** and press **Connect Solana Wallet**.
3. Press **Claim** and sign the message. The FRONK are yours about two minutes later.

What you mine is kept for at least 91 days. After you've signed once, it doesn't expire anymore.

**Somebody gave you an invite code.** Paste it into the box at the top of the wallet page.

**Neither.** Copy your address from the wallet page and ask somebody who has FRONK to send you some.

## What next

- **Play:** fish, farm, raise a fronkling, or fight for Red or Blue. Everything is under **Play** in the menu.
- **Help run the network:** lock at least 10 FRONK and leave the program running. You're picked to make blocks now and then, and you share a reward every ten blocks. Unlocking takes about a day.
- **Mine ORE?** Link your mining wallet to your node under **Wallet > Link mining**. That can earn you up to twice the FRONK. The node needs 10 FRONK locked.
- **Set a password** and make a backup, both with the cog on the wallet page.

## If something doesn't work

| What you see | What to do |
|---|---|
| The page asks for a code | It's in the black window (or in Termux). It changes each time FronkChain starts |
| The page doesn't load | Is the black window still open? If not, start FronkChain again |
| "Port 4040 is busy" or "already running" | It's running already. Look for another black window, or restart the computer |
| Catching up takes very long | Up to 15 minutes is normal. Solana's free servers can be slow, so leave it running |
| It needs test SOL | It gets that by itself. If not: cog > **Fuel**, copy the address and paste it into [faucet.solana.com](https://faucet.solana.com). Never send real SOL there |
| My Solana wallet isn't offered | Open the page in the browser that has the wallet's extension |
| Windows says it isn't unzipped | Extract the whole zip first, then start it from the new folder |

Still stuck? Say which system you use, what you did and what you saw, with a screenshot. Hide your code first, and **never** share your `data` folder: your keys are in it.
