import { describe, expect, it } from 'vitest';
import { WORLD_BUILDERS, WORLD_ORDER } from '../../store/worlds';
import { diagnose, simulate } from '../monteCarlo';
import { materialize, pairedDiff } from '../branches';
import { run } from '../monteCarlo';
import { blackSwanOverlays, BLACK_SWANS } from '../blackSwans';

describe.each(WORLD_ORDER)('starter world %s', (key) => {
  const world = WORLD_BUILDERS[key]();

  it('has no diagnostics errors', () => {
    expect(diagnose(world.model).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('simulates to finite values', () => {
    const { summary } = simulate(world.model, { seed: 1, paths: 500 });
    for (const v of summary.surface) expect(Number.isFinite(v)).toBe(true);
    expect(summary.horizon).toBe(world.model.horizon);
  });

  it('every branch materialises and pairs with the baseline', () => {
    for (const b of world.branches) {
      const m = materialize(world.model, b);
      expect(diagnose(m).filter((d) => d.severity === 'error')).toEqual([]);
      const rec = [m.outputs.primary, m.outputs.cash];
      const d = pairedDiff(run(world.model, { seed: 1, paths: 300 }, { record: rec }), run(m, { seed: 1, paths: 300 }, { record: rec }), m.outputs.primary, m.outputs.cash);
      expect(d.winRate.every((w) => w >= 0 && w <= 1)).toBe(true);
    }
  });

  it('black swans never break the model', () => {
    const ovs = blackSwanOverlays(BLACK_SWANS.map((b) => b.id), world.model);
    const { summary } = simulate(world.model, { seed: 1, paths: 300 }, ovs);
    for (const v of summary.surface) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('frame budget on real worlds', () => {
  it.each(WORLD_ORDER)('%s re-runs 2,000 paths quickly once streams are cached', (key) => {
    const m = WORLD_BUILDERS[key]().model;
    simulate(m, { seed: 7, paths: 2000 });
    simulate(m, { seed: 7, paths: 2000 });
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) simulate(m, { seed: 7, paths: 2000 });
    const per = (performance.now() - t0) / 3;
    console.log(`${key}: ${per.toFixed(1)} ms / run (${m.horizon} months × 2000 paths)`);
    expect(per).toBeLessThan(80);
  });
});
