import type { NodeKind } from '../../engine/types';

export const KIND_COLOR: Record<NodeKind, string> = {
  Revenue: 'var(--emerald)',
  Cost: 'var(--crimson)',
  Asset: 'var(--signal)',
  Liability: '#B18CFF',
  Lever: 'var(--amber)',
  TaxRule: 'var(--ink-2)',
  ShockEvent: 'var(--crimson)',
  Formula: 'var(--ink-3)',
};

export const KIND_LABEL: Record<NodeKind, string> = {
  Revenue: 'Revenue',
  Cost: 'Cost',
  Asset: 'Asset',
  Liability: 'Liability',
  Lever: 'Lever',
  TaxRule: 'Tax rule',
  ShockEvent: 'Shock event',
  Formula: 'Formula',
};
