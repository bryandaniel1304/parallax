import { describe, expect, it } from 'vitest';
import { cholesky, jacobiEigen, matMul, nearestCorrelation, pearson, prepareCorrelation, transpose } from '../linalg';
import { Xoshiro128 } from '../rng';

const close = (a: number[][], b: number[][], tol = 1e-9) => {
  for (let i = 0; i < a.length; i++) for (let j = 0; j < a.length; j++) expect(Math.abs(a[i][j] - b[i][j])).toBeLessThan(tol);
};

describe('cholesky', () => {
  it('factorises a known SPD matrix exactly', () => {
    const A = [
      [4, 12, -16],
      [12, 37, -43],
      [-16, -43, 98],
    ];
    const L = cholesky(A);
    expect(L).toEqual([
      [2, 0, 0],
      [6, 1, 0],
      [-8, 5, 3],
    ]);
  });

  it('reconstructs A = L·Lᵀ for a correlation matrix', () => {
    const C = [
      [1, 0.6, -0.3],
      [0.6, 1, 0.2],
      [-0.3, 0.2, 1],
    ];
    const L = cholesky(C);
    expect(L).not.toBeNull();
    close(matMul(L as number[][], transpose(L as number[][])), C);
    // Lower-triangular
    expect((L as number[][])[0][1]).toBe(0);
    expect((L as number[][])[0][2]).toBe(0);
    expect((L as number[][])[1][2]).toBe(0);
  });

  it('returns null for non-positive-definite input', () => {
    const bad = [
      [1, 0.9, -0.9],
      [0.9, 1, 0.9],
      [-0.9, 0.9, 1],
    ];
    expect(cholesky(bad)).toBeNull();
  });
});

describe('eigen + nearest correlation fallback', () => {
  it('diagonalises a symmetric matrix', () => {
    const A = [
      [2, 1],
      [1, 2],
    ];
    const { values } = jacobiEigen(A);
    expect(values.slice().sort((a, b) => a - b)).toEqual([expect.closeTo(1, 10), expect.closeTo(3, 10)]);
  });

  it('repairs an invalid matrix into a PD correlation matrix', () => {
    const bad = [
      [1, 0.9, -0.9],
      [0.9, 1, 0.9],
      [-0.9, 0.9, 1],
    ];
    const fixed = nearestCorrelation(bad);
    expect(cholesky(fixed)).not.toBeNull();
    for (let i = 0; i < 3; i++) expect(fixed[i][i]).toBe(1);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      expect(Math.abs(fixed[i][j])).toBeLessThanOrEqual(1);
      expect(fixed[i][j]).toBeCloseTo(fixed[j][i], 12);
    }
    // Signs of the original structure survive the projection.
    expect(fixed[0][1]).toBeGreaterThan(0);
    expect(fixed[0][2]).toBeLessThan(0);
  });

  it('prepareCorrelation validates and reports repairs', () => {
    const good = prepareCorrelation([
      [1, 0.5],
      [0.5, 1],
    ]);
    expect(good.valid).toBe(true);
    expect(good.repaired).toBe(false);
    const bad = prepareCorrelation([
      [1, 0.9, -0.9],
      [0.9, 1, 0.9],
      [-0.9, 0.9, 1],
    ]);
    expect(bad.repaired).toBe(true);
    expect(bad.minEigen).toBeLessThan(0);
    expect(bad.issues.join(' ')).toMatch(/positive-definite/);
  });
});

describe('correlated sampling', () => {
  it('produces the target correlation structure empirically', () => {
    const C = [
      [1, 0.7, -0.4],
      [0.7, 1, 0],
      [-0.4, 0, 1],
    ];
    const { L } = prepareCorrelation(C);
    const rng = new Xoshiro128(99);
    const n = 40000;
    const cols = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    for (let i = 0; i < n; i++) {
      const z = [rng.normal(), rng.normal(), rng.normal()];
      for (let r = 0; r < 3; r++) {
        let s = 0;
        for (let k = 0; k <= r; k++) s += L[r][k] * z[k];
        cols[r][i] = s;
      }
    }
    expect(pearson(cols[0], cols[1])).toBeCloseTo(0.7, 1);
    expect(pearson(cols[0], cols[2])).toBeCloseTo(-0.4, 1);
    expect(Math.abs(pearson(cols[1], cols[2]))).toBeLessThan(0.03);
  });
});
