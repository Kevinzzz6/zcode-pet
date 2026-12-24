// Status and agent totals share the middle row. Waiting actions remain pinned above it.
import { WAITING_KINDS, type WaitingKind } from "../shared/pet-state.ts";
import type { SessionCounts } from "../shared/pet.ts";
import type { PetTps, TpsPhase } from "../shared/pet-tps.ts";
import { agentPages, type AgentCounts } from "../shared/session.ts";
import { agentIcon } from "./agent-icon.ts";
import { speedTier } from "./pet-quotes.ts";

/** What each kind of card is called, and what the action line says when it is the only one waiting. */
export const VERB: Record<WaitingKind, string> = { bash: "确认 Bash", edit: "确认编辑", plan: "批准计划", question: "回答问题", command: "确认命令", network: "允许联网", permission: "授予权限", mcp: "确认工具", other: "确认操作" };

/** The bubble's ellipse in the bubble's own units (its viewBox is 1026 × 700), and its outline's half width. */
const ELLIPSE = { x: 454, y: 247, rx: 373, ry: 232, edge: 9 };
/** A row keeps this much room to the outline, in the bubble's units: 5 px with the pet at 275 px. */
const SAFE = 19;

// The sign's two strokes share one path shape (C then S) in every state, so the browser can morph ≈ into =.
const WAVE = ["M6 18C14 8 22 8 30 18S46 28 54 18", "M6 38C14 28 22 28 30 38S46 48 54 38"];
const SWELL = ["M6 18C14 28 22 28 30 18S46 8 54 18", "M6 38C14 48 22 48 30 38S46 28 54 38"];
const FLAT = ["M6 18C14 18 22 18 30 18S46 18 54 18", "M6 38C14 38 22 38 30 38S46 38 54 38"];
const d = (path: string) => `d:path("${path}")`;

/** One color per pip, cool to warm, after her periwinkle eyes and blush; a tier takes its top pip's. */
const PIPS = ["#a3acd6", "#7b9cf2", "#45b4ee", "#ffa25a", "#ff7096"];
const RAINBOW = "linear-gradient(100deg,#ff7096,#ffa25a,#45b4ee,#7b9cf2,#ff7096)";
const levels = [1, 2, 3, 4, 5];
const lit = levels.map((n) => `.panel[data-level="${n}"] .pips i:nth-child(-n+${n})`).join(",");
const top = levels.map((n) => `.panel[data-phase=live][data-level="${n}"] .pips i:nth-child(${n})`).join(",");

// Sizes are in --u, 1/1026 of the pet's box, like the bubble's.
const u = (n: number) => `calc(var(--u) * ${n})`;
const EASE = "cubic-bezier(.2,.7,.3,1)";

