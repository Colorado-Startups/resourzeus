// Resourzeus Desktop HUD controller (<= 15 KB strict-CSP module).
// Never accesses or receives raw bearer tokens; delegates privileged actions to Rust Tauri IPC.

let approvedClientLabels = [];

async function loadApprovedClientsManifest() {
  if (typeof globalThis.fetch === "function" && !globalThis.process?.versions?.node) {
    const res = await globalThis.fetch(new URL("./approved-clients.json", import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }
  const fs = await import("node:fs");
  const url = new URL("./approved-clients.json", import.meta.url);
  return JSON.parse(fs.readFileSync(url, "utf8"));
}

export async function loadApprovedClientLabels() {
  try {
    const manifest = await loadApprovedClientsManifest();
    if (Array.isArray(manifest?.clients) && manifest.clients.length > 0) {
      return manifest.clients.map((c) => String(c.name ?? c.id));
    }
  } catch {
    // Fall back to Rust Tauri IPC if static manifest fetch is unavailable.
  }
  const summary = await invokeTauri("client_manifest_summary", {
    directoryName: "Community Resource Directory",
  });
  return Array.isArray(summary?.clients) ? summary.clients.map(String) : [];
}

const DEFAULT_SNAPSHOT = {
  endowed_launch_percent: 53,
  covered_cells: 5,
  total_cells: 12,
  shields: [
    { id: "clean-atlas", name: "Clean Atlas", plain_label: "Duplicate audit", passed: true },
    { id: "live-beacon", name: "Live Beacon", plain_label: "Link freshness", passed: true },
    { id: "pure-scroll", name: "Pure Scroll", plain_label: "Safety & AI hygiene", passed: true },
    { id: "zero-fog", name: "Zero Fog", plain_label: "Coverage completeness", passed: false },
    { id: "pantheon-sync", name: "Pantheon Sync", plain_label: "MCP & Web quality", passed: false },
  ],
  coverage_cells: [
    { category: "funding", region: "metro-central", count: 1, band: "seeded" },
    { category: "programs", region: "metro-north", count: 2, band: "seeded" },
    { category: "communities-and-spaces", region: "metro-central", count: 1, band: "seeded" },
    { category: "communities-and-spaces", region: "metro-north", count: 1, band: "seeded" },
    { category: "service-providers", region: "statewide", count: 1, band: "seeded" },
  ],
  micro_bounties: [
    { id: "gap-funding-metro-north", title: "Add 1 Funding listing in North Metro", estimated_seconds: 60 },
    { id: "gap-programs-statewide", title: "Add 1 Programs listing in Statewide", estimated_seconds: 60 },
  ],
};

function invokeTauri(cmd, args = {}) {
  const api = globalThis.__TAURI__?.core;
  if (!api || typeof api.invoke !== "function") {
    return Promise.resolve(null);
  }
  return api.invoke(cmd, args);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderSnapshot(snapshot) {
  const pct = Math.max(20, Math.min(100, Number(snapshot.endowed_launch_percent ?? 20)));
  const pctEl = document.getElementById("mastery-pct");
  const fillEl = document.getElementById("mastery-fill");
  const wrapEl = document.getElementById("mastery-bar-wrap");
  if (pctEl) pctEl.textContent = `${pct}% Mastery`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (wrapEl) wrapEl.setAttribute("aria-valuenow", String(pct));

  const shieldHost = document.getElementById("shield-list");
  if (shieldHost) {
    shieldHost.replaceChildren();
    for (const s of snapshot.shields ?? []) {
      const card = el("div", `shield-card ${s.passed ? "ok" : "warn"}`);
      const title = el("strong", "", `${s.name} (${s.plain_label})`);
      const state = el("div", "", s.passed ? "Active shield" : "Needs completion");
      card.append(title, state);
      shieldHost.appendChild(card);
    }
  }

  const summary = document.getElementById("fog-summary");
  if (summary) summary.textContent = `${snapshot.covered_cells ?? 0} / ${snapshot.total_cells ?? 0} cells covered`;

  const matrixHost = document.getElementById("fog-matrix");
  if (matrixHost) {
    matrixHost.replaceChildren();
    const table = el("table", "fog");
    const head = el("tr");
    for (const col of ["Category", "Region", "Count", "Fog Band"]) {
      head.appendChild(el("th", "", col));
    }
    table.appendChild(head);
    for (const cell of snapshot.coverage_cells ?? []) {
      const tr = el("tr", `band-${cell.band}`);
      tr.append(
        el("td", "", cell.category),
        el("td", "", cell.region),
        el("td", "", String(cell.count)),
        el("td", "", cell.band),
      );
      table.appendChild(tr);
    }
    matrixHost.appendChild(table);
  }

  const bountyHost = document.getElementById("bounty-list");
  if (bountyHost) {
    bountyHost.replaceChildren();
    for (const b of snapshot.micro_bounties ?? []) {
      bountyHost.appendChild(el("li", "", `${b.title} (~${b.estimated_seconds ?? 60}s)`));
    }
  }
}

export function bindDesktopControls() {
  const hudBtn = document.getElementById("toggle-hud");
  const motionBtn = document.getElementById("toggle-motion");
  const chipHost = document.getElementById("client-chips");

  if (chipHost) {
    void loadApprovedClientLabels().then((labels) => {
      approvedClientLabels = labels;
      chipHost.replaceChildren();
      for (const label of labels) {
        chipHost.appendChild(el("span", "chip", label));
      }
    });
  }

  hudBtn?.addEventListener("click", () => {
    const hidden = document.body.dataset.gameHud === "hidden";
    document.body.dataset.gameHud = hidden ? "shown" : "hidden";
    hudBtn.textContent = hidden ? "Hide Game HUD" : "Show Game HUD";
    hudBtn.setAttribute("aria-pressed", String(!hidden));
  });

  motionBtn?.addEventListener("click", () => {
    const paused = document.body.dataset.motion === "paused";
    document.body.dataset.motion = paused ? "active" : "paused";
    motionBtn.textContent = paused ? "Pause motion" : "Resume motion";
    motionBtn.setAttribute("aria-pressed", String(!paused));
  });

  document.getElementById("btn-init")?.addEventListener("click", async () => {
    const pack = document.getElementById("pack-select")?.value ?? "startups";
    const status = document.getElementById("workspace-status");
    const reply = await invokeTauri("atlas_snapshot", { pack });
    if (reply) renderSnapshot(reply);
    else renderSnapshot(DEFAULT_SNAPSHOT);
    if (status) status.textContent = `Loaded (${pack})`;
  });

  document.getElementById("btn-builder-mcp")?.addEventListener("click", async () => {
    const log = document.getElementById("mcp-log");
    const status = await invokeTauri("start_builder_mcp");
    if (log) log.textContent = JSON.stringify(status ?? { running: false, mode: "browser-preview" }, null, 2);
  });

  document.getElementById("btn-export-zip")?.addEventListener("click", async () => {
    const log = document.getElementById("mcp-log");
    const dirName = document.getElementById("dir-name")?.value ?? "Community Resource Directory";
    const reply = await invokeTauri("client_manifest_summary", { directoryName: dirName });
    if (log) {
      if (!reply && approvedClientLabels.length === 0) {
        approvedClientLabels = await loadApprovedClientLabels();
      }
      log.textContent = JSON.stringify(reply ?? { approved_clients: approvedClientLabels.length, skill: ".agents/skills/resourzeus/SKILL.md" }, null, 2);
    }
  });

  document.getElementById("btn-check-accounts")?.addEventListener("click", async () => {
    const log = document.getElementById("account-log");
    const gh = await invokeTauri("github_auth_status");
    const cf = await invokeTauri("cloudflare_auth_status");
    if (log) {
      log.textContent = JSON.stringify({ github: gh ?? { connected: false }, cloudflare: cf ?? { connected: false } }, null, 2);
    }
  });

  document.getElementById("btn-open-approve")?.addEventListener("click", async () => {
    const dirName = document.getElementById("dir-name")?.value ?? "Community Resource Directory";
    await invokeTauri("open_approve_window", { directoryName: dirName, branch: "feat/directory-update" });
  });

  renderSnapshot(DEFAULT_SNAPSHOT);
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", bindDesktopControls);
}
