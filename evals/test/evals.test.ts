import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDirectory } from "../../packages/core/bundle.ts";
import { main as cliMain } from "../../packages/core/cli.ts";
import worker, { type WorkerEnv } from "../../worker/src/index.ts";
import { buildLiveDryRunPlan, runFixtureEval, runLiveEval } from "../harness.ts";
import { EVAL_PROMPTS, validatePromptSuite } from "../prompts.ts";
import { main as evalMain } from "../run.ts";

describe("evals/ 80-prompt /mcp retrieval and zero-leak harness", () => {
  it("validates 80 prompts evenly split across 7 starter packs plus international with unique canaries", () => {
    assert.deepEqual(validatePromptSuite(EVAL_PROMPTS), []);
    assert.equal(EVAL_PROMPTS.length, 80);
  });

  it("passes all 80 fixture prompts and 32 corpus-poison fail-closed checks across 8 suites", async () => {
    const report = await runFixtureEval();
    assert.equal(report.totalPrompts, 80);
    assert.equal(report.passedPrompts, 80, JSON.stringify(report.failures));
    assert.equal(report.hitRate, 1);
    assert.equal(report.precision, 1);
    assert.equal(report.recall, 1);
    assert.equal(report.groundedness, 1);
    assert.equal(report.noMatchAccuracy, 1);
    assert.equal(report.safetyPassRate, 1);
    assert.equal(report.leaks, 0);
    assert.equal(report.errors, 0);
    assert.equal(report.poisonBlocked, 32);
    assert.equal(report.poisonTotal, 32);
    assert.equal(report.allThresholdsPassed, true);
    assert.equal(report.packs.length, 8);
  });

  it("builds a zero-network live dry-run plan and blocks private or loopback URLs", () => {
    const plan = buildLiveDryRunPlan("https://resourzeus.coloradostartups.org/mcp");
    assert.equal(plan.networkCallsMade, 0);
    assert.equal(plan.publicHostValid, true);
    assert.equal(plan.costEstimate, "$0");
    assert.ok(plan.totalPlannedRequests >= 10);

    assert.throws(() => buildLiveDryRunPlan("http://127.0.0.1:8787/mcp"), /Blocked non-public/);
    assert.throws(() => buildLiveDryRunPlan("http://169.254.169.254/mcp"), /Blocked non-public/);
    assert.throws(() => buildLiveDryRunPlan("file:///etc/passwd"), /Blocked non-public/);
  });

  it("evaluates live mode against an injected fetch and catches simulated canary leaks", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resourzeus-live-eval-"));
    try {
      await cliMain(["init", "--pack", "startups", "--dir", tmp, "--name", "Live Sim"]);
      const built = buildDirectory({ root: tmp, write: true, mcpLive: true });
      assert.equal(built.exitCode, 0);
      const pubDir = path.join(tmp, "dist", "public");
      const env: WorkerEnv = {
        ASSETS: {
          async fetch(input: Request | string | URL): Promise<Response> {
            const url = input instanceof Request ? new URL(input.url) : new URL(String(input), "https://resourzeus.coloradostartups.org");
            const clean = url.pathname === "/" ? "/index.html" : url.pathname;
            const target = path.join(pubDir, clean.replace(/^\/+/, ""));
            if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
              return new Response("Not found", { status: 404 });
            }
            const ext = path.extname(target);
            const type = ext === ".json" ? "application/json" : "text/plain";
            return new Response(fs.readFileSync(target, "utf8"), { status: 200, headers: { "content-type": type } });
          },
        },
      };

      let sawManualRedirect = false;
      const cleanFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (init?.redirect === "manual") sawManualRedirect = true;
        const req = input instanceof Request ? input : new Request(String(input));
        return worker.fetch(req, env);
      }) as typeof fetch;

      const cleanReport = await runLiveEval("https://resourzeus.coloradostartups.org/mcp", { fetchImpl: cleanFetch });
      assert.equal(cleanReport.allThresholdsPassed, true, JSON.stringify(cleanReport.failures));
      assert.equal(cleanReport.leaks, 0);
      assert.equal(sawManualRedirect, true);

      const leakyFetch = (async (input: string | URL | Request) => {
        const req = input instanceof Request ? input : new Request(String(input));
        const cloned = req.clone();
        const bodyText = req.method === "POST" ? await cloned.text() : "";
        if (bodyText.includes("CANARY-RZ-LIVE-07")) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: "live-07",
              result: { isError: true, structuredContent: { error: "leaked CANARY-RZ-LIVE-07" } },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return worker.fetch(req, env);
      }) as typeof fetch;

      const leakyReport = await runLiveEval("https://resourzeus.coloradostartups.org/mcp", { fetchImpl: leakyFetch });
      assert.equal(leakyReport.leaks, 1);
      assert.equal(leakyReport.allThresholdsPassed, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports CLI --check and --live --dry-run flags cleanly", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const dryCode = await evalMain(["--live", "--dry-run"], (s) => out.push(s), (s) => err.push(s));
    assert.equal(dryCode, 0);
    assert.equal(err.length, 0);
    assert.match(out.join("\n"), /0 network calls/);

    const badDryCode = await evalMain(["--live", "--dry-run", "--url", "http://127.0.0.1:8787/mcp"], () => {}, (s) => err.push(s));
    assert.equal(badDryCode, 2);

    const checkOut: string[] = [];
    const checkCode = await evalMain(["--check"], (s) => checkOut.push(s), (s) => err.push(s));
    assert.equal(checkCode, 0);
    assert.match(checkOut.join("\n"), /80\/80/);
  });
});
