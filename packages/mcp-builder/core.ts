// Local Resourzeus Builder MCP handler (6 curation tools for desktop/AI agents).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildDirectory, loadConfig, loadTaxonomy } from "../core/bundle.ts";
import { runHarvest } from "../core/harvest.ts";
import { runLinkCheck } from "../core/links.ts";
import { checkTree, detectPromptInjection, embeddedUrls } from "../core/safety.ts";
import { validateRecord } from "../core/schema.ts";
import { serializeResourceYaml } from "../core/yaml.ts";
import { APPROVED_AI_CLIENTS, buildAiClientZip } from "../mcp-bundle/zip.ts";
import { DUAL_SPEC_PROTOCOL_VERSIONS, LATEST_PROTOCOL_VERSION } from "@colorado-startups/character-kit/worker";

export interface BuilderToolDef {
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

export const BUILDER_TOOLS: readonly BuilderToolDef[] = [
  {
    name: "inspect_atlas_gaps",
    description: "Inspect category-by-region coverage gaps, functional shields, and 60-second micro-bounties.",
    annotations: {
      title: "Inspect Atlas Coverage & Bounties",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "propose_resource",
    description: "Validate and write a candidate listing YAML (default status review) into data/resources/.",
    annotations: {
      title: "Propose Verified Directory Listing",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "url", "stage", "substage", "city", "type", "description", "tags", "source"],
      properties: {
        id: { type: "string", minLength: 2 },
        name: { type: "string", minLength: 2 },
        url: { type: "string", minLength: 8 },
        stage: { type: "string" },
        substage: { type: "string" },
        city: { type: "string" },
        region: { type: "string" },
        type: { type: "string" },
        description: { type: "string", minLength: 10 },
        tags: { type: "array", items: { type: "string" }, minItems: 1 },
        source: { type: "string", minLength: 4 },
        status: { type: "string", enum: ["review", "active"] },
      },
    },
  },
  {
    name: "run_harvester",
    description: "Run safe public discovery against sources.yaml (defaults to dry_run: true).",
    annotations: {
      title: "Run Public Source Harvester",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        dry_run: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: "audit_freshness",
    description: "Check active directory links and inspect link-health freshness metrics.",
    annotations: {
      title: "Audit Link Freshness",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        dry_run: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 250 },
      },
    },
  },
  {
    name: "stage_pr",
    description: "Run full safety + bundle gates and stage changes into a feature branch (requires approved: true).",
    annotations: {
      title: "Stage Reviewed Feature Branch",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["branch", "title", "approved"],
      properties: {
        branch: { type: "string", minLength: 3 },
        title: { type: "string", minLength: 5 },
        approved: { type: "boolean" },
        dry_run: { type: "boolean" },
      },
    },
  },
  {
    name: "sync_mcp_clients",
    description: "Generate MCP client bundle for approved AI assistants and return installed paths or ZIP size.",
    annotations: {
      title: "Generate Approved AI Client Bundle",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mcp_url: { type: "string" },
        clients: { type: "array", items: { type: "string" } },
        write_dir: { type: "string" },
      },
    },
  },
];

function jsonRpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function toolResult(id: unknown, payload: unknown, isError = false): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      isError,
      structuredContent: typeof payload === "object" && payload !== null ? payload : { message: String(payload) },
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    },
  };
}

