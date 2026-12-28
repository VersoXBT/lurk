"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const dir = path.resolve(__dirname, "../extension");
const catalog = JSON.parse(fs.readFileSync(path.join(dir, "presets/solana/axiom-kols.json")));
const worker = fs.readFileSync(path.join(dir, "presets.js"), "utf8");
const menu = { id: "local", url: "chrome-extension://local/popup.html?panel=1" };

function fixture() {
  let receive;
  const saved = {};
  const writes = [];
  const rows = new Map();
  const groups = [];
  const chrome = {
    runtime: {
      id: "local", getURL: name => "chrome-extension://local/" + name,
      onMessage: { addListener: cb => { receive = cb; } }, sendMessage: async () => {}
    },
    storage: { local: {
      get: async () => structuredClone(saved),
      set: async data => Object.assign(saved, structuredClone(data)),
      remove: async key => delete saved[key]
    } },
    tabs: { sendMessage: async (tab, msg) => {
      assert.equal(tab, 42);
      if (msg.op === "refresh") return {};
      if (msg.op === "read") return {
        ticket: "mock", session: "fixture", scope: [...rows.keys()].sort(), total: rows.size,
        groupCount: groups.length, members: structuredClone([...rows.values()]), groups: structuredClone(groups)
      };
      writes.push(msg);
      if (msg.op === "add") {
        groups.push({ id: 17, name: msg.group, size: msg.entries.length });
        for (const item of msg.entries) {
          assert.ok(!rows.has(item.address));
          rows.set(item.address, { address: item.address, name: item.name, ids: [17], created: new Date().toISOString(), settings: [item.emoji, 1, 1] });
        }
      } else if (msg.op === "remove") {
        for (const item of msg.entries) { rows.delete(item.address); groups[0].size--; }
      } else if (msg.op === "group") {
        assert.equal(groups[0].size, msg.entries.length);
        for (const item of msg.entries) rows.delete(item.address);
        groups.pop();
      } else assert.fail("unknown operation");
      return {};
    } }
  };
  vm.runInNewContext(worker, {
    chrome, crypto: webcrypto, TextEncoder, PulseSettings: { version: "test", devCatalog: { mains: 45, sides: 119 } },
    fetch: async url => {
      assert.equal(url, "chrome-extension://local/presets/solana/axiom-kols.json");
      return { json: async () => catalog };
    },
    setTimeout: cb => queueMicrotask(cb)
  });
  function send(action, token, sender = menu, tab = 42) {
    return new Promise(resolve => {
      if (!receive({ type: "apfx-preset", preset: "kol", tab, action, token }, sender, resolve)) resolve(null);
    });
  }
  return { rows, groups, writes, send, saved };
}

test("KOLs are 369 distinct named 32-byte Solana addresses", () => {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  assert.equal(catalog.entries.length, 369);
  assert.equal(new Set(catalog.entries.map(row => row.address)).size, 369);
  for (const { chain, name, address } of catalog.entries) {
    assert.equal(chain, "sol");
    assert.ok(name.trim().length && name.length <= 80);
    let value = 0n;
    for (const char of address) {
      const digit = alphabet.indexOf(char);
      assert.ok(digit >= 0);
      value = value * 58n + BigInt(digit);
    }
    const bytes = value === 0n ? 0 : Math.ceil(value.toString(16).length / 2);
    assert.equal(bytes + address.match(/^1*/)[0].length, 32);
  }
});

test("only the menu can confirm, once, for the same tab and snapshot", async () => {
  const { send, rows, writes } = fixture();
  const plan = await send("preview");
  assert.equal(plan.count, 369);
  assert.equal(await send("confirm", plan.token, { id: menu.id, url: "https://axiom.trade/pulse" }), null);
  assert.equal((await send("confirm", plan.token, menu, 41)).error, "expired");
  const other = await send("preview");
  rows.set("foreign", { address: "foreign" });
  assert.equal((await send("confirm", other.token)).error, "changed");
  assert.equal((await send("confirm", other.token)).error, "expired");
  assert.equal(writes.length, 0);
});

