# Installing Lurk with an assistant

Use this guide when someone asks Claude, ChatGPT, Codex or another assistant to install **Lurk for Axiom**. The official project is [VersoXBT/lurk](https://github.com/VersoXBT/lurk). The extension runs in desktop browsers.

## 1. Identify the browser

Use the desktop browser the user specified for Axiom. If the choice is missing or ambiguous, ask “Which desktop browser do you use for Axiom — Chrome, Brave, Opera or Firefox?” Wait for the answer before choosing a package or downloading files. Never infer the choice from the current tab, the system default or the list of installed browsers.

If the user names an unsupported browser, explain which browsers have builds and let them choose. If you only have chat access, give the matching [download and load steps](https://github.com/VersoXBT/lurk#install). Never claim a download, checksum check or installation that you could not observe.

| Browser | Asset target | Expected manifest | Browser page |
| --- | --- | --- | --- |
| Brave | `public` | `side_panel`, service worker | `brave://extensions/` |
| Chrome 116+ | `public` | `side_panel`, service worker | `chrome://extensions/` |
| Opera | `opera` | `sidebar_action`, service worker | `opera://extensions/` |
| Firefox 140+ | `firefox` | `sidebar_action`, `background.html` | `about:debugging#/runtime/this-firefox` |

Installation needs no Axiom sign-in, account export, crypto wallet, browser profile access or elevated privileges. Leave the user's trading tabs, wallet extensions, tracker, presets and browser policies alone. Keep login and permission prompts under the user's control.

## 2. Download and verify

Use an empty staging directory. You can do this with a normal HTTPS client. GitHub CLI is optional.

1. Read [latest stable release metadata](https://api.github.com/repos/VersoXBT/lurk/releases/latest). Check that the release is published, both `draft` and `prerelease` are false, and `tag_name` matches `^v[0-9]+[.][0-9]+[.][0-9]+$`. Pin that tag for the whole operation. If the API is unavailable, open the [official releases page](https://github.com/VersoXBT/lurk/releases/latest) and confirm the same details.
2. Strip the leading `v` for the version. Select exactly `lurk-<target>-<version>.zip` and `SHA256SUMS.txt` from the same tag. Use the official release assets under `https://github.com/VersoXBT/lurk/releases/download/<tag>/`. Skip GitHub's auto-generated source archives. No repository checkout, package manager, build or installer script is needed.
3. Compute the ZIP's SHA-256. Require a single checksum line with the exact filename and a 64-digit hexadecimal digest. Compare the entire digest, ignoring letter case. If an asset is missing, the checksum differs or the target is wrong, stop before loading the extension. A matching checksum verifies the download against the release.
4. Inspect the ZIP entries before extraction. Reject absolute paths, drive prefixes, parent traversal, symlinks and duplicate paths. Extract into an empty, user-owned folder named for the chosen browser. Use a permanent location outside temporary storage and browser profiles. Never overwrite an existing folder without the user's direction.
5. Verify that `manifest.json` is at the root. Expect Manifest V3, the version from the release, the browser configuration above, and `Lurk for Axiom` in `_locales/en/messages.json` under `title.message`. The content scripts match only `https://axiom.trade/*`. All targets request `storage`. Opera also requests `offscreen`. Chrome and Brave also request `offscreen` and `sidePanel`. There are no broad host permissions. If anything differs, stop and compare the extension and browser manifests at the selected release tag before proceeding.

### Optional command reference

With GitHub CLI already available, replace the three placeholders with the validated tag, target and numeric version. Run inside the staging folder.

```sh
gh release download <tag> --repo VersoXBT/lurk --pattern "lurk-<target>-<version>.zip" --pattern SHA256SUMS.txt
```

Use one of these to print the digest and compare it with the matching row in `SHA256SUMS.txt`.

| System | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash -Algorithm SHA256 -LiteralPath ".\<filename>.zip"` |
| macOS | `shasum -a 256 "./<filename>.zip"` |
| Linux | `sha256sum "./<filename>.zip"` |

## 3. Load and confirm

Give the user the absolute path to the extracted folder for Chromium browsers or to its `manifest.json` file for Firefox. Browser extension management pages may require the user to finish this step.

- **Brave, Chrome or Opera** — Open the matching page above, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. Keep the folder in place.
- **Firefox** — Open the matching page, click **Load Temporary Add-on** and select the extracted `manifest.json`. This [temporary install](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) ends when Firefox closes.

Confirm **Lurk for Axiom** and the expected version on the extension page if visible. If the user wants to test, have them open [Pulse](https://axiom.trade/pulse) themselves and choose **Trades → Buy → Test on Pulse**. A sample appears on visible cards. No preset or live trade is needed. The [simulator](https://versoxbt.github.io/lurk/) works without signing in and cannot verify an installation.

Report the browser, version, exact ZIP name, checksum result, absolute load path and either **verified in browser** or **ready to load**. If you only gave guidance, say so. Omit usernames, wallet data and logs from public issue reports.

[Chrome load instructions](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) · [Brave extensions](https://brave.com/learn/using-chrome-extensions-in-brave/) · [Opera load instructions](https://help.opera.com/en/extensions/testing/) · [Firefox temporary installs](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)

## For repository work

The install workflow applies only to installation requests. For code changes, start with [RELEASING.md](RELEASING.md). Edit the shared browser sources in `extension/`, regenerate overlays with `python tools/browser_targets.py` and check the demo catalog with `python tools/demo_catalog.py --check`. Run the relevant tests with isolated profiles and synthetic data. Keep real tracker exports, account details, private media and local paths out of fixtures, commits and releases.
