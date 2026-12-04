"use strict";
(() => {
  // src/shared/pet-state.ts
  var PET_MOODS = ["idle", "thinking", "working", "waiting", "done", "error"];
  var PET_TIMING = {
    /** How long "done" / "error" stay before the pet calms down to idle. */
    resultMs: 3e4,
    /** An open turn without any event for this long is assumed over (ZCode quit mid-turn, a lost line). */
    staleMs: 10 * 6e4,
    /** A card nobody answered for this long is assumed gone. */
    promptStaleMs: 4 * 60 * 6e4,
    /** Minimum time a calm mood is shown before another calm mood replaces it. */
    holdMs: 1500
  };
  var SETTLED_MS = 5 * 6e4;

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
    const { turn, phase, value, wait, buffered } = record(raw);
    if (typeof turn !== "number" || !Number.isFinite(turn) || !TPS_PHASES.includes(phase)) return null;
    if (value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)) return null;
    const reading = { turn, phase, value };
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
  var PROTOCOL_VERSION = 1;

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
      desktop: desktopAvailable && own.desktop === true
    };
  }
  function decodePet(payload) {
    if (!payload || typeof payload !== "object") return null;
    const { v, pet, mood, assets, tps } = payload;
    if (v !== PROTOCOL_VERSION || !pet || !assets || !PET_MOODS.includes(mood)) return null;
    return { pet: resolvePet(pet, true, true), mood, assets, tps: decodeView(tps) };
  }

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
  var SPEEDS = [[40, "\u6162\u541E\u541E~"], [80, "\u7A33\u7A33\u54D2~"], [150, "\u5530\u5530\u5530\uFF01"], [300, "\u55D6\u55D6\u55D6\uFF01"], [1e3, "\u5149\u901F\u72D0\u72D0\uFF01"], [Infinity, "\u7834\u8868\u5566\uFF01"]];
  var WARMUP_WORD = "\u70ED\u8EAB\u4E2D~";
  function speedTier(value) {
    const tier = SPEEDS.findIndex(([below]) => value < below);
    return tier < 0 ? SPEEDS.length - 1 : tier;
  }
  function speedWord(value) {
    return SPEEDS[speedTier(value)][1];
  }

  // src/app/pet-readout.ts
  var WAVE = ["M6 18C14 8 22 8 30 18S46 28 54 18", "M6 38C14 28 22 28 30 38S46 48 54 38"];
  var SWELL = ["M6 18C14 28 22 28 30 18S46 8 54 18", "M6 38C14 48 22 48 30 38S46 28 54 38"];
  var FLAT = ["M6 18C14 18 22 18 30 18S46 18 54 18", "M6 38C14 38 22 38 30 38S46 38 54 38"];
  var d = (path) => `d:path("${path}")`;
  var PIPS = ["#a3acd6", "#7b9cf2", "#45b4ee", "#ffa25a", "#ff7096"];
  var RAINBOW = "linear-gradient(100deg,#ff7096,#ffa25a,#45b4ee,#7b9cf2,#ff7096)";
  var levels = [1, 2, 3, 4, 5];
  var lit = levels.map((n) => `.tps[data-level="${n}"] .pips i:nth-child(-n+${n})`).join(",");
  var top = levels.map((n) => `.tps[data-phase=live][data-level="${n}"] .pips i:nth-child(${n})`).join(",");
  var readoutStyle = `
.tps{--tier:color-mix(in srgb,var(--text),transparent 40%);--off:color-mix(in srgb,var(--text),transparent 84%);
  display:flex;flex-direction:column;align-items:center;gap:calc(var(--u) * 22);color:var(--text);line-height:1;
  font-family:ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui,"Microsoft YaHei","PingFang SC",sans-serif}
.tps[hidden]{display:none}
${PIPS.map((color, tier) => `.tps[data-tier="${tier}"]{--tier:${color}}`).join("")}.tps[data-tier="5"]{--tier:${PIPS[4]}}
.tps .row{position:relative;display:flex;align-items:baseline;gap:calc(var(--u) * 12)}
.tps .sign{align-self:center;width:calc(var(--u) * 84);height:calc(var(--u) * 78);flex:none;color:var(--tier);overflow:visible;transition:color .4s ease}
.tps .sign path{fill:none;stroke:currentColor;stroke-width:8.5;stroke-linecap:round;transition:d .8s cubic-bezier(.34,1.8,.5,1)}
.tps .s1{${d(WAVE[0])}}.tps .s2{${d(WAVE[1])}}
.tps:not([data-phase=final]) .s1{animation:swell1 var(--dur,1.4s) ease-in-out infinite}
.tps:not([data-phase=final]) .s2{animation:swell2 var(--dur,1.4s) ease-in-out infinite;animation-delay:calc(var(--dur,1.4s) * -.15)}
@keyframes swell1{50%{${d(SWELL[0])}}}
@keyframes swell2{50%{${d(SWELL[1])}}}
.tps[data-phase=final] .s1{${d(FLAT[0])}}.tps[data-phase=final] .s2{${d(FLAT[1])}}
.tps .num{font-size:calc(var(--u) * 150);font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums;transition:opacity .3s ease}
.tps[data-phase=warmup] .num{opacity:.42}
.tps:is([data-tier="4"],[data-tier="5"]):not([data-phase=warmup]) .num{background:linear-gradient(100deg,#ff7096,#ffa25a);-webkit-background-clip:text;background-clip:text;color:transparent}
.tps .unit{font-size:calc(var(--u) * 46);font-weight:700;opacity:.5}
.tps .dots{display:none;align-self:center;gap:calc(var(--u) * 16);padding:0 calc(var(--u) * 10);height:calc(var(--u) * 150);align-items:center}
.tps .dots i{width:calc(var(--u) * 26);height:calc(var(--u) * 26);border-radius:50%;background:currentColor;opacity:.4;animation:hop-dot 1.1s ease-in-out infinite}
.tps .dots i:nth-child(2){animation-delay:.15s}.tps .dots i:nth-child(3){animation-delay:.3s}
@keyframes hop-dot{0%,60%,100%{transform:none;opacity:.4}30%{transform:translateY(-55%);opacity:1}}
.tps.empty .num,.tps.empty .unit{display:none}.tps.empty .dots{display:flex}
.tps .meter{display:flex;align-items:center;gap:calc(var(--u) * 20)}
.tps .pips{display:flex;gap:calc(var(--u) * 9)}
.tps .pips i{display:block;width:calc(var(--u) * 44);height:calc(var(--u) * 23);border-radius:99px;background:var(--off);transform:scale(.82);
  transition:background-color .3s ease calc(var(--n) * 70ms),transform .45s cubic-bezier(.34,1.8,.5,1) calc(var(--n) * 70ms)}
${PIPS.map((color, n) => `.tps .pips i:nth-child(${n + 1}){--n:${n};--c:${color}}`).join("")}
${lit}{background:var(--c);transform:none}
${top}{animation:glow 1.2s ease-in-out infinite}
@keyframes glow{50%{opacity:.4}}
.tps[data-phase=warmup] .pips i{animation:scan 1.5s ease-in-out infinite;animation-delay:calc(var(--n) * .15s)}
@keyframes scan{0%,55%,100%{background:var(--off);transform:scale(.82)}22%{background:color-mix(in srgb,var(--text),transparent 50%);transform:none}}
.tps[data-tier="5"] .pips i{background:${RAINBOW};background-size:500% 100%;transform:none;animation:rainbow 1.4s linear infinite;animation-delay:calc(var(--n) * -.14s)}
@keyframes rainbow{to{background-position:100% 0}}
.tps[data-phase=final]:not([data-tier="5"]) .pips i{animation:flash .6s ease-out both;animation-delay:calc(.3s + var(--n) * 60ms)}
@keyframes flash{45%{transform:scale(1.3);filter:brightness(1.2)}}
.tps .word{display:inline-block;white-space:nowrap;font-size:calc(var(--u) * 50);font-weight:900;letter-spacing:.06em;color:var(--tier);transform:skewX(-8deg);transition:color .4s ease}
.tps[data-tier="5"] .word{background:${RAINBOW};background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}
.tps .seal{position:absolute;left:calc(100% - var(--u) * 112);top:calc(var(--u) * -10);display:none;padding:calc(var(--u) * 8) calc(var(--u) * 14);white-space:nowrap;
  font-size:calc(var(--u) * 34);font-weight:900;letter-spacing:.14em;color:#ec5b7a;background:var(--fill);border:calc(var(--u) * 5) solid currentColor;border-radius:calc(var(--u) * 14);
  box-shadow:inset 0 0 0 calc(var(--u) * 4) var(--fill),inset 0 0 0 calc(var(--u) * 7) currentColor;transform:rotate(-14deg)}
.tps[data-phase=final] .seal{display:block;animation:stamp .55s cubic-bezier(.3,1.6,.5,1) .4s both}
@keyframes stamp{0%{transform:scale(2.6) rotate(-34deg);opacity:0}55%{opacity:1}100%{transform:rotate(-14deg);opacity:1}}
.tps .spark{position:absolute;display:none;font-style:normal;color:#ffc83d;pointer-events:none}
.tps .k1{left:calc(var(--u) * 70);top:calc(var(--u) * -56);font-size:calc(var(--u) * 46)}
.tps .k2{right:calc(var(--u) * 60);bottom:calc(var(--u) * -30);font-size:calc(var(--u) * 32);color:var(--tier)}
.tps .k3{left:calc(var(--u) * -14);bottom:calc(var(--u) * -6);font-size:calc(var(--u) * 28)}
.tps[data-phase=final] .spark{display:block;animation:twinkle .9s ease-out both}
.tps[data-phase=final] .k1{animation-delay:.2s}.tps[data-phase=final] .k2{animation-delay:.32s}.tps[data-phase=final] .k3{animation-delay:.44s}
@keyframes twinkle{0%{transform:scale(0) rotate(0);opacity:0}35%{transform:scale(1.2) rotate(25deg);opacity:1}100%{transform:scale(.5) rotate(60deg) translateY(-40%);opacity:0}}
.tps.recall :is(.seal,.pips i,.extra){animation:none!important}.tps.recall .spark{display:none!important}
.tps .busy{display:none;align-items:center;gap:calc(var(--u) * 18);font-size:calc(var(--u) * 92);font-weight:800;white-space:nowrap}
.tps .busy .dots{display:flex;height:auto}
.tps .busy b{font-weight:800;opacity:.5}
.tps[data-phase=busy] :is(.row,.meter,.extra){display:none!important}.tps[data-phase=busy] .busy{display:flex}
.tps .extra{display:none;align-items:center;gap:calc(var(--u) * 10);font-size:calc(var(--u) * 40);font-weight:700;font-variant-numeric:tabular-nums;opacity:.7}
.tps .extra svg{width:calc(var(--u) * 40);height:calc(var(--u) * 40);fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round}
.tps .extra b{font-weight:700;opacity:.65}
.say:not(.both) .tps[data-phase=final] .extra:not([hidden]){display:flex;animation:settle .45s cubic-bezier(.34,1.56,.64,1) both}
@keyframes settle{0%{transform:translateY(-30%);opacity:0}100%{transform:none;opacity:.7}}
.say.both .tps{gap:calc(var(--u) * 14)}
.say.both .tps .num{font-size:calc(var(--u) * 106)}.say.both .tps .sign{width:calc(var(--u) * 62);height:calc(var(--u) * 58)}
.say.both .tps .unit{font-size:calc(var(--u) * 36)}.say.both .tps .dots{height:calc(var(--u) * 106)}
.say.both .tps .pips i{width:calc(var(--u) * 32);height:calc(var(--u) * 17)}.say.both .tps .word{font-size:calc(var(--u) * 40)}
.say.both .text.a{font-size:calc(var(--u) * 58)}
.say.both .tps .seal{position:static;align-self:center;margin-left:calc(var(--u) * 6)}
@media (prefers-reduced-motion:reduce){.tps *{animation:none!important;transition:none!important}}
`;
  var stopwatch = `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="11.5" r="6.8"/><path d="M10 11.5V8M8 2.6h4M15.3 5.6l1.2-1.2"/></svg>`;
  var markup = `<div class="busy"><span class="dots"><i></i><i></i><i></i></span><span class="count"></span></div><div class="row"><svg class="sign" viewBox="0 0 60 56"><path class="s1"/><path class="s2"/></svg><span class="num"></span><span class="dots"><i></i><i></i><i></i></span><span class="unit">tok/s</span>
<span class="seal">\u5B9E\u6D4B</span><i class="spark k1">\u2726</i><i class="spark k2">\u2726</i><i class="spark k3">\u2726</i></div>
<div class="meter"><span class="pips"><i></i><i></i><i></i><i></i><i></i></span><span class="word"></span></div>
<div class="extra" hidden>${stopwatch}<span class="waited"></span></div>`;
  function formatTps(value, phase) {
    return value < (phase === "final" ? 100 : 10) ? value.toFixed(1) : String(Math.round(value));
  }
  function formatWait(ms) {
    const seconds = ms / 1e3;
    return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
  }
  var ripple = (value) => Math.max(0.35, Math.min(1.8, 1.8 - 0.35 * Math.log2(Math.max(value, 20) / 20)));
  var COUNT_MS = 650;
  function createReadout() {
    const element = document.createElement("div");
    element.className = "tps";
    element.hidden = true;
    element.setAttribute("aria-hidden", "true");
    element.innerHTML = markup;
    const num = element.querySelector(".num");
    const word = element.querySelector(".word");
    const busyCount = element.querySelector(".busy .count");
    const seal = element.querySelector(".seal");
    const extra = element.querySelector(".extra");
    const waited = element.querySelector(".waited");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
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
    function busy(count2) {
      cancelAnimationFrame(frame);
      shown = null;
      element.hidden = false;
      element.classList.remove("recall", "empty");
      element.dataset.phase = "busy";
      delete element.dataset.tier;
      const label = document.createElement("b");
      label.textContent = " \xB7 ";
      busyCount.replaceChildren("\u5728\u5FD9", label, String(count2));
    }
    function show(reading, recall = false) {
      if (!reading) {
        cancelAnimationFrame(frame);
        element.hidden = true;
        shown = null;
        return;
      }
      const fresh = shown?.turn !== reading.turn;
      const { value, phase } = reading;
      element.hidden = false;
      element.dataset.phase = phase;
      element.classList.toggle("recall", recall);
      seal.textContent = recall ? "\u4E0A\u8F6E" : "\u5B9E\u6D4B";
      element.classList.toggle("empty", value === null);
      const tier = value === null || phase === "warmup" ? null : speedTier(value);
      if (tier === null) delete element.dataset.tier;
      else element.dataset.tier = String(tier);
      element.dataset.level = String(tier === null ? 0 : Math.min(5, tier + 1));
      word.textContent = tier === null ? WARMUP_WORD : speedWord(value);
      extra.hidden = reading.wait === void 0 && !reading.buffered;
      if (reading.buffered) waited.replaceChildren("\u542B\u7B49\u5F85");
      else if (reading.wait !== void 0) {
        const label = document.createElement("b");
        label.textContent = "\u9996\u5B57 ";
        waited.replaceChildren(label, formatWait(reading.wait));
      }
      if (value !== null) {
        element.style.setProperty("--dur", `${ripple(value).toFixed(2)}s`);
        if (recall) count(value, value, phase);
        else if (fresh || shown?.value !== value || shown?.phase !== phase) count(fresh || shown?.value === null ? 0 : current, value, phase);
      }
      shown = reading;
    }
    return { element, show, busy, dispose: () => cancelAnimationFrame(frame) };
  }

  // src/app/pet-display.ts
  var BUBBLE_MS = 5e3;
  var HOVER_IN_MS = 300;
  var HOVER_OUT_MS = 250;
  var DRAG_THRESHOLD = 5;
  var ALPHA_HIT = 10;
  var MASK_SIZE = 152;
  var ANNOUNCED = /* @__PURE__ */ new Set(["waiting", "done", "error"]);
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
@media (prefers-reduced-motion:reduce){.pet .figure{animation:none!important}.body,.badge,.pet{transition:none}}
/* The speed readout alone keeps to a smaller bubble, shrunk toward her head along the tail. */
.bubble{position:absolute;left:0;top:0;width:100%;aspect-ratio:1026/700;pointer-events:none;transform-origin:43% 92%;transition:transform .4s cubic-bezier(.34,1.56,.64,1)}
.bubble.mini{transform:scale(.7)}
.bubble>svg{display:block;width:100%;height:100%;pointer-events:none}
.bubble>svg :is(path,ellipse){fill:var(--fill);stroke:var(--ink);pointer-events:none;cursor:pointer;opacity:0;transform:scale(.7);transform-box:fill-box;transform-origin:50% 50%;transition:opacity .2s ease,transform .2s ease}
.bubble .b2{transition-delay:.3s}.bubble .b1{transition-delay:.2s}.bubble .shape{transition-delay:.1s}
.bubble.open>svg :is(path,ellipse){opacity:1;transform:none;pointer-events:visiblePainted}
/* The small bubble stays up as long as the agent writes: it never takes a click from what is under it. */
.bubble.open.mini>svg :is(path,ellipse){pointer-events:none}
.bubble.open .b2{transition-delay:0s}.bubble.open .b1{transition-delay:.13s}.bubble.open .shape{transition-delay:.26s}
.say{position:absolute;left:44.25%;top:38%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:calc(var(--u) * 22);pointer-events:none;opacity:0;transition:opacity .16s ease}
.pet.left .say{transform:translate(-50%,-50%) scaleX(-1)}
.bubble.open .say{opacity:1;transition:opacity .16s ease .36s}
.text{text-align:center;color:var(--text);line-height:1.15;white-space:nowrap}
.text.a{font-size:calc(var(--u) * 66);font-weight:600;letter-spacing:.06em;white-space:normal;width:max-content;max-width:calc(var(--u) * 560);line-height:1.2;text-wrap:balance}
.text.b{font-size:calc(var(--u) * 128);font-weight:800;line-height:1.05}
.text[hidden]{display:none}
@media (prefers-reduced-motion:reduce){.bubble{transition:none}}
${readoutStyle}`;
  var bubbleMarkup = `<svg viewBox="0 0 1026 700" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
