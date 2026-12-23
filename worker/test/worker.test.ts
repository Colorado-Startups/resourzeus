import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import worker, { type WorkerEnv } from "../src/index.ts";
import { PUBLIC_MCP_TOOLS } from "../src/mcp.ts";
import { buildDirectory } from "../../packages/core/bundle.ts";
import { main as cliMain } from "../../packages/core/cli.ts";

function createTestEnv(pubDir: string): { env: WorkerEnv; getFetchCount: () => number } {
  let fetchCount = 0;
  const env: WorkerEnv = {
    ASSETS: {
      async fetch(input: Request | string | URL): Promise<Response> {
        fetchCount += 1;
        const url = input instanceof Request ? new URL(input.url) : new URL(String(input), "https://demo.example");
        const clean = url.pathname === "/" ? "/index.html" : url.pathname;
        const target = path.join(pubDir, clean.replace(/^\/+/, ""));
        if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          return new Response("Not found", { status: 404 });
        }
        const ext = path.extname(target);
        const type = ext === ".json" ? "application/json" : ext === ".html" ? "text/html" : "text/plain";
        return new Response(fs.readFileSync(target, "utf8"), { status: 200, headers: { "content-type": type } });
      },
    },
  };
  return { env, getFetchCount: () => fetchCount };
}

