import { escapeHtml, layout } from "./styles.js";

const XTERM_JS = "https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js";
const XTERM_CSS = "https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css";
const XTERM_FIT = "https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js";
const SRI_JS = "sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/";
const SRI_CSS = "sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP";
const SRI_FIT = "sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn";

const TERMINAL_SCRIPT = `
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function setStatus(state, label) {
    var pill = $("term-status");
    if (!pill) return;
    pill.className = "status-pill" + (state === "live" ? " live" : state === "bad" ? " bad" : "");
    $("term-status-text").textContent = label;
  }
  var overlayAction = null;
  function showOverlay(title, text, buttonLabel, action) {
    $("overlay-title").textContent = title;
    $("overlay-text").textContent = text;
    var button = $("overlay-btn");
    if (buttonLabel) {
      button.textContent = buttonLabel;
      button.classList.remove("hidden");
      overlayAction = action;
    } else {
      button.classList.add("hidden");
      overlayAction = null;
    }
    $("term-overlay").classList.remove("hidden");
  }
  function hideOverlay() {
    $("term-overlay").classList.add("hidden");
  }
  function fatal(message) {
    showOverlay("Terminal failed to load", message, "Reload", function () { location.reload(); });
    setStatus("bad", "Error");
    hideOverlay();
    showOverlay("Terminal failed to load", message, "Reload", function () { location.reload(); });
  }
  if (typeof Terminal === "undefined" || typeof FitAddon === "undefined") {
    fatal("The xterm.js bundle could not be loaded. Check that cdn.jsdelivr.net is reachable.");
    return;
  }

  var encoder = new TextEncoder();
  function randomSession() {
    var bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    var hex = "";
    for (var i = 0; i < bytes.length; i += 1) {
      hex += ("0" + bytes[i].toString(16)).slice(-2);
    }
    return "web-" + hex;
  }
  function loadSession() {
    try {
      var saved = sessionStorage.getItem("ghoufy.pty.session");
      if (saved && /^web-[a-z0-9]{6,32}$/.test(saved)) return saved;
    } catch (error) {}
    var created = randomSession();
    try { sessionStorage.setItem("ghoufy.pty.session", created); } catch (error) {}
    return created;
  }

  var sessionId = loadSession();
  $("term-session").textContent = sessionId;

  var term = new Terminal({
    cursorBlink: true,
    cursorStyle: "bar",
    fontFamily: 'ui-monospace, "SFMono-Regular", "Cascadia Code", "Roboto Mono", Menlo, Consolas, monospace',
    fontSize: 14,
    lineHeight: 1.2,
    letterSpacing: 0,
    scrollback: 6000,
    allowTransparency: false,
    convertEol: false,
    theme: {
      background: "#080d12",
      foreground: "#dbe7ef",
      cursor: "#5eead4",
      cursorAccent: "#080d12",
      selectionBackground: "rgba(94, 234, 212, .25)",
      black: "#1a2530",
      red: "#f87171",
      green: "#5eead4",
      yellow: "#fbbf24",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#fca5a5",
      brightGreen: "#99f6e4",
      brightYellow: "#fde68a",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#f8fafc"
    }
  });
  var fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open($("terminal"));

  var pollAbort = null;
  var generation = 0;
  var cursor = 0;
  var alive = false;
  var inputQueue = [];
  var inputBusy = false;
  var resizeTimer = null;

  function base64ToBytes(value) {
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function clearScreen() {
    term.reset();
    term.write("\\u001b[2J\\u001b[3J\\u001b[H");
    cursor = 0;
  }
  async function api(path, options) {
    var response = await fetch(path, options);
    if (response.status === 401) {
      location.href = "/login?next=%2Fterminal";
      throw new Error("unauthorized");
    }
    return response;
  }
  function refit() {
    var element = $("terminal");
    if (!element || !element.clientWidth) return;
    try { fit.fit(); } catch (error) {}
  }
  function sendResize() {
    if (!alive) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (!alive) return;
      api("/api/pty/resize?session=" + encodeURIComponent(sessionId) + "&cols=" + term.cols + "&rows=" + term.rows, {
        method: "POST"
      }).catch(function () {});
    }, 250);
  }
  function queueInput(data) {
    if (!alive || !data) return;
    inputQueue.push(data);
    flushInput();
  }
  async function flushInput() {
    if (inputBusy || !alive || !inputQueue.length) return;
    inputBusy = true;
    var payload = inputQueue.join("");
    inputQueue = [];
    var ok = false;
    try {
      var response = await api("/api/pty/input?session=" + encodeURIComponent(sessionId), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: encoder.encode(payload)
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      ok = true;
    } catch (error) {
      if (alive) inputQueue.unshift(payload);
    } finally {
      inputBusy = false;
      if (alive && inputQueue.length) {
        if (ok) flushInput();
        else setTimeout(flushInput, 300);
      }
    }
  }
  function showEnded() {
    alive = false;
    setStatus("bad", "Ended");
    showOverlay(
      "Shell exited",
      "The PTY process has ended. Start a new shell to continue.",
      "New shell",
      function () { start(true); }
    );
  }
  async function pollLoop(which) {
    while (which === generation) {
      var controller = new AbortController();
      pollAbort = controller;
      try {
        var response = await api(
          "/api/pty/output?session=" + encodeURIComponent(sessionId) + "&cursor=" + cursor + "&timeout=10",
          { signal: controller.signal, cache: "no-store" }
        );
        if (which !== generation) return;
        if (response.status === 404) {
          showEnded();
          return;
        }
        if (!response.ok) throw new Error("HTTP " + response.status);
        var data = await response.json();
        if (which !== generation) return;
        if (typeof data.cursor === "number") cursor = data.cursor;
        if (data.data) term.write(base64ToBytes(data.data));
        if (data.alive === false) {
          showEnded();
          return;
        }
        setStatus("live", "Live");
        hideOverlay();
      } catch (error) {
        if (which !== generation || (error && error.name === "AbortError")) return;
        setStatus("", "Reconnecting");
        showOverlay("Reconnecting…", "The terminal connection was interrupted. Retrying automatically.", null, null);
        await sleep(1200);
      }
    }
  }
  async function start(fresh) {
    generation += 1;
    var which = generation;
    if (pollAbort) pollAbort.abort();
    pollAbort = null;
    alive = false;
    cursor = 0;
    inputQueue = [];
    if (fresh) clearScreen();
    setStatus("", fresh ? "Starting" : "Connecting");
    showOverlay(
      fresh ? "Starting a new shell…" : "Connecting to ghoufrita…",
      fresh ? "Creating a fresh PTY session." : "Resuming the terminal session.",
      null,
      null
    );
    try {
      if (fresh) {
        try {
          await api("/api/pty/close?session=" + encodeURIComponent(sessionId), { method: "POST" });
        } catch (error) {}
        if (which !== generation) return;
      }
      var response = await api(
        "/api/pty/create?session=" + encodeURIComponent(sessionId) + "&cols=" + term.cols + "&rows=" + term.rows,
        { method: "POST" }
      );
      if (which !== generation) return;
      if (!response.ok) throw new Error("HTTP " + response.status);
      var data = await response.json();
      if (which !== generation) return;
      alive = !!data.alive;
      cursor = 0;
      setStatus("live", "Live");
      hideOverlay();
      if (!window.matchMedia || !window.matchMedia("(pointer: coarse)").matches) term.focus();
      pollLoop(which);
    } catch (error) {
      if (which !== generation) return;
      setStatus("bad", "Offline");
      showOverlay(
        "Cannot reach the agent",
        "The edge could not start a terminal session. Check ghoufy-agent and nginx, then retry.",
        "Retry",
        function () { start(true); }
      );
    }
  }

  term.onData(function (data) { queueInput(data); });
  term.onResize(function () { sendResize(); });
  term.onTitleChange(function (title) {
    if (title) $("term-title").textContent = title;
  });

  $("btn-new").addEventListener("click", function () { start(true); });
  $("btn-clear").addEventListener("click", function () {
    if (alive) queueInput("\\u000c");
    else term.clear();
    term.focus();
  });
  $("btn-full").addEventListener("click", function () {
    var shell = $("term-shell");
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(function () {});
      return;
    }
    if (shell.classList.contains("is-full")) {
      shell.classList.remove("is-full");
      $("btn-full").textContent = "Fullscreen";
      setTimeout(refit, 120);
      return;
    }
    if (shell.requestFullscreen) {
      shell.requestFullscreen().then(function () { setTimeout(refit, 150); }).catch(function () {
        shell.classList.add("is-full");
        $("btn-full").textContent = "Exit full";
        setTimeout(refit, 150);
      });
    } else {
      shell.classList.add("is-full");
      $("btn-full").textContent = "Exit full";
      setTimeout(refit, 150);
    }
  });
  document.addEventListener("fullscreenchange", function () {
    $("btn-full").textContent = document.fullscreenElement ? "Exit full" : "Fullscreen";
    setTimeout(refit, 120);
  });
  $("font-minus").addEventListener("click", function () {
    term.options.fontSize = Math.max(10, (term.options.fontSize || 14) - 1);
    setTimeout(refit, 30);
  });
  $("font-plus").addEventListener("click", function () {
    term.options.fontSize = Math.min(20, (term.options.fontSize || 14) + 1);
    setTimeout(refit, 30);
  });
  var KEYS = {
    "ctrl-c": "\\u0003",
    "ctrl-d": "\\u0004",
    "ctrl-l": "\\u000c",
    tab: "\\t",
    esc: "\\u001b",
    up: "\\u001b[A",
    down: "\\u001b[B",
    left: "\\u001b[D",
    right: "\\u001b[C"
  };
  document.querySelectorAll("[data-key]").forEach(function (button) {
    button.addEventListener("click", function () {
      queueInput(KEYS[button.getAttribute("data-key")] || "");
      term.focus();
    });
  });
  $("overlay-btn").addEventListener("click", function () {
    if (overlayAction) overlayAction();
  });

  window.addEventListener("resize", function () { setTimeout(refit, 80); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function () { setTimeout(refit, 120); });
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) setTimeout(refit, 100);
  });

  setTimeout(function () { refit(); start(false); }, 60);
})();
`;

