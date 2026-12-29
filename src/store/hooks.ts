import { useEffect, useMemo, useRef, useState } from 'react';
import { blackSwanOverlays } from '../engine/blackSwans';
import { BASELINE_ID, type Model, type Overlay } from '../engine/types';
import { WORLD_BUILDERS, type WorldKey } from './worlds';
import { scenarioColor, scenarioModel, scenarioName, useStore } from './useStore';

/** Materialized model of the active scenario (memoized; never select derived objects in zustand). */
export function useActiveModel(): Model {
  const doc = useStore((s) => s.doc);
  const id = useStore((s) => s.activeBranchId);
  return useMemo(() => scenarioModel(doc, id), [doc, id]);
}

export function useScenarioMeta(): { a: { name: string; color: string }; b: { name: string; color: string } | null } {
  const doc = useStore((s) => s.doc);
  const id = useStore((s) => s.activeBranchId);
  const cmp = useStore((s) => s.compareBranchId);
  return useMemo(
    () => ({
      a: { name: scenarioName(doc, id), color: id === BASELINE_ID ? 'var(--signal)' : scenarioColor(doc, id) },
      b: cmp ? { name: scenarioName(doc, cmp), color: cmp === BASELINE_ID ? 'var(--signal)' : scenarioColor(doc, cmp) } : null,
    }),
    [doc, id, cmp],
  );
}

export function useSwanOverlays(model: Model): Overlay[] {
  const swans = useStore((s) => s.swans);
  return useMemo(() => blackSwanOverlays(swans, model), [swans, model]);
}

const factoryCache = new Map<WorldKey, Map<string, number>>();

/** Factory lever positions of the workspace's starter world: the detent a fader snaps and resets to. */
export function factoryLevers(world: WorldKey): Map<string, number> {
  let m = factoryCache.get(world);
  if (!m) {
    m = new Map();
    for (const n of WORLD_BUILDERS[world]().model.nodes) if (n.lever) m.set(n.slug, n.lever.value);
    factoryCache.set(world, m);
  }
  return m;
}

/** Debounce a fast-changing value (side requests such as tornado/probe). */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Latest-wins async side request: ignores results that arrive after a newer request started. */
export function useLatest<T>(run: () => Promise<T> | null, deps: readonly unknown[]): { data: T | null; loading: boolean; error: string | null } {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: false, error: null });
  const seq = useRef(0);
  useEffect(() => {
    const p = run();
    if (!p) return;
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    p.then(
      (data) => id === seq.current && setState({ data, loading: false, error: null }),
      (e: unknown) => id === seq.current && setState((s) => ({ data: s.data, loading: false, error: e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Simulation failed' })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** True when keyboard focus is in a text-entry control (global hotkeys must yield). */
export function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['range', 'checkbox', 'radio', 'button', 'submit'].includes(type);
  }
  return (el as HTMLElement).isContentEditable;
}
