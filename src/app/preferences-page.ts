import { agents, validName, validBadge } from "../shared/session.ts";
import {
  sections,
  ruleNames,
  isQuiet,
  type PreferencesApi,
  type Preferences,
  type Change,
  type AgentDocument,
  type AgentItem,
  type Section,
  type Report,
  type Diagnostic,
  type Rules,
} from "../shared/preferences.ts";
import { agentIcon } from "./agent-icon.ts";
import { VERB } from "./pet-panel.ts";
import { PET_SCALE } from "../shared/pet.ts";

const api = (window as unknown as { preferences: PreferencesApi }).preferences;
const $ = <E extends HTMLElement = HTMLElement>(query: string) => document.querySelector<E>(query)!;
const content = $("#content"),
  tools = $("#tools"),
  dialog = $<HTMLDialogElement>("dialog");
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const item = document.createElement(tag);
  item.className = cls;
  item.textContent = text;
  return item;
}
const paths = {
  general:
    "M4 6h5m4 0h7M4 12h11m4 0h1M4 18h1m4 0h11 M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M19 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  agents: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M17 14v6m-3-3h6",
  diagnosis: "M2 12h5l3-8 4 16 3-8h5",
  reminders: "M5 16c1-1 1-4 1-6a6 6 0 0 1 12 0c0 2 0 5 1 6l1 1H4z M10 20a2.5 2.5 0 0 0 4 0",
  folder: "M3 7V5a1 1 0 0 1 1-1h5l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7 M3 10h18",
  add: "M12 5v14M5 12h14",
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  edit: "m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z",
  refresh: "M20 6v5h-5M20 10a8 8 0 1 0-1 7",
  check: "m5 12 4 4L19 6",
};
function svg(id: keyof typeof paths) {
  const ns = "http://www.w3.org/2000/svg",
    icon = document.createElementNS(ns, "svg"),
    p = document.createElementNS(ns, "path");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("class", "glyph");
  icon.setAttribute("aria-hidden", "true");
  p.setAttribute("d", paths[id]);
  icon.append(p);
  return icon;
}
const headings: Record<Section, string[]> = {
  general: ["通用设置", "调整小狐狸的外观、声音与桌面行为"],
  agents: ["Agent 管理", "选择要展示的来源，并调整气泡轮播和详情筛选顺序"],
  diagnosis: ["状态诊断", "每 2 秒刷新 · 点击来源筛选会话"],
  reminders: ["智能提醒", "只在需要你关注时提醒，同一事件只提醒一次"],
};
function button(label: string, action: () => unknown, icon?: keyof typeof paths, cls = "") {
  const b = el("button", cls === "icon" ? "" : label, cls);
  b.type = "button";
  b.onclick = () => void action();
  if (icon) b.prepend(svg(icon));
  b.ariaLabel = label;
  b.dataset.key = label;
  if (cls === "icon") b.title = label;
  return b;
}
function group(title: string, parent = content) {
  if (title) parent.append(el("h2", title));
  const g = el("div", "", "group");
  parent.append(g);
  return g;
}
function row(parent: HTMLElement, title: string, sub: string, ...right: HTMLElement[]) {
  const line = el("div", "", "row"),
    label = el("div", title, "label");
  if (sub) label.append(el("small", sub));
  line.append(label, ...right);
  parent.append(line);
  return line;
}
function toggle(label: string, active: boolean, action: (on: boolean) => unknown, disabled = false) {
  const b = button(label, () => action(!active));
  b.textContent = "";
  b.className = "switch";
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(active));
  b.disabled = disabled;
  return b;
}
function field(type: string, label: string, value: string) {
  const input = el("input");
  input.type = type;
  input.ariaLabel = label;
  input.dataset.key = label;
  input.value = value;
  return input;
}
function icon(name: string, item?: AgentItem) {
  const logo = agentIcon(name, item ? { color: item.color ?? "#5067DE", path: item.path } : undefined);
  logo.setAttribute("aria-hidden", "true");
  return logo;
}
let state: Preferences,
  section: Section = "general",
  report: Report | undefined,
  filter = "";