const TERMINAL_CSS = `
body.terminal-page {
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.terminal-page .topbar { position: relative; flex: 0 0 auto; }
.terminal-page .foot { display: none; }
.term-main {
  flex: 1 1 auto;
  min-height: 0;
  width: min(1440px, calc(100% - 40px));
  margin: 0 auto;
  padding: 16px 0 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.term-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.term-head h1 { font-size: 20px; }
.term-head .eyebrow { margin-bottom: 2px; }
.term-head .lede { margin-top: 3px; font-size: 12px; }
.term-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: rgba(255, 255, 255, .02);
  font-family: var(--mono);
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: .08em;
  color: var(--muted);
}
.status-pill i { width: 6px; height: 6px; border-radius: 50%; background: var(--warn); }
.status-pill.live { color: var(--good); border-color: rgba(74, 222, 128, .2); }
.status-pill.live i { background: var(--good); box-shadow: 0 0 0 3px rgba(74, 222, 128, .1); }
.status-pill.bad { color: var(--bad); border-color: rgba(248, 113, 113, .2); }
.status-pill.bad i { background: var(--bad); }
.term-shell {
  position: relative;
  flex: 1 1 auto;
  min-height: 300px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line-strong);
  border-radius: 14px;
  background: #080d12;
  overflow: hidden;
  box-shadow: 0 24px 70px rgba(0, 0, 0, .35);
}
.term-titlebar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 13px;
  background: linear-gradient(180deg, #111a22, #0d141b);
  border-bottom: 1px solid var(--line);
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
}
.term-dots { display: flex; gap: 5px; flex: 0 0 auto; }
.term-dots i { width: 9px; height: 9px; border-radius: 50%; background: #2a3945; }
.term-dots i:nth-child(1) { background: #f87171; opacity: .65; }
.term-dots i:nth-child(2) { background: #fbbf24; opacity: .65; }
.term-dots i:nth-child(3) { background: #4ade80; opacity: .65; }
.term-session { color: #9fb2c1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.term-host { margin-left: auto; color: var(--faint); white-space: nowrap; }
.term-tools { display: flex; gap: 2px; margin-left: 8px; flex: 0 0 auto; }
.term-tools button {
  background: transparent;
  border: 0;
  color: var(--muted);
  font-family: var(--mono);
  font-size: 11px;
  padding: 3px 7px;
  border-radius: 5px;
  cursor: pointer;
}
.term-tools button:hover { background: rgba(255, 255, 255, .06); color: var(--text); }
#terminal { flex: 1 1 auto; min-height: 0; padding: 10px 12px; }
#terminal .xterm { height: 100%; }
#terminal .xterm-viewport { background: transparent !important; }
.keybar {
  flex: 0 0 auto;
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-top: 1px solid var(--line);
  background: rgba(10, 16, 22, .9);
}
.keybar button {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
  background: rgba(255, 255, 255, .03);
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 4px 8px;
  cursor: pointer;
}
.keybar button:hover { color: var(--accent); border-color: rgba(94, 234, 212, .25); }
.term-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(5, 9, 12, .82);
  backdrop-filter: blur(5px);
  -webkit-backdrop-filter: blur(5px);
  z-index: 5;
  text-align: center;
  padding: 24px;
}
.term-overlay h3 { margin: 0 0 6px; font-size: 16px; }
.term-overlay p { margin: 0 0 16px; color: var(--muted); font-size: 12.5px; max-width: 42ch; }
.term-hint { color: var(--faint); font-size: 11px; margin: 0; }
.term-shell:fullscreen { border-radius: 0; border: 0; }
.term-shell:fullscreen #terminal { padding: 14px; }
.term-shell.is-full { position: fixed; inset: 0; z-index: 100; border-radius: 0; border: 0; }
@media (max-width: 760px) {
  .term-main { width: 100%; padding: 12px; }
  .term-head h1 { font-size: 18px; }
  .term-head .lede { display: none; }
  .term-host { display: none; }
  .term-titlebar { font-size: 9.5px; gap: 8px; }
  .term-tools { margin-left: auto; }
  .keybar { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .keybar::-webkit-scrollbar { display: none; }
  .keybar button { flex: 0 0 auto; }
  .terminal-page .nav { display: none; }
  .terminal-page .topbar-inner { height: 58px; padding: 8px 0; flex-wrap: nowrap; }
  .terminal-page .brand small { display: none; }
}
`;

