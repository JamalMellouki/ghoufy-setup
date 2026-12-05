import { layout } from "./styles.js";

const DASHBOARD_SCRIPT = `
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  function setText(id, value) {
    var el = $(id);
    if (el) el.textContent = value == null ? "\\u2014" : String(value);
  }
  function fmtBytes(bytes) {
    bytes = Number(bytes) || 0;
    if (bytes < 1024) return bytes + " B";
    var units = ["KB", "MB", "GB", "TB"];
    var index = -1;
    do {
      bytes /= 1024;
      index += 1;
    } while (bytes >= 1024 && index < units.length - 1);
    var digits = bytes >= 100 ? 0 : bytes >= 10 ? 1 : 2;
    return bytes.toFixed(digits) + " " + units[index];
  }
  function pct(value) {
    return Math.max(0, Math.min(100, Number(value) || 0));
  }
  function paintBar(id, value) {
    var el = $(id);
    if (!el) return;
    var number = pct(value);
    el.style.width = number + "%";
    el.className = number >= 90 ? "bad" : number >= 75 ? "warn" : "";
  }
  function fmtDate(timestamp) {
    if (!timestamp) return "\\u2014";
    try {
      return new Date(timestamp * 1000).toLocaleString(undefined, {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
      });
    } catch (error) {
      return "\\u2014";
    }
  }
  function chip(text, accent, title) {
    var span = document.createElement("span");
    span.className = "chip" + (accent ? " accent" : "");
    span.textContent = text;
    if (title) span.title = title;
    return span;
  }
  function setOnline(online, detail) {
    var live = $("edge-live");
    if (live) live.classList.toggle("off", !online);
    setText("edge-live-text", online ? "Live" : "Offline");
    var offline = $("offline");
    if (offline) offline.classList.toggle("hidden", online);
    if (!online) {
      setText("offline-text", detail || "The agent did not answer. Retrying automatically.");
      setText("stat-status", "Offline");
      $("stat-status").className = "stat-value value-bad";
      setText("stat-status-sub", "Agent unreachable");
      var dot = $("status-dot");
      if (dot) dot.className = "micro-dot bad";
    }
  }
  function renderHealth(checks, warnings) {
    var box = $("health-content");
    if (!box) return;
    box.textContent = "";
    checks.forEach(function (check) {
      var row = document.createElement("div");
      row.className = "check";
      var mark = document.createElement("span");
      mark.className = "check-mark " + (check.ok ? "ok" : "bad");
      mark.textContent = check.ok ? "\\u2713" : "!";
      var label = document.createElement("span");
      label.className = "check-label";
      label.textContent = check.label;
      var value = document.createElement("strong");
      value.textContent = check.value;
      row.appendChild(mark);
      row.appendChild(label);
      row.appendChild(value);
      box.appendChild(row);
    });
    var banner = $("warnings");
    var list = $("warning-list");
    if (!banner || !list) return;
    list.textContent = "";
    if (!warnings.length) {
      banner.classList.add("hidden");
      return;
    }
    warnings.forEach(function (warning) {
      var item = document.createElement("li");
      item.textContent = warning;
      list.appendChild(item);
    });
    banner.classList.remove("hidden");
  }
  function renderServices(keyServices, runningServices) {
    var box = $("key-services");
    if (!box) return;
    box.textContent = "";
    keyServices.forEach(function (service) {
      var row = document.createElement("div");
      row.className = "service-row";
      var dot = document.createElement("span");
      dot.className = "service-dot " + (service.active === "active" ? "ok" : "bad");
      var name = document.createElement("span");
      name.className = "service-name";
      name.textContent = String(service.name || "").replace(/\\.service$/, "");
      name.title = service.name || "";
      var desc = document.createElement("span");
      desc.className = "service-desc";
      desc.textContent = service.description || "";
      var badge = document.createElement("span");
      badge.className = "badge " + (service.active === "active" ? "ok" : "bad");
      badge.textContent = service.active || "unknown";
      badge.title = "sub: " + (service.sub || "?") + " · " + (service.enabled || "unknown");
      row.appendChild(dot);
      row.appendChild(name);
      row.appendChild(desc);
      row.appendChild(badge);
      box.appendChild(row);
    });
    var list = $("running-services");
    if (list) {
      list.textContent = "";
      runningServices.forEach(function (service) {
        var row = document.createElement("div");
        row.className = "run-item";
        var unit = document.createElement("span");
        unit.textContent = String(service.unit || "").replace(/\\.service$/, "");
        var description = document.createElement("span");
        description.textContent = service.description || "";
        row.appendChild(unit);
        row.appendChild(description);
        list.appendChild(row);
      });
    }
  }
  function renderMounts(mounts) {
    var body = $("mounts");
    if (!body) return;
    body.textContent = "";
    if (!mounts.length) {
      var empty = document.createElement("tr");
      var cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "muted";
      cell.textContent = "No mounted filesystems reported.";
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    mounts.forEach(function (mount) {
      var row = document.createElement("tr");
      var mountCell = document.createElement("td");
      mountCell.className = "mono";
      mountCell.textContent = mount.mount;
      var fsCell = document.createElement("td");
      fsCell.className = "mono muted";
      fsCell.textContent = mount.filesystem;
      var sizeCell = document.createElement("td");
      sizeCell.className = "mono";
      sizeCell.textContent = fmtBytes(mount.size);
      var usedCell = document.createElement("td");
      usedCell.className = "mono";
      usedCell.textContent = fmtBytes(mount.used);
      var usageCell = document.createElement("td");
      usageCell.className = "usage-cell";
      var wrap = document.createElement("div");
      wrap.className = "mini-bar";
      var progress = document.createElement("div");
      progress.className = "progress";
      var fill = document.createElement("span");
      var usage = pct(mount.usage_pct);
      fill.style.width = usage + "%";
      fill.className = usage >= 90 ? "bad" : usage >= 75 ? "warn" : "";
      progress.appendChild(fill);
      var text = document.createElement("span");
      text.className = "mono";
      text.textContent = usage.toFixed(1) + "%";
      wrap.appendChild(progress);
      wrap.appendChild(text);
      usageCell.appendChild(wrap);
      row.appendChild(mountCell);
      row.appendChild(fsCell);
      row.appendChild(sizeCell);
      row.appendChild(usedCell);
      row.appendChild(usageCell);
      body.appendChild(row);
    });
  }
  function renderBlockDevices(devices) {
    var box = $("blockdevices");
    if (!box) return;
    box.textContent = "";
    var flat = [];
    function walk(list, depth) {
      (list || []).forEach(function (device) {
        flat.push({ device: device, depth: depth });
        if (device.children) walk(device.children, depth + 1);
      });
    }
    walk(devices, 0);
    if (!flat.length) {
      box.appendChild(chip("No block devices reported", false, ""));
      return;
    }
    flat.slice(0, 12).forEach(function (entry) {
      var device = entry.device;
      var text = (entry.depth ? "\\u2514 " : "") + device.name + " · " + fmtBytes(device.size) + " · " + (device.type || "disk");
      var title = [device.model, device.fstype, device.mountpoint].filter(Boolean).join(" · ");
      box.appendChild(chip(text, entry.depth === 0, title));
    });
  }
  function render(data) {
    var cpu = data.cpu || {};
    var memory = data.memory || {};
    var swap = data.swap || {};
    var disk = data.disk || {};
    var uptime = data.uptime || {};
    var network = data.network || {};
    var services = data.services || {};
    var health = data.health || { ok: true, warnings: [] };
    var mounts = disk.mounts || [];
    var keyServices = services.key || [];
    var runningServices = services.running || [];
    var warnings = health.warnings || [];
    var root = null;
    mounts.forEach(function (mount) { if (mount.mount === "/") root = mount; });
    if (!root && mounts.length) root = mounts[0];
    var cpuPct = pct(cpu.usage_pct);
    var memPct = pct(memory.usage_pct);
    var swapPct = pct(swap.usage_pct);
    var rootPct = root ? pct(root.usage_pct) : 0;
    var load = cpu.load || [0, 0, 0];
    var ips = network.ips || [];
    var healthy = health.ok !== false && !warnings.length;

    setText("head-host", data.hostname || "unknown");
    document.title = (data.hostname || "VPS") + " · Ghoufy";

    setText("stat-status", healthy ? "Healthy" : "Attention");
    $("stat-status").className = "stat-value " + (healthy ? "value-good" : "value-warn");
    setText("stat-status-sub", runningServices.length + " services running");
    $("status-dot").className = "micro-dot " + (healthy ? "ok" : "warn");

    setText("stat-uptime", uptime.pretty || "\\u2014");
    setText("stat-uptime-sub", uptime.boot_time ? "Since " + fmtDate(uptime.boot_time) : "\\u2014");

    setText("stat-cpu", cpuPct.toFixed(1) + "%");
    setText("stat-cpu-sub", (cpu.cores || 0) + " cores · load " + load[0]);
    paintBar("bar-cpu", cpuPct);

    setText("stat-mem", memPct.toFixed(1) + "%");
    setText("stat-mem-sub", fmtBytes(memory.used) + " of " + fmtBytes(memory.total));
    paintBar("bar-mem", memPct);

    setText("stat-disk", root ? rootPct.toFixed(1) + "%" : "n/a");
    setText("stat-disk-sub", root ? fmtBytes(root.used) + " of " + fmtBytes(root.size) : "No root mount");
    paintBar("bar-disk", rootPct);

    setText("stat-net", ips[0] || data.hostname || "\\u2014");
    setText("stat-net-sub", ips.length > 1 ? (ips.length - 1) + " more addresses" : "Primary address");

    setText("cpu-pct", cpuPct.toFixed(1) + "%");
    paintBar("cpu-bar", cpuPct);
    setText("cpu-load", "Load " + load.map(function (value) { return Number(value).toFixed(2); }).join(" · "));
    setText("cpu-cores", (cpu.cores || 0) + " cores");
    setText("cpu-model", cpu.model || "Unknown CPU");

    setText("mem-pct", memPct.toFixed(1) + "%");
    paintBar("mem-bar", memPct);
    setText("mem-use", "Used " + fmtBytes(memory.used) + " of " + fmtBytes(memory.total));
    setText("mem-free", fmtBytes(memory.available) + " available");
    setText("mem-detail", "Buffers " + fmtBytes(memory.buffers) + " · Cached " + fmtBytes(memory.cached) + " · Free " + fmtBytes(memory.free));

    setText("swap-pct", swapPct.toFixed(1) + "%");
    paintBar("swap-bar", swapPct);
    setText("swap-use", swap.total ? fmtBytes(swap.used) + " of " + fmtBytes(swap.total) : "No swap");
    setText("swap-devices", (swap.devices || []).length + " device" + ((swap.devices || []).length === 1 ? "" : "s"));
    var zram = (data.zram || []).map(function (entry) {
      return entry.name + " · " + entry.algorithm + " · " + entry.disksize;
    }).join("  |  ");
    setText("zram-line", zram ? "zram: " + zram : "zram: not active");

    setText("hw-host", data.hostname || "\\u2014");
    setText("hw-os", (data.os && data.os.name) || "\\u2014");
    setText("hw-kernel", (data.os && data.os.kernel) || "\\u2014");
    setText("hw-arch", (data.os && data.os.arch) || "\\u2014");
    setText("hw-cpu", cpu.model || "\\u2014");
    setText("hw-cores", cpu.cores || "\\u2014");
    setText("hw-agent", (data.service || "Ghoufy") + " v" + (data.version || "?"));
    setText("hw-boot", uptime.boot_time ? fmtDate(uptime.boot_time) : "\\u2014");

    var ipBox = $("ips");
    if (ipBox) {
      ipBox.textContent = "";
      if (ips.length) {
        ips.forEach(function (ip) { ipBox.appendChild(chip(ip, true, "")); });
      } else {
        ipBox.appendChild(chip("No address reported", false, ""));
      }
    }

    setText("storage-tag", mounts.length + " mount" + (mounts.length === 1 ? "" : "s"));
    renderMounts(mounts);
    renderBlockDevices(disk.blockdevices || []);

    setText("running-count", runningServices.length + " running");
    setText("services-tag", keyServices.filter(function (service) { return service.active === "active"; }).length + "/" + keyServices.length + " core");
    renderServices(keyServices, runningServices);

    var checks = [
      { label: "CPU usage", ok: cpuPct < 90, value: cpuPct.toFixed(1) + "%" },
      { label: "Memory usage", ok: memPct < 90, value: memPct.toFixed(1) + "%" },
      { label: "Root disk", ok: !root || rootPct < 90, value: root ? rootPct.toFixed(1) + "%" : "n/a" },
      { label: "Swap", ok: !swap.total || swapPct < 90, value: swap.total ? swapPct.toFixed(1) + "%" : "n/a" },
      {
        label: "Core services",
        ok: keyServices.length > 0 && keyServices.every(function (service) { return service.active === "active"; }),
        value: keyServices.filter(function (service) { return service.active === "active"; }).length + "/" + keyServices.length
      },
      { label: "Agent health", ok: health.ok !== false, value: warnings.length ? warnings.length + " warning" + (warnings.length === 1 ? "" : "s") : "nominal" }
    ];
    renderHealth(checks, warnings);

    setText("temp", data.temperature_c == null ? "n/a" : data.temperature_c + " °C");
    setText("health-kernel", (data.os && data.os.kernel) || "\\u2014");
    setText("updated", "Updated " + new Date().toLocaleTimeString());
    setOnline(true);
  }

  var timer = null;
  var busy = false;
  async function load() {
    if (busy) return;
    busy = true;
    try {
      var response = await fetch("/api/stats", { cache: "no-store", headers: { Accept: "application/json" } });
      if (response.status === 401) {
        location.href = "/login?next=%2F";
        return;
      }
      if (!response.ok) throw new Error("HTTP " + response.status);
      render(await response.json());
    } catch (error) {
      setOnline(false, "Last error: " + (error && error.message ? error.message : "connection failed") + " · retrying automatically.");
    } finally {
      busy = false;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 5000);
    }
  }

  var refresh = $("refresh");
  if (refresh) {
    refresh.addEventListener("click", function () {
      var button = refresh;
      button.textContent = "Refreshing…";
      load().finally(function () { button.textContent = "Refresh"; });
    });
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) load();
  });
  load();
})();
`;