test("an existing wallet, a later edit and an unrelated group member survive cleanup", async () => {
  const { send, rows, groups, writes, saved } = fixture();
  const [first, edited] = catalog.entries;
  rows.set(first.address, { ...first, name: "Custom", ids: [3] });
  const plan = await send("preview");
  assert.equal(plan.count, 368);
  assert.equal(plan.members.length, 0);
  const installed = await send("confirm", plan.token);
  assert.equal(installed.count, 368);
  assert.equal(installed.members.length, 368);
  assert.ok(!installed.members.includes(first.address));
  assert.equal(rows.get(first.address).name, "Custom");
  assert.ok(!JSON.stringify(saved).includes(first.address));
  rows.get(edited.address).settings[1] = 0;
  groups[0].size++;
  const cleanup = await send("preview");
  assert.equal(cleanup.keep, 1);
  assert.equal(cleanup.members.length, 367);
  assert.ok(!cleanup.members.includes(edited.address));
  const removed = await send("confirm", cleanup.token);
  assert.equal(removed.count, 367);
  assert.equal(removed.members.length, 0);
  assert.equal(rows.size, 2);
  assert.equal(groups.length, 1);
  assert.ok(!writes.some(msg => msg.op === "group"));
  assert.deepEqual(saved, {});
});

test("rank emoji are assigned before personal exclusions and every decade has its own symbol", () => {
  const seen = new Set();
  for (const [i, row] of catalog.entries.entries()) {
    assert.equal(row.position, i + 1);
    if (i < 30) assert.equal(row.emoji, "⭐");
    if (!i || i >= 30 && i % 10 === 0) {
      assert.ok(!seen.has(row.emoji));
      seen.add(row.emoji);
    } else assert.equal(row.emoji, catalog.entries[i - 1].emoji);
  }
  assert.equal(seen.size, 35);
});

test("deleting a partially removed dedicated group uses exactly one write for all remaining members", async () => {
  const { send, rows, groups, writes } = fixture();
  const plan = await send("preview");
  await send("confirm", plan.token);
  for (const { address } of catalog.entries.slice(0, 50)) rows.delete(address);
  groups[0].size -= 50;
  const cleanup = await send("preview");
  assert.equal(cleanup.whole, true);
  assert.equal(cleanup.missing, 50);
  assert.equal((await send("confirm", cleanup.token)).count, 319);
  assert.deepEqual(writes.map(msg => msg.op), ["add", "group"]);
  assert.equal(rows.size, 0);
});

test("deployer updates preserve the previous receipt order and all explicit links", () => {
  const { createHash } = require("node:crypto");
  const { entries } = JSON.parse(fs.readFileSync(path.join(dir, "presets/solana/devs.json")));
  const cfg = fs.readFileSync(path.join(dir, "settings.js"), "utf8");
  const [, mains, sides] = cfg.match(/devCatalog = Object\.freeze\(\{ mains: (\d+), sides: (\d+) \}\)/);
  assert.equal(entries.length, Number(mains) + Number(sides));
  assert.equal(new Set(entries.map(r => r.address)).size, entries.length);
  const prefix = createHash("sha256").update(JSON.stringify(entries.slice(0, 36))).digest("hex");
  assert.equal(prefix, "226162f34b0bcfdb6f4763038e09d6cd" + "1c9502aff820853d18ca9942b6bee44b");
  const preview = createHash("sha256").update(JSON.stringify(entries.slice(0, 145))).digest("hex");
  assert.equal(preview, "40e62330aa0e6210cd0e3793948df2c4" + "23ffe5a73f0b647c00c9c86660d3039f");
  const roots = new Map();
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  for (const row of entries) {
    assert.deepEqual(Object.keys(row).sort(), row.parent ?
      ["address", "chain", "emoji", "name", "parent"] : ["address", "chain", "emoji", "name"]);
    assert.equal(row.chain, "sol");
    let n = 0n;
    for (const char of row.address) {
      const digit = alphabet.indexOf(char);
      assert.ok(digit >= 0);
      n = 58n * n + BigInt(digit);
    }
    assert.equal(row.address.match(/^1*/)[0].length + (n ? Math.ceil(n.toString(16).length / 2) : 0), 32);
    if (!row.parent) roots.set(row.address, { label: row.name.replace(/-dev$/, ""), count: 0 });
    else {
      const parent = roots.get(row.parent);
      assert.ok(parent, "each side needs a previous main address");
      assert.equal(row.name, parent.label + "-side[" + (++parent.count) + "]");
    }
  }
  assert.equal(roots.size, Number(mains));
  assert.ok(Number(sides) <= 256);
});
