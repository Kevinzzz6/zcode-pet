import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { RUNTIME, archiveName, ensureRuntime, runtimeBinary, runtimeDir, supported, type Fetch } from "../src/plugin/runtime.ts";

// The runtime is fetched for one machine only; elsewhere there is nothing to test, and no ditto.
const here = { skip: supported() ? false : "needs macOS on Apple silicon, the machine the pet runs on" };
const GITHUB = "github.com", MIRROR = "npmmirror.com";
const machine = `${process.platform}-${process.arch}`;
const stageOf = (home: string) => join(home, "runtime", "fetching");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** An "archive": long enough to arrive in a good many pieces. Its sum stands in for Electron's. */
const good = Buffer.alloc(3000, 7);
const bad = Buffer.alloc(3000, 9);

/** Hands bytes over in pieces, and stops as soon as the attempt is called off, as a body does. */
async function* trickle(bytes: Uint8Array, signal: AbortSignal, piece = 64, pause = 2) {
  for (let at = 0; at < bytes.length; at += piece) {
    await delay(pause);
    if (signal.aborted) throw new Error("The operation was aborted");
    yield bytes.subarray(at, at + piece);
  }
}

type Answer = Uint8Array | Error | "quiet";

/** A stand-in for fetch: what each origin gives, and every URL asked of it. */
function fetching(answers: Record<string, Answer>, piece = 64, pause = 2) {
  const asked: string[] = [];
  const fetch: Fetch = async (url, { signal }) => {
    asked.push(url);
    const answer = answers[new URL(url).host] ?? new Error("connect ENOTFOUND");
    if (answer instanceof Error) throw answer;
    if (answer === "quiet") {
      // Connects, then says nothing until the attempt is given up.
      await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("The operation was aborted")), { once: true }));
      throw new Error("The operation was aborted");
    }
    return { ok: true, status: 200, body: trickle(answer, signal, piece, pause) };
  };
  return Object.assign(fetch, { asked });
}

/** A stand-in for ditto: unpacks the "archive" into the Electron the app starts with. */
function unpacking() {
  const seen: Buffer[] = [];
  const unpack = (archive: string, into: string) => {
    seen.push(readFileSync(archive));
    const binary = join(into, "Electron.app", "Contents", "MacOS", "Electron");
    mkdirSync(join(binary, ".."), { recursive: true });
    writeFileSync(binary, "an Electron\n");
  };
  return Object.assign(unpack, { seen });
}

function box() {
  const home = mkdtempSync(join(tmpdir(), "zc-pet-runtime-"));
  const logs: string[] = [];
  return { home, logs, log: (message: string) => { logs.push(message); }, gone: () => rmSync(home, { recursive: true, force: true }) };
}

/** A waiting start looks once a second; the tests have it look at once. */
const brisk = { sleep: async () => { await delay(5); } };

test("the Electron the pet runs on is pinned, for this machine, with its sum", here, () => {
  assert.match(RUNTIME.electron, /^\d+\.\d+\.\d+$/);
  assert.match(RUNTIME.sha256[machine]!, /^[0-9a-f]{64}$/);
  assert.equal(archiveName(), `electron-v${RUNTIME.electron}-${machine}.zip`);
  assert.deepEqual(RUNTIME.origins.map((origin) => new URL(origin).host), [GITHUB, MIRROR], "Electron's own release, then a mirror of it");
  assert.equal(runtimeBinary("/home"), `/home/runtime/electron-${RUNTIME.electron}/Electron.app/Contents/MacOS/Electron`);
});

test("nothing yet: the archive is had from Electron's release, checked, unpacked into place, and the staging folder emptied", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good });
  const unpack = unpacking();
  try {
    const binary = await ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log });
    assert.equal(binary, runtimeBinary(b.home));
    assert.equal(readFileSync(binary!, "utf8"), "an Electron\n");
    assert.deepEqual(fetch.asked, [`https://github.com/electron/electron/releases/download/v${RUNTIME.electron}/${archiveName()}`]);
    assert.deepEqual(unpack.seen, [good], "what was unpacked is what was fetched");
    assert.ok(!existsSync(stageOf(b.home)), "nothing is left of the fetching");
    assert.match(b.logs.at(-1)!, /is in .*runtime\/electron-/);
  } finally { b.gone(); }
});

