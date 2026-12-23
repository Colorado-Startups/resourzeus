// Pure Node 24+ Intl localization and international region slug helpers (zero extra dependencies).

export const DEFAULT_LOCALE = "en-US";

// 1-64 chars, lowercase ASCII letters/digits/hyphens/underscores, alphanumeric start and end.
// Supports ISO 3166-2 (jp-13, de-by, fr-idf, gb-ldn), kebab-case (ile-de-france, eu-wide), and snake_case (uk_north).
export const REGION_SLUG_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

// ISO 3166-1 alpha-2 country code.
export const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

export const RTL_LANGUAGES = new Set(["ar", "dv", "fa", "he", "ku", "ps", "sd", "ug", "ur", "yi"]);

const LATIN_SPECIAL_MAP: Record<string, string> = {
  ß: "ss",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  đ: "d",
  Đ: "d",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  þ: "th",
  Þ: "th",
  ð: "d",
  Ð: "d",
};

const LATIN_SPECIAL_RE = /[ßøØłŁđĐæÆœŒþÞðÐ]/g;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_LANG_RE = /^[a-z]{2,3}$/i;

export function isValidRegionSlug(value: string): boolean {
  return typeof value === "string" && REGION_SLUG_RE.test(value);
}

export function isValidCountryCode(value: string): boolean {
  return typeof value === "string" && COUNTRY_CODE_RE.test(value);
}

export function foldLatinSpecials(input: string): string {
  return input.replace(LATIN_SPECIAL_RE, (ch) => LATIN_SPECIAL_MAP[ch] ?? ch);
}

export function normalizePlaceKey(raw: string): string {
  const collapsed = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  const stripped = collapsed.normalize("NFD").replace(COMBINING_MARKS_RE, "").normalize("NFC");
  return foldLatinSpecials(stripped).toLowerCase();
}

export function normalizeRegionSlug(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const folded = foldLatinSpecials(trimmed.normalize("NFKD").replace(COMBINING_MARKS_RE, "")).toLowerCase();
  return folded
    .replace(/&/g, "-and-")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64)
    .replace(/[-_]+$/g, "");
}

export function humanizeRegionSlug(slug: string): string {
  return String(slug ?? "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function isValidLocaleTag(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 35 || trimmed.includes("_") || /\s/.test(trimmed)) return false;
  try {
    const [canonical] = Intl.getCanonicalLocales(trimmed);
    if (!canonical) return false;
    const loc = new Intl.Locale(canonical);
    return ISO_LANG_RE.test(loc.language);
  } catch {
    return false;
  }
}

export function normalizeLocaleTag(raw: string | undefined, fallback = DEFAULT_LOCALE): string {
  if (!raw || !isValidLocaleTag(raw)) return fallback;
  const [canonical] = Intl.getCanonicalLocales(raw.trim());
  return canonical ?? fallback;
}

export function resolveDirectoryLocale(
  config?: { locale?: string },
  taxonomy?: { locale?: string },
): string {
  if (config?.locale && isValidLocaleTag(config.locale)) {
    return normalizeLocaleTag(config.locale);
  }
  if (taxonomy?.locale && isValidLocaleTag(taxonomy.locale)) {
    return normalizeLocaleTag(taxonomy.locale);
  }
  return DEFAULT_LOCALE;
}

export function textDirectionForLocale(locale: string): "ltr" | "rtl" {
  const canonical = normalizeLocaleTag(locale);
  try {
    const loc = new Intl.Locale(canonical);
    return RTL_LANGUAGES.has(loc.language.toLowerCase()) ? "rtl" : "ltr";
  } catch {
    return "ltr";
  }
}

export function formatLocaleNumber(value: number, locale = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(normalizeLocaleTag(locale)).format(value);
}

export function formatLocalePercent(percentValue: number, locale = DEFAULT_LOCALE): string {
  return new Intl.NumberFormat(normalizeLocaleTag(locale), {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(percentValue / 100);
}

export function formatLocaleDate(
  isoDate: string,
  locale = DEFAULT_LOCALE,
  style: "short" | "medium" | "long" = "medium",
): string {
  const raw = String(isoDate ?? "").trim();
  if (!raw) return raw;
  const candidate = DATE_ONLY_RE.test(raw) ? `${raw}T00:00:00Z` : raw;
  const parsed = Date.parse(candidate);
  if (Number.isNaN(parsed)) return raw;
  return new Intl.DateTimeFormat(normalizeLocaleTag(locale), {
    dateStyle: style,
    timeZone: "UTC",
  }).format(new Date(parsed));
}

export function compareLocaleStrings(a: string, b: string, locale = DEFAULT_LOCALE): number {
  return new Intl.Collator(normalizeLocaleTag(locale), {
    sensitivity: "base",
    numeric: true,
  }).compare(a, b);
}
