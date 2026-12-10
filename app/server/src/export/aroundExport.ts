// What lies in and around the AOI, for the people who do not draw the layout (owner, 24 Nov 2026: "any more that would be
// helpful for other parts of the business"): planning, environment, heritage, community, grid and management. Areas are
// cut to the AOI with their hectares inside it; points and lines carry their distance to the AOI.
// Read from the same local sources the sections use. Preliminary prospecting information only.
import { BoundaryIndex, deriveDwellings, isChecked, toMga, type MultiPolygon, type Polygon } from '@webgis/geometry/dwellings';
import { clipToArea, ruleSourceBox, type LandResult, type RuleSourceFeature } from '@webgis/geometry/land';
import { ACCIONA_LAYOUT_NAME, type ProjectLayout } from '@webgis/geometry/accionaProjects';
import { BROLGA_REACH_M, RULE_INFO, LAND_RULE_KEYS, withinWords, type SourceKey } from '@webgis/geometry/rules';
import { capacityMw, spacingOf, type StoredTurbine, type TurbineSettings } from '@webgis/geometry/turbines';
import { wetlandKey, type EffectiveWetland } from '@webgis/geometry/wetlands';
import type { AddressIndex } from '../addressIndex.ts';
import type { FaunaIndex } from '../faunaIndex.ts';
import type { LandIndex } from '../landIndex.ts';
import type { ReferenceSources } from '../referenceSources.ts';
import { validPolygonal } from '../validity.ts';
import type { ExportLayer, ExportPart, Geom } from './aoiExport.ts';

type Area = Polygon | MultiPolygon;
type Dwellings = ReturnType<typeof deriveDwellings>;
const f = (name: string, words: string, type: 'C' | 'N' = 'C', length = 60, decimals?: number) => ({ name, words, type, length, ...(decimals !== undefined ? { decimals } : {}) });
const round2 = (v: number): number => Math.round(v * 100) / 100;
const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number | '' => (typeof v === 'number' && Number.isFinite(v) ? v : '');

type XY = [number, number];
const ringsOf = (g: Area): XY[][] => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()).map((r) => r.map((p) => toMga(p[0]!, p[1]!)));
function segment(px: number, py: number, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l)) : 0;
  return Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py);
}
function inside(rings: XY[][], x: number, y: number): boolean {
  let is = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i]![1] > y !== r[j]![1] > y && x < r[i]![0] + ((y - r[i]![1]) * (r[j]![0] - r[i]![0])) / (r[j]![1] - r[i]![1])) is = !is;
  return is;
}
/** Metres from a lon/lat point to the AOI (0 inside). */
function distanceTo(rings: XY[][], lon: number, lat: number): number {
  const [x, y] = toMga(lon, lat);
  if (inside(rings, x, y)) return 0;
  let d = Infinity;
  for (const r of rings) for (let i = 1; i < r.length; i++) d = Math.min(d, segment(x, y, r[i - 1]!, r[i]!));
  return d;
}
/** Every position of a geometry. */
function* positions(c: unknown): Generator<[number, number]> {
  if (!Array.isArray(c)) return;
  if (typeof c[0] === 'number') yield [c[0], c[1] as number];
  else for (const x of c) yield* positions(x);
}
const coordinatesOf = (g: unknown): unknown => (g as { coordinates?: unknown } | null | undefined)?.coordinates;
function nearestOf(rings: XY[][], g: unknown): number {
  let d = Infinity;
  for (const [lon, lat] of positions(coordinatesOf(g))) d = Math.min(d, distanceTo(rings, lon, lat));
  return d;
}
const middle = (g: unknown): [number, number] => {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of positions(coordinatesOf(g))) {
    sx += x;
    sy += y;
    n++;
  }
  return [sx / n, sy / n];
};

