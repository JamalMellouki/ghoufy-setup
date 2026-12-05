# Ghoufy Setup

SSH-like control of a single-port VM over plain HTTP(S), through Cloudflare Workers.
Includes a protected web console with a live dashboard, a real interactive terminal,
and the OpenCode V2 web workspace on the same signed-in session.

## Architecture

```
browser
  -> https://vps.ghoufrita.workers.dev        (Cloudflare Worker, cookie auth)
  -> dashboard / remote guide / xterm PTY
  -> https://app-6hxyk0u5l0.../ssh/...        (platform reverse proxy, port 18080)
  -> nginx :18080                             (single exposed port, path router)
  -> Ghoufy 127.0.0.1:18081                   (persistent shell, file transfer, PTY)

browser (shared console session)
  -> https://opencode.ghoufrita.workers.dev   (Cloudflare Worker, same cookie auth)
  -> https://app-.../ssh/opencode/...         (platform reverse proxy)
  -> nginx /ssh/opencode/                     (checks the Worker proxy token)
  -> OpenCode 127.0.0.1:4096                  (internal Basic auth injected by nginx)

curl / coding agents
  -> https://ssh.ghoufrita.workers.dev        (Cloudflare Worker, bearer auth)
  -> same nginx and agent path
```

The agent runs as root, keeps persistent bash sessions, streams command output, exposes file upload/download, and hosts real PTY sessions. OpenCode also runs on the VM as root. nginx is the only process listening on the public port.

## Web console

- URL: <https://vps.ghoufrita.workers.dev>
- Temporary username: `ghoufy`
- Temporary password: `ghoufy@me`

Pages:

| Page | Purpose |
| --- | --- |
| `/` | Live dashboard: status, uptime, CPU, RAM, swap, storage, network, services, health |
| `/remote` | SSH endpoint, token, and one integrated agent prompt for VS Code, opencode, Claude Code, Cursor, Aider, Codex, etc. |
| `/terminal` | Real interactive PTY shell rendered with xterm.js; resize, scrollback, reconnect |
| OpenCode ↗ | Full OpenCode V2 web UI at <https://opencode.ghoufrita.workers.dev>; no second password from this console |

The dashboard refreshes every 5 seconds from `/api/stats`. The terminal proxies `/api/pty/*` to the agent, which runs a genuine Linux PTY with `xterm-256color`.

### Deploy the console Worker

The console is a separate Worker in `vps/`:

```bash
cd vps
npx wrangler deploy --name vps
npx wrangler secret put GHOUFY_TOKEN      --name vps   # agent bearer token
npx wrangler secret put UI_USERNAME       --name vps
npx wrangler secret put UI_PASSWORD       --name vps
npx wrangler secret put UI_SESSION_SECRET --name vps   # openssl rand -hex 32
```

`vps/wrangler.toml` contains the non-secret `AGENT_URL`, `SSH_URL`, and `SESSION_COOKIE_DOMAIN` variables. The public URL is `https://vps.ghoufrita.workers.dev` when the `workers.dev` subdomain is `ghoufrita`.

The session cookie is scoped to `ghoufrita.workers.dev`, so the OpenCode Worker can validate the same sign-in.

### Deploy the OpenCode Worker

The OpenCode edge is a separate Worker in `opencode/`:

```bash
cd opencode
npx wrangler deploy --name opencode
npx wrangler secret put UI_SESSION_SECRET --name opencode   # same value as vps
npx wrangler secret put OPENCODE_TOKEN    --name opencode   # from /etc/ghoufy/opencode.env
```

After the VM installer creates `/etc/ghoufy/opencode.env`, copy its `GHOUFY_OPENCODE_TOKEN` value into the `opencode` Worker secret:

```bash
sudo sed -n 's/^GHOUFY_OPENCODE_TOKEN="\(.*\)"$/\1/p' /etc/ghoufy/opencode.env
```

