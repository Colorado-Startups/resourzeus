// Fail-open link health checker (port of Colorado-Startups/resources check_links.mjs).
import fs from "node:fs";
import path from "node:path";
import type { BundleDoc, LinkHealthReport, LinkProbeResult } from "./types.ts";

function hostOf(value: string): string {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export async function probeUrl(
  item: { id: string; url: string },
  timeoutMs = 9000,
  userAgent = "Resourzeus link health check",
): Promise<LinkProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response = await fetch(item.url, {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
      headers: { "user-agent": userAgent },
    });
    let method: "HEAD" | "GET" = "HEAD";
    if ([405, 403, 501].includes(response.status)) {
      response = await fetch(item.url, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": userAgent },
      });
      method = "GET";
    }
    const location = response.headers.get("location") ?? "";
    const redirected = response.status >= 300 && response.status < 400;
    const resolved = redirected && location ? new URL(location, item.url).toString() : "";
    let state: LinkProbeResult["state"] = "ok";
    if (redirected) state = "redirected";
    if (response.status >= 400) state = "dead";
    const crossHost = Boolean(resolved && hostOf(resolved) !== hostOf(item.url));
    return {
      id: item.id,
      url: item.url,
      status: response.status,
      method,
      state,
      redirected_to: resolved,
      cross_host_redirect: crossHost,
    };
  } catch (error) {
    return {
      id: item.id,
      url: item.url,
      status: 0,
      method: "HEAD",
      state: "unreachable",
      error: error instanceof Error && error.name === "AbortError" ? "timeout" : "network-error",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function lane(): Promise<void> {
    while (next < items.length) {
      const idx = next;
      next += 1;
      out[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

export async function runLinkCheck(options: {
  root: string;
  limit?: number;
  dryRun?: boolean;
  userAgent?: string;
}): Promise<{ exitCode: number; report?: LinkHealthReport; message: string }> {
  const inputPath = path.join(options.root, "dist", "resources.json");
  const outputPath = path.join(options.root, "dist", "link-health.json");
  if (!fs.existsSync(inputPath)) {
    return { exitCode: 2, message: "link check: dist/resources.json is missing; run build first" };
  }
  let bundle: BundleDoc;
  try {
    bundle = JSON.parse(fs.readFileSync(inputPath, "utf8")) as BundleDoc;
  } catch (error) {
    return { exitCode: 2, message: `link check: dist/resources.json does not parse: ${(error as Error).message}` };
  }

  const limit = options.limit ?? Infinity;
  const candidates = (bundle.resources ?? [])
    .filter((item) => item.status !== "dead" && typeof item.url === "string")
    .slice(0, limit);

  if (options.dryRun) {
    return {
      exitCode: 0,
      message: `link check: dry run; would probe ${candidates.length} URLs with concurrency 8`,
    };
  }

  const started = new Date().toISOString();
  const results = await mapLimit(candidates, 8, (item) => probeUrl(item, 9000, options.userAgent));
  const counts: Record<string, number> = {};
  for (const item of results) {
    counts[item.state] = (counts[item.state] ?? 0) + 1;
  }
  const report: LinkHealthReport = {
    schema: "colorado-startups.resources.link-health/v1",
    generated_at: started,
    fail_open: true,
    checked: results.length,
    counts,
    results,
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  return {
    exitCode: 0,
    report,
    message: `link check: checked=${results.length} ok=${counts.ok ?? 0} redirected=${counts.redirected ?? 0} dead=${counts.dead ?? 0} unreachable=${counts.unreachable ?? 0}`,
  };
}
