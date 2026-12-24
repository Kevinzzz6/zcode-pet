// The pet's speed readout: output tokens per second, every main session's current turn added up.
// Pure, no node or DOM imports: tested against recorded log lines and usage rows. Three inputs, all
// ZCode internals:
//
// - ZCode's JSONL event log, the one pet-state.ts follows: when a main session's turn starts and
//   ends, when each of its model requests finishes, and when each request's first token came.
// - ZCode's usage table `model_usage` (app/pet-usage.ts): one row per model request, written as
//   the request finishes, with its exact output token count.
// - With the plugin's extension running (shared/link.ts): which conversation is focused in ZCode;
//   and ZCode's own generation metrics (`models.onDidGenerate`): an estimate while a response
//   streams, and per finished request the provider's output token count and speed.
//
// ZCode's per-request figures, when they come, are the exact ones: an official interface rather
// than ZCode's database, whose rows are then not read for that turn. ZCode times from the first
// chunk too, so a request too fast to have been seen writing (see BURST_RATE) is left out; with
// none left, the rows decide.
//
// While the turn runs the figure is an estimate: ZCode's streaming estimate while a response
// streams; otherwise the pace of the turn's requests finished so far or, before the first one
// finishes, the session's recent pace. Once the turn ends its figure is exact.
//
// What the bubble shows is the sum of every conversation's figure for the turn it is on or, for the
// twelve seconds after it ended, its exact one: two conversations writing at 50 make 100. The
// conversation focused in ZCode only matters for the figure the pointer brings back (TpsView.last).
// With several conversations running and nothing to show for any, the pet only says how many are
// running ("在忙 · 2").

/** One model request, as `model_usage` records it. Times are epoch ms. */
export interface UsageRow {
  startedAt: number;
  /** First text or reasoning token; ZCode leaves it empty for a response that only calls tools. */
  firstTokenAt: number | null;
  completedAt: number | null;
  outputTokens: number;
}

/** Where the rows come from (runtime/pet-usage.ts). Throws when ZCode's database cannot be read. */
export interface UsageSource {
  /** One turn's main-session requests, finished so far. */
  turn(sessionId: string, turnId: string): UsageRow[];
  /** The session's latest finished requests; for a session without any, those of any main session. */
  recent(sessionId: string): UsageRow[];
}

/**
 * "warmup": nothing of this turn has finished yet; the value is the session's recent pace, if any.
 * "live": the pace of the turn's requests finished so far. "final": the finished turn, exact.
 */
export type TpsPhase = "warmup" | "live" | "final";
export const TPS_PHASES: readonly TpsPhase[] = ["warmup", "live", "final"];

export interface PetTps {
  /** Counts the turns followed: a new number is a new reading, the same one an update of it. */
  turn: number;
  phase: TpsPhase;
  /** Output tokens per second; null while there is nothing to go on. */
  value: number | null;
  /** How many conversations' figures are added up; left out when it is one. */
  sessions?: number;
  /** Final readings only: the turn's average wait for a request's first token, in ms, when known. */
  wait?: number;
  /** No request was seen writing (see BURST_RATE): timed from their start, the figure includes waiting. */
  buffered?: boolean;
}

/** A place showing the readout: a ZCode window's pet, or the one desktop pet. */
export interface TpsViewer {
  id: string;
  /**
   * The conversation open there, which `last` is kept for: a session id; null when none is (ZCode's
   * start page); undefined while ZCode has not said, as an older ZCode never does.
   */
  viewing?: string | null;
}

/** What one viewer shows. */
export interface TpsView {
  /** The figure in the bubble, every conversation's added up; null when there is none to show. */
  reading: PetTps | null;
  /** With no figure shown: how many main conversations are running ("在忙 · 2"), else 0. */
  busy: number;
  /**
   * The focused conversation's latest exact figure, from turns finished since the pet started,
   * shown while the pointer rests on her; null while ZCode has not said which one is focused.
   */
  last: PetTps | null;
}

export const TPS_TIMING = {
  /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
  finalMs: 12_000,
  /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
  streamingMs: 2_000,
  /** A turn without any event for this long is assumed over, as in pet-state.ts. */
  staleMs: 10 * 60_000,
};

type TpsTiming = typeof TPS_TIMING;

/** Less than this is too little to tell a speed from (a burst that arrived in one piece). */
const MIN_TOKENS = 8;
const MIN_MS = 250;

