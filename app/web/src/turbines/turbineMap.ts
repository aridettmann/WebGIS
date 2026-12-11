// Pure map styling for the Turbines section: turbines as round dots (kept ones with a dark ring, problem turbines
// with a red ring), free land (soft green), excluded land, keep-out areas, spacing ellipses (amber outline; those of
// existing wind farms' turbines near the AOI in muted grey, dashed for operating, dotted for being built), the
// dragged turbine with its and its neighbours' ellipses, and the keep-out area being drawn. Plus the legend rows,
// each with a show/hide switch. Preliminary prospecting information only.
import { shownView } from './shownLayout';
import type { Feature, FeatureCollection, MultiPolygon } from 'geojson';
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import type { LandSummary } from './turbineProtocol';
import { spacingEllipse, type KeepOut, type StoredTurbine, type TurbineModel, type WindSetting } from '@webgis/geometry/turbines';
import type { SyncEntry } from '../map/layerSync';
import { existingSize, type LandRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import type { TurbineRow } from './turbineUi';
import { existingModel, existingSummaries, type ExistingStage, type ExistingSummary, type ExistingTurbine } from './existingTurbines';
import { useStore } from '../state/store';

export const TB_POINTS = 'aoi-turbines';
export const TB_POINTS_LAYER = `${TB_POINTS}::points`;
export const TB_LAND = 'aoi-turbine-land';
/** The available land constraints, each in its own colour (a hovered one is lit over them; MapController drawLegendHover). */
export const TB_LIMIT_FILL = `${TB_LAND}::limit-fill`;
export const TB_LIMIT_LINE = `${TB_LAND}::limit-line`;
export const TB_KEEPOUTS = 'aoi-keep-outs';
export const TB_KEEPOUTS_FILL = `${TB_KEEPOUTS}::fill`;
export const TB_ELLIPSES = 'aoi-turbine-ellipses';
export const TB_DRAG = 'aoi-turbine-drag';
export const TB_SKETCH = 'aoi-keep-out-sketch';

export const TURBINE_COLORS = {
  turbine: '#1f4fbf',
  kept: '#111827',
  problem: '#e03131',
  selected: '#ffd400',
  current: '#00b3ff',
  free: '#37b24d',
  excluded: '#868e96',
  keepOut: '#c2255c',
  ellipse: '#f59f00',
  /**
   * Existing turbines' spacing: operating (white, long dashes), being built (light grey, dotted), both over the dark
   * ellipse casing. The muted greys of before washed out over coloured planning fills ("I still can't see any
   * ellipses"; owner QA, 30 Nov 2026).
   */
  existing: '#ffffff',
  existingBuilding: '#dee2e6',
} as const;

/**
 * Spacing ellipse lines: hair-thin dashes were barely visible close up in 3D ("the ellipse lines need to be thicker";
 * owner QA, 30 Nov 2026), so about 2.5 px at normal zooms, growing to 6 px close up, over a thin dark casing that
 * reads on light and dark ground. Shared by the Turbines section and Topography's own copy (topoMap.ts).
 */
export const ELLIPSE_WIDTH = ['interpolate', ['linear'], ['zoom'], 10, 1.6, 13, 2.5, 16, 4, 19, 6] as unknown as ExpressionSpecification;
export const ELLIPSE_CASING_WIDTH = ['interpolate', ['linear'], ['zoom'], 10, 3, 13, 4, 16, 6, 19, 8.5] as unknown as ExpressionSpecification;
export const ELLIPSE_CASING_COLOR = 'rgba(20, 24, 28, 0.55)';

/** Each constraint's own colour ("Show available land constraints"; owner, 24 Nov 2026). */
export const LIMIT_COLORS: Record<LandRuleKey, string> = {
  dwellings: '#e8590c',
  wetlands: '#1c7ed6',
  watercourses: '#22b8cf',
  transmission: '#f5c400',
  roads: '#868e96',
  airports: '#ae3ec9',
  planning: '#e64980',
  vegetation: '#2b8a3e',
  telecom: '#4c6ef5',
  heritage: '#a0522d',
  edge: '#12b886',
  keepOuts: '#c2255c',
  existingTurbines: '#343a40',
  terrain: '#7c5c2e',
  brolgaGoldenPlains: '#5f3dc4',
  brolgaWillatook: '#845ef7',
  brolgaFlocking: '#d6336c',
};

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

/** Turbine points: id, kept, has a problem, selected, current (problem walk-through or open card). */
export function turbineCollection(turbines: readonly StoredTurbine[], problemIds: ReadonlySet<string>, selected: readonly string[] = [], current: string | null = null): FeatureCollection {
  const sel = new Set(selected);
  return {
    type: 'FeatureCollection',
    features: turbines.map(
      (t): Feature => ({
        type: 'Feature',
        properties: { id: t.id, kept: t.kept, problem: problemIds.has(t.id), sel: sel.has(t.id), cur: t.id === current },
        geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
      }),
    ),
  };
}

/** Free land and the excluded land of each rule that is on. */
export function landCollection(summary: LandSummary | null): FeatureCollection {
  if (!summary) return empty();
  const features: Feature[] = [];
  if (summary.available) features.push({ type: 'Feature', properties: { kind: 'free' }, geometry: summary.available });
  for (const [key, shape] of Object.entries(summary.exclusions)) {
    if (shape && (shape as MultiPolygon).coordinates.length) features.push({ type: 'Feature', properties: { kind: 'excluded', rule: key }, geometry: shape as MultiPolygon });
  }
  return { type: 'FeatureCollection', features };
}

export function keepOutCollection(keepOuts: readonly KeepOut[]): FeatureCollection {
  return { type: 'FeatureCollection', features: keepOuts.map((k): Feature => ({ type: 'Feature', properties: { id: k.id }, geometry: k.geometry })) };
}

/** Ellipses by position, model and wind, kept for the session (a redraw after one turbine moved reuses the rest). */
const ellipses = new Map<string, Feature['geometry']>();

function ellipseFor(t: { lon: number; lat: number }, model: TurbineModel, wind: WindSetting): Feature['geometry'] {
  const s = model.spacing ? `${model.spacing.alongM}/${model.spacing.acrossM}` : '';
  const id = `${t.lon},${t.lat},${model.rotorM},${model.minM},${s},${wind.fromDeg}`;
  let g = ellipses.get(id);
  if (!g) {
    if (ellipses.size > 20_000) ellipses.clear();
    g = spacingEllipse(t.lon, t.lat, model, wind, 64) as Feature['geometry'];
    ellipses.set(id, g);
  }
  return g;
}

/**
 * The proposed turbines' ellipses ({ id }), plus those of the turbines already standing near the AOI ({ id, stage,
 * project }; each the rule's rotor diameters (`rules`, existingSize: 8 and 3 by default) of its own rotor when the data has one, else the AOI's rotor, at least the
 * AOI's minimum; turned to the AOI's wind). Turbines being built are drawn whether or not the rule counts them.
 */
export function ellipseCollection(turbines: readonly StoredTurbine[], model: TurbineModel, wind: WindSetting, existing: readonly ExistingTurbine[] = [], rules: RuleSettings | null = null): FeatureCollection {
  const size = existingSize(rules);
  return {
    type: 'FeatureCollection',
    features: [
      ...existing.map((t): Feature => ({ type: 'Feature', properties: { id: t.id, stage: t.stage, project: t.project }, geometry: ellipseFor(t, existingModel(t, model, size), wind) })),
      ...turbines.map((t): Feature => ({ type: 'Feature', properties: { id: t.id }, geometry: ellipseFor(t, model, wind) })),
    ],
  };
}

/** While dragging: the marker (red when the spot would be a problem) and the ellipses of it and its neighbours. */
export function dragCollection(
  at: { lon: number; lat: number } | null,
  bad: boolean,
  neighbours: readonly StoredTurbine[],
  model: TurbineModel,
  wind: WindSetting,
  ellipses = true,
): FeatureCollection {
  if (!at) return empty();
  return {
    type: 'FeatureCollection',
    features: [
      ...(ellipses ? neighbours : []).map((t): Feature => ({ type: 'Feature', properties: { kind: 'ellipse', bad: false }, geometry: ellipseFor(t, model, wind) })),
      ...(ellipses ? [{ type: 'Feature' as const, properties: { kind: 'ellipse', bad }, geometry: spacingEllipse(at.lon, at.lat, model, wind, 64) as Feature['geometry'] }] : []),
      { type: 'Feature', properties: { kind: 'marker', bad }, geometry: { type: 'Point', coordinates: [at.lon, at.lat] } },
    ],
  };
}

/** The keep-out area being drawn, with the line to the mouse. */
export function sketchCollection(points: readonly number[][] | null, cursor: number[] | null): FeatureCollection {
  if (!points) return empty();
  const all = cursor ? [...points, cursor] : [...points];
  const features: Feature[] = [];
  if (all.length >= 3) features.push({ type: 'Feature', properties: { kind: 'fill' }, geometry: { type: 'Polygon', coordinates: [[...all, all[0]!]] } });
  if (all.length >= 2) features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: all } });
  for (const p of points) features.push({ type: 'Feature', properties: { kind: 'vertex' }, geometry: { type: 'Point', coordinates: p } });
  return { type: 'FeatureCollection', features };
}

