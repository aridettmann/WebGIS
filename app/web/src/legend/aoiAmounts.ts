// How much of each category is on the open AOI, for the legend's AOI order (legend/aoiOrder.ts). Worked out once per
// AOI boundary and layer from the same reference shapes the sections read (referenceActions' cached reads) with the
// same area sum the section headlines use (areaByCategory), so the legend and the headlines agree.
import { create } from 'zustand';
import type { MultiPolygon, Polygon } from 'geojson';
import { ruleSourceBox } from '@webgis/geometry/land';
import { areaByCategory, featuresMeeting, type RefFeature } from '@webgis/geometry/reference';
import type { CatalogLayer } from '../catalog/types';
import { VEG_LAYER, fetchLayer, readNativeVeg } from '../reference/referenceActions';
import { areasOnAoi } from '../reference/areas';
import { bareCommunityKey, communityKey, isCommunityLayer } from './communities';
import type { AoiAmounts } from './aoiOrder';

interface AmountState {
  /** `${boundary id}|${layerId}` -> amounts ('loading' while read). */
  amounts: Record<string, AoiAmounts | 'loading' | 'failed'>;
}
export const useAoiAmounts = create<AmountState>(() => ({ amounts: {} }));

const ids = new WeakMap<object, number>();
let next = 1;
export const amountKey = (boundary: object, layerId: string): string => {
  let id = ids.get(boundary);
  if (!id) ids.set(boundary, (id = next++));
  return `${id}|${layerId}`;
};

/** A layer whose legend is ordered by area on the AOI: an area layer coloured by category. */
export const orderedOnAoi = (layer: CatalogLayer): boolean => layer.kind === 'fill' && !!layer.style?.categories?.field && layer.id !== 'properties';

/**
 * Tiles without a bioregion (key "642|*Vulnerable"; the zoom 10-11 tiles before the 30 Nov 2026 rebuild): those rows
 * take the community's area over every bioregion where it has that status.
 */
function withBareKeys(byCommunity: Map<string, number>, features: readonly RefFeature[]): Map<string, number> {
  const bareOf = new Map<string, string>();
  for (const f of features) {
    const key = communityKey(f.a ?? {});
    if (!bareOf.has(key)) bareOf.set(key, bareCommunityKey(f.a ?? {}));
  }
  for (const [key, ha] of [...byCommunity]) {
    const bare = bareOf.get(key);
    if (bare && bare !== key) byCommunity.set(bare, (byCommunity.get(bare) ?? 0) + ha);
  }
  return byCommunity;
}

/** Amounts from the shapes (exported for tests). */
export function amountsFrom(layer: CatalogLayer, boundary: Polygon | MultiPolygon, features: readonly RefFeature[]): AoiAmounts {
  const field = layer.style!.categories!.field;
  const byValue = new Map(areaByCategory(boundary, features, (f) => (f.a?.[field] === undefined || f.a?.[field] === null ? null : String(f.a[field]))).map((r) => [r.category, r.ha]));
  if (!isCommunityLayer(layer)) return { byValue };
  const byCommunity = new Map(areaByCategory(boundary, features, (f) => communityKey(f.a ?? {})).map((r) => [r.category, r.ha]));
  return { byValue, byCommunity: withBareKeys(byCommunity, features) };
}

/** The same amounts, worked out off the page (reference/areas.ts). */
async function amountsOffPage(layer: CatalogLayer, boundary: Polygon | MultiPolygon, features: readonly RefFeature[]): Promise<AoiAmounts> {
  const field = layer.style!.categories!.field;
  const byValue = new Map((await areasOnAoi(boundary, features, { kind: 'value', field })).map((r) => [r.category, r.ha]));
  if (!isCommunityLayer(layer)) return { byValue };
  const byCommunity = new Map((await areasOnAoi(boundary, features, { kind: 'community' })).map((r) => [r.category, r.ha]));
  return { byValue, byCommunity: withBareKeys(byCommunity, features) };
}

/** Starts reading a layer's amounts for the AOI, once. */
export function loadAmounts(layer: CatalogLayer, boundary: Polygon | MultiPolygon): void {
  const key = amountKey(boundary, layer.id);
  if (useAoiAmounts.getState().amounts[key]) return;
  const box = ruleSourceBox(boundary, 0);
  if (!box) return;
  const set = (v: AmountState['amounts'][string]): void => useAoiAmounts.setState((s) => ({ amounts: { ...s.amounts, [key]: v } }));
  set('loading');
  // Native vegetation: the section's 5 km read (one read for both), cut to the shapes that can touch the AOI.
  const read = layer.id === VEG_LAYER ? readNativeVeg(boundary).then((r) => featuresMeeting(r.features, box)) : fetchLayer(layer.id, box);
  read
    .then((features) => amountsOffPage(layer, boundary, features))
    .then((a) => set(a))
    .catch(() => set('failed'));
}
