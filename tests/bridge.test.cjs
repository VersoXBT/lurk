"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../extension/bridge.js"), "utf8");
const workerPath = "/workers/eucalyptus-unified.shared-worker.v1.js";
const socketURL = "wss://eucalyptus-unified.axiom.trade/ws";
const wallet = "P".repeat(42);
const mint = "S".repeat(42);

async function fixture(directory = { trackedWallets: [[wallet, "Demo", ""]] }, fallback) {
  const document = new EventTarget();
  const location = new URL("https://axiom.trade/pulse");
  let time = Date.now();
  const timers = new Map();
  const clock = { now: () => time, advance: ms => { time += ms; }, timers };
  const window = {
    __AXIOM_DPL_ID__: "build-42",
    __WORKER_URLS__: { EUCALYPTUS_UNIFIED: "/assets/tracker.js?v=42" },
    Worker: class extends EventTarget {},
    SharedWorker: class extends EventTarget { port = new EventTarget(); },
    WebSocket: class extends EventTarget {
      constructor(url) { super(); this.url = url; }
    },
    async fetch(url, options) {
      log.reads++;
      if (options?.signal && fallback) return fallback(options.signal, options);
      return { ok: true, clone: () => ({ json: async () => directory }) };
    }
  };
  const log = { trades: [], reads: 0 };
  document.addEventListener("pulse-signals:state", e => { log.state = JSON.parse(e.detail); });
  document.addEventListener("pulse-signals:trades", e => log.trades.push(...JSON.parse(e.detail)));
  vm.runInNewContext(script, {
    window, document, URL, Event, CustomEvent, location, AbortController, HTMLElement: EventTarget, requestAnimationFrame: setImmediate,
    Date: class extends Date { static now() { return time; } },
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; }, clearTimeout: fn => timers.delete(fn)
  });
  document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail: "sol" }));
  await window.fetch("https://sol-api1.axiom.trade/tracked-wallets");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.state.chains[0].count, 1);
  assert.equal(log.state.source, "");
  return { window, log, document, location, clock };
}

function message(target, data) {
  target.dispatchEvent(new MessageEvent("message", { data }));
}

test("public Pulse table snapshots and deltas only expose tracked positions through the detached port", async () => {
  const { window, log, document } = await fixture();
  const port = new EventTarget();
  const snapshots = [];
  const next = () => new Promise(resolve => setImmediate(resolve));
  port.addEventListener("dev-rows", e => snapshots.push(JSON.parse(e.detail)));
  document.dispatchEvent(Object.assign(new Event("pulse-signals:bind", { cancelable: true }), { relatedTarget: port }));
  const source = new window.Worker("/workers/PulseWorker.unified.js?v=42");
  const row = { pairAddress: "a", tokenAddress: mint, devAddress: wallet, supply: "80000000",
    launchInfo: { devBuyToken: 3200000, devBuyQuote: 1 }, devHoldsPercent: 3, devSold: false };
  const replace = { type: "TABLE_REPLACE", table: "newPairs", revision: 1, items: [
    { chain: "sol", row }, { chain: "sol", row: { ...row, pairAddress: "b", devAddress: mint } },
    { chain: "sol", row: { ...row, pairAddress: "c", launchInfo: null } }
  ] };
  message(source, { type: "OUTPUT_BATCH", messages: [replace] });
  port.dispatchEvent(new CustomEvent("watch-dev", { detail: "on" }));
  await next();
  const key = "newPairs:sol:" + mint;
  assert.deepEqual(snapshots, [[[key, wallet, 75, null, true]]]);
  const patch = (n, set, unset = []) => message(source, { type: "TABLE_OPERATIONS", table: "newPairs",
    baseRevision: n - 1, revision: n, operations: [{ type: "patch", chain: "sol", pairAddress: "a", set, unset }] });
  message(new window.Worker("https://other.example/workers/PulseWorker.unified.js"), { ...replace, items: [] });
  patch(2, { marketCap: 1 });
  await next();
  assert.equal(snapshots.length, 1);
  patch(3, { devHoldsPercent: 1 });
  patch(4, { devHoldsPercent: 0.5 });
  await next();
  assert.equal(snapshots.length, 2);
  assert.deepEqual(snapshots.at(-1), [[key, wallet, 12.5, null, true]]);
  patch(5, { devHoldsPercent: 0 });
  await next();
  assert.deepEqual(snapshots.at(-1), [[key, wallet, null, null, true]]);
  patch(6, { devSold: true });
  await next();
  assert.deepEqual(snapshots.at(-1), [[key, wallet, 0, null, true]]);
  patch(7, {}, ["supply"]);
  await next();
  assert.deepEqual(snapshots.at(-1), []);
  assert.equal(log.reads, 1);
  assert.deepEqual(log.trades, []);
});