export interface TurbineDisplay {
  /** The Turbines section is on. */
  on: boolean;
  hidden: readonly TurbineRow[];
  limitsHidden: readonly LandRuleKey[];
  dragging: boolean;
  drawing: boolean;
  /** Access tracks on its own: no problem rings (it has its own problems). */
  plain?: boolean;
}

const kindIs = (k: string): ExpressionSpecification => ['==', ['get', 'kind'], k];

/** Points, drag and sketch on top (drawn above the dwellings), then ellipses, keep-outs, excluded and free land. */
export function turbineTopEntries(d: TurbineDisplay): SyncEntry[] {
  const points = d.on && !d.hidden.includes('turbines');
  const pointSpecs: LayerSpecification[] = [
    {
      id: `${TB_POINTS}::current`,
      type: 'circle',
      source: TB_POINTS,
      filter: ['==', ['get', 'cur'], true],
      layout: { visibility: vis(points) },
      paint: { 'circle-radius': 17, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': TURBINE_COLORS.current, 'circle-stroke-width': 4 },
    },
    {
      id: `${TB_POINTS}::selected`,
      type: 'circle',
      source: TB_POINTS,
      filter: ['==', ['get', 'sel'], true],
      layout: { visibility: vis(points) },
      paint: { 'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': TURBINE_COLORS.selected, 'circle-stroke-width': 3 },
    },
    {
      id: `${TB_POINTS}::problem`,
      type: 'circle',
      source: TB_POINTS,
      filter: ['==', ['get', 'problem'], true],
      layout: { visibility: vis(points && !d.plain) },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 6, 14, 10], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': TURBINE_COLORS.problem, 'circle-stroke-width': 2.5 },
    },
    {
      id: TB_POINTS_LAYER,
      type: 'circle',
      source: TB_POINTS,
      layout: { visibility: vis(points) },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3.5, 14, 6.5],
        'circle-color': TURBINE_COLORS.turbine,
        'circle-stroke-color': ['case', ['get', 'kept'], TURBINE_COLORS.kept, '#ffffff'],
        'circle-stroke-width': ['case', ['get', 'kept'], 2.5, 1.5],
      },
    },
  ];
  return [
    {
      id: TB_SKETCH,
      shown: d.drawing,
      source: { id: TB_SKETCH, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${TB_SKETCH}::fill`, type: 'fill', source: TB_SKETCH, filter: kindIs('fill'), layout: { visibility: vis(d.drawing) }, paint: { 'fill-color': TURBINE_COLORS.keepOut, 'fill-opacity': 0.15 } },
        { id: `${TB_SKETCH}::line`, type: 'line', source: TB_SKETCH, filter: kindIs('line'), layout: { visibility: vis(d.drawing) }, paint: { 'line-color': TURBINE_COLORS.keepOut, 'line-width': 2, 'line-dasharray': [2, 1] } },
        { id: `${TB_SKETCH}::vertex`, type: 'circle', source: TB_SKETCH, filter: kindIs('vertex'), layout: { visibility: vis(d.drawing) }, paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': TURBINE_COLORS.keepOut, 'circle-stroke-width': 2 } },
      ],
    },
    {
      id: TB_DRAG,
      shown: d.dragging,
      source: { id: TB_DRAG, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: `${TB_DRAG}::ellipse`,
          type: 'line',
          source: TB_DRAG,
          filter: kindIs('ellipse'),
          layout: { visibility: vis(d.dragging) },
          paint: { 'line-color': ['case', ['get', 'bad'], TURBINE_COLORS.problem, TURBINE_COLORS.ellipse], 'line-width': 2 },
        },
        {
          id: `${TB_DRAG}::marker`,
          type: 'circle',
          source: TB_DRAG,
          filter: kindIs('marker'),
          layout: { visibility: vis(d.dragging) },
          paint: { 'circle-radius': 8, 'circle-color': ['case', ['get', 'bad'], TURBINE_COLORS.problem, TURBINE_COLORS.turbine], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
        },
      ],
    },
    { id: TB_POINTS, shown: points, source: { id: TB_POINTS, spec: { type: 'geojson', data: empty() } }, specs: pointSpecs },
  ];
}

export function turbineLowerEntries(d: TurbineDisplay): SyncEntry[] {
  const limits = ['all', kindIs('excluded'), ['!', ['in', ['get', 'rule'], ['literal', [...d.limitsHidden]]]]] as ExpressionSpecification;
  const limitColor = ['match', ['get', 'rule'], ...Object.entries(LIMIT_COLORS).flat(), TURBINE_COLORS.excluded] as unknown as ExpressionSpecification;
  const show = (row: TurbineRow): boolean => d.on && !d.hidden.includes(row);
  return [
    {
      id: TB_ELLIPSES,
      shown: show('ellipses'),
      source: { id: TB_ELLIPSES, spec: { type: 'geojson', data: empty() } },
      specs: [
        // A thin dark casing under every ellipse, so the lines read on light and dark ground (ELLIPSE_WIDTH).
        { id: `${TB_ELLIPSES}::casing`, type: 'line', source: TB_ELLIPSES, layout: { visibility: vis(show('ellipses')), 'line-join': 'round' }, paint: { 'line-color': ELLIPSE_CASING_COLOR, 'line-width': ELLIPSE_CASING_WIDTH } },
        // Existing turbines' ellipses under the proposed ones: white dashed (operating) or light grey dotted (being built).
        { id: `${TB_ELLIPSES}::existing-building`, type: 'line', source: TB_ELLIPSES, filter: ['==', ['get', 'stage'], 'building'], layout: { visibility: vis(show('ellipses')) }, paint: { 'line-color': TURBINE_COLORS.existingBuilding, 'line-width': ELLIPSE_WIDTH, 'line-opacity': 0.9, 'line-dasharray': [1, 1.5] } },
        { id: `${TB_ELLIPSES}::existing`, type: 'line', source: TB_ELLIPSES, filter: ['==', ['get', 'stage'], 'operating'], layout: { visibility: vis(show('ellipses')) }, paint: { 'line-color': TURBINE_COLORS.existing, 'line-width': ELLIPSE_WIDTH, 'line-opacity': 0.95, 'line-dasharray': [5, 2.5] } },
        // The proposed turbines' ellipses: solid amber.
        { id: `${TB_ELLIPSES}::line`, type: 'line', source: TB_ELLIPSES, filter: ['!', ['has', 'stage']], layout: { visibility: vis(show('ellipses')), 'line-join': 'round' }, paint: { 'line-color': TURBINE_COLORS.ellipse, 'line-width': ELLIPSE_WIDTH, 'line-opacity': 1 } },
      ],
    },
    {
      id: TB_KEEPOUTS,
      // The fill stays (invisible) while the row is off, so a keep-out area can still be clicked in edit mode.
      shown: d.on,
      source: { id: TB_KEEPOUTS, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: TB_KEEPOUTS_FILL, type: 'fill', source: TB_KEEPOUTS, layout: { visibility: vis(d.on) }, paint: { 'fill-color': TURBINE_COLORS.keepOut, 'fill-opacity': show('keepOuts') ? 0.22 : 0 } },
        { id: `${TB_KEEPOUTS}::line`, type: 'line', source: TB_KEEPOUTS, layout: { visibility: vis(show('keepOuts')) }, paint: { 'line-color': TURBINE_COLORS.keepOut, 'line-width': 2 } },
      ],
    },
    {
      id: TB_LAND,
      shown: show('free') || show('excluded') || show('limits'),
      source: { id: TB_LAND, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${TB_LAND}::excluded`, type: 'fill', source: TB_LAND, filter: kindIs('excluded'), layout: { visibility: vis(show('excluded')) }, paint: { 'fill-color': TURBINE_COLORS.excluded, 'fill-opacity': 0.3 } },
        { id: `${TB_LAND}::free`, type: 'fill', source: TB_LAND, filter: kindIs('free'), layout: { visibility: vis(show('free')) }, paint: { 'fill-color': TURBINE_COLORS.free, 'fill-opacity': 0.3 } },
        { id: `${TB_LAND}::free-line`, type: 'line', source: TB_LAND, filter: kindIs('free'), layout: { visibility: vis(show('free')) }, paint: { 'line-color': TURBINE_COLORS.free, 'line-width': 1 } },
        { id: TB_LIMIT_FILL, type: 'fill', source: TB_LAND, filter: limits, layout: { visibility: vis(show('limits')) }, paint: { 'fill-color': limitColor, 'fill-opacity': 0.35 } },
        { id: TB_LIMIT_LINE, type: 'line', source: TB_LAND, filter: limits, layout: { visibility: vis(show('limits')), 'line-join': 'round' }, paint: { 'line-color': limitColor, 'line-width': 1.6 } },
      ],
    },
  ];
}

