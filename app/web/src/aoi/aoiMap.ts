// Pure map styling for AOIs: every AOI's outline on home, and the open AOI's land pieces.
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import type { SyncEntry } from '../map/layerSync';
import { darken } from '../map/shading';
import { propertyColours } from './propertyColours';
import type { AoiSummary, LandCollection, Piece, VersionFile } from './types';

export const AOI_SOURCE = 'aois';
export const AOI_FILL = 'aois::fill';
export const LAND_SOURCE = 'aoi-land';
const AOI_OUTLINE = 'aois::outline';
/** The AOIs tab's "Show AOI outlines on map" (every listed AOI, every state). */
export const OUTLINES_SOURCE = 'aoi-outlines';
export const OUTLINES_LINE = 'aoi-outlines::line';

/** Fill about 80 % transparent; stronger while hovered. */
const FILL = { normal: 0.2, hover: 0.38 } as const;
const OUTLINE = { normal: 2.2, hover: 4 } as const;
/** Thin, so many AOIs at once stay readable. */
const LIST_OUTLINE = { normal: 1.4, hover: 3 } as const;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

/** Outlines of the AOIs on home (not abandoned, with a boundary). `rank` puts higher rows on top. */
export function aoiCollection(sorted: AoiSummary[]): FeatureCollection {
  const live = sorted.filter((a) => !a.abandoned && a.active?.derived?.boundary);
  return {
    type: 'FeatureCollection',
    features: live.map((a, i) => ({
      type: 'Feature',
      properties: { id: a.id, name: a.name, color: a.color, rank: live.length - i },
      geometry: a.active!.derived!.boundary!,
    })),
  };
}

const hovered = (hoverId: string | null, on: number, off: number): ExpressionSpecification | number =>
  hoverId ? ['case', ['==', ['get', 'id'], hoverId], on, off] : off;

/** The AOI group as one map entry, drawn where the group sits in the list. */
export function aoiEntry(sorted: AoiSummary[], visibleIds: string[], shown: boolean, hoverId: string | null): SyncEntry {
  const visibility = shown ? ('visible' as const) : ('none' as const);
  const filter = ['in', ['get', 'id'], ['literal', visibleIds]] as ExpressionSpecification;
  return {
    id: AOI_SOURCE,
    shown,
    source: { id: AOI_SOURCE, spec: { type: 'geojson', data: aoiCollection(sorted) } },
    specs: [
      {
        id: AOI_FILL,
        type: 'fill',
        source: AOI_SOURCE,
        filter,
        layout: { visibility, 'fill-sort-key': ['get', 'rank'] },
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': hovered(hoverId, FILL.hover, FILL.normal) },
      },
      {
        id: AOI_OUTLINE,
        type: 'line',
        source: AOI_SOURCE,
        filter,
        layout: { visibility, 'line-join': 'round', 'line-sort-key': ['get', 'rank'] },
        paint: { 'line-color': ['get', 'color'], 'line-width': hovered(hoverId, OUTLINE.hover, OUTLINE.normal) },
      },
    ],
  };
}

/** The listed AOIs' outlines, without the open AOI (it keeps its own outline and land: landEntries). */
export function outlineCollection(listed: readonly AoiSummary[] | null, openId: string | null): FeatureCollection {
  return aoiCollection((listed ?? []).filter((a) => a.id !== openId));
}

/**
 * The AOIs tab's outlines as one map entry: a thin line in each AOI's colour, no fill, thicker while hovered.
 * MapController puts it at the top of the home list: above the basemap and every catalogue layer, under the open
 * AOI's section shapes, the tools, and the hover and Identify highlights.
 */
export function outlineEntry(listed: readonly AoiSummary[] | null, openId: string | null, shown: boolean, hoverId: string | null): SyncEntry {
  return {
    id: OUTLINES_SOURCE,
    shown,
    source: { id: OUTLINES_SOURCE, spec: { type: 'geojson', data: outlineCollection(listed, openId) } },
    specs: [
      {
        id: OUTLINES_LINE,
        type: 'line',
        source: OUTLINES_SOURCE,
        layout: { visibility: shown ? 'visible' : 'none', 'line-join': 'round', 'line-sort-key': ['get', 'rank'] },
        paint: { 'line-color': ['get', 'color'], 'line-width': hovered(hoverId, LIST_OUTLINE.hover, LIST_OUTLINE.normal), 'line-opacity': 0.9 },
      },
    ],
  };
}

/** The last land drawn and its colours: the map asks again on every sync, and the neighbour search is not free. */
let lastLand: { version: VersionFile; properties: LandCollection | null; collection: FeatureCollection } | null = null;

/**
 * The open AOI's land: properties from the land index plus shapes stored in the version file. Each piece gets a
 * strong colour that no piece touching it (or within 20 m) shares (propertyColours.ts; owner, 30 Nov 2026).
 */
