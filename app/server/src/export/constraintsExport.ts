// "Turbine constraints" (owner, 24 Nov 2026): one export part with the available land and only what took land from it:
// the land each such rule takes inside the AOI, its distance around the things that make it, and those things (the house
// points and circles, wetlands, watercourses, roads, lines, ... that reach the AOI). Rules that are off or take nothing,
// and things too far away to matter, are left out. File names: land_ (the answer), limit_ (what a rule takes inside the
// AOI), buffer_ (its whole distance), source_ (what makes it). Preliminary prospecting only.
import { circleRing, type MultiPolygon, type Polygon } from '@webgis/geometry/dwellings';
import { joinPieces, reachingFeatures, ruleBuffer, type LandResult, type RuleSourceFeature } from '@webgis/geometry/land';
import { INDEXED_RULE_KEYS, LAND_RULE_KEYS, RULE_INFO, existingSize, ruleDistance, ruleLabel, terrainLimits, type IndexedRuleKey, type LandRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import { wetlandKey, type EffectiveWetland } from '@webgis/geometry/wetlands';
import { validPolygonal } from '../validity.ts';
import type { ExportLayer, ExportPart, Geom } from './aoiExport.ts';
import { FIELD_WORDS, POINT_FIELDS, dwellingValues } from './dwellingsExport.ts';

/** The app's own colours ("Show available land constraints"). */
const COLORS: Record<LandRuleKey, string> = {
  dwellings: '#e8590c', wetlands: '#1c7ed6', watercourses: '#22b8cf', transmission: '#f5c400', roads: '#868e96', airports: '#ae3ec9', planning: '#e64980', vegetation: '#2b8a3e',
  telecom: '#4c6ef5', heritage: '#a0522d', edge: '#12b886', keepOuts: '#c2255c', existingTurbines: '#343a40', terrain: '#7c5c2e', brolgaGoldenPlains: '#5f3dc4', brolgaWillatook: '#845ef7', brolgaFlocking: '#d6336c',
};
/** File name part for a rule. */
const STEM: Record<LandRuleKey, string> = {
  dwellings: 'houses', wetlands: 'wetlands', watercourses: 'watercourses', transmission: 'transmission_lines', roads: 'roads', airports: 'airports', planning: 'planning', vegetation: 'native_vegetation',
  telecom: 'telecom', heritage: 'heritage', edge: 'site_edge', keepOuts: 'keep_outs', existingTurbines: 'existing_turbines_spacing', terrain: 'steep_ground', brolgaGoldenPlains: 'brolga_golden_plains', brolgaWillatook: 'brolga_willatook', brolgaFlocking: 'brolga_flocking',
};

type Dwelling = Parameters<typeof dwellingValues>[0];
const SECTION = 'Turbine constraints';
const round2 = (v: number): number => Math.round(v * 100) / 100;
const field = (name: string, words: string, type: 'C' | 'N' = 'C', length = 60, decimals?: number) => ({ name, words, type, length, ...(decimals !== undefined ? { decimals } : {}) });
const polygonal = (g: MultiPolygon): Geom => validPolygonal(g) as Geom;
const words = (v: number): string => `${Math.round(v).toLocaleString('en-AU')} ha`;

/** A rule's distance in words for the table ("200 m", "each house's own setback"). */
function distanceWords(key: LandRuleKey, rules: RuleSettings): string {
  if (key === 'dwellings') return "each house's own setback";
  if (key === 'wetlands') return 'each wetland’s own setback';
  if (key === 'terrain') return `over ${terrainLimits(rules).slopePct}% slope or ${terrainLimits(rules).valleyM} m dips`;
  if (key === 'existingTurbines') {
    const s = existingSize(rules);
    return `${s.alongD} × ${s.acrossD} rotor diameters along × across the wind${s.building ? '' : ', operating only'}`;
  }
  return RULE_INFO[key].hasDistance ? `${ruleDistance(rules, key)} m` : 'as drawn';
}

export interface ConstraintsInput {
  boundary: Polygon | MultiPolygon | null;
  rules: RuleSettings;
  land: LandResult | null;
  sources: Partial<Record<IndexedRuleKey, RuleSourceFeature[]>>;
  wetlands: readonly EffectiveWetland[];
  /** Brolga breeding records the wetland answers may rest on. */
  breeding: readonly RuleSourceFeature[];
  dwellings: readonly Dwelling[];
  dwellingInput: Parameters<typeof dwellingValues>[1];
  keepOuts: readonly { id: string; geometry: unknown; note?: string }[];
  /** Sources that could not be read on this computer. */
  unread: readonly string[];
}

/** Features within the box of the AOI grown by the rule's distance (the index answers by bigger boxes). */
function nearby(features: readonly RuleSourceFeature[], boundary: Polygon | MultiPolygon, m: number): RuleSourceFeature[] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const each = (c: unknown, f: (x: number, y: number) => void): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number') f(c[0], c[1] as number);
    else c.forEach((x) => each(x, f));
  };
  each(boundary.coordinates, (x, y) => {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  });
  const dy = (m + 50) / 110_500;
  const dx = dy / Math.cos((((s + n) / 2) * Math.PI) / 180);
  return features.filter((f) => {
    let [fw, fs, fe, fn] = [Infinity, Infinity, -Infinity, -Infinity];
    each(f.g?.coordinates, (x, y) => {
      fw = Math.min(fw, x);
      fs = Math.min(fs, y);
      fe = Math.max(fe, x);
      fn = Math.max(fn, y);
    });
    return fw <= e + dx && fe >= w - dx && fs <= n + dy && fn >= s - dy;
  });
}