function safeResolveWithin(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, target);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Path escapes workspace root: ${target}`);
  }
  return candidate;
}

export async function handleBuilderRpc(
  message: Record<string, unknown>,
  root: string,
): Promise<Record<string, unknown> | null> {
  const method = String(message.method ?? "");
  const id = message.id ?? null;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    const params = (message.params ?? {}) as Record<string, unknown>;
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    const negotiated = DUAL_SPEC_PROTOCOL_VERSIONS.includes(requested)
      ? requested
      : LATEST_PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiated,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: "resourzeus-builder",
          version: "1.0.1",
          description: "Resourzeus local curation MCP server (Atlas gaps, harvest, freshness, client bundles).",
        },
      },
    };
  }

  if (method === "server/discover") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        ttlMs: 60_000,
        cacheScope: "private",
        supportedVersions: DUAL_SPEC_PROTOCOL_VERSIONS,
        capabilities: { tools: { listChanged: false } },
        _meta: {
          "io.modelcontextprotocol/serverInfo": {
            name: "resourzeus-builder",
            version: "1.0.1",
            description: "Resourzeus local curation MCP server (Atlas gaps, harvest, freshness, client bundles).",
          },
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: BUILDER_TOOLS },
    };
  }

  if (method !== "tools/call") {
    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }

  const params = (message.params ?? {}) as Record<string, unknown>;
  const name = String(params.name ?? "");
  const args = ((params.arguments ?? {}) as Record<string, unknown>);

  try {
    if (name === "inspect_atlas_gaps") {
      const limit = Number(args.limit ?? 12);
      const result = buildDirectory({ root, write: false });
      if (result.exitCode !== 0 || !result.atlas) {
        return toolResult(id, { error: "Directory failed validation", errors: result.errors }, true);
      }
      return toolResult(id, {
        locale: result.atlas.locale,
        default_region: result.bundle?.default_region,
        endowed_launch_percent: result.atlas.endowed_launch_percent,
        covered_cells: result.atlas.covered_cells,
        total_cells: result.atlas.total_cells,
        quality_counts: result.atlas.quality_counts,
        shields: result.atlas.shields,
        micro_bounties: result.atlas.micro_bounties.slice(0, Number.isFinite(limit) ? limit : 12),
      });
    }

    if (name === "propose_resource") {
      const config = loadConfig(root);
      const taxonomy = loadTaxonomy(root, config);
      const today = new Date().toISOString().slice(0, 10);
      const record: Record<string, unknown> = {
        id: String(args.id ?? "").trim(),
        name: String(args.name ?? "").trim(),
        url: String(args.url ?? "").trim(),
        stage: String(args.stage ?? "").trim(),
        substage: String(args.substage ?? "").trim(),
        city: String(args.city ?? "").trim(),
        ...(typeof args.region === "string" && args.region.trim() ? { region: args.region.trim() } : {}),
        type: String(args.type ?? "").trim(),
        description: String(args.description ?? "").trim(),
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        source: String(args.source ?? "").trim(),
        status: args.status === "active" ? "active" : "review",
        last_checked: today,
      };
      const yamlPath = path.join("data", "resources", String(record.stage), `${String(record.id)}.yaml`);
      const targetFile = safeResolveWithin(root, yamlPath);
      const resourcesDir = path.join(root, "data", "resources");
      if (fs.existsSync(resourcesDir)) {
        for (const entry of fs.readdirSync(resourcesDir, { withFileTypes: true })) {
          if (entry.isDirectory() && fs.existsSync(path.join(resourcesDir, entry.name, `${String(record.id)}.yaml`))) {
            return toolResult(
              id,
              { error: `Resource ID already exists under data/resources/${entry.name}/${String(record.id)}.yaml` },
              true,
            );
          }
        }
      }
      const { errors, warnings } = validateRecord(record, yamlPath, taxonomy);
      const descUrls = embeddedUrls(String(record.description));
      const injections = detectPromptInjection(`${record.name} ${record.description}`);
      if (errors.length > 0 || descUrls.length > 0 || injections.length > 0) {
        return toolResult(
          id,
          {
            error: "Listing rejected by validation/safety gates",
            errors,
            embedded_urls: descUrls,
            injections,
          },
          true,
        );
      }
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(
        targetFile,
        serializeResourceYaml(record as unknown as Parameters<typeof serializeResourceYaml>[0]),
        { encoding: "utf8", flag: "wx" },
      );
      return toolResult(id, { ok: true, file: yamlPath, status: record.status, warnings });
    }

    if (name === "run_harvester") {
      const dryRun = args.dry_run === undefined ? true : Boolean(args.dry_run);
      const limit = typeof args.limit === "number" ? args.limit : undefined;
      const res = await runHarvest({ root, dryRun, limit });
      return toolResult(id, res, res.exitCode !== 0);
    }

    if (name === "audit_freshness") {
      const dryRun = args.dry_run === undefined ? true : Boolean(args.dry_run);
      const limit = typeof args.limit === "number" ? args.limit : undefined;
      const res = await runLinkCheck({ root, dryRun, limit });
      return toolResult(id, res, res.exitCode !== 0);
    }

    if (name === "stage_pr") {
      if (args.approved !== true) {
        return toolResult(
          id,
          {
            error: "Explicit owner approval required",
            remediation: "Re-call stage_pr with approved: true after owner sign-off.",
          },
          true,
        );
      }
      const branch = String(args.branch ?? "").trim();
      const title = String(args.title ?? "").trim();
      if (!/^[a-z0-9][a-z0-9/_-]{2,64}$/.test(branch) || branch === "main" || branch === "master") {
        return toolResult(id, { error: `Invalid feature branch name: ${branch}` }, true);
      }
      const safety = checkTree(root);
      if (safety.length > 0) {
        return toolResult(id, { error: "Safety gates failed before staging", findings: safety }, true);
      }
      const buildRes = buildDirectory({ root, write: false });
      if (buildRes.exitCode !== 0) {
        return toolResult(id, { error: "Directory build check failed", errors: buildRes.errors }, true);
      }
      if (args.dry_run === true) {
        return toolResult(id, {
          ok: true,
          dry_run: true,
          branch,
          title,
          summary: buildRes.summaryLines,
        });
      }
      const stagePaths = ["data", "resourzeus.config.yaml", "taxonomy.json", "sources.yaml"].filter((p) =>
        fs.existsSync(path.join(root, p)),
      );
      execFileSync("git", ["checkout", "-b", branch], { cwd: root, stdio: "pipe" });
      if (stagePaths.length > 0) {
        execFileSync("git", ["add", ...stagePaths], { cwd: root, stdio: "pipe" });
        execFileSync("git", ["commit", "-s", "-m", title, "--only", "--", ...stagePaths], { cwd: root, stdio: "pipe" });
      } else {
        return toolResult(id, { error: "No directory files present to stage" }, true);
      }
      return toolResult(id, { ok: true, branch, title, pushed: false });
    }

    if (name === "sync_mcp_clients") {
      const config = loadConfig(root);
      const mcpUrl =
        typeof args.mcp_url === "string" && args.mcp_url.trim()
          ? args.mcp_url.trim()
          : `${(config.public_url ?? "https://resourzeus.coloradostartups.org").replace(/\/+$/, "")}/mcp`;
      const clients = Array.isArray(args.clients) ? args.clients.map(String) : [...APPROVED_AI_CLIENTS];
      const { entries, zipBytes } = buildAiClientZip({
        serverName: config.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
        mcpUrl,
        directoryName: config.name,
        clients,
      });
      const written: string[] = [];
      if (typeof args.write_dir === "string" && args.write_dir.trim()) {
        const outDir = safeResolveWithin(root, args.write_dir.trim());
        fs.mkdirSync(outDir, { recursive: true });
        const zipPath = path.join(outDir, "resourzeus-mcp-clients.zip");
        fs.writeFileSync(zipPath, zipBytes);
        written.push(path.relative(root, zipPath));
      }
      return toolResult(id, {
        ok: true,
        mcp_url: mcpUrl,
        files_count: entries.length,
        zip_bytes: zipBytes.length,
        written,
      });
    }

    return toolResult(id, { error: `Unknown builder tool: ${name}` }, true);
  } catch (error) {
    return toolResult(id, { error: error instanceof Error ? error.message : String(error) }, true);
  }
}
