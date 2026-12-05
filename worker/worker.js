/**
 * Ghoufy SSH Worker.
 * Public, token-protected edge for the single-port VM agent.
 *
 * Request:   curl -H "Authorization: Bearer <token>" ...
 * Upstream:  https://app-6hxyk0u5l0.ca-central-2.artificiallabs.net/ssh/...
 */

const VERSION = "1.0.0";

const HELP = {
  service: "ghoufy-ssh-worker",
  version: VERSION,
  auth: "Authorization: Bearer <GHOUFY_TOKEN>",
  endpoints: {
    "GET /health": "edge + agent health",
    "POST /exec": "raw shell command in body; streamed; add ?buffered=1 for clean output and X-Exit-Code",
    "GET /exec?cmd=...": "buffered command execution",
    "POST /upload?path=/tmp/file": "raw request body uploaded to path",
    "GET /download?path=/etc/os-release": "download a file",
    "GET /sessions": "list persistent shell sessions",
    "POST /sessions?name=work": "create a persistent session",
    "DELETE /sessions?name=work": "delete a persistent session",
    "POST /interrupt?session=main": "interrupt the running command; add &hard=1 to kill the session",
  },
};

function json(status, payload, extra) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(extra || {}),
    },
  });
}

function authorized(request, env) {
  const supplied = request.headers.get("Authorization") || "";
  const expected = (env.GHOUFY_TOKEN || "").trim();
  if (!expected) return false;
  return supplied === `Bearer ${expected}`;
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);

    if (!authorized(request, env)) {
      return json(
        401,
        { error: "unauthorized", hint: "Send Authorization: Bearer <token>" },
        { "WWW-Authenticate": "Bearer" },
      );
    }

    if (incoming.pathname === "/") {
      return json(200, HELP);
    }

    const upstream = (env.UPSTREAM || "").replace(/\/+$/, "");
    if (!upstream) {
      return json(500, { error: "UPSTREAM is not configured" });
    }

    let path = incoming.pathname;
    if (path === "/ssh") path = "/";
    if (path.startsWith("/ssh/")) path = path.slice(4);

    let target;
    try {
      target = new URL(upstream + "/ssh" + path);
      target.search = incoming.search;
    } catch (error) {
      return json(500, { error: "invalid_upstream", detail: String(error) });
    }

    const headers = new Headers();
    for (const name of [
      "accept",
      "accept-language",
      "content-type",
      "range",
      "if-range",
      "user-agent",
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("Authorization", `Bearer ${(env.GHOUFY_TOKEN || "").trim()}`);
    headers.set("X-Ghoufy-Proxy", `cloudflare-worker/${VERSION}`);

    const init = {
      method: request.method,
      headers,
      redirect: "manual",
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    let response;
    try {
      response = await fetch(target.toString(), init);
    } catch (error) {
      return json(502, {
        error: "upstream_unreachable",
        upstream,
        detail: String(error && error.message ? error.message : error),
      });
    }

    const outHeaders = new Headers(response.headers);
    for (const name of [
      "content-encoding",
      "content-length",
      "transfer-encoding",
      "connection",
      "keep-alive",
    ]) {
      outHeaders.delete(name);
    }
    outHeaders.set("X-Ghoufy-Worker", VERSION);
    outHeaders.set("Cache-Control", "no-store");

    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  },
};