export function landCollection(version: VersionFile | null, properties: LandCollection | null): FeatureCollection {
  if (!version) return empty();
  if (lastLand?.version === version && lastLand.properties === properties) return lastLand.collection;
  const collection = buildLandCollection(version, properties);
  lastLand = { version, properties, collection };
  return collection;
}

function buildLandCollection(version: VersionFile, properties: LandCollection | null): FeatureCollection {
  const byPfi = new Map((properties?.features ?? []).map((f) => [String(f.id ?? f.properties?.pfi), f]));
  const features: Feature[] = [];
  const keys: string[] = [];
  version.pieces.forEach((piece: Piece, i) => {
    let geometry: Geometry | undefined;
    let key = `piece-${i}`;
    let info: Record<string, unknown> = { piece: piece.kind };
    if (piece.kind === 'property' && typeof piece.pfi === 'string') {
      const f = byPfi.get(piece.pfi);
      geometry = f?.geometry;
      key = piece.pfi;
      const p = (f?.properties ?? {}) as { areaHa?: number | null; propnum?: string | null };
      info = { piece: 'property', pfi: piece.pfi, propnum: p.propnum ?? '', areaHa: p.areaHa ?? -1 };
    } else if (piece.kind === 'shape' && piece.geometry) {
      geometry = piece.geometry as Geometry;
      key = String(piece.pfi ?? piece.id ?? key);
      info = { piece: piece.pfi ? 'split' : 'other', pfi: piece.pfi ?? '' };
    }
    if (!geometry) return;
    keys.push(key);
    features.push({ type: 'Feature', properties: { kind: 'land', ...info }, geometry });
  });
  const colours = propertyColours(features.map((f, i) => ({ key: keys[i]!, geometry: f.geometry })));
  features.forEach((f, i) => Object.assign(f.properties!, { color: colours[i]!, edge: darken(colours[i]!, 0.8) }));
  const boundary = version.derived?.boundary;
  if (boundary) features.push({ type: 'Feature', properties: { kind: 'boundary' }, geometry: boundary });
  return { type: 'FeatureCollection', features };
}

/**
 * The open AOI drawn above every listed layer: soft land fills, then its boundary in the AOI colour.
 * `showLand` false keeps only the boundary (the Layout section is off).
 */
/**
 * The open AOI's land as two entries: the fills (with the source) and the lines (property edges and the AOI outline),
 * so the section in front can be drawn between them (drawOrder.ts).
 */
export function landEntries(collection: FeatureCollection, color: string, shown: boolean, showLand = true): { fill: SyncEntry; lines: SyncEntry } {
  const e = landEntry(collection, color, shown, showLand);
  return {
    fill: { ...e, specs: e.specs.filter((x) => x.type === 'fill') },
    lines: { id: `${LAND_SOURCE}::lines`, shown, specs: e.specs.filter((x) => x.type !== 'fill') },
  };
}

export function landEntry(collection: FeatureCollection, color: string, shown: boolean, showLand = true): SyncEntry {
  const visibility = shown ? ('visible' as const) : ('none' as const);
  const landVisibility = shown && showLand ? ('visible' as const) : ('none' as const);
  const land = ['==', ['get', 'kind'], 'land'] as ExpressionSpecification;
  const boundary = ['==', ['get', 'kind'], 'boundary'] as ExpressionSpecification;
  const specs: LayerSpecification[] = [
    {
      id: `${LAND_SOURCE}::fill`,
      type: 'fill',
      source: LAND_SOURCE,
      filter: land,
      layout: { visibility: landVisibility },
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.55 },
    },
    {
      id: `${LAND_SOURCE}::edge`,
      type: 'line',
      source: LAND_SOURCE,
      filter: land,
      layout: { visibility: landVisibility },
      paint: { 'line-color': ['get', 'edge'], 'line-width': 0.8 },
    },
    {
      id: `${LAND_SOURCE}::boundary`,
      type: 'line',
      source: LAND_SOURCE,
      filter: boundary,
      layout: { visibility, 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': 3 },
    },
  ];
  return { id: LAND_SOURCE, shown, source: { id: LAND_SOURCE, spec: { type: 'geojson', data: collection } }, specs };
}

/** [west, south, east, north] of a geometry, or null if it has no coordinates. */
export function bbox(geometry: Geometry | null | undefined): [number, number, number, number] | null {
  if (!geometry) return null;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as Position;
      box[0] = Math.min(box[0], x!);
      box[1] = Math.min(box[1], y!);
      box[2] = Math.max(box[2], x!);
      box[3] = Math.max(box[3], y!);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  if (geometry.type === 'GeometryCollection') geometry.geometries.forEach((g) => visit('coordinates' in g ? g.coordinates : []));
  else visit(geometry.coordinates);
  return Number.isFinite(box[0]) ? box : null;
}
