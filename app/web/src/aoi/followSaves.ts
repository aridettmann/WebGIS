// Other people's saves to the open AOI show without a restart (owner, 3 Dec 2026: dwelling checks made by anyone are
// kept for everyone). Every so often, while the page is in front, the server is asked for the newest version number of
// the open variation (a folder listing). If someone saved a newer one (on this computer, or on another and it has
// arrived through the shared folder) the AOI is reloaded. Dwellings merge it with any unsaved changes
// (dwellingActions); while another section has unsaved or saving changes, or a layout is being edited, the reload
// waits for the next turn so nothing of theirs is reset.
import { api } from '../api';
import { useGrid } from '../grid/gridActions';
import { useNextSteps } from '../nextsteps/nextStepsActions';
import { useRunways } from '../airports/runwayActions';
import { useFaunaPicks } from '../reference/faunaPicks';
import { useStore } from '../state/store';
import { aoiActions } from './aoiActions';

/** How often the open AOI is checked (OneDrive itself takes seconds to a minute to bring a save across). */
export const FOLLOW_MS = 20_000;

type Busy = { dirty?: boolean; saving?: boolean } | null | undefined;
const busy = (v: Busy): boolean => !!v && (!!v.dirty || !!v.saving);

/** Whether a reload now could reset something unsaved (dwellings merge, so only their save in flight counts). */
export function reloadWouldDisturb(): boolean {
  const s = useStore.getState();
  return (
    !!s.editor ||
    !!s.dwellings?.saving ||
    busy(s.turbines) ||
    busy(s.wetlands) ||
    busy(useGrid.getState().view) ||
    busy(useNextSteps.getState().view) ||
    useRunways.getState().saving ||
    !!useRunways.getState().pending ||
    useFaunaPicks.getState().saving ||
    !!useFaunaPicks.getState().pending
  );
}

let running = false;

/** One look: reloads the open AOI if a newer version of its variation is saved. Returns whether it reloaded. */
export async function checkOpenAoi(): Promise<boolean> {
  if (running || (typeof document !== 'undefined' && document.hidden)) return false;
  const open = useStore.getState().openAoi;
  if (!open?.version || !open.variationId || reloadWouldDisturb()) return false;
  running = true;
  try {
    const { version } = await api<{ version: number | null }>(`/api/aois/${open.id}/variations/${open.variationId}/latest`);
    const now = useStore.getState().openAoi;
    if (version === null || now?.id !== open.id || now.variationId !== open.variationId || !now.version || version <= now.version.version) return false;
    if (reloadWouldDisturb()) return false;
    await aoiActions.refresh(open.id);
    return true;
  } catch {
    return false; // offline or the server restarting: the next turn tries again
  } finally {
    running = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Starts the regular check (once). */
export function followSaves(every = FOLLOW_MS): () => void {
  if (timer === undefined) timer = setInterval(() => void checkOpenAoi(), every);
  return () => {
    clearInterval(timer);
    timer = undefined;
  };
}
