import type { Distribution, LeverUnit, ModelNode, NodeKind, Sampling } from '../../engine/types';

/** Column/row grid used to lay worlds out on the Causal canvas. */
export function at(col: number, row: number): { x: number; y: number } {
  return { x: 60 + col * 250, y: 60 + row * 118 };
}

interface Extra {
  dist?: Distribution;
  sampling?: Sampling;
  initial?: number;
  tags?: string[];
  once?: boolean;
  note?: string;
}

export function n(slug: string, name: string, kind: NodeKind, formula: string, pos: { x: number; y: number }, extra: Extra = {}): ModelNode {
  return { id: slug, slug, name, kind, formula, position: pos, ...extra };
}

export function lever(
  slug: string,
  name: string,
  value: number,
  range: [number, number, number],
  unit: LeverUnit,
  pos: { x: number; y: number },
  pinned = true,
  extra: Extra = {},
): ModelNode {
  return {
    id: slug,
    slug,
    name,
    kind: 'Lever',
    formula: '',
    position: pos,
    lever: { value, min: range[0], max: range[1], step: range[2], unit, pinned },
    ...extra,
  };
}
