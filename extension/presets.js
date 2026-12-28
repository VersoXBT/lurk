"use strict";

// The only write entry point is an extension menu confirming a recent preview.
// The ledger contains only imported preset addresses, never the user's directory.
(() => {
  const api = globalThis.browser ?? chrome;
  const keys = { kol: "solKolReceipts", dev: "solDevReceipts" };
  const cooldown = "solKolRetryAt";
  const previews = new Map();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fail = code => { throw new Error(code); };
  const codes = new Set(["network", "login", "rate", "rejected", "changed", "tab", "version", "format",
    "storage", "limit", "partial", "verify", "expired", "busy"]);
  const errorCode = err => codes.has(err?.message) ? err.message : "verify";
  let portraitSources, working, workingPreset, progress, stateRead;
  // Cache menu counts and verified preset members only, scoped to this tab.
  // Preview and confirmation always bypass this fast path.
  let lastView;
  api.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && (changes[keys.kol] || changes[keys.dev] || changes[cooldown])) lastView = null;
  });

  async function digest(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  }

  async function call(tab, op, args = {}) {
    let result;
    try {
      result = await api.tabs.sendMessage(tab, { type: "apfx-preset-tab", op, version: PulseSettings.version, preset: workingPreset, ...args }, { frameId: 0 });
    } catch { fail("tab"); }
    if (!result) fail("version");
    if (result.error === "rate") {
      const until = Number.isFinite(result.until) ? result.until : Date.now() + 90000;
      await api.storage.local.set({ [cooldown]: until });
      throw Object.assign(new Error("rate"), { until });
    }
    if (result.error) fail(result.error);
    return result;
  }

  function announce(state) {
    progress = state;
    api.runtime.sendMessage({ type: "apfx-preset-progress", tab: working, preset: workingPreset, state }).catch(() => {});
  }

  async function snapshotFor(tab, session, addresses) {
    const data = await call(tab, "read", { addresses });
    if (!data.session || (session && data.session !== session)) fail("changed");
    data.index = new Map(data.members.map(row => [row.address, row]));
    return data;
  }

  function match(snapshot, receipt) {
    const found = snapshot.groups.filter(group => group.name === receipt.group);
    if (found.length > 1 || (found.length && receipt.id != null && found[0].id !== receipt.id)) fail("changed");
    return found[0];
  }

  function fingerprint(snapshot, state) {
    if (state.reconnect) {
      return digest(["reconnect", snapshot.scope, state.receipt, state.keep,
        state.rows.map(address => snapshot.index.get(address))]);
    }
    return digest([snapshot.scope, state.rows, state.keep, state.whole, state.missing, state.updates, state.extra]);
  }

  function capacity(snapshot, state, restore) {
    const extra = restore ? (state.extra.length || state.missing.length) : state.active ? 0 : state.rows.length;
    if ((!state.active && snapshot.groupCount >= 30) || (extra && snapshot.total + extra > 15000)) fail("limit");
  }

  // Each catalog owns its own receipts. Only the read-only status check is shared.
  function manager(id, file, sourceId, groupName, size) {
    const key = keys[id];
    let catalog, displayOrder;
    const sideAddresses = new Map();
    const read = (tab, session) => snapshotFor(tab, session, [...catalog.keys()]);
    async function loadCatalog() {
      if (catalog) return catalog;
      const source = await (await fetch(api.runtime.getURL("presets/solana/" + file))).json();
      if (source.id !== sourceId || source.chain !== "sol" || source.group !== groupName ||
          !Array.isArray(source.entries) || source.entries.length !== size) fail("format");
      const entries = new Map(), sources = [];
      // Receipts store an append-only catalog length. New sides of older
      // deployers belong at the end of that catalog, but next to their
      // deployer in the menu. Keep those two orders independent.
      const children = new Map();
      for (const { address, name, chain, emoji, position, source: provider, parent: owner } of source.entries) {
        if (chain !== "sol" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) || entries.has(address) ||
            typeof name !== "string" || !name.trim() || name.length > 80 ||
            !emoji || typeof emoji !== "string" || emoji.length > 16) fail("format");
        if (id === "kol") {
          if (position !== entries.size + 1) fail("format");
          sources.push(provider);
        } else if (owner !== undefined) {
          const siblings = children.get(owner);
          if (!siblings || name !== entries.get(owner).name.replace(/-dev$/, "") + "-side[" + (siblings.length + 1) + "]") fail("format");
          siblings.push(address);
          sideAddresses.set(address, owner);
        } else {
          children.set(address, []);
        }
        // Local display metadata must never enter an Axiom write.
        entries.set(address, { address, name, emoji });
      }
      if (id === "dev" && sideAddresses.size !== PulseSettings.devCatalog.sides) fail("format");
      if (id === "kol") portraitSources = sources;
      else displayOrder = [...children].flatMap(([address, sides]) => [address, ...sides]);
      return catalog = entries;
    }

    async function save(records) {
      try {
        if (records.length) await api.storage.local.set({ [key]: records });
        else await api.storage.local.remove(key);
      } catch { fail("storage"); }
    }

    // Keep v1.13.0 receipts valid. Their timestamps, full preferences and group
    // membership remain part of the original digest. New restore intents also
    // record the exact expected result of enabling trade alerts and rank emoji.
    async function settle(records, receipt, snapshot) {
      const group = match(snapshot, receipt);
      if (!group || group.id <= 0 || !receipt.pending) fail("verify");
      const stamps = receipt.stamps ?? {};
      let added = 0, updated = 0;
      for (const address of receipt.pending) {
        const row = snapshot.index.get(address), entry = catalog.get(address);
        if (!row || !entry || row.name !== entry.name || row.ids.length !== 1 || row.ids[0] !== group.id ||
            (row.settings[0] !== entry.emoji && (id !== "kol" || row.settings[0] !== "⭐"))) continue;
        const age = Date.parse(row.created) - receipt.started;
        if (age < -120000 || age > 180000) continue;
        stamps[address] = await digest(row);
        added++;
      }
      for (const [address, stamp] of Object.entries(receipt.patches ?? {})) {
        const row = snapshot.index.get(address);
        if (row && await digest(row) === stamp) {
          stamps[address] = stamp;
          updated++;
        }
      }
      if (!Object.keys(stamps).length) fail("verify");
      receipt.id = group.id;
      receipt.stamps = stamps;
      if (receipt.nextSize != null) {
        receipt.catalogSize = receipt.nextSize;
        delete receipt.nextSize;
      }
      receipt.gaps = [...new Set([...(receipt.gaps ?? []), ...receipt.pending])]
        .filter(address => !stamps[address]);
      delete receipt.pending;
      delete receipt.patches;
      await save(records);
      return { added, updated };
    }

    // A fresh extension profile has no local receipts. Offer a separate,
    // local-only review for an identifiable prior batch, never for a mere
    // catalog overlap. A later manual re-add is outside the original batch.
    function previousImport(snapshot, group) {
      const matches = [];
      for (const entry of catalog.values()) {
        const row = snapshot.index.get(entry.address);
        if (!row || row.name !== entry.name || row.ids.length !== 1 || row.ids[0] !== group.id) continue;
        const [emoji, feed, toast, bubble, transfer, toastTransfer, sound, transferAudio, color] = row.settings;
        const legacy = id === "kol" && group.name.startsWith("Axiom KOLs ") && emoji === "⭐" && feed === 0;
        if (!legacy && (emoji !== entry.emoji || feed !== 1)) continue;
        if (toast !== 1 || bubble !== 0 || transfer !== 0 || toastTransfer !== 0 || sound || transferAudio || color) continue;
        if (Number.isFinite(Date.parse(row.created))) matches.push(row);
      }
      if (matches.length < 2) return;
      // Restores or catalogue updates may have added a later batch. Exclude
      // isolated timestamps, including single wallets recreated later.
      const batches = [];
      for (const row of matches.sort((a, b) => Date.parse(a.created) - Date.parse(b.created))) {
        const time = Date.parse(row.created);
        if (!batches.length || time - batches.at(-1).start > 120000) batches.push({ start: time, rows: [] });
        batches.at(-1).rows.push(row.address);
      }
      const eligible = new Set(batches.flatMap(batch => batch.rows.length > 1 ? batch.rows : []));
      const rows = [...catalog.keys()].filter(key => eligible.has(key));
      if (rows.length < 2 || rows.length > group.size) return;
      return { active: false, reconnect: true, receipt: { group: group.name, id: group.id },
        rows, keep: group.size - rows.length };
    }

    async function reconnect(records, snapshot, state) {
      const stamps = {};
      for (const address of state.rows) stamps[address] = await digest(snapshot.index.get(address));
      const receipt = { ...state.receipt, stamps, catalogSize: catalog.size };
      const next = [...records, receipt];
      const linked = await inspect(next, snapshot, receipt.group);
      await save(next);
      return { ...view(linked), done: "reconnected" };
    }

    async function inspect(records, snapshot, selected) {
      // A new import may coexist with an older folder from a prior install.
      // Share a read, but each confirmation targets just one named folder.
      const states = new Map();
      for (const receipt of records) {
        if (!match(snapshot, receipt)) continue;
        if (states.has(receipt.group)) fail("changed");
        states.set(receipt.group, await inspectReceipt(records, snapshot, receipt));
      }
      const candidates = snapshot.groups.filter(g => g.id > 0 && !states.has(g.name) &&
        PulseSettings.presetGroup(g.name) === id);
      for (const group of candidates) {
        if (candidates.filter(g => g.name === group.name).length !== 1) continue;
        const prior = previousImport(snapshot, group);
        if (prior) states.set(group.name, prior);
      }
      if (selected && !states.has(selected)) fail("changed");
      if (!states.size) {
        const rows = [...catalog.keys()].filter(address => !snapshot.index.has(address));
        return { active: false, all: !rows.length, rows, keep: catalog.size - rows.length };
      }
      const options = [...states.values()];
      const current = states.get(selected) || options[0];
      if (options.length === 1) return current;
      return { ...current,
        choices: options.map(s => ({ group: s.receipt.group, count: s.rows.length, active: s.active })),
        managed: options.filter(s => s.active).map(s => ({ group: s.receipt.group, rows: s.rows })) };
    }

    async function inspectReceipt(records, snapshot, receipt) {
      if (receipt.pending) await settle(records, receipt, snapshot);
      const rows = [], updates = [];
      let keep = 0;
      for (const [address, stamp] of Object.entries(receipt.stamps)) {
        const row = snapshot.index.get(address);
        if (!row) continue;
        if (!catalog.has(address) || row.ids.length !== 1 || row.ids[0] !== receipt.id ||
            await digest(row) !== stamp) { keep++; continue; }
        rows.push(address);
        if (row.settings[0] !== catalog.get(address).emoji || row.settings[1] !== 1 || row.settings[2] !== 1) {
          updates.push(address);
        }
      }
      // Never restore a skipped personal address, or recreate a manually
      // re-added entry. Only the recorded import candidates are eligible.
      const missing = [...new Set([...Object.keys(receipt.stamps), ...(receipt.gaps ?? [])])]
        .filter(address => catalog.has(address) && !snapshot.index.has(address));
      if (id === "dev") {
        // Restores can append an address in a different order in Axiom.
        const present = new Set(rows);
        rows.splice(0, rows.length, ...displayOrder.filter(key => present.has(key)));
      }
      const whole = match(snapshot, receipt).size === rows.length;
      // Devs is append-only. The initial v1.19 import covered the first 15
      // entries. A catalog update must not reclaim skips or restore deletions.
      const previous = receipt.catalogSize ?? 15;
      const extra = id === "dev" && Number.isSafeInteger(previous) && previous >= 15 ?
        [...catalog.keys()].slice(previous).filter(key => !snapshot.index.has(key) && !Object.hasOwn(receipt.stamps, key)) : [];
      return { active: true, receipt, rows, keep, missing, updates, extra, whole };
    }

    function view(state) {
      // Display-only links for wallets the import does not own. Intersect
      // this public catalog subset with the current list in the popup. Do
      // not include these links in a restore, removal or import receipt.
      const references = [];
      const groups = state.managed?.map(g => g.group) ?? (state.active ? [state.receipt.group] : []);
      let members = state.managed ? state.managed.flatMap(g => g.rows) : state.active ? state.rows : [];
      if (groups.length) {
        const owned = new Set(members);
        if (state.managed) members = [...(displayOrder ?? catalog.keys())].filter(key => owned.has(key));
        let index = 0;
        for (const address of displayOrder ?? catalog.keys()) {
          const { name } = catalog.get(address);
          if (!owned.has(address)) references.push([index, address, name, sideAddresses.has(address)]);
          index++;
        }
      }
      return { active: state.active, reconnect: !!state.reconnect, all: !!state.all,
        count: state.rows.length, group: state.receipt?.group, keep: state.keep,
        members, groups, references, choices: state.choices,
        sides: id === "dev" ? members.filter(address => sideAddresses.has(address)) : [],
        extra: state.extra?.length || 0, missing: state.missing?.length || 0, updates: state.updates?.length || 0, whole: state.whole };
    }

    async function preview(tab, snapshot, state, restore) {
      if (restore && (!state.active || !(state.extra.length || state.missing.length || state.updates.length))) fail("changed");
      if (!state.active && !state.rows.length) return { active: false, all: true, keep: state.keep };
      if (!state.reconnect) capacity(snapshot, state, restore);
      const group = state.receipt?.group ?? groupName + " #" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
      const token = crypto.randomUUID();
      while (previews.size >= 8) previews.delete(previews.keys().next().value);
      previews.set(token, { preset: id, tab, group, restore, active: state.active, reconnect: state.reconnect, session: snapshot.session,
        until: Date.now() + 60000, fingerprint: await fingerprint(snapshot, state) });
      return { ...view(state), group, token, restore };
    }

    async function install(tab, records, snapshot, state, plan) {
      const { group, restore } = plan;
      const extending = restore && state.extra.length > 0;
      const pending = extending ? state.extra : restore ? state.missing : state.rows;
      const additions = pending.map(address => catalog.get(address));
      const patches = {}, changes = [];
      for (const address of restore && !extending ? state.updates : []) {
        const row = snapshot.index.get(address), emoji = catalog.get(address).emoji;
        changes.push({ ...row, emoji });
        patches[address] = await digest({ ...row, settings: [emoji, 1, 1, ...row.settings.slice(3)] });
      }
      if (!changes.length && !additions.length) fail("changed");
      const receipt = state.receipt || { group };
      if (!restore) {
        if (snapshot.groups.some(g => g.name === group)) fail("changed");
        records.push(receipt);
      }
      // Persist intent before writing. A timeout never causes a blind replay.
      if (id === "dev" && (!restore || extending)) receipt.nextSize = catalog.size;
      Object.assign(receipt, { started: Date.now(), pending, patches });
      await save(records);
      announce({ busy: true, active: restore, installing: true, total: additions.length + changes.length });
      let error;
      try {
        await call(tab, restore ? "restore" : "add", { ticket: snapshot.ticket, group, id: receipt.id,
          entries: restore ? changes : additions, additions: restore ? additions : [] });
      } catch (e) {
        if (e.message === "rate") throw e;
        error = e;
      }
      for (const delay of [180, 650, 1400]) {
        await wait(delay);
        const next = await read(tab, snapshot.session);
        if (!match(next, receipt)) continue;
        if (delay < 1400 && (pending.some(address => !next.index.has(address)) ||
            changes.some(row => next.index.get(row.address)?.settings[1] !== 1 ||
              next.index.get(row.address)?.settings[0] !== row.emoji))) continue;
        const { added, updated } = await settle(records, receipt, next);
        const after = await inspect(records, next, group);
        const complete = added === pending.length && updated === changes.length && (extending || !after.updates.length);
        return { ...view(after), done: restore ? "restored" : "added", added, updated,
          error: complete ? null : error?.message || "partial" };
      }
      if (!restore && error && ["rejected", "login", "changed"].includes(error.message)) {
        await save(records.filter(r => r !== receipt));
      }
      throw error || new Error("verify");
    }

    async function verifyRemoval(tab, snapshot, addresses, group) {
      for (const delay of [350, 800, 1800]) {
        await wait(delay);
        const next = await read(tab, snapshot.session);
        if (group && match(next, group)) continue;
        if (addresses.every(address => !next.index.has(address))) return next;
      }
      fail("verify");
    }

    async function deactivate(tab, records, snapshot, state) {
      const { receipt, rows, keep, whole } = state;
      const { id, group } = receipt;
      let current = snapshot, removed = 0;
      const progressInfo = count => ({ busy: true, active: true, group, count, total: rows.length });
      announce(progressInfo(0));
      if (whole) {
        // Confirmation matched the preview and every current member is an
        // exclusive, unchanged addition. The tab independently checks coverage.
        const entries = rows.map(address => snapshot.index.get(address));
        await call(tab, "group", { id, group, ticket: snapshot.ticket, entries });
        current = await verifyRemoval(tab, snapshot, rows, receipt);
        removed = rows.length;
      } else {
        // No group-wide write for a mixed group. Space individual removals and
        // verify each one before allowing the next. Do not retry failed writes.
        for (const address of rows) {
          const row = current.index.get(address);
          if (!match(current, receipt) || !row || await digest(row) !== receipt.stamps[address]) fail("changed");
          await call(tab, "remove", { id, group, ticket: current.ticket, entries: [row] });
          if (removed + 1 < rows.length) await wait(2650);
          current = await verifyRemoval(tab, current, [address]);
          // Only a mixed group actually removes one address at a time.
          const wallet = { ...catalog.get(address), emoji: row.settings[0] || catalog.get(address).emoji };
          api.runtime.sendMessage({ type: "apfx-preset-removal", tab: working, preset: workingPreset, wallet }).catch(() => {});
          announce(progressInfo(++removed));
        }
      }
      if (rows.some(address => current.index.has(address))) fail("verify");
      const remaining = records.filter(r => r !== receipt);
      await save(remaining);
      const result = { active: false, count: removed, keep, whole, done: "removed", members: [] };
      if (state.choices) result.next = view(await inspect(remaining, current));
      return result;
    }

    async function run({ tab, action, token, selected }, records) {
      const plan = action === "confirm" && previews.get(token);
      if (action === "confirm") {
        previews.delete(token);
        if (!plan || plan.preset !== id || plan.tab !== tab || Date.now() > plan.until) fail("expired");
      }
      await loadCatalog();
      const snapshot = await read(tab, plan?.session);
      const target = plan ? (plan.active || plan.reconnect ? plan.group : null) : selected;
      const state = await inspect(records, snapshot, target);
      if (action === "select") return view(state);
      if (action !== "confirm") return preview(tab, snapshot, state, action === "restore");
      if (state.active !== plan.active || state.reconnect !== plan.reconnect ||
          ((plan.active || plan.reconnect) && plan.group !== state.receipt.group) ||
          plan.fingerprint !== await fingerprint(snapshot, state)) fail("changed");
      previews.clear();
      if (state.reconnect) return reconnect(records, snapshot, state);
      capacity(snapshot, state, plan.restore);
      return state.active && !plan.restore ? deactivate(tab, records, snapshot, state)
        : install(tab, records, snapshot, state, plan);
    }

    const links = async () => { await loadCatalog(); return [...sideAddresses]; };
    return { loadCatalog, links, run, state: async (records, snapshot) => view(await inspect(records, snapshot)) };
  }

  const managers = {
    kol: manager("kol", "axiom-kols.json", "axiom-kols-sol", "Lurk KOLs · SOL", 369),
    dev: manager("dev", "devs.json", "devs-sol", "Lurk Deployers",
      PulseSettings.devCatalog.mains + PulseSettings.devCatalog.sides)
  };

  async function run(msg) {
    const { tab, action, scope, preset } = msg;
    const saved = await api.storage.local.get([...Object.values(keys), cooldown]);
    if (saved[cooldown] > Date.now()) return { error: "rate", until: saved[cooldown] };
    const records = id => {
      const rows = saved[keys[id]] ?? [];
      if (!Array.isArray(rows)) fail("storage");
      return rows;
    };
    if (action !== "state") {
      lastView = null;
      return managers[preset].run(msg, records(preset));
    }
    const discover = Object.keys(managers).filter(id => msg.discover?.includes(id)).join(",");
    if (scope && lastView?.scope === scope && lastView.tab === tab && lastView.discover === discover &&
        lastView.until > Date.now()) return lastView.result;
    const result = { kol: { active: false }, dev: { active: false } };
    const active = Object.keys(managers).filter(id => records(id).length || discover.includes(id));
    if (!active.length) return result;
    const catalogs = await Promise.all(active.map(id => managers[id].loadCatalog()));
    const addresses = [...new Set(catalogs.flatMap(items => [...items.keys()]))];
    const snapshot = await snapshotFor(tab, null, addresses);
    for (const id of active) {
      try { result[id] = await managers[id].state(records(id), snapshot); }
      catch (err) { result[id] = { error: errorCode(err) }; }
    }
    if (scope && !active.some(id => result[id].error)) lastView = { scope, tab, discover, until: Date.now() + 20_000, result };
    return result;
  }

  api.runtime.onMessage.addListener((msg, sender, reply) => {
    // Read-only public data in the exact order of the packaged portrait sheet.
    // This path must never inspect the active account or start a tracker read.
    if (msg?.type === "apfx-side-index" && sender.id === api.runtime.id) {
      managers.dev.links().then(reply, () => reply([]));
      return true;
    }
    if (msg?.type === "apfx-portrait-index" && sender.id === api.runtime.id) {
      managers.kol.loadCatalog().then(items => reply(Array.from(items.values(),
        (entry, i) => ({ ...entry, source: portraitSources[i] }))), () => reply([]));
      return true;
    }
    if (msg?.type !== "apfx-preset" || sender.id !== api.runtime.id ||
        sender.url?.split("?")[0] !== api.runtime.getURL("popup.html") ||
        !Number.isInteger(msg.tab) || msg.tab < 0 || !["state", "select", "preview", "restore", "confirm"].includes(msg.action)) return;
    if (msg.action !== "state" && !Object.hasOwn(managers, msg.preset)) return;
    if (working !== undefined) {
      // The popup and side panel may request status at the same time.
      if (msg.action === "state" && working === msg.tab && stateRead && stateRead.scope === msg.scope &&
          stateRead.discover === msg.discover) {
        stateRead.promise.then(reply);
        return true;
      }
      reply(msg.action === "state" && working === msg.tab && progress ?
        { ...progress, preset: workingPreset } : { error: "busy" });
      return;
    }
    working = msg.tab;
    workingPreset = msg.action === "state" ? "all" : msg.preset;
    const promise = run(msg).catch(err => ({ error: errorCode(err), until: err.until }));
    if (msg.action === "state") stateRead = { scope: msg.scope, discover: msg.discover, promise };
    promise.then(result => {
      if (msg.action === "confirm") announce(result);
      working = workingPreset = progress = stateRead = undefined;
      reply(result);
    });
    return true;
  });
})();
