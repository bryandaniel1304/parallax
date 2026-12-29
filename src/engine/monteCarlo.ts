/**
 * Seeded Monte-Carlo engine with Common Random Numbers.
 *
 * CRN design:
 *  - Every stochastic driver owns a substream per trajectory, seeded by
 *    hash(seed, driver slug, path index). Draw k of path p is therefore identical
 *    across runs, branches, lever positions, horizons and path counts.
 *  - Parameters are applied *after* sampling (z → marginal via Gaussian copula),
 *    so moving a lever or a distribution parameter deforms every trajectory
 *    continuously instead of reshuffling them: curves morph, they never jitter.
 *  - Base normals are cached by (seed, slug, N, T); re-runs only evaluate the DAG.
 */
import { compileVector, readsTime, type VecEnv, type VecFn } from './compile';
import { buildGraph, effectiveFormula, hasErrors } from './dag';
import { fromNormal, monthlyShockProb, normCdf, normInv } from './distributions';
import { prepareCorrelation, type Matrix } from './linalg';
import { tryParse, usesDraw } from './parser';
import { hashString, mixSeeds, Xoshiro128 } from './rng';
import { sortFloat64 } from './radix';
import { quantileSorted, ranks, spearmanFromRanks } from './stats';
import {
  QUANTILE_LEVELS,
  type Attribution,
  type Bands,
  type Diagnostic,
  type DistSummary,
  type Distribution,
  type Model,
  type ModelNode,
  type Overlay,
  type SimConfig,
  type SimSummary,
} from './types';

