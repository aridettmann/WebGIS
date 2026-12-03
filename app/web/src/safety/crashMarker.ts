// "Did the page finish loading last time?" A marker is written while a page loads and removed once
// the map has become idle (or the page is closed normally). A marker left behind means that page froze
// or crashed before the map was ready, so the next start opens without the heavy layers.
//
// Each loading page keeps its own entry fresh with a heartbeat, so a second tab that is still loading
// is not mistaken for a crash. A frozen page cannot beat, so its entry goes stale.
// A page in a background tab stops loading the map (and its timers are slowed), so it removes its
// entry while hidden and writes it again when shown (safety/startup.ts).

/** The parts of localStorage used here (a plain object implements it in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const MARKER_KEY = 'webgis.loading.v1';
export const HEARTBEAT_MS = 1000;
/** An entry younger than this belongs to a page that is still alive (another tab). */
export const LIVE_MS = 5000;

type Entries = Record<string, number>;

function read(storage: KeyValueStore): Entries {
  try {
    const raw = storage.getItem(MARKER_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'number')) as Entries;
  } catch {
    return {};
  }
}

function write(storage: KeyValueStore, entries: Entries): void {
  try {
    if (Object.keys(entries).length) storage.setItem(MARKER_KEY, JSON.stringify(entries));
    else storage.removeItem(MARKER_KEY);
  } catch {
    // Storage blocked or full: the safeguard is simply unavailable.
  }
}

/**
 * Called once when the page starts. Returns true if an earlier page never finished loading.
 * Stale entries are removed (they have been accounted for) and this page's entry is written.
 */
export function beginLoad(storage: KeyValueStore, id: string, now: number): boolean {
  const entries = read(storage);
  let failed = false;
  for (const [key, beat] of Object.entries(entries)) {
    if (now - beat >= LIVE_MS || beat > now + LIVE_MS) {
      failed = true;
      delete entries[key];
    }
  }
  entries[id] = now;
  write(storage, entries);
  return failed;
}

/** The page is shown again while still loading: its entry is written again (no check of other entries). */
export function resumeLoad(storage: KeyValueStore, id: string, now: number): void {
  const entries = read(storage);
  entries[id] = now;
  write(storage, entries);
}

/** Keeps this page's entry fresh while it loads. */
export function heartbeat(storage: KeyValueStore, id: string, now: number): void {
  const entries = read(storage);
  if (!(id in entries)) return;
  entries[id] = now;
  write(storage, entries);
}

/** The page finished loading (or is being closed normally): only this page's entry is removed. */
export function endLoad(storage: KeyValueStore, id: string): void {
  const entries = read(storage);
  if (!(id in entries)) return;
  delete entries[id];
  write(storage, entries);
}
