import { create } from 'zustand';
import { materialize, upsertPatch } from '../engine/branches';
import { BLACK_SWANS, type BlackSwanId } from '../engine/blackSwans';
import { collectRefs, tryParse } from '../engine/parser';
import { BASELINE_ID, type Branch, type Distribution, type Model, type ModelNode, type NodeKind, type Patch, type Sampling } from '../engine/types';
import { addMonths } from '../lib/months';
import { deleteDoc, kvGet, kvSet, loadAll, saveDoc } from './db';
import { docFromWorld, newNode, uid, validateDoc } from './docFactory';
import type { Actual, CameraPreset, Theme, Toast, ViewKey, WorkspaceDoc, WorkspaceMeta } from './types';
import { branchColor, type WorldKey } from './worlds';

const HISTORY_LIMIT = 120;

interface State {
  ready: boolean;
  persistent: boolean;
  doc: WorkspaceDoc;
  workspaces: WorkspaceMeta[];
  past: WorkspaceDoc[];
  future: WorkspaceDoc[];
  gestureBase: WorkspaceDoc | null;

  view: ViewKey;
  activeBranchId: string;
  compareBranchId: string | null;
  swans: BlackSwanId[];
  selectedSlug: string | null;
  camera: CameraPreset;
  scrub: number | null;
  theme: Theme;
  muted: boolean;
  paletteOpen: boolean;
  decisionOpen: boolean;
  reportOpen: boolean;
  toasts: Toast[];
  /** Set while a fader/dial is being dragged; the sim runs in preview quality. */
  interacting: boolean;
}

interface Actions {
  init(): Promise<void>;
  setView(v: ViewKey): void;
  setTheme(t: Theme): void;
  setMuted(m: boolean): void;
  setCamera(c: CameraPreset): void;
  setScrub(m: number | null): void;
  openPalette(open: boolean): void;
  openDecision(open: boolean): void;
  openReport(open: boolean): void;
  toast(text: string, tone?: Toast['tone'], action?: Toast['action']): void;
  dismissToast(id: string): void;

  /* history */
  commit(mutate: (d: WorkspaceDoc) => WorkspaceDoc): void;
  beginGesture(): void;
  endGesture(): void;
  undo(): void;
  redo(): void;

  /* workspaces */
  createFromWorld(key: WorldKey): void;
  switchWorkspace(id: string): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;
  renameWorkspace(name: string): void;
  importSnapshot(json: unknown): boolean;

  /* scenario editing (routes to the active branch when one is active) */
  setLever(slug: string, value: number): void;
  setFormula(slug: string, formula: string): void;
  setDist(slug: string, dist: Distribution | null): void;
  setSampling(slug: string, sampling: Sampling): void;
  setInitial(slug: string, value: number): void;
  setNodeMeta(slug: string, meta: Partial<Pick<ModelNode, 'name' | 'kind' | 'note' | 'once'>>): void;
  renameSlug(slug: string, next: string): boolean;
  setLeverSpec(slug: string, spec: Partial<NonNullable<ModelNode['lever']>>): void;
  moveNode(slug: string, pos: { x: number; y: number }): void;
  addNode(kind: NodeKind, pos: { x: number; y: number }): string;
  removeNode(slug: string): void;
  connect(from: string, to: string): void;
  select(slug: string | null): void;
  setCorrelation(a: string, b: string, rho: number): void;
  setOutputs(patch: Partial<Model['outputs']>): void;
  setHorizon(h: number): void;
  setSim(patch: Partial<WorkspaceDoc['sim']>): void;

  /* branches */
  setActiveBranch(id: string): void;
  setCompare(id: string | null): void;
  fork(name?: string): string;
  renameBranch(id: string, name: string): void;
  deleteBranch(id: string): void;
  resetBranchField(id: string, key: string): void;

  /* stress */
  toggleSwan(id: BlackSwanId): void;
  clearSwans(): void;

  /* pulse */
  addActual(a: Omit<Actual, 'id'>): void;
  removeActual(id: string): void;
  importActuals(rows: Omit<Actual, 'id'>[]): number;
  reanchor(): void;
}

export type Store = State & Actions;

const initialDoc = docFromWorld('indie-saas');

function meta(d: WorkspaceDoc): WorkspaceMeta {
  return { id: d.id, name: d.name, world: d.world, updatedAt: d.updatedAt };
}

