import { buildGraph } from './dag';
import { fromNormal, monthlyShockProb } from './distributions';
import { run } from './monteCarlo';
import { quantileSorted } from './stats';
import type { Distribution, Model, Overlay, SimConfig } from './types';

export interface TornadoBar {
  slug: string;
  name: string;
  /** Median outcome at horizon with the input at its low setting. */
  low: number;
  high: number;
  lowLabel: string;
  highLabel: string;
  /** |high − low|, used for ranking. */
  swing: number;
}

export interface TornadoResult {
  base: number;
  month: number;
  bars: TornadoBar[];
}

const Z10 = -1.2815515655446004;

function fmt(x: number): string {
  const a = Math.abs(x);
  if (a >= 1e6) return `${(x / 1e6).toFixed(2)}m`;
  if (a >= 1e3) return `${(x / 1e3).toFixed(1)}k`;
  if (a >= 1) return x.toFixed(2);
  return x.toPrecision(3);
}

/**
 * One-at-a-time sensitivity. Every stochastic driver is pinned to its P10 and P90
 * (shocks: switched off vs. twice as likely) and every lever is moved ±20 % of its
 * range, while all other inputs keep their full distributions under shared CRN.
 */
export function tornado(model: Model, config: SimConfig, month: number, overlays: Overlay[] = []): TornadoResult {
  const m = Math.min(Math.max(1, month), model.horizon);
  const slug = model.outputs.primary;
  const graph = buildGraph(model);
  // Only inputs upstream of the outcome matter.
  const upstream = new Set<string>();
  const stack = [slug];
  while (stack.length) {
    const s = stack.pop() as string;
    const g = graph.nodes.get(s);
    for (const d of [...(g?.deps ?? []), ...(g?.lagged ?? [])]) {
      if (!upstream.has(d)) {
        upstream.add(d);
        stack.push(d);
      }
    }
  }
  const median = (mod: Model, pin?: Map<string, number>, distOverride?: Map<string, Distribution | null>): number => {
    const raw = run(mod, config, { record: [slug], pin, distOverride, overlays });
    const s = raw.series.get(slug) as Float64Array;
    const col = s.slice(m * raw.N, (m + 1) * raw.N).sort();
    return quantileSorted(col, 0.5);
  };

  const base = median(model);
  const bars: TornadoBar[] = [];
  for (const n of model.nodes) {
    if (!upstream.has(n.slug)) continue;
    if (n.dist && n.dist.type !== 'Fixed') {
      if (n.dist.type === 'Shock') {
        const off = median(model, undefined, new Map([[n.slug, null]]));
        const twice: Distribution = { ...n.dist, annualProb: Math.min(1, n.dist.annualProb * 2) };
        const hi = median(model, undefined, new Map([[n.slug, twice]]));
        bars.push({ slug: n.slug, name: n.name, low: off, high: hi, lowLabel: 'never', highLabel: `${(1 - Math.pow(1 - monthlyShockProb(twice.annualProb), 12)).toFixed(2)}/yr`, swing: Math.abs(hi - off) });
      } else {
        const lo = fromNormal(n.dist, Z10);
        const hi = fromNormal(n.dist, -Z10);
        const vlo = median(model, new Map([[n.slug, lo]]));
        const vhi = median(model, new Map([[n.slug, hi]]));
        bars.push({ slug: n.slug, name: n.name, low: vlo, high: vhi, lowLabel: `P10 ${fmt(lo)}`, highLabel: `P90 ${fmt(hi)}`, swing: Math.abs(vhi - vlo) });
      }
    } else if (n.kind === 'Lever' && n.lever) {
      const span = (n.lever.max - n.lever.min) * 0.2;
      const lo = Math.max(n.lever.min, n.lever.value - span);
      const hi = Math.min(n.lever.max, n.lever.value + span);
      const at = (v: number): Model => ({ ...model, nodes: model.nodes.map((x) => (x.slug === n.slug && x.lever ? { ...x, lever: { ...x.lever, value: v } } : x)) });
      const vlo = median(at(lo));
      const vhi = median(at(hi));
      bars.push({ slug: n.slug, name: n.name, low: vlo, high: vhi, lowLabel: fmt(lo), highLabel: fmt(hi), swing: Math.abs(vhi - vlo) });
    }
  }
  bars.sort((a, b) => b.swing - a.swing);
  return { base, month: m, bars };
}
