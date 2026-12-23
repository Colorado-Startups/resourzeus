// Compiles validated YAML corpus + taxonomy into AI bundles and Cloudflare Static Assets
// (index.html, styles.css, app.js <= 15 KB, resources.json, categories.json, atlas.json, resources-ai.md, sitemap.xml).

import fs from "node:fs";
import path from "node:path";
import { buildAtlasReport, classifyRecordQuality } from "./atlas.ts";
import {
  DEFAULT_LOCALE,
  formatLocaleDate,
  formatLocaleNumber,
  formatLocalePercent,
  isValidLocaleTag,
  normalizePlaceKey,
  normalizeRegionSlug,
  resolveDirectoryLocale,
  textDirectionForLocale,
} from "./locale.ts";
import { isStarterPackId } from "./packs.ts";
import { checkTree } from "./safety.ts";
import {
  broadRegionsFor,
  canonicalDomain,
  canonicalUrl,
  categoryFor,
  cityRegionMap,
  corridorsFor,
  defaultCorridorFor,
  defaultRegionFor,
  regionFor,
  validateRecord,
  validateTaxonomy,
} from "./schema.ts";
import type {
  AtlasReport,
  BundleDoc,
  EnrichedResource,
  LinkHealthReport,
  ResourceRecord,
  ResourzeusConfig,
  TaxonomyDoc,
} from "./types.ts";
import { parseResourceYaml } from "./yaml.ts";

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function validHttpUrl(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function mdCell(value: unknown): string {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function listYamlFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listYamlFiles(full));
    else if (entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))) out.push(full);
  }
  return out.sort();
}

export function loadConfig(root: string): ResourzeusConfig {
  const configPath = path.join(root, "resourzeus.config.yaml");
  if (!fs.existsSync(configPath)) {
    return {
      name: "Resourzeus Directory",
      topic: "startups",
      attribution: "Resourzeus is an AI directory agent built with Colorado Startups.",
    };
  }
  const raw = parseResourceYaml(fs.readFileSync(configPath, "utf8"), "resourzeus.config.yaml");
  const topicRaw = String(raw.topic ?? "startups");
  const topic = isStarterPackId(topicRaw) ? topicRaw : "startups";
  return {
    name: String(raw.name ?? "Resourzeus Directory"),
    topic,
    tagline: raw.tagline ? String(raw.tagline) : undefined,
    attribution: String(raw.attribution ?? "Resourzeus is an AI directory agent built with Colorado Startups."),
    repo_url: raw.repo_url ? String(raw.repo_url) : undefined,
    public_url: raw.public_url ? String(raw.public_url) : undefined,
    locale: raw.locale ? String(raw.locale) : undefined,
    default_region: raw.default_region ? String(raw.default_region) : undefined,
    data_dir: raw.data_dir ? String(raw.data_dir) : undefined,
    taxonomy_path: raw.taxonomy_path ? String(raw.taxonomy_path) : undefined,
    sources_path: raw.sources_path ? String(raw.sources_path) : undefined,
    allowed_types: Array.isArray(raw.allowed_types) ? raw.allowed_types : undefined,
    max_description_length: raw.max_description_length ? Number(raw.max_description_length) : undefined,
  };
}

export function loadTaxonomy(root: string, config: ResourzeusConfig): TaxonomyDoc {
  const taxPath = path.resolve(root, config.taxonomy_path ?? "taxonomy.json");
  return JSON.parse(fs.readFileSync(taxPath, "utf8")) as TaxonomyDoc;
}

