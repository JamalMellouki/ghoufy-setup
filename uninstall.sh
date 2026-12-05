#!/usr/bin/env bash
# Remove the Ghoufy agent, its nginx site, and its systemd unit.
set -Eeuo pipefail

PUBLIC_PORT="${GHOUFY_PUBLIC_PORT:-18080}"
AGENT_PORT="${GHOUFY_AGENT_PORT:-18081}"

say() { printf '\033[1;36m[ghoufy]\033[0m %s\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl disable --now ghoufy-agent.service 2>/dev/null || true
  rm -f /etc/systemd/system/ghoufy-agent.service
  systemctl daemon-reload || true
else
  if [ -f /run/ghoufy-agent.pid ]; then
    kill "$(cat /run/ghoufy-agent.pid)" 2>/dev/null || true
    rm -f /run/ghoufy-agent.pid
  fi
fi

rm -f /etc/nginx/sites-enabled/ghoufy.conf
rm -f /etc/nginx/sites-available/ghoufy.conf
rm -f /etc/nginx/conf.d/ghoufy.conf
if command -v nginx >/dev/null 2>&1; then
  nginx -t && (systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null || true)
fi

rm -rf /opt/ghoufy-setup /etc/ghoufy
rm -f /var/log/ghoufy-agent.log

say "Removed Ghoufy agent and nginx route (public port $PUBLIC_PORT, agent port $AGENT_PORT)."
