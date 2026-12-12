# Resourzeus Visual Wiki

```mermaid
flowchart LR
  PACK["Topic Pack<br/>(Startups · Investors · Sponsors · Custom)"] --> CORE["Pure TS Core<br/>(16 Safety Gates + Atlas Engine)"]
  CORE --> CDN["Cloudflare Static Assets<br/>(Unlimited $0 CDN + <= 15 KB JS)"]
  CORE --> MCP["Stateless /mcp Worker<br/>(MCP 2026-07-28 + 6 Annotated Tools)"]
  MCP --> AI["8 Approved AI Desktops<br/>(Claude · Gemini · Antigravity · Copilot · OpenCode · Devin · Zed · Goose)"]
```

| Metric | Target / Live Value | Status |
| --- | --- | --- |
| Runtime Dependencies | `0` npm packages (`Node >= 24`) | Enforced |
| Safety Gates | `16 / 16` deterministic self-tests | Enforced |
| Buyer Monthly Edge Cost | `$0` (Static Assets + Free `/mcp` + GitHub Actions) | Live (`resourzeus-demo.coloradostartups.workers.dev`) |
| Free Linux Desktop | [`v1.0.0`](https://github.com/Colorado-Startups/resourzeus/releases/tag/v1.0.0) (`.AppImage`, `.deb`, `SHA256SUMS`) | Published |
| Claude MCP Directory | `https://resourzeus-demo.coloradostartups.workers.dev/mcp` | Submitted (`In review`, `0` annotation warnings) |

- [Architecture](Architecture.md)
- [Atlas Mastery Gamification](Atlas-Mastery.md)
- [Dual MCP Verification](MCP-Verification.md)
- [Project Board #41](https://github.com/orgs/Colorado-Startups/projects/41)
- [Issues](https://github.com/Colorado-Startups/resourzeus/issues)
