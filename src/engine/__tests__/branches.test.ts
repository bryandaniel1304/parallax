import { describe, expect, it } from 'vitest';
import { applyPatch, materialize, pairedDiff, upsertPatch, waterfall } from '../branches';
import { run } from '../monteCarlo';
import { decisionOverlays, parseDecision } from '../decision';
import { blackSwanOverlays } from '../blackSwans';
import { tornado } from '../sensitivity';
import type { Branch, Model, ModelNode } from '../types';

let id = 0;
function node(slug: string, formula: string, extra: Partial<ModelNode> = {}): ModelNode {
  return { id: `n${id++}`, slug, name: slug, kind: 'Formula', formula, position: { x: 0, y: 0 }, ...extra };
}

const baseline: Model = {
  id: 'm',
  name: 'base',
  startMonth: '2027-01',
  horizon: 60,
  correlations: [],
  outputs: { primary: 'cash', cash: 'cash', target: null },
  nodes: [
    node('price', '', { kind: 'Lever', lever: { value: 50, min: 10, max: 200, step: 1, unit: '$', pinned: true } }),
    node('hires', '', { kind: 'Lever', lever: { value: 0, min: 0, max: 10, step: 1, unit: '#', pinned: true } }),
    node('customers', '', { dist: { type: 'Normal', mean: 300, stdDev: 60 }, sampling: 'step' }),
    node('revenue', 'customers * price', { kind: 'Revenue', tags: ['revenue-flow'] }),
    node('cost', '12000 + hires * 9000', { kind: 'Cost', tags: ['expense'] }),
    node('cash', 'prev(cash) + revenue - cost', { kind: 'Asset', initial: 20000, tags: ['cash'] }),
  ],
};

const cfg = { seed: 2024, paths: 1500 };
const rec = (m: Model) => run(m, cfg, { record: ['cash'] });

function branch(patches: Branch['patches']): Branch {
  return { id: 'b', name: 'b', color: '#fff', createdAt: 0, patches };
}

describe('branch materialisation', () => {
  it('applies patches without mutating the baseline', () => {
    const b = branch([{ op: 'set', slug: 'price', field: 'lever', value: 65 }]);
    const m = materialize(baseline, b);
    expect(m.nodes.find((n) => n.slug === 'price')?.lever?.value).toBe(65);
    expect(baseline.nodes.find((n) => n.slug === 'price')?.lever?.value).toBe(50);
  });

  it('supports add/remove patches', () => {
    const added = applyPatch(baseline, { op: 'add', node: node('tax', 'revenue * 0.2') });
    expect(added.nodes.map((n) => n.slug)).toContain('tax');
    const removed = applyPatch(added, { op: 'remove', slug: 'tax' });
    expect(removed.nodes.map((n) => n.slug)).not.toContain('tax');
  });

  it('upsertPatch replaces same-field patches and drops no-ops', () => {
    let b = branch([]);
    b = upsertPatch(b, { op: 'set', slug: 'price', field: 'lever', value: 60 }, baseline);
    b = upsertPatch(b, { op: 'set', slug: 'price', field: 'lever', value: 70 }, baseline);
    expect(b.patches).toEqual([{ op: 'set', slug: 'price', field: 'lever', value: 70 }]);
    b = upsertPatch(b, { op: 'set', slug: 'price', field: 'lever', value: 50 }, baseline);
    expect(b.patches).toEqual([]);
  });
});

