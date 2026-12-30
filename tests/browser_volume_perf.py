"""Offline Real V stress replay. Heap numbers cover page JS, including content scripts, not browser RSS."""

import argparse
from pathlib import Path
import tempfile
import time

from playwright.sync_api import sync_playwright

from browser_real_volume import API, PULSE, WORKER


HISTORY = API + "/transactions-from-traders"
PAGE = """<!doctype html><meta charset="utf-8">
<style>
body{display:grid;grid-template-columns:repeat(3,1fr);margin:0}
article{position:relative;height:102px;box-sizing:border-box;padding:12px 14px}
.stats{float:right}button{position:absolute;right:14px;bottom:10px}
</style>
<body><script>
const pulse = new Worker("/workers/PulseWorker.unified.js")
let statusInfo, serial = 0, revision = 0
document.addEventListener("pulse-signals:state", e => statusInfo = JSON.parse(e.detail))
const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
const columns = ["newPairs", "finalStretch", "migrated"].map(table => {
  const section = document.createElement("section")
  section.dataset.perfId = "pulse-" + table
  document.body.append(section)
  const cards = Array.from({length:10}, () => {
    const el = document.createElement("article")
    el.innerHTML = '<div class="stats"><span>V <b></b></span> MC $7K</div><strong></strong><button>1 SOL</button>'
    section.append(el)
    return {el, usd:el.querySelector("b"), title:el.querySelector("strong")}
  })
  return {table,cards}
})
function tick() {
  const messages = []
  for (const {table, cards} of columns) {
    // Keep three rows stable per column, recycle the other seven in place.
    const operations = []
    for (const [i, card] of cards.entries()) {
      const volume = 80 + (revision + i) % 20
      if (card.usd.firstChild) card.usd.firstChild.data = "$"+volume*100
      else card.usd.textContent = "$"+volume*100
      if (revision && i !== 3 + revision % 7) {
        operations.push({type:"patch", chain:"sol-v2", pairAddress:card.row.pairAddress, set:{volume}})
        continue
      }
      if (card.row) operations.push({type:"remove", chain:"sol-v2", pairAddress:card.row.pairAddress})
      const suffix = digits[Math.floor(serial/58)] + digits[serial%58]
      const row = card.row = {tokenAddress:"4".repeat(42)+suffix, pairAddress:"5".repeat(42)+suffix,
        devAddress:"6".repeat(42)+suffix, quoteTokenTicker:"SOL", volume, supply:1000,
        launchInfo:{devBuyToken:100,devBuyQuote:10}, devHoldsPercent:serial%2 ? 5 : 10, devSold:false}
      card.el.dataset.pulseTokenAddress = row.tokenAddress
      card.title.textContent = "DEMO " + serial++
      operations.push({type:"insert",chain:"sol-v2",item:row})
    }
    messages.push(revision ? {type:"TABLE_OPERATIONS",table,baseRevision:revision,revision:revision+1,operations} :
      {type:"TABLE_REPLACE",table,revision:1,items:cards.map(card=>({chain:"sol-v2",row:card.row}))})
  }
  revision++
  pulse.postMessage({type:"OUTPUT_BATCH",messages})
}
async function churn() {
  for (let i=0;i<100;i++) {
    tick()
    await new Promise(resolve=>setTimeout(resolve,60))
  }
}
tick()
</script>"""


