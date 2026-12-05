#!/usr/bin/env bash
# Ghoufy setup installer.
# Installs the SSH-over-HTTP agent behind nginx on the single public port.
set -Eeuo pipefail

TOKEN="${GHOUFY_TOKEN:-ghoufy@me}"
AGENT_PORT="${GHOUFY_AGENT_PORT:-18081}"
PUBLIC_PORT="${GHOUFY_PUBLIC_PORT:-18080}"
INSTALL_DIR="${GHOUFY_INSTALL_DIR:-/opt/ghoufy-setup}"
CONFIG_DIR="${GHOUFY_CONFIG_DIR:-/etc/ghoufy}"
AGENT_HOME="${GHOUFY_HOME:-/root}"
PUBLIC_URL="${GHOUFY_PUBLIC_URL:-https://app-6hxyk0u5l0.ca-central-2.artificiallabs.net}"
WORKER_URL="${GHOUFY_WORKER_URL:-https://ssh.ghoufrita.workers.dev}"

OPENCODE_PORT="${GHOUFY_OPENCODE_PORT:-4096}"
OPENCODE_HOME="${GHOUFY_OPENCODE_HOME:-/root}"
OPENCODE_BIN="${GHOUFY_OPENCODE_BIN:-/usr/local/bin/opencode}"
OPENCODE_PUBLIC_HOST="${GHOUFY_OPENCODE_PUBLIC_HOST:-opencode.ghoufrita.workers.dev}"
OPENCODE_PUBLIC_ORIGIN="https://$OPENCODE_PUBLIC_HOST"
OPENCODE_DOWNLOAD="${GHOUFY_OPENCODE_DOWNLOAD:-}"
OPENCODE_CONFIG="$CONFIG_DIR/opencode.env"
OPENCODE_PASSWORD="${GHOUFY_OPENCODE_PASSWORD:-}"
OPENCODE_PROXY_TOKEN="${GHOUFY_OPENCODE_PROXY_TOKEN:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_SRC="$SCRIPT_DIR/agent/ghoufy_agent.py"
NGINX_SRC="$SCRIPT_DIR/nginx/ghoufy.conf"
UNIT_SRC="$SCRIPT_DIR/systemd/ghoufy-agent.service"
OPENCODE_UNIT_SRC="$SCRIPT_DIR/systemd/opencode.service"

say() { printf '\033[1;36m[ghoufy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[ghoufy]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[ghoufy]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run as root: sudo bash install.sh"
[ -n "$TOKEN" ] || die "GHOUFY_TOKEN cannot be empty"
[ -f "$AGENT_SRC" ] || die "Missing $AGENT_SRC - clone the repo and run install.sh"
[ -f "$NGINX_SRC" ] || die "Missing $NGINX_SRC"
[ -f "$UNIT_SRC" ] || die "Missing $UNIT_SRC"
[ -f "$OPENCODE_UNIT_SRC" ] || die "Missing $OPENCODE_UNIT_SRC"

if ! printf '%s' "$TOKEN" | grep -Eq '^[A-Za-z0-9._~@%+:/=-]+$'; then
  die "GHOUFY_TOKEN contains unsupported characters (allowed: A-Z a-z 0-9 . _ ~ @ % + : / = -)"
fi

install_packages() {
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get -o DPkg::Lock::Timeout=300 update -y
    apt-get -o DPkg::Lock::Timeout=300 install -y python3 nginx curl ca-certificates
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y python3 nginx curl ca-certificates
  elif command -v yum >/dev/null 2>&1; then
    yum install -y python3 nginx curl ca-certificates
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache python3 nginx curl ca-certificates
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --noconfirm python nginx curl ca-certificates
  else
    die "Unsupported package manager. Install python3, nginx and curl manually."
  fi
}

say "Installing python3, nginx and curl..."
install_packages

PYTHON_BIN="$(command -v python3 || true)"
NGINX_BIN="$(command -v nginx || true)"
[ -n "$PYTHON_BIN" ] || die "python3 not found"
[ -n "$NGINX_BIN" ] || die "nginx not found"

install_opencode_binary() {
  if [ -x "$OPENCODE_BIN" ]; then
    say "OpenCode already installed: $("$OPENCODE_BIN" --version 2>/dev/null || echo present)"
    return 0
  fi

  local arch url tmp
  case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) die "Unsupported architecture for OpenCode: $(uname -m)" ;;
  esac
  url="${OPENCODE_DOWNLOAD:-https://opencode.ai/update/api/latest/cli/opencode/opencode-linux-$arch.tar.gz}"

  say "Downloading OpenCode from $url"
  tmp="$(mktemp -d)"
  if ! curl -fsSL --retry 3 --retry-delay 2 -o "$tmp/opencode.tar.gz" "$url"; then
    rm -rf "$tmp"
    die "Could not download OpenCode"
  fi
  if ! tar xzf "$tmp/opencode.tar.gz" -C "$tmp"; then
    rm -rf "$tmp"
    die "Could not extract the OpenCode archive"
  fi
  [ -f "$tmp/opencode" ] || {
    rm -rf "$tmp"
    die "The OpenCode archive did not contain the opencode binary"
  }
  install -m 0755 "$tmp/opencode" "$OPENCODE_BIN"
  rm -rf "$tmp"
  "$OPENCODE_BIN" --version >/dev/null 2>&1 || die "OpenCode did not start"
  say "Installed OpenCode $("$OPENCODE_BIN" --version)"
}

