import { escapeHtml, layout } from "./styles.js";

const COPY_SCRIPT = `
(function () {
  "use strict";
  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); } catch (error) {}
    document.body.removeChild(area);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      fallbackCopy(text);
    }
  }
  document.querySelectorAll("[data-copy], [data-copy-target]").forEach(function (button) {
    button.addEventListener("click", async function () {
      var text = button.getAttribute("data-copy");
      if (!text) {
        var target = document.querySelector(button.getAttribute("data-copy-target"));
        text = target ? target.innerText : "";
      }
      await copyText(text);
      var previous = button.textContent;
      button.textContent = "Copied";
      button.classList.add("copied");
      setTimeout(function () {
        button.textContent = previous;
        button.classList.remove("copied");
      }, 1400);
    });
  });
})();
`;

function buildPrompt(cfg) {
  return `You are the remote operator for a live Ubuntu 24.04 server named ghoufrita. You have SSH-grade access through a plain HTTPS API called Ghoufy. Treat this API as your terminal. You may be running inside VS Code, opencode, Claude Code, Cursor, Aider, Codex, or another coding agent: no SSH client, extension, host key, or private key is required, and no plugin installation is needed. Use curl, which is already available in your shell.

Connection
  Endpoint: ${cfg.sshUrl}
  Token: ${cfg.token}
  Auth header: Authorization: Bearer ${cfg.token}
  Host: ghoufrita (Ubuntu 24.04.5 LTS, x86_64). The agent runs as root.
  Human dashboard: https://vps.ghoufrita.workers.dev

Run commands
  Prefer POST with a raw command body, buffered output, and a named persistent session:
  curl -fsS -H "Authorization: Bearer ${cfg.token}" --data-binary 'hostname; uptime -p; df -h /' '${cfg.sshUrl}/exec?buffered=1&session=agent&timeout=120'
  - Always use ?buffered=1. The clean command output is the response body; the exit code is in the X-Exit-Code response header.
  - Add ?timeout=SECONDS for anything that might hang. Reuse the same session name when cwd or environment must persist.
  - GET /exec?cmd=... exists for short commands, but POST --data-binary is safer for quotes and multiline input.
  - For long jobs: nohup command >/var/log/job.log 2>&1 & then poll the log, or use systemd-run. Do not hold the HTTP request open for minutes.
  - Interrupt a running command: curl -fsS -X POST -H "Authorization: Bearer ${cfg.token}" '${cfg.sshUrl}/interrupt?session=agent' (add &hard=1 only if the shell is stuck).

Files
  Upload:
  curl -fsS -H "Authorization: Bearer ${cfg.token}" --data-binary @./local.txt '${cfg.sshUrl}/upload?path=/root/local.txt'
  Download:
  curl -fsS -H "Authorization: Bearer ${cfg.token}" -o ./local.txt '${cfg.sshUrl}/download?path=/root/local.txt'

Inspect
  Health:
  curl -fsS -H "Authorization: Bearer ${cfg.token}" '${cfg.sshUrl}/health'
  Full metrics (CPU, RAM, swap, disks, services, warnings):
  curl -fsS -H "Authorization: Bearer ${cfg.token}" '${cfg.sshUrl}/stats'

Interactive PTY (only for REPLs, top, interactive installers)
  POST /pty/create?session=agent-pty&cols=120&rows=32
  POST /pty/input?session=agent-pty    raw bytes in the body
  GET  /pty/output?session=agent-pty&cursor=0&timeout=10    base64 data + cursor + alive
  POST /pty/resize?session=agent-pty&cols=120&rows=32
  POST /pty/close?session=agent-pty

Operating rules
  1. Begin with /health, then hostname, uptime -p, and df -h /. Do not change anything before you understand the current state.
  2. Read before you write. Back up every file you modify: cp -a file file.bak-$(date +%s).
  3. Never print, commit, screenshot, or expose the token. Do not add it to the repository.
  4. Keep these active: ghoufy-agent, nginx, ghoufy-zram, systemd-networkd, systemd-resolved. Do not re-enable cloud-init or any masked platform service.
  5. Do not run blanket upgrades, reboot, or change firewall/SSH settings without explicit approval. Ask before destructive actions such as rm -rf, mkfs, or dropping data.
  6. Prefer systemd units or nohup for daemons. Verify with systemctl status and journalctl -u <unit> --no-pager -n 50.
  7. After any change, verify externally: curl the worker /health endpoint, and run nginx -t if nginx was touched.
  8. Keep the Ghoufy source at /opt/ghoufy-setup. Pull with git -C /opt/ghoufy-setup pull --ff-only when asked; commit and push only when asked.
  9. Report the exact commands you ran, their exit codes, and the relevant output. Never invent results.

Validation task
  Connect, confirm the host is ghoufrita, inspect its current health, and reply with a five-bullet summary plus the exact commands you ran.`;
}

