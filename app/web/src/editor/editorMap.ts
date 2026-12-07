// Pure map styling for selection mode: the clickable property layer, the selected properties
// (highlighted from the tiles, so a click shows in the same frame), the preview outline, stored
// "other land", split properties, the area or cut line being drawn, both sides of a cut, the saved
// boundary of the AOI being edited, and the 1 km dwelling-buffer reference.
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from 'maplibre-gl';
import type { Piece } from '../aoi/types';
import type { CatalogLayer } from '../catalog/types';
import { sourceId, sourceSpec } from '../map/layerSpecs';
import type { SyncEntry } from '../map/layerSync';
import { isCut, isLegacyProperty, isParcels, isSplit, pieceKey, type Position } from './draft';
import { otherLandRows, type EditorState } from './editorState';
import { RESERVE_FLAG } from './reserves';

export const PROPERTY_LAYER_ID = 'properties';
export const PROPERTY_FIELD = 'prop_pfi';
export const BUFFER_LAYER_ID = 'building-buffers-1km';
export const PARCEL_LAYER_ID = 'parcels';
export const PARCEL_FIELD = 'parcel_pfi';
/** The parcel outlines' fill (clickable in Parcel mode). */
export const EDIT_PARCEL_TILES_FILL = 'edit:parcel-tiles::fill';
/** The property / parcel under the mouse (its filter is set on hover). */
export const EDIT_PROPERTY_HOVER = 'edit:properties::hover';
export const EDIT_PARCEL_HOVER = 'edit:parcel-tiles::hover';

export const EDIT_PROPERTIES_FILL = 'edit:properties::fill';
const EDIT_PROPERTIES_LINE = 'edit:properties::line';
export const EDIT_SELECTION = 'edit-selection';
export const EDIT_SHAPES_FILL = `${EDIT_SELECTION}::shapes`;
export const EDIT_SAVED = 'edit-saved';
export const EDIT_SKETCH = 'edit-sketch';
export const EDIT_SPLIT = 'edit-split';
export const EDIT_SPLIT_FILL = `${EDIT_SPLIT}::fill`;
export const EDIT_HOVER = 'edit-hover';
export const EDIT_PARCELS = 'edit-parcels';
export const EDIT_PARCELS_FILL = `${EDIT_PARCELS}::fill`;

const COLORS = {
  propertyFill: '#fff6dc',
  propertyLine: '#fff1c2',
  selected: '#ffd400',
  selectedLine: '#ffb000',
  boundary: '#1f6feb',
  bridge: '#1f6feb',
  otherLand: '#b48ae6',
  legacy: '#ffd400',
  saved: '#ffffff',
  sketch: '#ff3df5',
  splitLeft: '#ff8a00',
  splitRight: '#00b3ff',
  hover: '#ff3df5',
  reserve: '#7d838c',
  reserveLine: '#d9dce0',
} as const;

/** Queensland reserves in the property tiles (not selectable; editor/reserves.ts). */
export const EDIT_RESERVES_FILL = 'edit:properties::reserves';
export const RESERVE_FILTER = ['==', ['get', 'flag'], RESERVE_FLAG] as FilterSpecification;

/** The two sides of a cut, in the map's colours (the panel names them by colour). */
export const SPLIT_SIDE_COLORS = { left: COLORS.splitLeft, right: COLORS.splitRight } as const;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

/** Tile filter matching the given parcel ids. */
export function parcelFilter(ids: string[]): FilterSpecification {
  return ['in', ['to-string', ['get', PARCEL_FIELD]], ['literal', ids]] as FilterSpecification;
}

/** The parcel ids in the layout's part-of-a-property pieces. */
export const selectedParcelIds = (pieces: readonly Piece[]): string[] => pieces.flatMap((p) => (isParcels(p) ? (p as unknown as { parcelPfis: string[] }).parcelPfis : []));

/** Fill colour by area band, from the home Property boundaries layer's categories (the "Colour by size" option). */
export function sizeFill(properties: CatalogLayer): ExpressionSpecification | string {
  const c = properties.style?.categories;
  if (!c?.values.length) return properties.style?.color ?? '#fc8868';
  return ['match', ['get', c.field], ...c.values.flatMap((v) => [v.value, v.color]), properties.style?.color ?? '#fc8868'] as unknown as ExpressionSpecification;
}

