// Review-only AI/public-source discovery helper (port of Colorado-Startups/resources harvest.mjs).
import fs from "node:fs";
import path from "node:path";
import { detectPromptInjection, embeddedUrls, isPublicHttpUrl } from "./safety.ts";
import { canonicalUrl, defaultRegionFor } from "./schema.ts";
import { serializeResourceYaml } from "./yaml.ts";
import type { BundleDoc, TaxonomyDoc } from "./types.ts";

const KEYWORDS =
  /\b(accelerator|incubator|grant|fund|funding|capital|venture|startup|entrepreneur|innovation|small business|sbdc|mentor|coworking|commercialization|program|resource|pitch|event|ecosystem|sponsor|angel)\b/i;
const SKIP_TEXT =
  /^(home|about|contact|privacy|terms|login|sign in|menu|search|newsletter|donate|events?|news|careers?|team|board|faq)$/i;
const SKIP_TARGET = /(fund-our-work|donate|privacy|terms|contact|careers|login|sign-in)/i;

export interface HarvestSource {
  id: string;
  name: string;
  url: string;
  discovery: string;
  kind?: string;
}

export function parseSources(text: string): HarvestSource[] {
  const sources: Array<Partial<HarvestSource>> = [];
  let current: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    const item = /^  - id: (.+)$/.exec(line);
    if (item) {
      current = { id: item[1].trim() };
      sources.push(current);
      continue;
    }
    const field = /^    ([a-z_]+): (.*)$/.exec(line);
    if (field && current) current[field[1]] = field[2].trim();
  }
  return sources.filter(
    (s): s is HarvestSource => Boolean(s.id && s.name && s.url && s.discovery),
  );
}

