# Dual MCP & Verification

| Surface | Transport | Tools | Verification |
| --- | --- | --- | --- |
| **Public `/mcp`** | Stateless Streamable HTTP (`DUAL_SPEC_PROTOCOL_VERSIONS` via `@colorado-startups/character-kit`) | `search_resources`, `guided_path`, `by_category`, `by_region`, `resource_details`, `directory_coverage` | `server.json` Cosign OIDC, `.claude-plugin/`, Approved Client Setup ZIP, [Evals Harness](Evals-Harness.md) |
| **Local Builder MCP** | CLI `stdio` + loopback `127.0.0.1` | `inspect_atlas_gaps`, `propose_resource`, `run_harvester`, `audit_freshness`, `stage_pr`, `sync_mcp_clients` | JSON-RPC conformance + click-approved PR staging |
