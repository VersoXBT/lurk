"""Check the real worker and extension UI with a simulated or published GitHub release."""

import argparse
import json
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ENDPOINT = "https://api.github.com/repos/VersoXBT/lurk/releases/latest"
RELEASES = "https://github.com/VersoXBT/lurk/releases/latest"


def run(browser, folder, out, online):
    with (
        tempfile.TemporaryDirectory(prefix="ps-versions-") as tmp,
        sync_playwright() as pw,
    ):
        ctx = pw.chromium.launch_persistent_context(
            tmp,
            executable_path=browser,
            headless=True,
            ignore_default_args=["--disable-extensions"],
            args=[
                f"--disable-extensions-except={folder}",
                f"--load-extension={folder}",
            ],
            viewport={"width": 452, "height": 598},
        )
        errors = []
        hits = []
        manifest = json.loads((folder / "manifest.json").read_bytes())
        version = manifest["version"]
        target = "opera" if "sidebar_action" in manifest else "public"
        major, minor, _ = map(int, version.split("."))
        latest = [f"{major}.{minor + 1}.0"]

        def handle(route):
            req = route.request
            if (
                req.url != ENDPOINT
                or req.method != "GET"
                or req.post_data
                or {"referer", "authorization", "cookie"}.intersection(
                    req.all_headers()
                )
            ):
                errors.append(req.url.split("?")[0])
                route.abort()
                return
            hits.append(1)
            if online:
                route.continue_()
            elif latest[0] == "offline":
                route.abort()
            else:
                tag = latest[0]
                route.fulfill(
                    json={
                        "tag_name": "v" + tag,
                        "draft": False,
                        "prerelease": False,
                        "assets": [
                            {
                                "name": "lurk-" + target + "-" + tag + ".zip",
                                "size": 678,
                                "state": "uploaded",
                            }
                        ],
                    },
                    headers={"Access-Control-Allow-Origin": "*"},
                )

        try:
            ctx.on("weberror", lambda e: errors.append(str(e.error)))
            ctx.route("https://**/*", handle)
            worker = (ctx.service_workers or [ctx.wait_for_event("serviceworker")])[0]
            popup = worker.url.rsplit("/", 1)[0] + "/popup.html"
            page = ctx.pages[0]
            page.goto(popup)

            def badge():
                return worker.evaluate("chrome.action.getBadgeText({})")

            def snap(id, page=page):
                if out:
                    out.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(out / (id + ".png")), full_page=True)

            expect(page.locator("#test")).to_be_enabled()
            page.locator("#help-tab").click()
            page.locator("#updates summary").click()
            result = page.locator("#update-result")
            if online:
                expect(result).to_have_text("Up to date", timeout=12500)
                assert badge() == "" and len(hits) == 1, (hits, badge())
                assert not errors, errors
                print(
                    "PASS live release metadata via the actual service worker, no cookies, referrer, auth or extra endpoints"
                )
                return
            link = page.locator("#new-release")
            expect(link).to_have_text("Update available · v" + latest[0])
            assert link.get_attribute("href") == RELEASES and badge() == "↑"
            snap("notice")
            page.reload()
            expect(link).to_be_visible()
            assert len(hits) == 1
            page.locator("#help-tab").click()
            page.locator("#updates summary").click()
            page.locator("#auto-check").uncheck(force=True)
            page.wait_for_function(
                "async()=>(await chrome.storage.local.get('automaticChecks')).automaticChecks===false"
            )
            worker.evaluate("chrome.storage.local.remove('releaseCheck')")
            page.reload()
            page.locator("#help-tab").click()
            page.locator("#updates summary").click()
            expect(result).to_have_text("Automatic checks off")
            assert len(hits) == 1 and badge() == ""
            latest[0] = "offline"
            page.locator("#check-now").click()
            expect(result).to_have_text("GitHub unavailable")
            latest[0] = version
            page.locator("#check-now").click()
            expect(result).to_have_text("Up to date")
            assert len(hits) == 3 and badge() == ""
            page.locator("#updates summary").click()
            page.locator("#privacy summary").click()
            snap("privacy")
            expect(page.locator("#privacy .policy-link")).to_be_visible()
            page = ctx.new_page()
            page.set_viewport_size(dict(width=300, height=820))
            page.goto(popup + "?panel=1")
            page.locator("#help-tab").click()
            page.locator("#privacy summary").click()
            page.locator("#updates summary").click()
            for code in ["en", "fr", "de", "ru"]:
                page.locator("#language").select_option(code)
                assert page.evaluate(
                    "document.body.scrollWidth <= innerWidth && document.getElementById('privacy').innerText.length > 200"
                )
                assert "undefined" not in page.locator("#help-panel").inner_text()
                if code == "ru":
                    snap("privacy-panel", page)
            assert not errors, errors
            print(
                "PASS simulated new release, cache, badge, daily opt-out, manual check, offline, 4 languages and panel"
            )
        finally:
            ctx.close()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--browser", required=True)
    p.add_argument("--extension", type=Path, required=True)
    p.add_argument("--preview-dir", type=Path)
    p.add_argument("--online", action="store_true")
    args = p.parse_args()
    run(args.browser, args.extension.resolve(), args.preview_dir, args.online)
