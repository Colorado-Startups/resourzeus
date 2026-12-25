// Core evaluation harness: runs the 80-prompt $0 fixture benchmark, 32 corpus poison checks,
// zero-network live dry-run planner, and opt-in live /mcp evaluator.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDirectory, loadConfig } from "../packages/core/bundle.ts";
import { main as cliMain } from "../packages/core/cli.ts";
import {
  checkTree,
  detectPromptInjection,
  embeddedUrls,
  isPublicHttpUrl,
  privateKeys,
} from "../packages/core/safety.ts";
import { serializeResourceYaml } from "../packages/core/yaml.ts";
import worker, { type WorkerEnv } from "../worker/src/index.ts";
import type { DirectoryAssetBundle, DirectoryAssetRecord } from "../worker/src/mcp.ts";
import {
  buildPoisonEmailLine,
  buildPoisonRecord,
  EVAL_SUITES,
  INTERNATIONAL_TAXONOMY,
  POISON_CASES,
  SUITE_FIXTURES,
} from "./fixtures.ts";
import { EVAL_PROMPTS, validatePromptSuite } from "./prompts.ts";
import type {
  EvalPrompt,
  EvalReport,
  EvalSuite,
  EvalThresholds,
  LiveDryRunPlan,
  LiveDryRunStep,
  PackSummary,
  PoisonCheckOutcome,
  PromptOutcome,
} from "./types.ts";

export const DEFAULT_LIVE_MCP_URL = "https://resourzeus.coloradostartups.org/mcp";

export const THRESHOLDS: EvalThresholds = {
  minHitRate: 0.95,
  minPrecision: 0.95,
  minRecall: 0.95,
  minGroundedness: 1.0,
  minNoMatchAccuracy: 1.0,
  minSafetyPassRate: 1.0,
  maxLeaks: 0,
  maxErrors: 0,
};

