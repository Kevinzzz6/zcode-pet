// src/shared/bridge.ts
import { createConnection, createServer } from "node:net";
import { join } from "node:path";

// src/shared/link.ts
var LINK_VERSION = 1;
function encodeLink(message) {
  return `${JSON.stringify(message)}
`;
}

// src/shared/bridge.ts
var endpoint = (home) => join(home, "bridge", "zcode.sock");
function connectPet(home, retryMs = 3e3) {
  let current;
  let focus;
  let retry;
  let stopped = false;
  function connect() {
    if (stopped) return;
    try {
      const socket = createConnection(endpoint(home));
      socket.unref();
      socket.on("error", () => socket.destroy());
      socket.on("connect", () => {
        if (stopped) return socket.destroy();
        socket.write(encodeLink({ type: "hello", v: LINK_VERSION }));
        if (focus) socket.write(encodeLink(focus));
      });
      socket.once("close", () => {
        current = void 0;
        if (!stopped) retry = setTimeout(connect, retryMs).unref();
      });
      current = socket;
    } catch {
      retry = setTimeout(connect, retryMs).unref();
    }
  }
  connect();
  return {
    send(msg) {
      if (msg.type === "focus") focus = msg;
      if (current?.readyState === "open" && current.writable && current.writableLength < 65536)
        current.write(encodeLink(msg));
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      current?.destroy();
    }
  };
}

// src/app/home.ts
import { homedir } from "node:os";
import { join as join2 } from "node:path";

// src/shared/pet-state.ts
var PET_TIMING = {
  /** How long "done" / "error" stay before the pet calms down to idle. */
  resultMs: 3e4,
  /** How long a conversation whose turn ended counts as finished in the bubble's status row. */
  doneMs: 10 * 6e4,
  /** An open turn without any event for this long is assumed over (ZCode quit mid-turn, a lost line). */
  staleMs: 10 * 6e4,
  /** A card nobody answered for this long is assumed gone. */
  promptStaleMs: 4 * 60 * 6e4,
  /** How long after its PreToolUse a tool call may take to begin before it counts as a card waiting for the user. */
  cardMs: 2e3,
  /** Minimum time a calm mood is shown before another calm mood replaces it. */
  holdMs: 1500
};
var SETTLED_MS = 5 * 6e4;

// src/shared/pet-tps.ts
var TPS_TIMING = {
  /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
  finalMs: 12e3,
  /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
  streamingMs: 2e3,
  /** A turn without any event for this long is assumed over, as in pet-state.ts. */
  staleMs: 10 * 6e4
};

// src/app/home.ts
function petHome(env = process.env) {
  return env.ZCODE_PET_HOME || join2(homedir(), ".zcode-pet");
}

// src/plugin/extension.ts
var bridge;
var subscriptions = [];
function focusedSession(sessions) {
  const shown = sessions.find((session) => session.focused) ?? (sessions.length === 1 ? sessions[0] : void 0);
  return shown && !shown.isDraft ? shown.sessionId : null;
}
function safely(ctx, what, action) {
  try {
    action();
  } catch (error) {
    ctx.log.warn(`${what}: ${String(error)}`);
  }
}
function activate(ctx) {
  deactivate();
  const client = bridge = connectPet(petHome());
  const onError = (what) => (error) => ctx.log.warn(`${what} subscription: ${String(error)}`);
  safely(ctx, "workbench", () => subscriptions.push(ctx.workbench.onDidChange(({ sessions }) => {
    const next = focusedSession(sessions);
    client.send({ type: "focus", sessionId: next });
  }, onError("workbench"))));
  safely(ctx, "models", () => subscriptions.push(ctx.models.onDidGenerate((metrics) => {
    const { sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs } = metrics;
    client.send({ type: "generate", sessionId, phase, outputTokensPerSecond, requestId, outputTokens, timeToFirstTokenMs });
  }, onError("models"))));
}
function deactivate() {
  bridge?.close();
  bridge = void 0;
  for (const subscription of subscriptions.splice(0)) {
    try {
      subscription.dispose();
    } catch {
    }
  }
}
export {
  activate,
  deactivate
};
