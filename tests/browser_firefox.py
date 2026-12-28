"""Exercise a Lurk build in headless Firefox, without a real account.

Requires Python 3.10+, websockets>=14 and a modern desktop Firefox with BiDi.
Run python tests/browser_firefox.py --browser FIREFOX --extension DIRECTORY_OR_ZIP.

The first pass installs the exact build in a disposable profile. The second
instruments a temporary copy to observe Web Audio and open the popup document
in a tab. A WebDriver pointer click opens the native Firefox sidebar.
"""

import argparse
import base64
from contextlib import contextmanager
import inspect
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

from websockets.sync.client import connect


SITE = "https://axiom.trade"
WALLET, MINT, OTHER = ("test" + c * 39 for c in "ABC")
HTML = """<!doctype html><html><head><meta charset="utf-8"><title>Pulse fixture</title>
<style>.card{position:relative;width:420px;height:90px;border:1px solid #444}</style></head>
<body><div data-perf-id="pulse-newPairs">
<div class="card" id="a"><button>Buy</button> TEST</div><div class="card" id="b">TEST</div></div>
<script>
window.fixtureState = null;
document.addEventListener('pulse-signals:state', e => window.fixtureState = JSON.parse(e.detail));
const code = 'onconnect = e => { const p=e.ports[0]; p.onmessage=m=>p.postMessage({kind:"frame",text:m.data}); p.start(); p.postMessage({kind:"status",state:"open"}); }';
const workerURL = URL.createObjectURL(new Blob([code], {type:'text/javascript'}));
window.__WORKER_URLS__ = {EUCALYPTUS_UNIFIED:workerURL};
window.__AXIOM_DPL_ID__ = 'fixture';
const feed = new SharedWorker(workerURL, {name:'eucalyptus-unified@' + window.__AXIOM_DPL_ID__});
feed.port.start();
function push(number, wallet, mint, side) {
  const row = Array(44).fill(null);
  row.splice(0,7,1,Date.now(),wallet,"3".repeat(84)+number,side==="buy"?2:4,mint,mint);
  row[11] = 1.25;
  row[15] = side;
  row[30] = 1;
  row[31] = 123456789;
  feed.port.postMessage(JSON.stringify([8,[row]]));
}
</script></body></html>"""

# Keep the feed active while the popup document is open. Report only audio
# parameters, after the real playback function has completed successfully.
OBSERVER = """
(() => {
  const stats = [];
  const play = PulseAudio.play;
  PulseAudio.play = async (...args) => {
    const length = await play(...args);
    stats.push([args[1],args[2],args[3],args[4],length]);
    return length;
  };
  browser.runtime.onMessage.addListener(m => {
    if (m.type === "fixture-status") return Promise.resolve(stats);
  });
  browser.tabs.create({url:browser.runtime.getURL("popup.html"),active:false});
})();
"""


def with_observer(build, output):
    with ZipFile(output, "w", ZIP_DEFLATED) as target:
        def add(name, data):
            if name == "background.html":
                assert b"</body>" in data
                data = data.replace(b"</body>", b'<script src="fixture.js"></script></body>')
            target.writestr(name, data)

        if build.is_dir():
            for file in build.rglob("*"):
                if file.is_file():
                    add(file.relative_to(build).as_posix(), file.read_bytes())
        else:
            with ZipFile(build) as source:
                for info in source.infolist():
                    if not info.is_dir():
                        add(info.filename, source.read(info))
        assert "background.html" in target.namelist()
        add("fixture.js", OBSERVER)


@contextmanager
def firefox(executable, profile):
    profile.mkdir()
    # Unhandled requests go to a closed loopback proxy. No system settings or
    # existing Firefox profiles are used. All HTTP fixtures are served by BiDi.
    prefs = {
        "browser.shell.checkDefaultBrowser": False, "browser.startup.page": 0,
        "browser.startup.homepage": "about:blank", "browser.tabs.warnOnClose": False,
        "browser.aboutwelcome.enabled": False, "network.proxy.type": 1,
        "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9,
        "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": 9,
        "network.proxy.no_proxies_on": "", "network.trr.mode": 5,
        "network.dns.disablePrefetch": True, "network.prefetch-next": False,
        "network.dns.localDomains": "axiom.trade,sol-api1.axiom.trade,sol-api2.axiom.trade,api.github.com",
        "network.captive-portal-service.enabled": False, "network.connectivity-service.enabled": False,
        "datareporting.policy.dataSubmissionEnabled": False, "extensions.update.enabled": False,
        "media.volume_scale": "0.0",
    }
    (profile / "user.js").write_text("".join(
        f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()
    ), encoding="utf8")
    log = profile / "firefox.log"
    with log.open("wb") as f:
        proc = subprocess.Popen(
            [executable, "-no-remote", "-headless", "-profile", str(profile),
             "--remote-debugging-port=0", "about:blank"],
            stdout=f, stderr=subprocess.STDOUT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            for _ in range(160):
                data = log.read_text(encoding="utf8", errors="ignore")
                match = re.search(r"BiDi listening on (ws://(?:127\.0\.0\.1|localhost|\[::1\]):\d+)", data)
                if match or proc.poll() is not None:
                    break
                time.sleep(.1)
            if not match:
                raise RuntimeError("Firefox WebDriver BiDi did not start")
            options = {"proxy": None} if "proxy" in inspect.signature(connect).parameters else {}
            with connect(match.group(1) + "/session", close_timeout=1, **options) as ws:
                browser = Browser(ws)
                try:
                    yield browser
                finally:
                    browser.send("browser.close")
        finally:
            try:
                proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=5)


