import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { RUNTIME, runtimeBinary, runtimeDir, supported } from "../src/plugin/runtime.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
/** The built CLI, run as `npm run pet -- <command>` runs it. */
const cli = join(root, "dist", "cli.js");

/**
 * Stands in for ZCode's CLI: records each `plugins …` call, and fails when the joined arguments
 * contain FAKE_ZCODE_FAIL. Never touches a real ZCode.
 */
const FAKE = `
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_ZCODE_LOG, JSON.stringify(args) + "\\n");
const fail = process.env.FAKE_ZCODE_FAIL || "";
if (fail && args.join(" ").includes(fail)) { console.error("no such plugin"); process.exit(1); }
console.log("ok");
`;

/** What the repository builds is what these try: build it once here rather than assume a prior build. */
let build: ReturnType<typeof spawnSync> | null = null;
function ensureBuilt() {
  if (!build) build = spawnSync(process.execPath, ["scripts/build.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(build.status, 0, `build failed:\n${build.stdout}${build.stderr}`);
}

interface Sandbox { dir: string; home: string; pet: string; log: string; fake: string }

function sandbox(): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), "zc-pet-cli-"));
  const home = join(dir, "home");
  const pet = join(dir, "pet");
  mkdirSync(home, { recursive: true });
  mkdirSync(pet, { recursive: true });
  const fake = join(dir, "fake-zcode.cjs");
  writeFileSync(fake, FAKE);
  return { dir, home, pet, log: join(dir, "calls.log"), fake };
}

function run(s: Sandbox, args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      HOME: s.home,
      USERPROFILE: s.home,
      ZCODE_PET_HOME: s.pet,
      ZCODE_CLI: s.fake,
      FAKE_ZCODE_LOG: s.log,
      FAKE_ZCODE_FAIL: "",
      ...env,
    },
  });
}

const calls = (s: Sandbox): string[][] =>
  existsSync(s.log) ? readFileSync(s.log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as string[]) : [];

// The Electron is fetched for one kind of machine only; what is tried of it here is too.
const here = { skip: supported() ? false : "needs macOS on Apple silicon, the machine the pet runs on" };

test("install copies the repository's marketplace, registers it in ZCode and drives its plugin manager in order", () => {
  ensureBuilt();
  const s = sandbox();
  const zcodeConfig = join(s.home, ".zcode", "cli", "config.json");
  mkdirSync(dirname(zcodeConfig), { recursive: true });
  writeFileSync(zcodeConfig, '{"plugins":{"dirs":["/old"],"enabledPlugins":{"other@inline":true}}}\n');

  const result = run(s, ["install"]);
  assert.equal(result.status, 0, result.stderr);
  const marketplace = join(s.pet, "marketplace");
  assert.deepEqual(calls(s), [
    ["plugins", "marketplace", "add", marketplace],
    ["plugins", "marketplace", "update", "zcode-pet-marketplace"],
    ["plugins", "install", "zcode-pet@zcode-pet-marketplace"],
    ["plugins", "update", "zcode-pet@zcode-pet-marketplace"],
  ]);
  assert.match(result.stdout, /installed zcode-pet@zcode-pet-marketplace/);
  assert.match(result.stdout, /Restart ZCode/);
  assert.match(result.stdout, /fetches the Electron it runs on/);

  // What ZCode is given is the repository as a marketplace: both of its parts, built.
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(marketplace, "marketplace.json"), "utf8"));
  assert.equal(manifest.name, "zcode-pet-marketplace");
  assert.equal(manifest.plugins?.[0]?.name, "zcode-pet");
  assert.equal(manifest.plugins?.[0]?.source, "./plugins/zcode-pet");
  const plugin = join(marketplace, "plugins", "zcode-pet");
  for (const file of [".zcode-plugin/plugin.json", "extension.js", "app/main.cjs", "hooks/hooks.json"]) assert.ok(existsSync(join(plugin, file)), `${file} is in the copy`);
  assert.equal(JSON.parse(readFileSync(join(plugin, ".zcode-plugin", "plugin.json"), "utf8")).version, version, "both say this repository's version");
  assert.equal(manifest.plugins[0].version, version);
  assert.ok(!existsSync(join(s.pet, "launch.json")), "nothing says how to start the app: the extension knows");

  assert.equal(readFileSync(zcodeConfig, "utf8"), '{"plugins":{"dirs":["/old"],"enabledPlugins":{"other@inline":true}}}\n', "ZCode's config is never edited");
});

