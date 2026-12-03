// The card of one bird or bat record (owner, 24 Nov 2026): how it was recorded, how old, how exact, its status.
// Plain words for the Victorian Biodiversity Atlas fields; a blank field says so instead of disappearing.

export interface FaunaCard {
  title: string;
  sub: string;
  rows: { label: string; value: string }[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const text = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/** "14 Mar 2019 (7 years ago)"; only the year when that is all there is; no age for a date that has not come yet. */
export function recordDateWords(date: unknown, year: unknown, today: Date): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(date) ?? '');
  const y = d ? Number(d[1]) : Number(text(year) ?? NaN);
  if (!Number.isFinite(y)) return 'Not given';
  const words = d ? `${Number(d[3])} ${MONTHS[Number(d[2]) - 1] ?? ''} ${d[1]}` : String(y);
  const day = d ? new Date(y, Number(d[2]) - 1, Number(d[3])) : new Date(y, 0, 1);
  if (day > today) return words;
  const turned = new Date(today.getFullYear(), day.getMonth(), day.getDate()) <= today;
  const age = today.getFullYear() - y - (turned ? 0 : 1);
  return `${words} (${age === 0 ? 'less than a year ago' : age === 1 ? '1 year ago' : `${age} years ago`})`;
}

/** "within 50 m", "within 9 km (approximate)". */
export function accuracyWords(km: unknown): string {
  const n = Number(text(km) ?? NaN);
  if (!Number.isFinite(n) || n <= 0) return 'Not given';
  const words = n < 1 ? `within ${Math.round(n * 1000)} m` : `within ${n.toLocaleString('en-AU', { maximumFractionDigits: 1 })} km`;
  return n > 1 ? `${words} (approximate)` : words;
}

export function faunaCard(p: Record<string, unknown>, today: Date = new Date()): FaunaCard {
  const sci = text(p.sci_name);
  const type = text(p.recordtype);
  const count = text(p.totalcount);
  return {
    title: text(p.comm_name) ?? sci ?? 'Bird or bat record',
    sub: [sci, text(p.concern)].filter(Boolean).join(' · '),
    rows: [
      { label: 'How recorded', value: type === 'Pers. Comm.' ? 'Personal communication' : (type ?? 'Not given') },
      { label: 'Date', value: recordDateWords(p.record_date, p.start_year, today) },
      { label: 'Number counted', value: count === null ? 'Not given' : Number(count).toLocaleString('en-AU') },
      { label: 'Location', value: accuracyWords(p.max_acc_km) },
      { label: 'Reliability', value: text(p.reliability) ?? 'Not given' },
      { label: 'Victoria (FFG)', value: text(p.ffg_desc) ?? 'None given' },
      { label: 'National (EPBC)', value: text(p.epbc_desc) ?? 'None given' },
      { label: 'Record id', value: [text(p.record_id), text(p.source)].filter(Boolean).join(', ') },
    ],
  };
}
