// The tracker bridge keeps membership in memory. Document events carry only
// matched trades and aggregate readiness, never the wallet directory.
(() => {
  "use strict";
  const CONTROL = "pulse-signals:observe";
  const FEED = "pulse-signals:trades";
  const STATE = "pulse-signals:state";
  const solAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const evmAddress = /^(?:0x)?[0-9a-f]{40}$/i;
  const chains = new Map([[0, "sol"], [8, "sol"], [3, "base"]]);
  const origins = {
    sol: ["https://sol-api1.axiom.trade", "https://sol-api2.axiom.trade"],
    base: ["https://base-api1.axiom.trade", "https://base-api2.axiom.trade"]
  };
  const lists = new Map();
  const backoff = new Map();
  const holdMs = 45_000;
  const staleMs = 20_000;
  let heldUntil = 0, holdTimer, membership = 0;
  const ownSignals = new WeakSet();
  const livePulse = () => !document.hidden && /\/pulse\/?$/.test(location.pathname);
  const normalize = (address, chain) => chain === "base" ? "0x" + address.replace(/^0x/i, "").toLowerCase() : address;
  const listRoute = /^https:\/\/(sol|base)-api\d+\.axiom\.trade\/tracked-wallets(?:\?[^#]*)?$/;
  const editRoute = /^https:\/\/(?:(sol|base)-)?api\d*\.axiom\.trade\/(?:add|update|remove|delete|import)-tracked-wallets?(?:-v\d+)?(?:\?[^#]*)?$/;
  const liveSources = { worker: null, socket: null };
  const feedSource = () => liveSources.worker ? "worker" : liveSources.socket ? "socket" : "";

  // A replacement can open before the previous connection finishes closing.
  // Keep just its identity, without holding a port or socket open.
  function watchSource(kind) {
    const id = Symbol(kind);
    return open => {
      if (!open && liveSources[kind] !== id) return;
      if (open && liveSources[kind] === id) return;
      const previous = feedSource();
      liveSources[kind] = open ? id : null;
      if (lists.size && previous !== feedSource()) announce();
    };
  }

  // The two content scripts meet at document_start. Reply synchronously on a
  // detached node, only when Wallet List needs a new snapshot. Never expose the
  // user's local notification preferences to the page or request the list again.
  document.addEventListener("pulse-signals:bind", event => {
    const port = event.relatedTarget;
    if (!(port instanceof HTMLElement) || port.isConnected) return;
    event.preventDefault(); // acknowledge the one-time handoff
    developers.bind(port);
    port.addEventListener("sync-sol", event => {
      const list = lists.get("sol");
      if (!livePulse() || !list || port.isConnected || typeof event.detail !== "string") return;
      try {
        const data = JSON.parse(event.detail);
        acceptList("sol", list, Array.isArray(data) ? { trackedWallets: data } : data, ++list.revision, true);
      } catch { /* Leave the last verified list in place. */ }
    });
    port.addEventListener("pause-sol", event => {
      if (!port.isConnected) pause("sol", Number(event.detail));
    });
    port.addEventListener("invalidate-sol", () => {
      if (!port.isConnected && lists.has("sol")) invalidate("sol");
    });
    port.addEventListener("read-wallets", () => {
      if (port.isConnected || document.hidden || !(livePulse() || heldUntil > Date.now())) return;
      const rows = [], groups = [];
      for (const [chain, list] of lists) {
        if (!list.wallets) continue;
        groups.push(...list.groups);
        for (const [address, { name, emoji }] of list.wallets) {
          rows.push({ chain, address, name, emoji, ids: list.groupIds.get(address) });
        }
      }
      port.dispatchEvent(new CustomEvent("wallet-rows", { detail: JSON.stringify({ rows, groups }) }));
    });
  }, { once: true });

  function announce() {
    developers.reconcile();
    const state = { source: feedSource(), membership, heldUntil, chains: [...lists].map(([chain, list]) => ({
      chain, count: list.wallets?.size ?? null, error: list.error
    })) };
    document.dispatchEvent(new CustomEvent(STATE, { detail: JSON.stringify(state) }));
  }

  function deliver(trades, list) {
    if (heldUntil || !livePulse()) return;
    const batch = [];
    for (const trade of trades) {
      const wallet = list.wallets?.get(normalize(trade.wallet, trade.chain));
      if (wallet && Date.now() - trade.arrived < 4500) batch.push({ ...trade, ...wallet });
    }
    if (batch.length) document.dispatchEvent(new CustomEvent(FEED, { detail: JSON.stringify(batch) }));
  }

  function acceptList(chain, list, data, revision, compact = false) {
    if (lists.get(chain) !== list || heldUntil || !livePulse() || revision < list.applied || !Array.isArray(data?.trackedWallets)) return false;
    const wallets = new Map();
    const address = chain === "sol" ? solAddress : evmAddress;
    // Only the dedicated import group gets preset artwork. A personal wallet
    // can have the same address as an entry in the public catalog.
    // Never spread personal folder metadata into a trade event. A folder ID
    // is local to a chain. Keep Axiom's display order, including Main (ID 0).
    const groups = [], groupIds = new Map(), known = new Set(), kolGroups = new Set();
    if (Array.isArray(data.groups)) {
      for (const group of data.groups.slice(0, 64)) {
        if (!Array.isArray(group)) continue;
        const [id, label, icon] = group;
        if (!Number.isSafeInteger(id) || known.has(id) || typeof label !== "string" || !label.trim()) continue;
        const name = label.trim().slice(0, 80);
        const emoji = typeof icon === "string" && icon.length <= 32 && !/^https?:/i.test(icon) ? icon : "";
        groups.push({ chain, id, name, emoji });
        known.add(id);
        if (chain === "sol" && /^(?:Axiom|Pulse|Lurk) KOLs · SOL #[a-f0-9]{12}$/.test(name)) kolGroups.add(id);
      }
    }
    let changed = JSON.stringify(groups) !== JSON.stringify(list.groups);
    for (const row of data.trackedWallets) {
      if (!Array.isArray(row) || typeof row[0] !== "string" || !address.test(row[0])) continue;
      const name = typeof row[1] === "string" ? row[1].trim().slice(0, 80) : "";
      const emoji = typeof row[2] === "string" && row[2].length <= 32 && !/^https?:/i.test(row[2]) ? row[2] : "";
      const item = { name: name || row[0].slice(0, 5) + "…" + row[0].slice(-4), emoji };
      const key = normalize(row[0], chain);
      const raw = row[compact ? 3 : 8];
      if (compact && raw === true || Array.isArray(raw) && raw.length === 1 && kolGroups.has(raw[0])) item.presetKol = true;
      const ids = Array.isArray(raw) ? [...new Set(raw.slice(0, 64).filter(id => known.has(id)))] : [];
      if (ids.length) groupIds.set(key, ids);
      const old = list.groupIds?.get(key);
      if ((old?.length ?? 0) !== ids.length || ids.some((id, i) => id !== old[i])) changed = true;
      wallets.set(key, item);
    }
    changed ||= list.wallets?.size !== wallets.size || [...wallets].some(([address, item]) => {
      const old = list.wallets.get(address);
      return !old || item.name !== old.name || item.emoji !== old.emoji || item.presetKol !== old.presetKol;
    });
    if (changed) {
      list.groups = groups;
      list.groupIds = groupIds;
      list.wallets = wallets;
      membership++;
    }
    // A newer list from Axiom can finish before our fallback GET. Release
    // its lock now so fills arriving after this flush do not get stranded.
    if (list.controller && revision > list.refreshRevision) {
      list.controller.abort();
      list.controller = null;
    }
    list.applied = revision;
    list.updated = Date.now();
    list.error = "";
    clearTimeout(list.timer);
    deliver(list.buffer.splice(0), list);
    announce();
    return true;
  }

  function suspendList(list) {
    clearTimeout(list.timer);
    list.controller?.abort();
    list.controller = null;
    list.applied = ++list.revision;
    list.buffer.length = 0;
  }

  function discardList(list) {
    suspendList(list);
    list.wallets = null;
    list.groups = list.groupIds = null;
    membership++;
  }

  function denied(list, status) {
    discardList(list);
    list.error = status === 401 ? "auth" : "denied";
    announce();
  }

  function invalidate(chain) {
    // Edits invalidate the old membership even in another, suspended Pulse tab.
    if (heldUntil || !livePulse()) discardList(lists.get(chain));
    else scheduleList(chain, 120);
    announce();
  }

  function pause(chain, until) {
    if (!Number.isFinite(until) || until <= Date.now()) return;
    const deadline = Math.max(backoff.get(chain) || 0, until);
    backoff.set(chain, deadline);
    const list = lists.get(chain);
    if (!list) return;
    clearTimeout(list.timer);
    list.error = "rate";
    // During backoff we already match incoming fills against the last list.
    // Include the batch that triggered this refresh, subject to the same age check.
    if (list.wallets && list.buffer.length) deliver(list.buffer.splice(0), list);
    list.timer = setTimeout(() => refresh(chain, list), Math.min(2147483647, deadline - Date.now() + 300));
    announce();
  }

  function retryAt(response) {
    const value = response.headers?.get?.("Retry-After");
    const ms = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    return Date.now() + (Number.isFinite(ms) && ms > 0 ? ms : 90000);
  }

  function limited(chain, response) {
    pause(chain, retryAt(response));
  }

  function scheduleList(chain, delay = 800) {
    const old = lists.get(chain);
    if (old) discardList(old);
    const list = { wallets: null, controller: null, buffer: [], updated: 0, attempt: 0, revision: 0, applied: 0, error: "" };
    lists.set(chain, list);
    if (backoff.get(chain) > Date.now()) { pause(chain, backoff.get(chain)); return; }
    list.timer = setTimeout(() => refresh(chain, list), delay);
  }

  // Reuse Axiom's exact list GET. When its manager edits a list, only the
  // successful status is needed to invalidate membership; never inspect a write.
  const siteFetch = window.fetch;
  window.fetch = new Proxy(siteFetch, {
    apply(target, receiver, args) {
      const result = Reflect.apply(target, receiver, args);
      if (!lists.size) return result;
      const [input, init] = args;
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input instanceof Request ? input.url : "";
      const match = listRoute.exec(url);
      if (!match) {
        const edit = editRoute.exec(url);
        if (edit && (init?.method ?? input?.method ?? "GET").toUpperCase() === "POST") {
          const chain = edit[1] || "sol";
          const list = lists.get(chain);
          if (list) result.then(response => {
            if (response.ok && lists.get(chain) === list) invalidate(chain);
          }).catch(() => {});
        }
        return result;
      }
      const list = lists.get(match[1]);
      if (!list || (init?.method ?? input?.method ?? "GET").toUpperCase() !== "GET" || ownSignals.has(init?.signal)) return result;
      const revision = ++list.revision;
      result.then(async response => {
        if (lists.get(match[1]) !== list || response.redirected) return;
        if ([401, 403].includes(response.status)) return denied(list, response.status);
        if (revision < list.applied) return;
        if (response.status === 429) { limited(match[1], response); return; }
        if (!response.ok) return;
        acceptList(match[1], list, await response.clone().json(), revision);
      }).catch(() => {});
      return result;
    }
  });

  // Axiom can already have its list in memory (SPA navigation or its boot
  // worker). In that case use the same read-only route with the page's fetch.
  async function refresh(chain, list) {
    if (heldUntil || lists.get(chain) !== list || list.controller || !livePulse()) return;
    if (backoff.get(chain) > Date.now()) return;
    clearTimeout(list.timer);
    const controller = new AbortController();
    list.controller = controller;
    list.attempt = Date.now();
    const revision = ++list.revision;
    list.refreshRevision = revision;
    const previousSuccess = list.applied;
    let error = "network";
    try {
      for (const origin of origins[chain]) {
        if (controller.signal.aborted || revision < list.applied) return;
        const request = new AbortController();
        ownSignals.add(request.signal);
        const cancel = () => request.abort();
        controller.signal.addEventListener("abort", cancel, { once: true });
        const timeout = setTimeout(cancel, 3500);
        try {
          const response = await window.fetch(origin + "/tracked-wallets", {
            method: "GET", credentials: "include", cache: "no-store",
            redirect: "error", referrerPolicy: "origin", signal: request.signal
          });
          if (lists.get(chain) !== list || revision < list.applied) return;
          if (response.status === 429) { limited(chain, response); return; }
          if (response.status === 401 || response.status === 403) {
            error = response.status === 401 ? "auth" : "denied";
            break;
          }
          if (response.ok && acceptList(chain, list, await response.json(), revision)) return;
        } catch { /* try the other first-party origin */ }
        finally {
          clearTimeout(timeout);
          controller.signal.removeEventListener("abort", cancel);
        }
      }
      if (lists.get(chain) !== list || list.applied !== previousSuccess) return;
      discardList(list);
      list.error = error;
      list.timer = setTimeout(() => refresh(chain, list), 30_000);
      announce();
    } finally { if (list.controller === controller) list.controller = null; }
  }

  // This cache belongs to this document only. A route change or another
  // visibility event while away must not extend its original deadline.
  function park() {
    if (heldUntil || !lists.size) return;
    heldUntil = Date.now() + holdMs;
    for (const list of lists.values()) suspendList(list);
    holdTimer = setTimeout(() => configure([]), holdMs);
    announce();
  }

  function configure(selected, reset = false) {
    const resume = heldUntil !== 0;
    if (resume && Date.now() >= heldUntil) reset = true;
    if (reset || !selected.includes("sol")) developers.resetSides();
    clearTimeout(holdTimer);
    heldUntil = 0;
    for (const [chain, list] of lists) {
      if (selected.includes(chain) && !reset) {
        if (resume) {
          if (backoff.get(chain) > Date.now()) pause(chain, backoff.get(chain));
          else if (!list.wallets || list.error || Date.now() - list.updated >= staleMs) {
            list.timer = setTimeout(() => refresh(chain, list), 100);
          }
        }
        continue;
      }
      discardList(list);
      lists.delete(chain);
    }
    for (const chain of selected) {
      if (!Object.hasOwn(origins, chain) || lists.has(chain)) continue;
      scheduleList(chain);
    }
    announce();
  }

  document.addEventListener(CONTROL, event => {
    if (event.detail === "park" && !livePulse()) return park();
    configure(livePulse() && typeof event.detail === "string" ? event.detail.split(",").filter(Boolean) : []);
  });

  function acceptFrame(raw) {
    if (!lists.size) return;
    if (typeof raw !== "string" || raw.length > 4_000_000) return;
    if (raw.startsWith("{")) {
      if (/"type"\s*:\s*"hello"/.test(raw)) {
        document.dispatchEvent(new Event("pulse-signals:session"));
        configure(livePulse() ? [...lists.keys()] : [], true);
      }
      return;
    }
    if (heldUntil ? !developers.holdingSides() : !livePulse()) return;
    if (!/^\s*\[\s*(?:0|3|8)\s*,/.test(raw)) return;
    let envelope;
    try { envelope = JSON.parse(raw); } catch { return; }
    const chain = chains.get(envelope[0]);
    const list = lists.get(chain);
    if (!list || !Array.isArray(envelope[1])) return;

    // During a brief SPA visit keep only side positions in sync. Never
    // dispatch a sound or trade badge for fills from the parked interval.
    if (chain === "sol") developers.consumeSides(envelope[1], envelope[0]);
    if (heldUntil) return;

    // Axiom Eucalyptus v1. Kind 1 is a live trade. Snapshots and transfers
    // have other kinds. Both Solana feeds and Base share these wire positions.
    const address = chain === "sol" ? solAddress : evmAddress;
    const batch = [];
    for (const row of envelope[1]) {
      if (!Array.isArray(row) || row.length < 39 || row[0] !== 1) continue;
      const [, time, wallet, signature, detail, pair, token] = row;
      const side = detail === 1 || detail === 2 ? "buy" : detail === 3 || detail === 4 ? "sell" : null;
      if (!side || typeof wallet !== "string" || typeof token !== "string" || !address.test(wallet) || !address.test(token)) continue;
      if (typeof signature !== "string" || signature.length < 32 || signature.length > 100) continue;
      const timestamp = typeof time === "number" ? (time < 1e11 ? time * 1000 : time) : Date.parse(time);
      if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 20_000) continue;
      const leg = Number.isSafeInteger(row[30]) ? row[30] : "";
      const outer = envelope[0] === 0 && Number.isSafeInteger(row[31]) ? row[31] : "";
      batch.push({
        chain, stream: envelope[0], wallet: normalize(wallet, chain), token: normalize(token, chain),
        pair: typeof pair === "string" && address.test(pair) ? normalize(pair, chain) : "", signature, side, leg, outer,
        amount: Number.isFinite(row[11]) ? Math.abs(row[11]) : null, timestamp, arrived: Date.now()
      });
    }
    if (!batch.length) return;
    const age = Date.now() - Math.max(list.updated, list.attempt);
    if (backoff.get(chain) > Date.now()) {
      if (list.wallets) deliver(batch, list);
      return;
    }
    const missing = batch.some(trade => !list.wallets?.has(normalize(trade.wallet, chain)));
    if (!list.wallets || list.controller || age >= 60_000 || (missing && age >= 5000)) {
      for (const trade of batch) list.buffer.push(trade);
      if (list.buffer.length > 512) list.buffer.splice(0, list.buffer.length - 512);
      if (!list.error || age >= 15_000) void refresh(chain, list);
    } else deliver(batch, list);
  }

  function isSiteWorker(script, file, key) {
    const url = new URL(script, location.href);
    if (url.origin !== location.origin) return false;
    if (url.pathname === file) return true;
    const configured = window.__WORKER_URLS__?.[key];
    return typeof configured === "string" && url.href === new URL(configured, location.href).href;
  }

  // Axiom's dedicated Pulse worker already supplies the launch and audit
  // numbers together. Keep a bounded projection for sparse patches, including
  // the initial snapshot that often arrives before the tracker directory.
  const developers = (() => {
    const tables = new Map(["newPairs", "finalStretch", "migrated"].map(name =>
      [name, { pairs: new Map(), revision: null }]));
    const fields = ["tokenAddress", "devAddress", "supply", "launchInfo", "devHoldsPercent", "devSold", "volume"];
    let port, watching = false, published = "", queued = false, currentWorker;
    let lastMembership = -1, sideTracking = false, volumeTracking = false;
    let creators;

    // A trade can arrive before its Pulse row, or on a different pool after
    // migration. Match the chain and mint, independently of meter visibility.
    function creatorOf(token) {
      if (!creators) {
        creators = new Map();
        for (const { pairs } of tables.values()) {
          for (const { chain, tokenAddress, devAddress } of pairs.values()) {
            if (!tokenAddress || !devAddress) continue;
            const key = chain + ":" + tokenAddress;
            const previous = creators.get(key);
            // Conflicting rows cannot reliably identify the creator.
            creators.set(key, previous === undefined || previous === devAddress ? devAddress : "");
          }
        }
      }
      return creators.get(token);
    }

    function invalidateCreators() {
      if (!creators) return;
      creators = null;
      port.dispatchEvent(new Event("dev-identities-changed"));
    }

    function address(value, chain) {
      const valid = chain === "sol" ? solAddress : evmAddress;
      return typeof value === "string" && valid.test(value) ? normalize(value, chain) : "";
    }

    function amount(value) {
      if (typeof value === "string" && /^\d{1,35}(?:\.\d{1,24})?$/.test(value)) value = Number(value);
      return Number.isFinite(value) && value >= 0 ? value : null;
    }

    // One bounded ledger for SIDES and Real V. Store only public trade quantities
    // and execution values, never a whole wire row or any account balances.
    const sides = (() => {
      const knownDevs = new Set(), owners = new Map(), groups = new Map();
      let waiting = [];
      const MAX_GROUPS = 192, MAX_FILLS = 192;
      function reset() {
        groups.clear();
        waiting = [];
        history.reset();
      }

      function setLinks(text) {
        if (owners.size || typeof text !== "string" || text.length > 32000) return;
        let links;
        try { links = JSON.parse(text); } catch { return; }
        if (!Array.isArray(links) || links.length > 256) return;
        for (const link of links) {
          if (!Array.isArray(link) || link.length !== 2) continue;
          const [side, owner] = link;
          if (!address(side, "sol") || !address(owner, "sol") || side === owner || owners.has(side)) continue;
          owners.set(side, owner);
          knownDevs.add(owner);
        }
        schedule();
      }

      // Small bounded ledgers allow a late first buy, an out-of-order batch,
      // or an overlapping snapshot to be folded without counting fills twice.
      function order(a, b) {
        return a.time - b.time || a.slot - b.slot || a.tx - b.tx || a.outer - b.outer || a.leg - b.leg;
      }

      function magnitude(value) {
        return amount(typeof value === "number" ? Math.abs(value) :
          typeof value === "string" ? value.replace(/^-/, "") : null);
      }

      function conflictingAmounts(a, b) {
        return a != null && b != null && Math.abs(a - b) > Math.max(a, b) * 1e-8;
      }

      // Axiom normalizes Solana swaps to SOL even for other quote mints.
      // A raw quote quantity is never a SOL or USD amount. Only use it with
      // an explicit USD price from that same execution.
      function tradeValue(units, native, usd, priceNative, priceUsd, quote, quotePriceUsd) {
        const nativePrice = amount(priceNative), dollarPrice = amount(priceUsd);
        const sol = magnitude(native) || units * nativePrice;
        const dollars = magnitude(usd) || (nativePrice > 0 && sol ? sol / nativePrice : units) * dollarPrice ||
          magnitude(quote) * amount(quotePriceUsd);
        return {
          sol: Number.isFinite(sol) && sol > 0 ? sol : null,
          usd: Number.isFinite(dollars) && dollars > 0 ? dollars : null
        };
      }

      function fold(book) {
        const fills = [...book.fills.values()].sort(order);
        let first = "", initial = 0, left = 0;
        book.dirty = false;
        book.position = null;
        for (const f of fills) {
          if (f.kind === "unknown") return;
          if (f.kind === "buy") {
            if (!first && !f.first) return; // joining halfway has no known basis
            if (!first) first = f.signature;
            if (first === f.signature) initial += f.units;
            left += f.units;
          } else if (f.kind === "in") {
            left += f.units;
          } else if (f.kind === "all") {
            if (!first && !left) return;
            left = 0;
          } else {
            if (f.units > left + Math.max(1, left) * 1e-12) return;
            left = Math.max(0, left - f.units);
          }
        }
        if (Number.isFinite(initial) && Number.isFinite(left)) book.position = { initial, left, last: fills.at(-1) };
      }

      function apply(fill, wallets) {
        const { wallet, mint, signature, kind, leg, outer, network } = fill;
        if (!wallets.has(wallet)) return;
        const creator = creatorOf("sol:" + mint);
        const dev = creator === wallet ? wallet : owners.get(wallet);
        if (!dev || !wallets.has(dev) || creator != null && dev !== creator) return;
        if (dev === wallet && (!volumeTracking || !fill.trade)) return;
        // Evict an entire mint together, never one wallet from a denominator.
        const key = dev + ":" + mint;
        let group = groups.get(key);
        if (!group) {
          if (groups.size >= MAX_GROUPS) {
            const oldest = groups.keys().next().value;
            groups.delete(oldest);
            history.forget(oldest);
          }
          group = { dev, wallets: new Map() };
        }
        if (!group.wallets.has(wallet)) group.wallets.set(wallet, { fills: new Map(), sources: new Map() });
        const book = group.wallets.get(wallet);
        if (!book.fills) return;
        // Legacy and v2 feeds can use different instruction indices for the
        // same swap. Use just one feed per transaction and movement type.
        const family = kind === "in" || kind === "out" ? kind : "swap";
        const tx = signature + ":" + family;
        const id = tx + ":" + outer + ":" + leg;
        if (book.sources.has(tx)) {
          // A late history reply may establish the basis for a transaction
          // already received as an ordinary buy, even on the legacy stream.
          if (fill.first && kind === "buy") {
            for (const prior of book.fills.values()) {
              if (prior.signature !== signature || prior.kind !== "buy" || prior.first) continue;
              prior.first = book.dirty = group.changed = true;
              group.gross = undefined;
              schedule();
            }
          }
          if (book.fills.has(id) || book.sources.get(tx) !== network) {
            // Fill in a missing price on an overlapping history/live swap.
            // Never match two different legs by signature alone.
            const prior = book.fills.get(id);
            if (network === -1 && book.sources.get(tx) === -1 && prior &&
                (prior.units !== fill.units || prior.kind !== fill.kind ||
                 conflictingAmounts(prior.trade.sol, fill.trade.sol) ||
                 conflictingAmounts(prior.trade.usd, fill.trade.usd))) {
              // Ambiguous unindexed legs cannot safely be added or collapsed.
              book.ambiguous = true;
              group.gross = undefined;
              schedule();
            }
            if (prior?.trade && fill.trade && prior.units === fill.units && prior.kind === fill.kind) {
              if (prior.trade.sol === null && fill.trade.sol || prior.trade.usd === null && fill.trade.usd) {
                prior.trade.sol ??= fill.trade.sol;
                prior.trade.usd ??= fill.trade.usd;
                group.gross = undefined;
                schedule();
              }
            }
            return;
          }
        }
        groups.delete(key);
        groups.set(key, group);
        if (book.fills.size >= MAX_FILLS) {
          // Dropping a past sell would overstate holdings. Fail closed.
          book.fills = book.sources = book.position = null;
          book.dirty = false;
        } else {
          book.sources.set(tx, network);
          book.fills.set(id, fill);
          book.dirty = true;
        }
        group.gross = undefined;
        if (dev !== wallet) group.changed = group.canExit = true;
        schedule();
      }

      // The token page's watched-trader history is independent of the live
      // feed. Project it into the same ledger, never through deliver().
      function restore(rows, { mint, traders, dev }, wallets) {
        if (!Array.isArray(rows) || rows.length > MAX_FILLS * traders.length) return false;
        const fills = [];
        const marked = new Set();
        let complete = true;
        for (const row of rows) {
          if (!row || !traders.includes(row.walletAddress) || row.isIntermediate ||
              row.tokenAddress != null && row.tokenAddress !== mint) continue;
          const type = typeof row.type === "string" && row.type.toLowerCase();
          if (type !== "buy" && type !== "sell") continue;
          const { signature, walletAddress: wallet, createdAt } = row;
          const stamp = typeof createdAt === "string" && /^\d{10,13}$/.test(createdAt) ? Number(createdAt) : createdAt;
          const time = typeof stamp === "number" ? (stamp < 1e11 ? stamp * 1000 : stamp) : Date.parse(stamp);
          const detail = typeof row.detailedType === "string" ? row.detailedType.toLowerCase() : "";
          const all = type === "sell" && (row.isSellAll === true || detail === "sell all");
          // Preserve the distinction between an omitted marker and a rebuy.
          const first = detail === "first buy" ? true : detail === "buy more" ? false :
            typeof row.isFirstBuy === "boolean" ? row.isFirstBuy : undefined;
          if (type === "buy" && first !== undefined) marked.add(wallet);
          const units = magnitude(row.amountToken);
          if (typeof signature !== "string" || signature.length < 32 || signature.length > 100 ||
              !Number.isFinite(time) || time <= 0 || time > Date.now() + 20000 || !(units > 0 || all)) {
            if (wallet !== dev) return false;
            // A bad deployer record must not discard valid side positions.
            complete = false;
            continue;
          }
          const leg = Number.isSafeInteger(row.instructionIndex) ? row.instructionIndex : null;
          fills.push({ wallet, mint, signature, units, time, kind: all ? "all" : type,
            trade: tradeValue(units, row.amountNative ?? row.totalSol, row.amountUsd ?? row.totalUsd,
              row.transactionPriceNative, row.transactionPriceUsd, row.amountQuote ?? row.totalQuote, row.quoteTokenPriceUsd),
            first, live: false, network: leg === null ? -1 : 8, outer: 0, leg: leg ?? 0,
            slot: Number.isSafeInteger(row.slot) ? row.slot : 0, tx: Number.isSafeInteger(row.txIndex) ? row.txIndex : 0 });
        }
        // Some token histories omit the first-buy flag. Only the oldest
        // trade of a wallet in this token-specific response can substitute.
        // A leading sale or an explicit "buy more" is never a 100% basis.
        const seen = new Set();
        fills.sort(order);
        for (const fill of fills) {
          if (fill.wallet !== dev && fill.kind === "buy" && !marked.has(fill.wallet) && !seen.has(fill.wallet)) fill.first = true;
          seen.add(fill.wallet);
          apply(fill, wallets);
        }
        return { complete };
      }

      const history = (() => {
        let mounted = new Set(), planned, active, timer, next = 0, denied = false;
        const wanted = new Map(), checked = new Map(), starts = [];
        function cancel() {
          clearTimeout(timer);
          timer = null;
          active?.controller.abort();
          active = null;
        }
        function reset() {
          cancel();
          planned = null;
          wanted.clear();
          checked.clear();
          denied = false;
        }
        function volumeMode(on) {
          // A full history already contains the tracked side wallets. Keep
          // their readings on screen when only Real V is switched off.
          cancel();
          planned = null;
          wanted.clear();
          if (on) checked.clear();
        }
        function cards(text) {
          if (typeof text !== "string" || text.length > 80000) return;
          let rows;
          try { rows = JSON.parse(text); } catch { return; }
          if (!Array.isArray(rows) || rows.length > 1536) return;
          mounted = new Set(rows.filter(mint => address(mint, "sol")));
          if (active && !mounted.has(active.mint)) cancel();
          schedule();
        }
        function eligible(job) {
          const wallets = lists.get("sol")?.wallets;
          return watching && !port.isConnected && livePulse() && !heldUntil && mounted.has(job.mint) &&
            creatorOf("sol:" + job.mint) === job.dev && wallets?.has(job.dev) &&
            job.traders.every(wallet => wallets.has(wallet) && (wallet === job.dev || owners.get(wallet) === job.dev));
        }
        // Rebuild only on card, creator or tracker changes, never on MC ticks.
        function plan() {
          const wallets = lists.get("sol")?.wallets;
          if (!wallets || !owners.size || denied) return;
          if (planned && planned.mounted === mounted && planned.wallets === wallets && planned.creators === creators) return;
          const old = new Map(wanted);
          wanted.clear();
          for (const mint of mounted) {
            const dev = creatorOf("sol:" + mint);
            if (!dev || !wallets.has(dev)) continue;
            const traders = [];
            if (knownDevs.has(dev)) {
              for (const [wallet, owner] of owners) if (owner === dev && wallets.has(wallet)) traders.push(wallet);
            }
            if (!traders.length && !volumeTracking) continue;
            const key = dev + ":" + mint;
            const id = key + ":" + traders.join(",");
            if (volumeTracking) traders.unshift(dev);
            const cached = checked.get(key);
            const done = cached?.id === id && cached.until > Date.now();
            if (!done && !old.has(id)) checked.delete(key);
            wanted.set(id, old.get(id) || { key, id, mint, dev, traders, done, attempts: 0 });
          }
          planned = { mounted, wallets, creators };
          if (active && !wanted.has(active.id)) cancel();
          pump();
        }
        // One request for the tracked creator and sides of a mounted token, one in flight
        // per tab. Timeouts and rate limits must never stop the live tracker.
        function pump() {
          if (timer || active || denied || !watching || heldUntil || !livePulse()) return;
          const job = [...wanted.values()].find(item => !item.done && eligible(item));
          if (!job) return;
          const now = Date.now();
          while (starts.length && starts[0] <= now - 60000) starts.shift();
          const ready = Math.max(next, backoff.get("sol") || 0, starts.length >= 12 ? starts[0] + 60000 : 0);
          if (ready > now) {
            timer = setTimeout(() => { timer = null; pump(); }, Math.min(ready - now, 2147483647));
            return;
          }
          starts.push(now);
          next = now + 1200;
          active = job;
          void read(job);
        }
        async function read(job) {
          const { mint, traders, key, id } = job;
          const controller = job.controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 5000);
          let retry = false;
          try {
            const response = await Reflect.apply(siteFetch, window, [origins.sol[0] + "/transactions-from-traders", {
              method: "POST", credentials: "include", cache: "no-store", redirect: "error", referrerPolicy: "origin",
              headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ tokenAddress: mint, traders }),
              signal: controller.signal
            }]);
            if (active !== job || !eligible(job)) return;
            if (response.status === 429) {
              next = Math.max(next, retryAt(response));
              retry = true;
              return;
            }
            if (response.status === 401 || response.status === 403) { denied = true; return; }
            if (!response.ok) { retry = response.status >= 500; return; }
            if (Number(response.headers.get("Content-Length")) > 4000000) return;
            const body = await response.text();
            if (active !== job || controller.signal.aborted || !eligible(job) || body.length > 4000000) return;
            const result = restore(JSON.parse(body), job, lists.get("sol").wallets);
            if (result) {
              checked.delete(key);
              checked.set(key, { id, complete: result.complete, until: Date.now() + 120000 });
              if (checked.size > MAX_GROUPS) checked.delete(checked.keys().next().value);
              schedule();
            }
          } catch { retry = true; }
          finally {
            clearTimeout(timeout);
            if (active === job) {
              active = null;
              job.controller = null;
              job.done = !retry || ++job.attempts >= 2;
              if (retry) next = Math.max(next, Date.now() + 15000);
              pump();
            }
          }
        }
        function park() {
          cancel();
          mounted = new Set();
          planned = null;
          wanted.clear();
        }
        function forget(key) {
          const entry = checked.get(key);
          if (!entry) return;
          wanted.delete(entry.id);
          checked.delete(key);
          planned = null;
        }
        function ready(key) {
          const cached = checked.get(key);
          return !!cached?.complete && wanted.has(cached.id);
        }
        return { reset, cards, plan, park, forget, ready, volumeMode };
      })();

      function changeVolume(on) {
        history.volumeMode(on);
        for (const [key, group] of groups) {
          if (!group.wallets.delete(group.dev)) continue;
          if (!group.wallets.size) groups.delete(key);
          group.gross = undefined;
        }
      }

      function reconcile() {
        const list = lists.get("sol");
        if (!list || list.error === "auth" || list.error === "denied") return reset();
        if (!list.wallets) { history.reset(); return; }
        for (const [key, group] of groups) {
          for (const wallet of group.wallets.keys()) {
            if (list.wallets.has(wallet) && list.wallets.has(group.dev)) continue;
            group.wallets.delete(wallet);
            history.forget(key);
            group.changed = true;
            group.gross = undefined;
            group.canExit = false;
          }
          if (!group.wallets.size) groups.delete(key);
        }
        for (const fill of waiting) apply(fill, list.wallets);
        waiting = [];
      }

      function consume(rows, network) {
        if (!owners.size || !sideTracking) return;
        const list = lists.get("sol");
        if (!list || list.error === "auth" || list.error === "denied") return;
        const now = Date.now();
        function add(row, wallet, mint, kind, units, historical) {
          if (!address(mint, "sol")) return;
          const transfer = row[0] === 2;
          if (!owners.has(wallet) && (transfer || wallet !== creatorOf("sol:" + mint))) return;
          const signature = row[transfer ? 4 : 3];
          if (typeof signature !== "string" || signature.length < 32 || signature.length > 100) return;
          const time = typeof row[1] === "number" ? (row[1] < 1e11 ? row[1] * 1000 : row[1]) : Date.parse(row[1]);
          if (!Number.isFinite(time) || time > now + 20000 || now - time > (historical ? 86400000 : 20000)) return;
          const index = n => Number.isSafeInteger(row[n]) ? row[n] : 0;
          const fill = { wallet, mint, kind, time, signature, network, live: !historical && !heldUntil && watching,
            trade: transfer ? null : tradeValue(units, row[11], row[12], row[8], row[9]),
            first: !transfer && (row[4] === 2 || row[36] === true), units,
            leg: index(transfer ? 11 : 30), outer: network === 0 ? index(transfer ? 10 : 31) : 0,
            slot: network === 8 ? index(transfer ? 10 : 31) : 0,
            tx: network === 8 ? index(transfer ? 23 : 39) : 0 };
          if (list.wallets) apply(fill, list.wallets);
          else if (waiting.length < 256) waiting.push(fill);
        }
        function read(row, historical) {
          if (!Array.isArray(row)) return;
          if (row[0] === 4) { reset(); schedule(); return; }
          if (!historical && row[0] === 3 && Array.isArray(row[2]) && row[2].length <= 5000) {
            for (const item of row[2]) read(item, true);
            return;
          }
          if (row[0] === 1 && row.length >= 39 && (owners.has(row[2]) ||
              volumeTracking && (!list.wallets || list.wallets.has(row[2])) && creatorOf("sol:" + row[6]) === row[2])) {
            const detail = row[4], units = magnitude(row[10]);
            const all = detail === 4 || detail === 3 && network === 8 && row[40] === true;
            const kind = detail === 1 || detail === 2 ? "buy" : all ? "all" : detail === 3 ? "sell" : "";
            if (!kind) return;
            // An incomplete delta invalidates this wallet's estimate. Keeping
            // the previous number visible would imply a sale never happened.
            add(row, row[2], row[6], units > 0 || all ? kind : "unknown", units, historical);
          } else if (row[0] === 2 && row.length >= 23 && row[2] !== row[3] &&
              (owners.has(row[2]) || owners.has(row[3]))) {
            const units = amount(row[7]);
            add(row, row[2], row[13], units > 0 ? "out" : "unknown", units, historical);
            add(row, row[3], row[13], units > 0 ? "in" : "unknown", units, historical);
          }
        }
        for (const row of rows) read(row, false);
      }

      function remaining(dev, mint) {
        if (!knownDevs.has(dev)) return null;
        const group = groups.get(dev + ":" + mint);
        if (!group) return null;
        // Recompute only dirty positions, at most once per painted frame.
        if (!group.changed) return group.value ?? null;
        group.changed = false;
        group.value = null;
        let basis = 0, current = 0, last;
        for (const [wallet, book] of group.wallets) {
          if (wallet === dev) continue;
          if (book.dirty) fold(book);
          if (!book.position) return null;
          const pos = book.position;
          basis += pos.initial;
          current += pos.left;
          if (!last || order(pos.last, last) >= 0) last = pos.last;
        }
        if (!(basis > 0)) return null;
        // A transfer, membership change or historical zero isn't a sell.
        if (!current && (!group.canExit || !last.live || last.kind !== "all")) return null;
        const value = current / basis * 100;
        if (Number.isFinite(value)) group.value = value;
        return group.value;
      }
      // Volume is gross turnover. A sell adds to the excluded sum, even
      // after both position bars disappear. Transfers never enter this sum.
      function turnover(pair) {
        const key = pair.devAddress + ":" + pair.tokenAddress;
        const group = groups.get(key);
        if (!group || !history.ready(key)) return null;
        if (group.gross === undefined) {
          let sol = 0, usd = 0, usdOnly = 0, launch;
          for (const [wallet, book] of group.wallets) {
            if (!book.fills || book.ambiguous) return group.gross = null;
            let first;
            for (const fill of book.fills.values()) {
              if (!fill.trade) continue;
              if (!first || order(fill, first) < 0) first = fill;
              if (fill.trade.sol != null) sol += fill.trade.sol;
              else usdOnly += fill.trade.usd ?? NaN;
              usd += fill.trade.usd ?? NaN;
            }
            if (wallet === pair.devAddress) launch = first;
            else if (first && !first.first) return group.gross = null;
          }
          group.gross = { sol, usd, usdOnly, launch };
        }
        const gross = group.gross;
        if (!gross) return null;
        // Only an omitted first-buy flag allows a launch-quantity fallback.
        if (pair.initial !== 0) {
          const launch = gross.launch;
          if (launch?.kind !== "buy") return null;
          const matchesLaunch = pair.initial > 0 && Math.abs(launch.units / pair.initial - 1) < 1e-6;
          if (!(launch.first ?? matchesLaunch)) return null;
        }
        // Pulse multiplies the worker's SOL volume by the current SOL/USD
        // rate. Apply the same rate via the exact rendered V where possible.
        if (pair.volume > 0 && Number.isFinite(gross.sol) && gross.sol > 0 && Number.isFinite(gross.usdOnly)) {
          const share = gross.sol / pair.volume;
          // Some fills only have an execution value in dollars. Subtract
          // precisely that subset after the native portion has been converted.
          return gross.usdOnly ? { share, usd: gross.usdOnly } : { share };
        }
        return Number.isFinite(gross.usd) && gross.usd > 0 ? { usd: gross.usd } : null;
      }
      return { setLinks, consume, reset, reconcile, remaining, turnover, history, changeVolume };
    })();

    function project(pair, set, unset) {
      // Never retain the original message, a whole Pulse row, or any
      // account/portfolio fields. Missing data must not become a zero.
      for (const field of fields) {
        if (!Object.hasOwn(set, field) && !unset?.includes(field)) continue;
        const value = set[field];
        switch (field) {
          case "tokenAddress": case "devAddress": pair[field] = address(value, pair.chain); break;
          case "launchInfo": pair.initial = amount(value?.devBuyToken); break;
          case "devSold": pair.sold = typeof value === "boolean" ? value : null; break;
          default: pair[field] = amount(value);
        }
      }
    }

    function tracked(pair) {
      return pair?.devAddress && lists.get(pair.chain)?.wallets?.has(pair.devAddress);
    }

    function publish() {
      queued = false;
      if (!watching || !port || port.isConnected || heldUntil || !livePulse()) return;
      sides.history.plan();
      const rows = [];
      for (const [table, state] of tables) {
        for (const pair of state.pairs.values()) {
          if (!tracked(pair)) continue;
          const { chain, tokenAddress, devAddress, supply, initial, devHoldsPercent: held } = pair;
          if (!tokenAddress) continue;
          const side = chain === "sol" ? sides.remaining(devAddress, tokenAddress) : null;
          const valid = supply > 0 && initial > 0 && initial <= supply && Number.isFinite(held) && held <= 100;
          // A side can still hold after the creator sold or if the worker
          // hasn't sent its launch data yet. Never infer one from the other.
          const percent = valid ? held * (supply / initial) : null;
          const volume = volumeTracking && chain === "sol" ? sides.turnover(pair) : null;
          if (!Number.isFinite(percent) && side === null && !volume) continue;
          const remaining = Number.isFinite(percent) && (percent > 0 || pair.sold) ? percent : null;
          const row = [table + ":" + chain + ":" + tokenAddress, devAddress, remaining, side, valid];
          if (volume) row.push(volume);
          rows.push(row);
        }
      }
      const text = JSON.stringify(rows);
      if (text === published) return;
      published = text;
      port.dispatchEvent(new CustomEvent("dev-rows", { detail: text }));
    }

    function schedule() {
      // On SPA return the meter subscribes just before the tracker un-parks.
      // Check the park deadline in publish(), after that synchronous handoff.
      if (watching && !queued && !document.hidden) {
        queued = true;
        requestAnimationFrame(publish);
      }
    }

    function insert(pairs, network, item) {
      const chain = network === "sol-v2" ? "sol" : network;
      if (!item || (chain !== "sol" && chain !== "base") ||
          typeof item.pairAddress !== "string" || item.pairAddress.length > 128) return;
      const key = chain + ":" + item.pairAddress;
      const pair = { chain };
      project(pair, item);
      const old = pairs.get(key);
      pairs.set(key, pair);
      if (pair.tokenAddress !== old?.tokenAddress || pair.devAddress !== old?.devAddress) invalidateCreators();
      if (pairs.size > 512) {
        pairs.delete(pairs.keys().next().value);
        invalidateCreators();
        schedule();
      }
      if (watching && (tracked(pair) || tracked(old))) schedule();
    }

    function consume(message) {
      const state = tables.get(message?.table);
      if (!state) return;
      const { pairs } = state;
      if (message.type === "TABLE_REPLACE" && Array.isArray(message.items)) {
        pairs.clear();
        invalidateCreators();
        state.revision = message.revision;
        for (const item of message.items) insert(pairs, item?.chain, item?.row);
        schedule();
        return;
      }
      if (message.type !== "TABLE_OPERATIONS" || !Array.isArray(message.operations)) return;
      if (state.revision != null && message.baseRevision != null && state.revision !== message.baseRevision) {
        // Axiom will send a new table. Don't combine quantities across a gap.
        pairs.clear();
        invalidateCreators();
        schedule();
      }
      state.revision = message.revision;
      for (const op of message.operations) {
        if (op?.type === "insert") { insert(pairs, op.chain, op.item); continue; }
        if (op?.type !== "patch" && op?.type !== "patch-and-move" && op?.type !== "remove") continue;
        const patch = op.set;
        if (op.type !== "remove" && (!patch || typeof patch !== "object" ||
            !("devHoldsPercent" in patch || "devSold" in patch || "devAddress" in patch ||
              "supply" in patch || "launchInfo" in patch || "tokenAddress" in patch || "volume" in patch ||
              op.unset?.length && fields.some(k => op.unset.includes(k))))) continue;
        const key = (op.chain === "sol-v2" ? "sol" : op.chain) + ":" + op.pairAddress;
        const pair = pairs.get(key);
        if (!pair) continue;
        if (watching && tracked(pair)) schedule();
        if (op.type === "remove") {
          pairs.delete(key);
          invalidateCreators();
        } else {
          const { tokenAddress, devAddress } = pair;
          project(pair, patch, op.unset);
          if (pair.tokenAddress !== tokenAddress || pair.devAddress !== devAddress) invalidateCreators();
          if (watching && tracked(pair)) schedule();
        }
      }
    }

    function attach(worker, args) {
      if (!isSiteWorker(args[0], "/workers/PulseWorker.unified.js", "PULSE_UNIFIED")) return;
      const id = currentWorker = Symbol();
      for (const state of tables.values()) { state.pairs.clear(); state.revision = null; }
      invalidateCreators();
      schedule();
      worker.addEventListener("message", event => {
        if (id !== currentWorker || !(heldUntil || /\/pulse\/?$/.test(location.pathname))) return;
        const data = event.data;
        if (data?.type === "OUTPUT_BATCH" && Array.isArray(data.messages)) {
          for (const message of data.messages) consume(message);
        } else consume(data);
      });
    }

    function bind(node) {
      port = node;
      // A synchronous yes/no answer on the detached port. No developer
      // directory is copied to the DOM, trade feed, or service worker.
      port.addEventListener("is-dev-trade", event => {
        if (port.isConnected || !livePulse() || typeof event.detail !== "string" || event.detail.length > 100) return;
        const split = event.detail.lastIndexOf(":");
        const wallet = event.detail.slice(split + 1);
        if (wallet && creatorOf(event.detail.slice(0, split)) === wallet) event.preventDefault();
      });
      port.addEventListener("side-links", event => {
        if (!port.isConnected) sides.setLinks(event.detail);
      });
      port.addEventListener("side-mints", event => {
        if (watching && !port.isConnected) sides.history.cards(event.detail);
      });
      port.addEventListener("watch-dev", event => {
        watching = (event.detail === "on" || event.detail === "meters") && !port.isConnected;
        if (watching && volumeTracking !== (event.detail === "on")) {
          volumeTracking = event.detail === "on";
          // Never continue a turnover total across a disabled interval.
          sides.changeVolume(volumeTracking);
        }
        if (!watching) sides.history.park();
        if (watching) sideTracking = true;
        else if (livePulse() || event.detail === "off") {
          sideTracking = false;
          sides.reset();
        }
        published = "";
        schedule();
      });
    }
    function reconcile() {
      if (lastMembership === membership) return;
      lastMembership = membership;
      sides.reconcile();
      schedule();
    }
    return { bind, attach, reconcile, consumeSides: sides.consume, resetSides: sides.reset,
      holdingSides: () => sideTracking && lists.has("sol") };
  })();

  // Axiom sometimes shares a GET across tabs via its boot-dial worker. Correlate
  // its numeric claim ID with the exact list URL before touching a reply body.
  function listenToBootList(port) {
    const claims = new Map();
    port.postMessage = new Proxy(port.postMessage, {
      apply(target, receiver, args) {
        const result = Reflect.apply(target, receiver, args);
        const message = args[0];
        if (lists.size && message?.kind === "boot-dial-claim" && Number.isSafeInteger(message.id)) {
          const match = typeof message.url === "string" && listRoute.exec(message.url);
          const list = match && lists.get(match[1]);
          if (list && (message.init?.method ?? "GET") === "GET") {
            claims.set(message.id, { chain: match[1], list, revision: ++list.revision });
            if (claims.size > 32) claims.delete(claims.keys().next().value);
          }
        }
        return result;
      }
    });
    port.addEventListener("message", event => {
      if (!claims.size) return;
      const reply = event.data;
      const claim = claims.get(reply?.id);
      if (!claim) return;
      claims.delete(reply.id);
      if (lists.get(claim.chain) === claim.list && [401, 403].includes(reply.status)) {
        return denied(claim.list, reply.status);
      }
      if (lists.get(claim.chain) === claim.list && reply.status === 429) {
        limited(claim.chain, reply);
        return;
      }
      if (lists.get(claim.chain) !== claim.list || reply.kind !== "boot-dial-response" || reply.status !== 200) return;
      if (!(reply.body instanceof ArrayBuffer) || reply.body.byteLength > 12_000_000) return;
      try {
        const data = JSON.parse(new TextDecoder().decode(reply.body));
        acceptList(claim.chain, claim.list, data, claim.revision);
      } catch { /* an unrecognized reply cannot establish tracker membership */ }
    });
  }

  function listenToWorker(worker, args) {
    const name = typeof args[1] === "string" ? args[1] : args[1]?.name;
    if (name === "axiom-boot-dial" && isSiteWorker(args[0], "/workers/boot-dial.shared-worker.js", "BOOT_DIAL")) {
      listenToBootList(worker.port);
      return;
    }
    // Axiom scopes the tracker worker to the current frontend deployment.
    // Older builds still use the bare name. Always verify the script as well.
    const tracker = "eucalyptus-unified";
    const build = window.__AXIOM_DPL_ID__;
    const scoped = typeof build === "string" && build.length > 0 && name === tracker + "@" + build;
    if (name !== tracker && !scoped) return;
    if (!isSiteWorker(args[0], "/workers/eucalyptus-unified.shared-worker.v1.js", "EUCALYPTUS_UNIFIED")) return;
    const connected = watchSource("worker");
    worker.port.addEventListener("message", event => {
      const message = event.data;
      if (message?.kind === "status") {
        connected(message.state === "open");
      } else if (message?.kind === "frame") {
        connected(true); // Earlier builds can send a frame before any status.
        if (lists.size) acceptFrame(message.text);
      }
    });
    worker.port.addEventListener("close", () => connected(false));
    worker.addEventListener("error", () => connected(false));
  }

  function listenToSocket(socket) {
    const url = new URL(socket.url);
    if (url.origin !== "wss://eucalyptus-unified.axiom.trade" || url.pathname !== "/ws") return;
    const connected = watchSource("socket");
    socket.addEventListener("open", () => connected(true));
    socket.addEventListener("close", () => connected(false));
    socket.addEventListener("error", () => connected(false));
    socket.addEventListener("message", event => {
      if (lists.size) acceptFrame(event.data);
    });
  }

  function observeConstructor(name, attach) {
    const original = window[name];
    if (typeof original !== "function") return;
    window[name] = new Proxy(original, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(target, args, newTarget);
        // A change in the site's tracker must never break the site's connection.
        try { attach(instance, args); } catch { /* unsupported transport */ }
        return instance;
      }
    });
  }

  observeConstructor("SharedWorker", listenToWorker);
  observeConstructor("Worker", developers.attach);
  observeConstructor("WebSocket", listenToSocket);
  document.dispatchEvent(new Event("pulse-signals:ready"));
})();