export function dashboardPage() {
  const content = `
<main class="wrap">
  <section class="page-head">
    <div>
      <p class="eyebrow">Server / <span id="head-host">ghoufrita</span></p>
      <h1>Overview</h1>
      <p class="lede">Live health, hardware and services for your VM.</p>
    </div>
    <div class="head-meta">
      <span id="updated" class="muted mono">Connecting…</span>
      <button id="refresh" class="btn ghost sm" type="button">Refresh</button>
    </div>
  </section>

  <div id="offline" class="banner bad hidden">
    <strong>Agent unreachable.</strong>
    <span id="offline-text">Retrying automatically…</span>
  </div>
  <div id="warnings" class="banner warn hidden">
    <div><strong>Attention needed</strong><ul id="warning-list"></ul></div>
  </div>

  <section class="stats-grid" aria-label="Key metrics">
    <article class="stat">
      <div class="stat-top"><span>Status</span><span id="status-dot" class="micro-dot"></span></div>
      <div class="stat-value" id="stat-status">—</div>
      <div class="stat-sub" id="stat-status-sub">Connecting</div>
    </article>
    <article class="stat">
      <div class="stat-top"><span>Uptime</span><span>up</span></div>
      <div class="stat-value" id="stat-uptime">—</div>
      <div class="stat-sub" id="stat-uptime-sub">—</div>
    </article>
    <article class="stat">
      <div class="stat-top"><span>CPU</span><span>load</span></div>
      <div class="stat-value" id="stat-cpu">—</div>
      <div class="stat-sub" id="stat-cpu-sub">—</div>
      <div class="progress thin"><span id="bar-cpu"></span></div>
    </article>
    <article class="stat">
      <div class="stat-top"><span>Memory</span><span>ram</span></div>
      <div class="stat-value" id="stat-mem">—</div>
      <div class="stat-sub" id="stat-mem-sub">—</div>
      <div class="progress thin"><span id="bar-mem"></span></div>
    </article>
    <article class="stat">
      <div class="stat-top"><span>Disk</span><span>root</span></div>
      <div class="stat-value" id="stat-disk">—</div>
      <div class="stat-sub" id="stat-disk-sub">—</div>
      <div class="progress thin"><span id="bar-disk"></span></div>
    </article>
    <article class="stat">
      <div class="stat-top"><span>Network</span><span>ip</span></div>
      <div class="stat-value" id="stat-net">—</div>
      <div class="stat-sub" id="stat-net-sub">—</div>
    </article>
  </section>

  <div class="grid-main">
    <section class="card">
      <header class="card-head">
        <div><h2>Resources</h2><p>CPU, memory and swap in real time</p></div>
        <span class="tag mono" id="res-tag">live</span>
      </header>
      <div class="resource">
        <div class="res-head"><span>CPU</span><strong id="cpu-pct">—</strong></div>
        <div class="progress"><span id="cpu-bar"></span></div>
        <div class="res-meta"><span id="cpu-load">—</span><span id="cpu-cores">—</span></div>
        <p class="res-note" id="cpu-model">—</p>
      </div>
      <div class="resource">
        <div class="res-head"><span>Memory</span><strong id="mem-pct">—</strong></div>
        <div class="progress"><span id="mem-bar"></span></div>
        <div class="res-meta"><span id="mem-use">—</span><span id="mem-free">—</span></div>
        <p class="res-note" id="mem-detail">—</p>
      </div>
      <div class="resource">
        <div class="res-head"><span>Swap</span><strong id="swap-pct">—</strong></div>
        <div class="progress"><span id="swap-bar"></span></div>
        <div class="res-meta"><span id="swap-use">—</span><span id="swap-devices">—</span></div>
        <p class="res-note" id="zram-line">—</p>
      </div>
    </section>

    <section class="card">
      <header class="card-head">
        <div><h2>Hardware &amp; OS</h2><p>Platform and kernel details</p></div>
        <span class="tag mono">host</span>
      </header>
      <dl class="kv">
        <div><dt>Hostname</dt><dd id="hw-host">—</dd></div>
        <div><dt>Operating system</dt><dd id="hw-os">—</dd></div>
        <div><dt>Kernel</dt><dd id="hw-kernel">—</dd></div>
        <div><dt>Architecture</dt><dd id="hw-arch">—</dd></div>
        <div><dt>CPU</dt><dd id="hw-cpu">—</dd></div>
        <div><dt>Cores</dt><dd id="hw-cores">—</dd></div>
        <div><dt>Agent</dt><dd id="hw-agent">—</dd></div>
        <div><dt>Booted</dt><dd id="hw-boot">—</dd></div>
      </dl>
      <div class="chips" id="ips"></div>
    </section>
  </div>

  <section class="card">
    <header class="card-head">
      <div><h2>Storage</h2><p>Mounted filesystems and block devices</p></div>
      <span class="tag mono" id="storage-tag">—</span>
    </header>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mount</th><th>Filesystem</th><th>Size</th><th>Used</th><th>Usage</th></tr></thead>
        <tbody id="mounts"></tbody>
      </table>
    </div>
    <div class="chips" id="blockdevices"></div>
  </section>

  <div class="grid-main" style="margin-top:14px">
    <section class="card">
      <header class="card-head">
        <div><h2>Services</h2><p id="running-count">—</p></div>
        <span class="tag mono" id="services-tag">—</span>
      </header>
      <div class="service-list" id="key-services"></div>
      <details class="more">
        <summary>All running services</summary>
        <div class="run-list" id="running-services"></div>
      </details>
    </section>

    <section class="card">
      <header class="card-head">
        <div><h2>Health</h2><p>Automated checks from the agent</p></div>
        <span class="tag mono">checks</span>
      </header>
      <div id="health-content"></div>
      <div class="grid-two" style="margin:16px 0 0;gap:10px">
        <div class="resource" style="padding:0;border:0;margin:0">
          <div class="res-meta"><span>Temperature</span><strong id="temp" style="color:var(--text)">—</strong></div>
        </div>
        <div class="resource" style="padding:0;border:0;margin:0">
          <div class="res-meta"><span>Kernel</span><strong id="health-kernel" style="color:var(--text)">—</strong></div>
        </div>
      </div>
    </section>
  </div>

  <section class="section-head">
    <div><p class="eyebrow">Control</p><h2>Connect</h2></div>
    <span class="muted mono" style="font-size:11px">root@ghoufrita</span>
  </section>
  <div class="service-cards">
    <article class="service-card">
      <div class="service-icon">⌁</div>
      <h3>Remote access</h3>
      <p>SSH-grade control over HTTPS. Works with any tool that can run curl, including your coding agents.</p>
      <div class="mini-endpoint">ssh.ghoufrita.workers.dev</div>
      <div class="tool-badges"><span>VS Code</span><span>opencode</span><span>Claude Code</span><span>Cursor</span><span>Aider</span><span>Codex</span></div>
      <div class="card-actions">
        <a class="btn primary" href="/remote">Setup guide</a>
        <a class="btn ghost" href="https://ssh.ghoufrita.workers.dev" target="_blank" rel="noreferrer">Endpoint ↗</a>
      </div>
    </article>
    <article class="service-card accent">
      <div class="service-icon">&gt;_</div>
      <h3>Web terminal</h3>
      <p>A real PTY shell in the browser. Full keyboard input, colors, resize, scrollback and reconnect.</p>
      <div class="mini-endpoint">root@ghoufrita · xterm-256color</div>
      <div class="tool-badges"><span>PTY</span><span>Interactive</span><span>Auto-resize</span><span>Reconnect</span></div>
      <div class="card-actions">
        <a class="btn primary" href="/terminal">Open terminal</a>
      </div>
    </article>
    <article class="service-card">
      <div class="service-icon">oc</div>
      <h3>OpenCode</h3>
      <p>The full OpenCode V2 web workspace running on the VM. Signing in to this console unlocks it without a second password.</p>
      <div class="mini-endpoint">opencode.ghoufrita.workers.dev</div>
      <div class="tool-badges"><span>Web UI</span><span>Agent</span><span>Sessions</span><span>Shared sign-in</span></div>
      <div class="card-actions">
        <a class="btn primary" href="https://opencode.ghoufrita.workers.dev" target="_blank" rel="noreferrer">Open OpenCode</a>
      </div>
    </article>
  </div>
</main>`;

  return layout({
    title: "Dashboard",
    active: "dashboard",
    content,
    scripts: `<script>${DASHBOARD_SCRIPT}</script>`,
  });
}