class Browser:
    def __init__(self, ws):
        self.ws = ws
        self.sequence = 0
        self.reads = 0
        self.unexpected = []

    def reply(self, params):
        if not params.get("isBlocked"):
            return
        req = params["request"]
        url = urlsplit(req["url"])
        headers = {"Cache-Control": "no-store"}
        if req["method"] != "GET":
            self.unexpected.append((req["method"], url.hostname, url.path))
            return self.send("network.failRequest", request=req["request"])
        if url.hostname == "axiom.trade" and url.path in ("/discover", "/pulse"):
            body = HTML
            headers["Content-Type"] = "text/html; charset=utf-8"
        elif url.hostname in ("sol-api1.axiom.trade", "sol-api2.axiom.trade") and url.path == "/tracked-wallets":
            self.reads += 1
            row = [WALLET, "Fixture", "⭐", 0, 1, 0, 0, 0, [1], "2025-01-01T00:00:00.000Z"]
            body = json.dumps({"trackedWallets": [row], "groups": [[1, "Main", "", None]]})
            headers.update({"Content-Type": "application/json", "Access-Control-Allow-Origin": SITE,
                            "Access-Control-Allow-Credentials": "true"})
        elif url.hostname == "api.github.com" and url.path.endswith("/releases/latest"):
            body = json.dumps({"tag_name": "v1.0.0", "prerelease": False, "draft": False,
                               "assets": [{"name": "lurk-firefox-1.0.0.zip",
                                           "state": "uploaded", "size": 1}]})
            headers.update({"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"})
        elif url.path == "/favicon.ico":
            body = ""
        else:
            self.unexpected.append((req["method"], url.hostname, url.path))
            return self.send("network.failRequest", request=req["request"])
        self.send("network.provideResponse", request=req["request"], statusCode=200,
                  headers=[{"name": k, "value": {"type": "string", "value": v}} for k, v in headers.items()],
                  body={"type": "base64", "value": base64.b64encode(body.encode()).decode()})

    def send(self, method, **params):
        self.sequence += 1
        self.ws.send(json.dumps({"id": self.sequence, "method": method, "params": params}))
        return self.sequence

    def call(self, method, **params):
        sequence = self.send(method, **params)
        while True:
            msg = json.loads(self.ws.recv(timeout=12))
            if msg.get("type") == "error":
                raise RuntimeError(f"{method}: {msg['error']} ({msg['message']})")
            if msg.get("id") == sequence:
                return msg["result"]
            if msg.get("method") == "network.beforeRequestSent":
                self.reply(msg["params"])

    def evaluate(self, tab, expression):
        data = self.call("script.evaluate", target={"context": tab}, expression=expression, awaitPromise=True)
        if data["type"] == "exception":
            raise RuntimeError(data["exceptionDetails"]["text"])
        return data["result"].get("value")

    def until(self, tab, expression, timeout=6):
        deadline = time.monotonic() + timeout
        while not self.evaluate(tab, expression):
            if time.monotonic() > deadline:
                raise AssertionError(f"Timed out waiting for {expression}")
            time.sleep(.05)

    def install(self, build, addon_id):
        info = self.call("session.new", capabilities={})["capabilities"]
        assert info["moz:headless"]
        print("Firefox", info["browserVersion"], "headless")
        self.call("session.subscribe", events=["network.beforeRequestSent"])
        self.call("network.addIntercept", phases=["beforeRequestSent"],
                  urlPatterns=[{"type": "pattern", "protocol": protocol} for protocol in ("https", "http")])
        pulse = self.call("browsingContext.getTree")["contexts"][0]["context"]
        data = self.call("webExtension.install", extensionData={"type": "path", "path": str(build)})
        assert data["extension"] == addon_id
        return pulse

    def popup(self):
        for _ in range(120):
            for tab in self.call("browsingContext.getTree")["contexts"]:
                if tab["url"].startswith("moz-extension:") and tab["url"].endswith("popup.html"):
                    return tab["context"]
            time.sleep(.05)
        raise RuntimeError("Popup document not found")


