// Legend rows of the open AOI (dwellings, wetlands) -> what to light up on the map when the pointer rests on the row:
// the section's own GeoJSON source and a filter for that row (same yellow outline as hovering the map).
import type { FilterSpecification } from 'maplibre-gl';
import type { LandRuleKey } from '@webgis/geometry/rules';
import { DW_CIRCLES, DW_POINTS } from '../dwellings/dwellingMap';
import { WL_PUBLISHED, WL_RECORDS, WL_SETBACKS, WL_WETLANDS } from '../wetlands/wetlandMap';
import type { Highlight } from '../map/layerSpecs';
import { TB_LAND } from '../turbines/turbineMap';

const is = (field: string, v: string): FilterSpecification => ['==', ['get', field], v];

/**
 * One available land constraint ("Houses · 10,809 ha"): the land that rule takes, lit as a whole area. Used by the
 * legend's limit rows and the Turbines section's own list ("hover over these ... highlight them on the map"; owner, 30 Nov 2026).
 */
export function limitHighlight(rule: LandRuleKey): Highlight {
  return { layerId: `aoi-row:limit-${rule}`, source: TB_LAND, filter: ['all', is('kind', 'excluded'), is('rule', rule)] as FilterSpecification, area: true };
}

const DWELLING_ROWS = ['inside', 'inside-checked', 'nearby', 'nearby-checked', 'other-buildings', 'nothing'];

/**
 * The constraint of a legend row ("tb-limit-airports" in the legend, which prefixes the Turbines rows with "tb-";
 * "limit-airports" bare), or null. The prefix once kept these rows from lighting anything (owner QA, 30 Nov 2026).
 */
export function limitRuleOf(rowKey: string): LandRuleKey | null {
  const m = /^(?:tb-)?limit-(.+)$/.exec(rowKey);
  return m ? (m[1] as LandRuleKey) : null;
}

/** The highlight for a row of the legend's "This AOI" part, or null when the row has no shapes of its own. */
export function aoiRowHighlight(rowKey: string, wetlandFamily?: string): Highlight | null {
  const target = (source: string, filter?: FilterSpecification): Highlight => ({ layerId: `aoi-row:${rowKey}`, source, ...(filter ? { filter } : {}) });
  // A significance sub-row ("State significance"): the wetlands of that family.
  if (wetlandFamily) return target(WL_WETLANDS, is('family', wetlandFamily));
  if (DWELLING_ROWS.includes(rowKey)) return target(DW_POINTS, is('row', rowKey));
  const rule = limitRuleOf(rowKey);
  if (rule) return limitHighlight(rule);
  if (rowKey === 'circles-inside') return target(DW_CIRCLES, is('place', 'internal'));
  if (rowKey === 'circles-nearby') return target(DW_CIRCLES, is('place', 'external'));
  switch (rowKey) {
    case 'wl-breeding':
      return target(WL_RECORDS, is('kind', 'breeding'));
    case 'wl-sightings':
      return target(WL_RECORDS, is('kind', 'sighting'));
    case 'wl-modelled':
      return target(WL_WETLANDS, is('row', 'modelled'));
    case 'wl-significance':
      return target(WL_WETLANDS, is('row', 'significance'));
    case 'wl-setbacks':
      return target(WL_SETBACKS);
    case 'wl-published':
      return target(WL_PUBLISHED, is('kind', 'published'));
    case 'wl-flocking':
      return target(WL_PUBLISHED, is('kind', 'flocking'));
    default:
      return null;
  }
}

/** What a legend "This AOI" row lights on the map (a wetland type's sub-row by its family). */
export const aoiRowHighlightOf = (row: { key: string; family?: unknown }): Highlight | null => aoiRowHighlight(row.key, typeof row.family === 'string' ? row.family : undefined);

/**
 * The legend row to show as hovered for the one shared hover (store.legendHover), wherever the pointer is: on the
 * row itself, or on the same constraint in the Turbines section's list. Null when no "This AOI" row lights it.
 */
export function hoveredAoiRow(rows: readonly { key: string; family?: unknown }[], hovered: Highlight | null): string | null {
  if (!hovered?.layerId.startsWith('aoi-row:')) return null;
  return rows.find((row) => aoiRowHighlightOf(row)?.layerId === hovered.layerId)?.key ?? null;
}