export const panelStyle = `
.agents{display:flex;gap:${u(54)};align-items:center;height:var(--nfs);color:var(--ink);font-size:var(--nfs);font-weight:800}
.agents>span{display:flex;align-items:center;gap:${u(8)}}
.agents .logo,.agents svg{display:block;width:${u(88)};height:${u(88)}}
.panel.compact .agents .logo,.panel.compact .agents svg{width:${u(74)};height:${u(74)}}
@media(prefers-reduced-motion:no-preference){
  .agents,.sess{animation:enterRow .2s ease-out}
  @keyframes enterRow{from{opacity:0;transform:translateY(2px)}}
}
/* Two layouts, one set of elements: the figures shrink and the action line folds out when a conversation waits. */
.panel{display:flex;flex-direction:column;align-items:center;line-height:1;color:var(--text);
  --num:${u(66)};--nfs:${u(66)};--sign-w:${u(62)};--sign-h:${u(58)};--unit:${u(40)};--pip-w:${u(44)};--pip-h:${u(23)};--pip-gap:${u(9)};--tps-gap:${u(22)};--fs:${u(46)};--gap:${u(22)};
  --total-gap:${u(22)};--blue:#45b4ee;--green:#3ecf6e;--amber:#ffd23f;--mark:#ffd84d;
  font-family:ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui,"Microsoft YaHei","PingFang SC",sans-serif}
.panel[hidden],.panel [hidden]{display:none!important}
.say.both .panel:not(.compact){--num:${u(58)};--nfs:${u(58)};--sign-w:${u(54)};--sign-h:${u(50)};--unit:${u(36)};--pip-w:${u(32)};--pip-h:${u(17)};--tps-gap:${u(14)};--fs:${u(40)};--gap:${u(14)};
  --total-gap:${u(8)}}
.panel.compact .sess,.panel.compact .agents{height:${u(72)}}
.panel.compact{--num:${u(46)};--nfs:${u(46)};--sign-w:0px;--sign-h:0px;--unit:${u(40)};--pip-w:${u(32)};--pip-h:${u(17)};--pip-gap:${u(7)};--tps-gap:${u(10)};--fs:${u(46)};--gap:${u(14)};
  --total-gap:${u(10)}}
.panel>*{margin-bottom:var(--gap)}.panel>:last-child{margin-bottom:0}
/* The action line and what waits fold away in a row that closes to nothing; height and fading go together. */
.head{display:grid;grid-template-rows:0fr;opacity:0;margin-bottom:0}
.head[data-open=true]{grid-template-rows:1fr;opacity:1;margin-bottom:var(--gap)}
.head>div{overflow:hidden;min-height:0;display:flex;flex-direction:column;align-items:center;gap:var(--gap)}
.act{font-family:system-ui,"Microsoft YaHei","PingFang SC",sans-serif;font-size:${u(66)};font-weight:600;letter-spacing:.06em;line-height:1.15;white-space:nowrap}
.act mark{background:linear-gradient(transparent 14%,var(--mark) 14%,var(--mark) 90%,transparent 90%);color:#203170;padding:0 .2em;border-radius:${u(6)}}
/* Running, done and waiting; the last two fold away alike while there are none. */
.sess{--item-gap:${u(34)};display:flex;align-items:center;gap:var(--item-gap);font-size:var(--fs);font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
.sess .item{display:inline-flex;align-items:center;gap:${u(10)};min-width:0;overflow:hidden}
.sess b{color:var(--ink);font-weight:800;font-size:var(--nfs);margin-left:${u(4)};transition:font-size .18s ${EASE}}
.sess i{width:${u(24)};height:${u(24)};border-radius:50%;flex:none;box-sizing:border-box;border:${u(5)} solid var(--ink)}
.sess .run i.on{background:var(--blue)}.sess .done i.on{background:var(--green)}.sess .wait i.on{background:var(--amber)}
.sess i.off{border-color:color-mix(in srgb,var(--text) 55%,transparent)}
.sess .run.off b{color:var(--text)}
.sess>.cell{display:inline-grid;grid-template-columns:0fr;margin-left:calc(var(--item-gap) * -1)}
.sess>.cell[data-open=true]{grid-template-columns:1fr;margin-left:0}
/* A step smaller where the row would come too near the outline (see room). */
.sess.tight{--item-gap:${u(20)};font-size:${u(40)}}
.sess.tight b{font-size:${u(46)}}
.tps{--tier:color-mix(in srgb,var(--text),transparent 40%);--off:color-mix(in srgb,var(--text),transparent 84%);
  display:flex;flex-direction:column;align-items:center;gap:var(--tps-gap)}
${PIPS.map((color, tier) => `.panel[data-tier="${tier}"] .tps{--tier:${color}}`).join("")}.panel[data-tier="5"] .tps{--tier:${PIPS[4]}}
.tps .row{display:flex;align-items:baseline;gap:${u(12)}}
.tps .total{display:inline-flex;align-items:center;gap:${u(4)};margin-right:var(--total-gap);font-size:var(--fs);font-weight:600;white-space:nowrap;line-height:1}
.tps .total b{color:var(--ink);font-weight:800;font-size:var(--nfs);font-variant-numeric:tabular-nums;transition:font-size .18s ${EASE}}
.tps .tag{font-size:${u(40)};font-weight:700}
.tps .sign{align-self:center;width:var(--sign-w);height:var(--sign-h);flex:none;color:var(--tier);overflow:visible;opacity:0;margin-right:${u(-12)}}
.panel:not(.compact) .tps .sign{opacity:1;margin-right:0}
.panel.compact[data-phase=live]:not(.empty) .tps .sign{width:${u(38)};height:${u(36)};opacity:1;margin-right:0}
.tps .sign path{fill:none;stroke:currentColor;stroke-width:8.5;stroke-linecap:round}
.tps .s1{${d(WAVE[0]!)}}.tps .s2{${d(WAVE[1]!)}}
.panel:not([data-phase=final]):not([data-phase=recall]) .s1{animation:swell1 var(--dur,1.4s) ease-in-out infinite}
.panel:not([data-phase=final]):not([data-phase=recall]) .s2{animation:swell2 var(--dur,1.4s) ease-in-out infinite;animation-delay:calc(var(--dur,1.4s) * -.15)}
@keyframes swell1{50%{${d(SWELL[0]!)}}}
@keyframes swell2{50%{${d(SWELL[1]!)}}}
.panel:is([data-phase=final],[data-phase=recall]) .tps .s1{${d(FLAT[0]!)}}.panel:is([data-phase=final],[data-phase=recall]) .tps .s2{${d(FLAT[1]!)}}
.tps .num{font-size:var(--num);font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums;color:var(--ink);transition:font-size .18s ${EASE},opacity .3s ease}
.panel[data-phase=warmup] .tps .num{opacity:.42}
.panel:is([data-tier="4"],[data-tier="5"]):not([data-phase=warmup]) .tps .num{background:linear-gradient(100deg,#ff7096,#ffa25a);-webkit-background-clip:text;background-clip:text;color:transparent}
.tps .unit{font-size:var(--unit);font-weight:700;transition:font-size .18s ${EASE}}
/* Conversations running from which there is no figure yet: three dots, or a dash where the action line leaves no room. */
.tps .dots{display:none;align-self:center;gap:${u(16)};padding:0 ${u(10)};height:var(--num);align-items:center}
.tps .dots i{width:${u(26)};height:${u(26)};border-radius:50%;background:currentColor;opacity:.4;animation:hop-dot 1.1s ease-in-out infinite}
.tps .dots i:nth-child(2){animation-delay:.15s}.tps .dots i:nth-child(3){animation-delay:.3s}
@keyframes hop-dot{0%,60%,100%{transform:none;opacity:.4}30%{transform:translateY(-55%);opacity:1}}
.panel.empty:not(.compact) .tps .num{display:none}.panel.empty:not(.compact):not(.nospeed) .tps .dots{display:flex}
.tps .pips{display:flex;gap:var(--pip-gap)}
.tps .pips i{display:block;width:var(--pip-w);height:var(--pip-h);border-radius:99px;background:var(--off);transform:scale(.82);
  transition:width .18s ${EASE},height .18s ${EASE},background-color .3s ease calc(var(--n) * 70ms),transform .45s cubic-bezier(.34,1.8,.5,1) calc(var(--n) * 70ms)}
${PIPS.map((color, n) => `.tps .pips i:nth-child(${n + 1}){--n:${n};--c:${color}}`).join("")}
${lit}{background:var(--c);transform:none}
${top}{animation:glow 1.2s ease-in-out infinite}
@keyframes glow{50%{opacity:.4}}
.panel[data-phase=warmup] .pips i{animation:scan 1.5s ease-in-out infinite;animation-delay:calc(var(--n) * .15s)}
@keyframes scan{0%,55%,100%{background:var(--off);transform:scale(.82)}22%{background:color-mix(in srgb,var(--text),transparent 50%);transform:none}}
.panel[data-tier="5"] .pips i{background:${RAINBOW};background-size:500% 100%;transform:none;animation:rainbow 1.4s linear infinite;animation-delay:calc(var(--n) * -.14s)}
@keyframes rainbow{to{background-position:100% 0}}
.panel[data-phase=final]:not([data-tier="5"]) .pips i{animation:flash .6s ease-out both;animation-delay:calc(.3s + var(--n) * 60ms)}
@keyframes flash{45%{transform:scale(1.3);filter:brightness(1.2)}}
/* With the speed readout off: the row keeps only the count of conversations. */
.panel.nospeed :is(.tps .tag,.tps .sign,.tps .num,.tps .dots,.tps .unit,.tps .pips){display:none}
.panel.nospeed .tps .total{margin-right:0}
/* The layout change: short. */
.head{transition:grid-template-rows .18s ${EASE},opacity .16s ease,margin-bottom .18s ${EASE}}
.cell{transition:grid-template-columns .18s ${EASE},margin-left .18s ${EASE}}
.sess{transition:font-size .18s ${EASE}}
.tps{transition:gap .18s ${EASE}}
.tps .total{transition:font-size .18s ${EASE},margin-right .18s ${EASE}}
.tps .sign{transition:width .18s ${EASE},height .18s ${EASE},opacity .16s ease,margin-right .18s ${EASE},color .4s ease}
.tps .pips{transition:gap .18s ${EASE}}
/* A copy of the bubble's content to measure as it will be once in place; it is never seen. */
.say.probe{visibility:hidden}
@media (prefers-reduced-motion:reduce){.panel *{animation:none!important;transition:none!important}}
`;