/** Tile filter matching the given PFIs (the tiles may store them as numbers or strings). */
export function pfiFilter(pfis: string[]): FilterSpecification {
  return ['in', ['to-string', ['get', PROPERTY_FIELD]], ['literal', pfis]] as FilterSpecification;
}

/** Preview outline, gap-join strips, stored shapes (old property copies and other land) and split properties. */
export function selectionCollection(editor: EditorState | null): FeatureCollection {
  if (!editor) return empty();
  const features: Feature[] = [];
  editor.draft.pieces.forEach((piece: Piece, i) => {
    if (isSplit(piece)) {
      // The kept side of a split property (worked out in the worker), shaded like a selected property.
      const key = pieceKey(piece, i);
      const geometry = editor.splitShapes[key];
      if (geometry) features.push({ type: 'Feature', properties: { kind: 'split', key, pfi: piece.pfi }, geometry });
      return;
    }
    if (piece.kind !== 'shape' || !piece.geometry) return;
    const legacy = isLegacyProperty(piece);
    // Part of a property (some of its parcels, or cut again) is shaded like a split property.
    const parcels = isParcels(piece) || isCut(piece);
    features.push({
      type: 'Feature',
      properties: { kind: legacy ? 'legacy' : parcels ? 'split' : 'other', key: pieceKey(piece, i), pfi: legacy || parcels ? piece.pfi : null },
      geometry: piece.geometry as Feature['geometry'],
    });
  });
  const d = editor.derived;
  if (d?.bridges) features.push({ type: 'Feature', properties: { kind: 'bridge' }, geometry: d.bridges });
  if (d?.boundary) features.push({ type: 'Feature', properties: { kind: 'boundary' }, geometry: d.boundary });
  return { type: 'FeatureCollection', features };
}

/** The area or cut line being drawn, with a rubber band to the mouse (`cursor`). */
export function sketchCollection(editor: EditorState | null, cursor: Position | null): FeatureCollection {
  const points = editor?.sketch ?? [];
  if (!editor || (editor.tool !== 'draw' && editor.split?.stage !== 'line') || (points.length === 0 && !cursor)) return empty();
  const area = editor.tool === 'draw';
  const all = cursor ? [...points, cursor] : points;
  const features: Feature[] = [];
  if (area && all.length >= 3) {
    features.push({ type: 'Feature', properties: { kind: 'fill' }, geometry: { type: 'Polygon', coordinates: [[...all, all[0]!]] } });
  }
  if (points.length >= 2) features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: points } });
  if (cursor && points.length >= 1) {
    const band = area && points.length >= 2 ? [points[points.length - 1]!, cursor, points[0]!] : [points[points.length - 1]!, cursor];
    features.push({ type: 'Feature', properties: { kind: 'band' }, geometry: { type: 'LineString', coordinates: band } });
  }
  points.forEach((p, i) =>
    features.push({ type: 'Feature', properties: { kind: i === 0 && area ? 'first' : 'vertex' }, geometry: { type: 'Point', coordinates: p } }),
  );
  return { type: 'FeatureCollection', features };
}

/** Split property: the chosen property while the line is drawn, then both sides in two colours. */
export function splitCollection(editor: EditorState | null, target: Polygon | MultiPolygon | null): FeatureCollection {
  const step = editor?.split;
  if (!step || step.stage === 'pick') return empty();
  if (step.stage === 'choose') {
    return {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'side', side: 'left' }, geometry: step.left.geometry },
        { type: 'Feature', properties: { kind: 'side', side: 'right' }, geometry: step.right.geometry },
        { type: 'Feature', properties: { kind: 'cut' }, geometry: { type: 'LineString', coordinates: step.line } },
      ],
    };
  }
  const features: Feature[] = target ? [{ type: 'Feature', properties: { kind: 'target' }, geometry: target }] : [];
  if (step.stage === 'working') features.push({ type: 'Feature', properties: { kind: 'cut' }, geometry: { type: 'LineString', coordinates: step.line } });
  return { type: 'FeatureCollection', features };
}

/** The "other land" area whose row is under the mouse. */
/** The parcels of the property being divided, ticked ones shaded. */
export function parcelsCollection(editor: EditorState | null): FeatureCollection {
  const step = editor?.parcels;
  if (step?.stage !== 'choose') return empty();
  return {
    type: 'FeatureCollection',
    features: step.parcels.map((p) => ({ type: 'Feature', properties: { parcelPfi: p.parcelPfi, chosen: step.chosen.includes(p.parcelPfi) }, geometry: p.geometry })),
  };
}

