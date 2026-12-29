import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { FanChart } from '../components/charts/FanChart';
import { Dial } from '../design/Dial';
import { Fader } from '../design/Fader';
import { Odometer } from '../design/Odometer';
import { Segmented } from '../design/primitives';
import { useThemeColors, type ThemeColors } from '../design/useThemeColors';
import { BASELINE_ID, type Model, type SimSummary } from '../engine/types';
import { leverValue, money, num, pct } from '../lib/format';
import { monthLabel, monthOfStep } from '../lib/months';
import { SceneBoundary } from '../scene/SceneBoundary';
import { hasWebGL2 } from '../scene/webgl';
import { factoryLevers, useActiveModel, useScenarioMeta } from '../store/hooks';
import type { CameraPreset } from '../store/types';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';
import { WORLD_BUILDERS } from '../store/worlds';

const HorizonScene = lazy(() => import('../scene/HorizonScene'));

export function resolveColor(c: string, colors: ThemeColors): string {
  if (c.startsWith('var(--signal')) return colors.signal;
  if (c.startsWith('var(')) return colors.ink;
  return c;
}

const CAMERAS: { value: CameraPreset; label: string }[] = [
  { value: 'isometric', label: 'Isometric' },
  { value: 'side', label: 'Side' },
  { value: 'top', label: 'Top' },
  { value: 'split', label: 'Split' },
];

export function HorizonView() {
  const a = useSim((s) => s.a);
  const b = useSim((s) => s.b);
  const model = useActiveModel();
  const meta = useScenarioMeta();
  const camera = useStore((s) => s.camera);
  const setCamera = useStore((s) => s.setCamera);
  const scrub = useStore((s) => s.scrub);
  const setScrub = useStore((s) => s.setScrub);
  const colors = useThemeColors();
  const [webgl] = useState(hasWebGL2);
  const primary = model.nodes.find((n) => n.slug === model.outputs.primary);

  const fallback = a ? (
    <div className="flex h-full flex-col justify-end px-4 pb-2 pt-2">
      <FanChart
        series={[{ bands: a.primary, color: resolveColor(meta.a.color, colors), label: meta.a.name }, ...(b && meta.b ? [{ bands: b.primary, color: resolveColor(meta.b.color, colors), label: meta.b.name }] : [])]}
        horizon={a.horizon}
        startMonth={model.startMonth}
        height={320}
        scrub={scrub}
        onScrub={setScrub}
        target={model.outputs.target && model.outputs.target.slug === model.outputs.primary ? { value: model.outputs.target.value, label: model.outputs.target.label } : null}
        ariaLabel={`${primary?.name ?? 'Primary metric'} probability fan`}
      />
    </div>
  ) : null;

  return (
    <div className="scroll-quiet grid h-full min-h-0 grid-rows-[60svh_max-content_max-content] gap-2 overflow-y-auto p-2 pt-0 lg:grid-cols-[minmax(0,1fr)_288px] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-3 lg:overflow-hidden lg:p-3 lg:pt-0">
      {/* Terrain */}
      <section aria-label="Probability terrain" className="slab flex min-h-0 flex-col overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-start justify-between gap-2 px-4 pb-1 pt-3">
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold text-ink">{primary?.name ?? 'Outcome'} terrain</h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-2">
              <Legend color={meta.a.color} label={meta.a.name} />
              {meta.b && b && <Legend color={meta.b.color} label={meta.b.name} dashed />}
              <span className="text-ink-3">Depth runs P5 (front) to P95 (back)</span>
            </p>
          </div>
          <Segmented label="Camera" value={camera} options={CAMERAS.filter((c) => c.value !== 'split' || !!b)} onChange={setCamera} />
        </div>
        <div className="relative min-h-0 flex-1">
          {!a ? (
            <TerrainLoading />
          ) : webgl ? (
            <SceneBoundary fallback={fallback}>
              <Suspense fallback={<TerrainLoading />}>
                <HorizonScene
                  a={a}
                  b={b}
                  accentA={resolveColor(meta.a.color, colors)}
                  accentB={meta.b ? resolveColor(meta.b.color, colors) : colors.amber}
                  camera={camera}
                  scrub={scrub}
                  onScrub={setScrub}
                  startMonth={model.startMonth}
                  colors={colors}
                />
              </Suspense>
            </SceneBoundary>
          ) : (
            fallback
          )}
        </div>
        {a && <ScrubBar a={a} startMonth={model.startMonth} scrub={scrub} onScrub={setScrub} />}
      </section>

      {/* KPI rail */}
      <KpiRail a={a} model={model} />

      {/* Lever deck */}
      <LeverDeck model={model} />
    </div>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="6" aria-hidden="true">
        <line x1="1" y1="3" x2="15" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '3 2' : undefined} strokeLinecap="round" />
      </svg>
      {label}
    </span>
  );
}

