# Resourzeus Visual Wiki

```mermaid
flowchart LR
  PACK["Topic Pack<br/>(Startups · Investors · Sponsors · Custom)"] --> CORE["Pure TS Core<br/>(16 Safety Gates + Atlas Engine)"]
  CORE --> CDN["Cloudflare Static Assets<br/>(Unlimited $0 CDN + <= 15 KB JS)"]
  CORE --> MCP["Stateless /mcp Worker<br/>(MCP 2026-07-28 + 6 Annotated Tools)"]
  MCP --> AI["8 Approved AI Desktops<br/>(Claude · Gemini · Antigravity · Copilot · OpenCode · Devin · Zed · Goose)"]
```

| Metric | Target | Status |
| --- | --- | --- |
| Runtime Dependencies | `0` npm packages (`Node >= 24`) | Enforced |
| Safety Gates | `16 / 16` deterministic self-tests | Enforced |
| Buyer Monthly Edge Cost | `$0` (Static Assets + Free `/mcp` + GitHub Actions) | Designed |
| Desktop Platforms | Free Linux `.AppImage` / `.deb` + `$99` Store Kit (`resourzeus-pro`) | In build |

- [Architecture](Architecture)
- [Atlas Mastery Gamification](Atlas-Mastery)
- [Dual MCP Verification](MCP-Verification)
- [Project Board #41](https://github.com/orgs/Colorado-Startups/projects/41)
