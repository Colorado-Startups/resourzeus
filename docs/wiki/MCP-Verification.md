# Dual MCP & Verification

| Surface | Transport | Tools | Verification |
| --- | --- | --- | --- |
| **Public `/mcp`** | Stateless Streamable HTTP (`2026-07-28`..`2024-11-05`) | `search_resources`, `guided_path`, `by_category`, `by_region`, `resource_details`, `directory_coverage` | `server.json` Cosign OIDC, `.claude-plugin/`, 8-client Setup ZIP |
| **Local Builder MCP** | CLI `stdio` + loopback `127.0.0.1` | `inspect_atlas_gaps`, `propose_resource`, `run_harvester`, `audit_freshness`, `stage_pr`, `sync_mcp_clients` | JSON-RPC conformance + click-approved PR staging |
