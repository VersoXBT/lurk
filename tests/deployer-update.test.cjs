"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto, createHash } = require("node:crypto");
const root = path.resolve(__dirname, "../extension");
const code = fs.readFileSync(path.join(root, "presets.js"), "utf8");
const settings = fs.readFileSync(path.join(root, "settings.js"), "utf8");
const [, mains, sides] = settings.match(/devCatalog = Object\.freeze\(\{ mains: (\d+), sides: (\d+) \}\)/);
const catalog = JSON.parse(fs.readFileSync(path.join(root, "presets/solana/devs.json"), "utf8"));
const digest = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");

for (const size of [36, 145, 164]) {
  test("Update and Deactivate preserve personal entries from the " + size + "-wallet catalog",
    () => checkUpdate(size));
}

async function checkUpdate(size) {
  const previous = catalog.entries.slice(0, size);
  const appended = catalog.entries.slice(size);
  const owner = { id: 42, name: (size === 36 ? "Pulse Devs · SOL" : size === 145 ? "Pulse Deployers" : "Lurk Deployers") + " #000000000000" };
  const protectedRows = new Map();
  const accounts = new Map();
  const receipt = { id: 42, group: owner.name, catalogSize: size, stamps: {} };
  const saved = { solDevReceipts: [receipt] };
  const addedSides = appended.filter(r => r.parent);
  // One of the newly available sides is already tracked privately.
  const candidates = size === 164 ? appended.filter(r => r !== addedSides[0] && r !== appended[0]) :
    size === 145 ? addedSides.slice(1) : addedSides;
  assert.ok(candidates.length);
  if (size === 164) {
    assert.ok(candidates.some(r => !r.parent));
    assert.ok(candidates.some(r => r.parent && candidates.some(p => p.address === r.parent)));
  } else assert.ok(candidates.some(r => previous.some(p => p.address === r.parent)));
  const row = (v, ids, name = v.name) => ({ address: v.address, ids, name, settings: [v.emoji, 1, 1],
    created: new Date().toISOString() });
  for (const entry of previous) {
    const r = row(entry, entry.parent ? [42] : [8]);
    if (entry.parent) receipt.stamps[r.address] = digest(r);
    else protectedRows.set(r.address, structuredClone(r));
    accounts.set(r.address, r);
  }
  // A manually filed wallet belongs to two groups in the tracker.
  const manual = appended.filter(r => !candidates.includes(r));
  for (const [index, entry] of manual.entries()) {
    const r = row(entry, index === 0 ? [42, 7] : [42], "Manual " + index);
    protectedRows.set(r.address, structuredClone(r));
    accounts.set(r.address, r);
  }
  const updates = [];
  let receive;
  const api = {
    runtime: {
      id: "test", getURL: k => "chrome-extension://test/" + k, sendMessage: async () => {},
      onMessage: { addListener: cb => { receive = cb; } }
    },
    storage: { local: {
      get: async () => structuredClone(saved),
      set: async x => Object.assign(saved, structuredClone(x)),
      remove: async k => delete saved[k]
    } },
    tabs: { sendMessage: async (tab, request) => {
      assert.equal(tab, 99);
      const op = request.op;
      if (op === "read") {
        const list = Array.from(accounts.values());
        return structuredClone({ session: "fixture", scope: list.map(r => r.address), total: list.length,
          ticket: "preview", members: list, groupCount: 3,
          groups: [{ ...owner, size: list.filter(r => r.ids.includes(42)).length }] });
      }
      if (op === "restore") {
        assert.equal(request.entries.length, 0);
        for (const item of request.additions) {
          assert.ok(!accounts.has(item.address));
          assert.deepEqual(Object.keys(item).sort(), ["address", "emoji", "name"]);
          updates.push(item.address);
          accounts.set(item.address, row(item, [42]));
        }
      } else if (op === "remove") {
        for (const item of request.entries) {
          assert.ok(!protectedRows.has(item.address));
          accounts.delete(item.address);
        }
      } else assert.equal(op, "refresh", "a group-wide deletion would remove a manual entry");
      return {};
    } }
  };
  vm.runInNewContext(code, {
    chrome: api, crypto: webcrypto, TextEncoder,
    PulseSettings: { version: "test", devCatalog: { mains: Number(mains), sides: Number(sides) } },
    setTimeout: cb => queueMicrotask(cb),
    fetch: async url => {
      assert.ok(url.endsWith("/presets/solana/devs.json"));
      return { json: async () => structuredClone(catalog) };
    }
  });
  const call = (action, token) => new Promise(resolve => {
    const type = action === "links" ? "apfx-side-index" : "apfx-preset";
    const sender = { id: "test", url: api.runtime.getURL("popup.html") };
    assert.ok(receive({ type, action, preset: "dev", token, tab: 99 }, sender, resolve));
  });
  const links = await call("links");
  assert.deepEqual(structuredClone(links), catalog.entries.filter(r => r.parent).map(r => [r.address, r.parent]));
  const plan = await call("restore");
  assert.equal(plan.extra, candidates.length);
  const after = await call("confirm", plan.token);
  assert.equal(after.added, candidates.length);
  assert.equal(after.extra, 0);
  assert.deepEqual(updates, candidates.map(c => c.address));
  assert.equal(saved.solDevReceipts[0].catalogSize, catalog.entries.length);
  assert.ok(after.references.every(([, address]) => protectedRows.has(address)));
  const order = [...after.members];
  for (const [index, address] of after.references) order.splice(index, 0, address);
  const expected = catalog.entries.filter(r => !r.parent).flatMap(r =>
    [r.address, ...catalog.entries.filter(c => c.parent === r.address).map(c => c.address)]);
  assert.deepEqual(order, expected);
  const cleanup = await call("preview");
  assert.equal(cleanup.whole, false);
  const final = await call("confirm", cleanup.token);
  assert.equal(final.done, "removed");
  assert.deepEqual(accounts, protectedRows);
  assert.deepEqual(saved, {});
}
