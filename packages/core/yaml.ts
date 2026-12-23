// Strict YAML subset parser and serializer matching Colorado-Startups/resources.
// Supports left-margin scalar keys and one level of "  - item" lists so malformed YAML fails loudly.

export class ResourceFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResourceFormatError";
  }
}

const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*)|\s*)$/;
const ITEM_RE = /^  - (.*\S)\s*$/;

export function parseScalar(raw: string): string | string[] {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new ResourceFormatError(`bad double quoted scalar ${JSON.stringify(value)} (${String(error)})`);
    }
    if (typeof parsed !== "string") {
      throw new ResourceFormatError(`quoted scalar is not text: ${JSON.stringify(value)}`);
    }
    return parsed;
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value && (value.startsWith("'") || value.startsWith('"') || value.endsWith("'") || value.endsWith('"'))) {
    throw new ResourceFormatError(`unterminated quoted scalar ${JSON.stringify(value)}`);
  }
  if (value === "[]") return [];
  if (value === "") return "";
  return value;
}

export function parseResourceYaml(text: string, filePath = "resource.yaml"): Record<string, string | string[]> {
  if (text.startsWith("---") || text.includes("\n...")) {
    throw new ResourceFormatError(`${filePath}: document markers are outside the supported subset`);
  }
  const out: Record<string, string | string[]> = {};
  let current: string | null = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNumber = i + 1;
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;

    const keyMatch = KEY_RE.exec(raw);
    if (keyMatch) {
      const key = keyMatch[1];
      const value = keyMatch[2];
      if (Object.hasOwn(out, key)) {
        throw new ResourceFormatError(`${filePath}:${lineNumber}: duplicate key ${key}`);
      }
      if (value === undefined || value === "") {
        out[key] = [];
      } else {
        try {
          out[key] = parseScalar(value);
        } catch (error) {
          throw new ResourceFormatError(`${filePath}:${lineNumber}: ${(error as Error).message}`);
        }
      }
      current = key;
      continue;
    }

    const itemMatch = ITEM_RE.exec(raw);
    if (itemMatch && current) {
      const target = out[current];
      if (!Array.isArray(target)) {
        throw new ResourceFormatError(`${filePath}:${lineNumber}: list item below a scalar`);
      }
      try {
        const parsed = parseScalar(itemMatch[1]);
        if (Array.isArray(parsed)) {
          throw new ResourceFormatError(`${filePath}:${lineNumber}: nested list item unsupported`);
        }
        target.push(parsed);
      } catch (error) {
        throw new ResourceFormatError(`${filePath}:${lineNumber}: ${(error as Error).message}`);
      }
      continue;
    }

    throw new ResourceFormatError(`${filePath}:${lineNumber}: unsupported YAML shape: ${JSON.stringify(raw.slice(0, 60))}`);
  }
  return out;
}

export function serializeResourceYaml(record: Record<string, unknown>): string {
  const ordered = [
    "id",
    "name",
    "url",
    "stage",
    "substage",
    "city",
    "region",
    "type",
    "description",
    "tags",
    "source",
    "status",
    "last_checked",
    "added",
  ];
  const lines: string[] = [];
  for (const key of ordered) {
    const value = record[key];
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const entry of value) {
          lines.push(`  - ${JSON.stringify(String(entry))}`);
        }
      }
    } else if (key === "last_checked" || key === "added" || key === "name" || key === "description") {
      lines.push(`${key}: ${JSON.stringify(String(value))}`);
    } else {
      const str = String(value);
      const needsQuotes = /[:#"'{}[\],&*!|>%@`\n]/.test(str) || str.trim() !== str || str === "";
      lines.push(`${key}: ${needsQuotes ? JSON.stringify(str) : str}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