export interface TurbineLegendRow {
  key: TurbineRow | 'kept' | 'problem' | `limit-${LandRuleKey}` | `existing-${ExistingStage}`;
  label: string;
  color: string;
  swatch: 'circle' | 'area' | 'line';
  switchable: boolean;
  hidden: boolean;
  /** Shown as the row's tooltip. */
  detail?: string;
  /** The swatch's own background (the existing turbines' dashes on the dark casing). */
  paint?: string;
}

/** Legend swatches for the existing turbines' ellipses: their dashes or dots on the dark casing, as on the map. */
export const EXISTING_SWATCH: Record<ExistingStage, string> = {
  operating: `repeating-linear-gradient(90deg, ${TURBINE_COLORS.existing} 0 6px, #343a40 6px 9px)`,
  building: `repeating-linear-gradient(90deg, ${TURBINE_COLORS.existingBuilding} 0 3px, #343a40 3px 6px)`,
};

/** The RenewMap turbine layer without one wind farm (drawn as the open AOI's own layout instead). */
export const withoutFarm = (e: SyncEntry, project: string): SyncEntry => {
  const test = ['!=', ['get', 'project_name'], project] as unknown as ExpressionSpecification;
  return { ...e, specs: e.specs.map((s) => ('filter' in s || s.type === 'circle' || s.type === 'symbol' ? ({ ...s, filter: 'filter' in s && s.filter ? ['all', s.filter, test] : test } as typeof s) : s)) };
};