function TerrainLoading() {
  return (
    <div className="engraved flex h-full items-center justify-center">
      <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-signal" />
        Sampling trajectories…
      </div>
    </div>
  );
}

function ScrubBar({ a, startMonth, scrub, onScrub }: { a: SimSummary; startMonth: string; scrub: number | null; onScrub: (t: number | null) => void }) {
  const T = a.horizon;
  const t = scrub ?? T;
  return (
    <div className="flex items-center gap-3 px-3 pb-3 pt-1">
      <label className="well flex min-w-0 flex-1 items-center gap-3 rounded-full px-3 py-1">
        <span className="shrink-0 text-[12px] text-ink-2">Time</span>
        <input
          type="range"
          min={0}
          max={T}
          step={1}
          value={t}
          onChange={(e) => onScrub(Number(e.target.value))}
          aria-label="Scrub month"
          aria-valuetext={t === 0 ? 'Opening balance' : monthLabel(monthOfStep(startMonth, t))}
          className="h-6 min-w-0 flex-1 accent-[var(--signal)] pointer-coarse:h-10"
        />
        <span className="fig w-[58px] shrink-0 text-right text-[12px] text-ink">{t === 0 ? 'Now' : monthLabel(monthOfStep(startMonth, t))}</span>
      </label>
      {scrub !== null && (
        <button type="button" onClick={() => onScrub(null)} className="h-9 shrink-0 rounded-full px-3 text-[12px] text-ink-2 hover:bg-[var(--line)] hover:text-ink">
          Clear
        </button>
      )}
    </div>
  );
}

function KpiRail({ a, model }: { a: SimSummary | null; model: Model }) {
  const diff = useSim((s) => s.diff);
  const meta = useScenarioMeta();
  const scrub = useStore((s) => s.scrub);
  if (!a)
    return (
      <aside aria-label="Key figures" className="slab hidden rounded-2xl lg:row-span-1 lg:block">
        <div className="p-4 text-[12.5px] text-ink-3">Waiting for the first run…</div>
      </aside>
    );
  const T = a.horizon;
  const t = scrub ?? T;
  const when = t === 0 ? 'today' : `in ${monthLabel(monthOfStep(model.startMonth, t))}`;
  const primaryName = model.nodes.find((n) => n.slug === model.outputs.primary)?.name ?? 'Outcome';
  const survival = 1 - a.insolvency[t];
  const runway = a.runway;
  const runwayText = (v: number) => (v > T ? `>${T}` : num(v));
  const target = model.outputs.target;
  const last = diff ? diff.checkpoints.length - 1 : -1;

  return (
    <aside aria-label="Key figures" className="slab scroll-quiet flex gap-5 overflow-x-auto rounded-2xl p-4 lg:flex-col lg:gap-0 lg:overflow-y-auto lg:overflow-x-hidden">
      <Kpi label={`Median ${primaryName.toLowerCase()} ${when}`} sub={`P10 ${money(a.primary.p10[t])} · P90 ${money(a.primary.p90[t])}`}>
        <Odometer text={money(a.primary.p50[t])} className="text-[30px] font-medium tracking-tight text-ink" />
      </Kpi>
      <Kpi label={`Survival ${t === 0 ? 'today' : `through ${monthLabel(monthOfStep(model.startMonth, t))}`}`} sub="Paths where cash never drops below $0">
        <Odometer text={pct(survival, 1)} className={`text-[24px] font-medium ${survival < 0.8 ? 'text-crimson' : survival < 0.95 ? 'text-amber' : 'text-emerald'}`} />
      </Kpi>
      <Kpi label="Safe runway (P10)" sub={`Median ${runwayText(runway.p50)} mo · ${pct(runway.pNever, 0)} never run out`}>
        <span className="text-[24px] font-medium text-ink">
          <Odometer text={runwayText(runway.p10)} />
          <span className="ml-1 text-[13px] text-ink-3">mo</span>
        </span>
      </Kpi>
      {target && a.target && (
        <Kpi label={`Chance to reach ${target.label}`} sub={a.target.pNever < 1 ? `Median arrival ${a.target.p50 > T ? 'after horizon' : monthLabel(monthOfStep(model.startMonth, Math.round(a.target.p50)))}` : 'Not reached on any path'}>
          <Odometer text={pct(1 - a.target.pNever, 0)} className="text-[24px] font-medium text-signal" />
        </Kpi>
      )}
      {diff && meta.b && last >= 0 && (
        <Kpi label={`Beats ${meta.b.name} at month ${diff.checkpoints[last]}`} sub={`Δ median ${money(diff.dMedian[last], { sign: true })} · Δ P10 ${money(diff.dP10[last], { sign: true })}`}>
          <Odometer text={pct(diff.winRate[last], 0)} className="text-[24px] font-medium" />
        </Kpi>
      )}
    </aside>
  );
}