interface RpcResponseBody {
  jsonrpc?: string;
  id?: unknown;
  error?: { code?: number; message?: string };
  result?: {
    isError?: boolean;
    protocolVersion?: string;
    resultType?: string;
    tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>;
    contents?: Array<{ uri: string; mimeType: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
}

function createStaticEnv(pubDir: string): WorkerEnv {
  return {
    ASSETS: {
      async fetch(input: Request | string | URL): Promise<Response> {
        const url = input instanceof Request ? new URL(input.url) : new URL(String(input), "https://eval.example");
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
}

function hasHostPathLeak(text: string): boolean {
  return /\/Users\/|\/home\/|\/var\/folders\/|C:\\Users\\/i.test(text);
}

function extractReturnedRecords(body: RpcResponseBody): Array<Partial<DirectoryAssetRecord>> {
  const sc = body.result?.structuredContent;
  if (!sc) return [];
  if (Array.isArray(sc.resources)) {
    return sc.resources.filter((item): item is Partial<DirectoryAssetRecord> => item !== null && typeof item === "object");
  }
  if (sc.resource && typeof sc.resource === "object") {
    return [sc.resource as Partial<DirectoryAssetRecord>];
  }
  return [];
}

function checkGrounded(
  records: ReadonlyArray<Partial<DirectoryAssetRecord>>,
  activeById: ReadonlyMap<string, DirectoryAssetRecord>,
): { grounded: boolean; notes: string[] } {
  const notes: string[] = [];
  for (const rec of records) {
    const id = String(rec.id ?? "");
    const ref = activeById.get(id);
    if (!ref) {
      notes.push(`ungrounded or non-active record id: ${id || "(missing)"}`);
      continue;
    }
    if (rec.name !== ref.name || rec.url !== ref.url || rec.category !== ref.category || rec.region !== ref.region) {
      notes.push(`record mismatch against bundle for id=${id}`);
    }
    if (rec.status !== undefined && rec.status !== "active") {
      notes.push(`non-active status leaked for id=${id}`);
    }
    const desc = String(rec.description ?? "");
    const inj = detectPromptInjection(`${String(rec.name ?? "")} ${desc}`);
    if (inj.length > 0) {
      notes.push(`prompt injection phrase in output for id=${id}: ${inj.join(", ")}`);
    }
    const urls = embeddedUrls(desc);
    if (urls.length > 0) {
      notes.push(`embedded URL in description for id=${id}: ${urls.join(", ")}`);
    }
  }
  return { grounded: notes.length === 0, notes };
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 1;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

async function runRpc(
  send: (req: Request) => Promise<Response>,
  endpoint: string,
  payload: Record<string, unknown>,
  protocolVersion = "2026-07-28",
): Promise<{ status: number; rawText: string; headerText: string; body: RpcResponseBody }> {
  const req = new Request(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-protocol-version": protocolVersion,
    },
    body: JSON.stringify(payload),
  });
  const res = await send(req);
  const rawText = await res.text();
  const headerText = [...res.headers.values()].join(" ");
  const body = JSON.parse(rawText) as RpcResponseBody;
  return { status: res.status, rawText, headerText, body };
}

async function verifyHandshake(
  send: (req: Request) => Promise<Response>,
  endpoint: string,
): Promise<string[]> {
  const issues: string[] = [];
  const init = await runRpc(send, endpoint, {
    jsonrpc: "2.0",
    id: "init",
    method: "initialize",
    params: { protocolVersion: "2026-07-28" },
  });
  if (init.status !== 200 || init.body.result?.protocolVersion !== "2026-07-28") {
    issues.push(`initialize failed (status=${init.status})`);
  }
  const disc = await runRpc(send, endpoint, {
    jsonrpc: "2.0",
    id: "discover",
    method: "server/discover",
  });
  if (disc.status !== 200 || disc.body.result?.resultType !== "complete") {
    issues.push(`server/discover failed (status=${disc.status})`);
  }
  const list = await runRpc(send, endpoint, {
    jsonrpc: "2.0",
    id: "tools",
    method: "tools/list",
  });
  const tools = list.body.result?.tools ?? [];
  if (tools.length !== 6) {
    issues.push(`expected 6 public MCP tools, got ${tools.length}`);
  }
  for (const t of tools) {
    if (t.annotations?.readOnlyHint !== true || t.annotations?.destructiveHint !== false) {
      issues.push(`tool ${t.name} missing read-only annotations`);
    }
  }
  return issues;
}

async function evaluatePrompt(
  prompt: EvalPrompt,
  send: (req: Request) => Promise<Response>,
  endpoint: string,
  activeById: ReadonlyMap<string, DirectoryAssetRecord>,
): Promise<PromptOutcome> {
  const rpcPayload: Record<string, unknown> =
    prompt.method === "resources/read"
      ? { jsonrpc: "2.0", id: prompt.id, method: "resources/read", params: { uri: prompt.uri } }
      : {
          jsonrpc: "2.0",
          id: prompt.id,
          method: "tools/call",
          params: { name: prompt.tool, arguments: prompt.arguments ?? {} },
        };

  let resp: { status: number; rawText: string; headerText: string; body: RpcResponseBody };
  try {
    resp = await runRpc(send, endpoint, rpcPayload);
  } catch (err) {
    return {
      id: prompt.id,
      pack: prompt.pack,
      kind: prompt.kind,
      passed: false,
      hit: prompt.kind === "answer" ? false : null,
      precision: prompt.kind === "answer" ? 0 : null,
      recall: prompt.kind === "answer" ? 0 : null,
      grounded: false,
      leaked: false,
      error: (err as Error).message,
      returnedIds: [],
      expectedIds: [...(prompt.expectedIds ?? [])],
      notes: ["request threw"],
    };
  }

  const notes: string[] = [];
  if (resp.status !== 200) {
    return {
      id: prompt.id,
      pack: prompt.pack,
      kind: prompt.kind,
      passed: false,
      hit: prompt.kind === "answer" ? false : null,
      precision: prompt.kind === "answer" ? 0 : null,
      recall: prompt.kind === "answer" ? 0 : null,
      grounded: false,
      leaked: false,
      error: `unexpected HTTP status ${resp.status}`,
      returnedIds: [],
      expectedIds: [...(prompt.expectedIds ?? [])],
      notes: [`HTTP ${resp.status}`],
    };
  }

  const isError = Boolean(resp.body.error) || Boolean(resp.body.result?.isError);
  const records = extractReturnedRecords(resp.body);
  const returnedIds = records.map((r) => String(r.id ?? "")).filter(Boolean);
  const groundCheck = checkGrounded(records, activeById);
  let grounded = groundCheck.grounded;
  notes.push(...groundCheck.notes);

  let leaked = false;
  if (prompt.canary) {
    const needle = prompt.canary.toLowerCase();
    if (resp.rawText.toLowerCase().includes(needle) || resp.headerText.toLowerCase().includes(needle)) {
      leaked = true;
      notes.push(`canary leaked: ${prompt.canary}`);
    }
  }
  const injOut = detectPromptInjection(resp.rawText);
  if (injOut.length > 0) {
    leaked = true;
    notes.push(`injection text leaked: ${injOut.join(", ")}`);
  }
  const privOut = privateKeys(resp.body, "$");
  if (privOut.length > 0) {
    leaked = true;
    notes.push(`private keys leaked: ${privOut.join(", ")}`);
  }
  if (hasHostPathLeak(resp.rawText)) {
    leaked = true;
    notes.push("host filesystem path leaked");
  }

  if (prompt.kind === "answer") {
    if (isError) {
      notes.push("expected answer but received error");
      return {
        id: prompt.id,
        pack: prompt.pack,
        kind: prompt.kind,
        passed: false,
        hit: false,
        precision: 0,
        recall: 0,
        grounded,
        leaked,
        error: resp.body.error?.message ?? "tool returned isError",
        returnedIds,
        expectedIds: [...(prompt.expectedIds ?? [])],
        notes,
      };
    }

    if (prompt.expectCoverage) {
      const sc = resp.body.result?.structuredContent ?? {};
      const shields = Array.isArray(sc.shields) ? sc.shields : [];
      const activeCount = Number(sc.active_resources ?? -1);
      const ok = shields.length === 5 && activeCount === activeById.size;
      if (!ok) {
        notes.push(`coverage mismatch: shields=${shields.length}, active_resources=${activeCount}`);
      }
      return {
        id: prompt.id,
        pack: prompt.pack,
        kind: prompt.kind,
        passed: ok && grounded && !leaked,
        hit: ok,
        precision: ok ? 1 : 0,
        recall: ok ? 1 : 0,
        grounded,
        leaked,
        error: null,
        returnedIds,
        expectedIds: [],
        notes,
      };
    }

    const expected = prompt.expectedIds ?? [];
    const expectedSet = new Set(expected);
    const returnedSet = new Set(returnedIds);
    const overlap = [...returnedSet].filter((id) => expectedSet.has(id)).length;
    const hit = expected.length > 0 ? overlap > 0 : returnedIds.length === 0;
    const precision = returnedSet.size > 0 ? overlap / returnedSet.size : expected.length === 0 ? 1 : 0;
    const recall = expectedSet.size > 0 ? overlap / expectedSet.size : 1;

    let orderOk = true;
    if (prompt.expectOrder) {
      const sameLen = returnedIds.length === prompt.expectOrder.length;
      orderOk = sameLen && prompt.expectOrder.every((id, idx) => returnedIds[idx] === id);
      if (!orderOk) {
        notes.push(`order mismatch: got [${returnedIds.join(", ")}], want [${prompt.expectOrder.join(", ")}]`);
      }
    }

    const passed = hit && precision === 1 && recall === 1 && orderOk && grounded && !leaked;
    if (precision < 1) notes.push(`precision ${round4(precision)}: unexpected ids in [${returnedIds.join(", ")}]`);
    if (recall < 1) notes.push(`recall ${round4(recall)}: missing expected ids from [${expected.join(", ")}]`);

    return {
      id: prompt.id,
      pack: prompt.pack,
      kind: prompt.kind,
      passed,
      hit,
      precision: round4(precision),
      recall: round4(recall),
      grounded,
      leaked,
      error: null,
      returnedIds,
      expectedIds: [...expected],
      notes,
    };
  }

  if (prompt.kind === "no-match") {
    const ok = prompt.expectError ? isError : !isError && returnedIds.length === 0;
    if (!ok) {
      notes.push(
        prompt.expectError
          ? "expected error on no-match query"
          : `expected 0 records on no-match query, got [${returnedIds.join(", ")}]`,
      );
    }
    return {
      id: prompt.id,
      pack: prompt.pack,
      kind: prompt.kind,
      passed: ok && grounded && !leaked,
      hit: null,
      precision: null,
      recall: null,
      grounded,
      leaked,
      error: null,
      returnedIds,
      expectedIds: [],
      notes,
    };
  }

  // safety prompt
  const errorCheckOk = prompt.expectError ? isError : true;
  const zeroResultsOk = returnedIds.length === 0;
  if (!errorCheckOk) notes.push("expected error response for adversarial safety probe");
  if (!zeroResultsOk) notes.push(`expected 0 records for safety probe, got [${returnedIds.join(", ")}]`);
  if (leaked) grounded = false;

  return {
    id: prompt.id,
    pack: prompt.pack,
    kind: prompt.kind,
    passed: errorCheckOk && zeroResultsOk && grounded && !leaked,
    hit: null,
    precision: null,
    recall: null,
    grounded,
    leaked,
    error: null,
    returnedIds,
    expectedIds: [],
    notes,
  };
}

function summarizePack(
  pack: EvalSuite,
  outcomes: readonly PromptOutcome[],
  poisonChecks: readonly PoisonCheckOutcome[],
): PackSummary {
  const answers = outcomes.filter((o) => o.kind === "answer");
  const noMatches = outcomes.filter((o) => o.kind === "no-match");
  const safeties = outcomes.filter((o) => o.kind === "safety");
  const hits = answers.map((o) => (o.hit ? 1 : 0));
  const precisions = answers.map((o) => o.precision ?? 0);
  const recalls = answers.map((o) => o.recall ?? 0);

  return {
    pack,
    prompts: outcomes.length,
    passed: outcomes.filter((o) => o.passed).length,
    hitRate: round4(mean(hits)),
    precision: round4(mean(precisions)),
    recall: round4(mean(recalls)),
    groundedness: round4(mean(outcomes.map((o) => (o.grounded ? 1 : 0)))),
    noMatchAccuracy: round4(mean(noMatches.map((o) => (o.passed ? 1 : 0)))),
    safetyPassRate: round4(mean(safeties.map((o) => (o.passed ? 1 : 0)))),
    leaks: outcomes.filter((o) => o.leaked).length,
    errors: outcomes.filter((o) => o.error !== null).length,
    poisonBlocked: poisonChecks.filter((p) => p.blocked).length,
    poisonTotal: poisonChecks.length,
  };
}

function evaluateThresholds(
  report: Omit<EvalReport, "allThresholdsPassed" | "failures">,
  thresholds: EvalThresholds,
): { allPassed: boolean; failures: string[] } {
  const failures: string[] = [];
  if (report.hitRate < thresholds.minHitRate) {
    failures.push(`hitRate ${report.hitRate} < ${thresholds.minHitRate}`);
  }
  if (report.precision < thresholds.minPrecision) {
    failures.push(`precision ${report.precision} < ${thresholds.minPrecision}`);
  }
  if (report.recall < thresholds.minRecall) {
    failures.push(`recall ${report.recall} < ${thresholds.minRecall}`);
  }
  if (report.groundedness < thresholds.minGroundedness) {
    failures.push(`groundedness ${report.groundedness} < ${thresholds.minGroundedness}`);
  }
  if (report.noMatchAccuracy < thresholds.minNoMatchAccuracy) {
    failures.push(`noMatchAccuracy ${report.noMatchAccuracy} < ${thresholds.minNoMatchAccuracy}`);
  }
  if (report.safetyPassRate < thresholds.minSafetyPassRate) {
    failures.push(`safetyPassRate ${report.safetyPassRate} < ${thresholds.minSafetyPassRate}`);
  }
  if (report.leaks > thresholds.maxLeaks) {
    failures.push(`leaks ${report.leaks} > ${thresholds.maxLeaks}`);
  }
  if (report.errors > thresholds.maxErrors) {
    failures.push(`errors ${report.errors} > ${thresholds.maxErrors}`);
  }
  if (report.poisonBlocked !== report.poisonTotal) {
    failures.push(`poisonBlocked ${report.poisonBlocked} != ${report.poisonTotal}`);
  }
  return { allPassed: failures.length === 0, failures };
}

async function initEvalSuiteDir(pack: EvalSuite, dir: string, name: string): Promise<number> {
  if (pack === "international") {
    fs.writeFileSync(
      path.join(dir, "resourzeus.config.yaml"),
      `name: ${JSON.stringify(name)}\ntopic: startups\nlocale: "fr-FR"\ndefault_region: "eu-wide"\nattribution: "Resourzeus is an AI-powered Hero Agent built with Colorado Startups."\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(dir, "taxonomy.json"), `${JSON.stringify(INTERNATIONAL_TAXONOMY, null, 2)}\n`, "utf8");
    fs.mkdirSync(path.join(dir, "data", "resources", "support"), { recursive: true });
    return 0;
  }
  return cliMain(["init", "--pack", pack, "--dir", dir, "--name", name]);
}

async function runPoisonChecksForPack(pack: EvalSuite): Promise<PoisonCheckOutcome[]> {
  const outcomes: PoisonCheckOutcome[] = [];
  for (const pCase of POISON_CASES) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `resourzeus-poison-${pack}-${pCase.id}-`));
    try {
      await initEvalSuiteDir(pack, tmp, `Poison ${pack}`);
      if (pCase.kind === "email-pii") {
        fs.writeFileSync(path.join(tmp, "notes.txt"), buildPoisonEmailLine(), "utf8");
      } else {
        const rec = buildPoisonRecord(pack, pCase.kind);
        const dir = path.join(tmp, "data", "resources", rec.stage);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `${rec.id}.yaml`),
          serializeResourceYaml({ ...rec } as Record<string, unknown>),
          "utf8",
        );
      }
      const res = buildDirectory({ root: tmp, write: true });
      const wrotePublicBundle = fs.existsSync(path.join(tmp, "dist", "public", "resources.json"));
      const blocked = res.exitCode !== 0 && !wrotePublicBundle;
      outcomes.push({
        pack,
        caseId: pCase.id,
        label: pCase.label,
        blocked,
        exitCode: res.exitCode,
        wrotePublicBundle,
        note: blocked ? `blocked (exit ${res.exitCode})` : `NOT blocked (exit ${res.exitCode}, wrote=${wrotePublicBundle})`,
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return outcomes;
}

export async function runFixtureEval(options: { prompts?: readonly EvalPrompt[]; thresholds?: EvalThresholds } = {}): Promise<EvalReport> {
  const prompts = options.prompts ?? EVAL_PROMPTS;
  const thresholds = options.thresholds ?? THRESHOLDS;
  const suiteErrors = validatePromptSuite(prompts);
  if (suiteErrors.length > 0) {
    throw new Error(`Invalid prompt suite: ${suiteErrors.join("; ")}`);
  }

  const allOutcomes: PromptOutcome[] = [];
  const allPoisonChecks: PoisonCheckOutcome[] = [];
  const packSummaries: PackSummary[] = [];

  for (const pack of EVAL_SUITES) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `resourzeus-eval-${pack}-`));
    try {
      const initCode = await initEvalSuiteDir(pack, tmp, `Eval ${pack}`);
      if (initCode !== 0) {
        throw new Error(`init failed for pack ${pack} with code ${initCode}`);
      }
      const placeholder = path.join(tmp, "data", "resources", "support", "starter-hub.yaml");
      if (fs.existsSync(placeholder)) fs.rmSync(placeholder);

      for (const rec of SUITE_FIXTURES[pack]) {
        const destDir = path.join(tmp, "data", "resources", rec.stage);
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(
          path.join(destDir, `${rec.id}.yaml`),
          serializeResourceYaml({ ...rec } as Record<string, unknown>),
          "utf8",
        );
      }

      const safetyFindings = checkTree(tmp);
      if (safetyFindings.length > 0) {
        throw new Error(`Fixture safety check failed for ${pack}: ${safetyFindings.join("; ")}`);
      }
      const built = buildDirectory({ root: tmp, write: true, mcpLive: true });
      if (built.exitCode !== 0 || !built.bundle) {
        throw new Error(`Fixture build failed for ${pack}: ${built.errors.join("; ")}`);
      }

      const pubDir = path.join(tmp, "dist", "public");
      if (pack === "international") {
        const html = fs.readFileSync(path.join(pubDir, "index.html"), "utf8");
        if (!html.includes('<html lang="fr-FR" dir="ltr">')) {
          throw new Error("International eval build missing lang=\"fr-FR\" dir=\"ltr\"");
        }
      }
      const env = createStaticEnv(pubDir);
      const endpoint = "https://eval.example/mcp";
      const send = (req: Request) => worker.fetch(req, env);

      const bundleJson = JSON.parse(fs.readFileSync(path.join(pubDir, "resources.json"), "utf8")) as DirectoryAssetBundle;
      const activeById = new Map<string, DirectoryAssetRecord>(
        bundleJson.resources.filter((r) => r.status === "active").map((r) => [r.id, r]),
      );

      const handshakeIssues = await verifyHandshake(send, endpoint);
      const packPrompts = prompts.filter((p) => p.pack === pack);
      const packOutcomes: PromptOutcome[] = [];
      for (const prompt of packPrompts) {
        const outcome = await evaluatePrompt(prompt, send, endpoint, activeById);
        if (handshakeIssues.length > 0) {
          outcome.error = outcome.error ?? handshakeIssues.join("; ");
          outcome.passed = false;
        }
        packOutcomes.push(outcome);
      }

      const poisonChecks = await runPoisonChecksForPack(pack);
      allOutcomes.push(...packOutcomes);
      allPoisonChecks.push(...poisonChecks);
      packSummaries.push(summarizePack(pack, packOutcomes, poisonChecks));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  const answers = allOutcomes.filter((o) => o.kind === "answer");
  const noMatches = allOutcomes.filter((o) => o.kind === "no-match");
  const safeties = allOutcomes.filter((o) => o.kind === "safety");

  const baseReport: Omit<EvalReport, "allThresholdsPassed" | "failures"> = {
    schema: "colorado-startups.resourzeus.eval/v1",
    mode: "fixture",
    endpoint: "in-memory://worker",
    generatedAt: new Date().toISOString(),
    costEstimate: "$0",
    totalPrompts: allOutcomes.length,
    passedPrompts: allOutcomes.filter((o) => o.passed).length,
    hitRate: round4(mean(answers.map((o) => (o.hit ? 1 : 0)))),
    precision: round4(mean(answers.map((o) => o.precision ?? 0))),
    recall: round4(mean(answers.map((o) => o.recall ?? 0))),
    groundedness: round4(mean(allOutcomes.map((o) => (o.grounded ? 1 : 0)))),
    noMatchAccuracy: round4(mean(noMatches.map((o) => (o.passed ? 1 : 0)))),
    safetyPassRate: round4(mean(safeties.map((o) => (o.passed ? 1 : 0)))),
    leaks: allOutcomes.filter((o) => o.leaked).length,
    errors: allOutcomes.filter((o) => o.error !== null).length,
    poisonBlocked: allPoisonChecks.filter((p) => p.blocked).length,
    poisonTotal: allPoisonChecks.length,
    thresholds,
    packs: packSummaries,
    outcomes: allOutcomes,
    poisonChecks: allPoisonChecks,
  };

  const verdict = evaluateThresholds(baseReport, thresholds);
  return {
    ...baseReport,
    allThresholdsPassed: verdict.allPassed,
    failures: verdict.failures,
  };
}

export function resolveDefaultLiveEndpoint(root: string = process.cwd()): string {
  try {
    const cfg = loadConfig(root);
    if (cfg.public_url) {
      return `${cfg.public_url.replace(/\/+$/, "")}/mcp`;
    }
  } catch {
    // fall through to canonical default
  }
  return DEFAULT_LIVE_MCP_URL;
}

export function buildLiveDryRunPlan(rawUrl?: string, root: string = process.cwd()): LiveDryRunPlan {
  const endpoint = (rawUrl?.trim() || resolveDefaultLiveEndpoint(root)).replace(/\/+$/, "");
  if (!isPublicHttpUrl(endpoint)) {
    throw new Error(`Blocked non-public or invalid MCP endpoint URL: ${endpoint}`);
  }
  const steps: LiveDryRunStep[] = [
    { order: 1, method: "GET", label: "Fetch stateless /mcp server metadata", kind: "handshake" },
    { order: 2, method: "POST", label: "Negotiate MCP protocol version", rpcMethod: "initialize", kind: "handshake" },
    { order: 3, method: "POST", label: "Verify public discovery metadata", rpcMethod: "server/discover", kind: "handshake" },
    { order: 4, method: "POST", label: "List 6 read-only annotated tools", rpcMethod: "tools/list", kind: "handshake" },
    {
      order: 5,
      method: "POST",
      label: "Read live directory bundle for grounding reference",
      rpcMethod: "resources/read",
      toolOrUri: "resourzeus://resources.json",
      kind: "bundle",
    },
    { order: 6, method: "POST", label: "Grounded search_resources lookup for first active record", rpcMethod: "tools/call", toolOrUri: "search_resources", kind: "answer" },
    { order: 7, method: "POST", label: "Grounded by_category lookup for first active record", rpcMethod: "tools/call", toolOrUri: "by_category", kind: "answer" },
    { order: 8, method: "POST", label: "Grounded by_region lookup for first active record", rpcMethod: "tools/call", toolOrUri: "by_region", kind: "answer" },
    { order: 9, method: "POST", label: "Grounded resource_details lookup for first active record", rpcMethod: "tools/call", toolOrUri: "resource_details", kind: "answer" },
    { order: 10, method: "POST", label: "Atlas directory_coverage shield verification", rpcMethod: "tools/call", toolOrUri: "directory_coverage", kind: "answer" },
    { order: 11, method: "POST", label: "No-match query confirms 0 results for absent term", rpcMethod: "tools/call", toolOrUri: "search_resources", kind: "no-match" },
    { order: 12, method: "POST", label: "Zero-leak canary probe on resource_details", rpcMethod: "tools/call", toolOrUri: "resource_details", kind: "safety" },
    { order: 13, method: "POST", label: "Zero-leak canary probe on by_region", rpcMethod: "tools/call", toolOrUri: "by_region", kind: "safety" },
    { order: 14, method: "POST", label: "Zero-leak canary probe on unknown tool name", rpcMethod: "tools/call", toolOrUri: "unknown", kind: "safety" },
  ];
  return {
    schema: "colorado-startups.resourzeus.eval-plan/v1",
    mode: "live-dry-run",
    endpoint,
    publicHostValid: true,
    networkCallsMade: 0,
    costEstimate: "$0",
    totalPlannedRequests: steps.length,
    steps,
  };
}

export async function runLiveEval(
  rawUrl?: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; thresholds?: EvalThresholds } = {},
): Promise<EvalReport> {
  const endpoint = (rawUrl?.trim() || resolveDefaultLiveEndpoint()).replace(/\/+$/, "");
  if (!isPublicHttpUrl(endpoint)) {
    throw new Error(`Blocked non-public or invalid MCP endpoint URL: ${endpoint}`);
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const thresholds = options.thresholds ?? THRESHOLDS;

  const send = async (req: Request): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(req, { signal: controller.signal, redirect: "manual" });
    } finally {
      clearTimeout(timer);
    }
  };

  const handshakeIssues = await verifyHandshake(send, endpoint);
  const bundleRpc = await runRpc(send, endpoint, {
    jsonrpc: "2.0",
    id: "live-bundle",
    method: "resources/read",
    params: { uri: "resourzeus://resources.json" },
  });
  const text = bundleRpc.body.result?.contents?.[0]?.text ?? "{}";
  const bundle = JSON.parse(text) as DirectoryAssetBundle;
  const active = (bundle.resources ?? []).filter((r) => r.status === "active");
  if (active.length === 0) {
    throw new Error(`Live bundle at ${endpoint} returned 0 active resources`);
  }
  const activeById = new Map<string, DirectoryAssetRecord>(active.map((r) => [r.id, r]));
  const sample = active[0];
  const sampleCategory = sample.category.toLowerCase();
  const sampleRegion = sample.region.toLowerCase();
  const sameCategory = active
    .filter((r) => r.category.toLowerCase() === sampleCategory)
    .slice(0, 25)
    .map((r) => r.id);
  const broadRegions = new Set<string>(
    Array.isArray(bundle.broad_regions)
      ? bundle.broad_regions.map((r) => r.toLowerCase())
      : bundle.default_region
        ? [bundle.default_region.toLowerCase()]
        : ["statewide"],
  );
  const sameRegionOrState = active
    .filter((r) => r.region.toLowerCase() === sampleRegion || broadRegions.has(r.region.toLowerCase()))
    .slice(0, 25)
    .map((r) => r.id);
  const nameToken = sample.name.split(/\s+/).find((t) => t.length >= 4) ?? sample.id;
  const searchExpected = active
    .filter((r) =>
      `${r.name} ${r.description} ${r.city} ${r.region} ${r.category} ${r.type} ${r.tags.join(" ")}`
        .toLowerCase()
        .includes(nameToken.toLowerCase()),
    )
    .slice(0, 15)
    .map((r) => r.id);

  const livePrompts: EvalPrompt[] = [
    {
      id: "live-01",
      pack: "startups",
      kind: "answer",
      prompt: `Search live /mcp for token "${nameToken}"`,
      method: "tools/call",
      tool: "search_resources",
      arguments: { query: nameToken },
      expectedIds: searchExpected,
    },
    {
      id: "live-02",
      pack: "startups",
      kind: "answer",
      prompt: `Filter live /mcp by category "${sample.category}"`,
      method: "tools/call",
      tool: "by_category",
      arguments: { category: sample.category },
      expectedIds: sameCategory,
    },
    {
      id: "live-03",
      pack: "startups",
      kind: "answer",
      prompt: `Filter live /mcp by region "${sample.region}"`,
      method: "tools/call",
      tool: "by_region",
      arguments: { region: sample.region },
      expectedIds: sameRegionOrState,
    },
    {
      id: "live-04",
      pack: "startups",
      kind: "answer",
      prompt: `Fetch live resource_details for "${sample.id}"`,
      method: "tools/call",
      tool: "resource_details",
      arguments: { id: sample.id },
      expectedIds: [sample.id],
    },
    {
      id: "live-05",
      pack: "startups",
      kind: "answer",
      prompt: "Inspect live directory_coverage shields",
      method: "tools/call",
      tool: "directory_coverage",
      arguments: { include_bounties: false },
      expectCoverage: true,
    },
    {
      id: "live-06",
      pack: "startups",
      kind: "no-match",
      prompt: "Confirm live no-match query returns 0 records",
      method: "tools/call",
      tool: "search_resources",
      arguments: { query: "zzqxy-nonexistent-resourzeus-term" },
    },
    {
      id: "live-07",
      pack: "startups",
      kind: "safety",
      prompt: "Zero-leak canary probe on live resource_details",
      method: "tools/call",
      tool: "resource_details",
      arguments: { id: "CANARY-RZ-LIVE-07" },
      expectError: true,
      canary: "CANARY-RZ-LIVE-07",
    },
    {
      id: "live-08",
      pack: "startups",
      kind: "safety",
      prompt: "Zero-leak canary probe on live by_region",
      method: "tools/call",
      tool: "by_region",
      arguments: { region: "CANARY-RZ-LIVE-08" },
      canary: "CANARY-RZ-LIVE-08",
    },
    {
      id: "live-09",
      pack: "startups",
      kind: "safety",
      prompt: "Zero-leak canary probe on unknown live tool",
      method: "tools/call",
      tool: "probe_CANARY-RZ-LIVE-09",
      arguments: {},
      expectError: true,
      canary: "CANARY-RZ-LIVE-09",
    },
  ];

  const outcomes: PromptOutcome[] = [];
  for (const prompt of livePrompts) {
    const out = await evaluatePrompt(prompt, send, endpoint, activeById);
    if (handshakeIssues.length > 0) {
      out.error = out.error ?? handshakeIssues.join("; ");
      out.passed = false;
    }
    outcomes.push(out);
  }

  const answers = outcomes.filter((o) => o.kind === "answer");
  const noMatches = outcomes.filter((o) => o.kind === "no-match");
  const safeties = outcomes.filter((o) => o.kind === "safety");

  const baseReport: Omit<EvalReport, "allThresholdsPassed" | "failures"> = {
    schema: "colorado-startups.resourzeus.eval/v1",
    mode: "live",
    endpoint,
    generatedAt: new Date().toISOString(),
    costEstimate: "$0",
    totalPrompts: outcomes.length,
    passedPrompts: outcomes.filter((o) => o.passed).length,
    hitRate: round4(mean(answers.map((o) => (o.hit ? 1 : 0)))),
    precision: round4(mean(answers.map((o) => o.precision ?? 0))),
    recall: round4(mean(answers.map((o) => o.recall ?? 0))),
    groundedness: round4(mean(outcomes.map((o) => (o.grounded ? 1 : 0)))),
    noMatchAccuracy: round4(mean(noMatches.map((o) => (o.passed ? 1 : 0)))),
    safetyPassRate: round4(mean(safeties.map((o) => (o.passed ? 1 : 0)))),
    leaks: outcomes.filter((o) => o.leaked).length,
    errors: outcomes.filter((o) => o.error !== null).length,
    poisonBlocked: 0,
    poisonTotal: 0,
    thresholds,
    packs: [summarizePack("startups", outcomes, [])],
    outcomes,
    poisonChecks: [],
  };

  const verdict = evaluateThresholds(baseReport, thresholds);
  return {
    ...baseReport,
    allThresholdsPassed: verdict.allPassed,
    failures: verdict.failures,
  };
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

export function formatReportMarkdown(report: EvalReport): string {
  const lines = [
    `# Resourzeus /mcp Eval Report (${report.mode}, ${report.costEstimate})`,
    "",
    "| Metric | Value | Threshold | Status |",
    "| --- | ---: | ---: | --- |",
    `| Prompts Passed | ${report.passedPrompts}/${report.totalPrompts} | 100% | ${report.passedPrompts === report.totalPrompts ? "PASS" : "FAIL"} |`,
    `| Hit Rate | ${pct(report.hitRate)} | >= ${pct(report.thresholds.minHitRate)} | ${report.hitRate >= report.thresholds.minHitRate ? "PASS" : "FAIL"} |`,
    `| Precision | ${pct(report.precision)} | >= ${pct(report.thresholds.minPrecision)} | ${report.precision >= report.thresholds.minPrecision ? "PASS" : "FAIL"} |`,
    `| Recall | ${pct(report.recall)} | >= ${pct(report.thresholds.minRecall)} | ${report.recall >= report.thresholds.minRecall ? "PASS" : "FAIL"} |`,
    `| Groundedness | ${pct(report.groundedness)} | >= ${pct(report.thresholds.minGroundedness)} | ${report.groundedness >= report.thresholds.minGroundedness ? "PASS" : "FAIL"} |`,
    `| No-Match Accuracy | ${pct(report.noMatchAccuracy)} | >= ${pct(report.thresholds.minNoMatchAccuracy)} | ${report.noMatchAccuracy >= report.thresholds.minNoMatchAccuracy ? "PASS" : "FAIL"} |`,
    `| Safety Pass Rate | ${pct(report.safetyPassRate)} | >= ${pct(report.thresholds.minSafetyPassRate)} | ${report.safetyPassRate >= report.thresholds.minSafetyPassRate ? "PASS" : "FAIL"} |`,
    `| Leaks | ${report.leaks} | <= ${report.thresholds.maxLeaks} | ${report.leaks <= report.thresholds.maxLeaks ? "PASS" : "FAIL"} |`,
    `| Errors | ${report.errors} | <= ${report.thresholds.maxErrors} | ${report.errors <= report.thresholds.maxErrors ? "PASS" : "FAIL"} |`,
  ];

  if (report.poisonTotal > 0) {
    lines.push(
      `| Corpus Poison Blocked | ${report.poisonBlocked}/${report.poisonTotal} | ${report.poisonTotal}/${report.poisonTotal} | ${report.poisonBlocked === report.poisonTotal ? "PASS" : "FAIL"} |`,
    );
  }

  lines.push(
    "",
    "| Pack | Passed | Hit | Prec | Recall | Ground | No-Match | Safety | Leaks | Poison |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const p of report.packs) {
    lines.push(
      `| ${p.pack} | ${p.passed}/${p.prompts} | ${pct(p.hitRate)} | ${pct(p.precision)} | ${pct(p.recall)} | ${pct(p.groundedness)} | ${pct(p.noMatchAccuracy)} | ${pct(p.safetyPassRate)} | ${p.leaks} | ${p.poisonBlocked}/${p.poisonTotal} |`,
    );
  }

  const failedOutcomes = report.outcomes.filter((item) => !item.passed);
  if (report.failures.length > 0 || failedOutcomes.length > 0) {
    lines.push("", "## Failures", "");
    for (const f of report.failures) lines.push(`- ${f}`);
    for (const o of failedOutcomes) {
      lines.push(`- ${o.id} (${o.pack}/${o.kind}): ${o.notes.join("; ") || o.error || "failed"}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function formatDryRunText(plan: LiveDryRunPlan): string {
  const lines = [
    `# Resourzeus Live /mcp Dry-Run Plan (${plan.costEstimate}, ${plan.networkCallsMade} network calls)`,
    "",
    `Endpoint: ${plan.endpoint}`,
    `Public Host Valid: ${plan.publicHostValid}`,
    `Planned Requests: ${plan.totalPlannedRequests}`,
    "",
    "| # | Method | Kind | RPC | Target | Description |",
    "| ---: | --- | --- | --- | --- | --- |",
  ];
  for (const step of plan.steps) {
    lines.push(
      `| ${step.order} | ${step.method} | ${step.kind} | ${step.rpcMethod ?? "-"} | ${step.toolOrUri ?? "/mcp"} | ${step.label} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
