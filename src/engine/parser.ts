/**
 * Zero-eval recursive-descent formula language.
 *
 *   expr    := or
 *   or      := and ( ('||' | 'or') and )*
 *   and     := cmp ( ('&&' | 'and') cmp )*
 *   cmp     := add ( ('<' | '<=' | '>' | '>=' | '==' | '!=') add )*
 *   add     := mul ( ('+' | '-') mul )*
 *   mul     := unary ( ('*' | '/') unary )*
 *   unary   := ('-' | '+' | '!' | 'not') unary | pow
 *   pow     := primary ( '^' unary )?          (right-associative, binds tighter than prefix minus)
 *   primary := number | ident | ident '(' args ')' | '(' expr ')'
 *
 * Numbers accept `_` separators, exponents, and finance suffixes: `25%` → 0.25, `6k` → 6000, `1.2m` → 1.2e6.
 */

export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '<' | '<=' | '>' | '>=' | '==' | '!=' | '&&' | '||';
export type UnaryOp = '-' | '!';

interface Span {
  start: number;
  end: number;
}

export type Expr =
  | ({ type: 'num'; value: number } & Span)
  | ({ type: 'ref'; name: string } & Span)
  | ({ type: 'unary'; op: UnaryOp; arg: Expr } & Span)
  | ({ type: 'binary'; op: BinaryOp; left: Expr; right: Expr } & Span)
  | ({ type: 'call'; name: string; args: Expr[] } & Span);

export class ParseError extends Error {
  readonly start: number;
  readonly end: number;
  constructor(message: string, start: number, end: number) {
    super(message);
    this.name = 'ParseError';
    this.start = start;
    this.end = end;
  }
}

export class EvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalError';
  }
}

/** Identifiers provided by the runtime rather than by nodes. */
export const BUILTIN_IDENTS: ReadonlySet<string> = new Set(['t', 'month', 'draw', 'horizon', 'pi', 'true', 'false']);

interface FnSpec {
  min: number;
  max: number;
  doc: string;
}

export const FUNCTIONS: Readonly<Record<string, FnSpec>> = {
  if: { min: 3, max: 3, doc: 'if(cond, a, b)' },
  min: { min: 1, max: 64, doc: 'min(a, b, …)' },
  max: { min: 1, max: 64, doc: 'max(a, b, …)' },
  clamp: { min: 3, max: 3, doc: 'clamp(x, lo, hi)' },
  abs: { min: 1, max: 1, doc: 'abs(x)' },
  sqrt: { min: 1, max: 1, doc: 'sqrt(x)' },
  exp: { min: 1, max: 1, doc: 'exp(x)' },
  ln: { min: 1, max: 1, doc: 'ln(x)' },
  log10: { min: 1, max: 1, doc: 'log10(x)' },
  floor: { min: 1, max: 1, doc: 'floor(x)' },
  ceil: { min: 1, max: 1, doc: 'ceil(x)' },
  round: { min: 1, max: 1, doc: 'round(x)' },
  sign: { min: 1, max: 1, doc: 'sign(x)' },
  pow: { min: 2, max: 2, doc: 'pow(base, exponent)' },
  mod: { min: 2, max: 2, doc: 'mod(a, n)' },
  prev: { min: 1, max: 2, doc: 'prev(node, fallback?) — value at t−1' },
  compound: { min: 2, max: 2, doc: 'compound(rate, periods) = (1+rate)^periods' },
  step: { min: 1, max: 1, doc: 'step(m) = 1 from month m onward' },
  ramp: { min: 2, max: 2, doc: 'ramp(a, b) = 0→1 linearly between months a and b' },
  between: { min: 2, max: 2, doc: 'between(a, b) = 1 when a ≤ t ≤ b' },
  every: { min: 1, max: 2, doc: 'every(n, k?) = 1 on months k, k+n, k+2n…' },
  pmt: { min: 3, max: 3, doc: 'pmt(rate, periods, principal) — level payment' },
};

/* ───────────────────────── Tokenizer ───────────────────────── */

type TokType = 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof';

interface Token extends Span {
  type: TokType;
  text: string;
  value?: number;
}

const OPS2 = ['<=', '>=', '==', '!=', '&&', '||'];
const OPS1 = ['+', '-', '*', '/', '^', '<', '>', '!'];