export class ModelError extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.slug}: ${d.message}`).join('; '));
    this.name = 'ModelError';
    this.diagnostics = diagnostics;
  }
}

/* ───────────────────────── CRN buffer cache ───────────────────────── */

const cache = new Map<string, Float64Array>();
let cacheBytes = 0;
const CACHE_LIMIT = 192 * 1024 * 1024;

function cached(key: string, make: () => Float64Array): Float64Array {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit); // LRU touch
    return hit;
  }
  const buf = make();
  cache.set(key, buf);
  cacheBytes += buf.byteLength;
  while (cacheBytes > CACHE_LIMIT && cache.size > 1) {
    const oldest = cache.keys().next().value as string;
    const b = cache.get(oldest);
    cache.delete(oldest);
    cacheBytes -= b ? b.byteLength : 0;
  }
  return buf;
}

export function clearCrnCache(): void {
  cache.clear();
  cacheBytes = 0;
}

/** Standard normals, layout [t * N + p] (t = 0..T-1), or [p] when T = 1. Substream per (driver, path). */
function baseNormals(seed: number, stream: string, N: number, T: number): Float64Array {
  return cached(`z|${seed}|${stream}|${N}|${T}`, () => {
    const out = new Float64Array(N * T);
    const h = hashString(stream);
    for (let p = 0; p < N; p++) {
      const rng = new Xoshiro128(mixSeeds(mixSeeds(seed, h), p));
      for (let t = 0; t < T; t++) out[t * N + p] = rng.normal();
    }
    return out;
  });
}

function baseUniforms(seed: number, stream: string, N: number, T: number): Float64Array {
  return cached(`u|${seed}|${stream}|${N}|${T}`, () => {
    const out = new Float64Array(N * T);
    const h = hashString(stream);
    for (let p = 0; p < N; p++) {
      const rng = new Xoshiro128(mixSeeds(mixSeeds(seed, h), p));
      for (let t = 0; t < T; t++) out[t * N + p] = rng.next();
    }
    return out;
  });
}

/* ───────────────────────── Drivers ───────────────────────── */

interface Driver {
  slug: string;
  name: string;
  slot: number;
  dist: Distribution;
  kind: 'path' | 'step' | 'shock';
  once: boolean;
  /** Correlated (or base) normals; length N (path) or N*T (step/shock). */
  z: Float64Array;
  /** Shock impact uniforms (N*T). */
  u2: Float64Array | null;
  /** Value buffer bound to `draw` (length N). */
  draw: Float64Array;
  /** Sum of draws over the horizon per path (attribution summary). */
  acc: Float64Array;
  fired: Uint8Array | null;
  pinned: number | null;
}

export interface RunOptions {
  /** Slugs whose full [t][path] series must be recorded. */
  record: string[];
  /** Pin a driver to a constant value (tornado one-at-a-time analysis). */
  pin?: Map<string, number>;
  /** Replace a driver's distribution for this run. */
  distOverride?: Map<string, Distribution | null>;
  overlays?: Overlay[];
  /** Optional per-node wall-time accumulator (ms), for diagnostics. */
  profile?: Map<string, number>;
}

export interface RawRun {
  N: number;
  T: number;
  /** slug → Float64Array((T+1) * N), layout [t * N + p]. */
  series: Map<string, Float64Array>;
  drivers: { slug: string; name: string; acc: Float64Array }[];
  diagnostics: Diagnostic[];
  /** slug → set of driver slugs upstream of it. */
  upstream: Map<string, Set<string>>;
}

/** Φ(z) per base-normal buffer: parameter-independent, so cached alongside the CRN streams. */
const uniformOf = new WeakMap<Float64Array, Float64Array>();
function phi(z: Float64Array): Float64Array {
  let u = uniformOf.get(z);
  if (!u) {
    u = new Float64Array(z.length);
    for (let i = 0; i < z.length; i++) {
      const v = normCdf(z[i]);
      u[i] = v < 1e-12 ? 1e-12 : v > 1 - 1e-12 ? 1 - 1e-12 : v;
    }
    uniformOf.set(z, u);
  }
  return u;
}

function fillDraw(dist: Distribution, z: Float64Array, off: number, out: Float64Array, N: number): void {
  switch (dist.type) {
    case 'Uniform': {
      const u = phi(z);
      const { min } = dist;
      const span = dist.max - dist.min;
      for (let p = 0; p < N; p++) out[p] = min + span * u[off + p];
      return;
    }
    case 'Triangular': {
      const u = phi(z);
      const { min, mode, max } = dist;
      const span = max - min;
      if (span <= 0) {
        out.fill(min, 0, N);
        return;
      }
      const fc = (mode - min) / span;
      const a = span * (mode - min);
      const b = span * (max - mode);
      for (let p = 0; p < N; p++) {
        const x = u[off + p];
        out[p] = x < fc ? min + Math.sqrt(x * a) : max - Math.sqrt((1 - x) * b);
      }
      return;
    }
    case 'Normal': {
      const { mean, stdDev } = dist;
      for (let p = 0; p < N; p++) out[p] = mean + stdDev * z[off + p];
      return;
    }
    case 'LogNormal': {
      const { mu, sigma } = dist;
      for (let p = 0; p < N; p++) out[p] = Math.exp(mu + sigma * z[off + p]);
      return;
    }
    default:
      for (let p = 0; p < N; p++) out[p] = fromNormal(dist, z[off + p]);
  }
}

function correlate(group: Driver[], model: Model, seed: number, N: number, T: number, diagnostics: Diagnostic[]): void {
  const idx = new Map(group.map((d, i) => [d.slug, i]));
  const k = group.length;
  if (k < 2) return;
  const M: Matrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)));
  let any = false;
  for (const c of model.correlations) {
    const i = idx.get(c.a);
    const j = idx.get(c.b);
    if (i === undefined || j === undefined || i === j || c.rho === 0) continue;
    M[i][j] = c.rho;
    M[j][i] = c.rho;
    any = true;
  }
  if (!any) return;
  // Only drivers that participate in a non-zero correlation need transforming.
  const active = group.filter((_, i) => M[i].some((v, j) => j !== i && v !== 0));
  const sub = active.map((a) => active.map((b) => M[idx.get(a.slug) as number][idx.get(b.slug) as number]));
  const check = prepareCorrelation(sub);
  if (check.repaired) {
    for (const a of active) diagnostics.push({ slug: a.slug, severity: 'warning', message: check.issues[check.issues.length - 1] ?? 'Correlation matrix repaired' });
  }
  const L = check.L;
  const len = active[0].z.length;
  const sig = active.map((a) => a.slug).join(',') + '|' + sub.map((r) => r.map((v) => v.toFixed(6)).join(',')).join(';');
  const keys = active.map((a, i) => `c|${seed}|${N}|${T}|${a.kind}|${sig}|${i}`);
  const hits = keys.map((k) => cache.get(k));
  if (hits.every((h) => h !== undefined && h.length === len)) {
    active.forEach((a, i) => (a.z = hits[i] as Float64Array));
    return;
  }
  const src = active.map((a) => a.z);
  const dst = active.map(() => new Float64Array(len));
  const m = active.length;
  for (let q = 0; q < len; q++) {
    for (let i = 0; i < m; i++) {
      let s = 0;
      const Li = L[i];
      for (let j = 0; j <= i; j++) s += Li[j] * src[j][q];
      dst[i][q] = s;
    }
  }
  active.forEach((a, i) => {
    cached(keys[i], () => dst[i]);
    a.z = dst[i];
  });
}

/* ───────────────────────── Core run ───────────────────────── */

export function run(model: Model, config: SimConfig, options: RunOptions): RawRun {
  const N = Math.max(1, Math.floor(config.paths));
  const T = Math.max(1, Math.floor(model.horizon));
  const seed = config.seed >>> 0;

  const nodes: ModelNode[] = model.nodes.map((n) => {
    if (!options.distOverride?.has(n.slug)) return n;
    const d = options.distOverride.get(n.slug);
    return d ? { ...n, dist: d } : { ...n, dist: undefined };
  });

  const graph = buildGraph({ nodes });
  const diagnostics = [...graph.diagnostics];
  if (hasErrors(diagnostics)) throw new ModelError(diagnostics);
  for (const c of model.correlations) {
    if (c.a === c.b) continue;
    const na = nodes.find((n) => n.slug === c.a);
    const nb = nodes.find((n) => n.slug === c.b);
    if (!na?.dist || !nb?.dist) continue;
    const ka = na.dist.type === 'Shock' ? 'step' : (na.sampling ?? 'path');
    const kb = nb.dist.type === 'Shock' ? 'step' : (nb.sampling ?? 'path');
    if (ka !== kb) diagnostics.push({ slug: c.a, severity: 'warning', message: `Correlation ${c.a}↔${c.b} ignored: one is sampled per path, the other per month` });
  }

  const slotOf = new Map<string, number>();
  nodes.forEach((n, i) => slotOf.set(n.slug, i));
  const bySlug = new Map(nodes.map((n) => [n.slug, n]));

  // Stochastic = has a non-Fixed distribution. Scalar nodes (identical across paths) use length-1 buffers.
  const stochastic = (n: ModelNode): boolean => !!n.dist && n.dist.type !== 'Fixed' && !options.pin?.has(n.slug);
  const vector = new Set<string>();
  for (const n of nodes) if (stochastic(n)) vector.add(n.slug);
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of nodes) {
      if (vector.has(n.slug)) continue;
      const g = graph.nodes.get(n.slug);
      if (!g) continue;
      if ([...g.deps, ...g.lagged].some((d) => vector.has(d))) {
        vector.add(n.slug);
        changed = true;
      }
    }
  }

  const env: VecEnv = {
    n: N,
    t: new Float64Array([0]),
    horizon: new Float64Array([T]),
    slotOf,
    cur: nodes.map((n) => new Float64Array(vector.has(n.slug) ? N : 1)),
    prev: nodes.map((n) => new Float64Array(vector.has(n.slug) ? N : 1)),
    hasInitial: nodes.map((n) => n.initial !== undefined && Number.isFinite(n.initial)),
  };

  // Drivers & CRN buffers.
  const drivers: Driver[] = [];
  const driverOf = new Map<string, Driver>();
  for (const n of nodes) {
    if (!n.dist) continue;
    const pinned = options.pin?.get(n.slug);
    const slot = slotOf.get(n.slug) as number;
    if (n.dist.type === 'Fixed' || pinned !== undefined) {
      const v = pinned ?? (n.dist.type === 'Fixed' ? n.dist.value : 0);
      driverOf.set(n.slug, {
        slug: n.slug,
        name: n.name,
        slot,
        dist: n.dist,
        kind: 'path',
        once: false,
        z: new Float64Array(0),
        u2: null,
        draw: new Float64Array([v]),
        acc: new Float64Array(0),
        fired: null,
        pinned: v,
      });
      continue;
    }
    const kind: Driver['kind'] = n.dist.type === 'Shock' ? 'shock' : (n.sampling ?? 'path');
    const z = kind === 'path' ? baseNormals(seed, `d:${n.slug}`, N, 1) : baseNormals(seed, `d:${n.slug}`, N, T);
    const d: Driver = {
      slug: n.slug,
      name: n.name,
      slot,
      dist: n.dist,
      kind,
      once: kind === 'shock' && !!n.once,
      z,
      u2: kind === 'shock' ? baseUniforms(seed, `i:${n.slug}`, N, T) : null,
      draw: new Float64Array(N),
      acc: new Float64Array(N),
      fired: kind === 'shock' && n.once ? new Uint8Array(N) : null,
      pinned: null,
    };
    drivers.push(d);
    driverOf.set(n.slug, d);
  }
  correlate(drivers.filter((d) => d.kind === 'path'), model, seed, N, 1, diagnostics);
  correlate(drivers.filter((d) => d.kind !== 'path'), model, seed, N, T, diagnostics);

  // Path-level draws are fixed for the whole trajectory.
  for (const d of drivers) if (d.kind === 'path') fillDraw(d.dist, d.z, 0, d.draw, N);

  // Overlays per slot.
  const overlaysBySlot: Overlay[][] = nodes.map(() => []);
  for (const o of options.overlays ?? []) {
    for (const n of nodes) {
      const hit = (o.target.slugs?.includes(n.slug) ?? false) || (o.target.tags?.some((tg) => n.tags?.includes(tg)) ?? false);
      if (hit) overlaysBySlot[slotOf.get(n.slug) as number].push(o);
    }
  }

  // Time-invariant nodes: no t / prev() / per-month draws / overlays / initial, and only invariant inputs.
  // They are evaluated once at the opening snapshot and never again.
  const parsedExprs = nodes.map((n) => {
    const parsed = tryParse(effectiveFormula(n));
    if (!parsed.ok) throw new ModelError([{ slug: n.slug, severity: 'error', message: parsed.error.message }]);
    return parsed.expr;
  });
  const invariant = new Set<string>();
  for (const slug of graph.order) {
    const k = slotOf.get(slug) as number;
    const n = nodes[k];
    const d = driverOf.get(slug);
    const drawConst = !d || d.kind === 'path' || d.pinned !== null;
    const g = graph.nodes.get(slug);
    if (
      drawConst &&
      !env.hasInitial[k] &&
      overlaysBySlot[k].length === 0 &&
      (g?.lagged.length ?? 0) === 0 &&
      !readsTime(parsedExprs[k]) &&
      (g?.deps ?? []).every((x) => invariant.has(x)) &&
      n.slug !== ''
    ) {
      invariant.add(slug);
    }
  }

  // Compile.
  const order = graph.order.map((s) => slotOf.get(s) as number);
  const varyingOrder = order.filter((k) => !invariant.has(nodes[k].slug));
  const fns: VecFn[] = nodes.map((n, k) => {
    const d = driverOf.get(n.slug);
    return compileVector(parsedExprs[k], env, {
      draw: d?.draw ?? null,
      drawInvariant: !d || d.kind === 'path' || d.pinned !== null,
      invariantNodes: invariant,
    });
  });

  // Recorded series (always vector-length).
  const record = [...new Set(options.record.filter((s) => slotOf.has(s)))];
  const series = new Map<string, Float64Array>();
  for (const s of record) series.set(s, new Float64Array((T + 1) * N));
  const recordSlots = record.map((s) => ({ slot: slotOf.get(s) as number, out: series.get(s) as Float64Array }));
  const writeRecord = (t: number): void => {
    for (const { slot, out } of recordSlots) {
      const v = env.cur[slot];
      const off = t * N;
      if (v.length === 1) out.fill(v[0], off, off + N);
      else out.set(v, off);
    }
  };

  // Zero-copy publication: a node's value *is* its root closure's output buffer.
  // Nodes hit by overlays get a private copy so in-place transforms never leak into shared buffers.
  const ownBuf = nodes.map((_, k) => env.cur[k]);
  const needsOwn = nodes.map((_, k) => overlaysBySlot[k].length > 0);
  const assign = (slot: number, r: Float64Array): void => {
    if (!needsOwn[slot]) {
      env.cur[slot] = r;
      return;
    }
    const dst = ownBuf[slot];
    if (dst.length === 1) dst[0] = r[0];
    else if (r.length === 1) dst.fill(r[0]);
    else dst.set(r);
    env.cur[slot] = dst;
  };
  // Only nodes read through prev() need last month's value retained.
  const lagTargets: number[] = [];
  {
    const seen = new Set<number>();
    for (const g of graph.nodes.values()) for (const l of g.lagged) seen.add(slotOf.get(l) as number);
    lagTargets.push(...seen);
  }
  const copyPrev = (k: number): void => {
    const src = env.cur[k];
    const dst = env.prev[k];
    if (src.length === dst.length) dst.set(src);
    else dst.fill(src[0]);
  };

  // ── t = 0: opening snapshot. Stocks hold their initial value, step noise at its median, no shocks.
  env.t[0] = 0;
  for (let k = 0; k < nodes.length; k++) {
    if (env.hasInitial[k]) env.prev[k].fill(nodes[k].initial as number);
  }
  for (const d of drivers) {
    if (d.kind === 'step') d.draw.fill(fromNormal(d.dist, 0));
    else if (d.kind === 'shock') d.draw.fill(0);
  }
  for (const slot of order) {
    if (env.hasInitial[slot]) {
      ownBuf[slot].fill(nodes[slot].initial as number);
      env.cur[slot] = ownBuf[slot];
    } else assign(slot, fns[slot]());
  }
  writeRecord(0);

  // ── t = 1..T
  for (let t = 1; t <= T; t++) {
    for (const k of lagTargets) copyPrev(k);
    env.t[0] = t;
    const off = (t - 1) * N;
    for (const d of drivers) {
      if (d.kind === 'step') fillDraw(d.dist, d.z, off, d.draw, N);
      else if (d.kind === 'shock' && d.dist.type === 'Shock') {
        // Occurs when Φ(z) < p_month ⇔ z < Φ⁻¹(p_month): one threshold, no per-path CDF.
        const pm = monthlyShockProb(d.dist.annualProb);
        const zt = pm <= 0 ? -Infinity : pm >= 1 ? Infinity : normInv(pm);
        const { impactMin, impactMax } = d.dist;
        const span = impactMax - impactMin;
        const u2 = d.u2 as Float64Array;
        const z = d.z;
        for (let p = 0; p < N; p++) {
          const q = off + p;
          let v = 0;
          if (z[q] < zt && !(d.fired && d.fired[p])) {
            v = impactMin + span * u2[q];
            if (d.fired) d.fired[p] = 1;
          }
          d.draw[p] = v;
        }
      }
    }
    const prof = options.profile;
    for (const slot of varyingOrder) {
      const t0 = prof ? now() : 0;
      assign(slot, fns[slot]());
      if (prof) prof.set(nodes[slot].slug, (prof.get(nodes[slot].slug) ?? 0) + now() - t0);
      const ovs = overlaysBySlot[slot];
      if (ovs.length) {
        const buf = env.cur[slot];
        for (const o of ovs) {
          if (t < o.from || t > o.to) continue;
          if (o.op === 'mul') for (let i = 0; i < buf.length; i++) buf[i] *= o.value;
          else for (let i = 0; i < buf.length; i++) buf[i] += o.value;
        }
      }
    }
    for (const d of drivers) {
      if (d.kind === 'path') continue;
      const v = d.draw;
      const a = d.acc;
      for (let p = 0; p < N; p++) a[p] += v[p];
    }
    writeRecord(t);
  }

  for (const d of drivers) if (d.kind === 'path') d.acc.set(d.draw);

  // Upstream driver sets (same-step and lagged edges).
  const upstream = new Map<string, Set<string>>();
  const visitUp = (slug: string): Set<string> => {
    const memo = upstream.get(slug);
    if (memo) return memo;
    const set = new Set<string>();
    upstream.set(slug, set);
    if (bySlug.has(slug) && driverOf.get(slug)?.pinned === null) set.add(slug);
    const g = graph.nodes.get(slug);
    for (const d of [...(g?.deps ?? []), ...(g?.lagged ?? [])]) for (const x of visitUp(d)) set.add(x);
    return set;
  };
  for (const s of record) visitUp(s);

  return {
    N,
    T,
    series,
    drivers: drivers.map((d) => ({ slug: d.slug, name: d.name, acc: d.acc })),
    diagnostics,
    upstream,
  };
}

/* ───────────────────────── Summaries ───────────────────────── */

function emptyBands(T: number): Bands {
  const f = () => new Float64Array(T + 1);
  return { p5: f(), p10: f(), p25: f(), p50: f(), p75: f(), p90: f(), p95: f(), mean: f() };
}

function bandsOf(series: Float64Array, N: number, T: number, surface: Float32Array | null): Bands {
  const b = emptyBands(T);
  const col = new Float64Array(N);
  for (let t = 0; t <= T; t++) {
    let s = 0;
    for (let p = 0; p < N; p++) {
      const v = series[t * N + p];
      col[p] = v;
      s += v;
    }
    sortFloat64(col);
    b.p5[t] = quantileSorted(col, 0.05);
    b.p10[t] = quantileSorted(col, 0.1);
    b.p25[t] = quantileSorted(col, 0.25);
    b.p50[t] = quantileSorted(col, 0.5);
    b.p75[t] = quantileSorted(col, 0.75);
    b.p90[t] = quantileSorted(col, 0.9);
    b.p95[t] = quantileSorted(col, 0.95);
    b.mean[t] = s / N;
    if (surface) {
      const L = QUANTILE_LEVELS.length;
      for (let l = 0; l < L; l++) surface[t * L + l] = quantileSorted(col, QUANTILE_LEVELS[l]);
    }
  }
  return b;
}

/** First month (1..T) at which `pred` holds per path; T+1 when never. */
export function firstHit(series: Float64Array, N: number, T: number, pred: (v: number) => boolean): Uint16Array {
  const out = new Uint16Array(N).fill(T + 1);
  for (let p = 0; p < N; p++) {
    for (let t = 1; t <= T; t++) {
      if (pred(series[t * N + p])) {
        out[p] = t;
        break;
      }
    }
  }
  return out;
}

function distSummary(hits: Uint16Array, T: number): DistSummary {
  const N = hits.length;
  const sorted = Float64Array.from(hits).sort();
  const hist = new Array<number>(T + 2).fill(0);
  let never = 0;
  for (let p = 0; p < N; p++) {
    hist[hits[p]]++;
    if (hits[p] > T) never++;
  }
  return {
    p10: quantileSorted(sorted, 0.1),
    p50: quantileSorted(sorted, 0.5),
    p90: quantileSorted(sorted, 0.9),
    pNever: never / N,
    hist: hist.slice(1),
  };
}

export function summarize(model: Model, raw: RawRun, elapsedMs = 0, withNetFlow = false): SimSummary {
  const { N, T } = raw;
  const primarySlug = raw.series.has(model.outputs.primary) ? model.outputs.primary : model.outputs.cash;
  const cashSlug = raw.series.has(model.outputs.cash) ? model.outputs.cash : primarySlug;
  const primarySeries = raw.series.get(primarySlug) ?? new Float64Array((T + 1) * N);
  const cashSeries = raw.series.get(cashSlug) ?? primarySeries;

  const surface = new Float32Array((T + 1) * QUANTILE_LEVELS.length);
  const primary = bandsOf(primarySeries, N, T, surface);
  const cash = cashSlug === primarySlug ? primary : bandsOf(cashSeries, N, T, null);

  const runwayHits = firstHit(cashSeries, N, T, (v) => v < 0);
  const insolvency = new Float64Array(T + 1);
  const perMonth = new Float64Array(T + 2);
  for (let p = 0; p < N; p++) perMonth[runwayHits[p]]++;
  let cum = 0;
  for (let t = 1; t <= T; t++) {
    cum += perMonth[t];
    insolvency[t] = cum / N;
  }

  let target: DistSummary | null = null;
  const tg = model.outputs.target;
  if (tg && raw.series.has(tg.slug)) {
    const s = raw.series.get(tg.slug) as Float64Array;
    target = distSummary(firstHit(s, N, T, (v) => v >= tg.value), T);
  }

  const netFlowMedian = new Float64Array(T + 1);
  const col = new Float64Array(N);
  for (let t = 1; t <= T && withNetFlow; t++) {
    for (let p = 0; p < N; p++) col[p] = cashSeries[t * N + p] - cashSeries[(t - 1) * N + p];
    sortFloat64(col);
    netFlowMedian[t] = quantileSorted(col, 0.5);
  }

  const finalPrimary = primarySeries.slice(T * N, (T + 1) * N);
  const attribution = attribute(raw, primarySlug, finalPrimary);

  return {
    horizon: T,
    paths: N,
    primarySlug,
    cashSlug,
    surface,
    primary,
    cash,
    insolvency,
    runway: distSummary(runwayHits, T),
    target,
    finalPrimary,
    netFlowMedian,
    attribution,
    elapsedMs,
  };
}

/** Variance attribution via Spearman rank correlation of each upstream driver with the horizon outcome. */
export function attribute(raw: RawRun, slug: string, outcome: Float64Array): Attribution[] {
  const up = raw.upstream.get(slug) ?? new Set<string>();
  const ry = ranks(outcome);
  const rows: Attribution[] = [];
  for (const d of raw.drivers) {
    if (!up.has(d.slug)) continue;
    const rho = spearmanFromRanks(ranks(d.acc), ry);
    rows.push({ slug: d.slug, name: d.name, rho: Number.isFinite(rho) ? rho : 0, share: 0 });
  }
  const total = rows.reduce((s, r) => s + r.rho * r.rho, 0);
  for (const r of rows) r.share = total > 0 ? (r.rho * r.rho) / total : 0;
  rows.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  return rows;
}

export function recordSet(model: Model): string[] {
  const s = [model.outputs.primary, model.outputs.cash];
  if (model.outputs.target) s.push(model.outputs.target.slug);
  return s;
}

/** Full pipeline: run + summarise. */
export function simulate(model: Model, config: SimConfig, overlays: Overlay[] = []): { raw: RawRun; summary: SimSummary } {
  const t0 = now();
  const raw = run(model, config, { record: recordSet(model), overlays });
  const summary = summarize(model, raw);
  summary.elapsedMs = now() - t0;
  return { raw, summary };
}

export function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Static check without running (for inspector diagnostics). */
export function diagnose(model: Model): Diagnostic[] {
  const g = buildGraph(model);
  const out = [...g.diagnostics];
  const slugs = new Set(model.nodes.map((n) => n.slug));
  for (const k of ['primary', 'cash'] as const) {
    if (!slugs.has(model.outputs[k])) out.push({ slug: model.outputs[k], severity: 'error', message: `Output "${k}" points to a missing node` });
  }
  for (const n of model.nodes) {
    if (n.kind === 'Lever' && n.lever && (n.lever.value < n.lever.min || n.lever.value > n.lever.max)) {
      out.push({ slug: n.slug, severity: 'warning', message: 'Lever value outside its range' });
    }
    const parsed = tryParse(effectiveFormula(n));
    if (parsed.ok && n.dist && !usesDraw(parsed.expr)) {
      out.push({ slug: n.slug, severity: 'warning', message: 'Distribution is unused: the formula never reads "draw"' });
    }
  }
  return out;
}
