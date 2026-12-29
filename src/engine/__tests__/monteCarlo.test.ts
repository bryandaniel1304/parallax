import { describe, expect, it } from 'vitest';
import { clearCrnCache, ModelError, run, simulate } from '../monteCarlo';
import { hashString, mixSeeds, Xoshiro128 } from '../rng';
import { mean, variance } from '../stats';
import { normCdf, sampleDistribution, triangularInv } from '../distributions';
import { pearson } from '../linalg';
import type { Model, ModelNode } from '../types';

let id = 0;
function node(slug: string, formula: string, extra: Partial<ModelNode> = {}): ModelNode {
  return { id: `n${id++}`, slug, name: slug, kind: 'Formula', formula, position: { x: 0, y: 0 }, ...extra };
}

function model(nodes: ModelNode[], extra: Partial<Model> = {}): Model {
  return {
    id: 'm',
    name: 'test',
    startMonth: '2027-01',
    horizon: 12,
    nodes,
    correlations: [],
    outputs: { primary: 'cash', cash: 'cash', target: null },
    ...extra,
  };
}

const runway = model([
  node('growth', '', { dist: { type: 'Normal', mean: 0.03, stdDev: 0.02 }, sampling: 'path' }),
  node('noise', '', { dist: { type: 'Normal', mean: 0, stdDev: 0.05 }, sampling: 'step' }),
  node('revenue', 'prev(revenue) * (1 + growth + noise)', { initial: 10000 }),
  node('burn', '14000'),
  node('incident', '', { kind: 'ShockEvent', dist: { type: 'Shock', annualProb: 0.3, impactMin: 1000, impactMax: 5000 } }),
  node('cash', 'prev(cash) + revenue - burn - incident', { initial: 50000 }),
], { horizon: 36 });

describe('PRNG', () => {
  it('xoshiro128** is deterministic and uniform', () => {
    const a = new Xoshiro128(42);
    const b = new Xoshiro128(42);
    const xs = Array.from({ length: 1000 }, () => a.next());
    const ys = Array.from({ length: 1000 }, () => b.next());
    expect(xs).toEqual(ys);
    expect(xs.every((x) => x > 0 && x < 1)).toBe(true);
    expect(mean(xs)).toBeCloseTo(0.5, 1);
    expect(new Xoshiro128(43).next()).not.toBe(new Xoshiro128(42).next());
  });

  it('polar normals have unit moments', () => {
    const r = new Xoshiro128(7);
    const z = Float64Array.from({ length: 100000 }, () => r.normal());
    expect(mean(z)).toBeCloseTo(0, 1);
    expect(variance(z)).toBeCloseTo(1, 1);
  });

  it('hash-derived seeds differ per stream', () => {
    expect(mixSeeds(1, hashString('a'))).not.toBe(mixSeeds(1, hashString('b')));
  });
});

describe('distributions', () => {
  it('normal CDF is accurate', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1.959963985)).toBeCloseTo(0.975, 6);
    expect(normCdf(-1.281551566)).toBeCloseTo(0.1, 6);
  });

  it('triangular inverse CDF hits its corners', () => {
    expect(triangularInv(0, 1, 2, 4)).toBe(1);
    expect(triangularInv(1, 1, 2, 4)).toBe(4);
    expect(triangularInv(1 / 3, 1, 2, 4)).toBeCloseTo(2, 9);
  });

  it('sample moments converge for Normal, LogNormal, Uniform, Triangular', () => {
    const n = 200000;
    const nrm = sampleDistribution({ type: 'Normal', mean: 100, stdDev: 15 }, n, 1);
    expect(mean(nrm)).toBeCloseTo(100, 0);
    expect(Math.sqrt(variance(nrm))).toBeCloseTo(15, 0);
    const mu = 0.1;
    const sigma = 0.4;
    const ln = sampleDistribution({ type: 'LogNormal', mu, sigma }, n, 2);
    const expMean = Math.exp(mu + (sigma * sigma) / 2);
    const expVar = (Math.exp(sigma * sigma) - 1) * Math.exp(2 * mu + sigma * sigma);
    expect(Math.abs(mean(ln) - expMean) / expMean).toBeLessThan(0.01);
    expect(Math.abs(variance(ln) - expVar) / expVar).toBeLessThan(0.04);
    const u = sampleDistribution({ type: 'Uniform', min: 2, max: 6 }, n, 3);
    expect(mean(u)).toBeCloseTo(4, 1);
    expect(variance(u)).toBeCloseTo(16 / 12, 1);
    const tri = sampleDistribution({ type: 'Triangular', min: 0, mode: 3, max: 9 }, n, 4);
    expect(mean(tri)).toBeCloseTo(4, 1);
  });
});