export function validateSources(sources: readonly HarvestSource[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    if (seen.has(s.id)) errors.push(`duplicate source id ${s.id}`);
    seen.add(s.id);
    if (!/^https:\/\/[^\s]+$/.test(s.url)) errors.push(`${s.id} url must be https`);
    if (!s.kind) errors.push(`${s.id} missing kind`);
  }
  return errors;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(fragment: string): string {
  return decodeHtml(
    fragment
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 72);
}

function sanitizeText(value: string): string {
  return value
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>()\[\]{}"']+/gi, " ")
    .replace(/[`*_<>{}[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function inferType(text: string): string {
  if (/incubator/i.test(text)) return "incubator";
  if (/accelerator|program/i.test(text)) return "accelerator";
  if (/grant|fund|capital|venture|angel/i.test(text)) return "investor";
  if (/coworking|venue/i.test(text)) return "coworking";
  if (/university|commercialization|research/i.test(text)) return "university";
  if (/small business|sbdc|economic/i.test(text)) return "government";
  return "other";
}

function extractAnchors(html: string, base: string): Array<{ text: string; url: string }> {
  const out: Array<{ text: string; url: string }> = [];
  const pattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const text = stripTags(match[2]);
    let url: string;
    try {
      url = new URL(decodeHtml(match[1]), base).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\//.test(url) || SKIP_TARGET.test(url) || !text || text.length < 4 || text.length > 90) continue;
    if (SKIP_TEXT.test(text) || !KEYWORDS.test(`${text} ${url}`)) continue;
    out.push({ text, url });
  }
  return out;
}

export async function fetchPage(url: string, userAgent: string, maxRedirects = 5): Promise<{ html: string; finalUrl: string }> {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (!isPublicHttpUrl(current)) {
      throw new Error(`blocked non-public fetch target: ${current}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": userAgent },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error(`HTTP ${response.status} redirect without location`);
        current = new URL(location, current).toString();
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const ctype = response.headers.get("content-type") ?? "";
      if (!ctype.includes("text/html")) return { html: "", finalUrl: response.url || current };
      return { html: (await response.text()).slice(0, 600000), finalUrl: response.url || current };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`too many redirects fetching ${url}`);
}

function defaultDiscoveryTarget(root: string): { stage: string; substage: string; city: string; region?: string } {
  const taxPath = path.join(root, "taxonomy.json");
  if (!fs.existsSync(taxPath)) return { stage: "support", substage: "organizations", city: "statewide" };
  try {
    const tax = JSON.parse(fs.readFileSync(taxPath, "utf8")) as TaxonomyDoc;
    const stage = tax.stages?.support ? "support" : Object.keys(tax.stages ?? {})[0] ?? "support";
    const substage = Object.keys(tax.stages?.[stage]?.substages ?? {})[0] ?? "organizations";
    const region = defaultRegionFor(tax);
    const city = tax.regions?.[region]?.cities?.[0] ?? region;
    return { stage, substage, city, region };
  } catch {
    return { stage: "support", substage: "organizations", city: "statewide" };
  }
}

export async function runHarvest(options: {
  root: string;
  limit?: number;
  dryRun?: boolean;
  userAgent?: string;
}): Promise<{ exitCode: number; message: string; proposalsCount?: number }> {
  const sourcesPath = path.join(options.root, "sources.yaml");
  const bundlePath = path.join(options.root, "dist", "resources.json");
  const outputDir = path.join(options.root, "dist", "harvest-proposals");

  if (!fs.existsSync(sourcesPath)) {
    return { exitCode: 2, message: "harvest: sources.yaml is missing" };
  }
  const sources = parseSources(fs.readFileSync(sourcesPath, "utf8")).filter((s) => s.discovery === "page");
  if (sources.length === 0) {
    return { exitCode: 2, message: "harvest: sources.yaml has no page discovery sources" };
  }
  const sourceErrors = validateSources(sources);
  if (sourceErrors.length > 0) {
    return { exitCode: 2, message: `harvest: ${sourceErrors.join("; ")}` };
  }
  if (options.dryRun) {
    return {
      exitCode: 0,
      message: `harvest: dry run; ${sources.length} page source(s) validated; network disabled`,
    };
  }

  const existingIds = new Set<string>();
  const existingUrls = new Set<string>();
  if (fs.existsSync(bundlePath)) {
    const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8")) as BundleDoc;
    for (const item of bundle.resources ?? []) {
      existingIds.add(item.id);
      existingUrls.add(canonicalUrl(item.url));
    }
  }

  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const proposals: Array<{ id: string; source: string; url: string; file: string }> = [];
  const errors: Array<{ source: string; error: string }> = [];
  const limit = options.limit ?? Infinity;

  const discoveryTarget = defaultDiscoveryTarget(options.root);
  for (const source of sources.slice(0, limit)) {
    try {
      const { html, finalUrl } = await fetchPage(source.url, options.userAgent ?? "Resourzeus weekly discovery");
      if (!html) continue;
      const seen = new Set<string>();
      const found: Array<{ text: string; url: string }> = [];
      for (const anchor of extractAnchors(html, finalUrl)) {
        const key = `${anchor.text.toLowerCase()}|${anchor.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push(anchor);
        if (found.length >= 12) break;
      }
      let written = 0;
      for (const anchor of found) {
        if (written >= 3) break;
        const clean = sanitizeText(anchor.text);
        if (!clean || detectPromptInjection(clean).length > 0) continue;
        let id = slugify(clean);
        if (!id || existingIds.has(id)) id = slugify(`${clean} ${source.id}`);
        if (!id || existingIds.has(id)) continue;
        const canonical = canonicalUrl(anchor.url);
        if (canonical && existingUrls.has(canonical)) continue;
        const description = `Candidate discovered from ${source.name}: ${clean}.`;
        if (embeddedUrls(description).length > 0 || detectPromptInjection(description).length > 0) continue;

        const file = path.join(outputDir, `${id}.yaml`);
        const yamlText = serializeResourceYaml({
          id,
          name: clean,
          url: anchor.url,
          stage: discoveryTarget.stage,
          substage: discoveryTarget.substage,
          city: discoveryTarget.city,
          ...(discoveryTarget.region ? { region: discoveryTarget.region } : {}),
          type: inferType(clean),
          description,
          tags: ["discovery"],
          source: `harvest-${source.id}`,
          status: "review",
          last_checked: date,
        });
        fs.writeFileSync(file, yamlText, "utf8");
        proposals.push({
          id,
          source: source.id,
          url: anchor.url,
          file: path.relative(options.root, file).split(path.sep).join("/"),
        });
        existingIds.add(id);
        if (canonical) existingUrls.add(canonical);
        written += 1;
      }
    } catch (error) {
      errors.push({ source: source.id, error: (error as Error).message });
    }
  }

  const manifest = {
    schema: "colorado-startups.resources.harvest/v1",
    generated_at: new Date().toISOString(),
    sources_checked: Math.min(sources.length, limit),
    proposals,
    errors,
    review_required: true,
  };
  fs.writeFileSync(path.join(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return {
    exitCode: 0,
    proposalsCount: proposals.length,
    message: `harvest: sources=${manifest.sources_checked} proposals=${proposals.length} source-errors=${errors.length}`,
  };
}