test("the second time nothing is fetched: the one the machine has will do", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good });
  try {
    const binary = runtimeBinary(b.home);
    mkdirSync(join(binary, ".."), { recursive: true });
    writeFileSync(binary, "an Electron\n");
    assert.equal(await ensureRuntime(b.home, { fetch, log: b.log }), binary);
    assert.deepEqual(fetch.asked, []);
    assert.deepEqual(b.logs, []);
  } finally { b.gone(); }
});

test("an archive that is not what Electron publishes is dropped, and the mirror is asked instead", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: bad, [MIRROR]: good });
  const unpack = unpacking();
  try {
    const binary = await ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log });
    assert.equal(binary, runtimeBinary(b.home));
    assert.equal(fetch.asked.length, 2);
    assert.match(fetch.asked[1]!, /^https:\/\/npmmirror\.com\/mirrors\/electron\//);
    assert.deepEqual(unpack.seen, [good], "only what matched the sum came as far as unpacking");
    assert.match(b.logs.find((line) => line.startsWith(`could not fetch Electron from ${GITHUB}`))!, /not the one Electron publishes/, "the odd archive is what gets the blame");
  } finally { b.gone(); }
});

test("when no origin has it, nothing runs, nothing is left behind, and the next start tries again", here, async () => {
  const b = box();
  const unpack = unpacking();
  try {
    const down: Fetch = async (url) => {
      if (new URL(url).host === GITHUB) throw new Error("connect ETIMEDOUT");
      return { ok: false, status: 503, body: null };
    };
    assert.equal(await ensureRuntime(b.home, { fetch: down, unpack, log: b.log }), null);
    assert.ok(!existsSync(runtimeDir(b.home)), "nothing is run");
    assert.ok(!existsSync(stageOf(b.home)), "and nothing is left behind");
    assert.deepEqual(unpack.seen, []);
    assert.match(b.logs.find((line) => line.includes(GITHUB))!, /ETIMEDOUT/);
    assert.match(b.logs.find((line) => line.includes(MIRROR))!, /HTTP 503/);
    // The next start, with the network back.
    const fetch = fetching({ [GITHUB]: good });
    assert.equal(await ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log }), runtimeBinary(b.home));
  } finally { b.gone(); }
});

test("a download that goes quiet is given up for the next origin", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: "quiet", [MIRROR]: good });
  try {
    const started = Date.now();
    const binary = await ensureRuntime(b.home, { fetch, unpack: unpacking(), sum: sha256(good), log: b.log, stallMs: 150 });
    assert.equal(binary, runtimeBinary(b.home));
    assert.ok(Date.now() - started < 5000, "not waited out to the end of a dead connection");
    assert.match(b.logs.find((line) => line.startsWith(`could not fetch Electron from ${GITHUB}`))!, /no bytes for/);
  } finally { b.gone(); }
});

test("stopped while fetching: the download is called off at once, and nothing is left behind or run", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good }, 8, 5);
  const stop = new AbortController();
  try {
    const started = Date.now();
    const waiting = ensureRuntime(b.home, { fetch, unpack: unpacking(), sum: sha256(good), log: b.log, signal: stop.signal });
    await delay(60);
    stop.abort();
    assert.equal(await waiting, null);
    assert.ok(Date.now() - started < 1500, "at once, not after the rest of the archive");
    assert.ok(!existsSync(stageOf(b.home)), "the staging folder is gone");
    assert.ok(!existsSync(runtimeDir(b.home)));
    assert.ok(!b.logs.some((line) => /could not/i.test(line)), `being stopped is nothing to complain of: ${b.logs.join(" | ")}`);
  } finally { b.gone(); }
});