export interface AroundInput {
  boundary: Area | null;
  /** Layer names asked for. */
  wants: (layer: string) => boolean;
  references: ReferenceSources;
  fauna: FaunaIndex;
  rulesIn: (key: SourceKey, box: [number, number, number, number] | null) => RuleSourceFeature[];
}

/** Planning, environment, heritage, airports, roads, projects and forestry in and around the AOI. */
export function aroundPart(x: AroundInput): ExportPart {
  const { boundary, wants, references } = x;
  const section = 'In and around the AOI';
  const layers: ExportLayer[] = [];
  const missing: string[] = [];
  if (!boundary) return { section, headline: ['Not worked out (no boundary)'], layers };
  const rings = ringsOf(boundary);
  const box = (m: number) => ruleSourceBox(boundary, m);
  const read = (layerId: string, m: number, title: string) => {
    const b = box(m);
    if (!b) return [];
    try {
      return references.inBox(layerId, b);
    } catch {
      missing.push(title);
      return [];
    }
  };
  /** Areas of a reference layer cut to the AOI, with their hectares inside it. */
  const cut = (name: string, layerId: string, title: string, color: string, fields: [string, string, (a: Record<string, unknown>) => string | number][]): void => {
    if (!wants(name)) return;
    const shapes = read(layerId, 0, title).filter((r) => r.g.type === 'Polygon' || r.g.type === 'MultiPolygon');
    const pieces = clipToArea(shapes.map((s) => s.g as unknown as Area), boundary);
    layers.push({
      name, section, title: `${title} inside the AOI`, kind: 'polygon', color, legend: title,
      fields: [...fields.map(([k, w]) => f(k, w, 'C', 120)), f('inside_ha', 'hectares inside the AOI', 'N', 12, 2)],
      features: pieces.flatMap((p, i) => (p ? [{ geometry: validPolygonal(p.shape) as Geom, values: { ...Object.fromEntries(fields.map(([k, , get]) => [k, get(shapes[i]!.a)])), inside_ha: round2(p.ha) } }] : [])),
    });
  };
  cut('planning_zones', 'planning-zones', 'Planning zones', '#f08c00', [['zone', 'zone code', (a) => text(a.zone_code)], ['zone_name', 'zone', (a) => text(a.zone_description)], ['family', 'kind of zone', (a) => text(a.family)], ['council', 'council', (a) => text(a.lga)]]);
  cut('planning_overlays', 'planning-overlays', 'Planning overlays', '#e64980', [['overlay', 'overlay code', (a) => text(a.overlay_code)], ['overlay_nm', 'overlay', (a) => text(a.overlay_description)], ['family', 'kind of overlay', (a) => text(a.family)], ['council', 'council', (a) => text(a.lga)]]);
  cut('native_vegetation', 'native-vegetation', 'Native vegetation', '#2b8a3e', [['status', 'conservation status', (a) => text(a.status)], ['evc', 'vegetation community (EVC)', (a) => text(a.evc_name)], ['evc_group', 'EVC group', (a) => text(a.evc_group)], ['bioregion', 'bioregion', (a) => text(a.bioregion)]]);
  cut('heritage_sensitivity', 'cultural-heritage-sensitivity', 'Areas of cultural heritage sensitivity', '#a0522d', [['sensitive', 'YES: mapped as sensitive', (a) => text(a.sensitivity)]]);
  cut('telecom', 'telecom-buffer', 'Telecommunications buffer', '#4c6ef5', [['name', 'what it is', (a) => text(a.name)], ['below_m', 'ground clearance below, m', (a) => text(a.below_m)]]);
  cut('forestry', 'hvp-forestry', 'HVP forestry estate', '#b04fd6', [['company', 'plantation company', (a) => text(a.organisation)], ['region', 'region', (a) => text(a.region)], ['map_date', 'map date', (a) => text(a.source_date)]]);
  // Listed places: whole, within 1 km.
  const places = (name: string, layerId: string, title: string): void => {
    if (!wants(name)) return;
    const near = read(layerId, 1000, title).map((r) => ({ r, d: nearestOf(rings, r.g) })).filter((p) => p.d <= 1000);
    layers.push({ name, section, title: `${title} within 1 km`, kind: 'polygon', color: '#8c2f00', legend: `${title} within 1 km`, fields: [f('name', 'place', 'C', 120), f('number', 'register or inventory number', 'C', 30), f('dist_m', 'metres from the AOI (0 inside)', 'N', 8)], features: near.filter((p) => p.r.g.type === 'Polygon' || p.r.g.type === 'MultiPolygon').map(({ r, d }) => ({ geometry: r.g as unknown as Geom, values: { name: text(r.a.site_name), number: text(r.a.vhr_num ?? r.a.vhi_num ?? r.a.hermes_num), dist_m: Math.round(d) } })) });
  };
  places('heritage_register', 'heritage-register', 'Victorian Heritage Register places');
  places('heritage_inventory', 'heritage-inventory', 'Victorian Heritage Inventory places');
  // Points and lines with their distance.
  if (wants('airports')) {
    const near = read('airports', 30_000, 'Airports').map((r) => ({ r, d: nearestOf(rings, r.g) })).filter((p) => p.d <= 30_000).sort((a, b) => a.d - b.d);
    layers.push({ name: 'airports', section, title: 'Airports and airstrips within 30 km', kind: 'point', color: '#ae3ec9', legend: 'Airports within 30 km', fields: [f('name', 'airport', 'C', 100), f('kind', 'kind, where the data says', 'C', 60), f('dist_km', 'kilometres from the AOI', 'N', 8, 2)], features: near.map(({ r, d }) => ({ geometry: { type: 'Point', coordinates: middle(r.g) } as Geom, values: { name: text(r.a.name), kind: text(r.a.feature_type_code), dist_km: round2(d / 1000) } })) });
  }
  if (wants('birds_bats')) {
    const b = box(5000);
    try {
      const all = b ? x.fauna.inBox(b).features : [];
      const near = all.map((r) => ({ r, d: distanceTo(rings, r.g.coordinates[0], r.g.coordinates[1]) })).filter((p) => p.d <= 5000).sort((a, c) => a.d - c.d);
      layers.push({ name: 'birds_bats', section, title: 'Bird and bat records of concern within 5 km (1980 onwards)', kind: 'point', color: '#b2182b', legend: 'Bird and bat records of concern', fields: [f('name', 'species', 'C', 80), f('sci_name', 'scientific name', 'C', 80), f('concern', 'concern group (Gipps 2024)', 'C', 30), f('date', 'record date', 'C', 10), f('dist_m', 'metres from the AOI (0 inside)', 'N', 8), f('record', 'VBA record id', 'C', 24)], features: near.map(({ r, d }) => ({ geometry: r.g as Geom, values: { name: text(r.a.comm_name ?? r.a.species), sci_name: r.a.species, concern: r.a.rank === 0 ? 'Probable concern' : 'Precautionary concern', date: text(r.a.record_date), dist_m: Math.round(d), record: r.id } })) });
    } catch {
      missing.push('Bird and bat records');
    }
  }
  const lines = (name: string, key: SourceKey, m: number, title: string, color: string): void => {
    if (!wants(name)) return;
    const byId = new Map<string, { lines: number[][][]; a: Record<string, unknown> }>();
    for (const r of x.rulesIn(key, box(m))) {
      const id = wetlandKey(r.id);
      const c = r.g?.type === 'LineString' ? [r.g.coordinates as unknown as number[][]] : r.g?.type === 'MultiLineString' ? (r.g.coordinates as unknown as number[][][]) : [];
      const e = byId.get(id) ?? { lines: [], a: {} };
      e.lines.push(...c);
      Object.assign(e.a, r.a ?? {});
      byId.set(id, e);
    }
    const near = [...byId].map(([id, e]) => ({ id, e, d: nearestOf(rings, { coordinates: e.lines }) })).filter((p) => p.e.lines.length && p.d <= m);
    layers.push({ name, section, title: `${title} in and within ${m} m of the AOI`, kind: 'line', color, legend: title, fields: [f('id', 'source id', 'C', 40), f('name', 'name, where the data has one', 'C', 100), f('dist_m', 'metres from the AOI (0 inside or crossing)', 'N', 8)], features: near.map(({ id, e, d }) => ({ geometry: { type: 'MultiLineString', coordinates: e.lines } as Geom, values: { id, name: text(e.a.name), dist_m: Math.round(d) } })) });
  };
  lines('roads', 'roads', 500, 'Roads', '#868e96');
  lines('watercourses', 'watercourses', 500, 'Watercourses', '#22b8cf');
  if (wants('energy_projects')) {
    const near = read('energy-projects', 50_000, 'Energy projects').map((r) => ({ r, d: nearestOf(rings, r.g) })).filter((p) => p.d <= 50_000).sort((a, b) => a.d - b.d);
    layers.push({ name: 'energy_projects', section, title: 'Other energy projects within 50 km', kind: 'polygon', color: '#f76707', legend: 'Other energy projects within 50 km', fields: [f('name', 'project', 'C', 120), f('kind', 'wind / solar / battery', 'C', 40), f('approval', 'approval status', 'C', 60), f('built', 'construction status', 'C', 60), f('size_mw', 'size, MW', 'N', 10, 1), f('turbines', 'turbines', 'N', 6), f('proponent', 'proponent', 'C', 100), f('council', 'council', 'C', 60), f('dist_km', 'kilometres from the AOI', 'N', 8, 1)], features: near.filter((p) => p.r.g.type === 'Polygon' || p.r.g.type === 'MultiPolygon').map(({ r, d }) => ({ geometry: r.g as unknown as Geom, values: { name: text(r.a.name), kind: text(r.a.type), approval: text(r.a.approval_status), built: text(r.a.construction_status), size_mw: num(r.a.size_mw), turbines: num(r.a.turbines), proponent: text(r.a.proponent), council: text(r.a.lga), dist_km: Math.round(d / 100) / 10 } })) });
  }
  const found = layers.filter((l) => l.features.length).length;
  return { section, headline: [`${found} of ${layers.length} chosen layers have something here`, ...(missing.length ? [`not readable on this computer: ${missing.join(', ')}`] : [])], layers };
}

