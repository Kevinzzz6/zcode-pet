// The pet's main-process side: follows ZCode's log while the pet is shown, takes the hooks' cards
// (inbox.ts) and the extension's word (link.ts), and pushes the mood, the speed readout and the
// status row's counts whenever they change. Kept free of electron imports so it can be
// tested outside Electron; main.ts only wires IPC to it.
import { encodePet, resolvePet, sameCounts, type PetAssets, type PetPayload, type ResolvedPet, type SessionCounts } from "../shared/pet.ts";
import { createMoodStabilizer, createPetTracker, parseHookEvent, parseLogLine, PET_TIMING, promptKind, type PetMood } from "../shared/pet-state.ts";
import { createTpsTracker, parseTpsLine, sameView, type GenerationEvent, type TpsView, type UsageSource } from "../shared/pet-tps.ts";
import type { Signal } from "./codex-approval.ts";
import { URGENCY, WAITING_KINDS } from "../shared/pet-state.ts";
import { codexSource, emptyCodex, withAgentRates, type CodexStats } from "./codex.ts";
import { dshSource } from "./dsh.ts";
import { claudeSource } from "./claude.ts";
import { emptyAgents, fileSource, type AgentConfig } from "./agent-config.ts";
import { agentCounts, type Failure, type SessionRow } from "../shared/session.ts";
import { createLogTail } from "./pet-log.ts";
import { createRustLog, type RustPaths } from "./zcode-rust.ts";

/** A page that gets the pet's payloads. */
export interface PetPage {
  id: string;
  /** Whether the pet is visible on it, so its readout is worth reading ZCode's usage for. */
  shows: boolean;
  /** The conversation it follows; see TpsViewer in shared/pet-tps.ts. */
  viewing?: string | null;
}

interface SessionAdapter {
  agent?: string;
  poll(time: number): Promise<void>;
  rows(): SessionRow[];
  failures?(now: number): Failure[];
  speed(time: number): { active: number; measured: number; rate: number; turn: number };
  close(): void;
}

interface PetServiceDeps {
  assets: PetAssets;
  logDir: string;
  rust?: RustPaths;
  codexDir?: string;
  claudeDir?: string;
  dshDir?: string;
  home?: string;
  agentConfig?: () => AgentConfig;
  observe?: (rows: SessionRow[], failures: Failure[], now: number) => void;
  onCodex?: (stats: CodexStats) => void;
  /** ZCode's usage rows (pet-usage.ts), read only while the speed readout is on. */
  usage: UsageSource;
  /** Every page that gets payloads, now. */
  pages(): PetPage[];
  /** Delivers a payload to one page. */
  send(page: string, payload: PetPayload): void;
  log(message: string): void;
  pollMs?: number;
  now?: () => number;
}

/**
 * Polled in-process while the pet is on: no helper process, nothing written to ZCode's files.
 * Repeated failures are logged once per message.
 */
