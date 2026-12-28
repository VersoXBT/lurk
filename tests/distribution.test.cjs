"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const readme = read("README.md");
const version = JSON.parse(read("extension/manifest.json")).version;
const releases = "https://github.com/VersoXBT/lurk/releases";

test("the copyable install prompt leaves the browser choice to the user", () => {
  const prompt = readme.match(/## Install with an agent[\s\S]*?```text\s+([\s\S]+?)```/)?.[1];
  assert.ok(prompt, "Missing installation prompt");
  assert.doesNotMatch(prompt, /\b(?:brave|chrome|firefox|opera)\b/i);
  assert.match(prompt, /ask which (?:one|browser)/i);
  assert.match(prompt, /github\.com\/VersoXBT\/lurk\/blob\/main\/AGENTS\.md/);
});

test("the README and demo point at the current release and correct browser packages", () => {
  const tag = releases + "/tag/v" + version;
  const assets = releases + "/download/v" + version + "/";
  assert.ok(readme.includes(tag));
  assert.ok(read("index.html").includes(tag));
  assert.ok(readme.includes(assets + "SHA256SUMS.txt"));
  for (const [browser, target] of Object.entries({
    Chrome: "public", Brave: "public", Firefox: "firefox", Opera: "opera"
  })) {
    const url = assets + "lurk-" + target + "-" + version + ".zip";
    assert.ok(readme.includes("[" + browser + " ZIP](" + url + ")"), browser);
  }
});

test("shared demo scripts, styles and assets match the extension byte for byte", () => {
  const demo = path.join(root, "demo/runtime");
  const extension = path.join(root, "extension");
  const files = fs.readdirSync(demo, { recursive: true }).filter(f => fs.statSync(path.join(demo, f)).isFile());
  for (const name of ["settings.js", "badge.js", "audio.js", "signal.css", "dev-meter.js"]) {
    assert.ok(files.includes(name), "Missing demo file " + name);
  }
  for (const name of files) {
    const same = fs.readFileSync(path.join(demo, name)).equals(fs.readFileSync(path.join(extension, name)));
    assert.ok(same, "Refresh the demo copy of " + name);
  }
});