load_opencode_settings() {
  local file_pass="" file_token=""
  if [ -f "$OPENCODE_CONFIG" ]; then
    file_pass="$(sed -n 's/^OPENCODE_PASSWORD="\(.*\)"$/\1/p' "$OPENCODE_CONFIG" | head -n 1)"
    file_token="$(sed -n 's/^GHOUFY_OPENCODE_TOKEN="\(.*\)"$/\1/p' "$OPENCODE_CONFIG" | head -n 1)"
    [ -n "$OPENCODE_PASSWORD" ] || OPENCODE_PASSWORD="$file_pass"
    [ -n "$OPENCODE_PROXY_TOKEN" ] || OPENCODE_PROXY_TOKEN="$file_token"
  fi
  [ -n "$OPENCODE_PASSWORD" ] || OPENCODE_PASSWORD="$("$PYTHON_BIN" -c 'import secrets; print(secrets.token_hex(24))')"
  [ -n "$OPENCODE_PROXY_TOKEN" ] || OPENCODE_PROXY_TOKEN="$("$PYTHON_BIN" -c 'import secrets; print(secrets.token_hex(24))')"

  if ! printf '%s' "$OPENCODE_PASSWORD" | grep -Eq '^[A-Za-z0-9._~@%+:/=-]+$'; then
    die "GHOUFY_OPENCODE_PASSWORD contains unsupported characters"
  fi
  if ! printf '%s' "$OPENCODE_PROXY_TOKEN" | grep -Eq '^[A-Za-z0-9._~@%+:/=-]+$'; then
    die "GHOUFY_OPENCODE_PROXY_TOKEN contains unsupported characters"
  fi
}

say "Installing agent to $INSTALL_DIR"
install -d -m 0755 "$INSTALL_DIR"
install -m 0755 "$AGENT_SRC" "$INSTALL_DIR/ghoufy_agent.py"

say "Writing $CONFIG_DIR/agent.env"
install -d -m 0700 "$CONFIG_DIR"
umask 077
cat > "$CONFIG_DIR/agent.env" <<EOF
GHOUFY_TOKEN="$TOKEN"
GHOUFY_HOST=127.0.0.1
GHOUFY_PORT=$AGENT_PORT
GHOUFY_HOME=$AGENT_HOME
GHOUFY_SHELL=/bin/bash
EOF
chmod 600 "$CONFIG_DIR/agent.env"

HAVE_SYSTEMD=0
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  HAVE_SYSTEMD=1
fi

if [ "$HAVE_SYSTEMD" -eq 1 ]; then
  say "Installing systemd unit"
  sed -e "s|__PYTHON__|$PYTHON_BIN|g" \
      -e "s|__AGENT__|$INSTALL_DIR/ghoufy_agent.py|g" \
      "$UNIT_SRC" > /etc/systemd/system/ghoufy-agent.service
  systemctl daemon-reload
  systemctl enable ghoufy-agent.service >/dev/null 2>&1 || true
  systemctl restart ghoufy-agent.service
else
  warn "systemd not detected; starting agent with nohup"
  if [ -f /run/ghoufy-agent.pid ]; then
    kill "$(cat /run/ghoufy-agent.pid)" 2>/dev/null || true
  fi
  GHOUFY_TOKEN="$TOKEN" GHOUFY_HOST=127.0.0.1 GHOUFY_PORT="$AGENT_PORT" \
  GHOUFY_HOME="$AGENT_HOME" GHOUFY_SHELL=/bin/bash \
    nohup "$PYTHON_BIN" "$INSTALL_DIR/ghoufy_agent.py" >> /var/log/ghoufy-agent.log 2>&1 &
  echo $! > /run/ghoufy-agent.pid