export function createPetService({ assets, logDir, rust, codexDir, claudeDir, dshDir, home, agentConfig, observe, onCodex, usage, pages, send, log, pollMs = 500, now = Date.now }: PetServiceDeps) {
  let pet = resolvePet(undefined);
  let codex = emptyCodex();
  let mood: PetMood = "idle";
  /** The readout each page was last sent. */
  const sent = new Map<string, TpsView | null>();
  /** The status row's counts every page was last sent; null while the pet is off. */
  let rows: SessionRow[] = [];
  const seenExtra = new Map<string, Set<string>>();
  const defaults = emptyAgents();
  const config = agentConfig ?? (() => defaults);
  let previousConfig = config();
  let shown: SessionCounts | null = null;
  let running: {
    source?: ReturnType<typeof codexSource>;
    adapters: SessionAdapter[];
    tracker: ReturnType<typeof createPetTracker>;
    speed: ReturnType<typeof createTpsTracker>;
    stabilize: ReturnType<typeof createMoodStabilizer>;
    poll: (time: number) => void;
    timer: ReturnType<typeof setInterval>;
    /** True until the first tick has taken its counts: they are the starting ones, not a change. */
    first: boolean;
  } | null = null;
  const lastError = { mood: "", tps: "" };

  /**
   * What the status row counts: conversations seen, running and done lately, and the cards waiting
   * by what each asks for. mood() is what drops the cards nobody answered for too long, so it runs first.
   */
  function tally(extra: SessionRow[], showZCode: boolean): SessionCounts | null {
    if (!pet.enabled || !running) return null;
    const tracker = running.tracker;
    rows = [...codex.rows, ...extra];
    const z = showZCode ? tracker.counts(now(), rows) : { total: 0 };
    const waiting: SessionCounts["waiting"] = {};
    for (const row of extra) {
      if (!seenExtra.has(row.agent)) seenExtra.set(row.agent, new Set());
      seenExtra.get(row.agent)!.add(row.id);
      for (const kind of row.actions) waiting[kind] = (waiting[kind] ?? 0) + 1;
    }
    for (const { prompt } of showZCode ? tracker.waiting() : []) {
      // A card an older plugin's hooks reported without its payload's say waits all the same.
      const kind = prompt ? promptKind(prompt) : "other";
      waiting[kind] = (waiting[kind] ?? 0) + 1;
    }
    for (const kind of WAITING_KINDS) {
      const n = codex.approvals[kind];
      if (n) waiting[kind] = (waiting[kind] ?? 0) + n;
    }
    if (codex.questions) waiting.question = (waiting.question ?? 0) + codex.questions;
    return {
      total: z.total + codex.total + Array.from(seenExtra.values()).reduce((sum, ids) => sum + ids.size, 0),
      active: rows.filter(row => row.status === "active").length,
      done: rows.filter(row => row.status === "done").length,
      waitingSessions: rows.filter(row => row.status === "waiting").length,
      waiting,
    };
  }

  const payload = (page: string) => encodePet(pet, mood, assets, pet.tps ? sent.get(page) ?? null : null, shown);

  function deliver(page: string) {
    try {
      send(page, payload(page));
    } catch (error) {
      log(`pet update failed: ${String(error)}`);
    }
  }

  /** Logs a failure once, until it changes or that part works again. */
  function failed(part: keyof typeof lastError, error: unknown) {
    if (String(error) !== lastError[part]) log(`pet ${part === "mood" ? "" : "speed readout "}unavailable: ${(lastError[part] = String(error))}`);
  }

  function tick() {
    if (!running) return;
    const time = now();
    const currentConfig = config();
    const { hidden } = currentConfig;
    const showZCode = !hidden.has("ZCode");
    const adapters = running.adapters.filter(a => !a.agent || !hidden.has(a.agent));
    if (currentConfig !== previousConfig) {
      for (const name of seenExtra.keys()) {
        if (hidden.has(name) || (name !== "DSH" && name !== "Claude Code" && !currentConfig.custom.has(name))) seenExtra.delete(name);
      }
    }
    for (const adapter of adapters) void adapter.poll(time).catch(() => failed("mood", "session source unavailable"));
    void running.source?.poll(time);
    codex = hidden.has("Codex") ? emptyCodex() : running.source?.stats(time) ?? emptyCodex();
    onCodex?.(codex);
    try {
      running.poll(time);

      lastError.mood = "";
    } catch (error) {
      failed("mood", error);
    }
    const trackedMood = running.tracker.mood(time);
    const zMood = showZCode ? trackedMood : "idle";
    const combined = URGENCY.indexOf(zMood) < URGENCY.indexOf(codex.mood) ? zMood : codex.mood;
    const extra = adapters.flatMap(adapter => adapter.rows());
    const additional: PetMood = extra.some(row => row.status === "waiting") ? "waiting"
      : extra.some(row => row.status === "active") ? "working"
      : extra.some(row => time - row.at < PET_TIMING.resultMs) ? "done" : "idle";
    const nextMood = running.stabilize(URGENCY.indexOf(combined) < URGENCY.indexOf(additional) ? combined : additional, time);
    const all = pages();
    // The usage database is touched only with the readout on, and only for pages that show the pet; the
    // log is followed for it either way. A failed read shows nothing rather than an old figure.
    let readings = new Map<string, TpsView>();
    if (pet.tps && showZCode) {
      try {
        readings = running.speed.readings(now(), usage, all.filter((page) => page.shows));
        lastError.tps = "";
      } catch (error) {
        failed("tps", error);
      }
    }
    const moodChanged = nextMood !== mood;
    mood = nextMood;
    // Told at once when a card is shown or answered, a conversation starts or ends, or one stops
    // counting as done: not with the next change of mood. What there is when the pet comes on is
    // where it starts, not a change.
    const previous = agentCounts(rows);
    const nextCounts = tally(extra, showZCode);
    if (currentConfig.order?.length) {
      const order = new Map(currentConfig.order.map((name,index)=>[name,index]));
      rows.sort((a,b)=>(order.get(a.agent)??100)-(order.get(b.agent)??100));
    }
    if (observe) {
      const failures = adapters.flatMap(adapter=>adapter.failures?.(time) ?? []);
      if (showZCode) failures.push(...running.tracker.failures(time));
      if (!hidden.has("Codex")) failures.push(...(running.source?.failures(time) ?? []));
      try { observe(rows, failures, time); } catch { failed("mood","reminders unavailable"); }
    }
    const current = agentCounts(rows);
    const countsChanged = !running.first && (!sameCounts(nextCounts, shown) || previousConfig !== currentConfig || JSON.stringify(previous) !== JSON.stringify(current));
    previousConfig = currentConfig;
    running.first = false;
    shown = nextCounts;
    const sources = pet.tps ? [codex, ...adapters.map(adapter => adapter.speed(time))] : [];
    const present = new Set<string>();
    for (const page of all) {
      present.add(page.id);
      const view = pet.tps && page.shows ? withAgentRates(readings.get(page.id), ...sources) : readings.get(page.id);
      const next = view && (view.reading || view.busy || view.last) ? view : null;
      const changed = !sameView(next, sent.get(page.id) ?? null);
      sent.set(page.id, next);
      if (moodChanged || changed || countsChanged) deliver(page.id);
    }
    for (const page of sent.keys()) if (!present.has(page)) sent.delete(page);
  }

  function start() {
    const tracker = createPetTracker();
    // ZCode's figure against the database's, one line per finished turn: numbers and ids only.
    const speed = createTpsTracker(undefined, {
      onCompare: (c) => log(`tps compare session=${c.sessionId} turn=${c.turnId} official=${c.official.toFixed(1)} database=${c.database === null ? "none" : c.database.toFixed(1)}${c.databaseBuffered ? " (buffered)" : ""} requests=${c.requests} peak=${c.peak.toFixed(1)} calibration=${c.calibration === null ? "none" : c.calibration.toFixed(2)} live=${c.live === null ? "none" : `${c.live.value.toFixed(1)}(${c.live.from})`}`),
    });
    const tail = createLogTail(logDir, (line) => {
      const event = parseLogLine(line);
      if (event) tracker.ingest(event, now());
      const speedEvent = parseTpsLine(line);
      if (speedEvent) speed.ingest(speedEvent, now());
    });
    const rustLog = rust && createRustLog(rust, tracker.ingestRust, log);
    const timer = setInterval(tick, pollMs);
    timer.unref?.();
    const source = codexDir ? codexSource(codexDir, now(), log) : undefined;
    const adapters: SessionAdapter[] = [];
    if (claudeDir) adapters.push({ agent: "Claude Code", ...claudeSource(claudeDir) });
    if (dshDir) adapters.push({ agent: "DSH", ...dshSource(dshDir) });
    if (home) adapters.push(fileSource(home, config));
    function poll(time: number) {
      try { tail.poll(); } finally { rustLog?.poll(time); }
    }
    running = { source, adapters, tracker, speed, stabilize: createMoodStabilizer(PET_TIMING.holdMs), poll, timer, first: true };
    tick();
  }

  function stop() {
    if (running) clearInterval(running.timer);
    running?.source?.close();
    for (const adapter of running?.adapters ?? []) adapter.close();
    seenExtra.clear();
    codex = emptyCodex();
    onCodex?.(codex);
    running = null;
    mood = "idle";
    sent.clear();
    shown = null;
    rows = [];
  }

  return {
    /** Applies the resolved settings; starts or stops following the log. */
    configure(next: ResolvedPet) {
      if (JSON.stringify(next) === JSON.stringify(pet)) return;
      pet = next;
      if (!pet.tps) sent.clear();
      if (pet.enabled && !running) start();
      if (!pet.enabled && running) stop();
      for (const page of pages()) deliver(page.id);
    },
    /**
     * One hook payload from the inbox: a card, or a tool call about to run. Only taken while the pet
     * is on; whether it changes what is shown is told by refresh(), which the caller gives once the
     * inbox is read through (one reading can bring many tool calls at once).
     */
    hook(raw: unknown): boolean {
      if (!running) return false;
      const event = parseHookEvent(raw);
      if (!event) return false;
      running.tracker.ingest(event, now());
      return true;
    },
    /** ZCode's generation metrics, relayed by the extension; shown at the next poll. */
    generate(event: GenerationEvent) {
      running?.speed.generate(event, now());
    },
    /** ZCode focused another conversation: update at once. */
    approval(signal: Signal) { running?.source?.signal(signal); },
    refresh: tick,
    sessions: () => rows,
    codexFile: (id: string) => running?.source?.fileFor(id),
    payload,
  };
}
