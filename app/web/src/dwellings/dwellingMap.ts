// Pure map styling for dwellings (spec 02 feature 15, section rethink): houses inside and nearby in different
// colours, a checked house in a deeper shade of the same colour, sheds and other buildings muted, "nothing there"
// as a small grey cross (hidden at first), smooth setback circles, and
// the "This AOI" legend rows, each with its own show/hide switch (the legend is the only show/hide control).
import type { Feature, FeatureCollection } from 'geojson';
import type { ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import { circleRing, type EffectiveDwelling } from '@webgis/geometry/dwellings';
import type { SyncEntry } from '../map/layerSync';
import { pointRow, type DwellingDisplay, type DwellingRow } from './dwellingState';

export const DW_POINTS = 'aoi-dwellings';
export const DW_POINTS_LAYER = `${DW_POINTS}::points`;
/** "Nothing there": a small grey cross (an SDF image added by the map, see MapController). */
export const DW_NOTHING_LAYER = `${DW_POINTS}::nothing`;
export const DW_CROSS_IMAGE = 'dw-cross';
export const DW_CIRCLES = 'aoi-dwelling-circles';
export const DW_DRAG = 'aoi-dwelling-drag';

/** Inside = purple, nearby = orange; checked = a deeper shade of the same colour (orange, never brown). */
export const DWELLING_COLORS = {
  internal: '#a98be8',
  internalVerified: '#6a3fd1',
  external: '#ffa94d',
  externalVerified: '#f76707',
  notExist: '#8b95a3',
  /** Sheds and other buildings: muted. */
  otherBuilding: '#a3a08f',
  selected: '#ffd400',
  current: '#00b3ff',
} as const;

const ROW_COLORS: Record<Exclude<DwellingRow, 'circles-inside' | 'circles-nearby'>, string> = {
  inside: DWELLING_COLORS.internal,
  'inside-checked': DWELLING_COLORS.internalVerified,
  nearby: DWELLING_COLORS.external,
  'nearby-checked': DWELLING_COLORS.externalVerified,
  'other-buildings': DWELLING_COLORS.otherBuilding,
  nothing: DWELLING_COLORS.notExist,
};

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const checked = (d: EffectiveDwelling): boolean => d.class !== 'unverified';

/** The dwelling points; `selected` keys get a yellow ring, `current` (the open card) a blue one. */
export function pointCollection(effective: readonly EffectiveDwelling[], selected: readonly string[] = [], current: string | null = null): FeatureCollection {
  const sel = new Set(selected);
  return {
    type: 'FeatureCollection',
    features: effective.map(
      (d): Feature => ({
        type: 'Feature',
        properties: { key: d.key, row: pointRow(d), sel: sel.has(d.key), cur: d.key === current },
        geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
      }),
    ),
  };
}

/** Circle rings by position and radius, kept for the session (a label change reuses them). */
const rings = new Map<string, number[][]>();
const RING_CACHE_LIMIT = 20_000;

function ringFor(d: EffectiveDwelling): number[][] {
  const id = `${d.lon},${d.lat},${d.radiusM}`;
  let ring = rings.get(id);
  if (!ring) {
    if (rings.size >= RING_CACHE_LIMIT) rings.clear();
    ring = circleRing(d.lon, d.lat, d.radiusM);
    rings.set(id, ring);
  }
  return ring;
}

/** Setback circles: a true circle per dwelling with a radius above 0 (rule 15). */
export function circleCollection(effective: readonly EffectiveDwelling[]): FeatureCollection {
  const features: Feature[] = [];
  for (const d of effective) {
    if (!(d.radiusM > 0)) continue;
    features.push({
      type: 'Feature',
      properties: { key: d.key, place: d.internal ? 'internal' : 'external', verified: checked(d) },
      geometry: { type: 'Polygon', coordinates: [ringFor(d)] },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** The point being dragged, drawn above everything while the mouse moves. */
export function dragCollection(at: [number, number] | null): FeatureCollection {
  return at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : empty();
}

const shade = (light: string, deep: string): ExpressionSpecification => ['case', ['get', 'verified'], deep, light];
const rowColor: ExpressionSpecification = ['match', ['get', 'row'], ...Object.entries(ROW_COLORS).flat(), DWELLING_COLORS.external] as unknown as ExpressionSpecification;
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');
const shownRows = (hidden: readonly DwellingRow[]): ExpressionSpecification => ['!', ['in', ['get', 'row'], ['literal', [...hidden]]]];

/** Points (and the dragged point) on top of everything. Hidden legend rows are filtered out. */
export function pointEntries(display: DwellingDisplay, dragging: boolean): SyncEntry[] {
  const rows = shownRows(display.hidden);
  return [
    {
      id: DW_DRAG,
      shown: dragging,
      source: { id: DW_DRAG, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: `${DW_DRAG}::point`,
          type: 'circle',
          source: DW_DRAG,
          layout: { visibility: vis(dragging) },
          paint: { 'circle-radius': 7, 'circle-color': DWELLING_COLORS.selected, 'circle-stroke-color': '#1d2733', 'circle-stroke-width': 2 },
        },
      ],
    },
    {
      id: DW_POINTS,
      shown: display.points,
      source: { id: DW_POINTS, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: `${DW_POINTS}::current`,
          type: 'circle',
          source: DW_POINTS,
          filter: ['==', ['get', 'cur'], true],
          layout: { visibility: vis(display.points) },
          paint: { 'circle-radius': 18, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': DWELLING_COLORS.current, 'circle-stroke-width': 4 },
        },
        {
          id: `${DW_POINTS}::selected`,
          type: 'circle',
          source: DW_POINTS,
          filter: ['all', ['==', ['get', 'sel'], true], rows],
          layout: { visibility: vis(display.points) },
          paint: { 'circle-radius': 10, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': DWELLING_COLORS.selected, 'circle-stroke-width': 3 },
        },
        {
          id: DW_POINTS_LAYER,
          type: 'circle',
          source: DW_POINTS,
          filter: ['all', rows, ['!=', ['get', 'row'], 'nothing']] as FilterSpecification,
          layout: { visibility: vis(display.points) },
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 12, 5, 16, 7],
            'circle-color': rowColor,
            'circle-opacity': ['case', ['==', ['get', 'row'], 'other-buildings'], 0.8, 1],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 1.8],
          },
        },
        {
          id: DW_NOTHING_LAYER,
          type: 'symbol',
          source: DW_POINTS,
          filter: ['all', rows, ['==', ['get', 'row'], 'nothing']] as FilterSpecification,
          layout: { visibility: vis(display.points), 'icon-image': DW_CROSS_IMAGE, 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.35, 14, 0.6], 'icon-allow-overlap': true },
          paint: { 'icon-color': DWELLING_COLORS.notExist },
        },
      ],
    },
  ];
}

/** Setback circles: faint fill, clear outline; inside and nearby switch on and off in the legend. */
export function circleEntry(display: DwellingDisplay): SyncEntry {
  const on = { internal: display.circles && !display.hidden.includes('circles-inside'), external: display.circles && !display.hidden.includes('circles-nearby') };
  const lineColor: ExpressionSpecification = [
    'case',
    ['==', ['get', 'place'], 'internal'],
    shade(DWELLING_COLORS.internal, DWELLING_COLORS.internalVerified),
    shade(DWELLING_COLORS.external, DWELLING_COLORS.externalVerified),
  ];
  const specs = (['internal', 'external'] as const).flatMap((p) => [
    {
      id: `${DW_CIRCLES}::${p}-fill`,
      type: 'fill' as const,
      source: DW_CIRCLES,
      filter: ['==', ['get', 'place'], p] as FilterSpecification,
      layout: { visibility: vis(on[p]) },
      paint: { 'fill-color': lineColor, 'fill-opacity': 0.06 },
    },
    {
      id: `${DW_CIRCLES}::${p}-line`,
      type: 'line' as const,
      source: DW_CIRCLES,
      filter: ['==', ['get', 'place'], p] as FilterSpecification,
      layout: { visibility: vis(on[p]), 'line-join': 'round' as const },
      paint: { 'line-color': lineColor, 'line-width': ['case', ['get', 'verified'], 2.2, 1.6] as ExpressionSpecification, 'line-opacity': 0.95 },
    },
  ]);
  return { id: DW_CIRCLES, shown: on.internal || on.external, source: { id: DW_CIRCLES, spec: { type: 'geojson', data: empty() } }, specs };
}

export interface DwellingLegendRow {
  key: DwellingRow | 'boundary';
  label: string;
  color: string;
  swatch: 'circle' | 'square' | 'line';
  /** Rows with a show/hide switch (all but the boundary). */
  switchable: boolean;
  hidden: boolean;
}

/** Legend rows for what is drawn; checked shades only once some houses are checked (feature 15). */
export function dwellingLegend(effective: readonly EffectiveDwelling[], display: DwellingDisplay, boundaryColor: string | null): DwellingLegendRow[] {
  const rows: DwellingLegendRow[] = [];
  if (boundaryColor) rows.push({ key: 'boundary', label: 'AOI boundary', color: boundaryColor, swatch: 'square', switchable: false, hidden: false });
  const row = (key: DwellingRow, label: string, color: string, swatch: DwellingLegendRow['swatch']): void => {
    rows.push({ key, label, color, swatch, switchable: true, hidden: display.hidden.includes(key) });
  };
  const present = new Set(effective.map(pointRow));
  if (display.points) {
    if (present.has('inside')) row('inside', 'Houses inside', ROW_COLORS.inside, 'circle');
    if (present.has('inside-checked')) row('inside-checked', 'Houses inside, checked', ROW_COLORS['inside-checked'], 'circle');
    if (present.has('nearby')) row('nearby', 'Houses nearby', ROW_COLORS.nearby, 'circle');
    if (present.has('nearby-checked')) row('nearby-checked', 'Houses nearby, checked', ROW_COLORS['nearby-checked'], 'circle');
    if (present.has('other-buildings')) row('other-buildings', 'Sheds and other buildings', ROW_COLORS['other-buildings'], 'circle');
    if (present.has('nothing')) row('nothing', 'Nothing there (checked)', ROW_COLORS.nothing, 'circle');
  }
  if (display.circles) {
    if (effective.some((d) => d.radiusM > 0 && d.internal)) row('circles-inside', 'Setback circles, inside', DWELLING_COLORS.internalVerified, 'line');
    if (effective.some((d) => d.radiusM > 0 && !d.internal)) row('circles-nearby', 'Setback circles, nearby', DWELLING_COLORS.externalVerified, 'line');
  }
  return rows;
}
