"""Check real Pulse overlays in an isolated browser using a synthetic trade stream."""

import argparse
from pathlib import Path
import tempfile

from playwright.sync_api import sync_playwright

WALLET = "P" * 42
MINT = "S" * 42
OTHER = "F" * 42
PAGE = """<!doctype html><meta charset="utf-8">
<style>
#list {width:480px;height:100px;overflow:auto;border:1px solid}
.row {position:relative;height:100px}
</style>
<div data-perf-id="pulse-newPairs"><div id="list">
<div id="first" class="row">FIRST</div><div id="second" class="row">SECOND</div>
</div></div>
<script>
let statusInfo
document.addEventListener("pulse-signals:state", e => statusInfo = JSON.parse(e.detail))
const source = 'onconnect=e=>{const p=e.ports[0];p.onmessage=m=>p.postMessage({kind:"frame",text:m.data});p.start()}'
const url = URL.createObjectURL(new Blob([source], {type:"text/javascript"}))
window.__WORKER_URLS__ = {EUCALYPTUS_UNIFIED:url}
const tracker = new SharedWorker(url, "eucalyptus-unified")
tracker.port.start()
let inserted=0, frames=0
document.addEventListener("pulse-signals:trades", () => frames++)
new MutationObserver(records => {
  for (const record of records) for (const n of record.addedNodes)
    if(n.nodeType === 1 && n.hasAttribute("data-apfx-overlay")) inserted++
}).observe(document.body, {childList:true, subtree:true})
</script>"""


def check(browser, folder):
    unexpected = []

    def fixture(route):
        req = route.request
        if req.method == "GET" and req.url == "https://axiom.trade/pulse":
            return route.fulfill(content_type="text/html", body=PAGE)
        if req.method == "GET" and req.url == "https://sol-api1.axiom.trade/tracked-wallets":
            return route.fulfill(json={"groups": [], "trackedWallets": [[WALLET, "Example", "X"]]},
                                 headers={"Access-Control-Allow-Origin": "https://axiom.trade",
                                          "Access-Control-Allow-Credentials": "true"})
        if req.url.startswith(("https:", "http:")):
            if not req.url.endswith("/favicon.ico"):
                unexpected.append(req.url)
            return route.abort()
        route.continue_()

    with tempfile.TemporaryDirectory(prefix="lurk-feed-") as tmp, sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            tmp, executable_path=browser, headless=True,
            args=[f"--disable-extensions-except={folder}", f"--load-extension={folder}", "--mute-audio",
                  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
            viewport={"width": 980, "height": 760}, ignore_default_args=["--disable-extensions"])
        try:
            context.route("**/*", fixture)
            context.on("weberror", lambda e: unexpected.append(str(e.error)))
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            worker.evaluate("""async () => {
                await chrome.storage.local.set({automaticChecks:false, markLaunches:false, migrationGlow:false,
                    migrationSound:false, devMeter:false, groupAlerts:false})
                globalThis.cues = 0
                chrome.runtime.onMessage.addListener(m=>{if(m.type==="apfx-play")globalThis.cues++})
            }""")
            page = context.pages[0]
            page.goto("https://axiom.trade/pulse")
            page.evaluate("""([a,b])=>{ document.querySelector("#first").setAttribute("data-pulse-token-address",a)
              document.querySelector("#second").setAttribute("data-pulse-token-address",b) }""", [MINT, OTHER])
            page.wait_for_function("statusInfo?.chains[0]?.count===1", timeout=5000)

            def send(network, number, leg, mint=MINT, kind=2):
                page.evaluate("""async ([network,n,leg,mint,wallet,kind])=>{
                    const r=Array(44).fill(null), before=frames
                    r.splice(0,7,1,Date.now(),wallet,"5".repeat(80)+n,kind,mint,mint)
                    r[11]=1.5; r[30]=leg; r[31]=network===8?501:4
                    tracker.port.postMessage(JSON.stringify([network,[r]]))
                    for(let i=0;i<120 && frames===before;i++) await new Promise(requestAnimationFrame)
                    if(frames===before) throw new Error("No tracker event")
                    for(let i=0;i<3;i++) await new Promise(requestAnimationFrame)
                }""", [network, number, leg, mint, WALLET, kind])

                overlays = page.evaluate("inserted")
                return overlays, worker.evaluate("globalThis.cues")

            # Legacy and v2 describe the same fills with different indices.
            # Count separate legs from the first stream in both arrival orders.
            observed = [
                send(8, 1, 3),
                send(0, 1, 1),  # duplicate buy
                send(8, 1, 4),  # separate leg
                send(0, 2, 2, kind=4),
                send(8, 2, 7, kind=4),  # duplicate sell
                send(8, 3, 1, OTHER),  # completely clipped by the scrollport
            ]
            # Scroll within the retry window. No new trade is required.
            page.evaluate('document.querySelector("#list").scrollTop=25')
            page.wait_for_function('document.querySelector("#second [data-apfx-overlay]")', timeout=2500)
            observed.append(send(8, 3, 1, OTHER))  # replay after the retry
            observed.append(send(8, 4, 1, OTHER))
            assert not unexpected, unexpected
            expected = [(n, n) for n in (1, 1, 2, 3, 3, 3, 4, 5)]
            assert observed == expected, {"observed": observed, "expected": expected}
            print("PASS two Solana streams, separate legs, clipped rows, short scroll and sound counts")
        finally:
            context.close()


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--browser", required=True)
    args.add_argument("--extension", type=Path, required=True)
    options = args.parse_args()
    check(options.browser, options.extension.resolve())