export function hoverCollection(editor: EditorState | null): FeatureCollection {
  if (!editor?.hoverKey) return empty();
  const row = otherLandRows(editor.draft.pieces).find((r) => r.key === editor.hoverKey);
  return row?.geometry ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: row.geometry }] } : empty();
}

export function savedCollection(editor: EditorState | null): FeatureCollection {
  const boundary = editor?.base?.boundary;
  return boundary ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: boundary }] } : empty();
}

const kindIs = (kind: string): ExpressionSpecification => ['==', ['get', 'kind'], kind];
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

/**
 * Selection-mode map entries, top of the drawing order first. `properties` is the catalogue's property
 * layer (it shares its tiles); `active` false hides everything again when the mode ends.
 */
export function editorEntries(
  editor: EditorState | null,
  properties: CatalogLayer | undefined,
  selected: string[],
  aoiColor: string | undefined,
  origin: string,
  more: { parcels?: CatalogLayer | undefined; added?: SyncEntry[] } = {},
): SyncEntry[] {
  const on = editor !== null;
  const entries: SyncEntry[] = [];

  const sketching = on && (editor.tool === 'draw' || editor.tool === 'split');
  entries.push({
    id: EDIT_SKETCH,
    shown: sketching,
    source: { id: EDIT_SKETCH, spec: { type: 'geojson', data: empty() } },
    specs: [
      {
        id: `${EDIT_SKETCH}::fill`,
        type: 'fill',
        source: EDIT_SKETCH,
        filter: kindIs('fill'),
        layout: { visibility: vis(sketching) },
        paint: { 'fill-color': COLORS.sketch, 'fill-opacity': 0.15 },
      },
      {
        id: `${EDIT_SKETCH}::casing`,
        type: 'line',
        source: EDIT_SKETCH,
        filter: ['any', kindIs('line'), kindIs('band')],
        layout: { visibility: vis(sketching), 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.8 },
      },
      {
        id: `${EDIT_SKETCH}::line`,
        type: 'line',
        source: EDIT_SKETCH,
        filter: kindIs('line'),
        layout: { visibility: vis(sketching), 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': COLORS.sketch, 'line-width': 2.5 },
      },
      {
        id: `${EDIT_SKETCH}::band`,
        type: 'line',
        source: EDIT_SKETCH,
        filter: kindIs('band'),
        layout: { visibility: vis(sketching), 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': COLORS.sketch, 'line-width': 2, 'line-dasharray': [2, 1.5] },
      },
      {
        id: `${EDIT_SKETCH}::points`,
        type: 'circle',
        source: EDIT_SKETCH,
        filter: ['any', kindIs('vertex'), kindIs('first')],
        layout: { visibility: vis(sketching) },
        paint: {
          'circle-radius': ['case', kindIs('first'), 7, 4.5],
          'circle-color': ['case', kindIs('first'), '#ffffff', COLORS.sketch],
          'circle-stroke-color': COLORS.sketch,
          'circle-stroke-width': 2,
        },
      },
    ],
  });

  const splitting = on && editor.tool === 'split';
  entries.push({
    id: EDIT_SPLIT,
    shown: splitting,
    source: { id: EDIT_SPLIT, spec: { type: 'geojson', data: empty() } },
    specs: [
      {
        id: EDIT_SPLIT_FILL,
        type: 'fill',
        source: EDIT_SPLIT,
        filter: kindIs('side'),
        layout: { visibility: vis(splitting) },
        paint: { 'fill-color': ['match', ['get', 'side'], 'left', COLORS.splitLeft, COLORS.splitRight], 'fill-opacity': 0.5 },
      },
      {
        id: `${EDIT_SPLIT}::side-line`,
        type: 'line',
        source: EDIT_SPLIT,
        filter: kindIs('side'),
        layout: { visibility: vis(splitting), 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'side'], 'left', COLORS.splitLeft, COLORS.splitRight], 'line-width': 2.5 },
      },
      {
        id: `${EDIT_SPLIT}::target`,
        type: 'line',
        source: EDIT_SPLIT,
        filter: kindIs('target'),
        layout: { visibility: vis(splitting), 'line-join': 'round' },
        paint: { 'line-color': COLORS.sketch, 'line-width': 3, 'line-dasharray': [2, 1] },
      },
      {
        id: `${EDIT_SPLIT}::cut`,
        type: 'line',
        source: EDIT_SPLIT,
        filter: kindIs('cut'),
        layout: { visibility: vis(splitting), 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-dasharray': [1, 1] },
      },
    ],
  });

  const dividing = on && editor.tool === 'parcels';
  entries.push({
    id: EDIT_PARCELS,
    shown: dividing,
    source: { id: EDIT_PARCELS, spec: { type: 'geojson', data: empty() } },
    specs: [
      {
        id: EDIT_PARCELS_FILL,
        type: 'fill',
        source: EDIT_PARCELS,
        layout: { visibility: vis(dividing) },
        paint: { 'fill-color': ['case', ['get', 'chosen'], COLORS.splitLeft, '#ffffff'], 'fill-opacity': ['case', ['get', 'chosen'], 0.5, 0.15] },
      },
      {
        id: `${EDIT_PARCELS}::line`,
        type: 'line',
        source: EDIT_PARCELS,
        layout: { visibility: vis(dividing), 'line-join': 'round' },
        paint: { 'line-color': ['case', ['get', 'chosen'], COLORS.splitLeft, '#ffffff'], 'line-width': 2 },
      },
    ],
  });

  const hovering = on && !!editor.hoverKey;
  entries.push({
    id: EDIT_HOVER,
    shown: hovering,
    source: { id: EDIT_HOVER, spec: { type: 'geojson', data: empty() } },
    specs: [
      {
        id: `${EDIT_HOVER}::fill`,
        type: 'fill',
        source: EDIT_HOVER,
        layout: { visibility: vis(hovering) },
        paint: { 'fill-color': COLORS.hover, 'fill-opacity': 0.35 },
      },
      {
        id: `${EDIT_HOVER}::line`,
        type: 'line',
        source: EDIT_HOVER,
        layout: { visibility: vis(hovering), 'line-join': 'round' },
        paint: { 'line-color': COLORS.hover, 'line-width': 3 },
      },
    ],
  });

  const selection: LayerSpecification[] = [
    {
      id: EDIT_SHAPES_FILL,
      type: 'fill',
      source: EDIT_SELECTION,
      filter: ['any', kindIs('legacy'), kindIs('other'), kindIs('split')],
      layout: { visibility: vis(on) },
      paint: {
        'fill-color': ['case', kindIs('other'), COLORS.otherLand, COLORS.selected],
        'fill-opacity': ['case', kindIs('legacy'), 0.35, kindIs('split'), 0.4, 0.3],
      },
    },
    {
      id: `${EDIT_SELECTION}::shapes-line`,
      type: 'line',
      source: EDIT_SELECTION,
      filter: ['any', kindIs('legacy'), kindIs('other')],
      layout: { visibility: vis(on), 'line-join': 'round' },
      paint: {
        'line-color': ['case', kindIs('legacy'), COLORS.selectedLine, COLORS.otherLand],
        'line-width': 1.5,
        'line-dasharray': [2, 1.5],
      },
    },
    {
      id: `${EDIT_SELECTION}::split-line`,
      type: 'line',
      source: EDIT_SELECTION,
      filter: kindIs('split'),
      layout: { visibility: vis(on), 'line-join': 'round' },
      paint: { 'line-color': COLORS.selectedLine, 'line-width': 2 },
    },
    {
      id: `${EDIT_SELECTION}::bridges`,
      type: 'fill',
      source: EDIT_SELECTION,
      filter: kindIs('bridge'),
      layout: { visibility: vis(on) },
      paint: { 'fill-color': COLORS.bridge, 'fill-opacity': 0.45 },
    },
    {
      id: `${EDIT_SELECTION}::boundary-casing`,
      type: 'line',
      source: EDIT_SELECTION,
      filter: kindIs('boundary'),
      layout: { visibility: vis(on), 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.8 },
    },
    {
      id: `${EDIT_SELECTION}::boundary`,
      type: 'line',
      source: EDIT_SELECTION,
      filter: kindIs('boundary'),
      layout: { visibility: vis(on), 'line-join': 'round' },
      paint: { 'line-color': aoiColor ?? COLORS.boundary, 'line-width': 3 },
    },
  ];
  // Specs are listed bottom to top within an entry.
  entries.push({ id: EDIT_SELECTION, shown: on, source: { id: EDIT_SELECTION, spec: { type: 'geojson', data: empty() } }, specs: selection });

  const savedShown = on && !!editor.base?.boundary;
  entries.push({
    id: EDIT_SAVED,
    shown: savedShown,
    source: { id: EDIT_SAVED, spec: { type: 'geojson', data: empty() } },
    specs: [
      {
        id: `${EDIT_SAVED}::line`,
        type: 'line',
        source: EDIT_SAVED,
        layout: { visibility: vis(savedShown), 'line-join': 'round' },
        paint: { 'line-color': COLORS.saved, 'line-width': 2, 'line-dasharray': [3, 2], 'line-opacity': 0.9 },
      },
    ],
  });

  if (properties?.built) {
    const src = sourceId(properties.id);
    const source = { id: src, spec: sourceSpec(properties, origin) };
    const tiles = { source: src, 'source-layer': properties.source.sourceLayer };
    const minzoom = properties.displayMinzoom ?? properties.minzoom;
    const zoom = minzoom != null ? { minzoom } : {};
    const showBorders = on && editor.showProperties;
    entries.push({
      id: 'edit:selected',
      shown: on,
      source,
      specs: [
        {
          id: 'edit:selected::fill',
          type: 'fill',
          ...tiles,
          ...zoom,
          filter: pfiFilter(selected),
          layout: { visibility: vis(on) },
          paint: { 'fill-color': aoiColor ?? COLORS.selected, 'fill-opacity': 0.45 },
        },
        {
          id: 'edit:selected::line',
          type: 'line',
          ...tiles,
          ...zoom,
          filter: pfiFilter(selected),
          layout: { visibility: vis(on), 'line-join': 'round' },
          paint: { 'line-color': aoiColor ?? COLORS.selectedLine, 'line-width': 2.5 },
        },
      ],
    });
    entries.push({
      id: 'edit:properties',
      shown: on,
      source,
      specs: [
        {
          // Stays on (invisible when the borders are unticked) so properties can still be clicked.
          id: EDIT_PROPERTIES_FILL,
          type: 'fill',
          ...tiles,
          ...zoom,
          layout: { visibility: vis(on) },
          // Clickable everywhere; by area band (about 35 %) when "Colour properties by size" is ticked.
          paint: { 'fill-color': editor?.colourBySize ? sizeFill(properties) : COLORS.propertyFill, 'fill-opacity': editor?.colourBySize ? 0.35 : showBorders ? 0.04 : 0 },
        },
        {
          // Queensland reserves (editor/reserves.ts): grey with a dashed grey edge, so they read as not selectable.
          // Shown whether or not the borders are ticked; Victorian tiles have no flag, so this draws nothing there.
          id: EDIT_RESERVES_FILL,
          type: 'fill',
          ...tiles,
          ...zoom,
          filter: RESERVE_FILTER,
          layout: { visibility: vis(on) },
          paint: { 'fill-color': COLORS.reserve, 'fill-opacity': 0.45 },
        },
        {
          id: `${EDIT_RESERVES_FILL}-line`,
          type: 'line',
          ...tiles,
          ...zoom,
          filter: RESERVE_FILTER,
          layout: { visibility: vis(on), 'line-join': 'round' },
          paint: { 'line-color': COLORS.reserveLine, 'line-width': 1.6, 'line-dasharray': [2, 2] },
        },
        {
          // A dark halo under the white border, so it reads over forest, satellite and pale ground alike.
          id: `${EDIT_PROPERTIES_LINE}-casing`,
          type: 'line',
          ...tiles,
          ...zoom,
          layout: { visibility: vis(showBorders), 'line-join': 'round' },
          paint: { 'line-color': '#1b1f24', 'line-width': 3.4, 'line-opacity': 0.55 },
        },
        {
          id: EDIT_PROPERTIES_LINE,
          type: 'line',
          ...tiles,
          ...zoom,
          layout: { visibility: vis(showBorders), 'line-join': 'round' },
          paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-opacity': 0.95 },
        },
        {
          // The property under the mouse (Property mode): its filter follows the hover.
          id: EDIT_PROPERTY_HOVER,
          type: 'line',
          ...tiles,
          ...zoom,
          filter: pfiFilter([]),
          layout: { visibility: vis(on && editor.selectBy !== 'parcel'), 'line-join': 'round' },
          paint: { 'line-color': COLORS.hover, 'line-width': 3 },
        },
      ],
    });
  }
  // Parcels (Parcel mode, or "Parcel boundaries" ticked): the same outline style, a click adds or removes one parcel.
  const parcels = more.parcels;
  if (parcels?.built) {
    const src = sourceId(parcels.id);
    const tiles = { source: src, 'source-layer': parcels.source.sourceLayer };
    const shownP = on && (editor.selectBy === 'parcel' || editor.showParcels);
    const chosen = on ? selectedParcelIds(editor.draft.pieces) : [];
    entries.push({
      id: 'edit:parcel-tiles',
      shown: shownP,
      source: { id: src, spec: sourceSpec(parcels, origin) },
      specs: [
        { id: EDIT_PARCEL_TILES_FILL, type: 'fill', ...tiles, minzoom: parcels.minzoom ?? 11, layout: { visibility: vis(shownP) }, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.01 } },
        { id: 'edit:parcel-tiles::chosen', type: 'fill', ...tiles, minzoom: parcels.minzoom ?? 11, filter: parcelFilter(chosen), layout: { visibility: vis(shownP) }, paint: { 'fill-color': aoiColor ?? COLORS.selected, 'fill-opacity': 0.45 } },
        { id: 'edit:parcel-tiles::casing', type: 'line', ...tiles, minzoom: parcels.minzoom ?? 11, layout: { visibility: vis(shownP), 'line-join': 'round' }, paint: { 'line-color': '#1b1f24', 'line-width': 2.6, 'line-opacity': 0.45 } },
        { id: 'edit:parcel-tiles::line', type: 'line', ...tiles, minzoom: parcels.minzoom ?? 11, layout: { visibility: vis(shownP), 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 0.9, 'line-dasharray': [3, 1.5], 'line-opacity': 0.9 } },
        { id: EDIT_PARCEL_HOVER, type: 'line', ...tiles, minzoom: parcels.minzoom ?? 11, filter: parcelFilter([]), layout: { visibility: vis(on && editor.selectBy === 'parcel'), 'line-join': 'round' }, paint: { 'line-color': COLORS.hover, 'line-width': 3 } },
      ],
    });
  }
  return stackEditor(entries, more.added);
}