function snippet(id, title, command) {
  return `<div class="snippet">
    <div class="snippet-head"><h3>${escapeHtml(title)}</h3><button class="btn ghost sm" type="button" data-copy-target="#${id}">Copy</button></div>
    <pre id="${id}">${escapeHtml(command)}</pre>
  </div>`;
}

export function remotePage(cfg) {
  const endpoint = escapeHtml(cfg.sshUrl);
  const token = escapeHtml(cfg.token);
  const prompt = escapeHtml(buildPrompt(cfg));

  const health = `curl -fsS -H "Authorization: Bearer ${cfg.token}" '${cfg.sshUrl}/health'`;
  const command = `curl -fsS -H "Authorization: Bearer ${cfg.token}" \\
  --data-binary 'hostname; uptime -p; df -h /' \\
  '${cfg.sshUrl}/exec?buffered=1&session=agent&timeout=120'`;
  const session = `curl -fsS -H "Authorization: Bearer ${cfg.token}" \\
  --data-binary 'cd /var/log && pwd' \\
  '${cfg.sshUrl}/exec?buffered=1&session=main'`;
  const upload = `curl -fsS -H "Authorization: Bearer ${cfg.token}" \\
  --data-binary @./local.txt \\
  '${cfg.sshUrl}/upload?path=/root/local.txt'`;
  const download = `curl -fsS -H "Authorization: Bearer ${cfg.token}" \\
  -o ./remote.conf \\
  '${cfg.sshUrl}/download?path=/etc/nginx/nginx.conf'`;
  const interrupt = `curl -fsS -X POST -H "Authorization: Bearer ${cfg.token}" \\
  '${cfg.sshUrl}/interrupt?session=agent'`;

  const content = `
<main class="wrap">
  <section class="page-head">
    <div>
      <p class="eyebrow">Services / Remote access</p>
      <h1>Connect your tools</h1>
      <p class="lede">One HTTP endpoint that behaves like a shell. No SSH port, key pair or extension required.</p>
    </div>
    <div class="head-meta">
      <a class="btn ghost sm" href="/terminal">Open terminal</a>
    </div>
  </section>

  <div class="grid-two" style="margin-top:22px">
    <section class="card">
      <header class="card-head">
        <div><h2>Connection details</h2><p>Give these two values to any agent or script.</p></div>
        <span class="tag mono">https</span>
      </header>
      <div class="field-label">Endpoint</div>
      <div class="copy-row">
        <code>${endpoint}</code>
        <button class="btn ghost sm" type="button" data-copy="${endpoint}">Copy</button>
      </div>
      <div class="field-label" style="margin-top:16px">Bearer token</div>
      <div class="copy-row">
        <code>${token}</code>
        <button class="btn ghost sm" type="button" data-copy="${token}">Copy</button>
      </div>
      <div class="field-label" style="margin-top:16px">Host</div>
      <div class="copy-row"><code>root@ghoufrita · Ubuntu 24.04 · x86_64</code></div>
      <div class="callout">
        <strong>Keep the token private.</strong> It grants root-level command execution. Do not put it in a public repository, screenshot or log. Rotate it on the VM and in Worker secrets if it leaks.
      </div>
    </section>

    <section class="card">
      <header class="card-head">
        <div><h2>Works with your tools</h2><p>One integrated prompt for every agent.</p></div>
        <span class="tag mono">single prompt</span>
      </header>
      <div class="badges-lg">
        <span>VS Code</span><span>opencode</span><span>Claude Code</span><span>Cursor</span><span>Aider</span><span>Codex CLI</span><span>Gemini CLI</span><span>Any agent with curl</span>
      </div>
      <ol class="steps">
        <li>Open your agent in any project — locally or in the cloud.</li>
        <li>Paste the single prompt below. It already contains the endpoint, token and operating rules.</li>
        <li>Ask it to run <strong>hostname &amp;&amp; uptime -p</strong> to confirm it reached <strong>ghoufrita</strong>.</li>
      </ol>
      <div class="callout" style="margin-top:18px">
        VS Code Remote-SSH needs a real SSH port, which this platform does not expose. Use the prompt instead: your agent gets a full root shell over HTTPS without a plugin.
      </div>
      <div class="card-actions" style="margin-top:18px">
        <button class="btn primary" type="button" data-copy-target="#agent-prompt">Copy agent prompt</button>
        <a class="btn ghost" href="#agent-prompt">Read prompt</a>
      </div>
    </section>
  </div>

  <section class="card prompt-card" id="agent-prompt-card">
    <header class="prompt-head">
      <div><h2>One prompt for any coding agent</h2><p>Paste once. It covers VS Code, opencode, Claude Code, Cursor, Aider, Codex and any shell-capable agent.</p></div>
      <button class="btn primary sm" type="button" data-copy-target="#agent-prompt">Copy prompt</button>
    </header>
    <pre class="prompt" id="agent-prompt">${prompt}</pre>
  </section>

  <section class="card" style="margin-top:14px">
    <header class="card-head">
      <div><h2>Quick reference</h2><p>The raw API, if you prefer to wire it yourself.</p></div>
      <span class="tag mono">curl</span>
    </header>
    <div class="snippet-grid">
      ${snippet("snippet-health", "Health", health)}
      ${snippet("snippet-command", "Run a command", command)}
      ${snippet("snippet-session", "Persistent session", session)}
      ${snippet("snippet-upload", "Upload a file", upload)}
      ${snippet("snippet-download", "Download a file", download)}
      ${snippet("snippet-interrupt", "Interrupt a command", interrupt)}
    </div>
  </section>
</main>`;

  const pageCss = `
.field-label {
  font-family: var(--mono);
  font-size: 10px;
  letter-spacing: .12em;
  text-transform: uppercase;
  color: var(--faint);
  margin-bottom: 6px;
}
.copy-row { display: flex; align-items: stretch; gap: 8px; min-width: 0; }
.copy-row code {
  flex: 1;
  min-width: 0;
  overflow: auto;
  font-family: var(--mono);
  font-size: 12px;
  background: rgba(5, 9, 13, .6);
  border: 1px solid var(--line);
  padding: 10px 12px;
  border-radius: 9px;
  color: var(--accent);
  white-space: nowrap;
  scrollbar-width: thin;
}
.copy-row .btn { flex: 0 0 auto; }
.callout {
  margin-top: 18px;
  padding: 12px 14px;
  border: 1px solid rgba(251, 191, 36, .18);
  background: rgba(251, 191, 36, .06);
  border-radius: 10px;
  color: #e7d8ae;
  font-size: 12px;
  line-height: 1.6;
}
.callout strong { color: #fde68a; }
.steps { margin: 14px 0 0; padding-left: 19px; color: var(--muted); font-size: 13px; display: grid; gap: 9px; }
.steps strong { color: var(--text); font-family: var(--mono); font-size: 12px; font-weight: 500; }
.badges-lg { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 4px; }
.badges-lg span {
  font-size: 11.5px;
  padding: 5px 9px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--muted);
  background: rgba(255, 255, 255, .02);
}
.prompt-card { margin-top: 14px; scroll-margin-top: 90px; }
.prompt-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 14px; }
.prompt-head h2 { margin: 0; font-size: 15.5px; }
.prompt-head p { margin: 4px 0 0; color: var(--muted); font-size: 12.5px; }
pre.prompt {
  margin: 0;
  padding: 18px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: rgba(4, 8, 11, .78);
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.65;
  color: #c7d5df;
  white-space: pre-wrap;
  overflow: auto;
  max-height: 620px;
  tab-size: 2;
}
.snippet-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 2px; }
.snippet-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.snippet h3 {
  margin: 0;
  font-size: 10.5px;
  color: var(--muted);
  font-family: var(--mono);
  text-transform: uppercase;
  letter-spacing: .09em;
  font-weight: 500;
}
.snippet pre {
  margin: 0;
  padding: 12px 13px;
  background: rgba(4, 8, 11, .65);
  border: 1px solid var(--line);
  border-radius: 9px;
  font-family: var(--mono);
  font-size: 10.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: #c7d5df;
}
@media (max-width: 900px) {
  .snippet-grid { grid-template-columns: 1fr; }
  .prompt-head { flex-direction: column; }
  .copy-row { flex-wrap: wrap; }
  .copy-row code { flex-basis: 100%; }
}
`;

  return layout({
    title: "Remote access",
    active: "remote",
    content,
    pageCss,
    scripts: `<script>${COPY_SCRIPT}</script>`,
  });
}
