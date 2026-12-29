import { useMemo, useState } from 'react';
import { Icon } from '../design/icons';
import { Kbd } from '../design/primitives';
import { useThemeColors } from '../design/useThemeColors';
import { decisionOverlays, DECISION_EXAMPLES, parseDecision } from '../engine/decision';
import type { SimSummary } from '../engine/types';
import { money, pct } from '../lib/format';
import { monthLabel, monthOfStep } from '../lib/months';
import { useActiveModel, useDebounced, useLatest, useScenarioMeta, useSwanOverlays } from '../store/hooks';
import { useStore } from '../store/useStore';
import { simClient } from '../workers/simClient';
import { FanChart } from './charts/FanChart';
import { Modal } from './shell/Modal';

/** First month the median net cash flow turns non-negative and stays there for three months. */
function breakEven(s: SimSummary): number | null {
  const f = s.netFlowMedian;
  for (let t = 1; t <= s.horizon; t++) {
    let ok = true;
    for (let k = t; k <= Math.min(s.horizon, t + 2); k++) if (!(f[k] >= 0)) ok = false;
    if (ok) return t;
  }
  return null;
}

export function DecisionModal() {
  const open = useStore((s) => s.decisionOpen);
  const setOpen = useStore((s) => s.openDecision);
  return (
    <Modal open={open} onClose={() => setOpen(false)} label="Decision stress-test" width="max-w-[760px]">
      <DecisionBody close={() => setOpen(false)} />
    </Modal>
  );
}

