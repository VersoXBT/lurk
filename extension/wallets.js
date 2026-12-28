"use strict";

const presetNames = { dev: "Lurk Deployers", kol: "Lurk KOLs" };
function presetLabel(group, code = false) {
  const id = PulseSettings.presetGroup(group);
  if (!id) return group;
  return presetNames[id] + (code ? " · #" + group.slice(-6) : "");
}

function PulsePresetMenu(t, onChange, stopMotion, refresh, activeTabs) {
  const api = globalThis.browser ?? chrome;
  const el = id => document.getElementById(id);
  const errors = {
    changed: "kolChanged", expired: "kolChanged", tab: "kolTab", version: "kolTab",
    format: "kolFormat", partial: "kolPartial", limit: "kolLimit", rejected: "kolRejected",
    rate: "kolRate", busy: "kolBusy", login: "login", storage: "saveError"
  };
  const ids = ["kol", "dev"];
  const states = { kol: {}, dev: {} };
  let discover = "";
  let tab, sequence = 0, timer, scope, online = false, recent, members;
  const keys = rows => new Set((rows || []).map(address => PulseSettings.walletKey("sol", address)));

  function draw(id, locked) {
    const node = part => el(id + "-" + part);
    const button = node("action"), restore = node("restore"), bar = node("progress"), feedback = node("feedback");
    const current = states[id];
    const { active, reconnect, token, count, keep, group, pending, busy, error, done, all, missing, updates, extra, installing } = current;
    const seconds = Math.max(0, Math.ceil(((current.until || 0) - Date.now()) / 1000));
    node("card").toggleAttribute("data-active", !!active);
    node("card").toggleAttribute("data-restore", !!current.restore || !!reconnect);
    node("meta").textContent = busy ? (installing ? t("kolAdding") : t("kolRemoving", count + " / " + current.total))
      : error && !done ? t("kolPaused") : reconnect ? t("presetFound", count)
      : active ? t("kolManaged", count) : id === "dev" ? t("devPresetCount") : t("kolCount", 369);
    node("label").title = group ? presetLabel(group, true) : "";
    const chooser = node("groups");
    chooser.hidden = !current.choices || !!token || !!busy;
    chooser.disabled = locked;
    if (!chooser.hidden) {
      chooser.replaceChildren(...current.choices.map(item => new Option(
        presetLabel(item.group, true) + " · " + t(item.active ? "kolManaged" : "presetFound", item.count), item.group)));
      chooser.value = group;
    }
    button.textContent = t(current.checking || error && !done ? "kolCheck" : reconnect ? "presetReconnect"
      : active ? "kolDeactivate" : all ? "kolCheck" : "kolActivate");
    button.disabled = locked;
    restore.disabled = locked;
    node("confirm").disabled = locked;
    button.hidden = !!token;
    restore.hidden = !!token || !!busy || !!pending || !active || !(extra || missing || updates);
    restore.textContent = extra ? t("devExtend", extra) : t(missing ? "kolRestore" : "kolUpdate");
    node("review").hidden = !token;
    if (token) {
      // Use the exact Axiom target on the confirmation step.
      node("summary").textContent = reconnect ? group : active ?
        group + (keep ? " · " + t("kolKeep", keep) : "") : t("kolGroup", group);
      if (reconnect) {
        node("note").textContent = t("presetReconnectNote", count);
        node("confirm").textContent = t("presetReconnect");
      } else if (current.restore && extra) {
        node("note").textContent = t("devExtendNote");
        node("confirm").textContent = t("kolConfirmAdd", extra);
      } else if (current.restore) {
        node("note").textContent = [missing && t("kolBack", missing), updates && t(id === "dev" ? "devPatch" : "kolPatch", updates)].filter(Boolean).join(" · ");
        node("confirm").textContent = t(missing ? "kolRestore" : "kolUpdate");
      } else {
        node("note").textContent = active ? t(current.whole ? "kolWhole" : "kolRemoveNote") : t("kolSkipped", keep);
        node("confirm").textContent = active && count === 0 ? t("kolDeactivate")
          : t(active ? "kolConfirmRemove" : "kolConfirmAdd", count);
      }
    }
    bar.hidden = !busy;
    if (busy && !installing) { bar.max = Math.max(1, current.total); bar.value = count; }
    else bar.removeAttribute("value");
    const lines = [];
    if (done === "added") lines.push(t("kolAdded", current.added));
    if (done === "restored") {
      if (current.added) lines.push(t("kolAdded", current.added));
      if (current.updated) lines.push(t("kolUpdated", current.updated));
    }
    if (done === "reconnected") lines.push(t("presetConnected"));
    if ((done === "added" || done === "restored") && !error) lines.push(t("kolRefresh"));
    if (done === "removed") lines.push(t("kolRemoved", current.removedCount ?? count));
    if (done === "removed" && (current.removedKeep ?? keep)) lines.push(t("kolKeep", current.removedKeep ?? keep));
    if (error) lines.push(t(errors[error] || "kolVerify", seconds));
    else if (reconnect && !token) lines.push(t("presetReconnectHelp"));
    else if (all) lines.push(t("kolAlready", keep));
    else if (pending) lines.push(t("loading"));
    feedback.textContent = lines.join(" · ");
    feedback.hidden = !lines.length;
    feedback.toggleAttribute("data-error", !!error);
  }

  function render() {
    clearTimeout(timer);
    const until = Math.max(...ids.map(id => states[id].until || 0));
    const locked = !online || until > Date.now() || ids.some(id => {
      const s = states[id];
      return s.busy || s.pending || s.checking;
    });
    for (const id of ids) draw(id, locked);
    if (states.kol.error && states.kol.error === states.dev.error && !states.dev.done && !states.kol.done) {
      el("dev-feedback").hidden = true;
    }
    if (online && until > Date.now()) timer = setTimeout(() => {
      if (until > Date.now()) render();
      else if (!el("wallets-panel").hidden) void request("state");
    }, 1000);
  }

  function assign(id, result) {
    if (result.next) result = { ...result.next, done: result.done, removedCount: result.count, removedKeep: result.keep };
    states[id] = result;
    if (Array.isArray(result.members) || result.error === "login" ||
        result.active === false && !result.pending && !result.checking && !result.busy) {
      const owned = keys(result.members);
      const sides = keys(result.sides);
      const order = Array.from(owned, key => ({ key, side: sides.has(key) }));
      for (const [index, address, label, side] of result.references || []) {
        order.splice(index, 0, { key: PulseSettings.walletKey("sol", address), label, side });
      }
      members = { ...members, [id]: { owned, order, groups: result.groups || [] } };
    } else if (result.error || result.busy) {
      members ??= {};
    }
  }

  function show(id, result, cached = false) {
    if (id) {
      assign(id, result);
    } else {
      for (const k of ids) {
        // A newly opened menu can join a preset operation already in progress.
        assign(k, result[k] || (result.busy && result.preset !== k ? { checking: true } : result));
      }
    }
    if (!cached && online && ids.every(k => {
      const s = states[k];
      return !s.error && !s.busy && !s.checking && !s.pending && !s.token;
    })) recent = { scope, until: Date.now() + 20_000, result: { ...states } };
    render();
  }

  async function request(action, id, selected) {
    if (!online) return;
    recent = null;
    const seq = ++sequence, previous = tab;
    const token = states[id]?.token;
    if (!selected && (states[id]?.active || states[id]?.reconnect)) selected = states[id].group;
    stopMotion();
    for (const k of ids) {
      const last = states[k];
      if (action === "state") states[k] = { checking: true };
      else if (k === id) states[k] = { active: last.active, count: last.count, pending: true };
      else if (last.done || last.all || last.token) states[k] = { ...last, done: null, all: false, token: null, restore: false };
    }
    render();
    try {
      const [activeTab] = await activeTabs();
      if (seq !== sequence) return;
      tab = activeTab.id;
      if (action === "confirm" && tab !== previous) return show(id, { error: "changed" });
      const result = await api.runtime.sendMessage({ type: "apfx-preset", preset: id, tab, action, token, scope, discover, selected });
      if (seq !== sequence) return;
      show(id, result || { error: "tab" });
      if (action === "state" || result?.active || result?.token || result?.all || result?.done) refresh();
    } catch {
      if (seq !== sequence) return;
      show(id, { error: "tab" });
      if (action === "state") refresh();
    }
  }

  for (const id of ids) {
    const button = el(id + "-action");
    el(id + "-groups").addEventListener("change", event => { void request("select", id, event.target.value); });
    button.addEventListener("click", () => { void request("preview", id); });
    el(id + "-restore").addEventListener("click", () => { void request("restore", id); });
    el(id + "-cancel").addEventListener("click", () => {
      const s = states[id];
      show(id, { ...s, token: null, restore: false, group: s.active || s.reconnect ? s.group : null });
      button.focus();
    });
    el(id + "-confirm").addEventListener("click", () => {
      if (states[id].token) void request("confirm", id);
    });
  }
  api.runtime.onMessage.addListener((msg, sender) => {
    if (!online || sender.id !== api.runtime.id || sender.tab || msg?.tab !== tab ||
        el("wallets-panel").hidden || !ids.includes(msg.preset)) return;
    if (msg.type === "apfx-preset-removal") { onChange(msg.wallet); return; }
    if (msg.type !== "apfx-preset-progress") return;
    sequence++;
    // If opened mid-import we have no snapshot for the other folder. Recheck
    // after the operation finishes, without reusing any outstanding preview.
    const other = ids.find(k => k !== msg.preset);
    const peer = states[other];
    if (peer.token) states[other] = { ...peer, token: null, restore: false };
    if (!msg.state.busy && (peer.checking || peer.pending || peer.error === "busy")) {
      void request("state");
      return;
    }
    show(msg.preset, msg.state);
    const { done, whole, count, added, updated } = msg.state;
    if (done === "removed" ? whole && count : added || updated) onChange();
    else if (done) refresh();
  });
  function leave() {
    sequence++;
    online = false;
    clearTimeout(timer);
    stopMotion();
    for (const id of ids) if (states[id].token) states[id] = {};
    render();
  }
  function enter(context) {
    const next = context?.scope;
    const allowed = !!context?.presetPage;
    // Pulse already knows the folder names. Send only catalog hints to the
    // worker. A late tracker snapshot may arrive after the menu has opened.
    const hint = !allowed ? "" : !context.pulse ? ids.join(",")
      : context.walletGroups ? ids.filter(id => context.walletGroups.some(g =>
        g.chain === "sol" && g.id > 0 && PulseSettings.presetGroup(g.name) === id)).join(",")
      : scope === next ? discover : "";
    if (scope === next && online === allowed) {
      if (hint === discover || ids.some(id => states[id].pending || states[id].busy || states[id].token || states[id].checking)) return;
      discover = hint;
      if (ids.some(id => hint.includes(id) && !states[id].active && !states[id].reconnect)) void request("state");
      return;
    }
    if (allowed && discover !== hint) recent = null;
    discover = hint;
    leave();
    if (scope !== next) members = undefined;
    scope = next;
    if (!allowed) {
      show(null, context?.cached && recent?.scope === next ? recent.result : { error: "tab" });
      return;
    }
    online = true;
    if (recent?.scope === scope && recent.until > Date.now()) show(null, recent.result, true);
    else void request("state");
  }
  return { enter, leave, render, get members() { return members; } };
}