test("a failing ZCode command stops install, prints the manual steps and exits 1", () => {
  ensureBuilt();
  const s = sandbox();
  const result = run(s, ["install"], { FAKE_ZCODE_FAIL: "marketplace update" });
  assert.equal(result.status, 1);
  assert.deepEqual(calls(s), [
    ["plugins", "marketplace", "add", join(s.pet, "marketplace")],
    ["plugins", "marketplace", "update", "zcode-pet-marketplace"],
  ], "the steps after the failure are not tried");
  assert.match(result.stdout, /Install it in ZCode instead:/);
  assert.match(result.stdout, /Settings → Plugins → Discover → \+/);
  assert.ok(result.stdout.includes(join(s.pet, "marketplace")), "the folder to add by hand is printed");
  assert.match(result.stdout, /zcode-pet-marketplace/);
  assert.ok(existsSync(join(s.pet, "marketplace", "marketplace.json")), "the copy remains for the manual path");
});

test("uninstall removes the plugin with --force before the marketplace, and keeps the settings and the Electron", here, () => {
  ensureBuilt();
  const s = sandbox();
  writeFileSync(join(s.pet, "config.json"), "{}");
  mkdirSync(runtimeDir(s.pet), { recursive: true });

  const result = run(s, ["uninstall"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls(s), [
    ["plugins", "uninstall", "zcode-pet@zcode-pet-marketplace", "--force"],
    ["plugins", "marketplace", "remove", "zcode-pet-marketplace"],
  ]);
  assert.match(result.stdout, /removed zcode-pet@zcode-pet-marketplace/);
  assert.ok(existsSync(join(s.pet, "config.json")), "settings are kept without --purge");
  assert.ok(existsSync(runtimeDir(s.pet)), "so is the Electron, 282 MB of it");
  assert.match(result.stdout, /The Electron is still in/, "and that is said");
});

test("uninstall --purge deletes the pet's home as well, the Electron with it", () => {
  ensureBuilt();
  const s = sandbox();
  writeFileSync(join(s.pet, "config.json"), "{}");
  mkdirSync(join(s.pet, "runtime", "electron-9.9.9"), { recursive: true });
  mkdirSync(join(s.pet, "marketplace"));

  const result = run(s, ["uninstall", "--purge"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(s.pet), false, "settings, runtime and marketplace copy are gone");
  assert.match(result.stdout, /deleted/);
});

test("a failing uninstall prints the manual steps and exits 1", () => {
  ensureBuilt();
  const s = sandbox();
  const result = run(s, ["uninstall"], { FAKE_ZCODE_FAIL: "plugins uninstall" });
  assert.equal(result.status, 1);
  assert.deepEqual(calls(s), [["plugins", "uninstall", "zcode-pet@zcode-pet-marketplace", "--force"]]);
  assert.match(result.stdout, /Settings → Plugins → Installed → zcode-pet → Uninstall/);
});

/** An "Electron" for the machine: a shell script that runs and is done, where the real one would be. */
function fakeElectron(pet: string) {
  const binary = runtimeBinary(pet);
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, "#!/bin/sh\nexit 0\n");
  chmodSync(binary, 0o755);
}

test("start runs the built app on the machine's Electron; with none to be had, it says so", here, () => {
  ensureBuilt();
  const s = sandbox();
  // And none can be had: a file where the runtime's folder would be made stops that before any network.
  writeFileSync(join(s.pet, "runtime"), "not a folder\n");
  const none = run(s, ["start"]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no Electron to run the pet on/);

  rmSync(join(s.pet, "runtime"));
  fakeElectron(s.pet);
  const had = run(s, ["start"]);
  assert.equal(had.status, 0, had.stderr);
  assert.match(had.stdout, /started the pet/);
  assert.ok(existsSync(join(root, "plugins", "zcode-pet", "app", "main.cjs")), "on the app the repository built, which `start` looked for next to itself");
});

test("status says what is installed, what Electron there is, and whether the app runs", here, () => {
  ensureBuilt();
  const s = sandbox();
  const none = run(s, ["status"]);
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /plugin: {2}not installed/);
  assert.match(none.stdout, /electron: not on this machine/);
  assert.match(none.stdout, /app: {5}not running/);

  fakeElectron(s.pet);
  const some = run(s, ["status"]);
  assert.match(some.stdout, new RegExp(`electron: ${RUNTIME.electron.replaceAll(".", "\\.")} in `));
  assert.ok(some.stdout.includes(s.pet), "said where");
});