describe('Monte Carlo determinism', () => {
  it('identical seed ⇒ bit-identical output', () => {
    const a = simulate(runway, { seed: 1234, paths: 500 });
    clearCrnCache(); // force regeneration of random streams
    const b = simulate(runway, { seed: 1234, paths: 500 });
    expect(Array.from(a.summary.surface)).toEqual(Array.from(b.summary.surface));
    expect(Array.from(a.summary.finalPrimary)).toEqual(Array.from(b.summary.finalPrimary));
    expect(Array.from(a.summary.insolvency)).toEqual(Array.from(b.summary.insolvency));
    expect(a.summary.attribution).toEqual(b.summary.attribution);
  });

  it('different seed ⇒ different trajectories', () => {
    const a = simulate(runway, { seed: 1, paths: 200 });
    const b = simulate(runway, { seed: 2, paths: 200 });
    expect(Array.from(a.summary.finalPrimary)).not.toEqual(Array.from(b.summary.finalPrimary));
  });

  it('CRN: path p is identical whatever the path count or horizon', () => {
    const small = run(runway, { seed: 9, paths: 100 }, { record: ['cash'] });
    const big = run({ ...runway, horizon: 48 }, { seed: 9, paths: 300 }, { record: ['cash'] });
    const s = small.series.get('cash') as Float64Array;
    const b = big.series.get('cash') as Float64Array;
    for (const t of [1, 12, 36]) for (const p of [0, 17, 99]) expect(b[t * 300 + p]).toBe(s[t * 100 + p]);
  });

  it('CRN: adding an unrelated driver does not perturb existing streams', () => {
    const extra = { ...runway, nodes: [...runway.nodes, node('unrelated', '', { dist: { type: 'Normal', mean: 0, stdDev: 1 } })] };
    const a = run(runway, { seed: 5, paths: 200 }, { record: ['cash'] });
    const b = run(extra, { seed: 5, paths: 200 }, { record: ['cash'] });
    expect(Array.from(b.series.get('cash') as Float64Array)).toEqual(Array.from(a.series.get('cash') as Float64Array));
  });

  it('moving a lever deforms trajectories smoothly (monotone, no reshuffle)', () => {
    const withLever = (v: number) =>
      model(
        [
          node('price', '', { kind: 'Lever', lever: { value: v, min: 0, max: 100, step: 1, unit: '$', pinned: true } }),
          node('demand', '', { dist: { type: 'LogNormal', mu: Math.log(100), sigma: 0.3 }, sampling: 'step' }),
          node('cash', 'prev(cash) + demand * price', { initial: 0 }),
        ],
        { horizon: 12 },
      );
    const a = run(withLever(10), { seed: 3, paths: 300 }, { record: ['cash'] }).series.get('cash') as Float64Array;
    const b = run(withLever(11), { seed: 3, paths: 300 }, { record: ['cash'] }).series.get('cash') as Float64Array;
    for (let i = 300; i < a.length; i++) expect(b[i] / a[i]).toBeCloseTo(1.1, 9);
  });
});

