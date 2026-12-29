import { toMonth } from './months';

/** RFC-4180-ish CSV parser: quoted fields, escaped quotes, CRLF, auto-detected , ; or tab delimiter. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field.length === 0) quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export type ColumnRole = 'month' | 'balance' | 'inflow' | 'outflow' | 'amount' | 'note' | 'ignore';

export const ROLE_LABELS: Record<ColumnRole, string> = {
  month: 'Date / month',
  balance: 'Balance',
  inflow: 'Inflow',
  outflow: 'Outflow',
  amount: 'Signed amount',
  note: 'Note',
  ignore: 'Ignore',
};

const PATTERNS: [ColumnRole, RegExp][] = [
  ['month', /^(date|month|period|posted|posting date|transaction date|as of|day)$/i],
  ['balance', /(balance|cash|ending|closing|bank|net worth|total)/i],
  ['inflow', /(inflow|income|deposit|credit|revenue|received|in$)/i],
  ['outflow', /(outflow|expense|withdraw|debit|spend|payment|paid|out$|cost)/i],
  ['amount', /^(amount|value|net|change|delta)$/i],
  ['note', /(note|memo|description|payee|merchant|category|details)/i],
];

/** Guess a role per column from headers, falling back to sniffing the first data rows. */
export function guessMapping(header: string[], sample: string[][]): ColumnRole[] {
  const used = new Set<ColumnRole>();
  return header.map((h, i) => {
    for (const [role, re] of PATTERNS) {
      if (!used.has(role) && re.test(h.trim())) {
        used.add(role);
        return role;
      }
    }
    const vals = sample.map((r) => r[i] ?? '');
    if (!used.has('month') && vals.length && vals.every((v) => toMonth(v) !== null)) {
      used.add('month');
      return 'month';
    }
    return 'ignore';
  });
}

export function parseNumber(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$€£¥\s]/g, '');
  if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1);
  }
  // 1.234,56 (EU) vs 1,234.56 (US)
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return neg ? -v : v;
}

export interface ImportedMonth {
  month: string;
  balance: number | null;
  inflow: number;
  outflow: number;
  note: string;
}

/**
 * Aggregate mapped rows into monthly records. Transaction-level files (many rows
 * per month) sum their flows; the last balance seen in a month wins.
 */
export function aggregateRows(rows: string[][], mapping: ColumnRole[]): { months: ImportedMonth[]; skipped: number } {
  const by = new Map<string, ImportedMonth>();
  let skipped = 0;
  const col = (role: ColumnRole) => mapping.indexOf(role);
  const iMonth = col('month');
  if (iMonth < 0) return { months: [], skipped: rows.length };
  for (const r of rows) {
    const month = toMonth(r[iMonth] ?? '');
    if (!month) {
      skipped++;
      continue;
    }
    const rec = by.get(month) ?? { month, balance: null, inflow: 0, outflow: 0, note: '' };
    const get = (role: ColumnRole) => (col(role) >= 0 ? parseNumber(r[col(role)] ?? '') : null);
    const bal = get('balance');
    if (bal !== null) rec.balance = bal;
    const inf = get('inflow');
    if (inf !== null) rec.inflow += Math.abs(inf);
    const out = get('outflow');
    if (out !== null) rec.outflow += Math.abs(out);
    const amt = get('amount');
    if (amt !== null) {
      if (amt >= 0) rec.inflow += amt;
      else rec.outflow += -amt;
    }
    const ni = col('note');
    if (ni >= 0 && !rec.note) rec.note = (r[ni] ?? '').trim().slice(0, 80);
    by.set(month, rec);
  }
  return { months: [...by.values()].sort((a, b) => a.month.localeCompare(b.month)), skipped };
}