/** What the log adds to a turn's rows. */
export interface PaceHints {
  /** First-token times, for rows that lack their own. */
  firstTokens?: readonly number[];
}

/**
 * Faster than this from first token to completion, a request was not seen writing. Either a relay
 * buffered the response and flushed it at the end, or the model thought before its first visible
 * token without streaming the thought, and the thought's tokens count as output all the same: the
 * window covers only the tail. Measured on ZCode's usage table: models that do not think stay under
 * 340 (DeepSeek V4 Flash, 1 of 790 requests over), while 12% of Claude Opus requests appear to
 * write at 600 to 7000 tokens per second.
 */
const BURST_RATE = 600;

/**
 * Σ output tokens / Σ time from first token to completion: the speed of the writing itself, without
 * the wait for the first token or the time tools take. A row without its own first token borrows
 * one of the log's first-token times that falls within the request. Rows without a first token,
 * or not seen writing (see BURST_RATE), are left out. When that leaves nothing to time and some row
 * was left out for its speed, the turn is timed from each request's start instead, the only bound
 * left: its figure includes the wait for the first token, and `buffered` says so.
 */
export function measurePace(rows: readonly UsageRow[], hints: PaceHints = {}): { value: number | null; buffered: boolean; wait: number | null } {
  let tokens = 0, ms = 0;
  /** From each request's start, for when no row could be timed from its first token. */
  let allTokens = 0, allMs = 0;
  let waited = 0, waits = 0;
  let unseen = false;
  for (const row of rows) {
    const end = row.completedAt;
    if (end === null || !(row.outputTokens > 0) || end <= row.startedAt) continue;
    allTokens += row.outputTokens;
    allMs += end - row.startedAt;
    const first = row.firstTokenAt ?? hints.firstTokens?.find((at) => at >= row.startedAt && at <= end);
    if (first === undefined || end <= first) continue;
    if ((row.outputTokens * 1000) / (end - first) > BURST_RATE) {
      unseen = true;
      continue;
    }
    tokens += row.outputTokens;
    ms += end - first;
    if (first > row.startedAt) {
      waited += first - row.startedAt;
      waits++;
    }
  }
  const timed = (t: number, m: number) => (t >= MIN_TOKENS && m >= MIN_MS ? (t * 1000) / m : null);
  const value = timed(tokens, ms);
  if (value !== null) return { value, buffered: false, wait: waits ? waited / waits : null };
  const fromStart = unseen ? timed(allTokens, allMs) : null;
  return { value: fromStart, buffered: fromStart !== null, wait: null };
}

export function pace(rows: readonly UsageRow[], hints: PaceHints = {}): number | null {
  return measurePace(rows, hints).value;
}

interface TpsEvent {
  event: string;
  sessionId: string;
  turnId?: string;
  querySource?: string;
  /** ttft.model.first_content: when the request's first token (text, reasoning or tool) came. */
  at?: number;
}

/** Cheap prefilter, like pet-state.ts's. */
const RELEVANT = /"event":"(?:turn\.(?:started|completed|failed)|model\.request\.completed|ttft\.model\.first_content)"/;

/** Subagents report to their parent's turn; their speed is not the main session's. */
const SUBAGENT_PREFIX = "sess_subagent_";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function parseTpsLine(line: string): TpsEvent | null {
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
  if (!event || !sessionId || sessionId.startsWith(SUBAGENT_PREFIX)) return null;
  const context = record(entry.context);
  const at = context.at;
  const parsed: TpsEvent = {
    event,
    sessionId,
    turnId: text(entry.turnId),
    querySource: text(context.querySource),
    at: typeof at === "number" && Number.isFinite(at) ? at : undefined,
  };
  return parsed;
}

interface Turn {
  seq: number;
  sessionId: string;
  turnId: string;
  /** First-token times from the log, for rows that lack their own. */
  firstTokens: number[];
  /** Rows changed since they were last read. */
  dirty: boolean;
  prior: number | null | undefined;
  pace: number | null;
  /** From the last read of its rows; see PetTps. */
  wait: number | null;
  buffered: boolean;
  endedAt: number | null;
  /** Last event. */
  at: number;
  /** ZCode's latest streaming estimate for this turn, calibrated, and when it came. */
  streaming: { value: number; at: number } | null;
  /** Each request's latest streaming estimate as ZCode sent it, to calibrate against its final. */
  raw: Map<string, number>;
  /** Whether the exact figure has been compared with the database's (onCompare). */
  compared: boolean;
  /** The last estimate shown for it, and where it came from: compared with the exact figure. */
  shown: TpsEstimate | null;
  /** ZCode's figures for the turn's finished requests, by request id. */
  finals: Map<string, OfficialRequest>;
}

