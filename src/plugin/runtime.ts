// The Electron that runs the pet app. The plugin carries the app (plugins/zcode-pet/app) but not
// the 282 MB that runs it: a repository would not hold a file that size. So the first time a
// machine needs it, this downloads Electron's own archive for that machine, checks it against the
// sum pinned here, unpacks it under the pet's home and keeps it there. Node, no electron imports:
// the extension (src/plugin/extension.ts) and the CLI (src/cli/index.ts) both call it, and the
// tests (test/runtime.test.ts) run it against whatever they hand in.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const RUNTIME = {
  /** The Electron the app is built and tried with. */
  electron: "41.10.7",
  /**
   * The SHA-256 of the archive Electron publishes for each machine, from its SHASUMS256.txt. An
   * archive counts for what it is only as far as it matches this, wherever it was had from. To
   * move on to another Electron: change the version, take the sums from that release's
   * SHASUMS256.txt, and run the tests with ZCODE_PET_LIVE=1 to have them check both.
   */
  sha256: {
    "darwin-arm64": "7497a1f398c7bcac208fce96c73d297b1d63924624361a1a21930cd666cc4bbc",
  } as Record<string, string>,
  /** Where the archive is had from, in order; {v} is the version. */
  origins: [
    "https://github.com/electron/electron/releases/download/v{v}/",
    "https://npmmirror.com/mirrors/electron/{v}/",
  ],
  /** About how large the archive is: for the log only. */
  megabytes: 110,
  /** An attempt that gets no bytes for this long is given up, for the next origin. */
  stallMs: 30_000,
  /** A staging folder that says who made it, and does not for this long, is nobody's. */
  orphanMs: 10_000,
  /** How long a start waits for another that is already fetching. */
  waitMs: 30 * 60_000,
};

/** The machines the pet runs on. Elsewhere the extension says so and does nothing. */
export function supported(platform: string = process.platform, arch: string = process.arch): boolean {
  return platform === "darwin" && arch === "arm64";
}

const machine = () => `${process.platform}-${process.arch}`;
export const archiveName = () => `electron-v${RUNTIME.electron}-${machine()}.zip`;
/** The unpacked Electron: one folder per version, so that an update never mixes two. */
export const runtimeDir = (home: string) => join(home, "runtime", `electron-${RUNTIME.electron}`);
export const runtimeBinary = (home: string) => join(runtimeDir(home), "Electron.app", "Contents", "MacOS", "Electron");

/** Enough of `fetch` to fetch with: Node's response body can be read chunk by chunk. */
export type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; body: AsyncIterable<Uint8Array> | null }>;

export interface RuntimeDeps {
  fetch?: Fetch;
  /** Unpacks an archive into an empty folder; ditto, on macOS. */
  unpack?: (archive: string, into: string) => void;
  log?: (message: string) => void;
  /** Aborting ends the attempt at once. */
  signal?: AbortSignal;
  /** For the tests: how time passes, how long things wait, whether a process is still running. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  alive?: (pid: number) => boolean;
  stallMs?: number;
  waitMs?: number;
  /** For the tests: the sum the archive must have, instead of the pinned one. */
  sum?: string;
}

/** macOS's own: it keeps what an app bundle needs of an archive, links and modes, and adds nothing. */
function ditto(archive: string, into: string) {
  const done = spawnSync("/usr/bin/ditto", ["-x", "-k", archive, into], { encoding: "utf8" });
  if (done.error || done.status !== 0) throw new Error(`ditto could not unpack it: ${done.error?.message ?? done.stderr.trim() ?? `exit ${done.status}`}`);
}

/** Whether a process is running: another user's counts, as a process one cannot signal does. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Streams a URL into a file: one attempt, given up as soon as told, or once no bytes come. */
async function download(url: string, into: string, stallMs: number, signal: AbortSignal, fetcher: Fetch): Promise<void> {
  const attempt = new AbortController();
  let stalled = false;
  let last = Date.now();
  const stop = () => attempt.abort();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const watch = setInterval(() => { if (Date.now() - last > stallMs) { stalled = true; attempt.abort(); } }, 250);
  try {
    try {
      const response = await fetcher(url, { signal: attempt.signal });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const meter = new Transform({ transform(chunk: Buffer, _encoding, done) { last = Date.now(); done(null, chunk); } });
      await pipeline(Readable.from(response.body), meter, createWriteStream(into));
    } catch (error) {
      // What was called off says little for itself, before or after it began to answer: say why.
      if (stalled) throw new Error(`no bytes for ${Math.round(stallMs / 1000)} s`);
      if (signal.aborted) throw new Error("stopped");
      throw error;
    }
  } finally {
    clearInterval(watch);
    signal.removeEventListener("abort", stop);
  }
}

