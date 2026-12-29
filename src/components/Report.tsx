import { AnimatePresence, motion } from 'framer-motion';
import { useEffect } from 'react';
import { Icon } from '../design/icons';
import { Button } from '../design/primitives';
import { BLACK_SWANS } from '../engine/blackSwans';
import { describePatch } from '../engine/branches';
import { leverValue, money, num, pct } from '../lib/format';
import { monthDiff, monthLabel, monthOfStep } from '../lib/months';
import { useActiveModel, useScenarioMeta } from '../store/hooks';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';
import { FanChart } from './charts/FanChart';

/** Print-ready executive summary. Always rendered on Alabaster paper so it prints cleanly. */
export function Report() {
  const open = useStore((s) => s.reportOpen);
  const setOpen = useStore((s) => s.openReport);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="report"
          role="dialog"
          aria-modal="true"
          aria-label="Executive summary"
          data-theme="alabaster"
          className="print-root fixed inset-0 z-50 overflow-y-auto bg-[var(--base)] text-ink"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8, transition: { duration: 0.12 } }}
          transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        >
          <ReportBody close={() => setOpen(false)} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ReportBody({ close }: { close: () => void }) {
  const doc = useStore((s) => s.doc);
  const swans = useStore((s) => s.swans);
  const activeId = useStore((s) => s.activeBranchId);
  const a = useSim((s) => s.a);
  const b = useSim((s) => s.b);
  const diff = useSim((s) => s.diff);
  const model = useActiveModel();
  const meta = useScenarioMeta();
  const branch = doc.branches.find((x) => x.id === activeId);
  const T = model.horizon;
  const end = monthLabel(monthOfStep(model.startMonth, T));
  const primary = model.nodes.find((n) => n.slug === model.outputs.primary)?.name ?? 'Outcome';
  const levers = model.nodes.filter((n) => n.lever);
  const latest = [...doc.actuals].sort((x, y) => y.month.localeCompare(x.month))[0];
  const lt = latest ? monthDiff(model.startMonth, latest.month) + 1 : -1;
  const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-16 pt-6 sm:px-10">
      <div className="no-print sticky top-0 z-10 -mx-2 mb-6 flex items-center justify-between gap-2 bg-[var(--base)] px-2 py-3">
        <Button tone="ghost" onClick={close}>
          <Icon.Close size={14} /> Close
        </Button>
        <Button tone="primary" onClick={() => window.print()}>
          <Icon.Download size={14} /> Print or save as PDF
        </Button>
      </div>

      <header className="border-b border-[var(--line-strong)] pb-5">
        <p className="text-[12px] text-ink-3">Parallax executive summary · {today}</p>
        <h1 className="mt-1 text-[30px] font-semibold leading-tight tracking-[-0.01em]">{doc.name}</h1>
        <p className="mt-1.5 text-[14px] text-ink-2">
          Scenario “{meta.a.name}”, {num(a?.paths ?? doc.sim.paths)} simulated futures from {monthLabel(model.startMonth)} to {end}
          {swans.length > 0 && `, with ${swans.length} black ${swans.length === 1 ? 'swan' : 'swans'} injected`}.
        </p>
      </header>

      {!a ? (
        <p className="py-10 text-ink-2">The simulation is still running. Reopen the summary in a moment.</p>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-x-8 gap-y-5 border-b border-[var(--line)] py-6 sm:grid-cols-4">
            <Figure label={`Median ${primary.toLowerCase()}, ${end}`} value={money(a.primary.p50[T])} sub={`P10 ${money(a.primary.p10[T])} · P90 ${money(a.primary.p90[T])}`} />
            <Figure label="Survival through horizon" value={pct(1 - a.insolvency[T], 1)} sub="Cash never below $0" />
            <Figure label="Safe runway (P10)" value={a.runway.p10 > T ? `>${T} mo` : `${Math.round(a.runway.p10)} mo`} sub={`Median ${a.runway.p50 > T ? `>${T}` : Math.round(a.runway.p50)} mo`} />
            {model.outputs.target && a.target ? (
              <Figure label={`Reach ${model.outputs.target.label}`} value={pct(1 - a.target.pNever, 0)} sub={a.target.p50 <= T ? `Median ${monthLabel(monthOfStep(model.startMonth, Math.round(a.target.p50)))}` : 'Median after horizon'} />
            ) : (
              <Figure label="Paths simulated" value={num(a.paths)} sub={`Seed ${doc.sim.seed}`} />
            )}
          </section>

          <section className="border-b border-[var(--line)] py-6">
            <h2 className="text-[15px] font-semibold">{primary} outlook</h2>
            <p className="mb-3 mt-1 text-[12.5px] text-ink-2">Median with the central 50% and 80% of outcomes{b && meta.b ? `, compared with “${meta.b.name}”` : ''}.</p>
            <FanChart
              series={[{ bands: a.primary, color: '#0a8597', label: meta.a.name }, ...(b && meta.b ? [{ bands: b.primary, color: '#d8401a', label: meta.b.name }] : [])]}
              horizon={T}
              startMonth={model.startMonth}
              height={240}
              ariaLabel={`${primary} probability fan`}
            />
          </section>

          {diff && meta.b && (
            <section className="border-b border-[var(--line)] py-6">
              <h2 className="text-[15px] font-semibold">
                “{meta.a.name}” versus “{meta.b.name}”
              </h2>
              <table className="mt-3 w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] text-ink-3">
                    <th className="py-1.5 font-medium">Month</th>
                    <th className="py-1.5 text-right font-medium">Win rate</th>
                    <th className="py-1.5 text-right font-medium">Δ median</th>
                    <th className="py-1.5 text-right font-medium">Δ P10</th>
                  </tr>
                </thead>
                <tbody className="fig">
                  {diff.checkpoints.map((m, i) => (
                    <tr key={m} className="border-t border-[var(--line)]">
                      <td className="py-1.5">{m}</td>
                      <td className="py-1.5 text-right">{pct(diff.winRate[i], 0)}</td>
                      <td className="py-1.5 text-right">{money(diff.dMedian[i], { sign: true })}</td>
                      <td className="py-1.5 text-right">{money(diff.dP10[i], { sign: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12.5px] text-ink-2">
                Survival {pct(diff.dSurvival, 1, true)} · median runway {Number.isFinite(diff.dRunwayP50) ? `${diff.dRunwayP50 >= 0 ? '+' : '−'}${Math.abs(Math.round(diff.dRunwayP50))} mo` : 'unchanged'}.
              </p>
            </section>
          )}

          <section className="grid gap-8 border-b border-[var(--line)] py-6 sm:grid-cols-2">
            <div>
              <h2 className="text-[15px] font-semibold">Biggest sources of uncertainty</h2>
              <ol className="mt-3 space-y-1.5 text-[13px]">
                {a.attribution.slice(0, 5).map((d) => (
                  <li key={d.slug} className="flex justify-between gap-3">
                    <span className="text-ink-2">{d.name}</span>
                    <span className="fig">{pct(d.share, 0)}</span>
                  </li>
                ))}
                {a.attribution.length === 0 && <li className="text-ink-3">No random drivers in this model.</li>}
              </ol>
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">Assumptions on the levers</h2>
              <ul className="mt-3 space-y-1.5 text-[13px]">
                {levers.slice(0, 8).map((n) => (
                  <li key={n.slug} className="flex justify-between gap-3">
                    <span className="text-ink-2">{n.name}</span>
                    <span className="fig">{n.lever ? leverValue(n.lever.value, n.lever.unit) : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {(branch || swans.length > 0 || latest) && (
            <section className="py-6 text-[13px]">
              <h2 className="text-[15px] font-semibold">Context</h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-ink-2">
                {branch && branch.patches.length > 0 && <li>Changes from baseline: {branch.patches.map((p) => describePatch(p, doc.baseline)).join('; ')}.</li>}
                {swans.length > 0 && <li>Stress events applied: {swans.map((id) => BLACK_SWANS.find((x) => x.id === id)?.name ?? id).join(', ')}.</li>}
                {latest && (
                  <li>
                    Latest logged balance {money(latest.balance)} ({monthLabel(latest.month)})
                    {lt >= 0 && lt <= T ? `, ${money(latest.balance - a.cash.p50[lt], { sign: true })} versus the forecast median.` : '.'}
                  </li>
                )}
              </ul>
            </section>
          )}
          <p className="pt-4 text-[12px] text-ink-3">Generated locally by Parallax. Figures are simulated distributions, not guarantees; review assumptions before acting on them.</p>
        </>
      )}
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className="fig mt-1 text-[22px] font-medium">{value}</div>
      <div className="fig mt-0.5 text-[12px] text-ink-3">{sub}</div>
    </div>
  );
}
