import type { LeverUnit } from '../engine/types';

export function money(x: number, opts: { compact?: boolean; sign?: boolean } = {}): string {
  if (!Number.isFinite(x)) return '—';
  const sign = opts.sign && x > 0 ? '+' : x < 0 ? '−' : '';
  const a = Math.abs(x);
  if (opts.compact !== false) {
    if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
    if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  }
  return `${sign}$${a.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function num(x: number, digits = 0): string {
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−');
}

export function pct(x: number, digits = 1, sign = false): string {
  if (!Number.isFinite(x)) return '—';
  const s = sign && x > 0 ? '+' : x < 0 ? '−' : '';
  return `${s}${Math.abs(x * 100).toFixed(digits)}%`;
}

export function months(x: number, horizon?: number): string {
  if (!Number.isFinite(x)) return '—';
  if (horizon !== undefined && x > horizon) return `>${horizon} mo`;
  return `${Math.round(x)} mo`;
}

export function compactNumber(x: number): string {
  if (x === 0) return '0';
  const a = Math.abs(x);
  const s = x < 0 ? '−' : '';
  if (a >= 1e9) return `${s}${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  if (a >= 1) return `${s}${a.toFixed(a >= 100 ? 0 : 1)}`;
  return `${s}${a.toPrecision(2)}`;
}

export function leverValue(v: number, unit: LeverUnit): string {
  switch (unit) {
    case '$':
      return money(v);
    case '%':
      return `${(v * 100).toFixed(v * 100 < 10 && v !== 0 ? 1 : 0)}%`;
    case 'mo':
      return `M${Math.round(v)}`;
    case 'x':
      return `${v.toFixed(2)}×`;
    case '#':
      return num(v);
  }
}

/** Format any node value: heuristically money when large. */
export function value(x: number): string {
  return Math.abs(x) >= 100 ? money(x) : Math.abs(x) >= 1 ? num(x, 1) : x.toPrecision(3);
}
