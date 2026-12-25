// Stateless Streamable HTTP MCP handler (protocol versions via @colorado-startups/character-kit/worker).
// Exposes 6 read-only tools plus founder_path alias and MCP resources from compiled directory data.

import { DUAL_SPEC_PROTOCOL_VERSIONS, LATEST_PROTOCOL_VERSION } from "@colorado-startups/character-kit/worker";

export interface DirectoryAssetRecord {
  id: string;
  name: string;
  url: string;
  stage: string;
  substage: string;
  city: string;
  region: string;
  corridor?: string;
  corridors?: string[];
  type: string;
  category: string;
  description: string;
  tags: string[];
  source: string;
  status: "active" | "review" | "dead";
  last_checked: string;
}

export interface DirectoryAssetBundle {
  schema?: string;
  name?: string;
  topic?: string;
  attribution?: string;
  locale?: string;
  default_region?: string;
  broad_regions?: string[];
  region_aliases?: Record<string, string>;
  count: number;
  active_count: number;
  counts?: Record<string, Record<string, number>>;
  resources: DirectoryAssetRecord[];
}

export interface AtlasAssetReport {
  schema: string;
  total_resources: number;
  active_resources: number;
  endowed_launch_percent: number;
  covered_cells: number;
  total_cells: number;
  shields: Array<{ id: string; name: string; plain_label: string; passed: boolean; summary: string }>;
  micro_bounties: Array<{ id: string; kind: string; title: string; target: string; seconds_est: number }>;
}

export interface PublicToolDef {
  name: string;
  description: string;
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  inputSchema: Record<string, unknown>;
}

