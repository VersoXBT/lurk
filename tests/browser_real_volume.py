"""Exercise the Real V overlay with a synthetic Pulse worker, tracker and trade history."""

import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import tempfile

from playwright.sync_api import expect, sync_playwright


MINT, OTHER = "S" * 42, "F" * 42
PULSE = "https://axiom.trade/pulse"
API = "https://sol-api1.axiom.trade"
WORKER = "https://axiom.trade/workers/PulseWorker.unified.js"
PAGE = """<!doctype html><meta charset="utf-8">
<style>
* {box-sizing:border-box}
body {margin:0; background:#080a10; color:#f4f6ff; font:13px Arial,sans-serif}
article {position:relative; height:102px; padding:10px 14px 10px 89px; background:#181c2c;
  overflow:hidden; border-block:1px solid #2b3042; font-variant-numeric:tabular-nums}
[data-token-image] {position:absolute; left:14px; top:12px; width:62px; height:62px;
  border:1px solid #448477; box-shadow:0 0 0 2px #0e101b; border-radius:4px}
.mint {position:absolute; top:79px; left:14px; font-size:11px; color:#939ab1}
.title,.detail,.flex {display:flex; align-items:center; gap:8px}
.title {height:20px; color:#939ab1; font-size:14px}
.title>b {color:white; font-size:15px}
.fee {padding:2px 5px; border-radius:6px; background:#282d40; font:bold 11px Arial; color:#bcc2d6}
.stats {margin-left:auto; font-size:12px; white-space:nowrap}
.stats b {color:#fff; font-size:14px}
.stats strong {color:#00dbff; font-size:15px}
.detail {height:30px; color:#c5c9d9; gap:11px}
.detail b,.flex {color:#20dfb3}
.detail svg {width:14px; height:14px; stroke:currentColor; stroke-width:1.6; fill:none}
.detail span {color:#ffd260}
.flex {height:26px; gap:6px; font-weight:bold}
.flex span {padding:4px 8px; border-radius:10px; background:#101323; font-size:12px}
.flex b {color:#d3d7e2; font-weight:normal}
[data-pulse-row-actions] {position:absolute; right:14px; bottom:13px}
button {border:none; color:#080a17; background:#526fff; font:bold 12px Arial;
  height:24px; width:68px; border-radius:14px}
@media(max-width:520px) {article {height:112px} .fee {display:none} .flex {margin-top:8px}}
</style>
<section data-perf-id="pulse-newPairs">
<article>
  <svg data-token-image viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#8682ff"/><stop offset="1" stop-color="#293255"/>
    </linearGradient></defs>
    <rect width="64" height="64" fill="url(#sky)"/>
    <circle cx="44" cy="17" r="12" fill="#ffe2af"/>
    <path fill="#111833" d="M0 51L9 38L8 12L25 23Q32 21 39 23L56 12L55 38L64 51L48 64H16Z"/>
    <path fill="#f3c29f" d="M12 20L20 25L13 28ZM52 20L44 25L51 28Z"/>
    <path stroke="#87fff2" fill="none" stroke-width="3" d="M17 38Q21 45 26 38M38 38Q43 45 47 38"/>
    <path fill="#f3c29f" d="M29 45H35L32 48Z"/>
  </svg>
  <div class="mint">Sim...pump</div>
  <div class="title"><b data-field="ticker">MISO</b><span data-field="name">Moon Cat</span>
    <span class="fee">% 1.25%</span>
    <div class="stats"><span>V <b id="volume">$8K</b></span> &nbsp; MC <strong>$7.2K</strong></div>
  </div>
  <div class="detail"><b>27s</b>
    <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><ellipse cx="10" cy="10" rx="3.5" ry="8"/><path d="M2 10H18"/></svg>
    <svg viewBox="0 0 20 20"><circle cx="10" cy="6" r="4"/><path d="M3 18a7 7 0 0 1 14 0"/></svg>
    47 <span>♛ 178/7626</span> ◉ 209
  </div>
  <div class="flex w-full flex-row items-end justify-start"><span><i class="icon-chef-hat">♧</i> 6% &nbsp; <b>7mo</b></span></div>
  <div data-pulse-row-actions><button>ϟ &nbsp;1 SOL</button></div>
</article>
</section>
<script>
const card = document.querySelector("article");
const pulse = new Worker("/workers/PulseWorker.unified.js");
const usd = {metric:"volume", value:8000};
card.querySelector(".stats").__reactProps$fixture = {children:[
  {props:{metric:"marketCap", value:7200}}, {props:usd}
]};
window.mount = ([mint, dev]) => {
  card.dataset.pulseTokenAddress = mint;
  const row = {tokenAddress:mint, pairAddress:"fixture", devAddress:dev, volume:80, supply:500000000,
    quoteTokenTicker:"TSLA", quoteTokenPriceUsd:330,
    launchInfo:{devBuyToken:50000000, devBuyQuote:10}, devHoldsPercent:6, devSold:false};
  pulse.postMessage({type:"TABLE_REPLACE", table:"newPairs", revision:1, items:[{chain:"sol-v2",row}]});
};
window.changeVolume = (dollars, label) => {
  usd.value = dollars;
  card.querySelector("#volume").firstChild.data = label;
};
window.patchVolume = () => pulse.postMessage({type:"TABLE_OPERATIONS", table:"newPairs",
  baseRevision:1, revision:2, operations:[{type:"patch", chain:"sol", pairAddress:"fixture",
  set:{volume:90}, unset:[]}]});
</script>"""