/** Existing lines, substations and terminal stations near the AOI (part of Grid). */
export function existingGrid(boundary: Area | null, references: ReferenceSources, rulesIn: AroundInput['rulesIn']): ExportLayer[] {
  if (!boundary) return [];
  const KM = 20_000;
  const rings = ringsOf(boundary);
  const b = ruleSourceBox(boundary, KM);
  const section = 'Grid';
  const byId = new Map<string, { lines: number[][][]; a: Record<string, unknown> }>();
  for (const r of rulesIn('transmission', b)) {
    const c = r.g?.type === 'LineString' ? [r.g.coordinates as unknown as number[][]] : r.g?.type === 'MultiLineString' ? (r.g.coordinates as unknown as number[][][]) : [];
    const id = wetlandKey(r.id);
    const e = byId.get(id) ?? { lines: [], a: {} };
    e.lines.push(...c);
    Object.assign(e.a, r.a ?? {});
    byId.set(id, e);
  }
  const lines = [...byId].map(([id, e]) => ({ id, e, d: nearestOf(rings, { coordinates: e.lines }) })).filter((p) => p.e.lines.length && p.d <= KM).sort((x, y) => x.d - y.d);
  let stations: { name: string; kind: string; kv: string; at: [number, number]; d: number }[] = [];
  try {
    stations = b ? references.inBox('terminal-stations', b).map((r) => ({ name: text(r.a.name).trim(), kind: 'Terminal station', kv: text(r.a.voltage_kv), at: middle(r.g), d: nearestOf(rings, r.g) })) : [];
  } catch {
    stations = [];
  }
  for (const r of rulesIn('substationOutlines', b)) stations.push({ name: text(r.a?.name).replace(/\s+/g, ' ').trim(), kv: '', kind: 'Substation', at: middle(r.g), d: nearestOf(rings, r.g) });
  stations = stations.filter((s) => s.d <= KM).sort((x, y) => x.d - y.d);
  return [
    { name: 'existing_lines', section, title: 'Existing transmission lines within 20 km', kind: 'line', fields: [f('id', 'source id', 'C', 40), f('name', 'line, where the data has a name', 'C', 100), f('kv', 'voltage, kV', 'N', 8), f('dist_km', 'kilometres from the AOI (0 when it crosses)', 'N', 8, 2)], features: lines.map(({ id, e, d }) => ({ geometry: { type: 'MultiLineString', coordinates: e.lines } as Geom, values: { id, name: text(e.a.name), kv: num(e.a.kv), dist_km: round2(d / 1000) } })) },
    { name: 'existing_stations', section, title: 'Existing terminal stations and substations within 20 km', kind: 'point', fields: [f('name', 'name', 'C', 100), f('kind', 'terminal station / substation', 'C', 30), f('kv', 'voltage, kV, where known', 'C', 20), f('dist_km', 'kilometres from the AOI', 'N', 8, 2)], features: stations.map((s) => ({ geometry: { type: 'Point', coordinates: s.at } as Geom, values: { name: s.name, kind: s.kind, kv: s.kv, dist_km: round2(s.d / 1000) } })) },
  ];
}

