// The hooks' inbox: plugins/zcode-pet/hooks/note.sh drops each hook payload there as one file, written under
// a .tmp name and renamed when complete. Kept free of electron imports so it can be tested outside
// Electron. The payloads are read once and deleted at once; they can carry tool input (a command,
// a file's new content), and nothing of them is kept or logged beyond the few ids pet-state.ts takes.
import { mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** More than this per poll is a backlog from some failure; the rest is dropped, it is stale anyway. */
const MAX_FILES = 64;
/** A payload bigger than this is not read: the ids it would give are at its start, but JSON needs it all. */
const MAX_BYTES = 4 * 1024 * 1024;

export interface Inbox {
  /** Hands over every complete payload that arrived since the last call, oldest first. */
  drain(onPayload: (payload: unknown) => void): void;
  /** Marks the app as running so the hook script starts writing, and empties the inbox. */
  open(pid: number): void;
  /** Stops the hook script writing and empties the inbox. */
  close(): void;
}

export function createInbox(home: string, log: (message: string) => void): Inbox {
  const dir = join(home, "inbox");
  const alive = join(home, "alive");

  function clear() {
    rmSync(dir, { recursive: true, force: true });
  }

  return {
    drain(onPayload) {
      let names: string[];
      try {
        names = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
      } catch {
        return;
      }
      for (const [index, name] of names.entries()) {
        const file = join(dir, name);
        let text = "";
        try {
          if (index < MAX_FILES) text = readFileSync(file, "utf8");
        } catch (error) {
          log(`inbox read failed: ${String(error)}`);
        }
        try { unlinkSync(file); } catch { /* Gone already. */ }
        if (!text || text.length > MAX_BYTES) continue;
        try {
          onPayload(JSON.parse(text));
        } catch {
          // Not a hook payload; nothing to tell from it.
        }
      }
    },
    open(pid) {
      clear();
      mkdirSync(dir, { recursive: true });
      writeFileSync(alive, String(pid));
    },
    close() {
      rmSync(alive, { force: true });
      clear();
    },
  };
}
