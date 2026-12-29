/**
 * Small dense linear algebra for correlation handling.
 * Matrices are row-major number[][] (k ≤ ~32 drivers, so clarity beats packing).
 */

export type Matrix = number[][];

export function identity(n: number): Matrix {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}

export function matMul(a: Matrix, b: Matrix): Matrix {
  const n = a.length;
  const m = b[0]?.length ?? 0;
  const k = b.length;
  const out: Matrix = Array.from({ length: n }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < n; i++) for (let p = 0; p < k; p++) {
    const aip = a[i][p];
    if (aip === 0) continue;
    for (let j = 0; j < m; j++) out[i][j] += aip * b[p][j];
  }
  return out;
}

export function transpose(a: Matrix): Matrix {
  return a[0] ? a[0].map((_, j) => a.map((row) => row[j])) : [];
}

/** Lower-triangular L with A = L·Lᵀ, or null when A is not (numerically) positive definite. */
export function cholesky(a: Matrix, tol = 1e-12): Matrix | null {
  const n = a.length;
  const L: Matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (sum <= tol) return null;
        L[i][i] = Math.sqrt(sum);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return L;
}

/** Cyclic Jacobi eigen-decomposition of a symmetric matrix: A = V·diag(values)·Vᵀ. */
export function jacobiEigen(a: Matrix, maxSweeps = 100): { values: number[]; vectors: Matrix } {
  const n = a.length;
  const A = a.map((r) => r.slice());
  const V = identity(n);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: A.map((r, i) => r[i]), vectors: V };
}

/**
 * Nearest valid correlation matrix via eigenvalue clipping + unit-diagonal rescale,
 * iterated (a light-weight Higham-style projection). Always returns a PD matrix.
 */
export function nearestCorrelation(a: Matrix, eps = 1e-6, iterations = 50): Matrix {
  const n = a.length;
  let X = symmetrize(a);
  for (let it = 0; it < iterations; it++) {
    const { values, vectors } = jacobiEigen(X);
    const clipped = values.map((v) => Math.max(v, eps));
    const D = clipped.map((v, i) => clipped.map((_, j) => (i === j ? v : 0)));
    X = matMul(matMul(vectors, D), transpose(vectors));
    // Rescale to unit diagonal.
    const d = X.map((r, i) => Math.sqrt(Math.max(r[i], 1e-300)));
    X = X.map((r, i) => r.map((v, j) => (i === j ? 1 : v / (d[i] * d[j]))));
    if (cholesky(X, 1e-12)) break;
  }
  for (let i = 0; i < n; i++) X[i][i] = 1;
  return X;
}

function symmetrize(a: Matrix): Matrix {
  return a.map((r, i) => r.map((v, j) => (i === j ? 1 : Math.max(-1, Math.min(1, (v + a[j][i]) / 2)))));
}

export interface CorrelationCheck {
  valid: boolean;
  /** True when the input was not positive-definite and was repaired. */
  repaired: boolean;
  matrix: Matrix;
  L: Matrix;
  minEigen: number;
  issues: string[];
}

/** Validate a correlation matrix and return its Cholesky factor, repairing to the nearest PD matrix when needed. */
export function prepareCorrelation(a: Matrix): CorrelationCheck {
  const n = a.length;
  const issues: string[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(a[i][i] - 1) > 1e-9) issues.push(`Diagonal entry ${i} is ${a[i][i]}, expected 1`);
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(a[i][j])) issues.push(`Entry (${i},${j}) is not finite`);
      else if (Math.abs(a[i][j]) > 1) issues.push(`|ρ(${i},${j})| exceeds 1`);
      if (j > i && Math.abs(a[i][j] - a[j][i]) > 1e-9) issues.push(`Not symmetric at (${i},${j})`);
    }
  }
  const sym = symmetrize(a.map((r) => r.map((v) => (Number.isFinite(v) ? v : 0))));
  const minEigen = n === 0 ? 1 : Math.min(...jacobiEigen(sym).values);
  const L = cholesky(sym);
  if (L && issues.length === 0) return { valid: true, repaired: false, matrix: sym, L, minEigen, issues };
  const fixed = nearestCorrelation(sym);
  const L2 = cholesky(fixed) ?? identity(n);
  if (!L) issues.push(`Not positive-definite (min eigenvalue ${minEigen.toFixed(4)}); using nearest valid matrix`);
  return { valid: false, repaired: true, matrix: fixed, L: L2, minEigen, issues };
}

/** Pearson correlation of two equal-length series. */
export function pearson(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
}
