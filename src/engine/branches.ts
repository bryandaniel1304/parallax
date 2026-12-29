/**
 * Git-style strategic branching ("Multiverse").
 *
 * A branch is an ordered list of patches over the baseline model. Baseline edits
 * flow into every branch unless a branch overrides the same field (like a rebase
 * that always succeeds). Materialisation is pure: it never mutates the baseline.
 */
import { firstHit, run, summarize, type RawRun } from './monteCarlo';
import { quantileSorted } from './stats';
import type { Branch, Model, ModelNode, Overlay, PairedDiff, Patch, SimConfig } from './types';

export function applyPatch(model: Model, patch: Patch): Model {
  switch (patch.op) {
    case 'add':
      if (model.nodes.some((n) => n.slug === patch.node.slug)) return model;
      return { ...model, nodes: [...model.nodes, patch.node] };
    case 'remove':
      return {
        ...model,
        nodes: model.nodes.filter((n) => n.slug !== patch.slug),
        correlations: model.correlations.filter((c) => c.a !== patch.slug && c.b !== patch.slug),
      };
    case 'set':
      return {
        ...model,
        nodes: model.nodes.map((n) => (n.slug === patch.slug ? setField(n, patch) : n)),
      };
  }
}

function setField(n: ModelNode, p: Extract<Patch, { op: 'set' }>): ModelNode {
  switch (p.field) {
    case 'formula':
      return { ...n, formula: p.value };
    case 'dist':
      return p.value ? { ...n, dist: p.value } : { ...n, dist: undefined };
    case 'lever':
      return n.lever ? { ...n, lever: { ...n.lever, value: p.value } } : n;
    case 'initial':
      return { ...n, initial: p.value };
    case 'sampling':
      return { ...n, sampling: p.value };
    case 'once':
      return { ...n, once: p.value };
  }
}

export function materialize(baseline: Model, branch: Branch | null | undefined): Model {
  if (!branch) return baseline;
  return branch.patches.reduce(applyPatch, baseline);
}

/** Key identifying what a patch overrides; later patches with the same key replace earlier ones. */
export function patchKey(p: Patch): string {
  return p.op === 'set' ? `${p.slug}.${p.field}` : p.op === 'add' ? `+${p.node.slug}` : `-${p.slug}`;
}

/** Append or replace a patch, dropping it entirely when it equals the baseline value. */
export function upsertPatch(branch: Branch, patch: Patch, baseline: Model): Branch {
  const key = patchKey(patch);
  const rest = branch.patches.filter((p) => patchKey(p) !== key);
  if (patch.op === 'set' && patchIsNoop(baseline, patch)) return { ...branch, patches: rest };
  return { ...branch, patches: [...rest, patch] };
}

function patchIsNoop(baseline: Model, p: Extract<Patch, { op: 'set' }>): boolean {
  const n = baseline.nodes.find((x) => x.slug === p.slug);
  if (!n) return false;
  switch (p.field) {
    case 'formula':
      return n.formula === p.value;
    case 'lever':
      return n.lever?.value === p.value;
    case 'initial':
      return n.initial === p.value;
    case 'dist':
      return JSON.stringify(n.dist ?? null) === JSON.stringify(p.value);
    case 'sampling':
      return (n.sampling ?? 'path') === p.value;
    case 'once':
      return !!n.once === p.value;
  }
}

/** Human description of a patch for diff views. */
export function describePatch(p: Patch, baseline: Model): string {
  if (p.op === 'add') return `Add ${p.node.name}`;
  if (p.op === 'remove') return `Remove ${baseline.nodes.find((n) => n.slug === p.slug)?.name ?? p.slug}`;
  const n = baseline.nodes.find((x) => x.slug === p.slug);
  const name = n?.name ?? p.slug;
  switch (p.field) {
    case 'lever':
      return `${name}: ${n?.lever?.value ?? '—'} → ${p.value}`;
    case 'initial':
      return `${name} start: ${n?.initial ?? 0} → ${p.value}`;
    case 'formula':
      return `${name} formula`;
    case 'dist':
      return `${name} distribution`;
    case 'sampling':
      return `${name} sampled per ${p.value === 'path' ? 'path' : 'month'}`;
    case 'once':
      return `${name} ${p.value ? 'one-off' : 'recurring'}`;
  }
}

