import { PET_TIMING } from "../shared/pet-state.ts";
import { isQuiet, type Rules, type Notice, type Diagnostic } from "../shared/preferences.ts";
import type { SessionRow, Failure } from "../shared/session.ts";

const keyOf = (r: { agent: string; id: string }) => r.agent + ":" + r.id;
const shortId = (id: string) => id.slice(-8).replace(/[^a-z0-9_-]/gi, "·");
export function expiry(row: SessionRow) {
  if (row.expiresAt) return row.expiresAt;
  const lifetime =
    row.status === "done"
      ? PET_TIMING.doneMs
      : row.status === "waiting" || row.agent === "Claude Code"
        ? PET_TIMING.promptStaleMs
        : PET_TIMING.staleMs;
  return (row.updatedAt ?? row.at) + lifetime;
}

// Alerts are evaluated from the same mutually exclusive rows the pet displays.
// A failure is independent evidence. A missing row never means failure or success.
export function createMonitor(boot: number, rules: () => Rules, notify: (batch: Notice[]) => void) {
  let checkedAt = 0,
    paused = false;
  let live = new Map<string, { started: number; waiting: number; at: number; status: SessionRow["status"] }>();
  let details: Diagnostic[] = [];
  const seen = new Map<string, number>(),
    last = new Map<string, number>();
  const notices: Notice[] = [];
  let nextDelivery = 0;
  const pending = new Map<string, Notice>();
  function observe(rows: SessionRow[], failures: Failure[], now: number) {
    if (paused) {
      boot = now;
      paused = false;
    }
    checkedAt = now;
    const policy = rules();
    const next = new Map<string, { started: number; waiting: number; at: number; status: SessionRow["status"] }>();
    const relevant = new Set<string>();
    details = [];
    for (const [key, until] of seen) if (until < now) seen.delete(key);
    function consider(row: Failure, kind: Notice["kind"], time: number, minutes: number, expires: number) {
      const id = kind + ":" + keyOf(row) + ":" + time;
      relevant.add(id);
      if (seen.has(id)) {
        seen.set(id, expires);
        return;
      }
      seen.set(id, expires);
      // Do not announce events from replay or backfill during quiet hours.
      if (
        (kind === "waiting" ? time + policy.waitMinutes * 60000 : time) < boot ||
        time > now ||
        !policy[kind] ||
        isQuiet(policy, now) ||
        (!policy.bubble && !policy.system)
      )
        return;
      pending.set(id, { kind, agent: row.agent, short: shortId(row.id), at: now, minutes });
    }
    for (const row of rows) {
      const key = keyOf(row),
        prev = live.get(key);
      const updated = row.updatedAt ?? row.at,
        expires = expiry(row);
      if (expires <= now) continue;
      last.set(row.agent, Math.max(updated, last.get(row.agent) ?? 0));
      const continued = prev && (prev.status !== "done" || (row.status === "done" && row.at === prev.at));
      const started = row.startedAt || (continued ? prev.started : row.at);
      const waiting = row.status === "waiting" ? prev?.waiting || row.at : 0;
      next.set(key, { started, waiting, at: row.at, status: row.status });
      details.push({
        agent: row.agent,
        short: shortId(row.id),
        status: row.status,
        at: updated,
        expires,
        actions: row.actions,
        source: row.source,
        since: waiting || (row.status === "done" ? row.at : started),
      });
      if (waiting && now - waiting >= policy.waitMinutes * 60000) {
        consider(row, "waiting", waiting, Math.floor((now - waiting) / 60000), expires);
      } else if (row.status === "done" && row.at - started >= policy.longMinutes * 60000) {
        consider(row, "completed", row.at, Math.floor((row.at - started) / 60000), expires);
      }
    }
    for (const f of failures) {
      if (f.at > now || now - f.at >= PET_TIMING.doneMs || next.has(keyOf(f))) continue;
      last.set(f.agent, Math.max(f.at, last.get(f.agent) ?? 0));
      const expires = f.at + PET_TIMING.doneMs;
      details.push({
        agent: f.agent,
        short: shortId(f.id),
        at: f.at,
        since: f.at,
        status: "failed",
        expires,
        actions: [],
      });
      consider(f, "failed", f.at, 0, expires);
    }
    live = next;
    for (const [id, item] of pending)
      if (!relevant.has(id) || !policy[item.kind] || isQuiet(policy, now) || (!policy.bubble && !policy.system))
        pending.delete(id);
    if (pending.size && now >= nextDelivery) {
      const batch = [...pending.values()];
      pending.clear();
      nextDelivery = now + 6500;
      notices.unshift(...batch.slice(0, 30));
      notices.length = Math.min(30, notices.length);
      notify(batch);
    }
  }
  return {
    observe,
    snapshot: () => ({ checkedAt, rows: details, notices: [...notices] }),
    last: (name: string) => last.get(name) ?? 0,
    pause() {
      paused = true;
      live.clear();
      details = [];
      pending.clear();
      checkedAt = 0;
    },
  };
}
