// src/plugin/extension.ts
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join as join2 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// src/shared/link.ts
var LINK_VERSION = 1;
var TAKEOVER_EXIT = 75;
var TAKEOVER_DELAY_MS = 1e3;
var TAKEOVER_TRIES = 5;
function encodeLink(message) {
  return `${JSON.stringify(message)}
`;
}

// src/plugin/runtime.ts
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
var RUNTIME = {
  /** The Electron the app is built and tried with. */
  electron: "41.10.7",
  /**
   * The SHA-256 of the archive Electron publishes for each machine, from its SHASUMS256.txt. An
   * archive counts for what it is only as far as it matches this, wherever it was had from. To
   * move on to another Electron: change the version, take the sums from that release's
   * SHASUMS256.txt, and run the tests with ZCODE_PET_LIVE=1 to have them check both.
   */
  sha256: {
    "darwin-arm64": "7497a1f398c7bcac208fce96c73d297b1d63924624361a1a21930cd666cc4bbc"
  },
  /** Where the archive is had from, in order; {v} is the version. */
  origins: [
    "https://github.com/electron/electron/releases/download/v{v}/",
    "https://npmmirror.com/mirrors/electron/{v}/"
  ],
  /** About how large the archive is: for the log only. */
  megabytes: 110,
  /** An attempt that gets no bytes for this long is given up, for the next origin. */
  stallMs: 3e4,
  /** A staging folder that says who made it, and does not for this long, is nobody's. */
  orphanMs: 1e4,
  /** How long a start waits for another that is already fetching. */
  waitMs: 30 * 6e4
};
function supported(platform = process.platform, arch = process.arch) {
  return platform === "darwin" && arch === "arm64";
}
var machine = () => `${process.platform}-${process.arch}`;
var archiveName = () => `electron-v${RUNTIME.electron}-${machine()}.zip`;
var runtimeDir = (home) => join(home, "runtime", `electron-${RUNTIME.electron}`);
var runtimeBinary = (home) => join(runtimeDir(home), "Electron.app", "Contents", "MacOS", "Electron");
function ditto(archive, into) {
  const done = spawnSync("/usr/bin/ditto", ["-x", "-k", archive, into], { encoding: "utf8" });
  if (done.error || done.status !== 0) throw new Error(`ditto could not unpack it: ${done.error?.message ?? done.stderr.trim() ?? `exit ${done.status}`}`);
}
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
var pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function download(url, into, stallMs, signal, fetcher) {
  const attempt = new AbortController();
  let stalled = false;
  let last = Date.now();
  const stop = () => attempt.abort();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const watch = setInterval(() => {
    if (Date.now() - last > stallMs) {
      stalled = true;
      attempt.abort();
    }
  }, 250);
  try {
    try {
      const response = await fetcher(url, { signal: attempt.signal });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const meter = new Transform({ transform(chunk, _encoding, done) {
        last = Date.now();
        done(null, chunk);
      } });
      await pipeline(Readable.from(response.body), meter, createWriteStream(into));
    } catch (error) {
      if (stalled) throw new Error(`no bytes for ${Math.round(stallMs / 1e3)} s`);
      if (signal.aborted) throw new Error("stopped");
      throw error;
    }
  } finally {
    clearInterval(watch);
    signal.removeEventListener("abort", stop);
  }
}
var sha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});
function electronIn(unpacked) {
  if (existsSync(join(unpacked, "Electron.app"))) return unpacked;
  const entries = readdirSync(unpacked);
  if (entries.length === 1 && existsSync(join(unpacked, entries[0], "Electron.app"))) return join(unpacked, entries[0]);
  throw new Error("the archive holds no Electron.app");
}
function ownerOf(stage) {
  try {
    const pid = Number(readFileSync(join(stage, "owner"), "utf8"));
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}
function stateOf(stage, alive, now) {
  if (!existsSync(stage)) return "gone";
  const owner = ownerOf(stage);
  if (owner !== null) return alive(owner) ? "busy" : "wreck";
  return now() - statSync(stage).mtimeMs >= RUNTIME.orphanMs ? "wreck" : "busy";
}
async function ensureRuntime(home, deps = {}) {
  const log = deps.log ?? (() => {
  });
  const signal = deps.signal ?? new AbortController().signal;
  const now = deps.now ?? Date.now;
  const alive = deps.alive ?? running;
  const binary = runtimeBinary(home);
  if (existsSync(binary)) return binary;
  if (!supported()) {
    log(`the pet runs on macOS with Apple silicon; this is ${process.platform} ${process.arch}, so there is no Electron to fetch for it`);
    return null;
  }
  const root = join(home, "runtime");
  const stage = join(root, "fetching");
  const archive = join(stage, "electron.zip");
  let held = false;
  try {
    mkdirSync(root, { recursive: true });
    for (let looks = 0; !held && !signal.aborted && !existsSync(binary) && looks < 5; looks++) {
      try {
        mkdirSync(stage);
        held = true;
        writeFileSync(join(stage, "owner"), `${process.pid}
`);
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      const other = stateOf(stage, alive, now);
      if (other === "wreck") {
        rmSync(stage, { recursive: true, force: true });
      } else if (other === "busy") {
        log("another start is already fetching Electron; waiting for it");
        const until = now() + (deps.waitMs ?? RUNTIME.waitMs);
        while (!existsSync(binary) && !signal.aborted && now() < until && stateOf(stage, alive, now) === "busy") await (deps.sleep ?? pause)(1e3);
        if (existsSync(binary)) {
          log("the other start got Electron");
          return binary;
        }
        if (signal.aborted) break;
        if (stateOf(stage, alive, now) === "busy") {
          log("gave up waiting for the other start that was fetching Electron");
          return null;
        }
      }
    }
    if (!held || signal.aborted) return existsSync(binary) ? binary : null;
    log(`fetching Electron ${RUNTIME.electron} (${RUNTIME.megabytes} MB); this happens once`);
    const fetcher = deps.fetch ?? globalThis.fetch;
    for (const origin of RUNTIME.origins) {
      if (signal?.aborted) break;
      const url = `${origin.replace("{v}", RUNTIME.electron)}${archiveName()}`;
      try {
        await download(url, archive, deps.stallMs ?? RUNTIME.stallMs, signal, fetcher);
        const sum = await sha256(archive);
        if (sum !== (deps.sum ?? RUNTIME.sha256[machine()])) throw new Error(`its SHA-256 is ${sum}, not the one Electron publishes`);
        log(`had Electron ${RUNTIME.electron} from ${new URL(origin).host}`);
        break;
      } catch (error) {
        rmSync(archive, { force: true });
        if (!signal?.aborted) log(`could not fetch Electron from ${new URL(origin).host}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!existsSync(archive)) return null;
    const unpacked = join(stage, "unpacked");
    mkdirSync(unpacked);
    (deps.unpack ?? ditto)(archive, unpacked);
    try {
      renameSync(electronIn(unpacked), runtimeDir(home));
    } catch {
      if (!existsSync(binary)) throw new Error("Electron.app is not where the archive unpacked to");
    }
    log(`Electron ${RUNTIME.electron} is in ${runtimeDir(home)}`);
    return binary;
  } catch (error) {
    log(`could not set Electron up: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  } finally {
    if (held) rmSync(stage, { recursive: true, force: true });
  }
}

// src/plugin/extension.ts
var here = dirname(fileURLToPath(import.meta.url));
var FETCH_TRIES = 3;
var RETRY_MS = 6e4;
var MAX_RESTARTS = 3;
var child = null;
var stopping = false;
var restarts = 0;
var takeovers = 0;
var focus;
var subscriptions = [];
var fetching = null;
function petHome() {
  return process.env.ZCODE_PET_HOME || join2(homedir(), ".zcode-pet");
}
function send(message) {
  const stdin = child?.stdin;
  if (!stdin || stdin.destroyed || !stdin.writable) return;
  stdin.write(encodeLink(message));
}
function focusedSession(sessions) {
  const shown = sessions.find((session) => session.focused) ?? (sessions.length === 1 ? sessions[0] : void 0);
  return shown && !shown.isDraft ? shown.sessionId : null;
}
function run(ctx, electron, app) {
  const started = spawn(electron, [app, "--link"], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  child = started;
  started.stdin?.on("error", () => {
  });
  started.on("error", (error) => ctx.log.warn(`pet app failed to start: ${String(error)}`));
  started.on("exit", (code, signal) => {
    if (child === started) child = null;
    if (stopping || code === 0) return;
    const again = (ms) => setTimeout(() => {
      if (!stopping && !child) safely(ctx, "restart", () => run(ctx, electron, app));
    }, ms);
    if (code === TAKEOVER_EXIT) {
      if (takeovers++ < TAKEOVER_TRIES) again(TAKEOVER_DELAY_MS);
      else ctx.log.warn("another pet app keeps running; not starting one");
      return;
    }
    ctx.log.warn(`pet app exited (${signal ?? code})`);
    if (restarts++ < MAX_RESTARTS) again(2e3);
  });
  send({ type: "hello", v: LINK_VERSION });
  if (focus !== void 0) send({ type: "focus", sessionId: focus });
}
async function bring(ctx, options) {
  if (!supported()) {
    ctx.log.info(`pet: the desktop pet runs on macOS with Apple silicon, and this is ${process.platform} ${process.arch}; not starting it.`);
    return;
  }
  const app = join2(options.app ?? here, "app", "main.cjs");
  for (let tries = 1; !stopping && !child; tries++) {
    const stop = fetching = new AbortController();
    const electron = await (options.bring ?? ensureRuntime)(petHome(), { signal: stop.signal, log: (message) => ctx.log.info(`pet: ${message}`) });
    if (electron && !stopping && !child) {
      run(ctx, electron, app);
      return;
    }
    if (electron || stopping || tries >= FETCH_TRIES) return;
    ctx.log.info("pet: will try to have Electron again in a minute.");
    await delay(options.retryMs ?? RETRY_MS);
  }
}
function safely(ctx, what, action) {
  try {
    action();
  } catch (error) {
    ctx.log.warn(`${what}: ${String(error)}`);
  }
}
function activate(ctx, options = {}) {
  stopping = false;
  safely(ctx, "start", () => {
    void bring(ctx, options).catch((error) => ctx.log.warn(`start: ${String(error)}`));
  });
  const onError = (what) => (error) => ctx.log.warn(`${what} subscription: ${String(error)}`);
  safely(ctx, "workbench", () => subscriptions.push(ctx.workbench.onDidChange(({ sessions }) => {
    const next = focusedSession(sessions);
    if (next === focus) return;
    focus = next;
    send({ type: "focus", sessionId: next });
  }, onError("workbench"))));
  safely(ctx, "models", () => subscriptions.push(ctx.models.onDidGenerate((metrics) => {
    const { sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs } = metrics;
    send({ type: "generate", sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs });
  }, onError("models"))));
}
function deactivate() {
  stopping = true;
  fetching?.abort();
  for (const subscription of subscriptions.splice(0)) {
    try {
      subscription.dispose();
    } catch {
    }
  }
  const leaving = child;
  child = null;
  if (!leaving) return;
  try {
    leaving.stdin?.end();
  } catch {
  }
  setTimeout(() => {
    if (leaving.exitCode === null) leaving.kill();
  }, 800).unref();
}
export {
  activate,
  deactivate
};