def trades(b, pulse, menu=None):
    b.call("browsingContext.navigate", context=pulse, url=SITE + "/discover", wait="complete")
    assert b.reads == 0
    b.evaluate(pulse, f'document.getElementById("a").setAttribute("data-pulse-token-address","{MINT}");'
                      f'document.getElementById("b").setAttribute("data-pulse-token-address","{OTHER}");'
                      'history.pushState(null,"","/pulse?pulseChains=sol&trackerChains=sol")')
    b.until(pulse, "window.fixtureState?.source==='worker' && fixtureState.chains[0]?.count===1")
    assert b.reads == 1
    for number, side in enumerate(("buy", "sell"), 1):
        b.evaluate(pulse, f"push({number},'{WALLET}','{MINT}','{side}')")
        b.until(pulse, f'document.querySelector("#a .apfx-chip")?.dataset.side==="{side}"')
        assert b.evaluate(pulse, 'document.querySelector("#a .apfx-name")?.textContent') == "Fixture"
        assert not b.evaluate(pulse, '!!document.querySelector("#b [data-apfx-overlay]")')
        assert b.evaluate(pulse, 'getComputedStyle(document.querySelector("#a [data-apfx-overlay]")).pointerEvents') == "none"
        # A new cue intentionally cancels one still waiting for the audio device.
        # Wait for the actual completion in the instrumented pass.
        if menu:
            b.until(menu, 'browser.runtime.sendMessage({type:"fixture-status"})'
                    f'.then(rows => rows.length >= {number})')
        else:
            time.sleep(.15)
    print("PASS SPA routing, SharedWorker, isolated wallet feed, buy and sell on the correct card")


def panel(b, pulse, menu):
    b.call("browsingContext.activate", context=menu)
    rect = b.evaluate(menu, """JSON.stringify((() => {
        const rect = document.querySelector("#open-panel").getBoundingClientRect();
        return [Math.floor(rect.x+rect.width/2),Math.floor(rect.y+rect.height/2)];
    })())""")
    x, y = json.loads(rect)
    b.call("input.performActions", context=menu, actions=[{
        "type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"},
        "actions": [{"type": "pointerMove", "origin": "viewport", "x": x, "y": y},
                    {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]}])
    b.until(menu, "browser.sidebarAction.isOpen({})")
    b.call("browsingContext.activate", context=pulse)
    b.until(menu, """browser.extension.getViews().some(v => v.location.search.includes("panel=1")
        && v.document.querySelector("#status")?.dataset.state==="ok")""")
    print("PASS native Firefox sidebar opens and connects to Pulse")


def menu_checks(b, pulse, menu):
    def click(button):
        b.evaluate(menu, f'document.getElementById("{button}").click()')

    b.until(menu, '!document.getElementById("open-panel")?.disabled && document.getElementById("wallets-tab")!=null')
    click("wallets-tab")
    b.until(menu, 'document.querySelector("#status")?.dataset.state === "ok"')
    b.until(menu, 'document.querySelector("#personal-wallets")?.innerText.includes("Fixture")')
    for preset, count in (("kol", 369), ("dev", 164)):
        b.until(menu, f'!document.getElementById("{preset}-action").disabled')
        click(preset + "-action")
        b.until(menu, f'document.getElementById("{preset}-confirm").innerText === "Add {count} wallets"')
        click(preset + "-cancel")
    assert b.reads == 3, b.reads
    print("PASS Wallet List and both preset previews, three GETs and no writes")
    click("trades-tab")
    b.until(pulse, '!document.querySelector("[data-apfx-overlay]")')
    click("test")
    b.until(pulse, 'document.querySelectorAll("[data-apfx-demo]").length===2')
    stats = 'browser.runtime.sendMessage({type:"fixture-status"})'
    b.until(menu, stats + ".then(rows => rows.length >= 3)")
    events = json.loads(b.evaluate(menu, stats + ".then(JSON.stringify)"))
    assert [row[:4] for row in events] == [
        ["buy", "tone", "live", 100], ["sell", "hit", "live", 100], ["buy", "tone", "test", 100]
    ], events
    assert all(isinstance(row[4], (int, float)) and row[4] > 0 for row in events), events
    click("feed-tab")
    click("meter-test")
    b.until(pulse, '!!document.querySelector("[data-apfx-meter-test]")')
    b.until(menu, '!document.getElementById("meter-test").disabled')
    click("meter-test")
    b.until(pulse, '!document.querySelector("[data-apfx-meter-test]")')
    print("PASS event-page audio, test alerts, DEV/SIDES toggle")
    panel(b, pulse, menu)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--extension", type=Path, required=True)
    args = parser.parse_args()
    build = args.extension.resolve()
    with tempfile.TemporaryDirectory(prefix="pulse-firefox-") as work:
        temp = Path(work).resolve()
        if build.is_dir():
            manifest = json.loads((build / "manifest.json").read_bytes())
        else:
            # Firefox expects the XPI suffix. Keep the supplied bytes unchanged.
            build = Path(shutil.copyfile(build, temp / "build.xpi"))
            with ZipFile(build) as source:
                manifest = json.loads(source.read("manifest.json"))
        addon_id = manifest["browser_specific_settings"]["gecko"]["id"]
        with firefox(args.browser, temp / "original") as b:
            pulse = b.install(build, addon_id)
            trades(b, pulse)
            assert not b.unexpected, b.unexpected
        observed = temp / "observed.xpi"
        with_observer(build, observed)
        with firefox(args.browser, temp / "observed") as b:
            pulse = b.install(observed, addon_id)
            menu = b.popup()
            trades(b, pulse, menu)
            menu_checks(b, pulse, menu)
            assert not b.unexpected, b.unexpected


if __name__ == "__main__":
    main()