/** Houses whose setback circle takes land inside the AOI. */
function reachingHouses(dwellings: readonly Dwelling[], boundary: Polygon | MultiPolygon): string[] {
  const byRadius = new Map<number, RuleSourceFeature[]>();
  for (const d of dwellings) if (d.radiusM > 0) byRadius.set(d.radiusM, [...(byRadius.get(d.radiusM) ?? []), { id: d.key, g: { type: 'Point', coordinates: [d.lon, d.lat] } } as RuleSourceFeature]);
  return [...byRadius].flatMap(([m, list]) => reachingFeatures(list, m, boundary).map((r) => r.id));
}

/** The things that make a rule, as point / line / polygon layers; the index's pieces of one thing are put back together. */
function sourceLayers(key: IndexedRuleKey, features: readonly RuleSourceFeature[], distance: number): ExportLayer[] {
  const groups = new Map<string, { points: number[][]; lines: number[][][]; polygons: Polygon[]; a: Record<string, unknown> }>();
  for (const f of features) {
    const id = wetlandKey(f.id);
    const g = groups.get(id) ?? { points: [], lines: [], polygons: [], a: {} };
    groups.set(id, g);
    Object.assign(g.a, f.a ?? {});
    const c = f.g?.coordinates as never;
    switch (f.g?.type) {
      case 'Point': g.points.push(c); break;
      case 'MultiPoint': g.points.push(...(c as number[][])); break;
      case 'LineString': g.lines.push(c); break;
      case 'MultiLineString': g.lines.push(...(c as number[][][])); break;
      case 'Polygon': g.polygons.push({ type: 'Polygon', coordinates: c }); break;
      case 'MultiPolygon': g.polygons.push(...(c as number[][][][]).map((coordinates) => ({ type: 'Polygon' as const, coordinates }))); break;
    }
  }
  const fields = [field('id', 'source layer and feature', 'C', 60), field('name', 'name or category, where the data has one', 'C', 120), field('kv', 'voltage, kV (transmission lines)', 'N', 8), field('rule', 'land rule', 'C', 60), field('dist_m', 'distance the rule keeps, metres', 'N', 8)];
  const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
  const values = (id: string, a: Record<string, unknown>) => ({ id, name: text(a.name ?? a.overlay_name ?? a.evc_name ?? a.status ?? a.site_name ?? a.overlay_prefix), kv: typeof a.kv === 'number' ? a.kv : '', rule: RULE_INFO[key].name, dist_m: distance });
  const layer = (kind: 'point' | 'line' | 'polygon', all: ExportLayer['features']): ExportLayer => ({ name: `source_${STEM[key]}${kind === 'polygon' ? '_areas' : `_${kind}s`}`, section: SECTION, title: `${RULE_INFO[key].name}: the ${kind === 'polygon' ? 'areas' : `${kind}s`} that take land`, kind, fields, features: all, color: COLORS[key], legend: RULE_INFO[key].name });
  const points: ExportLayer['features'] = [];
  const lines: ExportLayer['features'] = [];
  const polygons: ExportLayer['features'] = [];
  for (const [id, g] of groups) {
    for (const p of g.points) points.push({ geometry: { type: 'Point', coordinates: p } as Geom, values: values(id, g.a) });
    if (g.lines.length) lines.push({ geometry: (g.lines.length === 1 ? { type: 'LineString', coordinates: g.lines[0] } : { type: 'MultiLineString', coordinates: g.lines }) as Geom, values: values(id, g.a) });
    if (g.polygons.length) {
      const whole = joinPieces(g.polygons);
      if (whole) polygons.push({ geometry: polygonal(whole), values: values(id, g.a) });
    }
  }
  return [layer('point', points), layer('line', lines), layer('polygon', polygons)].filter((l) => l.features.length);
}