fi

install_opencode_binary
load_opencode_settings

say "Writing $OPENCODE_CONFIG"
cat > "$OPENCODE_CONFIG" <<EOF
OPENCODE_PASSWORD="$OPENCODE_PASSWORD"
GHOUFY_OPENCODE_TOKEN="$OPENCODE_PROXY_TOKEN"
EOF
chmod 600 "$OPENCODE_CONFIG"
install -d -m 0755 "$OPENCODE_HOME"

if [ "$HAVE_SYSTEMD" -eq 1 ]; then
  say "Installing OpenCode systemd unit"
  sed -e "s|__OPENCODE_BIN__|$OPENCODE_BIN|g" \
      -e "s|__OPENCODE_PORT__|$OPENCODE_PORT|g" \
      -e "s|__OPENCODE_HOME__|$OPENCODE_HOME|g" \
      "$OPENCODE_UNIT_SRC" > /etc/systemd/system/opencode.service
  systemctl daemon-reload
  systemctl enable opencode.service >/dev/null 2>&1 || true
  systemctl restart opencode.service
else
  warn "systemd not detected; starting OpenCode with nohup"
  if [ -f /run/opencode.pid ]; then
    kill "$(cat /run/opencode.pid)" 2>/dev/null || true
  fi
  OPENCODE_PASSWORD="$OPENCODE_PASSWORD" \
  GHOUFY_OPENCODE_TOKEN="$OPENCODE_PROXY_TOKEN" \
  HOME="$OPENCODE_HOME" OPENCODE_DISABLE_AUTOUPDATE=1 \
    nohup "$OPENCODE_BIN" serve --hostname 127.0.0.1 --port "$OPENCODE_PORT" \
    >> /var/log/opencode.log 2>&1 &
  echo $! > /run/opencode.pid
fi

say "Configuring nginx on port $PUBLIC_PORT"
OPENCODE_BASIC="$(printf 'opencode:%s' "$OPENCODE_PASSWORD" | base64 | tr -d '\n')"
render_nginx() {
  sed -e "s|__PUBLIC_PORT__|$PUBLIC_PORT|g" \
      -e "s|__AGENT_PORT__|$AGENT_PORT|g" \
      -e "s|__OPENCODE_PORT__|$OPENCODE_PORT|g" \
      -e "s|__OPENCODE_HOST__|$OPENCODE_PUBLIC_HOST|g" \
      -e "s|__OPENCODE_ORIGIN__|$OPENCODE_PUBLIC_ORIGIN|g" \
      -e "s|__OPENCODE_PROXY_TOKEN__|$OPENCODE_PROXY_TOKEN|g" \
      -e "s|__OPENCODE_BASIC__|$OPENCODE_BASIC|g" \
      "$NGINX_SRC" > "$1"
}

NGINX_CONF=""
if [ -d /etc/nginx/sites-available ]; then
  NGINX_CONF=/etc/nginx/sites-available/ghoufy.conf
  render_nginx "$NGINX_CONF"
  mkdir -p /etc/nginx/sites-enabled
  ln -sfn "$NGINX_CONF" /etc/nginx/sites-enabled/ghoufy.conf
else
  NGINX_CONF=/etc/nginx/conf.d/ghoufy.conf
  render_nginx "$NGINX_CONF"
fi

if command -v getenforce >/dev/null 2>&1 && [ "$(getenforce)" = "Enforcing" ]; then
  say "SELinux is enforcing; allowing nginx network connections"
  setsebool -P httpd_can_network_connect 1 2>/dev/null || warn "setsebool failed; check SELinux if nginx cannot reach the agent"
fi

if "$NGINX_BIN" -t; then
  :
else
  die "nginx configuration test failed; see the error above"
fi

if [ "$HAVE_SYSTEMD" -eq 1 ]; then
  systemctl enable nginx >/dev/null 2>&1 || true
  systemctl start nginx 2>/dev/null || true
  systemctl reload nginx 2>/dev/null || systemctl restart nginx
else
  "$NGINX_BIN" -s reload 2>/dev/null || "$NGINX_BIN"
fi

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  say "Opening $PUBLIC_PORT/tcp with ufw"
  ufw allow "$PUBLIC_PORT/tcp" >/dev/null 2>&1 || true
fi
if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  say "Opening $PUBLIC_PORT/tcp with firewalld"
  firewall-cmd --permanent --add-port="$PUBLIC_PORT/tcp" >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
fi