describe("worker/src/mcp & index", () => {
  it("negotiates MCP versions, sets telemetry headers, and executes all 6 tools plus founder_path alias", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resourzeus-worker-"));
    try {
      await cliMain(["init", "--pack", "startups", "--dir", tmp, "--name", "Worker Demo"]);
      fs.mkdirSync(path.join(tmp, "data", "resources", "idea"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "data", "resources", "idea", "zebra-idea.yaml"),
        [
          "id: zebra-idea",
          'name: "Zebra Idea Clinic"',
          'url: "https://example.org/idea"',
          "stage: idea",
          "substage: validate",
          "city: Boulder",
          "type: service-provider",
          'description: "Early stage validation clinic for founders."',
          "tags:",
          '  - "starter"',
          "source: first-party",
          "status: active",
          'last_checked: "2026-12-12"',
          "",
        ].join("\n"),
        "utf8",
      );
      const buildRes = buildDirectory({ root: tmp, write: true });
      assert.equal(buildRes.exitCode, 0);
      const { env, getFetchCount } = createTestEnv(path.join(tmp, "dist", "public"));

      // Negotiate 2026-07-28 and 2024-11-05
      for (const version of ["2026-07-28", "2024-11-05"]) {
        const initRes = await worker.fetch(
          new Request("https://demo.example/mcp", {
            method: "POST",
            headers: { "content-type": "application/json", "mcp-protocol-version": version },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version } }),
          }),
          env,
        );
        assert.equal(initRes.status, 200);
        assert.equal(initRes.headers.get("mcp-protocol-version"), version);
        assert.equal(initRes.headers.get("mcp-method"), "initialize");
        const payload = (await initRes.json()) as { result: { protocolVersion: string } };
        assert.equal(payload.result.protocolVersion, version);
      }

      // Check server/discover + CORS Mcp-Method/Mcp-Name allow-headers
      const discRes = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", "mcp-protocol-version": "2026-07-28" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "server/discover" }),
        }),
        env,
      );
      assert.equal(discRes.status, 200);
      assert.match(discRes.headers.get("access-control-allow-headers") ?? "", /Mcp-Method/);
      assert.match(discRes.headers.get("access-control-allow-headers") ?? "", /Mcp-Name/);
      const discBody = (await discRes.json()) as {
        result: { resultType: string; cacheScope: string; ttlMs: number; supportedVersions: string[]; _meta: Record<string, { name: string }> };
      };
      assert.equal(discBody.result.resultType, "complete");
      assert.equal(discBody.result.cacheScope, "public");
      assert.equal(discBody.result.ttlMs, 300_000);
      assert.ok(discBody.result.supportedVersions.includes("2026-07-28"));
      assert.equal(discBody.result._meta["io.modelcontextprotocol/serverInfo"]?.name, "resourzeus");

      // Check guided_path roadmap stage ordering (idea before support regardless of name order)
      const rootDemoRes = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "guided_path", arguments: {} } }),
        }),
        env,
      );
      const demoPath = (await rootDemoRes.json()) as { result: { structuredContent: { resources: Array<{ stage: string }> } } };
      const stages = demoPath.result.structuredContent.resources.map((r) => r.stage);
      assert.deepEqual(stages, ["idea", "support"]);

      // Check 6 read-only tools + annotations
      const listRes = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
        }),
        env,
      );
      const listBody = (await listRes.json()) as { result: { tools: typeof PUBLIC_MCP_TOOLS } };
      assert.equal(listBody.result.tools.length, 6);
      for (const t of listBody.result.tools) {
        assert.equal(t.annotations.readOnlyHint, true);
        assert.equal(t.annotations.destructiveHint, false);
      }

      // Call search_resources, founder_path alias, and directory_coverage
      const calls: Array<{ name: string; args: Record<string, unknown> }> = [
        { name: "search_resources", args: { query: "Starter" } },
        { name: "founder_path", args: { stage: "support" } },
        { name: "by_category", args: { category: "communities-and-spaces" } },
        { name: "by_region", args: { region: "statewide" } },
        { name: "resource_details", args: { id: "starter-hub" } },
        { name: "directory_coverage", args: { include_bounties: true } },
      ];
      for (const c of calls) {
        const res = await worker.fetch(
          new Request("https://demo.example/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: c.name,
              method: "tools/call",
              params: { name: c.name, arguments: c.args },
            }),
          }),
          env,
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("mcp-method"), "tools/call");
        assert.equal(res.headers.get("mcp-name"), c.name);
        const body = (await res.json()) as { result: { isError: boolean } };
        assert.equal(body.result.isError, false);
      }

      // Multi-word tokenized search matches across name, city, and description
      const multiSearch = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 97,
            method: "tools/call",
            params: { name: "search_resources", arguments: { query: "boulder clinic" } },
          }),
        }),
        env,
      );
      const multiBody = (await multiSearch.json()) as { result: { structuredContent: { total: number; resources: Array<{ id: string }> } } };
      assert.equal(multiBody.result.structuredContent.total, 1);
      assert.equal(multiBody.result.structuredContent.resources[0]?.id, "zebra-idea");

      // Zero-canary reflection across invalid tool, URI, method, and filter paths
      const canary = "CANARY-WORKER-REFLECT-99";
      const canaryRequests = [
        { jsonrpc: "2.0", id: 201, method: "tools/call", params: { name: "resource_details", arguments: { id: canary } } },
        { jsonrpc: "2.0", id: 202, method: "tools/call", params: { name: "by_category", arguments: { category: canary } } },
        { jsonrpc: "2.0", id: 203, method: "tools/call", params: { name: "by_region", arguments: { region: canary } } },
        { jsonrpc: "2.0", id: 204, method: "tools/call", params: { name: "guided_path", arguments: { stage: canary } } },
        { jsonrpc: "2.0", id: 205, method: "tools/call", params: { name: canary, arguments: {} } },
        { jsonrpc: "2.0", id: 206, method: "resources/read", params: { uri: `resourzeus://${canary}` } },
        { jsonrpc: "2.0", id: 207, method: canary },
      ];
      for (const payload of canaryRequests) {
        const res = await worker.fetch(
          new Request("https://demo.example/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          }),
          env,
        );
        const rawText = await res.text();
        const headerValues = [...res.headers.values()].join(" ");
        assert.equal(rawText.toLowerCase().includes(canary.toLowerCase()), false, `body leaked canary for id=${payload.id}`);
        assert.equal(headerValues.toLowerCase().includes(canary.toLowerCase()), false, `headers leaked canary for id=${payload.id}`);
      }

      // Invalid region returns 0 matches (no statewide leak)
      const badRegionRes = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 208,
            method: "tools/call",
            params: { name: "by_region", arguments: { region: "atlantis" } },
          }),
        }),
        env,
      );
      const badRegionBody = (await badRegionRes.json()) as {
        result: { structuredContent: { region: string; total: number; resources: unknown[] } };
      };
      assert.equal(badRegionBody.result.structuredContent.region, "unknown");
      assert.equal(badRegionBody.result.structuredContent.total, 0);
      assert.deepEqual(badRegionBody.result.structuredContent.resources, []);

      // Invalid tool returns structured isError
      const errRes = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 99,
            method: "tools/call",
            params: { name: "nonexistent_tool", arguments: {} },
          }),
        }),
        env,
      );
      const errBody = (await errRes.json()) as { result: { isError: boolean } };
      assert.equal(errBody.result.isError, true);

      // GET returns server metadata (200) or 405 if requesting SSE stream
      const getInfo = await worker.fetch(new Request("https://demo.example/mcp", { method: "GET" }), env);
      assert.equal(getInfo.status, 200);
      assert.equal(getInfo.headers.get("access-control-allow-origin"), "*");
      const getSse = await worker.fetch(
        new Request("https://demo.example/mcp", { method: "GET", headers: { accept: "text/event-stream" } }),
        env,
      );
      assert.equal(getSse.status, 405);

      // Notifications include CORS headers; valid non-object JSON returns -32600
      const notif = await worker.fetch(
        new Request("https://demo.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        }),
        env,
      );
      assert.equal(notif.status, 202);
      assert.equal(notif.headers.get("access-control-allow-origin"), "*");

      for (const badJson of ["null", "[]"]) {
        const badReq = await worker.fetch(
          new Request("https://demo.example/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: badJson,
          }),
          env,
        );
        assert.equal(badReq.status, 400);
        const badPayload = (await badReq.json()) as { error: { code: number } };
        assert.equal(badPayload.error.code, -32600);
      }

      // Non-/mcp static fetches get strict CSP and nosniff security headers
      const staticRes = await worker.fetch(new Request("https://demo.example/"), env);
      assert.equal(staticRes.status, 200);
      assert.match(staticRes.headers.get("content-security-policy") ?? "", /default-src 'self'/);
      assert.equal(staticRes.headers.get("x-content-type-options"), "nosniff");
      const htmlText = await staticRes.text();
      assert.match(htmlText, /name="description"/);
      assert.match(htmlText, /href="\/favicon\.svg"/);

      const favSvg = await worker.fetch(new Request("https://demo.example/favicon.svg"), env);
      assert.equal(favSvg.status, 200);
      const favIco = await worker.fetch(new Request("https://demo.example/favicon.ico"), env);
      assert.equal(favIco.status, 204);

      // Scheduled heartbeat makes exactly 1 ASSETS subrequest
      const before = getFetchCount();
      await worker.scheduled({}, env);
      assert.equal(getFetchCount() - before, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles international region slugs, aliases, broad regions, and diacritic-tolerant search", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resourzeus-worker-intl-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "resourzeus.config.yaml"),
        'name: "Euro Startups"\ntopic: startups\nlocale: "fr-FR"\ndefault_region: "eu-wide"\n',
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmp, "taxonomy.json"),
        JSON.stringify(
          {
            schema: "colorado-startups.resources.taxonomy/v1",
            topic: "startups",
            locale: "fr-FR",
            default_region: "eu-wide",
            broad_regions: ["eu-wide"],
            categories: {
              funding: { label: "Funding", summary: "Capital.", match: { types: ["investor"], tags: ["seed"] } },
              communities: { label: "Communities", summary: "Groups.", match: { types: ["community"], tags: ["community"] } },
            },
            category_priority: ["funding", "communities"],
            category_order: ["funding", "communities"],
            stages: {
              idea: { label: "Idea", substages: { validate: "Validate" } },
              support: { label: "Support", substages: { organizations: "Organizations" } },
            },
            regions: {
              "ile-de-france": { label: "Île-de-France", cities: ["Paris"], country: "FR", locale: "fr-FR", aliases: ["idf"], corridor: "eu" },
              "de-by": { label: "Bayern", cities: ["München"], country: "DE", locale: "de-DE", aliases: ["bavaria"], corridor: "eu" },
              "eu-wide": { label: "Europe Wide", broad: true, cities: [], corridor: "eu" },
            },
            corridors: { eu: { label: "Europe" } },
          },
          null,
          2,
        ),
        "utf8",
      );
      fs.mkdirSync(path.join(tmp, "data", "resources", "idea"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "data", "resources", "support"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "data", "resources", "idea", "paris-hub.yaml"),
        [
          "id: paris-hub",
          'name: "Paris Founder Hub"',
          'url: "https://paris.example.org/"',
          "stage: idea",
          "substage: validate",
          "city: Paris",
          "type: community",
          'description: "Early stage community in Paris."',
          "tags:",
          '  - "community"',
          "source: first-party",
          "status: active",
          'last_checked: "2026-12-15"',
          "",
        ].join("\n"),
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmp, "data", "resources", "idea", "munich-fund.yaml"),
        [
          "id: munich-fund",
          'name: "Isar Seed Fund"',
          'url: "https://munich.example.org/"',
          "stage: idea",
          "substage: validate",
          'city: "München"',
          "type: investor",
          'description: "Seed fund headquartered in München."',
          "tags:",
          '  - "seed"',
          "source: first-party",
          "status: active",
          'last_checked: "2026-12-15"',
          "",
        ].join("\n"),
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmp, "data", "resources", "support", "eu-grant.yaml"),
        [
          "id: eu-grant",
          'name: "EU Innovation Desk"',
          'url: "https://eu-grant.example.org/"',
          "stage: support",
          "substage: organizations",
          "city: eu-wide",
          "region: eu-wide",
          "type: community",
          'description: "Pan-European innovation support network."',
          "tags:",
          '  - "community"',
          "source: first-party",
          "status: active",
          'last_checked: "2026-12-15"',
          "",
        ].join("\n"),
        "utf8",
      );

      const built = buildDirectory({ root: tmp, write: true });
      assert.equal(built.exitCode, 0, built.errors.join("; "));
      const { env } = createTestEnv(path.join(tmp, "dist", "public"));

      const call = async (name: string, args: Record<string, unknown>) => {
        const res = await worker.fetch(
          new Request("https://demo.example/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: name, method: "tools/call", params: { name, arguments: args } }),
          }),
          env,
        );
        return (await res.text());
      };

      const idfBody = JSON.parse(await call("by_region", { region: "ile-de-france" })) as {
        result: { structuredContent: { region: string; total: number; resources: Array<{ id: string }> } };
      };
      assert.equal(idfBody.result.structuredContent.region, "ile-de-france");
      assert.deepEqual(idfBody.result.structuredContent.resources.map((r) => r.id).sort(), ["eu-grant", "paris-hub"]);

      const aliasBody = JSON.parse(await call("by_region", { region: "IDF" })) as {
        result: { structuredContent: { region: string; total: number; resources: Array<{ id: string }> } };
      };
      assert.equal(aliasBody.result.structuredContent.region, "ile-de-france");
      assert.deepEqual(aliasBody.result.structuredContent.resources.map((r) => r.id).sort(), ["eu-grant", "paris-hub"]);

      const statewideBody = JSON.parse(await call("by_region", { region: "statewide" })) as {
        result: { structuredContent: { region: string; total: number; resources: unknown[] } };
      };
      assert.equal(statewideBody.result.structuredContent.region, "unknown");
      assert.equal(statewideBody.result.structuredContent.total, 0);
      assert.deepEqual(statewideBody.result.structuredContent.resources, []);

      const diacriticBody = JSON.parse(await call("search_resources", { query: "munchen" })) as {
        result: { structuredContent: { total: number; resources: Array<{ id: string }> } };
      };
      assert.equal(diacriticBody.result.structuredContent.total, 1);
      assert.equal(diacriticBody.result.structuredContent.resources[0]?.id, "munich-fund");

      const canary = "CANARY-INTL-REGION-99";
      const canaryRaw = await call("by_region", { region: `ile-de-france-${canary}` });
      assert.equal(canaryRaw.toLowerCase().includes(canary.toLowerCase()), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