function PulseWallets(t, refresh, activeTabs) {
  const api = globalThis.browser ?? chrome;
  const el = id => document.getElementById(id);
  const list = el("wallet-list");
  const rail = el("wallet-changes");
  const viewport = el("wallet-viewport");
  let fade;
  const preset = PulsePresetMenu(t, changeMotion, stopMotion, refresh, activeTabs);

  function stopMotion() {
    fade?.cancel();
    fade = null;
    rail.replaceChildren();
  }

  function changeMotion(wallet) {
    stopMotion();
    refresh();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!wallet) {
      fade = viewport.animate([{ opacity: 0.38 }, { opacity: 1 }], {
        id: "wallet-fade", duration: 260, easing: "ease-out"
      });
      return;
    }
    const row = document.createElement("div");
    row.className = "wallet-change";
    for (const [tag, text] of [
      ["span", wallet.emoji || "⭐"], ["b", wallet.name],
      ["code", wallet.address.slice(0, 5) + "…" + wallet.address.slice(-4)],
      ["strong", "−"]
    ]) {
      const node = document.createElement(tag);
      node.textContent = text;
      row.append(node);
    }
    row.addEventListener("animationend", event => {
      if (event.animationName === "wallet-change") row.remove();
    });
    rail.append(row);
  }
  const search = el("wallet-search");
  const all = el("wallet-all");
  const empty = el("wallet-empty");
  const personal = el("personal-wallets");
  const personalTitle = el("wallet-personal-title");
  const entries = new Map(); // one mute preference per chain/address, regardless of folder count
  const folders = new Map();
  const copies = new WeakMap();
  let groupList = [], membership;
  let expanded = {};
  let muted = new Set();
  let revision = "";
  let status = "";
  let unavailable = false;
  let expiry, pausedTop;
  let listScope;
  let serial = 0;

  function reflect() {
    let count = 0;
    for (const key of entries.keys()) if (!muted.has(key)) count++;
    for (const folder of folders.values()) {
      for (const [key, item] of folder.cache) item.checkbox.checked = !muted.has(key);
    }
    el("wallet-total").textContent = list.hidden || unavailable && !entries.size ? "—" : count + " / " + entries.size;
    all.disabled = list.hidden || count === entries.size;
  }

  function register(id, root, name) {
    const toggle = root.querySelector("button"), rows = root.querySelector('[role="group"]');
    const folder = {
      id, root, toggle, rows, name, items: [], cache: new Map(),
      count: root.querySelector(".folder-count"), shared: root.querySelector(".folder-shared")
    };
    folders.set(id, folder);
    toggle.addEventListener("click", () => {
      if (search.value.trim()) folder.collapsed = !folder.collapsed;
      else expanded[id] = rows.hidden;
      const top = root.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      renderRows(folder);
      list.scrollTop = Math.max(0, top);
    });
    return folder;
  }

  for (const id of ["dev", "kol"]) register(id, el(id + "-folder"), presetNames[id]);

  function personalFolder(id, group) {
    let f = folders.get(id);
    if (!f) {
      const root = el("wallet-personal-folder").content.firstElementChild.cloneNode(true);
      root.id = id;
      f = register(id, root, "");
      f.rows.id = id + "-wallets";
      f.toggle.id = id + "-toggle";
      f.toggle.setAttribute("aria-controls", f.rows.id);
      f.label = root.querySelector(".folder-label");
      f.emoji = root.querySelector(".folder-emoji");
      f.icon = root.querySelector(".folder-icon");
      f.network = root.querySelector(".folder-network");
    }
    const name = group?.chain === "sol" ? presetLabel(group.name) : group?.name || t("walletUngrouped");
    f.label.textContent = f.name = name;
    f.toggle.title = group?.chain === "sol" ? presetLabel(group.name, true) : name;
    f.rows.setAttribute("aria-label", name);
    f.emoji.textContent = group?.emoji || "";
    f.emoji.hidden = !group?.emoji;
    f.icon.toggleAttribute("hidden", !!group?.emoji);
    f.network.textContent = group?.chain.toUpperCase() || "";
    return f;
  }

  function span(className, text) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  }

  function makeRow(folder, model) {
    const { wallet, side, from, label } = model;
    const { chain, address, emoji, key } = wallet;
    const name = label || wallet.name;
    const row = document.createElement("div");
    row.className = "wallet-entry";
    row.title = address;
    if (side) row.dataset.sideWallet = "";
    if (from) row.dataset.linked = from;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = key;
    checkbox.checked = !muted.has(key);
    checkbox.id = "wallet-" + (++serial);
    const profile = document.createElement("label");
    profile.className = "wallet-profile";
    profile.htmlFor = checkbox.id;
    const avatar = span("wallet-avatar", emoji || "👤");
    const identity = span("wallet-identity", "");
    const line = span("wallet-nick", "");
    const nickname = span("wallet-name", name);
    nickname.dir = "auto";
    line.append(nickname);
    const details = span("wallet-details", "");
    details.append(span("wallet-address", address.slice(0, 6) + "…" + address.slice(-5)));
    if (from) {
      const origin = span("wallet-origin", from === "personal" ? t("walletInPersonal") : t("walletInOther", presetNames[from]));
      origin.title = origin.textContent + " · " + wallet.name;
      details.append(origin);
    }
    if (folder.id === "dev") line.append(span(side ? "wallet-side" : "wallet-dev", side ? "SIDE" : "DEPLOYER"));
    if (folder.id === "kol") {
      const tag = span("wallet-kol", "KOL");
      line.append(tag);
      if (!from) {
        PulsePortraits.apply(avatar, address);
        const mark = source => {
          if (source && !tag.nextElementSibling) {
            const badge = globalThis.PulseKolIcons?.create(source);
            if (badge) tag.after(badge);
          }
        };
        mark(PulsePortraits.sourceFor(address, mark));
      }
    }
    identity.append(line, details);
    profile.append(avatar, identity);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "wallet-copy";
    copy.value = key;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const icon = document.createElementNS(svg.namespaceURI, "use");
    svg.setAttribute("aria-hidden", "true");
    svg.append(icon);
    copy.append(svg);
    const network = span("wallet-chain", chain === "sol" ? "SOL" : "BASE");
    network.dataset.chain = chain;
    row.append(profile, copy, network, checkbox);
    const view = { row, checkbox, copy, icon, address, name, wallet, side, from };
    copies.set(copy, view);
    copyState(view, false);
    return view;
  }

  // Build rows only for an open folder or search matches. A closed preset
  // should cost neither hundreds of SVGs nor decoding the portrait sheet.
  function renderRows(f) {
    const open = !f.root.hidden && (search.value.trim() ? !f.collapsed : expanded[f.id] ?? f.defaultOpen);
    f.toggle.setAttribute("aria-expanded", String(!!open));
    f.rows.hidden = !open;
    if (!open) return;
    const fragment = document.createDocumentFragment();
    let cursor = f.rows.firstElementChild;
    for (const model of f.matches) {
      const key = model.wallet.key;
      let view = f.cache.get(key);
      if (!view) {
        view = makeRow(f, model);
        f.cache.set(key, view);
      }
      if (view.row === cursor) {
        cursor = cursor.nextElementSibling;
      } else if (!cursor) {
        fragment.append(view.row);
      } else {
        f.rows.insertBefore(view.row, cursor);
      }
    }
    while (cursor) {
      const next = cursor.nextElementSibling;
      cursor.remove();
      cursor = next;
    }
    f.rows.append(fragment);
  }

  function filter() {
    if (list.hidden) return;
    const query = search.value.trim().toLowerCase();
    const people = new Set();
    let any = false;
    for (const f of folders.values()) {
      const matches = !query || f.name.toLowerCase().includes(query) ? f.items : f.items.filter(item =>
        item.wallet.keywords.includes(query) || item.wallet.aliases?.includes(query));
      f.matches = matches;
      let shared = 0;
      for (const item of matches) {
        if (!f.shared) people.add(item.wallet.key);
        else if (item.from) shared++;
      }
      f.root.hidden = !matches.length;
      if (matches.length) any = true;
      f.count.textContent = matches.length - shared;
      if (f.shared) {
        const linkedOnly = shared > 0 && matches.length === shared;
        f.count.hidden = linkedOnly;
        f.shared.hidden = !shared;
        f.shared.textContent = shared ? t("walletShared", linkedOnly ? shared : "+" + shared) : "";
        f.shared.title = t("walletLinked");
      }
      renderRows(f);
    }
    personal.hidden = personalTitle.hidden = !people.size;
    el("wallet-personal-count").textContent = people.size;
    empty.hidden = any;
    if (!any) empty.textContent = entries.size ? t("walletMissing") : status;
  }

  function organize() {
    membership = preset.members;
    if (!membership && entries.size) {
      empty.textContent = t("loading");
      empty.hidden = false;
      return;
    }
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const folderId = focused?.closest(".wallet-folder")?.id;
    for (const f of folders.values()) f.items = [];
    const groups = new Map();
    const personalGroups = new Map();
    const groupKey = (chain, id) => "axiom-" + chain + "-" + id;
    for (const group of groupList) groups.set(groupKey(group.chain, group.id), group);
    const owners = new Map();
    const assigned = new Set(["dev", "kol"].flatMap(id => membership?.[id]?.groups || []));

    for (const [key, wallet] of entries) {
      wallet.aliases = "";
      const ids = wallet.ids.map(id => groupKey(wallet.chain, id)).filter(id => groups.has(id));
      const owner = ["dev", "kol"].find(id => {
        const preset = membership?.[id];
        return preset?.owned.has(key) && (!ids.length || ids.length === 1 && preset.groups.includes(groups.get(ids[0]).name));
      });
      if (owner) {
        owners.set(key, owner);
        continue;
      }
      // A wallet may be in several Axiom groups. Edited/import-excluded rows
      // remain personal, even when an old generated group ID is still present.
      const own = ids.filter(id => wallet.chain !== "sol" || !assigned.has(groups.get(id).name));
      if (!own.length) own.push("ungrouped");
      for (const id of own) {
        if (!personalGroups.has(id)) personalGroups.set(id, []);
        personalGroups.get(id).push({ wallet });
      }
    }
    for (const id of ["dev", "kol"]) {
      const f = folders.get(id);
      for (const { key, side, label } of membership?.[id]?.order || []) {
        const wallet = entries.get(key);
        if (!wallet) continue;
        if (label) wallet.aliases += " " + label.toLowerCase();
        const from = owners.get(key) || "personal";
        f.items.push({ wallet, side, label, from: from === id ? null : from });
      }
      f.defaultOpen = !personalGroups.size;
    }
    let cursor = personal.firstElementChild;
    for (const id of [...groups.keys(), "ungrouped"]) {
      const items = personalGroups.get(id);
      if (!items) continue;
      const f = personalFolder(id, groups.get(id));
      f.items = items;
      f.defaultOpen = personalGroups.size === 1;
      if (cursor !== f.root) personal.insertBefore(f.root, cursor);
      cursor = f.root.nextElementSibling;
    }
    for (const [id, f] of folders) {
      if (!f.shared && !personalGroups.has(id)) {
        f.root.remove();
        folders.delete(id);
        continue;
      }
      if (!f.cache.size) continue;
      const index = new Map(f.items.map(item => [item.wallet.key, item]));
      for (const [key, view] of f.cache) {
        const item = index.get(key);
        if (item?.wallet === view.wallet && item.from === view.from && item.side === view.side &&
            (item.label || item.wallet.name) === view.name) continue;
        view.row.remove();
        f.cache.delete(key);
      }
    }
    filter();
    // A rename replaces a row. Restore the same control in this exact folder
    // even if another folder displays a copy of the same address.
    if (focused && focused !== document.activeElement) {
      const view = folders.get(folderId)?.cache.get(focused.value);
      const control = focused.isConnected ? focused : copies.has(focused) ? view?.copy : view?.checkbox;
      control?.focus({ preventScroll: true });
    }
  }

  function add(wallet) {
    const { chain, address, name, emoji, ids = [] } = wallet;
    const key = PulseSettings.walletKey(chain, address);
    const previous = entries.get(key);
    if (previous && previous.name === name && previous.emoji === emoji) {
      previous.ids = ids;
      return;
    }
    entries.set(key, { key, chain, address, name, emoji, ids,
      keywords: [name, address, emoji, chain].join(" ").toLowerCase() });
  }

  function expire() {
    clearTimeout(expiry);
    expiry = pausedTop = listScope = undefined;
    revision = search.value = "";
    entries.clear();
    groupList = [];
    membership = undefined;
    expanded = {};
    for (const [id, f] of folders) {
      f.collapsed = false;
      f.cache.clear();
      f.items = f.matches = [];
      f.rows.replaceChildren();
      if (!f.shared) folders.delete(id);
    }
    personal.replaceChildren();
    reflect();
    filter();
  }

  function leave() {
    preset.leave();
    expiry ??= setTimeout(expire, 45_000);
    el("wallet-error").hidden = true;
  }

  function update(info, message, context, enabled) {
    preset.enter(context);
    status = message;
    unavailable = info?.chains?.some(c => c.error && c.count == null);
    if (!info && enabled && (!context || context.scope !== listScope)) {
      // Never expose the previous tab's list on unrelated pages.
      if (!list.hidden) {
        pausedTop = list.scrollTop;
        list.hidden = true;
        search.disabled = true;
        search.style.visibility = "hidden";
        reflect();
        expiry ??= setTimeout(expire, 45_000);
      }
      empty.hidden = false;
      empty.textContent = status;
      return;
    }
    clearTimeout(expiry);
    expiry = undefined;
    if (list.hidden) {
      list.hidden = false;
      search.disabled = false;
      search.style.visibility = "";
      reflect();
      filter();
      list.scrollTop = pausedTop || 0;
      pausedTop = undefined;
    }
    if (!enabled || !info || listScope && listScope !== context?.scope) expire();
    listScope = context?.scope;
    if (search.value && info?.chains?.some(c => c.error === "auth" || c.error === "denied")) {
      search.value = "";
      filter();
    }
    if (info?.walletVersion && info.walletVersion === revision) {
      if (membership !== preset.members) organize();
      if (!entries.size) empty.textContent = status;
      return;
    }
    const rows = Array.isArray(info?.wallets) ? info.wallets : [];
    groupList = Array.isArray(info?.walletGroups) ? info.walletGroups : [];
    revision = Array.isArray(info?.wallets) ? info.walletVersion : "";
    if (!revision && info?.walletVersion) status = t("notConnected");
    const top = list.scrollTop;
    const keys = new Set(rows.map(row => PulseSettings.walletKey(row.chain, row.address)));
    for (const key of entries.keys()) if (!keys.has(key)) entries.delete(key);
    for (const wallet of rows) add(wallet);
    reflect();
    organize();
    list.scrollTop = top;
  }

  function copyState(entry, copied) {
    entry.copy.toggleAttribute("data-copied", copied);
    entry.icon.setAttribute("href", copied ? "#i-wallet-check" : "#i-wallet-copy");
    entry.copy.title = t(copied ? "walletCopied" : "walletCopy");
    entry.copy.setAttribute("aria-label", entry.copy.title + " · " + entry.name);
  }

  list.addEventListener("click", async event => {
    const button = event.target.closest(".wallet-copy");
    if (!button) return;
    const entry = copies.get(button);
    if (entry?.copy !== button) return;
    const error = el("wallet-error");
    error.hidden = true;
    try {
      await navigator.clipboard.writeText(entry.address);
      clearTimeout(entry.resetCopy);
      copyState(entry, true);
      entry.resetCopy = setTimeout(() => copyState(entry, false), 1200);
    } catch {
      if (!button.isConnected || list.hidden) return;
      const field = document.createElement("input");
      field.readOnly = true;
      field.value = entry.address;
      field.setAttribute("aria-label", t("walletCopy"));
      error.replaceChildren(t("walletCopyError"), field);
      error.hidden = false;
      field.addEventListener("blur", () => { error.hidden = true; field.remove(); }, { once: true });
      field.focus();
      field.select();
    }
  });

  async function change(keys, enabled) {
    el("wallet-error").hidden = true;
    try {
      // Serialize read/modify/write across popup and panel. Store only opt-outs.
      await navigator.locks.request("pulse-wallet-preferences", async () => {
        const next = PulseSettings.muted(await api.storage.local.get("mutedWallets"));
        for (const key of keys) {
          if (enabled) next.delete(key);
          else next.add(key);
        }
        if (next.size) await api.storage.local.set({ mutedWallets: [...next] });
        else await api.storage.local.remove("mutedWallets");
      });
    } catch {
      reflect();
      el("wallet-error").textContent = t("saveError");
      el("wallet-error").hidden = false;
    }
  }

  function translate() {
    preset.render();
    search.placeholder = t("walletPlaceholder");
    for (const f of folders.values()) {
      if (f.id === "ungrouped") personalFolder(f.id);
      for (const entry of f.cache.values()) {
        copyState(entry, entry.copy.hasAttribute("data-copied"));
        if (!entry.from) continue;
        const origin = entry.row.querySelector(".wallet-origin");
        origin.textContent = entry.from === "personal" ? t("walletInPersonal") : t("walletInOther", presetNames[entry.from]);
        origin.title = origin.textContent + " · " + entry.wallet.name;
      }
    }
    if (list.hidden) {
      empty.textContent = t("notConnected");
      return;
    }
    if (!entries.size) status = t("loading");
    if (empty.hidden) empty.textContent = "";
    filter();
  }

  PulseSettings.watch(["mutedWallets"], saved => {
    muted = PulseSettings.muted(saved);
    reflect();
  });
  search.addEventListener("input", () => {
    for (const f of folders.values()) f.collapsed = false;
    filter();
    list.scrollTop = 0;
  });
  list.addEventListener("change", event => {
    const key = event.target.value;
    if (entries.has(key)) void change([key], event.target.checked);
  });
  all.addEventListener("click", () => { void change([...entries.keys()], true); });
  return {
    update, translate, leave,
    get revision() { return revision; },
    get ready() { return !!membership && entries.size > 0; },
    get expanded() { return expanded; },
    set expanded(value) {
      expanded = typeof value === "boolean" ? { kol: value } : {};
      for (const [id, open] of Object.entries(value || {})) {
        if (typeof open === "boolean" && /^(?:kol|dev|ungrouped|axiom-(?:sol|base)--?\d+)$/.test(id)) expanded[id] = open;
      }
    }
  };
}
