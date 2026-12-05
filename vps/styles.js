/**
 * Shared look-and-feel for the Ghoufy VPS console.
 * All markup is generated server-side; nothing here trusts agent data.
 */

export const VERSION = "1.0.0";

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23070b0e'/%3E%3Ctext x='11' y='42' font-family='monospace' font-size='28' fill='%235eead4'%3E%3E_%3C/text%3E%3C/svg%3E";

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value) {
  return String(value == null ? "" : value).replace(
    /[&<>"']/g,
    (character) => HTML_ESCAPES[character],
  );
}

export const BASE_CSS = `
:root {
  --bg: #060a0e;
  --bg-soft: #0a1016;
  --panel: rgba(14, 21, 29, .86);
  --panel-solid: #0e151d;
  --line: rgba(148, 177, 199, .14);
  --line-strong: rgba(148, 177, 199, .24);
  --text: #e8f0f5;
  --muted: #8ea1b1;
  --faint: #617485;
  --accent: #5eead4;
  --accent-2: #60a5fa;
  --accent-soft: rgba(94, 234, 212, .12);
  --good: #4ade80;
  --warn: #fbbf24;
  --bad: #f87171;
  --radius: 16px;
  --mono: ui-monospace, "SFMono-Regular", "Cascadia Code", "Roboto Mono", Menlo, Consolas, monospace;
  --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
* { box-sizing: border-box; }
html { color-scheme: dark; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--sans);
  font-size: 15px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  min-height: 100vh;
}
body::before {
  content: "";
  position: fixed;
  inset: 0;
  z-index: -2;
  background:
    radial-gradient(900px 500px at 8% -10%, rgba(45, 212, 191, .13), transparent 60%),
    radial-gradient(800px 450px at 100% 0%, rgba(59, 130, 246, .12), transparent 55%),
    linear-gradient(180deg, #071016 0%, #060a0e 55%);
}
body::after {
  content: "";
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  opacity: .22;
  background-image:
    linear-gradient(rgba(148, 177, 199, .06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(148, 177, 199, .06) 1px, transparent 1px);
  background-size: 64px 64px;
  -webkit-mask-image: radial-gradient(ellipse 80% 50% at 50% 0%, #000 30%, transparent 75%);
  mask-image: radial-gradient(ellipse 80% 50% at 50% 0%, #000 30%, transparent 75%);
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; text-underline-offset: 3px; }
button, input { font: inherit; }
.hidden { display: none !important; }
.mono { font-family: var(--mono); }
.muted { color: var(--muted); }
.wrap { width: min(1240px, calc(100% - 40px)); margin: 0 auto; }

.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  background: rgba(6, 10, 14, .74);
  border-bottom: 1px solid var(--line);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}
.topbar-inner {
  display: flex;
  align-items: center;
  gap: 26px;
  height: 68px;
}
.brand { display: flex; align-items: center; gap: 11px; color: var(--text); }
.brand:hover { text-decoration: none; }
.brand-mark {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  font-family: var(--mono);
  font-size: 17px;
  font-weight: 700;
  color: var(--accent);
  background: linear-gradient(145deg, rgba(94, 234, 212, .18), rgba(96, 165, 250, .08));
  border: 1px solid rgba(94, 234, 212, .28);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08), 0 0 24px rgba(94, 234, 212, .08);
}
.brand strong { display: block; font-size: 15px; letter-spacing: -.01em; line-height: 1.2; }
.brand small {
  display: block;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: .14em;
}
.nav { display: flex; gap: 4px; margin-left: 8px; }
.nav a {
  color: var(--muted);
  padding: 8px 12px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 550;
  border: 1px solid transparent;
}
.nav a:hover { color: var(--text); background: rgba(255, 255, 255, .04); text-decoration: none; }
.nav a.active {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: rgba(94, 234, 212, .16);
}
.top-right { margin-left: auto; display: flex; align-items: center; gap: 10px; }
.inline { display: inline; margin: 0; }
.live {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: .1em;
}
.live i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--good);
  box-shadow: 0 0 0 4px rgba(74, 222, 128, .1);
  animation: pulse 2.4s infinite;
}
.live.off i { background: var(--bad); box-shadow: 0 0 0 4px rgba(248, 113, 113, .1); animation: none; }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 14px;
  border-radius: 10px;
  border: 1px solid var(--line-strong);
  background: rgba(255, 255, 255, .03);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background .18s, border-color .18s, color .18s, filter .18s;
  white-space: nowrap;
}
.btn:hover { border-color: rgba(94, 234, 212, .35); background: rgba(94, 234, 212, .08); color: var(--accent); text-decoration: none; }
.btn.primary {
  background: linear-gradient(180deg, #5eead4, #2dd4bf);
  color: #04211d;
  border-color: transparent;
  box-shadow: 0 6px 24px rgba(45, 212, 191, .2);
}
.btn.primary:hover { filter: brightness(1.05); color: #04211d; }
.btn.ghost { background: transparent; }
.btn.sm { padding: 7px 11px; font-size: 12px; }
.btn.copied { color: var(--good); border-color: rgba(74, 222, 128, .35); }

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding: 34px 0 8px;
}
.eyebrow {
  margin: 0 0 7px;
  font-family: var(--mono);
  color: var(--accent);
  font-size: 10.5px;
  letter-spacing: .16em;
  text-transform: uppercase;
}
h1 {
  margin: 0;
  font-size: clamp(26px, 3.4vw, 36px);
  letter-spacing: -.035em;
  line-height: 1.12;
  font-weight: 650;
}
.lede { color: var(--muted); margin: 8px 0 0; font-size: 13.5px; }
.head-meta { display: flex; align-items: center; gap: 10px; padding-bottom: 4px; }
.foot {
  width: min(1240px, calc(100% - 40px));
  margin: 34px auto 0;
  padding: 28px 0 40px;
  color: var(--faint);
  font-size: 11.5px;
  display: flex;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  border-top: 1px solid var(--line);
}

.card {
  background: linear-gradient(180deg, rgba(17, 25, 34, .88), rgba(11, 17, 23, .9));
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 22px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .03), 0 16px 40px rgba(0, 0, 0, .22);
  min-width: 0;
}
.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}
.card h2 { margin: 0; font-size: 15.5px; letter-spacing: -.01em; }
.card-head p { margin: 3px 0 0; color: var(--muted); font-size: 12.5px; }
.tag {
  font-family: var(--mono);
  font-size: 10px;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 3px 7px;
  white-space: nowrap;
}

.progress { height: 7px; border-radius: 99px; background: rgba(148, 177, 199, .12); overflow: hidden; }
.progress > span {
  display: block;
  height: 100%;
  width: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, #2dd4bf, #60a5fa);
  transition: width .5s ease, background .3s;
}
.progress > span.warn { background: linear-gradient(90deg, #fbbf24, #f59e0b); }
.progress > span.bad { background: linear-gradient(90deg, #f87171, #ef4444); }

.stats-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; margin: 22px 0; }
.stat {
  background: linear-gradient(180deg, rgba(17, 25, 34, .8), rgba(11, 17, 23, .85));
  border: 1px solid var(--line);
  border-radius: 13px;
  padding: 15px 16px 14px;
  min-width: 0;
}
.stat-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--muted);
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: .1em;
  font-family: var(--mono);
}
.stat-value {
  font-family: var(--mono);
  font-size: 23px;
  font-weight: 600;
  letter-spacing: -.03em;
  margin-top: 7px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stat-sub {
  color: var(--muted);
  font-size: 11.5px;
  margin-top: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stat .progress.thin { height: 4px; margin-top: 13px; }
.value-good { color: var(--good); }
.value-warn { color: var(--warn); }
.value-bad { color: var(--bad); }
.micro-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.micro-dot.ok { background: var(--good); box-shadow: 0 0 0 3px rgba(74, 222, 128, .1); }
.micro-dot.warn { background: var(--warn); box-shadow: 0 0 0 3px rgba(251, 191, 36, .1); }
.micro-dot.bad { background: var(--bad); box-shadow: 0 0 0 3px rgba(248, 113, 113, .1); }

.grid-main { display: grid; grid-template-columns: 1.15fr .85fr; gap: 14px; margin-bottom: 14px; }
.grid-two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }

.resource + .resource { margin-top: 20px; padding-top: 20px; border-top: 1px solid var(--line); }
.res-head { display: flex; justify-content: space-between; gap: 14px; font-size: 13px; }
.res-head span { color: var(--muted); font-weight: 500; }
.res-head strong { font-family: var(--mono); font-size: 13.5px; }
.resource .progress { margin-top: 9px; }
.res-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 7px;
  color: var(--faint);
  font-size: 11.5px;
  font-family: var(--mono);
}
.res-note { color: var(--faint); font-size: 11px; margin: 7px 0 0; overflow-wrap: anywhere; }

.kv { display: grid; gap: 0; margin: 0; }
.kv > div {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  padding: 9px 0;
  border-bottom: 1px dashed rgba(148, 177, 199, .1);
}
.kv > div:last-child { border-bottom: 0; }
.kv dt { color: var(--muted); font-size: 12.5px; flex: 0 0 auto; }
.kv dd {
  margin: 0;
  text-align: right;
  font-family: var(--mono);
  font-size: 12px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 16px; }
.chip {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
  border: 1px solid var(--line);
  background: rgba(255, 255, 255, .02);
  padding: 5px 9px;
  border-radius: 7px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip.accent { color: var(--accent); border-color: rgba(94, 234, 212, .2); background: var(--accent-soft); }

.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th {
  text-align: left;
  color: var(--faint);
  font-weight: 500;
  font-family: var(--mono);
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: .1em;
  padding: 0 12px 10px 0;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
td { padding: 11px 12px 11px 0; border-bottom: 1px solid rgba(148, 177, 199, .07); vertical-align: middle; }
td.mono { font-family: var(--mono); }
tr:last-child td { border-bottom: 0; }
.usage-cell { min-width: 120px; }
.mini-bar { display: flex; align-items: center; gap: 9px; }
.mini-bar .progress { width: 64px; height: 5px; flex: 0 0 auto; }

.service-list { display: grid; gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: 11px; overflow: hidden; }
.service-row { display: flex; align-items: center; gap: 12px; padding: 11px 13px; background: var(--panel-solid); min-width: 0; }
.service-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: 0 0 auto; }
.service-dot.ok { background: var(--good); box-shadow: 0 0 0 3px rgba(74, 222, 128, .1); }
.service-dot.bad { background: var(--bad); box-shadow: 0 0 0 3px rgba(248, 113, 113, .1); }
.service-name { font-family: var(--mono); font-size: 12px; white-space: nowrap; }
.service-desc {
  color: var(--faint);
  font-size: 11px;
  margin-left: auto;
  text-align: right;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.badge {
  font-family: var(--mono);
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: .08em;
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid var(--line);
  color: var(--muted);
  white-space: nowrap;
}
.badge.ok { color: var(--good); border-color: rgba(74, 222, 128, .22); background: rgba(74, 222, 128, .08); }
.badge.bad { color: var(--bad); border-color: rgba(248, 113, 113, .22); background: rgba(248, 113, 113, .08); }

details.more { margin-top: 14px; }
details.more summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 12px;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 8px;
}
details.more summary::-webkit-details-marker { display: none; }
details.more summary::before { content: "+"; font-family: var(--mono); color: var(--accent); }
details.more[open] summary::before { content: "\\2212"; }
.run-list { margin-top: 12px; max-height: 230px; overflow: auto; display: grid; gap: 4px; }
.run-item {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
  padding: 5px 0;
  border-bottom: 1px dashed rgba(148, 177, 199, .08);
}
.run-item span:last-child { color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.check { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px dashed rgba(148, 177, 199, .1); font-size: 12.5px; }
.check:last-child { border: 0; }
.check-mark {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  font-size: 10px;
  font-family: var(--mono);
  flex: 0 0 auto;
}
.check-mark.ok { color: var(--good); background: rgba(74, 222, 128, .1); }
.check-mark.bad { color: var(--bad); background: rgba(248, 113, 113, .1); }
.check-label { color: var(--muted); }
.check strong { margin-left: auto; font-family: var(--mono); font-size: 11.5px; font-weight: 500; }

.banner {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  border-radius: 12px;
  padding: 13px 16px;
  font-size: 13px;
  margin: 18px 0;
  border: 1px solid;
}
.banner.warn { color: #fde68a; background: rgba(251, 191, 36, .07); border-color: rgba(251, 191, 36, .2); }
.banner.bad { color: #fecaca; background: rgba(248, 113, 113, .07); border-color: rgba(248, 113, 113, .2); }
.banner ul { margin: 4px 0 0; padding-left: 18px; }

.section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; padding: 26px 0 14px; }
.section-head .eyebrow { margin-bottom: 3px; }
.section-head h2 { margin: 0; font-size: 20px; letter-spacing: -.02em; }

.service-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
.service-card {
  position: relative;
  overflow: hidden;
  background: linear-gradient(150deg, rgba(20, 31, 41, .94), rgba(10, 16, 22, .96));
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 24px;
}
.service-card::after {
  content: "";
  position: absolute;
  width: 220px;
  height: 220px;
  right: -80px;
  top: -100px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(94, 234, 212, .12), transparent 70%);
  pointer-events: none;
}
.service-card.accent { border-color: rgba(94, 234, 212, .22); }
.service-icon {
  width: 40px;
  height: 40px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(94, 234, 212, .18);
  background: rgba(94, 234, 212, .07);
  color: var(--accent);
  margin-bottom: 16px;
  font-family: var(--mono);
  font-size: 16px;
}
.service-card h3 { margin: 0 0 6px; font-size: 17px; letter-spacing: -.015em; }
.service-card p { color: var(--muted); font-size: 13px; margin: 0 0 18px; max-width: 48ch; }
.mini-endpoint {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--accent);
  background: rgba(94, 234, 212, .06);
  border: 1px solid rgba(94, 234, 212, .14);
  padding: 6px 10px;
  border-radius: 7px;
  margin-bottom: 16px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tool-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 22px; }
.tool-badges span {
  font-size: 10.5px;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 3px 7px;
}
.card-actions { display: flex; gap: 8px; flex-wrap: wrap; }

@media (max-width: 1100px) {
  .stats-grid { grid-template-columns: repeat(3, 1fr); }
}
@media (max-width: 980px) {
  .grid-main, .grid-two { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .wrap, .foot { width: calc(100% - 24px); }
  .topbar-inner { height: auto; padding: 12px 0; flex-wrap: wrap; gap: 10px 16px; }
  .brand-mark { width: 34px; height: 34px; }
  .nav { order: 3; width: 100%; overflow-x: auto; margin: 0; padding-bottom: 2px; }
  .nav a { padding: 7px 10px; font-size: 12.5px; }
  .top-right { margin-left: auto; }
  .live { display: none; }
  .page-head { padding-top: 24px; flex-direction: column; align-items: flex-start; gap: 12px; }
  .head-meta { padding: 0; }
  .card { padding: 18px; border-radius: 14px; }
  .stats-grid { grid-template-columns: repeat(2, 1fr); }
  .stat-value { font-size: 20px; }
  .service-cards { grid-template-columns: 1fr; }
  .service-card { padding: 20px; }
  .service-desc { display: none; }
  .section-head { padding-top: 20px; }
}
`;

function navLink(href, label, key, active, external = false) {
  const className = key === active ? ' class="active"' : "";
  const attributes = external ? ' target="_blank" rel="noreferrer"' : "";
  return `<a href="${href}"${className}${attributes}>${label}</a>`;
}

export function layout({
  title,
  active = "",
  content,
  bodyClass = "",
  head = "",
  pageCss = "",
  scripts = "",
}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#070b0e">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} · Ghoufy</title>
<link rel="icon" href="${FAVICON}">
${head}
<style>${BASE_CSS}${pageCss}</style>
</head>
<body class="${escapeHtml(bodyClass)}">
<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="brand" href="/">
      <span class="brand-mark">&gt;_</span>
      <span><strong>Ghoufy</strong><small>vps console</small></span>
    </a>
    <nav class="nav" aria-label="Main">
      ${navLink("/", "Dashboard", "dashboard", active)}
      ${navLink("/remote", "Remote access", "remote", active)}
      ${navLink("/terminal", "Terminal", "terminal", active)}
      ${navLink("https://opencode.ghoufrita.workers.dev", "OpenCode ↗", "opencode", active, true)}
    </nav>
    <div class="top-right">
      <span class="live" id="edge-live"><i></i><span id="edge-live-text">Live</span></span>
      <form class="inline" method="post" action="/logout">
        <button class="btn ghost sm" type="submit">Sign out</button>
      </form>
    </div>
  </div>
</header>
${content}
<footer class="foot">
  <span>Ghoufy VPS · <span class="mono">v${VERSION}</span></span>
  <span class="mono">vps.ghoufrita.workers.dev</span>
</footer>
${scripts}
</body>
</html>`;
}
