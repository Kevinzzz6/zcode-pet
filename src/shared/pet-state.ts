// Turns ZCode's activity into the one mood the pet shows. Pure, no node or DOM imports: tested
// against recorded log lines. Legacy events are parsed here, Rust interactions in app/zcode-rust.ts.
//
// - ZCode's JSONL event log (~/.zcode/cli/log/zcode-<local date>.jsonl), for turns and tools.
// - ZCode's hooks, through the plugin's inbox (app/inbox.ts): `PermissionRequest` as an approval
//   card appears, `PreToolUse` of AskUserQuestion as a question does. The log has nothing while
//   ZCode waits for the user, so the hooks are the only "waiting" signals; the log says when it
//   ends. Of what the hook's payload says of the card only its kind and its tool are kept
//   (parseHookEvent): the bubble tells what there is to do, never the command or the question on it.
// - One card is told of by no hook: in ZCode's guarded mode a dangerous command asks for the user
//   once, and that request skips the PermissionRequest hook (its approvalMode is "user-once"). The
//   `PreToolUse` of Bash is taken instead (TOOL_OFFERED): a tool call ZCode has not begun a while
//   after it was told of is waiting on a card, and counts as one until the log says otherwise.
//
// - The Rust CLI reports actual requests and answers in its own log. It also emits the old hooks
//   for ordinary commands, without the legacy tool.call.* lines. Never infer cards from those.
//
// Sessions are tracked separately and merged by urgency, so a question waiting in one session is
// never hidden by another session that is merely busy. Subagents log under their own session id
// (`sess_subagent_<agentId>`) and are closed by the parent's subagent.* event.

export type PetMood = "idle" | "thinking" | "working" | "waiting" | "done" | "error";

export const PET_MOODS: readonly PetMood[] = ["idle", "thinking", "working", "waiting", "done", "error"];

/** Most urgent first. */
export const URGENCY: readonly PetMood[] = ["waiting", "error", "working", "thinking", "done", "idle"];

export const PET_TIMING = {
  /** How long "done" / "error" stay before the pet calms down to idle. */
  resultMs: 30_000,
  /** How long a conversation whose turn ended counts as finished in the bubble's status row. */
  doneMs: 10 * 60_000,
  /** An open turn without any event for this long is assumed over (ZCode quit mid-turn, a lost line). */
  staleMs: 10 * 60_000,
  /** A card nobody answered for this long is assumed gone. */
  promptStaleMs: 4 * 60 * 60_000,
  /** How long after its PreToolUse a tool call may take to begin before it counts as a card waiting for the user. */
  cardMs: 2_000,
  /** Minimum time a calm mood is shown before another calm mood replaces it. */
  holdMs: 1500,
};

type PetTiming = typeof PET_TIMING;

interface PetEvent {
  /** A ZCode log event name, PROMPT_SHOWN or TOOL_OFFERED. */
  event: string;
  sessionId: string;
  toolCallId?: string;
  /** With TOOL_OFFERED: the tool about to run. */
  tool?: string;
  status?: string;
  agentId?: string;
  parentSessionId?: string;
  querySource?: string;
  /** Pairs a shown card with its tool.permission.resolved: the card's interaction id (`perm_…`). */
  requestId?: string;
  /** With PROMPT_SHOWN: what the card is about, as its hook's payload says. */
  prompt?: PetPrompt;
}

/** What a card waiting for the user is; kept in memory only. Only what the bubble tells of it: the command, the file or the question on it stay out of the pet. */
export interface PetPrompt {
  /** "permission": a tool waiting to be allowed. "question": ZCode's question tool, answered in its card. */
  kind: "permission" | "question";
  /** The tool's name. */
  tool: string;
  /** Rust's typed interactions carry no useful tool name for MCP, questions or plans. */
  category?: WaitingKind;
}

export type RustActivity = { sessionId: string; at: number } & (
  | { kind: "asked"; requestId: string; prompt: PetPrompt }
  | { kind: "answered"; requestId: string }
  | { kind: "active" | "closed" | "done" | "error" }
  | { kind: "turn"; startedAt: number }
);

