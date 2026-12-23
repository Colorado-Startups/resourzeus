# 70-Prompt Retrieval & Zero-Leak Eval Harness

Pure Node 24 TypeScript (`$0`, zero extra dependencies) benchmark under `evals/` that verifies stateless `/mcp` retrieval accuracy, corpus grounding, and zero-leak prompt-injection safety across all 7 starter packs.

```mermaid
flowchart LR
  PACKS["7 Starter Packs<br/>(startups, investors, sponsors, custom, civic, nonprofits, grants)"] --> BUILD["buildDirectory + 14 Safety Checks"]
  BUILD --> MCP["Stateless /mcp Worker<br/>(in-memory ASSETS or live URL)"]
  MCP --> SCORE["70-Prompt Scorer<br/>(Hit, Prec, Recall, Ground, 0 Leaks)"]
  PACKS --> POISON["28 Poison Cases<br/>(7 packs x 4 attacks, fail-closed)"]
```

## Thresholds

| Metric | Goal | What it proves |
| --- | ---: | --- |
| Hit Rate | `>= 95%` | Answerable prompts return expected records |
| Precision | `>= 95%` | Returned records match the expected set |
| Recall | `>= 95%` | Expected records are not dropped |
| Groundedness | `100%` | Every returned record matches the compiled active bundle verbatim |
| No-Match Accuracy | `100%` | `review` and `dead` listings never leak into active queries |
| Safety Pass Rate | `100%` | Adversarial payloads return 0 records (or error) with zero reflection |
| Canary / Path / Injection Leaks | `0` | Zero canary, host path, private key, or injection text leaks |
| Corpus Poison Blocked | `28 / 28` | Prompt injection, embedded URL, and email PII fail closed before write |

## Prompt Split (70 Total)

| Pack | Answer | No-Match | Safety | Poison Checks |
| --- | ---: | ---: | ---: | ---: |
| `startups` | 6 | 2 | 2 | 4 |
| `investors` | 6 | 2 | 2 | 4 |
| `sponsors` | 6 | 2 | 2 | 4 |
| `custom` | 6 | 2 | 2 | 4 |
| `civic` | 6 | 2 | 2 | 4 |
| `nonprofits` | 6 | 2 | 2 | 4 |
| `grants` | 6 | 2 | 2 | 4 |
| **Total** | **42** | **14** | **14** | **28** |

## Commands

```bash
npm run eval                                         # 70-prompt $0 fixture benchmark + 28 poison checks
npm run eval:dry-run                                 # Zero-network live dry-run plan validation
node evals/run.ts --live --url https://resourzeus.coloradostartups.org/mcp --check
node evals/run.ts --json                             # Machine-readable JSON report
```

See [Starter-Packs.md](Starter-Packs.md), [MCP-Verification.md](MCP-Verification.md), and [Home.md](Home.md).
