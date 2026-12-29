import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { FanChart } from '../components/charts/FanChart';
import { Icon } from '../design/icons';
import { Button, IconButton } from '../design/primitives';
import { useThemeColors } from '../design/useThemeColors';
import type { Bands, Model } from '../engine/types';
import { aggregateRows, guessMapping, parseCsv, parseNumber, ROLE_LABELS, type ColumnRole } from '../lib/csv';
import { money } from '../lib/format';
import { addMonths, currentMonth, monthDiff, monthLabel, MONTH_RE } from '../lib/months';
import { useActiveModel } from '../store/hooks';
import type { Actual } from '../store/types';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';

const KEYS: (keyof Bands)[] = ['p5', 'p10', 'p25', 'p50', 'p75', 'p90', 'p95'];
const LEVELS = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95];

/** Percentile rank of an observed value inside the forecast bands at month t (linear between bands). */
function percentileAt(bands: Bands, t: number, v: number): number {
  const q = KEYS.map((k) => bands[k][t]);
  // Outside the stored bands: report the tail without extrapolating a false precision.
  if (v <= q[0]) return 0.04;
  if (v >= q[q.length - 1]) return 0.96;
  for (let i = 0; i < q.length - 1; i++) {
    if (v <= q[i + 1]) return LEVELS[i] + ((v - q[i]) / (q[i + 1] - q[i] || 1)) * (LEVELS[i + 1] - LEVELS[i]);
  }
  return 0.5;
}

export function PulseView() {
  const doc = useStore((s) => s.doc);
  const model = useActiveModel();
  const a = useSim((s) => s.a);
  const reanchor = useStore((s) => s.reanchor);
  const colors = useThemeColors();

  const actuals = doc.actuals;
  const start = model.startMonth;
  const pts = actuals.map((x) => ({ t: monthDiff(start, x.month) + 1, value: x.balance, a: x }));
  const inRange = a ? pts.filter((p) => p.t >= 1 && p.t <= a.horizon) : [];
  const latest = inRange[inRange.length - 1];
  const rank = a && latest ? percentileAt(a.cash, latest.t, latest.value) : null;
  const drift = a && latest ? latest.value - a.cash.p50[latest.t] : null;
  const firstT = pts.length ? Math.min(...pts.map((p) => p.t)) : 0;
  const lastT = pts.length ? Math.max(...pts.map((p) => p.t)) : 0;
  const view = a ? Math.min(a.horizon, Math.max(12, lastT + 9)) : 12;
  const stale = latest ? monthDiff(addMonths(start, latest.t - 1), currentMonth()) : null;
  const cashName = model.nodes.find((n) => n.slug === model.outputs.cash)?.name ?? 'Cash';

  return (
    <div className="scroll-quiet grid h-full min-h-0 auto-rows-max gap-2 overflow-y-auto p-2 pt-0 lg:auto-rows-auto lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-3 lg:p-3 lg:pt-0">
      <div className="flex min-w-0 flex-col gap-2 lg:gap-3">
        <section aria-label="Actuals versus forecast" className="slab rounded-2xl p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[15px] font-semibold text-ink">Pulse</h1>
              <p className="mt-0.5 text-[12.5px] text-ink-2">
                Logged {cashName.toLowerCase()} balances against the forecast that started in {monthLabel(start)}.
              </p>
            </div>
            <Button tone="primary" onClick={reanchor} disabled={!actuals.length}>
              <Icon.Anchor size={14} /> Re-anchor model to today's reality
            </Button>
          </div>
          {a ? (
            <FanChart
              series={[{ bands: a.cash, color: colors.signal, label: 'Forecast' }]}
              horizon={view}
              tFrom={Math.max(-12, Math.min(0, firstT - 1))}
              startMonth={start}
              actuals={pts.filter((p) => p.t >= -12 && p.t <= view).map((p) => ({ t: p.t, value: p.value }))}
              height={300}
              ariaLabel="Forecast cash fan with logged actual balances"
            />
          ) : (
            <div className="h-[300px]" />
          )}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full border-[1.5px] border-[var(--ink)]" /> Actual balance
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded bg-signal" /> Forecast median, P25–P75 and P10–P90
            </span>
          </div>
        </section>

        <section aria-label="Drift" className="grid gap-2 sm:grid-cols-3 lg:gap-3">
          <Stat label="Reality is tracking at" value={rank === null ? '—' : rank < 0.05 ? '<P5' : rank > 0.95 ? '>P95' : `P${Math.round(rank * 100)}`} tone={rank === null ? undefined : rank < 0.25 ? 'bad' : rank > 0.6 ? 'good' : undefined} sub={rank === null ? 'Log a balance inside the forecast window' : rank < 0.25 ? 'Below the forecast’s lower quartile' : rank > 0.75 ? 'Ahead of most forecast paths' : 'Inside the expected range'} />
          <Stat label="Drift from median" value={drift !== null ? money(drift, { sign: true }) : '—'} tone={drift === null ? undefined : drift < 0 ? 'bad' : 'good'} sub={latest ? `as of ${monthLabel(latest.a.month)}` : ' '} />
          <Stat label="Forecast age" value={stale !== null ? `${Math.max(0, stale)} mo` : '—'} sub={stale !== null && stale >= 2 ? 'Re-anchor to restart from your latest balance' : 'Forecast is current'} tone={stale !== null && stale >= 3 ? 'bad' : undefined} />
        </section>

        <CsvImport model={model} />
      </div>

      <aside aria-label="Actuals log" className="slab flex min-h-0 flex-col rounded-2xl lg:overflow-hidden">
        <LogForm />
        <ActualsTable actuals={actuals} start={start} bands={a?.cash ?? null} horizon={a?.horizon ?? 0} />
      </aside>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="slab rounded-2xl p-4">
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className={`fig mt-1.5 text-[24px] font-medium ${tone === 'good' ? 'text-emerald' : tone === 'bad' ? 'text-crimson' : 'text-ink'}`}>{value}</div>
      <div className="mt-1 text-[12px] text-ink-3">{sub}</div>
    </div>
  );
}

