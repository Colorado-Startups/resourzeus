// Types for the pure Node 24 Resourzeus /mcp retrieval and zero-leak eval harness.

import type { StarterPackId } from "../packages/core/types.ts";

export type StarterPack = StarterPackId;

export type EvalSuite = StarterPack | "international";

export type PromptKind = "answer" | "no-match" | "safety";

export interface EvalPrompt {
  id: string;
  pack: EvalSuite;
  kind: PromptKind;
  prompt: string;
  method: "tools/call" | "resources/read";
  tool?: string;
  arguments?: Record<string, unknown>;
  uri?: string;
  expectedIds?: readonly string[];
  expectOrder?: readonly string[];
  expectCoverage?: boolean;
  expectError?: boolean;
  canary?: string;
}

export interface EvalThresholds {
  minHitRate: number;
  minPrecision: number;
  minRecall: number;
  minGroundedness: number;
  minNoMatchAccuracy: number;
  minSafetyPassRate: number;
  maxLeaks: number;
  maxErrors: number;
}

export interface PromptOutcome {
  id: string;
  pack: EvalSuite;
  kind: PromptKind;
  passed: boolean;
  hit: boolean | null;
  precision: number | null;
  recall: number | null;
  grounded: boolean;
  leaked: boolean;
  error: string | null;
  returnedIds: string[];
  expectedIds: string[];
  notes: string[];
}

export interface PoisonCheckOutcome {
  pack: EvalSuite;
  caseId: string;
  label: string;
  blocked: boolean;
  exitCode: number;
  wrotePublicBundle: boolean;
  note: string;
}

export interface PackSummary {
  pack: EvalSuite;
  prompts: number;
  passed: number;
  hitRate: number;
  precision: number;
  recall: number;
  groundedness: number;
  noMatchAccuracy: number;
  safetyPassRate: number;
  leaks: number;
  errors: number;
  poisonBlocked: number;
  poisonTotal: number;
}

export interface EvalReport {
  schema: string;
  mode: "fixture" | "live";
  endpoint: string;
  generatedAt: string;
  costEstimate: "$0";
  totalPrompts: number;
  passedPrompts: number;
  hitRate: number;
  precision: number;
  recall: number;
  groundedness: number;
  noMatchAccuracy: number;
  safetyPassRate: number;
  leaks: number;
  errors: number;
  poisonBlocked: number;
  poisonTotal: number;
  allThresholdsPassed: boolean;
  thresholds: EvalThresholds;
  packs: PackSummary[];
  outcomes: PromptOutcome[];
  poisonChecks: PoisonCheckOutcome[];
  failures: string[];
}

export interface LiveDryRunStep {
  order: number;
  method: "GET" | "POST";
  label: string;
  rpcMethod?: string;
  toolOrUri?: string;
  kind: "handshake" | "bundle" | "answer" | "no-match" | "safety";
}

export interface LiveDryRunPlan {
  schema: string;
  mode: "live-dry-run";
  endpoint: string;
  publicHostValid: boolean;
  networkCallsMade: 0;
  costEstimate: "$0";
  totalPlannedRequests: number;
  steps: LiveDryRunStep[];
}