test("trade colors follow chain and mint without the meter, including identity changes and gaps", async () => {
  const { window, document, log } = await fixture();
  const port = new EventTarget();
  document.dispatchEvent(Object.assign(new Event("pulse-signals:bind", { cancelable: true }), { relatedTarget: port }));
  const source = new window.Worker("/workers/PulseWorker.unified.js");
  const match = (chain, token, trader) => !port.dispatchEvent(new CustomEvent("is-dev-trade", {
    detail: [chain, token, trader].join(":"), cancelable: true
  }));
  let changes = 0;
  port.addEventListener("dev-identities-changed", () => changes++);
  assert.equal(match("sol", mint, wallet), false);
  const row = { pairAddress: "pool", tokenAddress: mint, devAddress: wallet };
  const baseToken = "0x" + "aa".repeat(20), baseDev = "0x" + "bb".repeat(20);
  message(source, { type: "TABLE_REPLACE", table: "newPairs", revision: 1, items: [
    { chain: "sol-v2", row },
    { chain: "base", row: { pairAddress: "pool", tokenAddress: "AA".repeat(20), devAddress: "0x" + "BB".repeat(20) } }
  ] });
  assert.equal(changes, 1);
  assert.equal(match("sol", mint, wallet), true);
  assert.equal(match("sol", mint, wallet.toLowerCase()), false);
  assert.equal(match("sol", wallet, wallet), false);
  assert.equal(match("base", baseToken, baseDev), true);
  assert.equal(match("sol", baseToken, baseDev), false);
  const patch = (n, set) => message(source, { type: "TABLE_OPERATIONS", table: "newPairs",
    baseRevision: n - 1, revision: n, operations: [{ type: "patch", chain: "sol", pairAddress: "pool", set }] });
  patch(2, { devHoldsPercent: 0, devSold: true });
  assert.equal(changes, 1);
  assert.equal(match("sol", mint, wallet), true);
  message(source, { type: "TABLE_REPLACE", table: "migrated", revision: 1,
    items: [{ chain: "sol", row: { ...row, devAddress: mint } }] });
  assert.equal(match("sol", mint, wallet), false);
  assert.equal(match("sol", mint, mint), false);
  message(source, { type: "TABLE_REPLACE", table: "migrated", revision: 2, items: [] });
  assert.equal(match("sol", mint, wallet), true);
  patch(5, { devAddress: wallet });
  assert.equal(match("sol", mint, wallet), false);
  assert.equal(log.reads, 1);
});

function frame(side, at = Date.now()) {
  const row = Array(44).fill(null);
  row.splice(0, 7, 1, at, wallet, String(side).repeat(84), side, mint, mint);
  row[11] = 1.25;
  return { kind: "frame", text: JSON.stringify([8, [row]]) };
}

const linked = "T".repeat(42);
const nextFrame = () => new Promise(resolve => setImmediate(resolve));
function execution(id, trader, type, fields = {}) {
  return { walletAddress: trader, signature: id.repeat(80), type, tokenAddress: mint,
    createdAt: Date.now() - 1000, instructionIndex: 1, amountToken: 100, ...fields };
}

