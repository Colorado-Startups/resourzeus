// Topic-agnostic schema validator, category/region/corridor mapper, and canonical domain helpers.

import type { ResourceRecord, TaxonomyDoc } from "./types.ts";
import { detectPromptInjection, embeddedUrls } from "./safety.ts";

export const REQUIRED_FIELDS = [
  "id",
  "name",
  "url",
  "stage",
  "substage",
  "city",
  "type",
  "description",
  "tags",
  "source",
  "status",
  "last_checked",
] as const;

export const OPTIONAL_FIELDS = ["added"] as const;

export const DEFAULT_ALLOWED_TYPES = new Set([
  "accelerator",
  "community",
  "coworking",
  "education",
  "event",
  "government",
  "incubator",
  "investor",
  "media",
  "nonprofit",
  "other",
  "service-provider",
  "tool",
  "university",
]);

export const ALLOWED_STATUSES = new Set(["active", "review", "dead"]);
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const TAG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function canonicalDomain(url: string): string {
  try {
    let host = new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
    if (host.startsWith("www.")) host = host.slice(4);
    return host;
  } catch {
    return "";
  }
}

export function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const defaultPort = protocol === "https:" ? "443" : protocol === "http:" ? "80" : "";
    const port = parsed.port && parsed.port !== defaultPort ? `:${parsed.port}` : "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const hash = parsed.hash && parsed.hash !== "#" ? parsed.hash : "";
    return `${protocol}//${host}${port}${pathname}${parsed.search}${hash}`;
  } catch {
    return "";
  }
}

function isRealCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function cityRegionMap(taxonomy: TaxonomyDoc): Map<string, string> {
  const out = new Map<string, string>();
  for (const [region, data] of Object.entries(taxonomy.regions ?? {})) {
    for (const city of data.cities ?? []) {
      out.set(city.toLowerCase(), region);
    }
  }
  return out;
}

export function regionFor(record: Partial<ResourceRecord>, taxonomy: TaxonomyDoc, cityMap?: Map<string, string>): string | undefined {
  const map = cityMap ?? cityRegionMap(taxonomy);
  return map.get(String(record.city ?? "").trim().toLowerCase());
}

export function corridorForRegion(region: string | undefined, taxonomy: TaxonomyDoc): string {
  if (!region) return "statewide";
  return taxonomy.regions?.[region]?.corridor ?? "statewide";
}

export function corridorsFor(record: Partial<ResourceRecord>, region: string | undefined, taxonomy: TaxonomyDoc): string[] {
  const regionSpec = region ? taxonomy.regions?.[region] : undefined;
  const city = String(record.city ?? "").trim().toLowerCase();
  const cityCorridors = regionSpec?.city_corridors?.[city];
  if (cityCorridors && cityCorridors.length > 0) return [...cityCorridors];
  return [corridorForRegion(region, taxonomy)];
}

export function categoryFor(record: Partial<ResourceRecord>, taxonomy: TaxonomyDoc): string {
  const tags = new Set(Array.isArray(record.tags) ? record.tags : []);
  const haystack = ["id", "name", "type", "substage", "description"]
    .map((key) => String((record as Record<string, unknown>)[key] ?? ""))
    .join(" ")
    .toLowerCase();

  if (taxonomy.match_mode === "substage-first") {
    for (const category of taxonomy.category_priority ?? []) {
      const rule = taxonomy.categories?.[category]?.match;
      if (!rule) continue;
      if (record.id && rule.ids?.includes(record.id)) return category;
      if (record.substage && rule.substages?.includes(record.substage)) return category;
    }
    for (const category of taxonomy.category_priority ?? []) {
      const rule = taxonomy.categories?.[category]?.match;
      if (!rule) continue;
      if (rule.tags?.some((t) => tags.has(t))) return category;
      if (record.type && rule.types?.includes(record.type)) return category;
      if (rule.keywords?.some((kw) => haystack.includes(kw.toLowerCase()))) return category;
    }
    return taxonomy.default_category ?? Object.keys(taxonomy.categories ?? {})[0] ?? "service-providers";
  }

  for (const category of taxonomy.category_priority ?? []) {
    const rule = taxonomy.categories?.[category]?.match;
    if (!rule) continue;
    if (record.id && rule.ids?.includes(record.id)) return category;
    if (record.type && rule.types?.includes(record.type)) return category;
    if (record.substage && rule.substages?.includes(record.substage)) return category;
    if (rule.tags?.some((t) => tags.has(t))) return category;
    if (rule.keywords?.some((kw) => haystack.includes(kw.toLowerCase()))) return category;
  }
  return taxonomy.default_category ?? Object.keys(taxonomy.categories ?? {})[0] ?? "service-providers";
}

