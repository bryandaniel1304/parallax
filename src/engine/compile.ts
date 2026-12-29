/**
 * Vectorised (column-wise) formula compiler.
 *
 * Each AST node compiles to a closure returning a Float64Array that is either
 * length N (one value per trajectory) or length 1 (a broadcast scalar). Every
 * closure owns its output buffers, so evaluation allocates nothing; the
 * interpretive overhead is paid once per (node, month) instead of once per path.
 *
 * Time-invariant subtrees (no `t`, no prev(), no per-month draws) are computed
 * once and memoised, and `base ^ e` with an invariant base becomes exp(e·ln base).
 */
import { binaryScalar, callScalar, type BinaryOp, type Expr } from './parser';

export type VecFn = () => Float64Array;

export interface VecEnv {
  /** Paths. */
  n: number;
  /** Current month (0 = opening snapshot). */
  t: Float64Array; // length 1, shared
  horizon: Float64Array; // length 1
  slotOf: Map<string, number>;
  cur: Float64Array[];
  prev: Float64Array[];
  hasInitial: boolean[];
}

export interface CompileOptions {
  /** Buffer bound to the `draw` identifier for this node (length N or 1). */
  draw: Float64Array | null;
  /** True when `draw` is constant over time (path-level, fixed or pinned). */
  drawInvariant?: boolean;
  /** Node slugs whose values never change after the opening snapshot. */
  invariantNodes?: ReadonlySet<string>;
}

interface Compiled {
  fn: VecFn;
  inv: boolean;
}

const ZERO = new Float64Array([0]);
const TIME_FNS = new Set(['step', 'ramp', 'between', 'every', 'prev']);

function binLoop(op: BinaryOp, A: Float64Array, B: Float64Array, out: Float64Array): void {
  const n = out.length;
  const aS = A.length === 1;
  const bS = B.length === 1;
  // Specialised hot paths for arithmetic.
  if (op === '+' || op === '-' || op === '*' || op === '/') {
    if (!aS && !bS) {
      if (op === '+') for (let i = 0; i < n; i++) out[i] = A[i] + B[i];
      else if (op === '-') for (let i = 0; i < n; i++) out[i] = A[i] - B[i];
      else if (op === '*') for (let i = 0; i < n; i++) out[i] = A[i] * B[i];
      else for (let i = 0; i < n; i++) {
        const d = B[i];
        out[i] = d === 0 ? 0 : A[i] / d;
      }
      return;
    }
    if (!aS && bS) {
      const b = B[0];
      if (op === '+') for (let i = 0; i < n; i++) out[i] = A[i] + b;
      else if (op === '-') for (let i = 0; i < n; i++) out[i] = A[i] - b;
      else if (op === '*') for (let i = 0; i < n; i++) out[i] = A[i] * b;
      else if (b === 0) out.fill(0);
      else {
        const r = 1 / b;
        for (let i = 0; i < n; i++) out[i] = A[i] * r;
      }
      return;
    }
    const a = A[0];
    if (op === '+') for (let i = 0; i < n; i++) out[i] = a + B[i];
    else if (op === '-') for (let i = 0; i < n; i++) out[i] = a - B[i];
    else if (op === '*') for (let i = 0; i < n; i++) out[i] = a * B[i];
    else for (let i = 0; i < n; i++) {
      const d = B[i];
      out[i] = d === 0 ? 0 : a / d;
    }
    return;
  }
  const sa = aS ? 0 : 1;
  const sb = bS ? 0 : 1;
  switch (op) {
    case '^':
      for (let i = 0; i < n; i++) out[i] = Math.pow(A[i * sa], B[i * sb]);
      return;
    case '<':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] < B[i * sb] ? 1 : 0;
      return;
    case '<=':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] <= B[i * sb] ? 1 : 0;
      return;
    case '>':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] > B[i * sb] ? 1 : 0;
      return;
    case '>=':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] >= B[i * sb] ? 1 : 0;
      return;
    case '==':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] === B[i * sb] ? 1 : 0;
      return;
    case '!=':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] !== B[i * sb] ? 1 : 0;
      return;
    case '&&':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] !== 0 && B[i * sb] !== 0 ? 1 : 0;
      return;
    case '||':
      for (let i = 0; i < n; i++) out[i] = A[i * sa] !== 0 || B[i * sb] !== 0 ? 1 : 0;
      return;
    default:
      return;
  }
}

