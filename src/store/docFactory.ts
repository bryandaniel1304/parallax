import { slugify } from '../engine/dag';
import { recordSet, run, summarize } from '../engine/monteCarlo';
import { NODE_KINDS, type Distribution, type Model, type ModelNode, type NodeKind } from '../engine/types';
import { addMonths, currentMonth, MONTH_RE } from '../lib/months';
import { SCHEMA_VERSION, type Actual, type WorkspaceDoc } from './types';
import { WORLD_BUILDERS, type WorldKey } from './worlds';

export function uid(prefix = ''): string {
  const c = globalThis.crypto;
  const core = c && 'randomUUID' in c ? c.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return prefix ? `${prefix}-${core}` : core;
}

/**
 * Seed three months of plausible "actuals" so Pulse has something to compare:
 * the model starts three months ago, and reality has drifted slightly behind P50.
 */
function seedActuals(model: Model): Actual[] {
  const raw = run(model, { seed: 11, paths: 300 }, { record: recordSet(model) });
  const s = summarize(model, raw);
  const base = Math.abs(s.cash.p50[0]) || 10000;
  const drift = [0.002, -0.004, -0.007];
  const out: Actual[] = [];
  for (let t = 1; t <= 3; t++) {
    const p50 = s.cash.p50[t];
    const prev = t === 1 ? s.cash.p50[0] : out[t - 2].balance;
    const balance = Math.round(p50 + drift[t - 1] * base * t);
    const flow = balance - prev;
    out.push({
      id: uid('a'),
      month: addMonths(model.startMonth, t - 1),
      balance,
      inflow: Math.max(0, Math.round(flow)),
      outflow: Math.max(0, Math.round(-flow)),
      note: t === 3 ? 'Annual software renewals' : '',
    });
  }
  return out;
}

export function docFromWorld(key: WorldKey): WorkspaceDoc {
  const w = WORLD_BUILDERS[key]();
  const start = key === 'blank' ? currentMonth() : addMonths(currentMonth(), -3);
  const model: Model = { ...w.model, startMonth: start };
  const now = Date.now();
  return {
    schema: SCHEMA_VERSION,
    id: uid('ws'),
    name: w.name,
    world: key,
    baseline: model,
    branches: w.branches.map((b) => ({ ...b, createdAt: now + b.createdAt })),
    actuals: key === 'blank' ? [] : seedActuals(model),
    sim: { seed: 20270101, paths: 2000 },
    createdAt: now,
    updatedAt: now,
  };
}

export function newNode(kind: NodeKind, position: { x: number; y: number }, taken: Set<string>): ModelNode {
  const base = slugify(`new ${kind}`);
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}_${i}`;
  const name = `New ${kind === 'TaxRule' ? 'tax rule' : kind === 'ShockEvent' ? 'shock' : kind.toLowerCase()}`;
  const common = { id: uid('n'), slug, name, kind, position };
  switch (kind) {
    case 'Lever':
      return { ...common, formula: '', lever: { value: 1000, min: 0, max: 10000, step: 100, unit: '$', pinned: false } };
    case 'ShockEvent':
      return { ...common, formula: '', dist: { type: 'Shock', annualProb: 0.1, impactMin: 1000, impactMax: 5000 }, sampling: 'step' };
    case 'Asset':
    case 'Liability':
      return { ...common, formula: `prev(${slug})`, initial: 0 };
    default:
      return { ...common, formula: '0' };
  }
}

/* ───────────────────────── Import validation (no `any`) ───────────────────────── */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isStr(v: unknown): v is string {
  return typeof v === 'string';
}

function validDist(v: unknown): v is Distribution {
  if (!isObj(v) || !isStr(v.type)) return false;
  const req: Record<string, string[]> = {
    Fixed: ['value'],
    Normal: ['mean', 'stdDev'],
    LogNormal: ['mu', 'sigma'],
    Uniform: ['min', 'max'],
    Triangular: ['min', 'mode', 'max'],
    Shock: ['annualProb', 'impactMin', 'impactMax'],
  };
  const keys = req[v.type];
  return !!keys && keys.every((k) => isNum(v[k]));
}

function validNode(v: unknown): v is ModelNode {
  if (!isObj(v)) return false;
  if (!isStr(v.id) || !isStr(v.slug) || !isStr(v.name) || !isStr(v.formula)) return false;
  if (!isStr(v.kind) || !(NODE_KINDS as readonly string[]).includes(v.kind)) return false;
  if (!isObj(v.position) || !isNum(v.position.x) || !isNum(v.position.y)) return false;
  if (v.dist !== undefined && !validDist(v.dist)) return false;
  if (v.initial !== undefined && !isNum(v.initial)) return false;
  if (v.lever !== undefined) {
    const l = v.lever;
    if (!isObj(l) || !isNum(l.value) || !isNum(l.min) || !isNum(l.max) || !isNum(l.step) || !isStr(l.unit)) return false;
  }
  return true;
}

function validModel(v: unknown): v is Model {
  if (!isObj(v)) return false;
  if (!isStr(v.id) || !isStr(v.name) || !isStr(v.startMonth) || !MONTH_RE.test(v.startMonth) || !isNum(v.horizon)) return false;
  if (!Array.isArray(v.nodes) || !v.nodes.every(validNode)) return false;
  if (!Array.isArray(v.correlations) || !v.correlations.every((c) => isObj(c) && isStr(c.a) && isStr(c.b) && isNum(c.rho))) return false;
  const o = v.outputs;
  return isObj(o) && isStr(o.primary) && isStr(o.cash);
}

export function validateDoc(v: unknown): { ok: true; doc: WorkspaceDoc } | { ok: false; error: string } {
  if (!isObj(v)) return { ok: false, error: 'File is not a PARALLAX snapshot (expected a JSON object).' };
  if (v.schema !== SCHEMA_VERSION) return { ok: false, error: `Unsupported snapshot version ${String(v.schema)}; expected ${SCHEMA_VERSION}.` };
  if (!validModel(v.baseline)) return { ok: false, error: 'The baseline model is missing fields or has invalid nodes.' };
  if (!Array.isArray(v.branches) || !v.branches.every((b) => isObj(b) && isStr(b.id) && isStr(b.name) && Array.isArray(b.patches))) {
    return { ok: false, error: 'Branches are malformed.' };
  }
  if (!Array.isArray(v.actuals) || !v.actuals.every((a) => isObj(a) && isStr(a.month) && MONTH_RE.test(a.month) && isNum(a.balance))) {
    return { ok: false, error: 'Actuals are malformed (each needs a YYYY-MM month and a balance).' };
  }
  if (!isObj(v.sim) || !isNum(v.sim.seed) || !isNum(v.sim.paths)) return { ok: false, error: 'Simulation settings are malformed.' };
  const now = Date.now();
  const doc = v as unknown as WorkspaceDoc;
  return { ok: true, doc: { ...doc, id: uid('ws'), name: isStr(v.name) ? v.name : 'Imported', world: 'blank', updatedAt: now } };
}

export function exportDoc(doc: WorkspaceDoc): Json {
  return JSON.parse(JSON.stringify(doc)) as Json;
}
