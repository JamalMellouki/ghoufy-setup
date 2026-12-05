#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ghoufy Agent - SSH-like remote control over plain HTTP(S).

Endpoints (all require Authorization: Bearer <GHOUFY_TOKEN>):
  GET    /health
  POST   /exec?session=main&buffered=1&timeout=30   raw command body
  GET    /exec?cmd=id                               buffered command
  POST   /upload?path=/tmp/file&mode=0644           raw file body
  GET    /download?path=/etc/os-release
  GET    /sessions
  POST   /sessions?name=work
  DELETE /sessions?name=work
  POST   /interrupt?session=main[&hard=1]
  GET    /
"""

from __future__ import annotations

import fcntl
import getpass
import hmac
import json
import os
import re
import select
import signal
import socket
import subprocess
import sys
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
    print(f"[ghoufy-agent] {message}", file=sys.stderr, flush=True)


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
            "service": "ghoufy-agent",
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
            },
        })

    def handle_health(self):
        self.send_json(200, {
            "ok": True,
            "service": "ghoufy-agent",
            "version": VERSION,
            "hostname": socket.gethostname(),
            "user": getpass.getuser(),
            "pid": os.getpid(),
            "uptime": int(time.time() - STARTED_AT),
            "sessions": list_sessions(),
        })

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
        server.server_close()


if __name__ == "__main__":
    main()
