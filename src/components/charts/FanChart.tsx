import { useMemo, type PointerEvent } from 'react';
import type { Bands } from '../../engine/types';
import { compactNumber } from '../../lib/format';
import { monthLabel, monthOfStep } from '../../lib/months';
import { useSize } from '../../lib/useSize';

export interface FanSeries {
  bands: Bands;
  color: string;
  label: string;
}

export interface FanChartProps {
  series: FanSeries[];
  horizon: number;
  startMonth: string;
  height?: number;
  /** Observed points: t may be fractional or ≤ 0 (history before the opening balance). */
  actuals?: { t: number; value: number }[];
  /** First t to draw (negative to show history). */
  tFrom?: number;
  target?: { value: number; label: string } | null;
  scrub?: number | null;
  onScrub?: (t: number | null) => void;
  ariaLabel: string;
  dense?: boolean;
}

function niceTicks(min: number, max: number, count: number): number[] {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}

/** 2.5D probability fan (SVG). Also the WebGL fallback for the Horizon terrain. */
export function FanChart({ series, horizon, startMonth, height = 260, actuals = [], tFrom = 0, target, scrub, onScrub, ariaLabel, dense }: FanChartProps) {
  const [ref, size] = useSize<HTMLDivElement>();
  const W = Math.max(120, size.width);
  const H = height;
  const pad = { l: dense ? 44 : 52, r: 12, t: 10, b: 24 };

  const { lo, hi } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      for (let t = 0; t <= horizon; t++) {
        lo = Math.min(lo, s.bands.p10[t]);
        hi = Math.max(hi, s.bands.p90[t]);
      }
    }
    for (const a of actuals) {
      lo = Math.min(lo, a.value);
      hi = Math.max(hi, a.value);
    }
    if (target) hi = Math.max(hi, Math.min(target.value, hi * 1.6));
    if (!Number.isFinite(lo)) return { lo: 0, hi: 1 };
    if (lo > 0 && lo < hi * 0.35) lo = 0;
    const p = (hi - lo) * 0.08 || 1;
    return { lo: lo - (lo === 0 ? 0 : p), hi: hi + p };
  }, [series, horizon, actuals, target]);

  const x = (t: number) => pad.l + ((t - tFrom) / Math.max(1, horizon - tFrom)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);

  const area = (upper: Float64Array, lower: Float64Array) => {
    let d = '';
    for (let t = 0; t <= horizon; t++) d += `${t === 0 ? 'M' : 'L'}${x(t).toFixed(1)},${y(upper[t]).toFixed(1)}`;
    for (let t = horizon; t >= 0; t--) d += `L${x(t).toFixed(1)},${y(lower[t]).toFixed(1)}`;
    return `${d}Z`;
  };
  const line = (v: Float64Array) => {
    let d = '';
    for (let t = 0; t <= horizon; t++) d += `${t === 0 ? 'M' : 'L'}${x(t).toFixed(1)},${y(v[t]).toFixed(1)}`;
    return d;
  };

  const yTicks = niceTicks(lo, hi, dense ? 3 : 4);
  const step = horizon - tFrom > 60 ? 12 : horizon - tFrom > 24 ? 6 : 3;
  const xTicks: number[] = [];
  for (let t = Math.ceil(tFrom / step) * step; t <= horizon; t += step) xTicks.push(t);

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!onScrub) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = Math.round(tFrom + ((e.clientX - r.left - pad.l) / (W - pad.l - pad.r)) * (horizon - tFrom));
    onScrub(Math.max(0, Math.min(horizon, t)));
  };

  const morph = { transition: 'd 320ms cubic-bezier(.2,.8,.2,1)' };
  const s0 = scrub !== null && scrub !== undefined && scrub >= 0 && scrub <= horizon ? scrub : null;

  return (
    <div ref={ref} className="relative w-full" style={{ height: H }}>
      {size.width > 0 && (
        <svg width={W} height={H} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerLeave={() => onScrub?.(null)} className="block overflow-visible">
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--crimson)' : 'var(--line)'} strokeOpacity={v === 0 ? 0.55 : 1} strokeDasharray={v === 0 ? '3 3' : undefined} />
              <text x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end" className="fig" fontSize={10.5} fill={v === 0 ? 'var(--crimson)' : 'var(--ink-3)'}>
                {compactNumber(v)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} x={x(t)} y={H - 6} textAnchor="middle" className="fig" fontSize={10.5} fill="var(--ink-3)">
              {t === 0 ? 'Now' : monthLabel(monthOfStep(startMonth, t))}
            </text>
          ))}
          {target && target.value >= lo && target.value <= hi && (
            <g>
              <line x1={pad.l} x2={W - pad.r} y1={y(target.value)} y2={y(target.value)} stroke="var(--emerald)" strokeOpacity={0.6} strokeDasharray="1 4" strokeLinecap="round" />
              <text x={W - pad.r} y={y(target.value) - 5} textAnchor="end" fontSize={10.5} fill="var(--emerald)">
                {target.label}
              </text>
            </g>
          )}
          {series.map((s) => (
            <g key={s.label}>
              <path d={area(s.bands.p90, s.bands.p10)} fill={s.color} fillOpacity={series.length > 1 ? 0.08 : 0.1} style={morph} />
              <path d={area(s.bands.p75, s.bands.p25)} fill={s.color} fillOpacity={series.length > 1 ? 0.14 : 0.18} style={morph} />
              <path d={line(s.bands.p10)} fill="none" stroke={s.color} strokeOpacity={0.35} strokeWidth={1} strokeDasharray="2 3" style={morph} />
              <path d={line(s.bands.p50)} fill="none" stroke={s.color} strokeWidth={1.75} strokeLinejoin="round" style={morph} />
            </g>
          ))}
          {actuals.length > 0 && (
            <g>
              <path d={actuals.map((a, i) => `${i ? 'L' : 'M'}${x(a.t).toFixed(1)},${y(a.value).toFixed(1)}`).join('')} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
              {actuals.map((a) => (
                <circle key={a.t} cx={x(a.t)} cy={y(a.value)} r={3.2} fill="var(--base)" stroke="var(--ink)" strokeWidth={1.5} />
              ))}
            </g>
          )}
          {s0 !== null && (
            <g pointerEvents="none">
              <line x1={x(s0)} x2={x(s0)} y1={pad.t} y2={H - pad.b} stroke="var(--ink)" strokeOpacity={0.35} />
              {series.map((s) => (
                <circle key={s.label} cx={x(s0)} cy={y(s.bands.p50[s0])} r={3.5} fill={s.color} />
              ))}
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
