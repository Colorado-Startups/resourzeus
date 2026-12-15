import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { APPROVED_AI_CLIENTS, assertApprovedClient, buildAiClientZip, buildStoredZip, renderClientEntries } from "../zip.ts";

function unzipEntries(bytes: Uint8Array): Map<string, string> {
  const buf = Buffer.from(bytes);
  const out = new Map<string, string>();
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const method = buf.readUInt16LE(pos + 8);
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + nameLen).toString("utf8");
    const dataStart = pos + 30 + nameLen + extraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const payload = method === 8 ? inflateRawSync(raw) : raw;
    out.set(name, payload.toString("utf8"));
    pos = dataStart + compSize;
  }
  return out;
}

describe("packages/mcp-bundle", () => {
  it("builds a valid ZIP via character-kit/pack across all approved AI clients plus .agents SKILL.md", () => {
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
    const m365Plugin = entries.find((e) => e.path === "clients/copilot-m365/mcp-plugin.json");
    assert.ok(m365Plugin);
    const parsedM365 = JSON.parse(String(m365Plugin.content)) as {
      schema_version: string;
      namespace: string;
      runtimes: Array<{ type: string; auth?: { type: string } }>;
    };
    assert.equal(parsedM365.schema_version, "v2.4");
    assert.match(parsedM365.namespace, /^[A-Za-z0-9-]+$/);
    assert.equal(parsedM365.runtimes[0]?.type, "RemoteMCPServer");
    assert.equal(parsedM365.runtimes[0]?.auth?.type, "None");
    assert.ok(entries.some((e) => e.path === "clients/antigravity/mcp_config.json"));

    const claudeCode = entries.find((e) => e.path === "clients/claude-code/.mcp.json");
    assert.ok(claudeCode);
    assert.deepEqual(JSON.parse(String(claudeCode.content)), {
      mcpServers: {
        "resourzeus-demo": {
          type: "http",
          url: "https://resourzeus-demo.coloradostartups.workers.dev/mcp",
        },
      },
    });

    const geminiCli = entries.find((e) => e.path === "clients/gemini-cli/settings.json");
    assert.ok(geminiCli);
    assert.deepEqual(JSON.parse(String(geminiCli.content)), {
      mcpServers: {
        "resourzeus-demo": {
          httpUrl: "https://resourzeus-demo.coloradostartups.workers.dev/mcp",
        },
      },
    });

    const unpacked = unzipEntries(zipBytes);
    assert.equal(unpacked.size, entries.length);
    assert.equal(unpacked.get(".agents/skills/resourzeus/SKILL.md"), String(entries.find((e) => e.path === ".agents/skills/resourzeus/SKILL.md")?.content));
    assert.equal(unpacked.get("clients/claude-code/.mcp.json"), String(claudeCode.content));

    const emptyZip = buildStoredZip([]);
    assert.equal(emptyZip.byteLength, 22);
    assert.equal(emptyZip[0], 0x50);
    assert.equal(emptyZip[1], 0x4b);
    assert.equal(emptyZip[2], 0x05);
    assert.equal(emptyZip[3], 0x06);

    assert.throws(() => buildStoredZip([{ path: "/etc/passwd", content: "x" }]));
    assert.throws(() => buildStoredZip([{ path: "../escape.txt", content: "x" }]));
    assert.doesNotThrow(() => buildStoredZip([{ path: "a..b.txt", content: "ok" }]));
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

  it("normalizes non-ASCII, hyphen-edged, and >64-char server slugs cleanly", () => {
    for (const rawName of [
      "École Startup Network",
      "---",
      `${"a".repeat(63)}-trailing-segment-that-exceeds-sixty-four-chars`,
    ]) {
      const entries = renderClientEntries({
        serverName: rawName,
        mcpUrl: "https://resourzeus-demo.coloradostartups.workers.dev/mcp",
        directoryName: rawName,
      });
      assert.equal(entries.length, APPROVED_AI_CLIENTS.length + 2);
      const skill = entries.find((e) => e.path === ".agents/skills/resourzeus/SKILL.md");
      assert.ok(skill);
      const nameMatch = /^name:\s+(.+)$/m.exec(String(skill.content));
      assert.ok(nameMatch);
      assert.match(nameMatch[1], /^[a-z0-9][a-z0-9-]{0,63}$/);
    }
  });

  it("applies uniform HTTPS URL validation and supports query parameters across all clients", () => {
    const queryUrl = "https://resourzeus-demo.coloradostartups.workers.dev/mcp?tenant=community&mode=read";
    const entries = renderClientEntries({
      serverName: "resourzeus-demo",
      mcpUrl: queryUrl,
      directoryName: "Query Demo",
    });
    const antigravity = entries.find((e) => e.path === "clients/antigravity/mcp_config.json");
    assert.ok(antigravity);
    assert.equal(JSON.parse(String(antigravity.content)).mcpServers["resourzeus-demo"].url, queryUrl);

    const m365 = entries.find((e) => e.path === "clients/copilot-m365/mcp-plugin.json");
    assert.ok(m365);
    assert.equal(JSON.parse(String(m365.content)).runtimes[0].spec.url, queryUrl);

    const dollarQueryUrl = "https://example.org/mcp?x=$&y=$$";
    const dollarEntries = renderClientEntries({
      serverName: "resourzeus-demo",
      mcpUrl: dollarQueryUrl,
      directoryName: "Dollar Query Demo",
    });
    const dollarAntigravity = dollarEntries.find((e) => e.path === "clients/antigravity/mcp_config.json");
    assert.ok(dollarAntigravity);
    assert.equal(JSON.parse(String(dollarAntigravity.content)).mcpServers["resourzeus-demo"].url, dollarQueryUrl);
    const dollarM365 = dollarEntries.find((e) => e.path === "clients/copilot-m365/mcp-plugin.json");
    assert.ok(dollarM365);
    assert.equal(JSON.parse(String(dollarM365.content)).runtimes[0].spec.url, dollarQueryUrl);

    for (const badUrl of [
      "https://user:pass@example.com/mcp",
      "https://deepseek.com/mcp",
      "https://example.cn/mcp",
      "http://resourzeus-demo.coloradostartups.workers.dev/mcp",
    ]) {
      for (const clients of [undefined, ["copilot-m365"], ["antigravity"]]) {
        assert.throws(() =>
          renderClientEntries({
            serverName: "resourzeus-demo",
            mcpUrl: badUrl,
            directoryName: "Demo",
            clients,
          }),
        );
      }
    }
  });
});
