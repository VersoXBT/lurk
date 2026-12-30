# Publishing a release

Vibed by [@0xVerso](https://x.com/0xVerso)

A push to `main` updates the repository and demo. The extension only announces a newer stable GitHub release that includes a ZIP for its own browser.

## Prepare the browser builds

1. Choose a higher three-part numeric version. Update `extension/manifest.json`, `extension/settings.js`, the version links and asset query strings in `index.html`, and the release references in `tests/demo.py` and `README.md`. Review the permissions, network destinations, public presets and asset licences.
2. Run `python tools/browser_targets.py` when changing the manifest or background dependencies. Commit the generated `browsers/firefox` and `browsers/opera` files with the changes. These files also let people install the source without Python.
3. After changing a preset, run `python tools/demo_catalog.py` and review the generated public labels in `demo/catalog.js`. The demo index excludes wallet addresses.
4. Refresh the shared files in `demo/runtime/` from their matching paths in `extension/`, including `settings.js`. Only copy the files already used by the demo. Keep the full wallet indexes out of the demo.
5. Run the commands below with Node 20.1+ and Python 3.10+. The packager checks the file list, browser overlays, quote addresses, preset digests, portrait sheet, permissions and packaged audio. Review the repository diff and inspect the ZIPs separately for personal data and secrets.

```sh
node --test tests/bridge.test.cjs tests/settings.test.cjs tests/updates.test.cjs tests/presets.test.cjs tests/deployer-update.test.cjs tests/distribution.test.cjs
python tools/demo_catalog.py --check
python tools/package.py
```

## Test on desktop

The browser checks use temporary profiles and fixtures. Install the Python dependencies with `python -m pip install playwright "websockets>=14"`. Substitute paths to the browser executables and the corresponding extracted ZIP directories. Use a Chrome for Testing binary for command-line extension loading, or Brave. For ordinary Chrome use **Load unpacked** to check the user installation.

```sh
python tests/demo.py --browser BRAVE
python tests/browser_feed.py --browser BRAVE --extension CHROMIUM_FOLDER
python tests/browser_real_volume.py --browser BRAVE --extension CHROMIUM_FOLDER
python tests/browser_volume_perf.py --browser BRAVE --extension CHROMIUM_FOLDER --tracked
python tests/browser_reconnect.py --browser BRAVE --extension CHROMIUM_FOLDER
python tests/browser_release.py --browser BRAVE --extension CHROMIUM_FOLDER
python tests/browser_release.py --browser OPERA --extension OPERA_FOLDER
python tests/browser_opera.py --browser OPERA --extension OPERA_FOLDER
python tests/browser_firefox.py --browser FIREFOX --extension FIREFOX_ZIP
```

Check Buy and Sell, menu previews, volume, the independent DEV and SIDES motion, wallet toggles and the native sidebar in each browser. The Opera button opens a detached settings window. Keep the original window on Pulse to check its alerts. Firefox tests run against the original build and a temporary instrumented copy. A permanent Firefox distribution requires [Mozilla signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

## Publish

1. Create a draft release for the reviewed commit using tag `vX.Y.Z`. Attach the following files from a single build.

   | Asset | Target |
   | --- | --- |
   | `lurk-public-X.Y.Z.zip` | Chrome and Brave |
   | `lurk-opera-X.Y.Z.zip` | Opera |
   | `lurk-firefox-X.Y.Z.zip` | Firefox temporary installation |
   | `SHA256SUMS.txt` | All three ZIPs |

2. Verify the downloaded checksums and compare each ZIP's `README.md` and `PRIVACY.md` with the tagged commit. A later documentation change on `main` will only reach downloads in a new release. Confirm the release notes distinguish temporary Firefox installs from signed builds. Publish when ready.
3. Check the [latest release endpoint](https://api.github.com/repos/VersoXBT/lurk/releases/latest) and the [installation guide](https://github.com/VersoXBT/lurk#install). Use **Help → Updates → Check now** in a previous Lurk build when available and confirm the notice. Verify **Up to date** in the new build.

Automatic checks can take a day while the browser is in use. Users install updates manually. Publish a higher version for corrections.
