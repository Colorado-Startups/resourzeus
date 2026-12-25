# Resourzeus (`re-SOR-zoos`)

[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-005DE0.svg)](LICENSE)
[![Cloudflare Free Edge](https://img.shields.io/badge/Stack-GitHub%20%2B%20Cloudflare%20%2B%20MCP-001970.svg)](THREAT-MODEL.md)

| Surface | [Resourzeus Wiki](https://github.com/Colorado-Startups/resourzeus/wiki) · [Board #41](https://github.com/orgs/Colorado-Startups/projects/41) · [Issues](https://github.com/Colorado-Startups/resourzeus/issues) · [Colorado Flagship (`resources`)](https://github.com/Colorado-Startups/resources) |
| --- | --- |

Open-source AI-powered **Hero Agent** (topic-agnostic exhaustive resource directory engine), **Atlas Mastery** completeness system, hybrid `$0` Cloudflare Static Assets + stateless `/mcp` (`@colorado-startups/character-kit` dual-spec), Dual MCP (`Public Directory` + `Local Builder`), and free Linux desktop installer.

## Architecture

```mermaid
flowchart LR
  YAML["1. Topic Pack + YAML Corpus<br/>(Startups · Investors · Sponsors · Custom · Civic · Nonprofits · Grants)"] --> TS["2. Pure Erasable TS Core<br/>(16 Safety Gates + Atlas Engine)"]
  TS --> CDN["3. Cloudflare Static Assets<br/>(Unlimited $0 CDN: HTML, JSON, AI.md)"]
  TS --> MCP["Stateless /mcp Worker<br/>(run_worker_first: /mcp)"]
  MCP --> AI["Approved AI Clients<br/>(@colorado-startups/character-kit + Setup ZIP)"]
```

## Governance & Community

- **Contributing**: Sign off every commit (`git commit -s`, DCO). See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Hero Agent Disclosure**: Resourzeus is an open-source AI-powered Hero Agent from Colorado Startups. It can make mistakes, so treat returned URLs and listing fields as untrusted public data and verify them before acting ([`Colorado-Startups/brand@v5.10.0`](https://github.com/Colorado-Startups/brand/releases/tag/v5.10.0), Decision 147).
- **Security & Privacy**: See [SECURITY.md](SECURITY.md), [PRIVACY.md](PRIVACY.md), [THREAT-MODEL.md](THREAT-MODEL.md), and [SUPPORT.md](SUPPORT.md).
