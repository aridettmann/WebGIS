// The Airports section's buffer on the map (owner, 23 Nov 2026: "I should be able to edit the 5 km buffer"): the
// AOI's own airport distance (settings.rules.airports.m), drawn from the airport points and runway centres near the
// AOI with the land engine's own buffer (ruleBuffer), so the picture and the rule that keeps turbines out cannot
// disagree. In the Airports section it takes the place of the fixed 5 km tile layer, which stays in the home list.
// Preliminary prospecting information only.
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { ruleBuffer, type RuleSourceFeature } from '@webgis/geometry/land';
import { distanceWords } from '@webgis/geometry/rules';
import type { SyncEntry } from '../map/layerSync';

/** The catalogue layer the buffer replaces in the section (its legend row and swatch are reused). */
export const AIRPORT_BUFFER_LAYER = 'airport-buffers-5km';
export const AP_BUFFER = 'aoi-airport-buffer';

/** "550 m airport buffer", "5 km airport buffer", "5.6 km airport buffer". */
export const airportBufferLabel = (m: number): string => `${distanceWords(m)} airport buffer`;

let memo: { features: readonly RuleSourceFeature[]; m: number; boundary: unknown; value: MultiPolygon | null } | null = null;

/** The buffer shape for these sources, distance and AOI (worked out once per change). */
export function airportBufferShape(features: readonly RuleSourceFeature[] | undefined, m: number, boundary: Polygon | MultiPolygon | null): MultiPolygon | null {
  if (!features || !boundary) return null;
  if (memo && memo.features === features && memo.m === m && memo.boundary === boundary) return memo.value;
  const value = ruleBuffer(features, m, boundary);
  memo = { features, m, boundary, value };
  return value;
}

export const airportBufferCollection = (shape: MultiPolygon | null): FeatureCollection => ({
  type: 'FeatureCollection',
  features: shape ? [{ type: 'Feature', properties: {}, geometry: shape }] : [],
});

/** Filled lightly in the 5 km ring layer's colour, with its outline. */
export function airportBufferEntry(shown: boolean, color: string): SyncEntry {
  const visibility = shown ? 'visible' : 'none';
  return {
    id: AP_BUFFER,
    shown,
    source: { id: AP_BUFFER, spec: { type: 'geojson', data: airportBufferCollection(null) } },
    specs: [
      { id: `${AP_BUFFER}::fill`, type: 'fill', source: AP_BUFFER, layout: { visibility }, paint: { 'fill-color': color, 'fill-opacity': 0.12 } },
      { id: `${AP_BUFFER}::line`, type: 'line', source: AP_BUFFER, layout: { visibility }, paint: { 'line-color': color, 'line-width': 1.5 } },
    ],
  };
}

/**
 * Whether the AOI's airport buffer is drawn: only with Airports in front (its tile clicked last) and its "Airport
 * buffer" row switched on; a layout edit has no section in front. The entry is listed hidden otherwise, never left
 * out: the map keeps a layer that drops out of the list as it was, so a buffer drawn once stayed on the map with
 * another section in front or Airports off (owner, 30 Nov 2026, SF 02 Lismore with only Layout on).
 */
export const airportBufferInFront = (focus: string | null, frontIds: ReadonlySet<string>): boolean => focus === 'airports' && frontIds.has(AIRPORT_BUFFER_LAYER);
