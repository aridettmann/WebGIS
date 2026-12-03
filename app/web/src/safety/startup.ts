// Browser side of the crash marker (safety/crashMarker.ts): written when the page starts, kept fresh
// while it loads, removed when the map first becomes idle or the page is closed normally.
import { HEARTBEAT_MS, beginLoad, endLoad, heartbeat, resumeLoad, type KeyValueStore } from './crashMarker';

const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let timer: ReturnType<typeof setInterval> | undefined;
let finished = false;

function storage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Called first thing on start. Returns true if an earlier page never finished loading. */
export function watchLoading(): boolean {
  const store = storage();
  if (!store) return false;
  const failed = beginLoad(store, id, Date.now());
  timer = setInterval(() => heartbeat(store, id, Date.now()), HEARTBEAT_MS);
  window.addEventListener('pagehide', loadingFinished);
  document.addEventListener('visibilitychange', onVisibility);
  if (document.visibilityState === 'hidden') onVisibility();
  return failed;
}

/** A hidden tab does not count as loading: browsers pause its map and slow its timers. */
function onVisibility(): void {
  const store = storage();
  if (!store || finished) return;
  if (document.visibilityState === 'hidden') endLoad(store, id);
  else resumeLoad(store, id, Date.now());
}

/** The map is ready (or the page is closing normally): this page no longer counts as loading. */
export function loadingFinished(): void {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  window.removeEventListener('pagehide', loadingFinished);
  document.removeEventListener('visibilitychange', onVisibility);
  const store = storage();
  if (store) endLoad(store, id);
}