def trades(dev, side):
    start = datetime.now(timezone.utc) - timedelta(seconds=27)

    def fill(n, wallet, tokens, sol, mint=MINT):
        return {"type": "buy" if tokens > 0 else "sell", "walletAddress": wallet, "tokenAddress": mint,
                "createdAt": (start + timedelta(seconds=n)).isoformat(), "signature": "5" * 80 + str(n),
                "slot": 100 + n, "instructionIndex": 1, "isFirstBuy": tokens > 0,
                "amountToken": str(tokens), "amountNative": str(sol), "amountUsd": str(sol * 100),
                "amountQuote": sol * 100 / 330}

    # Only the first four trades count. A duplicate, another mint and a router leg are noise.
    sale = fill(4, side, -3_000_000, 3)
    return [sale, fill(3, dev, -20_000_000, 4), fill(2, side, 10_000_000, 7), fill(1, dev, 50_000_000, 10),
            sale, fill(5, side, 1_000_000, 5, OTHER), dict(fill(6, dev, 1_000_000, 8), isIntermediate=True)]


def check_empty_tracker(page, worker, dev, cors, requests):
    # No tracked deployer, even though the mint's creator is in the public
    # preset. The existing route handler records every history request.
    def empty_tracker(route):
        assert route.request.method == "GET"
        route.fulfill(headers=cors, json={"groups": [], "trackedWallets": []})

    before = len(requests)
    page.goto("about:blank")
    page.route(API + "/tracked-wallets", empty_tracker)
    worker.evaluate("chrome.storage.local.set({devMeter:true, realVolume:true})")
    with page.expect_response(API + "/tracked-wallets", timeout=7000):
        page.goto(PULSE)
        page.evaluate("""args => {
            window.sawReading = false;
            const selector = "[data-apfx-real-v],[data-apfx-dev],[data-apfx-sides]";
            new MutationObserver(records => {
                for (const r of records) for (const n of r.addedNodes) {
                    if (n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector))) window.sawReading = true;
                }
            }).observe(card, {childList:true, subtree:true});
            mount(args);
        }""", [MINT, dev])
    page.evaluate("""() => {
        patchVolume();
        changeVolume(9000, "$9K");
        pulse.postMessage({type:"TABLE_OPERATIONS", table:"newPairs", baseRevision:2, revision:3,
            operations:[{type:"patch", chain:"sol-v2", pairAddress:"fixture",
            set:{volume:92, devHoldsPercent:4}, unset:[]}]});
        changeVolume(9200, "$9.2K");
    }""")
    page.wait_for_timeout(1500)
    expect(page.locator("[data-apfx-real-v],[data-apfx-dev],[data-apfx-sides]")).to_have_count(0)
    assert not page.evaluate("window.sawReading")
    assert len(requests) == before, requests
    print("PASS empty tracker, no history calls or overlays for untracked preset deployers")


