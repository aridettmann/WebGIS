// "How the buffers were worked out" (Brolga & wetlands section; panel in HowItWorks.tsx): the words of the decision diagram, the steps of
// "Show on the map", and what the map draws for each (one overlay source). Every number and shape comes from the
// section's own wetlands (`effective`, worked out by wetlands.ts) and the Turbines land; nothing here decides a
// setback. No store, no map. Preliminary prospecting information only.
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { LayerSpecification } from 'maplibre-gl';
import type { MultiPolygon, Polygon, RuleSourceFeature } from '@webgis/geometry/land';
import { endingOf, wetlandBuffer, type Ending, type Why } from '@webgis/geometry/wetlandSteps';
import { BREEDING_NEAR_M, type EffectiveWetland } from '@webgis/geometry/wetlands';
import { BROLGA_REACH_M, withinWords } from '@webgis/geometry/rules';

/** Brolga & wetlands' reach in words: "within 10 km". */
const WITHIN = withinWords(BROLGA_REACH_M);
import type { SyncEntry } from '../map/layerSync';
import { WETLAND_COLORS, publishedCollection } from './wetlandMap';

export const WL_EXPLAIN = 'aoi-wetland-explain';

/** What the explainer shows: a lit ending (hover or click), a step of "Show on the map", or one wetland's reasons. */
export interface WetlandExplain {
  step: number | null;
  lit: Ending | null;
  hover: Ending | null;
  pick: string | null;
}
export const NO_EXPLAIN: WetlandExplain = { step: null, lit: null, hover: null, pick: null };

/** The map's own colours for each ending (checked-answer outlines; the home range in the corridor brown). */
export const ENDING_COLORS: Record<Ending, string> = {
  none: WETLAND_COLORS.answerNot,
  breeding: WETLAND_COLORS.answerBreeding,
  near: WETLAND_COLORS.corridor,
  potential: WETLAND_COLORS.answerPossible,
  plain: WETLAND_COLORS.answerWetland,
};

/** The questions top to bottom; a "yes" ends at the ending beside it, the last "no" at the plain setback. */
export const QUESTIONS: { ending: Exclude<Ending, 'plain'>; text: string }[] = [
  { ending: 'none', text: 'Answered "not a wetland"?' },
  { ending: 'breeding', text: 'Brolga breeding wetland? Answered so, or a breeding record from the last 20 years points to it.' },
  { ending: 'near', text: 'Within 2 km of a breeding wetland (edge to edge), and 0.10 ha or more?' },
  { ending: 'potential', text: 'In the State\'s Brolga breeding model and 0.10 ha or more? (Or answered "potential breeding".)' },
];

export function endingWords(e: Ending, plainM: number): string {
  switch (e) {
    case 'none':
      return 'No setback';
    case 'breeding':
      return '900 m, breeding wetland';
    case 'near':
      return '900 m, near breeding';
    case 'potential':
      return '300 m, potential breeding';
    case 'plain':
      return `${plainM.toLocaleString('en-AU')} m, plain wetland setback`;
  }
}

