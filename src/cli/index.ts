// zcode-pet: for whoever works on the plugin, run from a build of this repository
// (`npm run pet -- <command>`). It registers the plugin in ZCode through ZCode's own plugin manager
// (`install`), takes it out again (`uninstall`), starts the app by hand (`start`) and says what is
// what (`status`). Users need none of this: the repository is a marketplace, so adding it in ZCode
// and installing zcode-pet from it is the whole install, and the plugin sees to the Electron the
// app runs on itself (src/plugin/runtime.ts).
//
// Users are not made to clone anything: the marketplace is had from the repository on GitHub.
// From a clone ZCode can read that too, but then every edit shows in ZCode; so `install` copies
// the marketplace (marketplace.json and plugins/zcode-pet) into the pet's home and has ZCode add
// that. ZCode's own files and config are never edited here. Without ZCode's CLI, the same is one
// click in its plugin manager, and the steps are printed instead.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { paths, petHome } from "../app/home.ts";
import { ensureRuntime, RUNTIME, runtimeDir } from "../plugin/runtime.ts";

const MARKETPLACE = "zcode-pet-marketplace";
const PLUGIN = `zcode-pet@${MARKETPLACE}`;
/** dist/, and the repository around it: a marketplace, with the plugin built in place. */
const dist = dirname(fileURLToPath(import.meta.url));
const repo = dirname(dist);
const appIn = (marketplace: string) => join(marketplace, "plugins", "zcode-pet", "app", "main.cjs");

/**
 * ZCode's CLI: ZCODE_CLI if set, `zcode` on PATH, else the copy inside ZCode.app on macOS, run by
 * this Node. Run once per command and gone again; null when there is none.
 */
function zcodeCli(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const script = (file: string) => (file.endsWith(".cjs") || file.endsWith(".js") ? [process.execPath, file] : [file]);
  if (env.ZCODE_CLI) return script(env.ZCODE_CLI);
  const names = process.platform === "win32" ? ["zcode.cmd", "zcode.exe"] : ["zcode"];
  for (const dir of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const name of names) if (existsSync(join(dir, name))) return [join(dir, name)];
  }
  const bundled = "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs";
  return process.platform === "darwin" && existsSync(bundled) ? script(bundled) : null;
}

/** Runs one `zcode plugins …` command; its output is shown only when it fails. */
function zcode(cli: string[], ...args: string[]): boolean {
  const [command, ...prefix] = cli;
  const result = spawnSync(command!, [...prefix, "plugins", ...args], { encoding: "utf8", windowsHide: true, shell: process.platform === "win32" && command!.endsWith(".cmd") });
  if (result.status === 0) return true;
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() || String(result.error ?? `exit ${result.status}`);
  console.error(`  zcode plugins ${args.join(" ")}: ${output.split("\n").slice(-3).join("\n  ")}`);
  return false;
}

/** What to do in ZCode instead, when its command line could not do it. */
function byHand(title: string, steps: string[]) {
  console.log(title);
  for (const [index, step] of steps.entries()) console.log(`  ${index + 1}. ${step}`);
  process.exitCode = 1;
}

const RESTART = "Restart ZCode, then confirm enabling \"zcode-pet\" if ZCode asks. The pet appears with ZCode and leaves with it.";

function install() {
  const home = petHome();
  // A copy of its own: ZCode reads the marketplace from this path again on every refresh.
  const marketplace = paths.marketplace(home);
  rmSync(marketplace, { recursive: true, force: true });
  for (const part of ["marketplace.json", "plugins"]) cpSync(join(repo, part), join(marketplace, part), { recursive: true });
  const cli = zcodeCli();
  // Each step is safe to repeat: adding a known marketplace refreshes it, installing an installed
  // plugin keeps it, and updating picks up a newer version after another build.
  const done = cli !== null
    && zcode(cli, "marketplace", "add", marketplace)
    && zcode(cli, "marketplace", "update", MARKETPLACE)
    && zcode(cli, "install", PLUGIN)
    && zcode(cli, "update", PLUGIN);
  if (done) {
    console.log(`installed ${PLUGIN} through ZCode's plugin manager.`);
    console.log(RESTART);
    console.log(`Its first start fetches the Electron it runs on (about ${RUNTIME.megabytes} MB) into ${join(home, "runtime")}, unless the machine has it.`);
    return;
  }
  byHand(cli === null ? "ZCode's command line was not found (set ZCODE_CLI to its path to use it). Install it in ZCode instead:" : "ZCode's command line could not install the plugin. Install it in ZCode instead:", [
    "Settings → Plugins → Discover → +, choose a local folder:",
    `   ${marketplace}`,
    `Install "zcode-pet" from ${MARKETPLACE}, then restart ZCode.`,
  ]);
}

