// Pure map styling for the Brolga & wetlands section (docs/spec/03 "Brolga & wetlands", owner's order, top to
// bottom): Brolga breeding records (hot pink), Brolga sightings (yellow), modelled Brolga breeding wetlands,
// wetlands by significance, wetland setbacks (dashed orange line, light fill), published Brolga areas (~14 % fill),
// Brolga flocking areas (magenta, when present). Checked wetlands show their answer calmly by their outline.
// Plus the legend rows, each with a show/hide switch. Preliminary prospecting information only.
import type { Feature, FeatureCollection, MultiPolygon } from 'geojson';
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import { joinPieces, type Polygon, type RuleSourceFeature } from '@webgis/geometry/land';
import { FAMILY_WORDS, wetlandKey, type EffectiveWetland, type WetlandFamily } from '@webgis/geometry/wetlands';
import type { SyncEntry } from '../map/layerSync';
import type { WetlandReference, WetlandRow } from './wetlandState';

export const WL_RECORDS = 'aoi-brolga-records';
export const WL_WETLANDS = 'aoi-wetlands';
export const WL_WETLANDS_FILL = `${WL_WETLANDS}::fill`;
export const WL_SETBACKS = 'aoi-wetland-setbacks';
export const WL_PUBLISHED = 'aoi-brolga-published';
export const WL_SKETCH = 'aoi-wetland-sketch';

/** Colours from the catalogue's own styles of these layers (403, 405, 408-411, 420), kept as the owner chose. */
export const WETLAND_COLORS = {
  breeding: '#ff1493',
  sighting: '#ffdf00',
  rim: '#172c25',
  halo: '#ffffff',
  modelled: '#ff00e6',
  modelledLine: '#8c007f',
  international: '#ff9e17',
  internationalLine: '#8c570d',
  national: '#7d8b8f',
  nationalLine: '#454c4f',
  state: '#ff0000',
  stateLine: '#8c0000',
  drawn: '#1c7ed6',
  drawnLine: '#1864ab',
  setback: '#f76707',
  corridor: '#b35c00',
  published: '#7048e8',
  flocking: '#e600a8',
  // Checked wetlands: a calm outline per answer.
  answerWetland: '#1c7ed6',
  answerPossible: '#ae3ec9',
  answerBreeding: '#a61e4d',
  answerNot: '#868e96',
  current: '#00b3ff',
  selected: '#ffd400',
} as const;

const FAMILY_FILL: Record<WetlandFamily, [string, string]> = {
  modelled: [WETLAND_COLORS.modelled, WETLAND_COLORS.modelledLine],
  international: [WETLAND_COLORS.international, WETLAND_COLORS.internationalLine],
  national: [WETLAND_COLORS.national, WETLAND_COLORS.nationalLine],
  state: [WETLAND_COLORS.state, WETLAND_COLORS.stateLine],
  drawn: [WETLAND_COLORS.drawn, WETLAND_COLORS.drawnLine],
};

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');
const is = (field: string, v: string | boolean): ExpressionSpecification => ['==', ['get', field], v];

