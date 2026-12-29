import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { blackSwanOverlays } from '../engine/blackSwans';
import { diagnose } from '../engine/monteCarlo';
import type { Diagnostic, PairedDiff, SimSummary } from '../engine/types';
import type { Quality } from '../workers/protocol';
import { simClient } from '../workers/simClient';
import { scenarioModel, useStore } from './useStore';

interface SimState {
  a: SimSummary | null;
  b: SimSummary | null;
  diff: PairedDiff | null;
  /** Static diagnostics for the active scenario (parse, references, cycles). */
  diagnostics: Diagnostic[];
  /** Warnings raised while simulating (e.g. repaired correlation matrices). */
  runtime: Diagnostic[];
  error: string | null;
  quality: Quality;
  paths: number;
  ms: number;
  runs: number;
  usesWorker: boolean;
}

export const useSim = create<SimState>()(() => ({
  a: null,
  b: null,
  diff: null,
  diagnostics: [],
  runtime: [],
  error: null,
  quality: 'full',
  paths: 0,
  ms: 0,
  runs: 0,
  usesWorker: true,
}));

/**
 * Drives the worker from the store: every change to the active/compare scenario,
 * black swans or simulation settings requests a run (coalesced in the client).
 * While a control is being dragged, runs are previews; on release one full run follows.
 */
export function useSimulationDriver(): void {
  const doc = useStore((s) => s.doc);
  const activeId = useStore((s) => s.activeBranchId);
  const compareId = useStore((s) => s.compareBranchId);
  const swans = useStore((s) => s.swans);
  const interacting = useStore((s) => s.interacting);
  const ready = useStore((s) => s.ready);

  const a = useMemo(() => scenarioModel(doc, activeId), [doc, activeId]);
  const b = useMemo(() => (compareId ? scenarioModel(doc, compareId) : null), [doc, compareId]);
  const overlays = useMemo(() => blackSwanOverlays(swans, a), [swans, a]);
  useEffect(() => {
    // Idempotent: onMain replaces the listener, so StrictMode / hot reload re-wiring is safe.
    const c = simClient();
    useSim.setState({ usesWorker: c.usesWorker });
    c.onMain(
      (r) =>
        useSim.setState((s) => ({
          a: r.a,
          b: r.b,
          diff: r.diff,
          error: null,
          quality: r.quality,
          paths: r.paths,
          ms: r.ms,
          runs: s.runs + 1,
          runtime: dedupe(r.diagnostics),
        })),
      (e) => useSim.setState({ error: e.message, runtime: dedupe(e.diagnostics) }),
    );
  }, []);

  useEffect(() => {
    if (!ready) return;
    const diags = diagnose(a);
    const errors = diags.filter((d) => d.severity === 'error');
    useSim.setState({ diagnostics: diags });
    if (errors.length) {
      useSim.setState({ error: `${errors.length} formula ${errors.length === 1 ? 'error' : 'errors'}: ${errors[0].slug}: ${errors[0].message}` });
      return;
    }
    const bOk = b && !diagnose(b).some((d) => d.severity === 'error') ? b : null;
    simClient().requestMain({ kind: 'main', a, b: bOk, overlays, config: doc.sim, quality: interacting ? 'preview' : 'full' });
  }, [a, b, overlays, doc.sim, interacting, ready]);
}

function dedupe(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of list) {
    const k = `${d.slug}|${d.message}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}
