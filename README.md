# Ghoufy Setup

SSH-like control of a single-port VM over plain HTTP(S), through a Cloudflare Worker.

## Architecture

```
curl
  -> https://ssh.ghoufrita.workers.dev        (Cloudflare Worker, bearer auth)
  -> https://app-6hxyk0u5l0.../ssh/...        (platform reverse proxy, port 18080)
  -> nginx :18080                             (single exposed port, path router)
  -> Ghoufy 127.0.0.1:18081                   (persistent shell + file transfer)
```

The agent runs as root, keeps persistent bash sessions, streams command output, and exposes file upload/download. nginx is the only process listening on the public port.

## Install (one command)

```bash
curl -fsSL https://raw.githubusercontent.com/JamalMellouki/ghoufy-setup/main/bootstrap.sh | sudo env GHOUFY_TOKEN='ghoufy@me' bash
```

This installs git (if missing), clones the repo to `/opt/ghoufy-setup`, installs python3/nginx/curl, writes the systemd unit, configures nginx on port 18080, and starts both services.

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

- Every request needs `Authorization: Bearer ghoufy@me`.
- The agent listens only on `127.0.0.1:18081`; nginx is the only public listener.
- nginx is configured for port `18080` with no body-size limit.
- Agent state is stored in `/etc/ghoufy/agent.env` (mode `600`, root only).
- The Worker token is a Cloudflare secret binding named `GHOUFY_TOKEN`.
- The public repo contains no secrets.

`ghoufy@me` is deliberately simple. To change it, re-run the installer with a new `GHOUFY_TOKEN` **and** update the Worker secret:

```bash
cd /opt/ghoufy-setup
sudo env GHOUFY_TOKEN='new-strong-token' bash install.sh
cd worker
npx wrangler secret put GHOUFY_TOKEN   # paste the same new token
npx wrangler deploy
```

## Manage

```bash
systemctl status ghoufy-agent
journalctl -u ghoufy-agent -f
nginx -t
tail -f /var/log/nginx/error.log
```

Uninstall:

```bash
sudo bash /opt/ghoufy-setup/uninstall.sh
```

## Repo layout

```
agent/ghoufy_agent.py       Python agent (stdlib only)
nginx/ghoufy.conf           Port-18080 router
systemd/ghoufy-agent.service
worker/worker.js            Cloudflare Worker edge
worker/wrangler.toml.example
bootstrap.sh                Clone + run installer
install.sh                  Provision the VM
uninstall.sh
```
