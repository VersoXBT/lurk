<p align="center">
  <a href="https://versoxbt.github.io/lurk/"><img src="https://versoxbt.github.io/lurk/demo/runtime/icons/brand.svg" width="72" height="72" alt="Lurk"></a>
</p>

<h1 align="center">Lurk for Axiom</h1>

<p align="center">
  See who traded and how much volume remains after tracked deployer trades.<br>
  Free desktop extension for Axiom Pulse. No telemetry.
</p>

<p align="center">
  <strong><a href="https://versoxbt.github.io/lurk/">Try the live demo</a></strong> &nbsp; · &nbsp;
  <strong><a href="#install">Download</a></strong> &nbsp; · &nbsp;
  <a href="#install-with-an-agent">Install with Claude or GPT</a> &nbsp; · &nbsp;
  <a href="https://github.com/VersoXBT/lurk/blob/main/PRIVACY.md">Privacy</a>
</p>

[![The Lurk demo shows a Cented buy on ASTRA, DEV, SIDES and Real V on DRIFT, and two LUMA launches linked to the same post.](https://versoxbt.github.io/lurk/demo/preview.png?v=1300)](https://versoxbt.github.io/lurk/)

**Try it first.** In the [demo](https://versoxbt.github.io/lurk/), pick a card, choose a trader and play a buy or sell. Press **Replay** to watch a second launch turn the first card’s blue **N** into a gold star. The trades are simulated. No sign-in or install needed.

## What you see on Pulse

| Feature | On the card |
| --- | --- |
| **Wallet alerts** | See the trader’s avatar, name and optional SOL amount on the token they traded. Set a different sound, volume, motion and position for buys and sells. |
| **Real V** | See estimated volume after subtracting buys and sells by the tracked deployer and their tracked side wallets. Move the value, resize it or change its color in **Pulse feed → Real V**. |
| **Wallet presets** | Start with your own tracker or pick from **369 KOL wallets** across Axiom, FOMO and Pump.fun, plus **53 deployer wallets** and **133 possible side wallets**. Mute individual wallets or follow trades from an open group Activity panel. |
| **Launch markers** | A blue **N** means no match yet. When a second token reuses the same X post, a gold **★** marks the earliest launch seen and a red sword marks the **Vamped** copy. Spot changes to the ticker, name and quote asset. |

**Try the [Real V demo](https://versoxbt.github.io/lurk/#demo).** A card with $8,000 in volume, $1,400 in deployer trades and $1,000 in tracked side trades shows **Real V: $5,600**. The estimate needs a tracked deployer, usable trade history and pricing. Unidentified or untracked wallets still count toward the total.

**DEV** and **SIDES** estimate how much of the initial buys remains. Wallet links are inferred from public activity and manual labels. They cannot prove common ownership. Markers compare launches visible to Lurk, so a star alone cannot establish authenticity.

## Install

Download **one browser ZIP** from [Lurk 1.3 (build 1.30.0)](https://github.com/VersoXBT/lurk/releases/tag/v1.30.0). Extract it to a folder you’ll keep. The right folder has `manifest.json` directly inside it. No build tools are needed.

| Desktop browser | Download | Load the extension |
| --- | --- | --- |
| Brave | [Brave ZIP](https://github.com/VersoXBT/lurk/releases/download/v1.30.0/lurk-public-1.30.0.zip) | `brave://extensions/` → **Developer mode** → **Load unpacked** → select the folder |
| Chrome 116+ | [Chrome ZIP](https://github.com/VersoXBT/lurk/releases/download/v1.30.0/lurk-public-1.30.0.zip) | `chrome://extensions/` → **Developer mode** → **Load unpacked** → select the folder |
| Opera | [Opera ZIP](https://github.com/VersoXBT/lurk/releases/download/v1.30.0/lurk-opera-1.30.0.zip) | `opera://extensions/` → **Developer mode** → **Load unpacked** → select the folder |
| Firefox 140+ | [Firefox ZIP](https://github.com/VersoXBT/lurk/releases/download/v1.30.0/lurk-firefox-1.30.0.zip) | `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `manifest.json` |

Firefox uses a [temporary add-on](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/). It lasts until you close Firefox. Brave and Chrome share the same ZIP. GitHub’s automatic source archives contain the whole project.

[SHA-256 checksums](https://github.com/VersoXBT/lurk/releases/download/v1.30.0/SHA256SUMS.txt) · [Latest release](https://github.com/VersoXBT/lurk/releases/latest) · [Security notes](https://github.com/VersoXBT/lurk/blob/main/SECURITY.md)

## Update from an earlier build

Go to **Help → Updates → Check now** or use the downloads above. In Chrome, Brave or Opera, replace the files in the same unpacked folder, reload Lurk on the extensions page and refresh Pulse. In Firefox, load the new temporary build. To add newly listed wallets, review **Wallet List → Lurk Deployers → Update**. Updating the extension alone leaves your tracker unchanged.

## Install with an agent

Copy this prompt into Claude, ChatGPT or Codex as written. You can name your browser in the same message or let the assistant ask.

```text
Help me install Lurk for Axiom on this computer.
If I haven't specified a browser, ask which one I use for Axiom
and wait for my answer before downloading anything.
Follow https://github.com/VersoXBT/lurk/blob/main/AGENTS.md
Download the latest stable ZIP for my browser and verify its SHA-256.
Show me which folder or file to select and how to load it.
Leave my Axiom account, wallets and tracker unchanged.
```

[Instructions for GPT and Codex](https://github.com/VersoXBT/lurk/blob/main/AGENTS.md) · [Claude Code](https://github.com/VersoXBT/lurk/blob/main/CLAUDE.md)

## See your first alert

1. Sign in to Axiom yourself. Open [Trackers](https://axiom.trade/trackers) on Solana, then [Pulse](https://axiom.trade/pulse). Refresh a Pulse tab that was already open.
2. Pin Lurk. Choose **Trades → Buy → Test on Pulse**. Switch to **Sell** and repeat. The test plays a sample on visible cards without placing an order.
3. Open **Wallet List** to choose who can trigger alerts. Your existing tracker works on its own. Optional presets show a preview before you confirm changes to Axiom.

A live alert needs a matching token card on screen and a new trade in the feed. If the test works but alerts are quiet, check the network, wallet checkbox and sound switch. [Full guide →](https://github.com/VersoXBT/lurk/blob/main/GUIDE.md)

## Privacy and control

Lurk runs on `https://axiom.trade/*`. It reads token cards, tracked wallets and visible group trades. It can request trade history from Axiom for position and volume estimates. Preset actions change your Axiom tracker only after confirmation.

**Already imported a preset?** If you see **Reconnect** in Wallet List, review the group and matching wallet count. Reconnecting rebuilds the local record without changing Axiom. **Deactivate** requires a separate confirmation. [How preset recovery works](https://github.com/VersoXBT/lurk/blob/main/GUIDE.md#preset-controls)

Settings and custom clips stay in your browser. Lurk never asks for keys, connects to a wallet, reads your portfolio balance or submits trades. **Help → Updates** controls the optional daily GitHub release check.

[Privacy and permissions](https://github.com/VersoXBT/lurk/blob/main/PRIVACY.md) · [Inspect the extension](https://github.com/VersoXBT/lurk/tree/main/extension) · [Build and test](https://github.com/VersoXBT/lurk/blob/main/RELEASING.md) · [Sound credits](https://github.com/VersoXBT/lurk/blob/main/GUIDE.md#sound-credits)

[Report a bug](https://github.com/VersoXBT/lurk/issues) with your browser, version and steps to reproduce. Use fictional examples and keep personal data out of screenshots.

---

Vibed by [@0xVerso](https://x.com/0xVerso) · Independent project, unaffiliated with Axiom.
