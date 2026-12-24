"use strict";
(() => {
  // src/shared/session.ts
  var agents = ["Codex", "ZCode", "Claude Code", "DSH"];
  function validName(value) {
    return typeof value === "string" && /^[\p{L}][\p{L}\p{N} ._+-]{0,31}$/u.test(value) && !/[. ]$/.test(value) && !Object.hasOwn(Object.prototype, value) && value !== "\u5168\u90E8";
  }
  function validBadge(value) {
    const b = value;
    return !!b && typeof b.color === "string" && /^#[a-f0-9]{6}$/i.test(b.color) && (b.path === void 0 || typeof b.path === "string" && b.path.length <= 16e3 && /^[Mm][MLHVCSQTAZmlhvcsqtaz0-9eE+.,\s-]+$/.test(b.path));
  }

  // src/shared/preferences.ts
  var sections = ["general", "agents", "diagnosis", "reminders"];
  var ruleNames = { waiting: "\u7B49\u5F85\u8D85\u65F6", failed: "\u4EFB\u52A1\u5931\u8D25", completed: "\u957F\u4EFB\u52A1\u5B8C\u6210" };
  function isQuiet(r, now) {
    if (!r.quiet) return false;
    const d2 = new Date(now);
    const time = String(d2.getHours()).padStart(2, "0") + ":" + String(d2.getMinutes()).padStart(2, "0");
    return r.from < r.to ? time >= r.from && time < r.to : time >= r.from || time < r.to;
  }

  // src/app/agent-icon.ts
  var icons = {
    DSH: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="-0.92 -3.98 25 25"><path fill="#4D6BFE" d="M22.9168 1.43018C22.6713 1.31018 22.5658 1.53918 22.4223 1.65519C22.3733 1.69269 22.3318 1.74169 22.2903 1.78669C21.9317 2.1697 21.5127 2.42121 20.9657 2.39121C20.1657 2.34621 19.4827 2.59771 18.8787 3.20973C18.7502 2.45521 18.3236 2.0047 17.6746 1.71569C17.3351 1.56568 16.9916 1.41518 16.7536 1.08867C16.5876 0.856163 16.5421 0.597155 16.4591 0.341647C16.4061 0.187643 16.3536 0.0301382 16.1761 0.00363739C15.9836 -0.0263635 15.9081 0.135141 15.8326 0.270145C15.5306 0.822162 15.4136 1.43018 15.4251 2.0462C15.4516 3.43174 16.0366 4.53527 17.1991 5.3203C17.3311 5.4103 17.3651 5.5003 17.3236 5.63181C17.2441 5.90231 17.1501 6.16482 17.0671 6.43533C17.0141 6.60784 16.9351 6.64584 16.7501 6.57033C16.1121 6.30383 15.5611 5.90931 15.074 5.4328C14.2475 4.63328 13.5 3.75075 12.568 3.05973C12.349 2.89822 12.13 2.74822 11.9034 2.60522C10.9524 1.68169 12.028 0.923165 12.277 0.833162C12.5375 0.739159 12.3675 0.41615 11.5259 0.42015C10.6844 0.42365 9.91439 0.705658 8.93286 1.08117C8.78935 1.13767 8.63835 1.17867 8.48384 1.21267C7.59332 1.04367 6.66829 1.00617 5.70226 1.11517C3.88321 1.31768 2.43016 2.1777 1.36213 3.64575C0.0790928 5.4103 -0.222916 7.41536 0.146595 9.50642C0.535106 11.7105 1.66014 13.535 3.38869 14.9616C5.18125 16.4406 7.24581 17.1657 9.60138 17.0266C11.0319 16.9441 12.6245 16.7526 14.421 15.2321C14.874 15.4576 15.3496 15.5476 16.1381 15.6151C16.7456 15.6716 17.3306 15.5851 17.7836 15.4911C18.4931 15.3411 18.4441 14.6841 18.1876 14.5636C16.1081 13.595 16.5646 13.9891 16.1496 13.67C17.2061 12.42 18.8202 10.1979 19.3182 7.17235C19.3672 6.83834 19.4297 6.36783 19.4222 6.09732C19.4182 5.93231 19.4562 5.86831 19.6447 5.84931C20.1657 5.78931 20.6712 5.64681 21.1357 5.3913C22.4833 4.65528 23.0268 3.44624 23.1548 1.9972C23.1738 1.77569 23.1508 1.54668 22.9168 1.43018ZM11.1749 14.4736C9.15936 12.889 8.18184 12.3675 7.77832 12.39C7.40081 12.4125 7.46881 12.8445 7.55182 13.126C7.63882 13.404 7.75182 13.5955 7.91033 13.8396C8.01983 14.0011 8.09533 14.2411 7.80083 14.4216C7.15181 14.8231 6.02327 14.2866 5.97027 14.2601C4.65673 13.4865 3.5587 12.4655 2.78467 11.069C2.03715 9.72493 1.60314 8.28289 1.53164 6.74384C1.51264 6.37233 1.62214 6.24082 1.99215 6.17332C2.47916 6.08332 2.98118 6.06432 3.46769 6.13582C5.52476 6.43633 7.27581 7.35586 8.74385 8.8129C9.58188 9.64243 10.2159 10.634 10.8689 11.6025C11.5634 12.631 12.3105 13.611 13.262 14.4146C13.598 14.6961 13.866 14.9101 14.1225 15.0681C13.349 15.1546 12.058 15.1731 11.1749 14.4746L11.1749 14.4736ZM12.141 8.25988C12.141 8.09488 12.273 7.96338 12.439 7.96338C12.4765 7.96338 12.5105 7.97088 12.541 7.98188C12.5825 7.99688 12.6205 8.01938 12.6505 8.05338C12.7035 8.10588 12.7335 8.18088 12.7335 8.25988C12.7335 8.42489 12.6015 8.55639 12.4355 8.55639C12.2695 8.55639 12.141 8.42489 12.141 8.25988ZM15.1415 9.79893C14.949 9.87793 14.7565 9.94544 14.5715 9.95294C14.2845 9.96794 13.9715 9.85143 13.8015 9.70893C13.5375 9.48742 13.3485 9.36342 13.2695 8.97691C13.2355 8.8119 13.2545 8.55639 13.2845 8.40989C13.3525 8.09438 13.277 7.89187 13.0545 7.70787C12.8735 7.55786 12.643 7.51636 12.39 7.51636C12.2955 7.51636 12.209 7.47486 12.1445 7.44136C12.039 7.38886 11.9519 7.25735 12.035 7.09585C12.0615 7.04335 12.19 6.91584 12.22 6.89334C12.5635 6.69784 12.9595 6.76184 13.326 6.90834C13.6655 7.04735 13.9225 7.30236 14.292 7.66287C14.6695 8.09838 14.7375 8.21838 14.9525 8.54539C15.1225 8.8009 15.277 9.06341 15.3831 9.36392C15.4471 9.55142 15.3641 9.70493 15.1415 9.79893Z"/></svg>`,
    "Claude Code": `<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="32" height="32" viewBox="-1 -1 18 18"><g fill="#ff7043"><path d="m14.375 6.48.49.28v.209l-.14.489-5.937 1.397-.558-1.387zm0 0"/><path d="m12.155 2.373.683.143.182.224.173.535-.072.342-3.983 5.447L7.81 7.737l3.673-4.82z"/><path d="m8.719 1.522.419-.28.349.14.349.49-.957 5.748-.65-.441-.279-.769.49-4.33z"/><path d="m4.239 1.614.43-.55L4.95 1l.558.081.275.216 2.004 4.442.724 2.11-.848.471-3.231-5.864z"/><path d="m2.154 4.665-.14-.56.42-.488.488.07h.14l2.933 2.165.908.698 1.257.978-.698 1.187-.629-.489-.419-.419-4.05-2.863z"/><path d="M1.316 8.296 1 7.946v-.31l.316-.108 3.562.21 3.491.279-.113.695-6.66-.346z"/><path d="M3.411 11.931h-.698l-.278-.32v-.382l1.186-.838 4.82-3.068.487.833z"/><path d="m4.738 13.883-.28.07-.418-.21.07-.35 4.12-5.446.558.768-3.072 4.05z"/><path d="m8.23 14.581-.21.28-.419.14-.349-.28-.21-.42L8.09 8.646l.629.07z"/><path d="M11.791 13.045v.558l-.07.21-.279.14-.489-.066-3.356-4.996 1.331-1.014 1.117 2.025.105.733z"/><path d="m13.398 12.207.07.349-.21.279-.21-.07-1.187-.838-1.815-1.606-1.397-.978.419-1.326.698.419.42.768z"/><path d="m12.49 8.645 1.746.14.419.28.279.418v.302l-.768.327-3.911-.978-1.606-.07.419-1.466 1.117.838z"/></g></svg>`,
    Codex: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect x="2" y="2" width="28" height="28" rx="7" fill="#fff" stroke="#cbd0da" stroke-width=".7"/>
  <path transform="translate(5 5) scale(.916667)" fill="#242735" d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/>
</svg>`,
    ZCode: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <g transform="translate(2.7 2.7) scale(1.52)" fill="none">
  <path
    d="M2.91528 17.32C1.40918 17.32 0.183716 16.0946 0.183716 14.5885V2.91906C0.183716 1.41296 1.40918 0.1875 2.91528 0.1875H14.5847C16.0908 0.1875 17.3163 1.41296 17.3163 2.91906V14.5885C17.3163 16.0946 16.0908 17.32 14.5847 17.32H2.91528Z"
    fill="url(#paint0_linear_11758_79291)" style="" />
  <path
    d="M14.5847 0.367454C15.9918 0.367454 17.1325 1.50817 17.1325 2.91529V14.5847C17.1325 15.9918 15.9918 17.1325 14.5847 17.1325H2.91529C1.50817 17.1325 0.367454 15.9918 0.367454 14.5847V2.91529C0.367454 1.50817 1.50817 0.367454 2.91529 0.367454H14.5847ZM14.5847 0H2.91529C2.13652 0 1.40459 0.303149 0.853871 0.853871C0.303149 1.40459 0 2.13652 0 2.91529V14.5847C0 15.3635 0.303149 16.0954 0.853871 16.6461C1.40459 17.1969 2.13652 17.5 2.91529 17.5H14.5847C15.3635 17.5 16.0954 17.1969 16.6461 16.6461C17.1969 16.0954 17.5 15.3635 17.5 14.5847V2.91529C17.5 2.13652 17.1969 1.40459 16.6461 0.853871C16.0954 0.303149 15.3635 0 14.5847 0Z"
    fill="#B7BCBF" style="fill:#B7BCBF;fill:color(display-p3 0.7176 0.7373 0.7490);fill-opacity:1;" />
  <path
    d="M9.03854 3.86902L8.2306 5.01755C8.1036 5.19645 7.89598 5.306 7.67092 5.306H3.26767V3.86328C3.26767 3.86902 9.03854 3.86902 9.03854 3.86902Z"
    fill="white" style="fill:white;fill-opacity:1;" />
  <path d="M14.5209 3.86328L7.59573 13.6741H2.97913L9.90426 3.86328H14.5209Z" fill="white"
    style="fill:white;fill-opacity:1;" />
  <path d="M8.46146 13.6732L9.27514 12.5189C9.40214 12.34 9.60975 12.2305 9.83482 12.2305H14.2323V13.6732H8.46146Z"
    fill="white" style="fill:white;fill-opacity:1;" />
  <defs>
    <linearGradient id="paint0_linear_11758_79291" x1="8.74999" y1="17.32" x2="8.74999" y2="0.187504"
      gradientUnits="userSpaceOnUse">
      <stop style="stop-color:black;stop-opacity:1;" />
      <stop offset="1" stop-color="#151718"
        style="stop-color:#151718;stop-color:color(display-p3 0.0824 0.0902 0.0941);stop-opacity:1;" />
    </linearGradient>
  </defs>
</g>
</svg>`
  };
  function agentIcon(agent, badge) {
    const icon2 = document.createElement("span");
    icon2.className = "logo";
    icon2.setAttribute("role", "img");
    icon2.setAttribute("aria-label", agent);
    if (Object.hasOwn(icons, agent)) {
      icon2.innerHTML = icons[agent];
      return icon2;
    }
    const ns = "http://www.w3.org/2000/svg";
    const svg2 = document.createElementNS(ns, "svg");
    svg2.setAttribute("viewBox", "0 0 24 24");
    svg2.setAttribute("width", "32");
    svg2.setAttribute("height", "32");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", badge?.color ?? "#5067DE");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("d", badge?.path ?? "M7 1H17Q23 1 23 7V17Q23 23 17 23H7Q1 23 1 17V7Q1 1 7 1Z");
    svg2.append(path);
    if (!badge?.path) {
      const letter = document.createElementNS(ns, "text");
      letter.setAttribute("x", "12");
      letter.setAttribute("y", "17");
      letter.setAttribute("fill", "white");
      letter.setAttribute("text-anchor", "middle");
      letter.setAttribute("font-size", "14");
      letter.setAttribute("font-weight", "bold");
      letter.textContent = Array.from(agent)[0] ?? "";
      svg2.append(letter);
    }
    icon2.append(svg2);
    return icon2;
  }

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

  // src/app/pet-panel.ts
  var VERB = { bash: "\u786E\u8BA4 Bash", edit: "\u786E\u8BA4\u7F16\u8F91", plan: "\u6279\u51C6\u8BA1\u5212", question: "\u56DE\u7B54\u95EE\u9898", command: "\u786E\u8BA4\u547D\u4EE4", network: "\u5141\u8BB8\u8054\u7F51", permission: "\u6388\u4E88\u6743\u9650", mcp: "\u786E\u8BA4\u5DE5\u5177", other: "\u786E\u8BA4\u64CD\u4F5C" };
  var WAVE = ["M6 18C14 8 22 8 30 18S46 28 54 18", "M6 38C14 28 22 28 30 38S46 48 54 38"];
  var SWELL = ["M6 18C14 28 22 28 30 18S46 8 54 18", "M6 38C14 48 22 48 30 38S46 28 54 38"];
  var FLAT = ["M6 18C14 18 22 18 30 18S46 18 54 18", "M6 38C14 38 22 38 30 38S46 38 54 38"];
  var d = (path) => `d:path("${path}")`;
  var PIPS = ["#a3acd6", "#7b9cf2", "#45b4ee", "#ffa25a", "#ff7096"];
  var RAINBOW = "linear-gradient(100deg,#ff7096,#ffa25a,#45b4ee,#7b9cf2,#ff7096)";
  var levels = [1, 2, 3, 4, 5];
  var lit = levels.map((n) => `.panel[data-level="${n}"] .pips i:nth-child(-n+${n})`).join(",");
  var top = levels.map((n) => `.panel[data-phase=live][data-level="${n}"] .pips i:nth-child(${n})`).join(",");
  var u = (n) => `calc(var(--u) * ${n})`;
  var EASE = "cubic-bezier(.2,.7,.3,1)";
  var panelStyle = `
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
.tps .s1{${d(WAVE[0])}}.tps .s2{${d(WAVE[1])}}
.panel:not([data-phase=final]):not([data-phase=recall]) .s1{animation:swell1 var(--dur,1.4s) ease-in-out infinite}
.panel:not([data-phase=final]):not([data-phase=recall]) .s2{animation:swell2 var(--dur,1.4s) ease-in-out infinite;animation-delay:calc(var(--dur,1.4s) * -.15)}
@keyframes swell1{50%{${d(SWELL[0])}}}
@keyframes swell2{50%{${d(SWELL[1])}}}
.panel:is([data-phase=final],[data-phase=recall]) .tps .s1{${d(FLAT[0])}}.panel:is([data-phase=final],[data-phase=recall]) .tps .s2{${d(FLAT[1])}}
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

  // src/shared/pet-tps.ts
  var TPS_TIMING = {
    /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
    finalMs: 12e3,
    /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
    streamingMs: 2e3,
    /** A turn without any event for this long is assumed over, as in pet-state.ts. */
    staleMs: 10 * 6e4
  };

  // src/shared/pet.ts
  var PET_SCALE = { min: 0.6, max: 2.5, step: 0.1, fallback: 1.5 };

  // src/app/preferences-page.ts
  var api = window.preferences;
  var $ = (query) => document.querySelector(query);
  var content = $("#content");
  var tools = $("#tools");
  var dialog = $("dialog");
  function el(tag, text = "", cls = "") {
    const item = document.createElement(tag);
    item.className = cls;
    item.textContent = text;
    return item;
  }
  var paths = {
    general: "M4 6h5m4 0h7M4 12h11m4 0h1M4 18h1m4 0h11 M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M19 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    agents: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M17 14v6m-3-3h6",
    diagnosis: "M2 12h5l3-8 4 16 3-8h5",
    reminders: "M5 16c1-1 1-4 1-6a6 6 0 0 1 12 0c0 2 0 5 1 6l1 1H4z M10 20a2.5 2.5 0 0 0 4 0",
    folder: "M3 7V5a1 1 0 0 1 1-1h5l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7 M3 10h18",
    add: "M12 5v14M5 12h14",
    up: "m6 15 6-6 6 6",
    down: "m6 9 6 6 6-6",
    edit: "m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z",
    refresh: "M20 6v5h-5M20 10a8 8 0 1 0-1 7",
    check: "m5 12 4 4L19 6"
  };
  function svg(id) {
    const ns = "http://www.w3.org/2000/svg", icon2 = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    icon2.setAttribute("viewBox", "0 0 24 24");
    icon2.setAttribute("class", "glyph");
    icon2.setAttribute("aria-hidden", "true");
    p.setAttribute("d", paths[id]);
    icon2.append(p);
    return icon2;
  }
  var headings = {
    general: ["\u901A\u7528\u8BBE\u7F6E", "\u8C03\u6574\u5C0F\u72D0\u72F8\u7684\u5916\u89C2\u3001\u58F0\u97F3\u4E0E\u684C\u9762\u884C\u4E3A"],
    agents: ["Agent \u7BA1\u7406", "\u9009\u62E9\u8981\u5C55\u793A\u7684\u6765\u6E90\uFF0C\u5E76\u8C03\u6574\u6C14\u6CE1\u8F6E\u64AD\u548C\u8BE6\u60C5\u7B5B\u9009\u987A\u5E8F"],
    diagnosis: ["\u72B6\u6001\u8BCA\u65AD", "\u6BCF 2 \u79D2\u5237\u65B0 \xB7 \u70B9\u51FB\u6765\u6E90\u7B5B\u9009\u4F1A\u8BDD"],
    reminders: ["\u667A\u80FD\u63D0\u9192", "\u53EA\u5728\u9700\u8981\u4F60\u5173\u6CE8\u65F6\u63D0\u9192\uFF0C\u540C\u4E00\u4E8B\u4EF6\u53EA\u63D0\u9192\u4E00\u6B21"]
  };
  function button(label, action, icon2, cls = "") {
    const b = el("button", cls === "icon" ? "" : label, cls);
    b.type = "button";
    b.onclick = () => void action();
    if (icon2) b.prepend(svg(icon2));
    b.ariaLabel = label;
    b.dataset.key = label;
    if (cls === "icon") b.title = label;
    return b;
  }
  function group(title, parent = content) {
    if (title) parent.append(el("h2", title));
    const g = el("div", "", "group");
    parent.append(g);
    return g;
  }
  function row(parent, title, sub, ...right) {
    const line = el("div", "", "row"), label = el("div", title, "label");
    if (sub) label.append(el("small", sub));
    line.append(label, ...right);
    parent.append(line);
    return line;
  }
  function toggle(label, active, action, disabled = false) {
    const b = button(label, () => action(!active));
    b.textContent = "";
    b.className = "switch";
    b.setAttribute("role", "switch");
    b.setAttribute("aria-checked", String(active));
    b.disabled = disabled;
    return b;
  }
  function field(type, label, value) {
    const input = el("input");
    input.type = type;
    input.ariaLabel = label;
    input.dataset.key = label;
    input.value = value;
    return input;
  }
  function icon(name, item) {
    const logo = agentIcon(name, item ? { color: item.color ?? "#5067DE", path: item.path } : void 0);
    logo.setAttribute("aria-hidden", "true");
    return logo;
  }
  var state;
  var section = "general";
  var report;
  var filter = "";
  var writing = false;
  var timer;
  function flash(text) {
    const toast = $("#toast");
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => toast.hidden = true, 3e3);
  }
  async function change(req) {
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
      const message = error instanceof Error ? error.message : "\u65E0\u6CD5\u4FDD\u5B58\uFF0C\u8BF7\u91CD\u8BD5";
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
  function range(label, value, min, max, step, onValue, save) {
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
    const save = (patch) => change({ kind: "general", patch });
    tools.append(svg("check"), "\u81EA\u52A8\u4FDD\u5B58");
    const preview = el("div", "", "preview"), stage = el("div", "", "stage"), fox = el("img");
    fox.src = "pets/fox/fox.png";
    fox.alt = "\u684C\u5BA0\u5927\u5C0F\u9884\u89C8";
    stage.append(fox);
    const block = el("div", "", "scale"), display = el("div"), size = el("output");
    display.append(el("strong", "\u684C\u5BA0\u5927\u5C0F"), size);
    function updateScale(n) {
      size.value = Math.round(n * 100) + "%";
      fox.style.width = String(42 + 28 * n) + "px";
    }
    const slider = range(
      "\u684C\u5BA0\u5927\u5C0F",
      prefs.scale,
      PET_SCALE.min,
      PET_SCALE.max,
      PET_SCALE.step,
      updateScale,
      (scale) => save({ scale })
    );
    updateScale(prefs.scale);
    const axis = el("div", "", "note");
    axis.append(el("span", "\u5C0F \xB7 60%"), el("span", "\u5927 \xB7 250%"));
    block.append(display, slider, axis);
    preview.append(stage, block);
    content.append(preview);
    const screen = group("\u663E\u793A\u4E0E\u542F\u52A8");
    for (const [key, name, sub] of [
      ["enabled", "\u663E\u793A\u684C\u5BA0", "\u9690\u85CF\u65F6\u6682\u505C\u72B6\u6001\u91C7\u96C6\u4E0E\u667A\u80FD\u63D0\u9192"],
      ["bubble", "\u53F0\u8BCD\u4E0E\u72B6\u6001\u6C14\u6CE1", ""],
      ["tps", "\u663E\u793A\u751F\u6210\u901F\u5EA6", ""],
      ["capture", "\u5141\u8BB8\u622A\u56FE\u548C\u5F55\u5C4F", ""]
    ])
      row(
        screen,
        name,
        sub,
        toggle(name, prefs[key], (on) => save({ [key]: on }))
      );
    if (state.login !== null)
      row(
        screen,
        "\u767B\u5F55\u65F6\u81EA\u52A8\u542F\u52A8",
        "",
        toggle("\u767B\u5F55\u65F6\u81EA\u52A8\u542F\u52A8", state.login, (enabled) => change({ kind: "login", enabled }))
      );
    const sound = group("\u70B9\u51FB\u97F3\u6548");
    const select = el("select");
    select.ariaLabel = "\u97F3\u6548";
    select.dataset.key = "\u97F3\u6548";
    select.append(new Option("\u9E2D\u5B50", "duck"), new Option("\u8F7B\u54CD", "fx1"));
    select.value = prefs.sound;
    select.onchange = () => void save({ sound: select.value });
    const value = el("output", Math.round(prefs.volume * 100) + "%");
    const volume = range(
      "\u70B9\u51FB\u97F3\u91CF",
      Math.round(prefs.volume * 100),
      0,
      100,
      1,
      (n) => value.value = n + "%",
      (n) => save({ volume: n / 100 })
    );
    volume.className = "volume";
    row(sound, "\u58F0\u97F3", "\u97F3\u91CF\u8C03\u81F3 0 \u5373\u53EF\u9759\u97F3", select, volume, value);
  }
  var registered = (doc) => [
    .../* @__PURE__ */ new Set([...doc.order ?? [], ...agents, ...doc.custom.map((a) => a.name)])
  ];
  var targets = {
    Codex: "\u684C\u9762\u4F1A\u8BDD\u94FE\u63A5\u6216\u539F\u7EC8\u7AEF",
    ZCode: "\u63D2\u4EF6\u7126\u70B9\u6216\u4FA7\u680F\u6807\u9898",
    "Claude Code": "\u672C\u673A\u7EC8\u7AEF\u7A97\u683C",
    DSH: "DeepSeek Harness \u4FA7\u680F"
  };
  function saveAgents(value, revision = state.revision) {
    return change({ kind: "agents", value, revision });
  }
  function agentsPage() {
    const list = group("\u663E\u793A\u987A\u5E8F");
    const doc = state.agents, names = registered(doc);
    tools.append(button("\u6DFB\u52A0 Agent", () => editAgent(), "add", "primary"));
    names.forEach((name, index) => {
      const item = doc.custom.find((a) => a.name === name);
      const on = item ? item.enabled !== false : !doc.hidden?.includes(name);
      const patch = () => structuredClone(doc);
      function move(step) {
        const updated = patch();
        updated.order = [...names];
        updated.order.splice(index, 1);
        updated.order.splice(index + step, 0, name);
        void saveAgents(updated);
      }
      const controls = el("div", "", "actions");
      if (item) controls.append(button("\u7F16\u8F91 " + name, () => editAgent(item), "edit", "icon"));
      const up = button("\u4E0A\u79FB " + name, () => move(-1), "up", "icon"), down = button("\u4E0B\u79FB " + name, () => move(1), "down", "icon");
      up.disabled = index === 0;
      down.disabled = index === names.length - 1;
      controls.append(up, down);
      const enabled = toggle("\u663E\u793A " + name, on, (next) => {
        const updated = patch();
        if (item) updated.custom.find((a) => a.name === name).enabled = next;
        else {
          updated.hidden = (updated.hidden ?? []).filter((n) => n !== name);
          if (!next) updated.hidden.push(name);
        }
        return saveAgents(updated);
      });
      const desc = item ? "\u81EA\u5B9A\u4E49 \xB7 " + (item.openUrl ? "\u914D\u7F6E\u4E86\u4F1A\u8BDD\u94FE\u63A5" : "\u4EC5\u5C55\u793A\u72B6\u6001") : targets[name];
      const line = row(list, name, desc, controls, enabled);
      line.prepend(icon(name, item));
    });
    content.append(el("p", "\u9690\u85CF\u6765\u6E90\u540E\uFF0C\u5B83\u7684\u4F1A\u8BDD\u3001\u901F\u5EA6\u4E0E\u63D0\u9192\u4F1A\u4E00\u8D77\u9690\u85CF\u3002\u81EA\u5B9A\u4E49 Agent \u9700\u8981\u5411\u672C\u5730\u76EE\u5F55\u4E0A\u62A5\u72B6\u6001\u3002", "note"));
  }
  function editAgent(original) {
    const doc = structuredClone(state.agents), revision = state.revision;
    const form = el("form"), head = el("div", "", "formhead"), title = el("h2", original ? "\u7F16\u8F91 Agent" : "\u6DFB\u52A0 Agent");
    title.id = "editor-title";
    head.append(icon(original?.name ?? "A", original), title);
    const error = el("div", "", "error");
    error.id = "formerror";
    error.setAttribute("role", "alert");
    const name = field("text", "\u540D\u79F0", original?.name ?? "");
    name.placeholder = "\u4F8B\u5982 Nova";
    name.maxLength = 32;
    name.required = true;
    const color = field("color", "\u56FE\u6807\u989C\u8272", original?.color ?? "#5067DE");
    const path = el("textarea");
    path.rows = 2;
    path.maxLength = 16e3;
    path.placeholder = "M12 1L23 12L12 23L1 12Z";
    path.value = original?.path ?? "";
    const url = field("text", "\u8DF3\u8F6C\u94FE\u63A5", original?.openUrl ?? "");
    url.placeholder = "nova://sessions/{id}";
    url.maxLength = 2048;
    function label(s, node) {
      const l = el("label", s);
      l.append(node);
      return l;
    }
    function preview() {
      const badge = { color: color.value, path: path.value.trim() || void 0 };
      const key = validName(name.value.trim()) ? name.value.trim() : "A";
      head.firstElementChild.replaceWith(
        icon(key, { name: key, color: badge.color, path: validBadge(badge) ? badge.path : void 0 })
      );
      $("#location").textContent = "\u4E0A\u62A5\u76EE\u5F55  ~/.zcode-pet/agents/" + key + "/";
    }
    const location2 = el("p", "", "note");
    location2.id = "location";
    const actions = el("div", "", "actions"), cancel = button("\u53D6\u6D88", () => dialog.close());
    const save = el("button", "\u4FDD\u5B58", "primary");
    save.type = "submit";
    if (original) {
      const remove = button(
        "\u79FB\u9664",
        async () => {
          if (remove.textContent === "\u79FB\u9664") {
            remove.textContent = "\u786E\u8BA4\u79FB\u9664";
            error.textContent = "\u53EA\u79FB\u9664\u914D\u7F6E\uFF0C\u672C\u5730\u8BB0\u5F55\u4F1A\u4FDD\u7559\u3002";
            return;
          }
          const next = structuredClone(doc);
          next.custom = next.custom.filter((i) => i.name !== original.name);
          next.order = registered(doc).filter((n) => n !== original.name);
          if (await saveAgents(next, revision)) dialog.close();
        },
        void 0,
        "danger"
      );
      actions.append(remove);
    }
    actions.append(cancel, save);
    form.append(
      head,
      label("\u540D\u79F0", name),
      label("\u56FE\u6807\u989C\u8272", color),
      label("SVG \u8DEF\u5F84 \xB7 24 \xD7 24\uFF0C\u53EF\u7559\u7A7A\u4F7F\u7528\u9996\u5B57\u6BCD", path),
      label("\u8DF3\u8F6C\u94FE\u63A5 \xB7 \u53EF\u9009\uFF0C\u7528 {id} \u8868\u793A\u4F1A\u8BDD\u7F16\u53F7", url),
      location2,
      error,
      actions
    );
    form.oninput = () => {
      error.textContent = "";
      preview();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const key = name.value.trim();
      const fail = (node, message) => {
        error.textContent = message;
        node.focus();
      };
      if (!validName(key) || registered(doc).some((n) => n !== original?.name && n.toLowerCase() === key.toLowerCase()) || key.toLowerCase() === "claude")
        return fail(name, "\u8BF7\u4F7F\u7528\u4E0D\u91CD\u590D\u7684\u540D\u79F0\uFF0C\u4EE5\u6587\u5B57\u5F00\u5934\uFF0C\u6700\u957F 32 \u4E2A\u5B57\u7B26");
      const next = structuredClone(doc);
      const entry = {
        ...original,
        name: key,
        enabled: original?.enabled ?? true,
        color: color.value,
        path: path.value.trim() || void 0,
        openUrl: url.value.trim() || void 0
      };
      if (!validBadge(entry)) return fail(path, "\u8BF7\u586B\u5199 SVG \u8DEF\u5F84\u6570\u636E\uFF0C\u6216\u7559\u7A7A\u4F7F\u7528\u9996\u5B57\u6BCD");
      if (entry.openUrl && entry.openUrl.split("{id}").length !== 2) return fail(url, "\u94FE\u63A5\u4E2D\u9700\u8981\u4E00\u4E2A {id}");
      if (original) {
        next.custom[next.custom.findIndex((a) => a.name === original.name)] = entry;
        next.order = registered(doc).map((n) => n === original.name ? key : n);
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
  function duration(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1e3)), mins = Math.floor(seconds / 60);
    return mins >= 60 ? Math.floor(mins / 60) + " \u5C0F\u65F6 " + mins % 60 + " \u5206" : mins ? mins + " \u5206 " + seconds % 60 + " \u79D2" : seconds + " \u79D2";
  }
  var clock = (at) => new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
  var statusText = { active: "\u6D3B\u8DC3", waiting: "\u7B49\u4F60", done: "\u6700\u8FD1\u5B8C\u6210", failed: "\u6700\u8FD1\u5931\u8D25" };
  var labels = {
    desktop: "\u684C\u9762\u7248",
    cli: "CLI",
    vscode: "\u7F16\u8F91\u5668",
    exec: "Exec",
    appServer: "App Server"
  };
  function reason(row2, now) {
    if (row2.status === "failed") return "\u6536\u5230\u5931\u8D25\u4E8B\u4EF6\uFF0C\u4E0D\u8BA1\u5165\u4F1A\u8BDD\u603B\u6570";
    if (row2.status === "done") return "\u6B63\u5E38\u7ED3\u675F\uFF0C\u4FDD\u7559 10 \u5206\u949F";
    if (row2.status === "waiting") {
      const kinds = [...new Set(row2.actions.map((k) => VERB[k]))];
      return kinds.join("\u3001") + (row2.actions.length > 1 ? "\uFF08" + row2.actions.length + " \u9879\uFF09" : "") + " \xB7 \u5DF2\u7B49 " + duration(now - row2.since);
    }
    const via = {
      Codex: "\u56DE\u5408\u8FDB\u884C\u4E2D",
      ZCode: "\u56DE\u5408\u672A\u7ED3\u675F",
      "Claude Code": "\u8FDB\u7A0B\u5B58\u6D3B\u4E14\u72B6\u6001\u4E3A busy",
      DSH: "\u6B63\u5728\u6267\u884C\u56DE\u5408"
    };
    return (via[row2.agent] ?? "\u6536\u5230\u6D3B\u8DC3\u5FEB\u7167") + " \xB7 " + duration(now - row2.since);
  }
  function diagnosis() {
    if (!report) return;
    const { rows, sources, checkedAt, warnings } = report;
    const now = Date.now();
    if (!sources.some((s) => s.name === filter)) filter = "";
    const entries = rows.filter((r) => !filter || r.agent === filter);
    const order = ["waiting", "active", "done", "failed"];
    if (checkedAt) tools.append(el("span", clock(checkedAt) + " \u66F4\u65B0"));
    tools.append(button("\u5237\u65B0", () => refreshReport(true), "refresh", "outline"));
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
    sourcesHead.append(el("h2", "\u6765\u6E90\u68C0\u67E5"));
    if (filter)
      sourcesHead.append(
        button("\u5168\u90E8\u6765\u6E90", () => {
          filter = "";
          render();
        })
      );
    else sourcesHead.append(el("small", "\u76EE\u5F55\u53EF\u8BFB\u6027 \xB7 \u6700\u8FD1\u6536\u5230\u7684\u72B6\u6001"));
    const grid = el("div", "", "sources");
    for (const s of sources) {
      const active = rows.filter((r) => r.agent === s.name && r.status !== "failed").length;
      const source = button(
        s.name,
        () => {
          filter = filter === s.name ? "" : s.name;
          render();
        },
        void 0,
        "source"
      );
      source.replaceChildren(
        icon(
          s.name,
          state.agents.custom.find((i) => i.name === s.name)
        )
      );
      source.setAttribute("aria-pressed", String(s.name === filter));
      const info = el("div", "", "label"), title = el("strong", s.name);
      const badge = !s.enabled ? "\u5DF2\u9690\u85CF" : !state.general.enabled ? "\u5DF2\u6682\u505C" : !s.readable ? "\u672A\u5C31\u7EEA" : active ? active + " \u4F1A\u8BDD" : "\u53EF\u8BFB";
      const signal = !s.enabled ? "\u4E0D\u53C2\u4E0E\u7EDF\u8BA1" : !state.general.enabled ? "\u91C7\u96C6\u5DF2\u6682\u505C" : !s.readable ? "\u672A\u627E\u5230\u53EF\u8BFB\u76EE\u5F55" : s.last ? "\u6700\u8FD1\u4E8B\u4EF6 " + clock(s.last) : "\u672C\u6B21\u6682\u65E0\u4E8B\u4EF6";
      const small = el("small", s.via + "\n" + signal);
      info.append(title, small);
      source.append(
        info,
        el(
          "span",
          badge,
          "status " + (!s.enabled || !state.general.enabled ? "" : !s.readable ? "waiting" : active ? "active" : "done")
        )
      );
      source.ariaLabel = s.name + " " + badge + " " + signal;
      grid.append(source);
    }
    content.append(sourcesHead, grid);
    content.append(el("h2", filter ? filter + " \xB7 \u4F1A\u8BDD\u5224\u5B9A" : "\u4F1A\u8BDD\u5224\u5B9A"));
    if (entries.length) {
      const list = group("");
      entries.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.at - a.at);
      for (const r of entries) {
        const end = el("div", clock(r.at) + " \u66F4\u65B0", "expiry");
        end.append(el("small", duration(r.expires - now) + " \u540E\u8FC7\u671F"));
        const kind = r.source && labels[r.source];
        const line = row(list, r.agent + (kind ? " \xB7 " + kind : ""), reason(r, now), end);
        line.querySelector(".label").firstChild.after(el("code", "  #" + r.short));
        line.prepend(el("span", statusText[r.status], "status " + r.status));
        line.title = "\u6700\u540E\u4E8B\u4EF6 " + new Date(r.at).toLocaleString() + "\uFF0C\u9884\u8BA1\u8FC7\u671F " + new Date(r.expires).toLocaleString();
      }
      content.append(
        el("p", "\u7B49\u5F85\u4F18\u5148\uFF0C\u6BCF\u4E2A\u4E3B\u4F1A\u8BDD\u53EA\u8BA1\u4E00\u6B21\u3002\u9884\u8BA1\u8FC7\u671F\u65F6\u95F4\u4F1A\u968F\u65B0\u4E8B\u4EF6\u66F4\u65B0\uFF0C\u7ED3\u675F\u6216\u5F52\u6863\u540E\u53EF\u80FD\u63D0\u524D\u79FB\u9664\u3002", "note")
      );
    } else content.append(el("p", "\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u4F1A\u8BDD", "empty"));
  }
  function showHistory() {
    const history = $("#history");
    if (!history || !report) return;
    history.replaceChildren();
    const recent = report.notices;
    if (!recent.length) {
      history.append(el("p", "\u672C\u6B21\u542F\u52A8\u540E\u8FD8\u6CA1\u6709\u667A\u80FD\u63D0\u9192", "empty"));
      return;
    }
    const list = group("", history);
    for (const item of recent)
      row(
        list,
        item.agent + "  #" + item.short,
        item.minutes ? "\u7EA6 " + item.minutes + " \u5206\u949F" : "",
        el("span", ruleNames[item.kind], "status " + (item.kind === "completed" ? "done" : item.kind)),
        el("small", clock(item.at))
      );
  }
  function reminders() {
    const r = state.rules;
    const save = (patch) => change({ kind: "rules", patch });
    const quiet = isQuiet(r, Date.now());
    const test = button("\u6D4B\u8BD5\u63D0\u9192", () => change({ kind: "test" }), "reminders", "outline");
    test.disabled = !r.system && (!r.bubble || !state.general.enabled);
    tools.append(test);
    const hints = el("div");
    hints.id = "rule-hint";
    hints.dataset.quiet = String(quiet);
    content.append(hints);
    if (!r.system && !r.bubble || !state.general.enabled || quiet)
      hints.append(
        el(
          "div",
          !state.general.enabled ? "\u684C\u5BA0\u5DF2\u9690\u85CF\uFF0C\u667A\u80FD\u63D0\u9192\u5DF2\u6682\u505C" : !r.system && !r.bubble ? "\u63D0\u9192\u65B9\u5F0F\u5747\u5DF2\u5173\u95ED" : "\u5F53\u524D\u5904\u4E8E\u514D\u6253\u6270\u65F6\u6BB5\uFF0C\u4EC5\u5141\u8BB8\u6D4B\u8BD5\u63D0\u9192",
          "warning"
        )
      );
    const channels = group("\u63D0\u9192\u65B9\u5F0F");
    row(
      channels,
      "\u684C\u5BA0\u6C14\u6CE1",
      "\u663E\u793A 6 \u79D2\uFF0C\u70B9\u51FB\u6C14\u6CE1\u67E5\u770B\u4F1A\u8BDD",
      toggle("\u684C\u5BA0\u6C14\u6CE1", r.bubble, (on) => save({ bubble: on }))
    );
    row(
      channels,
      "macOS \u901A\u77E5",
      state.systemSupported ? "\u9759\u9ED8\u53D1\u9001\uFF0C\u4EC5\u5305\u542B\u6765\u6E90\u548C\u4E8B\u4EF6\u6458\u8981" : "\u5F53\u524D\u7CFB\u7EDF\u4E0D\u652F\u6301\u901A\u77E5",
      toggle("macOS \u901A\u77E5", r.system, (on) => save({ system: on }), !state.systemSupported)
    );
    const events = group("\u89E6\u53D1\u6761\u4EF6");
    function minutes(key, label, enabled) {
      const fieldset = el("div", "", "pair"), num = field("number", label, String(r[key]));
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
      fieldset.append(num, el("small", "\u5206\u949F"));
      return fieldset;
    }
    row(
      events,
      "\u7B49\u5F85\u8D85\u65F6",
      "\u7B49\u5F85\u786E\u8BA4\u6216\u56DE\u7B54\u8D85\u8FC7\u8BBE\u5B9A\u65F6\u957F",
      minutes("waitMinutes", "\u7B49\u5F85\u5206\u949F", r.waiting),
      toggle("\u7B49\u5F85\u8D85\u65F6", r.waiting, (on) => save({ waiting: on }))
    );
    row(
      events,
      "\u4EFB\u52A1\u5931\u8D25",
      "\u4EC5\u54CD\u5E94\u660E\u786E\u7684\u5931\u8D25\u4E8B\u4EF6",
      toggle("\u4EFB\u52A1\u5931\u8D25", r.failed, (on) => save({ failed: on }))
    );
    row(
      events,
      "\u957F\u4EFB\u52A1\u5B8C\u6210",
      "\u8FD0\u884C\u8FBE\u5230\u8BBE\u5B9A\u65F6\u957F\u5E76\u6B63\u5E38\u7ED3\u675F",
      minutes("longMinutes", "\u957F\u4EFB\u52A1\u5206\u949F", r.completed),
      toggle("\u957F\u4EFB\u52A1\u5B8C\u6210", r.completed, (on) => save({ completed: on }))
    );
    const mute = group("\u514D\u6253\u6270");
    const pair = el("div", "", "pair");
    for (const key of ["from", "to"]) {
      const input = field("time", key === "from" ? "\u5F00\u59CB\u65F6\u95F4" : "\u7ED3\u675F\u65F6\u95F4", r[key]);
      input.disabled = !r.quiet;
      input.onchange = () => void save({ [key]: input.value });
      if (key === "to") pair.append("\u2013");
      pair.append(input);
    }
    row(
      mute,
      "\u5B9A\u65F6\u9759\u9ED8",
      "\u6309\u672C\u5730\u65F6\u95F4\uFF0C\u4E0D\u8865\u53D1",
      pair,
      toggle("\u5B9A\u65F6\u9759\u9ED8", r.quiet, (on) => save({ quiet: on }))
    );
    const history = el("div");
    history.id = "history";
    content.append(el("h2", "\u6700\u8FD1\u63D0\u9192"), history);
    showHistory();
  }
  function render(reset = false) {
    const scroll = reset ? 0 : content.scrollTop;
    const focus = reset ? void 0 : document.activeElement?.dataset.key;
    for (const item of document.querySelectorAll("nav button")) {
      if (item.dataset.section === section) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    $("h1").textContent = headings[section][0];
    $("#subtitle").textContent = headings[section][1];
    $("#running").textContent = state.general.enabled ? "\u684C\u5BA0\u8FD0\u884C\u4E2D" : "\u684C\u5BA0\u5DF2\u9690\u85CF";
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
      Array.from(document.querySelectorAll("[data-key]")).find((e) => e.dataset.key === focus)?.focus({ preventScroll: true });
  }
  async function refreshReport(manual = false) {
    report = await api.report();
    if (section === "diagnosis") render();
    if (section === "reminders") showHistory();
    if (manual) flash("\u5DF2\u66F4\u65B0\u8BCA\u65AD\u6570\u636E");
  }
  async function sync() {
    if (writing || dialog.open) return;
    const next = await api.state();
    if (!writing && !dialog.open && JSON.stringify(next) !== JSON.stringify(state)) {
      state = next;
      render();
    }
  }
  async function open(s) {
    if (!sections.includes(s) || dialog.open) return;
    $("#toast").hidden = true;
    state = await api.state();
    if (s === "diagnosis" || s === "reminders") report = await api.report();
    section = s;
    filter = "";
    render(true);
  }
  for (const name of sections) {
    const b = button(headings[name][0], () => open(name), name);
    b.dataset.section = name;
    $("nav").append(b);
  }
  $("#folder").prepend(svg("folder"));
  $("#folder").onclick = () => void change({ kind: "folder" });
  dialog.onclose = () => void sync();
  api.onOpen((s) => void open(s));
  api.onUpdate(() => void sync());
  var initial = location.hash.slice(1);
  void open(sections.includes(initial) ? initial : "general");
  window.setInterval(() => {
    if (document.hidden || !state || dialog.open) return;
    if (section === "reminders" && $("#rule-hint")?.dataset.quiet !== String(isQuiet(state.rules, Date.now()))) render();
    if (section === "diagnosis" || section === "reminders") void refreshReport();
  }, 2e3);
})();
/*! DSH FishLogo from DeepSeek Harness 0.2.2-rc.5
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
