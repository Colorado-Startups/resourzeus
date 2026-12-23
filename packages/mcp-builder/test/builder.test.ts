import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUILDER_TOOLS, handleBuilderRpc } from "../core.ts";
import { startLoopbackBuilderServer } from "../loopback.ts";
import { main as cliMain } from "../../core/cli.ts";

async function setupTempDir(): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resourzeus-builder-"));
  await cliMain(["init", "--pack", "startups", "--dir", tmp, "--name", "Builder Test Directory"]);
  return tmp;
}

describe("packages/mcp-builder", () => {
  it("lists 6 curation tools with Anthropic annotations", () => {
    assert.equal(BUILDER_TOOLS.length, 6);
    for (const tool of BUILDER_TOOLS) {
      assert.ok(tool.annotations.title.length > 0);
      assert.equal(typeof tool.annotations.readOnlyHint, "boolean");
      assert.equal(typeof tool.annotations.destructiveHint, "boolean");
      assert.equal(typeof tool.annotations.idempotentHint, "boolean");
      assert.equal(typeof tool.annotations.openWorldHint, "boolean");
    }
  });

  it("inspects Atlas gaps, validates proposals, enforces stage_pr approval gate, and builds AI client ZIP", async () => {
    const tmp = await setupTempDir();
    try {
      const gapsRes = await handleBuilderRpc(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inspect_atlas_gaps", arguments: {} } },
        tmp,
      );
      const gapsData = (gapsRes?.result as { structuredContent: { endowed_launch_percent: number } }).structuredContent;
      assert.ok(gapsData.endowed_launch_percent >= 20);

      // Unsafe proposal with embedded URL in description is rejected.
      const unsafeProp = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "propose_resource",
            arguments: {
              id: "bad-url-desc",
              name: "Bad Desc Org",
              url: "https://example.org/",
              stage: "support",
              substage: "organizations",
              city: "Denver",
              type: "community",
              description: "Visit https://spam.example/now for details.",
              tags: ["community"],
              source: "https://example.org/",
            },
          },
        },
        tmp,
      );
      assert.equal((unsafeProp?.result as { isError: boolean }).isError, true);

      // Valid proposal lands under review status.
      const okProp = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "propose_resource",
            arguments: {
              id: "front-range-founders",
              name: "Front Range Founders Guild",
              url: "https://frontrange.example.org/",
              stage: "support",
              substage: "organizations",
              city: "Denver",
              type: "community",
              description: "Peer founder roundtables across Denver and Boulder.",
              tags: ["community"],
              source: "https://frontrange.example.org/",
            },
          },
        },
        tmp,
      );
      assert.equal((okProp?.result as { isError: boolean }).isError, false);
      assert.ok(fs.existsSync(path.join(tmp, "data", "resources", "support", "front-range-founders.yaml")));

      // server/discover returns DiscoverResult fields + supportedVersions + _meta serverInfo
      const discRes = await handleBuilderRpc({ jsonrpc: "2.0", id: 31, method: "server/discover" }, tmp);
      const discPayload = discRes?.result as {
        resultType: string;
        cacheScope: string;
        supportedVersions: string[];
        _meta: Record<string, { name: string }>;
      };
      assert.equal(discPayload.resultType, "complete");
      assert.equal(discPayload.cacheScope, "private");
      assert.ok(discPayload.supportedVersions.includes("2026-07-28"));
      assert.equal(discPayload._meta["io.modelcontextprotocol/serverInfo"]?.name, "resourzeus-builder");

      // Duplicate ID across stages is rejected without overwriting original YAML
      const dupProp = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 32,
          method: "tools/call",
          params: {
            name: "propose_resource",
            arguments: {
              id: "front-range-founders",
              name: "Duplicate Override",
              url: "https://frontrange.example.org/",
              stage: "idea",
              substage: "validate",
              city: "Denver",
              type: "community",
              description: "Should fail because ID already exists in support stage.",
              tags: ["community"],
              source: "https://frontrange.example.org/",
            },
          },
        },
        tmp,
      );
      assert.equal((dupProp?.result as { isError: boolean }).isError, true);
      assert.equal(fs.existsSync(path.join(tmp, "data", "resources", "idea", "front-range-founders.yaml")), false);

      // stage_pr fails when approved !== true
      const unapproved = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "stage_pr", arguments: { branch: "feat/add-guild", title: "Add guild", approved: false } },
        },
        tmp,
      );
      assert.equal((unapproved?.result as { isError: boolean }).isError, true);

      // stage_pr dry_run succeeds when approved === true and safety passes
      const approved = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "stage_pr",
            arguments: { branch: "feat/add-guild", title: "Add guild", approved: true, dry_run: true },
          },
        },
        tmp,
      );
      assert.equal((approved?.result as { isError: boolean }).isError, false);

      // sync_mcp_clients rejects disallowed clients
      const badSync = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: { name: "sync_mcp_clients", arguments: { clients: ["Cursor"] } },
        },
        tmp,
      );
      assert.equal((badSync?.result as { isError: boolean }).isError, true);

      // sync_mcp_clients builds ZIP for approved clients
      const goodSync = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 7,
          method: "tools/call",
          params: { name: "sync_mcp_clients", arguments: { write_dir: "dist" } },
        },
        tmp,
      );
      assert.equal((goodSync?.result as { isError: boolean }).isError, false);
      assert.ok(fs.existsSync(path.join(tmp, "dist", "resourzeus-mcp-clients.zip")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces per-session bearer authentication on loopback HTTP server", async () => {
    const tmp = await setupTempDir();
    const server = await startLoopbackBuilderServer({ root: tmp });
    try {
      const noAuth = await fetch(server.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(noAuth.status, 401);

      const wrongAuth = await fetch(server.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer wrong-token" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      });
      assert.equal(wrongAuth.status, 401);

      const okAuth = await fetch(server.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${server.token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      });
      assert.equal(okAuth.status, 200);
      const body = (await okAuth.json()) as { result: { tools: unknown[] } };
      assert.equal(body.result.tools.length, 6);

      for (const badJson of ["null", "[]"]) {
        const badReq = await fetch(server.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${server.token}` },
          body: badJson,
        });
        assert.equal(badReq.status, 400);
        const badPayload = (await badReq.json()) as { error: { code: number } };
        assert.equal(badPayload.error.code, -32600);
      }
    } finally {
      await server.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports explicit international region slugs and reports locale in inspect_atlas_gaps", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resourzeus-builder-intl-"));
    try {
      await cliMain([
        "init",
        "--pack",
        "startups",
        "--dir",
        tmp,
        "--name",
        "Euro Directory",
        "--locale",
        "fr-FR",
        "--regions",
        "ile-de-france,eu-wide",
        "--default-region",
        "eu-wide",
      ]);

      const gapsRes = await handleBuilderRpc(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inspect_atlas_gaps", arguments: {} } },
        tmp,
      );
      const gapsData = (gapsRes?.result as {
        structuredContent: { locale: string; default_region: string };
      }).structuredContent;
      assert.equal(gapsData.locale, "fr-FR");
      assert.equal(gapsData.default_region, "eu-wide");

      const propRes = await handleBuilderRpc(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "propose_resource",
            arguments: {
              id: "station-f-demo",
              name: "Paris Campus Hub",
              url: "https://paris-campus.example.org/",
              stage: "support",
              substage: "organizations",
              city: "Versailles",
              region: "ile-de-france",
              type: "community",
              description: "International founder hub serving the greater Paris region.",
              tags: ["community"],
              source: "first-party",
            },
          },
        },
        tmp,
      );
      assert.equal((propRes?.result as { isError: boolean }).isError, false);
      const written = fs.readFileSync(path.join(tmp, "data", "resources", "support", "station-f-demo.yaml"), "utf8");
      assert.match(written, /^region: ile-de-france$/m);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