/** Brolga records: breeding (403/404) and sightings (405/406), one point per place. */
export function recordCollection(reference: WetlandReference): FeatureCollection {
  const features: Feature[] = [];
  const seen = new Set<string>();
  const add = (list: readonly RuleSourceFeature[], kind: 'breeding' | 'sighting'): void => {
    for (const f of list) {
      const c = f.g?.coordinates as number[] | undefined;
      if (!Array.isArray(c) || f.g.type !== 'Point') continue;
      const k = `${kind}:${c[0]},${c[1]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      features.push({ type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates: [c[0]!, c[1]!] } });
    }
  };
  // Sightings first so breeding records draw above them.
  add(reference.sightings, 'sighting');
  add(reference.breeding, 'breeding');
  return { type: 'FeatureCollection', features };
}

/** Joined shapes by their list of pieces (the lists are kept while their data is). */
const joined = new WeakMap<object, Feature['geometry'] | null>();
function whole(pieces: readonly Polygon[]): Feature['geometry'] {
  if (pieces.length === 1) return pieces[0]!;
  let g = joined.get(pieces);
  if (g === undefined) joined.set(pieces, (g = joinPieces(pieces)));
  return g ?? { type: 'MultiPolygon', coordinates: pieces.map((p) => p.coordinates) };
}

/** An area's pieces ("420:0:180", "420:0:181") joined into one shape per area; cached by the loaded list. */
const areas = new WeakMap<object, { id: string; g: Feature['geometry'] }[]>();
function areasOf(list: readonly RuleSourceFeature[]): { id: string; g: Feature['geometry'] }[] {
  let out = areas.get(list);
  if (!out) {
    const byArea = new Map<string, Polygon[]>();
    for (const f of list) {
      const g = f.g as Feature['geometry'] | null;
      const polys: Polygon[] = g?.type === 'Polygon' ? [g as Polygon] : g?.type === 'MultiPolygon' ? g.coordinates.map((coordinates) => ({ type: 'Polygon' as const, coordinates })) : [];
      const id = wetlandKey(f.id);
      if (polys.length) byArea.set(id, [...(byArea.get(id) ?? []), ...polys]);
    }
    out = [...byArea].map(([id, polys]) => ({ id, g: whole(polys) }));
    areas.set(list, out);
  }
  return out;
}

/** Wetlands with their family, answer, and whether they are selected or the current one. */
export function wetlandCollection(effective: readonly EffectiveWetland[], selection: readonly string[] = [], current: string | null = null): FeatureCollection {
  const sel = new Set(selection);
  const features: Feature[] = [];
  for (const w of effective) {
    const props = { key: w.key, family: w.family, row: w.family === 'modelled' ? 'modelled' : 'significance', answer: w.checked ? w.answer : 'unchecked', sel: sel.has(w.key), cur: w.key === current };
    features.push({ type: 'Feature', properties: props, geometry: whole(w.parts as Polygon[]) });
  }
  return { type: 'FeatureCollection', features };
}

/** The wetland setbacks in force on the land (the Turbines land's wetland exclusion, inside the AOI). */
export function setbackCollection(shape: MultiPolygon | null | undefined, corridors: MultiPolygon | null | undefined = null): FeatureCollection {
  const features: Feature[] = [];
  if (shape?.coordinates.length) features.push({ type: 'Feature', properties: { kind: 'buffer' }, geometry: shape });
  if (corridors?.coordinates.length) features.push({ type: 'Feature', properties: { kind: 'corridor' }, geometry: corridors });
  return { type: 'FeatureCollection', features };
}

/** Published Brolga areas (Golden Plains 2023, Willatook 2026) and Brolga flocking areas. */
export function publishedCollection(reference: WetlandReference): FeatureCollection {
  const features: Feature[] = [];
  const add = (list: readonly RuleSourceFeature[], kind: string): void => {
    for (const a of areasOf(list)) features.push({ type: 'Feature', properties: { kind, id: a.id }, geometry: a.g });
  };
  const study = (list: readonly RuleSourceFeature[], name: string): void => {
    for (const a of areasOf(list)) features.push({ type: 'Feature', properties: { kind: 'published', study: name, id: a.id }, geometry: a.g });
  };
  const shown = reference.shown ?? reference;
  study(shown.goldenPlains, 'golden-plains');
  study(shown.willatook, 'willatook');
  add(shown.flocking, 'flocking');
  return { type: 'FeatureCollection', features };
}

export interface WetlandDisplay {
  /** The section is on (and no layout edit). */
  on: boolean;
  hidden: readonly WetlandRow[];
  drawing: boolean;
}

const fillByFamily: ExpressionSpecification = [
  'match',
  ['get', 'family'],
  'modelled',
  FAMILY_FILL.modelled[0],
  'international',
  FAMILY_FILL.international[0],
  'national',
  FAMILY_FILL.national[0],
  'state',
  FAMILY_FILL.state[0],
  FAMILY_FILL.drawn[0],
];
const lineByAnswer: ExpressionSpecification = [
  'match',
  ['get', 'answer'],
  'wetland',
  WETLAND_COLORS.answerWetland,
  'possible-breeding',
  WETLAND_COLORS.answerPossible,
  'breeding',
  WETLAND_COLORS.answerBreeding,
  'not-wetland',
  WETLAND_COLORS.answerNot,
  [
    'match',
    ['get', 'family'],
    'modelled',
    FAMILY_FILL.modelled[1],
    'international',
    FAMILY_FILL.international[1],
    'national',
    FAMILY_FILL.national[1],
    'state',
    FAMILY_FILL.state[1],
    FAMILY_FILL.drawn[1],
  ],
];

/** Records and the sketch on top of everything the section draws. */
export function wetlandTopEntries(d: WetlandDisplay): SyncEntry[] {
  const show = (row: WetlandRow): boolean => d.on && !d.hidden.includes(row);
  const recordSpecs = (kind: 'breeding' | 'sighting', row: WetlandRow, color: string): LayerSpecification[] => [
    {
      id: `${WL_RECORDS}::${kind}-halo`,
      type: 'circle',
      source: WL_RECORDS,
      filter: is('kind', kind),
      layout: { visibility: vis(show(row)) },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 6.6, 14, 10.3], 'circle-color': WETLAND_COLORS.halo, 'circle-opacity': 0.9 },
    },
    {
      id: `${WL_RECORDS}::${kind}`,
      type: 'circle',
      source: WL_RECORDS,
      filter: is('kind', kind),
      layout: { visibility: vis(show(row)) },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4.4, 14, 6.5], 'circle-color': color, 'circle-stroke-color': WETLAND_COLORS.rim, 'circle-stroke-width': 1.6 },
    },
  ];
  return [
    {
      id: WL_SKETCH,
      shown: d.drawing,
      source: { id: WL_SKETCH, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${WL_SKETCH}::fill`, type: 'fill', source: WL_SKETCH, filter: is('kind', 'fill'), layout: { visibility: vis(d.drawing) }, paint: { 'fill-color': WETLAND_COLORS.drawn, 'fill-opacity': 0.15 } },
        { id: `${WL_SKETCH}::line`, type: 'line', source: WL_SKETCH, filter: is('kind', 'line'), layout: { visibility: vis(d.drawing) }, paint: { 'line-color': WETLAND_COLORS.drawn, 'line-width': 2, 'line-dasharray': [2, 1] } },
        { id: `${WL_SKETCH}::vertex`, type: 'circle', source: WL_SKETCH, filter: is('kind', 'vertex'), layout: { visibility: vis(d.drawing) }, paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': WETLAND_COLORS.drawn, 'circle-stroke-width': 2 } },
      ],
    },
    {
      id: WL_RECORDS,
      shown: show('breeding') || show('sightings'),
      source: { id: WL_RECORDS, spec: { type: 'geojson', data: empty() } },
      // Breeding above sightings (owner's order): specs are bottom to top.
      specs: [...recordSpecs('sighting', 'sightings', WETLAND_COLORS.sighting), ...recordSpecs('breeding', 'breeding', WETLAND_COLORS.breeding)],
    },
  ];
}