let writing = false;
let timer: number | undefined;
function flash(text: string) {
  const toast = $("#toast");
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (toast.hidden = true), 3000);
}
async function change(req: Change) {
  if (writing) return false;
  $("#toast").hidden = true;
  writing = true;
  try {
    const result = await api.change(req);
    if (!result.ok) throw Error(result.message);
    state = result.state;
    if (result.note) flash(result.note);
    if (req.kind !== "test" && req.kind !== "folder") render();
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "无法保存，请重试";
    if (dialog.open) $("#formerror").textContent = message;
    else {
      flash(message);
      state = await api.state();
      render();
    }
    return false;
  } finally {
    writing = false;
  }
}
function range(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  onValue: (n: number) => void,
  save: (n: number) => unknown,
) {
  const input = field("range", label, "0");
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.oninput = () => onValue(input.valueAsNumber);
  input.onchange = () => void save(input.valueAsNumber);
  return input;
}
function general() {
  const prefs = state.general;
  const save = (patch: Partial<Preferences["general"]>) => change({ kind: "general", patch });
  tools.append(svg("check"), "自动保存");
  const preview = el("div", "", "preview"),
    stage = el("div", "", "stage"),
    fox = el("img");
  fox.src = "pets/fox/fox.png";
  fox.alt = "桌宠大小预览";
  stage.append(fox);
  const block = el("div", "", "scale"),
    display = el("div"),
    size = el("output");
  display.append(el("strong", "桌宠大小"), size);
  function updateScale(n: number) {
    size.value = Math.round(n * 100) + "%";
    fox.style.width = String(42 + 28 * n) + "px";
  }
  const slider = range("桌宠大小", prefs.scale, PET_SCALE.min, PET_SCALE.max, PET_SCALE.step, updateScale, (scale) =>
    save({ scale }),
  );
  updateScale(prefs.scale);
  const axis = el("div", "", "note");
  axis.append(el("span", "小 · 60%"), el("span", "大 · 250%"));
  block.append(display, slider, axis);
  preview.append(stage, block);
  content.append(preview);
  const screen = group("显示与启动");
  for (const [key, name, sub] of [
    ["enabled", "显示桌宠", "隐藏时暂停状态采集与智能提醒"],
    ["bubble", "台词与状态气泡", ""],
    ["tps", "显示生成速度", ""],
    ["capture", "允许截图和录屏", ""],
  ] as const)
    row(
      screen,
      name,
      sub,
      toggle(name, prefs[key], (on) => save({ [key]: on })),
    );
  if (state.login !== null)
    row(
      screen,
      "登录时自动启动",
      "",
      toggle("登录时自动启动", state.login, (enabled) => change({ kind: "login", enabled })),
    );
  const sound = group("点击音效");
  const select = el("select");
  select.ariaLabel = "音效";
  select.dataset.key = "音效";
  select.append(new Option("鸭子", "duck"), new Option("轻响", "fx1"));
  select.value = prefs.sound;
  select.onchange = () => void save({ sound: select.value as "duck" | "fx1" });
  const value = el("output", Math.round(prefs.volume * 100) + "%");
  const volume = range(
    "点击音量",
    Math.round(prefs.volume * 100),
    0,
    100,
    1,
    (n) => (value.value = n + "%"),
    (n) => save({ volume: n / 100 }),
  );
  volume.className = "volume";
  row(sound, "声音", "音量调至 0 即可静音", select, volume, value);
}

