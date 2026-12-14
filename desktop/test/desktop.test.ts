import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { renderApprovedClientsManifest } from "../../packages/mcp-bundle/zip.ts";

const SRC_DIR = path.resolve("desktop/src");

describe("desktop/src OSS app UI", () => {
  it("stays under 15 KB startup JS, uses strict CSP, and exposes accessibility toggles", () => {
    const voyageBytes = fs.statSync(path.join(SRC_DIR, "voyage.js")).size;
    const approveBytes = fs.statSync(path.join(SRC_DIR, "approve.js")).size;
    assert.ok(voyageBytes <= 15 * 1024, `voyage.js too large: ${voyageBytes}`);
    assert.ok(approveBytes <= 8 * 1024, `approve.js too large: ${approveBytes}`);

    for (const jsFile of ["voyage.js", "approve.js"]) {
      execFileSync(process.execPath, ["--check", path.join(SRC_DIR, jsFile)], { stdio: "pipe" });
    }

    const indexHtml = fs.readFileSync(path.join(SRC_DIR, "index.html"), "utf8");
    const approveHtml = fs.readFileSync(path.join(SRC_DIR, "approve.html"), "utf8");
    assert.match(indexHtml, /default-src 'self'/);
    assert.match(approveHtml, /default-src 'self'/);
    assert.match(indexHtml, /Hide Game HUD/);
    assert.match(indexHtml, /Pause motion/);
    assert.match(indexHtml, /Resourzeus is an AI directory agent built with Colorado Startups\./);
  });

  it("loads approved client labels from generated manifest", async () => {
    const manifestPath = path.join(SRC_DIR, "approved-clients.json");
    const createdTemp = !fs.existsSync(manifestPath);
    if (createdTemp) {
      fs.writeFileSync(manifestPath, `${JSON.stringify(renderApprovedClientsManifest(), null, 2)}\n`, "utf8");
    }
    try {
      const voyageUrl = pathToFileURL(path.join(SRC_DIR, "voyage.js")).href;
      const { loadApprovedClientLabels } = (await import(voyageUrl)) as {
        loadApprovedClientLabels: () => Promise<string[]>;
      };
      const labels = await loadApprovedClientLabels();
      assert.ok(labels.length >= 8);
      assert.ok(labels.some((label) => /Claude/i.test(label)));
      assert.ok(labels.some((label) => /Antigravity/i.test(label)));
    } finally {
      if (createdTemp) {
        fs.rmSync(manifestPath, { force: true });
      }
    }
  });

  it("contains zero commercial pricing copy, dashes, or disallowed AI clients", () => {
    const bannedCaseInsensitive = [
      "\\$99",
      "App Store",
      "Microsoft Store",
      "ChatGPT",
      "OpenAI",
      "\\bGPT\\b",
      "\\bBard\\b",
      "AI Studio",
      "\\bGrok\\b",
      "\\bxAI\\b",
      "Meta AI",
      "\u2014",
      " \u2013 ",
    ];
    for (const file of fs.readdirSync(SRC_DIR)) {
      const content = fs.readFileSync(path.join(SRC_DIR, file), "utf8");
      for (const pattern of bannedCaseInsensitive) {
        assert.equal(
          new RegExp(pattern, "i").test(content),
          false,
          `desktop/src/${file} matched forbidden pattern: ${pattern}`,
        );
      }
      assert.equal(
        /\bCursor\b/.test(content),
        false,
        `desktop/src/${file} matched forbidden AI client: Cursor`,
      );
    }
  });
});
