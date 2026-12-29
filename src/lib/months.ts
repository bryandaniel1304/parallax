const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseMonth(m: string): { y: number; mo: number } {
  const [y, mo] = m.split('-').map(Number);
  return { y, mo };
}

export function addMonths(m: string, k: number): string {
  const { y, mo } = parseMonth(m);
  const idx = y * 12 + (mo - 1) + k;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export function monthDiff(from: string, to: string): number {
  const a = parseMonth(from);
  const b = parseMonth(to);
  return b.y * 12 + b.mo - (a.y * 12 + a.mo);
}

export function currentMonth(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(m: string, withYear = true): string {
  const { y, mo } = parseMonth(m);
  return withYear ? `${MONTHS[mo - 1]} ${String(y).slice(2)}` : MONTHS[mo - 1];
}

/** Calendar month of model step t (t = 0 is the opening balance at the end of the prior month). */
export function monthOfStep(startMonth: string, t: number): string {
  return addMonths(startMonth, t - 1);
}

/** Normalise many date shapes to YYYY-MM. */
export function toMonth(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // MM/DD/YYYY
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/); // MM/YYYY
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  const name = s.match(/^([A-Za-z]{3,})\.?\s+(\d{4})$/);
  if (name) {
    const i = MONTHS.findIndex((x) => name[1].toLowerCase().startsWith(x.toLowerCase()));
    if (i >= 0) return `${name[2]}-${String(i + 1).padStart(2, '0')}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime()) && /\d{4}/.test(s)) return currentMonth(d);
  return null;
}
