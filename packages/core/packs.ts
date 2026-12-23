// Canonical starter pack registry and gallery catalog loader.

import fs from "node:fs";
import path from "node:path";
import { validateTaxonomy } from "./schema.ts";
import { STARTER_PACK_IDS, type StarterPackId, type StarterPackMeta, type TaxonomyDoc } from "./types.ts";

export { STARTER_PACK_IDS };

export const STARTER_PACK_META: Record<StarterPackId, StarterPackMeta> = {
  startups: {
    id: "startups",
    label: "Startups Ecosystem",
    summary: "Funding, accelerators, communities, coworking spaces, and service providers.",
    sampleStage: "support",
    sampleSubstage: "organizations",
    sampleType: "community",
  },
  investors: {
    id: "investors",
    label: "Investors & Capital",
    summary: "Angel syndicates, seed funds, growth equity, and non-dilutive innovation grants.",
    sampleStage: "support",
    sampleSubstage: "grants",
    sampleType: "government",
  },
  sponsors: {
    id: "sponsors",
    label: "Sponsors & Hosts",
    summary: "Event venues, catering, cloud credits, and legal or financial partners.",
    sampleStage: "support",
    sampleSubstage: "advisory",
    sampleType: "service-provider",
  },
  custom: {
    id: "custom",
    label: "Custom Community",
    summary: "Minimal general-purpose starter for guides, tools, and peer communities.",
    sampleStage: "support",
    sampleSubstage: "guides",
    sampleType: "education",
  },
  civic: {
    id: "civic",
    label: "Civic & Public Services",
    summary: "Municipal services, open data portals, public hearings, and voter or legal access.",
    sampleStage: "support",
    sampleSubstage: "services",
    sampleType: "government",
  },
  nonprofits: {
    id: "nonprofits",
    label: "Nonprofits & Mutual Aid",
    summary: "Fiscal sponsorship, capacity training, volunteer coalitions, and philanthropy.",
    sampleStage: "support",
    sampleSubstage: "coalitions",
    sampleType: "nonprofit",
  },
  grants: {
    id: "grants",
    label: "Grants & Non-Dilutive Funding",
    summary: "Federal SBIR/STTR awards, state and municipal grants, foundations, and grant readiness.",
    sampleStage: "support",
    sampleSubstage: "readiness",
    sampleType: "service-provider",
  },
};

export interface StarterPackCatalogEntry {
  id: StarterPackId;
  label: string;
  summary: string;
  categories: number;
  regions: number;
  match_mode: "priority" | "substage-first";
}

export function isStarterPackId(value: string): value is StarterPackId {
  return (STARTER_PACK_IDS as readonly string[]).includes(value);
}

export function loadStarterPackCatalog(packsDir: string): StarterPackCatalogEntry[] {
  return STARTER_PACK_IDS.map((id) => {
    const filePath = path.join(packsDir, `${id}.json`);
    const tax = JSON.parse(fs.readFileSync(filePath, "utf8")) as TaxonomyDoc;
    const errors = validateTaxonomy(tax);
    if (errors.length > 0) {
      throw new Error(`Invalid starter pack ${id}: ${errors.join("; ")}`);
    }
    const meta = STARTER_PACK_META[id];
    return {
      id,
      label: meta.label,
      summary: meta.summary,
      categories: Object.keys(tax.categories).length,
      regions: Object.keys(tax.regions).length,
      match_mode: tax.match_mode ?? "priority",
    };
  });
}
