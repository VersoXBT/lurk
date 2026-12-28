"use strict";

// Only a published release with the matching public ZIP can produce a notice.
// No code, URLs, release text or configuration from the response are used.
(() => {
  const api = globalThis.browser ?? chrome;
  const url = "https://api.github.com/repos/VersoXBT/lurk/releases/latest";
  const day = 86400000;
  const installed = api.runtime.getManifest().version;
  const platform = api.runtime.getURL("").startsWith("moz-extension:") ? "firefox" :
    api.runtime.getManifest().sidebar_action ? "opera" : "public";
  const local = api.storage.local;
  const valid = value => typeof value === "string" &&
    /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(value) &&
    value.split(".").every(n => Number(n) <= 65535);

  function newer(version) {
    if (!valid(version)) return false;
    const a = version.split(".").map(Number), b = installed.split(".").map(Number);
    const i = a.findIndex((v, i) => v !== b[i]);
    return i !== -1 && a[i] > b[i];
  }

  async function latest() {
    const response = await fetch(url, {
      method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("Release unavailable");
    const release = await response.json();
    const version = typeof release.tag_name === "string" && release.tag_name.startsWith("v")
      ? release.tag_name.slice(1) : "";
    if (!valid(version) || release.draft !== false || release.prerelease !== false ||
        !Array.isArray(release.assets)) throw new Error("Invalid release");
    const hasZip = target => release.assets.some(asset =>
      asset?.state === "uploaded" && asset.size > 0 &&
      (asset.name === "lurk-" + target + "-" + version + ".zip" ||
       asset.name === "axiom-pulse-signals-" + target + "-" + version + ".zip"));
    if (hasZip(platform)) return version;
    // Releases before 1.24 only carried the Chrome/Brave ZIP. A valid
    // release for another browser means there is no update for this one.
    if (["public", "firefox", "opera"].some(hasZip)) return "";
    throw new Error("Missing release assets");
  }

  async function check(manual) {
    const { automaticChecks = true, releaseCheck = {} } = await local.get(["automaticChecks", "releaseCheck"]);
    let { version, failed, time } = releaseCheck;
    const age = Date.now() - time;
    const requested = manual || (automaticChecks && !(age >= 0 && age < day));
    if (requested) {
      try {
        version = await latest();
        failed = false;
      } catch {
        // Keep a previously verified update even if GitHub is unavailable.
        failed = true;
      }
      time = Date.now();
      await local.set({ releaseCheck: { time, version: valid(version) ? version : "", failed } });
    }
    const available = newer(version);
    await api.action.setBadgeBackgroundColor({ color: "#465CDE" });
    await api.action.setBadgeText({ text: available ? "↑" : "" });
    const result = { available: available ? version : "", failed: Boolean(failed), checked: Boolean(time) };
    return { requested, result };
  }

  let pending;
  function refresh(manual) {
    if (!pending) pending = check(manual).finally(() => { pending = null; });
    // Check now can share an in-flight request, but a cached result from
    // startup or another panel should not satisfy an explicit check.
    return pending.then(({ requested, result }) => manual && !requested ? refresh(true) : result);
  }

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "apfx-check-release" || sender.id !== api.runtime.id) return;
    if (sender.url?.split("?")[0] !== api.runtime.getURL("popup.html") &&
        !(PulseSettings.fromPulse(sender) && !message.manual)) return;
    refresh(message.manual === true).then(reply, () => reply({ failed: true }));
    return true;
  });
  api.runtime.onStartup.addListener(() => { refresh(false).catch(() => {}); });
})();
