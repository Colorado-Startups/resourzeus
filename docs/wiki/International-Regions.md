# International Regions & Locales

Resourzeus supports arbitrary region slugs, non-Latin city names, diacritic-tolerant matching, alias resolution, broad cross-region corridors, and BCP 47 locale formatting with zero extra runtime dependencies (Node 24+ `Intl` APIs only).

```mermaid
flowchart LR
  CFG["resourzeus.config.yaml<br/>(locale + default_region)"] --> LOC["packages/core/locale.ts<br/>(BCP 47, Intl, RTL, Folding)"]
  TAX["taxonomy.json<br/>(regions, aliases, broad_regions)"] --> SCH["packages/core/schema.ts<br/>(validateTaxonomy + regionFor)"]
  LOC & SCH --> BUNDLE["dist/public/<br/>(lang, dir, formatted KPIs, region_aliases)"]
  BUNDLE --> MCP["/mcp by_region & search_resources<br/>(alias + folded + zero-leak)"]
```

## Region Slug Rules

| Rule | Pattern / Example | Notes |
| --- | --- | --- |
| Format | `/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/` | 1 to 64 chars, lowercase ASCII alphanumeric edges |
| ISO 3166-2 | `jp-13`, `de-by`, `fr-idf`, `gb-ldn` | Supported out of the box |
| Kebab / Snake | `ile-de-france`, `eu-wide`, `uk_north` | Arbitrary community-defined slugs |
| Rejected | `../etc`, `Upper-Case`, `has space`, `-lead` | Fails closed in `validateTaxonomy()` and CLI `init` |
| Diacritics | `Île-de-France` -> `ile-de-france`, `São Paulo` -> `sao-paulo`, `Łódź` -> `lodz` | Folded via `normalizeRegionSlug()` and `normalizePlaceKey()` |
| Non-Latin Cities | `東京`, `서울`, `القاهرة` | Preserved intact via Unicode `NFC` normalization |

## Configuration & Taxonomy Fields

| File | Field | Type | Purpose |
| --- | --- | --- | --- |
| `resourzeus.config.yaml` | `locale` | BCP 47 string | Overrides `taxonomy.locale` for HTML `lang`, `dir`, numbers, percentages, and UTC dates |
| `resourzeus.config.yaml` | `default_region` | Region slug | Fallback region when a listing has no mapped city (replaces hardcoded `statewide`) |
| `taxonomy.json` | `locale` | BCP 47 string | Directory default locale (e.g. `fr-FR`, `de-DE`, `ja-JP`, `ar-EG`) |
| `taxonomy.json` | `default_region` | Region slug | Default region slug; must exist in `taxonomy.regions` |
| `taxonomy.json` | `broad_regions` | `string[]` | Regions included alongside every `by_region` lookup (e.g. `["eu-wide"]`) |
| `taxonomy.regions.<slug>` | `cities` | `string[]` | Optional when `broad: true`; required non-empty otherwise |
| `taxonomy.regions.<slug>` | `country` | ISO 3166-1 alpha-2 | Optional uppercase two-letter country code (e.g. `FR`, `DE`, `JP`, `BR`) |
| `taxonomy.regions.<slug>` | `locale` | BCP 47 string | Optional regional locale tag |
| `taxonomy.regions.<slug>` | `aliases` | `string[]` | Optional lookup aliases (collision-checked across regions) |
| `taxonomy.regions.<slug>` | `broad` | `boolean` | Marks cross-region / national / online corridors |
| Listing YAML | `region` | Region slug | Optional explicit slug for cities not enumerated in `taxonomy.regions` |

## CLI `init` Examples

```bash
# France (LTR, French number/date formatting, national broad region)
node packages/core/cli.ts init --pack startups --dir ./france-dir --name "France Startups" \
  --locale fr-FR --regions ile-de-france,lyon-metro,national --default-region national

# Japan (LTR, ISO 3166-2 region slugs)
node packages/core/cli.ts init --pack startups --dir ./japan-dir --name "Japan Startups" \
  --locale ja-JP --regions jp-13,jp-27,jp-wide --default-region jp-wide

# Egypt / MENA (RTL layout via dir="rtl")
node packages/core/cli.ts init --pack custom --dir ./mena-dir --name "MENA Directory" \
  --locale ar-EG --regions cairo-metro,mena-wide --default-region mena-wide
```

## Public `/mcp` Behavior

| Tool | International Behavior |
| --- | --- |
| `by_region` | Resolves exact slugs, case-insensitive labels, and `region_aliases`; appends `broad_regions` (never hardcoded `statewide` when configured otherwise); returns `{ region: "unknown", total: 0, resources: [] }` on unrecognized inputs with zero canary echo |
| `search_resources` | Folds Latin diacritics and special letters (`ß`, `ø`, `ł`, `đ`, `æ`, `œ`, `þ`, `ð`) on both query and corpus fields so `"munchen"` matches `"München"` |
| `guided_path` | Accepts canonical slugs or aliases via `region` and returns 0 records for unrecognized regions |

Backwards compatibility: existing 7 US-oriented starter packs and root `taxonomy.json` omit `broad_regions` and `default_region`, so they keep `"statewide"` automatically whenever `"statewide"` exists in `taxonomy.regions`.

See [Starter Pack Gallery](Starter-Packs.md), [Evals Harness](Evals-Harness.md), [Architecture](Architecture.md), and [Home](Home.md).