def check_editor(page, worker, screenshot):
    # The same detached panel used in Opera can exercise the actual UI
    # while keeping the synthetic Pulse tab selected in its own window.
    with page.context.expect_page() as opened:
        worker.evaluate("""async () => {
            const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
            await chrome.windows.create({type:"popup", width:450, height:820,
                url:chrome.runtime.getURL("popup.html?panel=1&sourceWindow=" + tab.windowId)});
        }""")
    panel = opened.value
    panel.set_default_timeout(5500)
    try:
        panel.locator("#feed-tab").click()
        button = panel.locator("#volume-test")
        expect(button).to_be_enabled()
        button.scroll_into_view_if_needed()
        if screenshot:
            panel.locator("#volume-controls").locator("..").screenshot(
                path=screenshot.with_name("real-v-editor.png"), animations="disabled")
        button.click()
        sample = page.locator("[data-apfx-real-test]")
        expect(sample).to_be_visible()
        expect(button).to_have_attribute("aria-pressed", "true")
        start = sample.bounding_box()
        panel.locator('#volume-swatches [data-color="#54cfff"]').click()
        expect(sample.locator("b")).to_have_css("color", "rgb(84, 207, 255)")
        panel.locator("#volume-zoom-in").click()
        expect(panel.locator("#volume-zoom-label")).to_have_text("105%")
        handle = panel.locator("#volume-move-alert")
        handle.scroll_into_view_if_needed()
        box = handle.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        panel.mouse.move(x, y)
        panel.mouse.down()
        panel.mouse.move(x - 76, y + 15, steps=8)
        page.wait_for_function("""x => document.querySelector("[data-apfx-real-test]")
            .getBoundingClientRect().left < x - 40""", arg=start["x"], timeout=2000)
        panel.mouse.up()
        panel.locator("#volume-reset-placement").click()
        expect(panel.locator("#volume-zoom-label")).to_have_text("100%")
        expect(sample.locator("b")).to_have_css("color", "rgb(241, 244, 255)")
        expect(sample).not_to_have_attribute("data-apfx-real-manual", "")
        button.click()
        expect(sample).to_have_count(0)
        print("PASS Real V editor, test toggle, live drag, color, zoom and reset")
    finally:
        panel.close()