export function constraintsPart(x: ConstraintsInput): ExportPart {
  const { boundary, rules, land } = x;
  const layers: ExportLayer[] = [];
  const state = new Map((land?.rules ?? []).map((r) => [r.key, r]));
  /** On, and taking land inside the AOI. */
  const on = LAND_RULE_KEYS.filter((k) => rules[k]?.on && (state.get(k)?.excludedHa ?? 0) > 0);
  const takes = (k: LandRuleKey): boolean => on.includes(k);
  const areaFields = [field('rule', 'land rule', 'C', 60), field('distance', 'distance it keeps', 'C', 60), field('area_ha', 'area, hectares', 'N', 12, 2)];

  // The answer.
  const free = land?.available ?? null;
  layers.push({ name: 'land_available', section: SECTION, title: 'Available land (the AOI minus every rule that is on)', kind: 'polygon', fields: [field('area_ha', 'area, hectares', 'N', 12, 2)], features: free ? [{ geometry: polygonal(free), values: { area_ha: round2(land!.availableHa) } }] : [], color: '#2f9e44', legend: `Available land: ${words(land?.availableHa ?? 0)}` });
  // What each rule takes inside the AOI: all in one layer, and each on its own.
  const limits: { key: LandRuleKey; feature: ExportLayer['features'][number] }[] = [];
  for (const key of on) {
    const shape = land?.exclusion(key);
    if (shape?.coordinates.length) limits.push({ key, feature: { geometry: polygonal(shape), values: { rule: RULE_INFO[key].name, distance: distanceWords(key, rules), area_ha: round2(state.get(key)?.excludedHa ?? 0) } } });
  }
  layers.push({ name: 'limits_all', section: SECTION, title: 'Land taken inside the AOI, one area per rule (they overlap)', kind: 'polygon', fields: areaFields, features: limits.map((l) => l.feature), color: '#e8590c' });
  for (const { key, feature } of limits) layers.push({ name: `limit_${STEM[key]}`, section: SECTION, title: `${RULE_INFO[key].name}: land it takes inside the AOI`, kind: 'polygon', fields: areaFields, features: [feature], color: COLORS[key], legend: `${RULE_INFO[key].name}: takes ${words(state.get(key)?.excludedHa ?? 0)} (${distanceWords(key, rules)})` });

  if (boundary) {
    if (takes('edge')) layers.push({ name: 'aoi_outline', section: SECTION, title: 'AOI outline (the site edge is measured from it)', kind: 'polygon', fields: [field('area_ha', 'area, hectares', 'N', 12, 2)], features: [{ geometry: boundary as Geom, values: { area_ha: round2(land?.boundaryHa ?? 0) } }], color: '#111111', legend: `AOI outline: ${words(land?.boundaryHa ?? 0)}` });
    // Houses whose circle takes land.
    if (takes('dwellings')) {
      const reach = new Set(reachingHouses(x.dwellings, boundary));
      const circles = x.dwellings.filter((d) => d.radiusM > 0 && reach.has(d.key));
      layers.push({ name: 'source_houses_points', section: SECTION, title: 'Dwellings whose setback takes land', kind: 'point', fields: POINT_FIELDS.map((p) => ({ ...p, words: FIELD_WORDS[p.name] ?? '' })), features: circles.map((d) => ({ geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, values: dwellingValues(d, x.dwellingInput) })), color: COLORS.dwellings, legend: 'Dwellings' });
      layers.push({ name: 'buffer_houses', section: SECTION, title: 'Their setback circles, whole', kind: 'polygon', fields: [field('id', 'dwelling id', 'C', 40), field('type', 'House / Not checked / ...', 'C', 16), field('setback_m', 'setback, metres', 'N', 8)], features: circles.map((d) => ({ geometry: { type: 'Polygon', coordinates: [circleRing(d.lon, d.lat, d.radiusM) as number[][]] }, values: { id: d.record?.id ?? d.key, type: dwellingValues(d, x.dwellingInput).type!, setback_m: d.radiusM } })), color: COLORS.dwellings, legend: 'House setbacks' });
    }
    // Wetlands: each with its answer; the buffers by distance; the records behind the breeding ones; the corridors.
    if (takes('wetlands')) {
      const used = x.wetlands.filter((w) => w.answer !== 'not-wetland' && w.canAffect && reachingFeatures(w.parts.map((p, i) => ({ id: `${w.key}:${i}`, g: p }) as RuleSourceFeature), w.setbackM, boundary).length > 0);
      layers.push({ name: 'source_wetlands_areas', section: SECTION, title: 'Wetlands whose setback takes land', kind: 'polygon', fields: [field('key', 'wetland id', 'C', 30), field('family', 'source family', 'C', 16), field('answer', 'wetland / possible-breeding / breeding', 'C', 20), field('checked', 'Yes when a person answered', 'C', 3), field('setback_m', 'setback, metres', 'N', 6), field('area_ha', 'area, hectares', 'N', 10, 2), field('basis', 'why it has that distance', 'C', 120)], features: used.map((w) => ({ geometry: polygonal(joinPieces(w.parts) ?? { type: 'MultiPolygon', coordinates: w.parts.map((p) => p.coordinates) }), values: { key: w.key, family: w.family, answer: w.answer, checked: w.checked ? 'Yes' : 'No', setback_m: w.setbackM, area_ha: round2(w.areaHa), basis: w.basis } })), color: COLORS.wetlands, legend: 'Wetlands' });
      const byDistance = new Map<number, RuleSourceFeature[]>();
      for (const w of used) if (w.setbackM > 0) byDistance.set(w.setbackM, [...(byDistance.get(w.setbackM) ?? []), ...w.parts.map((p, i) => ({ id: `${w.key}:${i}`, g: p }) as RuleSourceFeature)]);
      layers.push({ name: 'buffer_wetlands', section: SECTION, title: 'Their setbacks, one area per distance', kind: 'polygon', fields: [field('setback_m', 'setback, metres', 'N', 6)], features: [...byDistance].sort((a, b) => b[0] - a[0]).flatMap(([m, list]) => { const g = ruleBuffer(list, m, boundary); return g ? [{ geometry: polygonal(g), values: { setback_m: m } }] : []; }), color: COLORS.wetlands, legend: `Wetland setbacks: ${[...byDistance.keys()].sort((a, b) => a - b).map((m) => `${m} m`).join(', ')}` });
      const near = new Set(used.flatMap((w) => [w.key, ...w.homeOf]));
      const usedRecords = new Set(x.wetlands.filter((w) => near.has(w.key) && !w.checked && w.answer === 'breeding' && w.suggested).map((w) => w.suggested!.recordId));
      const corridors = land?.corridors() ?? null;
      layers.push({ name: 'limit_brolga_corridors', section: SECTION, title: 'Brolga movement corridors inside the AOI (part of the wetlands rule)', kind: 'polygon', fields: [field('rule', 'what it is', 'C', 40)], features: corridors ? [{ geometry: polygonal(corridors), values: { rule: 'Brolga movement corridor' } }] : [], color: '#b35c00', legend: 'Brolga movement corridors' });
      layers.push({ name: 'source_brolga_breeding_records', section: SECTION, title: 'Brolga breeding records that make one of these a breeding wetland', kind: 'point', fields: [field('id', 'record id', 'C', 30), field('year', 'year', 'N', 4), field('acc_m', 'stated accuracy, m', 'N', 8)], features: x.breeding.filter((r) => r.g?.type === 'Point' && usedRecords.has(r.id)).map((r) => ({ geometry: r.g as Geom, values: { id: r.id, year: typeof r.a?.year === 'number' ? r.a.year : '', acc_m: typeof r.a?.accM === 'number' ? r.a.accM : '' } })), color: '#ff1493', legend: 'Brolga breeding records' });
    }
    // Every other rule with its own shapes: what makes it, and its whole distance.
    for (const key of INDEXED_RULE_KEYS) {
      if (key === 'wetlands' || !takes(key)) continue;
      const m = ruleDistance(rules, key);
      const features = reachingFeatures(nearby(x.sources[key] ?? [], boundary, m), m, boundary);
      if (!features.length) continue;
      layers.push(...sourceLayers(key, features, m));
      const whole = m > 0 ? ruleBuffer(features, m, boundary) : null;
      if (whole) layers.push({ name: `buffer_${STEM[key]}`, section: SECTION, title: `${RULE_INFO[key].name}: ${m} m around them`, kind: 'polygon', fields: [field('rule', 'land rule', 'C', 60), field('dist_m', 'distance, metres', 'N', 8)], features: [{ geometry: polygonal(whole), values: { rule: RULE_INFO[key].name, dist_m: m } }], color: COLORS[key], legend: `${RULE_INFO[key].name}: ${m} m around them` });
    }
    if (takes('keepOuts'))
      layers.push({ name: 'source_keep_outs_areas', section: SECTION, title: 'Keep-out areas', kind: 'polygon', fields: [field('id', 'keep-out id', 'C', 40), field('note', 'note', 'C', 254)], features: x.keepOuts.map((k) => ({ geometry: k.geometry as Geom, values: { id: k.id, note: k.note ?? '' } })), color: COLORS.keepOuts, legend: 'Keep-out areas' });
  }

  // Each of these rules in a table.
  layers.push({
    name: 'land_rules',
    section: SECTION,
    title: 'The rules that take land: distance and hectares',
    kind: 'table',
    fields: [field('rule', 'land rule', 'C', 60), field('distance', 'distance it keeps', 'C', 60), field('taken_ha', 'land it takes inside the AOI, hectares (rules overlap)', 'N', 12, 2), field('words', 'the rule in words', 'C', 120)],
    features: on.map((key) => ({ geometry: null, values: { rule: RULE_INFO[key].name, distance: distanceWords(key, rules), taken_ha: round2(state.get(key)?.excludedHa ?? 0), words: key === 'dwellings' ? 'Within the setback of a house' : key === 'wetlands' ? 'Within the setback of a wetland' : ruleLabel(key, ruleDistance(rules, key)) } })),
  });
  return {
    section: SECTION,
    headline: [
      land ? `${Math.round(land.availableHa).toLocaleString('en-AU')} ha available of ${Math.round(land.boundaryHa).toLocaleString('en-AU')} ha` : 'Not worked out (no boundary)',
      `${on.length} rules take land`,
      ...(x.unread.length ? [`left out, not readable here: ${x.unread.join(', ')}`] : []),
    ],
    layers,
  };
}