/* Apply an edit to the baseline or, when a branch is active, record it as a branch patch. */
function routePatch(doc: WorkspaceDoc, activeBranchId: string, patch: Extract<Patch, { op: 'set' }>): WorkspaceDoc {
  if (activeBranchId === BASELINE_ID) {
    const m = materialize(doc.baseline, { id: '', name: '', color: '', createdAt: 0, patches: [patch] });
    return { ...doc, baseline: m };
  }
  return {
    ...doc,
    branches: doc.branches.map((b) => (b.id === activeBranchId ? upsertPatch(b, patch, doc.baseline) : b)),
  };
}

function mapNode(doc: WorkspaceDoc, slug: string, f: (n: ModelNode) => ModelNode): WorkspaceDoc {
  return { ...doc, baseline: { ...doc.baseline, nodes: doc.baseline.nodes.map((n) => (n.slug === slug ? f(n) : n)) } };
}

function renameRefs(formula: string, from: string, to: string): string {
  const parsed = tryParse(formula);
  if (!parsed.ok) return formula;
  const refs = collectRefs(parsed.expr)
    .filter((r) => r.name === from)
    .sort((a, b) => b.start - a.start);
  let out = formula;
  for (const r of refs) out = out.slice(0, r.start) + to + out.slice(r.end);
  return out;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<Store>()((set, get) => {
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { doc, persistent } = get();
      if (!persistent) return;
      void saveDoc(doc);
      void kvSet('lastWorkspace', doc.id);
    }, 450);
  };

  const replaceDoc = (doc: WorkspaceDoc) => {
    const stamped = { ...doc, updatedAt: Date.now() };
    set((s) => ({ doc: stamped, workspaces: s.workspaces.map((w) => (w.id === stamped.id ? meta(stamped) : w)) }));
    scheduleSave();
  };

  const scenarioPatch = (patch: Extract<Patch, { op: 'set' }>) => {
    const { gestureBase, activeBranchId } = get();
    const next = routePatch(get().doc, activeBranchId, patch);
    if (gestureBase) replaceDoc(next);
    else get().commit(() => next);
  };

  return {
    ready: false,
    persistent: true,
    doc: initialDoc,
    workspaces: [meta(initialDoc)],
    past: [],
    future: [],
    gestureBase: null,
    view: 'horizon',
    activeBranchId: BASELINE_ID,
    compareBranchId: null,
    swans: [],
    selectedSlug: null,
    camera: 'isometric',
    scrub: null,
    theme: 'obsidian',
    muted: true,
    paletteOpen: false,
    decisionOpen: false,
    reportOpen: false,
    toasts: [],
    interacting: false,

    async init() {
      const [docs, last, theme, muted] = await Promise.all([loadAll(), kvGet('lastWorkspace'), kvGet('theme'), kvGet('muted')]);
      const persistent = typeof indexedDB !== 'undefined';
      let doc = docs.find((d) => d.id === last) ?? docs[0];
      let list = docs;
      if (!doc) {
        doc = get().doc;
        list = [doc];
        void saveDoc(doc);
      }
      set({
        ready: true,
        persistent,
        doc,
        workspaces: list.map(meta),
        theme: theme === 'alabaster' ? 'alabaster' : 'obsidian',
        muted: muted !== 'false',
      });
    },

    setView: (view) => set({ view }),
    setTheme: (theme) => {
      set({ theme });
      void kvSet('theme', theme);
    },
    setMuted: (muted) => {
      set({ muted });
      void kvSet('muted', String(muted));
    },
    setCamera: (camera) => set({ camera }),
    setScrub: (scrub) => set({ scrub }),
    openPalette: (paletteOpen) => set({ paletteOpen }),
    openDecision: (decisionOpen) => set({ decisionOpen, paletteOpen: false }),
    openReport: (reportOpen) => set({ reportOpen, paletteOpen: false }),
    toast(text, tone = 'neutral', action) {
      const id = uid('t');
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone, action }] }));
      setTimeout(() => get().dismissToast(id), action ? 6500 : 3800);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    commit(mutate) {
      const prev = get().doc;
      const next = mutate(prev);
      if (next === prev) return;
      set((s) => ({ past: [...s.past.slice(-HISTORY_LIMIT + 1), prev], future: [] }));
      replaceDoc(next);
    },
    beginGesture() {
      if (!get().gestureBase) set({ gestureBase: get().doc, interacting: true });
    },
    endGesture() {
      const base = get().gestureBase;
      set({ gestureBase: null, interacting: false });
      if (base && base !== get().doc) set((s) => ({ past: [...s.past.slice(-HISTORY_LIMIT + 1), base], future: [] }));
    },
    undo() {
      const { past, doc } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      set((s) => ({ past: s.past.slice(0, -1), future: [doc, ...s.future].slice(0, HISTORY_LIMIT) }));
      replaceDoc(prev);
      get().toast('Undone');
    },
    redo() {
      const { future, doc } = get();
      if (!future.length) return;
      const next = future[0];
      set((s) => ({ future: s.future.slice(1), past: [...s.past, doc] }));
      replaceDoc(next);
      get().toast('Redone');
    },

    createFromWorld(key) {
      const doc = docFromWorld(key);
      set((s) => ({
        doc,
        workspaces: [meta(doc), ...s.workspaces],
        past: [],
        future: [],
        activeBranchId: BASELINE_ID,
        compareBranchId: null,
        selectedSlug: null,
        swans: [],
        scrub: null,
      }));
      void saveDoc(doc);
      void kvSet('lastWorkspace', doc.id);
      get().toast(`Opened ${doc.name}`, 'good');
    },
    async switchWorkspace(id) {
      if (id === get().doc.id) return;
      const docs = await loadAll();
      const doc = docs.find((d) => d.id === id);
      if (!doc) return;
      set({ doc, past: [], future: [], activeBranchId: BASELINE_ID, compareBranchId: null, selectedSlug: null, swans: [], scrub: null, workspaces: docs.map(meta) });
      void kvSet('lastWorkspace', id);
    },
    async deleteWorkspace(id) {
      const remaining = get().workspaces.filter((w) => w.id !== id);
      await deleteDoc(id);
      if (id === get().doc.id) {
        if (remaining.length) {
          set({ workspaces: remaining });
          await get().switchWorkspace(remaining[0].id);
        } else get().createFromWorld('indie-saas');
      } else set({ workspaces: remaining });
    },
    renameWorkspace(name) {
      get().commit((d) => ({ ...d, name: name.trim() || d.name }));
    },
    importSnapshot(json) {
      const r = validateDoc(json);
      if (!r.ok) {
        get().toast(r.error, 'bad');
        return false;
      }
      set((s) => ({ doc: r.doc, workspaces: [meta(r.doc), ...s.workspaces], past: [], future: [], activeBranchId: BASELINE_ID, compareBranchId: null, selectedSlug: null }));
      void saveDoc(r.doc);
      get().toast(`Imported ${r.doc.name}`, 'good');
      return true;
    },

    setLever: (slug, value) => scenarioPatch({ op: 'set', slug, field: 'lever', value }),
    setFormula: (slug, formula) => scenarioPatch({ op: 'set', slug, field: 'formula', value: formula }),
    setDist: (slug, dist) => scenarioPatch({ op: 'set', slug, field: 'dist', value: dist }),
    setSampling: (slug, sampling) => scenarioPatch({ op: 'set', slug, field: 'sampling', value: sampling }),
    setInitial: (slug, value) => scenarioPatch({ op: 'set', slug, field: 'initial', value }),
    setNodeMeta(slug, m) {
      if (m.once !== undefined) scenarioPatch({ op: 'set', slug, field: 'once', value: m.once });
      const rest = { ...m };
      delete rest.once;
      if (Object.keys(rest).length) get().commit((d) => mapNode(d, slug, (n) => ({ ...n, ...rest })));
    },
    renameSlug(slug, next) {
      const doc = get().doc;
      if (slug === next) return true;
      if (!/^[a-z_][a-z0-9_]*$/.test(next) || doc.baseline.nodes.some((n) => n.slug === next)) return false;
      const fix = (n: ModelNode): ModelNode => ({ ...n, slug: n.slug === slug ? next : n.slug, formula: renameRefs(n.formula, slug, next) });
      get().commit((d) => ({
        ...d,
        baseline: {
          ...d.baseline,
          nodes: d.baseline.nodes.map(fix),
          correlations: d.baseline.correlations.map((c) => ({ ...c, a: c.a === slug ? next : c.a, b: c.b === slug ? next : c.b })),
          outputs: {
            primary: d.baseline.outputs.primary === slug ? next : d.baseline.outputs.primary,
            cash: d.baseline.outputs.cash === slug ? next : d.baseline.outputs.cash,
            target: d.baseline.outputs.target && d.baseline.outputs.target.slug === slug ? { ...d.baseline.outputs.target, slug: next } : d.baseline.outputs.target,
          },
        },
        branches: d.branches.map((b) => ({
          ...b,
          patches: b.patches.map((p) =>
            p.op === 'add'
              ? p
              : p.op === 'remove'
                ? p.slug === slug
                  ? { ...p, slug: next }
                  : p
                : { ...p, slug: p.slug === slug ? next : p.slug, ...(p.field === 'formula' ? { value: renameRefs(p.value, slug, next) } : {}) } as Patch,
          ),
        })),
      }));
      set({ selectedSlug: next });
      return true;
    },
    setLeverSpec(slug, spec) {
      get().commit((d) => mapNode(d, slug, (n) => (n.lever ? { ...n, lever: { ...n.lever, ...spec } } : n)));
    },
    moveNode(slug, pos) {
      const d = mapNode(get().doc, slug, (n) => ({ ...n, position: pos }));
      if (get().gestureBase) replaceDoc(d);
      else get().commit(() => d);
    },
    addNode(kind, pos) {
      const taken = new Set(get().doc.baseline.nodes.map((n) => n.slug));
      const node = newNode(kind, pos, taken);
      get().commit((d) => ({ ...d, baseline: { ...d.baseline, nodes: [...d.baseline.nodes, node] } }));
      set({ selectedSlug: node.slug });
      return node.slug;
    },
    removeNode(slug) {
      const d = get().doc;
      if (slug === d.baseline.outputs.cash || slug === d.baseline.outputs.primary) {
        get().toast('That node drives the main outputs; point Outputs elsewhere before deleting it.', 'bad');
        return;
      }
      get().commit((doc) => ({
        ...doc,
        baseline: {
          ...doc.baseline,
          nodes: doc.baseline.nodes.filter((n) => n.slug !== slug),
          correlations: doc.baseline.correlations.filter((c) => c.a !== slug && c.b !== slug),
          outputs: doc.baseline.outputs.target?.slug === slug ? { ...doc.baseline.outputs, target: null } : doc.baseline.outputs,
        },
        branches: doc.branches.map((b) => ({ ...b, patches: b.patches.filter((p) => (p.op === 'add' ? p.node.slug !== slug : p.slug !== slug)) })),
      }));
      set({ selectedSlug: null });
      get().toast('Node deleted', 'neutral', { label: 'Undo', run: () => get().undo() });
    },
    connect(from, to) {
      if (from === to) return;
      const model = materialize(get().doc.baseline, get().doc.branches.find((b) => b.id === get().activeBranchId));
      const target = model.nodes.find((n) => n.slug === to);
      if (!target) return;
      const parsed = tryParse(target.formula || '0');
      if (parsed.ok && collectRefs(parsed.expr).some((r) => r.name === from && !r.lagged)) {
        get().toast(`${to} already reads ${from}`);
        return;
      }
      const f = target.formula.trim();
      const next = !f || f === '0' ? from : `${f} + ${from}`;
      get().setFormula(to, next);
      get().toast(`Wired ${from} into ${to}`, 'good', { label: 'Undo', run: () => get().undo() });
    },
    select: (selectedSlug) => set({ selectedSlug }),
    setCorrelation(a, b, rho) {
      const r = Math.max(-0.99, Math.min(0.99, rho));
      const d = get().doc;
      const rest = d.baseline.correlations.filter((c) => !((c.a === a && c.b === b) || (c.a === b && c.b === a)));
      const next = r === 0 ? rest : [...rest, { a, b, rho: r }];
      const updated = { ...d, baseline: { ...d.baseline, correlations: next } };
      if (get().gestureBase) replaceDoc(updated);
      else get().commit(() => updated);
    },
    setOutputs(patch) {
      get().commit((d) => ({ ...d, baseline: { ...d.baseline, outputs: { ...d.baseline.outputs, ...patch } } }));
    },
    setHorizon(h) {
      const horizon = Math.max(12, Math.min(120, Math.round(h)));
      const d = { ...get().doc, baseline: { ...get().doc.baseline, horizon } };
      if (get().gestureBase) replaceDoc(d);
      else get().commit(() => d);
    },
    setSim(patch) {
      const d = { ...get().doc, sim: { ...get().doc.sim, ...patch } };
      if (get().gestureBase) replaceDoc(d);
      else get().commit(() => d);
    },

    setActiveBranch(id) {
      const exists = id === BASELINE_ID || get().doc.branches.some((b) => b.id === id);
      if (!exists) return;
      set((s) => ({ activeBranchId: id, compareBranchId: s.compareBranchId === id ? null : s.compareBranchId }));
    },
    setCompare(id) {
      set({ compareBranchId: id === get().activeBranchId ? null : id });
    },
    fork(name) {
      const { doc, activeBranchId } = get();
      const source = doc.branches.find((b) => b.id === activeBranchId);
      const id = uid('br');
      const branch: Branch = {
        id,
        name: name?.trim() || (source ? `${source.name} (fork)` : `Branch ${doc.branches.length + 1}`),
        color: branchColor(doc.branches.length),
        createdAt: Date.now(),
        patches: source ? [...source.patches] : [],
      };
      get().commit((d) => ({ ...d, branches: [...d.branches, branch] }));
      set({ activeBranchId: id, compareBranchId: activeBranchId === id ? null : activeBranchId });
      get().toast(`Forked “${branch.name}”. Edits now land on this branch.`, 'good');
      return id;
    },
    renameBranch(id, name) {
      get().commit((d) => ({ ...d, branches: d.branches.map((b) => (b.id === id ? { ...b, name: name.trim() || b.name } : b)) }));
    },
    deleteBranch(id) {
      get().commit((d) => ({ ...d, branches: d.branches.filter((b) => b.id !== id) }));
      set((s) => ({
        activeBranchId: s.activeBranchId === id ? BASELINE_ID : s.activeBranchId,
        compareBranchId: s.compareBranchId === id ? null : s.compareBranchId,
      }));
      get().toast('Branch deleted', 'neutral', { label: 'Undo', run: () => get().undo() });
    },
    resetBranchField(id, key) {
      get().commit((d) => ({
        ...d,
        branches: d.branches.map((b) =>
          b.id === id ? { ...b, patches: b.patches.filter((p) => (p.op === 'set' ? `${p.slug}.${p.field}` : p.op === 'add' ? `+${p.node.slug}` : `-${p.slug}`) !== key) } : b,
        ),
      }));
    },

    toggleSwan(id) {
      const on = get().swans.includes(id);
      set((s) => ({ swans: on ? s.swans.filter((x) => x !== id) : [...s.swans, id] }));
      const name = BLACK_SWANS.find((b) => b.id === id)?.name ?? id;
      get().toast(on ? `${name} off` : `${name} injected`, on ? 'neutral' : 'bad');
    },
    clearSwans: () => set({ swans: [] }),

    addActual(a) {
      get().commit((d) => ({
        ...d,
        actuals: [...d.actuals.filter((x) => x.month !== a.month), { ...a, id: uid('a') }].sort((x, y) => x.month.localeCompare(y.month)),
      }));
    },
    removeActual(id) {
      get().commit((d) => ({ ...d, actuals: d.actuals.filter((a) => a.id !== id) }));
    },
    importActuals(rows) {
      if (!rows.length) return 0;
      get().commit((d) => {
        const by = new Map(d.actuals.map((a) => [a.month, a]));
        for (const r of rows) by.set(r.month, { ...r, id: by.get(r.month)?.id ?? uid('a') });
        return { ...d, actuals: [...by.values()].sort((x, y) => x.month.localeCompare(y.month)) };
      });
      return rows.length;
    },
    reanchor() {
      const d = get().doc;
      const latest = [...d.actuals].sort((a, b) => b.month.localeCompare(a.month))[0];
      if (!latest) {
        get().toast('Log at least one actual balance first.', 'bad');
        return;
      }
      const cashSlug = d.baseline.outputs.cash;
      get().commit((doc) => ({
        ...doc,
        baseline: {
          ...doc.baseline,
          startMonth: addMonths(latest.month, 1),
          nodes: doc.baseline.nodes.map((n) => (n.slug === cashSlug ? { ...n, initial: latest.balance } : n)),
        },
      }));
      get().toast(`Re-anchored: cash starts at today's ${latest.month} balance.`, 'good', { label: 'Undo', run: () => get().undo() });
    },
  };
});

/* ───────────────────────── Selectors ───────────────────────── */

export function activeBranch(s: Pick<State, 'doc' | 'activeBranchId'>): Branch | null {
  return s.doc.branches.find((b) => b.id === s.activeBranchId) ?? null;
}

export function scenarioModel(doc: WorkspaceDoc, branchId: string | null): Model {
  if (!branchId || branchId === BASELINE_ID) return doc.baseline;
  return materialize(doc.baseline, doc.branches.find((b) => b.id === branchId));
}

export function scenarioName(doc: WorkspaceDoc, branchId: string | null): string {
  if (!branchId || branchId === BASELINE_ID) return 'Baseline';
  return doc.branches.find((b) => b.id === branchId)?.name ?? 'Baseline';
}

export function scenarioColor(doc: WorkspaceDoc, branchId: string | null): string {
  if (!branchId || branchId === BASELINE_ID) return 'var(--signal)';
  return doc.branches.find((b) => b.id === branchId)?.color ?? 'var(--signal)';
}
