#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ghoufy Agent - SSH-like remote control over plain HTTP(S).

Endpoints (all require Authorization: Bearer <GHOUFY_TOKEN>):
  GET    /health
  GET    /stats                                     hardware, resources, services, health
  POST   /exec?session=main&buffered=1&timeout=30   raw command body
  GET    /exec?cmd=id                               buffered command
  POST   /upload?path=/tmp/file&mode=0644           raw file body
  GET    /download?path=/etc/os-release
  GET    /sessions
  POST   /sessions?name=work
  DELETE /sessions?name=work
  POST   /interrupt?session=main[&hard=1]
  POST   /pty/create?session=web&cols=120&rows=32
  GET    /pty/output?session=web&cursor=0&timeout=10
  POST   /pty/input?session=web                     raw bytes
  POST   /pty/resize?session=web&cols=120&rows=32
  POST   /pty/close?session=web
  GET    /
"""

from __future__ import annotations

import base64
import fcntl
import getpass
import glob
import hmac
import json
import os
import platform
import pty
import re
import select
import signal
import socket
import struct
import subprocess
import sys
import termios
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

VERSION = "1.0.0"
TOKEN = os.environ.get("GHOUFY_TOKEN", "ghoufy@me")
HOST = os.environ.get("GHOUFY_HOST", "127.0.0.1")
PORT = int(os.environ.get("GHOUFY_PORT", "18081"))
HOME = os.environ.get("GHOUFY_HOME", "/root")
SHELL = os.environ.get("GHOUFY_SHELL", "/bin/bash")
STARTED_AT = time.time()

SESSION_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def log(message: str) -> None:
    print(f"[Ghoufy] {message}", file=sys.stderr, flush=True)


class ShellSession:
    """A persistent non-interactive bash process behind pipes."""

    def __init__(self, name: str):
        self.name = name
        self.lock = threading.Lock()
        self.proc: subprocess.Popen | None = None
        self.spawn()

    def _close_proc(self) -> None:
        proc = self.proc
        self.proc = None
        if proc is None:
            return
        try:
            if proc.poll() is None:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            pass
        for pipe in (proc.stdin, proc.stdout):
            try:
                if pipe:
                    pipe.close()
            except Exception:
                pass

    def spawn(self) -> None:
        self._close_proc()
        env = os.environ.copy()
        env.update({
            "TERM": "dumb",
            "PS1": "",
            "PS2": "",
            "HISTFILE": "/dev/null",
            "DEBIAN_FRONTEND": "noninteractive",
            "GHOUFY_SESSION": self.name,
        })
        cwd = HOME if os.path.isdir(HOME) else "/"
        log(f"starting shell session {self.name!r} in {cwd}")
        self.proc = subprocess.Popen(
            [SHELL, "--noprofile", "--norc"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            cwd=cwd,
            env=env,
            bufsize=0,
            start_new_session=True,
            close_fds=True,
        )
        fd = self.proc.stdout.fileno()
        flags = fcntl.fcntl(fd, fcntl.F_GETFL)
        fcntl.fcntl(fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)
        time.sleep(0.05)
        if self.proc.poll() is not None:
            raise RuntimeError(f"shell exited immediately (code {self.proc.returncode})")

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def _ensure(self) -> None:
        if not self.alive():
            self.spawn()

    def _read(self, timeout: float) -> bytes:
        proc = self.proc
        if proc is None or proc.stdout is None:
            return b""
        try:
            ready, _, _ = select.select([proc.stdout], [], [], timeout)
        except (ValueError, OSError):
            return b""
        if not ready:
            return b""
        try:
            return os.read(proc.stdout.fileno(), 65536)
        except BlockingIOError:
            return b""
        except OSError:
            return b""

    def _write(self, data: bytes) -> None:
        proc = self.proc
        if proc is None or proc.stdin is None:
            raise BrokenPipeError("shell stdin is closed")
        os.write(proc.stdin.fileno(), data)

    def interrupt(self) -> None:
        proc = self.proc
        if proc is None or proc.poll() is not None:
            return
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGINT)
        except Exception:
            pass

    def kill(self) -> None:
        self._close_proc()

    def execute(self, command: str, timeout: float | None = None, on_chunk=None):
        """Run a command in the persistent shell; return (exit_code, timed_out)."""
        with self.lock:
            self._ensure()
            marker = f"__GHOUFY_{uuid.uuid4().hex}__"
            marker_b = marker.encode()
            script = command
            if not script.endswith("\n"):
                script += "\n"
            script += f"printf '{marker}:%d\\n' $?\n"
            payload = script.encode("utf-8", "surrogateescape")
            try:
                self._write(payload)
            except (BrokenPipeError, OSError):
                self.spawn()
                self._write(payload)

            hold = len(marker_b) + 64
            buffer = b""
            exit_code = 0
            timed_out = False
            started = time.monotonic()

            while True:
                chunk = self._read(0.2)
                if chunk:
                    buffer += chunk
                    if marker_b in buffer:
                        idx = buffer.index(marker_b)
                        output = buffer[:idx]
                        if on_chunk and output:
                            on_chunk(output)
                        tail = buffer[idx:]
                        line_end = tail.find(b"\n")
                        line = tail[: line_end if line_end >= 0 else len(tail)]
                        try:
                            exit_code = int(line.rsplit(b":", 1)[-1])
                        except (ValueError, IndexError):
                            exit_code = 0
                        break
                    if len(buffer) > hold:
                        output = buffer[:-hold]
                        buffer = buffer[-hold:]
                        if on_chunk and output:
                            on_chunk(output)
                    continue

                if timeout is not None and (time.monotonic() - started) >= timeout:
                    timed_out = True
                    self.interrupt()
                    deadline = time.monotonic() + 1.0
                    while time.monotonic() < deadline:
                        extra = self._read(0.1)
                        if extra:
                            buffer += extra
                        if marker_b in buffer:
                            break
                    if marker_b not in buffer:
                        self._close_proc()
                    idx = buffer.find(marker_b)
                    output = buffer[:idx] if idx >= 0 else buffer
                    if on_chunk and output:
                        on_chunk(output)
                    exit_code = 124
                    break

                if not self.alive():
                    output = buffer
                    if on_chunk and output:
                        on_chunk(output)
                    self._close_proc()
                    exit_code = 1
                    break

            return exit_code, timed_out

    def close(self) -> None:
        with self.lock:
            self._close_proc()


SESSIONS: dict[str, ShellSession] = {}
SESSIONS_LOCK = threading.Lock()


def get_session(name: str) -> ShellSession:
    with SESSIONS_LOCK:
        session = SESSIONS.get(name)
        if session is None:
            session = ShellSession(name)
            SESSIONS[name] = session
        return session


def list_sessions():
    with SESSIONS_LOCK:
        return [
            {
                "name": name,
                "alive": session.alive(),
                "pid": session.proc.pid if session.proc else None,
            }
            for name, session in SESSIONS.items()
        ]


def delete_session(name: str) -> bool:
    with SESSIONS_LOCK:
        session = SESSIONS.pop(name, None)
    if session is None:
        return False
    session.kill()
    session.close()
    return True


# --------------------------------------------------------------------- stats
def _read_text(path: str, default: str = "") -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            return handle.read()
    except OSError:
        return default


def _run_text(args, timeout: float = 5.0) -> str:
    try:
        output = subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=timeout)
    except Exception:
        return ""
    return output.decode("utf-8", "replace")


def _cpu_times():
    lines = _read_text("/proc/stat").splitlines()
    if not lines:
        return 0, 0
    values = []
    for token in lines[0].split()[1:]:
        try:
            values.append(int(token))
        except ValueError:
            values.append(0)
    if len(values) < 4:
        return 0, 0
    idle = values[3] + (values[4] if len(values) > 4 else 0)
    return sum(values[:8]), idle


def _pretty_uptime(seconds: int) -> str:
    days, rem = divmod(max(0, seconds), 86400)
    hours, rem = divmod(rem, 3600)
    minutes, secs = divmod(rem, 60)
    parts = []
    if days:
        parts.append(f"{days}d")
    if hours:
        parts.append(f"{hours}h")
    if minutes:
        parts.append(f"{minutes}m")
    if not parts:
        parts.append(f"{secs}s")
    return " ".join(parts)


def collect_stats():
    total1, idle1 = _cpu_times()
    time.sleep(0.15)
    total2, idle2 = _cpu_times()
    cpu_usage = 0.0
    if total2 > total1:
        cpu_usage = max(0.0, min(100.0, 100.0 * (1.0 - (idle2 - idle1) / (total2 - total1))))

    meminfo = {}
    for line in _read_text("/proc/meminfo").splitlines():
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        parts = value.strip().split()
        if not parts:
            continue
        try:
            meminfo[key] = int(parts[0]) * 1024
        except ValueError:
            pass

    mem_total = meminfo.get("MemTotal", 0)
    mem_available = meminfo.get("MemAvailable", 0)
    mem_free = meminfo.get("MemFree", 0)
    mem_buffers = meminfo.get("Buffers", 0)
    mem_cached = meminfo.get("Cached", 0)
    mem_used = max(0, mem_total - mem_available)
    mem_pct = (100.0 * mem_used / mem_total) if mem_total else 0.0

    swap_total = meminfo.get("SwapTotal", 0)
    swap_free = meminfo.get("SwapFree", 0)
    swap_used = max(0, swap_total - swap_free)

    try:
        load1, load5, load15 = os.getloadavg()
    except OSError:
        load1 = load5 = load15 = 0.0

    uptime_seconds = 0.0
    uptime_parts = _read_text("/proc/uptime").split()
    if uptime_parts:
        try:
            uptime_seconds = float(uptime_parts[0])
        except ValueError:
            pass
    boot_time = int(time.time() - uptime_seconds)

    cpu_model = ""
    for line in _read_text("/proc/cpuinfo").splitlines():
        if line.lower().startswith("model name"):
            cpu_model = line.split(":", 1)[1].strip()
            break
    if not cpu_model:
        cpu_model = platform.processor() or "unknown"

    os_release = {}
    for line in _read_text("/etc/os-release").splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            os_release[key] = value.strip().strip('"')
    os_name = os_release.get("PRETTY_NAME") or os_release.get("NAME") or platform.platform()

    mounts = []
    df_output = _run_text([
        "df", "-B1", "-x", "tmpfs", "-x", "devtmpfs", "-x", "efivarfs",
        "-x", "squashfs", "-x", "overlay", "-P",
    ])
    for line in df_output.splitlines()[1:]:
        fields = line.split()
        if len(fields) < 6:
            continue
        try:
            size = int(fields[1])
            used = int(fields[2])
            available = int(fields[3])
        except ValueError:
            continue
        usage = (100.0 * used / size) if size else 0.0
        mounts.append({
            "filesystem": fields[0],
            "size": size,
            "used": used,
            "available": available,
            "usage_pct": round(usage, 1),
            "mount": " ".join(fields[5:]),
        })

    blockdevices = []
    lsblk_raw = _run_text(["lsblk", "-J", "-b", "-o", "NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT,MODEL"])
    if lsblk_raw:
        try:
            blockdevices = json.loads(lsblk_raw).get("blockdevices", [])
        except Exception:
            blockdevices = []

    swap_devices = []
    for line in _read_text("/proc/swaps").splitlines()[1:]:
        fields = line.split()
        if len(fields) < 4:
            continue
        try:
            size = int(fields[2]) * 1024
            used = int(fields[3]) * 1024
        except ValueError:
            continue
        swap_devices.append({
            "device": fields[0],
            "type": fields[1],
            "size": size,
            "used": used,
            "priority": int(fields[4]) if len(fields) > 4 else 0,
        })

    running_services = []
    service_output = _run_text([
        "systemctl", "list-units", "--type=service", "--state=running",
        "--no-legend", "--no-pager",
    ])
    for line in service_output.splitlines():
        parts = line.strip().split(None, 4)
        if len(parts) < 4:
            continue
        running_services.append({
            "unit": parts[0],
            "load": parts[1],
            "active": parts[2],
            "sub": parts[3],
            "description": parts[4] if len(parts) > 4 else "",
        })

    key_services = []
    for unit in (
        "ghoufy-agent.service",
        "nginx.service",
        "opencode.service",
        "ghoufy-zram.service",
        "systemd-networkd.service",
        "systemd-resolved.service",
        "ssh.socket",
    ):
        info = {}
        output = _run_text([
            "systemctl", "show",
            "-p", "ActiveState",
            "-p", "SubState",
            "-p", "UnitFileState",
            "-p", "Description",
            unit,
        ])
        for line in output.splitlines():
            if "=" in line:
                key, value = line.split("=", 1)
                info[key] = value
        if info:
            key_services.append({
                "name": unit,
                "active": info.get("ActiveState", "unknown"),
                "sub": info.get("SubState", ""),
                "enabled": info.get("UnitFileState", "unknown"),
                "description": info.get("Description", ""),
            })

    zram_devices = []
    zram_output = _run_text([
        "zramctl", "--noheadings", "--output",
        "NAME,ALGORITHM,DISKSIZE,DATA,COMPR,TOTAL,STREAMS",
    ])
    for line in zram_output.splitlines():
        fields = line.split()
        if len(fields) >= 7:
            zram_devices.append({
                "name": fields[0],
                "algorithm": fields[1],
                "disksize": fields[2],
                "data": fields[3],
                "compr": fields[4],
                "total": fields[5],
                "streams": fields[6],
            })

    ips = []
    for token in _run_text(["hostname", "-I"]).split():
        if token and token not in ips:
            ips.append(token)

    temperature = None
    for path in glob.glob("/sys/class/thermal/thermal_zone*/temp"):
        try:
            with open(path, "r", encoding="ascii") as handle:
                celsius = int(handle.read().strip()) / 1000.0
            if temperature is None or celsius > temperature:
                temperature = round(celsius, 1)
        except (OSError, ValueError):
            pass

    warnings = []
    if cpu_usage >= 90:
        warnings.append(f"CPU usage is high ({cpu_usage:.0f}%)")
    if mem_pct >= 90:
        warnings.append(f"Memory usage is high ({mem_pct:.0f}%)")
    root_mount = next((mount for mount in mounts if mount["mount"] == "/"), None)
    if root_mount and root_mount["usage_pct"] >= 90:
        warnings.append(f"Root disk is almost full ({root_mount['usage_pct']:.0f}%)")
    if swap_total and (100.0 * swap_used / swap_total) >= 90:
        warnings.append("Swap usage is high")
    for service in key_services:
        if service["name"] in ("ghoufy-agent.service", "nginx.service", "opencode.service", "ghoufy-zram.service") and service["active"] != "active":
            warnings.append(f"{service['name']} is not active")

    return {
        "ok": True,
        "service": "Ghoufy",
        "version": VERSION,
        "timestamp": int(time.time()),
        "hostname": socket.gethostname(),
        "user": getpass.getuser(),
        "os": {
            "name": os_name,
            "id": os_release.get("ID", ""),
            "version": os_release.get("VERSION_ID", ""),
            "kernel": platform.release(),
            "arch": platform.machine(),
        },
        "cpu": {
            "model": cpu_model,
            "cores": os.cpu_count() or 0,
            "usage_pct": round(cpu_usage, 1),
            "load": [round(load1, 2), round(load5, 2), round(load15, 2)],
        },
        "memory": {
            "total": mem_total,
            "used": mem_used,
            "free": mem_free,
            "available": mem_available,
            "buffers": mem_buffers,
            "cached": mem_cached,
            "usage_pct": round(mem_pct, 1),
        },
        "swap": {
            "total": swap_total,
            "used": swap_used,
            "free": swap_free,
            "usage_pct": round((100.0 * swap_used / swap_total) if swap_total else 0.0, 1),
            "devices": swap_devices,
        },
        "uptime": {
            "seconds": int(uptime_seconds),
            "boot_time": boot_time,
            "pretty": _pretty_uptime(int(uptime_seconds)),
        },
        "disk": {
            "mounts": mounts,
            "blockdevices": blockdevices,
        },
        "network": {
            "ips": ips,
        },
        "services": {
            "running": running_services,
            "key": key_services,
        },
        "zram": zram_devices,
        "temperature_c": temperature,
        "health": {
            "ok": not warnings,
            "warnings": warnings,
        },
    }


# ----------------------------------------------------------------------- pty
PTY_MAX_BUFFER = 2 * 1024 * 1024
PTYS: dict[str, "PtySession"] = {}
PTYS_LOCK = threading.Lock()


def _clamp_int(value, default: int, minimum: int, maximum: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = default
    return max(minimum, min(maximum, number))


class PtySession:
    """A real interactive pseudo-terminal running the configured shell."""

    def __init__(self, name: str, cols: int = 120, rows: int = 32):
        self.name = name
        self.cols = _clamp_int(cols, 120, 20, 400)
        self.rows = _clamp_int(rows, 32, 5, 200)
        self.cond = threading.Condition()
        self.buffer = bytearray()
        self.base = 0
        self.total = 0
        self.alive = True
        self.closed = False
        self.pid = 0
        self.fd = -1
        self.last_used = time.time()
        self._spawn()

    def _spawn(self) -> None:
        env = os.environ.copy()
        env.update({
            "TERM": "xterm-256color",
            "COLORTERM": "truecolor",
            "HOME": HOME,
            "SHELL": SHELL,
            "GHOUFY_PTY": self.name,
        })
        pid, fd = pty.fork()
        if pid == 0:
            try:
                os.chdir(HOME if os.path.isdir(HOME) else "/")
                os.execvpe(SHELL, [SHELL, "-l"], env)
            except Exception:
                os._exit(127)
        self.pid = pid
        self.fd = fd
        self._set_winsize(self.cols, self.rows)
        flags = fcntl.fcntl(fd, fcntl.F_GETFL)
        fcntl.fcntl(fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)
        threading.Thread(target=self._read_loop, name=f"pty-{self.name}", daemon=True).start()
        log(f"pty session {self.name!r} started (pid {pid})")

    def _set_winsize(self, cols: int, rows: int) -> None:
        try:
            fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        except OSError:
            pass

    def _read_loop(self) -> None:
        while True:
            try:
                data = os.read(self.fd, 65536)
            except BlockingIOError:
                time.sleep(0.01)
                continue
            except OSError:
                break
            if not data:
                break
            with self.cond:
                self.buffer.extend(data)
                self.total += len(data)
                if len(self.buffer) > PTY_MAX_BUFFER:
                    drop = len(self.buffer) - PTY_MAX_BUFFER
                    del self.buffer[:drop]
                    self.base += drop
                self.cond.notify_all()
        with self.cond:
            self.alive = False
            self.cond.notify_all()
        self._reap()
        log(f"pty session {self.name!r} exited")

    def _reap(self) -> None:
        for _ in range(50):
            try:
                pid, _ = os.waitpid(self.pid, os.WNOHANG)
            except OSError:
                return
            if pid:
                return
            time.sleep(0.02)

    def read_after(self, cursor: int, timeout: float = 10.0):
        cursor = max(0, int(cursor))
        deadline = time.monotonic() + max(0.0, min(float(timeout), 25.0))
        with self.cond:
            self.last_used = time.time()
            if cursor < self.base:
                cursor = self.base
            while self.total <= cursor and self.alive and not self.closed:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self.cond.wait(remaining)
            data = bytes(self.buffer[cursor - self.base:self.total - self.base]) if self.total > cursor else b""
            return data, self.total, self.alive

    def write(self, data: bytes) -> int:
        if not data:
            return 0
        with self.cond:
            self.last_used = time.time()
        try:
            return os.write(self.fd, data)
        except OSError:
            return 0

    def resize(self, cols: int, rows: int) -> None:
        self.cols = _clamp_int(cols, self.cols, 20, 400)
        self.rows = _clamp_int(rows, self.rows, 5, 200)
        with self.cond:
            self.last_used = time.time()
        self._set_winsize(self.cols, self.rows)

    def close(self) -> None:
        with self.cond:
            if self.closed:
                return
            self.closed = True
            self.alive = False
            self.cond.notify_all()
        try:
            os.close(self.fd)
        except OSError:
            pass
        for sig in (signal.SIGHUP, signal.SIGTERM):
            try:
                os.kill(self.pid, sig)
            except OSError:
                pass
        self._reap()
        log(f"pty session {self.name!r} closed")


def get_pty(name: str, cols: int, rows: int) -> PtySession:
    with PTYS_LOCK:
        session = PTYS.get(name)
        if session is None or not session.alive:
            if session is not None:
                session.close()
            session = PtySession(name, cols, rows)
            PTYS[name] = session
        else:
            session.resize(cols, rows)
        return session


def find_pty(name: str) -> PtySession | None:
    with PTYS_LOCK:
        return PTYS.get(name)


def close_pty(name: str) -> bool:
    with PTYS_LOCK:
        session = PTYS.pop(name, None)
    if session is None:
        return False
    session.close()
    return True


def list_ptys():
    with PTYS_LOCK:
        return [
            {"name": name, "alive": session.alive, "pid": session.pid}
            for name, session in PTYS.items()
        ]


def pty_reaper() -> None:
    while True:
        time.sleep(60)
        now = time.time()
        stale = []
        with PTYS_LOCK:
            for name, session in list(PTYS.items()):
                if not session.alive or (now - session.last_used) > 3600:
                    stale.append(PTYS.pop(name))
        for session in stale:
            try:
                session.close()
            except Exception:
                pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = f"GhoufyAgent/{VERSION}"
    sys_version = ""

    def log_message(self, fmt, *args):
        log(f"{self.address_string()} - {fmt % args}")

    # ---------------------------------------------------------------- helpers
    def _authorized(self) -> bool:
        header = self.headers.get("Authorization", "")
        if header[:7].lower() != "bearer ":
            return False
        return hmac.compare_digest(header[7:].strip(), TOKEN)

    def _deny(self):
        self.send_json(401, {"error": "unauthorized"}, {"WWW-Authenticate": "Bearer"})

    def send_json(self, status: int, obj, extra=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _url(self):
        return urlsplit(self.path)

    def _q(self, name, default=None):
        values = parse_qs(self._url().query, keep_blank_values=True).get(name)
        return values[0] if values else default

    def iter_body(self):
        transfer = (self.headers.get("Transfer-Encoding") or "").lower()
        if "chunked" in transfer:
            while True:
                line = self.rfile.readline(65536)
                if not line:
                    return
                line = line.strip()
                if not line:
                    continue
                try:
                    size = int(line.split(b";")[0], 16)
                except ValueError:
                    return
                if size == 0:
                    while True:
                        trailer = self.rfile.readline(65536)
                        if trailer in (b"\r\n", b"\n", b""):
                            return
                remaining = size
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 65536))
                    if not chunk:
                        return
                    remaining -= len(chunk)
                    yield chunk
                self.rfile.read(2)
            return
        try:
            remaining = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            remaining = 0
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 65536))
            if not chunk:
                return
            remaining -= len(chunk)
            yield chunk

    def read_body(self) -> bytes:
        return b"".join(self.iter_body())

    def _stream_start(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

    def _stream_write(self, data: bytes):
        if not data:
            return
        self.wfile.write(f"{len(data):X}\r\n".encode("ascii") + data + b"\r\n")
        self.wfile.flush()

    def _stream_end(self):
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    # ------------------------------------------------------------------ pages
    def handle_help(self):
        self.send_json(200, {
            "service": "Ghoufy",
            "version": VERSION,
            "auth": "Authorization: Bearer <GHOUFY_TOKEN>",
            "endpoints": {
                "GET /health": "agent status",
                "POST /exec": "raw command body; streamed; add ?buffered=1 for clean output",
                "GET /exec?cmd=...": "buffered command",
                "POST /upload?path=...": "raw body to file",
                "GET /download?path=...": "download file",
                "GET /sessions": "list sessions",
                "POST /sessions?name=...": "create session",
                "DELETE /sessions?name=...": "delete session",
                "POST /interrupt?session=...": "interrupt command (hard=1 kills shell)",
                "GET /stats": "hardware, resources, services, and health",
                "POST /pty/create?session=web&cols=120&rows=32": "create or reset a real PTY shell",
                "GET /pty/output?session=web&cursor=0&timeout=10": "long-poll PTY output (base64)",
                "POST /pty/input?session=web": "write raw bytes to the PTY",
                "POST /pty/resize?session=web&cols=120&rows=32": "resize the PTY",
                "POST /pty/close?session=web": "close the PTY",
            },
        })

    def handle_health(self):
        self.send_json(200, {
            "ok": True,
            "service": "Ghoufy",
            "version": VERSION,
            "hostname": socket.gethostname(),
            "user": getpass.getuser(),
            "pid": os.getpid(),
            "uptime": int(time.time() - STARTED_AT),
            "sessions": list_sessions(),
            "ptys": list_ptys(),
        })

    def handle_stats(self):
        try:
            data = collect_stats()
        except Exception as exc:
            log(traceback.format_exc())
            return self.send_json(500, {"error": "stats_failed", "detail": str(exc)})
        self.send_json(200, data)

    # -------------------------------------------------------------------- pty
    def _pty_name(self):
        return self._q("session", "web") or "web"

    def _pty_int(self, name, default, minimum, maximum):
        return _clamp_int(self._q(name), default, minimum, maximum)

    def handle_pty_create(self):
        name = self._pty_name()
        if not SESSION_RE.match(name):
            return self.send_json(400, {"error": "invalid session name"})
        cols = self._pty_int("cols", 120, 20, 400)
        rows = self._pty_int("rows", 32, 5, 200)
        try:
            session = get_pty(name, cols, rows)
        except Exception as exc:
            log(traceback.format_exc())
            return self.send_json(500, {"error": "pty_create_failed", "detail": str(exc)})
        self.send_json(200, {
            "ok": True,
            "session": name,
            "pid": session.pid,
            "cols": session.cols,
            "rows": session.rows,
            "alive": session.alive,
        })

    def handle_pty_output(self):
        name = self._pty_name()
        if not SESSION_RE.match(name):
            return self.send_json(400, {"error": "invalid session name"})
        session = find_pty(name)
        if session is None:
            return self.send_json(404, {"error": "unknown_pty"})
        try:
            cursor = int(self._q("cursor", "0") or 0)
        except (TypeError, ValueError):
            cursor = 0
        try:
            timeout = float(self._q("timeout", "10") or 10)
        except (TypeError, ValueError):
            timeout = 10.0
        data, cursor, alive = session.read_after(cursor, timeout)
        self.send_json(200, {
            "ok": True,
            "session": name,
            "data": base64.b64encode(data).decode("ascii"),
            "cursor": cursor,
            "alive": alive,
        })

    def handle_pty_input(self):
        name = self._pty_name()
        if not SESSION_RE.match(name):
            return self.send_json(400, {"error": "invalid session name"})
        session = find_pty(name)
        if session is None:
            return self.send_json(404, {"error": "unknown_pty"})
        data = self.read_body()
        written = session.write(data)
        self.send_json(200, {"ok": True, "session": name, "bytes": written})

    def handle_pty_resize(self):
        name = self._pty_name()
        if not SESSION_RE.match(name):
            return self.send_json(400, {"error": "invalid session name"})
        session = find_pty(name)
        if session is None:
            return self.send_json(404, {"error": "unknown_pty"})
        cols = self._pty_int("cols", session.cols, 20, 400)
        rows = self._pty_int("rows", session.rows, 5, 200)
        session.resize(cols, rows)
        self.send_json(200, {"ok": True, "session": name, "cols": cols, "rows": rows})

    def handle_pty_close(self):
        name = self._pty_name()
        if not SESSION_RE.match(name):
            return self.send_json(400, {"error": "invalid session name"})
        self.send_json(200, {"ok": True, "session": name, "closed": close_pty(name)})

    # ------------------------------------------------------------------- exec
    def handle_exec(self, cmd: str | None = None, default_buffered: bool = False):
        session_name = self._q("session", "main") or "main"
        timeout_raw = self._q("timeout")
        buffered_raw = self._q("buffered")
        if cmd is None:
            raw = self.read_body()
            data = None
            content_type = (self.headers.get("Content-Type") or "").lower()
            if "application/json" in content_type or raw.lstrip().startswith(b"{"):
                try:
                    data = json.loads(raw)
                except Exception:
                    data = None
            if isinstance(data, dict):
                cmd = data.get("cmd", data.get("command", ""))
                session_name = str(data.get("session") or session_name)
                timeout_raw = data.get("timeout", timeout_raw)
                buffered_raw = data.get("buffered", buffered_raw)
            else:
                cmd = raw.decode("utf-8", "replace")
        else:
            buffered_raw = self._q("buffered", "1")

        if not isinstance(cmd, str) or not cmd.strip():
            return self.send_json(400, {"error": "empty command"})
        if not SESSION_RE.match(session_name):
            return self.send_json(400, {"error": "invalid session name"})

        timeout = None
        if timeout_raw not in (None, "", False):
            try:
                timeout = float(timeout_raw)
            except (TypeError, ValueError):
                return self.send_json(400, {"error": "invalid timeout"})
            if timeout < 0:
                return self.send_json(400, {"error": "invalid timeout"})

        if isinstance(buffered_raw, bool):
            buffered = buffered_raw
        elif buffered_raw is None:
            buffered = default_buffered
        else:
            buffered = str(buffered_raw).lower() in ("1", "true", "yes", "on")

        try:
            session = get_session(session_name)
        except Exception as exc:
            log(traceback.format_exc())
            return self.send_json(500, {"error": "session_start_failed", "detail": str(exc)})

        if buffered:
            output = bytearray()
            try:
                exit_code, timed_out = session.execute(cmd, timeout, output.extend)
            except Exception as exc:
                log(traceback.format_exc())
                return self.send_json(500, {"error": "exec_failed", "detail": str(exc)})
            body = bytes(output)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Exit-Code", str(exit_code))
            self.send_header("X-Session", session_name)
            if timed_out:
                self.send_header("X-Timeout", "1")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        self._stream_start()
        try:
            exit_code, timed_out = session.execute(cmd, timeout, self._stream_write)
            suffix = f"\n__GHOUFY_EXIT__:{exit_code}\n"
            if timed_out:
                suffix = f"\n__GHOUFY_TIMEOUT__:1\n__GHOUFY_EXIT__:{exit_code}\n"
            self._stream_write(suffix.encode("utf-8"))
            self._stream_end()
        except (BrokenPipeError, ConnectionResetError):
            session.interrupt()
            return
        except Exception:
            log(traceback.format_exc())
            try:
                self._stream_write(b"\n__GHOUFY_ERROR__:1\n")
                self._stream_end()
            except Exception:
                pass

    # ------------------------------------------------------------ file access
    def _resolve_path(self) -> str | None:
        path = self._q("path")
        if not path:
            return None
        path = os.path.expanduser(path)
        if not os.path.isabs(path):
            path = os.path.join(HOME, path)
        return os.path.abspath(path)

    def handle_upload(self):
        path = self._resolve_path()
        if path is None:
            return self.send_json(400, {"error": "missing path"})
        try:
            mode = int(self._q("mode", "0644"), 8)
        except ValueError:
            return self.send_json(400, {"error": "invalid mode"})
        parent = os.path.dirname(path) or "."
        os.makedirs(parent, exist_ok=True)
        tmp = f"{path}.ghoufy-{uuid.uuid4().hex}.tmp"
        total = 0
        try:
            with open(tmp, "wb") as handle:
                for chunk in self.iter_body():
                    handle.write(chunk)
                    total += len(chunk)
            os.chmod(tmp, mode)
            os.replace(tmp, path)
        except Exception as exc:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            log(traceback.format_exc())
            return self.send_json(500, {"error": "upload_failed", "detail": str(exc)})
        self.send_json(200, {"ok": True, "path": path, "bytes": total})

    def handle_download(self):
        path = self._resolve_path()
        if path is None:
            return self.send_json(400, {"error": "missing path"})
        if not os.path.isfile(path):
            return self.send_json(404, {"error": "not_found", "path": path})
        size = os.path.getsize(path)
        start, end, status = 0, size - 1, 200
        range_header = self.headers.get("Range")
        if range_header and range_header.startswith("bytes="):
            try:
                first, _, last = range_header[6:].partition("-")
                if first:
                    start = int(first)
                    end = int(last) if last else size - 1
                elif last:
                    start = max(0, size - int(last))
                start = max(0, min(start, size - 1))
                end = max(start, min(end, size - 1))
                status = 206
            except ValueError:
                start, end, status = 0, size - 1, 200

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Disposition", f'attachment; filename="{os.path.basename(path)}"')
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        try:
            with open(path, "rb") as handle:
                handle.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    # ------------------------------------------------------------- http verbs
    def do_GET(self):
        if not self._authorized():
            return self._deny()
        try:
            path = self._url().path.rstrip("/") or "/"
            if path == "/":
                return self.handle_help()
            if path == "/health":
                return self.handle_health()
            if path == "/stats":
                return self.handle_stats()
            if path == "/pty/output":
                return self.handle_pty_output()
            if path == "/exec":
                cmd = self._q("cmd")
                if not cmd:
                    return self.send_json(400, {"error": "missing cmd"})
                return self.handle_exec(cmd, default_buffered=True)
            if path == "/download":
                return self.handle_download()
            if path == "/sessions":
                return self.send_json(200, {"sessions": list_sessions()})
            return self.send_json(404, {"error": "not_found"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            log(traceback.format_exc())
            try:
                self.send_json(500, {"error": "internal_error", "detail": str(exc)})
            except Exception:
                pass

    def do_POST(self):
        if not self._authorized():
            return self._deny()
        try:
            path = self._url().path.rstrip("/") or "/"
            if path == "/exec":
                return self.handle_exec()
            if path == "/upload":
                return self.handle_upload()
            if path == "/pty/create":
                return self.handle_pty_create()
            if path == "/pty/input":
                return self.handle_pty_input()
            if path == "/pty/resize":
                return self.handle_pty_resize()
            if path == "/pty/close":
                return self.handle_pty_close()
            if path == "/sessions":
                name = self._q("name", "main") or "main"
                if not SESSION_RE.match(name):
                    return self.send_json(400, {"error": "invalid session name"})
                get_session(name)
                return self.send_json(200, {"ok": True, "session": name})
            if path == "/interrupt":
                name = self._q("session", "main") or "main"
                with SESSIONS_LOCK:
                    session = SESSIONS.get(name)
                if session is None:
                    return self.send_json(404, {"error": "unknown_session"})
                if self._q("hard") in ("1", "true", "yes"):
                    session.kill()
                else:
                    session.interrupt()
                return self.send_json(200, {"ok": True, "session": name})
            if path == "/health":
                return self.handle_health()
            return self.send_json(404, {"error": "not_found"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            log(traceback.format_exc())
            try:
                self.send_json(500, {"error": "internal_error", "detail": str(exc)})
            except Exception:
                pass

    def do_PUT(self):
        if not self._authorized():
            return self._deny()
        try:
            if self._url().path.rstrip("/") == "/upload":
                return self.handle_upload()
            return self.send_json(404, {"error": "not_found"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            log(traceback.format_exc())
            try:
                self.send_json(500, {"error": "internal_error", "detail": str(exc)})
            except Exception:
                pass

    def do_DELETE(self):
        if not self._authorized():
            return self._deny()
        try:
            if self._url().path.rstrip("/") == "/sessions":
                name = self._q("name")
                if not name:
                    return self.send_json(400, {"error": "missing name"})
                if delete_session(name):
                    return self.send_json(200, {"ok": True, "session": name})
                return self.send_json(404, {"error": "unknown_session"})
            return self.send_json(404, {"error": "not_found"})
        except Exception as exc:
            log(traceback.format_exc())
            try:
                self.send_json(500, {"error": "internal_error", "detail": str(exc)})
            except Exception:
                pass


def main() -> None:
    if not TOKEN:
        log("GHOUFY_TOKEN is empty; refusing to start")
        sys.exit(1)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    threading.Thread(target=pty_reaper, name="pty-reaper", daemon=True).start()
    log(f"listening on http://{HOST}:{PORT} (bearer auth enabled)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with SESSIONS_LOCK:
            sessions = list(SESSIONS.values())
            SESSIONS.clear()
        for session in sessions:
            try:
                session.close()
            except Exception:
                pass
        with PTYS_LOCK:
            ptys = list(PTYS.values())
            PTYS.clear()
        for session in ptys:
            try:
                session.close()
            except Exception:
                pass
        server.server_close()


if __name__ == "__main__":
    main()
