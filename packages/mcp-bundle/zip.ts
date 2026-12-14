// Zero-dependency stored ZIP builder and AI Desktop client configuration generator.
// Derives client metadata from @colorado-startups/character-kit/registry while enforcing Resourzeus policy.

import {
  AI_CLIENTS,
  PRC_BLOCKED_DOMAINS,
  isAllowedAiClient,
  renderClientRecipe,
  resolveClientId,
  type AiClientEntry,
} from "@colorado-startups/character-kit/registry";

const EXTRA_FORBIDDEN_TERMS = ["gpt", "bard", "ai studio", "ai-studio", "xai", "meta ai", "meta-ai"] as const;
const LEGACY_CLIENT_ALIASES: Record<string, string> = {
  "copilot-m365": "m365-copilot",
};
const PORTAL_BUNDLE_DIR = "copilot-m365";
const RECIPE_PLACEHOLDER_URL = "https://resourzeus-url-placeholder.invalid/mcp";

function isApprovedRegistryClient(client: AiClientEntry): boolean {
  return (
    isAllowedAiClient(client.id) &&
    client.configFormat !== "toml" &&
    client.remoteConfigKind !== "windsurfServerUrl" &&
    client.id !== "cursor" &&
    client.id !== "lmstudio"
  );
}

interface BundleTarget {
  id: string;
  entry: AiClientEntry;
  variant?: "code-mcp" | "cli-httpurl";
}

const APPROVED_REGISTRY_CLIENTS: readonly AiClientEntry[] = AI_CLIENTS.filter(isApprovedRegistryClient);
const BUNDLE_TARGETS: readonly BundleTarget[] = APPROVED_REGISTRY_CLIENTS.flatMap((entry) => {
  const targets: BundleTarget[] = [{ id: entry.id, entry }];
  const codeAlias = entry.aliases.find((alias) => alias.endsWith("-code"));
  if (codeAlias) {
    targets.push({ id: codeAlias, entry, variant: "code-mcp" });
  }
  const cliAlias = entry.aliases.find((alias) => entry.configPath.includes(`/.${alias}/`));
  if (cliAlias) {
    targets.push({ id: `${cliAlias}-cli`, entry, variant: "cli-httpurl" });
  }
  return targets;
});
const TARGET_BY_ID = new Map(BUNDLE_TARGETS.map((target) => [target.id, target]));

export const APPROVED_AI_CLIENTS: readonly string[] = BUNDLE_TARGETS.map((target) => target.id);

export type ApprovedAiClient = string;

const EXCLUDED_REGISTRY_TERMS = AI_CLIENTS
  .filter((client) => !isApprovedRegistryClient(client))
  .flatMap((client) => [client.id, ...client.aliases]);

export const FORBIDDEN_CLIENT_TERMS: readonly string[] = [
  ...new Set([...EXCLUDED_REGISTRY_TERMS, ...EXTRA_FORBIDDEN_TERMS]),
];

export interface ZipEntryInput {
  path: string;
  content: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildStoredZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, "");
    if (!cleanPath || cleanPath.includes("..") || cleanPath.includes("\\")) {
      throw new Error(`Unsafe ZIP entry path: ${entry.path}`);
    }
    const nameBytes = encoder.encode(cleanPath);
    const dataBytes = typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    const sum = crc32(dataBytes);

    const local = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(local);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(local).set(nameBytes, 30);

    localChunks.push(new Uint8Array(local), dataBytes);

    const central = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(central);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(central).set(nameBytes, 46);

    centralChunks.push(new Uint8Array(central));
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.length, 0);
  const end = new ArrayBuffer(22);
  const ev = new DataView(end);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of [...localChunks, ...centralChunks, new Uint8Array(end)]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

function resolveApprovedTarget(client: string): BundleTarget {
  const lowered = client.trim().toLowerCase();
  if (!isAllowedAiClient(lowered)) {
    throw new Error(`Unsupported or disallowed AI client requested: ${client}`);
  }
  for (const banned of FORBIDDEN_CLIENT_TERMS) {
    if (lowered.includes(banned)) {
      throw new Error(`Unsupported or disallowed AI client requested: ${client}`);
    }
  }
  const direct = TARGET_BY_ID.get(lowered);
  if (direct) return direct;
  const canonical = LEGACY_CLIENT_ALIASES[lowered] ?? resolveClientId(lowered);
  const target = canonical ? TARGET_BY_ID.get(canonical) : undefined;
  if (!target) {
    throw new Error(`Unknown AI client: ${client}. Allowed: ${APPROVED_AI_CLIENTS.join(", ")}`);
  }
  return target;
}

export function assertApprovedClient(client: string): asserts client is ApprovedAiClient {
  resolveApprovedTarget(client);
}

export interface BundleGenerationOptions {
  serverName: string;
  mcpUrl: string;
  directoryName: string;
  clients?: readonly string[];
}

export interface ApprovedClientsManifest {
  schema: string;
  skill_path: string;
  clients: Array<{ id: string; name: string }>;
}

export function renderApprovedClientsManifest(): ApprovedClientsManifest {
  return {
    schema: "resourzeus.approved-clients/v1",
    skill_path: ".agents/skills/resourzeus/SKILL.md",
    clients: APPROVED_REGISTRY_CLIENTS.map((client) => ({ id: client.id, name: client.name })),
  };
}

function normalizeServerSlug(rawName: string): string {
  return (
    rawName
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
      .replace(/-+$/, "") || "resourzeus"
  );
}

