// Where the pet keeps its own files, shared by the app and the CLI. Never inside ZCode's install
// directory or ZCode's files: the plugin goes in through ZCode's own plugin manager, the Electron
// it runs on is fetched under `runtime/` (src/plugin/runtime.ts), and the one thing the developer's
// CLI puts here is a copy of the marketplace (cli/index.ts).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolvePet, type PetSpec, type ResolvedPet } from "../shared/pet.ts";

export function petHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.ZCODE_PET_HOME || join(homedir(), ".zcode-pet");
}

export const paths = {
  config: (home: string) => join(home, "config.json"),
  log: (home: string) => join(home, "app.log"),
  position: (home: string) => join(home, "pet-position.json"),
  /** The repository's marketplace, copied here for ZCode to read while the plugin is worked on. */
  marketplace: (home: string) => join(home, "marketplace"),
};

/** config.json: the pet's settings (shared/pet.ts PetSpec), flat. A missing file is all defaults. */
export function readSpec(home: string): PetSpec {
  let text: string;
  try {
    text = readFileSync(paths.config(home), "utf8");
  } catch {
    return {};
  }
  const raw: unknown = JSON.parse(text);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as PetSpec) : {};
}

/**
 * Writes some settings into config.json, keeping whatever else it holds. A config.json that does
 * not parse is left alone and this throws: it is the user's file, mid-edit perhaps.
 */
export function writeSpec(home: string, patch: PetSpec): void {
  const current = readSpec(home);
  mkdirSync(home, { recursive: true });
  const file = paths.config(home);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`);
  renameSync(tmp, file);
}

/** The app exists to show her: on unless turned off, and always on the desktop. */
export function resolveSettings(spec: PetSpec, desktopAvailable: boolean): ResolvedPet {
  return resolvePet({ ...spec, enabled: spec.enabled !== false, desktop: true }, true, desktopAvailable);
}
