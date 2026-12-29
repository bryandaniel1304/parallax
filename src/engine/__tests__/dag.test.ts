import { describe, expect, it } from 'vitest';
import { buildGraph, dependents, findCycle, slugify, topoSort } from '../dag';
import type { ModelNode } from '../types';

let id = 0;
function node(slug: string, formula: string, extra: Partial<ModelNode> = {}): ModelNode {
  return { id: `n${id++}`, slug, name: slug, kind: 'Formula', formula, position: { x: 0, y: 0 }, ...extra };
}

describe('topological sort', () => {
  it('orders dependencies before dependents', () => {
    const deps: Record<string, string[]> = { a: [], b: ['a'], c: ['a', 'b'], d: ['c'] };
    const { order, cycle } = topoSort(['d', 'c', 'b', 'a'], (s) => deps[s]);
    expect(cycle).toBeNull();
    const pos = (s: string) => order.indexOf(s);
    expect(pos('a')).toBeLessThan(pos('b'));
    expect(pos('b')).toBeLessThan(pos('c'));
    expect(pos('c')).toBeLessThan(pos('d'));
  });

  it('is stable for independent nodes (declaration order)', () => {
    const { order } = topoSort(['x', 'y', 'z'], () => []);
    expect(order).toEqual(['x', 'y', 'z']);
  });

  it('reports a concrete cycle path', () => {
    const deps: Record<string, string[]> = { a: ['c'], b: ['a'], c: ['b'], d: [] };
    const { cycle } = topoSort(['a', 'b', 'c', 'd'], (s) => deps[s]);
    expect(cycle).not.toBeNull();
    const c = cycle as string[];
    expect(c[0]).toBe(c[c.length - 1]);
    expect(new Set(c)).toEqual(new Set(['a', 'b', 'c']));
    expect(c).not.toContain('d');
  });

  it('finds self-loops through findCycle', () => {
    expect(findCycle(['a'], () => ['a'])).toEqual(['a', 'a']);
  });
});

describe('buildGraph diagnostics', () => {
  it('builds edges and treats prev() as a lagged edge, not a cycle', () => {
    const g = buildGraph({
      nodes: [node('revenue', '1000'), node('cost', 'revenue * 0.4'), node('cash', 'prev(cash) + revenue - cost', { initial: 0 })],
    });
    expect(g.cycle).toBeNull();
    expect(g.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(g.nodes.get('cash')?.deps.sort()).toEqual(['cost', 'revenue']);
    expect(g.nodes.get('cash')?.lagged).toEqual(['cash']);
    expect(g.order.indexOf('revenue')).toBeLessThan(g.order.indexOf('cash'));
  });

  it('flags circular dependencies on every member with the path', () => {
    const g = buildGraph({ nodes: [node('a', 'b + 1'), node('b', 'c * 2'), node('c', 'a - 1'), node('ok', '1')] });
    expect(g.cycle).not.toBeNull();
    const msgs = g.diagnostics.filter((d) => /Circular/.test(d.message));
    expect(new Set(msgs.map((d) => d.slug))).toEqual(new Set(['a', 'b', 'c']));
    expect(msgs[0].message).toMatch(/→/);
    expect(msgs[0].message).toMatch(/prev\(\)/);
  });

  it('flags self reference, unknown refs, duplicates and parse errors with ranges', () => {
    const g = buildGraph({
      nodes: [node('a', 'a + 1'), node('b', 'ghost * 2'), node('c', '1'), node('c', '2'), node('d', '(1 + ')],
    });
    const by = (slug: string) => g.diagnostics.filter((d) => d.slug === slug).map((d) => d.message).join(' | ');
    expect(by('a')).toMatch(/refers to itself/);
    expect(by('b')).toMatch(/Unknown node "ghost"/);
    expect(g.diagnostics.find((d) => d.slug === 'b')?.range).toEqual([0, 5]);
    expect(by('c')).toMatch(/Duplicate/);
    expect(by('d')).toMatch(/end of formula/);
  });

  it('warns when draw is read without a distribution', () => {
    const g = buildGraph({ nodes: [node('x', 'draw * 2')] });
    expect(g.diagnostics).toEqual([expect.objectContaining({ slug: 'x', severity: 'warning' })]);
  });

  it('computes downstream dependents', () => {
    const g = buildGraph({ nodes: [node('a', '1'), node('b', 'a'), node('c', 'prev(b)'), node('d', '2')] });
    expect(dependents(g, 'a')).toEqual(new Set(['b', 'c']));
  });
});

describe('slugify', () => {
  it('produces valid identifiers', () => {
    expect(slugify('Monthly Revenue Growth')).toBe('monthly_revenue_growth');
    expect(slugify('2nd hire')).toBe('n_2nd_hire');
    expect(slugify('t')).toBe('t_node');
    expect(slugify('!!!')).toBe('node');
  });
});