const inputCls = 'well h-10 w-full rounded-lg px-2.5 text-[13px] text-ink outline-none';

function LogForm() {
  const addActual = useStore((s) => s.addActual);
  const toast = useStore((s) => s.toast);
  const [month, setMonth] = useState(currentMonth());
  const [balance, setBalance] = useState('');
  const [inflow, setInflow] = useState('');
  const [outflow, setOutflow] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const b = parseNumber(balance);
    if (!MONTH_RE.test(month)) return setErr('Pick a month.');
    if (b === null) return setErr('Enter the end-of-month balance, e.g. 84,200.');
    const i = parseNumber(inflow);
    const o = parseNumber(outflow);
    addActual({ month, balance: b, inflow: i ?? undefined, outflow: o === null ? undefined : Math.abs(o), note: note.trim() || undefined });
    toast(`Logged ${monthLabel(month)}: ${money(b)}`, 'good');
    setBalance('');
    setInflow('');
    setOutflow('');
    setNote('');
    setErr(null);
  };

  return (
    <form onSubmit={submit} className="hairline-b space-y-2.5 p-4" noValidate>
      <h2 className="text-[13.5px] font-semibold text-ink">Log a month</h2>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink-2">Month</span>
          <input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} className={`${inputCls} fig`} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink-2">Ending balance</span>
          <input inputMode="decimal" required placeholder="84,200" value={balance} onChange={(e) => setBalance(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'log-err' : undefined} className={`${inputCls} fig`} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink-2">Inflow (optional)</span>
          <input inputMode="decimal" placeholder="21,000" value={inflow} onChange={(e) => setInflow(e.target.value)} className={`${inputCls} fig`} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-ink-2">Outflow (optional)</span>
          <input inputMode="decimal" placeholder="17,400" value={outflow} onChange={(e) => setOutflow(e.target.value)} className={`${inputCls} fig`} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-[12px] text-ink-2">Note</span>
        <input placeholder="e.g. annual plan renewals landed" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
      </label>
      {err && (
        <p id="log-err" className="text-[12px] text-crimson">
          {err}
        </p>
      )}
      <Button type="submit" tone="plain" className="w-full">
        <Icon.Plus size={13} /> Log balance
      </Button>
    </form>
  );
}

