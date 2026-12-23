// Topic-agnostic schema validator, category/region/corridor mapper, and canonical domain helpers.

import type { ResourceRecord, TaxonomyDoc } from "./types.ts";
import {
  isValidCountryCode,
  isValidLocaleTag,
  isValidRegionSlug,
  normalizePlaceKey,
  normalizeRegionSlug,
  REGION_SLUG_RE,
} from "./locale.ts";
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

export const OPTIONAL_FIELDS = ["added", "region"] as const;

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

export function broadRegionsFor(taxonomy: TaxonomyDoc): string[] {
  const regions = taxonomy.regions ?? {};
  const regionKeys = new Set(Object.keys(regions));
  const out: string[] = [];
  const push = (slug: string | undefined) => {
    if (slug && regionKeys.has(slug) && !out.includes(slug)) out.push(slug);
  };
  for (const [slug, spec] of Object.entries(regions)) {
    if (spec?.broad === true) push(slug);
  }
  for (const slug of taxonomy.broad_regions ?? []) {
    push(slug);
  }
  if (taxonomy.default_region) push(taxonomy.default_region);
  if (out.length === 0 && regionKeys.has("statewide")) {
    out.push("statewide");
  }
  return out;
}

export function defaultRegionFor(taxonomy: TaxonomyDoc, config?: { default_region?: string }): string {
  const regions = taxonomy.regions ?? {};
  if (config?.default_region && Object.hasOwn(regions, config.default_region)) {
    return config.default_region;
  }
  if (taxonomy.default_region && Object.hasOwn(regions, taxonomy.default_region)) {
    return taxonomy.default_region;
  }
  const broad = broadRegionsFor(taxonomy);
  if (broad.length > 0) return broad[0];
  if (Object.hasOwn(regions, "statewide")) return "statewide";
  return Object.keys(regions)[0] ?? "statewide";
}

export function defaultCorridorFor(taxonomy: TaxonomyDoc, region?: string): string {
  if (region && taxonomy.regions?.[region]?.corridor) {
    return taxonomy.regions[region].corridor;
  }
  return region ?? defaultRegionFor(taxonomy);
}

export function regionAliasMap(taxonomy: TaxonomyDoc): Map<string, string> {
  const out = new Map<string, string>();
  const regions = Object.entries(taxonomy.regions ?? {});
  // Seed canonical slugs first so they always win on key collision.
  for (const [slug] of regions) {
    out.set(slug, slug);
    const placeKey = normalizePlaceKey(slug);
    if (placeKey && !out.has(placeKey)) out.set(placeKey, slug);
    const normSlug = normalizeRegionSlug(slug);
    if (normSlug && !out.has(normSlug)) out.set(normSlug, slug);
  }
  for (const [slug, spec] of regions) {
    for (const candidate of [spec?.label, ...(spec?.aliases ?? [])]) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      const placeKey = normalizePlaceKey(candidate);
      if (placeKey && !out.has(placeKey)) out.set(placeKey, slug);
      const normSlug = normalizeRegionSlug(candidate);
      if (normSlug && !out.has(normSlug)) out.set(normSlug, slug);
    }
  }
  return out;
}

export function cityRegionMap(taxonomy: TaxonomyDoc): Map<string, string> {
  const out = new Map<string, string>();
  for (const [region, data] of Object.entries(taxonomy.regions ?? {})) {
    for (const city of data.cities ?? []) {
      const key = normalizePlaceKey(city);
      if (key) out.set(key, region);
    }
  }
  return out;
}

export function regionFor(record: Partial<ResourceRecord>, taxonomy: TaxonomyDoc, cityMap?: Map<string, string>): string | undefined {
  const aliases = regionAliasMap(taxonomy);
  const explicit = typeof record.region === "string" ? record.region.trim() : "";
  if (explicit) {
    if (Object.hasOwn(taxonomy.regions ?? {}, explicit)) return explicit;
    return aliases.get(normalizePlaceKey(explicit)) ?? aliases.get(normalizeRegionSlug(explicit));
  }
  const map = cityMap ?? cityRegionMap(taxonomy);
  const rawCity = String(record.city ?? "").trim();
  const cityKey = normalizePlaceKey(rawCity);
  if (!cityKey) return undefined;
  return map.get(cityKey) ?? aliases.get(cityKey) ?? aliases.get(normalizeRegionSlug(rawCity));
}

export function corridorForRegion(region: string | undefined, taxonomy: TaxonomyDoc): string {
  return defaultCorridorFor(taxonomy, region);
}