/** A card waiting for the user, for the bubble to tell of it (app/pet-service.ts). */
export interface PetWaiting {
  /** The interaction id the card is known by. */
  id: string;
  sessionId: string;
  /** When its hook said so: epoch ms. */
  at: number;
  /** Null only for a card reported without its payload's say, which an older plugin's hooks would. */
  prompt: PetPrompt | null;}

/** Not a log event: a question or approval card appeared (parseHookEvent). */
export const PROMPT_SHOWN = "pet.prompt.shown";
/** Not a log event either: ZCode is about to run a tool call (the PreToolUse of any tool but the question one). */
export const TOOL_OFFERED = "pet.tool.offered";

/** What a card asks the user to do, as the bubble's status row counts the cards. */
export type WaitingKind = "bash" | "edit" | "plan" | "question" | "command" | "network" | "permission" | "mcp" | "other";
export const WAITING_KINDS: readonly WaitingKind[] = ["bash", "edit", "plan", "question", "command", "network", "permission", "mcp", "other"];
/** Tools whose card is a confirmation of a file edit. */
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** The plan leaving plan mode is behind, as its tool's card. */
const PLAN_TOOL = "ExitPlanMode";

/** Under which of the status row's kinds a waiting card counts. */
export function promptKind(prompt: PetPrompt): WaitingKind {
  if (prompt.category) return prompt.category;
  // The question tool goes through the permission flow too, so its card can be told of as an approval.
  if (prompt.kind === "question" || prompt.tool === QUESTION_TOOL) return "question";
  if (prompt.tool === "Bash") return "bash";
  if (prompt.tool === PLAN_TOOL) return "plan";
  return EDIT_TOOLS.has(prompt.tool) ? "edit" : "other";
}

/** Cards that go through ZCode's permission flow end with a tool.permission.resolved of the same id. */
const PERMISSION_PREFIX = "perm_";
/**
 * Hooks reach the pet through a file, the log through another, each read on its own poll: a card
 * answered at once (or approved by a rule) can be resolved in the log before its hook is read.
 * Resolutions are remembered this long so such a late hook is not taken for a new card.
 */
const SETTLED_MS = 5 * 60_000;
const SUBAGENT_PREFIX = "sess_subagent_";
const isSubagent = (sessionId: string) => sessionId.startsWith(SUBAGENT_PREFIX);

/** Cheap prefilter: most log lines are model diagnostics and persistence noise. */
const RELEVANT = /"event":"(?:turn\.(?:started|completed|failed)|model\.request\.started|tool\.call\.(?:started|completed|failed)|tool\.permission\.(?:resolved|denied)|subagent\.(?:completed|failed|background\.(?:completed|stopped|failed)))"/;

/** Query sources that belong to a user-visible turn; others (titles, summaries) never open one. */
const TURN_SOURCES = new Set(["main_turn", "subagent"]);