const UNARY_MATH: Record<string, (x: number) => number> = {
  abs: Math.abs,
  sqrt: (x) => (x <= 0 ? 0 : Math.sqrt(x)),
  exp: Math.exp,
  ln: (x) => (x <= 0 ? 0 : Math.log(x)),
  log10: (x) => (x <= 0 ? 0 : Math.log10(x)),
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
};

/** Wrap an invariant closure so it is evaluated once and its result frozen into its own buffer. */
function memo(fn: VecFn): VecFn {
  let cached: Float64Array | null = null;
  return () => {
    if (cached) return cached;
    const r = fn();
    cached = new Float64Array(r);
    return cached;
  };
}

/**
 * `base ^ exp` where base is time-invariant: precompute ln(base) once, then exp(e·ln b).
 * Falls back to Math.pow for non-positive bases. `add1` turns it into compound(rate, n).
 */
function powInvariantBase(base: VecFn, exponent: VecFn, add1: number, N: number): VecFn {
  let lnb: Float64Array | null = null;
  let positive = true;
  let b0: Float64Array | null = null;
  const outV = new Float64Array(N);
  const outS = new Float64Array(1);
  return () => {
    if (!lnb) {
      const b = base();
      b0 = new Float64Array(b.length);
      lnb = new Float64Array(b.length);
      for (let i = 0; i < b.length; i++) {
        const v = add1 + b[i];
        b0[i] = v;
        if (v <= 0) positive = false;
        lnb[i] = v > 0 ? Math.log(v) : 0;
      }
    }
    const e = exponent();
    const L = lnb;
    const B = b0 as Float64Array;
    if (L.length === 1 && e.length === 1) {
      outS[0] = positive ? Math.exp(e[0] * L[0]) : Math.pow(B[0], e[0]);
      return outS;
    }
    const sl = L.length === 1 ? 0 : 1;
    const se = e.length === 1 ? 0 : 1;
    if (positive) {
      if (se === 0) {
        const ee = e[0];
        for (let i = 0; i < N; i++) outV[i] = Math.exp(ee * L[i * sl]);
      } else for (let i = 0; i < N; i++) outV[i] = Math.exp(e[i] * L[i * sl]);
    } else for (let i = 0; i < N; i++) outV[i] = Math.pow(B[i * sl], e[i * se]);
    return outV;
  };
}

