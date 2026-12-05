/**
 * Ghoufy VPS Worker.
 *
 * Protected dashboard, remote-access guide, and a real browser terminal for
 * the single-port Ghoufy agent.
 *
 * Public surface:
 *   GET  /healthz                 liveness (no auth)
 *   GET  /login                   login page
 *   POST /login                   username + password
 *   POST /logout                  clear session
 *   GET  /                        dashboard
 *   GET  /remote                  remote-access guide + one agent prompt
 *   GET  /terminal                real PTY terminal
 *   GET  /api/stats               proxy to agent /stats
 *   GET  /api/health              proxy to agent /health
 *   POST /api/pty/create          create/resume a PTY
 *   GET  /api/pty/output          long-poll PTY output
 *   POST /api/pty/input           raw input bytes
 *   POST /api/pty/resize          resize the PTY
 *   POST /api/pty/close           close the PTY
 *
 * UI credentials, the session secret, and the agent token come from
 * environment bindings, so they can be rotated with `wrangler secret put`
 * without editing this file.
 */

import { layout, VERSION } from "./styles.js";
import { loginPage } from "./login.js";
import { dashboardPage } from "./dashboard.js";
import { remotePage } from "./remote.js";
import { terminalPage } from "./terminal.js";

const SESSION_COOKIE = "ghoufy_sso";
const SESSION_TTL = 24 * 60 * 60;
const DEFAULT_COOKIE_DOMAIN = "ghoufrita.workers.dev";
// Login redirects may leave this origin only for the OpenCode Worker, which
// shares the same signed session. Everything else stays a local path.
const TRUSTED_NEXT_HOSTS = new Set([
  "vps.ghoufrita.workers.dev",
  "opencode.ghoufrita.workers.dev",
]);

const DEFAULT_AGENT_URL =
  "https://app-6hxyk0u5l0.ca-central-2.artificiallabs.net/ssh";
const DEFAULT_SSH_URL = "https://ssh.ghoufrita.workers.dev";
const DEFAULT_TOKEN = "ghoufy@me";
const DEFAULT_USERNAME = "ghoufy";
const DEFAULT_PASSWORD = "ghoufy@me";
// Production uses the UI_SESSION_SECRET binding. Without it, sessions still
// work but are scoped to a single Worker isolate, so users may be asked to
// sign in again after a cold start. Generated lazily because Workers disallow
// randomness in the global scope.
let fallbackSessionSecret = null;

function sessionSecret(env) {
  if (env.UI_SESSION_SECRET) return String(env.UI_SESSION_SECRET);
  if (!fallbackSessionSecret) {
    fallbackSessionSecret = crypto.randomUUID() + crypto.randomUUID();
  }
  return fallbackSessionSecret;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  // Chrome checks the post-login 303 redirect against form-action too.
  "form-action 'self' https://opencode.ghoufrita.workers.dev",
].join("; ");

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), clipboard-write=(self)",
};

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function getConfig(env) {
  return {
    agentUrl: trimSlash(env.AGENT_URL || DEFAULT_AGENT_URL),
    sshUrl: trimSlash(env.SSH_URL || DEFAULT_SSH_URL),
    token: String(env.GHOUFY_TOKEN || DEFAULT_TOKEN).trim(),
    user: String(env.UI_USERNAME || DEFAULT_USERNAME).trim(),
    pass: String(env.UI_PASSWORD || DEFAULT_PASSWORD),
    secret: sessionSecret(env),
    cookieDomain: String(env.SESSION_COOKIE_DOMAIN || DEFAULT_COOKIE_DOMAIN)
      .trim()
      .replace(/^\./, ""),
  };
}

function json(status, payload, extra) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      ...(extra || {}),
    },
  });
}

function htmlResponse(body, status = 200, extra) {
  return new Response(body, {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Content-Security-Policy": CSP,
      ...(extra || {}),
    },
  });
}

function redirect(location, extra) {
  return new Response(null, {
    status: 303,
    headers: {
      ...BASE_HEADERS,
      Location: location,
      "Cache-Control": "no-store, max-age=0",
      ...(extra || {}),
    },
  });
}

function methodNotAllowed(allowed) {
  return json(405, { error: "method_not_allowed", allowed }, { Allow: allowed.join(", ") });
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const index = trimmed.indexOf("=");
    if (index < 0) continue;
    if (trimmed.slice(0, index) === name) return trimmed.slice(index + 1);
  }
  return null;
}

function toB64url(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromB64url(value) {
  try {
    let text = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
    while (text.length % 4) text += "=";
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch (error) {
    return new Uint8Array(0);
  }
}

async function signText(text, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
  return toB64url(new Uint8Array(signature));
}

async function verifyText(text, signature, secret) {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "HMAC",
      key,
      fromB64url(signature),
      encoder.encode(text),
    );
  } catch (error) {
    return false;
  }
}