function isIdentStart(c: string): boolean {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
}
function isIdentChar(c: string): boolean {
  return isIdentStart(c) || (c >= '0' && c <= '9');
}
function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const start = i;
    if (isDigit(c) || (c === '.' && i + 1 < n && isDigit(src[i + 1]))) {
      let text = '';
      while (i < n && (isDigit(src[i]) || src[i] === '_')) text += src[i++];
      if (src[i] === '.') {
        text += src[i++];
        while (i < n && (isDigit(src[i]) || src[i] === '_')) text += src[i++];
      }
      if ((src[i] === 'e' || src[i] === 'E') && (isDigit(src[i + 1] ?? '') || ((src[i + 1] === '+' || src[i + 1] === '-') && isDigit(src[i + 2] ?? '')))) {
        text += src[i++];
        if (src[i] === '+' || src[i] === '-') text += src[i++];
        while (i < n && isDigit(src[i])) text += src[i++];
      }
      const clean = text.replace(/_/g, '');
      let value = Number(clean);
      if (!Number.isFinite(value) || clean === '.' || clean.endsWith('e')) {
        throw new ParseError(`Malformed number "${text}"`, start, i);
      }
      // Finance suffixes, only when not followed by an identifier character.
      const s = src[i];
      if (s === '%') {
        value /= 100;
        i++;
      } else if ((s === 'k' || s === 'K' || s === 'm' || s === 'M' || s === 'b' || s === 'B') && !isIdentChar(src[i + 1] ?? '')) {
        value *= s === 'k' || s === 'K' ? 1e3 : s === 'm' || s === 'M' ? 1e6 : 1e9;
        i++;
      } else if (isIdentStart(s ?? '')) {
        throw new ParseError(`Unexpected "${s}" after number`, i, i + 1);
      }
      out.push({ type: 'num', text: src.slice(start, i), value, start, end: i });
      continue;
    }
    if (isIdentStart(c)) {
      while (i < n && isIdentChar(src[i])) i++;
      const text = src.slice(start, i);
      if (text === 'and') out.push({ type: 'op', text: '&&', start, end: i });
      else if (text === 'or') out.push({ type: 'op', text: '||', start, end: i });
      else if (text === 'not') out.push({ type: 'op', text: '!', start, end: i });
      else out.push({ type: 'ident', text, start, end: i });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two)) {
      out.push({ type: 'op', text: two, start, end: i + 2 });
      i += 2;
      continue;
    }
    if (OPS1.includes(c)) {
      out.push({ type: 'op', text: c, start, end: i + 1 });
      i++;
      continue;
    }
    if (c === '(') {
      out.push({ type: 'lparen', text: c, start, end: ++i });
      continue;
    }
    if (c === ')') {
      out.push({ type: 'rparen', text: c, start, end: ++i });
      continue;
    }
    if (c === ',') {
      out.push({ type: 'comma', text: c, start, end: ++i });
      continue;
    }
    if (c === '=') throw new ParseError('Use "==" for equality', i, i + 1);
    throw new ParseError(`Unexpected character "${c}"`, i, i + 1);
  }
  out.push({ type: 'eof', text: '', start: n, end: n });
  return out;
}

/* ───────────────────────── Parser ───────────────────────── */

class Parser {
  private pos = 0;
  private readonly toks: Token[];
  constructor(toks: Token[]) {
    this.toks = toks;
  }

  private peek(): Token {
    return this.toks[this.pos];
  }
  private next(): Token {
    return this.toks[this.pos++];
  }
  private isOp(...ops: string[]): boolean {
    const t = this.peek();
    return t.type === 'op' && ops.includes(t.text);
  }

  parseRoot(): Expr {
    if (this.peek().type === 'eof') throw new ParseError('Empty expression', 0, 0);
    const e = this.parseOr();
    const t = this.peek();
    if (t.type !== 'eof') {
      throw new ParseError(t.type === 'rparen' ? 'Unmatched ")"' : `Unexpected "${t.text}"`, t.start, t.end);
    }
    return e;
  }

  private binaryLevel(ops: BinaryOp[], sub: () => Expr): Expr {
    let left = sub();
    while (this.isOp(...ops)) {
      const op = this.next().text as BinaryOp;
      const right = sub();
      left = { type: 'binary', op, left, right, start: left.start, end: right.end };
    }
    return left;
  }

  private parseOr = (): Expr => this.binaryLevel(['||'], this.parseAnd);
  private parseAnd = (): Expr => this.binaryLevel(['&&'], this.parseCmp);
  private parseCmp = (): Expr => this.binaryLevel(['<', '<=', '>', '>=', '==', '!='], this.parseAdd);
  private parseAdd = (): Expr => this.binaryLevel(['+', '-'], this.parseMul);
  private parseMul = (): Expr => this.binaryLevel(['*', '/'], this.parseUnary);

  private parseUnary = (): Expr => {
    if (this.isOp('-', '+', '!')) {
      const t = this.next();
      const arg = this.parseUnary();
      if (t.text === '+') return arg;
      return { type: 'unary', op: t.text as UnaryOp, arg, start: t.start, end: arg.end };
    }
    return this.parsePow();
  };