export function validateTaxonomy(taxonomy: TaxonomyDoc): string[] {
  const errors: string[] = [];
  const categories = Object.keys(taxonomy.categories ?? {});
  if (categories.length === 0) errors.push("taxonomy.categories must not be empty");

  const priority = taxonomy.category_priority ?? [];
  if (new Set(priority).size !== categories.length || priority.some((c) => !categories.includes(c))) {
    errors.push("taxonomy.category_priority must contain each category exactly once");
  }
  const order = taxonomy.category_order ?? [];
  if (new Set(order).size !== categories.length || order.some((c) => !categories.includes(c))) {
    errors.push("taxonomy.category_order must contain each category exactly once");
  }
  const stages = Object.entries(taxonomy.stages ?? {});
  if (stages.length === 0) errors.push("taxonomy.stages must not be empty");
  for (const [stageKey, spec] of stages) {
    if (Object.keys(spec?.substages ?? {}).length === 0) {
      errors.push(`taxonomy.stages.${stageKey}.substages must not be empty`);
    }
  }
  const regions = Object.entries(taxonomy.regions ?? {});
  if (regions.length === 0) errors.push("taxonomy.regions must not be empty");
  for (const [regionKey, spec] of regions) {
    if (!Array.isArray(spec?.cities) || spec.cities.length === 0) {
      errors.push(`taxonomy.regions.${regionKey}.cities must not be empty`);
    }
  }
  if (taxonomy.default_category && !categories.includes(taxonomy.default_category)) {
    errors.push(`taxonomy.default_category ${JSON.stringify(taxonomy.default_category)} is not in taxonomy.categories`);
  }
  return errors;
}

export function validateRecord(
  record: Record<string, unknown>,
  filePath: string,
  taxonomy: TaxonomyDoc,
  options: { allowedTypes?: Set<string>; maxDescriptionLength?: number } = {},
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowedTypes =
    options.allowedTypes ??
    (taxonomy.allowed_types?.length ? new Set(taxonomy.allowed_types) : DEFAULT_ALLOWED_TYPES);
  const maxDesc = options.maxDescriptionLength ?? 500;

  const keys = new Set(Object.keys(record));
  const allowed = new Set<string>([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);
  const missing = REQUIRED_FIELDS.filter((k) => !keys.has(k)).sort();
  const extra = [...keys].filter((k) => !allowed.has(k)).sort();
  if (missing.length) errors.push(`missing required field(s): ${missing.join(", ")}`);
  if (extra.length) errors.push(`unsupported field(s): ${extra.join(", ")}`);

  for (const key of REQUIRED_FIELDS) {
    if (!keys.has(key) || key === "tags") continue;
    const val = record[key];
    if (typeof val !== "string") errors.push(`${key} must be a string`);
    else if (!val.trim()) errors.push(`${key} must not be empty`);
  }
  if (keys.has("tags") && !Array.isArray(record.tags)) errors.push("tags must be a list");

  const rid = typeof record.id === "string" ? record.id : "";
  if (rid && !ID_RE.test(rid)) errors.push("id must be lowercase letters, numbers and hyphens");
  const baseName = filePath.split("/").pop() ?? filePath;
  const filenameId = baseName.replace(/\.[^.]+$/, "");
  if (rid && filenameId !== rid) errors.push(`id ${JSON.stringify(rid)} does not match file name ${JSON.stringify(filenameId)}`);

  const url = typeof record.url === "string" ? record.url : "";
  if (url && !/^https?:\/\/[^\s]+$/.test(url)) errors.push("url must be an http or https URL without spaces");
  else if (url && !canonicalDomain(url)) errors.push("url has no usable host");

  const stage = typeof record.stage === "string" ? record.stage : "";
  const stageSpec = taxonomy.stages?.[stage];
  if (!stageSpec) {
    errors.push(`stage ${JSON.stringify(stage)} is not in taxonomy.json`);
  } else {
    const substage = typeof record.substage === "string" ? record.substage : "";
    if (!stageSpec.substages?.[substage]) {
      errors.push(`substage ${JSON.stringify(substage)} is not valid for stage ${JSON.stringify(stage)}`);
    }
  }

  const rType = typeof record.type === "string" ? record.type : "";
  if (!allowedTypes.has(rType)) errors.push(`type ${JSON.stringify(rType)} is not in the resource schema`);

  const status = typeof record.status === "string" ? record.status : "";
  if (!ALLOWED_STATUSES.has(status)) errors.push(`status ${JSON.stringify(status)} must be active, review or dead`);

  for (const dateField of ["last_checked", "added"] as const) {
    const val = record[dateField];
    if (typeof val === "string" && val.length > 0) {
      if (!DATE_RE.test(val)) errors.push(`${dateField} must use YYYY-MM-DD`);
      else if (!isRealCalendarDate(val)) errors.push(`${dateField} must be a real calendar date`);
    }
  }

  const tags = Array.isArray(record.tags) ? record.tags : [];
  for (const tag of tags) {
    if (typeof tag !== "string" || !TAG_RE.test(tag)) {
      errors.push(`tag ${JSON.stringify(tag)} must be lowercase letters, numbers and hyphens`);
    }
  }
  if (new Set(tags).size !== tags.length) errors.push("tags must not repeat");

  const desc = typeof record.description === "string" ? record.description : "";
  if (!desc || desc.length < 5) errors.push("description must be at least 5 characters");
  if (desc.length > maxDesc) errors.push(`description must be ${maxDesc} characters or fewer`);

  const injections = detectPromptInjection(desc);
  if (injections.length) errors.push(`description contains prompt-injection language: ${injections.join(", ")}`);
  const urls = embeddedUrls(desc);
  if (urls.length) errors.push(`description contains embedded URL(s): ${urls.slice(0, 3).join(", ")}`);

  if (!regionFor(record as Partial<ResourceRecord>, taxonomy)) {
    errors.push(`city ${JSON.stringify(record.city)} is not mapped to a region in taxonomy.json`);
  }

  return { errors, warnings };
}
