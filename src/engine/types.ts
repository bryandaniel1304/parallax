/**
 * PARALLAX core schema.
 *
 * A Model is a causal DAG of nodes evaluated once per monthly step for every
 * Monte-Carlo trajectory. Nodes reference each other by slug inside formulas;
 * `prev(slug)` reads the previous step (a lagged edge, which never forms a cycle).
 */

export type NodeKind =
  | 'Revenue'
  | 'Cost'
  | 'Asset'
  | 'Liability'
  | 'Lever'
  | 'TaxRule'
  | 'ShockEvent'
  | 'Formula';

export const NODE_KINDS: readonly NodeKind[] = [
  'Revenue',
  'Cost',
  'Asset',
  'Liability',
  'Lever',
  'TaxRule',
  'ShockEvent',
  'Formula',
];

export type Distribution =
  | { type: 'Fixed'; value: number }
  | { type: 'Normal'; mean: number; stdDev: number }
  | { type: 'LogNormal'; mu: number; sigma: number }
  | { type: 'Triangular'; min: number; mode: number; max: number }
  | { type: 'Uniform'; min: number; max: number }
  | { type: 'Shock'; annualProb: number; impactMin: number; impactMax: number };

export type DistributionType = Distribution['type'];

/**
 * `path`: one draw per trajectory (structural uncertainty, e.g. "true" growth rate).
 * `step`: a fresh draw every month (noise, market returns, recurring shocks).
 */
export type Sampling = 'path' | 'step';

export interface LeverSpec {
  value: number;
  min: number;
  max: number;
  step: number;
  /** Display unit, e.g. '$', '%', 'mo', 'x'. */
  unit: LeverUnit;
  /** Pinned to the Horizon fader deck. */
  pinned: boolean;
}

export type LeverUnit = '$' | '%' | 'mo' | 'x' | '#';

export interface ModelNode {
  id: string;
  slug: string;
  name: string;
  kind: NodeKind;
  /** Expression; may reference other slugs, `t`, `draw`, `prev(slug)`. Empty = value of `draw` (or lever value). */
  formula: string;
  /** Optional stochastic input exposed to the formula as `draw`. */
  dist?: Distribution;
  sampling?: Sampling;
  /** Shock nodes: if true, the event can fire at most once per trajectory. */
  once?: boolean;
  /** Value returned by `prev(slug)` at t = 1. */
  initial?: number;
  lever?: LeverSpec;
  /** Semantic hooks used by black swans and decisions: 'cash', 'market', 'revenue-flow', 'expense', 'rate'. */
  tags?: string[];
  position: { x: number; y: number };
  note?: string;
}

export interface CorrelationEntry {
  a: string; // slug
  b: string; // slug
  rho: number;
}

export interface TargetSpec {
  slug: string;
  value: number;
  label: string;
}

export interface ModelOutputs {
  /** Metric extruded by the Horizon terrain. */
  primary: string;
  /** Liquidity metric used for insolvency / runway. */
  cash: string;
  target: TargetSpec | null;
}

export interface Model {
  id: string;
  name: string;
  /** YYYY-MM of month index t = 1. */
  startMonth: string;
  horizon: number;
  nodes: ModelNode[];
  correlations: CorrelationEntry[];
  outputs: ModelOutputs;
}

/* ───────────────────────── Branches ───────────────────────── */

export type PatchField = 'formula' | 'dist' | 'lever' | 'initial' | 'sampling' | 'once';

export type Patch =
  | { op: 'set'; slug: string; field: 'formula'; value: string }
  | { op: 'set'; slug: string; field: 'dist'; value: Distribution | null }
  | { op: 'set'; slug: string; field: 'lever'; value: number }
  | { op: 'set'; slug: string; field: 'initial'; value: number }
  | { op: 'set'; slug: string; field: 'sampling'; value: Sampling }
  | { op: 'set'; slug: string; field: 'once'; value: boolean }
  | { op: 'add'; node: ModelNode }
  | { op: 'remove'; slug: string };

export interface Branch {
  id: string;
  name: string;
  /** Hex accent used in the Multiverse. */
  color: string;
  createdAt: number;
  patches: Patch[];
}

export const BASELINE_ID = 'baseline';

/* ───────────────────────── Overlays (black swans, decisions) ───────────────────────── */

export interface OverlayTarget {
  slugs?: string[];
  tags?: string[];
}

/** Post-evaluation transform applied to node values inside the simulation loop. */
export interface Overlay {
  id: string;
  label: string;
  target: OverlayTarget;
  op: 'mul' | 'add';
  value: number;
  /** Inclusive month window [from, to]. Use from === to for a one-off. */
  from: number;
  to: number;
}

/* ───────────────────────── Simulation config & results ───────────────────────── */

export interface SimConfig {
  seed: number;
  paths: number;
}

export const QUANTILE_LEVELS: readonly number[] = Array.from({ length: 19 }, (_, i) => 0.05 + i * 0.05);

export interface Bands {
  p5: Float64Array;
  p10: Float64Array;
  p25: Float64Array;
  p50: Float64Array;
  p75: Float64Array;
  p90: Float64Array;
  p95: Float64Array;
  mean: Float64Array;
}

export interface Attribution {
  slug: string;
  name: string;
  /** Spearman rank correlation with the horizon outcome. */
  rho: number;
  /** rho² normalised to sum 1 across drivers. */
  share: number;
}

export interface DistSummary {
  p10: number;
  p50: number;
  p90: number;
  /** Fraction of paths for which the event never occurred inside the horizon. */
  pNever: number;
  /** Histogram over months 1..horizon (+1 bucket for "never"). */
  hist: number[];
}

export interface SimSummary {
  horizon: number;
  paths: number;
  primarySlug: string;
  cashSlug: string;
  /** Row-major [t][level], t = 0..horizon, levels = QUANTILE_LEVELS. */
  surface: Float32Array;
  primary: Bands;
  cash: Bands;
  /** P(cash < 0 at any month ≤ t). */
  insolvency: Float64Array;
  runway: DistSummary;
  target: DistSummary | null;
  /** Primary metric at horizon, per path (path order preserved for CRN pairing). */
  finalPrimary: Float64Array;
  /** Median month-over-month change in cash. */
  netFlowMedian: Float64Array;
  attribution: Attribution[];
  elapsedMs: number;
}

export interface PairedDiff {
  /** Months at which win rates are reported (clipped to horizon). */
  checkpoints: number[];
  /** P(branch > baseline) at each checkpoint, paired path by path. */
  winRate: number[];
  dMedian: number[];
  dP10: number[];
  dRunwayP50: number;
  dSurvival: number;
}

export interface Diagnostic {
  slug: string;
  severity: 'error' | 'warning';
  message: string;
  /** Character range inside the formula, when applicable. */
  range?: [number, number];
}
