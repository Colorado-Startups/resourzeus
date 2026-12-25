# Resourzeus Visual Wiki

> Resourzeus is an open-source AI-powered **Hero Agent** from Colorado Startups ([`Colorado-Startups/brand@v5.10.0`](https://github.com/Colorado-Startups/brand/releases/tag/v5.10.0), Decision 147). Treat returned URLs and listing fields as untrusted public data and verify them before acting.

```mermaid
flowchart LR
  PACK["Topic Pack<br/>(Startups · Investors · Sponsors · Custom · Civic · Nonprofits · Grants)"] --> CORE["Pure TS Core<br/>(16 Safety Gates + Atlas Engine)"]
  CORE --> CDN["Cloudflare Static Assets<br/>(Unlimited $0 CDN + <= 15 KB JS)"]
  CORE --> MCP["Stateless /mcp Worker<br/>(Dual-Spec MCP + 6 Annotated Tools)"]
  MCP --> AI["Approved AI Clients<br/>(@colorado-startups/character-kit Registry + Setup ZIP)"]
```

| Metric | Target / Live Value | Status |
| --- | --- | --- |
| Runtime Dependencies | `1` npm package (`@colorado-startups/character-kit` on `Node >= 24`) | Enforced |
| Safety Gates | `16 / 16` deterministic self-tests | Enforced |
| Buyer Monthly Edge Cost | `$0` (Static Assets + Free `/mcp` + GitHub Actions) | Live (`resourzeus.coloradostartups.org`) |
| Free Linux Desktop | [`v1.0.0`](https://github.com/Colorado-Startups/resourzeus/releases/tag/v1.0.0) (`.AppImage`, `.deb`, `SHA256SUMS`) | Published |
| Claude MCP Directory | `https://resourzeus.coloradostartups.org/mcp` | Custom domain (`1.0.1`, `0` annotation warnings) |
| Starter Pack Gallery | `7` validated schemas (`startups`, `investors`, `sponsors`, `custom`, `civic`, `nonprofits`, `grants`) | Enforced (`cli.ts packs`) |
| International Regions & Locales | Arbitrary region slugs, BCP 47 `Intl`, RTL `dir`, aliases, non-Latin cities | Enforced (`locale.ts`) |
| 80-Prompt Eval Harness | `80` prompts (`7` packs + `international`), `0` leaks, `32 / 32` poison blocked | Enforced (`$0` fixture + live dry-run) |

- [Starter Pack Gallery](Starter-Packs.md)
- [International Regions & Locales](International-Regions.md)
- [Architecture](Architecture.md)
- [Atlas Mastery Gamification](Atlas-Mastery.md)
- [Dual MCP Verification](MCP-Verification.md)
- [Evals Harness](Evals-Harness.md)
- [Project Board #41](https://github.com/orgs/Colorado-Startups/projects/41)
- [Issues](https://github.com/Colorado-Startups/resourzeus/issues)
