import { motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../design/icons';
import { Button, IconButton, Segmented } from '../../design/primitives';
import { defaultDistribution, describeDistribution, DIST_PARAMS, distMean, distStdDev, sampleDistribution, validateDistribution } from '../../engine/distributions';
import { diagnose } from '../../engine/monteCarlo';
import { histogram } from '../../engine/stats';
import { NODE_KINDS, type Distribution, type DistributionType, type LeverUnit, type Model, type ModelNode, type NodeKind } from '../../engine/types';
import { compactNumber, value as fmtValue } from '../../lib/format';
import { useStore } from '../../store/useStore';
import { KIND_COLOR, KIND_LABEL } from './kinds';

const DIST_TYPES: DistributionType[] = ['Fixed', 'Normal', 'LogNormal', 'Triangular', 'Uniform', 'Shock'];
const UNITS: LeverUnit[] = ['$', '%', 'mo', 'x', '#'];
const PARAM_LABEL: Record<string, string> = {
  value: 'Value',
  mean: 'Mean',
  stdDev: 'Std dev',
  mu: 'μ (log)',
  sigma: 'σ (log)',
  min: 'Min',
  max: 'Max',
  mode: 'Mode',
  annualProb: 'Annual prob.',
  impactMin: 'Impact min',
  impactMax: 'Impact max',
};

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] leading-snug text-ink-3">{hint}</span>}
    </label>
  );
}

const inputCls = 'well h-9 w-full rounded-lg px-2.5 text-[13px] text-ink outline-none focus-visible:outline-2';