<path class="shape" stroke-width="18" stroke-linejoin="round" stroke-linecap="round" d="M 827 248 A 373 232 0 1 0 81 246 A 373 232 0 0 0 301 465 A 57 32 10 0 0 413 484 A 373 232 0 0 0 827 248 Z"/>
<ellipse class="b1" cx="352" cy="561" rx="37.5" ry="26" stroke-width="18"/>
<ellipse class="b2" cx="442" cy="646" rx="24.5" ry="18" stroke-width="18"/></svg>`;
  function createPetDisplay(host, drag, log) {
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
    const readout = createReadout();
    say.append(readout.element);
    const press = new Audio(), release = new Audio();
    let view = null;
    let flipped = false;
    let mask = null;
    let maskFor = "";
    let pointer = null;
    let said = null;
    let saidTimer;
    let closed = "";
    let hovering = false;
    let recallClosed = false;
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
      let u = (x - rect.left) / rect.width;
      if (flipped) u = 1 - u;
      const v = (y - rect.top) / rect.height;
      const column = Math.min(MASK_SIZE - 1, Math.floor(u * MASK_SIZE));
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
    const readingKey = (reading) => `${reading.turn}:${reading.phase === "final" ? "final" : "live"}`;
    function content() {
      const tps = view?.pet.enabled && view.pet.tps && view.mood !== "waiting" && said?.from !== "click" ? view.tps : null;
      if (!tps) return null;
      if (tps.reading && closed !== readingKey(tps.reading)) return { kind: "reading", tps: tps.reading };
      if (hovering && !recallClosed && tps.last) return { kind: "recall", tps: tps.last };
      return tps.busy > 0 ? { kind: "busy", count: tps.busy } : null;
    }
    function renderBubble() {
      const shown = content();
      const line = said?.line ?? null;
      const open = !!line || !!shown;
      text.hidden = !line;
      if (line) {
        text.textContent = line.text;
        text.className = `text ${line.size === "A" || shown ? "a" : "b"}`;
      }
      say.classList.toggle("both", !!line && !!shown);
      if (shown?.kind === "busy") readout.busy(shown.count);
      else readout.show(shown?.tps ?? null, shown?.kind === "recall");
      const mini = !line && (shown?.kind === "busy" || shown?.tps.phase !== "final");
      if (open && !bubble.classList.contains("open")) {
        bubble.style.transition = "none";
        bubble.classList.toggle("mini", mini);
        void bubble.offsetWidth;
        bubble.style.transition = "";
      } else if (open) bubble.classList.toggle("mini", mini);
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
    function closeBubble() {
      const shown = content();
      if (shown?.kind === "reading") closed = readingKey(shown.tps);
      if (shown?.kind === "recall") recallClosed = true;
      hush();
      renderBubble();
    }
    function hover(on2) {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(guard("hover", () => {
        if (hovering === on2) return;
        hovering = on2;
        if (!on2) recallClosed = false;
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
    on(bubble, "click", closeBubble);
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
        readout.dispose();
        clearTimeout(releaseTimer);
        for (const remove of listeners.splice(0)) remove();
        host.remove();
      })
    };
  }

  // src/app/pet-desktop-page.ts
  var api = window.zcodePet;
  if (api) {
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
      }, log);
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
    } catch (error) {
      log(`page: ${String(error)}`);
    }
  }
})();