async function volumeFixture(history, quote = "SOL", trackSide = true, mode = "on") {
  const requests = [], updates = [];
  const { window, document, clock, log } = await fixture(undefined, (_, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, headers: { get: () => null }, text: async () => JSON.stringify(history) };
  });
  const port = new EventTarget();
  document.dispatchEvent(Object.assign(new Event("pulse-signals:bind", { cancelable: true }), { relatedTarget: port }));
  port.addEventListener("dev-rows", event => updates.push(JSON.parse(event.detail)));
  const emit = (name, data) => port.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(data) }));
  if (trackSide) emit("sync-sol", [[wallet, "Example", ""], [linked, "Side", ""]]);
  emit("side-links", [[linked, wallet]]);
  const worker = new window.Worker("/workers/PulseWorker.unified.js");
  const item = { pairAddress: "pool", tokenAddress: mint, devAddress: wallet, volume: 80,
    quoteTokenTicker: quote, supply: 1000, launchInfo: { devBuyToken: 100 }, devHoldsPercent: 6 };
  message(worker, { type: "TABLE_REPLACE", table: "newPairs", revision: 1, items: [{ chain: "sol-v2", row: item }] });
  const watch = detail => port.dispatchEvent(new CustomEvent("watch-dev", { detail }));
  watch(mode);
  emit("side-mints", [mint]);
  const feed = new window.SharedWorker(workerPath, "eucalyptus-unified");
  function send(rows, network = 8) {
    message(feed.port, { kind: "frame", text: JSON.stringify([network, rows]) });
  }
  function trade(id, trader, kind, sol, usd, leg = 1) {
    const row = Array(44).fill(null);
    row.splice(0, 7, 1, clock.now(), trader, id.repeat(80), kind, "pool", mint);
    row[10] = 100; row[11] = sol; row[12] = usd; row[13] = 12345; row[30] = leg;
    return row;
  }
  await nextFrame();
  await nextFrame();
  return { emit, watch, send, trade, log, clock, requests, latest: () => updates.at(-1)[0] };
}

test("meter-only mode skips deployer history and keeps SIDES when Real V is turned off", async () => {
  const history = [execution("A", wallet, "buy", { amountNative: 5 }),
    execution("B", linked, "buy", { amountNative: 7 })];
  const meters = await volumeFixture(history, "SOL", true, "meters");
  assert.deepEqual(meters.requests, [{ tokenAddress: mint, traders: [linked] }]);
  assert.deepEqual(meters.latest().slice(2), [60, 100, true]);
  const solo = await volumeFixture(history, "SOL", false, "meters");
  assert.deepEqual(solo.requests, []);
  const both = await volumeFixture(history);
  assert.deepEqual(both.latest()[5], { share: 12 / 80 });
  both.watch("meters");
  await nextFrame();
  assert.deepEqual(both.latest().slice(2), [60, 100, true]);
  assert.equal(both.requests.length, 1);

  // A deployer sale while Real V is disabled must be picked up exactly
  // once on re-enable. The side ledger stays mounted across both switches.
  history.push(execution("C", wallet, "sell", { amountNative: 2, isSellAll: true }));
  both.watch("on");
  await nextFrame();
  assert.deepEqual(both.latest().slice(2), [60, 100, true]);
  const [resume, wait] = [...both.clock.timers].find(([, ms]) => ms === 1200);
  both.clock.advance(wait);
  both.clock.timers.delete(resume);
  resume();
  await nextFrame();
  await nextFrame();
  assert.equal(both.requests.length, 2);
  assert.deepEqual(both.latest().slice(2), [60, 100, true, { share: 14 / 80 }]);
});

test("Real V never treats an explicit rebuy of the launch quantity as the launch", async () => {
  for (const fields of [{ detailedType: "Buy More" }, { isFirstBuy: false }]) {
    const { latest } = await volumeFixture([
      execution("A", wallet, "buy", { amountNative: 2, ...fields }),
      execution("B", linked, "buy", { amountNative: 3 })
    ]);
    assert.deepEqual(latest().slice(2), [60, 100, true]);
  }
});

test("Real V hides conflicting unindexed fills but still deduplicates exact repeats", async () => {
  for (const field of ["amountNative", "amountUsd"]) {
    const buy = execution("A", wallet, "buy", { instructionIndex: null, [field]: 2 });
    const repeat = await volumeFixture([buy, buy]);
    assert.deepEqual(repeat.latest()[5], field === "amountNative" ? { share: 2 / 80 } : { usd: 2 });
    const conflict = await volumeFixture([buy, { ...buy, [field]: 3 }]);
    assert.equal(conflict.latest()[5], undefined);
  }
});