  private parsePow(): Expr {
    const base = this.parsePrimary();
    if (this.isOp('^')) {
      this.next();
      const exp = this.parseUnary();
      return { type: 'binary', op: '^', left: base, right: exp, start: base.start, end: exp.end };
    }
    return base;
  }

  private parsePrimary(): Expr {
    const t = this.next();
    if (t.type === 'num') return { type: 'num', value: t.value ?? 0, start: t.start, end: t.end };
    if (t.type === 'lparen') {
      const e = this.parseOr();
      const close = this.next();
      if (close.type !== 'rparen') throw new ParseError('Expected ")"', close.start, close.end);
      return { ...e, start: t.start, end: close.end };
    }
    if (t.type === 'ident') {
      if (this.peek().type === 'lparen') {
        this.next();
        const args: Expr[] = [];
        if (this.peek().type !== 'rparen') {
          for (;;) {
            args.push(this.parseOr());
            if (this.peek().type === 'comma') {
              this.next();
              continue;
            }
            break;
          }
        }
        const close = this.next();
        if (close.type !== 'rparen') throw new ParseError(`Expected ")" to close ${t.text}(`, close.start, close.end);
        const spec = FUNCTIONS[t.text];
        if (!spec) throw new ParseError(`Unknown function "${t.text}"`, t.start, t.end);
        if (args.length < spec.min || args.length > spec.max) {
          const want = spec.min === spec.max ? `${spec.min}` : `${spec.min}–${spec.max}`;
          throw new ParseError(`${t.text}() takes ${want} argument${spec.max === 1 ? '' : 's'}, got ${args.length}`, t.start, close.end);
        }
        if (t.text === 'prev' && args[0].type !== 'ref') {
          throw new ParseError('prev() expects a node name', args[0].start, args[0].end);
        }
        return { type: 'call', name: t.text, args, start: t.start, end: close.end };
      }
      if (t.text === 'true') return { type: 'num', value: 1, start: t.start, end: t.end };
      if (t.text === 'false') return { type: 'num', value: 0, start: t.start, end: t.end };
      if (t.text === 'pi') return { type: 'num', value: Math.PI, start: t.start, end: t.end };
      return { type: 'ref', name: t.text === 'month' ? 't' : t.text, start: t.start, end: t.end };
    }
    if (t.type === 'eof') throw new ParseError('Unexpected end of formula', t.start, t.end);
    throw new ParseError(`Unexpected "${t.text}"`, t.start, t.end);
  }
}

export function parse(src: string): Expr {
  return new Parser(tokenize(src)).parseRoot();
}

/** Parse without throwing. */
export function tryParse(src: string): { ok: true; expr: Expr } | { ok: false; error: ParseError } {
  try {
    return { ok: true, expr: parse(src) };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e };
    throw e;
  }
}

/* ───────────────────────── Reference analysis ───────────────────────── */

export interface RefSite {
  name: string;
  start: number;
  end: number;
  lagged: boolean;
}

/** All node references; `lagged` marks references inside prev() which do not form DAG edges. */
export function collectRefs(expr: Expr): RefSite[] {
  const out: RefSite[] = [];
  const walk = (e: Expr, lagged: boolean): void => {
    switch (e.type) {
      case 'num':
        return;
      case 'ref':
        if (!BUILTIN_IDENTS.has(e.name)) out.push({ name: e.name, start: e.start, end: e.end, lagged });
        return;
      case 'unary':
        walk(e.arg, lagged);
        return;
      case 'binary':
        walk(e.left, lagged);
        walk(e.right, lagged);
        return;
      case 'call':
        if (e.name === 'prev') {
          walk(e.args[0], true);
          if (e.args[1]) walk(e.args[1], lagged);
          return;
        }
        for (const a of e.args) walk(a, lagged);
    }
  };
  walk(expr, false);
  return out;
}

export function usesDraw(expr: Expr): boolean {
  switch (expr.type) {
    case 'num':
      return false;
    case 'ref':
      return expr.name === 'draw';
    case 'unary':
      return usesDraw(expr.arg);
    case 'binary':
      return usesDraw(expr.left) || usesDraw(expr.right);
    case 'call':
      return expr.args.some(usesDraw);
  }
}

/* ───────────────────────── Scalar evaluator ───────────────────────── */

export interface EvalContext {
  t: number;
  horizon: number;
  draw: number;
  get(name: string): number;
  prev(name: string): number | undefined;
}