// ---------------------------------------------------------------------------------------------
// Show on the map, step by step.
// ---------------------------------------------------------------------------------------------
export const STEPS = ['records', 'breeding', 'ring', 'b900', 'b300', 'corridors', 'flocking', 'final'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_TITLES: Record<Step, string> = {
  records: 'Breeding records',
  breeding: 'Breeding wetlands',
  ring: 'The 2 km ring',
  b900: '900 m buffers',
  b300: '300 m buffers',
  corridors: 'Movement corridors',
  flocking: 'Flocking areas',
  final: 'Land taken from the AOI',
};

/** What the steps need from the store. */
export interface ExplainInput {
  effective: readonly EffectiveWetland[];
  breedingRecords: readonly RuleSourceFeature[];
  flocking: readonly RuleSourceFeature[];
  corridors: MultiPolygon | null;
  wetlandLand: MultiPolygon | null;
  flockingLand: MultiPolygon | null;
  wetlandHa: number | null;
  flockingHa: number | null;
  wetlandsOn: boolean;
}

const n = (v: number): string => v.toLocaleString('en-AU');
const plural = (v: number, one: string, many = `${one}s`): string => `${n(v)} ${v === 1 ? one : many}`;
const ha = (v: number | null): string => `${n(Math.round(v ?? 0))} ha`;
const of = (x: ExplainInput, e: Ending): EffectiveWetland[] => x.effective.filter((w) => endingOf(w) === e);

function distinctPoints(list: readonly RuleSourceFeature[]): { lon: number; lat: number; ids: string[] }[] {
  const by = new Map<string, { lon: number; lat: number; ids: string[] }>();
  for (const f of list) {
    const c = f.g?.coordinates as number[] | undefined;
    if (f.g?.type !== 'Point' || !Array.isArray(c)) continue;
    const k = `${c[0]},${c[1]}`;
    const had = by.get(k) ?? { lon: c[0]!, lat: c[1]!, ids: [] };
    had.ids.push(f.id);
    by.set(k, had);
  }
  return [...by.values()];
}

/** One plain sentence per step, with this AOI's numbers. */
export function stepSentence(step: Step, x: ExplainInput): string {
  const used = new Set(x.effective.flatMap((w) => (w.suggested ? [w.suggested.recordId] : [])));
  switch (step) {
    case 'records': {
      const pts = distinctPoints(x.breedingRecords);
      const pointing = pts.filter((p) => p.ids.some((id) => used.has(id))).length;
      return pts.length
        ? `${plural(pts.length, 'Brolga breeding record')} ${WITHIN}; ${n(pointing)} point${pointing === 1 ? 's' : ''} to a wetland (larger dots). Sightings change no buffer.`
        : `No Brolga breeding records ${WITHIN}. Sightings change no buffer.`;
    }
    case 'breeding': {
      const b = of(x, 'breeding');
      const byRecord = b.filter((w) => !w.checked).length;
      return b.length ? `${plural(b.length, 'breeding wetland')}: ${n(b.length - byRecord)} answered so, ${n(byRecord)} from a record (not confirmed).` : 'No breeding wetlands: nobody answered one and no recent record points to one.';
    }
    case 'ring': {
      const near = of(x, 'near').length;
      return of(x, 'breeding').length ? `Every wetland of 0.10 ha or more inside this 2 km line gets 900 m too: ${plural(near, 'wetland')}. It does not chain on.` : 'No breeding wetland, so no 2 km ring.';
    }
    case 'b900': {
      const k = of(x, 'breeding').length + of(x, 'near').length;
      return k ? `900 m round ${plural(k, 'wetland')} (breeding and near breeding), drawn whole.` : 'No 900 m buffers.';
    }
    case 'b300': {
      const k = of(x, 'potential').length;
      return k ? `300 m round ${plural(k, 'potential breeding wetland')}, drawn whole.` : 'No 300 m buffers.';
    }
    case 'corridors':
      return x.corridors?.coordinates.length ? 'Corridors join each breeding wetland to the wetlands in its 2 km ring (inside the AOI, outside the buffers).' : 'No movement corridors reach the AOI.';
    case 'flocking':
      return x.flocking.length ? `Flocking areas always exclude turbines: ${ha(x.flockingHa)} of this AOI.` : `No Brolga flocking area ${WITHIN}.`;
    case 'final':
      return x.wetlandsOn
        ? `Wetland buffers and corridors take ${ha(x.wetlandHa)} of the AOI${x.flockingHa ? `; flocking areas ${ha(x.flockingHa)}` : ''}.`
        : `The wetland rule is off, so wetlands take no land${x.flockingHa ? `; flocking areas take ${ha(x.flockingHa)}` : ''}.`;
  }
}

// ---------------------------------------------------------------------------------------------
// The overlay: areas, lines and points, styled by their own properties.
// ---------------------------------------------------------------------------------------------
interface Look {
  color: string;
  /** Fill opacity (0: outline only). */
  op?: number;
  w?: number;
  dash?: boolean;
  /** Halo under the line or dot (white; dark under the hover yellow). */
  halo?: string;
  r?: number;
}
const feature = (geometry: Geometry, look: Look): Feature => ({
  type: 'Feature',
  properties: { kind: geometry.type.endsWith('Point') ? 'point' : geometry.type.endsWith('LineString') ? 'line' : 'area', color: look.color, op: look.op ?? 0, w: look.w ?? 2, dash: !!look.dash, halo: look.halo ?? '#ffffff', r: look.r ?? 5 },
  geometry,
});
const whole = (w: EffectiveWetland): Geometry => (w.parts.length === 1 ? w.parts[0]! : { type: 'MultiPolygon', coordinates: w.parts.map((p) => p.coordinates) });
const outlines = (list: readonly EffectiveWetland[], look: Look): Feature[] => list.map((w) => feature(whole(w), look));

/** Shapes kept per wetland list and distance: buffering is the slow part. */
const buffers = new WeakMap<object, Map<string, MultiPolygon | null>>();
function bufferOf(effective: readonly EffectiveWetland[], tag: string, list: readonly EffectiveWetland[], m: number): MultiPolygon | null {
  let byTag = buffers.get(effective);
  if (!byTag) buffers.set(effective, (byTag = new Map()));
  const k = `${tag}|${m}`;
  if (!byTag.has(k)) byTag.set(k, wetlandBuffer(list, m));
  return byTag.get(k)!;
}

export const HOVER_YELLOW = '#ffd400';
const DARK = '#172c25';

/** The wetlands of one ending, lit in the map-hover yellow. */
export function litFeatures(x: ExplainInput, e: Ending): Feature[] {
  return outlines(of(x, e), { color: HOVER_YELLOW, op: 0.25, w: 3.5, halo: DARK });
}

/** What one step draws (and only that). */
export function stepFeatures(step: Step, x: ExplainInput): Feature[] {
  const breeding = of(x, 'breeding');
  const near = of(x, 'near');
  switch (step) {
    case 'records': {
      const used = new Set(x.effective.flatMap((w) => (w.suggested ? [w.suggested.recordId] : [])));
      return distinctPoints(x.breedingRecords).map((p) => feature({ type: 'Point', coordinates: [p.lon, p.lat] }, { color: WETLAND_COLORS.breeding, r: p.ids.some((id) => used.has(id)) ? 8 : 4.5, halo: DARK }));
    }
    case 'breeding':
      return outlines(breeding, { color: ENDING_COLORS.breeding, op: 0.35, w: 3 });
    case 'ring': {
      const ring = bufferOf(x.effective, 'ring', breeding, BREEDING_NEAR_M);
      return [
        ...(ring ? [feature(ring, { color: ENDING_COLORS.near, w: 2.5, dash: true })] : []),
        ...outlines(breeding, { color: ENDING_COLORS.breeding, op: 0.35, w: 3 }),
        ...outlines(near, { color: ENDING_COLORS.near, op: 0.35, w: 3 }),
      ];
    }
    case 'b900': {
      const list = [...breeding, ...near];
      const shape = bufferOf(x.effective, '900', list, 900);
      return [...(shape ? [feature(shape, { color: WETLAND_COLORS.setback, op: 0.22, w: 2 })] : []), ...outlines(list, { color: ENDING_COLORS.breeding, w: 2 })];
    }
    case 'b300': {
      const list = of(x, 'potential');
      const shape = bufferOf(x.effective, '300', list, 300);
      return [...(shape ? [feature(shape, { color: WETLAND_COLORS.setback, op: 0.22, w: 2 })] : []), ...outlines(list, { color: ENDING_COLORS.potential, w: 2 })];
    }
    case 'corridors':
      return [...(x.corridors?.coordinates.length ? [feature(x.corridors, { color: WETLAND_COLORS.corridor, op: 0.35, w: 2 })] : []), ...outlines([...breeding, ...near], { color: ENDING_COLORS.near, w: 1.5 })];
    case 'flocking':
      // Joined whole (the index keeps them cut at 0.05 degree lines), as the section draws them.
      return publishedCollection({ breeding: [], sightings: [], flocking: [...x.flocking], goldenPlains: [], willatook: [] }).features.map((f) =>
        feature(f.geometry, { color: WETLAND_COLORS.flocking, op: 0.25, w: 2 }),
      );
    case 'final':
      return [
        ...(x.wetlandLand?.coordinates.length ? [feature(x.wetlandLand, { color: WETLAND_COLORS.setback, op: 0.45, w: 1.5 })] : []),
        ...(x.flockingLand?.coordinates.length ? [feature(x.flockingLand, { color: WETLAND_COLORS.flocking, op: 0.45, w: 1.5 })] : []),
      ];
  }
}

/** A circle of `m` metres round a point, as a polygon (for a record's accuracy circle). */
function circle(lon: number, lat: number, m: number): Polygon {
  const ring: number[][] = [];
  const ky = 110_574;
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI;
    ring.push([lon + (m * Math.cos(a)) / kx, lat + (m * Math.sin(a)) / ky]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

/** One wetland's reasons on the map: it, the breeding wetland, its 2 km ring, the record and the measuring line. */
export function whyFeatures(x: ExplainInput, key: string, why: Why | null): Feature[] {
  const w = x.effective.find((v) => v.key === key);
  if (!w) return [];
  const out: Feature[] = [];
  const b = why?.breeding ? x.effective.find((v) => v.key === why.breeding!.key) : undefined;
  if (b && b !== w) {
    const ring = bufferOf(x.effective, `ring:${b.key}`, [b], BREEDING_NEAR_M);
    if (ring) out.push(feature(ring, { color: ENDING_COLORS.near, w: 2.5, dash: true }));
    out.push(...outlines([b], { color: ENDING_COLORS.breeding, op: 0.35, w: 3 }));
  }
  out.push(...outlines([w], { color: WETLAND_COLORS.current, op: 0.2, w: 4 }));
  const r = why?.breeding?.record;
  if (r) {
    out.push(feature(circle(r.lon, r.lat, r.circleM), { color: WETLAND_COLORS.breeding, w: 1.5, dash: true }));
    out.push(feature({ type: 'Point', coordinates: [r.lon, r.lat] }, { color: WETLAND_COLORS.breeding, r: 7, halo: DARK }));
  }
  if (why?.gap && why.gap.m > 0) out.push(feature({ type: 'LineString', coordinates: why.gap.line }, { color: HOVER_YELLOW, w: 3.5, halo: DARK }));
  return out;
}

/** [west, south, east, north] of some features, or null. */
export function boundsOf(features: readonly Feature[]): [number, number, number, number] | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let nn = -Infinity;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      w = Math.min(w, c[0]);
      e = Math.max(e, c[0]);
      s = Math.min(s, c[1] as number);
      nn = Math.max(nn, c[1] as number);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  for (const f of features) walk((f.geometry as { coordinates?: unknown }).coordinates);
  return Number.isFinite(w) ? [w, s, e, nn] : null;
}

export const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

/** The overlay's layers, on top of everything the section draws (shown while the explainer is open). */
export function explainEntry(shown: boolean): SyncEntry {
  const vis = shown ? 'visible' : 'none';
  const area = ['==', ['get', 'kind'], 'area'] as const;
  const notPoint = ['!=', ['get', 'kind'], 'point'] as const;
  const get = (k: string): ['get', string] => ['get', k];
  const specs: LayerSpecification[] = [
    { id: `${WL_EXPLAIN}::fill`, type: 'fill', source: WL_EXPLAIN, filter: area as never, layout: { visibility: vis }, paint: { 'fill-color': get('color') as never, 'fill-opacity': get('op') as never } },
    { id: `${WL_EXPLAIN}::halo`, type: 'line', source: WL_EXPLAIN, filter: notPoint as never, layout: { visibility: vis, 'line-join': 'round' }, paint: { 'line-color': get('halo') as never, 'line-width': ['+', get('w'), 3] as never, 'line-opacity': 0.7 } },
    { id: `${WL_EXPLAIN}::line`, type: 'line', source: WL_EXPLAIN, filter: ['all', notPoint, ['!', get('dash')]] as never, layout: { visibility: vis, 'line-join': 'round' }, paint: { 'line-color': get('color') as never, 'line-width': get('w') as never } },
    { id: `${WL_EXPLAIN}::dash`, type: 'line', source: WL_EXPLAIN, filter: ['all', notPoint, get('dash')] as never, layout: { visibility: vis }, paint: { 'line-color': get('color') as never, 'line-width': get('w') as never, 'line-dasharray': [3, 2] } },
    { id: `${WL_EXPLAIN}::point`, type: 'circle', source: WL_EXPLAIN, filter: ['==', ['get', 'kind'], 'point'] as never, layout: { visibility: vis }, paint: { 'circle-color': get('color') as never, 'circle-radius': get('r') as never, 'circle-stroke-color': get('halo') as never, 'circle-stroke-width': 2 } },
  ];
  return { id: WL_EXPLAIN, shown, source: { id: WL_EXPLAIN, spec: { type: 'geojson', data: collection([]) } }, specs };
}
