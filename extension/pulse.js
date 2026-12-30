(() => {
  "use strict";
  const api = globalThis.browser ?? chrome;
  const rowAttr = "data-pulse-token-address";
  const addresses = { sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, base: /^0x[0-9a-f]{40}$/i };
  const pending = new Map();
  const seen = new Map();
  const activeBadges = new Map();
  const walletPort = document.createElement("span");
  const tabSession = crypto.randomUUID();
  let accountEpoch = 0;
  let popupView, viewExpiry;
  const scope = () => tabSession + ":" + accountEpoch;
  function forgetView() {
    clearTimeout(viewExpiry);
    popupView = undefined;
  }
  let listRevision = 0;
  let muted = new Set();
  const tradeKey = trade => trade.wallet ? PulseSettings.walletKey(trade.chain, trade.wallet) : null;
  let watchingGroups = false;
  let groupState = "closed";
  let settings = null;
  let route = "";
  let selected = new Set();
  let state = { source: "", chains: [] };
  let running = false;
  let parked = false;
  let frame = 0;
  let devsChanged = false;
  let retry = 0;

  const keyOf = (value, chain) => chain === "base" ? value.toLowerCase() : value;
  const onPulse = () => /^(?:\/[a-z]{2}(?:-[a-z]+)?)?\/pulse\/?$/i.test(location.pathname);
  const onToken = () => /^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:meme|t|token|pair)\/[^/]+\/?$/i.test(location.pathname);
  const observe = () => document.dispatchEvent(new CustomEvent("pulse-signals:observe", {
    detail: running ? [...selected].filter(chain => Object.hasOwn(addresses, chain)).join(",") : parked ? "park" : ""
  }));

  function selectedChains() {
    const params = new URLSearchParams(location.search);
    const chains = params.get("pulseChains") || params.get("chains") || params.get("chain") || "sol";
    return new Set(chains.toLowerCase().split(",").map(chain => chain === "sol-v2" ? "sol" : chain));
  }

  function bindWallets() {
    // Chromium serializes CustomEvent.detail between worlds, losing DOM nodes.
    // relatedTarget preserves the detached node without attaching it to the UI.
    const request = new FocusEvent("pulse-signals:bind", { relatedTarget: walletPort, cancelable: true });
    if (!document.dispatchEvent(request)) {
      document.removeEventListener("pulse-signals:ready", bindWallets);
      if (typeof PulseCards !== "undefined") PulseCards.bindDevelopers?.(walletPort);
      if (watchingGroups) watchGroups(true);
    }
  }

  function watchGroups(on) {
    watchingGroups = on;
    walletPort.dispatchEvent(new CustomEvent("watch-activity", { detail: on ? "on" : "off" }));
    if (!on) {
      for (const [id, entry] of pending) if (entry.trade.group) pending.delete(id);
      for (const [row, badge] of activeBadges) if (badge.group) dropBadge(row);
    }
  }

  function walletSnapshot() {
    let snapshot;
    const receiveRows = event => {
      if (typeof event.detail !== "string" || event.detail.length > 8_000_000) return;
      try {
        const data = JSON.parse(event.detail);
        if (!Array.isArray(data?.rows) || !Array.isArray(data.groups)) return;
        const walletGroups = data.groups.slice(0, 128).filter(group => group && selected.has(group.chain) &&
          Number.isSafeInteger(group.id) && typeof group.name === "string" && group.name.length <= 80 &&
          typeof group.emoji === "string" && group.emoji.length <= 32)
          .map(({ chain, id, name, emoji }) => ({ chain, id, name, emoji }));
        const wallets = data.rows.filter(row => row && selected.has(row.chain) && Object.hasOwn(addresses, row.chain) &&
          typeof row.address === "string" && addresses[row.chain].test(row.address) &&
          typeof row.name === "string" && row.name.length <= 80 && typeof row.emoji === "string" && row.emoji.length <= 32)
          .map(({ chain, address, name, emoji, ids }) => ({ chain, address, name, emoji,
            ids: Array.isArray(ids) ? ids.slice(0, 64).filter(Number.isSafeInteger) : [] }));
        snapshot = { wallets, walletGroups };
      } catch { /* Invalid page data. */ }
    };
    walletPort.addEventListener("wallet-rows", receiveRows, { once: true });
    walletPort.dispatchEvent(new Event("read-wallets"));
    walletPort.removeEventListener("wallet-rows", receiveRows);
    return snapshot;
  }

  function requestPaint() {
    if (running && (pending.size || devsChanged) && !frame) frame = requestAnimationFrame(paint);
  }

  function dropBadge(row) {
    const active = activeBadges.get(row);
    if (!active) return;
    active.watch.disconnect();
    clearTimeout(active.timer);
    active.layer.remove();
    activeBadges.delete(row);
  }

  // Only signal a wake-up. The worker checks its daily cache first and
  // never gets a tab address, wallet or trade in the request payload.
  let nextWake = 0;
  function wakeUpdates() {
    if (!running || document.hidden || !onPulse() || Date.now() < nextWake) return;
    nextWake = Date.now() + 3600000;
    api.runtime.sendMessage({ type: "apfx-check-release" }).catch(() => {});
  }
  setInterval(wakeUpdates, 3600000);

  function reconcile() {
    const next = location.pathname + location.search;
    const pulse = onPulse();
    const active = Boolean(settings?.enabled && !document.hidden && pulse);
    const hold = Boolean(settings?.enabled && !active && (pulse || onToken()));
    const chains = selectedChains();
    const groups = active && settings.groupAlerts;
    if (groups !== watchingGroups) watchGroups(groups);
    // A previous unpacked manifest can still inject pulse.js without cards.js
    // until the user reloads the extension from the update prompt.
    if (typeof PulseCards !== "undefined") PulseCards.configure(settings, pulse, chains, hold);
    if (meterRun && (next !== route || document.hidden || !settings?.devMeter || running && !settings.enabled)) stopMeterTest();
    if (next !== route || document.hidden || !settings?.realVolume || running && !settings.enabled) stopVolumeTest();
    if (next === route && running === active && parked === hold) return;
    route = next;
    running = active;
    parked = hold;
    if (!hold) selected = chains;
    cancelAnimationFrame(frame);
    clearTimeout(retry);
    frame = retry = 0;
    devsChanged = false;
    pending.clear();
    if (!hold && !active) { seen.clear(); forgetView(); }
    for (const row of activeBadges.keys()) dropBadge(row);
    observe();
    if (active) wakeUpdates();
  }

  function receive(event, group = false) {
    if (group && !watchingGroups) return;
    if (!running || document.hidden || !onPulse() || typeof event.detail !== "string" || event.detail.length > 2_000_000) return;
    let trades;
    try { trades = JSON.parse(event.detail); } catch { return; }
    if (!Array.isArray(trades)) return;
    const now = Date.now();
    for (const [id, at] of seen) {
      if (now - at < 25_000) break;
      seen.delete(id);
    }
    for (const trade of trades) {
      if (!selected.has(trade?.chain) || !Object.hasOwn(addresses, trade.chain)) continue;
      if (typeof trade.wallet !== "string" || typeof trade.token !== "string" || typeof trade.pair !== "string") continue;
      if (typeof trade.name !== "string" || trade.name.length > 80 || typeof trade.emoji !== "string" || trade.emoji.length > 32) continue;
      if (!addresses[trade.chain].test(trade.token)) continue;
      if (!addresses[trade.chain].test(trade.wallet)) {
        if (!group) continue;
        trade.wallet = ""; // group activity can hide the member's public address
      }
      if (!["buy", "sell"].includes(trade.side) || typeof trade.signature !== "string" || trade.signature.length > 100) continue;
      if (!Number.isFinite(trade.timestamp) || Math.abs(now - trade.timestamp) > 20_000) continue;
      trade.group = group;
      if (group && !trade.name) trade.name = PulseSettings.cardText(settings.language, "group");
      trade.wallet = keyOf(trade.wallet, trade.chain);
      trade.token = keyOf(trade.token, trade.chain);
      // The group and the tracker can report the same fill in either order.
      // Keep separate tracker legs while suppressing cross-source echoes.
      const fill = [trade.chain, trade.signature, trade.token, trade.side].join("|");
      const id = group ? "group|" + fill : [fill, trade.wallet, trade.leg, trade.outer].join("|");
      if (seen.has(id) || seen.has((group ? "tracker|" : "group|") + fill)) continue;
      // The two Solana streams number instructions differently. Keep the
      // first stream for this wallet and swap, including its distinct legs.
      if (!group && trade.chain === "sol" && (trade.stream === 0 || trade.stream === 8)) {
        const prefix = "stream|" + fill + "|" + trade.wallet + "|";
        if (seen.has(prefix + (trade.stream === 0 ? 8 : 0))) continue;
        if (!seen.has(prefix + trade.stream)) seen.set(prefix + trade.stream, now);
      }
      seen.set(id, now);
      if (!group && !seen.has("tracker|" + fill)) seen.set("tracker|" + fill, now);
      while (seen.size > 8192) seen.delete(seen.keys().next().value);
      if (muted.has(tradeKey(trade))) continue;
      pending.set(id, { trade, received: now });
      if (pending.size > 512) pending.delete(pending.keys().next().value);
    }
    requestPaint();
  }

  function sameChain(row, trade) {
    if (trade.chain === "sol") return true; // Solana mints don't share the EVM address format.
    const marked = row.closest("[data-chain]")?.getAttribute("data-chain");
    if (marked) return marked.toLowerCase() === trade.chain;
    if ([...selected].every(chain => chain === "sol" || chain === trade.chain)) return true;
    // On a mixed-EVM board, the same hexadecimal address can exist on two chains.
    for (const link of row.querySelectorAll('a[href*="chain="]')) {
      let url;
      try { url = new URL(link.href); } catch { continue; }
      if (url.origin !== location.origin) continue;
      const path = /^\/(?:meme|t|token)\/(0x[\da-f]{40})\/?$/i.exec(url.pathname);
      if (path && [trade.token, trade.pair?.toLowerCase()].includes(path[1].toLowerCase())) {
        return url.searchParams.get("chain") === trade.chain;
      }
    }
    return false;
  }

  function isVisible(row, clips) {
    const bounds = row.getBoundingClientRect();
    let left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
    let top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
    if (right <= left || bottom <= top || getComputedStyle(row).visibility !== "visible") return false;
    // A virtual row may be inside the window but outside its scrollport.
    // The common case needs just one hit test. A partially clipped row or
    // a menu over its center still counts if any of the row remains visible.
    if (row.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return true;
    for (let node = row.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      if (!clips.has(node)) {
        const style = getComputedStyle(node);
        const x = style.overflowX !== "visible", y = style.overflowY !== "visible";
        let clip = null;
        if (x || y) {
          // The border and scrollbars are outside the scrollable viewport.
          const rect = node.getBoundingClientRect();
          const left = rect.left + node.clientLeft, top = rect.top + node.clientTop;
          clip = { x, y, left, top, right: left + node.clientWidth, bottom: top + node.clientHeight };
        }
        clips.set(node, clip);
      }
      const clip = clips.get(node);
      if (!clip) continue;
      if (clip.x) {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (clip.y) {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (right <= left || bottom <= top) return false;
    }
    return true;
  }

  function colorTrade(layer, identity) {
    if (!identity) return;
    const query = new CustomEvent("is-dev-trade", { detail: identity, cancelable: true });
    layer.toggleAttribute("data-apfx-dev-trade", !walletPort.dispatchEvent(query));
  }

  function show(row, trade, options = settings, demo = false) {
    dropBadge(row);
    const layer = PulseBadge.layer(trade, options, { demo, busy: activeBadges.size >= 6 });
    const identity = !demo && trade.wallet ? trade.chain + ":" + trade.token + ":" + trade.wallet : "";
    colorTrade(layer, identity);
    row.append(layer);
    const watch = new MutationObserver(() => {
      const address = row.getAttribute(rowAttr) || "";
      if (keyOf(address, trade.chain) !== trade.token) dropBadge(row);
    });
    watch.observe(row, { attributes: true, attributeFilter: [rowAttr] });
    const timer = setTimeout(() => dropBadge(row), options[trade.side].durationMs);
    activeBadges.set(row, { layer, watch, identity, time: trade.timestamp, timer, key: demo ? null : tradeKey(trade), group: trade.group });
  }

  function testTargets(available) {
    const targets = [];
    for (const column of ["newPairs", "finalStretch", "migrated"]) {
      const candidates = [];
      const selector = '[data-perf-id="pulse-' + column + '"] [' + rowAttr + ']';
      for (const row of document.querySelectorAll(selector)) {
        if (!available(row)) continue;
        const rect = row.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (rect.width && rect.height && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight) {
          candidates.push({ row, x, y });
        }
      }
      candidates.sort((a, b) => a.y - b.y);
      let count = 0;
      for (const { row, x, y } of candidates) {
        // Virtualized lists mount extra rows above and below their scrollport.
        if (!row.contains(document.elementFromPoint(x, y))) continue;
        targets.push(row);
        if (++count === 3) break;
      }
    }
    return targets;
  }

  // No tracker, price feed, history, or trade state is involved. Use the live
  // layout code on disposable owners and yield each row to real data at once.
  const liveMeter = "[data-apfx-dev]:not([data-apfx-meter-test]),[data-apfx-sides]:not([data-apfx-meter-test])";
  let meterRun;
  function stopMeterTest() {
    if (!meterRun) return;
    clearTimeout(meterRun.end);
    clearInterval(meterRun.step);
    meterRun.watch.disconnect();
    const report = meterRun.report;
    for (const owner of meterRun.items.values()) PulseDevMeter.destroy(owner);
    meterRun = null;
    report?.();
  }

  function drawMeterTest(run) {
    const reading = PulseDevMeter.sample(run.transient ? 1500 : run.start == null ? 0 : performance.now() - run.start);
    for (const [row, owner] of run.items) {
      if (!row.isConnected || row.getAttribute(rowAttr) !== owner.token || row.querySelector(liveMeter)) {
        PulseDevMeter.destroy(owner);
        run.items.delete(row);
        continue;
      }
      PulseDevMeter.render(owner, reading, run.options);
    }
  }

  function testMeters(options, reply, transient = false) {
    stopMeterTest();
    if (!onPulse() || document.hidden || typeof PulseDevMeter === "undefined") {
      reply({ pulse: false, count: 0 });
      return;
    }
    const run = meterRun = { items: new Map(), options, transient };
    const targets = testTargets(row => !row.querySelector(liveMeter));
    run.watch = new MutationObserver(changes => {
      for (const { target } of changes) {
        const owner = run.items.get(target);
        if (!owner || target.isConnected && target.getAttribute(rowAttr) === owner.token &&
            !target.querySelector(liveMeter) && owner.meter?.el?.isConnected) continue;
        PulseDevMeter.destroy(owner);
        run.items.delete(target);
      }
    });
    targets.forEach(row => {
      run.items.set(row, { row, token: row.getAttribute(rowAttr),
        testLabel: PulseSettings.cardText(options.language, "test") });
      run.watch.observe(row, { attributes: true, attributeFilter: [rowAttr], childList: true });
    });
    drawMeterTest(run);
    // Wait for the first layout before starting the 10 s clock. A timer can
    // otherwise fire before the first animation frame on a throttled board.
    const expire = () => { if (meterRun === run) stopMeterTest(); };
    run.end = setTimeout(expire, 2500);
    run.report = () => {
      if (!run.report) return;
      run.report = null;
      const count = meterRun === run ? [...run.items.values()].filter(owner =>
        owner.row.isConnected && owner.meter?.dev?.el.hidden === false && owner.meter?.sides?.el.hidden === false).length : 0;
      if (count) {
        clearTimeout(run.end);
        run.start = performance.now();
        run.until = Date.now() + PulseDevMeter.testMs;
        if (!transient) run.step = setInterval(() => drawMeterTest(run), 500);
        run.end = setTimeout(expire, PulseDevMeter.testMs);
      }
      reply({ pulse: true, count, meterUntil: run.until || 0, version: PulseSettings.version });
      if (!count) expire();
    };
    requestAnimationFrame(run.report);
  }

  // Sample amounts never enter the trade ledger. A real reading or a
  // recycled card always wins, including during an editor drag.
  const liveVolume = "[data-apfx-real-v]:not([data-apfx-real-test])";
  let volumeRun, volumeReset;
  function stopVolumeTest() {
    if (volumeReset) {
      clearTimeout(volumeReset);
      volumeReset = 0;
      PulseCards.previewVolume();
    }
    if (!volumeRun) return;
    clearTimeout(volumeRun.end);
    volumeRun.watch.disconnect();
    for (const owner of volumeRun.items.values()) PulseCards.dropVolume(owner);
    volumeRun = null;
  }

  function drawVolumeTest(options) {
    const run = volumeRun;
    if (!run) return;
    for (const [row, owner] of run.items) {
      if (!row.isConnected || row.getAttribute(rowAttr) !== owner.address || row.querySelector(liveVolume)) {
        PulseCards.dropVolume(owner);
        run.items.delete(row);
      } else PulseCards.showVolume(owner, null, options);
    }
  }

  function startVolumeTest(options, transient = false) {
    const run = volumeRun = { items: new Map(), transient, until: Date.now() + 10000 };
    run.watch = new MutationObserver(records => {
      for (const { target } of records) {
        const owner = run.items.get(target);
        if (!owner || target.isConnected && target.getAttribute(rowAttr) === owner.address &&
            !target.querySelector(liveVolume) && owner.real?.el.isConnected) continue;
        PulseCards.dropVolume(owner);
        run.items.delete(target);
      }
    });
    for (const row of testTargets(row => addresses.sol.test(row.getAttribute(rowAttr)) && !row.querySelector(liveVolume))) {
      run.items.set(row, { row, address: row.getAttribute(rowAttr), testLabel: PulseSettings.cardText(options.language, "test") });
      run.watch.observe(row, { attributes: true, attributeFilter: [rowAttr], childList: true });
    }
    drawVolumeTest(options);
    if (!transient) run.end = setTimeout(stopVolumeTest, 10000);
    return run;
  }

  // Preview gestures are silent. A real fill or a recycled row wins immediately.
  let layoutReset;
  function previewLayout({ target, placement, done }) {
    if (!settings || !onPulse() || document.hidden) return;
    if (target === "volume" && settings.realVolume) {
      PulseCards.previewVolume(PulseSettings.placement(placement, PulseSettings.volumeHome));
      if (!volumeRun) startVolumeTest(settings, true);
      else drawVolumeTest(settings);
      clearTimeout(volumeReset);
      volumeReset = setTimeout(() => {
        volumeReset = 0;
        PulseCards.previewVolume();
        if (volumeRun?.transient) stopVolumeTest();
        else drawVolumeTest(settings);
      }, done ? 1800 : 3500);
      return;
    }
    if (target === "meter" && settings.devMeter) {
      const next = PulseSettings.placement(placement, PulseSettings.devHome);
      const options = { ...settings, devPlacement: next };
      if (!meterRun) testMeters(options, () => {}, true);
      else {
        meterRun.options = options;
        drawMeterTest(meterRun);
      }
      PulseCards.previewPlacement(next);
      clearTimeout(layoutReset);
      layoutReset = setTimeout(() => {
        PulseCards.previewPlacement();
        if (meterRun?.transient) stopMeterTest();
        else if (meterRun) { meterRun.options = settings; drawMeterTest(meterRun); }
      }, done ? 1800 : 3500);
      return;
    }
    if (!PulseSettings.sides.includes(target) || !settings[target].durationMs) return;
    const next = PulseSettings.placement(placement);
    if (![...activeBadges.values()].some(b => !b.time && b.layer.dataset.side === target)) {
      testCards(target, { ...settings, sound: false, [target]: { ...settings[target], placement: next } });
    }
    for (const [row, badge] of activeBadges) {
      if (badge.layer.dataset.side !== target) continue;
      PulseBadge.place(badge.layer, next);
      if (badge.time) continue;
      badge.layer.setAttribute("data-still", "");
      clearTimeout(badge.timer);
      badge.timer = setTimeout(() => dropBadge(row), done ? 1600 : 3500);
    }
  }

  function testCards(side, options) {
    if (!onPulse() || document.hidden) return { pulse: false, count: 0 };
    const targets = testTargets(row => !(activeBadges.get(row)?.time > 0));
    const chains = [...selectedChains()].filter(chain => chain !== "sol");
    for (const [row, active] of activeBadges) {
      if (active.time === 0) dropBadge(row);
    }
    const visual = options[side].durationMs > 0;
    let sampleIndex = side === "buy" ? 0 : 1;
    for (const row of visual ? targets : []) {
      const trade = PulseBadge.example(side, sampleIndex++);
      const token = row.getAttribute(rowAttr);
      const evm = addresses.base.test(token);
      trade.chain = row.closest("[data-chain]")?.getAttribute("data-chain") ||
        (evm ? (chains.length === 1 ? chains[0] : "") : addresses.sol.test(token) ? "sol" : "");
      if (!["sol", "base", "eth"].includes(trade.chain)) delete trade.amount;
      trade.token = keyOf(token, trade.chain);
      show(row, trade, options, true);
    }
    if (targets.length && options.sound) api.runtime.sendMessage({ type: "apfx-play", side, demo: true }).catch(() => {});
    return { pulse: true, count: targets.length, visual, sound: options.sound, effect: options[side].effect, version: PulseSettings.version };
  }

  function indexCards() {
    const cards = new Map();
    for (const row of document.querySelectorAll("[" + rowAttr + "]")) {
      const raw = row.getAttribute(rowAttr);
      const address = /^0x/i.test(raw) ? raw.toLowerCase() : raw;
      if (!cards.has(address)) cards.set(address, []);
      cards.get(address).push(row);
    }
    return cards;
  }

  function paint() {
    frame = 0;
    if (!running || !onPulse() || document.hidden) return;
    const now = Date.now();
    let cards;
    let retryCards = false;
    const visible = new Map();
    const clips = new Map();
    const winners = new Map();
    let newest;
    for (const [id, entry] of pending) {
      const { trade } = entry;
      if (now - entry.received > 850) { pending.delete(id); continue; }
      cards ??= indexCards();
      let shown = false;
      for (const row of cards.get(trade.token) ?? []) {
        if (!sameChain(row, trade)) continue;
        if (!visible.has(row)) visible.set(row, isVisible(row, clips));
        if (!visible.get(row)) continue;
        shown = true;
        if (trade.timestamp < (activeBadges.get(row)?.time ?? 0)) continue;
        if (!newest || trade.timestamp >= newest.timestamp) newest = trade;
        if (settings[trade.side].durationMs > 0 && trade.timestamp >= (winners.get(row)?.timestamp ?? 0)) {
          winners.set(row, trade);
        }
      }
      if (shown || now - entry.received >= 650) pending.delete(id);
      else retryCards = true;
    }
    // Finish all layout reads before DOM writes, even for a burst on a single mint.
    if (devsChanged) {
      devsChanged = false;
      for (const [row, badge] of activeBadges) {
        if (!winners.has(row)) colorTrade(badge.layer, badge.identity);
      }
    }
    for (const [row, trade] of winners) show(row, trade);
    if (newest && settings.sound) {
      api.runtime.sendMessage({ type: "apfx-play", side: newest.side, walletKey: tradeKey(newest), group: newest.group }).catch(() => {});
    }
    if (retryCards && !retry) retry = setTimeout(() => { retry = 0; requestPaint(); }, 180);
  }

  document.addEventListener("pulse-signals:trades", receive);
  walletPort.addEventListener("dev-identities-changed", () => {
    // A late developer field should only recolor an existing badge, never
    // replay the animation or sound, or extend the expiry timer.
    if (!running || !activeBadges.size) return;
    devsChanged = true;
    requestPaint();
  });
  walletPort.addEventListener("activity-state", event => {
    if (["ready", "filtered", "closed"].includes(event.detail)) groupState = event.detail;
  });
  walletPort.addEventListener("activity-tx", event => receive(event, true));
  document.addEventListener("pulse-signals:ready", bindWallets, { once: true });
  bindWallets();
  if (typeof PulsePresetTab === "function") {
    const pause = until => {
      if (until > Date.now()) walletPort.dispatchEvent(new CustomEvent("pause-sol", { detail: String(until) }));
    };
    PulsePresetTab(rows => {
      if (running && selected.has("sol")) {
        walletPort.dispatchEvent(new CustomEvent("sync-sol", { detail: JSON.stringify(rows) }));
      }
    }, pause);
    api.storage.local.get("solKolRetryAt").then(data => pause(data.solKolRetryAt)).catch(() => {});
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      pause(changes.solKolRetryAt?.newValue);
      if (parked && (changes.solKolReceipts || changes.solDevReceipts)) walletPort.dispatchEvent(new Event("invalidate-sol"));
    });
  }
  document.addEventListener("pulse-signals:ready", observe);
  document.addEventListener("pulse-signals:state", event => {
    if (typeof event.detail !== "string" || event.detail.length > 1000) return;
    try {
      const next = JSON.parse(event.detail);
      if (["worker", "socket", ""].includes(next.source) && Array.isArray(next.chains)) {
        state = { source: next.source, chains: next.chains, heldUntil: next.heldUntil };
        listRevision = Number.isSafeInteger(next.membership) ? next.membership : listRevision + 1;
        if (!state.chains.length || state.chains.some(c => ["auth", "denied"].includes(c.error))) {
          seen.clear();
          forgetView();
        }
      }
    } catch { /* malformed page event */ }
  });
  document.addEventListener("pulse-signals:session", () => {
    stopMeterTest();
    stopVolumeTest();
    accountEpoch++;
    forgetView();
    pending.clear();
    seen.clear();
    for (const row of activeBadges.keys()) dropBadge(row);
  });
  document.addEventListener("visibilitychange", reconcile);
  window.addEventListener("pageshow", reconcile);
  window.addEventListener("popstate", reconcile);
  if (window.navigation) window.navigation.addEventListener("currententrychange", reconcile);
  else setInterval(reconcile, 1000);

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message?.type === "apfx-wallet-view" && sender.url === api.runtime.getURL("popup.html")) {
      if (message.scope === scope() && (running || parked) && state.chains.some(c => c.count != null)) {
        // A native popup is recreated on every open. Keep its position only
        // in this document. Do not store the search text or any wallet data.
        forgetView();
        popupView = { top: message.top, expanded: message.expanded, expires: Date.now() + 45_000 };
        viewExpiry = setTimeout(forgetView, 45_000);
      }
      reply(true);
      return;
    }
    if (message?.type === "apfx-status") {
      const cached = parked && state.heldUntil > Date.now() && state.chains.some(c => c.count != null);
      const presetPage = !document.hidden && (onPulse() || /^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?trackers\/?$/i.test(location.pathname));
      const info = { pulse: onPulse(), cached, presetPage, scope: scope(),
        version: PulseSettings.version, groupState, ...state };
      if (meterRun && !meterRun.transient) {
        info.meterUntil = meterRun.until;
        info.meterCount = meterRun.items.size;
      }
      if (volumeRun && !volumeRun.transient) {
        info.volumeUntil = volumeRun.until;
        info.volumeCount = volumeRun.items.size;
      }
      if (message.resume && popupView?.expires > Date.now() && sender.url === api.runtime.getURL("popup.html")) {
        info.walletTop = popupView.top;
        info.kolExpanded = popupView.expanded;
        forgetView();
      }
      if ((info.pulse && running || cached) && typeof message.walletsSince === "string") {
        info.walletVersion = tabSession + ":" + listRevision;
        if (!document.hidden && message.walletsSince !== info.walletVersion) Object.assign(info, walletSnapshot());
      }
      reply(info);
    }
    if (message?.type === "apfx-layout" && message.version === PulseSettings.version) {
      previewLayout(message);
      reply(true);
      return;
    }
    if (message?.type === "apfx-volume-test") {
      if (message.version !== PulseSettings.version) { reply({ stale: true }); return; }
      const stopped = !!volumeRun && !volumeRun.transient;
      stopVolumeTest();
      const pulse = onPulse() && !document.hidden;
      if (stopped || !pulse) {
        reply({ pulse, stopped, count: 0, version: PulseSettings.version });
        return;
      }
      const run = startVolumeTest(PulseSettings.read(message.preview));
      requestAnimationFrame(() => {
        const count = [...run.items.values()].filter(owner => owner.real?.visible).length;
        if (!count && volumeRun === run) stopVolumeTest();
        reply({ pulse, count, volumeUntil: count ? run.until : 0, version: PulseSettings.version });
      });
      return true;
    }
    if (message?.type === "apfx-meter-test") {
      if (message.version !== PulseSettings.version) { reply({ stale: true }); return; }
      if (meterRun && !meterRun.transient) {
        stopMeterTest();
        reply({ pulse: onPulse(), stopped: true, count: 0, version: PulseSettings.version });
        return;
      }
      testMeters(PulseSettings.read(message.preview), reply);
      return true;
    }
    if (message?.type === "apfx-test" && ["buy", "sell"].includes(message.side)) {
      if (message.version !== PulseSettings.version) { reply({ stale: true }); return; }
      const options = PulseSettings.read(message.preview);
      reply(testCards(message.side, options));
    }
  });
  PulseSettings.watch([...PulseSettings.keys, "mutedWallets"], (saved, changes) => {
    if (!settings || changes.includes("mutedWallets")) {
      muted = PulseSettings.muted(saved);
      for (const [id, entry] of pending) if (muted.has(tradeKey(entry.trade))) pending.delete(id);
      for (const [row, badge] of activeBadges) if (badge.key && muted.has(badge.key)) dropBadge(row);
      if (changes.length === 1 && settings) return;
    }
    settings = PulseSettings.read(saved);
    reconcile();
    if (volumeRun && changes.some(key => ["volumePlacement", "volumeColor"].includes(key))) drawVolumeTest(settings);
    if (meterRun && changes.some(key => ["devPlacement", "devStyle", "fullMotion"].includes(key))) {
      meterRun.options = settings;
      drawMeterTest(meterRun);
    }
  });
})();
