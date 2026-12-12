# Threat Model (`Colorado-Startups/resourzeus`)

```mermaid
flowchart LR
  YAML["YAML Corpus + Packs"] --> TS["Pure TS Validator (16 Safety Gates)"]
  TS --> CDN["Cloudflare Static Assets (Unlimited $0)"]
  TS --> MCP["Stateless /mcp (Read-Only 2026-07-28)"]
  APP["OSS Desktop App (Tauri 2)"] -->|"Loopback 127.0.0.1 + Token"| BMCP["Local Builder MCP"]
  APP -->|"PKCE & Device Flow"| API["User GitHub & Cloudflare"]
```

| Asset | Threat | Mitigation |
| --- | --- | --- |
| Public YAML Corpus | Prompt injection or URL phishing in descriptions | 16 deterministic safety self-tests block instructions, URLs, bare domains, and emails |
| Edge Static & `/mcp` | Free Tier `100K`/day Worker exhaustion (`429`) | `run_worker_first` scoped strictly to `["/mcp"]`; static site & JSON served unlimited from CDN |
| Desktop Builder MCP | Unauthenticated local port access | Binds strictly to `127.0.0.1` with a random per-session bearer token |
| OS Keyring & IPC | Token extraction via WebView | Tokens never leave Rust to WebView IPC; approval UI runs in an isolated window |
