// Zero-dependency stored ZIP builder and AI Desktop client configuration generator.
// Enforces the approved client allow-list (zero forbidden providers or clients).

export const APPROVED_AI_CLIENTS = [
  "claude-desktop",
  "claude-code",
  "gemini-cli",
  "antigravity",
  "copilot-vscode",
  "copilot-m365",
  "opencode",
  "devin",
  "zed",
  "goose",
] as const;

export type ApprovedAiClient = (typeof APPROVED_AI_CLIENTS)[number];

export const FORBIDDEN_CLIENT_TERMS = [
  "chatgpt",
  "openai",
  "gpt",
  "bard",
  "ai studio",
  "ai-studio",
  "grok",
  "xai",
  "meta ai",
  "meta-ai",
  "cursor",
] as const;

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

export function assertApprovedClient(client: string): asserts client is ApprovedAiClient {
  const lowered = client.trim().toLowerCase();
  for (const banned of FORBIDDEN_CLIENT_TERMS) {
    if (lowered.includes(banned)) {
      throw new Error(`Unsupported or disallowed AI client requested: ${client}`);
    }
  }
  if (!(APPROVED_AI_CLIENTS as readonly string[]).includes(lowered)) {
    throw new Error(`Unknown AI client: ${client}. Allowed: ${APPROVED_AI_CLIENTS.join(", ")}`);
  }
}

export interface BundleGenerationOptions {
  serverName: string;
  mcpUrl: string;
  directoryName: string;
  clients?: readonly string[];
}

export function renderClientEntries(options: BundleGenerationOptions): ZipEntryInput[] {
  const requested = options.clients?.length ? options.clients : APPROVED_AI_CLIENTS;
  const serverKey = options.serverName.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "resourzeus";
  const cleanUrl = options.mcpUrl.trim();
  if (!/^https:\/\/[^\s]+$/.test(cleanUrl)) {
    throw new Error(`mcpUrl must be https: ${cleanUrl}`);
  }

  const entries: ZipEntryInput[] = [];
  const seen = new Set<ApprovedAiClient>();
  for (const raw of requested) {
    assertApprovedClient(raw);
    const client = raw.trim().toLowerCase() as ApprovedAiClient;
    if (seen.has(client)) continue;
    seen.add(client);

    switch (client) {
      case "claude-desktop":
        entries.push({
          path: "clients/claude-desktop/claude_desktop_config.json",
          content: JSON.stringify(
            { mcpServers: { [serverKey]: { type: "http", url: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "claude-code":
        entries.push({
          path: "clients/claude-code/.mcp.json",
          content: JSON.stringify(
            { mcpServers: { [serverKey]: { type: "http", url: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "gemini-cli":
        entries.push({
          path: "clients/gemini-cli/settings.json",
          content: JSON.stringify(
            { mcpServers: { [serverKey]: { httpUrl: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "antigravity":
        entries.push({
          path: "clients/antigravity/mcp_config.json",
          content: JSON.stringify(
            { mcpServers: { [serverKey]: { serverUrl: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "copilot-vscode":
        entries.push({
          path: "clients/copilot-vscode/mcp.json",
          content: JSON.stringify(
            { servers: { [serverKey]: { type: "http", url: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "copilot-m365":
        entries.push({
          path: "clients/copilot-m365/declarative-agent.json",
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
          path: "clients/copilot-m365/mcp-plugin.json",
          content: JSON.stringify(
            {
              $schema: "https://developer.microsoft.com/json-schemas/copilot/plugin/v2.2/schema.json",
              schema_version: "v2.2",
              name_for_human: options.directoryName,
              description_for_human: `Search verified resources from ${options.directoryName}.`,
              namespace: serverKey.replace(/[^a-z0-9_]/g, "_"),
              runtimes: [
                {
                  type: "RemoteMCPServer",
                  spec: { url: cleanUrl },
                  run_for_functions: ["search_resources", "guided_path", "by_category", "by_region", "resource_details", "directory_coverage"],
                },
              ],
            },
            null,
            2,
          ) + "\n",
        });
        break;
      case "opencode":
        entries.push({
          path: "clients/opencode/opencode.json",
          content: JSON.stringify(
            { mcp: { [serverKey]: { type: "remote", url: cleanUrl, enabled: true } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "devin":
        entries.push({
          path: "clients/devin/mcp.json",
          content: JSON.stringify(
            { mcpServers: { [serverKey]: { transport: "http", url: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "zed":
        entries.push({
          path: "clients/zed/settings.json",
          content: JSON.stringify(
            { context_servers: { [serverKey]: { source: "custom", url: cleanUrl } } },
            null,
            2,
          ) + "\n",
        });
        break;
      case "goose":
        entries.push({
          path: "clients/goose/config.yaml",
          content: [
            "extensions:",
            `  ${serverKey}:`,
            "    enabled: true",
            "    type: streamable_http",
            `    uri: ${cleanUrl}`,
            "",
          ].join("\n"),
        });
        break;
    }
  }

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
      `Connect your approved AI assistant (Claude, Gemini, Antigravity, GitHub Copilot, OpenCode, Devin, Zed, Goose, or open-weight runner) to ${cleanUrl}.`,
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

  // Safety guard: assert zero forbidden terms leaked into entry paths or text contents.
  for (const entry of entries) {
    const text = typeof entry.content === "string" ? entry.content : new TextDecoder().decode(entry.content);
    const combined = `${entry.path}\n${text}`.toLowerCase();
    for (const banned of FORBIDDEN_CLIENT_TERMS) {
      if (new RegExp(`\\b${banned.replace(/\s+/g, "\\s+")}\\b`, "i").test(combined)) {
        throw new Error(`Generated MCP bundle contains forbidden term: ${banned}`);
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