`opencode/wrangler.toml` contains the non-secret upstream, console, and public URLs. Its public URL is <https://opencode.ghoufrita.workers.dev>.

## Install (one command)

```bash
curl -fsSL https://raw.githubusercontent.com/JamalMellouki/ghoufy-setup/main/bootstrap.sh | sudo env GHOUFY_TOKEN='ghoufy@me' bash
```

This installs git (if missing), clones the repo to `/opt/ghoufy-setup`, installs python3/nginx/curl, installs the standalone OpenCode V2 binary if needed, writes both systemd units, configures nginx on port 18080, and starts everything. OpenCode runs as `opencode.service` on `127.0.0.1:4096`.

Already root? Drop `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/JamalMellouki/ghoufy-setup/main/bootstrap.sh | env GHOUFY_TOKEN='ghoufy@me' bash
```

## Verify

```bash
export GHOUFY='https://ssh.ghoufrita.workers.dev'
export GHOUFY_TOKEN='ghoufy@me'

curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" "$GHOUFY/health"
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary 'uname -a' "$GHOUFY/exec?buffered=1"
```

## OpenCode web UI

- URL: <https://opencode.ghoufrita.workers.dev>
- Direct visit: redirects to the `vps` sign-in page, then returns to OpenCode.
- From the console: the shared session opens it immediately, with no OpenCode pairing code or password.

The server itself listens only on `127.0.0.1:4096`. nginx exposes it through `/ssh/opencode/`, but only when the request carries the random `X-Ghoufy-Opencode-Token` header injected by the OpenCode Worker. nginx then adds the server's Basic-auth header before proxying, so the OpenCode password never reaches the browser.

State and configuration live in:

| Path | Purpose |
| --- | --- |
| `/etc/ghoufy/opencode.env` | OpenCode server password and internal nginx proxy token (mode `600`) |
| `/root/.config/opencode` | Global OpenCode config |
| `/root/.local/share/opencode` | Sessions and local data |

Manage it with:

```bash
systemctl status opencode
journalctl -u opencode -f
```

## Usage

### Commands

Streamed output (default). The last line is `__GHOUFY_EXIT__:<code>`:

```bash
curl -N -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary 'apt-get update' "$GHOUFY/exec"
```

Buffered output (`X-Exit-Code` response header, clean body):

```bash
curl -sD - -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary 'systemctl status nginx --no-pager' \
  "$GHOUFY/exec?buffered=1"
```

Short GET form:

```bash
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" "$GHOUFY/exec?cmd=id"
```

### Persistent sessions

State (working directory, variables) is kept per session. Default session is `main`.

```bash
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary 'cd /var/log' "$GHOUFY/exec?buffered=1&session=main"
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary 'pwd' "$GHOUFY/exec?buffered=1&session=main"
```

```bash
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" -X POST "$GHOUFY/sessions?name=work"
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" "$GHOUFY/sessions"
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" -X DELETE "$GHOUFY/sessions?name=work"
```

### Upload / download

```bash
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" \
  --data-binary @local-file.txt "$GHOUFY/upload?path=/root/local-file.txt"

curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" \
  -o nginx.conf "$GHOUFY/download?path=/etc/nginx/nginx.conf"
```

Downloads support `Range` requests. Uploads accept any size (`client_max_body_size 0`).

### Interrupt a stuck command

```bash
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" -X POST "$GHOUFY/interrupt?session=main"
curl -s -H "Authorization: Bearer $GHOUFY_TOKEN" -X POST "$GHOUFY/interrupt?session=main&hard=1"
```

`hard=1` kills that session's shell; the next command starts a fresh one.

## Timeouts

No timeout is applied by default. Add `?timeout=SECONDS` to `/exec` if you want one; the response returns exit code `124` and attempts to interrupt the command.

## Security

