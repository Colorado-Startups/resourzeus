#!/usr/bin/env node
// Resourzeus CLI: pure Node 24+ erasable TypeScript entry point.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectory } from "./bundle.ts";
import { runHarvest } from "./harvest.ts";
import { runLinkCheck } from "./links.ts";
import { CannotCheckError, checkTree, runSafetySelfTest } from "./safety.ts";
import { serializeResourceYaml } from "./yaml.ts";

async function expectedDesktopClientsJson(): Promise<string> {
  const { renderApprovedClientsManifest } = await import("../mcp-bundle/zip.ts");
  return `${JSON.stringify(renderApprovedClientsManifest(), null, 2)}\n`;
}

async function desktopManifestFindings(root: string): Promise<string[]> {
  const desktopSrc = path.join(root, "desktop", "src");
  if (!fs.existsSync(desktopSrc)) return [];
  const manifestPath = path.join(desktopSrc, "approved-clients.json");
  if (!fs.existsSync(manifestPath)) {
    return [];
  }
  const expected = await expectedDesktopClientsJson();
  const actual = fs.readFileSync(manifestPath, "utf8");
  if (actual !== expected) {
    return ["desktop: desktop/src/approved-clients.json is out of date; run npm run build"];
  }
  return [];
}

const HERE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKS_DIR = fs.existsSync(path.join(HERE_DIR, "packs"))
  ? path.join(HERE_DIR, "packs")
  : path.resolve(HERE_DIR, "../../../packages/core/packs");

function printHelp(): void {
  console.log(`resourzeus CLI (Node 24+ zero-dependency TypeScript)

Usage:
  node packages/core/cli.ts check [--self-test]
  node packages/core/cli.ts build [--check] [--root <dir>]
  node packages/core/cli.ts atlas [--root <dir>]
  node packages/core/cli.ts links [--dry-run] [--limit N] [--root <dir>]
  node packages/core/cli.ts harvest [--dry-run] [--limit N] [--root <dir>]
  node packages/core/cli.ts init --pack <startups|investors|sponsors|custom> --dir <target> [--name <title>]
`);
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [cmd, ...rest] = argv;
  const root = path.resolve(argValue(rest, "--root") ?? process.cwd());

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return 0;
  }

  if (cmd === "check") {
    if (rest.includes("--self-test")) {
      return runSafetySelfTest();
    }
    try {
      const findings = [...checkTree(root), ...(await desktopManifestFindings(root))];
      for (const f of findings) console.log(`checks: ${f}`);
      console.log(findings.length === 0 ? "checks: clean" : `checks: ${findings.length} finding(s)`);
      return findings.length === 0 ? 0 : 1;
    } catch (error) {
      if (error instanceof CannotCheckError) {
        console.error(`checks: could not check: ${error.message} (infrastructure, not a finding)`);
        return 2;
      }
      throw error;
    }
  }

  if (cmd === "build" || cmd === "atlas") {
    const checkOnly = rest.includes("--check") || cmd === "atlas";
    const result = buildDirectory({ root, write: !checkOnly });
    for (const line of result.summaryLines) console.log(line);
    if (result.exitCode !== 0) {
      for (const err of result.errors) console.error(err);
      return result.exitCode;
    }
    const desktopFindings = await desktopManifestFindings(root);
    if (checkOnly && desktopFindings.length > 0) {
      for (const err of desktopFindings) console.error(err);
      return 1;
    }
    if (!checkOnly && cmd === "build" && fs.existsSync(path.join(root, "desktop", "src"))) {
      fs.writeFileSync(
        path.join(root, "desktop", "src", "approved-clients.json"),
        await expectedDesktopClientsJson(),
        "utf8",
      );
    }
    if (cmd === "atlas" && result.atlas) {
      console.log(JSON.stringify(result.atlas, null, 2));
    } else {
      console.log(checkOnly ? "bundle: clean\ncheck: validation only; dist files not written" : "bundle: written to dist/");
    }
    return 0;
  }

  if (cmd === "links") {
    const limitStr = argValue(rest, "--limit");
    const limit = limitStr ? Number(limitStr) : undefined;
    const res = await runLinkCheck({ root, dryRun: rest.includes("--dry-run"), limit });
    console.log(res.message);
    return res.exitCode;
  }

  if (cmd === "harvest") {
    const limitStr = argValue(rest, "--limit");
    const limit = limitStr ? Number(limitStr) : undefined;
    const res = await runHarvest({ root, dryRun: rest.includes("--dry-run"), limit });
    console.log(res.message);
    return res.exitCode;
  }

  if (cmd === "init") {
    const pack = argValue(rest, "--pack") ?? "startups";
    const targetDir = path.resolve(argValue(rest, "--dir") ?? process.cwd());
    const force = rest.includes("--force");
    const name = argValue(rest, "--name") ?? `${pack[0].toUpperCase()}${pack.slice(1)} Resource Directory`;
    const packPath = path.join(PACKS_DIR, `${pack}.json`);
    if (!fs.existsSync(packPath)) {
      console.error(`init: unknown pack ${pack}`);
      return 2;
    }
    const configOut = path.join(targetDir, "resourzeus.config.yaml");
    const taxOut = path.join(targetDir, "taxonomy.json");
    if (!force && (fs.existsSync(configOut) || fs.existsSync(taxOut))) {
      console.error(`init: directory already initialized (${targetDir}); pass --force to overwrite`);
      return 2;
    }
    fs.mkdirSync(path.join(targetDir, "data", "resources", "support"), { recursive: true });
    fs.copyFileSync(packPath, taxOut);
    fs.writeFileSync(
      configOut,
      `name: ${JSON.stringify(name)}\ntopic: ${pack}\nattribution: "Resourzeus is an AI directory agent built with Colorado Startups."\n`,
      "utf8",
    );
    const samplePath = path.join(targetDir, "data", "resources", "support", "starter-hub.yaml");
    if (!fs.existsSync(samplePath)) {
      const sampleStage = pack === "custom" ? "support" : "support";
      const sampleSubstage = pack === "investors" ? "grants" : pack === "sponsors" ? "advisory" : pack === "custom" ? "guides" : "organizations";
      const sampleType = pack === "investors" ? "government" : pack === "sponsors" ? "service-provider" : pack === "custom" ? "education" : "community";
      fs.writeFileSync(
        samplePath,
        serializeResourceYaml({
          id: "starter-hub",
          name: `${name} Starter Listing`,
          url: "https://example.com/",
          stage: sampleStage,
          substage: sampleSubstage,
          city: "statewide",
          type: sampleType,
          description: "Initial verified placeholder listing created during starter pack initialization.",
          tags: ["starter", pack],
          source: "starter-pack",
          status: "active",
          last_checked: new Date().toISOString().slice(0, 10),
        }),
        "utf8",
      );
    }
    console.log(`init: initialized ${pack} pack in ${targetDir}`);
    return 0;
  }

  printHelp();
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("cli.ts")) {
  main().then((code) => {
    process.exitCode = code;
  });
}