test("Real V excludes gross turnover exactly once across both feeds, history and multiple legs", async () => {
  const buy = execution("A", wallet, "buy", { amountNative: "10", amountUsd: 900 });
  const sideBuy = execution("B", linked, "buy", { amountNative: 6 });
  const { send, trade, log, requests, latest } = await volumeFixture([sideBuy, buy, buy], "TSLA");
  assert.deepEqual(requests, [{ tokenAddress: mint, traders: [wallet, linked] }]);
  assert.equal(log.trades.length, 0);
  assert.deepEqual(latest().slice(2), [60, 100, true, { share: 16 / 80 }]);
  send([trade("A", wallet, 2, 10, 900, 9)], 0);
  send([trade("B", linked, 2, 6, 540), trade("C", wallet, 3, -2, -180),
    trade("C", wallet, 3, 1, 90, 2), trade("D", linked, 4, 5, 450)]);
  send([trade("C", wallet, 3, -3, 270, 3), trade("D", linked, 4, 5, 450)], 0);
  const transfer = Array(24).fill(null);
  transfer.splice(0, 5, 2, Date.now(), wallet, linked, "E".repeat(80));
  transfer[7] = 10; transfer[11] = 1; transfer[13] = mint;
  send([transfer]);
  await nextFrame();
  assert.deepEqual(latest().slice(2), [60, 10, true, { share: 24 / 80 }]);
  assert.equal(requests.length, 1);
});

test("Real V accepts normalized USD and execution prices for custom quotes, never raw quote units", async () => {
  for (const [quote, fields] of [
    ["TSLA", { amountQuote: 2, quoteTokenPriceUsd: 300 }],
    ["SPACEX", { amountToken: 100, transactionPriceUsd: "6", amountQuote: 9900 }],
    ["USDC", { amountUsd: "600", amountQuote: 601 }]
  ]) {
    const { send, trade, latest } = await volumeFixture([
      execution("A", wallet, "buy", fields), execution("B", linked, "buy", { amountUsd: 100 }),
      execution("C", linked, "sell", { amountUsd: -50, isSellAll: true })
    ], quote);
    assert.deepEqual(latest()[5], { usd: 750 }, quote);
    const sale = trade("D", wallet, 4, null, -150);
    send([sale]);
    await nextFrame();
    assert.deepEqual(latest()[5], { usd: 900 });
    const missing = trade("E", wallet, 1, null, null);
    send([missing]);
    await nextFrame();
    assert.equal(latest()[5], undefined, "unpriced raw quotes cannot be subtracted");
    missing[9] = 2;
    send([missing]);
    await nextFrame();
    assert.deepEqual(latest()[5], { usd: 1100 });
  }
});

test("Real V handles a tracked creator alone and drops stale values on changes", async () => {
  const { requests, latest, emit } = await volumeFixture([
    execution("A", wallet, "buy", { amountNative: 5 }),
    execution("B", linked, "buy", { amountNative: 7 })
  ], "SOL", false);
  assert.deepEqual(requests, [{ tokenAddress: mint, traders: [wallet] }]);
  assert.deepEqual(latest().slice(2), [60, null, true, { share: 5 / 80 }]);
  emit("sync-sol", [[wallet, "Example", ""], [linked, "Side", ""]]);
  await nextFrame();
  assert.equal(latest()[5], undefined);
  emit("sync-sol", [[linked, "Side", ""]]);
  await nextFrame();
  assert.equal(latest(), undefined);
});

test("Real V converts native and USD-only legs independently and survives a full exit", async () => {
  const { latest, trade, send } = await volumeFixture([
    execution("A", wallet, "buy", { amountNative: 3, isFirstBuy: true }),
    execution("B", linked, "buy", { amountQuote: 4, quoteTokenPriceUsd: 50 })
  ], "SPACEX");
  assert.deepEqual(latest()[5], { share: 3 / 80, usd: 200 });
  send([trade("C", wallet, 4, 7, 725), trade("D", linked, 4, null, 250)]);
  await nextFrame();
  assert.equal(latest()[3], 0);
  assert.deepEqual(latest()[5], { share: 10 / 80, usd: 450 });
});

