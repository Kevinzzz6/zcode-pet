import { type JumpResult, agentCounts, type Agent, type SessionRow } from "../shared/session.ts";
import { agentIcon } from "./agent-icon.ts";
import { VERB } from "./pet-panel.ts";

const css = `
:root{color-scheme:light dark;--ink:#203170;--sub:#53658e;--paper:#fafbff;--bar:#e9eefb;--selected:white;--line:#dbe3f3;--wait:#fff3cb;--gold:#835500}
@media(prefers-color-scheme:dark){:root{--ink:#f2f5ff;--sub:#b4c2e6;--paper:#1d2946;--bar:#111c37;--selected:#394c76;--line:#394b70;--wait:#423927;--gold:#ffd67c}}
*{box-sizing:border-box}
main{height:100%;display:flex;flex-direction:column;background:var(--paper);border:2px solid var(--ink);border-radius:22px;color:var(--ink);padding:12px;font:13px system-ui;user-select:none}
header,h3,button,nav{display:flex;align-items:center;gap:7px}
header{padding-left:6px;font-size:17px;font-weight:750}
button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;border-radius:10px;padding:6px 9px}
button:hover{background:var(--bar)}button:focus-visible{outline:2px solid #659aff;outline-offset:-2px}
header button{margin-left:auto;font-size:22px;line-height:20px}
nav{overflow-x:auto;flex-shrink:0;scrollbar-width:thin;margin:8px 0 4px;background:var(--bar);border-radius:12px;padding:4px;gap:2px}
nav button{flex:1;font-size:12px;padding:7px 5px;justify-content:center;font-weight:650;white-space:nowrap}
nav:has(button:nth-child(5)) button{padding-inline:3px;font-size:11.5px}
nav [aria-pressed=true]{background:var(--selected);box-shadow:0 1px 4px #14245920}
section{overflow:auto;scrollbar-width:thin;flex:1}
h3{margin:13px 8px 6px;font-size:13px}
h3:before{content:"";width:9px;height:9px;background:#5aaefa;border-radius:50%}
h3.waiting:before{background:#ffbf30}h3.done:before{background:#3eca87}
.entry{display:flex;align-items:center;border-radius:12px;margin:3px 0}
.entry.waiting{background:var(--wait)}
.row{flex:1;min-width:0;text-align:left;min-height:54px;padding-right:5px}
.entry.waiting button:hover{background:color-mix(in srgb,var(--gold) 9%,transparent)}
.expand{flex:none;justify-content:center;width:30px;height:40px;padding:0;color:var(--sub)}
.expand:after{content:"";width:7px;height:7px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:translateY(-2px) rotate(45deg)}
.expand[aria-expanded=true]:after{transform:translateY(2px) rotate(225deg)}
.entry:has([aria-expanded=true]) strong{white-space:normal}
footer.warn{color:var(--gold)}
.row[aria-busy=true]{opacity:.7;cursor:progress}
.logo{display:flex}
strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.copy{flex:1;min-width:0;overflow-wrap:anywhere}
small,footer,p{display:block;color:var(--sub);font-size:12px;line-height:1.6}
em{flex:none;font-size:12px;font-style:normal;color:var(--sub);font-weight:650}
.waiting em{color:var(--gold)}
footer{border-top:1px solid var(--line);padding:8px 6px 0;margin-top:5px}
p{text-align:center;margin-top:80px}
`;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  return el;
}
const groups = { waiting: "等你", active: "活跃", done: "最近完成" };
function source(row: SessionRow) {
  if (row.agent === "DSH") return "DeepSeek Harness";
  if (row.agent !== "Codex") return row.agent;
  const channel = ({ desktop: "桌面版", cli: "CLI", vscode: "编辑器", exec: "Exec", appServer: "App Server" } as Record<string,string>)[row.source ?? ""];
  return channel ? "Codex · " + channel : row.agent;
}