/**
 * The editor's drawing order, top first (owner, 24 Nov 2026: "HVP above the property colours, and the parcel lines above
 * the property colours and the HVP layer"): drawing tools and highlights, then every line (the AOI outline and shapes,
 * the parcel under the mouse, property lines, parcel lines), then the layers added to the editor (HVP and any other),
 * then every colour (layout, parcels, property
 * sizes). Where a parcel edge is also a property edge the property line shows, so the parcel lines inside stand out.
 */
export function stackEditor(entries: SyncEntry[], added: SyncEntry[] = []): SyncEntry[] {
  const get = (id: string): SyncEntry | undefined => entries.find((e) => e.id === id);
  const part = (id: string, suffix: string, keep: (spec: LayerSpecification) => boolean): SyncEntry[] => {
    const e = get(id);
    return e ? [{ ...e, id: `${id}${suffix}`, specs: e.specs.filter(keep) }] : [];
  };
  const lines = (id: string): SyncEntry[] => part(id, '', (x) => x.type !== 'fill' && x.id !== EDIT_PARCEL_HOVER);
  const fills = (id: string): SyncEntry[] => part(id, '::fills', (x) => x.type === 'fill');
  const whole = (id: string): SyncEntry[] => [get(id)].filter((e): e is SyncEntry => !!e);
  return [
    ...[EDIT_SKETCH, EDIT_SPLIT, EDIT_PARCELS, EDIT_HOVER].flatMap(whole),
    ...lines(EDIT_SELECTION),
    ...whole(EDIT_SAVED),
    ...part('edit:parcel-tiles', '::under-mouse', (x) => x.id === EDIT_PARCEL_HOVER),
    ...lines('edit:selected'),
    ...lines('edit:properties'),
    ...lines('edit:parcel-tiles'),
    ...added,
    ...fills(EDIT_SELECTION),
    ...fills('edit:selected'),
    ...fills('edit:parcel-tiles'),
    ...fills('edit:properties'),
  ];
}