function validateSafeHttpsMcpUrl(rawUrl: string): string {
  const cleanUrl = rawUrl.trim();
  if (!cleanUrl.toLowerCase().startsWith("https://")) {
    throw new Error(`mcpUrl must be https: ${cleanUrl}`);
  }
  for (let i = 0; i < cleanUrl.length; i += 1) {
    const code = cleanUrl.charCodeAt(i);
    if (code <= 32 || code === 127 || "'\"`<>\\{}".includes(cleanUrl[i])) {
      throw new Error(`mcpUrl contains unsafe whitespace or characters: ${cleanUrl}`);
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error(`Invalid mcpUrl: ${cleanUrl}`);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname) {
    throw new Error(`mcpUrl must be https without credentials: ${cleanUrl}`);
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    host === "cn" ||
    host.endsWith(".cn") ||
    PRC_BLOCKED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`)) ||
    !isAllowedAiClient(host)
  ) {
    throw new Error(`mcpUrl references a blocked domain: ${host}`);
  }
  return cleanUrl;
}

export function renderClientEntries(options: BundleGenerationOptions): ZipEntryInput[] {
  const requested = options.clients?.length ? options.clients : APPROVED_AI_CLIENTS;
  const serverKey = normalizeServerSlug(options.serverName);
  const cleanUrl = validateSafeHttpsMcpUrl(options.mcpUrl);
  const hasQueryOrCliChars = /[?&$;|()!*]/.test(cleanUrl);

  const entries: ZipEntryInput[] = [];
  const seen = new Set<string>();
  for (const raw of requested) {
    const target = resolveApprovedTarget(raw);
    if (seen.has(target.id)) continue;
    seen.add(target.id);
    const { entry } = target;

    if (target.variant === "code-mcp") {
      entries.push({
        path: `clients/${target.id}/.mcp.json`,
        content: JSON.stringify(
          { mcpServers: { [serverKey]: { type: "http", url: cleanUrl } } },
          null,
          2,
        ) + "\n",
      });
      continue;
    }

    if (target.variant === "cli-httpurl") {
      entries.push({
        path: `clients/${target.id}/settings.json`,
        content: JSON.stringify(
          { mcpServers: { [serverKey]: { httpUrl: cleanUrl } } },
          null,
          2,
        ) + "\n",
      });
      continue;
    }

    if (entry.configFormat === "portal") {
      entries.push({
        path: `clients/${PORTAL_BUNDLE_DIR}/declarative-agent.json`,
        content: JSON.stringify(
          {
            $schema: "https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.3/schema.json",
            version: "v1.3",
            name: options.directoryName,
            description: `Read-only MCP connector for ${options.directoryName} (${cleanUrl}).`,
            actions: [{ id: serverKey, file: "mcp-plugin.json" }],
          },
          null,
          2,
        ) + "\n",
      });
      entries.push({
        path: `clients/${PORTAL_BUNDLE_DIR}/mcp-plugin.json`,
        content: JSON.stringify(
          {
            $schema: "https://developer.microsoft.com/json-schemas/copilot/plugin/v2.4/schema.json",
            schema_version: "v2.4",
            name_for_human: options.directoryName,
            description_for_human: `Search verified resources from ${options.directoryName}.`,
            namespace: serverKey,
            functions: [],
            runtimes: [
              {
                type: "RemoteMCPServer",
                auth: { type: "None" },
                spec: { url: cleanUrl },
                run_for_functions: ["*"],
              },
            ],
          },
          null,
          2,
        ) + "\n",
      });
      continue;
    }

    const recipe = renderClientRecipe(entry, {
      slug: serverKey,
      name: options.directoryName,
      mcpUrl: hasQueryOrCliChars ? RECIPE_PLACEHOLDER_URL : cleanUrl,
    });
    const remoteConfig = hasQueryOrCliChars
      ? recipe.remoteConfig.replaceAll(RECIPE_PLACEHOLDER_URL, () => cleanUrl)
      : recipe.remoteConfig;
    const fileName = recipe.configPath.split("/").pop() || "mcp.json";
    entries.push({
      path: `clients/${entry.id}/${fileName}`,
      content: `${remoteConfig}\n`,
    });
  }

  const approvedNames = APPROVED_REGISTRY_CLIENTS.map((c) => c.name).join(", ");
  entries.push({
    path: ".agents/skills/resourzeus/SKILL.md",
    content: [
      "---",
      `name: ${serverKey}`,
      `description: Query the ${options.directoryName} exhaustive resource directory over MCP.`,
      "---",
      "",
      `# ${options.directoryName} (Resourzeus MCP)`,
      "",
      `Connect your approved AI assistant (${approvedNames}) to ${cleanUrl}.`,
      "",
      "Available read-only MCP tools:",
      "- `search_resources`",
      "- `guided_path`",
      "- `by_category`",
      "- `by_region`",
      "- `resource_details`",
      "- `directory_coverage`",
      "",
    ].join("\n"),
  });

  // Safety guard: assert zero forbidden terms or PRC blocked domains leaked into entries.
  for (const entry of entries) {
    const text = typeof entry.content === "string" ? entry.content : new TextDecoder().decode(entry.content);
    const combined = `${entry.path}\n${text}`.toLowerCase();
    for (const banned of FORBIDDEN_CLIENT_TERMS) {
      if (new RegExp(`\\b${banned.replace(/\s+/g, "\\s+")}\\b`, "i").test(combined)) {
        throw new Error(`Generated MCP bundle contains forbidden term: ${banned}`);
      }
    }
    for (const domain of PRC_BLOCKED_DOMAINS) {
      if (combined.includes(domain)) {
        throw new Error(`Generated MCP bundle contains blocked domain: ${domain}`);
      }
    }
  }

  return entries;
}

export function buildAiClientZip(options: BundleGenerationOptions): {
  entries: ZipEntryInput[];
  zipBytes: Uint8Array;
} {
  const entries = renderClientEntries(options);
  return { entries, zipBytes: buildStoredZip(entries) };
}