/** The existing turbines' summaries from the working copy (the legend passes none of its own). */
function existingFromStore(): ExistingSummary[] {
  const tv = shownView(useStore.getState().turbines);
  return tv?.existing?.list.length ? existingSummaries(tv.existing.list, tv.settings.turbine, tv.settings.wind, existingSize(tv.settings.rules)) : [];
}

/** Legend rows for the Turbines section; the kept and problem rings are listed (no switch) only when present. */
export function turbineLegend(
  on: boolean,
  hidden: readonly TurbineRow[],
  present: { /** The turbines' row when they are not this AOI's own ("ACCIONA turbines (RenewMap)"). */ turbinesLabel?: string; turbines: number; kept: number; problems: number; keepOuts: number; land: boolean; limits?: readonly { key: LandRuleKey; label: string }[]; existing?: readonly ExistingSummary[] },
): TurbineLegendRow[] {
  if (!on) return [];
  const rows: TurbineLegendRow[] = [];
  const row = (key: TurbineRow, label: string, color: string, swatch: TurbineLegendRow['swatch']): void => {
    rows.push({ key, label, color, swatch, switchable: true, hidden: hidden.includes(key) });
  };
  if (present.turbines) {
    row('turbines', present.turbinesLabel ?? 'Turbines', TURBINE_COLORS.turbine, 'circle');
    if (present.kept) rows.push({ key: 'kept', label: 'Kept when refilling (dark ring)', color: TURBINE_COLORS.kept, swatch: 'circle', switchable: false, hidden: false });
    if (present.problems) rows.push({ key: 'problem', label: 'Turbine with a problem (red ring)', color: TURBINE_COLORS.problem, swatch: 'circle', switchable: false, hidden: false });
  }
  if (present.land) {
    row('free', 'Free land', TURBINE_COLORS.free, 'area');
    row('excluded', 'Excluded land', TURBINE_COLORS.excluded, 'area');
    row('limits', 'Available land constraints', LIMIT_COLORS.dwellings, 'area');
    if (!hidden.includes('limits')) for (const l of present.limits ?? []) rows.push({ key: `limit-${l.key}`, label: l.label, color: LIMIT_COLORS[l.key], swatch: 'area', switchable: false, hidden: false });
  }
  if (present.keepOuts) row('keepOuts', 'Keep-out areas', TURBINE_COLORS.keepOut, 'area');
  if (present.turbines) row('ellipses', 'Spacing ellipses', TURBINE_COLORS.ellipse, 'line');
  // Existing turbines' ellipses follow the "Spacing ellipses" switch (no switch of their own).
  if (!hidden.includes('ellipses')) {
    for (const e of present.existing ?? existingFromStore()) {
      const label = e.stage === 'operating' ? "Existing turbines' spacing" : "Spacing of turbines being built";
      rows.push({ key: `existing-${e.stage}`, label, color: e.stage === 'operating' ? TURBINE_COLORS.existing : TURBINE_COLORS.existingBuilding, swatch: 'line', switchable: false, hidden: false, detail: e.detail, paint: EXISTING_SWATCH[e.stage] });
    }
  }
  return rows;
}
