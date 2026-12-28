"""Verify recovery and removal after a reinstall against a synthetic Solana tracker."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile

from playwright.sync_api import sync_playwright, expect


def run(browser, folder):
    book = json.loads((folder / "presets/solana/axiom-kols.json").read_bytes())["entries"]
    groups = [[1, "Main", ""], [7, "Axiom KOLs · SOL #abc123456def", ""],
              [8, "Pulse Devs · SOL #000000000008", ""], [9, "Lurk Deployers #000000000009", ""]]
    wallets, writes, errors = [], [], []

    def row(address, name, emoji, membership):
        return [address, name, emoji, 1, 1, 0, 0, 0, [membership], "2026-01-01T12:00:00.000Z",
                None, None, None, None, None]

    for i, item in enumerate(book):
        wallets.append(row(item["address"], item["name"], item["emoji"], 1 if i < 21 else 7))
    devs = json.loads((folder / "presets/solana/devs.json").read_bytes())["entries"]
    kol_addresses = {item["address"] for item in book}
    saved = {"id": 9, "group": groups[3][1], "catalogSize": len(devs), "stamps": {}}
    for i, entry in enumerate([v for v in devs if v["address"] not in kol_addresses][:146]):
        item = row(entry["address"], entry["name"], entry["emoji"], 8 if i < 46 else 9)
        wallets.append(item)
        if i >= 46:
            stamp = {"address": item[0], "ids": item[8], "created": item[9], "name": item[1],
                     "settings": [*item[2:8], item[10], item[11], item[14]]}
            data = json.dumps(stamp, separators=(",", ":"), ensure_ascii=False)
            saved["stamps"][item[0]] = hashlib.sha256(data.encode()).hexdigest()
    for i in range(137):
        wallets.append(row("Q" * 33 + format(i, "09b").translate(str.maketrans("01", "AB")), "Sample", "X", 1))
    protected = [r for r in wallets if r[8] != [7]]
    assert len(wallets) == 652 and len(protected) == 304

    def fixture(route):
        req = route.request
        headers = {"Access-Control-Allow-Origin": "https://axiom.trade", "Access-Control-Allow-Credentials": "true",
                   "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS"}
        if req.url == "https://axiom.trade/pulse":
            return route.fulfill(content_type="text/html", body="<html><body>Pulse</body></html>")
        if req.url == "https://sol-api1.axiom.trade/tracked-wallets" and req.method == "GET":
            return route.fulfill(json={"trackedWallets": wallets, "groups": groups}, headers=headers)
        if req.url == "https://api.axiom.trade/remove-group-v3":
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            writes.append(req.post_data_json)
            gid = [7, 8][len(writes) - 1]
            assert req.method == "POST" and writes[-1] == {"v": 2, "groupId": gid}
            wallets[:] = [r for r in wallets if gid not in r[8]]
            groups[:] = [g for g in groups if g[0] != gid]
            return route.fulfill(json={}, headers=headers)
        if req.url.startswith(("https:", "http:")):
            if not req.url.endswith("/favicon.ico"):
                errors.append(req.url)
            return route.abort()
        route.continue_()

    with tempfile.TemporaryDirectory(prefix="lurk-reconnect-") as tmp, sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            tmp, executable_path=browser, headless=True, ignore_default_args=["--disable-extensions"],
            args=[f"--disable-extensions-except={folder}", f"--load-extension={folder}", "--mute-audio",
                  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
            viewport={"width": 452, "height": 598})
        try:
            ctx.route("**/*", fixture)
            ctx.on("weberror", lambda e: errors.append(str(e.error)))
            worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            worker.evaluate("r => chrome.storage.local.set({automaticChecks:false,solDevReceipts:[r]})", saved)
            page = ctx.new_page()
            page.goto(worker.url.rsplit("/", 1)[0] + "/popup.html")
            board = ctx.pages[0]
            board.bring_to_front()
            board.goto("https://axiom.trade/pulse")

            def click(selector):
                loc = page.locator("#" + selector)
                expect(loc).to_be_visible()
                expect(loc).to_be_enabled()
                loc.evaluate("el => el.click()")

            def receipt():
                return worker.evaluate("chrome.storage.local.get('solKolReceipts')").get("solKolReceipts", [])

            click("wallets-tab")
            expect(page.locator("#wallet-total")).to_have_text("652 / 652", timeout=9000)
            action = page.locator("#kol-action")
            expect(action).to_have_text("Reconnect")
            expect(page.locator("#axiom-sol-7 .folder-label")).to_have_text("Lurk KOLs")
            expect(page.locator("#axiom-sol-8 .folder-label")).to_have_text("Lurk Deployers")
            expect(page.locator("#dev-meta")).to_have_text("Solana · 100 managed")
            click("kol-action")
            expect(page.locator("#kol-note")).to_contain_text("348")
            click("kol-cancel")
            assert not receipt() and not writes
            click("kol-action")
            click("kol-confirm")
            expect(action).to_have_text("Deactivate")
            assert not writes and len(receipt()[0]["stamps"]) == 348
            assert all(r[0] not in receipt()[0]["stamps"] for r in protected[:21])
            page.reload()
            click("wallets-tab")
            expect(action).to_have_text("Deactivate")
            click("kol-action")
            expect(page.locator("#kol-confirm")).to_have_text("Remove 348")
            assert not writes
            click("kol-confirm")
            expect(page.locator("#kol-feedback")).to_contain_text("348 removed")
            expect(page.locator("#wallet-total")).to_have_text("304 / 304")
            assert len(writes) == 1 and wallets == protected and not receipt()
            print("PASS 652 tracked, legacy labels, cancel, reconnect, separate removal of 348 and 304 retained")
            expect(page.locator("#dev-groups")).to_be_visible()
            page.locator("#dev-groups").evaluate("""el => {
                el.selectedIndex=1; el.dispatchEvent(new Event('change'))
            }""")
            expect(page.locator("#dev-action")).to_have_text("Reconnect")
            click("dev-action")
            expect(page.locator("#dev-note")).to_contain_text("46")
            click("dev-confirm")
            expect(page.locator("#dev-meta")).to_have_text("Solana · 46 managed")
            expect(page.locator("#dev-folder-count")).to_have_text("146")
            click("dev-action")
            expect(page.locator("#dev-confirm")).to_have_text("Remove 46")
            assert len(writes) == 1
            click("dev-confirm")
            expect(page.locator("#dev-meta")).to_have_text("Solana · 100 managed")
            expect(page.locator("#wallet-total")).to_have_text("258 / 258")
            assert wallets == [r for r in protected if r[8] != [8]] and len(writes) == 2
            assert not errors, errors
            print("PASS two deployer groups managed separately, 100 current entries and 158 personal retained")
        finally:
            ctx.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--extension", type=Path, required=True)
    options = parser.parse_args()
    run(options.browser, options.extension.resolve())
