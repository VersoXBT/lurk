(() => {
  "use strict";
  const api = globalThis.browser ?? chrome;
  const el = id => document.getElementById(id);
  const toggles = ["enabled", "sound", "showEmoji", "showName", "showAmount", "fullMotion",
    "markLaunches", "showQuote", "showTextChanges", "migrationGlow", "migrationSound", "groupAlerts", "devMeter", "realVolume"];
  const params = new URLSearchParams(location.search);
  const inPanel = params.has("panel");
  const detached = inPanel && /^\d+$/.test(params.get("sourceWindow"));
  document.documentElement.dataset.surface = inPanel ? "panel" : "popup";
  const sections = ["trades", "feed", "wallets", "help"];
  let section = "trades";
  let windowId;
  const reloadKey = "extensionReloadTarget";
  let settings = PulseSettings.read();
  let side = "buy";
  const clips = {};
  let importId = 0;
  let statusId = 0;
  let resume = !inPanel, lastPage, walletTop;
  let migrationTimer;
  let pendingWrite = Promise.resolve();
  let release = {};
  const t = (key, value) => PulseMessages.text(settings.language, key, value);
  const seconds = value => value.toLocaleString(settings.language, { maximumFractionDigits: 2 }) +
    (settings.language === "ru" ? " с" : " s");
  // A detached panel follows the selected tab in its original browser window.
  const activeTabs = () => api.tabs.query(detached ? { active: true, windowId } : { active: true, currentWindow: true });
  const wallets = PulseWallets(t, () => void status(), activeTabs);
  window.addEventListener("pagehide", () => {
    if (inPanel || section !== "wallets" || !lastPage || !wallets.revision) return;
    const top = el("wallet-search").value ? 0 : el("wallet-list").scrollTop;
    api.tabs.sendMessage(lastPage.id, { type: "apfx-wallet-view", scope: lastPage.scope, top,
      expanded: wallets.expanded }).catch(() => {});
  });
  // Coalesce pointer events, and never enqueue a backlog behind a slow tab.
  let layoutFrame = 0, sending = false, queuedLayout;
  function sendLayout(target, placement, done) {
    queuedLayout = { type: "apfx-layout", version: PulseSettings.version, target, placement, done };
    if (!sending && !layoutFrame) {
      if (done) void flushLayout();
      else layoutFrame = requestAnimationFrame(flushLayout);
    }
  }
  async function flushLayout() {
    layoutFrame = 0;
    sending = true;
    try {
      const id = lastPage?.id ?? (await activeTabs())[0]?.id;
      const update = queuedLayout;
      queuedLayout = null;
      if (id != null) await api.tabs.sendMessage(id, update);
    } catch { queuedLayout = null; /* The editor also works without a Pulse tab. */ }
    finally {
      sending = false;
      if (queuedLayout) layoutFrame = requestAnimationFrame(flushLayout);
    }
  }
  const placement = PulsePlacement(value => saveField("placement", value), "", undefined,
    (value, done) => sendLayout(side, value, done));
  const picker = PulsePicker({
    t,
    audition(id, value) {
      if (id === "effect") return preview(true, value);
      return PulseAudio.play(clips[side], side, value, null, settings[side].volume);
    },
    restore(id) {
      if (id === "effect") preview();
      else PulseAudio.stop();
    }
  });

  function localize() {
    picker.close();
    document.documentElement.lang = settings.language;
    el("language").value = settings.language;
    for (const [kind, state] of Object.entries(feedTests)) showTest(kind, state.until, state.count);
    el("language-code").textContent = settings.language.toUpperCase();
    for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
    for (const node of document.querySelectorAll("[data-aria]")) node.setAttribute("aria-label", t(node.dataset.aria));
    for (const node of document.querySelectorAll("[data-tip]")) {
      node.title = t(node.dataset.tip);
      node.setAttribute("aria-label", node.title);
    }
    el("effect").replaceChildren();
    for (const [label, entries] of Object.entries(PulseSettings.effects)) {
      const group = document.createElement("optgroup");
      group.label = t(label);
      for (const id of entries) group.append(new Option(t(id), id));
      el("effect").append(group);
    }
    el("sound-preset").replaceChildren();
    const groups = new Map();
    for (const [id, preset] of Object.entries(PulseSettings.sounds)) {
      const name = (id === "hit" ? PulseSettings.sounds.stone?.group : preset.group) ?? "signals";
      if (!groups.has(name)) {
        const group = document.createElement("optgroup");
        group.label = t(name);
        groups.set(name, group);
        el("sound-preset").append(group);
      }
      groups.get(name).append(new Option(t(PulseMessages.soundKey(id)), id));
    }
    wallets.translate();
    showRelease();
  }

  function showRelease() {
    const newer = release.available && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(release.available);
    el("new-release").hidden = !newer;
    el("release-title").textContent = newer ? t("newVersion", release.available) : "";
    el("update-result").textContent = el("check-now").disabled ? t("checkPending") :
      release.failed ? t("checkFailed") : newer ? t("newVersion", release.available) :
      release.checked ? t("checkOk") : !el("auto-check").checked ? t("checkOff") : "";
  }

  async function checkRelease(manual = false) {
    if (el("check-now").disabled) return;
    el("check-now").disabled = true;
    showRelease();
    try {
      release = await api.runtime.sendMessage({ type: "apfx-check-release", manual }) || { failed: true };
    } catch { release = { ...release, failed: true }; }
    el("check-now").disabled = false;
    showRelease();
  }

  function setupUpdates(automatic) {
    const toggle = el("auto-check");
    toggle.checked = automatic !== false;
    el("check-now").addEventListener("click", () => void checkRelease(true));
    toggle.addEventListener("change", async () => {
      try { await api.storage.local.set({ automaticChecks: toggle.checked }); }
      catch { toggle.checked = !toggle.checked; el("update-result").textContent = t("saveError"); }
    });
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.automaticChecks) toggle.checked = changes.automaticChecks.newValue !== false;
      if (changes.automaticChecks || changes.releaseCheck) void checkRelease();
    });
    void checkRelease();
    if (inPanel) setInterval(() => void checkRelease(), 3600000);
  }

  function saveValues(values) {
    pendingWrite = api.storage.local.set(values);
    pendingWrite.catch(() => { el("test-status").textContent = t("saveError"); });
    return pendingWrite;
  }

  function saveField(field, value) {
    settings[side][field] = value;
    return saveValues({ [side + "." + field]: value });
  }

  function preview(animate = false, trial = "") {
    const box = el("sample");
    const profile = settings[side];
    const options = trial ? { ...settings, [side]: { ...profile, effect: trial, durationMs: profile.durationMs || 1650 } } : settings;
    el("replay").disabled = !settings[side].durationMs && !settings.sound;
    if (options[side].durationMs === 0) {
      placement.bind(null);
      box.textContent = t("noVisual");
      return;
    }
    const layer = PulseBadge.layer(PulseBadge.example(side), options);
    if (animate) {
      layer.querySelector(".apfx-chip").addEventListener("animationend", () => layer.setAttribute("data-still", ""), { once: true });
    } else layer.setAttribute("data-still", "");
    box.replaceChildren(layer);
    placement.bind(trial ? null : layer, profile.placement);
  }

  const feedTests = { meter: {}, volume: {} };
  function showTest(kind, until = 0, count = 0) {
    const state = feedTests[kind];
    clearTimeout(state.timer);
    const active = until > Date.now();
    state.until = active ? until : 0;
    state.count = active ? count : 0;
    const button = el(kind + "-test");
    button.setAttribute("aria-pressed", String(active));
    button.querySelector("span").textContent = t(active ? "hideTest" : "test");
    el(kind + "-test-status").textContent = t(active && count ? "meterTestLive" : kind + "TestHint", count);
    if (active) state.timer = setTimeout(() => showTest(kind), until - Date.now());
  }
  async function testOnPulse(kind) {
    const button = el(kind ? kind + "-test" : "test");
    const result = el(button.id + "-status");
    if (kind) showTest(kind, feedTests[kind].until, feedTests[kind].count);
    const target = side;
    const profile = settings[target];
    const snapshot = kind === "volume" ? {
      volumePlacement: settings.volumePlacement, volumeColor: settings.volumeColor, language: settings.language
    } : kind === "meter" ? {
      devPlacement: settings.devPlacement, devStyle: settings.devStyle,
      language: settings.language, fullMotion: settings.fullMotion
    } : {
      language: settings.language,
      [target + ".effect"]: profile.effect, [target + ".durationMs"]: profile.durationMs,
      [target + ".placement"]: profile.placement,
      showEmoji: settings.showEmoji, showName: settings.showName, showAmount: settings.showAmount, sound: settings.sound && profile.volume > 0
    };
    button.disabled = true;
    try {
      await pendingWrite;
      const [tab] = await activeTabs();
      const page = await api.tabs.sendMessage(tab.id, { type: "apfx-status" });
      if (!page?.pulse) { result.textContent = t("testOpen"); return; }
      if (page.version !== PulseSettings.version) { result.textContent = t("refresh"); return; }
      const info = await api.tabs.sendMessage(tab.id, {
        type: kind ? "apfx-" + kind + "-test" : "apfx-test", target: kind, side: target,
        version: PulseSettings.version, preview: snapshot
      });
      if (!info?.pulse) result.textContent = info?.stale ? t("refresh") : t("testOpen");
      else if (info.version !== PulseSettings.version) result.textContent = t("refresh");
      else if (kind) {
        showTest(kind, info[kind + "Until"], info.count);
        if (!info.count && !info.stopped) {
          result.textContent = t("meterTestEmpty");
          feedTests[kind].timer = setTimeout(() => showTest(kind), 2200);
        } else if (info.count && kind === "meter") devPreview();
      }
      else if (info.effect !== snapshot[target + ".effect"]) result.textContent = t("testFailed");
      else if (!info.count) result.textContent = t("noCards");
      else if (!info.visual) result.textContent = info.sound ? t("justSound") : t("bothOff");
      else result.textContent = t("tested", info.count);
    } catch { result.textContent = t("notConnected"); }
    finally { button.disabled = false; }
  }

  async function status() {
    const version = ++statusId;
    let message = t("open");
    let state = "";
    let snapshot;
    let context;
    if (!settings.enabled) message = t("disabled");
    if (settings.enabled || section === "wallets") {
      try {
        const [tab] = await activeTabs();
        const request = { type: "apfx-status", resume };
        if (section === "wallets") request.walletsSince = wallets.revision;
        const info = await api.tabs.sendMessage(tab.id, request);
        if (info?.version === PulseSettings.version) context = info;
        if (resume && context && settings.enabled && section === "trades" && Number.isFinite(info.walletTop)) {
          resume = false;
          walletTop = info.walletTop;
          wallets.expanded = info.kolExpanded;
          showPanel("wallets");
          return;
        }
        if (version === statusId) lastPage = context && { id: tab.id, scope: context.scope };
        if (!settings.enabled) message = t("disabled");
        else if (info?.pulse && info.version !== PulseSettings.version) {
          message = t("refresh");
          state = "wait";
        } else if (info?.pulse || info?.cached) {
          snapshot = info;
          const failure = info.chains.find(item => item.error);
          const count = info.chains.reduce((sum, item) => sum + (item.count ?? 0), 0);
          if (!info.chains.length) message = t("network");
          else if (failure) {
            const chain = failure.chain === "sol" ? "Solana" : "Base";
            message = failure.error === "rate" ? t(failure.count == null ? "kolPaused" : "kolCached", count)
              : failure.error === "auth" ? t("login") : t("error", chain);
          } else if (info.cached) message = t("walletCached", count);
          else if (info.chains.some(item => item.count === null)) message = t("loading");
          else if (!count) message = t("empty");
          else if (!info.source) message = t("waiting", count);
          else { message = t(count === 1 ? "single" : "connected", count); state = "ok"; }
          if (!state) state = "wait";
        }
      } catch { message = t("notConnected"); }
    }
    if (version === statusId) {
      resume = false;
      for (const [kind, test] of Object.entries(feedTests)) {
        const until = context?.[kind + "Until"] || 0;
        if (!el(kind + "-test").disabled && until !== test.until) showTest(kind, until, context?.[kind + "Count"]);
      }
      el("status").textContent = message;
      el("status").dataset.state = state;
      const groups = settings.enabled && settings.groupAlerts;
      const ready = groups && snapshot?.groupState === "ready";
      const groupText = !groups ? "groupPaused" : ready ? "groupReady" :
        snapshot?.groupState === "filtered" ? "groupFiltered" : "groupClosed";
      el("group-state").textContent = t(groupText);
      el("group-state").toggleAttribute("data-connected", ready);
      if (section === "wallets") {
        wallets.update(snapshot, message, context, settings.enabled);
        if (walletTop != null && wallets.ready) {
          el("wallet-list").scrollTop = walletTop;
          walletTop = undefined;
        }
      }
    }
  }

  function reflectClip(message) {
    const clip = clips[side];
    const select = el("sound-preset");
    let custom = select.querySelector('option[value="custom"]');
    if (clip) {
      if (!custom) { custom = new Option("", "custom"); select.add(custom); }
      custom.text = clip.name;
    } else custom?.remove();
    select.value = PulseSettings.soundChoice(settings[side], clip);
    picker.sync("sound-preset");
    el("reset").hidden = select.value !== "custom";
    el("notice").textContent = message || (select.value === "custom" ? t("duration") + " · " + seconds(Math.min(clip.seconds, PulseAudio.maxSeconds)) : t("custom"));
  }

  function reflectVolume() {
    const percent = settings[side].volume + "%";
    el("volume").value = settings[side].volume;
    el("volume").style.setProperty("--fill", percent);
    el("volume").setAttribute("aria-valuetext", percent);
    el("volume-label").value = percent;
  }

  function durationLabel() {
    el("duration").style.setProperty("--fill", el("duration").valueAsNumber / 3 * 100 + "%");
    const text = seconds(el("duration").valueAsNumber);
    el("duration-label").value = text;
    el("duration").setAttribute("aria-valuetext", text);
  }

  function reflectSide(animate = false) {
    picker.close();
    el("effect").querySelector('[value="spill"]').text = t(side === "buy" ? "ink" : "spill");
    for (const action of PulseSettings.sides) el(action).setAttribute("aria-pressed", String(side === action));
    el("sound-title").textContent = side === "buy" ? t("buyAudio") : t("sellAudio");
    el("effect").value = settings[side].effect;
    picker.sync("effect");
    el("duration").value = String(settings[side].durationMs / 1000);
    el("test-status").textContent = t("testInfo");
    durationLabel();
    reflectVolume();
    reflectClip();
    preview(animate);
  }

  function finishSeries() {
    if (el("try-combo").getAttribute("aria-pressed") === "true") PulseAudio.stop();
  }

  function previewSeries() {
    const button = el("try-combo");
    if (button.getAttribute("aria-pressed") === "true") { PulseAudio.stop(); return; }
    const clip = clips[side];
    const cue = PulseSettings.soundChoice(settings[side], clip);
    PulseAudio.previewFour(clip, side, cue, n => {
      button.setAttribute("aria-pressed", String(n > 0));
      button.setAttribute("aria-label", button.title = t(n ? "stopCombo" : "tryCombo"));
      button.querySelector("span").textContent = n ? n + "/4" : "×4";
    }, () => { el("notice").textContent = t("playbackError"); }, settings[side].volume);
  }

  function showPanel(panel) {
    picker.close();
    const previous = section;
    section = sections.includes(panel) ? panel : "trades";
    for (const name of sections) {
      el(name + "-tab").setAttribute("aria-pressed", String(name === section));
      el(name + "-panel").hidden = name !== section;
    }
    el("sound").closest(".shared").hidden = section === "help" || section === "wallets";
    if (previous !== section && (previous === "wallets" || section === "wallets")) {
      if (previous === "wallets") wallets.leave();
      void status();
    }
    if (section !== "trades") PulseAudio.stop();
    else preview();
    if (section !== "feed") PulseAudio.stopMigration();
    if (previous !== section && (previous === "feed" || section === "feed")) {
      devPreview();
      volumePreview();
    }
  }

  const devSample = { row: el("dev-model") };
  const devEditor = PulsePlacement(value => {
    settings.devPlacement = value;
    return saveValues({ devPlacement: value });
  }, "dev-", PulseSettings.devHome, (value, done) => sendLayout("meter", value, done));
  const styles = document.querySelectorAll("#dev-styles button");
  let devTimer;
  function devPreview(play = true) {
    clearTimeout(devTimer);
    PulseDevMeter.destroy(devSample);
    if (section !== "feed" || !settings.devMeter) {
      devEditor.bind(null, settings.devPlacement);
      return;
    }
    devEditor.bind(el("dev-layer"), settings.devPlacement);
    const start = performance.now();
    function draw() {
      const elapsed = (performance.now() - start) % PulseDevMeter.testMs;
      const running = play && !document.hidden;
      PulseDevMeter.render(devSample, running ? PulseDevMeter.sample(elapsed) : { dev: "sample", value: 72, sides: 54 }, settings, true);
      if (running) devTimer = setTimeout(draw, 500);
    }
    draw();
  }

  const volumeEditor = PulsePlacement((value, resetting) => {
    settings.volumePlacement = value;
    if (!resetting) return saveValues({ volumePlacement: value });
    settings.volumeColor = PulseSettings.defaultVolumeColor;
    volumePreview();
    return saveValues({ volumePlacement: value, volumeColor: settings.volumeColor });
  }, "volume-", PulseSettings.volumeHome, (value, done) => sendLayout("volume", value, done),
    () => settings.volumeColor !== PulseSettings.defaultVolumeColor);
  const swatches = document.querySelectorAll("#volume-swatches [data-color]");
  const colorPicker = el("volume-color"), hexField = el("volume-hex");
  function paintVolumeColor(color) {
    el("volume-model").querySelector("b").style.color = color;
    for (const button of swatches) button.setAttribute("aria-pressed", String(button.dataset.color === color));
  }
  function volumePreview() {
    const active = section === "feed" && settings.realVolume;
    volumeEditor.bind(active ? el("volume-layer") : null, settings.volumePlacement);
    colorPicker.value = settings.volumeColor;
    hexField.value = settings.volumeColor.toUpperCase();
    paintVolumeColor(settings.volumeColor);
  }
  function saveVolumeColor(color) {
    settings.volumeColor = color;
    volumePreview();
    void saveValues({ volumeColor: color });
  }
  function setupVolumeColors() {
    for (const button of swatches) {
      button.style.setProperty("--swatch", button.dataset.color);
      button.addEventListener("click", () => saveVolumeColor(button.dataset.color));
    }
    // Preview picker changes locally. Write one validated hex value on commit.
    colorPicker.addEventListener("input", () => {
      hexField.value = colorPicker.value.toUpperCase();
      paintVolumeColor(colorPicker.value);
    });
    colorPicker.addEventListener("change", () => saveVolumeColor(colorPicker.value));
    const hex = () => /^#?[a-f\d]{6}$/i.test(hexField.value) && "#" + hexField.value.slice(-6).toLowerCase();
    hexField.addEventListener("input", () => paintVolumeColor(hex() || settings.volumeColor));
    hexField.addEventListener("change", () => {
      const color = hex();
      if (color) saveVolumeColor(color);
      else volumePreview();
    });
    hexField.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); volumePreview(); }
      if (e.key === "Enter" || e.key === "Escape") hexField.blur();
    });
  }

  function reflectFloor() {
    el("glow-min").value = settings.glowMinK;
    el("glow-min").disabled = !settings.migrationGlow;
    el("sample-mc").textContent = "$" + settings.glowMinK.toLocaleString(settings.language, { maximumFractionDigits: 3 }) + "K";
  }

  function reflectFeed() {
    reflectFloor();
    el("dev-controls").hidden = !settings.devMeter;
    el("volume-controls").hidden = !settings.realVolume;
    for (const button of styles) button.setAttribute("aria-pressed", String(button.dataset.style === settings.devStyle));
    devPreview();
    volumePreview();
    el("showQuote").disabled = !settings.markLaunches;
    el("showTextChanges").disabled = !settings.markLaunches;
    PulseQuotes.render(el("delta-example"), "sol", settings.markLaunches && settings.showQuote
      ? [{ symbol: "SOL" }, { symbol: "WBTC" }] : null);
    el("sample-border").hidden = !settings.migrationGlow;
    el("sample-border").toggleAttribute("data-full-motion", settings.fullMotion);
    el("migration-result").textContent = !settings.sound ? t("allMuted") :
      settings.migrationSound ? t("oneChime") : t("chimeOff");
    el("try-migration").disabled = !(settings.migrationGlow || settings.sound && settings.migrationSound);
  }

  function tryMigration() {
    clearTimeout(migrationTimer);
    el("sample-column").textContent = "Migrated";
    el("sample-border").dataset.apfxGlow = "migrated";
    if (settings.sound && settings.migrationSound) {
      PulseAudio.migration().catch(() => { el("migration-result").textContent = t("playbackError"); });
    }
    migrationTimer = setTimeout(() => {
      el("sample-column").textContent = "Final Stretch";
      el("sample-border").dataset.apfxGlow = "final";
    }, 10_000);
  }

  async function setClip(target, clip, preset) {
    const previousClip = clips[target];
    const previousPreset = settings[target].soundPreset;
    clips[target] = clip;
    settings[target].soundPreset = preset;
    try {
      await saveValues({ [PulseSettings.clipKeys[target]]: clip, [target + ".soundPreset"]: preset });
      PulseAudio.forgetClip(target);
    } catch (error) {
      if (clips[target] === clip) {
        clips[target] = previousClip;
        if (settings[target].soundPreset === preset) settings[target].soundPreset = previousPreset;
      }
      throw error;
    }
  }

  async function choose(file) {
    if (!file) return;
    const id = ++importId;
    const target = side;
    PulseAudio.stop();
    if (file.size > PulseAudio.maxFileBytes) { reflectClip(t("maxSize")); return; }
    reflectClip(t("opening"));
    try {
      const next = await PulseAudio.importClip(file);
      if (id !== importId) return;
      try { await setClip(target, next, "custom"); }
      catch { if (id === importId) reflectClip(t("clipError")); return; }
      if (id === importId) reflectClip();
    } catch { if (id === importId) reflectClip(t("decodeError")); }
  }

  async function offerExtensionReload() {
    document.querySelector("main").hidden = true;
    document.querySelector(".utilities").hidden = true;
    const status = el("status");
    const button = el("reload-extension");
    const target = PulseSettings.version;
    const previous = await api.storage.local.get(reloadKey);
    status.dataset.state = "wait";
    status.textContent = previous[reloadKey] === target
      ? t("unpack", target)
      : t("update", target);
    button.hidden = false;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        // A partial copy can leave _locales next to the previous manifest. If
        // reloaded in that state Chromium rejects the entire extension.
        const packaged = await fetch(api.runtime.getURL("manifest.json"), { cache: "no-store" }).then(r => r.json());
        if (packaged.version !== target || !packaged.default_locale) {
          status.textContent = t("unpack", target);
          button.disabled = false;
          return;
        }
        await api.storage.local.set({ [reloadKey]: target });
        api.runtime.reload();
      } catch {
        status.textContent = t("manual");
        button.disabled = false;
      }
    });
  }

  async function setupPanel(target) {
    const button = el("open-panel");
    windowId = detached ? Number(params.get("sourceWindow")) : (await api.windows.getCurrent()).id;
    if (detached) api.windows.onRemoved.addListener(id => {
      if (id === windowId) window.close();
    });
    if (inPanel) {
      button.hidden = true;
      showPanel(target?.windowId === windowId ? target.section : "trades");
      api.runtime.onMessage.addListener((message, sender) => {
        if (sender.id === api.runtime.id && message?.type === "apfx-section" && message.windowId === windowId) {
          showPanel(message.section);
        }
      });
      return;
    }
    button.disabled = false;
    button.addEventListener("click", async () => {
      const target = { section, windowId };
      // Keep open() in the click handler's activation, before any await.
      const saved = api.storage.local.set({ panelTarget: target });
      try {
        if (api.sidebarAction?.open) await api.sidebarAction.open();
        else if (api.sidePanel?.open) await api.sidePanel.open({ windowId });
        else throw new Error("No panel");
        await saved;
        await api.runtime.sendMessage({ type: "apfx-section", ...target }).catch(() => {});
      } catch {
        await saved;
        // Opera exposes a sidebar button but no API for opening it from
        // another button. A separate window leaves the Pulse tab selected.
        const url = api.runtime.getURL("popup.html?panel=1&sourceWindow=" + windowId);
        await api.windows.create({ type: "popup", url, width: 468, height: 728 });
      }
      if (api.extension?.getViews?.({ type: "popup" }).includes(window)) window.close();
    });
  }

  // Both surfaces can be open at once. Mirror external changes without saving
  // them back or interrupting previews triggered by this surface's own writes.
  function syncSettings(saved) {
    const tracked = new Set([...PulseSettings.keys, ...Object.values(PulseSettings.clipKeys), "menuSide"]);
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      const keys = Object.keys(changes).filter(key => tracked.has(key));
      if (!keys.length) return;
      for (const key of keys) saved[key] = changes[key].newValue;
      const next = PulseSettings.read(saved);
      const nextSide = saved.menuSide === "sell" ? "sell" : "buy";
      let refresh = nextSide !== side || JSON.stringify(next) !== JSON.stringify(settings);
      for (const action of PulseSettings.sides) {
        const key = PulseSettings.clipKeys[action];
        if (keys.includes(key) && clips[action]?.data !== saved[key]?.data) {
          clips[action] = saved[key] ?? null;
          refresh = true;
        }
      }
      if (!refresh) return;
      finishSeries();
      if (side !== nextSide) importId++;
      const translate = settings.language !== next.language;
      settings = next;
      side = nextSide;
      if (!settings.sound || !settings.enabled) PulseAudio.stop();
      if (!settings.sound || !settings.enabled || !settings.migrationSound) PulseAudio.stopMigration();
      if (translate) localize();
      for (const id of toggles) el(id).checked = settings[id];
      reflectSide();
      reflectFeed();
      void status();
    });
  }

  async function init() {
    const saved = await api.storage.local.get([...PulseSettings.keys, ...Object.values(PulseSettings.clipKeys), "menuSide", "panelTarget", "automaticChecks", reloadKey]);
    settings = PulseSettings.read(saved);
    side = saved.menuSide === "sell" ? "sell" : "buy";
    if (!api.sidePanel?.open && !api.sidebarAction?.open) el("open-panel").dataset.tip = "openWindow";
    localize();
    const registered = api.runtime.getManifest().version;
    // Keep comparisons on the numeric build so 1.25.x users see the 1.3 release.
    el("version").textContent = registered === "1.30.0" ? "v1.3" : "v" + registered;
    el("version").title = "v" + registered;
    if (registered !== PulseSettings.version) {
      await offerExtensionReload();
      return;
    }
    if (saved[reloadKey]) await api.storage.local.remove(reloadKey);
    setupUpdates(saved.automaticChecks);
    for (const action of PulseSettings.sides) clips[action] = saved[PulseSettings.clipKeys[action]] ?? null;
    await setupPanel(saved.panelTarget);
    syncSettings(saved);
    el("try-combo").addEventListener("click", previewSeries);
    document.addEventListener("click", event => {
      if (!event.target.closest("#try-combo")) finishSeries();
    }, true);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { finishSeries(); clearTimeout(devTimer); }
      else if (section === "feed") devPreview();
    });
    document.addEventListener("keydown", event => { if (event.key === "Escape") finishSeries(); });
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    function reflectMotion() { el("motion-settings").hidden = !motion.matches; preview(); }
    el("motion-settings").hidden = !motion.matches;
    motion.addEventListener("change", reflectMotion);
    el("sound-preset").addEventListener("change", () => {
      importId++;
      PulseAudio.stop();
      void saveField("soundPreset", el("sound-preset").value);
      reflectClip();
    });
    el("test").addEventListener("click", () => testOnPulse());
    for (const kind of Object.keys(feedTests)) {
      el(kind + "-test").addEventListener("click", () => testOnPulse(kind));
      el(kind + "-test").disabled = false;
    }
    setupVolumeColors();
    el("replay").addEventListener("click", () => {
      preview(true);
      if (settings.sound) el("listen").click();
    });
    el("test").disabled = false;
    for (const id of sections) el(id + "-tab").addEventListener("click", () => {
      resume = false;
      showPanel(id);
    });
    el("language").addEventListener("change", () => {
      settings.language = el("language").value;
      void saveValues({ language: settings.language });
      localize();
      reflectSide();
      reflectFeed();
      void status();
    });
    const floor = el("glow-min");
    floor.addEventListener("change", () => {
      if (floor.validity.valid && floor.valueAsNumber > 0) {
        settings.glowMinK = PulseSettings.read({ glowMinK: floor.valueAsNumber }).glowMinK;
        void saveValues({ glowMinK: settings.glowMinK });
      }
      reflectFloor();
    });
    floor.addEventListener("keydown", e => { if (e.key === "Enter") floor.blur(); });
    el("try-migration").addEventListener("click", tryMigration);
    el("dev-demo").addEventListener("click", () => devPreview(true));
    for (const button of styles) button.addEventListener("click", () => {
      settings.devStyle = button.dataset.style;
      void saveValues({ devStyle: settings.devStyle });
      for (const item of styles) item.setAttribute("aria-pressed", String(item === button));
      devPreview(true);
    });
    for (const id of toggles) {
      el(id).checked = settings[id];
      el(id).addEventListener("change", () => {
        settings[id] = el(id).checked;
        void saveValues({ [id]: settings[id] });
        if (!settings.enabled || !settings.sound) PulseAudio.stop();
        if (!settings.enabled || !settings.sound || !settings.migrationSound) PulseAudio.stopMigration();
        reflectFeed();
        preview(true);
        void status();
      });
    }
    el("effect").addEventListener("change", () => {
      picker.sync("effect");
      void saveField("effect", el("effect").value);
      preview(true);
    });
    el("volume").addEventListener("input", () => {
      settings[side].volume = el("volume").valueAsNumber;
      reflectVolume();
      if (!settings[side].volume) PulseAudio.stop();
    });
    el("volume").addEventListener("change", () => void saveField("volume", el("volume").valueAsNumber));
    el("duration").addEventListener("input", () => {
      settings[side].durationMs = Math.round(el("duration").valueAsNumber * 1000);
      durationLabel();
      preview();
    });
    el("duration").addEventListener("change", () => {
      void saveField("durationMs", Math.round(el("duration").valueAsNumber * 1000));
      preview(true);
    });
    for (const action of PulseSettings.sides) {
      el(action).addEventListener("click", () => {
        if (side !== action) {
          importId++;
          PulseAudio.stop();
          side = action;
          void saveValues({ menuSide: side });
        }
        reflectSide(true);
      });
    }
    el("choose").addEventListener("click", () => el("file").click());
    el("file").addEventListener("change", () => {
      const file = el("file").files[0];
      el("file").value = "";
      void choose(file);
    });
    el("listen").addEventListener("click", async () => {
      const target = side;
      const id = importId;
      try {
        const preset = PulseSettings.soundChoice(settings[target], clips[target]);
        await PulseAudio.play(clips[target], target, preset, "listen", settings[target].volume);
      } catch { if (id === importId) el("notice").textContent = t("playbackError"); }
    });
    el("reset").addEventListener("click", async () => {
      const target = side;
      const preset = PulseSettings.read()[target].soundPreset;
      const id = ++importId;
      PulseAudio.stop();
      try {
        await setClip(target, null, preset);
        if (id === importId) reflectClip();
      } catch { if (id === importId) reflectClip(t("deleteError")); }
    });
    reflectSide();
    reflectFeed();
    void status();
    api.tabs.onActivated.addListener(info => {
      if (info.windowId !== windowId) return;
      lastPage = null;
      if (section === "wallets") wallets.leave();
      void status();
    });
    setInterval(status, 1600);
  }
  void init();
})();
