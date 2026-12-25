#!/usr/bin/env node
// Resourzeus CLI: pure Node 24+ erasable TypeScript entry point.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectory } from "./bundle.ts";
import { runHarvest } from "./harvest.ts";
import { runLinkCheck } from "./links.ts";
import {
  humanizeRegionSlug,
  isValidLocaleTag,
  isValidRegionSlug,
  normalizeLocaleTag,
} from "./locale.ts";
import { isStarterPackId, loadStarterPackCatalog, STARTER_PACK_IDS, STARTER_PACK_META } from "./packs.ts";
import { CannotCheckError, checkTree, runSafetySelfTest } from "./safety.ts";
import { defaultRegionFor } from "./schema.ts";
import type { CorridorSpec, RegionSpec, TaxonomyDoc } from "./types.ts";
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
  node packages/core/cli.ts packs [--json]
  node packages/core/cli.ts init --pack <${STARTER_PACK_IDS.join("|")}> --dir <target> [--name <title>] [--locale <bcp47>] [--regions <slug1,slug2>] [--default-region <slug>] [--force]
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

  if (cmd === "packs") {
    const catalog = loadStarterPackCatalog(PACKS_DIR);
    if (rest.includes("--json")) {
      console.log(JSON.stringify(catalog, null, 2));
      return 0;
    }
    const lines = [
      "| Pack | Label | Categories | Regions | Match Mode | Summary |",
      "| --- | --- | ---: | ---: | --- | --- |",
      ...catalog.map(
        (entry) =>
          `| \`${entry.id}\` | ${entry.label} | ${entry.categories} | ${entry.regions} | \`${entry.match_mode}\` | ${entry.summary} |`,
      ),
    ];
    console.log(lines.join("\n"));
    return 0;
  }

  if (cmd === "init") {
    const pack = argValue(rest, "--pack") ?? "startups";
    if (!isStarterPackId(pack)) {
      console.error(`init: unknown pack ${pack} (available: ${STARTER_PACK_IDS.join(", ")})`);
      return 2;
    }
    const rawLocale = argValue(rest, "--locale");
    if (rawLocale !== undefined && !isValidLocaleTag(rawLocale)) {
      console.error(`init: invalid BCP 47 locale tag ${JSON.stringify(rawLocale)}`);
      return 2;
    }
    const locale = rawLocale !== undefined ? normalizeLocaleTag(rawLocale) : undefined;

    const rawRegions = argValue(rest, "--regions");
    let customRegionSlugs: string[] | undefined;
    if (rawRegions !== undefined) {
      const seen = new Set<string>();
      const parsed: string[] = [];
      for (const token of rawRegions.split(",")) {
        const slug = token.trim();
        if (!slug || !isValidRegionSlug(slug)) {
          console.error(`init: invalid region slug ${JSON.stringify(token)} in --regions`);
          return 2;
        }
        if (!seen.has(slug)) {
          seen.add(slug);
          parsed.push(slug);
        }
      }
      if (parsed.length === 0) {
        console.error(`init: --regions produced no valid region slugs from ${JSON.stringify(rawRegions)}`);
        return 2;
      }
      customRegionSlugs = parsed;
    }

    const rawDefaultRegion = argValue(rest, "--default-region");
    let defaultRegionSlug: string | undefined;
    if (rawDefaultRegion !== undefined) {
      const slug = rawDefaultRegion.trim();
      if (!slug || !isValidRegionSlug(slug)) {
        console.error(`init: invalid --default-region slug ${JSON.stringify(rawDefaultRegion)}`);
        return 2;
      }
      defaultRegionSlug = slug;
    }

    const targetDir = path.resolve(argValue(rest, "--dir") ?? process.cwd());
    const force = rest.includes("--force");
    const meta = STARTER_PACK_META[pack];
    const name = argValue(rest, "--name") ?? `${meta.label} Resource Directory`;
    const packPath = path.join(PACKS_DIR, `${pack}.json`);
    if (!fs.existsSync(packPath)) {
      console.error(`init: missing pack schema ${pack}`);
      return 2;
    }
    const configOut = path.join(targetDir, "resourzeus.config.yaml");
    const taxOut = path.join(targetDir, "taxonomy.json");
    if (!force && (fs.existsSync(configOut) || fs.existsSync(taxOut))) {
      console.error(`init: directory already initialized (${targetDir}); pass --force to overwrite`);
      return 2;
    }
    const packTax = JSON.parse(fs.readFileSync(packPath, "utf8")) as TaxonomyDoc;
    const customizeTax = Boolean(locale || customRegionSlugs || defaultRegionSlug);
    if (customRegionSlugs) {
      if (defaultRegionSlug && !customRegionSlugs.includes(defaultRegionSlug)) {
        console.error(`init: --default-region ${JSON.stringify(defaultRegionSlug)} must be included in --regions`);
        return 2;
      }
      const resolvedDefault = defaultRegionSlug ?? customRegionSlugs[customRegionSlugs.length - 1];
      const regions: Record<string, RegionSpec> = {};
      const corridors: Record<string, CorridorSpec> = {};
      for (const slug of customRegionSlugs) {
        const label = humanizeRegionSlug(slug);
        regions[slug] = {
          label,
          cities: [slug],
          corridor: slug,
          ...(slug === resolvedDefault ? { broad: true } : {}),
        };
        corridors[slug] = { label, geography: `${label} coverage area` };
      }
      packTax.regions = regions;
      packTax.corridors = corridors;
      packTax.default_region = resolvedDefault;
      packTax.broad_regions = [resolvedDefault];
    } else if (defaultRegionSlug) {
      if (!Object.hasOwn(packTax.regions, defaultRegionSlug)) {
        console.error(`init: --default-region ${JSON.stringify(defaultRegionSlug)} is not in pack ${pack} regions`);
        return 2;
      }
      packTax.default_region = defaultRegionSlug;
      packTax.broad_regions = [defaultRegionSlug];
    }
    if (locale) {
      packTax.locale = locale;
    }

    fs.mkdirSync(path.join(targetDir, "data", "resources", meta.sampleStage), { recursive: true });
    if (customizeTax) {
      fs.writeFileSync(taxOut, `${JSON.stringify(packTax, null, 2)}\n`, "utf8");
    } else {
      fs.copyFileSync(packPath, taxOut);
    }

    const configLines = [
      `name: ${JSON.stringify(name)}`,
      `topic: ${pack}`,
      ...(locale ? [`locale: ${JSON.stringify(locale)}`] : []),
      ...(defaultRegionSlug ? [`default_region: ${JSON.stringify(defaultRegionSlug)}`] : customRegionSlugs ? [`default_region: ${JSON.stringify(packTax.default_region)}`] : []),
      `attribution: "Resourzeus is an AI-powered Hero Agent built with Colorado Startups."`,
    ];
    fs.writeFileSync(configOut, `${configLines.join("\n")}\n`, "utf8");

    const resolvedDefaultRegion = defaultRegionFor(packTax, { default_region: defaultRegionSlug });
    const defaultCity = packTax.regions[resolvedDefaultRegion]?.cities?.[0] ?? resolvedDefaultRegion;
    const samplePath = path.join(targetDir, "data", "resources", meta.sampleStage, "starter-hub.yaml");
    if (!fs.existsSync(samplePath)) {
      const sampleRecord: Record<string, unknown> = {
        id: "starter-hub",
        name: `${name} Starter Listing`,
        url: "https://example.com/",
        stage: meta.sampleStage,
        substage: meta.sampleSubstage,
        city: defaultCity,
        ...(customRegionSlugs || defaultRegionSlug ? { region: resolvedDefaultRegion } : {}),
        type: meta.sampleType,
        description: "Initial verified placeholder listing created during starter pack initialization.",
        tags: ["starter", pack],
        source: "starter-pack",
        status: "active",
        last_checked: new Date().toISOString().slice(0, 10),
      };
      fs.writeFileSync(samplePath, serializeResourceYaml(sampleRecord), "utf8");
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
