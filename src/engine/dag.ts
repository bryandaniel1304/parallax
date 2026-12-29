import { BUILTIN_IDENTS, collectRefs, tryParse, type Expr } from './parser';
import type { Diagnostic, Model, ModelNode } from './types';

export interface GraphNode {
  slug: string;
  /** Same-step dependencies (DAG edges). */
  deps: string[];
  /** prev() dependencies (lagged; never part of a cycle). */
  lagged: string[];
  expr: Expr | null;
}

export interface Graph {
  nodes: Map<string, GraphNode>;
  /** Topological evaluation order (only valid when `cycle` is null). */
  order: string[];
  cycle: string[] | null;
  diagnostics: Diagnostic[];
}

export const SLUG_RE = /^[a-z_][a-z0-9_]*$/;

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = s.length === 0 ? 'node' : /^[0-9]/.test(s) ? `n_${s}` : s;
  return BUILTIN_IDENTS.has(base) ? `${base}_node` : base;
}

/** Formula actually evaluated for a node (empty formula = draw / lever value). */
export function effectiveFormula(node: ModelNode): string {
  const f = node.formula.trim();
  if (f.length > 0) return f;
  if (node.kind === 'Lever' && !node.dist) return String(node.lever?.value ?? 0);
  return node.dist ? 'draw' : '0';
}

/**
 * Kahn topological sort over same-step edges. Returns `null` order on cycle.
 * Dependencies are evaluated before dependents.
 */
export function topoSort(slugs: string[], depsOf: (slug: string) => string[]): { order: string[]; cycle: string[] | null } {
  const indeg = new Map<string, number>();
  const out = new Map<string, string[]>();
  for (const s of slugs) {
    indeg.set(s, 0);
    out.set(s, []);
  }
  for (const s of slugs) {
    for (const d of depsOf(s)) {
      if (!indeg.has(d)) continue;
      indeg.set(s, (indeg.get(s) ?? 0) + 1);
      out.get(d)?.push(s);
    }
  }
  // Stable: seed queue in declaration order.
  const queue: string[] = slugs.filter((s) => indeg.get(s) === 0);
  const order: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const s = queue[head++];
    order.push(s);
    for (const m of out.get(s) ?? []) {
      const v = (indeg.get(m) ?? 0) - 1;
      indeg.set(m, v);
      if (v === 0) queue.push(m);
    }
  }
  if (order.length === slugs.length) return { order, cycle: null };
  const remaining = slugs.filter((s) => (indeg.get(s) ?? 0) > 0);
  return { order, cycle: findCycle(remaining, depsOf) };
}

/** DFS for one concrete cycle among `candidates`; returns path [a, b, …, a]. */
export function findCycle(candidates: string[], depsOf: (slug: string) => string[]): string[] {
  const set = new Set(candidates);
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let found: string[] | null = null;
  const visit = (s: string): void => {
    if (found) return;
    state.set(s, 1);
    stack.push(s);
    for (const d of depsOf(s)) {
      if (!set.has(d) || found) continue;
      const st = state.get(d) ?? 0;
      if (st === 1) {
        const i = stack.indexOf(d);
        found = [...stack.slice(i), d];
        return;
      }
      if (st === 0) visit(d);
    }
    stack.pop();
    state.set(s, 2);
  };
  for (const s of candidates) {
    if ((state.get(s) ?? 0) === 0) visit(s);
    if (found) break;
  }
  // Report the cycle in dependency-flow order (a feeds b feeds … feeds a).
  return found ? [...(found as string[])].reverse() : candidates.slice(0, 1);
}

export function buildGraph(model: Pick<Model, 'nodes'>): Graph {
  const diagnostics: Diagnostic[] = [];
  const nodes = new Map<string, GraphNode>();
  const known = new Set<string>();

  for (const n of model.nodes) {
    if (!SLUG_RE.test(n.slug)) {
      diagnostics.push({ slug: n.slug, severity: 'error', message: `"${n.slug}" is not a valid name: use lowercase letters, digits and _` });
    } else if (BUILTIN_IDENTS.has(n.slug)) {
      diagnostics.push({ slug: n.slug, severity: 'error', message: `"${n.slug}" is reserved` });
    } else if (known.has(n.slug)) {
      diagnostics.push({ slug: n.slug, severity: 'error', message: `Duplicate name "${n.slug}"` });
    }
    known.add(n.slug);
  }

  for (const n of model.nodes) {
    const src = effectiveFormula(n);
    const parsed = tryParse(src);
    if (!parsed.ok) {
      const userWrote = n.formula.trim().length > 0;
      diagnostics.push({
        slug: n.slug,
        severity: 'error',
        message: parsed.error.message,
        range: userWrote ? [parsed.error.start, parsed.error.end] : undefined,
      });
      nodes.set(n.slug, { slug: n.slug, deps: [], lagged: [], expr: null });
      continue;
    }
    const refs = collectRefs(parsed.expr);
    const deps = new Set<string>();
    const lagged = new Set<string>();
    for (const r of refs) {
      if (!known.has(r.name)) {
        diagnostics.push({ slug: n.slug, severity: 'error', message: `Unknown node "${r.name}"`, range: [r.start, r.end] });
        continue;
      }
      if (r.lagged) lagged.add(r.name);
      else if (r.name === n.slug) {
        diagnostics.push({ slug: n.slug, severity: 'error', message: `"${n.slug}" refers to itself; use prev(${n.slug}) for last month`, range: [r.start, r.end] });
      } else deps.add(r.name);
    }
    // `draw` without a distribution evaluates to 0: warn, since it is almost always a mistake.
    if (!n.dist && /\bdraw\b/.test(src)) {
      diagnostics.push({ slug: n.slug, severity: 'warning', message: '"draw" is 0 because this node has no distribution' });
    }
    nodes.set(n.slug, { slug: n.slug, deps: [...deps], lagged: [...lagged], expr: parsed.expr });
  }

  const slugs = model.nodes.map((n) => n.slug);
  const { order, cycle } = topoSort(slugs, (s) => nodes.get(s)?.deps ?? []);
  if (cycle) {
    const path = cycle.join(' → ');
    for (const s of new Set(cycle)) {
      diagnostics.push({ slug: s, severity: 'error', message: `Circular dependency: ${path}. Break it with prev().` });
    }
  }
  return { nodes, order, cycle, diagnostics };
}

/** Downstream closure: every node that (transitively, same-step or lagged) depends on `slug`. */
export function dependents(graph: Graph, slug: string): Set<string> {
  const rev = new Map<string, string[]>();
  for (const g of graph.nodes.values()) {
    for (const d of [...g.deps, ...g.lagged]) {
      const list = rev.get(d) ?? [];
      list.push(g.slug);
      rev.set(d, list);
    }
  }
  const seen = new Set<string>();
  const stack = [slug];
  while (stack.length) {
    const s = stack.pop() as string;
    for (const m of rev.get(s) ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        stack.push(m);
      }
    }
  }
  return seen;
}

export function hasErrors(diags: Diagnostic[]): boolean {
  return diags.some((d) => d.severity === 'error');
}