/** One finished request as ZCode measured it: output tokens over the time spent writing them. */
interface OfficialRequest {
  tokens: number;
  ms: number;
  rate: number;
  wait: number | null;
}

/**
 * ZCode's generation metrics (extension `models.onDidGenerate`), main-session requests only.
 * `final` carries the provider's output token count and the time to first token.
 */
export interface GenerationEvent {
  sessionId: string;
  phase: "streaming" | "final";
  outputTokensPerSecond: number;
  requestId?: string;
  outputTokens?: number;
  timeToFirstTokenMs?: number;
}

/**
 * ZCode's figure for the turn so far, or null when it has none. ZCode times from the first chunk:
 * a request faster than BURST_RATE was not seen writing and is left out, as the rows' is. With
 * none left, the rows decide (and time the turn from start).
 */
function officialPace(turn: Turn): { value: number | null; wait: number | null } | null {
  if (turn.finals.size === 0) return null;
  let tokens = 0, ms = 0, waited = 0, waits = 0;
  let counted = 0;
  for (const request of turn.finals.values()) {
    if (request.rate > BURST_RATE) continue;
    counted++;
    tokens += request.tokens;
    ms += request.ms;
    if (request.wait !== null) {
      waited += request.wait;
      waits++;
    }
  }
  if (counted === 0) return null;
  return { value: tokens >= MIN_TOKENS && ms >= MIN_MS ? (tokens * 1000) / ms : null, wait: waits ? waited / waits : null };
}

/**
 * ZCode's streaming estimate counts characters / 3 as tokens, of text and thought only. Tokens
 * per estimated token depend on the text: about 0.75 for English and code, about 2 for Chinese.
 * Each request's final over its last streaming estimate gives the conversation's factor, applied
 * to its later estimates; the first estimates of a new conversation use the latest factor of any.
 * Smoothed, and a single sample counts for at most 10, so that one odd request cannot run away
 * with it. The factor only says how many tokens 3 characters make where the text does stand for
 * the output; where it does not, see AGREEMENT.
 */
const CALIBRATION = { min: 0.25, bound: 10, weight: 0.5 };

/**
 * How far from what has been measured ZCode's estimate of the request being written may lie
 * before it stands in for it. What has been measured is the pace of the turn's own finished
 * requests; before any has finished, nothing holds the estimate, and it shows as it is. The
 * conversation's previous figure is not used for this: it may be another model's (ZCode lets a
 * conversation change model or effort setting between turns, 93 of 1397 times in one month's
 * usage), and holding the estimate against it made no difference that could be measured (of 12
 * Opus turns, 50% lay within 25% of the exact figure without, 42% with). Further off than this
 * the estimate is how the response was delivered, not how fast the model wrote: text flushed in
 * a burst, or a request whose tokens the text never showed (a tool call's arguments; thinking,
 * which Claude Opus in the logs these rules were tuned on kept off the text: no single factor brought its estimates
 * near its figures). The measured pace shows then. Between half and twice, as coarse as that
 * is, the choice made a difference of one to three points either way.
 */
const AGREEMENT = { min: 0.5, max: 2 };

/**
 * An estimate as shown while the turn ran: ZCode's streaming estimate (calibrated), the pace of the
 * turn's finished requests, or the session's recent pace before any had finished.
 */
export interface TpsEstimate {
  value: number;
  from: "streaming" | "requests" | "warmup";
}

/** One finished turn's exact figure both ways, for checking ZCode's against the database's. */
export interface TpsComparison {
  sessionId: string;
  turnId: string;
  official: number;
  /** Null when the database had no figure, or could not be read. */
  database: number | null;
  databaseBuffered: boolean;
  requests: number;
  /** The fastest single request as ZCode measured it. */
  peak: number;
  calibration: number | null;
  /** The last estimate shown before the turn ended; null when none was (not shown, or nothing to go on). */
  live: TpsEstimate | null;
}

interface TpsOptions {
  /** Called once per finished turn shown with ZCode's figure; reads the turn's rows one more time. */
  onCompare?: (comparison: TpsComparison) => void;
}

/**
 * Follows every main session's open turn, and the finished ones while their exact figure is shown.
 * Every viewer is shown the same reading, all their figures added up (see `total`); the pointer
 * brings back the figure of the conversation focused there (`last`). Usage rows are read only while
 * some viewer shows the pet, and only after the log said something changed.
 */
