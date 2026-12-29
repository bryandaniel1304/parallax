import { motion } from 'framer-motion';
import { useMemo, useState, type ReactNode } from 'react';
import { FanChart } from '../components/charts/FanChart';
import { Fader } from '../design/Fader';
import { Icon } from '../design/icons';
import { Odometer } from '../design/Odometer';
import { Button, IconButton } from '../design/primitives';
import { useThemeColors } from '../design/useThemeColors';
import { describePatch, patchKey, type WaterfallStep } from '../engine/branches';
import { BASELINE_ID, type Branch, type Patch } from '../engine/types';
import { leverValue, money, months, pct } from '../lib/format';
import { useActiveModel, useDebounced, useLatest, useScenarioMeta, useSwanOverlays } from '../store/hooks';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';
import { simClient } from '../workers/simClient';
import { resolveColor } from './HorizonView';

interface Row {
  id: string;
  name: string;
  color: string;
  patches: number;
}

export function MultiverseView() {
  const doc = useStore((s) => s.doc);
  const activeId = useStore((s) => s.activeBranchId);
  const compareId = useStore((s) => s.compareBranchId);
  const setActive = useStore((s) => s.setActiveBranch);
  const setCompare = useStore((s) => s.setCompare);
  const fork = useStore((s) => s.fork);
  const renameBranch = useStore((s) => s.renameBranch);
  const deleteBranch = useStore((s) => s.deleteBranch);
  const a = useSim((s) => s.a);
  const b = useSim((s) => s.b);
  const diff = useSim((s) => s.diff);
  const meta = useScenarioMeta();
  const colors = useThemeColors();
  const model = useActiveModel();
  const [renaming, setRenaming] = useState<string | null>(null);

  const rows: Row[] = [{ id: BASELINE_ID, name: 'Baseline', color: 'var(--signal)', patches: 0 }, ...doc.branches.map((x) => ({ id: x.id, name: x.name, color: x.color, patches: x.patches.length }))];
  const branch = doc.branches.find((x) => x.id === activeId) ?? null;

  return (
    <div className="scroll-quiet grid h-full min-h-0 auto-rows-max gap-2 overflow-y-auto p-2 pt-0 lg:auto-rows-auto lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-3 lg:overflow-hidden lg:p-3 lg:pt-0">
      {/* Branch rack */}
      <aside aria-label="Scenarios" className="slab scroll-quiet flex min-h-0 flex-col rounded-2xl lg:overflow-y-auto">
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
          <h1 className="text-[15px] font-semibold text-ink">Multiverse</h1>
          <Button size="sm" onClick={() => fork()}>
            <Icon.Fork size={13} /> Fork
          </Button>
        </div>
        <p className="px-4 pb-3 text-[12px] leading-snug text-ink-3">Every scenario is replayed against the same random futures, so differences come from your choices, not luck.</p>
        <ul className="space-y-1.5 px-2">
          {rows.map((r) => {
            const editing = r.id === activeId;
            const comparing = r.id === compareId;
            return (
              <li key={r.id}>
                <motion.div layout className={`rounded-xl border p-2.5 transition-colors ${editing ? 'border-line-strong bg-elev shadow-[var(--shadow-1)]' : 'border-transparent hover:bg-[var(--line)]'}`}>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color, boxShadow: editing ? `0 0 10px ${r.color}` : undefined }} aria-hidden="true" />
                    {renaming === r.id ? (
                      <input
                        autoFocus
                        aria-label="Branch name"
                        defaultValue={r.name}
                        className="well h-8 min-w-0 flex-1 rounded-md px-2 text-[13px] text-ink outline-none"
                        onBlur={(e) => {
                          renameBranch(r.id, e.target.value);
                          setRenaming(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                      />
                    ) : (
                      <button type="button" onClick={() => setActive(r.id)} onDoubleClick={() => r.id !== BASELINE_ID && setRenaming(r.id)} className="min-w-0 flex-1 truncate text-left text-[13.5px] font-medium text-ink" title={r.id !== BASELINE_ID ? 'Double-click to rename' : undefined}>
                        {r.name}
                      </button>
                    )}
                    {r.id !== BASELINE_ID && (
                      <IconButton label={`Delete ${r.name}`} className="h-8 w-8" onClick={() => deleteBranch(r.id)}>
                        <Icon.Trash size={13} />
                      </IconButton>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 pl-[18px]">
                    <Chip on={editing} onClick={() => setActive(r.id)} tone={r.color}>
                      {editing ? 'Editing' : 'Edit'}
                    </Chip>
                    <Chip on={comparing} disabled={editing} onClick={() => setCompare(comparing ? null : r.id)} tone="var(--ink-2)">
                      {comparing ? 'Comparing' : 'Compare'}
                    </Chip>
                    <span className="ml-auto text-[12px] text-ink-3">{r.id === BASELINE_ID ? 'Reference' : `${r.patches} ${r.patches === 1 ? 'change' : 'changes'}`}</span>
                  </div>
                </motion.div>
              </li>
            );
          })}
        </ul>
        {branch && <BranchChanges branch={branch} />}
      </aside>

      {/* Comparison */}
      <div className="flex min-h-0 flex-col gap-2 lg:gap-3 lg:overflow-y-auto lg:pr-0.5 scroll-quiet">
        <section aria-label="Scenario comparison" className="slab rounded-2xl p-4">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">
              <span style={{ color: resolveColor(meta.a.color, colors) }}>{meta.a.name}</span>
              <span className="px-2 font-normal text-ink-3">against</span>
              {meta.b ? <span style={{ color: resolveColor(meta.b.color, colors) }}>{meta.b.name}</span> : <span className="text-ink-3">nothing yet</span>}
            </h2>
            <span className="text-[12px] text-ink-3">Median line, P25–P75 and P10–P90 bands</span>
          </div>
          {a ? (
            <FanChart
              series={[{ bands: a.primary, color: resolveColor(meta.a.color, colors), label: meta.a.name }, ...(b && meta.b ? [{ bands: b.primary, color: resolveColor(meta.b.color, colors), label: meta.b.name }] : [])]}
              horizon={a.horizon}
              startMonth={model.startMonth}
              height={280}
              ariaLabel="Overlaid probability fans"
            />
          ) : (
            <div className="h-[280px]" />
          )}
          {!compareId && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line-strong p-3 text-[12.5px] text-ink-2">
              Pick a scenario to compare against:
              {rows
                .filter((r) => r.id !== activeId)
                .map((r) => (
                  <Button key={r.id} size="sm" onClick={() => setCompare(r.id)}>
                    <span className="h-2 w-2 rounded-full" style={{ background: r.color }} /> {r.name}
                  </Button>
                ))}
            </div>
          )}
        </section>

        {diff && meta.b && (
          <section aria-label="Paired results" className="grid gap-2 sm:grid-cols-2 lg:gap-3 xl:grid-cols-4">
            {diff.checkpoints.map((m, i) => (
              <div key={m} className="slab rounded-2xl p-4">
                <div className="text-[12px] text-ink-2">Win rate at month {m}</div>
                <Odometer text={pct(diff.winRate[i], 0)} className={`mt-2 text-[28px] font-medium ${diff.winRate[i] >= 0.5 ? 'text-emerald' : 'text-crimson'}`} />
                <WinBar p={diff.winRate[i]} />
                <div className="fig mt-2 space-y-0.5 text-[12px] text-ink-3">
                  <div>Δ median {money(diff.dMedian[i], { sign: true })}</div>
                  <div>Δ P10 {money(diff.dP10[i], { sign: true })}</div>
                </div>
              </div>
            ))}
            <div className="slab rounded-2xl p-4">
              <div className="text-[12px] text-ink-2">Survival and runway</div>
              <div className={`fig mt-2 text-[22px] font-medium ${diff.dSurvival >= 0 ? 'text-emerald' : 'text-crimson'}`}>{pct(diff.dSurvival, 1, true)}</div>
              <div className="fig mt-1 text-[12px] text-ink-3">survival vs {meta.b.name}</div>
              <div className="fig mt-2 text-[13px] text-ink">{Number.isFinite(diff.dRunwayP50) ? `${diff.dRunwayP50 >= 0 ? '+' : '−'}${months(Math.abs(diff.dRunwayP50))}` : '—'}</div>
              <div className="fig text-[12px] text-ink-3">median runway</div>
            </div>
          </section>
        )}

        {branch ? <Waterfall branch={branch} /> : <BaselineHint />}
      </div>
    </div>
  );
}

function Chip({ on, onClick, children, tone, disabled }: { on: boolean; onClick: () => void; children: ReactNode; tone: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`h-7 rounded-full border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-35 ${on ? 'text-ink' : 'border-line text-ink-3 hover:text-ink-2'}`}
      style={on ? { borderColor: tone, background: `color-mix(in srgb, ${tone} 14%, transparent)` } : undefined}
    >
      {children}
    </button>
  );
}

function WinBar({ p }: { p: number }) {
  return (
    <div className="well mt-2 h-1.5 overflow-hidden rounded-full" role="presentation">
      <motion.div className="h-full rounded-full" style={{ background: p >= 0.5 ? 'var(--emerald)' : 'var(--crimson)' }} initial={false} animate={{ width: `${Math.round(p * 100)}%` }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} />
    </div>
  );
}

function BaselineHint() {
  const fork = useStore((s) => s.fork);
  return (
    <section className="slab flex flex-col items-start gap-3 rounded-2xl p-5">
      <h2 className="text-[14px] font-semibold text-ink">You are editing the baseline</h2>
      <p className="max-w-[60ch] text-[13px] text-ink-2">Fork it to try a decision without touching the reference plan. The waterfall then shows which change moved the outcome, step by step.</p>
      <Button onClick={() => fork()}>
        <Icon.Fork size={13} /> Fork baseline
      </Button>
    </section>
  );
}

/* Branch patches + challenger levers. */
function BranchChanges({ branch }: { branch: Branch }) {
  const doc = useStore((s) => s.doc);
  const reset = useStore((s) => s.resetBranchField);
  const setLever = useStore((s) => s.setLever);
  const beginGesture = useStore((s) => s.beginGesture);
  const endGesture = useStore((s) => s.endGesture);
  const model = useActiveModel();
  const levers = model.nodes.filter((n) => n.lever);
  const base = new Map(doc.baseline.nodes.map((n) => [n.slug, n]));

  return (
    <div className="mt-3 hairline-t px-4 pb-4 pt-3">
      <h3 className="text-[12.5px] font-semibold text-ink">Changes in {branch.name}</h3>
      {branch.patches.length === 0 ? (
        <p className="mt-1 text-[12px] text-ink-3">None yet. Move a lever below or edit a formula in Causal.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {branch.patches.map((p: Patch) => (
            <li key={patchKey(p)} className="flex items-center gap-2 text-[12.5px] text-ink-2">
              <span className="h-1 w-1 shrink-0 rounded-full" style={{ background: branch.color }} />
              <span className="fig min-w-0 flex-1 truncate">{describePatch(p, doc.baseline)}</span>
              <button type="button" onClick={() => reset(branch.id, patchKey(p))} className="h-8 shrink-0 rounded-md px-2 text-[12px] text-ink-3 hover:bg-[var(--line)] hover:text-ink">
                Revert
              </button>
            </li>
          ))}
        </ul>
      )}
      {levers.length > 0 && (
        <>
          <h3 className="mt-4 text-[12.5px] font-semibold text-ink">Challenger levers</h3>
          <div className="scroll-quiet -mx-1 mt-2 flex gap-1 overflow-x-auto pb-1">
            {levers.map((n) => {
              const spec = n.lever;
              if (!spec) return null;
              const ref = base.get(n.slug)?.lever?.value ?? spec.value;
              return (
                <div key={n.slug} className="flex w-[84px] shrink-0 justify-center">
                  <Fader
                    label={n.name}
                    value={spec.value}
                    min={spec.min}
                    max={spec.max}
                    step={spec.step}
                    defaultValue={ref}
                    height={124}
                    format={(v) => leverValue(v, spec.unit)}
                    onChange={(v) => setLever(n.slug, v)}
                    onGestureStart={beginGesture}
                    onGestureEnd={endGesture}
                    modified={Math.abs(spec.value - ref) > spec.step / 2}
                    accent={branch.color}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/* Interactive decision waterfall: sequential, CRN-exact attribution of the branch's changes. */
function Waterfall({ branch }: { branch: Branch }) {
  const doc = useStore((s) => s.doc);
  const reset = useStore((s) => s.resetBranchField);
  const interacting = useStore((s) => s.interacting);
  const input = useMemo(() => ({ branch, baseline: doc.baseline, sim: doc.sim }), [branch, doc.baseline, doc.sim]);
  const req = useDebounced(input, 260);
  const overlays = useSwanOverlays(req.baseline);
  const [hover, setHover] = useState<number | null>(null);
  const res = useLatest(
    () =>
      interacting
        ? null
        : simClient()
            .request({ kind: 'waterfall', baseline: req.baseline, branch: req.branch, overlays, config: req.sim })
            .then((r) => (r.kind === 'waterfall' ? r : null)),
    [req, overlays, interacting],
  );
  const groups = useMemo(() => {
    const g = new Map<string, Patch[]>();
    for (const p of branch.patches) {
      const k = p.op === 'add' ? p.node.slug : p.slug;
      g.set(k, [...(g.get(k) ?? []), p]);
    }
    return [...g.values()];
  }, [branch.patches]);

  const data = res.data;
  const steps: WaterfallStep[] = data?.steps ?? [];
  const primaryName = doc.baseline.nodes.find((n) => n.slug === doc.baseline.outputs.primary)?.name ?? 'Outcome';

  let lo = 0;
  let hi = 1;
  if (data) {
    const vals = [data.base, data.final, ...steps.map((s) => s.cumulative), ...steps.map((s) => s.cumulative - s.dMedian)];
    lo = Math.min(...vals);
    hi = Math.max(...vals);
    const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const bars = data ? [{ label: 'Baseline', from: lo, to: data.base, kind: 'total' as const }, ...steps.map((s) => ({ label: s.label, from: s.cumulative - s.dMedian, to: s.cumulative, kind: 'step' as const, step: s })), { label: branch.name, from: lo, to: data.final, kind: 'total' as const }] : [];
  const x = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;

  return (
    <section aria-label="Decision waterfall" className="slab rounded-2xl p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-ink">What moved the median {primaryName.toLowerCase()}</h2>
        <span className="text-[12px] text-ink-3">{res.loading ? 'Recomputing…' : `Baseline → ${branch.name}, one change at a time`}</span>
      </div>
      {branch.patches.length === 0 ? (
        <p className="text-[12.5px] text-ink-3">This branch has no changes yet, so it matches the baseline.</p>
      ) : !data ? (
        <div className="h-24" />
      ) : (
        <ol className="space-y-1.5">
          {bars.map((bar, i) => {
            const left = Math.min(x(bar.from), x(bar.to));
            const width = Math.max(0.6, Math.abs(x(bar.to) - x(bar.from)));
            const up = bar.to >= bar.from;
            const color = bar.kind === 'total' ? 'var(--ink-3)' : up ? 'var(--emerald)' : 'var(--crimson)';
            const gi = i - 1;
            return (
              <li key={`${bar.label}-${i}`} className="grid grid-cols-[minmax(0,190px)_minmax(0,1fr)_auto] items-center gap-3" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <span className={`truncate text-[12.5px] ${bar.kind === 'total' ? 'font-medium text-ink' : 'text-ink-2'}`} title={bar.label}>
                  {bar.label}
                </span>
                <div className="relative h-7">
                  <div className="absolute inset-y-[13px] left-0 right-0 bg-[var(--line)]" />
                  {bar.kind === 'total' ? (
                    // Totals are levels, not lengths: the axis is zoomed, so mark the value instead of drawing from zero.
                    <motion.div className="absolute top-0.5 h-6 w-[3px] -translate-x-1/2 rounded-full bg-ink" initial={false} animate={{ left: `${x(bar.to)}%` }} transition={{ type: 'spring', stiffness: 300, damping: 32 }} />
                  ) : (
                    <motion.div
                      className="absolute top-1 h-5 rounded-[5px]"
                      initial={false}
                      animate={{ left: `${left}%`, width: `${width}%`, opacity: hover === null || hover === i ? 1 : 0.45 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 32 }}
                      style={{ background: color, boxShadow: `0 0 14px color-mix(in srgb, ${color} 35%, transparent)` }}
                    />
                  )}
                </div>
                <span className="fig flex min-w-[150px] items-center justify-end gap-2 text-[12px]">
                  {bar.kind === 'total' ? (
                    <span className="text-ink">{money(bar.to)}</span>
                  ) : (
                    <>
                      <span className={up ? 'text-emerald' : 'text-crimson'}>{money(bar.to - bar.from, { sign: true })}</span>
                      {'step' in bar && bar.step && Number.isFinite(bar.step.dRunway) && Math.abs(bar.step.dRunway) >= 0.5 && <span className="text-ink-3">{bar.step.dRunway > 0 ? '+' : '−'}{Math.abs(Math.round(bar.step.dRunway))} mo</span>}
                      {groups[gi] && (
                        <button
                          type="button"
                          aria-label={`Revert ${bar.label}`}
                          onClick={() => groups[gi].forEach((p) => reset(branch.id, patchKey(p)))}
                          className={`h-7 rounded-md px-1.5 text-[12px] text-ink-3 hover:bg-[var(--line)] hover:text-ink ${hover === i ? 'opacity-100' : 'opacity-0 focus:opacity-100'}`}
                        >
                          Revert
                        </button>
                      )}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {res.error && <p className="mt-2 text-[12px] text-crimson">{res.error}</p>}
    </section>
  );
}
