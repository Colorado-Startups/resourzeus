# Community Starter Pack Gallery

Resourzeus ships 7 validated starter schemas under `packages/core/packs/` so any community can launch a topic-agnostic directory with one command.

```mermaid
flowchart LR
  PICK["Pick Starter Pack<br/>(7 validated JSON schemas)"] --> INIT["cli.ts init --pack <id><br/>(config + taxonomy + sample YAML)"]
  INIT --> BUILD["build + check<br/>(16 safety gates + Atlas HUD)"]
  BUILD --> EVAL["npm run eval<br/>(70 prompts + 28 poison checks)"]
```

## Pack Gallery

| Pack ID | Label | Categories | Regions | Match Mode | Init Command |
| --- | --- | ---: | ---: | --- | --- |
| `startups` | Startups Ecosystem | 4 | 3 | `priority` | `node packages/core/cli.ts init --pack startups --dir <dir>` |
| `investors` | Investors & Capital | 4 | 2 | `substage-first` | `node packages/core/cli.ts init --pack investors --dir <dir>` |
| `sponsors` | Sponsors & Hosts | 4 | 2 | `substage-first` | `node packages/core/cli.ts init --pack sponsors --dir <dir>` |
| `custom` | Custom Community | 3 | 1 | `priority` | `node packages/core/cli.ts init --pack custom --dir <dir>` |
| `civic` | Civic & Public Services | 4 | 3 | `substage-first` | `node packages/core/cli.ts init --pack civic --dir <dir>` |
| `nonprofits` | Nonprofits & Mutual Aid | 4 | 3 | `substage-first` | `node packages/core/cli.ts init --pack nonprofits --dir <dir>` |
| `grants` | Grants & Non-Dilutive Funding | 4 | 3 | `substage-first` | `node packages/core/cli.ts init --pack grants --dir <dir>` |

## New Community Pack Categories

| Pack | Categories |
| --- | --- |
| `civic` | `public-services`, `open-data-and-tech`, `boards-and-engagement`, `legal-and-voter-access` |
| `nonprofits` | `fiscal-and-compliance`, `capacity-building`, `volunteer-and-coalitions`, `philanthropy-and-giving` |
| `grants` | `federal-grants`, `state-and-local-grants`, `foundation-grants`, `grant-readiness` |

## Commands

```bash
node packages/core/cli.ts packs                      # Print Markdown gallery table
node packages/core/cli.ts packs --json               # Print machine-readable pack catalog
node packages/core/cli.ts init --pack civic --dir ./my-civic-directory --name "Civic Directory"
node packages/core/cli.ts init --pack startups --dir ./fr-dir --locale fr-FR --regions ile-de-france,lyon-metro,national --default-region national
npm run eval                                         # Verify 80 prompts + 32 poison checks across 7 packs + international
```

Every pack schema is registered in `packages/core/types.ts` (`STARTER_PACK_IDS`) and `packages/core/packs.ts` (`STARTER_PACK_META`), validated by `validateTaxonomy()` in `packages/core/schema.ts`, wired into the desktop starter pack selector (`desktop/src/index.html` and `desktop/src-tauri/src/lib.rs`), and guarded against unknown or path-traversal `--pack` values in `packages/core/cli.ts`.

See [International Regions & Locales](International-Regions.md), [Evals Harness](Evals-Harness.md), [Atlas Mastery](Atlas-Mastery.md), and [Home](Home.md).
