// Loads the turbines that already stand near the open AOI (existingTurbines.ts) into the turbine working copy
// (`turbines.existing`) whenever the Turbines engine runs for it, whether or not the ellipses are shown (the
// "Existing turbines' spacing" land rule needs them; owner, 30 Nov 2026): the RenewMap points read from their source
// near the AOI (GET /api/reference/wind-turbines?bbox=), once per AOI and boundary box, kept for the session. A
// failed read leaves the list empty (the rule then cuts nothing). Imported for its effect by turbineActions.
import { ruleSourceBox, type MultiPolygon, type Polygon } from '@webgis/geometry/land';
import type { RefFeature } from '@webgis/geometry/reference';
import { api } from '../api';
import { useStore } from '../state/store';
import { EXISTING_SEARCH_M, EXISTING_TURBINES_LAYER, existingNear, type ExistingTurbine, type ExistingTurbines } from './existingTurbines';

type State = ReturnType<typeof useStore.getState>;

const cache = new Map<string, Promise<ExistingTurbine[]>>();

/** Replaceable in tests. */
export let fetchExisting = (bbox: string): Promise<RefFeature[]> =>
  api<{ features: RefFeature[] }>(`/api/reference/${EXISTING_TURBINES_LAYER}?bbox=${bbox}`).then((r) => r.features);
export function setExistingFetch(f: typeof fetchExisting): void {
  fetchExisting = f;
  cache.clear();
}

type Boundary = Polygon | MultiPolygon;

/** The AOI id and search box the open AOI's existing turbines are read for (null without a boundary). */
export function existingKey(aoiId: string, boundary: Boundary | null | undefined): { key: string; bbox: string } | null {
  const box = ruleSourceBox(boundary ?? null, EXISTING_SEARCH_M);
  if (!box) return null;
  const bbox = box.map((v) => v.toFixed(4)).join(',');
  return { key: `${aoiId}|${bbox}`, bbox };
}

function patchExisting(key: string, existing: ExistingTurbines): void {
  useStore.setState((s) => (s.turbines && existingKeyOf(s)?.key === key ? { turbines: { ...s.turbines, existing } } : {}));
}

function existingKeyOf(s: State): { key: string; bbox: string; boundary: Boundary } | null {
  const tv = s.turbines;
  const open = s.openAoi;
  if (!tv || !open || tv.aoiId !== open.id) return null;
  const boundary = (open.version?.derived?.boundary ?? null) as Boundary | null;
  const k = existingKey(open.id, boundary);
  return k && boundary ? { ...k, boundary } : null;
}

/** Starts (or reuses) the read for the open AOI when its turbine working copy lacks this box's list. */
export function syncExisting(s: State = useStore.getState()): void {
  const k = existingKeyOf(s);
  if (!k || s.turbines?.existing?.key === k.key) return;
  let job = cache.get(k.key);
  if (!job) {
    job = fetchExisting(k.bbox).then((features) => existingNear(k.boundary, features));
    cache.set(k.key, job);
    job.catch(() => cache.delete(k.key));
  }
  patchExisting(k.key, { key: k.key, status: 'loading', list: [] });
  job.then(
    (list) => patchExisting(k.key, { key: k.key, status: 'ready', list }),
    () => patchExisting(k.key, { key: k.key, status: 'error', list: [] }),
  );
}

useStore.subscribe((s, prev) => {
  if (s.turbines !== prev.turbines || s.openAoi !== prev.openAoi) syncExisting(s);
});