test("two starts at once: the second waits for the first, and runs what the first fetched", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good }, 64, 4);
  const unpack = unpacking();
  try {
    const first = ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log });
    await delay(30);
    assert.ok(existsSync(stageOf(b.home)), "the first is at it, and says so");
    const other = await ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log, ...brisk });
    assert.equal(await first, runtimeBinary(b.home));
    assert.equal(other, runtimeBinary(b.home));
    assert.equal(fetch.asked.length, 1, "one fetch between them");
    assert.deepEqual(unpack.seen, [good]);
    assert.match(b.logs.find((line) => line.startsWith("another start"))!, /waiting/, "the second knew to wait");
    assert.match(b.logs.at(-1)!, /the other start got Electron/);
    assert.ok(!existsSync(stageOf(b.home)));
  } finally { b.gone(); }
});

test("a staging folder whose start is gone is taken over, whoever it said it was", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good });
  const unpack = unpacking();
  try {
    mkdirSync(stageOf(b.home), { recursive: true });
    writeFileSync(join(stageOf(b.home), "owner"), "4242\n");
    writeFileSync(join(stageOf(b.home), "electron.zip"), "half an archive");
    const binary = await ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log, alive: () => false });
    assert.equal(binary, runtimeBinary(b.home));
    assert.equal(readFileSync(binary!, "utf8"), "an Electron\n", "from a whole archive, not half of one that came apart");
    assert.ok(!existsSync(stageOf(b.home)));
  } finally { b.gone(); }
});

test("a staging folder nobody has claimed yet is left alone, and so is one whose maker is alive and at it", here, async () => {
  const b = box();
  const fetch = fetching({ [GITHUB]: good });
  const unpack = unpacking();
  const alone = (extra: Parameters<typeof ensureRuntime>[1]) => ensureRuntime(b.home, { fetch, unpack, sum: sha256(good), log: b.log, ...brisk, waitMs: 60, ...extra });
  try {
    // Being made this very moment.
    mkdirSync(stageOf(b.home), { recursive: true });
    assert.equal(await alone({}), null, "it has not said whose it is: given the moment");
    assert.ok(existsSync(stageOf(b.home)), "left alone");
    assert.deepEqual(fetch.asked, [], "and nothing fetched over it");

    // It never did say, and is now old enough to be nobody's.
    const old = new Date(Date.now() - RUNTIME.orphanMs - 5000);
    utimesSync(stageOf(b.home), old, old);
    assert.equal(await alone({ alive: () => true }), runtimeBinary(b.home));

    // A start that is alive and at it: waited for, never undone, never fetched over.
    rmSync(runtimeDir(b.home), { recursive: true, force: true });
    const before = fetch.asked.length;
    const waiting = () => b.logs.filter((line) => line.startsWith("another start is already fetching")).length;
    const said = waiting();
    mkdirSync(stageOf(b.home));
    writeFileSync(join(stageOf(b.home), "owner"), `${process.pid}\n`);
    writeFileSync(join(stageOf(b.home), "electron.zip"), "in hand");
    assert.equal(await alone({ alive: () => true }), null, "it did not finish in the time waited");
    assert.equal(readFileSync(join(stageOf(b.home), "electron.zip"), "utf8"), "in hand", "one that gave up waiting leaves the other's work be");
    assert.ok(existsSync(stageOf(b.home)));
    assert.equal(fetch.asked.length, before);
    assert.match(b.logs.at(-1)!, /gave up waiting for the other start/);
    assert.equal(waiting(), said + 1, "and said the once, not over and over");

    // Until that start is gone: then its folder is a wreck, and the next start fetches a whole archive of its own.
    assert.equal(await alone({ alive: () => false }), runtimeBinary(b.home));
    assert.equal(fetch.asked.length, before + 1);
    assert.ok(!existsSync(stageOf(b.home)));
  } finally { b.gone(); }
});

