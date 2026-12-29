import { motion } from 'framer-motion';
import { useMemo } from 'react';
import { Odometer } from '../design/Odometer';
import { Button, ToggleSwitch } from '../design/primitives';
import { BLACK_SWANS, blackSwanOverlays } from '../engine/blackSwans';
import type { TornadoResult } from '../engine/sensitivity';
import type { SimSummary } from '../engine/types';
import { money, pct } from '../lib/format';
import { monthLabel, monthOfStep } from '../lib/months';
import { useActiveModel, useDebounced, useLatest } from '../store/hooks';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';
import { simClient } from '../workers/simClient';

export function StressView() {
  const model = useActiveModel();
  const swans = useStore((s) => s.swans);
  const toggleSwan = useStore((s) => s.toggleSwan);
  const clearSwans = useStore((s) => s.clearSwans);
  const sim = useStore((s) => s.doc.sim);
  const interacting = useStore((s) => s.interacting);
  const a = useSim((s) => s.a);

  const dModel = useDebounced(model, 240);
  const overlays = useMemo(() => blackSwanOverlays(swans, dModel), [swans, dModel]);

  /* Paired base vs. shocked run (same random futures). */
  const shock = useLatest(
    () =>
      interacting || !swans.length
        ? null
        : simClient()
            .request({ kind: 'decision', model: dModel, overlays: [], extra: overlays, config: sim })
            .then((r) => (r.kind === 'decision' ? r : null)),
    [dModel, overlays, sim, interacting, swans.length],
  );

  const tor = useLatest<TornadoResult | null>(
    () =>
      interacting
        ? null
        : simClient()
            .request({ kind: 'tornado', model: dModel, overlays, config: sim, month: dModel.horizon })
            .then((r) => (r.kind === 'tornado' ? r.result : null)),
    [dModel, overlays, sim, interacting],
  );

  const T = model.horizon;
  const base = swans.length ? (shock.data?.base ?? null) : a;
  const hit = swans.length ? (shock.data?.withDecision ?? null) : null;
  const survBase = base ? 1 - base.insolvency[base.horizon] : null;
  const survHit = hit ? 1 - hit.insolvency[hit.horizon] : null;
  const primaryName = model.nodes.find((n) => n.slug === model.outputs.primary)?.name ?? 'Outcome';

  return (
    <div className="scroll-quiet grid h-full min-h-0 auto-rows-max gap-2 overflow-y-auto p-2 pt-0 lg:auto-rows-auto lg:grid-cols-[400px_minmax(0,1fr)] lg:gap-3 lg:overflow-hidden lg:p-3 lg:pt-0">
      <aside aria-label="Black swans" className="slab scroll-quiet flex min-h-0 flex-col rounded-2xl lg:overflow-y-auto">
        <div className="px-4 pb-3 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold text-ink">Stress Lab</h1>
            {swans.length > 0 && (
              <Button size="sm" tone="ghost" onClick={clearSwans}>
                Clear all
              </Button>
            )}
          </div>
          <p className="mt-1 text-[12.5px] leading-snug text-ink-2">Inject tail events into every simulated future. They apply across all workspaces until you switch them off.</p>
        </div>

        <div className="hairline-t hairline-b px-4 py-4">
          <div className="text-[12px] text-ink-2">Survival through {monthLabel(monthOfStep(model.startMonth, T))}</div>
          <div className="mt-2 flex items-baseline gap-3">
            {survBase !== null ? <Odometer text={pct(survBase, 1)} className={`text-[30px] font-medium ${swans.length ? 'text-ink-3' : survBase < 0.8 ? 'text-crimson' : 'text-emerald'}`} /> : <span className="fig text-[30px] text-ink-3">—</span>}
            {swans.length > 0 && (
              <>
                <span className="text-ink-3" aria-hidden="true">
                  →
                </span>
                {survHit !== null ? <Odometer text={pct(survHit, 1)} className={`text-[30px] font-medium ${survHit < 0.8 ? 'text-crimson' : survHit < 0.95 ? 'text-amber' : 'text-emerald'}`} /> : <span className="fig text-[14px] text-ink-3">running…</span>}
              </>
            )}
          </div>
          {swans.length > 0 && hit && base && (
            <dl className="fig mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
              <dt className="text-ink-3">Safe runway (P10)</dt>
              <dd className="text-right text-ink">
                {runwayText(base)} → {runwayText(hit)}
              </dd>
              <dt className="text-ink-3">Median {primaryName.toLowerCase()}</dt>
              <dd className="text-right text-ink">{money(hit.primary.p50[T] - base.primary.p50[T], { sign: true })}</dd>
              <dt className="text-ink-3">P10 downside</dt>
              <dd className="text-right text-crimson">{money(hit.primary.p10[T])}</dd>
            </dl>
          )}
          {base && <SurvivalCurve base={base} hit={hit} />}
        </div>

        <div className="space-y-2 p-3">
          {BLACK_SWANS.map((b) => (
            <ToggleSwitch key={b.id} on={swans.includes(b.id)} onChange={() => toggleSwan(b.id)} label={b.name} detail={b.detail} />
          ))}
        </div>
      </aside>

      <div className="flex min-h-0 flex-col gap-2 lg:gap-3 lg:overflow-y-auto scroll-quiet">
        <section aria-label="Tornado sensitivity" className="slab rounded-2xl p-4">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">What swings the median {primaryName.toLowerCase()} most</h2>
            <span className="text-[12px] text-ink-3">{tor.loading ? 'Recomputing…' : 'Each input moved alone, everything else held'}</span>
          </div>
          <p className="mb-4 text-[12px] text-ink-3">Uncertain inputs are pinned to their P10 and P90; shocks switched off or doubled; levers moved ±20% of their range.</p>
          {tor.data ? <Tornado result={tor.data} /> : <div className="h-40" />}
        </section>

        {a && a.attribution.length > 0 && (
          <section aria-label="Variance attribution" className="slab rounded-2xl p-4">
            <h2 className="text-[14px] font-semibold text-ink">Where the uncertainty comes from</h2>
            <p className="mb-3 mt-0.5 text-[12px] text-ink-3">Share of the spread in outcomes explained by each random driver (rank correlation, squared and normalised).</p>
            <ul className="space-y-2">
              {a.attribution.slice(0, 8).map((d) => (
                <li key={d.slug} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_64px] items-center gap-3 text-[12.5px]">
                  <span className="truncate text-ink-2">{d.name}</span>
                  <div className="well h-2 overflow-hidden rounded-full">
                    <motion.div className="h-full rounded-full bg-signal" initial={false} animate={{ width: `${Math.max(1, d.share * 100)}%` }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} />
                  </div>
                  <span className="fig text-right text-ink">{pct(d.share, 0)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function runwayText(s: SimSummary): string {
  return s.runway.p10 > s.horizon ? `>${s.horizon} mo` : `${Math.round(s.runway.p10)} mo`;
}

function SurvivalCurve({ base, hit }: { base: SimSummary; hit: SimSummary | null }) {
  const T = base.horizon;
  const W = 352;
  const H = 64;
  const line = (s: SimSummary) => {
    let d = '';
    for (let t = 0; t <= T; t++) d += `${t ? 'L' : 'M'}${((t / T) * W).toFixed(1)},${(2 + s.insolvency[t] * (H - 4)).toFixed(1)}`;
    return d;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 block h-16 w-full" role="img" aria-label="Survival probability over time">
      <line x1={0} x2={W} y1={2} y2={2} stroke="var(--line)" />
      <line x1={0} x2={W} y1={H - 2} y2={H - 2} stroke="var(--line)" />
      <path d={line(base)} fill="none" stroke={hit ? 'var(--ink-3)' : 'var(--emerald)'} strokeWidth={1.5} strokeDasharray={hit ? '3 3' : undefined} style={{ transition: 'd 300ms ease' }} />
      {hit && <path d={line(hit)} fill="none" stroke="var(--crimson)" strokeWidth={1.75} style={{ transition: 'd 300ms ease' }} />}
    </svg>
  );
}

function Tornado({ result }: { result: TornadoResult }) {
  const bars = result.bars.slice(0, 10);
  if (!bars.length) return <p className="text-[12.5px] text-ink-3">No uncertain inputs or levers to test.</p>;
  let lo = result.base;
  let hi = result.base;
  for (const b of bars) {
    lo = Math.min(lo, b.low, b.high);
    hi = Math.max(hi, b.low, b.high);
  }
  const pad = (hi - lo) * 0.04 || 1;
  lo -= pad;
  hi += pad;
  const x = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const cx = x(result.base);
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-x-3 text-[12px] text-ink-3">
        <span />
        <div className="relative h-5">
          <span className="fig absolute -translate-x-1/2 whitespace-nowrap text-ink-2" style={{ left: `${cx}%` }}>
            Median {money(result.base)}
          </span>
        </div>
      </div>
      <ul className="space-y-1">
        {bars.map((b) => {
          const down = Math.min(b.low, b.high);
          const up = Math.max(b.low, b.high);
          const downLabel = b.low <= b.high ? b.lowLabel : b.highLabel;
          const upLabel = b.low <= b.high ? b.highLabel : b.lowLabel;
          return (
            <li key={b.slug} className="grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] items-center gap-x-3">
              <span className="truncate text-[12.5px] text-ink-2" title={b.name}>
                {b.name}
              </span>
              <div className="group relative h-8" role="img" aria-label={`${b.name}: ${downLabel} gives ${money(down)}, ${upLabel} gives ${money(up)}`}>
                <div className="absolute inset-y-0 w-px bg-[var(--line-strong)]" style={{ left: `${cx}%` }} />
                <motion.div className="absolute top-1.5 h-5 rounded-l-[5px] bg-crimson" initial={false} animate={{ left: `${x(down)}%`, width: `${Math.max(0.3, cx - x(down))}%` }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} style={{ opacity: 0.82 }} />
                <motion.div className="absolute top-1.5 h-5 rounded-r-[5px] bg-emerald" initial={false} animate={{ left: `${cx}%`, width: `${Math.max(0.3, x(up) - cx)}%` }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} style={{ opacity: 0.82 }} />
                <span className="fig pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap pr-1.5 text-[12px] text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" style={{ right: `${100 - x(down)}%` }}>
                  {downLabel} · {money(down)}
                </span>
                <span className="fig pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-1.5 text-[12px] text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" style={{ left: `${x(up)}%` }}>
                  {upLabel} · {money(up)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex gap-4 text-[12px] text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-crimson" /> Setting that lowers the outcome
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-emerald" /> Setting that raises it
        </span>
        <span>Hover a bar for values</span>
      </div>
    </div>
  );
}
