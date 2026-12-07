// Keeps the browser's working projection (@webgis/geometry/crs) on the open AOI's own MGA zone: its stored `crs`
// from the AOI list as soon as it opens, then from its detail; EPSG:7855 when it has none (every Victorian AOI) or
// no AOI is open. Preliminary prospecting information only.
import { aoiEpsg, centreOf, DEFAULT_EPSG, epsgForNewAoi, setWorkingEpsg, workingEpsg, type MgaEpsg } from '@webgis/geometry/crs';
import { currentState } from '../state/states';
import { useStore } from '../state/store';

type State = ReturnType<typeof useStore.getState>;

/**
 * The projection for the store's open AOI. While a new AOI is being made outside Victoria (Queensland), the zone the
 * server will give it: the middle of the land chosen so far, or of the map until something is chosen.
 */
export function openAoiEpsg(s: Pick<State, 'openAoi' | 'aois'> & Partial<Pick<State, 'editor' | 'view'>>, state = currentState().id): MgaEpsg {
  const open = s.openAoi;
  if (!open) {
    const draft = s.editor?.draft;
    if (!draft || draft.aoiId || state === 'vic') return DEFAULT_EPSG;
    const centre = centreOf(s.editor?.derived?.boundary?.coordinates) ?? s.view?.center ?? null;
    return epsgForNewAoi(state, centre?.[0]);
  }
  return aoiEpsg(open.detail ?? s.aois?.find((a) => a.id === open.id) ?? null);
}

/** Starts following the open AOI (once, from startApp). Returns the stop function. */
export function followAoiProjection(): () => void {
  const apply = (s: State): void => {
    const epsg = openAoiEpsg(s);
    if (epsg !== workingEpsg()) setWorkingEpsg(epsg);
  };
  apply(useStore.getState());
  return useStore.subscribe(apply);
}
