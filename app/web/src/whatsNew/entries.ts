// What's new (owner, 3 Dec 2026: "a whats new button somewhere on the bottom that tells you what all the updates are").
// The pure parts: the entry shape, order, day groups, and which entries this browser has not seen yet.
// The list itself is updates.ts; the button and panel are WhatsNew.tsx.

/** The states an update is about (owner, 13 Dec 2026: "define what state the changes were made in"). */
export type UpdateState = 'vic' | 'qld' | 'nsw' | 'sa' | 'wa' | 'aus';
export const UPDATE_STATES: readonly UpdateState[] = ['vic', 'qld', 'nsw', 'sa', 'wa', 'aus'];

export interface Update {
  /** The day it reached users, YYYY-MM-DD. */
  date: string;
  /** Which state(s) the change is in: 'all' for the whole app, or a list such as ['vic'] or ['qld', 'nsw']. */
  states: 'all' | readonly UpdateState[];
  /** One plain-English line: what users can now do, or what changed. */
  title: string;
  /** Optional second sentence or two. */
  details?: string;
  /** Optional AOI section or area the change belongs to ("Turbines", "Export"). */
  section?: string;
  /** A landmark day (the app first shared with the team). */
  milestone?: boolean;
}

const STATE_LABELS: Record<UpdateState, string> = { vic: 'VIC', qld: 'QLD', nsw: 'NSW', sa: 'SA', wa: 'WA', aus: 'Australia' };

/** The label shown on an entry: "All states", "VIC", "QLD, NSW". */
export const statesLabel = (u: Pick<Update, 'states'>): string => (u.states === 'all' ? 'All states' : u.states.map((s) => STATE_LABELS[s]).join(', '));

/** This browser's last seen entry (localStorage). */
export const LAST_SEEN_KEY = 'webgis.whatsNew.lastSeen.v1';

/** An entry's identity: its day and title. */
export const updateKey = (u: Update): string => `${u.date} ${u.title}`;

/** A real calendar day written YYYY-MM-DD. */
export function isValidDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Newest day first; entries of one day keep the file's order (the newest is added at the top). */
export function newestFirst(list: readonly Update[]): Update[] {
  return list
    .map((u, i) => ({ u, i }))
    .sort((a, b) => (a.u.date === b.u.date ? a.i - b.i : a.u.date < b.u.date ? 1 : -1))
    .map((x) => x.u);
}

/**
 * The entries newer than the last one this browser saw, newest first. Nothing seen yet (a first visit): every entry.
 * A seen entry that is no longer in the list (its title was reworded): the entries of later days.
 */
export function unseen(list: readonly Update[], lastSeen: string | null): Update[] {
  const sorted = newestFirst(list);
  if (!lastSeen) return sorted;
  const at = sorted.findIndex((u) => updateKey(u) === lastSeen);
  if (at >= 0) return sorted.slice(0, at);
  const day = lastSeen.slice(0, 10);
  return isValidDate(day) ? sorted.filter((u) => u.date > day) : sorted;
}

/** The dot on the button: something this browser has not seen. */
export const hasUnseen = (list: readonly Update[], lastSeen: string | null): boolean => unseen(list, lastSeen).length > 0;

/**
 * The entries to mark "New" in the open panel. A first visit marks none (the whole list would say "New"); the dot
 * alone says there is something to read.
 */
export function newKeys(list: readonly Update[], lastSeen: string | null): Set<string> {
  return lastSeen ? new Set(unseen(list, lastSeen).map(updateKey)) : new Set();
}

/** The key to remember once the panel has been opened: the newest entry. */
export const newestKey = (list: readonly Update[]): string | null => {
  const first = newestFirst(list)[0];
  return first ? updateKey(first) : null;
};

export interface Day {
  date: string;
  updates: Update[];
}

/** Newest day first, each day's entries in the file's order. */
export function byDay(list: readonly Update[]): Day[] {
  const days: Day[] = [];
  for (const u of newestFirst(list)) {
    const last = days.at(-1);
    if (last && last.date === u.date) last.updates.push(u);
    else days.push({ date: u.date, updates: [u] });
  }
  return days;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Wednesday 3 December 2026" (the same on every computer, whatever its language settings). */
export function dayHeading(date: string): string {
  if (!isValidDate(date)) return date;
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${d} ${MONTHS[m - 1]} ${y}`;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked
  }
}

/** The last seen entry's key, or null (never opened, or storage blocked). */
export function readLastSeen(store: Store | null = browserStore()): string | null {
  try {
    return store?.getItem(LAST_SEEN_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Remembers the last seen entry; without storage the app works and the dot comes back next time. */
export function writeLastSeen(key: string, store: Store | null = browserStore()): void {
  try {
    store?.setItem(LAST_SEEN_KEY, key);
  } catch {
    // storage full or blocked
  }
}
