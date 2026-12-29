import { describe, expect, it } from 'vitest';
import { collectRefs, evaluate, evaluateString, parse, ParseError, tokenize, tryParse } from '../parser';
import { compileVector, type VecEnv } from '../compile';

const ev = (src: string, scope: Record<string, number> = {}, t = 1) => evaluateString(src, scope, { t });

describe('tokenizer', () => {
  it('reads finance-style number literals', () => {
    expect(ev('1_000')).toBe(1000);
    expect(ev('25%')).toBeCloseTo(0.25);
    expect(ev('6k')).toBe(6000);
    expect(ev('1.2m')).toBe(1_200_000);
    expect(ev('1e3')).toBe(1000);
    expect(ev('2.5e-2')).toBeCloseTo(0.025);
    expect(ev('.5')).toBe(0.5);
  });

  it('rejects malformed input with a precise position', () => {
    const r = tryParse('a + #');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBeInstanceOf(ParseError);
      expect(r.error.start).toBe(4);
    }
    expect(() => tokenize('a = b')).toThrow(/==/);
    expect(() => tokenize('3x')).toThrow(/after number/);
  });
});

describe('operator precedence', () => {
  it('applies standard arithmetic precedence', () => {
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('(1 + 2) * 3')).toBe(9);
    expect(ev('10 - 4 - 3')).toBe(3); // left-assoc
    expect(ev('64 / 4 / 2')).toBe(8);
  });

  it('makes ^ right-associative and tighter than unary minus', () => {
    expect(ev('2 ^ 3 ^ 2')).toBe(512);
    expect(ev('-2 ^ 2')).toBe(-4);
    expect(ev('2 ^ -1')).toBe(0.5);
    expect(ev('(-2) ^ 2')).toBe(4);
  });

  it('orders comparison below arithmetic and logic below comparison', () => {
    expect(ev('1 + 1 == 2')).toBe(1);
    expect(ev('3 > 2 && 2 > 1')).toBe(1);
    expect(ev('0 || 1 && 0')).toBe(0); // && binds tighter than ||
    expect(ev('1 || 0 && 0')).toBe(1);
    expect(ev('not 0')).toBe(1);
    expect(ev('!(2 > 1)')).toBe(0);
    expect(ev('1 and 0 or 1')).toBe(1);
  });

  it('guards division by zero to 0 instead of NaN/Infinity', () => {
    expect(ev('5 / 0')).toBe(0);
  });
});

describe('functions', () => {
  it('evaluates if() lazily and min/max/clamp', () => {
    expect(ev('if(x > 10, 1, 2)', { x: 11 })).toBe(1);
    expect(ev('if(x > 10, 1, 2)', { x: 3 })).toBe(2);
    expect(ev('min(4, 2, 9)')).toBe(2);
    expect(ev('max(4, 2, 9)')).toBe(9);
    expect(ev('clamp(15, 0, 10)')).toBe(10);
    expect(ev('clamp(-3, 0, 10)')).toBe(0);
  });

  it('supports compounding and time helpers', () => {
    expect(ev('compound(0.1, 2)')).toBeCloseTo(1.21);
    expect(ev('step(6)', {}, 5)).toBe(0);
    expect(ev('step(6)', {}, 6)).toBe(1);
    expect(ev('ramp(0, 10)', {}, 5)).toBeCloseTo(0.5);
    expect(ev('between(3, 5)', {}, 4)).toBe(1);
    expect(ev('every(12, 3)', {}, 15)).toBe(1);
    expect(ev('every(12, 3)', {}, 14)).toBe(0);
    expect(ev('mod(-1, 12)')).toBe(11);
    expect(ev('t * 2', {}, 7)).toBe(14);
    expect(ev('month', {}, 4)).toBe(4);
  });

  it('computes level loan payments with pmt()', () => {
    // $880k, 30y, 6.5% → $5,562.20/mo
    expect(ev('pmt(0.065 / 12, 360, 880000)')).toBeCloseTo(5562.2, 1);
    expect(ev('pmt(0, 10, 1000)')).toBe(100);
  });

  it('reads prev() with fallback', () => {
    const e = parse('prev(cash) + 1');
    const ctx = { t: 2, horizon: 12, draw: 0, get: () => 0, prev: (n: string) => (n === 'cash' ? 41 : undefined) };
    expect(evaluate(e, ctx)).toBe(42);
    expect(evaluateString('prev(x, 7)', { x: 1 })).toBe(7);
  });

  it('validates arity and unknown functions at parse time', () => {
    expect(() => parse('if(1, 2)')).toThrow(/3 arguments/);
    expect(() => parse('clamp(1)')).toThrow(/clamp\(\) takes 3/);
    expect(() => parse('foo(1)')).toThrow(/Unknown function/);
    expect(() => parse('prev(1 + 2)')).toThrow(/node name/);
  });
});

describe('syntax errors', () => {
  it.each([
    ['', /Empty/],
    ['1 +', /end of formula/],
    ['(1 + 2', /Expected "\)"/],
    ['1 + 2)', /Unmatched/],
    ['max(1,', /end of formula/],
    ['1 2', /Unexpected "2"/],
    ['* 3', /Unexpected "\*"/],
  ])('%s', (src, msg) => {
    expect(() => parse(src)).toThrow(msg);
  });
});

describe('reference analysis', () => {
  it('separates same-step and lagged references', () => {
    const refs = collectRefs(parse('prev(cash) + revenue - cost * t + draw'));
    expect(refs.map((r) => [r.name, r.lagged])).toEqual([
      ['cash', true],
      ['revenue', false],
      ['cost', false],
    ]);
  });

  it('throws on unknown references during scalar evaluation', () => {
    expect(() => ev('ghost + 1')).toThrow(/Unknown reference/);
  });
});

describe('vector compiler parity', () => {
  it('matches the scalar evaluator element-wise', () => {
    const N = 64;
    const xs = new Float64Array(N).map((_, i) => i - 20);
    const env: VecEnv = {
      n: N,
      t: new Float64Array([7]),
      horizon: new Float64Array([24]),
      slotOf: new Map([
        ['x', 0],
        ['k', 1],
      ]),
      cur: [xs, new Float64Array([3])],
      prev: [new Float64Array(N).fill(5), new Float64Array([2])],
      hasInitial: [true, true],
    };
    const formulas = [
      'x * 2 + k ^ 2 - t',
      'if(x > 0, x / k, -x)',
      'max(x, 0) + min(x, k, 2)',
      'clamp(x, -5, 5) * compound(0.01, t)',
      'step(k) + between(x, 30) + abs(x) + sqrt(x) + prev(x) + prev(k)',
      '(x >= 0 && x < 10) || x == -3',
      'every(k, 1) + ramp(x, 10) + mod(x, 4)',
    ];
    for (const f of formulas) {
      const fn = compileVector(parse(f), env, { draw: null });
      const out = fn();
      for (let i = 0; i < N; i++) {
        const scalar = evaluateString(f, { x: xs[i], k: 3 }, { t: 7, prev: (n) => (n === 'x' ? 5 : 2) });
        expect(out.length === 1 ? out[0] : out[i]).toBeCloseTo(scalar, 9);
      }
    }
  });
});
