# Privacy & security

Vibed by [@0xVerso](https://x.com/0xVerso)

Lurk is an independent extension for Axiom. You can [try the simulator](https://versoxbt.github.io/lurk/) without installing it or signing in. The demo uses simulated trades and token cards with selected public KOL names and portraits. Any sound you choose in the demo is processed locally and cleared when you reload the page. It does not run the tracker, connect to Axiom, read your extension storage or ask to connect a wallet. GitHub Pages serves the page and its assets.

## What the extension can see

Scripts load on `https://axiom.trade/*` at page start so that they can follow navigation into Pulse without reloading. This is access to the site, including pages where you may be signed in. Review the code before installing and check the source again when updating. There is no separate login, backend or analytics service.

- The extension does not request or extract private keys, recovery phrases, personal portfolio balances, passwords, cookie values or site storage. It never uses a wallet provider, signs a message or submits a trade. Stop if a supposed update asks for these.
- Lurk compares each visible trade with the public deployer address for that token and chain from Axiom’s Pulse worker. Matches use distinct alert colors. The optional deployer meter computes the fraction remaining from launch size, supply and deployer holding percentage for tracked deployers. Turn off both **Deployer & side positions** and **Real V** to stop history requests. Trade colors remain enabled.
- SIDES and Real V use token amounts, trade values, execution prices, timing and transaction identifiers from Axiom’s Solana tracker and token history. Real V subtracts tracked deployer and linked wallet trades from the volume on the card. On an active Pulse tab the extension can send a read-only `POST /transactions-from-traders` to `sol-api1.axiom.trade` using the existing Axiom session. Only mounted tokens with a tracked deployer qualify. The request contains the token mint and public addresses for linked side wallets in your tracker. Real V adds the deployer’s public address and can work without tracked sides. The browser handles authentication. History is used for these estimates only. No Solana RPC service is contacted.
- With alerts enabled, the active Pulse tab matches public addresses, nicknames and emoji from the tracker to trades. It filters the site's existing worker and WebSocket traffic. The page bridge also watches for tracker changes. If needed, it repeats a read-only `GET /tracked-wallets` on Axiom’s Solana or Base API using your existing Axiom session. The browser handles authentication. There is no separate group API call.
- Group alerts use trade rows shown in the open Activity panel, including the displayed member name. You can switch these alerts off in **Pulse feed**. The extension does not save group chat history.
- Alerts are displayed on the page. A person looking at your screen, a screen recording or another script on the page could see displayed names and trade amounts. Hide fields under **Trades** before streaming. Avoid sharing raw screenshots, logs and network captures.

## Optional Solana presets

Wallet List includes the Lurk KOLs catalog of 369 public Solana addresses and a Lurk Deployers catalog of 53 main and 133 possible side addresses. Side links are estimates based on public activity and manual labels. The extension keeps a separate local import record for each preset. If both catalogs contain an address, the first import keeps it. Only a confirmation in the extension starts an import, update, restore or cleanup. An update can append newly listed missing addresses to a previously activated group. Activation sends missing addresses, labels, emoji, alert flags and a unique group name to Axiom. Restore adds back missing entries from that import. It also enables trade notifications and updates emoji on unchanged preset rows. Wallets you tracked before activation are excluded.

The extension bundles one WebP sheet of public profile pictures from X, Axiom, FOMO and Pump. Wallet List and Pulse match them locally by Solana address and preset membership. The browser makes no external requests for pictures. Images stay in the extension and do not change your Axiom tracker. The sheet and four animation files are available to pages on axiom.trade.

Before cleanup the extension compares two fresh reads with the local record, including group ID, creation time and settings. It can delete the group in one request only when every member matches an unchanged, exclusive addition. A mixed group uses individual, spaced removal requests. Avoid editing the tracker during cleanup. The server cannot check the extension’s local record for concurrent changes after the last read. The menu animates only changes verified against the resulting list.

**Reconnect** is optional when a prior import record is missing. Wallet List checks generated Solana group names, public preset entries, exclusive membership, creation times, names, emoji and alert settings. It suggests matching batches of at least two wallets created within two minutes. This cannot establish who created the entries. Review the original group name and count before confirming. A second read checks the selection, then Lurk saves local fingerprints of the matching entries. Reconnecting makes no tracker changes. Removal requires another review and confirmation. Older group names are shortened in Wallet List only.

These operations use the signed-in browser session on an active Pulse or Trackers tab. The isolated content script reads `GET /tracked-wallets` on `sol-api1.axiom.trade`. Writes go to `api.axiom.trade` using `POST /import-tracked-wallets-v3`, `POST /remove-tracked-wallet-v3` and `POST /remove-group-v3`. Lurk reuses the verified list for trade alerts. The menu receives preset names, public addresses, emoji and counts for progress. On a rate limit the browser remembers the next check time. Writes require confirmation again. See `presets.js` and `preset-tab.js`.

Wallet List reads names, emoji, group IDs and memberships from the same tracker response to reproduce your personal folders. Personal folder names and membership lists stay in memory. The Pulse tab remembers which folders you opened for up to 45 seconds after the menu closes. Lurk Deployers and Lurk KOLs use the import records to distinguish additions from references to wallets already tracked elsewhere. A personal reference never grants permission to remove the wallet. Clicking **Copy address** writes that wallet’s full public address to the clipboard. Lurk does not read the clipboard. If the browser blocks copying, the menu selects the address for manual copying.

## What stays in your browser

| Data | Retention and controls |
| --- | --- |
| Tracker directory and matching trades | While alerts are active, the Pulse document keeps its directory in memory. A tab switch or a same-page token visit retains it for up to 45 seconds. The menu keeps a temporary view. No trade alerts are replayed on return. Disabling alerts clears the active list. A session change or rejected sign-in invalidates cached membership. |
| Preferences, uploaded sound clips and filenames | Local extension storage. New audio imports save at most the first 3 seconds. Change a setting or remove the custom sound in Trades. |
| Muted wallets | Only the network and public address. They apply across Axiom accounts in this browser profile. Unmute to remove an entry. |
| Preset cleanup record | The local group name, ID, time, candidate preset addresses during import and fingerprints of verified additions. A confirmed cleanup clears that record. Interrupted operations retain it so you can check again. The record is specific to this browser profile. |
| Public token metadata | Session cache shared by Pulse tabs, capped at 3,500 addresses. Includes launch timing, post ID, name, ticker and quote. Entries unseen for ten minutes expire on the next batch. A browser restart or extension reload clears the session cache. No requests to X. |
| Side positions and Real V | During tracking the tab keeps a bounded history of fills and transfers in memory for up to 192 creator and token combinations, with up to 192 entries per wallet. A short tab or token visit can keep receiving changes for up to 45 seconds. Lurk does not save the ledger to disk or send it to the service worker. Reloading clears it. Eligible cards can rebuild it from Axiom history. |
| Deployer position | The tab keeps a rolling snapshot of public card fields for up to 512 pairs per column so partial updates can be applied even before the tracker loads. A table replacement or row removal supersedes old entries. Closing or reloading the tab discards the snapshot. Developer data stays out of extension storage and the background worker. |
| Update preferences and check status | Local extension storage holds your switch, check time, latest valid version and failure flag. |

Deactivate each active preset before clearing local data or removing the extension. Uninstalling clears the browser record but leaves tracker changes in Axiom. The files you downloaded and any copies or backups remain on disk.

## Updates and outbound requests

Automatic checks are on by default. Switch them off under **Help → Updates**. On browser startup, when Pulse is active or when you open the menu or panel, the extension can check the [latest public release](https://api.github.com/repos/VersoXBT/lurk/releases/latest) at most once per 24 hours. **Check now** requests a fresh check even if automatic checks are off. The alerts switch controls trading alerts independently.

This is a fixed HTTPS GET with credentials omitted, no referrer and no query string. GitHub receives ordinary network metadata such as your IP address and browser headers. The extension sends no account information, wallet list, trades, settings or installed version. It reads a release number and checks for a matching published ZIP. It does not fetch or execute remote code. A notice opens the official release page only when clicked. You decide whether to download, inspect and install the files. Offline checks never block alerts.

## Browser permissions

- **storage** saves the local settings and temporary card history described above.
- **offscreen** lets Chrome, Brave and Opera play short sounds when the menu is closed. Firefox uses its own non-persistent extension background page for audio.
- **sidePanel** opens settings beside Pulse in Chrome and Brave. Opera and Firefox register a native sidebar. Opera can also open settings in a separate window linked to the window where you clicked the button.
- Firefox declares **Website content** because tracker actions and history lookups send site data such as public token and wallet identifiers to Axiom. These requests are described above. No analytics or external wallet database is involved.

The extension does not request access to all sites, browser history, cookies or wallet extensions. Alert animations use CSS and four packaged WebP sheets. Only pages on axiom.trade can load those sheets and the bundled portrait sheet from the extension. Sounds and their Combo variations play locally. The sequence position is held in memory. The extension sends no playback data to sound providers. Opening a link to GitHub, Axiom or the author's X profile is normal browser navigation. The author credit is a plain link. No social widgets or tracking scripts load with it.

## Inspect the implementation

The files can be read directly in the ZIP or in the repository’s [extension directory](https://github.com/VersoXBT/lurk/tree/main/extension). Start with `manifest.json`, `bridge.js` (tracker), `group-feed.js` (activity), `card-meta.js`, `card-history.js` (markers), `updates.js` (version checks) and `background.js` (audio). This description covers the supplied code. It is not a third-party security audit.
