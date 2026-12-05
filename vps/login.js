import { BASE_CSS, VERSION, escapeHtml } from "./styles.js";

const LOGIN_CSS = `
body.login-body {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px;
}
.login-card {
  position: relative;
  overflow: hidden;
  width: min(420px, 100%);
  background: linear-gradient(180deg, rgba(18, 27, 36, .96), rgba(9, 14, 20, .97));
  border: 1px solid var(--line-strong);
  border-radius: 20px;
  padding: 32px;
  box-shadow: 0 30px 90px rgba(0, 0, 0, .5), inset 0 1px 0 rgba(255, 255, 255, .04);
}
.login-card::before {
  content: "";
  position: absolute;
  width: 260px;
  height: 260px;
  top: -150px;
  right: -110px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(94, 234, 212, .18), transparent 70%);
  pointer-events: none;
}
.login-brand { display: flex; align-items: center; gap: 11px; margin-bottom: 28px; }
.login-brand .brand-mark {
  width: 40px;
  height: 40px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  font-family: var(--mono);
  font-size: 17px;
  font-weight: 700;
  color: var(--accent);
  background: linear-gradient(145deg, rgba(94, 234, 212, .18), rgba(96, 165, 250, .08));
  border: 1px solid rgba(94, 234, 212, .28);
}
.login-brand strong { display: block; font-size: 15px; line-height: 1.2; }
.login-brand small {
  display: block;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: .14em;
}
.login-card h1 { font-size: 25px; margin-bottom: 6px; }
.login-card .lede { margin-top: 0; font-size: 13px; }
.field { margin-top: 16px; }
.field label {
  display: block;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: .12em;
  color: var(--muted);
  font-family: var(--mono);
  margin-bottom: 7px;
}
.field input {
  width: 100%;
  padding: 12px 13px;
  border-radius: 10px;
  border: 1px solid var(--line-strong);
  background: rgba(5, 9, 13, .7);
  color: var(--text);
  font-size: 14px;
  outline: none;
  transition: border-color .18s, box-shadow .18s;
}
.field input:focus { border-color: rgba(94, 234, 212, .5); box-shadow: 0 0 0 3px rgba(94, 234, 212, .1); }
.pass-wrap { position: relative; }
.pass-wrap input { padding-right: 58px; }
.reveal {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: var(--mono);
  font-size: 10px;
  letter-spacing: .06em;
  text-transform: uppercase;
  cursor: pointer;
  padding: 6px;
  border-radius: 6px;
}
.reveal:hover { color: var(--accent); background: rgba(94, 234, 212, .08); }
.login-actions { margin-top: 22px; }
.login-actions .btn { width: 100%; padding: 11px; }
.login-error {
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: 9px;
  background: rgba(248, 113, 113, .08);
  border: 1px solid rgba(248, 113, 113, .2);
  color: #fecaca;
  font-size: 12.5px;
}
.login-foot {
  margin-top: 24px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: var(--faint);
  font-size: 11px;
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.login-note {
  margin-top: 14px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
}
`;

const LOGIN_SCRIPT = `
(function () {
  "use strict";
  var button = document.getElementById("reveal");
  var input = document.getElementById("password");
  if (!button || !input) return;
  button.addEventListener("click", function () {
    var showing = input.type === "text";
    input.type = showing ? "password" : "text";
    button.textContent = showing ? "Show" : "Hide";
    input.focus();
  });
})();
`;

export function loginPage({ next = "/", error = "", username = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#070b0e">
<meta name="robots" content="noindex, nofollow">
<title>Sign in · Ghoufy</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23070b0e'/%3E%3Ctext x='11' y='42' font-family='monospace' font-size='28' fill='%235eead4'%3E%3E_%3C/text%3E%3C/svg%3E">
<style>${BASE_CSS}${LOGIN_CSS}</style>
</head>
<body class="login-body">
  <main class="login-card">
    <div class="login-brand">
      <span class="brand-mark">&gt;_</span>
      <span><strong>Ghoufy</strong><small>vps console</small></span>
    </div>
    <h1>Sign in</h1>
    <p class="lede">Protected access to ghoufrita.</p>
    ${error ? `<div class="login-error" role="alert">${escapeHtml(error)}</div>` : ""}
    <form method="post" action="/login" autocomplete="on">
      <input type="hidden" name="next" value="${escapeHtml(next)}">
      <div class="field">
        <label for="username">Username</label>
        <input id="username" name="username" type="text" value="${escapeHtml(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
      </div>
      <div class="field">
        <label for="password">Password</label>
        <div class="pass-wrap">
          <input id="password" name="password" type="password" autocomplete="current-password" required>
          <button class="reveal" id="reveal" type="button">Show</button>
        </div>
      </div>
      <div class="login-actions">
        <button class="btn primary" type="submit">Sign in</button>
      </div>
    </form>
    <p class="login-note">Temporary credentials are provided separately. The username and password can be rotated from Cloudflare Worker secrets without changing code.</p>
    <div class="login-foot">
      <span>Ghoufy VPS · <span class="mono">v${VERSION}</span></span>
      <span class="mono">vps.ghoufrita.workers.dev</span>
    </div>
  </main>
<script>${LOGIN_SCRIPT}</script>
</body>
</html>`;
}
