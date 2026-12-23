// Shared strict TypeScript types for Resourzeus (erasableSyntaxOnly compatible).

export type ResourceStatus = "active" | "review" | "dead";

export interface ResourceRecord {
  id: string;
  name: string;
  url: string;
  stage: string;
  substage: string;
  city: string;
  region?: string;
  type: string;
  description: string;
  tags: string[];
  source: string;
  status: ResourceStatus;
  last_checked: string;
  added?: string;
}

export interface EnrichedResource extends ResourceRecord {
  category: string;
  region: string;
  corridor: string;
  corridors: string[];
  quality_tier: QualityTier;
}

export type QualityTier = "draft" | "verified" | "fresh" | "gold_cited";

export type CoverageBand = "uncharted" | "scouted" | "charted" | "illuminated";

export interface CategoryMatchRule {
  ids?: string[];
  types?: string[];
  substages?: string[];
  tags?: string[];
  keywords?: string[];
}

export interface CategorySpec {
  label: string;
  summary: string;
  match: CategoryMatchRule;
}

export interface StageSpec {
  label: string;
  summary?: string;
  substages: Record<string, string>;
}

export interface RegionSpec {
  label: string;
  cities?: string[];
  corridor?: string;
  city_corridors?: Record<string, string[]>;
  locale?: string;
  country?: string;
  aliases?: string[];
  broad?: boolean;
}

export interface CorridorSpec {
  label: string;
  domain?: string;
  geography?: string;
}

export interface TaxonomyDoc {
  schema: string;
  topic?: string;
  locale?: string;
  default_region?: string;
  broad_regions?: string[];
  categories: Record<string, CategorySpec>;
  category_priority: string[];
  category_order: string[];
  stages: Record<string, StageSpec>;
  regions: Record<string, RegionSpec>;
  corridors?: Record<string, CorridorSpec>;
  allowed_types?: string[];
  default_category?: string;
  match_mode?: "priority" | "substage-first";
}

export interface CoverageCell {
  category: string;
  region: string;
  count: number;
  band: CoverageBand;
}

export interface ShieldStatus {
  id: string;
  name: string;
  plain_label: string;
  passed: boolean;
  summary: string;
}

export interface MicroBounty {
  id: string;
  kind: "verify_stale_links" | "fill_fog_cell" | "triage_duplicate_domain" | "add_missing_source";
  title: string;
  plain_action: string;
  target_id?: string;
  category?: string;
  region?: string;
  estimated_seconds: number;
}

export interface AtlasReport {
  schema: string;
  generated_at: string;
  locale?: string;
  total_resources: number;
  active_resources: number;
  endowed_launch_percent: number;
  coverage_cells: CoverageCell[];
  covered_cells: number;
  total_cells: number;
  illuminated_cells: number;
  quality_counts: Record<QualityTier, number>;
  shields: ShieldStatus[];
  micro_bounties: MicroBounty[];
}

export const STARTER_PACK_IDS = [
  "startups",
  "investors",
  "sponsors",
  "custom",
  "civic",
  "nonprofits",
  "grants",
] as const;

export type StarterPackId = (typeof STARTER_PACK_IDS)[number];

export interface StarterPackMeta {
  id: StarterPackId;
  label: string;
  summary: string;
  sampleStage: string;
  sampleSubstage: string;
  sampleType: string;
}

export interface ResourzeusConfig {
  schema?: string;
  name: string;
  topic: StarterPackId;
  tagline?: string;
  attribution?: string;
  repo_url?: string;
  public_url?: string;
  locale?: string;
  default_region?: string;
  data_dir?: string;
  taxonomy_path?: string;
  sources_path?: string;
  allowed_types?: string[];
  max_description_length?: number;
}

export interface BundleDoc {
  schema: string;
  generated_at: string;
  name: string;
  attribution: string;
  locale?: string;
  default_region?: string;
  broad_regions?: string[];
  region_aliases?: Record<string, string>;
  count: number;
  active_count: number;
  counts: {
    status: Record<string, number>;
    category: Record<string, number>;
    stage: Record<string, number>;
    region: Record<string, number>;
    corridor: Record<string, number>;
  };
  resources: EnrichedResource[];
}

export interface LinkProbeResult {
  id: string;
  url: string;
  status: number;
  method: "HEAD" | "GET";
  state: "ok" | "redirected" | "dead" | "unreachable";
  redirected_to?: string;
  cross_host_redirect?: boolean;
  error?: string;
}

export interface LinkHealthReport {
  schema: string;
  generated_at: string;
  fail_open: boolean;
  checked: number;
  counts: Record<string, number>;
  results: LinkProbeResult[];
}