// Constant template; figures and words only ever go through textContent.
const markup = `<div class="head" data-open="false"><div><div class="act"><mark></mark></div></div></div>
<div class="agents" hidden></div><div class="sess"><span class="run item"><i></i>活跃<b></b></span><span class="cell done" data-open="false"><span class="item done"><i class="on"></i>完成<b></b></span></span><span class="cell wait" data-open="false"><span class="item wait"><i class="on"></i>等你<b></b></span></span></div>
<div class="tps"><div class="row"><span class="total">会话<b></b></span><span class="tag" hidden>上轮</span><svg class="sign" viewBox="0 0 60 56"><path class="s1"/><path class="s2"/></svg><span class="num"></span><span class="dots"><i></i><i></i><i></i></span><span class="unit">tok/s</span></div>
<div class="pips"><i></i><i></i><i></i><i></i><i></i></div></div>`;

/** An estimate shows whole numbers (tenths below 10); the exact figure tenths below 100. */
export function formatTps(value: number, phase: TpsPhase): string {
  return value < (phase === "final" ? 100 : 10) ? value.toFixed(1) : String(Math.round(value));
}

/** Seconds per ripple of the ≈: quicker the faster she writes, a step per doubling. */
const ripple = (value: number) => Math.max(0.35, Math.min(1.8, 1.8 - 0.35 * Math.log2(Math.max(value, 20) / 20)));
const COUNT_MS = 650;