export function createTpsTracker(timing: TpsTiming = TPS_TIMING, { onCompare }: TpsOptions = {}) {
  const turns = new Map<string, Turn>();
  let seq = 0;
  /** The conversations in the reading shown, and its number: another set of them is another reading. */
  let combo: { key: string; id: number } = { key: "", id: 0 };
  /** Each session's latest exact figure, for TpsView.last; kept in memory only. */
  const lastFinals = new Map<string, PetTps>();
  /** Exact figures of finished turns, from ZCode's own metrics: the next turn's warmup. */
  const recentPace = new Map<string, number>();
  let lastPace: number | null = null;
  /** ZCode's metrics have come at least once: the extension is there, the database only a backup. */
  let official = false;
  /** Streaming calibration factors by session, and the latest of any. */
  const calibrations = new Map<string, number>();
  let lastCalibration: number | null = null;

  const factor = (sessionId: string) => calibrations.get(sessionId) ?? lastCalibration ?? 1;

  function calibrate(sessionId: string, final: number, raw: number) {
    const sample = Math.min(CALIBRATION.bound, Math.max(CALIBRATION.min, final / raw));
    const previous = calibrations.get(sessionId);
    const next = previous === undefined ? sample : previous * (1 - CALIBRATION.weight) + sample * CALIBRATION.weight;
    calibrations.set(sessionId, next);
    lastCalibration = next;
  }

  function begin(sessionId: string, turnId: string, now: number): Turn {
    const next: Turn = { seq: ++seq, sessionId, turnId, firstTokens: [], dirty: true, prior: undefined, pace: null, wait: null, buffered: false, endedAt: null, at: now, streaming: null, finals: new Map(), raw: new Map(), compared: false, shown: null };
    turns.set(sessionId, next);
    return next;
  }

  /**
   * The open turn a main-session request belongs to. One not seen starting (the readout was turned
   * on mid-turn) is followed from here; its earlier requests count too, rows are read by turn id.
   */
  function requestTurn(event: TpsEvent, now: number): Turn | null {
    if (!event.turnId || event.querySource !== "main_turn") return null;
    const turn = turns.get(event.sessionId);
    if (turn?.turnId !== event.turnId) return begin(event.sessionId, event.turnId, now);
    return turn.endedAt === null ? turn : null;
  }

  function ingest(event: TpsEvent, now: number) {
    const turn = turns.get(event.sessionId);
    switch (event.event) {
      case "turn.started":
        if (event.turnId) begin(event.sessionId, event.turnId, now);
        return;
      case "ttft.model.first_content":
      case "model.request.completed": {
        const open = requestTurn(event, now);
        if (!open) return;
        open.at = now;
        if (event.event === "model.request.completed") open.dirty = true;
        else if (event.at !== undefined) open.firstTokens.push(event.at);
        return;
      }
      case "turn.completed":
      case "turn.failed":
        if (!turn || turn.turnId !== event.turnId || turn.endedAt !== null) return;
        turn.endedAt = now;
        turn.dirty = true;
    }
  }

  /**
   * A streaming estimate stands while it is fresh; a final one joins the turn's exact figure. A
   * request's final can come just after the log closed its turn, and still counts. Estimates too
   * fast to be writing are not shown (see BURST_RATE).
   */
  function generate(event: GenerationEvent, now: number) {
    const turn = turns.get(event.sessionId);
    const rate = event.outputTokensPerSecond;
    if (!turn || !(Number.isFinite(rate) && rate > 0)) return;
    official = true;
    if (event.phase === "streaming") {
      if (turn.endedAt !== null) return;
      // An open turn is alive while its text flows.
      turn.at = now;
      const value = rate * factor(event.sessionId);
      // Calibrated first: a raw estimate is low for Chinese, so it alone would let a relay's burst by.
      if (value > BURST_RATE) return;
      if (event.requestId) turn.raw.set(event.requestId, rate);
      turn.streaming = { value, at: now };
      return;
    }
    const tokens = event.outputTokens;
    if (!event.requestId || typeof tokens !== "number" || !(tokens > 0)) return;
    // Only figures trusted as exact teach the calibration (see officialPace).
    const raw = turn.raw.get(event.requestId);
    if (raw !== undefined && rate <= BURST_RATE) calibrate(event.sessionId, rate, raw);
    turn.raw.delete(event.requestId);
    const wait = event.timeToFirstTokenMs;
    turn.finals.set(event.requestId, { tokens, ms: (tokens * 1000) / rate, rate, wait: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? wait : null });
    turn.streaming = null;
    if (turn.endedAt === null) turn.at = now;
  }

  function drop(turn: Turn) {
    if (turns.get(turn.sessionId) === turn) turns.delete(turn.sessionId);
  }

  /** With ZCode's metrics there, an unreadable database only costs what the metrics do not cover. */
  function backup<T>(read: () => T, otherwise: T): T {
    if (!official) return read();
    try {
      return read();
    } catch {
      return otherwise;
    }
  }

  /** Never lets the comparison cost the reading: a failed read is reported as no figure. */
  function compare(turn: Turn, value: number, usage: UsageSource) {
    turn.compared = true;
    let database: ReturnType<typeof measurePace> | null = null;
    try {
      database = measurePace(usage.turn(turn.sessionId, turn.turnId), { firstTokens: turn.firstTokens });
    } catch {
      // Reported as no figure.
    }
    const rates = [...turn.finals.values()].map((request) => request.rate);
    try {
      onCompare!({
        sessionId: turn.sessionId, turnId: turn.turnId, official: value,
        database: database?.value ?? null, databaseBuffered: database?.buffered ?? false,
        requests: rates.length, peak: Math.max(...rates), calibration: calibrations.get(turn.sessionId) ?? null, live: turn.shown,
      });
    } catch {
      // The comparison is a diagnostic only.
    }
  }

  /**
   * The turn's reading: ZCode's figures when it has trustworthy ones, else its rows, read if
   * anything changed. Null for a turn stopped before writing anything.
   */
  function measure(turn: Turn, usage: UsageSource, now: number): PetTps | null {
    if (turn.prior === undefined && turn.endedAt === null) {
      const known = recentPace.get(turn.sessionId) ?? lastPace ?? undefined;
      turn.prior = known ?? backup(() => pace(usage.recent(turn.sessionId)), null);
    }
    const theirs = officialPace(turn);
    if (theirs) {
      // Rows stay unread, but marked: should ZCode's figures stop covering the turn, they decide again.
      turn.pace = theirs.value;
      turn.wait = theirs.wait;
      turn.buffered = false;
      if (turn.endedAt !== null && theirs.value !== null) {
        recentPace.set(turn.sessionId, theirs.value);
        lastPace = theirs.value;
        if (onCompare && !turn.compared) compare(turn, theirs.value, usage);
      }
    } else if (turn.dirty) {
      const measured = backup(() => measurePace(usage.turn(turn.sessionId, turn.turnId), { firstTokens: turn.firstTokens }), null);
      if (measured) {
        turn.pace = measured.value;
        turn.wait = measured.wait;
        turn.buffered = measured.buffered;
        turn.dirty = false;
      }
    }
    if (turn.endedAt !== null) {
      if (turn.pace === null) {
        drop(turn);
        return null;
      }
      const final: PetTps = { turn: turn.seq, phase: "final", value: turn.pace };
      // Timed from start, the turn has no wait for first tokens of its own to show.
      if (turn.buffered) final.buffered = true;
      else if (turn.wait !== null) final.wait = turn.wait;
      lastFinals.set(turn.sessionId, final);
      return final;
    }
    // What shows unless ZCode's estimate stands in for it: the finished requests' pace, else the previous figure.
    const known = turn.pace ?? turn.prior ?? null;
    let live = turn.streaming && now - turn.streaming.at <= timing.streamingMs ? turn.streaming : null;
    // Not of the same order as the finished requests' pace (see AGREEMENT): the estimate gives way to it.
    if (live && turn.pace !== null && (live.value < turn.pace * AGREEMENT.min || live.value > turn.pace * AGREEMENT.max)) live = null;
    const from = live ? "streaming" : turn.pace !== null ? "requests" : "warmup";
    const value = live ? live.value : known;
    if (value !== null) turn.shown = { value, from };
    return { turn: turn.seq, phase: from === "warmup" ? "warmup" : "live", value };
  }

  /**
   * What the bubble shows: every followed turn's figure added up, ZCode's as much as the rows'. A
   * warmup figure (nothing of its turn measured yet: the session's recent pace stands in) only
   * counts where nothing is measured anywhere, as it would only inflate measured figures. With
   * nothing to show for any of several conversations running there is no reading, and the pet
   * counts them instead (TpsView.busy).
   */
  function total(now: number, usage: UsageSource): PetTps | null {
    const measured: PetTps[] = [], warmups: PetTps[] = [];
    for (const turn of [...turns.values()]) {
      const reading = measure(turn, usage, now);
      if (reading) (reading.phase === "warmup" ? warmups : measured).push(reading);
    }
    const parts = measured.length ? measured : warmups;
    /** Those with a figure to add: a warmup may have none. */
    const valued = parts.filter((part) => part.value !== null);
    if (valued.length === 0 && parts.length > 1) return null;
    // One conversation: its reading as it is, the wait for its first tokens included.
    if (parts.length <= 1) return parts[0] ?? null;
    // Several conversations are one reading: another set of them is another reading, the same set an
    // update of it.
    const key = parts.map((part) => part.turn).join(",");
    if (key !== combo.key) combo = { key, id: ++seq };
    const reading: PetTps = {
      turn: combo.id,
      phase: measured.length === 0 ? "warmup" : parts.every((part) => part.phase === "final") ? "final" : "live",
      value: valued.length ? valued.reduce((sum, { value }) => sum + (value ?? 0), 0) : null,
    };
    if (valued.length > 1) reading.sessions = valued.length;
    // Timed from start, any of them (see BURST_RATE): the sum includes waiting too. The wait for first
    // tokens is a conversation's own: with several there is none to show.
    if (parts.some((part) => part.buffered)) reading.buffered = true;
    return reading;
  }

  /** What each viewer shows now, by viewer id. Throws what `usage` throws; the next call tries again. */
  function readings(now: number, usage: UsageSource, viewers: readonly TpsViewer[]): Map<string, TpsView> {
    for (const turn of [...turns.values()]) {
      if (turn.endedAt === null ? now - turn.at > timing.staleMs : now - turn.endedAt >= timing.finalMs) drop(turn);
    }
    let running = 0;
    for (const turn of turns.values()) if (turn.endedAt === null) running++;
    const reading = viewers.length > 0 ? total(now, usage) : null;
    const shown = new Map<string, TpsView>();
    for (const viewer of viewers) shown.set(viewer.id, { reading, busy: reading ? 0 : running, last: null });
    for (const viewer of viewers) {
      if (typeof viewer.viewing === "string") shown.get(viewer.id)!.last = lastFinals.get(viewer.viewing) ?? null;
    }
    return shown;
  }

  return { ingest, generate, readings };
}

