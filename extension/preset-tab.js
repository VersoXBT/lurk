"use strict";

// Runs in the isolated world. No page event, injected callback or message from
// another tab can request a write. Each write consumes a fresh tracker read.
function PulsePresetTab(sync, pause) {
  const api = globalThis.browser ?? chrome;
  const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  // Previously installed groups keep their exact name and receipt across upgrades.
  const groupNames = {
    kol: /^(?:Axiom|Pulse|Lurk) KOLs · SOL #[a-f0-9]{12}$/,
    dev: /^(?:Pulse Devs · SOL|(?:Pulse|Lurk) Deployers) #[a-f0-9]{12}$/
  };
  const visible = () => !document.hidden && window === top && location.origin === "https://axiom.trade" &&
    /^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:pulse|trackers)\/?$/i.test(location.pathname);
  const fail = code => { throw new Error(code); };
  let session = crypto.randomUUID();
  let lease, expiry;
  function invalidate() {
    session = crypto.randomUUID();
    clearTimeout(expiry);
    lease = null;
  }
  document.addEventListener("pulse-signals:session", invalidate);
  document.addEventListener("visibilitychange", invalidate);
  window.addEventListener("pagehide", invalidate);

  async function request(url, body) {
    let response;
    try {
      response = await fetch(url, {
        method: body ? "POST" : "GET", credentials: "include", cache: "no-store",
        redirect: "error", referrerPolicy: "origin", signal: AbortSignal.timeout(12000),
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, v: 2 }) } : {})
      });
    } catch { fail("network"); }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) fail("login");
      if (response.status === 429) {
        const value = response.headers.get("Retry-After");
        const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
        const until = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 90000);
        pause(until);
        throw Object.assign(new Error("rate"), { until });
      }
      fail("rejected");
    }
    if (body) return;
    try { return await response.json(); } catch { fail("format"); }
  }

  // The SOL client uses compressed rows. Do not copy balances, activity or
  // profile data. Only return preset matches and anonymous group counts.
  async function read(addresses, preset) {
    const start = session;
    const wanted = new Set(addresses);
    const data = await request("https://sol-api1.axiom.trade/tracked-wallets");
    if (!Array.isArray(data?.groups) || !Array.isArray(data.trackedWallets) ||
        data.hasMore || data.nextCursor || data.truncated ||
        (Number.isInteger(data.total) && data.total !== data.trackedWallets.length)) fail("format");
    const groups = new Map(), all = new Set(), members = [], identity = [];
    for (const item of data.groups) {
      if (!Array.isArray(item) || !Number.isSafeInteger(item[0]) || typeof item[1] !== "string" || groups.has(item[0])) fail("format");
      const [id, name] = item;
      const known = Object.values(groupNames).some(pattern => pattern.test(name));
      groups.set(id, { id, name: known ? name : "", size: 0 });
    }
    for (const row of data.trackedWallets) {
      if (!Array.isArray(row) || typeof row[0] !== "string" || !address.test(row[0]) || all.has(row[0]) ||
          !Array.isArray(row[8]) || typeof row[9] !== "string" || !Number.isFinite(Date.parse(row[9]))) fail("format");
      const key = row[0], ids = row[8];
      all.add(key);
      identity.push(key + ":" + row[9]);
      for (const id of ids) {
        if (!groups.has(id)) fail("format");
        groups.get(id).size++;
      }
      if (!wanted.has(key)) continue;
      if (row.length < 15 || ![1, 2, 10, 11, 14].every(i => row[i] === null || typeof row[i] === "string") ||
          !row.slice(3, 8).every(flag => flag === 0 || flag === 1)) fail("format");
      members.push({ address: key, ids, created: row[9], name: row[1],
        settings: [row[2], ...row.slice(3, 8), row[10], row[11], row[14]] });
    }
    const scope = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
      JSON.stringify([identity.sort(), [...groups.values()].map(g => [g.id, g.size]).sort((a, b) => a[0] - b[0])])));
    if (!visible() || session !== start) fail("changed");
    // Reuse the verified result for alerts. A second fetch could race this
    // snapshot, and would spend another request on every cleanup step.
    // Folder labels are for the tab's temporary directory only. Keep them
    // out of the worker's verification result and persistent import receipts.
    sync({
      groups: data.groups.map(([id, label, emoji]) => [id, label.slice(0, 80),
        typeof emoji === "string" ? emoji.slice(0, 32) : ""]),
      trackedWallets: data.trackedWallets.map(row => [row[0], row[1], row[2], row[8]])
    });
    const ticket = crypto.randomUUID();
    clearTimeout(expiry);
    lease = { ticket, preset, expires: performance.now() + 6000, wanted, members, groups };
    expiry = setTimeout(() => { lease = null; }, 6000);
    return { ticket, session, scope: Array.from(new Uint8Array(scope)), total: all.size,
      groupCount: groups.size, groups: [...groups.values()].filter(g => g.name), members };
  }

  async function execute(msg) {
    if (!visible()) fail("tab");
    if (msg.op === "read") return read(msg.addresses, msg.preset);
    const snapshot = lease;
    lease = null;
    clearTimeout(expiry);
    if (!snapshot || snapshot.ticket !== msg.ticket || snapshot.expires < performance.now() ||
        snapshot.preset !== msg.preset || !Object.hasOwn(groupNames, msg.preset) ||
        !groupNames[msg.preset].test(msg.group)) fail("changed");
    const { wanted, members, groups } = snapshot;
    const fresh = entries => {
      if (!Array.isArray(entries) || entries.some(e =>
        !wanted.has(e.address) || members.some(m => m.address === e.address))) fail("changed");
      return entries.map(e => ({
        trackedWalletAddress: e.address, name: e.name, emoji: e.emoji, groupNames: [msg.group],
        alertsOnFeed: true, alertsOnToast: true, alertsOnBubble: false,
        alertsOnTransfer: false, toastOnTransfer: false, sound: null, transferAudio: null
      }));
    };
    if (msg.op === "add") {
      if ([...groups.values()].some(g => g.name === msg.group) || !msg.entries.length) fail("changed");
      const wallets = fresh(msg.entries);
      await request("https://api.axiom.trade/import-tracked-wallets-v3", { wallets });
      return {};
    }
    const group = groups.get(msg.id);
    if (!group || group.name !== msg.group || group.id <= 0) fail("changed");
    // Check the same fresh rows again, including all alert preferences. Size
    // counts every member, including addresses outside the preset.
    const byAddress = new Map(members.map(row => [row.address, row]));
    if (!Array.isArray(msg.entries) || new Set(msg.entries.map(e => e.address)).size !== msg.entries.length ||
        !msg.entries.every(e => {
          const m = byAddress.get(e.address);
          return m && m.ids.length === 1 && m.ids[0] === group.id && m.created === e.created &&
            m.name === e.name && JSON.stringify(m.settings) === JSON.stringify(e.settings);
        })) fail("changed");
    if (msg.op === "group") {
      if (group.size !== msg.entries.length || performance.now() - (snapshot.expires - 6000) > 3000) fail("changed");
      await request("https://api.axiom.trade/remove-group-v3", { groupId: group.id });
      return {};
    }
    if (msg.op === "restore") {
      // Same selective import Axiom uses to apply a group emoji. Keep custom
      // sound, color and transfer preferences exactly as the tracker returned.
      const wallets = msg.entries.map(e => {
        const [, , , bubble, transfer, toastTransfer, sound, transferAudio, highlightColor] = e.settings;
        return { trackedWalletAddress: e.address, name: e.name, emoji: e.emoji, groupNames: [msg.group],
          alertsOnFeed: true, alertsOnToast: true, alertsOnBubble: !!bubble,
          alertsOnTransfer: !!transfer, toastOnTransfer: !!toastTransfer, sound, transferAudio, highlightColor };
      });
      wallets.push(...fresh(msg.additions));
      if (!wallets.length) fail("changed");
      await request("https://api.axiom.trade/import-tracked-wallets-v3", { wallets });
      return {};
    }
    if (msg.op !== "remove" || msg.entries.length !== 1) fail("changed");
    await request("https://api.axiom.trade/remove-tracked-wallet-v3", { trackedWalletAddress: msg.entries[0].address });
    return {};
  }

  api.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "apfx-preset-tab" || sender.id !== api.runtime.id || sender.tab ||
        (sender.url && sender.url !== api.runtime.getURL("background.js") && sender.url !== api.runtime.getURL("background.html"))) return;
    if (msg.version !== PulseSettings.version) { reply({ error: "version" }); return; }
    execute(msg).then(reply, err => reply({ error: err.message || "network", until: err.until }));
    return true;
  });
}
