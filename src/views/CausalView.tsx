import { AnimatePresence, motion } from 'framer-motion';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { tactile } from '../audio/tactileSound';
import { MenuItem, Popover } from '../components/shell/Popover';
import { Icon } from '../design/icons';
import { IconButton } from '../design/primitives';
import { buildGraph } from '../engine/dag';
import { NODE_KINDS, type Diagnostic, type ModelNode } from '../engine/types';
import { leverValue, value as fmtValue } from '../lib/format';
import { monthLabel, monthOfStep } from '../lib/months';
import { useActiveModel, useDebounced, useLatest, useSwanOverlays } from '../store/hooks';
import { useSim } from '../store/useSim';
import { useStore } from '../store/useStore';
import type { ProbeMsg } from '../workers/protocol';
import { simClient } from '../workers/simClient';
import { Inspector } from './causal/Inspector';
import { KIND_COLOR, KIND_LABEL } from './causal/kinds';

const NW = 196;
const NH = 80;
const GRID = 24;

type Probe = ProbeMsg['nodes'];
interface View {
  x: number;
  y: number;
  k: number;
}

const snap = (v: number) => Math.round(v / GRID) * GRID;

function bezier(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.5);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

export function CausalView() {
  const model = useActiveModel();
  const doc = useStore((s) => s.doc);
  const selected = useStore((s) => s.selectedSlug);
  const select = useStore((s) => s.select);
  const moveNode = useStore((s) => s.moveNode);
  const addNode = useStore((s) => s.addNode);
  const connect = useStore((s) => s.connect);
  const removeNode = useStore((s) => s.removeNode);
  const diagnostics = useSim((s) => s.diagnostics);
  const runtime = useSim((s) => s.runtime);

  const [month, setMonth] = useState<number | null>(null);
  const T = model.horizon;
  const m = Math.min(month ?? T, T);

  /* Per-node P10/P50/P90 trajectories (debounced side request). */
  const probeModel = useDebounced(model, 220);
  const overlays = useSwanOverlays(probeModel);
  const probe = useLatest<Probe>(
    () =>
      simClient()
        .request({ kind: 'probe', model: probeModel, overlays, config: doc.sim })
        .then((r) => (r.kind === 'probe' ? r.nodes : {})),
    [probeModel, overlays, doc.sim],
  ).data;

  const graph = useMemo(() => buildGraph(model), [model]);
  const diagBySlug = useMemo(() => {
    const map = new Map<string, Diagnostic[]>();
    for (const d of [...diagnostics, ...runtime]) map.set(d.slug, [...(map.get(d.slug) ?? []), d]);
    return map;
  }, [diagnostics, runtime]);

  /* ───── Pan / zoom ───── */
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const fitted = useRef<string | null>(null);

  const fit = useCallback(() => {
    const el = host.current;
    if (!el || !model.nodes.length) return;
    const r = el.getBoundingClientRect();
    const xs = model.nodes.map((n) => n.position.x);
    const ys = model.nodes.map((n) => n.position.y);
    const minX = Math.min(...xs) - 40;
    const minY = Math.min(...ys) - 40;
    const w = Math.max(...xs) + NW + 40 - minX;
    const h = Math.max(...ys) + NH + 40 - minY;
    const k = Math.max(0.35, Math.min(1.1, Math.min(r.width / w, (r.height - 56) / h)));
    setView({ k, x: (r.width - w * k) / 2 - minX * k, y: 56 + (r.height - 56 - h * k) / 2 - minY * k });
  }, [model.nodes]);

  useLayoutEffect(() => {
    if (fitted.current === doc.id) return;
    fitted.current = doc.id;
    fit();
  }, [doc.id, fit]);

  const toWorld = (clientX: number, clientY: number) => {
    const r = host.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: (clientX - r.left - view.x) / view.k, y: (clientY - r.top - view.y) / view.k };
  };

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const r = host.current?.getBoundingClientRect();
    if (!r) return;
    const px = cx ?? r.width / 2;
    const py = cy ?? r.height / 2;
    setView((v) => {
      const k = Math.max(0.3, Math.min(2.2, v.k * factor));
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  };

  // Native non-passive listener: pinch (ctrl+wheel) must not zoom the page itself.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const k0 = Math.exp(-e.deltaY * 0.01);
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        setView((v) => {
          const k = Math.max(0.3, Math.min(2.2, v.k * k0));
          return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
        });
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /* ───── Interaction state ───── */
  const [drag, setDrag] = useState<{ slug: string; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const [wire, setWire] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const pan = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const [panning, setPanning] = useState(false);

  const onBgDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target as Element).hasAttribute('data-bg')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    setPanning(true);
  };
  const onBgMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (pan.current) {
      const p = pan.current;
      setView((v) => ({ ...v, x: p.vx + e.clientX - p.x, y: p.vy + e.clientY - p.y }));
      return;
    }
    if (drag) {
      const w = toWorld(e.clientX, e.clientY);
      setDrag({ ...drag, x: w.x - drag.dx, y: w.y - drag.dy, moved: drag.moved || Math.hypot(w.x - drag.dx - drag.x, w.y - drag.dy - drag.y) > 2 });
    }
    if (wire) {
      const w = toWorld(e.clientX, e.clientY);
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node]');
      const over = hit?.dataset.node ?? null;
      setWire({ ...wire, x: w.x, y: w.y, over: over !== wire.from ? over : null });
    }
  };
  const onBgUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (pan.current) {
      const moved = Math.hypot(e.clientX - pan.current.x, e.clientY - pan.current.y) > 3;
      pan.current = null;
      setPanning(false);
      if (!moved) select(null);
      return;
    }
    if (drag) {
      if (drag.moved) {
        moveNode(drag.slug, { x: snap(drag.x), y: snap(drag.y) });
        tactile.play('thock', 0.6);
      } else {
        select(drag.slug);
        tactile.play('tick');
      }
      setDrag(null);
    }
    if (wire) {
      if (wire.over) {
        connect(wire.from, wire.over);
        tactile.play('clack', 0.7);
      }
      setWire(null);
    }
  };

  const startNodeDrag = (e: RPointerEvent, n: ModelNode) => {
    e.stopPropagation();
    host.current?.setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    setDrag({ slug: n.slug, dx: w.x - n.position.x, dy: w.y - n.position.y, x: n.position.x, y: n.position.y, moved: false });
  };
  const startWire = (e: RPointerEvent, n: ModelNode) => {
    e.stopPropagation();
    host.current?.setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    setWire({ from: n.slug, x: w.x, y: w.y, over: null });
  };

  const onNodeKey = (e: KeyboardEvent, n: ModelNode) => {
    const step = e.shiftKey ? GRID * 4 : GRID;
    const mv = (dx: number, dy: number) => {
      e.preventDefault();
      moveNode(n.slug, { x: n.position.x + dx, y: n.position.y + dy });
    };
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(n.slug);
    } else if (e.key === 'ArrowLeft') mv(-step, 0);
    else if (e.key === 'ArrowRight') mv(step, 0);
    else if (e.key === 'ArrowUp') mv(0, -step);
    else if (e.key === 'ArrowDown') mv(0, step);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeNode(n.slug);
    } else if (e.key === 'Escape') select(null);
  };

  const pos = (n: ModelNode) => (drag && drag.slug === n.slug ? { x: drag.x, y: drag.y } : n.position);
  const bySlug = useMemo(() => new Map(model.nodes.map((n) => [n.slug, n])), [model.nodes]);

  /* Conduit magnitude normalisation (log scale of |P50| at the chosen month). */
  const maxMag = useMemo(() => {
    if (!probe) return 1;
    let mx = 1;
    for (const k in probe) mx = Math.max(mx, Math.abs(probe[k].p50[m] ?? 0));
    return Math.log10(1 + mx);
  }, [probe, m]);

  const edges: { from: string; to: string; lagged: boolean }[] = [];
  for (const g of graph.nodes.values()) {
    for (const d of new Set(g.deps)) if (bySlug.has(d)) edges.push({ from: d, to: g.slug, lagged: false });
    for (const d of new Set(g.lagged)) if (bySlug.has(d) && d !== g.slug) edges.push({ from: d, to: g.slug, lagged: true });
  }

  const selectedNode = selected ? bySlug.get(selected) : undefined;
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;

  return (
    <div className="relative h-full min-h-0 p-2 pt-0 lg:p-3 lg:pt-0">
      <div className="slab relative h-full overflow-hidden rounded-2xl">
        {/* Toolbar */}
        <div className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-2 p-3">
          <h1 className="mr-1 text-[15px] font-semibold text-ink">Causal model</h1>
          <Popover
            label="Add node"
            width="w-56"
            trigger={(p) => (
              <button type="button" {...p} className="flex h-9 items-center gap-1.5 rounded-lg border border-line bg-elev px-2.5 text-[12.5px] font-medium text-ink shadow-[var(--shadow-1)] hover:border-line-strong">
                <Icon.Plus size={13} /> Add node
              </button>
            )}
          >
            {(close) =>
              NODE_KINDS.map((k) => (
                <MenuItem
                  key={k}
                  icon={<span className="h-2 w-2 rounded-[2px]" style={{ background: KIND_COLOR[k] }} />}
                  onSelect={() => {
                    close();
                    const r = host.current?.getBoundingClientRect();
                    const c = r ? toWorld(r.left + r.width / 2, r.top + r.height / 2) : { x: 0, y: 0 };
                    addNode(k, { x: snap(c.x - NW / 2), y: snap(c.y - NH / 2) });
                  }}
                >
                  {KIND_LABEL[k]}
                </MenuItem>
              ))
            }
          </Popover>
          <label className="flex h-9 items-center gap-2 rounded-lg px-1 text-[12.5px] text-ink-2">
            Values at
            <select value={m} onChange={(e) => setMonth(Number(e.target.value))} className="well fig h-8 rounded-md px-1.5 text-[12px] text-ink">
              {Array.from(new Set([1, 3, 6, 12, 24, 36, 48, 60, 84, 120, T].filter((x) => x <= T))).sort((a, b) => a - b).map((t) => (
                <option key={t} value={t}>
                  {monthLabel(monthOfStep(model.startMonth, t))} (m{t})
                </option>
              ))}
            </select>
          </label>
          {errorCount > 0 && (
            <span role="status" className="flex h-8 items-center gap-1.5 rounded-full bg-[var(--crimson-dim)] px-2.5 text-[12px] text-crimson">
              {errorCount} formula {errorCount === 1 ? 'error' : 'errors'}
            </span>
          )}
          <div className="ml-auto flex items-center gap-0.5 rounded-lg bg-[var(--glass)] backdrop-blur-md">
            <IconButton label="Zoom out" onClick={() => zoomAt(1 / 1.2)}>
              <span className="text-[16px] leading-none">−</span>
            </IconButton>
            <span className="fig w-11 text-center text-[12px] text-ink-2">{Math.round(view.k * 100)}%</span>
            <IconButton label="Zoom in" onClick={() => zoomAt(1.2)}>
              <span className="text-[16px] leading-none">+</span>
            </IconButton>
            <button type="button" onClick={fit} className="h-9 rounded-lg px-2.5 text-[12.5px] text-ink-2 hover:text-ink">
              Fit
            </button>
          </div>
        </div>

        {/* Canvas */}
        <div
          ref={host}
          data-bg
          className="engraved absolute inset-0 touch-none select-none"
          style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${GRID * view.k}px ${GRID * view.k}px`, cursor: panning ? 'grabbing' : 'default' }}
          onPointerDown={onBgDown}
          onPointerMove={onBgMove}
          onPointerUp={onBgUp}
          onPointerCancel={onBgUp}
        >
          <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
              {edges.map((e) => {
                const a = bySlug.get(e.from);
                const b = bySlug.get(e.to);
                if (!a || !b) return null;
                const pa = pos(a);
                const pb = pos(b);
                const d = bezier(pa.x + NW, pa.y + NH / 2, pb.x, pb.y + NH / 2);
                const mag = probe?.[e.from] ? Math.log10(1 + Math.abs(probe[e.from].p50[m] ?? 0)) / maxMag : 0.3;
                const hot = selected === e.from || selected === e.to;
                const w = 1 + mag * 3.2;
                return (
                  <g key={`${e.from}>${e.to}${e.lagged ? '~' : ''}`}>
                    <path d={d} fill="none" stroke={hot ? 'var(--signal)' : 'var(--line-strong)'} strokeOpacity={hot ? 0.55 : 1} strokeWidth={w} strokeDasharray={e.lagged ? '5 5' : undefined} />
                    {!e.lagged && (
                      <path
                        d={d}
                        fill="none"
                        className="conduit-pulse"
                        stroke={hot ? 'var(--signal)' : 'var(--ink-3)'}
                        strokeOpacity={hot ? 0.95 : 0.45}
                        strokeWidth={Math.max(1, w * 0.55)}
                        strokeLinecap="round"
                        style={{ ['--flow-speed' as string]: `${(2.8 - mag * 1.9).toFixed(2)}s` }}
                      />
                    )}
                  </g>
                );
              })}
              {wire &&
                (() => {
                  const a = bySlug.get(wire.from);
                  if (!a) return null;
                  const pa = pos(a);
                  const tgt = wire.over ? bySlug.get(wire.over) : null;
                  const x2 = tgt ? tgt.position.x : wire.x;
                  const y2 = tgt ? tgt.position.y + NH / 2 : wire.y;
                  return <path d={bezier(pa.x + NW, pa.y + NH / 2, x2, y2)} fill="none" stroke="var(--amber)" strokeWidth={2} strokeDasharray="4 4" />;
                })()}
            </svg>

            {model.nodes.map((n) => (
              <NodeCard
                key={n.id}
                node={n}
                pos={pos(n)}
                dragging={drag?.slug === n.slug}
                selected={selected === n.slug}
                wireTarget={wire?.over === n.slug}
                diags={diagBySlug.get(n.slug)}
                probe={probe?.[n.slug]}
                month={m}
                isPrimary={n.slug === model.outputs.primary}
                isCash={n.slug === model.outputs.cash}
                onBodyDown={startNodeDrag}
                onPortDown={startWire}
                onKey={onNodeKey}
              />
            ))}
          </div>
        </div>

        <p className="pointer-events-none absolute bottom-3 left-3 hidden max-w-[52ch] text-[12px] text-ink-3 md:block">
          Drag the right port onto another node to wire it in. Dashed links read last month's value through prev(). Arrow keys move a focused node.
        </p>

        {/* Inspector drawer */}
        <AnimatePresence>
          {selectedNode && (
            <motion.aside
              key="inspector"
              aria-label={`Inspector: ${selectedNode.name}`}
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0, transition: { duration: 0.12 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="slab-raised absolute bottom-2 right-2 top-2 z-20 w-[calc(100%-1rem)] overflow-hidden rounded-xl sm:w-[372px]"
            >
              <Inspector node={selectedNode} model={model} onClose={() => select(null)} />
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ───────────────────────── Node card ───────────────────────── */

interface NodeCardProps {
  node: ModelNode;
  pos: { x: number; y: number };
  dragging: boolean;
  selected: boolean;
  wireTarget: boolean;
  diags: Diagnostic[] | undefined;
  probe: Probe[string] | undefined;
  month: number;
  isPrimary: boolean;
  isCash: boolean;
  onBodyDown: (e: RPointerEvent, n: ModelNode) => void;
  onPortDown: (e: RPointerEvent, n: ModelNode) => void;
  onKey: (e: KeyboardEvent, n: ModelNode) => void;
}

const NodeCard = memo(function NodeCard({ node, pos, dragging, selected, wireTarget, diags, probe, month, isPrimary, isCash, onBodyDown, onPortDown, onKey }: NodeCardProps) {
  const err = diags?.find((d) => d.severity === 'error');
  const warn = !err && diags?.find((d) => d.severity === 'warning');
  const v = probe ? probe.p50[month] : null;
  const spark = useMemo(() => (probe ? sparkPath(probe.p10, probe.p50, probe.p90) : null), [probe]);
  const ring = err ? 'var(--crimson)' : selected ? 'var(--signal)' : wireTarget ? 'var(--amber)' : undefined;

  return (
    <motion.div
      data-node={node.slug}
      className="absolute left-0 top-0"
      style={{ width: NW, height: NH, zIndex: dragging ? 5 : selected ? 4 : 1 }}
      initial={false}
      animate={{ x: pos.x, y: pos.y, scale: dragging ? 1.03 : 1 }}
      transition={dragging ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 34 }}
    >
      {/* Input port */}
      <span aria-hidden="true" className="absolute -left-[5px] top-1/2 h-[10px] w-[10px] -translate-y-1/2 rounded-full border border-line-strong bg-[var(--base)]" />
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${node.name}, ${KIND_LABEL[node.kind]}${err ? `, error: ${err.message}` : ''}. Press Enter to inspect.`}
        onPointerDown={(e) => onBodyDown(e, node)}
        onKeyDown={(e) => onKey(e, node)}
        className="flex h-full w-full cursor-grab touch-none flex-col justify-between rounded-xl border bg-elev px-3 py-2.5 active:cursor-grabbing"
        style={{
          borderColor: ring ?? 'var(--line)',
          boxShadow: dragging ? 'var(--shadow-2)' : ring ? `0 0 0 1px ${ring}, var(--shadow-1)` : 'var(--shadow-1)',
        }}
      >
        <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
          <span className="h-[7px] w-[7px] shrink-0 rounded-[2px]" style={{ background: KIND_COLOR[node.kind] }} />
          <span className="truncate">{KIND_LABEL[node.kind]}</span>
          {node.dist && <span title="Stochastic input" className="text-amber">∿</span>}
          <span className="ml-auto flex gap-1">
            {isPrimary && <span className="rounded bg-[var(--signal-dim)] px-1 text-[10px] text-signal">terrain</span>}
            {isCash && <span className="rounded bg-[var(--line)] px-1 text-[10px] text-ink-2">cash</span>}
          </span>
        </div>
        <div className="truncate text-[13.5px] font-medium leading-tight text-ink">{node.name}</div>
        <div className="flex items-end justify-between gap-2">
          <span className={`fig truncate text-[12px] ${err ? 'text-crimson' : warn ? 'text-amber' : 'text-ink-2'}`}>
            {err ? 'Formula error' : node.lever ? leverValue(node.lever.value, node.lever.unit) : v !== null ? fmtValue(v) : '…'}
          </span>
          {spark && (
            <svg width="64" height="18" viewBox="0 0 64 18" aria-hidden="true" className="shrink-0">
              <path d={spark.band} fill="var(--signal)" fillOpacity={0.14} />
              <path d={spark.mid} fill="none" stroke="var(--signal)" strokeWidth={1.2} />
            </svg>
          )}
        </div>
      </div>
      {/* Output port */}
      <span
        role="presentation"
        title="Drag to wire into another node"
        onPointerDown={(e) => onPortDown(e, node)}
        className="absolute -right-[9px] top-1/2 flex h-[18px] w-[18px] -translate-y-1/2 cursor-crosshair touch-none items-center justify-center rounded-full"
      >
        <span className="h-[10px] w-[10px] rounded-full border border-[var(--amber)] bg-[var(--base)] transition-transform hover:scale-125" />
      </span>
    </motion.div>
  );
});

function sparkPath(p10: Float32Array, p50: Float32Array, p90: Float32Array): { band: string; mid: string } {
  const T = p50.length - 1;
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t <= T; t++) {
    lo = Math.min(lo, p10[t]);
    hi = Math.max(hi, p90[t]);
  }
  const span = hi - lo || 1;
  const x = (t: number) => (t / Math.max(1, T)) * 62 + 1;
  const y = (v: number) => 17 - ((v - lo) / span) * 16;
  let mid = '';
  let up = '';
  let dn = '';
  for (let t = 0; t <= T; t++) {
    mid += `${t ? 'L' : 'M'}${x(t).toFixed(1)},${y(p50[t]).toFixed(1)}`;
    up += `${t ? 'L' : 'M'}${x(t).toFixed(1)},${y(p90[t]).toFixed(1)}`;
  }
  for (let t = T; t >= 0; t--) dn += `L${x(t).toFixed(1)},${y(p10[t]).toFixed(1)}`;
  return { band: `${up}${dn}Z`, mid };
}

