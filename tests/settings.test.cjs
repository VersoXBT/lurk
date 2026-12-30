"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const script = fs.readFileSync(path.join(__dirname, "..", "extension", "settings.js"), "utf8");
const { read, effects, sounds, soundChoice } = vm.runInNewContext(script + "\nPulseSettings;");

test("developer meter defaults, explicit opt-out and style allowlist", () => {
  assert.equal(read().devMeter, true);
  assert.equal(read({ devMeter: false }).devMeter, false);
  assert.equal(read({ devStyle: "unrecognized" }).devStyle, "flow");
  for (const devStyle of ["flow", "pulse", "steps"]) assert.equal(read({ devStyle }).devStyle, devStyle);
});

test("the dev layout clamps bad values and does not overwrite either alert", () => {
  const saved = read({ devPlacement: { x: -3, y: NaN, scale: 0 }, "buy.placement": { x: .5, y: -.7, scale: 80 } });
  assert.deepEqual({ ...saved.devPlacement }, { x: -1, y: .65, scale: 50 });
  assert.deepEqual({ ...saved.buy.placement }, { x: .5, y: -.7, scale: 80 });
  assert.deepEqual({ ...saved.sell.placement }, { x: 0, y: 0, scale: 100 });
  assert.deepEqual({ ...read().devPlacement }, { x: .3, y: .65, scale: 100 });
});

test("Real V defaults to the right, with its own switch, color and placement", () => {
  const base = read({ devMeter: false });
  assert.equal(base.realVolume, true);
  assert.equal(base.volumeColor, "#f1f4ff");
  assert.deepEqual({ ...base.volumePlacement }, { x: .95, y: -.16, scale: 100 });
  const edited = read({ realVolume: false, volumePlacement: { x: -3, y: .2567, scale: 202 }, volumeColor: "#E9AB00" });
  assert.equal(edited.realVolume, false);
  assert.equal(edited.devMeter, true);
  assert.deepEqual(edited.devPlacement, base.devPlacement);
  assert.deepEqual({ ...edited.volumePlacement }, { x: -1, y: .257, scale: 175 });
  assert.equal(edited.volumeColor, "#e9ab00");
  assert.deepEqual(edited.buy, base.buy);
  assert.deepEqual(edited.sell, base.sell);
  for (const volumeColor of ["#fff", "red", ["#ab1234"], "#abc12300", "var(--x)", null]) {
    assert.equal(read({ volumeColor }).volumeColor, base.volumeColor);
  }
});

test("new profiles use Focus on both sides and sound on", () => {
  const { buy, sell, sound } = read();
  assert.equal(sound, true);
  assert.equal(read({ sound: false }).sound, false);
  assert.equal(buy.effect, "focus");
  assert.equal(sell.effect, "focus");
});

test("saved per-side and legacy choices survive a change of defaults", () => {
  const existing = read({ "buy.effect": "rise", "sell.effect": "focus" });
  assert.equal(existing.buy.effect, "rise");
  assert.equal(existing.sell.effect, "focus");
  const oneSide = read({ "sell.effect": "slide" });
  assert.equal(oneSide.buy.effect, "focus");
  assert.equal(oneSide.sell.effect, "slide");
  const legacy = read({ settings: { effect: "focus" }, "buy.effect": "slide" });
  assert.equal(legacy.buy.effect, "slide");
  assert.equal(legacy.sell.effect, "focus");
});

test("the public release lists all motion effects and only approved cues", () => {
  assert.deepEqual(Object.keys(effects), ["subtle", "motionFX"]);
  assert.deepEqual([...effects.subtle], ["rise", "fade", "slide", "focus", "echo"]);
  assert.deepEqual([...effects.motionFX], ["spill", "edge", "wave", "scatter"]);
  assert.deepEqual(Object.keys(sounds), ["tone", "glass", "bass", "bell", "whoosh", "itsOver", "hit"]);
  assert.equal(Object.hasOwn(read(), "combo"), false);
  assert.deepEqual(read({combo:false}), read());
  assert.deepEqual(read({settings:{combo:false}, sound:true}), read({sound:true}));
  assert.equal(read({ "sell.effect":"spill" }).sell.effect, "spill");
  assert.equal(read().buy.soundPreset, "tone");
  assert.equal(read().sell.soundPreset, "hit");
});

test("retired selections fall back without enabling a dormant upload or changing other settings", () => {
  const clip = { name: "old.wav" };
  const saved = read({ "buy.effect": "bull", "sell.effect": "bear", clip, sellClip: clip,
    "buy.soundPreset": "laser", "sell.soundPreset": "impact", "buy.durationMs": 0,
    "sell.placement": { x: 0.2, y: 0, scale: 75 }, sound: false });
  assert.equal(saved.buy.effect, "focus");
  assert.equal(saved.sell.effect, "focus");
  assert.equal(saved.buy.durationMs, 0);
  assert.equal(saved.sell.placement.scale, 75);
  assert.equal(saved.sound, false);
  for (const side of ["buy", "sell"]) {
    assert.equal(soundChoice(saved[side], clip), "tone");
    const profile = read({ [side + ".soundPreset"]: "custom" })[side];
    assert.equal(soundChoice(profile, clip), "custom");
    assert.equal(soundChoice(profile, null), "tone");
  }
  assert.equal(soundChoice(read({ clip }).buy, clip), "custom");
});