- The dashboard and OpenCode both require the same signed session cookie; the SSH API needs `Authorization: Bearer ghoufy@me`.
- UI credentials and the session secret live in Cloudflare Worker secrets, not in code.
- The agent listens only on `127.0.0.1:18081`; OpenCode listens only on `127.0.0.1:4096`; nginx is the only public listener.
- nginx is configured for port `18080` with no body-size limit.
- Agent state is stored in `/etc/ghoufy/agent.env` (mode `600`, root only).
- OpenCode's server password and the nginx proxy token are stored in `/etc/ghoufy/opencode.env` (mode `600`, root only).
- The OpenCode Worker injects `X-Ghoufy-Opencode-Token`; the platform path rejects requests without it. The browser never receives the OpenCode password or the proxy token.
- The SSH Worker token is a Cloudflare secret binding named `GHOUFY_TOKEN`.
- The OpenCode edge token is a Cloudflare secret binding named `OPENCODE_TOKEN`.
- The public repo contains no Cloudflare or GitHub credentials.

`ghoufy@me` is deliberately simple and temporary. To rotate the SSH token, re-run the installer with a new `GHOUFY_TOKEN` **and** update the Worker secret:

```bash
cd /opt/ghoufy-setup
sudo env GHOUFY_TOKEN='new-strong-token' bash install.sh
cd worker
npx wrangler secret put GHOUFY_TOKEN   # paste the same new token
npx wrangler deploy
```

To change the dashboard username or password, update the `vps` Worker secrets — no code change or redeploy is needed:

```bash
cd /opt/ghoufy-setup/vps
npx wrangler secret put UI_USERNAME --name vps    # e.g. your-name
npx wrangler secret put UI_PASSWORD --name vps    # e.g. a long random password
npx wrangler secret put UI_SESSION_SECRET --name vps   # openssl rand -hex 32
```

Rotating `UI_SESSION_SECRET` signs everyone out of both the console and OpenCode immediately, because both Workers validate the same signed cookie. Set the new value on **both** Workers:

```bash
npx wrangler secret put UI_SESSION_SECRET --name vps
npx wrangler secret put UI_SESSION_SECRET --name opencode
```

To rotate the internal OpenCode proxy token, edit `/etc/ghoufy/opencode.env`, restart `opencode` and nginx, then update `OPENCODE_TOKEN` on the `opencode` Worker with `wrangler secret put`.

To rotate the OpenCode server password, change `OPENCODE_PASSWORD` in `/etc/ghoufy/opencode.env` and re-run `bash /opt/ghoufy-setup/install.sh`. The installer keeps the existing proxy token, re-renders nginx's Basic-auth header, and restarts the service.

If you also run the `ssh` Worker with a new agent token, update its `GHOUFY_TOKEN` secret the same way.

## Manage

```bash
systemctl status ghoufy-agent
systemctl status opencode
journalctl -u ghoufy-agent -f
journalctl -u opencode -f
nginx -t
tail -f /var/log/nginx/error.log
```

Uninstall:

```bash
sudo bash /opt/ghoufy-setup/uninstall.sh
```

## Repo layout

```
agent/ghoufy_agent.py       Python agent (stdlib only, shell + PTY + stats)
nginx/ghoufy.conf           Port-18080 router (agent + OpenCode)
systemd/ghoufy-agent.service
systemd/opencode.service
worker/worker.js            SSH Cloudflare Worker (bearer auth)
worker/wrangler.toml.example
vps/worker.js               Console Worker (cookie auth, dashboard, terminal proxy)
vps/styles.js               Shared console CSS and layout
vps/login.js                Login page
vps/dashboard.js            Live dashboard
vps/remote.js               Remote-access guide and one agent prompt
vps/terminal.js             xterm.js PTY client
vps/wrangler.toml           Console Worker config
opencode/worker.js          OpenCode edge Worker (shared cookie auth)
opencode/wrangler.toml      OpenCode Worker config
bootstrap.sh                Clone + run installer
install.sh                  Provision the VM
uninstall.sh
```