/** Readings that would look the same; the value only to the tenth the bubble shows. */
export function sameTps(a: PetTps | null, b: PetTps | null): boolean {
  if (!a || !b) return a === b;
  const tenth = (value: number | null) => (value === null ? null : Math.round(value * 10));
  const hundred = (wait: number | undefined) => (wait === undefined ? null : Math.round(wait / 100));
  return a.turn === b.turn && a.phase === b.phase && tenth(a.value) === tenth(b.value) && a.sessions === b.sessions
    && hundred(a.wait) === hundred(b.wait) && !!a.buffered === !!b.buffered;
}

/** Views that would look the same. */
export function sameView(a: TpsView | null, b: TpsView | null): boolean {
  if (!a || !b) return a === b;
  return sameTps(a.reading, b.reading) && a.busy === b.busy && sameTps(a.last, b.last);
}

/** Null unless it is a reading this version would send; checked by the pages. */
export function decodeTps(raw: unknown): PetTps | null {
  const { turn, phase, value, sessions, wait, buffered } = record(raw) as Partial<PetTps>;
  if (typeof turn !== "number" || !Number.isFinite(turn) || !TPS_PHASES.includes(phase as TpsPhase)) return null;
  if (value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)) return null;
  const reading: PetTps = { turn, phase: phase as TpsPhase, value };
  if (typeof sessions === "number" && Number.isInteger(sessions) && sessions > 1 && sessions < 1000) reading.sessions = sessions;
  if (buffered === true) reading.buffered = true;
  else if (typeof wait === "number" && Number.isFinite(wait) && wait >= 0 && wait < 3_600_000) reading.wait = wait;
  return reading;
}

/** Null unless it is a view this version would send. */
export function decodeView(raw: unknown): TpsView | null {
  if (!raw || typeof raw !== "object") return null;
  const { reading, busy, last } = record(raw);
  const count = typeof busy === "number" && Number.isInteger(busy) && busy > 0 && busy < 1000 ? busy : 0;
  return { reading: decodeTps(reading), busy: count, last: decodeTps(last) };
}
