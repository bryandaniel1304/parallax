import type { Model, Overlay } from './types';

export type BlackSwanId = 'revenue-crash' | 'client-loss' | 'surprise-expense' | 'market-drawdown' | 'rate-spike';

export interface BlackSwan {
  id: BlackSwanId;
  name: string;
  detail: string;
  /** Builds overlays for a concrete model, using whichever semantic tags it carries. */
  build(model: Model): Overlay[];
}

function has(model: Model, tag: string): boolean {
  return model.nodes.some((n) => n.tags?.includes(tag));
}

export const BLACK_SWANS: readonly BlackSwan[] = [
  {
    id: 'revenue-crash',
    name: 'Revenue −40% for 6 mo',
    detail: 'Collected revenue falls 40% for months 1–6, then recovers.',
    build: (m) => [{ id: 'bs-rev', label: 'Revenue −40%', target: { tags: ['revenue-flow'] }, op: 'mul', value: 0.6, from: 1, to: Math.min(6, m.horizon) }],
  },
  {
    id: 'client-loss',
    name: 'Major client loss',
    detail: 'A quarter of recurring revenue disappears in month 2 and does not come back.',
    build: (m) =>
      has(m, 'revenue-stock')
        ? [{ id: 'bs-client', label: 'Client loss', target: { tags: ['revenue-stock'] }, op: 'mul', value: 0.75, from: 2, to: 2 }]
        : [{ id: 'bs-client', label: 'Income gap', target: { tags: ['revenue-flow'] }, op: 'mul', value: 0, from: 2, to: Math.min(5, m.horizon) }],
  },
  {
    id: 'surprise-expense',
    name: 'Unexpected $20k expense',
    detail: 'A one-off $20,000 cash hit in month 2.',
    build: (m) => [{ id: 'bs-exp', label: '$20k expense', target: { slugs: [m.outputs.cash] }, op: 'add', value: -20000, from: 2, to: 2 }],
  },
  {
    id: 'market-drawdown',
    name: 'Market −30% drawdown',
    detail: 'Market assets drop 30% in month 1; demand softens 10% for six months alongside it.',
    build: (m) => [
      { id: 'bs-mkt', label: 'Market −30%', target: { tags: ['market'] }, op: 'mul', value: 0.7, from: 1, to: 1 },
      { id: 'bs-mkt-rev', label: 'Demand −10%', target: { tags: ['revenue-flow'] }, op: 'mul', value: 0.9, from: 1, to: Math.min(6, m.horizon) },
    ],
  },
  {
    id: 'rate-spike',
    name: 'Rate spike',
    detail: 'Rates jump 3 points, market assets reprice −8%, and operating costs inflate 3%.',
    build: (m) => [
      { id: 'bs-rate', label: 'Rates +3pt', target: { tags: ['rate'] }, op: 'add', value: 0.03, from: 1, to: m.horizon },
      { id: 'bs-rate-mkt', label: 'Repricing −8%', target: { tags: ['market'] }, op: 'mul', value: 0.92, from: 1, to: 1 },
      { id: 'bs-rate-cost', label: 'Costs +3%', target: { tags: ['expense'] }, op: 'mul', value: 1.03, from: 1, to: m.horizon },
    ],
  },
];

export function blackSwanOverlays(ids: readonly BlackSwanId[], model: Model): Overlay[] {
  return BLACK_SWANS.filter((b) => ids.includes(b.id)).flatMap((b) => b.build(model));
}
