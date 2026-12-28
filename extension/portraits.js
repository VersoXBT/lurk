"use strict";

// The fixed catalog uses one-based positions, even if an import skips wallets.
// Profile source and photo availability are independent. Both use a single
// public address index. Only displaying a portrait loads the local sheet.
const PulsePortraits = (() => {
  const api = globalThis.browser ?? chrome;
  const columns = 20, rows = 19, tile = 56;
  const missing = new Set([8, 10, 21, 28, 38, 50, 52, 96, 102, 107, 120, 125, 179, 334]);
  const wanted = new WeakMap();
  let sheet, index, indexing, loading;

  async function readIndex() {
    const entries = await api.runtime.sendMessage({ type: "apfx-portrait-index" });
    if (!Array.isArray(entries) || entries.length !== 369) return;
    const byAddress = new Map();
    entries.forEach(({ address, name, emoji, source }, i) => {
      // Axiom's KOL leaderboard category, not the route of a particular trade.
      const provider = source === "kol" ? "axiom" : source === "fomo" || source === "pump" ? source : "";
      const x = (i % columns) * 100 / (columns - 1);
      const y = Math.floor(i / columns) * 100 / (rows - 1);
      const offset = missing.has(i + 1) ? null : x + "% " + y + "%";
      byAddress.set(address, { name, emoji, position: i + 1, offset, provider });
    });
    if (byAddress.size === entries.length) index = byAddress;
  }

  function ensureIndex() {
    return indexing ??= readIndex().catch(() => {});
  }

  // The callback is needed only on a cold start. Subsequent lookups are
  // synchronous, case-sensitive, and local even for KOLs without a photo.
  function sourceFor(address, onReady) {
    if (!address || typeof address !== "string") return "";
    if (index) return index.get(address)?.provider || "";
    const pending = ensureIndex();
    if (typeof onReady === "function") pending.then(() => onReady(index?.get(address)?.provider || ""));
    return "";
  }

  async function load() {
    const img = new Image();
    img.src = api.runtime.getURL("presets/solana/portraits.webp");
    await Promise.all([ensureIndex(), img.decode()]);
    if (img.naturalWidth === columns * tile && img.naturalHeight === rows * tile) sheet = img;
  }

  function apply(node, address, trade) {
    if (!address) {
      wanted.delete(node);
      node.removeAttribute("data-portrait");
      node.style.removeProperty("--apfx-portrait");
      return;
    }
    function paint() {
      const info = index?.get(address);
      if (!sheet || !info?.offset || wanted.get(node) !== address) return;
      // Respect personal edits and the original all-star version of the preset.
      if (trade && (trade.name !== info.name || (trade.emoji !== info.emoji && trade.emoji !== "⭐"))) return;
      node.style.setProperty("--apfx-portrait", 'url("' + sheet.src + '") ' + info.offset +
        " / " + columns * 100 + "% " + rows * 100 + "% no-repeat");
      node.dataset.portrait = info.position;
    }
    wanted.set(node, address);
    if (index && sheet) paint();
    else {
      // Keep the actual emoji in place while loading and on any asset error.
      loading ??= load().catch(() => {});
      loading.then(paint);
    }
  }

  return { apply, sourceFor };
})();