export const PUBLIC_MCP_TOOLS: readonly PublicToolDef[] = [
  {
    name: "search_resources",
    description: "Search active listings by keyword, category, stage, or region.",
    annotations: {
      title: "Search Directory Resources",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        category: { type: "string" },
        stage: { type: "string" },
        region: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "guided_path",
    description: "Return active listings ordered for a stage, optional category, and optional region.",
    annotations: {
      title: "Guided Directory Path",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        stage: { type: "string" },
        category: { type: "string" },
        region: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "by_category",
    description: "List active resources belonging to a specific directory category.",
    annotations: {
      title: "List Resources By Category",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["category"],
      properties: {
        category: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "by_region",
    description: "List active resources serving a geographic region or broad/statewide corridor.",
    annotations: {
      title: "List Resources By Region",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["region"],
      properties: {
        region: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "resource_details",
    description: "Fetch the full verified record for one directory listing ID.",
    annotations: {
      title: "Get Resource Details",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "directory_coverage",
    description: "Inspect Atlas coverage completion, active shields, and next 60-second verification bounties.",
    annotations: {
      title: "Inspect Directory Coverage & Shields",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        include_bounties: { type: "boolean" },
      },
    },
  },
];

export interface McpAssetLoader {
  getResources: () => Promise<DirectoryAssetBundle>;
  getAtlas: () => Promise<AtlasAssetReport | null>;
  getAiMarkdown: () => Promise<string>;
}

function clampLimit(raw: unknown, fallback = 15): number {
  const num = Number(raw ?? fallback);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(50, Math.floor(num));
}

const FOLD_SPECIAL_MAP: Record<string, string> = {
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

function foldText(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[ßøØłŁđĐæÆœŒþÞðÐ]/g, (ch) => FOLD_SPECIAL_MAP[ch] ?? ch)
    .toLowerCase();
}

function negotiateVersion(requested: string | null | undefined): string {
  if (requested && DUAL_SPEC_PROTOCOL_VERSIONS.includes(requested)) {
    return requested;
  }
  return LATEST_PROTOCOL_VERSION;
}

function summarizeRecord(r: DirectoryAssetRecord) {
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    stage: r.stage,
    substage: r.substage,
    category: r.category,
    city: r.city,
    region: r.region,
    type: r.type,
    description: r.description,
    last_checked: r.last_checked,
  };
}

function mcpCorsHeaders(protocolVersion: string): Record<string, string> {
  return {
    "mcp-protocol-version": protocolVersion,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, GET, DELETE, OPTIONS",
    "access-control-allow-headers": "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
  };
}

function mcpJson(
  payload: unknown,
  status: number,
  protocolVersion: string,
  mcpMethod: string,
  mcpName?: string,
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "mcp-method": mcpMethod,
    ...mcpCorsHeaders(protocolVersion),
  };
  if (mcpName) headers["mcp-name"] = mcpName;
  return new Response(JSON.stringify(payload), { status, headers });
}

function toolReply(id: unknown, payload: unknown, isError: boolean, protocolVersion: string, toolName: string): Response {
  return mcpJson(
    {
      jsonrpc: "2.0",
      id,
      result: {
        isError,
        structuredContent: typeof payload === "object" && payload !== null ? payload : { message: String(payload) },
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      },
    },
    200,
    protocolVersion,
    "tools/call",
    toolName,
  );
}

export async function handlePublicMcpHttp(request: Request, loader: McpAssetLoader): Promise<Response> {
  const headerVersion = request.headers.get("mcp-protocol-version");
  const protocolVersion = negotiateVersion(headerVersion);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        allow: "POST, GET, DELETE, OPTIONS",
        ...mcpCorsHeaders(protocolVersion),
      },
    });
  }

  if (request.method === "DELETE") {
    return new Response(null, {
      status: 204,
      headers: mcpCorsHeaders(protocolVersion),
    });
  }

  if (request.method === "GET") {
    const accept = (request.headers.get("accept") ?? "").toLowerCase();
    if (accept.includes("text/event-stream")) {
      return new Response(JSON.stringify({ error: "SSE stream disabled on stateless HTTP endpoint" }), {
        status: 405,
        headers: {
          "content-type": "application/json; charset=utf-8",
          allow: "POST, GET, DELETE, OPTIONS",
          ...mcpCorsHeaders(protocolVersion),
        },
      });
    }
    const bundle = await loader.getResources();
    return mcpJson(
      {
        name: bundle.name ?? "Resourzeus Directory MCP",
        transport: "streamable-http",
        stateless: true,
        protocolVersion,
        supportedProtocolVersions: DUAL_SPEC_PROTOCOL_VERSIONS,
        tools: PUBLIC_MCP_TOOLS.map((t) => t.name),
        active_resources: bundle.active_count,
      },
      200,
      protocolVersion,
      "server/info",
    );
  }

  if (request.method !== "POST") {
    return mcpJson({ error: "Method not allowed" }, 405, protocolVersion, "http/error");
  }

  let body: Record<string, unknown>;
  try {
    const raw = (await request.json()) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return mcpJson(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } },
        400,
        protocolVersion,
        "invalid/request",
      );
    }
    body = raw as Record<string, unknown>;
  } catch {
    return mcpJson(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON-RPC payload" } },
      400,
      protocolVersion,
      "parse/error",
    );
  }

  const method = String(body.method ?? "");
  const id = body.id ?? null;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return new Response(null, {
      status: 202,
      headers: {
        "mcp-method": method,
        ...mcpCorsHeaders(protocolVersion),
      },
    });
  }

  if (method === "initialize") {
    const params = (body.params ?? {}) as Record<string, unknown>;
    const negotiated = negotiateVersion(typeof params.protocolVersion === "string" ? params.protocolVersion : headerVersion);
    const bundle = await loader.getResources();
    return mcpJson(
      {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: {
            name: "resourzeus",
            version: "1.0.1",
            description: bundle.attribution ?? "Resourzeus is an AI-powered Hero Agent built with Colorado Startups.",
          },
        },
      },
      200,
      negotiated,
      "initialize",
    );
  }

  if (method === "server/discover") {
    const bundle = await loader.getResources();
    return mcpJson(
      {
        jsonrpc: "2.0",
        id,
        result: {
          resultType: "complete",
          ttlMs: 300_000,
          cacheScope: "public",
          supportedVersions: DUAL_SPEC_PROTOCOL_VERSIONS,
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          _meta: {
            "io.modelcontextprotocol/serverInfo": {
              name: "resourzeus",
              version: "1.0.1",
              description: bundle.attribution ?? "Resourzeus is an AI-powered Hero Agent built with Colorado Startups.",
            },
          },
        },
      },
      200,
      protocolVersion,
      "server/discover",
    );
  }

  if (method === "ping") {
    return mcpJson({ jsonrpc: "2.0", id, result: {} }, 200, protocolVersion, "ping");
  }

  if (method === "tools/list") {
    return mcpJson({ jsonrpc: "2.0", id, result: { tools: PUBLIC_MCP_TOOLS } }, 200, protocolVersion, "tools/list");
  }

  if (method === "resources/list") {
    return mcpJson(
      {
        jsonrpc: "2.0",
        id,
        result: {
          resources: [
            { uri: "resourzeus://resources.json", name: "Full Directory JSON", mimeType: "application/json" },
            { uri: "resourzeus://atlas.json", name: "Atlas Coverage & Shields", mimeType: "application/json" },
            { uri: "resourzeus://resources-ai.md", name: "AI Directory Digest", mimeType: "text/markdown" },
          ],
        },
      },
      200,
      protocolVersion,
      "resources/list",
    );
  }

  if (method === "resources/read") {
    const params = (body.params ?? {}) as Record<string, unknown>;
    const uri = String(params.uri ?? "");
    if (uri === "resourzeus://resources.json") {
      const text = JSON.stringify(await loader.getResources(), null, 2);
      return mcpJson(
        { jsonrpc: "2.0", id, result: { contents: [{ uri, mimeType: "application/json", text }] } },
        200,
        protocolVersion,
        "resources/read",
        uri,
      );
    }
    if (uri === "resourzeus://atlas.json") {
      const atlas = await loader.getAtlas();
      return mcpJson(
        { jsonrpc: "2.0", id, result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(atlas, null, 2) }] } },
        200,
        protocolVersion,
        "resources/read",
        uri,
      );
    }
    if (uri === "resourzeus://resources-ai.md") {
      const md = await loader.getAiMarkdown();
      return mcpJson(
        { jsonrpc: "2.0", id, result: { contents: [{ uri, mimeType: "text/markdown", text: md }] } },
        200,
        protocolVersion,
        "resources/read",
        uri,
      );
    }
    return mcpJson(
      { jsonrpc: "2.0", id, error: { code: -32602, message: "Unknown resource URI" } },
      200,
      protocolVersion,
      "resources/read",
    );
  }

  if (method !== "tools/call") {
    return mcpJson(
      { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } },
      200,
      protocolVersion,
      "unknown",
    );
  }

  const params = (body.params ?? {}) as Record<string, unknown>;
  const rawName = String(params.name ?? "");
  const canonicalName = rawName === "founder_path" ? "guided_path" : rawName;
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  const bundle = await loader.getResources();
  const active = (bundle.resources ?? []).filter((r) => r.status === "active");
  const stageOrder = ["idea", "validate", "launch", "grow", "growth", "fundraise", "support"];
  const knownCategories = new Set([
    ...active.map((r) => r.category.toLowerCase()),
    ...Object.keys(bundle.counts?.category ?? {}).map((k) => k.toLowerCase()),
  ]);
  const broadRegions = new Set<string>(
    Array.isArray(bundle.broad_regions)
      ? bundle.broad_regions.map((r) => r.toLowerCase())
      : bundle.default_region
        ? [bundle.default_region.toLowerCase()]
        : ["statewide"],
  );
  const knownRegions = new Set<string>([
    ...broadRegions,
    ...active.map((r) => r.region.toLowerCase()),
    ...Object.keys(bundle.counts?.region ?? {}).map((k) => k.toLowerCase()),
  ]);
  const foldedRegionLookup = new Map<string, string>();
  for (const slug of knownRegions) {
    foldedRegionLookup.set(slug, slug);
    const folded = foldText(slug);
    if (folded && !foldedRegionLookup.has(folded)) foldedRegionLookup.set(folded, slug);
  }
  const aliasLookup = new Map<string, string>();
  for (const [alias, canonical] of Object.entries(bundle.region_aliases ?? {})) {
    const canonLower = String(canonical).toLowerCase();
    if (!knownRegions.has(canonLower)) continue;
    const aliasLower = alias.trim().toLowerCase();
    const aliasFolded = foldText(alias);
    if (aliasLower && !aliasLookup.has(aliasLower)) aliasLookup.set(aliasLower, canonLower);
    if (aliasFolded && !aliasLookup.has(aliasFolded)) aliasLookup.set(aliasFolded, canonLower);
  }
  const resolveRegionQuery = (raw: string): string => {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return "";
    if (knownRegions.has(trimmed)) return trimmed;
    const folded = foldText(trimmed);
    return aliasLookup.get(trimmed) ?? aliasLookup.get(folded) ?? foldedRegionLookup.get(folded) ?? "";
  };
  const knownStages = new Set([
    ...stageOrder,
    ...active.map((r) => r.stage.toLowerCase()),
    ...Object.keys(bundle.counts?.stage ?? {}).map((k) => k.toLowerCase()),
  ]);

  if (canonicalName === "search_resources") {
    const query = foldText(String(args.query ?? ""));
    const tokens = query.split(/\s+/).filter(Boolean);
    const category = String(args.category ?? "").trim().toLowerCase();
    const stage = String(args.stage ?? "").trim().toLowerCase();
    const rawRegion = String(args.region ?? "").trim();
    const region = rawRegion ? resolveRegionQuery(rawRegion) : "";
    const limit = clampLimit(args.limit, 15);
    const matches = active
      .filter((r) => {
        if (category && r.category.toLowerCase() !== category) return false;
        if (stage && r.stage.toLowerCase() !== stage) return false;
        if (rawRegion && (!region || r.region.toLowerCase() !== region)) return false;
        if (tokens.length === 0) return true;
        const haystack = foldText(`${r.name} ${r.description} ${r.city} ${r.region} ${r.category} ${r.type} ${r.tags.join(" ")}`);
        return tokens.every((token) => haystack.includes(token));
      })
      .slice(0, limit)
      .map(summarizeRecord);
    return toolReply(id, { total: matches.length, resources: matches }, false, protocolVersion, rawName);
  }

  if (canonicalName === "guided_path") {
    const stage = String(args.stage ?? "").trim().toLowerCase();
    const category = String(args.category ?? "").trim().toLowerCase();
    const rawRegion = String(args.region ?? "").trim();
    const region = rawRegion ? resolveRegionQuery(rawRegion) : "";
    const limit = clampLimit(args.limit, 15);
    const rankStage = (s: string) => {
      const idx = stageOrder.indexOf(s.toLowerCase());
      return idx === -1 ? stageOrder.length : idx;
    };
    const matches = active
      .filter((r) => {
        if (stage && r.stage.toLowerCase() !== stage) return false;
        if (category && r.category.toLowerCase() !== category) return false;
        if (rawRegion && (!region || r.region.toLowerCase() !== region)) return false;
        return true;
      })
      .sort((a, b) => rankStage(a.stage) - rankStage(b.stage) || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map(summarizeRecord);
    const safeStage = !stage ? "all" : knownStages.has(stage) ? stage : "unknown";
    return toolReply(id, { stage: safeStage, total: matches.length, resources: matches }, false, protocolVersion, rawName);
  }

  if (canonicalName === "by_category") {
    const category = String(args.category ?? "").trim().toLowerCase();
    if (!category) {
      return toolReply(id, { error: "Missing required argument: category" }, true, protocolVersion, rawName);
    }
    const limit = clampLimit(args.limit, 25);
    const matches = active.filter((r) => r.category.toLowerCase() === category).slice(0, limit).map(summarizeRecord);
    const safeCategory = knownCategories.has(category) ? category : "unknown";
    return toolReply(id, { category: safeCategory, total: matches.length, resources: matches }, false, protocolVersion, rawName);
  }

  if (canonicalName === "by_region") {
    const rawRegion = String(args.region ?? "").trim();
    if (!rawRegion) {
      return toolReply(id, { error: "Missing required argument: region" }, true, protocolVersion, rawName);
    }
    const resolved = resolveRegionQuery(rawRegion);
    if (!resolved) {
      return toolReply(id, { region: "unknown", total: 0, resources: [] }, false, protocolVersion, rawName);
    }
    const limit = clampLimit(args.limit, 25);
    const matches = active
      .filter((r) => r.region.toLowerCase() === resolved || broadRegions.has(r.region.toLowerCase()))
      .slice(0, limit)
      .map(summarizeRecord);
    return toolReply(id, { region: resolved, total: matches.length, resources: matches }, false, protocolVersion, rawName);
  }

  if (canonicalName === "resource_details") {
    const lookup = String(args.id ?? "").trim().toLowerCase();
    if (!lookup) {
      return toolReply(id, { error: "Missing required argument: id" }, true, protocolVersion, rawName);
    }
    const match = (bundle.resources ?? []).find((r) => r.id.toLowerCase() === lookup);
    if (!match) {
      return toolReply(id, { error: "Resource not found" }, true, protocolVersion, rawName);
    }
    return toolReply(id, { resource: match }, false, protocolVersion, rawName);
  }

  if (canonicalName === "directory_coverage") {
    const atlas = await loader.getAtlas();
    if (!atlas) {
      return toolReply(id, { error: "atlas.json unavailable in static bundle" }, true, protocolVersion, rawName);
    }
    const includeBounties = args.include_bounties !== false;
    return toolReply(
      id,
      {
        schema: atlas.schema,
        total_resources: atlas.total_resources,
        active_resources: atlas.active_resources,
        endowed_launch_percent: atlas.endowed_launch_percent,
        covered_cells: atlas.covered_cells,
        total_cells: atlas.total_cells,
        shields: atlas.shields,
        micro_bounties: includeBounties ? atlas.micro_bounties : [],
      },
      false,
      protocolVersion,
      rawName,
    );
  }

  return toolReply(
    id,
    {
      error: "Unknown tool",
      available_tools: PUBLIC_MCP_TOOLS.map((t) => t.name),
    },
    true,
    protocolVersion,
    "unknown",
  );
}