def check(browser, folder, tracked):
    errors, starts, pending = [], [], set()
    creator = "6" * 42 + "11"
    mint = "4" * 42 + "11"
    cors = {"Access-Control-Allow-Origin": "https://axiom.trade", "Access-Control-Allow-Credentials": "true"}

    def opened(req):
        if req.url == HISTORY and req.method == "POST":
            if pending:
                errors.append("parallel history queries")
            pending.add(req)
            starts.append(time.monotonic())

    def fixture(route):
        req = route.request
        if req.method == "GET" and req.url == PULSE:
            return route.fulfill(content_type="text/html", body=PAGE)
        if req.method == "GET" and req.url == WORKER:
            return route.fulfill(content_type="text/javascript", body="onmessage=e=>postMessage(e.data)")
        if req.method == "GET" and req.url == API + "/tracked-wallets":
            return route.fulfill(headers=cors, json={"trackedWallets": [[creator if tracked else "P" * 42, "Demo", ""]]})
        if req.method == "POST" and req.url == HISTORY:
            if not tracked or req.post_data_json != {"tokenAddress": mint, "traders": [creator]}:
                errors.append("history for an untracked row")
                return route.abort()
            trades = [dict(type="buy", tokenAddress=mint, walletAddress=creator, amountToken=100,
                           amountNative=10, amountUsd=1000, isFirstBuy=True, signature="A"*80 + mint[-2:],
                           createdAt=int(time.time()) - 10, instructionIndex=1)]
            return route.fulfill(headers=cors, json=trades)
        if req.url.startswith(("https:", "http:")):
            if not req.url.endswith("/favicon.ico"):
                errors.append(req.url)
            return route.abort()
        route.continue_()

    with tempfile.TemporaryDirectory(prefix="lurk-perf-") as profile, sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            profile, executable_path=browser, headless=True, viewport={"width": 1620, "height": 1080},
            args=[f"--disable-extensions-except={folder}", f"--load-extension={folder}", "--mute-audio",
                  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
            ignore_default_args=["--disable-extensions"])
        try:
            context.on("request", opened)
            context.on("requestfinished", lambda req: pending.discard(req))
            context.on("requestfailed", lambda req: pending.discard(req))
            context.on("weberror", lambda e: errors.append(str(e.error)))
            context.route("**/*", fixture)
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            worker.evaluate("""chrome.storage.local.set({automaticChecks:false, markLaunches:false, devMeter:true, realVolume:true,
                migrationGlow:false, migrationSound:false, sound:false, groupAlerts:false})""")
            page = context.pages[0]
            cdp = context.new_cdp_session(page)
            cdp.send("Performance.enable")
            page.goto(PULSE)
            page.wait_for_function("statusInfo?.chains[0]?.count === 1", timeout=5000)
            if tracked:
                page.locator("[data-apfx-real-v]").wait_for(state="visible", timeout=6000)
                page.locator("[data-apfx-real-v]").evaluate("el => el.dataset.persistent = 'yes'")
            page.wait_for_timeout(500)

            def sample(stage):
                # Resolve selectors before baseline GC to exclude Playwright's lazy selector startup.
                visible = page.locator("[data-apfx-real-v]:visible").count()
                assert page.locator("article").count() == 30
                expected = int(tracked and stage != "disabled")
                assert visible == page.locator("[data-apfx-real-v]").count() == expected
                if expected:
                    assert page.evaluate("""!!document.querySelector('article').querySelector('[data-apfx-real-v][data-persistent]')"""), "Recycled or detached the tracked label"
                cdp.send("HeapProfiler.collectGarbage")
                metrics = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
                heap = metrics["JSHeapUsedSize"] / 2**20
                print(f"{stage} heap={heap:.3f} MiB nodes={metrics['Nodes']} labels={visible} POST={len(starts)}")

            sample("baseline")
            start = time.monotonic()
            for count in (300, 600):
                page.evaluate("churn()")
                sample(f"+{count}")
            print(f"600 replacements in {time.monotonic()-start:.2f}s")
            page.wait_for_timeout(1500)
            sample("settled")
            if tracked:
                page.evaluate("columns[0].cards[0].usd.firstChild.data = '$8800'")
                page.wait_for_function("""() => document.querySelector('[data-apfx-real-v]').textContent.includes('$7.7')""",
                                       timeout=2000)
            worker.evaluate("chrome.storage.local.set({devMeter:false, realVolume:false})")
            page.wait_for_timeout(600)
            sample("disabled")
            assert not page.locator("[data-apfx-real-v],[data-apfx-dev],[data-apfx-sides]").count()
            assert not errors and not pending, (errors, len(pending))
            assert len(starts) == int(tracked), starts
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--extension", type=Path, required=True)
    parser.add_argument("--tracked", action="store_true", help="Track a single persistent creator among unrelated rows")
    args = parser.parse_args()
    check(args.browser, args.extension.resolve(), args.tracked)