const sha256 = (file: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});

/** The folder the archive unpacked into that holds Electron.app: its root, or the one folder in it. */
function electronIn(unpacked: string): string {
  if (existsSync(join(unpacked, "Electron.app"))) return unpacked;
  const entries = readdirSync(unpacked);
  if (entries.length === 1 && existsSync(join(unpacked, entries[0]!, "Electron.app"))) return join(unpacked, entries[0]!);
  throw new Error("the archive holds no Electron.app");
}

/** The process that made the staging folder, if it has said which it is. */
function ownerOf(stage: string): number | null {
  try {
    const pid = Number(readFileSync(join(stage, "owner"), "utf8"));
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * What to make of a staging folder this start did not make. Busy while the start that made it is
 * at it, or has not yet said which it is; a wreck once that start is gone, or has not said for so
 * long that it never will; gone once it is cleared away.
 */
function stateOf(stage: string, alive: (pid: number) => boolean, now: () => number): "busy" | "wreck" | "gone" {
  if (!existsSync(stage)) return "gone";
  const owner = ownerOf(stage);
  if (owner !== null) return alive(owner) ? "busy" : "wreck";
  return now() - statSync(stage).mtimeMs >= RUNTIME.orphanMs ? "wreck" : "busy";
}

/**
 * The Electron that runs the pet: the one the machine has, else one fetched now. Null, having said
 * why, on a machine the pet does not run on and when the archive could not be had: nothing runs
 * then, and the next start tries again. Never throws. Two starts do not fetch at once: making the
 * staging folder is what only one of them manages, and the other waits for it, or takes over once
 * that one is gone.
 */
export async function ensureRuntime(home: string, deps: RuntimeDeps = {}): Promise<string | null> {
  const log = deps.log ?? (() => {});
  // A signal is always there to be given: one that is never given unless asked for.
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
  /** Whether this start made the staging folder, and so is the one to remove it. */
  let held = false;
  try {
    mkdirSync(root, { recursive: true });
    // The staging folder is the lock: made by one start, left alone while its maker is at it, and
    // taken over once that one is gone.
    for (let looks = 0; !held && !signal.aborted && !existsSync(binary) && looks < 5; looks++) {
      try {
        mkdirSync(stage);
        held = true;
        writeFileSync(join(stage, "owner"), `${process.pid}\n`);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const other = stateOf(stage, alive, now);
      if (other === "wreck") {
        rmSync(stage, { recursive: true, force: true });
      } else if (other === "busy") {
        log("another start is already fetching Electron; waiting for it");
        const until = now() + (deps.waitMs ?? RUNTIME.waitMs);
        while (!existsSync(binary) && !signal.aborted && now() < until && stateOf(stage, alive, now) === "busy") await (deps.sleep ?? pause)(1000);
        if (existsSync(binary)) {
          log("the other start got Electron");
          return binary;
        }
        if (signal.aborted) break;
        // Still at it after all that time: not this start's to take.
        if (stateOf(stage, alive, now) === "busy") {
          log("gave up waiting for the other start that was fetching Electron");
          return null;
        }
      }
      // Gone or a wreck: the next look is this start's own.
    }
    if (!held || signal.aborted) return existsSync(binary) ? binary : null;

    log(`fetching Electron ${RUNTIME.electron} (${RUNTIME.megabytes} MB); this happens once`);
    const fetcher = deps.fetch ?? (globalThis.fetch as unknown as Fetch);
    for (const origin of RUNTIME.origins) {
      if (signal?.aborted) break;
      const url = `${origin.replace("{v}", RUNTIME.electron)}${archiveName()}`;
      try {
        await download(url, archive, deps.stallMs ?? RUNTIME.stallMs, signal!, fetcher);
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
    // Only the start that made it empties it: another's is still its work.
    if (held) rmSync(stage, { recursive: true, force: true });
  }
}