test("a missing launch buy or a malformed creator fill must not break SIDES or overstate Real V", async () => {
  for (const dev of [[], [execution("A", wallet, "buy", { amountToken: 30, amountNative: 8, isFirstBuy: false })],
    [execution("A", wallet, "buy", { amountNative: 8 }), execution("B", wallet, "sell", { createdAt: "bad" })]]) {
    const { latest } = await volumeFixture([...dev, execution("C", linked, "buy", { amountNative: 3 })]);
    assert.deepEqual(latest().slice(2), [60, 100, true]);
  }
});

test("a rate-limited refresh still delivers the triggering fill for a cached wallet once", async () => {
  const { window, log, clock } = await fixture(undefined, () => ({
    ok: false, status: 429, headers: { get: () => "30" }
  }));
  const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
  clock.advance(61000);
  message(worker.port, frame(2, clock.now()));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.state.chains[0].error, "rate");
  message(worker.port, frame(4, clock.now()));
  assert.equal(log.reads, 2);
  assert.deepEqual(log.trades.map(t => t.side), ["buy", "sell"]);
  await window.fetch("https://sol-api1.axiom.trade/tracked-wallets");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.trades.length, 2);
});

test("a newer tracker list unblocks trades while an older refresh is outstanding", async () => {
  let finish;
  const directory = { trackedWallets: [[wallet, "Before", ""]] };
  const { window, log, clock } = await fixture(directory, () => new Promise(resolve => { finish = resolve; }));
  const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
  clock.advance(61000);
  message(worker.port, frame(2, clock.now()));
  assert.equal(log.trades.length, 0);
  directory.trackedWallets[0][1] = "After";
  await window.fetch("https://sol-api1.axiom.trade/tracked-wallets");
  await new Promise(resolve => setImmediate(resolve));
  message(worker.port, frame(4, clock.now()));
  finish({ ok: true, json: async () => ({ trackedWallets: [] }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.state.chains[0].count, 1);
  assert.equal(log.reads, 3);
  assert.deepEqual(log.trades.map(t => [t.side, t.name]), [["buy", "After"], ["sell", "After"]]);
});

test("only the dedicated KOL group enables portraits, including after moving a wallet", async () => {
  const directory = {
    trackedWallets: [[wallet, "Demo", "⭐", 1, 1, 0, 0, 0, [4]]],
    groups: [[4, "Axiom KOLs · SOL #123456abcdef"], [5, "Axiom KOLs · SOL"]]
  };
  const { window, log, document } = await fixture(directory);
  const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
  const port = new EventTarget();
  document.dispatchEvent(Object.assign(new Event("pulse-signals:bind", { cancelable: true }), { relatedTarget: port }));
  message(worker.port, frame(2));
  assert.equal(log.trades.at(-1).presetKol, true);
  for (const membership of [[4, 5], [5], []]) {
    directory.trackedWallets[0][8] = membership;
    await window.fetch("https://sol-api1.axiom.trade/tracked-wallets");
    await new Promise(resolve => setImmediate(resolve));
    message(worker.port, frame(4));
    assert.equal(log.trades.at(-1).presetKol, undefined);
  }
  const detail = JSON.stringify([[wallet, "Demo", "⭐", true]]);
  port.dispatchEvent(new CustomEvent("sync-sol", { detail }));
  message(worker.port, frame(1));
  assert.equal(log.trades.at(-1).presetKol, true);
  assert.equal(log.trades.length, 5);
  assert.equal(log.reads, 4);
});

test("deployment-scoped tracker delivers buys and sells across reconnects", async () => {
  const { window, log } = await fixture();
  const worker = new window.SharedWorker(window.__WORKER_URLS__.EUCALYPTUS_UNIFIED,
    { name: "eucalyptus-unified@" + window.__AXIOM_DPL_ID__ });
  const status = state => message(worker.port, { kind: "status", state });
  status("connecting");
  assert.equal(log.state.source, "");
  status("open");
  assert.equal(log.state.source, "worker");
  message(worker.port, frame(2));
  status("closed");
  assert.equal(log.state.source, "");
  status("open");
  message(worker.port, frame(4));
  assert.deepEqual(log.trades.map(t => [t.side, t.name, t.amount]), [["buy", "Demo", 1.25], ["sell", "Demo", 1.25]]);
});

test("short tab and token visits reuse the directory without replaying fills or fetching", async () => {
  const { window, log, document, location, clock } = await fixture();
  const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
  const observe = detail => document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail }));
  const version = log.state.membership;
  document.hidden = true;
  observe("park");
  message(worker.port, frame(1));
  const until = log.state.heldUntil;
  assert.ok(until > Date.now());
  clock.advance(2500);
  location.pathname = "/t/token";
  document.hidden = false;
  observe("park");
  assert.equal(log.state.heldUntil, until);
  message(worker.port, frame(2));
  location.pathname = "/pulse";
  observe("sol");
  assert.equal(log.state.membership, version);
  assert.equal(clock.timers.size, 0);
  assert.equal(log.reads, 1);
  message(worker.port, frame(4));
  assert.deepEqual(log.trades.map(trade => trade.side), ["sell"]);
  await window.fetch("https://sol-api1.axiom.trade/tracked-wallets");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(log.state.membership, version);
});

