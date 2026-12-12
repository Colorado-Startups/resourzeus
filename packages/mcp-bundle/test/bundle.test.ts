import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { APPROVED_AI_CLIENTS, assertApprovedClient, buildAiClientZip, renderClientEntries } from "../zip.ts";

describe("packages/mcp-bundle", () => {
  it("builds a valid stored ZIP across all approved AI clients plus .agents SKILL.md", () => {
    const { entries, zipBytes } = buildAiClientZip({
      serverName: "resourzeus-demo",
      mcpUrl: "https://resourzeus-demo.coloradostartups.workers.dev/mcp",
      directoryName: "Resourzeus Demo Directory",
    });

    assert.equal(entries.length, APPROVED_AI_CLIENTS.length + 2);
    assert.equal(zipBytes[0], 0x50); // 'P'
    assert.equal(zipBytes[1], 0x4b); // 'K'
    assert.equal(zipBytes[2], 0x03);
    assert.equal(zipBytes[3], 0x04);
    assert.ok(entries.some((e) => e.path === ".agents/skills/resourzeus/SKILL.md"));
    assert.ok(entries.some((e) => e.path === "clients/copilot-m365/declarative-agent.json"));
    assert.ok(entries.some((e) => e.path === "clients/copilot-m365/mcp-plugin.json"));
    assert.ok(entries.some((e) => e.path === "clients/antigravity/mcp_config.json"));
  });

  it("rejects every disallowed AI client and provider", () => {
    const blocked = ["ChatGPT", "OpenAI", "GPT", "Bard", "AI Studio", "Grok", "xAI", "Meta AI", "Cursor"];
    for (const candidate of blocked) {
      assert.throws(() => assertApprovedClient(candidate), /disallowed|Unknown/);
      assert.throws(
        () =>
          renderClientEntries({
            serverName: "resourzeus",
            mcpUrl: "https://resourzeus-demo.coloradostartups.workers.dev/mcp",
            directoryName: "Demo",
            clients: [candidate],
          }),
        /disallowed|Unknown/,
      );
    }
  });
});
