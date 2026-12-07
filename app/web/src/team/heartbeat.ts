// Team activity (server activity.ts): while the page is open and in front, tell this computer's server about every
// 2 minutes. Gaps under 5 minutes join one session there. Nothing about what is on screen is sent.
import { api } from '../api';

export const BEAT_MS = 2 * 60_000;

/** Whether to send a beat now: the page is in front. Pure. */
export const shouldBeat = (visibility: DocumentVisibilityState | string): boolean => visibility === 'visible';

let started = false;

export function startHeartbeat(): void {
  if (started || typeof document === 'undefined') return;
  started = true;
  const beat = (): void => {
    if (shouldBeat(document.visibilityState)) void api('/api/activity/beat', { method: 'POST', body: {} }).catch(() => undefined);
  };
  beat();
  window.setInterval(beat, BEAT_MS);
  // Back in front: count from now (the server joins it to the session if the gap was short).
  document.addEventListener('visibilitychange', beat);
}