describe('Monte Carlo statistical accuracy', () => {
  it('path-sampled Normal driver has the right mean and variance', () => {
    const m = model([node('x', '', { dist: { type: 'Normal', mean: 100, stdDev: 15 }, sampling: 'path' }), node('cash', 'x')], { horizon: 1 });
    const { raw } = simulate(m, { seed: 11, paths: 40000 });
    const v = (raw.series.get('cash') as Float64Array).slice(40000, 80000);
    expect(mean(v)).toBeCloseTo(100, 0);
    expect(variance(v) / 225).toBeCloseTo(1, 1);
  });

  it('compounding LogNormal returns converge to the analytic mean', () => {
    // 12 monthly LogNormal(mu, sigma) factors: E[Π] = exp(12·(mu + σ²/2))
    const mu = 0.005;
    const sigma = 0.04;
    const m = model([
      node('ret', '', { dist: { type: 'LogNormal', mu, sigma }, sampling: 'step' }),
      node('cash', 'prev(cash) * ret', { initial: 1 }),
    ]);
    const { summary } = simulate(m, { seed: 21, paths: 40000 });
    const expected = Math.exp(12 * (mu + (sigma * sigma) / 2));
    expect(Math.abs(summary.cash.mean[12] - expected) / expected).toBeLessThan(0.005);
    // Median of a LogNormal product is exp(12·mu).
    expect(summary.cash.p50[12]).toBeCloseTo(Math.exp(12 * mu), 2);
  });

  it('shock frequency matches its annual probability', () => {
    const m = model([
      node('hit', '', { kind: 'ShockEvent', dist: { type: 'Shock', annualProb: 0.4, impactMin: 1, impactMax: 1 } }),
      node('cash', 'prev(cash) + hit', { initial: 0 }),
    ]);
    const { raw } = simulate(m, { seed: 8, paths: 20000 });
    const c = raw.series.get('cash') as Float64Array;
    let any = 0;
    for (let p = 0; p < 20000; p++) if (c[12 * 20000 + p] > 0) any++;
    expect(any / 20000).toBeCloseTo(0.4, 1);
  });

  it('one-off shocks fire at most once', () => {
    const m = model([
      node('hit', '', { kind: 'ShockEvent', once: true, dist: { type: 'Shock', annualProb: 0.99, impactMin: 1, impactMax: 1 } }),
      node('cash', 'prev(cash) + hit', { initial: 0 }),
    ], { horizon: 60 });
    const { raw } = simulate(m, { seed: 8, paths: 2000 });
    const c = raw.series.get('cash') as Float64Array;
    expect(c.reduce((m, v) => Math.max(m, v), -Infinity)).toBe(1);
  });

  it('correlates drivers through the Gaussian copula', () => {
    const m = model(
      [
        node('a', '', { dist: { type: 'Normal', mean: 0, stdDev: 1 } }),
        node('b', '', { dist: { type: 'Uniform', min: 0, max: 10 } }),
        node('cash', 'a'),
        node('bb', 'b'),
      ],
      { correlations: [{ a: 'a', b: 'b', rho: 0.8 }], horizon: 1, outputs: { primary: 'bb', cash: 'cash', target: null } },
    );
    const raw = run(m, { seed: 4, paths: 20000 }, { record: ['cash', 'bb'] });
    const a = (raw.series.get('cash') as Float64Array).slice(20000);
    const b = (raw.series.get('bb') as Float64Array).slice(20000);
    // Pearson between a normal and its copula-uniform is ≈ ρ·sqrt(3/π) ≈ 0.78
    expect(pearson(a, b)).toBeCloseTo(0.8 * Math.sqrt(3 / Math.PI), 1);
  });

  it('computes insolvency, runway and target distributions', () => {
    const m = model([node('cash', 'prev(cash) - 1000', { initial: 5500 })], { horizon: 12, outputs: { primary: 'cash', cash: 'cash', target: { slug: 'cash', value: 1e9, label: 'never' } } });
    const { summary } = simulate(m, { seed: 1, paths: 10 });
    // 5500 − 6·1000 < 0 first at month 6.
    expect(summary.runway.p50).toBe(6);
    expect(summary.insolvency[5]).toBe(0);
    expect(summary.insolvency[6]).toBe(1);
    expect(summary.target?.pNever).toBe(1);
  });

  it('variance attribution ranks the dominant driver first', () => {
    const { summary } = simulate(runway, { seed: 77, paths: 2000 });
    expect(summary.attribution[0].slug).toBe('growth');
    const total = summary.attribution.reduce((s, a) => s + a.share, 0);
    expect(total).toBeCloseTo(1, 9);
  });

  it('refuses to run a model with errors', () => {
    const bad = model([node('cash', 'a + 1'), node('a', 'cash')]);
    expect(() => simulate(bad, { seed: 1, paths: 10 })).toThrow(ModelError);
  });

  it('runs 2,000 paths × 60 months inside a frame budget once streams are cached', () => {
    const m = { ...runway, horizon: 60 };
    simulate(m, { seed: 99, paths: 2000 }); // warm cache + JIT
    simulate(m, { seed: 99, paths: 2000 });
    const t0 = performance.now();
    const reps = 5;
    for (let i = 0; i < reps; i++) simulate(m, { seed: 99, paths: 2000 });
    const per = (performance.now() - t0) / reps;
    expect(per).toBeLessThan(40); // generous for CI; typically ~5–10 ms
  });
});
