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
      if (options?.signal && fallback) return fallback(options.signal);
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