export function corridorsFor(record: Partial<ResourceRecord>, region: string | undefined, taxonomy: TaxonomyDoc): string[] {
  const regionSpec = region ? taxonomy.regions?.[region] : undefined;
  const rawCity = String(record.city ?? "").trim();
  const exactKey = rawCity.toLowerCase();
  const normKey = normalizePlaceKey(rawCity);
  const cityCorridors =
    regionSpec?.city_corridors?.[exactKey] ??
    (normKey && regionSpec?.city_corridors
      ? Object.entries(regionSpec.city_corridors).find(([k]) => normalizePlaceKey(k) === normKey)?.[1]
      : undefined);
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
  if (taxonomy.locale !== undefined && !isValidLocaleTag(taxonomy.locale)) {
    errors.push(`taxonomy.locale ${JSON.stringify(taxonomy.locale)} must be a valid BCP 47 locale tag`);
  }
  const regions = Object.entries(taxonomy.regions ?? {});
  if (regions.length === 0) errors.push("taxonomy.regions must not be empty");
  const aliasOwners = new Map<string, string>();
  for (const [regionKey] of regions) {
    for (const key of [regionKey, normalizePlaceKey(regionKey), normalizeRegionSlug(regionKey)]) {
      if (key && !aliasOwners.has(key)) aliasOwners.set(key, regionKey);
    }
  }
  for (const [regionKey, spec] of regions) {
    if (!isValidRegionSlug(regionKey)) {
      errors.push(`taxonomy.regions.${regionKey} slug must match ${REGION_SLUG_RE}`);
    }
    if (typeof spec?.label !== "string" || !spec.label.trim()) {
      errors.push(`taxonomy.regions.${regionKey}.label must not be empty`);
    }
    if (spec?.cities !== undefined) {
      if (!Array.isArray(spec.cities) || spec.cities.some((c) => typeof c !== "string" || !c.trim())) {
        errors.push(`taxonomy.regions.${regionKey}.cities must be an array of non-empty strings`);
      }
    }
    if (spec?.broad !== true && (!Array.isArray(spec?.cities) || spec.cities.length === 0)) {
      errors.push(`taxonomy.regions.${regionKey}.cities must not be empty`);
    }
    if (spec?.locale !== undefined && !isValidLocaleTag(spec.locale)) {
      errors.push(`taxonomy.regions.${regionKey}.locale ${JSON.stringify(spec.locale)} must be a valid BCP 47 locale tag`);
    }
    if (spec?.country !== undefined && !isValidCountryCode(spec.country)) {
      errors.push(`taxonomy.regions.${regionKey}.country ${JSON.stringify(spec.country)} must be an ISO 3166-1 alpha-2 code`);
    }
    if (spec?.aliases !== undefined) {
      if (!Array.isArray(spec.aliases) || spec.aliases.some((a) => typeof a !== "string" || !a.trim())) {
        errors.push(`taxonomy.regions.${regionKey}.aliases must be an array of non-empty strings`);
      } else {
        for (const alias of spec.aliases) {
          for (const key of [normalizePlaceKey(alias), normalizeRegionSlug(alias)]) {
            if (!key) continue;
            const prev = aliasOwners.get(key);
            if (prev && prev !== regionKey) {
              errors.push(`taxonomy.regions.${regionKey}.aliases collides with ${prev} on ${JSON.stringify(alias)}`);
              break;
            }
            aliasOwners.set(key, regionKey);
          }
        }
      }
    }
  }
  if (taxonomy.default_region !== undefined && !Object.hasOwn(taxonomy.regions ?? {}, taxonomy.default_region)) {
    errors.push(`taxonomy.default_region ${JSON.stringify(taxonomy.default_region)} is not in taxonomy.regions`);
  }
  if (taxonomy.broad_regions !== undefined) {
    if (!Array.isArray(taxonomy.broad_regions)) {
      errors.push("taxonomy.broad_regions must be an array of region slugs");
    } else {
      for (const slug of taxonomy.broad_regions) {
        if (typeof slug !== "string" || !Object.hasOwn(taxonomy.regions ?? {}, slug)) {
          errors.push(`taxonomy.broad_regions entry ${JSON.stringify(slug)} is not in taxonomy.regions`);
        }
      }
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

  if (record.region !== undefined) {
    if (typeof record.region !== "string" || !record.region.trim()) {
      errors.push("region must be a non-empty string");
    } else if (!Object.hasOwn(taxonomy.regions ?? {}, record.region.trim())) {
      errors.push(`region ${JSON.stringify(record.region)} is not in taxonomy.json`);
    }
  } else if (!regionFor(record as Partial<ResourceRecord>, taxonomy)) {
    errors.push(`city ${JSON.stringify(record.city)} is not mapped to a region in taxonomy.json`);
  }

  return { errors, warnings };
}