export function mountSessions(api: { sessions(): Promise<SessionRow[]>; jump(agent: string, id: string): Promise<JumpResult>; details(): void }) {
  document.documentElement.lang = "zh-CN";
  const main = node("main"), header = node("header", "会话详情"), total = node("small");
  const close = node("button", "×"), tabs = node("nav"), list = node("section");
  close.ariaLabel = "关闭会话详情";
  close.onclick = () => api.details();
  window.addEventListener("keydown", event => { if (event.key === "Escape") api.details(); });
  header.append(total, close);
  const hint = "点击会话跳转 · 右侧箭头展开 · 完成保留 10 分钟";
  const footer = node("footer", hint);
  footer.setAttribute("role", "status");
  main.append(header, tabs, list, footer);
  let pending = "", warning = "";
  function clearWarning() {
    warning = "";
    if (pending) return;
    footer.className = "";
    footer.textContent = hint;
  }
  function visible(key: string) {
    return rows.some(r => (filter === "全部" || filter === r.agent) && key === r.agent + ":" + r.id);
  }
  async function jump(row: SessionRow, button: HTMLButtonElement) {
    if (pending) return;
    warning = "";
    const key = row.agent + ":" + row.id;
    pending = key;
    button.setAttribute("aria-busy", "true");
    footer.className = "";
    footer.textContent = "正在定位会话…";
    try {
      const result = await api.jump(row.agent, row.id);
      if (result.ok) { footer.textContent = hint; return; }
      footer.textContent = result.message || "无法定位该会话";
    } catch { footer.textContent = "无法定位该会话"; }
    finally {
      pending = "";
      main.querySelectorAll("[aria-busy]").forEach(el => el.removeAttribute("aria-busy"));
    }
    if (!visible(key)) return clearWarning();
    warning = key;
    footer.className = "warn";
  }
  document.body.append(node("style", css), main);
  let filter: Agent | "全部" = "全部", expanded = "", rows: SessionRow[] = [];
  function render() {
    const scroll = list.scrollTop, offset = tabs.scrollLeft;
    const focus = (document.activeElement as HTMLElement)?.dataset.key;
    const counts = agentCounts(rows, rows.map(r=>r.agent));
    total.textContent = String(rows.length);
    if (filter !== "全部" && !counts[filter]) filter = "全部";
    if (warning && !visible(warning)) clearWarning();
    if (expanded && !visible(expanded)) expanded = "";
    tabs.replaceChildren();
    for (const a of ["全部", ...Object.keys(counts)]) {
      if (a !== "全部" && !counts[a]) continue;
      const tab = node("button", a === "全部" ? a : (a === "Claude Code" ? "Claude" : a) + " " + counts[a]);
      tab.dataset.key = a;
      tab.setAttribute("aria-pressed", String(filter === a));
      tab.onclick = () => { clearWarning(); filter = a; expanded = ""; list.scrollTop = 0; render(); };
      tabs.append(tab);
    }
    tabs.style.display = rows.length ? "" : "none";
    tabs.scrollLeft = offset;
    list.replaceChildren();
    if (!rows.length) list.append(node("p", "目前没有活跃、等待或最近完成的会话"));
    for (const status of ["waiting","active","done"] as const) {
      const group = rows.filter(r => r.status === status && (filter === "全部" || r.agent === filter))
        .sort((a,b) => status === "waiting" ? a.at-b.at : b.at-a.at);
      if (!group.length) continue;
      const heading = node("h3", groups[status] + " " + group.length, status);
      if (status === "waiting") heading.append(node("small", group.reduce((n,r) => n+r.actions.length,0) + " 项待处理"));
      list.append(heading);
      for (const r of group) {
        const key = r.agent + ":" + r.id, open = expanded === key;
        const entry = node("div", "", "entry " + status);
        const button = node("button", "", "row " + status);
        button.dataset.key = key;
        button.title = "跳转到" + (r.title || r.agent + " 会话");
        if (pending === key) button.setAttribute("aria-busy", "true");
        button.onclick = () => void jump(r, button);
        const expand = node("button", "", "expand");
        expand.dataset.key = "expand:" + key;
        expand.title = open ? "收起详情" : "展开详情";
        expand.ariaLabel = expand.title + " · " + (r.title || r.agent + " #" + r.id.slice(-6));
        expand.setAttribute("aria-expanded", String(open));
        expand.onclick = () => { expanded = open ? "" : key; render(); };
        const copy = node("span", "", "copy"), short = "#" + r.id.slice(-6);
        const age = Math.max(0, Math.floor((Date.now()-r.at)/60000));
        const time = age ? age + " 分钟前" : "刚刚";
        const actions = r.actions.map(kind => VERB[kind]);
        copy.append(node("strong", r.title || r.agent + " " + short), node("small", source(r)));
        if (open) copy.append(node("small", [short, time + (status === "done" ? "完成" : status === "active" && r.agent === "Codex" ? "开始" : "有更新"), ...actions].join(" · ")));
        button.append(agentIcon(r.agent, r.badge), copy, node("em", actions.length > 1 ? actions.length + " 项待办" : actions[0] ?? time));
        entry.append(button, expand);
        list.append(entry);
      }
    }
    list.scrollTop = scroll;
    if (focus) Array.from(main.querySelectorAll("button")).find(el => el.dataset.key === focus)?.focus({preventScroll:true});
  }
  let last = "";
  async function refresh() {
    try {
      rows = await api.sessions();
      const key = JSON.stringify(rows) + Math.floor(Date.now()/60000);
      if (key !== last) { last = key; render(); }
    } catch { close.focus(); }
    window.setTimeout(refresh, 1500);
  }
  void refresh();
}
