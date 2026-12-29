/**
 * LSD radix sort for Float64Array (exact IEEE-754 total order, NaN-free input).
 * 64-bit keys are split into two uint32 halves and sorted in 11-bit digits;
 * passes whose digit is constant across the column are skipped. For the
 * 2,000-element columns the engine sorts every month this is several times
 * faster than TypedArray.prototype.sort.
 */

const BITS = 11;
const RADIX = 1 << BITS;
const MASK = RADIX - 1;

let cap = 0;
let lo = new Uint32Array(0);
let hi = new Uint32Array(0);
let lo2 = new Uint32Array(0);
let hi2 = new Uint32Array(0);
let ix = new Uint32Array(0);
let ix2 = new Uint32Array(0);
const counts = new Uint32Array(RADIX);

function ensure(n: number): void {
  if (n <= cap) return;
  cap = Math.max(n, cap * 2);
  lo = new Uint32Array(cap);
  hi = new Uint32Array(cap);
  lo2 = new Uint32Array(cap);
  hi2 = new Uint32Array(cap);
  ix = new Uint32Array(cap);
  ix2 = new Uint32Array(cap);
}

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const LO = LITTLE ? 0 : 1;
const HI = LITTLE ? 1 : 0;

function loadKeys(values: ArrayLike<number>, n: number, withIndex: boolean): void {
  for (let i = 0; i < n; i++) {
    f64[0] = values[i] === 0 ? 0 : values[i]; // fold -0 into +0
    let h = u32[HI];
    let l = u32[LO];
    if (h & 0x80000000) {
      h = ~h >>> 0;
      l = ~l >>> 0;
    } else h = (h | 0x80000000) >>> 0;
    hi[i] = h;
    lo[i] = l;
    if (withIndex) ix[i] = i;
  }
}

function passes(n: number, withIndex: boolean): void {
  let sLo = lo;
  let sHi = hi;
  let sIx = ix;
  let dLo = lo2;
  let dHi = hi2;
  let dIx = ix2;
  for (let pass = 0; pass < 6; pass++) {
    const useHi = pass >= 3;
    const shift = (pass % 3) * BITS;
    const key = useHi ? sHi : sLo;
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[(key[i] >>> shift) & MASK]++;
    // Skip passes where every key shares the digit.
    if (counts[(key[0] >>> shift) & MASK] === n) continue;
    let sum = 0;
    for (let d = 0; d < RADIX; d++) {
      const c = counts[d];
      counts[d] = sum;
      sum += c;
    }
    for (let i = 0; i < n; i++) {
      const pos = counts[(key[i] >>> shift) & MASK]++;
      dLo[pos] = sLo[i];
      dHi[pos] = sHi[i];
      if (withIndex) dIx[pos] = sIx[i];
    }
    [sLo, dLo] = [dLo, sLo];
    [sHi, dHi] = [dHi, sHi];
    [sIx, dIx] = [dIx, sIx];
  }
  // Ensure results live in the primary buffers.
  if (sLo !== lo) {
    lo.set(sLo.subarray(0, n));
    hi.set(sHi.subarray(0, n));
    if (withIndex) ix.set(sIx.subarray(0, n));
  }
}

function storeKeys(out: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) {
    let h = hi[i];
    let l = lo[i];
    if (h & 0x80000000) h = (h & 0x7fffffff) >>> 0;
    else {
      h = ~h >>> 0;
      l = ~l >>> 0;
    }
    u32[HI] = h;
    u32[LO] = l;
    out[i] = f64[0];
  }
}

/** Sort `values` ascending in place. */
export function sortFloat64(values: Float64Array): Float64Array {
  const n = values.length;
  if (n < 96) return values.sort();
  ensure(n);
  loadKeys(values, n, false);
  passes(n, false);
  storeKeys(values, n);
  return values;
}

/** Indices that sort `values` ascending (stable). */
export function argsortFloat64(values: ArrayLike<number>): Uint32Array {
  const n = values.length;
  if (n < 96) {
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    return idx.sort((a, b) => values[a] - values[b] || a - b);
  }
  ensure(n);
  loadKeys(values, n, true);
  passes(n, true);
  return ix.slice(0, n);
}
