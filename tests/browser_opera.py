"""Verify an unpacked Opera build in a throwaway headless profile with networking blocked."""

import argparse
import os
from pathlib import Path
import tempfile

from playwright.sync_api import expect, sync_playwright
from urllib.parse import urlsplit


MINT = "3" * 44
BOARD = """<!doctype html><meta charset="utf-8">
<div id="a"><button>Quick Buy</button> DEMO</div>
<script>
window.fixtureState = null;
document.addEventListener('pulse-signals:state', e => window.fixtureState = JSON.parse(e.detail));
const text='onconnect=e=>{const p=e.ports[0];p.start();p.postMessage({kind:"status",state:"open"})}';
const url=URL.createObjectURL(new Blob([text], {type:'text/javascript'}));
window.__WORKER_URLS__={EUCALYPTUS_UNIFIED:url};
window.__AXIOM_DPL_ID__='fixture';
const feed = new SharedWorker(url, {name:'eucalyptus-unified@fixture'});
feed.port.start();
</script>"""


def fixture(route):
    url = urlsplit(route.request.url)
    if route.request.method == "GET" and url.hostname == "axiom.trade" and url.path == "/pulse":
        route.fulfill(content_type="text/html; charset=utf-8", body=BOARD)
    elif route.request.method == "GET" and url.hostname.endswith(".axiom.trade") and url.path == "/tracked-wallets":
        route.fulfill(
            headers={"Access-Control-Allow-Origin": "https://axiom.trade", "Access-Control-Allow-Credentials": "true"},
            json={"trackedWallets": [["4" * 44, "Sample", "★"]], "groups": []},
        )
    else:
        route.abort()


