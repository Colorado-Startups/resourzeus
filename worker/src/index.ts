// Cloudflare Worker serving /mcp over Streamable HTTP and deferring static pages to ASSETS CDN.
import { handlePublicMcpHttp, type AtlasAssetReport, type DirectoryAssetBundle } from "./mcp.ts";

export interface AssetsFetcher {
  fetch: (input: Request | string | URL) => Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcher;
}

const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("content-security-policy")) headers.set("content-security-policy", STRICT_CSP);
  if (!headers.has("x-content-type-options")) headers.set("x-content-type-options", "nosniff");
  if (!headers.has("referrer-policy")) headers.set("referrer-policy", "no-referrer");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function fetchJsonAsset<T>(env: WorkerEnv, origin: string, assetPath: string): Promise<T> {
  const response = await env.ASSETS.fetch(new URL(assetPath, origin));
  if (!response.ok) {
    throw new Error(`Missing static bundle asset ${assetPath}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/favicon.ico" && (request.method === "GET" || request.method === "HEAD")) {
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      return handlePublicMcpHttp(request, {
        getResources: () => fetchJsonAsset<DirectoryAssetBundle>(env, url.origin, "/resources.json"),
        getAtlas: async () => {
          try {
            return await fetchJsonAsset<AtlasAssetReport>(env, url.origin, "/atlas.json");
          } catch {
            return null;
          }
        },
        getAiMarkdown: async () => {
          const response = await env.ASSETS.fetch(new URL("/resources-ai.md", url.origin));
          return response.ok ? await response.text() : "";
        },
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetResponse);
  },

  async scheduled(_controller: unknown, env: WorkerEnv): Promise<void> {
    // 1-subrequest weekly heartbeat checking that static bundle assets remain readable.
    const check = await env.ASSETS.fetch("https://resourzeus.internal/resources.json");
    if (!check.ok) {
      throw new Error(`Scheduled heartbeat failed: HTTP ${check.status}`);
    }
    const data = (await check.json()) as DirectoryAssetBundle;
    if (!data || typeof data.active_count !== "number" || data.active_count < 1) {
      throw new Error("Scheduled heartbeat failed: bundle has 0 active resources");
    }
  },
};