function ActualsTable({ actuals, start, bands, horizon }: { actuals: Actual[]; start: string; bands: Bands | null; horizon: number }) {
  const removeActual = useStore((s) => s.removeActual);
  const rows = [...actuals].sort((x, y) => y.month.localeCompare(x.month));
  return (
    <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto p-2">
      {rows.length === 0 ? (
        <p className="p-3 text-[12.5px] text-ink-3">No actuals yet. Log your first month above or import a bank export.</p>
      ) : (
        <table className="w-full text-[12.5px]">
          <caption className="sr-only">Logged balances, newest first</caption>
          <thead>
            <tr className="text-left text-[12px] text-ink-3">
              <th scope="col" className="px-2 py-1.5 font-medium">Month</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">Balance</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">vs P50</th>
              <th scope="col" className="w-9">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <AnimatePresence initial={false}>
              {rows.map((r) => {
                const t = monthDiff(start, r.month) + 1;
                const d = bands && t >= 0 && t <= horizon ? r.balance - bands.p50[t] : null;
                return (
                  <motion.tr key={r.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="group border-t border-[var(--line)]">
                    <td className="px-2 py-1.5 text-ink-2" title={r.note}>
                      {monthLabel(r.month)}
                      {r.note && <span className="block max-w-[140px] truncate text-[12px] text-ink-3">{r.note}</span>}
                    </td>
                    <td className="fig px-2 py-1.5 text-right text-ink">{money(r.balance)}</td>
                    <td className={`fig px-2 py-1.5 text-right ${d === null ? 'text-ink-3' : d < 0 ? 'text-crimson' : 'text-emerald'}`}>{d === null ? 'outside' : money(d, { sign: true })}</td>
                    <td className="py-1">
                      <IconButton label={`Remove ${monthLabel(r.month)}`} className="h-8 w-8 opacity-60 group-hover:opacity-100" onClick={() => removeActual(r.id)}>
                        <Icon.Trash size={12} />
                      </IconButton>
                    </td>
                  </motion.tr>
                );
              })}
            </AnimatePresence>
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ───────────────────────── CSV import with automatic column mapping ───────────────────────── */

const ROLES: ColumnRole[] = ['month', 'balance', 'inflow', 'outflow', 'amount', 'note', 'ignore'];

function CsvImport({ model }: { model: Model }) {
  const importActuals = useStore((s) => s.importActuals);
  const toast = useStore((s) => s.toast);
  const existing = useStore((s) => s.doc.actuals);
  const [file, setFile] = useState<{ name: string; header: string[]; rows: string[][] } | null>(null);
  const [mapping, setMapping] = useState<ColumnRole[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = async (f: File) => {
    const rows = parseCsv(await f.text()).filter((r) => r.some((c) => c.trim()));
    if (rows.length < 2) {
      toast('That file has no data rows. Export a CSV with a header row and at least one transaction.', 'bad');
      return;
    }
    const [header, ...body] = rows;
    setFile({ name: f.name, header, rows: body });
    setMapping(guessMapping(header, body.slice(0, 20)));
  };

  const preview = useMemo(() => {
    if (!file) return null;
    const agg = aggregateRows(file.rows, mapping);
    // Transaction exports often lack balances: carry a running balance from the last known one.
    const cashNode = model.nodes.find((n) => n.slug === model.outputs.cash);
    const prior = [...existing].sort((x, y) => x.month.localeCompare(y.month)).filter((x) => agg.months[0] && x.month < agg.months[0].month).pop();
    let running = prior?.balance ?? cashNode?.initial ?? 0;
    let derived = 0;
    const months = agg.months.map((m) => {
      if (m.balance === null) {
        running += m.inflow - m.outflow;
        derived++;
      } else running = m.balance;
      return { month: m.month, balance: Math.round(running * 100) / 100, inflow: m.inflow || undefined, outflow: m.outflow || undefined, note: m.note || undefined };
    });
    return { months, skipped: agg.skipped, derived, from: prior?.balance ?? cashNode?.initial ?? 0 };
  }, [file, mapping, existing, model]);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (f) void load(f);
  };

  return (
    <section aria-label="Import bank CSV" className="slab rounded-2xl p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13.5px] font-semibold text-ink">Import a bank or ledger CSV</h2>
        <span className="text-[12px] text-ink-3">Parsed in your browser. Nothing is uploaded.</span>
      </div>
      {!file ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={`mt-3 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center transition-colors ${over ? 'border-signal bg-[var(--signal-dim)]' : 'border-line-strong'}`}
        >
          <Icon.Upload size={18} className="text-ink-3" />
          <p className="text-[13px] text-ink-2">Drop a .csv here, or</p>
          <Button size="sm" onClick={() => input.current?.click()}>
            Choose file
          </Button>
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
          <p className="max-w-[52ch] text-[12px] text-ink-3">Columns are matched automatically: date, balance, inflow/outflow or a signed amount. Many rows per month are summed.</p>
        </div>
      ) : (
        <div className="mt-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[12.5px]">
            <span className="fig truncate text-ink-2">{file.name}</span>
            <button type="button" className="h-8 rounded-md px-2 text-ink-3 hover:text-ink" onClick={() => setFile(null)}>
              Choose another
            </button>
          </div>
          <div className="scroll-quiet overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-max text-[12px]">
              <thead>
                <tr>
                  {file.header.map((h, i) => (
                    <th key={i} scope="col" className="border-b border-line p-1.5 text-left align-top font-normal">
                      <span className="mb-1 block truncate px-1 text-[12px] text-ink-3">{h || `Column ${i + 1}`}</span>
                      <select
                        aria-label={`Role of column ${h || i + 1}`}
                        value={mapping[i]}
                        onChange={(e) => setMapping(mapping.map((m, j) => (j === i ? (e.target.value as ColumnRole) : m)))}
                        className={`well h-8 w-full min-w-[118px] rounded-md px-1.5 text-[12px] ${mapping[i] === 'ignore' ? 'text-ink-3' : 'text-ink'}`}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {file.rows.slice(0, 4).map((r, i) => (
                  <tr key={i} className="border-t border-[var(--line)]">
                    {file.header.map((_, j) => (
                      <td key={j} className={`fig max-w-[180px] truncate px-2.5 py-1.5 ${mapping[j] === 'ignore' ? 'text-ink-3' : 'text-ink-2'}`}>
                        {r[j]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12.5px] text-ink-2">
                {preview.months.length ? (
                  <>
                    {preview.months.length} {preview.months.length === 1 ? 'month' : 'months'} ({monthLabel(preview.months[0].month)} – {monthLabel(preview.months[preview.months.length - 1].month)})
                    {preview.derived > 0 && <> · {preview.derived} balances derived from flows, starting at {money(preview.from)}</>}
                    {preview.skipped > 0 && <> · {preview.skipped} rows without a readable date skipped</>}
                  </>
                ) : mapping.includes('month') ? (
                  'No rows have a readable date. Check the date column.'
                ) : (
                  'Mark which column holds the date.'
                )}
              </p>
              <Button
                tone="primary"
                disabled={!preview.months.length}
                onClick={() => {
                  const n = importActuals(preview.months);
                  toast(`Imported ${n} ${n === 1 ? 'month' : 'months'} of actuals`, 'good', { label: 'Undo', run: () => useStore.getState().undo() });
                  setFile(null);
                }}
              >
                Import {preview.months.length || ''} months
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