export function compileVector(expr: Expr, env: VecEnv, opts: CompileOptions): VecFn {
  const N = env.n;
  const invNodes = opts.invariantNodes ?? new Set<string>();

  const wrap = (c: Compiled, isLeaf: boolean): Compiled => (c.inv && !isLeaf ? { fn: memo(c.fn), inv: true } : c);

  const rec = (e: Expr): Compiled => {
    switch (e.type) {
      case 'num': {
        const b = new Float64Array([e.value]);
        return { fn: () => b, inv: true };
      }
      case 'ref': {
        if (e.name === 't') return { fn: () => env.t, inv: false };
        if (e.name === 'horizon') return { fn: () => env.horizon, inv: true };
        if (e.name === 'draw') {
          const d = opts.draw ?? ZERO;
          return { fn: () => d, inv: opts.draw === null || !!opts.drawInvariant };
        }
        const slot = env.slotOf.get(e.name);
        if (slot === undefined) throw new Error(`Unknown node "${e.name}"`);
        // Read through env.cur at call time: node values are published zero-copy by the engine.
        const cur = env.cur;
        return { fn: () => cur[slot], inv: invNodes.has(e.name) };
      }
      case 'unary': {
        const arg = rec(e.arg);
        const outV = new Float64Array(N);
        const outS = new Float64Array(1);
        const neg = e.op === '-';
        const A = arg.fn;
        return wrap(
          {
            fn: () => {
              const a = A();
              const out = a.length === 1 ? outS : outV;
              const n = out.length;
              if (neg) for (let i = 0; i < n; i++) out[i] = -a[i];
              else for (let i = 0; i < n; i++) out[i] = a[i] === 0 ? 1 : 0;
              return out;
            },
            inv: arg.inv,
          },
          false,
        );
      }
      case 'binary': {
        const L = rec(e.left);
        const R = rec(e.right);
        if (e.op === '^' && L.inv && !R.inv) return { fn: powInvariantBase(L.fn, R.fn, 0, N), inv: false };
        const outV = new Float64Array(N);
        const outS = new Float64Array(1);
        const op = e.op;
        const Lf = L.fn;
        const Rf = R.fn;
        return wrap(
          {
            fn: () => {
              const a = Lf();
              const b = Rf();
              if (a.length === 1 && b.length === 1) {
                outS[0] = binaryScalar(op, a[0], b[0]);
                return outS;
              }
              binLoop(op, a, b, outV);
              return outV;
            },
            inv: L.inv && R.inv,
          },
          false,
        );
      }
      case 'call':
        return compileCall(e.name, e.args);
    }
  };

  const compileCall = (name: string, argExprs: Expr[]): Compiled => {
    if (name === 'prev') {
      const ref = argExprs[0];
      if (ref.type !== 'ref') throw new Error('prev() expects a node name');
      const slot = env.slotOf.get(ref.name);
      if (slot === undefined) throw new Error(`Unknown node "${ref.name}"`);
      const pbuf = env.prev[slot];
      const fb = argExprs[1] ? rec(argExprs[1]).fn : null;
      const hasInit = env.hasInitial[slot];
      if (fb && !hasInit) return { fn: () => (env.t[0] <= 1 ? fb() : pbuf), inv: false };
      return { fn: () => pbuf, inv: false };
    }

    const compiled = argExprs.map(rec);
    const args = compiled.map((c) => c.fn);
    const allInv = compiled.every((c) => c.inv) && !TIME_FNS.has(name);
    const outV = new Float64Array(N);
    const outS = new Float64Array(1);

    if ((name === 'compound' || name === 'pow') && compiled[0].inv && !compiled[1].inv) {
      return { fn: powInvariantBase(args[0], args[1], name === 'compound' ? 1 : 0, N), inv: false };
    }

    let fn: VecFn;
    if (name === 'if') {
      const [C, A, B] = args;
      fn = () => {
        const c = C();
        if (c.length === 1) return c[0] !== 0 ? A() : B();
        const a = A();
        const b = B();
        const sa = a.length === 1 ? 0 : 1;
        const sb = b.length === 1 ? 0 : 1;
        for (let i = 0; i < N; i++) outV[i] = c[i] !== 0 ? a[i * sa] : b[i * sb];
        return outV;
      };
    } else if (UNARY_MATH[name]) {
      const unary = UNARY_MATH[name];
      const A = args[0];
      fn = () => {
        const a = A();
        const out = a.length === 1 ? outS : outV;
        for (let i = 0; i < out.length; i++) out[i] = unary(a[i]);
        return out;
      };
    } else if (name === 'min' || name === 'max') {
      const isMin = name === 'min';
      const vals: Float64Array[] = new Array<Float64Array>(args.length);
      fn = () => {
        let allScalar = true;
        for (let k = 0; k < args.length; k++) {
          vals[k] = args[k]();
          if (vals[k].length !== 1) allScalar = false;
        }
        if (allScalar) {
          let m = vals[0][0];
          for (let k = 1; k < vals.length; k++) m = isMin ? Math.min(m, vals[k][0]) : Math.max(m, vals[k][0]);
          outS[0] = m;
          return outS;
        }
        const first = vals[0];
        if (first.length === 1) outV.fill(first[0]);
        else outV.set(first);
        for (let k = 1; k < vals.length; k++) {
          const v = vals[k];
          if (v.length === 1) {
            const x = v[0];
            if (isMin) for (let i = 0; i < N; i++) outV[i] = outV[i] < x ? outV[i] : x;
            else for (let i = 0; i < N; i++) outV[i] = outV[i] > x ? outV[i] : x;
          } else if (isMin) for (let i = 0; i < N; i++) outV[i] = outV[i] < v[i] ? outV[i] : v[i];
          else for (let i = 0; i < N; i++) outV[i] = outV[i] > v[i] ? outV[i] : v[i];
        }
        return outV;
      };
    } else if (name === 'clamp') {
      const [X, LO, HI] = args;
      fn = () => {
        const x = X();
        const lo = LO();
        const hi = HI();
        if (x.length === 1 && lo.length === 1 && hi.length === 1) {
          outS[0] = Math.min(Math.max(x[0], lo[0]), hi[0]);
          return outS;
        }
        if (x.length !== 1 && lo.length === 1 && hi.length === 1) {
          const l = lo[0];
          const h = hi[0];
          for (let i = 0; i < N; i++) {
            const v = x[i];
            outV[i] = v < l ? l : v > h ? h : v;
          }
          return outV;
        }
        const sx = x.length === 1 ? 0 : 1;
        const sl = lo.length === 1 ? 0 : 1;
        const sh = hi.length === 1 ? 0 : 1;
        for (let i = 0; i < N; i++) {
          const v = x[i * sx];
          const l = lo[i * sl];
          const h = hi[i * sh];
          outV[i] = v < l ? l : v > h ? h : v;
        }
        return outV;
      };
    } else if (name === 'compound' || name === 'pow') {
      const [A, B] = args;
      const add1 = name === 'compound' ? 1 : 0;
      fn = () => {
        const a = A();
        const b = B();
        if (a.length === 1 && b.length === 1) {
          outS[0] = Math.pow(add1 + a[0], b[0]);
          return outS;
        }
        const sa = a.length === 1 ? 0 : 1;
        const sb = b.length === 1 ? 0 : 1;
        for (let i = 0; i < N; i++) outV[i] = Math.pow(add1 + a[i * sa], b[i * sb]);
        return outV;
      };
    } else {
      // Generic (step, ramp, between, every, mod, pmt): scalar fast path, else per element.
      const scratch = new Array<number>(args.length);
      const vals: Float64Array[] = new Array<Float64Array>(args.length);
      fn = () => {
        let allScalar = true;
        for (let k = 0; k < args.length; k++) {
          vals[k] = args[k]();
          if (vals[k].length !== 1) allScalar = false;
        }
        const t = env.t[0];
        if (allScalar) {
          for (let k = 0; k < vals.length; k++) scratch[k] = vals[k][0];
          outS[0] = callScalar(name, scratch, t);
          return outS;
        }
        for (let i = 0; i < N; i++) {
          for (let k = 0; k < vals.length; k++) scratch[k] = vals[k].length === 1 ? vals[k][0] : vals[k][i];
          outV[i] = callScalar(name, scratch, t);
        }
        return outV;
      };
    }
    return wrap({ fn, inv: allInv }, false);
  };

  return rec(expr).fn;
}

/** Static check used by the engine: does this subtree read `t`, prev() or other time-dependent functions? */
export function readsTime(e: Expr): boolean {
  switch (e.type) {
    case 'num':
      return false;
    case 'ref':
      return e.name === 't';
    case 'unary':
      return readsTime(e.arg);
    case 'binary':
      return readsTime(e.left) || readsTime(e.right);
    case 'call':
      return TIME_FNS.has(e.name) || e.args.some(readsTime);
  }
}
