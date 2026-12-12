// Line-delimited JSON-RPC stdio transport for Resourzeus local Builder MCP.
import readline from "node:readline";
import path from "node:path";
import { handleBuilderRpc } from "./core.ts";

function resolveRoot(argv: readonly string[]): string {
  const idx = argv.indexOf("--root");
  if (idx !== -1 && idx + 1 < argv.length) return path.resolve(argv[idx + 1]);
  return process.cwd();
}

const root = resolveRoot(process.argv.slice(2));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(trimmed) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } })}\n`);
      return;
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
    return;
  }
  const response = await handleBuilderRpc(parsed, root);
  if (response !== null) {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
});