test("whatever goes wrong is said, and nothing is thrown or left behind", here, async () => {
  const b = box();
  try {
    const fetch = fetching({ [GITHUB]: good });
    const broken = () => { throw new Error("ditto could not unpack it: exit 1"); };
    assert.equal(await ensureRuntime(b.home, { fetch, unpack: broken, sum: sha256(good), log: b.log }), null);
    assert.match(b.logs.at(-1)!, /ditto could not unpack/);
    assert.ok(!existsSync(stageOf(b.home)), "the staging folder is emptied all the same");
    assert.ok(!existsSync(runtimeDir(b.home)));
    // The far end failing in a way nobody planned for.
    const odd = (async () => { throw "ECONNRESET"; }) as unknown as Fetch;
    assert.equal(await ensureRuntime(b.home, { fetch: odd, sum: sha256(good), log: b.log }), null);
    // (The fetch before this one did get as far as github.com: these are the lines after it.)
    assert.match(b.logs.slice(-2)[0]!, new RegExp(`${GITHUB}.*ECONNRESET`), "said of one origin");
    assert.match(b.logs.slice(-2)[1]!, new RegExp(`${MIRROR}.*ECONNRESET`), "and of the other");
    assert.ok(!existsSync(stageOf(b.home)));
  } finally { b.gone(); }
});

test("with the real ditto, an archive as Electron packs it, and one with a folder around it, both come out as the Electron the app starts", here, async () => {
  const b = box();
  const pack = mkdtempSync(join(tmpdir(), "zc-pet-zip-"));
  try {
    /** What an unpacked Electron is: the app bundle, and its version. */
    const unpacked = (name: string) => {
      const dir = join(pack, name);
      const binary = join(dir, "Electron.app", "Contents", "MacOS", "Electron");
      mkdirSync(join(binary, ".."), { recursive: true });
      writeFileSync(binary, "#!/bin/sh\necho an Electron\n");
      chmodSync(binary, 0o755);
      writeFileSync(join(dir, "version"), "9.9.9\n");
      return dir;
    };
    const zip = (folder: string, file: string, cwd: string, ...flags: string[]) => {
      const made = spawnSync("/usr/bin/ditto", ["-c", "-k", ...flags, folder, file], { cwd });
      assert.equal(made.status, 0, made.stderr?.toString());
      return readFileSync(file);
    };
    const bare = zip(".", join(pack, "bare.zip"), unpacked("bare"));                         // at the root of the archive, as Electron's is
    const wrapped = zip(unpacked("electron-v9.9.9-darwin-arm64"), join(pack, "wrapped.zip"), pack, "--keepParent");
    for (const [bytes, name] of [[bare, "bare"], [wrapped, "wrapped"]] as const) {
      rmSync(runtimeDir(b.home), { recursive: true, force: true });
      const got = await ensureRuntime(b.home, { fetch: fetching({ [GITHUB]: bytes }), sum: sha256(bytes), log: b.log });
      assert.equal(got, runtimeBinary(b.home), name);
      assert.equal(statSync(got!).mode & 0o777, 0o755, `${name}: an executable stays one`);
      assert.deepEqual(readdirSync(runtimeDir(b.home)).sort(), ["Electron.app", "version"], name);
    }
  } finally { b.gone(); rmSync(pack, { recursive: true, force: true }); }
});

test("the version and the sum pinned here are the ones Electron publishes", { skip: process.env.ZCODE_PET_LIVE ? false : "set ZCODE_PET_LIVE=1 to ask Electron's publishers (network)" }, async () => {
  for (const origin of RUNTIME.origins) {
    const sums = await (await fetch(`${origin.replace("{v}", RUNTIME.electron)}SHASUMS256.txt`)).text();
    const line = sums.split("\n").find((each) => each.endsWith(`*${archiveName()}`));
    assert.equal(line?.slice(0, 64), RUNTIME.sha256[machine], `${origin}: as published`);
  }
});