/** Every dwelling that may be a house, with its nearest turbine and how many are near (noise, flicker, neighbours). */
export function dwellingTurbines(dwellings: Dwellings, turbines: readonly StoredTurbine[]): ExportLayer {
  const at = turbines.map((t) => ({ id: t.id, p: toMga(t.lon, t.lat) }));
  const rows = !at.length
    ? []
    : dwellings
        .filter((d) => d.class === 'house' || d.class === 'unverified')
        .map((d) => {
          const [x, y] = toMga(d.lon, d.lat);
          const ds = at.map((t) => ({ id: t.id, m: Math.hypot(t.p[0] - x, t.p[1] - y) })).sort((a, b) => a.m - b.m);
          const within = (m: number): number => ds.filter((t) => t.m <= m).length;
          return { d, nearest: ds[0]!, within };
        })
        .sort((a, b) => a.nearest.m - b.nearest.m);
  return {
    name: 'dwellings_turbines', section: 'Dwellings', title: 'Houses with their nearest turbine (nearest first)', kind: 'point',
    fields: [f('id', 'dwelling id', 'C', 40), f('where', 'Inside AOI / Nearby', 'C', 12), f('checked', 'Yes when a person checked it', 'C', 3), f('near_turb', 'nearest turbine id', 'C', 20), f('near_m', 'metres to it', 'N', 8), f('in_1km', 'turbines within 1 km', 'N', 5), f('in_2km', 'turbines within 2 km', 'N', 5), f('in_3km', 'turbines within 3 km', 'N', 5), f('setback_m', 'setback kept, metres', 'N', 8)],
    features: rows.map(({ d, nearest, within }) => ({ geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, values: { id: d.record?.id ?? d.key, where: d.internal ? 'Inside AOI' : 'Nearby', checked: isChecked(d) ? 'Yes' : 'No', near_turb: nearest.id, near_m: Math.round(nearest.m), in_1km: within(1000), in_2km: within(2000), in_3km: within(3000), setback_m: d.radiusM } })),
  };
}