/** Wetlands, setbacks, published and flocking areas: above the AOI's land, below turbines and houses. */
export function wetlandLowerEntries(d: WetlandDisplay): SyncEntry[] {
  const show = (row: WetlandRow): boolean => d.on && !d.hidden.includes(row);
  const rowShown: ExpressionSpecification = ['any', ...(['modelled', 'significance'] as const).filter((r) => show(r)).map((r) => is('row', r))] as ExpressionSpecification;
  const anyWetlands = show('modelled') || show('significance');
  // Modelled Brolga wetlands draw above the others (owner's order): sort them last.
  const sortKey: ExpressionSpecification = ['case', is('family', 'modelled'), 2, 1];
  return [
    {
      id: WL_WETLANDS,
      // The fill stays (invisible) while a row is off, so a wetland can still be clicked when the section is on.
      shown: d.on,
      source: { id: WL_WETLANDS, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: WL_WETLANDS_FILL,
          type: 'fill',
          source: WL_WETLANDS,
          layout: { visibility: vis(d.on), 'fill-sort-key': sortKey },
          paint: {
            'fill-color': fillByFamily,
            // A wetland answered "not a wetland" fades; rows switched off stay clickable but unseen.
            'fill-opacity': anyWetlands
              ? (['case', rowShown, ['case', is('answer', 'not-wetland'), 0.06, 0.35], 0] as ExpressionSpecification)
              : 0,
          },
        },
        {
          id: `${WL_WETLANDS}::line`,
          type: 'line',
          source: WL_WETLANDS,
          filter: anyWetlands ? ['all', rowShown, ['!=', ['get', 'answer'], 'not-wetland']] : is('row', 'none'),
          layout: { visibility: vis(anyWetlands), 'line-sort-key': sortKey },
          paint: { 'line-color': lineByAnswer, 'line-width': ['case', is('answer', 'unchecked'), 1.2, 2.2] },
        },
        {
          // "Not a wetland": a thin grey dashed outline.
          id: `${WL_WETLANDS}::not`,
          type: 'line',
          source: WL_WETLANDS,
          filter: anyWetlands ? ['all', rowShown, is('answer', 'not-wetland')] : is('row', 'none'),
          layout: { visibility: vis(anyWetlands) },
          paint: { 'line-color': WETLAND_COLORS.answerNot, 'line-width': 1.6, 'line-dasharray': [2, 2] },
        },
        { id: `${WL_WETLANDS}::selected`, type: 'line', source: WL_WETLANDS, filter: is('sel', true), layout: { visibility: vis(d.on) }, paint: { 'line-color': WETLAND_COLORS.selected, 'line-width': 4 } },
        { id: `${WL_WETLANDS}::current`, type: 'line', source: WL_WETLANDS, filter: is('cur', true), layout: { visibility: vis(d.on) }, paint: { 'line-color': WETLAND_COLORS.current, 'line-width': 5 } },
      ],
    },
    {
      id: WL_SETBACKS,
      shown: show('setbacks'),
      source: { id: WL_SETBACKS, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${WL_SETBACKS}::fill`, type: 'fill', source: WL_SETBACKS, filter: is('kind', 'buffer'), layout: { visibility: vis(show('setbacks')) }, paint: { 'fill-color': WETLAND_COLORS.setback, 'fill-opacity': 0.12 } },
        { id: `${WL_SETBACKS}::line`, type: 'line', source: WL_SETBACKS, filter: is('kind', 'buffer'), layout: { visibility: vis(show('setbacks')) }, paint: { 'line-color': WETLAND_COLORS.setback, 'line-width': 1.8, 'line-dasharray': [3, 2] } },
        // Movement corridors: a deeper shade and a dotted edge, so buffer and corridor read apart.
        { id: `${WL_SETBACKS}::corridor`, type: 'fill', source: WL_SETBACKS, filter: is('kind', 'corridor'), layout: { visibility: vis(show('setbacks')) }, paint: { 'fill-color': WETLAND_COLORS.corridor, 'fill-opacity': 0.22 } },
        { id: `${WL_SETBACKS}::corridor-line`, type: 'line', source: WL_SETBACKS, filter: is('kind', 'corridor'), layout: { visibility: vis(show('setbacks')) }, paint: { 'line-color': WETLAND_COLORS.corridor, 'line-width': 1.4, 'line-dasharray': [0.5, 2] } },
      ],
    },
    {
      id: WL_PUBLISHED,
      shown: show('published') || show('flocking'),
      source: { id: WL_PUBLISHED, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${WL_PUBLISHED}::published`, type: 'fill', source: WL_PUBLISHED, filter: is('kind', 'published'), layout: { visibility: vis(show('published')) }, paint: { 'fill-color': WETLAND_COLORS.published, 'fill-opacity': 0.14 } },
        { id: `${WL_PUBLISHED}::published-line`, type: 'line', source: WL_PUBLISHED, filter: is('kind', 'published'), layout: { visibility: vis(show('published')) }, paint: { 'line-color': WETLAND_COLORS.published, 'line-width': 1.4 } },
        { id: `${WL_PUBLISHED}::flocking`, type: 'fill', source: WL_PUBLISHED, filter: is('kind', 'flocking'), layout: { visibility: vis(show('flocking')) }, paint: { 'fill-color': WETLAND_COLORS.flocking, 'fill-opacity': 0.14 } },
        { id: `${WL_PUBLISHED}::flocking-line`, type: 'line', source: WL_PUBLISHED, filter: is('kind', 'flocking'), layout: { visibility: vis(show('flocking')) }, paint: { 'line-color': WETLAND_COLORS.flocking, 'line-width': 1.4 } },
      ],
    },
  ];
}