/** Number input that commits on blur / Enter and tolerates partial typing ("-", "1e"). */
function NumberInput({ value, onCommit, label, step }: { value: number; onCommit: (v: number) => void; label: string; step?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.replace(/[,_\s$]/g, ''));
    if (Number.isFinite(v)) onCommit(v);
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      step={step}
      className={`${inputCls} fig`}
      value={draft ?? String(+value.toPrecision(10))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function Group({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="hairline-t px-4 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-semibold text-ink">{title}</h3>
        {aside}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/* ───────────────────────── Formula editor with inline diagnostics ───────────────────────── */

function FormulaEditor({ node, model }: { node: ModelNode; model: Model }) {
  const setFormula = useStore((s) => s.setFormula);
  const [draft, setDraft] = useState(node.formula);
  const area = useRef<HTMLTextAreaElement>(null);
  const [synced, setSynced] = useState({ slug: node.slug, formula: node.formula });

  // External edits (undo, wiring, branch switch) replace the draft.
  if (synced.slug !== node.slug || synced.formula !== node.formula) {
    setSynced({ slug: node.slug, formula: node.formula });
    setDraft(node.formula);
  }

  const diags = useMemo(() => {
    const trial: Model = { ...model, nodes: model.nodes.map((n) => (n.slug === node.slug ? { ...n, formula: draft } : n)) };
    return diagnose(trial).filter((d) => d.slug === node.slug || d.message.includes(`${node.slug} →`) || d.message.includes(`→ ${node.slug}`));
  }, [draft, model, node.slug]);
  const errors = diags.filter((d) => d.severity === 'error');

  useEffect(() => {
    if (draft === node.formula || errors.length) return;
    const id = setTimeout(() => setFormula(node.slug, draft), 380);
    return () => clearTimeout(id);
  }, [draft, errors.length, node.formula, node.slug, setFormula]);

  const range = errors.find((d) => d.range)?.range;
  const refs = model.nodes.filter((n) => n.slug !== node.slug).map((n) => n.slug);

  const insert = (text: string) => {
    const el = area.current;
    const at = el ? el.selectionStart : draft.length;
    const end = el ? el.selectionEnd : draft.length;
    const next = draft.slice(0, at) + text + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  const textCls = 'fig whitespace-pre-wrap break-words p-2.5 text-[12.5px] leading-[1.65]';
  return (
    <div>
      <div className={`well relative rounded-lg ${errors.length ? 'border-[color-mix(in_srgb,var(--crimson)_55%,transparent)]' : ''}`}>
        {range && (
          <div aria-hidden="true" className={`${textCls} pointer-events-none absolute inset-0 text-transparent`}>
            {draft.slice(0, range[0])}
            <mark className="bg-transparent text-transparent underline decoration-[var(--crimson)] decoration-wavy decoration-[1.5px] underline-offset-[5px]">{draft.slice(range[0], Math.max(range[1], range[0] + 1)) || ' '}</mark>
            {draft.slice(Math.max(range[1], range[0] + 1))}
          </div>
        )}
        <textarea
          ref={area}
          aria-label="Formula"
          aria-invalid={errors.length > 0}
          aria-describedby="formula-diag"
          spellCheck={false}
          rows={Math.min(6, Math.max(2, Math.ceil(draft.length / 34)))}
          value={draft}
          placeholder={node.dist ? 'draw' : node.lever ? 'Lever value' : 'e.g. customers * price'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !errors.length) setFormula(node.slug, draft);
          }}
          className={`${textCls} relative block w-full resize-none bg-transparent text-ink caret-[var(--signal)] outline-none`}
        />
      </div>
      <div id="formula-diag" aria-live="polite" className="mt-1.5 min-h-[18px] space-y-1">
        {diags.length === 0 ? (
          <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
            <Icon.Check size={12} className="text-emerald" /> Valid. Saves as you type.
          </p>
        ) : (
          diags.map((d, i) => (
            <p key={i} className={`text-[12px] leading-snug ${d.severity === 'error' ? 'text-crimson' : 'text-amber'}`}>
              {d.message}
            </p>
          ))
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1" aria-label="Insert a reference">
        {['t', 'prev()', 'if(,,)', ...(node.dist ? ['draw'] : []), ...refs.slice(0, 14)].map((r) => (
          <button key={r} type="button" onClick={() => insert(r === 'prev()' ? `prev(${node.slug})` : r === 'if(,,)' ? 'if(, , )' : r)} className="fig h-7 rounded-md border border-line px-1.5 text-[12px] text-ink-2 hover:border-line-strong hover:text-ink">
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────── Distribution ───────────────────────── */

function MiniHistogram({ dist }: { dist: Distribution }) {
  const { bars, lo, hi } = useMemo(() => {
    const xs = sampleDistribution(dist, 4000, 3);
    const h = histogram(xs, 28);
    const max = Math.max(...h.counts, 1);
    return { bars: h.counts.map((c) => c / max), lo: h.lo, hi: h.hi };
  }, [dist]);
  return (
    <figure>
      <svg viewBox="0 0 280 64" className="block h-16 w-full" role="img" aria-label={`Sampled distribution from ${compactNumber(lo)} to ${compactNumber(hi)}`}>
        {bars.map((b, i) => (
          <motion.rect
            key={i}
            x={i * 10 + 0.5}
            width={8.5}
            rx={1.5}
            initial={false}
            animate={{ y: 62 - b * 58, height: Math.max(1, b * 58) }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            fill="var(--amber)"
            fillOpacity={0.35 + b * 0.55}
          />
        ))}
      </svg>
      <figcaption className="fig mt-1 flex justify-between text-[12px] text-ink-3">
        <span>{compactNumber(lo)}</span>
        <span>
          μ {fmtValue(distMean(dist))} · σ {fmtValue(distStdDev(dist))}
        </span>
        <span>{compactNumber(hi)}</span>
      </figcaption>
    </figure>
  );
}

function DistributionEditor({ node }: { node: ModelNode }) {
  const setDist = useStore((s) => s.setDist);
  const setSampling = useStore((s) => s.setSampling);
  const setNodeMeta = useStore((s) => s.setNodeMeta);
  const d = node.dist;
  const [error, setError] = useState<string | null>(null);
  const update = (next: Distribution) => {
    const err = validateDistribution(next);
    setError(err);
    if (!err) setDist(node.slug, next);
  };
  return (
    <>
      <Field label="Shape">
        <select
          className={inputCls}
          value={d?.type ?? 'none'}
          onChange={(e) => {
            const t = e.target.value;
            setError(null);
            if (t === 'none') setDist(node.slug, null);
            else setDist(node.slug, defaultDistribution(t as DistributionType, d ? distMean(d) || 1 : 1));
          }}
        >
          <option value="none">None (deterministic)</option>
          {DIST_TYPES.map((t) => (
            <option key={t} value={t}>
              {t === 'LogNormal' ? 'Log-normal' : t === 'Shock' ? 'Shock (random event)' : t}
            </option>
          ))}
        </select>
      </Field>
      {d && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {DIST_PARAMS[d.type].map((k) => (
              <Field key={k} label={PARAM_LABEL[k] ?? k}>
                <NumberInput label={PARAM_LABEL[k] ?? k} value={(d as unknown as Record<string, number>)[k]} onCommit={(v) => update({ ...d, [k]: v } as Distribution)} />
              </Field>
            ))}
          </div>
          {error && <p className="text-[12px] text-crimson">{error}</p>}
          <MiniHistogram dist={d} />
          <p className="fig text-[12px] text-ink-3">{describeDistribution(d)}</p>
          <Field label="Sampling" hint={(node.sampling ?? 'path') === 'path' ? 'One draw per trajectory: structural uncertainty, e.g. the true growth rate.' : 'A fresh draw every month: noise, market returns, recurring events.'}>
            <Segmented
              label={`Sampling for ${node.slug}`}
              value={node.sampling ?? 'path'}
              options={[
                { value: 'path', label: 'Per path' },
                { value: 'step', label: 'Every month' },
              ]}
              onChange={(v) => setSampling(node.slug, v)}
            />
          </Field>
          {d.type === 'Shock' && (
            <label className="flex min-h-10 items-center gap-2.5 text-[13px] text-ink-2">
              <input type="checkbox" className="h-4 w-4 accent-[var(--crimson)]" checked={!!node.once} onChange={(e) => setNodeMeta(node.slug, { once: e.target.checked })} />
              Fires at most once per trajectory
            </label>
          )}
        </>
      )}
    </>
  );
}

/* ───────────────────────── Inspector ───────────────────────── */

export function Inspector({ node, model, onClose }: { node: ModelNode; model: Model; onClose: () => void }) {
  const s = useStore();
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [slugErr, setSlugErr] = useState<string | null>(null);
  const isPrimary = model.outputs.primary === node.slug;
  const isCash = model.outputs.cash === node.slug;
  const target = model.outputs.target;
  const stochastic = model.nodes.filter((n) => n.dist && n.slug !== node.slug);
  const rhoOf = (other: string) => model.correlations.find((c) => (c.a === node.slug && c.b === other) || (c.b === node.slug && c.a === other))?.rho ?? 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-3 px-4 pb-3 pt-4">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: KIND_COLOR[node.kind] }} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <input
            aria-label="Node name"
            defaultValue={node.name}
            key={`${node.slug}-name`}
            onBlur={(e) => e.target.value.trim() && e.target.value !== node.name && s.setNodeMeta(node.slug, { name: e.target.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="w-full bg-transparent text-[16px] font-semibold text-ink outline-none"
          />
          <div className="mt-0.5 flex items-center gap-1 text-[12px] text-ink-3">
            <span>{KIND_LABEL[node.kind]}</span>
            <span aria-hidden="true">·</span>
            <input
              aria-label="Reference name"
              className="fig min-w-0 flex-1 bg-transparent text-ink-2 outline-none"
              value={slugDraft ?? node.slug}
              onChange={(e) => {
                setSlugDraft(e.target.value);
                setSlugErr(null);
              }}
              onBlur={() => {
                if (slugDraft === null) return;
                const ok = s.renameSlug(node.slug, slugDraft);
                setSlugErr(ok ? null : 'Use lowercase letters, digits and _; must be unique.');
                setSlugDraft(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </div>
          {slugErr && <p className="mt-1 text-[12px] text-crimson">{slugErr}</p>}
        </div>
        <IconButton label="Close inspector" onClick={onClose}>
          <Icon.Close />
        </IconButton>
      </div>

      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto pb-6">
        <Group title="Formula">
          <FormulaEditor node={node} model={model} />
        </Group>

        <Group title="Uncertainty">
          <DistributionEditor node={node} />
        </Group>

        {node.lever && (
          <Group title="Lever">
            <Field label={`Value (${node.lever.unit})`}>
              <input
                type="range"
                aria-label="Lever value"
                min={node.lever.min}
                max={node.lever.max}
                step={node.lever.step}
                value={node.lever.value}
                onPointerDown={s.beginGesture}
                onPointerUp={s.endGesture}
                onChange={(e) => s.setLever(node.slug, Number(e.target.value))}
                className="h-6 w-full accent-[var(--amber)]"
              />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Min">
                <NumberInput label="Lever minimum" value={node.lever.min} onCommit={(v) => s.setLeverSpec(node.slug, { min: Math.min(v, node.lever?.max ?? v) })} />
              </Field>
              <Field label="Max">
                <NumberInput label="Lever maximum" value={node.lever.max} onCommit={(v) => s.setLeverSpec(node.slug, { max: Math.max(v, node.lever?.min ?? v) })} />
              </Field>
              <Field label="Step">
                <NumberInput label="Lever step" value={node.lever.step} onCommit={(v) => v > 0 && s.setLeverSpec(node.slug, { step: v })} />
              </Field>
            </div>
            <div className="flex items-end gap-3">
              <Field label="Unit">
                <select className={inputCls} value={node.lever.unit} onChange={(e) => s.setLeverSpec(node.slug, { unit: e.target.value as LeverUnit })}>
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="flex h-9 shrink-0 items-center gap-2 text-[13px] text-ink-2">
                <input type="checkbox" className="h-4 w-4 accent-[var(--amber)]" checked={node.lever.pinned} onChange={(e) => s.setLeverSpec(node.slug, { pinned: e.target.checked })} />
                Pin to deck
              </label>
            </div>
          </Group>
        )}

        <Group title="Behaviour">
          <Field label="Kind">
            <select className={inputCls} value={node.kind} onChange={(e) => s.setNodeMeta(node.slug, { kind: e.target.value as NodeKind })}>
              {NODE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Opening value" hint="What prev(…) returns in month 1. Set it for stocks such as cash or customers.">
            <NumberInput label="Opening value" value={node.initial ?? 0} onCommit={(v) => s.setInitial(node.slug, v)} />
          </Field>
        </Group>

        <Group title="Outputs">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" tone={isPrimary ? 'primary' : 'plain'} disabled={isPrimary} onClick={() => s.setOutputs({ primary: node.slug })}>
              {isPrimary ? 'Terrain metric' : 'Use for terrain'}
            </Button>
            <Button size="sm" tone={isCash ? 'primary' : 'plain'} disabled={isCash} onClick={() => s.setOutputs({ cash: node.slug })}>
              {isCash ? 'Runway cash' : 'Use as cash'}
            </Button>
          </div>
          {target?.slug === node.slug ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Target value">
                <NumberInput label="Target value" value={target.value} onCommit={(v) => s.setOutputs({ target: { ...target, value: v } })} />
              </Field>
              <Field label="Target label">
                <input className={inputCls} defaultValue={target.label} key={target.label} onBlur={(e) => s.setOutputs({ target: { ...target, label: e.target.value || target.label } })} />
              </Field>
            </div>
          ) : (
            <Button size="sm" tone="ghost" onClick={() => s.setOutputs({ target: { slug: node.slug, value: Math.round(Math.abs(node.initial ?? 0) * 2) || 100000, label: `${node.name} goal` } })}>
              <Icon.Target size={13} /> Track a target on this node
            </Button>
          )}
        </Group>

        {node.dist && stochastic.length > 0 && (
          <Group title="Correlations" aside={<span className="text-[12px] text-ink-3">Gaussian copula</span>}>
            {stochastic.map((o) => {
              const rho = rhoOf(o.slug);
              const mismatch = (o.sampling ?? 'path') !== (node.sampling ?? 'path');
              return (
                <div key={o.slug}>
                  <div className="mb-1 flex items-baseline justify-between text-[12px]">
                    <span className="truncate text-ink-2">{o.name}</span>
                    <span className={`fig ${rho === 0 ? 'text-ink-3' : rho > 0 ? 'text-signal' : 'text-amber'}`}>{rho > 0 ? '+' : ''}{rho.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    aria-label={`Correlation with ${o.name}`}
                    min={-0.95}
                    max={0.95}
                    step={0.05}
                    value={rho}
                    disabled={mismatch}
                    onPointerDown={s.beginGesture}
                    onPointerUp={s.endGesture}
                    onChange={(e) => s.setCorrelation(node.slug, o.slug, Number(e.target.value))}
                    className="h-6 w-full accent-[var(--signal)] disabled:opacity-40"
                  />
                  {mismatch && <p className="text-[12px] text-ink-3">Only drivers with the same sampling can be correlated.</p>}
                </div>
              );
            })}
          </Group>
        )}

        <Group title="Notes">
          <textarea
            aria-label="Notes"
            key={`${node.slug}-note`}
            defaultValue={node.note ?? ''}
            rows={2}
            placeholder="Why this assumption?"
            onBlur={(e) => e.target.value !== (node.note ?? '') && s.setNodeMeta(node.slug, { note: e.target.value })}
            className="well w-full resize-none rounded-lg p-2.5 text-[13px] text-ink outline-none"
          />
        </Group>

        <div className="px-4 pt-2">
          <Button tone="ghost" size="sm" className="text-crimson hover:text-crimson" onClick={() => s.removeNode(node.slug)}>
            <Icon.Trash size={13} /> Delete node
          </Button>
        </div>
      </div>
    </div>
  );
}
