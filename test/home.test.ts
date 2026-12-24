import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { paths, petHome, readSpec, resolveSettings, writeSpec } from "../src/app/home.ts";
import type { PetSpec } from "../src/shared/pet.ts";

test("the app's home is ZCODE_PET_HOME or ~/.zcode-pet", () => {
  assert.equal(petHome({ ZCODE_PET_HOME: "/tmp/pet" }), "/tmp/pet");
  assert.equal(petHome({}), join(homedir(), ".zcode-pet"));
  const home = "/tmp/zc-pet-home";
  assert.equal(paths.config(home), join(home, "config.json"));
  assert.equal(paths.position(home), join(home, "pet-position.json"));
  assert.equal(paths.marketplace(home), join(home, "marketplace"));
});

test("a missing config file is all defaults; anything but an object is ignored", () => {
  const home = mkdtempSync(join(tmpdir(), "zc-pet-home-"));
  assert.deepEqual(readSpec(home), {});
  writeFileSync(paths.config(home), JSON.stringify({ enabled: false, scale: 2, tps: false }));
  assert.deepEqual(readSpec(home), { enabled: false, scale: 2, tps: false });
  writeFileSync(paths.config(home), JSON.stringify([{ enabled: true }]));
  assert.deepEqual(readSpec(home), {}, "an array is not a settings object");
});

test("the app is on unless turned off, and on the desktop whenever it can be", () => {
  assert.deepEqual(resolveSettings({}, true), { enabled: true, scale: 1.5, volume: 0.9, sound: "duck", bubble: true, tps: true, desktop: true, capture: true });
  assert.equal(resolveSettings({ enabled: false }, true).enabled, false);
  assert.equal(resolveSettings({ desktop: false }, true).desktop, true, "the desktop pet is the whole app, so it is always on where it can be");
  assert.equal(resolveSettings({}, false).desktop, false, "unsupported platforms cannot show it");
  assert.deepEqual(resolveSettings({ scale: 9, volume: -1, sound: "loud", bubble: false, tps: false, capture: false } as unknown as PetSpec, true), { enabled: true, scale: 2.5, volume: 0, sound: "duck", bubble: false, tps: false, desktop: true, capture: false });
});

test("the tray's size goes into config.json, keeping the rest; a broken file is left alone", () => {
  const home = join(mkdtempSync(join(tmpdir(), "zc-pet-home-")), "fresh");
  writeSpec(home, { scale: 2 });
  assert.deepEqual(readSpec(home), { scale: 2 }, "no file, no directory yet: both made");
  writeFileSync(paths.config(home), JSON.stringify({ tps: false, volume: 0.3, scale: 1 }));
  writeSpec(home, { scale: 0.8 });
  assert.deepEqual(readSpec(home), { tps: false, volume: 0.3, scale: 0.8 });
  assert.deepEqual(readdirSync(home), ["config.json"], "no temporary file left behind");
  writeFileSync(paths.config(home), "{ \"scale\": 1.2,");
  assert.throws(() => writeSpec(home, { scale: 2.5 }));
  assert.equal(readFileSync(paths.config(home), "utf8"), "{ \"scale\": 1.2,", "mid-edit: untouched");
});