describe('paired branch diff (CRN)', () => {
  it('an identical branch has exactly zero delta and zero strict win rate', () => {
    const d = pairedDiff(rec(baseline), rec(materialize(baseline, branch([]))), 'cash', 'cash');
    expect(d.dMedian.every((x) => x === 0)).toBe(true);
    expect(d.dP10.every((x) => x === 0)).toBe(true);
    expect(d.winRate.every((x) => x === 0)).toBe(true);
    expect(d.dRunwayP50).toBe(0);
    expect(d.checkpoints).toEqual([12, 36, 60]);
  });

  it('a deterministic one-off inflow shifts every path by exactly that amount', () => {
    const b = branch([{ op: 'set', slug: 'cash', field: 'initial', value: 21000 }]);
    const A = rec(baseline);
    const B = rec(materialize(baseline, b));
    const d = pairedDiff(A, B, 'cash', 'cash');
    for (const x of d.dMedian) expect(x).toBeCloseTo(1000, 6);
    for (const x of d.dP10) expect(x).toBeCloseTo(1000, 6);
    expect(d.winRate).toEqual([1, 1, 1]);
  });

  it('a price rise wins on every path (strict dominance under CRN)', () => {
    const B = rec(materialize(baseline, branch([{ op: 'set', slug: 'price', field: 'lever', value: 60 }])));
    const d = pairedDiff(rec(baseline), B, 'cash', 'cash');
    expect(d.winRate).toEqual([1, 1, 1]);
    // Expected Δ per month = 300 customers × $10 → ×12 at month 12.
    expect(d.dMedian[0]).toBeGreaterThan(30000);
    expect(d.dMedian[0]).toBeLessThan(42000);
  });

  it('a costly hire lowers P10 and the win rate', () => {
    const B = rec(materialize(baseline, branch([{ op: 'set', slug: 'hires', field: 'lever', value: 1 }])));
    const d = pairedDiff(rec(baseline), B, 'cash', 'cash');
    expect(d.winRate).toEqual([0, 0, 0]);
    expect(d.dP10[0]).toBeCloseTo(-9000 * 12, 6);
  });

  it('waterfall steps sum to the total median delta', () => {
    const b = branch([
      { op: 'set', slug: 'price', field: 'lever', value: 60 },
      { op: 'set', slug: 'hires', field: 'lever', value: 1 },
    ]);
    const w = waterfall(baseline, b, cfg);
    expect(w.steps).toHaveLength(2);
    const sum = w.steps.reduce((s, x) => s + x.dMedian, 0);
    expect(sum).toBeCloseTo(w.final - w.base, 6);
    expect(w.steps[0].dMedian).toBeGreaterThan(0);
    expect(w.steps[1].dMedian).toBeCloseTo(-9000 * 60, 6);
  });
});

describe('decisions and black swans', () => {
  it('parses everyday decisions', () => {
    const a = parseDecision('Buy $4,800 workstation');
    expect(a).toMatchObject({ kind: 'expense', amount: 4800, cadence: 'once', start: 1 });
    const b = parseDecision('Hire contractor at $6k/mo for 6 months');
    expect(b).toMatchObject({ kind: 'expense', amount: 6000, cadence: 'monthly', duration: 6 });
    const c = parseDecision('Invest $25k lump sum');
    expect(c).toMatchObject({ kind: 'invest', amount: 25000, cadence: 'once' });
    const d = parseDecision('Receive $40k grant in 6 months');
    expect(d).toMatchObject({ kind: 'income', amount: 40000, start: 7 });
    expect(parseDecision('do something nice')).toBeNull();
  });

  it('a decision overlay shifts cash by exactly its total cost', () => {
    const dec = parseDecision('Hire contractor at $6k/mo for 6 months');
    if (!dec) throw new Error('parse failed');
    const { overlays } = decisionOverlays(dec, baseline);
    const A = rec(baseline);
    const B = run(baseline, cfg, { record: ['cash'], overlays });
    const d = pairedDiff(A, B, 'cash', 'cash');
    for (const x of d.dMedian) expect(x).toBeCloseTo(-36000, 6);
  });

  it('black swans hit tagged nodes', () => {
    const ovs = blackSwanOverlays(['revenue-crash', 'surprise-expense'], baseline);
    const B = run(baseline, cfg, { record: ['cash'], overlays: ovs });
    const d = pairedDiff(rec(baseline), B, 'cash', 'cash');
    expect(d.dMedian[0]).toBeLessThan(-20000);
    expect(d.winRate[0]).toBe(0);
  });

  it('tornado ranks inputs by swing', () => {
    const r = tornado(baseline, { seed: 1, paths: 400 }, 36);
    expect(r.bars.map((b) => b.slug)).toEqual(expect.arrayContaining(['price', 'customers', 'hires']));
    for (let i = 1; i < r.bars.length; i++) expect(r.bars[i - 1].swing).toBeGreaterThanOrEqual(r.bars[i].swing);
  });
});