function Kpi({ label, sub, children }: { label: string; sub: string; children: ReactNode }) {
  return (
    <div className="min-w-[200px] shrink-0 lg:min-w-0 lg:border-b lg:border-[var(--line)] lg:py-3.5 lg:first:pt-0 lg:last:border-0">
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className="mt-1.5 leading-none">{children}</div>
      <div className="fig mt-1.5 text-[12px] text-ink-3">{sub}</div>
    </div>
  );
}

function LeverDeck({ model }: { model: Model }) {
  const doc = useStore((s) => s.doc);
  const activeId = useStore((s) => s.activeBranchId);
  const setLever = useStore((s) => s.setLever);
  const setSim = useStore((s) => s.setSim);
  const setHorizon = useStore((s) => s.setHorizon);
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const setView = useStore((s) => s.setView);
  const meta = useScenarioMeta();
  const factory = factoryLevers(doc.world);
  const factoryHorizon = useMemo(() => WORLD_BUILDERS[doc.world]().model.horizon, [doc.world]);

  const levers = useMemo(() => {
    const all = model.nodes.filter((n) => n.lever);
    const pinned = all.filter((n) => n.lever?.pinned);
    return (pinned.length ? pinned : all).slice(0, 6);
  }, [model]);
  const baseNodes = useMemo(() => new Map(doc.baseline.nodes.map((n) => [n.slug, n])), [doc.baseline]);
  const onBranch = activeId !== BASELINE_ID;

  return (
    <section aria-label="Lever deck" className="slab scroll-quiet flex items-stretch gap-1 overflow-x-auto rounded-2xl px-3 py-3 lg:col-span-2">
      <div className="flex shrink-0 flex-col justify-between pr-3">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">Levers</h2>
          <p className="mt-0.5 max-w-[150px] text-[12px] leading-snug text-ink-3">
            Editing <span style={{ color: meta.a.color }}>{meta.a.name}</span>. Drag, or Shift-drag for fine control.
          </p>
        </div>
        <button type="button" onClick={() => setView('causal')} className="mt-2 h-8 self-start rounded-md text-[12px] text-ink-2 underline decoration-[var(--line-strong)] underline-offset-4 hover:text-ink">
          Pin other levers
        </button>
      </div>
      {levers.length === 0 && <p className="self-center px-4 text-[12.5px] text-ink-3">This model has no levers yet. Add a Lever node in Causal.</p>}
      {levers.map((n) => {
        const spec = n.lever;
        if (!spec) return null;
        const ref = onBranch ? (baseNodes.get(n.slug)?.lever?.value ?? spec.value) : (factory.get(n.slug) ?? spec.value);
        return (
          <div key={n.slug} className="flex w-[92px] shrink-0 justify-center">
            <Fader
              label={n.name}
              value={spec.value}
              min={spec.min}
              max={spec.max}
              step={spec.step}
              defaultValue={ref}
              format={(v) => leverValue(v, spec.unit)}
              onChange={(v) => setLever(n.slug, v)}
              onGestureStart={beginGesture}
              onGestureEnd={endGesture}
              modified={Math.abs(spec.value - ref) > spec.step / 2}
              accent={onBranch ? meta.a.color : 'var(--amber)'}
            />
          </div>
        );
      })}
      <div className="mx-2 w-px shrink-0 self-stretch bg-[var(--line)]" aria-hidden="true" />
      <div className="flex shrink-0 items-center gap-4 px-1">
        <Dial
          label="Paths"
          value={doc.sim.paths}
          min={500}
          max={10000}
          step={500}
          defaultValue={2000}
          format={(v) => num(v)}
          onChange={(v) => setSim({ paths: v })}
          onGestureStart={beginGesture}
          onGestureEnd={endGesture}
        />
        <Dial
          label="Horizon"
          value={doc.baseline.horizon}
          min={12}
          max={120}
          step={6}
          defaultValue={factoryHorizon}
          format={(v) => `${v} mo`}
          onChange={setHorizon}
          onGestureStart={beginGesture}
          onGestureEnd={endGesture}
        />
      </div>
    </section>
  );
}