export interface WetlandLegendRow {
  key: WetlandRow;
  label: string;
  swatch: 'circle' | 'area' | 'line';
  color: string;
  /** More than one colour (a swatch per wetland type present). */
  swatches?: { label: string; color: string; family?: string }[];
  hidden: boolean;
}

/** Legend rows, owner's order; only rows with something to show near the AOI. */
export function wetlandLegend(
  on: boolean,
  hidden: readonly WetlandRow[],
  present: { breeding: number; sightings: number; families: readonly WetlandFamily[]; setbacksM: readonly number[]; published: boolean; flocking: boolean; corridors?: boolean },
): WetlandLegendRow[] {
  if (!on) return [];
  const rows: WetlandLegendRow[] = [];
  const row = (key: WetlandRow, label: string, swatch: WetlandLegendRow['swatch'], color: string, swatches?: WetlandLegendRow['swatches']): void => {
    rows.push({ key, label, swatch, color, hidden: hidden.includes(key), ...(swatches ? { swatches } : {}) });
  };
  if (present.breeding) row('breeding', 'Brolga breeding records', 'circle', WETLAND_COLORS.breeding);
  if (present.sightings) row('sightings', 'Brolga sightings', 'circle', WETLAND_COLORS.sighting);
  if (present.families.includes('modelled')) row('modelled', 'Modelled Brolga breeding wetlands', 'area', WETLAND_COLORS.modelled);
  const others = (['international', 'national', 'state', 'drawn'] as const).filter((f) => present.families.includes(f));
  if (others.length) {
    const words: Record<string, string> = { international: 'International significance', national: 'National significance', state: 'State significance', drawn: FAMILY_WORDS.drawn };
    row('significance', 'Wetlands by significance', 'area', FAMILY_FILL[others[0]!][0], others.map((f) => ({ label: words[f]!, color: FAMILY_FILL[f][0], family: f })));
  }
  if (present.setbacksM.length) row('setbacks', `Wetland setbacks (${present.setbacksM.map((m) => `${m} m`).join(', ')})${present.corridors ? ' and Brolga movement corridors (darker)' : ''}`, 'line', WETLAND_COLORS.setback);
  if (present.published) row('published', 'Published Brolga areas', 'area', WETLAND_COLORS.published);
  if (present.flocking) row('flocking', 'Brolga flocking areas (no turbines)', 'area', WETLAND_COLORS.flocking);
  return rows;
}

/** What a Brolga record's card says (the index keeps only the point and its source layer for now). */
export function recordCardLines(r: { kind: string; lon: number; lat: number; date?: string | null; accuracyM?: number | null }): { title: string; rows: string[] } {
  const rows = [
    r.kind === 'breeding' ? 'A recorded Brolga breeding observation (Victorian Biodiversity Atlas, Breeding 25 / 100).' : 'A recorded Brolga sighting (Victorian Biodiversity Atlas, Sighting 25 / 100).',
    `At ${Math.abs(r.lat).toFixed(5)}° S, ${r.lon.toFixed(5)}° E`,
    r.date ? `Recorded ${r.date}` : 'Date: not in the data on this computer',
  ];
  if (r.accuracyM) rows.push(`Location accuracy: about ${Math.round(r.accuracyM).toLocaleString('en-AU')} m`);
  rows.push('Evidence only: records never cut land by themselves.');
  return { title: r.kind === 'breeding' ? 'Brolga breeding record' : 'Brolga sighting', rows };
}
