# Lurk field guide

[Install Lurk](https://github.com/VersoXBT/lurk#install) · [Interactive demo](https://versoxbt.github.io/lurk/) · [Privacy](PRIVACY.md)

## Try a signal

1. Sign in on [Axiom](https://axiom.trade/) as usual. Open [Trackers](https://axiom.trade/trackers), then [Pulse](https://axiom.trade/pulse) on the same chain. Refresh existing tabs. The extension never asks you to connect a wallet, provide a key or sign anything.
2. Pin Lurk and select **Trades → Buy → Test on Pulse**. The menu stays open after a test. Switch to Sell and repeat. The test shows simulated trades using KOL names, photos and source badges on up to three visible cards per column. A test checks the visuals and sound. A live alert also needs an active stream and a visible matching card.
3. To test meter placement, open **Pulse feed → Deployer & side positions → Test on Pulse**. Sample DEV and SIDES bars labeled **TEST** follow changes to size, position and motion for 10 seconds. Both bars start at 100% and sell down at different rates. Click again to hide the test. Live meters take priority. This test runs silently without requesting trade history.
4. Open settings beside Pulse from the panel button. In Opera, use the Lurk icon in the browser sidebar or the panel button for a separate window that follows the original browser window. Select **EN** to change the interface to French, German or Russian. Open **Help** for privacy, update settings and troubleshooting.

## Buy and sell alerts

**Deployer trades** use light blue for buys and orange for sells when the trader matches the deployer address for that token and chain. All other buys stay green and sells stay red. These colors work even with the deployer meter off.

Both sides start with **Focus** and both position meters use **Flow**. Sound is on for new installations. Buys use **Default chime** and sells use **Player hit**. Lurk keeps your saved choices when available. Retired effects fall back to **Focus**. If a saved sound is unavailable, either side falls back to **Default chime**.

Set the sound, volume (0–100%), effect and duration (0–3 seconds) separately for buys and sells. Zero seconds hides the visual. Choose whether to show the wallet avatar, name and trade amount. Live alerts respect reduced motion unless you opt into full animation.

**Subtle** includes **Rise**, **Fade**, **Slide**, **Focus** and **Soft echo**. **Motion** adds **Liquid ink** on buys or **Blood spill** on sells, plus **Edge light**, **Glass wave** and **Fine scatter**. Green ▲ and red ▼ mark the side of the trade.

Drag the alert or the four-way arrow to see the position change on Pulse. Releasing the pointer saves the change. Drag the diagonal arrow to scale the alert and its animation together from 50% to 175%. The − and + buttons adjust the scale in 5% steps. Press Esc to cancel a drag. **Reset** above **Test on Pulse** restores the original position and 100% scale for the selected side only.

Position follows the space available on each card. Short rows limit magnification to keep the wallet label visible. At high zoom, the edges of an effect can extend past the edges and get clipped.

## Sound

Choose a local audio file up to 24 MB for each side. The extension saves only the first three seconds, or the entire clip if shorter. Removing a clip restores the default sound for that side.

**Combo** works automatically for all buy and sell sounds, including custom clips. Repeated alerts on the same side with the same sound cycle through five subtle variations after the original. A gap of 1.25 seconds or a change of side or sound starts a new series. **×4** previews four quick triggers, even when live alerts are silent. Live alerts follow trades. During very fast bursts, only the latest pending sound is kept.

## Wallets and group trades

**Wallet List** shows the wallets tracked on the active Pulse chains. Keep Pulse open with alerts enabled. Uncheck a wallet to mute its buy and sell effects and sounds. This leaves your Axiom tracker unchanged. New wallets start enabled. **Enable all** restores all wallets on the displayed chains, including those hidden by search. Tests and migration alerts are independent of these checkboxes.

**Personal** mirrors the folders in your Axiom tracker. A wallet can appear in several folders, but it counts once. Changing its checkbox in any folder changes its alerts everywhere. **Ungrouped** holds wallets without a matching folder. Search by folder, nickname or address. Hover a row or use Tab to reach **Copy address**.

When you switch tabs or visit a token within the same Axiom page, Pulse keeps the list in memory for up to 45 seconds. Return within that window to resume without a blank list. Snapshots older than 20 seconds refresh in the background. Trades that happened while away do not replay. The side panel keeps your filter and scroll position during quick switches.

**Pulse feed → Group trades** is on by default. Keep the group panel open with Activity enabled on Pulse. New buys and sells use the same Buy and Sell settings, including sounds. The 👥 icon marks a group member. The member need not be in Wallet List. If the row contains a muted public address, it stays muted. A transaction signature shared with Wallet Tracker triggers only one alert for that token and side. Historical rows and ordinary messages do not trigger alerts. Trades outside the mounted activity list, including while scrolling through older entries, can be missed.

## Preset controls

**After reinstalling**, open **Wallet List** on Axiom Pulse. Lurk displays older generated folders as **Lurk KOLs** and **Lurk Deployers**. If you see **Reconnect**, check the original Axiom group name and the wallet count before confirming. This restores management in this browser without adding, renaming or deleting anything in Axiom. Choose **Deactivate** separately to review a removal.

If you have several groups for one preset, use the selector below its name. Match the last six characters of the Axiom group code. Each action applies to the selected group only. The wallet folder combines linked entries from all connected groups.

Recovery requires the generated group name, a batch of at least two matching entries and the expected labels, icons and alert settings. Matches are an estimate of a previous import. Reconnect only groups you recognize. Personal overlaps, shared entries and isolated additions stay outside recovery. If all wallets are already tracked and no group qualifies, use the individual checkboxes to mute Lurk alerts.

**Wallet List → Lurk KOLs → Activate Preset** previews the public Axiom KOLs snapshot of 369 Solana wallets. Open Pulse or Trackers, review the number of new entries and confirm. Existing addresses are skipped. New wallets get their own group, trade feed and popup alerts. The first 30 wallets get ⭐, then each set of ten gets a different emoji. The order is fixed before filtering your existing wallets.

**Wallet List → Lurk Deployers → Activate Preset** previews [53 deployer wallets and 133 linked side wallets](https://github.com/VersoXBT/lurk/blob/main/extension/presets/solana/devs.json) on Solana. Confirm to add missing addresses to a dedicated **Lurk Deployers** group. Each **SIDE** row appears under the corresponding **DEV** when both were imported. Names such as `2XZy-side[1]` also appear on trade alerts. Side labels include manual entries and links inferred from repeated early buys or direct SOL and token transfers. They do not prove common ownership. A tracked address keeps its name, group and settings, including when the other preset added it. Restore and Deactivate apply only to the selected preset.

**Lurk Deployers** and **Lurk KOLs** show entries from your active presets. **Already in Personal** means you already track the address. A reference in another folder shares the same checkbox and stays out of that preset’s import and cleanup. Collapsing a folder keeps its alerts active.

The **Lurk KOLs** folder and Pulse trade alerts use a bundled snapshot of profile pictures from X, Axiom, FOMO and Pump. Pictures are matched by Solana address. Missing pictures fall back to the rank emoji. Personal wallets keep their tracker emoji. Use **Trades → On card → Avatar** to hide both photos and emoji on alerts. Updating the extension replaces the snapshot without reimporting wallets.

The platform icon next to **KOL** and above the avatar on buy and sell alerts shows the profile source in the preset. A blue rim marks Axiom, gray marks FOMO and green marks Pump.fun. A wallet can trade elsewhere. Personal wallets keep their original appearance.

`Cented-main` is separate from `Cented-dev` (8YcbyX). The SIDES bar combines `Cented-side[1]` and `Cented-side[2]` only for launches by `Cented-dev`. If the main wallet is already in Lurk KOLs or Personal, it stays there.

**Restore** brings back missing preset entries after a partial cleanup. It also updates rank emoji and enables alerts for unchanged entries. When only updates are needed the button reads **Update alerts**. Check the counts before confirming. Refresh Axiom after import to sync its native notifications. The [Axiom Wallet Tracker](https://axiom.trade/docs/wallet-tracking/adding-wallets) has its own filters for Live Trades.

**Deactivate** removes a dedicated group in one step after checking that every member is an unchanged addition. In a mixed group, only matching entries are removed one at a time. Edited, moved, shared or recreated wallets stay in Axiom. Keep the tab active and avoid editing the group until cleanup finishes. If Axiom rate limits the operation, wait for the countdown, then check the remaining count and confirm again. Use the same browser profile and keep the original group name. Deactivate before uninstalling or clearing extension storage. Pausing alerts alone leaves the tracker intact.

## DEV, SIDES and Real V

**Pulse feed → Deployer & side positions** shows the current holding as a percentage of the deployer's launch purchase, for addresses in your Axiom tracker. For example, a deployer who bought 10% of the supply and now holds 4% has **40%** left. Rebuys can take the number above 100%, with the bar capped at full. The meter needs launch size, supply and holdings from the Pulse feed. A confirmed transition to zero shows **Dev Sold** once. A historical exit, missing data or a rounded 0% on the card won't trigger it.

**SIDES** estimates the combined remaining position for the creator’s linked Solana wallets in your tracker, including wallets already listed in Lurk KOLs or Personal. The Lurk Deployers catalog links public addresses to a creator. The creator must be tracked too. For each token, the extension divides the total left after observed buys, sells and transfers by the sum of the first buys. If two wallets buy 60 and 40 tokens and one sells 30, the result is **70%**. Rebuys can exceed 100%. A confirmed full sale shows **Sides Sold** separately from **Dev Sold**.

**Pulse feed → Real V** estimates the volume left after subtracting buys and sells by the tracked deployer and the linked side wallets in your tracker. For example, $8,000 in volume minus $1,400 in deployer trades and $1,000 in side trades leaves **$5,600**. Transfers do not count. The figure can remain after the wallets sell out. Untracked or unidentified wallets still contribute to it. On a card with an untracked deployer, Lurk skips the history request and hides the figure.

For any Solana quote, including USDC or tokenized stocks, Lurk uses Axiom’s normalized SOL amounts and the card’s USD conversion where available. It can also use dollar trade values or execution prices. A missing price, incomplete starting data or a crowded card can hide the figure.

Drag the Real V preview to move the figure. Resize it from 50% to 175% with the corner handle or the − / + buttons. Choose a swatch, open the color picker or enter a six-digit hex color. **Reset** restores the original position, size and color. **Test on Pulse** shows sample values marked **TEST** for ten seconds, even if your tracker is empty. A second click stops the test. Live values take priority over examples.

On an eligible card, Lurk requests the tracked deployer and linked wallets’ trade history together from Axiom. Real V also works when only the deployer is tracked. The extension combines history with live trades without replaying past alerts. When Axiom omits first-buy flags for a side, the oldest returned trade must be a buy to serve as the starting amount. Incomplete history and missed transfers can affect the estimates. If the starting amount is unknown, the bar stays hidden. History requests are spaced out and pause on rate limits. **Real V** and **Deployer & side positions** work independently. Turn off both to stop these requests.

Choose **Flow**, **Pulse** or **Steps** to preview a sale. Drag the meters in the preview to move them together, and use its diagonal handle or − / + to resize it from 50% to 175%. Replay shows the exit at the same position. **Reset** restores automatic placement and 100% size. The meter has its own layout, separate from the two trade alerts. A manual position can cover card details, so check your layout after resizing. The meter switch is independent of per-wallet buy and sell alerts. Crowded cards use a compact layout or hide the meter to leave trading controls clear.

## Launch markers and migration

The red sword means **Vamped**. **Launch markers** compare different addresses on the same chain. Links to the same X post match even when the ticker, name or quote changes. If neither token links to a post, both ticker and name must match, ignoring case and extra spaces. A profile or community link alone does not count as a post. If only one token has a post or the posts differ, the cards stay separate. Markers update as links load. A blue **N** means no match yet. The earliest launch gets a yellow star and later ones get red swords. The N flips into the star once over two seconds. A card restored with a star skips the flip. The same address in two columns counts once.

Pulse compares mounted cards and those seen within the last five minutes, even if the launch dates differ by hours. The order uses token creation time when available, followed by the original pair date, the displayed age and finally observation order. In Migrated, the timer may refer to pool creation. Labels can change as more data arrives. Filters affect coverage and a star cannot establish authenticity.

The **Ticker and name changes** setting highlights changed fields on repeat cards in amber. Hover for the original value where Axiom has no native title. Case and extra spaces are ignored. This option is independent of quote icons.

**Show quote changes** puts two icons in a single row to the right of the sword when both quote currencies are known and differ. The arrow points from the original quote to the new one. Lurk reuses images already loaded by Axiom and includes local symbols for common currencies. An unavailable image appears as a neutral coin. The icon cache stays in this tab and makes no network requests.

**Migration glow** highlights Final Stretch cards at or above the market cap you set in thousands of US dollars. The default is **21** ($21,000). A new migration can play a chime and light up the card for ten seconds. Opening a feed of already migrated tokens is silent.

## Sound credits

These short effects are bundled for use in Lurk under the [Pixabay Content License](https://pixabay.com/service/license-summary/). The files play locally. Do not redistribute individual recordings as a standalone sound library.

- [UI Soft Glass Ping](https://pixabay.com/sound-effects/film-special-effects-ui-soft-glass-ping-526562/) by SoundShelfStudio
- [Deep Muted Bass Impact](https://pixabay.com/sound-effects/film-special-effects-deep-muted-bass-impact-606327/) by Turning_Pages
- [Clear Bell Chime](https://pixabay.com/sound-effects/film-special-effects-clear-bell-chime-487898/) by Universfield
- [Short Simple Whoosh](https://pixabay.com/sound-effects/film-special-effects-short-simple-whoosh-609448/) by FixTheAudio

The **Player hit** effect (Minecraft Java Edition, damage/hit1) and the voice clip **It’s over** are separate third-party recordings. The Pixabay license above covers only the four linked effects.

The demo uses [Inter](demo/inter/LICENSE). Vibed by [@0xVerso](https://x.com/0xVerso).