export function renderAiMarkdown(bundle: BundleDoc, categoriesDoc: Record<string, unknown>, config: ResourzeusConfig): string {
  const active = bundle.resources.filter((r) => r.status === "active");
  const categories = (categoriesDoc.categories ?? {}) as Record<string, { count?: number; summary?: string }>;
  const categoryOrder = Array.isArray(categoriesDoc.category_order)
    ? (categoriesDoc.category_order as string[])
    : Object.keys(categories);

  const lines = [
    `# ${config.name} AI Bundle`,
    "",
    bundle.attribution,
    "",
    "| Metric | Count |",
    "| --- | ---: |",
    `| Locale | \`${bundle.locale ?? DEFAULT_LOCALE}\` |`,
    `| Default Region | \`${bundle.default_region ?? "statewide"}\` |`,
    `| Resources | ${bundle.count} |`,
    `| Active | ${bundle.active_count} |`,
    `| Categories | ${Object.keys(categories).length} |`,
    `| Regions | ${Object.keys((categoriesDoc.regions ?? {}) as object).length} |`,
    `| Corridors | ${Object.keys((categoriesDoc.corridors ?? {}) as object).length} |`,
    "",
    "## Categories",
    "",
    "| Category | Resources | Use |",
    "| --- | ---: | --- |",
  ];
  for (const key of categoryOrder) {
    const meta = categories[key];
    if (!meta) continue;
    lines.push(`| \`${mdCell(key)}\` | ${meta.count ?? 0} | ${mdCell(meta.summary)} |`);
  }
  lines.push(
    "",
    "## Active Resources",
    "",
    "| ID | Name | City | Corridors | Category | Quality | URL |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const item of active) {
    lines.push(
      `| ${[item.id, item.name, item.city, item.corridors.join(", "), item.category, item.quality_tier, item.url].map(mdCell).join(" | ")} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function renderStaticCss(): string {
  return [
    ":root{color-scheme:only light;--bg:#FFFFFF;--surface:#F2F4F8;--fog:#D6DAE8;--ink:#001970;--dim:#384C8F;--rule:#C5CCE0;--gold:#FFD100;--ok:#0A6B4A;--chart:#1858C8;--scout:#B87300}",
    "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,sans-serif}",
    "main{max-width:64rem;margin:0 auto;padding:1.5rem 1rem 3rem}h1,h2,h3{margin:0 0 .5rem;line-height:1.25}",
    ".bar{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-between;align-items:center;margin-bottom:1rem}",
    ".kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.75rem;margin:1rem 0}",
    ".kpi,.card{background:var(--surface);border:1px solid var(--rule);border-radius:10px;padding:.9rem}",
    ".kpi strong{display:block;font-size:1.35rem}",
    ".btn{display:inline-block;background:var(--gold);color:var(--ink);font-weight:700;border:1px solid var(--ink);padding:.45rem .8rem;border-radius:6px;text-decoration:none;cursor:pointer;font-size:.9rem}",
    ".btn-sec{background:var(--bg);color:var(--ink);border:1px solid var(--ink);padding:.4rem .75rem;border-radius:6px;cursor:pointer;font-size:.85rem}",
    ".controls{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:.75rem 0}",
    "input,select{border:1px solid var(--ink);border-radius:6px;padding:.45rem .6rem;background:var(--bg);color:var(--ink);font:inherit}",
    "table{width:100%;border-collapse:collapse;font-size:.88rem}th,td{padding:.4rem;border-bottom:1px solid var(--rule);text-align:left}",
    ".cell{display:inline-block;min-width:2.2rem;text-align:center;padding:.2rem .35rem;border-radius:4px;font-weight:700}",
    ".uncharted{background:var(--fog);color:var(--ink)}.scouted{background:var(--gold);color:var(--ink)}",
    ".charted{background:var(--chart);color:#FFFFFF}.illuminated{background:var(--ok);color:#FFFFFF}",
    ".shields{display:flex;flex-wrap:wrap;gap:.4rem;margin:.5rem 0}.shield{padding:.25rem .6rem;border-radius:999px;font-size:.8rem;font-weight:700;border:1px solid var(--ink)}",
    ".shield.pass{background:var(--ok);color:#FFFFFF;border-color:var(--ok)}.shield.fail{background:var(--fog);color:var(--ink)}",
    ".list{list-style:none;padding:0;margin:.75rem 0;display:grid;gap:.5rem}.item{background:var(--bg);border:1px solid var(--rule);border-radius:8px;padding:.65rem .85rem}",
    ".meta{color:var(--dim);font-size:.85rem}.hidden{display:none!important}.no-motion *{transition:none!important;animation:none!important}",
    ".scroll-x{overflow-x:auto}.mt-1{margin-top:1rem}",
    "dialog{border:2px solid var(--ink);border-radius:10px;padding:1.2rem;max-width:34rem;width:92%;color:var(--ink);background:var(--bg)}",
    "pre{background:var(--surface);padding:.65rem;border-radius:6px;overflow-x:auto;font-size:.8rem}",
  ].join("\n");
}

function renderStaticAppJs(): string {
  return `(() => {
  const hud = document.getElementById("atlas-hud");
  const hudBtn = document.getElementById("toggle-hud");
  const motionBtn = document.getElementById("toggle-motion");
  const aiBtn = document.getElementById("open-ai");
  const aiDialog = document.getElementById("ai-dialog");
  const closeAi = document.getElementById("close-ai");
  const searchEl = document.getElementById("q");
  const catEl = document.getElementById("cat");
  const regEl = document.getElementById("reg");
  const listEl = document.getElementById("results");
  const countEl = document.getElementById("match-count");
  const endpointEl = document.getElementById("mcp-endpoint");
  const cfgEl = document.getElementById("mcp-snippet");
  const mcpUrl = location.origin + "/mcp";
  if (endpointEl) endpointEl.textContent = mcpUrl;
  if (cfgEl) cfgEl.textContent = JSON.stringify({ mcpServers: { resourzeus: { type: "http", url: mcpUrl } } }, null, 2);

  if (hudBtn && hud) {
    hudBtn.addEventListener("click", () => {
      const hidden = hud.classList.toggle("hidden");
      hudBtn.textContent = hidden ? "Show Game HUD" : "Hide Game HUD";
      hudBtn.setAttribute("aria-expanded", String(!hidden));
    });
  }
  if (motionBtn) {
    motionBtn.addEventListener("click", () => {
      const paused = document.documentElement.classList.toggle("no-motion");
      motionBtn.textContent = paused ? "Resume motion" : "Pause motion";
    });
  }
  if (aiBtn && aiDialog && typeof aiDialog.showModal === "function") {
    aiBtn.addEventListener("click", () => aiDialog.showModal());
  }
  if (closeAi && aiDialog) {
    closeAi.addEventListener("click", () => aiDialog.close());
  }

  let items = [];
  const numFmt = new Intl.NumberFormat(document.documentElement.lang || "en-US");
  function renderList() {
    if (!listEl) return;
    const q = (searchEl?.value || "").trim().toLowerCase();
    const c = catEl?.value || "";
    const r = regEl?.value || "";
    const matched = items.filter((it) => {
      if (it.status !== "active") return false;
      if (c && it.category !== c) return false;
      if (r && it.region !== r && !(it.corridors || []).includes(r)) return false;
      if (!q) return true;
      return [it.name, it.description, it.city, ...(it.tags || [])].join(" ").toLowerCase().includes(q);
    });
    if (countEl) countEl.textContent = numFmt.format(matched.length) + " matching active listings";
    listEl.innerHTML = "";
    for (const it of matched.slice(0, 40)) {
      const li = document.createElement("li");
      li.className = "item";
      const safeHref = /^https?:\\/\\//i.test(String(it.url || "")) ? it.url : "#";
      const a = document.createElement("a");
      a.href = safeHref;
      a.rel = "noopener noreferrer";
      a.textContent = it.name;
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = [it.city, it.category, it.quality_tier].join(" | ");
      const desc = document.createElement("div");
      desc.textContent = it.description;
      li.append(a, meta, desc);
      listEl.appendChild(li);
    }
  }

  fetch("/resources.json")
    .then((r) => r.json())
    .then((doc) => {
      items = Array.isArray(doc.resources) ? doc.resources : [];
      renderList();
    })
    .catch(() => {});
  [searchEl, catEl, regEl].forEach((el) => el && el.addEventListener("input", renderList));
})();
`;
}

function renderStaticHtml(
  bundle: BundleDoc,
  categoriesDoc: Record<string, unknown>,
  atlas: AtlasReport,
  config: ResourzeusConfig,
): string {
  const locale = bundle.locale ?? DEFAULT_LOCALE;
  const dir = textDirectionForLocale(locale);
  const categories = (categoriesDoc.categories ?? {}) as Record<string, { label?: string; count?: number }>;
  const regions = (categoriesDoc.regions ?? {}) as Record<string, { label?: string }>;
  const categoryOrder = Array.isArray(categoriesDoc.category_order)
    ? (categoriesDoc.category_order as string[])
    : Object.keys(categories);
  const regionKeys = Object.keys(regions);
  const cellMap = new Map(atlas.coverage_cells.map((c) => [`${c.category}::${c.region}`, c]));

  const gridRows = categoryOrder
    .map((cat) => {
      const cells = regionKeys
        .map((reg) => {
          const cell = cellMap.get(`${cat}::${reg}`);
          const count = cell?.count ?? 0;
          const band = cell?.band ?? "uncharted";
          return `<td><span class="cell ${esc(band)}" title="${esc(band)}">${esc(formatLocaleNumber(count, locale))}</span></td>`;
        })
        .join("");
      return `<tr><th scope="row">${esc(categories[cat]?.label ?? cat)}</th>${cells}</tr>`;
    })
    .join("");

  const shieldChips = atlas.shields
    .map(
      (s) =>
        `<span class="shield ${s.passed ? "pass" : "fail"}" title="${esc(s.summary)}">${s.passed ? "✓" : "○"} ${esc(s.name)} (${esc(s.plain_label)})</span>`,
    )
    .join("");

  const bountyRows = atlas.micro_bounties
    .slice(0, 6)
    .map((b) => {
      const repoUrl = validHttpUrl(config.repo_url) || "https://github.com/Colorado-Startups/resourzeus";
      const issueUrl = `${repoUrl.replace(/\/+$/, "")}/issues/new?title=${encodeURIComponent(b.title)}&body=${encodeURIComponent(b.plain_action)}`;
      return `<li class="item"><strong>${esc(b.title)}</strong> <span class="meta">(~${b.estimated_seconds}s)</span><div>${esc(b.plain_action)} <a href="${esc(issueUrl)}" rel="noopener">Open suggestion</a></div></li>`;
    })
    .join("");

  const catOptions = categoryOrder
    .map((c) => `<option value="${esc(c)}">${esc(categories[c]?.label ?? c)} (${esc(formatLocaleNumber(categories[c]?.count ?? 0, locale))})</option>`)
    .join("");
  const regOptions = regionKeys
    .map((r) => `<option value="${esc(r)}">${esc(regions[r]?.label ?? r)}</option>`)
    .join("");

  return `<!doctype html>
<html lang="${esc(locale)}" dir="${esc(dir)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${esc(config.name)} verified directory and keyless Streamable HTTP MCP hub built with Resourzeus.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>${esc(config.name)} | Resourzeus Atlas</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<main>
  <div class="bar">
    <div>
      <h1>${esc(config.name)}</h1>
      <p class="meta">${esc(bundle.attribution)} | ${esc(formatLocaleDate(bundle.generated_at, locale))}</p>
    </div>
    <div class="controls">
      <button id="open-ai" class="btn" type="button">Connect AI Desktop</button>
      <button id="toggle-hud" class="btn-sec" type="button" aria-expanded="true">Hide Game HUD</button>
      <button id="toggle-motion" class="btn-sec" type="button">Pause motion</button>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><strong>${esc(formatLocaleNumber(bundle.active_count, locale))}</strong> active listings</div>
    <div class="kpi"><strong>${esc(formatLocalePercent(atlas.endowed_launch_percent, locale))}</strong> Atlas mastery</div>
    <div class="kpi"><strong>${esc(formatLocaleNumber(atlas.covered_cells, locale))} / ${esc(formatLocaleNumber(atlas.total_cells, locale))}</strong> cells covered</div>
    <div class="kpi"><strong>${esc(formatLocaleNumber(atlas.quality_counts.gold_cited, locale))}</strong> Gold cited records</div>
  </div>

  <section id="atlas-hud" class="card" aria-label="Atlas Mastery progress">
    <h2>Atlas Mastery (Coverage &amp; Quality Checks)</h2>
    <div class="shields">${shieldChips}</div>
    <h3>Coverage Matrix (Uncharted = 0, Scouted = 1-4, Charted = 5-14, Illuminated = 15+)</h3>
    <div class="scroll-x">
      <table>
        <thead><tr><th>Category \\ Region</th>${regionKeys.map((r) => `<th>${esc(regions[r]?.label ?? r)}</th>`).join("")}</tr></thead>
        <tbody>${gridRows}</tbody>
      </table>
    </div>
    <h3 class="mt-1">60-Second Micro-Bounties (Fill Gaps &amp; Verify Links)</h3>
    <ul class="list">${bountyRows || '<li class="item">All active regions and links verified.</li>'}</ul>
  </section>

  <section class="card mt-1" aria-label="Browse directory">
    <h2>Browse Directory</h2>
    <div class="controls">
      <input id="q" type="search" placeholder="Search listings, cities, tags" aria-label="Search listings">
      <select id="cat" aria-label="Filter by category"><option value="">All categories</option>${catOptions}</select>
      <select id="reg" aria-label="Filter by region"><option value="">All regions</option>${regOptions}</select>
      <a class="btn-sec" href="/resources.json">resources.json</a>
      <a class="btn-sec" href="/resources-ai.md">resources-ai.md</a>
    </div>
    <p id="match-count" class="meta">${esc(formatLocaleNumber(bundle.active_count, locale))} active listings</p>
    <ul id="results" class="list"></ul>
  </section>

  <dialog id="ai-dialog" aria-labelledby="ai-title">
    <h2 id="ai-title">Connect to Your AI Desktop</h2>
    <p>Paste this keyless read-only Streamable HTTP endpoint into Claude, Gemini, Antigravity, GitHub Copilot, OpenCode, Devin, Zed, or Goose:</p>
    <pre><code id="mcp-endpoint">/mcp</code></pre>
    <pre><code id="mcp-snippet"></code></pre>
    <button id="close-ai" class="btn" type="button">Close</button>
  </dialog>
</main>
<script src="/app.js" defer></script>
</body>
</html>
`;
}

export function buildDirectory(options: {
  root: string;
  write?: boolean;
  siteOrigin?: string;
  mcpLive?: boolean;
}): {
  exitCode: number;
  bundle?: BundleDoc;
  atlas?: AtlasReport;
  errors: string[];
  domainWarnings: Array<{ domain: string; ids: string[] }>;
  urlWarnings: Array<{ url: string; ids: string[] }>;
  summaryLines: string[];
} {
  const root = options.root;
  const config = loadConfig(root);
  const taxonomy = loadTaxonomy(root, config);
  const errors = validateTaxonomy(taxonomy);
  if (config.locale !== undefined && !isValidLocaleTag(config.locale)) {
    errors.push(`resourzeus.config.yaml: locale ${JSON.stringify(config.locale)} must be a valid BCP 47 locale tag`);
  }
  if (config.default_region !== undefined && !Object.hasOwn(taxonomy.regions ?? {}, config.default_region)) {
    errors.push(`resourzeus.config.yaml: default_region ${JSON.stringify(config.default_region)} is not in taxonomy.regions`);
  }
  const locale = resolveDirectoryLocale(config, taxonomy);
  const defaultRegion = defaultRegionFor(taxonomy, config);
  const broadRegions = broadRegionsFor(taxonomy);
  const canonicalRegionKeys = new Set(Object.keys(taxonomy.regions ?? {}));
  const regionAliasesPairs: Array<[string, string]> = [];
  const seenAliasKeys = new Set<string>();
  for (const [slug, spec] of Object.entries(taxonomy.regions ?? {})) {
    for (const candidate of [spec?.label, ...(spec?.aliases ?? [])]) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      for (const key of [normalizePlaceKey(candidate), normalizeRegionSlug(candidate)]) {
        if (!key || key === slug || canonicalRegionKeys.has(key) || seenAliasKeys.has(key)) continue;
        seenAliasKeys.add(key);
        regionAliasesPairs.push([key, slug]);
      }
    }
  }
  regionAliasesPairs.sort((a, b) => a[0].localeCompare(b[0]));
  const regionAliases = Object.fromEntries(regionAliasesPairs);

  const dataDir = path.resolve(root, config.data_dir ?? "data/resources");
  const yamlFiles = listYamlFiles(dataDir);
  if (yamlFiles.length === 0) errors.push(`no resource YAML files found under ${dataDir}`);

  const cityMap = cityRegionMap(taxonomy);
  const seenIds = new Map<string, string>();
  const domainGroups = new Map<string, string[]>();
  const urlGroups = new Map<string, string[]>();
  const enriched: EnrichedResource[] = [];

  for (const fullPath of yamlFiles) {
    const rel = path.relative(root, fullPath).split(path.sep).join("/");
    let parsed: Record<string, string | string[]>;
    try {
      parsed = parseResourceYaml(fs.readFileSync(fullPath, "utf8"), rel);
    } catch (error) {
      errors.push(String(error));
      continue;
    }

    const res = validateRecord(parsed, rel, taxonomy, {
      allowedTypes: config.allowed_types ? new Set(config.allowed_types) : undefined,
      maxDescriptionLength: config.max_description_length,
    });
    for (const err of res.errors) errors.push(`${rel}: ${err}`);

    const rid = String(parsed.id ?? "");
    if (rid) {
      if (seenIds.has(rid)) {
        errors.push(`${rel}: duplicate id ${JSON.stringify(rid)} already used by ${seenIds.get(rid)}`);
      } else {
        seenIds.set(rid, rel);
      }
    }
    if (res.errors.length > 0) continue;

    const record = parsed as unknown as ResourceRecord;
    const region = regionFor(record, taxonomy, cityMap) ?? defaultRegion;
    const corridors = corridorsFor(record, region, taxonomy);
    const category = categoryFor(record, taxonomy);

    const partial: EnrichedResource = {
      ...record,
      category,
      region,
      corridor: corridors[0] ?? defaultCorridorFor(taxonomy, region),
      corridors,
      quality_tier: "draft",
    };
    partial.quality_tier = classifyRecordQuality(partial);
    enriched.push(partial);

    if (record.status !== "dead") {
      const domain = canonicalDomain(record.url);
      if (domain) {
        const list = domainGroups.get(domain) ?? [];
        list.push(record.id);
        domainGroups.set(domain, list);
      }
      const url = canonicalUrl(record.url);
      if (url) {
        const list = urlGroups.get(url) ?? [];
        list.push(record.id);
        urlGroups.set(url, list);
      }
    }
  }

  enriched.sort((a, b) => a.id.localeCompare(b.id));
  const domainWarnings = [...domainGroups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([domain, ids]) => ({ domain, ids: [...ids].sort() }));
  const urlWarnings = [...urlGroups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([url, ids]) => ({ url, ids: [...ids].sort() }));

  if (errors.length > 0) {
    return {
      exitCode: 1,
      errors,
      domainWarnings,
      urlWarnings,
      summaryLines: errors.map((e) => `error: ${e}`),
    };
  }

  const countBy = (fn: (r: EnrichedResource) => string[]): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const r of enriched) {
      for (const key of fn(r)) {
        out[key] = (out[key] ?? 0) + 1;
      }
    }
    return Object.fromEntries(Object.entries(out).sort((a, b) => a[0].localeCompare(b[0])));
  };

  const activeCount = enriched.filter((r) => r.status === "active").length;
  const generatedAt = new Date().toISOString();
  const bundle: BundleDoc = {
    schema: "colorado-startups.resources.bundle/v1",
    generated_at: generatedAt,
    name: config.name,
    attribution: config.attribution ?? "Resourzeus is an AI directory agent built with Colorado Startups.",
    locale,
    default_region: defaultRegion,
    broad_regions: broadRegions,
    ...(regionAliasesPairs.length > 0 ? { region_aliases: regionAliases } : {}),
    count: enriched.length,
    active_count: activeCount,
    counts: {
      status: countBy((r) => [r.status]),
      category: countBy((r) => [r.category]),
      stage: countBy((r) => [r.stage]),
      region: countBy((r) => [r.region]),
      corridor: countBy((r) => r.corridors),
    },
    resources: enriched,
  };

  const categoriesOut: Record<string, unknown> = {
    schema: "colorado-startups.resources.categories/v1",
    generated_at: generatedAt,
    locale,
    default_region: defaultRegion,
    broad_regions: broadRegions,
    category_order: taxonomy.category_order,
    categories: Object.fromEntries(
      Object.entries(taxonomy.categories).map(([slug, data]) => [
        slug,
        { label: data.label, summary: data.summary, count: bundle.counts.category[slug] ?? 0 },
      ]),
    ),
    stages: taxonomy.stages,
    regions: Object.fromEntries(
      Object.entries(taxonomy.regions).map(([slug, data]) => [
        slug,
        {
          label: data.label,
          corridor: data.corridor ?? defaultCorridorFor(taxonomy, slug),
          ...(data.locale ? { locale: data.locale } : {}),
          ...(data.country ? { country: data.country } : {}),
          ...(data.broad !== undefined ? { broad: data.broad } : {}),
          ...(data.aliases?.length ? { aliases: data.aliases } : {}),
          count: bundle.counts.region[slug] ?? 0,
        },
      ]),
    ),
    corridors: Object.fromEntries(
      Object.entries(taxonomy.corridors ?? {}).map(([slug, data]) => [
        slug,
        { ...data, count: bundle.counts.corridor[slug] ?? 0 },
      ]),
    ),
  };

  const linkHealthPath = path.join(root, "dist", "link-health.json");
  let linkHealth: LinkHealthReport | null = null;
  if (fs.existsSync(linkHealthPath)) {
    try {
      linkHealth = JSON.parse(fs.readFileSync(linkHealthPath, "utf8")) as LinkHealthReport;
    } catch {
      linkHealth = null;
    }
  }
  const safetyFindings = checkTree(root);
  const safetyClean = safetyFindings.length === 0;
  if (options.write && !safetyClean) {
    return {
      exitCode: 2,
      errors: safetyFindings,
      domainWarnings,
      urlWarnings,
      summaryLines: [`safety: ${safetyFindings.length} finding(s) block public bundle write`],
    };
  }
  const atlas = buildAtlasReport(enriched, taxonomy, {
    safetyClean,
    mcpLive: options.mcpLive,
    linkHealth,
    locale,
  });
  const aiMd = renderAiMarkdown(bundle, categoriesOut, config);

  if (options.write) {
    const distDir = path.join(root, "dist");
    const pubDir = path.join(distDir, "public");
    fs.mkdirSync(pubDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, "resources.json"), `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(distDir, "categories.json"), `${JSON.stringify(categoriesOut, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(distDir, "atlas.json"), `${JSON.stringify(atlas, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(distDir, "resources-ai.md"), aiMd, "utf8");

    fs.writeFileSync(path.join(pubDir, "resources.json"), `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(pubDir, "categories.json"), `${JSON.stringify(categoriesOut, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(pubDir, "atlas.json"), `${JSON.stringify(atlas, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(pubDir, "resources-ai.md"), aiMd, "utf8");
    fs.writeFileSync(path.join(pubDir, "styles.css"), `${renderStaticCss()}\n`, "utf8");
    fs.writeFileSync(path.join(pubDir, "app.js"), renderStaticAppJs(), "utf8");
    fs.writeFileSync(
      path.join(pubDir, "favicon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#001970"/><path d="M9 9h9.5c3.2 0 5.5 1.9 5.5 5 0 2.3-1.2 4-3.3 4.7L24 23h-4.4l-2.9-3.9H13V23H9V9zm4 3.4v3.8h5c1.3 0 2.1-.7 2.1-1.9 0-1.2-.8-1.9-2.1-1.9h-5z" fill="#FFD100"/></svg>\n',
      "utf8",
    );
    fs.writeFileSync(path.join(pubDir, "index.html"), renderStaticHtml(bundle, categoriesOut, atlas, config), "utf8");
    fs.writeFileSync(
      path.join(pubDir, "_headers"),
      [
        "/*",
        "  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: no-referrer",
        "  Permissions-Policy: geolocation=(), microphone=(), camera=()",
        "",
      ].join("\n"),
      "utf8",
    );
    const origin = (options.siteOrigin ?? config.public_url ?? "https://resourzeus.coloradostartups.org").replace(
      /\/+$/,
      "",
    );
    fs.writeFileSync(
      path.join(pubDir, "sitemap.xml"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${esc(origin)}/</loc></url>\n  <url><loc>${esc(origin)}/resources.json</loc></url>\n  <url><loc>${esc(origin)}/resources-ai.md</loc></url>\n</urlset>\n`,
      "utf8",
    );
  }

  const statusLine = `resources: ${bundle.count} total, ${bundle.active_count} active, ${bundle.counts.status.review ?? 0} review, ${bundle.counts.status.dead ?? 0} dead`;
  return {
    exitCode: 0,
    bundle,
    atlas,
    errors: [],
    domainWarnings,
    urlWarnings,
    summaryLines: [
      statusLine,
      `atlas: ${atlas.endowed_launch_percent}% mastery, ${atlas.covered_cells}/${atlas.total_cells} cells covered, ${atlas.micro_bounties.length} micro-bounties`,
    ],
  };
}
