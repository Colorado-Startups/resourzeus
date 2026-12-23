#!/usr/bin/env node
// Pure Node 24 CLI for the 70-prompt Resourzeus /mcp retrieval and zero-leak eval harness.

import {
  buildLiveDryRunPlan,
  formatDryRunText,
  formatReportMarkdown,
  runFixtureEval,
  runLiveEval,
} from "./harness.ts";

function printHelp(): void {
  console.log(`resourzeus eval harness (Node 24+ zero-dependency TypeScript, $0 default)

Usage:
  node evals/run.ts [--check] [--json]
  node evals/run.ts --live --dry-run [--url <endpoint>] [--json]
  node evals/run.ts --live [--url <endpoint>] [--check] [--json]
`);
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  log: (text: string) => void = console.log,
  logError: (text: string) => void = console.error,
): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return 0;
  }

  const isLive = argv.includes("--live");
  const isDryRun = argv.includes("--dry-run");
  const isJson = argv.includes("--json");
  const isCheck = argv.includes("--check");
  const rawUrl = argValue(argv, "--url");

  if (isLive && isDryRun) {
    try {
      const plan = buildLiveDryRunPlan(rawUrl);
      log(isJson ? JSON.stringify(plan, null, 2) : formatDryRunText(plan));
      return 0;
    } catch (err) {
      logError(`eval: ${(err as Error).message}`);
      return 2;
    }
  }

  if (isLive) {
    try {
      const report = await runLiveEval(rawUrl);
      log(isJson ? JSON.stringify(report, null, 2) : formatReportMarkdown(report));
      return isCheck && !report.allThresholdsPassed ? 1 : 0;
    } catch (err) {
      logError(`eval: ${(err as Error).message}`);
      return 2;
    }
  }

  const report = await runFixtureEval();
  log(isJson ? JSON.stringify(report, null, 2) : formatReportMarkdown(report));
  return isCheck && !report.allThresholdsPassed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("evals/run.ts")) {
  main().then((code) => {
    process.exitCode = code;
  });
}