def check(browser, folder, screenshot):
    # Reuse only the public relationship. All balances and transactions are synthetic.
    entries = json.loads((folder / "presets/solana/devs.json").read_bytes())["entries"]
    link = next(entry for entry in entries if entry.get("parent"))
    dev, side = link["parent"], link["address"]
    unexpected, requests = [], []
    cors = {"Access-Control-Allow-Origin": "https://axiom.trade", "Access-Control-Allow-Credentials": "true"}

    def fixture(route):
        req = route.request
        if req.method == "GET" and req.url == PULSE:
            return route.fulfill(content_type="text/html; charset=utf-8", body=PAGE)
        if req.method == "GET" and req.url == WORKER:
            return route.fulfill(content_type="text/javascript", body="onmessage=e=>postMessage(e.data)")
        if req.method == "GET" and req.url == API + "/tracked-wallets":
            return route.fulfill(headers=cors, json={"groups": [], "trackedWallets": [
                [dev, "Deployer", ""], [side, "Side", ""]]})
        if req.method == "POST" and req.url == API + "/transactions-from-traders":
            requests.append(json.loads(req.post_data))
            return route.fulfill(headers=cors, json=trades(dev, side))
        if req.url.startswith(("https:", "http:")):
            if not req.url.endswith("/favicon.ico"):
                unexpected.append(req.url)
            return route.abort()
        route.continue_()

    with tempfile.TemporaryDirectory(prefix="lurk-volume-") as tmp, sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            tmp, executable_path=browser, headless=True, device_scale_factor=2,
            args=[f"--disable-extensions-except={folder}", f"--load-extension={folder}", "--mute-audio",
                  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
            viewport={"width": 600, "height": 320}, ignore_default_args=["--disable-extensions"])
        try:
            context.route("**/*", fixture)
            context.on("weberror", lambda e: unexpected.append(str(e.error)))
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            worker.evaluate("""chrome.storage.local.set({automaticChecks:false, markLaunches:false,
                migrationGlow:false, migrationSound:false, sound:false, devMeter:true, realVolume:true, groupAlerts:false})""")
            page = context.pages[0]
            page.goto(PULSE)
            page.evaluate("args=>mount(args)", [MINT, dev])
            row = page.locator("article")
            label = row.locator("[data-apfx-real-v]")

            def verify(value):
                expect(label).to_be_visible(timeout=7000)
                expect(label).to_have_text(re.compile(r"^\s*Real\s*V:\s*\$" + re.escape(value) + r"0*K\s*$"))

            verify("5.6")
            expect(row.locator("[data-apfx-dev] .apfx-d-number")).to_have_text("60%")
            expect(row.locator("[data-apfx-sides] .apfx-d-number")).to_have_text("70%")
            expect(label).to_have_css("pointer-events", "none")

            def layout():
                page.wait_for_function("""() => {
                    const box = q => document.querySelector(q).getBoundingClientRect();
                    const row = box("article"), v = box("[data-apfx-real-v]");
                    return v.width > 0 && v.right <= row.right && v.left >= row.left + row.width / 2 &&
                      v.top >= box(".stats").bottom && v.bottom <= box("button").top &&
                      ["[data-apfx-dev]","[data-apfx-sides]"].every(q => {
                        const r = box(q);
                        return r.right <= v.left || r.top >= v.bottom || r.bottom <= v.top;
                      });
                }""", timeout=3000)

            layout()
            if screenshot:
                screenshot.parent.mkdir(exist_ok=True, parents=True)
                row.screenshot(path=screenshot, animations="disabled")
            page.set_viewport_size({"width": 500, "height": 320})
            layout()
            page.evaluate("() => { changeVolume(9000, '$9K'); patchVolume() }")
            verify("6.6")
            # Only the existing text node changes here, with no new worker event.
            page.evaluate("() => changeVolume(9100, '$9.1K')")
            verify("6.67")
            # A quoted stock with no USD price must never show raw units or use MC.
            page.evaluate("""() => {
                usd.unpricedQuoteTicker = "TSLA";
                changeVolume(70, "—")
            }""")
            expect(label).to_be_hidden()
            # An empty ticker is still an explicit "unpriced" marker.
            page.evaluate("""() => {
                usd.unpricedQuoteTicker = "";
                changeVolume(7000, "$7K")
            }""")
            page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
            expect(label).to_be_hidden()
            page.evaluate("""() => {
                delete usd.unpricedQuoteTicker;
                const stats = card.querySelector(".stats").__reactProps$fixture;
                stats.children = [{type:Symbol('fragment'), props:{children:stats.children}}];
                changeVolume(9135, "$9.1K")
            }""")
            verify("6.7")
            # Simulate an Axiom layout without an exact metric. Keep V distinct from MC.
            page.evaluate("""() => {
                delete card.querySelector(".stats").__reactProps$fixture;
                changeVolume(9100, "$9,10K")
            }""")
            verify("6.67")
            assert len(requests) == 1 and requests[0]["tokenAddress"] == MINT, requests
            assert sorted(requests[0]["traders"]) == sorted([dev, side]), requests
            row.evaluate("(el, mint) => el.dataset.pulseTokenAddress = mint", OTHER)
            expect(label).to_be_hidden()
            row.evaluate("(el, mint) => el.dataset.pulseTokenAddress = mint", MINT)
            verify("6.67")
            worker.evaluate("""chrome.storage.local.set({devMeter:false, volumeColor:"#3be3bd",
                volumePlacement:{x:1,y:1,scale:155}})""")
            expect(page.locator("[data-apfx-dev],[data-apfx-sides]")).to_have_count(0)
            verify("6.67")
            expect(label.locator("b")).to_have_css("color", "rgb(59, 227, 189)")
            expect(label).to_have_attribute("data-apfx-real-manual", "")
            box = label.bounding_box()
            assert box["height"] > 23 and box["y"] + box["height"] <= row.locator("button").bounding_box()["y"]
            assert len(requests) == 1
            worker.evaluate("chrome.storage.local.remove(['volumeColor','volumePlacement'])")
            expect(label).not_to_have_attribute("data-apfx-real-manual", "")
            worker.evaluate("chrome.storage.local.set({devMeter:false, realVolume:false})")
            expect(label).to_be_hidden()
            assert not unexpected, unexpected
            print("PASS Real V, developer + side history, metric updates, compact cards, recycling and disable")
            check_empty_tracker(page, worker, dev, cors, requests)
            check_editor(page, worker, screenshot)
            assert len(requests) == 1, requests
            assert not unexpected, unexpected
        finally:
            context.close()


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--browser", required=True)
    args.add_argument("--extension", type=Path, required=True)
    args.add_argument("--screenshot", type=Path)
    options = args.parse_args()
    check(options.browser, options.extension.resolve(), options.screenshot)
