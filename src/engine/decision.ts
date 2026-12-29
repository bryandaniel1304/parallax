/**
 * Deterministic natural-language decision parser for the stress-tester.
 * "Hire contractor at $6k/mo for 6 months" → recurring −6,000 on cash for months 1–6.
 */
import type { Model, Overlay } from './types';

export type DecisionKind = 'expense' | 'income' | 'invest';
export type Cadence = 'once' | 'monthly' | 'yearly';

export interface ParsedDecision {
  text: string;
  kind: DecisionKind;
  amount: number;
  cadence: Cadence;
  start: number;
  /** Months the recurring flow lasts; null = until the horizon. */
  duration: number | null;
  summary: string;
  warnings: string[];
}

const AMOUNT_RE = /(-?\$?\s?\d[\d,]*(?:\.\d+)?)\s*(k|m|mm|b|thousand|million|grand)?\b/i;

export function parseAmount(raw: string): number | null {
  const m = raw.match(AMOUNT_RE);
  if (!m) return null;
  const base = Number(m[1].replace(/[$,\s]/g, ''));
  if (!Number.isFinite(base)) return null;
  const suf = (m[2] ?? '').toLowerCase();
  const mult = suf === 'k' || suf === 'thousand' || suf === 'grand' ? 1e3 : suf === 'm' || suf === 'mm' || suf === 'million' ? 1e6 : suf === 'b' ? 1e9 : 1;
  return Math.abs(base * mult);
}

const INCOME_WORDS = /\b(receive|get|earn|sell|win|raise|inherit|refund|bonus|income|revenue|grant|payout|land)\b/i;
const INVEST_WORDS = /\b(invest|buy (?:index|etf|stocks?|shares|bonds)|put .* into (?:the )?(?:market|portfolio|index)|lump sum)\b/i;

function durationMonths(text: string): number | null {
  const m = text.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(months?|mos?|years?|yrs?|weeks?|wks?)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  if (u.startsWith('y')) return Math.round(n * 12);
  if (u.startsWith('w')) return Math.max(1, Math.round((n * 12) / 52));
  return Math.round(n);
}

function startMonth(text: string): number {
  let m = text.match(/\b(?:starting|from|in|at)\s+month\s+(\d+)\b/i);
  if (m) return Math.max(1, Number(m[1]));
  m = text.match(/\bin\s+(\d+)\s*(months?|mos?|years?|yrs?)\b/i);
  if (m) return 1 + (m[2].toLowerCase().startsWith('y') ? Number(m[1]) * 12 : Number(m[1]));
  if (/\bnext year\b/i.test(text)) return 13;
  return 1;
}

function cadenceOf(text: string): { cadence: Cadence; perMonthFactor: number } {
  if (/(\/\s?(mo|month)\b|per\s+month|a\s+month|monthly|\bpm\b|each month|every month)/i.test(text)) return { cadence: 'monthly', perMonthFactor: 1 };
  if (/(\/\s?(wk|week)\b|per\s+week|a\s+week|weekly)/i.test(text)) return { cadence: 'monthly', perMonthFactor: 52 / 12 };
  if (/(\/\s?(yr|year)\b|per\s+year|a\s+year|annual(ly)?|yearly|each year|every year)/i.test(text)) return { cadence: 'yearly', perMonthFactor: 1 };
  return { cadence: 'once', perMonthFactor: 1 };
}

export function parseDecision(text: string): ParsedDecision | null {
  const clean = text.trim();
  if (!clean) return null;
  const amount = parseAmount(clean);
  if (amount === null || amount === 0) return null;
  const warnings: string[] = [];
  const kind: DecisionKind = INVEST_WORDS.test(clean) ? 'invest' : INCOME_WORDS.test(clean) ? 'income' : 'expense';
  const { cadence, perMonthFactor } = cadenceOf(clean);
  const duration = cadence === 'once' ? null : durationMonths(clean);
  if (cadence === 'once' && durationMonths(clean) !== null) warnings.push('A duration was given without a rate; treated as a one-off');
  const start = startMonth(clean);
  const amt = amount * perMonthFactor;
  const money = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`;
  const verb = kind === 'income' ? 'Inflow' : kind === 'invest' ? 'Move' : 'Outflow';
  const when = start === 1 ? 'from month 1' : `from month ${start}`;
  let summary: string;
  if (cadence === 'once') summary = `${verb} of ${money(amt)} in month ${start}${kind === 'invest' ? ' from cash into the portfolio' : ''}`;
  else if (cadence === 'yearly') summary = `${verb} of ${money(amt)} every 12 months ${when}${duration ? ` for ${duration} months` : ''}`;
  else summary = `${verb} of ${money(amt)}/mo ${when}${duration ? ` for ${duration} months` : ' until the horizon'}`;
  return { text: clean, kind, amount: amt, cadence, start, duration, summary, warnings };
}

/** Compile a parsed decision into overlays on the model's cash (and market) nodes. */
export function decisionOverlays(d: ParsedDecision, model: Model): { overlays: Overlay[]; warnings: string[] } {
  const warnings = [...d.warnings];
  const cash = model.outputs.cash;
  const T = model.horizon;
  const sign = d.kind === 'income' ? 1 : -1;
  const market = model.nodes.find((n) => n.tags?.includes('market') && n.initial !== undefined);
  const out: Overlay[] = [];
  const months: [number, number][] = [];
  if (d.start > T) warnings.push(`Starts after the ${T}-month horizon`);
  if (d.cadence === 'once') months.push([d.start, d.start]);
  else if (d.cadence === 'monthly') months.push([d.start, d.duration ? Math.min(T, d.start + d.duration - 1) : T]);
  else {
    const end = d.duration ? Math.min(T, d.start + d.duration - 1) : T;
    for (let m = d.start; m <= end; m += 12) months.push([m, m]);
  }
  months.forEach(([from, to], i) => {
    out.push({ id: `decision-${i}`, label: d.summary, target: { slugs: [cash] }, op: 'add', value: sign * d.amount, from, to });
    if (d.kind === 'invest') {
      if (market) out.push({ id: `decision-mkt-${i}`, label: d.summary, target: { slugs: [market.slug] }, op: 'add', value: d.amount, from, to });
    }
  });
  if (d.kind === 'invest' && !market) warnings.push('No market asset in this model; the investment is treated as spent');
  return { overlays: out, warnings };
}

export const DECISION_EXAMPLES = [
  'Buy $4,800 workstation',
  'Hire contractor at $6k/mo for 6 months',
  'Invest $25k lump sum',
  'Spend $1,200/mo on ads starting month 3',
  'Receive $40k grant in 6 months',
];
