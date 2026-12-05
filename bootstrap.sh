#!/usr/bin/env bash
# One-command bootstrap: install git if needed, clone the repo, run install.sh.
set -Eeuo pipefail

REPO_URL="${GHOUFY_REPO:-https://github.com/JamalMellouki/ghoufy-setup.git}"
DEST="${GHOUFY_DIR:-/opt/ghoufy-setup}"

say() { printf '\033[1;36m[ghoufy]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[ghoufy]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run as root: sudo env GHOUFY_TOKEN='...' bash bootstrap.sh"

if ! command -v git >/dev/null 2>&1; then
  say "Installing git..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get -o DPkg::Lock::Timeout=300 update -y && apt-get -o DPkg::Lock::Timeout=300 install -y git ca-certificates
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y git ca-certificates
  elif command -v yum >/dev/null 2>&1; then
    yum install -y git ca-certificates
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache git ca-certificates
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --noconfirm git ca-certificates
  else
    die "git is missing and no supported package manager was found"
  fi
fi

if [ -d "$DEST/.git" ]; then
  say "Updating $DEST"
  git -C "$DEST" pull --ff-only
else
  if [ -e "$DEST" ]; then
    die "$DEST exists but is not a git checkout; move it away first"
  fi
  say "Cloning $REPO_URL -> $DEST"
  git clone --depth 1 "$REPO_URL" "$DEST"
fi

exec bash "$DEST/install.sh"
