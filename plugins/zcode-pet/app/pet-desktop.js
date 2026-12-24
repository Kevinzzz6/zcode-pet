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
  function agentPages(counts) {
    const visible = Object.keys(counts ?? {}).filter((agent) => counts?.[agent]);
    const pages = [];
    for (let i = 0; i < visible.length; i += 2) pages.push(visible.slice(i, i + 2));
    return pages;
  }
  function agentCounts(rows, order = []) {
    const counts = Object.fromEntries([...order, ...agents].map((agent) => [agent, 0]));
    for (const row of rows) counts[row.agent] = (counts[row.agent] ?? 0) + 1;
    return counts;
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
    const icon = document.createElement("span");
    icon.className = "logo";
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", agent);
    if (Object.hasOwn(icons, agent)) {
      icon.innerHTML = icons[agent];
      return icon;
    }
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "32");
    svg.setAttribute("height", "32");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", badge?.color ?? "#5067DE");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("d", badge?.path ?? "M7 1H17Q23 1 23 7V17Q23 23 17 23H7Q1 23 1 17V7Q1 1 7 1Z");
    svg.append(path);
    if (!badge?.path) {
      const letter = document.createElementNS(ns, "text");
      letter.setAttribute("x", "12");
      letter.setAttribute("y", "17");
      letter.setAttribute("fill", "white");
      letter.setAttribute("text-anchor", "middle");
      letter.setAttribute("font-size", "14");
      letter.setAttribute("font-weight", "bold");
      letter.textContent = Array.from(agent)[0] ?? "";
      svg.append(letter);
    }
    icon.append(svg);
    return icon;
  }

  // src/shared/pet-state.ts
  var PET_MOODS = ["idle", "thinking", "working", "waiting", "done", "error"];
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
  var WAITING_KINDS = ["bash", "edit", "plan", "question", "command", "network", "permission", "mcp", "other"];
  var SETTLED_MS = 5 * 6e4;

  // src/app/pet-quotes.ts
  var PICK = ["\u597D\u6A21\u578B... \u2193", "\u597D\u5973\u5B69...\u2193"];
  var QUOTES = ["\u4F60\u4E5F\u8981\u4E00\u4EFD\u514D\u8D39\u9E21\u86CB\u5417", "\u6211\u53BB\u7761\u89C9\u5566\uFF0C\u6D4B\u5B8C\u53EB\u6211", "\u538B\u529B\u4E00\u53EA\u9ED1\u8272\u5C0F\u72D0\u5A18\uFF1F\uFF01", "Zzzzzzz...", "token\u8981\u9003\u8D70\u4E86\uFF01"];
  var TAIL = ["\u606D\u559C\u4F60\u5B9E\u73B0token\u81EA\u7531\uFF01token\u5168\u8DD1\u4E86\uFF01", "\u771F\u5F53\u6211\u662F\u4FBF\u5B9C\u8D27\u554A..."];
  var OHH = "\u54E6\u9CB8\u9CB8... ";
  var pickOne = (lines, random) => lines[Math.floor(random() * lines.length)] ?? lines[0];
  var GROUPS = [
    { weight: 7, line: (random) => ({ text: pickOne(PICK, random), size: "B" }) },
    { weight: 10, line: (random) => ({ text: pickOne(QUOTES, random), size: "A" }) },
    { weight: 5, line: (random) => ({ text: pickOne(TAIL, random), size: "A" }) },
    { weight: 1, line: () => ({ text: OHH, size: "B" }) }
  ];
  function randomLine(random = Math.random) {
    const total = GROUPS.reduce((sum, group) => sum + group.weight, 0);
    let roll = random() * total;
    for (const group of GROUPS) {
      roll -= group.weight;
      if (roll < 0) return group.line(random);
    }
    return GROUPS[0].line(random);
  }
  var MOOD_LINES = {
    waiting: ["\u4E3B\u4EBA\uFF0C\u8BE5\u4F60\u4E86\uFF01", "\u6709\u4E2A\u95EE\u9898\u8981\u95EE\u4F60\u54E6~", "\u7B49\u4F60\u70B9\u5934\u5462..."],
    done: ["\u641E\u5B9A\u5566\uFF01\u5FEB\u6765\u9A8C\u6536~", "\u505A\u5B8C\u4E86\uFF01\u5938\u6211\uFF01", "\u597D\u4E86\u597D\u4E86\uFF0C\u6D4B\u5B8C\u53EB\u6211"],
    error: ["\u545C...\u51FA\u9519\u4E86...", "\u574F\u4E86...\u597D\u50CF\u641E\u7838\u4E86", "\u4E0D\u3001\u4E0D\u662F\u6211\u5E72\u7684\uFF01"]
  };
  function moodLine(mood, random = Math.random) {
    const lines = MOOD_LINES[mood];
    return lines ? { text: pickOne(lines, random), size: "A" } : null;
  }
  var RUNNING_LINES = ["\u4EA7\u51FA\u4E2D", "\u5DE5\u4F5C\u4E2D", "\u5728\u5FD9", "\u6572\u4EE3\u7801\u4E2D", "\u642C\u7816\u4E2D", "\u706B\u529B\u5168\u5F00", "\u57CB\u5934\u82E6\u5E72", "\u4E13\u5FC3\u5E72\u6D3B"];
  function runningWord(running, previous, random = Math.random) {
    if (!running) return null;
    return previous ?? { text: pickOne(RUNNING_LINES, random), size: "A" };
  }
  var TIERS = [40, 80, 150, 300, 1e3];
  function speedTier(value) {
    const tier = TIERS.findIndex((below) => value < below);
    return tier < 0 ? TIERS.length : tier;
  }

  // src/app/pet-panel.ts
  var VERB = { bash: "\u786E\u8BA4 Bash", edit: "\u786E\u8BA4\u7F16\u8F91", plan: "\u6279\u51C6\u8BA1\u5212", question: "\u56DE\u7B54\u95EE\u9898", command: "\u786E\u8BA4\u547D\u4EE4", network: "\u5141\u8BB8\u8054\u7F51", permission: "\u6388\u4E88\u6743\u9650", mcp: "\u786E\u8BA4\u5DE5\u5177", other: "\u786E\u8BA4\u64CD\u4F5C" };
  var ELLIPSE = { x: 454, y: 247, rx: 373, ry: 232, edge: 9 };
  var SAFE = 19;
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
  var markup = `<div class="head" data-open="false"><div><div class="act"><mark></mark></div></div></div>
<div class="agents" hidden></div><div class="sess"><span class="run item"><i></i>\u6D3B\u8DC3<b></b></span><span class="cell done" data-open="false"><span class="item done"><i class="on"></i>\u5B8C\u6210<b></b></span></span><span class="cell wait" data-open="false"><span class="item wait"><i class="on"></i>\u7B49\u4F60<b></b></span></span></div>
<div class="tps"><div class="row"><span class="total">\u4F1A\u8BDD<b></b></span><span class="tag" hidden>\u4E0A\u8F6E</span><svg class="sign" viewBox="0 0 60 56"><path class="s1"/><path class="s2"/></svg><span class="num"></span><span class="dots"><i></i><i></i><i></i></span><span class="unit">tok/s</span></div>
<div class="pips"><i></i><i></i><i></i><i></i><i></i></div></div>`;
  function formatTps(value, phase) {
    return value < (phase === "final" ? 100 : 10) ? value.toFixed(1) : String(Math.round(value));
  }
  var ripple = (value) => Math.max(0.35, Math.min(1.8, 1.8 - 0.35 * Math.log2(Math.max(value, 20) / 20)));
  var COUNT_MS = 650;
  var waitingTotal = (counts) => WAITING_KINDS.reduce((sum, kind) => sum + (counts?.waiting[kind] ?? 0), 0);
  function createPanel(box) {
    const element = document.createElement("div");
    element.className = "panel";
    element.hidden = true;
    element.setAttribute("aria-label", "\u4F1A\u8BDD\u7EDF\u8BA1");
    element.innerHTML = markup;
    const q = (selector) => element.querySelector(selector);
    const head = q(".head"), act = q(".act mark");
    const sess = q(".sess"), run = q(".run");
    const doneCell = q(".cell.done"), done = q(".item.done b");
    const waitCell = q(".cell.wait"), wait = q(".item.wait b");
    const total = q(".total"), totalFigure = q(".total b"), tag = q(".tag"), num = q(".num");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const sources = q(".agents");
    let rotating = false;
    let page = 0;
    let pages = [];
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
    let shown = null;
    let current = 0;
    let frame = 0;
    function count(from, to, phase) {
      cancelAnimationFrame(frame);
      if (still.matches || from === to) {
        current = to;
        num.textContent = formatTps(to, phase);
        return;
      }
      const start = performance.now();
      const step = (time) => {
        const progress = Math.min(1, (time - start) / COUNT_MS);
        current = progress < 1 ? from + (to - from) * (1 - (1 - progress) ** 3) : to;
        num.textContent = formatTps(current, phase);
        if (progress < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }
    function room(row) {
      const { left, top: top2, width, mirrored } = box();
      const k = width / 1026;
      const cx = left + (mirrored ? 1026 - ELLIPSE.x : ELLIPSE.x) * k, cy = top2 + ELLIPSE.y * k;
      const rx = ELLIPSE.rx * k, ry = ELLIPSE.ry * k, edge = ELLIPSE.edge * k;
      const rect = row.getBoundingClientRect();
      const at = (x, y) => rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)) - edge - Math.abs(x - cx);
      return Math.min(at(rect.left, rect.top), at(rect.right, rect.top), at(rect.left, rect.bottom), at(rect.right, rect.bottom));
    }
    function roomAtTarget(selector) {
      const say = element.parentElement;
      if (!say?.parentElement) return Infinity;
      const copy = say.cloneNode(true);
      copy.classList.add("probe");
      say.parentElement.append(copy);
      copy.querySelector(".agents").hidden = true;
      copy.querySelector(".sess").hidden = false;
      const row = copy.querySelector(selector);
      const value = row && row.getBoundingClientRect().width > 0 ? room(row) : Infinity;
      copy.remove();
      return value;
    }
    function show(state) {
      const { counts } = state;
      const waiting = waitingTotal(counts);
      const up = state.asking && waiting > 0;
      const reading = state.reading;
      const visible = agentPages(state.agents);
      const key = JSON.stringify([state.agents, state.badges]);
      const changed = previous !== key;
      if (changed) {
        previous = key;
        pages = visible.map((group) => group.map((agent) => {
          const item = document.createElement("span");
          item.textContent = String(state.agents[agent]);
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
      head.dataset.open = String(up);
      if (up) {
        const waitingKinds = WAITING_KINDS.filter((kind) => (counts?.waiting[kind] ?? 0) > 0);
        act.textContent = waiting === 1 ? VERB[waitingKinds[0] ?? "other"] : `\u7B49\u4F60\u5904\u7406 ${waiting} \u9879`;
      }
      sess.hidden = !counts || page > 0 || state.quote;
      q(".tps").hidden = state.quote;
      if (counts) {
        run.classList.toggle("off", counts.active === 0);
        run.querySelector("i").className = counts.active ? "on" : "off";
        run.querySelector("b").textContent = String(counts.active);
        doneCell.dataset.open = String(counts.done > 0);
        done.textContent = String(counts.done);
        waitCell.dataset.open = String(counts.waitingSessions > 0);
        wait.textContent = String(counts.waitingSessions);
      }
      element.classList.toggle("nospeed", !state.speed || !reading && !state.busy && !up);
      total.hidden = !counts;
      totalFigure.textContent = counts ? String(counts.active + counts.done + counts.waitingSessions) : "";
      tag.hidden = !state.recall;
      const value = reading && typeof reading.value === "number" ? reading.value : null;
      const phase = reading ? reading.phase : "none";
      element.dataset.phase = state.recall ? "recall" : phase;
      element.classList.toggle("empty", value === null);
      const tier = value === null || phase === "warmup" ? null : speedTier(value);
      if (tier === null) delete element.dataset.tier;
      else element.dataset.tier = String(tier);
      element.dataset.level = String(tier === null ? 0 : Math.min(5, tier + 1));
      if (value === null || !reading) num.textContent = "\u2014";
      else {
        const phase2 = reading.phase;
        element.style.setProperty("--dur", `${ripple(value).toFixed(2)}s`);
        const fresh = shown?.turn !== reading.turn;
        if (state.recall) count(value, value, phase2);
        else if (fresh || shown?.value !== value || shown?.phase !== phase2) count(fresh || shown?.value === null ? 0 : current, value, phase2);
      }
      shown = reading;
      sess.classList.remove("tight");
      if (box().width <= 0) return;
      const limit = SAFE / 1026 * box().width;
      if (counts && roomAtTarget(".sess") < limit) sess.classList.add("tight");
    }
    return { element, show, dispose: () => {
      clearInterval(rotation);
      cancelAnimationFrame(frame);
    } };
  }

  // src/app/session-page.ts
  var css = `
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
  function node(tag, text = "", cls = "") {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  }
  var groups = { waiting: "\u7B49\u4F60", active: "\u6D3B\u8DC3", done: "\u6700\u8FD1\u5B8C\u6210" };
  function source(row) {
    if (row.agent === "DSH") return "DeepSeek Harness";
    if (row.agent !== "Codex") return row.agent;
    const channel = { desktop: "\u684C\u9762\u7248", cli: "CLI", vscode: "\u7F16\u8F91\u5668", exec: "Exec", appServer: "App Server" }[row.source ?? ""];
    return channel ? "Codex \xB7 " + channel : row.agent;
  }
  function mountSessions(api2) {
    document.documentElement.lang = "zh-CN";
    const main = node("main"), header = node("header", "\u4F1A\u8BDD\u8BE6\u60C5"), total = node("small");
    const close = node("button", "\xD7"), tabs = node("nav"), list = node("section");
    close.ariaLabel = "\u5173\u95ED\u4F1A\u8BDD\u8BE6\u60C5";
    close.onclick = () => api2.details();
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") api2.details();
    });
    header.append(total, close);
    const hint = "\u70B9\u51FB\u4F1A\u8BDD\u8DF3\u8F6C \xB7 \u53F3\u4FA7\u7BAD\u5934\u5C55\u5F00 \xB7 \u5B8C\u6210\u4FDD\u7559 10 \u5206\u949F";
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
    function visible(key) {
      return rows.some((r) => (filter === "\u5168\u90E8" || filter === r.agent) && key === r.agent + ":" + r.id);
    }
    async function jump(row, button) {
      if (pending) return;
      warning = "";
      const key = row.agent + ":" + row.id;
      pending = key;
      button.setAttribute("aria-busy", "true");
      footer.className = "";
      footer.textContent = "\u6B63\u5728\u5B9A\u4F4D\u4F1A\u8BDD\u2026";
      try {
        const result = await api2.jump(row.agent, row.id);
        if (result.ok) {
          footer.textContent = hint;
          return;
        }
        footer.textContent = result.message || "\u65E0\u6CD5\u5B9A\u4F4D\u8BE5\u4F1A\u8BDD";
      } catch {
        footer.textContent = "\u65E0\u6CD5\u5B9A\u4F4D\u8BE5\u4F1A\u8BDD";
      } finally {
        pending = "";
        main.querySelectorAll("[aria-busy]").forEach((el) => el.removeAttribute("aria-busy"));
      }
      if (!visible(key)) return clearWarning();
      warning = key;
      footer.className = "warn";
    }
    document.body.append(node("style", css), main);
    let filter = "\u5168\u90E8", expanded = "", rows = [];
    function render() {
      const scroll = list.scrollTop, offset = tabs.scrollLeft;
      const focus = document.activeElement?.dataset.key;
      const counts = agentCounts(rows, rows.map((r) => r.agent));
      total.textContent = String(rows.length);
      if (filter !== "\u5168\u90E8" && !counts[filter]) filter = "\u5168\u90E8";
      if (warning && !visible(warning)) clearWarning();
      if (expanded && !visible(expanded)) expanded = "";
      tabs.replaceChildren();
      for (const a of ["\u5168\u90E8", ...Object.keys(counts)]) {
        if (a !== "\u5168\u90E8" && !counts[a]) continue;
        const tab = node("button", a === "\u5168\u90E8" ? a : (a === "Claude Code" ? "Claude" : a) + " " + counts[a]);
        tab.dataset.key = a;
        tab.setAttribute("aria-pressed", String(filter === a));
        tab.onclick = () => {
          clearWarning();
          filter = a;
          expanded = "";
          list.scrollTop = 0;
          render();
        };
        tabs.append(tab);
      }
      tabs.style.display = rows.length ? "" : "none";
      tabs.scrollLeft = offset;
      list.replaceChildren();
      if (!rows.length) list.append(node("p", "\u76EE\u524D\u6CA1\u6709\u6D3B\u8DC3\u3001\u7B49\u5F85\u6216\u6700\u8FD1\u5B8C\u6210\u7684\u4F1A\u8BDD"));
      for (const status of ["waiting", "active", "done"]) {
        const group = rows.filter((r) => r.status === status && (filter === "\u5168\u90E8" || r.agent === filter)).sort((a, b) => status === "waiting" ? a.at - b.at : b.at - a.at);
        if (!group.length) continue;
        const heading = node("h3", groups[status] + " " + group.length, status);
        if (status === "waiting") heading.append(node("small", group.reduce((n, r) => n + r.actions.length, 0) + " \u9879\u5F85\u5904\u7406"));
        list.append(heading);
        for (const r of group) {
          const key = r.agent + ":" + r.id, open = expanded === key;
          const entry = node("div", "", "entry " + status);
          const button = node("button", "", "row " + status);
          button.dataset.key = key;
          button.title = "\u8DF3\u8F6C\u5230" + (r.title || r.agent + " \u4F1A\u8BDD");
          if (pending === key) button.setAttribute("aria-busy", "true");
          button.onclick = () => void jump(r, button);
          const expand = node("button", "", "expand");
          expand.dataset.key = "expand:" + key;
          expand.title = open ? "\u6536\u8D77\u8BE6\u60C5" : "\u5C55\u5F00\u8BE6\u60C5";
          expand.ariaLabel = expand.title + " \xB7 " + (r.title || r.agent + " #" + r.id.slice(-6));
          expand.setAttribute("aria-expanded", String(open));
          expand.onclick = () => {
            expanded = open ? "" : key;
            render();
          };
          const copy = node("span", "", "copy"), short = "#" + r.id.slice(-6);
          const age = Math.max(0, Math.floor((Date.now() - r.at) / 6e4));
          const time = age ? age + " \u5206\u949F\u524D" : "\u521A\u521A";
          const actions = r.actions.map((kind) => VERB[kind]);
          copy.append(node("strong", r.title || r.agent + " " + short), node("small", source(r)));
          if (open) copy.append(node("small", [short, time + (status === "done" ? "\u5B8C\u6210" : status === "active" && r.agent === "Codex" ? "\u5F00\u59CB" : "\u6709\u66F4\u65B0"), ...actions].join(" \xB7 ")));
          button.append(agentIcon(r.agent, r.badge), copy, node("em", actions.length > 1 ? actions.length + " \u9879\u5F85\u529E" : actions[0] ?? time));
          entry.append(button, expand);
          list.append(entry);
        }
      }
      list.scrollTop = scroll;
      if (focus) Array.from(main.querySelectorAll("button")).find((el) => el.dataset.key === focus)?.focus({ preventScroll: true });
    }
    let last = "";
    async function refresh() {
      try {
        rows = await api2.sessions();
        const key = JSON.stringify(rows) + Math.floor(Date.now() / 6e4);
        if (key !== last) {
          last = key;
          render();
        }
      } catch {
        close.focus();
      }
      window.setTimeout(refresh, 1500);
    }
    void refresh();
  }

  // src/shared/pet-tps.ts
  var TPS_PHASES = ["warmup", "live", "final"];
  var TPS_TIMING = {
    /** How long a finished turn's exact figure is shown before the readout moves on or goes away. */
    finalMs: 12e3,
    /** ZCode pushes its streaming estimate at most every 500 ms while chunks arrive; older is over. */
    streamingMs: 2e3,
    /** A turn without any event for this long is assumed over, as in pet-state.ts. */
    staleMs: 10 * 6e4
  };
  var record = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  function decodeTps(raw) {
    const { turn, phase, value, sessions, wait, buffered } = record(raw);
    if (typeof turn !== "number" || !Number.isFinite(turn) || !TPS_PHASES.includes(phase)) return null;
    if (value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)) return null;
    const reading = { turn, phase, value };
    if (typeof sessions === "number" && Number.isInteger(sessions) && sessions > 1 && sessions < 1e3) reading.sessions = sessions;
    if (buffered === true) reading.buffered = true;
    else if (typeof wait === "number" && Number.isFinite(wait) && wait >= 0 && wait < 36e5) reading.wait = wait;
    return reading;
  }
  function decodeView(raw) {
    if (!raw || typeof raw !== "object") return null;
    const { reading, busy, last } = record(raw);
    const count = typeof busy === "number" && Number.isInteger(busy) && busy > 0 && busy < 1e3 ? busy : 0;
    return { reading: decodeTps(reading), busy: count, last: decodeTps(last) };
  }

  // src/shared/protocol.ts
  var PROTOCOL_VERSION = 2;

  // src/shared/pet.ts
  var PET_SOUNDS = ["duck", "fx1"];
  var PET_SCALE = { min: 0.6, max: 2.5, step: 0.1, fallback: 1.5 };
  var PET_VOLUME_FALLBACK = 0.9;
  function clamp(value, min, max, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  }
  function resolvePet(spec, canvasEnabled = true, desktopAvailable = false) {
    const own = spec && typeof spec === "object" && !Array.isArray(spec) ? spec : {};
    return {
      enabled: canvasEnabled && own.enabled === true,
      scale: Math.round(clamp(own.scale, PET_SCALE.min, PET_SCALE.max, PET_SCALE.fallback) * 10) / 10,
      volume: clamp(own.volume, 0, 1, PET_VOLUME_FALLBACK),
      sound: PET_SOUNDS.includes(own.sound) ? own.sound : "duck",
      bubble: own.bubble !== false,
      tps: own.tps !== false,
      desktop: desktopAvailable && own.desktop === true,
      capture: own.capture !== false
    };
  }
  function waitingTotal2(counts) {
    let total = 0;
    for (const n of Object.values(counts?.waiting ?? {})) total += n ?? 0;
    return total;
  }
  var tally = (value) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
  function decodeCounts(raw) {
    if (!raw || typeof raw !== "object") return null;
    const { total, active, done, waitingSessions, waiting } = raw;
    const counts = { total: tally(total), active: tally(active), done: tally(done), waitingSessions: tally(waitingSessions), waiting: {} };
    if (waiting && typeof waiting === "object") {
      for (const [kind, value] of Object.entries(waiting)) {
        if (WAITING_KINDS.includes(kind) && tally(value) > 0) counts.waiting[kind] = tally(value);
      }
    }
    return counts;
  }
  function decodePet(payload) {
    if (!payload || typeof payload !== "object") return null;
    const { v, pet, mood, assets, tps, counts, agents: agents2, badges } = payload;
    if (v !== PROTOCOL_VERSION || !pet || !assets || !PET_MOODS.includes(mood)) return null;
    const view = { pet: resolvePet(pet, true, true), mood, assets, tps: decodeView(tps), counts: decodeCounts(counts) };
    if (agents2) {
      view.agents = agentCounts([], Object.keys(agents2).filter(validName));
      for (const [name, count] of Object.entries(agents2)) if (validName(name)) view.agents[name] = tally(count);
    }
    if (badges) {
      view.badges = {};
      for (const [name, badge] of Object.entries(badges))
        if (validName(name) && view.agents?.[name] && validBadge(badge)) view.badges[name] = badge;
    }
    return view;
  }

  // src/app/pet-display.ts
  var BUBBLE_MS = 3e3;
  var HOVER_IN_MS = 300;
  var HOVER_OUT_MS = 250;
  var DRAG_THRESHOLD = 6;
  var ALPHA_HIT = 10;
  var MASK_SIZE = 152;
  var ANNOUNCED = /* @__PURE__ */ new Set(["waiting", "done", "error"]);
  var RUNNING = /* @__PURE__ */ new Set(["thinking", "working"]);
  var style = `
:host{all:initial}
.pet{position:fixed;left:0;top:0;pointer-events:none;user-select:none;-webkit-user-select:none;font-family:system-ui,"Microsoft YaHei","PingFang SC",sans-serif;
  --fill:#fff;--ink:#203170;--text:#536ba9;transition:transform .3s ease}
:host-context(.dark) .pet{--fill:#2b2b2b;--ink:#d4d4d4;--text:#d4d4d4}
.pet[hidden]{display:none}
.pet.left{transform:scaleX(-1)}
.body{position:absolute;inset:0;transform-origin:50% 100%;transition:transform .22s cubic-bezier(.34,1.56,.64,1)}
.body.pressed{transform:scaleY(.88) scaleX(1.05)}
.figure{position:absolute;right:0;bottom:0;width:59.45%;height:59.45%;transform-origin:50% 100%;pointer-events:none;cursor:grab}
.figure.dragging{cursor:grabbing}
.char{display:block;width:100%;height:100%;pointer-events:none;-webkit-user-drag:none;user-select:none}
.badge{position:absolute;left:2%;top:6%;width:calc(var(--u) * 118);height:calc(var(--u) * 118);border-radius:50%;display:grid;place-items:center;
  font-weight:800;font-size:calc(var(--u) * 78);line-height:1;color:#fff;border:calc(var(--u) * 9) solid var(--fill);box-sizing:border-box;
  opacity:0;transform:scale(.4);transition:opacity .2s ease,transform .25s cubic-bezier(.34,1.56,.64,1);pointer-events:none}
.pet.left .badge{transform:scale(.4) scaleX(-1)}
.pet[data-mood=thinking] .badge{background:#7d90c2}.pet[data-mood=thinking] .badge:after{content:"\xB7\xB7\xB7";letter-spacing:-.08em}
.pet[data-mood=waiting] .badge{background:#ff8a00}.pet[data-mood=waiting] .badge:after{content:"!"}
.pet[data-mood=done] .badge{background:#f5b400}.pet[data-mood=done] .badge:after{content:"\u2605"}
.pet[data-mood=error] .badge{background:#4aa3ff}.pet[data-mood=error] .badge:after{content:"\u{1F4A7}";font-size:calc(var(--u) * 60)}
.pet:is([data-mood=thinking],[data-mood=waiting],[data-mood=done],[data-mood=error]):not(.talking) .badge{opacity:1;transform:none}
.pet.left:is([data-mood=thinking],[data-mood=waiting],[data-mood=done],[data-mood=error]):not(.talking) .badge{transform:scaleX(-1)}
.pet[data-mood=idle] .figure{animation:breathe 3.2s ease-in-out infinite}
.pet[data-mood=thinking] .figure{animation:tilt 2.4s ease-in-out infinite}
.pet[data-mood=working] .figure{animation:bob .5s ease-in-out infinite}
.pet[data-mood=waiting] .figure{animation:hop .9s cubic-bezier(.3,0,.4,1) infinite}
.pet[data-mood=done] .figure{animation:cheer .7s cubic-bezier(.34,1.56,.64,1) 2,breathe 3.2s ease-in-out 1.4s infinite}
.pet[data-mood=error] .figure{animation:shake .5s ease-in-out,droop .4s ease-out .5s forwards}
@keyframes breathe{0%,100%{transform:none}50%{transform:scaleY(1.025)}}
@keyframes tilt{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes bob{0%,100%{transform:none}50%{transform:translateY(-3%)}}
@keyframes hop{0%,100%{transform:none}35%{transform:translateY(-9%)}55%{transform:scale(1.04,.96)}}
@keyframes cheer{0%,100%{transform:none}40%{transform:translateY(-14%) scale(.97,1.03)}70%{transform:scale(1.05,.95)}}
@keyframes shake{0%,100%{transform:none}20%,60%{transform:translateX(-4%)}40%,80%{transform:translateX(4%)}}
@keyframes droop{to{transform:translateY(4%) scale(1.02,.96);filter:saturate(.7)}}
@media (prefers-reduced-motion:reduce){.pet .figure{animation:none!important}.body,.badge,.pet,.say{transition:none}}
/* One bubble for a line, the status panel, or a line above it: always its full size. */
.bubble{position:absolute;left:0;top:0;width:100%;aspect-ratio:1026/700;pointer-events:none}
.bubble>svg{display:block;width:100%;height:100%;pointer-events:none}
.bubble>svg :is(path,ellipse){fill:var(--fill);stroke:var(--ink);pointer-events:none;cursor:pointer;opacity:0;transform:scale(.7);transform-box:fill-box;transform-origin:50% 50%;transition:opacity .2s ease,transform .2s ease}
.bubble .b2{transition-delay:.3s}.bubble .b1{transition-delay:.2s}.bubble .shape{transition-delay:.1s}
.bubble.open>svg :is(path,ellipse){opacity:1;transform:none;pointer-events:visiblePainted}
.bubble.open .b2{transition-delay:0s}.bubble.open .b1{transition-delay:.13s}.bubble.open .shape{transition-delay:.26s}
/* The content sits on the ellipse's centre (was 38%: a little below it), and needs its width said: absolutely placed with only a left offset, it would be squeezed past 55% of the box. */
.say{position:absolute;left:44.25%;top:35.43%;width:max-content;--drop:0px;transform:translate(-50%,calc(-50% + var(--drop)));display:flex;flex-direction:column;align-items:center;gap:calc(var(--u) * 22);pointer-events:none;opacity:0;transition:opacity .16s ease,transform .18s cubic-bezier(.2,.7,.3,1)}
.pet.left .say{transform:translate(-50%,calc(-50% + var(--drop))) scaleX(-1)}
/* Without a line above it the panel sits a little lower: the status row, the widest, is its top one. */
.say.low{--drop:calc(var(--u) * 26)}
/* A line wrapped to two rows takes the status row's room. */
.say.long .sess,.say.long .agents{display:none}
.say.quote .panel{order:-1;margin-bottom:0}
.say.quote .head{margin-bottom:0}
.say.quote .act{font-size:calc(var(--u) * 56)}
.say.quote .text.a{font-size:calc(var(--u) * 62)}
.bubble.open .say{opacity:1;transition:opacity .16s ease .36s}
.text{text-align:center;color:var(--text);line-height:1.15;white-space:nowrap}
.text.a{font-size:calc(var(--u) * 66);font-weight:600;letter-spacing:.06em;white-space:normal;width:max-content;max-width:calc(var(--u) * 560);line-height:1.2;text-wrap:balance}
.text.b{font-size:calc(var(--u) * 128);font-weight:800;line-height:1.05}
.text[hidden]{display:none}
.say.notice .panel{display:none}
.say.notice .text.a{font-size:calc(var(--u) * 63);line-height:1.4;white-space:pre-line;letter-spacing:0;overflow-wrap:anywhere}
.say.both .text.a{font-size:calc(var(--u) * 58)}
/* The word for her work is a line over the panel, at the size any line of hers takes there; the panel keeps its size under it. */
.say.word .text.a{font-size:calc(var(--u) * 58)}
${panelStyle}`;
  var bubbleMarkup = `<svg viewBox="0 0 1026 700" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
<path class="shape" stroke-width="18" stroke-linejoin="round" stroke-linecap="round" d="M 827 248 A 373 232 0 1 0 81 246 A 373 232 0 0 0 301 465 A 57 32 10 0 0 413 484 A 373 232 0 0 0 827 248 Z"/>
<ellipse class="b1" cx="352" cy="561" rx="37.5" ry="26" stroke-width="18"/>
<ellipse class="b2" cx="442" cy="646" rx="24.5" ry="18" stroke-width="18"/></svg>`;
  function createPetDisplay(host, drag, log, details) {
    const report = (where) => (error) => log(`pet ${where}: ${String(error)}`);
    const guard = (where, action) => (...args) => {
      try {
        action(...args);
      } catch (error) {
        report(where)(error);
      }
    };
    const root = host.attachShadow({ mode: "closed" });
    const sheet = document.createElement("style");
    sheet.textContent = style;
    const pet = document.createElement("div");
    pet.className = "pet";
    pet.dataset.mood = "idle";
    pet.hidden = true;
    pet.innerHTML = `<div class="body"><div class="figure"><img class="char" alt="" draggable="false"><span class="badge"></span></div></div>
    <div class="bubble">${bubbleMarkup}<div class="say"><div class="text" hidden></div></div></div>`;
    root.append(sheet, pet);
    const q = (selector) => pet.querySelector(selector);
    const body = q(".body"), figure = q(".figure"), char = q(".char");
    const bubble = q(".bubble"), say = q(".say"), text = q(".text");
    const panel = createPanel(() => {
      const rect = bubble.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, mirrored: flipped };
    });
    say.append(panel.element);
    const press = new Audio(), release = new Audio();
    let view = null;
    let flipped = false;
    let mask = null;
    let maskFor = "";
    let pointer = null;
    let said = null;
    let reminder = "";
    let reminderTimer;
    let saidTimer;
    let hovering = false;
    let running = null;
    let hoverTimer;
    let releaseTimer;
    function buildMask(url) {
      if (maskFor === url) return;
      maskFor = url;
      mask = null;
      const image = new Image();
      image.decoding = "async";
      image.onload = guard("mask", () => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = MASK_SIZE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context || maskFor !== url) return;
        context.drawImage(image, 0, 0, MASK_SIZE, MASK_SIZE);
        const pixels = context.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
        const alpha = new Uint8Array(MASK_SIZE * MASK_SIZE);
        for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
        mask = alpha;
        image.removeAttribute("src");
      });
      image.src = url;
    }
    function hits(x, y) {
      if (pet.hidden) return false;
      const rect = char.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom || !rect.width || !rect.height) return false;
      if (!mask) return true;
      let u2 = (x - rect.left) / rect.width;
      if (flipped) u2 = 1 - u2;
      const v = (y - rect.top) / rect.height;
      const column = Math.min(MASK_SIZE - 1, Math.floor(u2 * MASK_SIZE));
      const row = Math.min(MASK_SIZE - 1, Math.floor(v * MASK_SIZE));
      return mask[row * MASK_SIZE + column] > ALPHA_HIT;
    }
    function hitsBubble(x, y) {
      if (pet.hidden || !bubble.classList.contains("open")) return false;
      const target = root.elementFromPoint(x, y);
      return !!target && bubble.contains(target);
    }
    function play(audio) {
      if (!view || view.pet.volume <= 0) return;
      audio.volume = view.pet.volume;
      audio.currentTime = 0;
      void audio.play().catch(() => {
      });
    }
    function pressDown() {
      body.classList.add("pressed");
      clearTimeout(releaseTimer);
      play(press);
    }
    function pressUp() {
      body.classList.remove("pressed");
      const remaining = (press.duration - press.currentTime) * 1e3;
      if (!press.paused && !press.ended && Number.isFinite(remaining)) releaseTimer = setTimeout(() => play(release), Math.max(0, remaining - 100));
      else play(release);
    }
    function content(up) {
      const tps = view?.pet.enabled && view.pet.tps && (up || said?.from !== "click") ? view.tps : null;
      if (!tps) return null;
      if (tps.reading) return { kind: "reading", tps: tps.reading };
      if (hovering && tps.last) return { kind: "recall", tps: tps.last };
      return tps.busy > 0 ? { kind: "busy", count: tps.busy } : null;
    }
    function renderBubble() {
      const up = !!view?.pet.enabled && waitingTotal2(view.counts) > 0;
      const quote = said?.from === "click";
      const stats = !!view?.pet.enabled && view.pet.bubble && !!view.counts && !quote;
      const shown = content(up);
      running = runningWord(view?.pet.enabled === true && view.pet.bubble === true && RUNNING.has(view.mood), running);
      const word = shown && !up ? running : null;
      const alert = !!reminder && !quote;
      say.classList.toggle("notice", alert);
      const line = quote ? said.line : alert ? { text: reminder, size: "A" } : up ? null : said?.line ?? word;
      const open = !!line || !!shown || up || stats;
      text.hidden = !line;
      if (line) {
        text.textContent = line.text;
        text.className = `text ${line.size === "A" || shown || up ? "a" : "b"}`;
      }
      say.classList.toggle("both", !!line && !!shown && line !== word);
      say.classList.toggle("word", !!word && line === word);
      say.classList.toggle("low", !line && (!!shown || up));
      say.classList.toggle("long", !!line && text.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(text).fontSize) * 1.6);
      say.classList.toggle("quote", quote);
      panel.show({
        agents: view?.agents,
        badges: view?.badges,
        stats,
        quote,
        hovering,
        counts: view?.pet.enabled ? view.counts : null,
        asking: up,
        reading: shown?.kind === "reading" || shown?.kind === "recall" ? shown.tps : null,
        busy: shown?.kind === "busy" ? shown.count : 0,
        recall: shown?.kind === "recall",
        speed: view?.pet.tps === true
      });
      bubble.classList.toggle("open", open);
      pet.classList.toggle("talking", open);
    }
    function hush() {
      clearTimeout(saidTimer);
      said = null;
    }
    function sayLine(line, from) {
      if (!view?.pet.bubble) return;
      said = { line, from };
      clearTimeout(saidTimer);
      saidTimer = setTimeout(guard("bubble", () => {
        said = null;
        renderBubble();
      }), BUBBLE_MS);
    }
    function hover(on2) {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(guard("hover", () => {
        if (hovering === on2) return;
        hovering = on2;
        renderBubble();
      }), on2 ? HOVER_IN_MS : HOVER_OUT_MS);
    }
    const listeners = [];
    const on = (target, name, action, options) => {
      const listener = guard(name, action);
      target.addEventListener(name, listener, options);
      listeners.push(() => target.removeEventListener(name, listener, options));
    };
    function track(x, y) {
      if (!pointer) figure.style.pointerEvents = hits(x, y) ? "auto" : "none";
    }
    on(window, "pointermove", (event) => {
      const e = event;
      track(e.clientX, e.clientY);
    }, { capture: true, passive: true });
    on(figure, "pointerdown", (event) => {
      const e = event;
      if (e.button !== 0) return;
      e.preventDefault();
      pointer = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      pressDown();
      try {
        figure.setPointerCapture(e.pointerId);
      } catch {
      }
    });
    on(figure, "pointermove", (event) => {
      const e = event;
      if (!pointer || e.pointerId !== pointer.id) return;
      const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y;
      if (!pointer.moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
      if (!pointer.moved) {
        pointer.moved = true;
        figure.classList.add("dragging");
        drag.start();
      }
      drag.move(dx, dy);
    });
    const end = (event) => {
      const e = event;
      if (!pointer || e.pointerId !== pointer.id) return;
      const moved = pointer.moved;
      pointer = null;
      figure.classList.remove("dragging");
      pressUp();
      if (moved) drag.drop();
      else if (event.type === "pointerup") {
        sayLine(randomLine(), "click");
        renderBubble();
      }
    };
    on(figure, "pointerup", end);
    on(figure, "pointercancel", end);
    on(bubble, "click", details);
    function update(next) {
      const previous = view;
      view = next;
      if (!next.pet.enabled) {
        hush();
        renderBubble();
        pet.hidden = true;
        return false;
      }
      pet.hidden = false;
      if (char.getAttribute("src") !== next.assets.image) char.src = next.assets.image;
      buildMask(next.assets.image);
      const sounds = next.assets.sounds[next.pet.sound];
      if (press.getAttribute("src") !== sounds.press) press.src = sounds.press;
      if (release.getAttribute("src") !== sounds.release) release.src = sounds.release;
      pet.dataset.mood = next.mood;
      if (!next.pet.bubble) hush();
      if (previous && previous.mood !== next.mood && previous.pet.enabled) {
        if (said && said.from !== "click" && said.from !== next.mood) hush();
        if (ANNOUNCED.has(next.mood) && said?.from !== "click") {
          const line = moodLine(next.mood);
          if (line) sayLine(line, next.mood);
        }
      }
      renderBubble();
      return true;
    }
    return {
      notice: guard("notice", (message) => {
        clearTimeout(reminderTimer);
        reminder = message;
        renderBubble();
        reminderTimer = setTimeout(() => {
          reminder = "";
          renderBubble();
        }, 6e3);
      }),
      update: (next) => {
        try {
          return update(next);
        } catch (error) {
          report("update")(error);
          return false;
        }
      },
      place: guard("place", (left, top2, base) => {
        const s = pet.style;
        s.width = s.height = `${base}px`;
        s.left = `${left}px`;
        s.top = `${top2}px`;
        s.setProperty("--u", `${base / 1026}px`);
        if (view) renderBubble();
      }),
      face: guard("face", (left) => {
        flipped = left;
        pet.classList.toggle("left", left);
      }),
      hits: (x, y) => {
        try {
          return hits(x, y);
        } catch {
          return false;
        }
      },
      hitsBubble: (x, y) => {
        try {
          return hitsBubble(x, y);
        } catch {
          return false;
        }
      },
      track: guard("track", track),
      hover: guard("hover", hover),
      figureRect: () => char.getBoundingClientRect(),
      dragging: () => pointer?.moved === true,
      dispose: guard("dispose", () => {
        clearTimeout(saidTimer);
        clearTimeout(hoverTimer);
        clearTimeout(reminderTimer);
        panel.dispose();
        clearTimeout(releaseTimer);
        for (const remove of listeners.splice(0)) remove();
        host.remove();
      })
    };
  }

  // src/app/pet-desktop-page.ts
  var api = window.zcodePet;
  if (api && location.hash === "#sessions") mountSessions(api);
  else if (api) {
    const log = (message) => {
      try {
        api.log(message);
      } catch {
      }
    };
    try {
      const dark = matchMedia("(prefers-color-scheme: dark)");
      const theme = () => document.documentElement.classList.toggle("dark", dark.matches);
      theme();
      dark.addEventListener("change", theme);
      const host = document.createElement("zcode-pet");
      host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;";
      document.body.append(host);
      const display = createPetDisplay(host, {
        start: () => api.drag("start"),
        move: () => api.drag("move"),
        drop: () => api.drag("end")
      }, log, () => api.details());
      let facing = false;
      let last = { x: -1, y: -1 };
      const report = () => {
        const { x, y } = last;
        const body = display.figureRect();
        api.pointer({ hit: display.hits(x, y) || display.hitsBubble(x, y), x, y, body: { x: body.left, y: body.top, width: body.width, height: body.height } });
      };
      const layout = () => {
        display.place(0, 0, Math.min(innerWidth, innerHeight));
        display.face(facing);
        report();
      };
      const show = (payload) => {
        const view = decodePet(payload);
        if (view && display.update(view)) layout();
      };
      api.onNotice((message) => display.notice(message));
      api.onUpdate((payload) => {
        try {
          show(payload);
        } catch (error) {
          log(`update: ${String(error)}`);
        }
      });
      api.onFacing((left) => {
        try {
          facing = left;
          layout();
        } catch (error) {
          log(`facing: ${String(error)}`);
        }
      });
      api.onHover((on) => display.hover(on));
      api.onProbe((x, y) => {
        try {
          if (display.dragging()) return;
          last = { x, y };
          display.track(x, y);
          report();
        } catch (error) {
          log(`probe: ${String(error)}`);
        }
      });
      api.get().then(show).catch((error) => log(`get: ${String(error)}`));
      addEventListener("resize", () => {
        try {
          layout();
        } catch (error) {
          log(`resize: ${String(error)}`);
        }
      });
      addEventListener("mousemove", (event) => {
        try {
          if (display.dragging()) return;
          last = { x: event.clientX, y: event.clientY };
          report();
        } catch (error) {
          log(`pointer: ${String(error)}`);
        }
      }, { passive: true });
      addEventListener("contextmenu", (event) => {
        event.preventDefault();
        try {
          api.menu();
        } catch (error) {
          log(`menu: ${String(error)}`);
        }
      });
    } catch (error) {
      log(`page: ${String(error)}`);
    }
  }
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