def check(context):
    context.route("https://**/*", fixture)
    context.set_default_timeout(10000)
    errors = []
    context.on("weberror", lambda e: errors.append(str(e.error)))
    board = context.pages[0]
    agent = board.evaluate("navigator.userAgent")
    assert "OPR/" in agent, agent
    print("PASS desktop Opera", agent.split("OPR/")[-1])
    worker = next((w for w in context.service_workers if w.url.endswith("/background.js")), None)
    if not worker:
        worker = context.wait_for_event("serviceworker", predicate=lambda w: w.url.endswith("/background.js"))
    origin = worker.url.rsplit("/", 1)[0]
    features = worker.evaluate("""async () => {
      const manifest = (globalThis.browser ?? chrome).runtime.getManifest();
      const timeout = new Promise(resolve => setTimeout(() => resolve(null), 2500));
      const panel = await Promise.race([timeout, new Promise(resolve =>
        opr.sidebarAction.getPanel({}, panel => resolve(panel)))]);
      return {
        version: manifest.version, webextSidebar: globalThis.browser?.runtime.getManifest().sidebar_action?.default_panel, sidebar: manifest.sidebar_action?.default_panel, panel,
        worker: manifest.background.service_worker,
        offscreen: typeof chrome.offscreen?.createDocument,
        storage: typeof chrome.storage?.local?.get
      };
    }""")
    assert features.get("webextSidebar", features["sidebar"]) == features["sidebar"]
    assert features["worker"] == "background.js"
    assert features["offscreen"] == features["storage"] == "function"
    registered = features["panel"]
    assert registered == origin + "/" + features["sidebar"], registered
    print("PASS MV3 background worker, storage and Opera sidebar registration")
    worker.evaluate("chrome.storage.local.set({automaticChecks:false})")
    board.goto("https://axiom.trade/pulse?pulseChains=sol")
    board.evaluate("""mint => {
      const col = document.createElement("section");
      col.dataset.perfId = "pulse-newPairs";
      document.body.prepend(col);
      const card = document.querySelector("#a");
      card.style.cssText = "width:480px;height:114px;position:relative";
      card.dataset.pulseTokenAddress = mint;
      card.dataset.chain = "sol";
      col.append(card);
    }""", MINT)
    board.wait_for_function("fixtureState?.chains[0]?.count === 1")
    popup = context.new_page()
    popup.goto(origin + "/popup.html")
    expect(popup.locator("#test")).to_be_enabled()
    expect(popup.locator("#sound")).to_be_checked()
    expect(popup.locator("#effect")).to_have_value("focus")
    expect(popup.locator("#sound-preset")).to_have_value("tone")
    popup.locator("#sell").click()
    expect(popup.locator("#sound-preset")).to_have_value("hit")
    popup.locator("#volume").fill("31")
    expect(popup.locator("#volume-label")).to_have_text("31%")
    popup.locator("#help-tab").click()
    board.bring_to_front()
    original = worker.evaluate("chrome.tabs.query({active:true,currentWindow:true}).then(rows=>rows[0].windowId)")
    expect(popup.locator("#open-panel")).to_be_visible()
    with context.expect_page() as new:
        popup.locator("#open-panel").evaluate("button => button.click()")
    panel = new.value
    panel.wait_for_load_state()
    expect(panel).to_have_url(registered + "&sourceWindow=" + str(original))
    expect(panel.locator("#help-panel")).to_be_visible()
    print("PASS popup opens full settings, preserving section")
    panel.set_viewport_size({"width": 350, "height": 830})
    expect(panel.locator("#open-panel")).to_be_hidden()
    panel.locator("#trades-tab").click()
    panel.locator("#sell").click()
    expect(panel.locator("#volume")).to_have_value("31")
    panel.locator("#buy").click()
    expect(panel.locator("#volume")).to_have_value("100")
    assert panel.evaluate("document.documentElement.scrollWidth <= innerWidth")
    print("PASS panel layout, separate trade settings and persistence")
    panel.locator("#test").click()
    expect(board.locator("#a [data-apfx-demo][data-side=buy]")).to_be_visible()
    panel.locator("#sell").click()
    panel.locator("#test").click()
    expect(board.locator("#a [data-apfx-demo][data-side=sell]")).to_be_visible()
    panel.locator("#feed-tab").click()
    panel.locator("#meter-test").click()
    expect(board.locator("#a [data-apfx-meter-test]")).to_have_count(2)
    board.wait_for_function("""() => {
      const values = [...document.querySelectorAll("#a [data-apfx-meter-test] .apfx-d-number")]
        .map(el=>parseInt(el.textContent,10));
      return values.length === 2 && values[0] < values[1] && values[1] < 100;
    }""", timeout=3200)
    panel.locator("#meter-test").click()
    expect(board.locator("#a [data-apfx-meter-test]")).to_have_count(0)
    print("PASS Test on Pulse for buy, sell and both meters, original board selected")
    panel.locator("#wallets-tab").click()
    expect(panel.locator("#wallet-total")).to_have_text("1 / 1")
    expect(panel.locator(".wallet-name").first).to_have_text("Sample")
    expect(panel.locator("#wallet-list input:checked")).to_have_count(1)
    panel.locator("#wallet-list input:checked").first.uncheck()
    expect(panel.locator("#wallet-total")).to_have_text("0 / 1")
    panel.locator("#wallet-list input").first.check()
    expect(panel.locator("#wallet-total")).to_have_text("1 / 1")
    assert not errors, errors
    print("PASS Wallet List, mute and restore from Opera settings popout")


def run(executable, extension):
    assert (extension / "manifest.json").is_file()
    with tempfile.TemporaryDirectory(prefix="opera-check-") as tmp, sync_playwright() as pw:
        temp_env = {k: tmp for k in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME", "TEMP", "TMP")}
        context = pw.chromium.launch_persistent_context(
            str(Path(tmp) / "profile"), executable_path=executable, headless=True,
            env={**os.environ, **temp_env}, ignore_default_args=["--disable-extensions"],
            args=["--mute-audio", "--no-first-run", "--disable-background-networking",
                  "--proxy-server=http://127.0.0.1:9", "--host-resolver-rules=MAP * ~NOTFOUND",
                  f"--load-extension={extension}", f"--disable-extensions-except={extension}"],
        )
        try:
            check(context)
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--extension", type=Path, required=True)
    args = parser.parse_args()
    run(args.browser, args.extension.resolve())