export function binaryScalar(op: BinaryOp, a: number, b: number): number {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return b === 0 ? 0 : a / b;
    case '^':
      return Math.pow(a, b);
    case '<':
      return a < b ? 1 : 0;
    case '<=':
      return a <= b ? 1 : 0;
    case '>':
      return a > b ? 1 : 0;
    case '>=':
      return a >= b ? 1 : 0;
    case '==':
      return a === b ? 1 : 0;
    case '!=':
      return a !== b ? 1 : 0;
    case '&&':
      return a !== 0 && b !== 0 ? 1 : 0;
    case '||':
      return a !== 0 || b !== 0 ? 1 : 0;
  }
}

export function pmt(rate: number, n: number, pv: number): number {
  if (n <= 0) return 0;
  if (rate === 0) return pv / n;
  return (pv * rate) / (1 - Math.pow(1 + rate, -n));
}

export function mod(a: number, n: number): number {
  if (n === 0) return 0;
  return ((a % n) + n) % n;
}

export function callScalar(name: string, a: number[], t: number): number {
  switch (name) {
    case 'min':
      return Math.min(...a);
    case 'max':
      return Math.max(...a);
    case 'clamp':
      return Math.min(Math.max(a[0], a[1]), a[2]);
    case 'abs':
      return Math.abs(a[0]);
    case 'sqrt':
      return a[0] <= 0 ? 0 : Math.sqrt(a[0]);
    case 'exp':
      return Math.exp(a[0]);
    case 'ln':
      return a[0] <= 0 ? 0 : Math.log(a[0]);
    case 'log10':
      return a[0] <= 0 ? 0 : Math.log10(a[0]);
    case 'floor':
      return Math.floor(a[0]);
    case 'ceil':
      return Math.ceil(a[0]);
    case 'round':
      return Math.round(a[0]);
    case 'sign':
      return Math.sign(a[0]);
    case 'pow':
      return Math.pow(a[0], a[1]);
    case 'mod':
      return mod(a[0], a[1]);
    case 'compound':
      return Math.pow(1 + a[0], a[1]);
    case 'step':
      return t >= a[0] ? 1 : 0;
    case 'ramp': {
      const span = a[1] - a[0];
      if (span <= 0) return t >= a[1] ? 1 : 0;
      return Math.min(Math.max((t - a[0]) / span, 0), 1);
    }
    case 'between':
      return t >= a[0] && t <= a[1] ? 1 : 0;
    case 'every': {
      const n = a[0];
      const k = a.length > 1 ? a[1] : n;
      if (n <= 0) return 0;
      return t >= k && mod(t - k, n) === 0 ? 1 : 0;
    }
    case 'pmt':
      return pmt(a[0], a[1], a[2]);
    default:
      throw new EvalError(`Unknown function "${name}"`);
  }
}

/** Reference implementation; the Monte-Carlo engine uses the vectorised compiler in compile.ts. */
export function evaluate(expr: Expr, ctx: EvalContext): number {
  switch (expr.type) {
    case 'num':
      return expr.value;
    case 'ref':
      if (expr.name === 't') return ctx.t;
      if (expr.name === 'draw') return ctx.draw;
      if (expr.name === 'horizon') return ctx.horizon;
      return ctx.get(expr.name);
    case 'unary': {
      const v = evaluate(expr.arg, ctx);
      return expr.op === '-' ? -v : v === 0 ? 1 : 0;
    }
    case 'binary':
      return binaryScalar(expr.op, evaluate(expr.left, ctx), evaluate(expr.right, ctx));
    case 'call': {
      if (expr.name === 'if') {
        return evaluate(expr.args[0], ctx) !== 0 ? evaluate(expr.args[1], ctx) : evaluate(expr.args[2], ctx);
      }
      if (expr.name === 'prev') {
        const ref = expr.args[0];
        if (ref.type !== 'ref') throw new EvalError('prev() expects a node name');
        const v = ctx.prev(ref.name);
        if (v !== undefined) return v;
        return expr.args[1] ? evaluate(expr.args[1], ctx) : 0;
      }
      return callScalar(
        expr.name,
        expr.args.map((a) => evaluate(a, ctx)),
        ctx.t,
      );
    }
  }
}

/** Convenience for tests and one-off previews. */
export function evaluateString(src: string, scope: Record<string, number> = {}, opts: Partial<Omit<EvalContext, 'get'>> = {}): number {
  const expr = parse(src);
  return evaluate(expr, {
    t: opts.t ?? 1,
    horizon: opts.horizon ?? 60,
    draw: opts.draw ?? 0,
    get: (name) => {
      const v = scope[name];
      if (v === undefined) throw new EvalError(`Unknown reference "${name}"`);
      return v;
    },
    prev: opts.prev ?? (() => undefined),
  });
}