function DecisionBody({ close }: { close: () => void }) {
  const [text, setText] = useState('');
  const model = useActiveModel();
  const meta = useScenarioMeta();
  const swans = useSwanOverlays(model);
  const sim = useStore((s) => s.doc.sim);
  const colors = useThemeColors();
  const parsed = useMemo(() => parseDecision(text), [text]);
  const compiled = useMemo(() => (parsed ? decisionOverlays(parsed, model) : null), [parsed, model]);
  const pending = useDebounced(compiled, 280);

  const res = useLatest(
    () =>
      pending && pending.overlays.length
        ? simClient()
            .request({ kind: 'decision', model, overlays: swans, extra: pending.overlays, config: { ...sim, paths: Math.min(sim.paths, 3000) } })
            .then((r) => (r.kind === 'decision' ? r : null))
        : null,
    [pending, model, swans, sim],
  );
  const r = parsed ? res.data : null;
  const T = model.horizon;

  const be = r ? [breakEven(r.base), breakEven(r.withDecision)] : null;
  const beLabel = (t: number | null) => (t === null ? 'Not in horizon' : t === 1 ? 'Already positive' : monthLabel(monthOfStep(model.startMonth, t)));
  const runwayP10 = (s: SimSummary) => s.runway.p10;
  const rw = (v: number) => (v > T ? `>${T} mo` : `${Math.round(v)} mo`);

  let verdict: { tone: 'good' | 'amber' | 'bad'; text: string } | null = null;
  if (r) {
    const sB = 1 - r.base.insolvency[T];
    const sD = 1 - r.withDecision.insolvency[T];
    const dRun = Math.min(T + 1, runwayP10(r.withDecision)) - Math.min(T + 1, runwayP10(r.base));
    if (sD < 0.8 || sD - sB < -0.05) verdict = { tone: 'bad', text: `Risky: survival falls from ${pct(sB, 0)} to ${pct(sD, 0)}.` };
    else if (dRun <= -3) verdict = { tone: 'amber', text: `Affordable but tight: the safe runway shortens by ${Math.round(-dRun)} months.` };
    else verdict = { tone: 'good', text: `Affordable: survival stays at ${pct(sD, 0)}${dRun < 0 ? ` and the safe runway shortens by ${Math.round(-dRun)} mo` : ''}.` };
  }

  return (
    <>
      <div className="flex items-center gap-3 px-5 pb-3 pt-5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--amber-dim)] text-amber">
          <Icon.Bolt size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">Stress-test a decision</h2>
          <p className="text-[12.5px] text-ink-2">
            Against <span style={{ color: meta.a.color }}>{meta.a.name}</span>, replayed over the same {Math.min(sim.paths, 3000).toLocaleString('en-US')} futures.
          </p>
        </div>
        <button type="button" onClick={close} aria-label="Close" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-3 hover:bg-[var(--line)] hover:text-ink">
          <Icon.Close />
        </button>
      </div>

      <div className="px-5">
        <label className="well flex items-center gap-2 rounded-xl px-3">
          <span className="sr-only">Describe the decision</span>
          <input
            data-autofocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Hire contractor at $6k/mo for 6 months"
            className="h-12 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
          />
          {res.loading && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber" aria-label="Simulating" />}
        </label>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {DECISION_EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setText(ex)} className="h-8 rounded-full border border-line px-2.5 text-[12px] text-ink-2 hover:border-line-strong hover:text-ink">
              {ex}
            </button>
          ))}
        </div>
        <p className="mt-2.5 min-h-[20px] text-[12.5px]" aria-live="polite">
          {!text.trim() ? (
            <span className="text-ink-3">Describe a purchase, hire, income or investment with an amount. Add “/mo”, “for 6 months” or “in 3 months” to shape it.</span>
          ) : parsed ? (
            <span className="text-ink-2">
              Read as: <span className="text-ink">{parsed.summary}</span>
              {compiled?.warnings.map((w) => (
                <span key={w} className="block text-amber">
                  {w}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-amber">Add an amount, e.g. “$4,800” or “6k/mo”.</span>
          )}
        </p>
      </div>

      <div className="scroll-quiet mt-3 min-h-0 overflow-y-auto px-5 pb-5">
        {r && be ? (
          <>
            <div className="grid gap-2 sm:grid-cols-3">
              <Delta label="Safe runway (P10)" before={rw(runwayP10(r.base))} after={rw(runwayP10(r.withDecision))} worse={runwayP10(r.withDecision) < runwayP10(r.base) - 0.5} />
              <Delta label={`P10 downside at month ${T}`} before={money(r.base.primary.p10[T])} after={money(r.withDecision.primary.p10[T])} worse={r.withDecision.primary.p10[T] < r.base.primary.p10[T]} />
              <Delta label="Break-even date" before={beLabel(be[0])} after={beLabel(be[1])} worse={(be[1] ?? Infinity) > (be[0] ?? Infinity)} />
            </div>
            {verdict && (
              <p className={`mt-3 rounded-xl px-3 py-2.5 text-[13px] ${verdict.tone === 'bad' ? 'bg-[var(--crimson-dim)] text-crimson' : verdict.tone === 'amber' ? 'bg-[var(--amber-dim)] text-amber' : 'bg-[color-mix(in_srgb,var(--emerald)_12%,transparent)] text-emerald'}`}>
                {verdict.text} Median outcome {money(r.withDecision.primary.p50[T] - r.base.primary.p50[T], { sign: true })}; better off on {pct(r.diff.winRate[r.diff.winRate.length - 1], 0)} of futures.
              </p>
            )}
            <div className="mt-3">
              <FanChart
                dense
                series={[
                  { bands: r.base.primary, color: colors.ink3, label: 'Without' },
                  { bands: r.withDecision.primary, color: colors.amber, label: 'With decision' },
                ]}
                horizon={T}
                startMonth={model.startMonth}
                height={190}
                ariaLabel="Outcome fan without and with the decision"
              />
              <div className="mt-1 flex gap-4 text-[12px] text-ink-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 rounded" style={{ background: colors.ink3 }} /> Without
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 rounded bg-amber" /> With decision
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex h-24 items-center justify-center rounded-xl border border-dashed border-line text-[12.5px] text-ink-3">{res.loading ? 'Simulating both futures…' : 'Results appear as you type.'}</div>
        )}
        <div className="mt-4 flex items-center justify-between text-[12px] text-ink-3">
          <span>Nothing is changed in your model. Fork a branch to commit to it.</span>
          <span className="hidden items-center gap-1 sm:flex">
            <Kbd>esc</Kbd> to close
          </span>
        </div>
      </div>
    </>
  );
}

function Delta({ label, before, after, worse }: { label: string; before: string; after: string; worse: boolean }) {
  const same = before === after;
  return (
    <div className="rounded-xl border border-line bg-elev p-3">
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className="fig mt-1.5 text-[13px] text-ink-3 line-through decoration-[var(--line-strong)]">{same ? '' : before}</div>
      <div className={`fig text-[19px] font-medium ${same ? 'text-ink' : worse ? 'text-crimson' : 'text-emerald'}`}>{after}</div>
    </div>
  );
}
