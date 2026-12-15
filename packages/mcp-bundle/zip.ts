// Zero-dependency stored ZIP builder and AI Desktop client configuration generator.
// Derives client metadata from @colorado-startups/character-kit/registry while enforcing Resourzeus policy.

import { buildZip, crc32 as kitCrc32 } from "@colorado-startups/character-kit/pack";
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

function crc32(data: Uint8Array): number {
  return kitCrc32(data);
}

export function buildStoredZip(entries: readonly ZipEntryInput[]): Uint8Array {
  return buildZip(
    entries.map((entry) => {
      const cleanPath = entry.path.replace(/^\/+/, "");
      if (!cleanPath || cleanPath.includes("..") || cleanPath.includes("\\")) {
        throw new Error(`Unsafe ZIP entry path: ${entry.path}`);
      }
      return { path: cleanPath, content: entry.content };
    }),
  );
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