export function terminalPage(cfg) {
  const host = escapeHtml(cfg?.hostname || "ghoufrita");
  const head = `<link rel="stylesheet" href="${XTERM_CSS}" integrity="${SRI_CSS}" crossorigin="anonymous">`;
  const scripts = `
<script src="${XTERM_JS}" integrity="${SRI_JS}" crossorigin="anonymous"></script>
<script src="${XTERM_FIT}" integrity="${SRI_FIT}" crossorigin="anonymous"></script>
<script>${TERMINAL_SCRIPT}</script>`;

  const content = `
<main class="term-main">
  <div class="term-head">
    <div>
      <p class="eyebrow">Interactive PTY</p>
      <h1>Web terminal</h1>
      <p class="lede">A real root shell on ${host}, rendered by xterm.js.</p>
    </div>
    <div class="term-actions">
      <span class="status-pill" id="term-status"><i></i><span id="term-status-text">Connecting</span></span>
      <button class="btn ghost sm" id="btn-new" type="button">New shell</button>
      <button class="btn ghost sm" id="btn-full" type="button">Fullscreen</button>
    </div>
  </div>

  <div class="term-shell" id="term-shell">
    <div class="term-titlebar">
      <span class="term-dots"><i></i><i></i><i></i></span>
      <span class="term-session" id="term-session">web-…</span>
      <span class="term-host" id="term-title">root@${host} · PTY</span>
      <span class="term-tools">
        <button id="font-minus" type="button" title="Smaller font">A−</button>
        <button id="font-plus" type="button" title="Larger font">A+</button>
        <button id="btn-clear" type="button" title="Send Ctrl+L">Clear</button>
      </span>
    </div>
    <div id="terminal" aria-label="Interactive terminal"></div>
    <div class="keybar" aria-label="Terminal keys">
      <button type="button" data-key="ctrl-c">Ctrl+C</button>
      <button type="button" data-key="ctrl-d">Ctrl+D</button>
      <button type="button" data-key="tab">Tab</button>
      <button type="button" data-key="esc">Esc</button>
      <button type="button" data-key="up">↑</button>
      <button type="button" data-key="down">↓</button>
      <button type="button" data-key="left">←</button>
      <button type="button" data-key="right">→</button>
      <button type="button" data-key="ctrl-l">Ctrl+L</button>
    </div>
    <div class="term-overlay" id="term-overlay">
      <div>
        <h3 id="overlay-title">Connecting…</h3>
        <p id="overlay-text">Starting a PTY session on ${host}.</p>
        <button class="btn primary hidden" id="overlay-btn" type="button">New shell</button>
      </div>
    </div>
  </div>
  <p class="term-hint">Tip: use the key bar on touch devices. Sessions survive page reloads; “New shell” starts fresh. Scrollback and resize are live.</p>
</main>`;

  return layout({
    title: "Terminal",
    active: "terminal",
    bodyClass: "terminal-page",
    content,
    head,
    pageCss: TERMINAL_CSS,
    scripts,
  });
}