function uninstall(purge: boolean) {
  const home = petHome();
  const cli = zcodeCli();
  // Non-interactive: ZCode's CLI asks for confirmation otherwise and refuses.
  const done = cli !== null && zcode(cli, "uninstall", PLUGIN, "--force") && zcode(cli, "marketplace", "remove", MARKETPLACE);
  if (purge) rmSync(home, { recursive: true, force: true });
  if (done) {
    console.log(`removed ${PLUGIN} from ZCode${purge ? ` and deleted ${home}, the Electron with it` : ""}. Restart ZCode to unload it.`);
    if (!purge && existsSync(runtimeDir(home))) console.log(`The Electron is still in ${join(home, "runtime")}: delete ${home} to be rid of it.`);
    return;
  }
  byHand("Remove it in ZCode instead:", [`Settings → Plugins → Installed → zcode-pet → Uninstall, then remove the ${MARKETPLACE} marketplace.`]);
}

/** Without ZCode's extension: no focused conversation and no live estimate, until quit from the tray. */
async function start() {
  const home = petHome();
  const electron = await ensureRuntime(home, { log: (message) => console.log(message) });
  // The app ZCode was given, if `install` has been run; else the repository's own build.
  const app = [appIn(paths.marketplace(home)), appIn(repo)].find((file) => existsSync(file));
  if (!electron || !app) {
    if (!electron) console.error(`zcode-pet: no Electron to run the pet on; run "npm run build" first, or look above for why it could not be had.`);
    else console.error("zcode-pet: the app is not built; run `npm run build` first.");
    process.exitCode = 1;
    return;
  }
  const child = spawn(electron, [app], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  console.log("started the pet (standalone; quit it from its tray icon).");
}

function status() {
  const home = petHome();
  const cli = zcodeCli();
  let installed = "unknown (ZCode's command line not found)";
  if (cli) {
    const [command, ...prefix] = cli;
    const listed = spawnSync(command!, [...prefix, "plugins", "list"], { encoding: "utf8", windowsHide: true, shell: process.platform === "win32" && command!.endsWith(".cmd") });
    const line = (listed.stdout ?? "").split("\n").find((each) => each.includes(PLUGIN));
    installed = line ? line.replace(/^[-\s]+/, "") : "not installed";
  }
  let running = false;
  try {
    const pid = Number(readFileSync(join(home, "alive"), "utf8"));
    process.kill(pid, 0);
    running = true;
  } catch { /* No pid or no such process. */ }
  const electron = existsSync(join(runtimeDir(home), "Electron.app"));
  console.log(`home:    ${home}`);
  console.log(`plugin:  ${installed}`);
  console.log(`electron: ${electron ? `${RUNTIME.electron} in ${join(home, "runtime")}` : `not on this machine (fetched when ZCode next starts the plugin)`}`);
  console.log(`app:     ${running ? "running" : "not running"}`);
}

const USAGE = `usage: npm run pet -- <command>

  install            register this repository's plugin in ZCode (restart ZCode afterwards)
  uninstall [--purge] remove it again; --purge also deletes ${petHome()}
  start              start the pet without ZCode's extension
  status             show what is installed and running`;

try {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "install") install();
  else if (command === "uninstall") uninstall(rest.includes("--purge"));
  else if (command === "start") await start();
  else if (command === "status") status();
  else {
    console.log(USAGE);
    if (command && command !== "help" && command !== "--help") process.exitCode = 1;
  }
} catch (error) {
  console.error(`zcode-pet: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