/** How many cards the counts say wait for the user. */
const waitingTotal = (counts: SessionCounts | null | undefined): number => WAITING_KINDS.reduce((sum, kind) => sum + (counts?.waiting[kind] ?? 0), 0);

/** The bubble's box on the page, and whether the pet is mirrored (looking left): the panel fits its rows into its ellipse. */
export interface PanelBox {
  left: number;
  top: number;
  width: number;
  mirrored: boolean;
}

/** What the panel shows; see pet-display.ts for when. */
export interface PanelState {
  agents?: AgentCounts;
  badges?: import("../shared/session.ts").Badges;
  stats: boolean;
  quote: boolean;
  hovering: boolean;
  /** The status row's figures; null hides the row. */
  counts: SessionCounts | null;
  /** Cards wait for the user. */
  asking: boolean;
  /** The figure shown; null where conversations run without one to show. */
  reading: PetTps | null;
  /** How many conversations run without a figure to show. */
  busy: number;
  /** The reading is the last exact figure shown again: no counting up, no stamping flash. */
  recall: boolean;
  /** False hides the figure and the meter, leaving the count of conversations: the speed readout is off. */
  speed: boolean;
}

export function createPanel(box: () => PanelBox) {
  const element = document.createElement("div");
  element.className = "panel";
  element.hidden = true;
  element.setAttribute("aria-label", "会话统计");
  element.innerHTML = markup;
  const q = <T extends Element>(selector: string) => element.querySelector(selector) as T;
  const head = q<HTMLElement>(".head"), act = q<HTMLElement>(".act mark");
  const sess = q<HTMLElement>(".sess"), run = q<HTMLElement>(".run");
  const doneCell = q<HTMLElement>(".cell.done"), done = q<HTMLElement>(".item.done b");
  const waitCell = q<HTMLElement>(".cell.wait"), wait = q<HTMLElement>(".item.wait b");
  const total = q<HTMLElement>(".total"), totalFigure = q<HTMLElement>(".total b"), tag = q<HTMLElement>(".tag"), num = q<HTMLElement>(".num");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const sources = q<HTMLElement>(".agents");
  let rotating = false;
  let page = 0;
  let pages: HTMLElement[][] = [];
  let previous = "";
  function displayPage() {
    const items = pages[page - 1];
    if (items) sources.replaceChildren(...items);
    sources.hidden = !items;
    sess.hidden = !!items;
  }
  const rotation = setInterval(() => {
    if (!rotating || still.matches || element.matches(":focus-within")) return;
    page = (page + 1) % (pages.length + 1);
    displayPage();
  }, 4500);
  let shown: PetTps | null = null;
  /** The figure on screen, mid-count included. */
  let current = 0;
  let frame = 0;

  /** Counts up (or down) to the new figure, like a speedometer settling. */
  function count(from: number, to: number, phase: TpsPhase) {
    cancelAnimationFrame(frame);
    if (still.matches || from === to) {
      current = to;
      num.textContent = formatTps(to, phase);
      return;
    }
    const start = performance.now();
    const step = (time: number) => {
      const progress = Math.min(1, (time - start) / COUNT_MS);
      current = progress < 1 ? from + (to - from) * (1 - (1 - progress) ** 3) : to;
      num.textContent = formatTps(current, phase);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  /** How much room a row has left before the bubble's outline, in page px; negative where it crosses it. */
  function room(row: Element): number {
    const { left, top, width, mirrored } = box();
    const k = width / 1026;
    const cx = left + (mirrored ? 1026 - ELLIPSE.x : ELLIPSE.x) * k, cy = top + ELLIPSE.y * k;
    const rx = ELLIPSE.rx * k, ry = ELLIPSE.ry * k, edge = ELLIPSE.edge * k;
    const rect = row.getBoundingClientRect();
    const at = (x: number, y: number) => rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)) - edge - Math.abs(x - cx);
    return Math.min(at(rect.left, rect.top), at(rect.right, rect.top), at(rect.left, rect.bottom), at(rect.right, rect.bottom));
  }

  /**
   * The room a row has left once the layout is in place. The bubble's content is copied and the copy
   * measured: what was just inserted is not in a transition, so it already has its final sizes and
   * sits where the real one is going. (Measuring the real one mid-transition would catch it half way.)
   */
  function roomAtTarget(selector: string): number {
    const say = element.parentElement;
    if (!say?.parentElement) return Infinity;
    const copy = say.cloneNode(true) as HTMLElement;
    copy.classList.add("probe");
    say.parentElement.append(copy);
    // Measure the status page even while the agent page is showing.
    copy.querySelector<HTMLElement>(".agents")!.hidden = true;
    copy.querySelector<HTMLElement>(".sess")!.hidden = false;
    const row = copy.querySelector(selector);
    const value = row && row.getBoundingClientRect().width > 0 ? room(row) : Infinity;
    copy.remove();
    return value;
  }

  function show(state: PanelState) {
    const { counts } = state;
    const waiting = waitingTotal(counts);
    const up = state.asking && waiting > 0;
    const reading = state.reading;
    const visible = agentPages(state.agents);
    const key = JSON.stringify([state.agents, state.badges]);
    const changed = previous !== key;
    if (changed) {
      previous = key;
      pages = visible.map(group => group.map(agent => {
        const item = document.createElement("span");
        item.textContent = String(state.agents![agent]);
        item.prepend(agentIcon(agent, state.badges?.[agent]));
        return item;
      }));
    }
    rotating = !!counts && pages.length > 0 && !state.hovering && !state.quote && state.stats;
    if (page > pages.length || !state.stats || still.matches) page = 0;
    if (changed || !page) displayPage();
    element.hidden = !up && !state.stats && !reading && state.busy <= 0;
    if (element.hidden) {
      cancelAnimationFrame(frame);
      shown = null;
      return;
    }
    element.classList.toggle("compact", up);

    // What waits is put in first, then the action line unfolds, so that its height travels the right distance.
    head.dataset.open = String(up);
    if (up) {
      const waitingKinds = WAITING_KINDS.filter((kind) => (counts?.waiting[kind] ?? 0) > 0);
      act.textContent = waiting === 1 ? VERB[waitingKinds[0] ?? "other"] : `等你处理 ${waiting} 项`;
    }

    // The status row: running is always there (hollow while none is); done and waiting only while there are any.
    sess.hidden = !counts || page > 0 || state.quote;
    q<HTMLElement>(".tps").hidden = state.quote;
    if (counts) {
      run.classList.toggle("off", counts.active === 0);
      run.querySelector("i")!.className = counts.active ? "on" : "off";
      run.querySelector("b")!.textContent = String(counts.active);
      doneCell.dataset.open = String(counts.done > 0);
      done.textContent = String(counts.done);
      waitCell.dataset.open = String(counts.waitingSessions > 0);
      wait.textContent = String(counts.waitingSessions);
    }

    // The reading: the count of conversations, then the figure, ≈ / = and the meter as before.
    element.classList.toggle("nospeed", !state.speed || (!reading && !state.busy && !up));
    total.hidden = !counts;
    totalFigure.textContent = counts ? String(counts.active + counts.done + counts.waitingSessions) : "";
    tag.hidden = !state.recall;
    const value = reading && typeof reading.value === "number" ? reading.value : null;
    const phase = reading ? reading.phase : "none";
    element.dataset.phase = state.recall ? "recall" : phase;
    element.classList.toggle("empty", value === null);
    // While warming up nothing of this turn is measured: the meter scans instead of showing a tier.
    const tier = value === null || phase === "warmup" ? null : speedTier(value);
    if (tier === null) delete element.dataset.tier;
    else element.dataset.tier = String(tier);
    element.dataset.level = String(tier === null ? 0 : Math.min(5, tier + 1));
    if (value === null || !reading) num.textContent = "—";
    else {
      // The reading's own phase: the "none" above only stands for a missing figure.
      const phase = reading.phase;
      element.style.setProperty("--dur", `${ripple(value).toFixed(2)}s`);
      // A new turn revs up from zero; an update counts on from where the figure stands.
      const fresh = shown?.turn !== reading.turn;
      if (state.recall) count(value, value, phase);
      else if (fresh || shown?.value !== value || shown?.phase !== phase) count(fresh || shown?.value === null ? 0 : current, value, phase);
    }
    shown = reading;

    sess.classList.remove("tight");
    // Before the pet is placed there is no outline to measure against (nothing would fit, or the sum is
    // not a number): pet-display.ts shows the panel again once the box has its size.
    if (box().width <= 0) return;
    const limit = (SAFE / 1026) * box().width;
    if (counts && roomAtTarget(".sess") < limit) sess.classList.add("tight");
  }

  return { element, show, dispose: () => { clearInterval(rotation); cancelAnimationFrame(frame); } };
}
