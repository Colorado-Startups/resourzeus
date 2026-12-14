// Loopback-only (127.0.0.1) Builder MCP HTTP server authenticated via a per-session bearer token.
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { handleBuilderRpc } from "./core.ts";
import { LATEST_PROTOCOL_VERSION } from "@colorado-startups/character-kit/worker";

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface LoopbackServerHandle {
  url: string;
  port: number;
  token: string;
  close: () => Promise<void>;
}

export async function startLoopbackBuilderServer(options: {
  root: string;
  port?: number;
  token?: string;
}): Promise<LoopbackServerHandle> {
  const token = options.token ?? crypto.randomBytes(32).toString("hex");
  const server = http.createServer(async (req, res) => {
    const hostHeader = (req.headers.host ?? "").toLowerCase();
    if (!hostHeader.startsWith("127.0.0.1:") && !hostHeader.startsWith("localhost:") && hostHeader !== "127.0.0.1" && hostHeader !== "localhost") {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Loopback host required" }));
      return;
    }
    const authHeader = req.headers.authorization ?? "";
    const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!provided || !constantTimeTokenMatch(provided, token)) {
      res.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" });
      res.end(JSON.stringify({ error: "Valid per-session bearer token required" }));
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(JSON.stringify({ error: "POST required" }));
      return;
    }

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > 512 * 1024) {
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Payload too large" }));
        return;
      }
      chunks.push(buf);
    }

    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }));
        return;
      }
      parsed = raw as Record<string, unknown>;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }

    const reply = await handleBuilderRpc(parsed, options.root);
    res.writeHead(reply === null ? 202 : 200, {
      "content-type": "application/json",
      "mcp-protocol-version": LATEST_PROTOCOL_VERSION,
      "cache-control": "no-store",
    });
    res.end(reply === null ? "" : JSON.stringify(reply));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    port: address.port,
    token,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