const registered = (doc: AgentDocument) => [
  ...new Set([...(doc.order ?? []), ...agents, ...doc.custom.map((a) => a.name)]),
];
const targets: Record<string, string> = {
  Codex: "桌面会话链接或原终端",
  ZCode: "插件焦点或侧栏标题",
  "Claude Code": "本机终端窗格",
  DSH: "DeepSeek Harness 侧栏",
};
function saveAgents(value: AgentDocument, revision = state.revision) {
  return change({ kind: "agents", value, revision });
}
function agentsPage() {
  const list = group("显示顺序");
  const doc = state.agents,
    names = registered(doc);
  tools.append(button("添加 Agent", () => editAgent(), "add", "primary"));
  names.forEach((name, index) => {
    const item = doc.custom.find((a) => a.name === name);
    const on = item ? item.enabled !== false : !doc.hidden?.includes(name);
    const patch = () => structuredClone(doc);
    function move(step: number) {
      const updated = patch();
      updated.order = [...names];
      updated.order.splice(index, 1);
      updated.order.splice(index + step, 0, name);
      void saveAgents(updated);
    }
    const controls = el("div", "", "actions");
    if (item) controls.append(button("编辑 " + name, () => editAgent(item), "edit", "icon"));
    const up = button("上移 " + name, () => move(-1), "up", "icon"),
      down = button("下移 " + name, () => move(1), "down", "icon");
    up.disabled = index === 0;
    down.disabled = index === names.length - 1;
    controls.append(up, down);
    const enabled = toggle("显示 " + name, on, (next) => {
      const updated = patch();
      if (item) updated.custom.find((a) => a.name === name)!.enabled = next;
      else {
        updated.hidden = (updated.hidden ?? []).filter((n) => n !== name);
        if (!next) updated.hidden.push(name);
      }
      return saveAgents(updated);
    });
    const desc = item ? "自定义 · " + (item.openUrl ? "配置了会话链接" : "仅展示状态") : targets[name]!;
    const line = row(list, name, desc, controls, enabled);
    line.prepend(icon(name, item));
  });
  content.append(el("p", "隐藏来源后，它的会话、速度与提醒会一起隐藏。自定义 Agent 需要向本地目录上报状态。", "note"));
}
function editAgent(original?: AgentItem) {
  const doc = structuredClone(state.agents),
    revision = state.revision;
  const form = el("form"),
    head = el("div", "", "formhead"),
    title = el("h2", original ? "编辑 Agent" : "添加 Agent");
  title.id = "editor-title";
  head.append(icon(original?.name ?? "A", original), title);
  const error = el("div", "", "error");
  error.id = "formerror";
  error.setAttribute("role", "alert");
  const name = field("text", "名称", original?.name ?? "");
  name.placeholder = "例如 Nova";
  name.maxLength = 32;
  name.required = true;
  const color = field("color", "图标颜色", original?.color ?? "#5067DE");
  const path = el("textarea");
  path.rows = 2;
  path.maxLength = 16000;
  path.placeholder = "M12 1L23 12L12 23L1 12Z";
  path.value = original?.path ?? "";
  const url = field("text", "跳转链接", original?.openUrl ?? "");
  url.placeholder = "nova://sessions/{id}";
  url.maxLength = 2048;
  function label(s: string, node: HTMLElement) {
    const l = el("label", s);
    l.append(node);
    return l;
  }
  function preview() {
    const badge = { color: color.value, path: path.value.trim() || undefined };
    const key = validName(name.value.trim()) ? name.value.trim() : "A";
    head.firstElementChild!.replaceWith(
      icon(key, { name: key, color: badge.color, path: validBadge(badge) ? badge.path : undefined }),
    );
    $("#location").textContent = "上报目录  ~/.zcode-pet/agents/" + key + "/";
  }
  const location = el("p", "", "note");
  location.id = "location";
  const actions = el("div", "", "actions"),
    cancel = button("取消", () => dialog.close());
  const save = el("button", "保存", "primary");
  save.type = "submit";
  if (original) {
    const remove = button(
      "移除",
      async () => {
        if (remove.textContent === "移除") {
          remove.textContent = "确认移除";
          error.textContent = "只移除配置，本地记录会保留。";
          return;
        }
        const next = structuredClone(doc);
        next.custom = next.custom.filter((i) => i.name !== original.name);
        next.order = registered(doc).filter((n) => n !== original.name);
        if (await saveAgents(next, revision)) dialog.close();
      },
      undefined,
      "danger",
    );
    actions.append(remove);
  }
  actions.append(cancel, save);
  form.append(
    head,
    label("名称", name),
    label("图标颜色", color),
    label("SVG 路径 · 24 × 24，可留空使用首字母", path),
    label("跳转链接 · 可选，用 {id} 表示会话编号", url),
    location,
    error,
    actions,
  );
  form.oninput = () => {
    error.textContent = "";
    preview();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const key = name.value.trim();
    const fail = (node: HTMLElement, message: string) => {
      error.textContent = message;
      node.focus();
    };
    if (
      !validName(key) ||
      registered(doc).some((n) => n !== original?.name && n.toLowerCase() === key.toLowerCase()) ||
      key.toLowerCase() === "claude"
    )
      return fail(name, "请使用不重复的名称，以文字开头，最长 32 个字符");
    const next = structuredClone(doc);
    const entry: AgentItem = {
      ...original,
      name: key,
      enabled: original?.enabled ?? true,
      color: color.value,
      path: path.value.trim() || undefined,
      openUrl: url.value.trim() || undefined,
    };
    if (!validBadge(entry)) return fail(path, "请填写 SVG 路径数据，或留空使用首字母");
    if (entry.openUrl && entry.openUrl.split("{id}").length !== 2) return fail(url, "链接中需要一个 {id}");
    if (original) {
      next.custom[next.custom.findIndex((a) => a.name === original.name)] = entry;
      next.order = registered(doc).map((n) => (n === original.name ? key : n));
    } else {
      next.custom.push(entry);
      next.order = [...registered(doc), key];
    }
    if (await saveAgents(next, revision)) dialog.close();
  };
  dialog.replaceChildren(form);
  dialog.showModal();
  preview();
  name.focus();
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000)),
    mins = Math.floor(seconds / 60);
  return mins >= 60
    ? Math.floor(mins / 60) + " 小时 " + (mins % 60) + " 分"
    : mins
      ? mins + " 分 " + (seconds % 60) + " 秒"
      : seconds + " 秒";
}
const clock = (at: number) => new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
const statusText = { active: "活跃", waiting: "等你", done: "最近完成", failed: "最近失败" };
const labels: Record<string, string> = {
  desktop: "桌面版",
  cli: "CLI",
  vscode: "编辑器",
  exec: "Exec",
  appServer: "App Server",
};
function reason(row: Diagnostic, now: number) {
  if (row.status === "failed") return "收到失败事件，不计入会话总数";
  if (row.status === "done") return "正常结束，保留 10 分钟";
  if (row.status === "waiting") {
    const kinds = [...new Set(row.actions.map((k) => VERB[k]))];
    return (
      kinds.join("、") +
      (row.actions.length > 1 ? "（" + row.actions.length + " 项）" : "") +
      " · 已等 " +
      duration(now - row.since)
    );
  }
  const via: Record<string, string> = {
    Codex: "回合进行中",
    ZCode: "回合未结束",
    "Claude Code": "进程存活且状态为 busy",
    DSH: "正在执行回合",
  };
  return (via[row.agent] ?? "收到活跃快照") + " · " + duration(now - row.since);
}
function diagnosis() {
  if (!report) return;
  const { rows, sources, checkedAt, warnings } = report;
  const now = Date.now();
  if (!sources.some((s) => s.name === filter)) filter = "";
  const entries = rows.filter((r) => !filter || r.agent === filter);
  const order = ["waiting", "active", "done", "failed"] as const;
  if (checkedAt) tools.append(el("span", clock(checkedAt) + " 更新"));
  tools.append(button("刷新", () => refreshReport(true), "refresh", "outline"));
  for (const msg of warnings) content.append(el("div", msg, "warning"));
  const stats = el("div", "", "stats");
  for (const key of order) {
    const n = entries.filter((r) => r.status === key).length;
    const cell = el("div", statusText[key]);
    cell.append(el("b", String(n)));
    stats.append(cell);
  }
  content.append(stats);
  const sourcesHead = el("div", "", "summary");
  sourcesHead.append(el("h2", "来源检查"));
  if (filter)
    sourcesHead.append(
      button("全部来源", () => {
        filter = "";
        render();
      }),
    );
  else sourcesHead.append(el("small", "目录可读性 · 最近收到的状态"));
  const grid = el("div", "", "sources");
  for (const s of sources) {
    const active = rows.filter((r) => r.agent === s.name && r.status !== "failed").length;
    const source = button(
      s.name,
      () => {
        filter = filter === s.name ? "" : s.name;
        render();
      },
      undefined,
      "source",
    );
    source.replaceChildren(
      icon(
        s.name,
        state.agents.custom.find((i) => i.name === s.name),
      ),
    );
    source.setAttribute("aria-pressed", String(s.name === filter));
    const info = el("div", "", "label"),
      title = el("strong", s.name);
    const badge = !s.enabled
      ? "已隐藏"
      : !state.general.enabled
        ? "已暂停"
        : !s.readable
          ? "未就绪"
          : active
            ? active + " 会话"
            : "可读";
    const signal = !s.enabled
      ? "不参与统计"
      : !state.general.enabled
        ? "采集已暂停"
        : !s.readable
          ? "未找到可读目录"
          : s.last
            ? "最近事件 " + clock(s.last)
            : "本次暂无事件";
    const small = el("small", s.via + "\n" + signal);
    info.append(title, small);
    source.append(
      info,
      el(
        "span",
        badge,
        "status " + (!s.enabled || !state.general.enabled ? "" : !s.readable ? "waiting" : active ? "active" : "done"),
      ),
    );
    source.ariaLabel = s.name + " " + badge + " " + signal;
    grid.append(source);
  }
  content.append(sourcesHead, grid);
  content.append(el("h2", filter ? filter + " · 会话判定" : "会话判定"));
  if (entries.length) {
    const list = group("");
    entries.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.at - a.at);
    for (const r of entries) {
      const end = el("div", clock(r.at) + " 更新", "expiry");
      end.append(el("small", duration(r.expires - now) + " 后过期"));
      const kind = r.source && labels[r.source];
      const line = row(list, r.agent + (kind ? " · " + kind : ""), reason(r, now), end);
      line.querySelector(".label")!.firstChild!.after(el("code", "  #" + r.short));
      line.prepend(el("span", statusText[r.status], "status " + r.status));
      line.title = "最后事件 " + new Date(r.at).toLocaleString() + "，预计过期 " + new Date(r.expires).toLocaleString();
    }
    content.append(
      el("p", "等待优先，每个主会话只计一次。预计过期时间会随新事件更新，结束或归档后可能提前移除。", "note"),
    );
  } else content.append(el("p", "当前没有符合条件的会话", "empty"));
}
function showHistory() {
  const history = $("#history");
  if (!history || !report) return;
  history.replaceChildren();
  const recent = report.notices;
  if (!recent.length) {
    history.append(el("p", "本次启动后还没有智能提醒", "empty"));
    return;
  }
  const list = group("", history);
  for (const item of recent)
    row(
      list,
      item.agent + "  #" + item.short,
      item.minutes ? "约 " + item.minutes + " 分钟" : "",
      el("span", ruleNames[item.kind], "status " + (item.kind === "completed" ? "done" : item.kind)),
      el("small", clock(item.at)),
    );
}
function reminders() {
  const r = state.rules;
  const save = (patch: Partial<Rules>) => change({ kind: "rules", patch });
  const quiet = isQuiet(r, Date.now());
  const test = button("测试提醒", () => change({ kind: "test" }), "reminders", "outline");
  test.disabled = !r.system && (!r.bubble || !state.general.enabled);
  tools.append(test);
  const hints = el("div");
  hints.id = "rule-hint";
  hints.dataset.quiet = String(quiet);
  content.append(hints);
  if ((!r.system && !r.bubble) || !state.general.enabled || quiet)
    hints.append(
      el(
        "div",
        !state.general.enabled
          ? "桌宠已隐藏，智能提醒已暂停"
          : !r.system && !r.bubble
            ? "提醒方式均已关闭"
            : "当前处于免打扰时段，仅允许测试提醒",
        "warning",
      ),
    );
  const channels = group("提醒方式");
  row(
    channels,
    "桌宠气泡",
    "显示 6 秒，点击气泡查看会话",
    toggle("桌宠气泡", r.bubble, (on) => save({ bubble: on })),
  );
  row(
    channels,
    "macOS 通知",
    state.systemSupported ? "静默发送，仅包含来源和事件摘要" : "当前系统不支持通知",
    toggle("macOS 通知", r.system, (on) => save({ system: on }), !state.systemSupported),
  );
  const events = group("触发条件");
  function minutes(key: "waitMinutes" | "longMinutes", label: string, enabled: boolean) {
    const fieldset = el("div", "", "pair"),
      num = field("number", label, String(r[key]));
    num.min = "1";
    num.max = "180";
    num.step = "1";
    num.disabled = !enabled;
    num.required = true;
    num.onchange = () => {
      if (!num.checkValidity()) {
        num.reportValidity();
        num.value = String(r[key]);
        return;
      }
      void save({ [key]: num.valueAsNumber });
    };
    fieldset.append(num, el("small", "分钟"));
    return fieldset;
  }
  row(
    events,
    "等待超时",
    "等待确认或回答超过设定时长",
    minutes("waitMinutes", "等待分钟", r.waiting),
    toggle("等待超时", r.waiting, (on) => save({ waiting: on })),
  );
  row(
    events,
    "任务失败",
    "仅响应明确的失败事件",
    toggle("任务失败", r.failed, (on) => save({ failed: on })),
  );
  row(
    events,
    "长任务完成",
    "运行达到设定时长并正常结束",
    minutes("longMinutes", "长任务分钟", r.completed),
    toggle("长任务完成", r.completed, (on) => save({ completed: on })),
  );
  const mute = group("免打扰");
  const pair = el("div", "", "pair");
  for (const key of ["from", "to"] as const) {
    const input = field("time", key === "from" ? "开始时间" : "结束时间", r[key]);
    input.disabled = !r.quiet;
    input.onchange = () => void save({ [key]: input.value });
    if (key === "to") pair.append("–");
    pair.append(input);
  }
  row(
    mute,
    "定时静默",
    "按本地时间，不补发",
    pair,
    toggle("定时静默", r.quiet, (on) => save({ quiet: on })),
  );
  const history = el("div");
  history.id = "history";
  content.append(el("h2", "最近提醒"), history);
  showHistory();
}
function render(reset = false) {
  const scroll = reset ? 0 : content.scrollTop;
  const focus = reset ? undefined : (document.activeElement as HTMLElement)?.dataset.key;
  for (const item of document.querySelectorAll<HTMLElement>("nav button")) {
    if (item.dataset.section === section) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  $("h1").textContent = headings[section][0]!;
  $("#subtitle").textContent = headings[section][1]!;
  $("#running").textContent = state.general.enabled ? "桌宠运行中" : "桌宠已隐藏";
  $("#running").classList.toggle("on", state.general.enabled);
  const error = $("#issue");
  error.hidden = !state.issue || section === "diagnosis";
  error.textContent = state.issue;
  tools.replaceChildren();
  content.replaceChildren();
  if (section === "general") general();
  else if (section === "agents") agentsPage();
  else if (section === "diagnosis") diagnosis();
  else reminders();
  content.scrollTop = scroll;
  if (focus)
    Array.from(document.querySelectorAll<HTMLElement>("[data-key]"))
      .find((e) => e.dataset.key === focus)
      ?.focus({ preventScroll: true });
}
async function refreshReport(manual = false) {
  report = await api.report();
  if (section === "diagnosis") render();
  if (section === "reminders") showHistory();
  if (manual) flash("已更新诊断数据");
}
async function sync() {
  if (writing || dialog.open) return;
  const next = await api.state();
  if (!writing && !dialog.open && JSON.stringify(next) !== JSON.stringify(state)) {
    state = next;
    render();
  }
}
async function open(s: Section) {
  if (!sections.includes(s) || dialog.open) return;
  $("#toast").hidden = true;
  state = await api.state();
  if (s === "diagnosis" || s === "reminders") report = await api.report();
  section = s;
  filter = "";
  render(true);
}
for (const name of sections) {
  const b = button(headings[name][0]!, () => open(name), name);
  b.dataset.section = name;
  $("nav").append(b);
}
$("#folder").prepend(svg("folder"));
$("#folder").onclick = () => void change({ kind: "folder" });
dialog.onclose = () => void sync();
api.onOpen((s) => void open(s));
api.onUpdate(() => void sync());
const initial = location.hash.slice(1) as Section;
void open(sections.includes(initial) ? initial : "general");
window.setInterval(() => {
  if (document.hidden || !state || dialog.open) return;
  if (section === "reminders" && $("#rule-hint")?.dataset.quiet !== String(isQuiet(state.rules, Date.now()))) render();
  if (section === "diagnosis" || section === "reminders") void refreshReport();
}, 2000);
