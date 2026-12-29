import type { BlackSwanId } from '../engine/blackSwans';
import type { Branch, Model, SimConfig } from '../engine/types';
import type { WorldKey } from './worlds';

export const SCHEMA_VERSION = 1;

export interface Actual {
  id: string;
  /** YYYY-MM; the balance is the end-of-month cash position. */
  month: string;
  balance: number;
  inflow?: number;
  outflow?: number;
  note?: string;
}

export interface WorkspaceDoc {
  schema: number;
  id: string;
  name: string;
  world: WorldKey;
  baseline: Model;
  branches: Branch[];
  actuals: Actual[];
  sim: SimConfig;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceMeta {
  id: string;
  name: string;
  world: WorldKey;
  updatedAt: number;
}

export type ViewKey = 'horizon' | 'causal' | 'multiverse' | 'pulse' | 'stress';

export const VIEWS: { key: ViewKey; label: string; hint: string }[] = [
  { key: 'horizon', label: 'Horizon', hint: 'Probability terrain and lever deck' },
  { key: 'causal', label: 'Causal', hint: 'Model graph and formulas' },
  { key: 'multiverse', label: 'Multiverse', hint: 'Branches and decision diffs' },
  { key: 'pulse', label: 'Pulse', hint: 'Actuals versus forecast' },
  { key: 'stress', label: 'Stress Lab', hint: 'Sensitivity and black swans' },
];

export type CameraPreset = 'isometric' | 'side' | 'top' | 'split';
export type Theme = 'obsidian' | 'alabaster';

export interface Toast {
  id: string;
  text: string;
  tone: 'neutral' | 'good' | 'bad';
  action?: { label: string; run: () => void };
}

export type { BlackSwanId };
