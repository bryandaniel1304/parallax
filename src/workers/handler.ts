import { pairedDiff, waterfall } from '../engine/branches';
import { ModelError, now, recordSet, run, summarize } from '../engine/monteCarlo';
import { sortFloat64 } from '../engine/radix';
import { tornado } from '../engine/sensitivity';
import { quantileSorted } from '../engine/stats';
import type { Model } from '../engine/types';
import type { ProbeMsg, SimRequest, SimResponse } from './protocol';

/** Target wall time for interactive previews (one frame of headroom). */
const PREVIEW_BUDGET_MS = 14;
/** Measured cost per (path × month × node), refined after every run. */
let costPerUnit = 0;

function units(m: Model, paths: number): number {
  return paths * m.horizon * Math.max(1, m.nodes.length);
}

function previewPaths(m: Model, b: Model | null, requested: number): number {
  if (costPerUnit === 0) return requested;
  const perPath = costPerUnit * m.horizon * m.nodes.length * (b ? 2 : 1);
  const fit = Math.floor(PREVIEW_BUDGET_MS / perPath);
  // CRN makes the first k paths a subset of the full run, so previews converge without reshuffling.
  return Math.max(400, Math.min(requested, fit - (fit % 50)));
}

/** Pure request handler shared by the Web Worker and the main-thread fallback. */
export function handle(req: SimRequest, post: (msg: SimResponse) => void): void {
  const t0 = now();
  try {
    switch (req.kind) {
      case 'main': {
        const paths = req.quality === 'preview' ? previewPaths(req.a, req.b, req.config.paths) : req.config.paths;
        const config = { ...req.config, paths };
        const recA = recordSet(req.a);
        const rawA = run(req.a, config, { record: recA, overlays: req.overlays });
        const a = summarize(req.a, rawA);
        let b = null;
        let diff = null;
        const diagnostics = [...rawA.diagnostics];
        if (req.b) {
          const rawB = run(req.b, config, { record: recordSet(req.b), overlays: req.overlays });
          b = summarize(req.b, rawB);
          diagnostics.push(...rawB.diagnostics);
          const slug = req.b.outputs.primary === req.a.outputs.primary ? req.a.outputs.primary : null;
          // Reported from the active scenario's point of view: P(A > B), Δ = A − B.
          if (slug && rawB.series.has(slug)) diff = pairedDiff(rawB, rawA, slug, req.a.outputs.cash);
        }
        const ms = now() - t0;
        const u = units(req.a, paths) * (req.b ? 2 : 1);
        const sample = ms / u;
        costPerUnit = costPerUnit === 0 ? sample : costPerUnit * 0.7 + sample * 0.3;
        a.elapsedMs = ms;
        post({ kind: 'main', id: req.id, a, b, diff, diagnostics, quality: req.quality, paths, ms });
        return;
      }
      case 'decision': {
        const rec = recordSet(req.model);
        const rawA = run(req.model, req.config, { record: rec, overlays: req.overlays });
        const rawB = run(req.model, req.config, { record: rec, overlays: [...req.overlays, ...req.extra] });
        post({
          kind: 'decision',
          id: req.id,
          base: summarize(req.model, rawA, 0, true),
          withDecision: summarize(req.model, rawB, 0, true),
          diff: pairedDiff(rawA, rawB, req.model.outputs.primary, req.model.outputs.cash),
          ms: now() - t0,
        });
        return;
      }
      case 'tornado': {
        const result = tornado(req.model, { ...req.config, paths: Math.min(req.config.paths, 600) }, req.month, req.overlays);
        post({ kind: 'tornado', id: req.id, result, ms: now() - t0 });
        return;
      }
      case 'waterfall': {
        const w = waterfall(req.baseline, req.branch, { ...req.config, paths: Math.min(req.config.paths, 1000) }, req.overlays);
        post({ kind: 'waterfall', id: req.id, steps: w.steps, base: w.base, final: w.final, ms: now() - t0 });
        return;
      }
      case 'probe': {
        const N = Math.min(req.config.paths, 500);
        const slugs = req.model.nodes.map((n) => n.slug);
        const raw = run(req.model, { ...req.config, paths: N }, { record: slugs, overlays: req.overlays });
        const T = raw.T;
        const col = new Float64Array(N);
        const nodes: ProbeMsg['nodes'] = {};
        for (const [slug, series] of raw.series) {
          const p10 = new Float32Array(T + 1);
          const p50 = new Float32Array(T + 1);
          const p90 = new Float32Array(T + 1);
          for (let t = 0; t <= T; t++) {
            col.set(series.subarray(t * N, (t + 1) * N));
            const s = sortFloat64(col);
            p10[t] = quantileSorted(s, 0.1);
            p50[t] = quantileSorted(s, 0.5);
            p90[t] = quantileSorted(s, 0.9);
          }
          nodes[slug] = { p10, p50, p90 };
        }
        post({ kind: 'probe', id: req.id, nodes, ms: now() - t0 });
        return;
      }
    }
  } catch (e) {
    post({
      kind: 'error',
      id: req.id,
      request: req.kind,
      message: e instanceof Error ? e.message : String(e),
      diagnostics: e instanceof ModelError ? e.diagnostics : [],
    });
  }
}
