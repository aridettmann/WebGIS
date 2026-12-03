// Keeps the browser's working projection (@webgis/geometry/crs) on the open AOI's own MGA zone: its stored `crs`
// from the AOI list as soon as it opens, then from its detail; EPSG:7855 when it has none (every Victorian AOI) or
// no AOI is open. Preliminary prospecting information only.
import { aoiEpsg, DEFAULT_EPSG, setWorkingEpsg, workingEpsg, type MgaEpsg } from '@webgis/geometry/crs';
import { useStore } from '../state/store';

type State = ReturnType<typeof useStore.getState>;

/** The projection for the store's open AOI. */
export function openAoiEpsg(s: Pick<State, 'openAoi' | 'aois'>): MgaEpsg {
  const open = s.openAoi;
  if (!open) return DEFAULT_EPSG;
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
