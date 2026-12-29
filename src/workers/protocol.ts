import type { WaterfallStep } from '../engine/branches';
import type { TornadoResult } from '../engine/sensitivity';
import type { Branch, Diagnostic, Model, Overlay, PairedDiff, SimConfig, SimSummary } from '../engine/types';

export type Quality = 'preview' | 'full';

export type SimRequest =
  | { kind: 'main'; id: number; a: Model; b: Model | null; overlays: Overlay[]; config: SimConfig; quality: Quality }
  | { kind: 'decision'; id: number; model: Model; overlays: Overlay[]; extra: Overlay[]; config: SimConfig }
  | { kind: 'tornado'; id: number; model: Model; overlays: Overlay[]; config: SimConfig; month: number }
  | { kind: 'waterfall'; id: number; baseline: Model; branch: Branch; overlays: Overlay[]; config: SimConfig }
  | { kind: 'probe'; id: number; model: Model; overlays: Overlay[]; config: SimConfig };

export interface MainResult {
  kind: 'main';
  id: number;
  a: SimSummary;
  b: SimSummary | null;
  diff: PairedDiff | null;
  diagnostics: Diagnostic[];
  quality: Quality;
  /** Paths actually simulated (preview runs use a CRN subset). */
  paths: number;
  ms: number;
}

export interface DecisionResult {
  kind: 'decision';
  id: number;
  base: SimSummary;
  withDecision: SimSummary;
  diff: PairedDiff;
  ms: number;
}

export interface TornadoMsg {
  kind: 'tornado';
  id: number;
  result: TornadoResult;
  ms: number;
}

export interface WaterfallMsg {
  kind: 'waterfall';
  id: number;
  steps: WaterfallStep[];
  base: number;
  final: number;
  ms: number;
}

/** Per-node P10/P50/P90 trajectories (t = 0..horizon) for the Causal studio. */
export interface ProbeMsg {
  kind: 'probe';
  id: number;
  nodes: Record<string, { p10: Float32Array; p50: Float32Array; p90: Float32Array }>;
  ms: number;
}

export interface ErrorMsg {
  kind: 'error';
  id: number;
  request: SimRequest['kind'];
  message: string;
  diagnostics: Diagnostic[];
}

export type SimResponse = MainResult | DecisionResult | TornadoMsg | WaterfallMsg | ProbeMsg | ErrorMsg;