async function createSession(cfg) {
  const payload = toB64url(
    encoder.encode(
      JSON.stringify({
        u: cfg.user,
        e: Date.now() + SESSION_TTL * 1000,
        n: crypto.randomUUID(),
      }),
    ),
  );
  const signature = await signText(payload, cfg.secret);
  return `${payload}.${signature}`;
}

async function readSession(request, cfg) {
  const raw = getCookie(request, SESSION_COOKIE);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  if (!(await verifyText(payload, signature, cfg.secret))) return null;
  try {
    const data = JSON.parse(decoder.decode(fromB64url(payload)));
    if (!data || data.u !== cfg.user) return null;
    if (!Number.isFinite(data.e) || data.e <= Date.now()) return null;
    return data;
  } catch (error) {
    return null;
  }
}

function sessionCookie(token, secure, cfg) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${SESSION_TTL}`,
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (cfg.cookieDomain) parts.push(`Domain=${cfg.cookieDomain}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function expiredCookie(secure, cfg) {
  const parts = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "Max-Age=0",
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (cfg.cookieDomain) parts.push(`Domain=${cfg.cookieDomain}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

async function digest(value) {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(String(value))),
  );
}

function bytesEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function credentialsValid(username, password, cfg) {
  const [givenUser, expectedUser, givenPass, expectedPass] = await Promise.all([
    digest(username),
    digest(cfg.user),
    digest(password),
    digest(cfg.pass),
  ]);
  return (
    bytesEqual(givenUser, expectedUser) && bytesEqual(givenPass, expectedPass)
  );
}

const LOGIN_FAILS = new Map();
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 20;

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "local";
}

function loginBlocked(ip) {
  const entry = LOGIN_FAILS.get(ip);
  if (!entry) return 0;
  const elapsed = Date.now() - entry.first;
  if (elapsed > FAIL_WINDOW_MS) {
    LOGIN_FAILS.delete(ip);
    return 0;
  }
  if (entry.count >= FAIL_LIMIT) {
    return Math.max(1, Math.ceil((FAIL_WINDOW_MS - elapsed) / 1000));
  }
  return 0;
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const entry = LOGIN_FAILS.get(ip);
  if (!entry || now - entry.first > FAIL_WINDOW_MS) {
    LOGIN_FAILS.set(ip, { count: 1, first: now });
  } else {
    entry.count += 1;
  }
  if (LOGIN_FAILS.size > 500) {
    for (const [key, value] of LOGIN_FAILS) {
      if (now - value.first > FAIL_WINDOW_MS) LOGIN_FAILS.delete(key);
    }
  }
}

function safeNext(value) {
  const text = String(value || "");
  if (text.startsWith("/") && !text.startsWith("//") && !text.includes("\\")) {
    if (text.startsWith("/login") || text.startsWith("/logout")) return "/";
    return text;
  }
  try {
    const target = new URL(text);
    if (target.protocol !== "https:") return "/";
    if (target.username || target.password || target.port) return "/";
    if (!TRUSTED_NEXT_HOSTS.has(target.hostname)) return "/";
    return target.href;
  } catch (error) {
    return "/";
  }
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch (error) {
    return false;
  }
}

async function handleLogin(request, env, cfg) {
  const ip = clientIp(request);
  const blocked = loginBlocked(ip);
  if (blocked) {
    return htmlResponse(
      loginPage({
        error: `Too many failed attempts. Try again in ${blocked} seconds.`,
      }),
      429,
      { "Retry-After": String(blocked) },
    );
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  let data;
  try {
    if (contentType.includes("application/json")) {
      data = await request.json();
    } else if (
      contentType.includes("application/x-www-form-urlencoded") ||
      contentType.includes("multipart/form-data")
    ) {
      const form = await request.formData();
      data = {
        username: form.get("username"),
        password: form.get("password"),
        next: form.get("next"),
      };
    } else {
      return htmlResponse(
        loginPage({ error: "Unsupported login request." }),
        400,
      );
    }
  } catch (error) {
    return htmlResponse(loginPage({ error: "Could not read the login request." }), 400);
  }

  if (!data || typeof data !== "object") {
    return htmlResponse(loginPage({ error: "Could not read the login request." }), 400);
  }

  const username = String(data.username || "").trim().slice(0, 128);
  const password = String(data.password || "").slice(0, 512);
  const next = safeNext(data.next);
  if (!username || !password) {
    return htmlResponse(
      loginPage({ next, username, error: "Enter your username and password." }),
      400,
    );
  }

  if (!(await credentialsValid(username, password, cfg))) {
    recordLoginFailure(ip);
    return htmlResponse(
      loginPage({ next, username, error: "Invalid username or password." }),
      401,
    );
  }

  LOGIN_FAILS.delete(ip);
  const token = await createSession(cfg);
  const secure = new URL(request.url).protocol === "https:";
  return redirect(next, { "Set-Cookie": sessionCookie(token, secure, cfg) });
}

function agentError(error) {
  const timedOut = error && (error.name === "AbortError" || error.name === "TimeoutError");
  return json(502, {
    error: timedOut ? "agent_timeout" : "agent_unreachable",
  });
}

async function proxyAgent(request, url, cfg, agentPath) {
  const target = cfg.agentUrl + agentPath + url.search;
  const headers = new Headers();
  headers.set("Authorization", `Bearer ${cfg.token}`);
  headers.set("Accept", "application/json");
  headers.set("X-Ghoufy-Proxy", `vps-worker/${VERSION}`);
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers.set("Content-Type", contentType);

  const init = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD" && request.body) {
    init.body = request.body;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  init.signal = controller.signal;

  let response;
  try {
    response = await fetch(target, init);
  } catch (error) {
    clearTimeout(timer);
    return agentError(error);
  }
  clearTimeout(timer);

  if (response.status === 401 || response.status === 403) {
    if (response.body) {
      try {
        await response.body.cancel();
      } catch (error) {}
    }
    return json(502, { error: "agent_auth_failed" });
  }

  const out = new Headers();
  out.set(
    "Content-Type",
    response.headers.get("Content-Type") || "application/json; charset=utf-8",
  );
  out.set("Cache-Control", "no-store, max-age=0");
  out.set("X-Content-Type-Options", "nosniff");
  out.set("X-Ghoufy-Agent", String(response.status));
  const exitCode = response.headers.get("X-Exit-Code");
  if (exitCode) out.set("X-Exit-Code", exitCode);
  const retryAfter = response.headers.get("Retry-After");
  if (retryAfter) out.set("Retry-After", retryAfter);

  return new Response(response.body, {
    status: response.status,
    headers: out,
  });
}

const PTY_ROUTES = {
  "/api/pty/create": { path: "/pty/create", method: "POST" },
  "/api/pty/output": { path: "/pty/output", method: "GET" },
  "/api/pty/input": { path: "/pty/input", method: "POST" },
  "/api/pty/resize": { path: "/pty/resize", method: "POST" },
  "/api/pty/close": { path: "/pty/close", method: "POST" },
};

const SESSION_PATTERN = /^web-[a-z0-9]{6,32}$/;

async function handleApi(request, url, cfg) {
  const path = url.pathname;

  if (path === "/api/stats" || path === "/api/health") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    return proxyAgent(
      request,
      url,
      cfg,
      path === "/api/stats" ? "/stats" : "/health",
    );
  }

  const route = PTY_ROUTES[path];
  if (route) {
    if (request.method !== route.method) return methodNotAllowed([route.method]);
    const session = url.searchParams.get("session") || "";
    if (!SESSION_PATTERN.test(session)) {
      return json(400, { error: "invalid_session" });
    }
    return proxyAgent(request, url, cfg, route.path);
  }

  return json(404, { error: "not_found" });
}

function notFoundPage() {
  return layout({
    title: "Not found",
    content: `<main class="wrap">
  <section class="page-head">
    <div><p class="eyebrow">404</p><h1>Not found</h1><p class="lede">That page does not exist.</p></div>
  </section>
  <p><a class="btn ghost" href="/">Back to dashboard</a></p>
</main>`,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cfg = getConfig(env);
    const secure = url.protocol === "https:";

    if (path === "/healthz") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return json(200, { ok: true, service: "ghoufy-vps", version: VERSION });
    }

    if (path === "/login") {
      const session = await readSession(request, cfg);
      if (request.method === "GET") {
        if (session) return redirect(safeNext(url.searchParams.get("next")));
        return htmlResponse(
          loginPage({ next: safeNext(url.searchParams.get("next")) }),
        );
      }
      if (request.method === "POST") {
        if (!sameOrigin(request)) {
          return htmlResponse(loginPage({ error: "Invalid request origin." }), 403);
        }
        if (session) return redirect("/");
        return handleLogin(request, env, cfg);
      }
      return methodNotAllowed(["GET", "POST"]);
    }

    if (path === "/logout") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      if (!sameOrigin(request)) return json(403, { error: "bad_origin" });
      return redirect("/login", { "Set-Cookie": expiredCookie(secure, cfg) });
    }

    const session = await readSession(request, cfg);
    if (!session) {
      if (path.startsWith("/api/")) {
        return json(401, { error: "unauthorized" });
      }
      const next = path + url.search;
      return redirect(`/login?next=${encodeURIComponent(next)}`);
    }

    if (path.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "POST") {
        return methodNotAllowed(["GET", "POST"]);
      }
      if (request.method === "POST" && !sameOrigin(request)) {
        return json(403, { error: "bad_origin" });
      }
      return handleApi(request, url, cfg);
    }

    if (request.method !== "GET") return methodNotAllowed(["GET"]);

    if (path === "/") return htmlResponse(dashboardPage());
    if (path === "/remote") return htmlResponse(remotePage(cfg));
    if (path === "/terminal") return htmlResponse(terminalPage(cfg));

    return htmlResponse(notFoundPage(), 404);
  },
};
