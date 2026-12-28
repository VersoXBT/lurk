"use strict";
// Chromium runs this file as a service worker. Firefox loads the same
// dependencies in its event page, which can play Web Audio directly.
const eventPage = typeof document !== "undefined";
if (!eventPage) importScripts("settings.js", "card-history.js", "updates.js", "presets.js");
const ext = globalThis.browser ?? chrome;

let creating;
let lastPlay = 0;
let trailingCue;
let trailingTimer;
// Keep only the freshest pending sound. A flood of trades cannot leave
// the user listening to a queue of an already scrolled-away card.
function clearTrailing() {
  clearTimeout(trailingTimer);
  trailingCue = trailingTimer = null;
}
let preferences;
const clips = {};
const revisions = { buy: crypto.randomUUID(), sell: crypto.randomUUID() };
let playingSide = null;
let playingWallet = null;
let playingGroup = false;
let muted = new Set();
let sequence = 0;
const loaded = PulseSettings.watch([...PulseSettings.keys, ...Object.values(PulseSettings.clipKeys), "mutedWallets"], (saved, changed) => {
  const previous = preferences;
  if (!previous || changed.includes("mutedWallets")) muted = PulseSettings.muted(saved);
  preferences = PulseSettings.read(saved);
  if (trailingCue && (!preferences.sound || !preferences.enabled ||
      (trailingCue.group && !preferences.groupAlerts) || muted.has(trailingCue.walletKey) ||
      changed.includes(trailingCue.side + ".soundPreset") ||
      changed.includes(PulseSettings.clipKeys[trailingCue.side]))) clearTrailing();
  for (const side of PulseSettings.sides) {
    const key = PulseSettings.clipKeys[side];
    clips[side] = saved[key] ?? null;
    if (changed.includes(key)) {
      revisions[side] = crypto.randomUUID();
      if (eventPage) PulseAudio.forgetClip(side);
    }
  }
  if (previous?.enabled && previous.sound && previous.migrationSound &&
      !(preferences.enabled && preferences.sound && preferences.migrationSound)) {
    if (eventPage) PulseAudio.stopMigration();
    else ext.runtime.sendMessage({ type: "apfx-migration-stop" }).catch(() => {});
  }
  if (!previous || !playingSide) return;
  if (!preferences.sound || muted.has(playingWallet) || (playingGroup && !preferences.groupAlerts) ||
      (previous.enabled && !preferences.enabled) || !preferences[playingSide].volume ||
      previous[playingSide].soundPreset !== preferences[playingSide].soundPreset ||
      changed.includes(PulseSettings.clipKeys[playingSide])) {
    playingSide = null;
    playingWallet = null;
    playingGroup = false;
    sequence++;
    if (eventPage) PulseAudio.stop();
    else ext.runtime.sendMessage({ type: "apfx-audio-stop" }).catch(() => {});
  }
});

async function ensureAudioDocument() {
  const url = ext.runtime.getURL("offscreen.html");
  const contexts = await ext.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
  if (contexts.length) return;
  creating ??= ext.offscreen.createDocument({
    url, reasons: ["AUDIO_PLAYBACK"], justification: "Play trade and migration sounds on Pulse when enabled."
  }).finally(() => { creating = null; });
  await creating;
}

async function play(side, demo, walletKey, group) {
  await loaded;
  if ((!demo && (!preferences.enabled || muted.has(walletKey) || (group && !preferences.groupAlerts))) || !preferences.sound || !preferences[side].volume) return;
  const now = Date.now();
  const remaining = 120 - (now - lastPlay);
  if (!demo && remaining > 0) {
    trailingCue = { side, walletKey, group, time: now };
    trailingTimer ??= setTimeout(() => {
      const cue = trailingCue;
      clearTrailing();
      if (cue && Date.now() - cue.time < 240) void play(cue.side, false, cue.walletKey, cue.group);
    }, remaining);
    return;
  }
  clearTrailing();
  lastPlay = now;
  playingSide = side;
  playingWallet = demo ? null : walletKey;
  playingGroup = group;
  const ticket = ++sequence;
  const clip = clips[side];
  const preset = PulseSettings.soundChoice(preferences[side], clip);
  const lane = demo ? "test" : "live";
  if (eventPage) {
    await PulseAudio.play(clip, side, preset, lane, preferences[side].volume);
    return;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ensureAudioDocument();
      if (sequence !== ticket) return;
      const message = { type: "apfx-audio-document", side, preset, volume: preferences[side].volume, revision: revisions[side], lane };
      const reply = await ext.runtime.sendMessage(message);
      if (reply === "need-clip" && sequence === ticket) {
        await ext.runtime.sendMessage({ ...message, clip });
      }
      return;
    } catch { /* The browser may have just retired the idle audio document. */ }
  }
}

async function updateCards(message) {
  await loaded;
  if (!preferences.enabled) return [];
  const { updates, chime } = await PulseHistory.update(message.rows, message.visibleSince);
  if (chime && preferences.enabled && preferences.sound && preferences.migrationSound) {
    if (eventPage) PulseAudio.migration().catch(() => {});
    else ensureAudioDocument().then(() => {
      if (preferences.enabled && preferences.sound && preferences.migrationSound) {
        return ext.runtime.sendMessage({ type: "apfx-migration-audio" });
      }
    }).catch(() => {});
  }
  return updates;
}

ext.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== ext.runtime.id || !PulseSettings.fromPulse(sender)) return;
  if (message?.type === "apfx-cards" && Array.isArray(message.rows)) {
    updateCards(message).then(reply, () => reply(null));
    return true;
  }
  if (message?.type !== "apfx-play" || !["buy", "sell"].includes(message.side)) return;
  play(message.side, message.demo === true, message.walletKey, message.group === true).then(() => reply(true), () => reply(false));
  return true;
});