/** ZCode's question tool: the user answers inside the card, no permission flow involved. */
const QUESTION_TOOL = "AskUserQuestion";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function parseLogLine(line: string): PetEvent | null {
  if (!RELEVANT.test(line)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const entry = record(raw);
  const event = text(entry.event);
  const sessionId = text(entry.sessionId);
  if (!event || !sessionId) return null;
  const context = record(entry.context);
  return {
    event,
    sessionId,
    toolCallId: text(entry.toolCallId),
    status: text(entry.status),
    agentId: text(context.agentId),
    parentSessionId: text(context.parentSessionId),
    querySource: text(context.querySource),
    requestId: text(context.requestId),
  };
}

/**
 * One hook payload, as the plugin's hook script saved it (stdin of a ZCode hook: `hook_event_name`,
 * `session_id`, `tool_name`, `tool_use_id`, the tool's `tool_input`, and `requestId` for
 * PermissionRequest). A card counts as such, and of it only what it is: its kind and its tool. What
 * is on it, the command or the question, is not taken. The PreToolUse of any other tool only says
 * the call is about to run: whether a card comes up for it is for the tracker to tell (TOOL_OFFERED).
 */
export function parseHookEvent(payload: unknown): PetEvent | null {
  const hook = record(payload);
  const sessionId = text(hook.session_id);
  const toolCallId = text(hook.tool_use_id);
  if (!sessionId) return null;
  if (hook.hook_event_name === "PermissionRequest") {
    const requestId = text(hook.requestId) ?? (toolCallId && `tool_${toolCallId}`);
    if (!requestId) return null;
    return { event: PROMPT_SHOWN, sessionId, requestId, toolCallId, prompt: { kind: "permission", tool: text(hook.tool_name) ?? "" } };
  }
  if (hook.hook_event_name === "PreToolUse" && toolCallId) {
    const tool = text(hook.tool_name) ?? "";
    // The question tool asks the user in every mode of ZCode's: its hook is a card, there and then.
    if (tool === QUESTION_TOOL) return { event: PROMPT_SHOWN, sessionId, requestId: `ask_${toolCallId}`, toolCallId, prompt: { kind: "question", tool } };
    return { event: TOOL_OFFERED, sessionId, toolCallId, tool };
  }
  return null;
}

interface Session {
  open: boolean;
  /** Running tool calls. */
  tools: Set<string>;
  result: "done" | "error" | null;
  /** Last event, or when the result was reached. */
  at: number;
}

export function createPetTracker(timing: PetTiming = PET_TIMING) {
  const sessions = new Map<string, Session>();
  /** The main conversations seen since the pet was turned on. */
  const seen = new Set<string>();
  /** When each main conversation's turn last ended; kept for PET_TIMING.doneMs. */
  const ended = new Map<string, number>();
  const errors = new Map<string, number>();
  /** Shown cards not answered yet, by interaction id; `toolCallId` is the tool the card is about. */
  const prompts = new Map<string, { sessionId: string; at: number; toolCallId?: string; prompt: PetPrompt | null }>();
  /** Tool calls told of by their PreToolUse and not begun yet, by tool call id: each may be waiting on a card. */
  const offered = new Map<string, { sessionId: string; tool: string; at: number }>();
  /** Resolved interaction ids and finished tool calls (`tool:<id>`), with when; see SETTLED_MS. */
  const settled = new Map<string, number>();
  // Evidence must come from the current legacy turn. Hooks cannot extend its lifetime.
  const followed = new Map<string, number>();
  const rust = new Set<string>();
  const parents = new Map<string, string>();
  function mainSession(id: string): string | undefined {
    const visited = new Set<string>();
    while (isSubagent(id)) {
      const parent = parents.get(id);
      if (!parent || visited.has(id)) return undefined;
      visited.add(id);
      id = parent;
    }
    return id;
  }

  function settle(key: string, now: number) {
    settled.set(key, now);
    prompts.delete(key);
    if (key.startsWith("tool:")) for (const [requestId, prompt] of prompts) if (`tool:${prompt.toolCallId}` === key) prompts.delete(requestId);
  }

  function opened(id: string, now: number): Session {
    const session = sessions.get(id) ?? { open: true, tools: new Set<string>(), result: null, at: now };
    session.open = true;
    session.result = null;
    session.at = now;
    sessions.set(id, session);
    if (!isSubagent(id)) {
      seen.add(id);
      errors.delete(id);
      ended.delete(id);
    }
    return session;
  }

  function clearCards(id: string, before = Infinity) {
    for (const [requestId, prompt] of prompts) if (prompt.sessionId === id && prompt.at < before) prompts.delete(requestId);
    for (const [toolCallId, offer] of offered) if (offer.sessionId === id) offered.delete(toolCallId);
  }

  function finish(id: string, result: Session["result"], now: number) {
    followed.delete(id);
    clearCards(id);
    if (result) sessions.set(id, { open: false, tools: new Set(), result, at: now });
    else sessions.delete(id);
    // Only a turn that ended counts as finished: one stopped by hand, or failed, leaves nothing.
    if (isSubagent(id)) return;
    if (result === "error") errors.set(id,now);
    else errors.delete(id);
    if (result === "done") {
      seen.add(id);
      ended.set(id, now);
    } else ended.delete(id);
  }

  /** Activity outside a known turn only counts when it belongs to a turn (pet enabled mid-turn). */
  const opens = (event: PetEvent) => sessions.get(event.sessionId)?.open === true || TURN_SOURCES.has(event.querySource ?? "");

  function ingestRust(event: RustActivity) {
    const { sessionId: id, at } = event;
    if (!rust.has(id)) {
      if (event.kind !== "active" && event.kind !== "asked") {
        if (event.kind === "answered") settle(JSON.stringify([id, event.requestId]), at);
        return;
      }
      // A migrated session keeps its id. Discard any legacy hooks, including inferred cards.
      finish(id, null, at);
      rust.add(id);
    }
    switch (event.kind) {
      case "closed": return finish(id, null, at);
      case "done": return finish(id, "done", at);
      case "error": return finish(id, "error", at);
      case "turn": return clearCards(id, event.startedAt);
      case "active": opened(id, at); break;
      case "asked":
      case "answered": {
        const key = JSON.stringify([id, event.requestId]);
        if (event.kind === "answered") {
          settle(key, at);
          if (sessions.get(id)?.open) opened(id, at);
        } else if (!settled.has(key) && !prompts.has(key)) {
          opened(id, at);
          prompts.set(key, { sessionId: id, at, prompt: event.prompt });
        }
        break;
      }
    }
  }

  function ingest(event: PetEvent, now: number) {
    if (rust.has(event.sessionId)) {
      // Only a new, explicit legacy turn can switch the source back.
      if (event.event !== "turn.started") return;
      rust.delete(event.sessionId);
      clearCards(event.sessionId);
    }
    if (event.event === PROMPT_SHOWN) {
      if (!event.requestId || prompts.has(event.requestId) || settled.has(event.requestId)) return;
      if (event.toolCallId) {
        if (settled.has(`tool:${event.toolCallId}`)) return;
        // One card per tool call: the question tool is told of by two hooks, its PreToolUse and its permission request.
        for (const [key, prompt] of prompts) {
          if (prompt.toolCallId !== event.toolCallId) continue;
          if (key !== `card_${event.toolCallId}`) return;
          // Upgrade the inferred card to its real request id, even if the hook arrived late.
          prompts.delete(key);
        }
        offered.delete(event.toolCallId);
      }
      if (!isSubagent(event.sessionId) && followed.has(event.sessionId)) seen.add(event.sessionId);
      // Kept whatever the log says: it tells only while its conversation is one the log follows (shown()).
      prompts.set(event.requestId, { sessionId: event.sessionId, at: now, toolCallId: event.toolCallId, prompt: event.prompt ?? null });
      return;
    }
    if (event.event === TOOL_OFFERED) {
      // Begun, told of as a card, or told of already (the log and the inbox are each read on their
      // own poll): nothing new, and a second offer would but put off counting the call as a card.
      if (!event.toolCallId || settled.has(`tool:${event.toolCallId}`) || offered.has(event.toolCallId)) return;
      for (const prompt of prompts.values()) if (prompt.toolCallId === event.toolCallId) return;
      const last = followed.get(event.sessionId);
      if (last === undefined || now - last > timing.staleMs) return;
      if (!sessions.get(event.sessionId)?.open && !isSubagent(event.sessionId)) return;
      offered.set(event.toolCallId, { sessionId: event.sessionId, tool: event.tool ?? "", at: now });
      return;
    }
    if (event.event === "turn.started" && (followed.has(event.sessionId) || seen.has(event.sessionId))) clearCards(event.sessionId);
    followed.set(event.sessionId, now);
    if (isSubagent(event.sessionId) && event.parentSessionId) parents.set(event.sessionId, event.parentSessionId);
    // A card about no known tool and outside the permission flow logs no resolution; the session
    // moving on means it was answered. Cards about a tool wait for that tool: the question tool's
    // own tool.call.started can be logged after its hook.
    for (const [requestId, prompt] of prompts) {
      if (prompt.sessionId === event.sessionId && !prompt.toolCallId && !requestId.startsWith(PERMISSION_PREFIX)) prompts.delete(requestId);
    }
    // Begun, finished or answered, a tool call is no card, whatever was told of it.
    if (event.toolCallId) {
      offered.delete(event.toolCallId);
      for (const [requestId, prompt] of prompts) if (prompt.toolCallId === event.toolCallId) prompts.delete(requestId);
    }
    // Nothing is logged of a conversation while one of its calls waits on a card: its turn or its
    // model request moving on, or another of its calls beginning, means every call of it not begun
    // yet is over (one refused by a hook, or with an input ZCode would not take, logs no line of its own).
    if (event.event === "turn.started" || event.event === "tool.call.started" || (event.event === "model.request.started" && TURN_SOURCES.has(event.querySource ?? ""))) {
      for (const [toolCallId, offer] of offered) if (offer.sessionId === event.sessionId && toolCallId !== event.toolCallId) offered.delete(toolCallId);
      for (const [key, card] of prompts) if (card.sessionId === event.sessionId && key === `card_${card.toolCallId}`) prompts.delete(key);
    }
    switch (event.event) {
      case "turn.started":
        opened(event.sessionId, now).tools.clear();
        break;
      case "model.request.started":
        if (opens(event)) opened(event.sessionId, now);
        break;
      case "tool.call.started":
        // Remembered as begun, so that a card or an offer told of after it is known for late.
        if (event.toolCallId) settled.set(`tool:${event.toolCallId}`, now);
        if (opens(event)) opened(event.sessionId, now).tools.add(event.toolCallId ?? "");
        break;
      case "tool.call.completed":
      case "tool.call.failed": {
        // A question answered, or a tool approved and run: its card is gone either way.
        if (event.toolCallId) settle(`tool:${event.toolCallId}`, now);
        const session = sessions.get(event.sessionId);
        if (!session?.open) break;
        session.tools.delete(event.toolCallId ?? "");
        session.at = now;
        break;
      }
      // Answered, approved or denied alike.
      case "tool.permission.resolved":
      case "tool.permission.denied":
        if (event.toolCallId) settle(`tool:${event.toolCallId}`, now);
        if (event.requestId) settle(event.requestId, now);
        break;
      // A subagent's own turn ending is not news for the user; its parent's turn reports the outcome.
      case "turn.completed":
        finish(event.sessionId, isSubagent(event.sessionId) ? null : "done", now);
        break;
      case "turn.failed":
        // Stopping a turn by hand is logged as a failure with status "cancelled": not an error.
        finish(event.sessionId, isSubagent(event.sessionId) || ["cancelled", "canceled", "aborted"].includes(event.status ?? "") ? null : "error", now);
        break;
      default:
        // subagent.completed / subagent.background.*: logged by the parent, naming the child.
        if (event.event.startsWith("subagent.") && event.agentId) {
          const child = `${SUBAGENT_PREFIX}${event.agentId}`;
          finish(child, null, now);
          parents.delete(child);
        }
    }
  }

  function sessionMood(session: Session, now: number): PetMood | null {
    const age = now - session.at;
    if (!session.open) return session.result && age < timing.resultMs ? session.result : null;
    if (age > timing.staleMs) return null;
    return session.tools.size ? "working" : "thinking";
  }

  /**
   * Forgets what need not be remembered, and counts as cards the tool calls not begun within
   * PET_TIMING.cardMs of their PreToolUse. Runs before anything is asked of the tracker.
   */
  function sweep(now: number) {
    for (const [requestId, prompt] of prompts) if (now - prompt.at > timing.promptStaleMs) prompts.delete(requestId);
    for (const [key, at] of settled) if (now - at > SETTLED_MS) settled.delete(key);
    for (const [toolCallId, offer] of offered) {
      if (now - offer.at <= timing.cardMs) continue;
      offered.delete(toolCallId);
      // Unless the log carries no tool call of that conversation (see `followed`): then nothing
      // would ever end such a card, and it is not one.
      if (!followed.has(offer.sessionId)) continue;
      prompts.set(`card_${toolCallId}`, { sessionId: offer.sessionId, at: offer.at, toolCallId, prompt: { kind: "permission", tool: offer.tool } });
    }
  }

  /** The cards that tell: those of conversations the log follows (see `followed`). */
  const visible = (id: string) => followed.has(id) || rust.has(id);
  const shown = () => [...prompts.values()].filter((prompt) => visible(prompt.sessionId));

  function mood(now: number): PetMood {
    sweep(now);
    const cards = shown();
    let best = cards.length ? 0 : URGENCY.length - 1;
    for (const [id, session] of sessions) {
      const own = sessionMood(session, now);
      if (own === null) {
        if (!cards.some((prompt) => prompt.sessionId === id)) sessions.delete(id);
        continue;
      }
      best = Math.min(best, URGENCY.indexOf(own));
    }
    return URGENCY[best]!;
  }

  /**
   * Every card waiting for the user, oldest first, a tool call not begun in time counted as one
   * (sweep) and only for conversations the log follows; mood() is what drops the ones nobody
   * answered for too long.
   */
  function waiting(): PetWaiting[] {
    return [...prompts].filter(([, { sessionId }]) => visible(sessionId)).sort((a, b) => a[1].at - b[1].at).map(([id, { sessionId, at, prompt }]) => ({ id, sessionId, at, prompt }));
  }

  /** The status row counts each main conversation once. Action cards stay separate. */
  function counts(now: number, rows?: import("./session.ts").SessionRow[]) {
    sweep(now);
    const blocked = new Map<string, import("./session.ts").SessionRow>();
    for (const { sessionId, at, prompt } of shown()) {
      const main = mainSession(sessionId);
      if (!main) continue; // An unlinked child can still show an action without inventing a conversation.
      seen.add(main);
      const row: import("./session.ts").SessionRow = blocked.get(main) ?? { agent: "ZCode", id: main, status: "waiting", at, actions: [] as WaitingKind[] };
      row.updatedAt = Math.max(row.at, row.updatedAt ?? 0, at);
      row.expiresAt = row.updatedAt + timing.promptStaleMs;
      row.at = Math.min(row.at, at);
      row.actions.push(prompt ? promptKind(prompt) : "other");
      if (rust.has(main)) row.source = "rust";
      blocked.set(main, row);
    }
    rows?.push(...blocked.values());
    let active = 0;
    for (const [id, session] of sessions) {
      if (!isSubagent(id) && !blocked.has(id) && session.open && now - session.at <= timing.staleMs) {
        active++;
        rows?.push({ agent: "ZCode", id, status: "active", at: session.at, actions: [], ...(rust.has(id) && { source: "rust" }) });
      }
    }
    let done = 0;
    for (const [id, at] of ended) {
      if (now - at >= timing.doneMs || sessions.get(id)?.open === true) ended.delete(id);
      else if (!blocked.has(id)) {
        done++;
        rows?.push({ agent: "ZCode", id, status: "done", at, actions: [], ...(rust.has(id) && { source: "rust" }) });
      }
    }
    return { total: seen.size, active, done, waitingSessions: blocked.size };
  }

  function failures(now: number) {
    const failed = [];
    for (const [id, at] of errors) {
      if (now - at >= timing.doneMs) errors.delete(id);
      else failed.push({agent:"ZCode", id, at});
    }
    return failed;
  }
  return { ingest, ingestRust, mood, waiting, counts, failures };
}

/**
 * Calm moods (idle / thinking / working) alternate many times a second while an agent works; each
 * is held for `holdMs` before another calm mood replaces it. Moods that ask for attention show at once.
 */
export function createMoodStabilizer(holdMs: number) {
  let shown: PetMood = "idle";
  let since = -Infinity;
  const calm = (mood: PetMood) => mood === "idle" || mood === "thinking" || mood === "working";
  return (next: PetMood, now: number): PetMood => {
    if (next !== shown && (!calm(next) || now - since >= holdMs)) {
      shown = next;
      since = now;
    }
    return shown;
  };
}
