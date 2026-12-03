// Legend ticks inside an AOI are remembered for that AOI in this browser for the session (owner, 23 Nov 2026): not
// saved to the shared store, so one person's hiding never changes a coworker's map. On opening an AOI its own ticks
// come back (or the home map's carry over the first time); on leaving, the home map's come back. The ticks themselves
// stay the layers' one hidden-categories list, shared with the home layer list.
import type { CategoryValue } from '../catalog/types';
import { actions, useStore } from '../state/store';

const KEY = 'webgis.aoiTicks';
type Ticks = Record<string, CategoryValue[]>;

function read(): Record<string, Ticks> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, Ticks>;
  } catch {
    return {};
  }
}
function write(all: Record<string, Ticks>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // private window or storage full: the ticks just are not remembered
  }
}

const current = (): Ticks => {
  const out: Ticks = {};
  for (const [id, l] of Object.entries(useStore.getState().view.layers)) if (l?.hiddenCategories?.length) out[id] = [...l.hiddenCategories];
  return out;
};

/** Where the ticks belong: 'home' or the open AOI. */
const placeOf = (aoiId: string | null | undefined): string => (aoiId ? `aoi:${aoiId}` : 'home');

useStore.subscribe((s, prev) => {
  const was = placeOf(prev.openAoi?.id);
  const now = placeOf(s.openAoi?.id);
  if (was === now) return;
  const all = read();
  all[was] = current();
  write(all);
  const mine = all[now];
  if (mine) actions.replaceHiddenCategories(mine);
});
