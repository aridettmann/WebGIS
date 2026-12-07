// The "Team activity" screen's pure parts (team/TeamActivity.tsx; server activity.ts): the answer's shape and the
// plain words and numbers it shows.

export type UseLabel = 'Made new AOIs' | 'Edited AOIs' | 'Looked at the map only';
export type Status = 'Install not finished' | 'Installed, never opened' | 'Active';

export interface Counts {
  activeSeconds: number;
  aoisCreated: number;
  versionsSaved: number;
  variationsCreated: number;
  changeRequests: number;
  exports: number;
  slidesSaved: number;
  landownerEdits: number;
  viewsSaved: number;
}

export interface DayRow extends Counts {
  date: string;
  newAois: number;
  label: UseLabel | null;
}

export interface CreatedAoi {
  id: string;
  name: string;
  createdAt: string | null;
  state: string;
  abandoned: boolean;
}

export interface PersonRow {
  login: string;
  name: string;
  computer: string | null;
  appVersion: string | null;
  installStartedAt: string | null;
  installFinishedAt: string | null;
  firstOpenedAt: string | null;
  lastSeenAt: string | null;
  status: Status;
  active7: number;
  active30: number;
  last30: Counts;
  newAois30: number;
  newAoisTotal: number;
  lastLabel: UseLabel | null;
  lastLabelDate: string | null;
  days: DayRow[];
  aois: CreatedAoi[];
}

export interface TeamActivityAnswer {
  people: PersonRow[];
  unreadable: number;
  folder: string | null;
  at: string;
}

/** "none", "45 min", "3 h 20 min". */
export function duration(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min <= 0) return seconds > 0 ? 'under 1 min' : 'none';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "7 Dec 2026, 3:05 pm"; "—" for none. */
export function when(isoText: string | null): string {
  if (!isoText) return '—';
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "Mon 7 Dec" from "2026-12-07". */
export function dayName(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const local = new Date(y!, (m ?? 1) - 1, d ?? 1);
  return local.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Today", "Yesterday", "3 days ago", or the date; "Never" for none. */
export function ago(isoText: string | null, now = new Date()): string {
  if (!isoText) return 'Never';
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return 'Never';
  const startOf = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The things counted, in plain words, in the order the screen shows them. */
export const THINGS: { key: Exclude<keyof Counts, 'activeSeconds'>; label: string; one: string }[] = [
  { key: 'versionsSaved', label: 'AOI changes saved', one: 'AOI change saved' },
  { key: 'variationsCreated', label: 'Variations made', one: 'variation made' },
  { key: 'changeRequests', label: 'Change requests sent', one: 'change request sent' },
  { key: 'exports', label: 'Exports and downloads', one: 'export or download' },
  { key: 'slidesSaved', label: 'Slides saved', one: 'slide deck saved' },
  { key: 'landownerEdits', label: 'Landowner notes saved', one: 'landowner note saved' },
  { key: 'viewsSaved', label: 'Map views saved', one: 'map view saved' },
];

/** "12 AOI changes saved, 1 change request sent" (only what is not zero); "Nothing saved" otherwise. */
export function thingsLine(c: Counts): string {
  const parts = THINGS.filter((t) => c[t.key] > 0).map((t) => `${c[t.key]} ${c[t.key] === 1 ? t.one : lowerFirst(t.label)}`);
  return parts.length ? parts.join(', ') : 'Nothing saved';
}

/** "Slides saved" -> "slides saved"; "AOI changes" keeps its capitals. */
const lowerFirst = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** CSS modifier for a status. */
export const statusTone = (s: Status): 'ok' | 'warn' | 'muted' => (s === 'Active' ? 'ok' : s === 'Install not finished' ? 'warn' : 'muted');