say "Waiting for the agent..."
AGENT_OK=0
for _ in $(seq 1 40); do
  if curl -fsS -H "Authorization: Bearer $TOKEN" \
      "http://127.0.0.1:$AGENT_PORT/health" >/dev/null 2>&1; then
    AGENT_OK=1
    break
  fi
  sleep 0.5
done
if [ "$AGENT_OK" -ne 1 ]; then
  if [ "$HAVE_SYSTEMD" -eq 1 ]; then
    systemctl status ghoufy-agent.service --no-pager || true
    journalctl -u ghoufy-agent.service -n 30 --no-pager || true
  else
    tail -n 30 /var/log/ghoufy-agent.log || true
  fi
  die "Agent did not become healthy on 127.0.0.1:$AGENT_PORT"
fi

say "Waiting for OpenCode..."
OPENCODE_OK=0
for _ in $(seq 1 60); do
  if curl -fsS -u "opencode:$OPENCODE_PASSWORD" \
      "http://127.0.0.1:$OPENCODE_PORT/api/info" >/dev/null 2>&1; then
    OPENCODE_OK=1
    break
  fi
  sleep 0.5
done
if [ "$OPENCODE_OK" -ne 1 ]; then
  if [ "$HAVE_SYSTEMD" -eq 1 ]; then
    systemctl status opencode.service --no-pager || true
    journalctl -u opencode.service -n 40 --no-pager || true
  else
    tail -n 40 /var/log/opencode.log || true
  fi
  die "OpenCode did not become healthy on 127.0.0.1:$OPENCODE_PORT"
fi

say "Testing nginx route..."
NGINX_OK=0
for _ in $(seq 1 20); do
  if curl -fsS -H "Authorization: Bearer $TOKEN" \
      "http://127.0.0.1:$PUBLIC_PORT/ssh/health" >/dev/null 2>&1; then
    NGINX_OK=1
    break
  fi
  sleep 0.5
done
if [ "$NGINX_OK" -ne 1 ]; then
  warn "Local nginx route failed. Check: nginx -t; tail -n 50 /var/log/nginx/error.log"
  if [ "$HAVE_SYSTEMD" -eq 1 ]; then
    journalctl -u nginx -n 30 --no-pager || true
  fi
  die "nginx route did not become healthy on 127.0.0.1:$PUBLIC_PORT"
fi

OPENCODE_ROUTE_OK=0
for _ in $(seq 1 20); do
  if curl -fsS -H "X-Ghoufy-Opencode-Token: $OPENCODE_PROXY_TOKEN" \
      "http://127.0.0.1:$PUBLIC_PORT/ssh/opencode/api/info" >/dev/null 2>&1; then
    OPENCODE_ROUTE_OK=1
    break
  fi
  sleep 0.5
done
if [ "$OPENCODE_ROUTE_OK" -ne 1 ]; then
  warn "OpenCode nginx route failed. Check: nginx -t; tail -n 50 /var/log/nginx/error.log"
  die "OpenCode route did not become healthy on 127.0.0.1:$PUBLIC_PORT"
fi
OPENCODE_DENIED="$(curl -s -o /dev/null -w '%{http_code}' \
  "http://127.0.0.1:$PUBLIC_PORT/ssh/opencode/api/info" || true)"
if [ "$OPENCODE_DENIED" != "403" ]; then
  warn "OpenCode route without the proxy token returned HTTP $OPENCODE_DENIED (expected 403)"
fi

echo
say "Done. Agent, OpenCode and router are running."
cat <<EOF

  Local agent    : http://127.0.0.1:$AGENT_PORT
  Local route    : http://127.0.0.1:$PUBLIC_PORT/ssh/
  Local OpenCode : http://127.0.0.1:$OPENCODE_PORT
  Public VM      : $PUBLIC_URL/ssh/
  Edge Worker    : $WORKER_URL
  OpenCode UI    : https://$OPENCODE_PUBLIC_HOST
  OpenCode secret: $OPENCODE_CONFIG (mode 600)

  Test from this machine:
    curl -s -H "Authorization: Bearer $TOKEN" "$WORKER_URL/health"
    curl -s -H "Authorization: Bearer $TOKEN" --data-binary 'uname -a' "$WORKER_URL/exec?buffered=1"

  The internal OpenCode route was verified locally during this install.
  Read its proxy token with:
    sed -n 's/^GHOUFY_OPENCODE_TOKEN="\\(.*\\)"$/\\1/p' $OPENCODE_CONFIG

  Logs:
    systemctl status ghoufy-agent
    systemctl status opencode
    journalctl -u ghoufy-agent -f
    journalctl -u opencode -f
    tail -f /var/log/nginx/error.log

EOF
