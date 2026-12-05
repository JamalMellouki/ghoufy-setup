/**
 * Ghoufy OpenCode Worker.
 *
 * Serves the OpenCode V2 web UI at its own hostname. The UI itself has no
 * password prompt: this Worker validates the signed session shared with the
 * `vps` console, then injects the internal proxy token expected by nginx.
 *
 * Public surface:
 *   GET /healthz   liveness (no auth)
 *   *   /          proxied to the VM's internal OpenCode server
 */

const VERSION = "1.0.0";
const SESSION_COOKIE = "ghoufy_sso";
const DEFAULT_UPSTREAM =
  "https://app-6hxyk0u5l0.ca-central-2.artificiallabs.net/ssh/opencode";
const DEFAULT_CONSOLE_URL = "https://vps.ghoufrita.workers.dev";
const DEFAULT_PUBLIC_URL = "https://opencode.ghoufrita.workers.dev";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function getConfig(env) {
  return {
    upstream: trimSlash(env.OPENCODE_UPSTREAM || DEFAULT_UPSTREAM),
    consoleUrl: trimSlash(env.CONSOLE_URL || DEFAULT_CONSOLE_URL),
    publicUrl: trimSlash(env.PUBLIC_URL || DEFAULT_PUBLIC_URL),
    token: String(env.OPENCODE_TOKEN || "").trim(),
    secret: String(env.UI_SESSION_SECRET || "").trim(),
  };
}

function json(status, payload, extra) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      ...(extra || {}),
    },
  });
}

function redirect(location, extra) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow",
      ...(extra || {}),
    },
  });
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

async function readSession(request, cfg) {
  if (!cfg.secret) return null;
  const raw = getCookie(request, SESSION_COOKIE);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  if (!(await verifyText(payload, signature, cfg.secret))) return null;
  try {
    const data = JSON.parse(decoder.decode(fromB64url(payload)));
    if (!data || typeof data.u !== "string" || !data.u) return null;
    if (!Number.isFinite(data.e) || data.e <= Date.now()) return null;
    return data;
  } catch (error) {
    return null;
  }
}

function sameOrigin(request, cfg) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  return origin === cfg.publicUrl;
}

function loginUrlFor(url, cfg) {
  const login = new URL(cfg.consoleUrl + "/login");
  login.searchParams.set("next", url.href);
  return login.toString();
}

function filterRequestHeaders(request, cfg) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    if (lower === "host" || lower === "cookie" || lower === "authorization") continue;
    if (lower === "origin") continue;
    if (lower === "referer") continue;
    if (lower.startsWith("cf-")) continue;
    if (lower.startsWith("x-forwarded-")) continue;
    if (lower.startsWith("x-real-ip")) continue;
    if (lower.startsWith("x-ghoufy-")) continue;
    headers.set(name, value);
  }
  const origin = request.headers.get("Origin");
  if (origin) headers.set("Origin", cfg.publicUrl);
  headers.set("X-Forwarded-Host", new URL(cfg.publicUrl).host);
  headers.set("X-Forwarded-Proto", "https");
  headers.set("X-Ghoufy-Opencode-Token", cfg.token);
  headers.set("X-Ghoufy-Proxy", `opencode-worker/${VERSION}`);
  return headers;
}

function filterResponseHeaders(response, cfg) {
  const headers = new Headers();
  for (const [name, value] of response.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    if (lower === "set-cookie") continue;
    if (lower === "content-encoding" || lower === "content-length") continue;
    headers.set(name, value);
  }
  const location = headers.get("Location");
  if (location && /^http:\/\/(127\.0\.0\.1|localhost):\d+/i.test(location)) {
    headers.set("Location", location.replace(/^http:\/\/(127\.0\.0\.1|localhost):\d+/i, cfg.publicUrl));
  }
  headers.set("X-Ghoufy-Opencode", String(response.status));
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return headers;
}

async function proxy(request, url, cfg) {
  if (!cfg.token) {
    return json(500, { error: "opencode_proxy_token_missing" });
  }

  const upstream = new URL(cfg.upstream);
  const basePath = upstream.pathname.replace(/\/+$/, "");
  upstream.pathname = basePath + (url.pathname.startsWith("/") ? url.pathname : `/${url.pathname}`);
  upstream.search = url.search;

  const init = {
    method: request.method,
    headers: filterRequestHeaders(request, cfg),
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD" && request.body) {
    init.body = request.body;
  }

  let response;
  try {
    response = await fetch(upstream.toString(), init);
  } catch (error) {
    return json(502, { error: "opencode_unreachable" });
  }

  return new Response(response.body, {
    status: response.status,
    headers: filterResponseHeaders(response, cfg),
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cfg = getConfig(env);

    if (url.pathname === "/healthz") {
      if (request.method !== "GET") {
        return json(405, { error: "method_not_allowed" }, { Allow: "GET" });
      }
      return json(200, { ok: true, service: "ghoufy-opencode", version: VERSION });
    }

    const session = await readSession(request, cfg);
    if (!session) {
      if (url.pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) {
        return json(401, { error: "unauthorized" });
      }
      return redirect(loginUrlFor(url, cfg));
    }

    if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request, cfg)) {
      return json(403, { error: "bad_origin" });
    }

    return proxy(request, url, cfg);
  },
};
