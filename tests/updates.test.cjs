"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const script = fs.readFileSync(path.join(__dirname, "..", "extension", "updates.js"), "utf8");

function release(v) {
  return { tag_name: "v" + v, draft: false, prerelease: false,
    assets: [{ name: "lurk-public-" + v + ".zip", state: "uploaded", size: 12 }] };
}

function fixture(automaticChecks = true, platform = "public", installed = "1.9.9") {
  const local = { automaticChecks };
  const ctx = { count: 0, release: release("1.12.0"), badge: "" };
  const runtime = {
    id: "demo",
    getManifest: () => ({ version: installed, sidebar_action: platform === "opera" ? {} : undefined }),
    getURL: p => (platform === "firefox" ? "moz" : "chrome") + "-extension://demo/" + p,
    onStartup: { addListener: f => ctx.startup = f },
    onMessage: { addListener: f => ctx.listener = f }
  };
  const chrome = { runtime,
    storage: { local: { get: async keys => Object.fromEntries(keys.map(k => [k, local[k]])),
      set: async obj => Object.assign(local, obj) } },
    action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async o => { ctx.badge = o.text; } }
  };
  async function fetch(url, options) {
    ctx.count++;
    ctx.request = { url, options };
    if (ctx.offline) throw new Error("Offline");
    return { ok: true, json: async () => ctx.release };
  }
  const settings = fs.readFileSync(path.join(__dirname, "..", "extension", "settings.js"), "utf8");
  vm.runInNewContext(settings + "\n" + script, { chrome, fetch, AbortSignal });
  ctx.check = (manual = false) => new Promise(resolve => {
    ctx.listener({type: "apfx-check-release", manual},
      {id: "demo", url: runtime.getURL("popup.html?panel=1")}, resolve);
  });
  ctx.storage = local;
  return ctx;
}

test("all targets prompt 1.25.2 to upgrade and show no notice on the current build", async () => {
  const {version} = require("../extension/manifest.json");
  assert.notEqual(version, "1.25.2");
  const platforms = ["public", "opera", "firefox"];
  const current = release(version);
  current.assets = platforms.map(target => ({ name: `lurk-${target}-${version}.zip`, size: 1, state: "uploaded" }));
  for (const platform of platforms) {
    for (const installed of ["1.25.2", version]) {
      const f = fixture(true, platform, installed);
      f.release = current;
      assert.equal((await f.check()).available, installed === version ? "" : version);
      assert.equal(f.badge, installed === version ? "" : "↑");
    }
  }
});

test("single fixed GET, numeric comparison, simultaneous callers and 24-hour cache", async () => {
  const f = fixture();
  for (const result of await Promise.all([f.check(), f.check(), f.check()])) {
    assert.equal(result.available, "1.12.0");
  }
  const {url, options} = f.request;
  assert.equal(url, "https://api.github.com/repos/VersoXBT/lurk/releases/latest");
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.redirect, "error");
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(options.headers, undefined);
  assert.equal(f.badge, "↑");
  await f.check();
  assert.equal(f.count, 1);
  f.storage.releaseCheck.time -= 86400001;
  await f.check();
  assert.equal(f.count, 2);
});

test("opt out blocks automatic checks, explicit check works and failures preserve known updates", async () => {
  const f = fixture(false);
  await f.check();
  assert.equal(f.count, 0);
  assert.equal((await f.check(true)).available, "1.12.0");
  f.offline = true;
  const result = await f.check(true);
  assert.ok(result.failed);
  assert.equal(result.available, "1.12.0");
  assert.equal(f.count, 2);
});

test("Check now is honored during a concurrent cached or disabled automatic check", async () => {
  for (const automatic of [false, true]) {
    const f = fixture(automatic);
    if (automatic) f.storage.releaseCheck = { time: Date.now(), version: "1.9.9", failed: false };
    const [, one, two] = await Promise.all([f.check(), f.check(true), f.check(true)]);
    assert.equal(f.count, 1);
    assert.equal(one.available, "1.12.0");
    assert.equal(two.available, one.available);
  }
  const first = fixture();
  await Promise.all([first.check(), first.check(true), first.check()]);
  assert.equal(first.count, 1);
});

test("no prompts for older, equal, draft, malformed, incomplete or prerelease builds", async () => {
  for (const data of [release("1.9.8"), release("1.9.9"), release("1.2.10"), release("1.12.0-beta"),
    release("evil.example"), release("2.0.0\n"), release("999999.0.0"),
    {...release("9.0.0"), prerelease:true}, {...release("9.0.0"), draft:true},
    {...release("9.0.0"), assets:[]}, {...release("9.0.0"),assets:release("3.0.0").assets}]) {
    const f = fixture();
    f.release = data;
    assert.equal((await f.check()).available, "");
    assert.equal(f.badge, "");
  }
});

test("a content script cannot request a manual check", () => {
  const f = fixture();
  assert.equal(f.listener({type:"apfx-check-release",manual:true},
    {id:"demo",tab:{},origin:"https://axiom.trade",url:"https://axiom.trade/pulse"},()=>{}), undefined);
  assert.equal(f.count,0);
});

for (const prefix of ["lurk-", "axiom-pulse-signals-"]) {
  test("each browser only advertises its own " + prefix + " ZIP", async () => {
    for (const browser of ["public", "opera", "firefox"]) {
      for (const file of ["public", "opera", "firefox"]) {
        const f = fixture(true, browser);
        f.release.assets[0].name = prefix + file + "-1.12.0.zip";
        const result = await f.check(true);
        assert.equal(result.available, file === browser ? "1.12.0" : "");
        assert.equal(result.failed, false);
        assert.equal(f.badge, file === browser ? "↑" : "");
      }
    }
  });
}

test("Firefox content scripts can request background checks only from the Pulse site", async () => {
  const f = fixture(true, "firefox");
  const msg = { type: "apfx-check-release" };
  const sender = { id: "demo", tab: { id: 7 }, frameId: 0, url: "https://axiom.trade/pulse?chains=sol" };
  for (const overrides of [{url:"https://axiom.trade.example/"}, {origin:"null"}, {tab:null},
                           {id:"other"}, {frameId:2}, {url:"https://example.com/"}]) {
    assert.equal(f.listener(msg, {...sender, ...overrides}, () => {}), undefined);
  }
  assert.equal(f.count, 0);
  f.release.assets[0].name = "axiom-pulse-signals-firefox-1.12.0.zip";
  const result = await new Promise(resolve => f.listener(msg, sender, resolve));
  assert.equal(result.available, "1.12.0");
  assert.equal(f.count, 1);
});

test("unrecognized artifacts and missing or unfinished uploads still fail validation", async () => {
  for (const asset of [null, {name:"other.zip"}, {size:0}, {state:"new"}]) {
    const f = fixture(true, "opera");
    f.release.assets = asset ? [{...f.release.assets[0], ...asset}] : [];
    const result = await f.check(true);
    assert.equal(result.failed, true);
    assert.equal(result.available, "");
  }
});