export interface SiteInput {
  boundary: Area | null;
  wants: (layer: string) => boolean;
  land: LandIndex;
  addresses: AddressIndex;
  pfis: readonly string[];
  meta: { aoiName: string; variationName: string; version: number; areaHa: number; properties: number };
  settings: TurbineSettings;
  gapJoinM: unknown;
  setbacks: { internalM?: unknown; externalM?: unknown };
  landResult: LandResult | null;
  turbines: readonly StoredTurbine[];
  /** An AOI linked to a real ACCIONA project: its status line, and (`layout`) its RenewMap layout when that is the one exported. */
  project?: { words: string; layout: ProjectLayout | null };
  dwellings: Dwellings;
  wetlands: readonly EffectiveWetland[];
}

/** A property this close to the AOI is a neighbour. */
const NEIGHBOUR_M = 200;

/** Neighbouring properties, and one table with the site in numbers and the assumptions behind them. */
export function sitePart(x: SiteInput): ExportPart {
  const section = 'Site';
  const layers: ExportLayer[] = [];
  if (x.wants('neighbours') && x.boundary) {
    const own = new Set(x.pfis);
    const index = new BoundaryIndex(x.boundary);
    const box = ruleSourceBox(x.boundary, NEIGHBOUR_M);
    let found: string[] = [];
    try {
      found = box ? x.land.outlinesNear(box, 0.0005, (lon, lat) => index.reaches(lon, lat, NEIGHBOUR_M), own) : [];
    } catch {
      found = []; // no land index on this computer
    }
    let props: { geometry: unknown; properties: { pfi: string; propnum: string | null; lga: string | null; areaHa: number | null } }[] = [];
    try {
      props = found.length ? x.land.properties(found).features : [];
    } catch {
      props = [];
    }
    const address = x.addresses.atProperties(props.map((p) => p.properties.pfi), 1);
    layers.push({ name: 'neighbours', section, title: `Neighbouring properties (within ${NEIGHBOUR_M} m of the AOI)`, kind: 'polygon', fields: [f('prop_pfi', 'Vicmap property PFI', 'C', 20), f('propnum', 'property number', 'C', 30), f('address', 'address (Vicmap Address)', 'C', 120), f('area_ha', 'whole property area, hectares', 'N', 12, 2), f('council', 'council', 'C', 40)], features: props.map((p) => ({ geometry: p.geometry as Geom, values: { prop_pfi: p.properties.pfi, propnum: p.properties.propnum ?? '', address: address[p.properties.pfi]?.[0] ?? '', area_ha: round2(p.properties.areaHa ?? 0), council: p.properties.lga ?? '' } })) });
  }
  if (x.wants('site_summary')) {
    const model = x.settings.turbine;
    const s = spacingOf(model);
    const houses = x.dwellings.filter((d) => d.class === 'house' || d.class === 'unverified');
    const real = x.project?.layout ?? null;
    const turbineRows: [string, string, string | number][] = real
      ? [
          ['Turbines', 'Layout', ACCIONA_LAYOUT_NAME],
          ['Turbines', 'Turbines', x.turbines.length],
          ['Turbines', 'Turbines inside the AOI outline', real.inside],
          ['Turbines', 'Capacity (MW)', real.mw ?? ''],
          ['Turbines', 'Model', real.model.model],
          ...(real.sizeKnown ? ([['Turbines', 'Rotor diameter (m)', real.model.rotorM], ['Turbines', 'Hub height (m)', real.model.hubM], ['Turbines', 'Tip height above ground (m)', real.model.hubM + real.model.rotorM / 2]] as [string, string, number][]) : []),
        ]
      : [
          ['Turbines', 'Turbines', x.turbines.length],
          ['Turbines', 'Capacity (MW)', round2(capacityMw(x.turbines.length, model))],
          ['Turbines', 'Model', model.model],
          ['Turbines', 'Rating (MW)', model.ratingMw],
          ['Turbines', 'Rotor diameter (m)', model.rotorM],
          ['Turbines', 'Hub height (m)', model.hubM],
          ['Turbines', 'Tip height above ground (m)', model.hubM + model.rotorM / 2],
          ['Turbines', 'Spacing along the wind (m)', s.alongM],
          ['Turbines', 'Spacing across the wind (m)', s.acrossM],
        ];
    const rows: [string, string, string | number][] = [
      ['Site', 'AOI', x.meta.aoiName],
      ...(x.project ? ([['Site', 'ACCIONA project', x.project.words]] as [string, string, string][]) : []),
      ['Site', 'Variation and version', `${x.meta.variationName}, version ${x.meta.version}`],
      ['Site', 'Area (ha)', round2(x.meta.areaHa)],
      ['Site', 'Properties', x.meta.properties],
      ['Site', 'Gaps joined up to (m)', text(x.gapJoinM)],
      ...turbineRows,
      ['Turbines', 'Main wind direction (degrees from)', x.settings.wind.fromDeg],
      ['Land', 'Available land (ha)', x.landResult ? round2(x.landResult.availableHa) : ''],
      ['Land', 'Available land (% of the site)', x.landResult && x.landResult.boundaryHa ? round2((100 * x.landResult.availableHa) / x.landResult.boundaryHa) : ''],
      ...LAND_RULE_KEYS.filter((k) => x.settings.rules[k].on && (x.landResult?.rules.find((r) => r.key === k)?.excludedHa ?? 0) > 0).map((k): [string, string, string | number] => ['Land taken (rules overlap)', `${RULE_INFO[k].name} (ha)`, round2(x.landResult?.rules.find((r) => r.key === k)?.excludedHa ?? 0)]),
      ['Dwellings', 'Houses inside the site', houses.filter((d) => d.internal).length],
      ['Dwellings', 'Houses nearby', houses.filter((d) => !d.internal).length],
      ['Dwellings', 'Not checked yet', houses.filter((d) => d.class === 'unverified').length],
      ['Dwellings', 'Setback inside (m)', text(x.setbacks.internalM)],
      ['Dwellings', 'Setback nearby (m)', text(x.setbacks.externalM)],
      ['Wetlands', `Wetlands ${withinWords(BROLGA_REACH_M)}`, x.wetlands.length],
      ['Wetlands', 'Breeding wetlands (recorded or answered)', x.wetlands.filter((w) => w.answer === 'breeding').length],
      ['Wetlands', 'Wetlands a person has checked', x.wetlands.filter((w) => w.checked).length],
      ['Note', 'Status', 'Preliminary prospecting information only'],
    ];
    layers.push({ name: 'site_summary', section, title: 'The site in numbers, with the assumptions behind them', kind: 'table', fields: [f('group', 'group', 'C', 40), f('item', 'what', 'C', 80), f('value', 'value', 'C', 120)], features: rows.map(([group, item, value]) => ({ geometry: null, values: { group, item, value } })) });
  }
  return { section, headline: [`${x.meta.properties} properties · ${Math.round(x.meta.areaHa).toLocaleString('en-AU')} ha`], layers };
}

/** The wind rose in use, as a table. */
export function windPart(settings: TurbineSettings): ExportPart {
  const rose = settings.wind.rose as { sourceName?: string; heightM?: number | null; period?: string | null; sectors?: { deg: number; pct: number }[] } | null | undefined;
  const from = [rose?.sourceName, rose?.heightM ? `${rose.heightM} m` : '', rose?.period].filter(Boolean).join(', ');
  return {
    section: 'Wind',
    headline: [`Main wind direction: from ${Math.round(settings.wind.fromDeg)}°${from ? ` (${from})` : ''}`],
    layers: [{ name: 'wind_rose', section: 'Wind', title: 'Wind rose: share of time from each direction', kind: 'table', fields: [f('from_deg', 'direction the wind comes from, degrees', 'N', 6), f('share_pct', 'share of time, percent', 'N', 8, 2), f('source', 'source', 'C', 120)], features: (rose?.sectors ?? []).map((s) => ({ geometry: null, values: { from_deg: s.deg, share_pct: s.pct, source: from } })) }],
  };
}