/* ───────────────────────── Paired comparison ───────────────────────── */

export function checkpointsFor(horizon: number): number[] {
  const c = [12, 36, 60].filter((m) => m <= horizon);
  if (!c.includes(horizon) && c.length < 3) c.push(horizon);
  return c;
}

function colQuantile(series: Float64Array, N: number, t: number, p: number): number {
  const col = series.slice(t * N, (t + 1) * N).sort();
  return quantileSorted(col, p);
}

/**
 * Exact paired deltas between two runs that share CRN seeds and path count.
 * Path p in A and path p in B experienced the same random world, so
 * P(B > A) is a paired win rate rather than a comparison of two clouds.
 */
export function pairedDiff(a: RawRun, b: RawRun, slug: string, cashSlug: string): PairedDiff {
  if (a.N !== b.N) throw new Error('Paired comparison requires equal path counts');
  const N = a.N;
  const T = Math.min(a.T, b.T);
  const sa = a.series.get(slug);
  const sb = b.series.get(slug);
  if (!sa || !sb) throw new Error(`Series "${slug}" was not recorded`);
  const checkpoints = checkpointsFor(T);
  const winRate: number[] = [];
  const dMedian: number[] = [];
  const dP10: number[] = [];
  for (const m of checkpoints) {
    let wins = 0;
    const off = m * N;
    for (let p = 0; p < N; p++) if (sb[off + p] > sa[off + p]) wins++;
    winRate.push(wins / N);
    dMedian.push(colQuantile(sb, N, m, 0.5) - colQuantile(sa, N, m, 0.5));
    dP10.push(colQuantile(sb, N, m, 0.1) - colQuantile(sa, N, m, 0.1));
  }
  const ca = a.series.get(cashSlug) ?? sa;
  const cb = b.series.get(cashSlug) ?? sb;
  const ra = Float64Array.from(firstHit(ca, N, T, (v) => v < 0)).sort();
  const rb = Float64Array.from(firstHit(cb, N, T, (v) => v < 0)).sort();
  const survA = ra.filter((v) => v > T).length / N;
  const survB = rb.filter((v) => v > T).length / N;
  return {
    checkpoints,
    winRate,
    dMedian,
    dP10,
    dRunwayP50: quantileSorted(rb, 0.5) - quantileSorted(ra, 0.5),
    dSurvival: survB - survA,
  };
}

/* ───────────────────────── Decision waterfall ───────────────────────── */

export interface WaterfallStep {
  label: string;
  /** Δ median primary metric at horizon contributed by this step. */
  dMedian: number;
  /** Δ median runway (months) contributed by this step. */
  dRunway: number;
  cumulative: number;
}

/**
 * Sequential attribution: patches are grouped by node and applied one group at a
 * time on top of the baseline; each step is credited with the change it causes.
 * Shared CRN seeds make every step's delta exact rather than noisy.
 */
export function waterfall(baseline: Model, branch: Branch, config: SimConfig, overlays: Overlay[] = []): { steps: WaterfallStep[]; base: number; final: number } {
  const groups = new Map<string, Patch[]>();
  for (const p of branch.patches) {
    const k = p.op === 'add' ? p.node.slug : p.slug;
    const list = groups.get(k) ?? [];
    list.push(p);
    groups.set(k, list);
  }
  const measure = (m: Model): { med: number; runway: number } => {
    const raw = run(m, config, { record: [m.outputs.primary, m.outputs.cash], overlays });
    const s = summarize(m, raw);
    return { med: s.primary.p50[s.horizon], runway: s.runway.p50 };
  };
  let model = baseline;
  let prev = measure(model);
  const base = prev.med;
  const steps: WaterfallStep[] = [];
  for (const [, patches] of groups) {
    model = patches.reduce(applyPatch, model);
    const cur = measure(model);
    steps.push({
      label: patches.length === 1 ? describePatch(patches[0], baseline) : `${describePatch(patches[0], baseline)} +${patches.length - 1}`,
      dMedian: cur.med - prev.med,
      dRunway: cur.runway - prev.runway,
      cumulative: cur.med,
    });
    prev = cur;
  }
  return { steps, base, final: prev.med };
}
