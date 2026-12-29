import { Xoshiro128 } from './rng';
import type { Distribution, DistributionType } from './types';

/**
 * Standard normal CDF (Abramowitz & Stegun 26.2.17, |ε| < 7.5e-8).
 * Used as the Gaussian-copula bridge: correlated normals → uniforms → any marginal.
 */
export function normCdf(z: number): number {
  const az = Math.abs(z);
  if (az > 38) return z > 0 ? 1 : 0;
  const t = 1 / (1 + 0.2316419 * az);
  const d = 0.3989422804014327 * Math.exp(-0.5 * z * z);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

/** Inverse standard normal CDF (Acklam, |rel ε| < 1.2e-9). */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

const U_EPS = 1e-12;
function clampU(u: number): number {
  return u < U_EPS ? U_EPS : u > 1 - U_EPS ? 1 - U_EPS : u;
}

export function triangularInv(u: number, min: number, mode: number, max: number): number {
  const span = max - min;
  if (span <= 0) return min;
  const fc = (mode - min) / span;
  return u < fc ? min + Math.sqrt(u * span * (mode - min)) : max - Math.sqrt((1 - u) * span * (max - mode));
}

export function monthlyShockProb(annualProb: number): number {
  const p = Math.min(Math.max(annualProb, 0), 1);
  return 1 - Math.pow(1 - p, 1 / 12);
}

/**
 * Map a standard normal `z` to the distribution's marginal.
 * For Shock, returns the impact magnitude when the event fires (occurrence is decided by the caller);
 * `u2` is an independent uniform for the impact size.
 */
export function fromNormal(dist: Distribution, z: number, u2 = 0.5): number {
  switch (dist.type) {
    case 'Fixed':
      return dist.value;
    case 'Normal':
      return dist.mean + dist.stdDev * z;
    case 'LogNormal':
      return Math.exp(dist.mu + dist.sigma * z);
    case 'Uniform':
      return dist.min + (dist.max - dist.min) * clampU(normCdf(z));
    case 'Triangular':
      return triangularInv(clampU(normCdf(z)), dist.min, dist.mode, dist.max);
    case 'Shock':
      return dist.impactMin + (dist.impactMax - dist.impactMin) * u2;
  }
}

export function distMean(d: Distribution): number {
  switch (d.type) {
    case 'Fixed':
      return d.value;
    case 'Normal':
      return d.mean;
    case 'LogNormal':
      return Math.exp(d.mu + (d.sigma * d.sigma) / 2);
    case 'Uniform':
      return (d.min + d.max) / 2;
    case 'Triangular':
      return (d.min + d.mode + d.max) / 3;
    case 'Shock':
      return monthlyShockProb(d.annualProb) * ((d.impactMin + d.impactMax) / 2);
  }
}

export function distStdDev(d: Distribution): number {
  switch (d.type) {
    case 'Fixed':
      return 0;
    case 'Normal':
      return Math.abs(d.stdDev);
    case 'LogNormal': {
      const s2 = d.sigma * d.sigma;
      return Math.sqrt((Math.exp(s2) - 1) * Math.exp(2 * d.mu + s2));
    }
    case 'Uniform':
      return Math.abs(d.max - d.min) / Math.sqrt(12);
    case 'Triangular': {
      const { min: a, mode: c, max: b } = d;
      return Math.sqrt((a * a + b * b + c * c - a * b - a * c - b * c) / 18);
    }
    case 'Shock': {
      const p = monthlyShockProb(d.annualProb);
      const m = (d.impactMin + d.impactMax) / 2;
      const v = ((d.impactMax - d.impactMin) ** 2) / 12;
      return Math.sqrt(p * (v + m * m) - (p * m) ** 2);
    }
  }
}

/** Draw `n` samples (used for inspector histograms; the MC engine samples via fromNormal + CRN buffers). */
export function sampleDistribution(d: Distribution, n: number, seed = 7): Float64Array {
  const rng = new Xoshiro128(seed);
  const out = new Float64Array(n);
  const pm = d.type === 'Shock' ? monthlyShockProb(d.annualProb) : 0;
  for (let i = 0; i < n; i++) {
    const z = rng.normal();
    if (d.type === 'Shock') {
      out[i] = normCdf(z) < pm ? fromNormal(d, z, rng.next()) : 0;
    } else out[i] = fromNormal(d, z);
  }
  return out;
}

export function defaultDistribution(type: DistributionType, around = 1): Distribution {
  const a = around === 0 ? 1 : around;
  switch (type) {
    case 'Fixed':
      return { type, value: a };
    case 'Normal':
      return { type, mean: a, stdDev: Math.abs(a) * 0.15 };
    case 'LogNormal':
      return { type, mu: Math.log(Math.abs(a)), sigma: 0.2 };
    case 'Uniform':
      return { type, min: a * 0.8, max: a * 1.2 };
    case 'Triangular':
      return { type, min: a * 0.7, mode: a, max: a * 1.4 };
    case 'Shock':
      return { type, annualProb: 0.1, impactMin: Math.abs(a) * 0.5, impactMax: Math.abs(a) * 1.5 };
  }
}

export function validateDistribution(d: Distribution): string | null {
  const finite = (Object.values(d).filter((v) => typeof v === 'number') as number[]).every(Number.isFinite);
  if (!finite) return 'All parameters must be finite numbers';
  switch (d.type) {
    case 'Normal':
      return d.stdDev < 0 ? 'Std dev must be ≥ 0' : null;
    case 'LogNormal':
      return d.sigma < 0 ? 'Sigma must be ≥ 0' : null;
    case 'Uniform':
      return d.max < d.min ? 'Max must be ≥ min' : null;
    case 'Triangular':
      return d.min <= d.mode && d.mode <= d.max ? null : 'Need min ≤ mode ≤ max';
    case 'Shock':
      if (d.annualProb < 0 || d.annualProb > 1) return 'Annual probability must be within 0–1';
      return d.impactMax < d.impactMin ? 'Impact max must be ≥ min' : null;
    default:
      return null;
  }
}

export function describeDistribution(d: Distribution): string {
  const f = (x: number) => (Math.abs(x) >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 0 }) : String(+x.toPrecision(4)));
  switch (d.type) {
    case 'Fixed':
      return `Fixed(${f(d.value)})`;
    case 'Normal':
      return `Normal(${f(d.mean)}, ${f(d.stdDev)})`;
    case 'LogNormal':
      return `LogNormal(${f(d.mu)}, ${f(d.sigma)})`;
    case 'Uniform':
      return `Uniform(${f(d.min)}, ${f(d.max)})`;
    case 'Triangular':
      return `Triangular(${f(d.min)}, ${f(d.mode)}, ${f(d.max)})`;
    case 'Shock':
      return `Shock(${f(d.annualProb)}/yr, ${f(d.impactMin)}–${f(d.impactMax)})`;
  }
}

export const DIST_PARAMS: Readonly<Record<DistributionType, readonly string[]>> = {
  Fixed: ['value'],
  Normal: ['mean', 'stdDev'],
  LogNormal: ['mu', 'sigma'],
  Uniform: ['min', 'max'],
  Triangular: ['min', 'mode', 'max'],
  Shock: ['annualProb', 'impactMin', 'impactMax'],
};