test("revalidate in place after 20s, expire after 45s even under timer throttling", async () => {
  const { log, document, clock } = await fixture();
  const change = hidden => {
    document.hidden = hidden;
    document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail: hidden ? "park" : "sol" }));
  };
  change(true);
  clock.advance(21000);
  change(false);
  assert.equal(log.state.chains[0].count, 1);
  assert.deepEqual([...clock.timers.values()], [100]);
  change(true);
  clock.advance(45001);
  change(false);
  assert.equal(log.state.chains[0].count, null);
  assert.deepEqual([...clock.timers.values()], [800]);
});

test("a session change or disabling the extension invalidates a parked directory", async () => {
  for (const signOut of [true, false]) {
    const { window, document, log } = await fixture();
    document.hidden = true;
    document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail: "park" }));
    if (signOut) {
      const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
      message(worker.port, { kind: "frame", text: '{"type":"hello"}' });
    } else document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail: "" }));
    assert.equal(log.state.chains.length, 0);
    document.hidden = false;
    document.dispatchEvent(new CustomEvent("pulse-signals:observe", { detail: "sol" }));
    assert.equal(log.state.chains[0].count, null);
  }
});

test("ignore unrelated workers, stale build names and lookalike sockets", async () => {
  const { window, log } = await fixture();
  for (const [url, name] of [
    [workerPath, "eucalyptus-unified@old"],
    [workerPath, "eucalyptus-unified@"],
    ["/workers/unrelated.js", "eucalyptus-unified@build-42"],
    ["https://example.org" + workerPath, "eucalyptus-unified"],
    [workerPath, "unrelated@build-42"]
  ]) {
    const worker = new window.SharedWorker(url, { name });
    message(worker.port, frame(2));
  }
  const socket = new window.WebSocket(socketURL + "/other");
  socket.dispatchEvent(new Event("open"));
  message(socket, frame(2).text);
  assert.equal(log.state.source, "");
  assert.equal(log.trades.length, 0);
});

test("legacy worker, concurrent socket fallback and delayed close from a replaced socket", async () => {
  const { window, log } = await fixture();
  delete window.__AXIOM_DPL_ID__;
  const worker = new window.SharedWorker(workerPath, "eucalyptus-unified");
  message(worker.port, frame(2));
  assert.equal(log.state.source, "worker");
  const socket = new window.WebSocket(socketURL);
  socket.dispatchEvent(new Event("open"));
  worker.dispatchEvent(new Event("error"));
  assert.equal(log.state.source, "socket");
  const next = new window.WebSocket(socketURL + "?view=8");
  next.dispatchEvent(new Event("open"));
  socket.dispatchEvent(new Event("close"));
  assert.equal(log.state.source, "socket");
  message(next, frame(4).text);
  assert.deepEqual(log.trades.map(t => t.side), ["buy", "sell"]);
  next.dispatchEvent(new Event("close"));
  assert.equal(log.state.source, "");
});
