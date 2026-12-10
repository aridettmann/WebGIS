// GET /api/aois/:id/export?what=…&formats=…&scope=variation|all&vid=…&owners=0|1 -> one zip (aoiExport.ts), and the
// AOI file: GET /api/aois/:id/aoi-file?owners=0|1 (a portable copy of the AOI's versions) and POST /api/aoi-files
// (?dryRun=1 for the preview) which creates a NEW AOI from such a file, never overwriting one.
// Everything is worked out from the stored versions and the local indexes; nothing is written except a new AOI.
import { ELEVATION_FILE, sampleTerrain, type SampledTerrain } from '../terrainRoutes.ts';
import { openGrid, valueAt } from '../valueGrid.ts';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { DEFAULT_SETBACKS, circleRing, deriveDwellings, normaliseDwellings, type Candidate, type MultiPolygon, type Polygon } from '@webgis/geometry/dwellings';
import { deriveLand, joinPieces, ruleSourceBox, type RuleSourceFeature } from '@webgis/geometry/land';
import { normaliseRunwayChoices } from '@webgis/geometry/runways';
import { normaliseRoutes, normaliseSubstations, routeLengthKm } from '@webgis/geometry/grid';
import { BUFFER_M, layoutShapes } from '@webgis/geometry/substationLayout';
import { normaliseNextSteps, normaliseNotes } from '@webgis/geometry/nextsteps';
import { BROLGA_REACH_M, CATEGORY_RULE_LAYERS, INDEXED_RULE_KEYS, RULE_INFO, existingSize, isCategoryRule, ruleDistance, ruleKeepsOut, withinWords, type IndexedRuleKey, type SourceKey } from '@webgis/geometry/rules';
import { ACCIONA_PLAN, readTrackPlans } from '@webgis/geometry/accessTrackPlans';
import { tracksPart } from './tracksPart.ts';
import { capacityMw, normaliseKeepOuts, normaliseTurbineSettings, normaliseTurbines, spacingEllipse, spacingOf } from '@webgis/geometry/turbines';
import { activeLayout, readLayouts } from '@webgis/geometry/turbineLayouts';
import { ACCIONA_LAYOUT_NAME, insideWords, machineOf, machineWords, projectBadge, projectFor, projectLayout, readProjectLink, sourceWords, type AccionaProject } from '@webgis/geometry/accionaProjects';
import type { AccionaProjects } from '../accionaProjects.ts';
import { EXISTING_SEARCH_M, EXISTING_TURBINES_LAYER, existingNear, existingSpacings, otherProjects } from '@webgis/geometry/existingTurbines';
import type { RefFeature } from '@webgis/geometry/reference';
import { WETLAND_SEARCH_M, drawnWetlandSources, effectiveWetlands, normaliseWetlands, wetlandCorridors, wetlandKey, wetlandSetbacks } from '@webgis/geometry/wetlands';
import type { AddressIndex } from '../addressIndex.ts';
import type { AoiStore } from '../aoiStore.ts';
import type { FaunaIndex } from '../faunaIndex.ts';
import type { DwellingIndex } from '../dwellingIndex.ts';
import { ApiError, badRequest, checkId } from '../errors.ts';
import { readJson, writeJsonAtomic } from '../files.ts';
import type { LandIndex } from '../landIndex.ts';
import type { LandRulesIndex } from '../landRulesIndex.ts';
import { stateRuleData } from '../stateIndexes.ts';
import type { LandownerExports } from '../landowners/landownerRoutes.ts';
import type { ReferenceSources } from '../referenceSources.ts';
import { aoiEpsg, crsText, readEpsg, zoneOf } from '@webgis/geometry/crs';
import { EXPORT_FORMATS, exportFiles, exportReadme, safeStem, type ExportFormat, type ExportMeta, type ExportPart, type Geom, type MgaZone } from './aoiExport.ts';
import { FIELD_WORDS, POINT_FIELDS, dwellingValues, mgaZone } from './dwellingsExport.ts';
import { aroundPart, dwellingTurbines, existingGrid, sitePart, windPart } from './aroundExport.ts';
import { constraintsPart } from './constraintsExport.ts';
import { keepsFiles, keepsLayer, partsOf, wantedItems, type ExportItemId, type PartKey } from './exportItems.ts';
import { zip } from './zip.ts';
import { validPolygonal } from '../validity.ts';
import { privateTarget, readPrivateStatesSync } from '../privateStates.ts';

type Json = Record<string, unknown>;
type Version = Json & { version: number; pieces?: Json[]; derived?: { boundary?: Polygon | MultiPolygon; areaHa?: number; propertyCount?: number }; settings?: Json };

const n = (v: number): string => v.toLocaleString('en-AU');
const ha = (v: number): string => `${n(Math.round(v))} ha`;
const f = (name: string, words: string, type: 'C' | 'N' = 'C', length = 60, decimals?: number) => ({ name, words, type, length, ...(decimals !== undefined ? { decimals } : {}) });

function bboxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of g.type === 'Polygon' ? g.coordinates : g.coordinates.flat())
    for (const p of ring) {
      b[0] = Math.min(b[0], p[0]!);
      b[1] = Math.min(b[1], p[1]!);
      b[2] = Math.max(b[2], p[0]!);
      b[3] = Math.max(b[3], p[1]!);
    }
  return b;
}
const centreLon = (g: Polygon | MultiPolygon): number => {
  const b = bboxOf(g);
  return (b[0] + b[2]) / 2;
};

/** The real ACCIONA project an AOI is linked to; `data` null when this computer's RenewMap file does not have it. */
interface LinkedProject {
  data: AccionaProject | null;
  words: string;
  asLayout: boolean;
}

export interface ExportDeps {
  store: AoiStore;
  land: LandIndex;
  dwellings: DwellingIndex;
  landRules: LandRulesIndex;
  references: ReferenceSources;
  /** ACCIONA's own projects in this computer's RenewMap file (accionaProjects.ts). */
  acciona: AccionaProjects;
  landowners: LandownerExports;
  addresses: AddressIndex;
  fauna: FaunaIndex;
  user: string;
  sharedDataDir: string;
  /** For the terrain rule (Steep ground or valley): where the elevation and wind value grids are. */
  tilesDir?: string;
  catalogPath?: string;
  /** Where private states are looked up (privateStates.ts): an AOI file opened in one goes into its own store. */
  localDataDir?: string;
}

export function registerAoiExportRoutes(app: FastifyInstance, deps: ExportDeps): void {
  const { store, land, dwellings, landRules, references, landowners, addresses, fauna, user } = deps;

  const rulesIn = (key: SourceKey, box: [number, number, number, number] | null): RuleSourceFeature[] => {
    if (!box || !landRules.available()) return [];
    try {
      return (JSON.parse(landRules.inBoxJson(key, box)) as { features: RuleSourceFeature[] }).features;
    } catch {
      return [];
    }
  };

  /** `project`: a linked AOI's project, its status line, and whether its RenewMap turbines are the layout to export. */
  async function partsFor(id: string, vid: string, version: Version, items: ReadonlySet<ExportItemId>, meta: { aoiName: string; variationName: string; owners: boolean; project: LinkedProject | null }): Promise<ExportPart[]> {
    const what = partsOf(items);
    const wants = (layer: string): boolean => (['layout', 'dwellings', 'turbines', 'wetlands', 'site', 'around'] as PartKey[]).some((p) => keepsLayer(items, p, layer));
    const parts: ExportPart[] = [];
    const keys: PartKey[] = [];
    const boundary = version.derived?.boundary ?? null;
    const pieces = (version.pieces ?? []) as Json[];
    // In a state with its own rule data (Queensland) the rules read as the app reads them (rules.ts STATE_RULES_VERSION).
    const aoiState = await store.readAoi(id).then((a) => (typeof a.state === 'string' && a.state !== 'vic' ? a.state : null), () => null);
    const settings = normaliseTurbineSettings(version.settings, deps.catalogPath ? stateRuleData(deps.catalogPath, aoiState) : true);
    const real = meta.project?.asLayout && meta.project.data ? meta.project.data : null;
    const realLayout = real ? projectLayout(real, boundary as never, settings.turbine) : null;
    const turbines = realLayout?.turbines ?? normaliseTurbines(version.turbines);
    const wantsLand = what.has('turbines') || what.has('wetlands') || what.has('constraints') || items.has('summary');
    // Effective dwellings (for the Dwellings part and the houses rule of the free land).
    let effective: ReturnType<typeof deriveDwellings> = [];
    if (boundary && (what.has('dwellings') || wantsLand)) {
      const b = bboxOf(boundary);
      let candidates: Candidate[] = [];
      try {
        candidates = dwellings.inBox([b[0] - 0.03, b[1] - 0.03, b[2] + 0.03, b[3] + 0.03]).candidates as unknown as Candidate[];
      } catch {
        candidates = [];
      }
      const sb = (version.settings?.setbacks ?? {}) as { internalM?: number; externalM?: number };
      effective = deriveDwellings(boundary, candidates, normaliseDwellings(version.dwellings), { internalM: typeof sb.internalM === 'number' ? sb.internalM : DEFAULT_SETBACKS.internalM, externalM: typeof sb.externalM === 'number' ? sb.externalM : DEFAULT_SETBACKS.externalM });
    }

    if (what.has('layout')) {
      keys.push('layout');
      const pfis = [...new Set(pieces.filter((p) => typeof p.pfi === 'string').map((p) => String(p.pfi)))];
      let props: { id: string; properties: { pfi: string; areaHa: number | null; propnum: string | null; lga: string | null }; geometry: unknown }[] = [];
      try {
        props = pfis.length && items.has('properties') ? land.properties(pfis).features : [];
      } catch {
        props = [];
      }
      const other = pieces.filter((p) => p.geometry && typeof p.geometry === 'object');
      parts.push({
        section: 'Layout',
        headline: [`${n(version.derived?.propertyCount ?? pfis.length)} properties · ${ha(version.derived?.areaHa ?? 0)}`],
        layers: [
          { name: 'aoi_boundary', section: 'Layout', title: 'AOI boundary', kind: 'polygon', fields: [f('aoi', 'AOI name', 'C', 80), f('variation', 'variation name', 'C', 80), f('version', 'version exported', 'N', 6), f('area_ha', 'area, hectares', 'N', 12, 2)], features: boundary ? [{ geometry: boundary as Geom, values: { aoi: meta.aoiName, variation: meta.variationName, version: version.version, area_ha: Math.round((version.derived?.areaHa ?? 0) * 100) / 100 } }] : [] },
          { name: 'properties', section: 'Layout', title: 'Properties', kind: 'polygon', fields: [f('prop_pfi', 'Vicmap property PFI', 'C', 20), f('propnum', 'property number', 'C', 30), f('area_ha', 'whole property area, hectares', 'N', 12, 2), f('lga', 'council', 'C', 40)], features: props.map((p) => ({ geometry: p.geometry as Geom, values: { prop_pfi: p.properties.pfi, propnum: p.properties.propnum ?? '', area_ha: Math.round((p.properties.areaHa ?? 0) * 100) / 100, lga: p.properties.lga ?? '' } })) },
          { name: 'other_land', section: 'Layout', title: 'Other land (drawn areas, split parts)', kind: 'polygon', fields: [f('id', 'piece id', 'C', 40), f('kind', 'drawn area / split property / other', 'C', 20)], features: other.map((p) => ({ geometry: p.geometry as Geom, values: { id: String(p.id ?? p.pfi ?? ''), kind: String(p.kind ?? '') } })) },
        ],
      });
    }

    if (what.has('dwellings')) {
      keys.push('dwellings');
      const input = { aoiName: meta.aoiName, variationName: meta.variationName, version: version.version, options: { scope: 'all' as const, circles: true, notes: false } };
      const houses = effective.filter((d) => d.class === 'house' || d.class === 'unverified');
      parts.push({
        section: 'Dwellings',
        headline: [`${n(houses.filter((d) => d.internal).length)} inside · ${n(houses.filter((d) => !d.internal).length)} nearby · ${n(effective.filter((d) => d.class === 'unverified').length)} not checked yet`],
        layers: [
          { name: 'dwellings_points', section: 'Dwellings', title: 'Dwellings (checked and not checked)', kind: 'point', fields: POINT_FIELDS.map((x) => ({ ...x, words: FIELD_WORDS[x.name] ?? '' })), features: effective.map((d) => ({ geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, values: dwellingValues(d, input) })) },
          { name: 'dwelling_setbacks', section: 'Dwellings', title: 'Setback circles', kind: 'polygon', fields: [f('id', 'dwelling id', 'C', 40), f('type', 'House / Shed / Other / Not checked', 'C', 16), f('setback_m', 'setback, metres', 'N', 8)], features: effective.filter((d) => d.radiusM > 0).map((d) => ({ geometry: { type: 'Polygon', coordinates: [circleRing(d.lon, d.lat, d.radiusM) as number[][]] }, values: { id: d.record?.id ?? d.key, type: dwellingValues(d, input).type!, setback_m: d.radiusM } })) },
          ...(wants('dwellings_turbines') ? [dwellingTurbines(effective, turbines)] : []),
        ],
      });
    }

    // Land rule shapes near the AOI (the free land, wetlands and Brolga parts).
    const sources: Partial<Record<IndexedRuleKey, RuleSourceFeature[]>> = {};
    let unread: string[] = [];
    let wetEffective: ReturnType<typeof effectiveWetlands> = [];
    let breeding: RuleSourceFeature[] = [];
    if (boundary && wantsLand) {
      const rules = settings.rules;
      for (const key of INDEXED_RULE_KEYS) {
        const box = ruleSourceBox(boundary, Math.max(1000, key === 'wetlands' ? WETLAND_SEARCH_M : 0, ruleDistance(rules, key), RULE_INFO[key].defaultM));
        if (isCategoryRule(key)) {
          if (!rules[key].on || !box) continue;
          try {
            const all = CATEGORY_RULE_LAYERS[key].flatMap(({ layerId }) => references.inBox(layerId, box).map((x) => ({ ...x, a: { ...x.a, layer: layerId } })) as RuleSourceFeature[]);
            // Another state's category shapes come from its own land rules index (Queensland), each naming its layer.
            all.push(...rulesIn(key, box));
            sources[key] = all.filter((x) => ruleKeepsOut(key, rules[key], x));
          } catch {
            unread.push(RULE_INFO[key].name);
          }
          continue;
        }
        sources[key] = rulesIn(key, box);
      }
      if (!landRules.available()) unread = ['the land rules index'];
      const records = normaliseWetlands(version.wetlands);
      breeding = rulesIn('brolgaBreeding', ruleSourceBox(boundary, WETLAND_SEARCH_M));
      wetEffective = effectiveWetlands(boundary, sources.wetlands ?? [], records, rules.wetlands.m ?? 50, WETLAND_SEARCH_M, breeding);
      sources.wetlands = [...(sources.wetlands ?? []), ...(drawnWetlandSources(records) as RuleSourceFeature[])];
    }
    // Existing wind farms' turbines near the AOI ("Existing turbines' spacing"), as the app reads them.
    let existingTurbines: ReturnType<typeof existingSpacings> = [];
    if (boundary && wantsLand && settings.rules.existingTurbines.on) {
      try {
        const box = ruleSourceBox(boundary, EXISTING_SEARCH_M);
        const near = box ? existingNear(boundary, references.inBox(EXISTING_TURBINES_LAYER, box) as unknown as RefFeature[]) : [];
        // The project's own turbines are the layout here, not a neighbour's.
        existingTurbines = box ? existingSpacings(real ? otherProjects(near, real.id) : near, settings.turbine, settings.wind, existingSize(settings.rules)) : [];
      } catch {
        unread.push('existing wind farm turbines (Existing turbines’ spacing)');
      }
    }
    let terrain: SampledTerrain | null = null;
    // Runway sizes chosen in Airports (settings.runways): their surfaces are part of the airports rule.
    const runwayChoices = normaliseRunwayChoices((version.settings as { runways?: unknown } | undefined)?.runways);
    const hasRunways = Object.keys(runwayChoices).length > 0;
    if (boundary && wantsLand && (settings.rules.terrain?.on || (hasRunways && settings.rules.airports.on))) {
      terrain = deps.tilesDir && deps.catalogPath ? await sampleTerrain(deps.tilesDir, deps.catalogPath, boundary).catch(() => null) : null;
      if (!terrain) unread.push(settings.rules.terrain?.on ? 'ground elevations (Steep ground or valley)' : 'ground elevations (runway surfaces taken on level ground)');
    }
    const landResult =
      boundary && wantsLand
        ? deriveLand({
            boundary,
            rules: settings.rules,
            sources,
            dwellingCircles: settings.rules.dwellings.on ? effective.filter((d) => d.radiusM > 0).map((d) => ({ lon: d.lon, lat: d.lat, radiusM: d.radiusM })) : [],
            keepOuts: normaliseKeepOuts(version.keepOuts),
            wetlandSetbacks: wetlandSetbacks(wetEffective),
            wetlandCorridors: wetlandCorridors(wetEffective),
            terrain: terrain ? { id: terrain.id, x0: terrain.x0, y0: terrain.y0, step: terrain.step, cols: terrain.cols, rows: terrain.rows, z: terrain.z, wind: terrain.wind } : null,
            ...(hasRunways ? { runways: { choices: runwayChoices, turbine: settings.turbine } } : {}),
            existingTurbines,
          })
        : null;

    if (what.has('constraints')) {
      keys.push('constraints');
      parts.push(
        constraintsPart({
          boundary,
          rules: settings.rules,
          land: landResult,
          sources,
          wetlands: wetEffective,
          breeding,
          dwellings: effective,
          dwellingInput: { aoiName: meta.aoiName, variationName: meta.variationName, version: version.version, options: { scope: 'all' as const, circles: true, notes: false } },
          keepOuts: normaliseKeepOuts(version.keepOuts),
          unread,
        }),
      );
    }

    if (what.has('turbines')) {
      keys.push('turbines');
      const ground = new Map<string, number>();
      if (wants('turbines') && deps.tilesDir) {
        try {
          const grid = await openGrid(join(deps.tilesDir, ELEVATION_FILE));
          for (const t of turbines) {
            const z = await valueAt(grid, t.lon, t.lat);
            if (z !== null && Number.isFinite(z)) ground.set(t.id, z);
          }
        } catch {
          // no ground elevations on this computer: those columns stay empty
        }
      }
      const one = (v: number): number => Math.round(v * 10) / 10;
      const spacing = spacingOf(settings.turbine);
      const keepOuts = normaliseKeepOuts(version.keepOuts);
      const model = settings.turbine;
      const free = landResult?.available ?? null;
      // The active layout is the one exported (named, with the others listed, when the variation has several).
      const layouts = readLayouts(version);
      const layoutName = realLayout ? ACCIONA_LAYOUT_NAME : activeLayout(layouts).name;
      const others = layouts.layouts.filter((l) => realLayout ? l.turbines.length > 0 : l.id !== layouts.active).map((l) => l.name);
      // A real project: each turbine's own machine, only what RenewMap has.
      const sizeOf = (tid: string): { model: string; mw: number | ''; rotor: number | ''; hub: number | ''; tip: number | '' } => {
        if (!real) return { model: model.model, mw: model.ratingMw, rotor: model.rotorM, hub: model.hubM, tip: model.hubM + model.rotorM / 2 };
        const m = machineOf(real, tid);
        const [rotor, hub] = [m?.rotorM[0] ?? '', m?.hubM[0] ?? ''] as const;
        return { model: m ? [m.oem, m.model].filter(Boolean).join(' ') : '', mw: m?.mw[0] ?? '', rotor, hub, tip: m?.tipM[0] ?? (rotor !== '' && hub !== '' ? hub + rotor / 2 : '') };
      };
      parts.push({
        section: 'Turbines',
        headline: [
          ...(others.length ? [`Layout “${layoutName}” (the active one; not exported: ${others.join(', ')})`] : []),
          ...(real && realLayout
            ? [`${n(turbines.length)} turbines${realLayout.mw !== null ? ` · ${n(realLayout.mw)} MW` : ''}${real.machines.some(machineWords) ? ` (${real.machines.map(machineWords).filter(Boolean).join('; ')})` : ''}`, `${insideWords(realLayout)} · read-only, from ${sourceWords(deps.acciona.read().date)}`]
            : [`${n(turbines.length)} turbines · ${n(capacityMw(turbines.length, model))} MW (${model.model}, ${n(model.rotorM)} m rotor, ${n(model.hubM)} m hub)`]),
          landResult ? `Free land: ${ha(landResult.availableHa)} of ${ha(landResult.boundaryHa)}${unread.length ? ` (left out, not readable here: ${unread.join(', ')})` : ''}` : 'Free land: not worked out (no boundary)',
        ],
        layers: [
          { name: 'turbines', section: 'Turbines', title: 'Turbines', kind: 'point', fields: [f('id', 'turbine id', 'C', 20), f('layout', 'turbine layout', 'C', 40), f('kept', 'Yes: placed or moved by hand (kept when refilling)', 'C', 3), f('model', 'turbine model', 'C', 40), f('rating_mw', 'rating, MW', 'N', 8, 2), f('rotor_m', 'rotor diameter, m', 'N', 6), f('hub_m', 'hub height, m', 'N', 6), f('ground_m', 'ground elevation, m AHD (about 25 m grid)', 'N', 8, 1), f('tip_agl_m', 'tip height above the ground, m', 'N', 8, 1), f('tip_ahd_m', 'tip height, m AHD', 'N', 8, 1)], features: turbines.map((t) => {
            const s = sizeOf(t.id);
            return { geometry: { type: 'Point', coordinates: [t.lon, t.lat] }, values: { id: t.id, layout: layoutName, kept: t.kept ? 'Yes' : 'No', model: s.model, rating_mw: s.mw, rotor_m: s.rotor, hub_m: s.hub, ground_m: ground.has(t.id) ? one(ground.get(t.id)!) : '', tip_agl_m: s.tip === '' ? '' : one(s.tip), tip_ahd_m: s.tip !== '' && ground.has(t.id) ? one(ground.get(t.id)! + s.tip) : '' } };
          }) },
          { name: 'turbine_spacing', section: 'Turbines', title: 'Spacing ellipse of every turbine', kind: 'polygon', fields: [f('id', 'turbine id', 'C', 20), f('along_m', 'spacing along the wind, m', 'N', 8), f('across_m', 'spacing across the wind, m', 'N', 8)], features: wants('turbine_spacing') && !real ? turbines.map((t) => ({ geometry: spacingEllipse(t.lon, t.lat, settings.turbine, settings.wind) as Geom, values: { id: t.id, along_m: spacing.alongM, across_m: spacing.acrossM } })) : [] },
          { name: 'keep_outs', section: 'Turbines', title: 'Keep-out areas', kind: 'polygon', fields: [f('id', 'keep-out id', 'C', 40), f('note', 'note', 'C', 254)], features: keepOuts.map((k) => ({ geometry: k.geometry as Geom, values: { id: k.id, note: k.note } })) },
          { name: 'free_land', section: 'Turbines', title: 'Free land (AOI minus every land rule that is on)', kind: 'polygon', fields: [f('area_ha', 'area, hectares', 'N', 12, 2)], features: free ? [{ geometry: validPolygonal(free) as Geom, values: { area_ha: Math.round((landResult?.availableHa ?? 0) * 100) / 100 } }] : [] },
        ],
      });
    }

    if (what.has('tracks')) {
      keys.push('tracks');
      // The plan of the layout exported: the real project's, or the AOI's active layout's.
      parts.push(tracksPart(readTrackPlans((version as Json).accessTracks)[realLayout ? ACCIONA_PLAN : readLayouts(version).active] ?? null, turbines));
    }

    if (what.has('grid')) {
      keys.push('grid');
      const existing = existingGrid(boundary, references, rulesIn);
      const subs = normaliseSubstations(version.substations);
      const routes = normaliseRoutes(version.routes);
      parts.push({
        section: 'Grid',
        headline: [`${n(subs.length)} proposed substations · ${n(routes.length)} connection routes`],
        layers: [
          { name: 'substations', section: 'Grid', title: 'Proposed substations', kind: 'point', fields: [f('id', 'id', 'C', 20), f('name', 'name', 'C', 80)], features: subs.map((s) => ({ geometry: { type: 'Point', coordinates: [s.lon, s.lat] }, values: { id: s.id, name: s.name } })) },
          {
            name: 'substation_footprints',
            section: 'Grid',
            title: `Proposed substation footprints (fence, and an estimated ${BUFFER_M} m buffer)`,
            kind: 'polygon',
            fields: [f('id', 'substation id', 'C', 20), f('name', 'name', 'C', 80), f('part', 'fence, or buffer (estimate)', 'C', 10), f('option', 'layout option', 'C', 30), f('length_m', 'fence length along the HV side, m', 'N', 6), f('width_m', 'fence width, m', 'N', 6), f('angle', 'HV side faces, degrees from grid north', 'N', 4), f('area_ha', 'area, hectares (buffer: the fence and its buffer)', 'N', 10, 2)],
            features: subs.flatMap((s) => {
              if (!s.layout) return [];
              const sh = layoutShapes(s.lon, s.lat, s.layout);
              const values = { id: s.id, name: s.name, option: sh.option.id === 'custom' ? 'Custom' : sh.option.label, length_m: sh.option.lengthM, width_m: sh.option.widthM, angle: s.layout.angle };
              return [
                { geometry: { type: 'Polygon', coordinates: [sh.fence] } as Geom, values: { ...values, part: 'fence', area_ha: Math.round(sh.areaHa * 100) / 100 } },
                { geometry: { type: 'Polygon', coordinates: [sh.buffer] } as Geom, values: { ...values, part: 'buffer', area_ha: Math.round(sh.bufferHa * 100) / 100 } },
              ];
            }),
          },
          { name: 'routes', section: 'Grid', title: 'Connection routes', kind: 'line', fields: [f('id', 'id', 'C', 20), f('name', 'name', 'C', 80), f('length_km', 'length, km', 'N', 10, 2)], features: routes.map((r) => ({ geometry: { type: 'LineString', coordinates: r.coordinates as number[][] }, values: { id: r.id, name: r.name, length_km: Math.round(routeLengthKm(r.coordinates as [number, number][]) * 100) / 100 } })) },
          ...existing,
        ],
      });
    }

    if (what.has('wetlands')) {
      keys.push('wetlands');
      // What the Brolga & wetlands section reads: BROLGA_REACH_M (10 km) around the AOI.
      const reachBox = boundary ? ruleSourceBox(boundary, BROLGA_REACH_M) : null;
      const within = withinWords(BROLGA_REACH_M);
      const recordsOf = (key: SourceKey, kind: string) =>
        rulesIn(key, reachBox).filter((x) => x.g?.type === 'Point').map((x) => ({ geometry: x.g as Geom, values: { id: x.id, kind, year: x.a?.year ?? '', date: x.a?.date ?? '', acc_m: x.a?.accM ?? '' } }));
      // The index keeps big areas in pieces: each area is put back together.
      const polysOf = (key: SourceKey, what_: string) => {
        const areas = new Map<string, Polygon[]>();
        for (const x of rulesIn(key, reachBox)) {
          const polys = x.g?.type === 'Polygon' ? [x.g as Polygon] : x.g?.type === 'MultiPolygon' ? (x.g.coordinates as MultiPolygon['coordinates']).map((coordinates) => ({ type: 'Polygon' as const, coordinates })) : [];
          if (polys.length) areas.set(wetlandKey(x.id), [...(areas.get(wetlandKey(x.id)) ?? []), ...polys]);
        }
        return [...areas].flatMap(([id, polys]) => {
          const g = joinPieces(polys);
          return g ? [{ geometry: validPolygonal(g) as Geom, values: { id, source: what_ } }] : [];
        });
      };
      const setback = landResult?.exclusion('wetlands') ?? null;
      const corridors = landResult?.corridors() ?? null;
      const answered = wetEffective.filter((w) => w.checked);
      parts.push({
        section: 'Wetlands and Brolga',
        headline: [`${n(wetEffective.length)} wetlands ${within} · ${n(answered.length)} answered · ${n(wetEffective.filter((w) => w.answer === 'breeding').length)} breeding`],
        layers: [
          { name: 'wetlands', section: 'Wetlands and Brolga', title: 'Wetlands with their answers and setbacks', kind: 'polygon', fields: [f('key', 'wetland id', 'C', 30), f('family', 'source family', 'C', 16), f('answer', 'not-wetland / wetland / possible-breeding / breeding', 'C', 20), f('checked', 'Yes when a person answered', 'C', 3), f('setback_m', 'setback, metres', 'N', 6), f('area_ha', 'area, hectares', 'N', 10, 2), f('basis', 'why it has that distance', 'C', 120)], features: wetEffective.map((w) => ({ geometry: validPolygonal(joinPieces(w.parts) ?? { type: 'MultiPolygon' as const, coordinates: w.parts.map((p) => p.coordinates) }) as Geom, values: { key: w.key, family: w.family, answer: w.answer, checked: w.checked ? 'Yes' : 'No', setback_m: w.setbackM, area_ha: Math.round(w.areaHa * 100) / 100, basis: w.basis } })) },
          { name: 'wetland_setbacks', section: 'Wetlands and Brolga', title: 'Wetland setbacks (where they cut the AOI)', kind: 'polygon', fields: [f('rule', 'land rule', 'C', 20)], features: setback ? [{ geometry: validPolygonal(setback) as Geom, values: { rule: 'wetlands' } }] : [] },
          { name: 'brolga_corridors', section: 'Wetlands and Brolga', title: 'Brolga movement corridors (where they cut the AOI)', kind: 'polygon', fields: [f('rule', 'what it is', 'C', 40)], features: corridors ? [{ geometry: validPolygonal(corridors) as Geom, values: { rule: 'Brolga movement corridor' } }] : [] },
          { name: 'brolga_records', section: 'Wetlands and Brolga', title: `Brolga records ${within}`, kind: 'point', fields: [f('id', 'record id', 'C', 30), f('kind', 'breeding / sighting', 'C', 10), f('year', 'year', 'N', 4), f('date', 'date', 'C', 10), f('acc_m', 'stated accuracy, m', 'N', 8)], features: [...recordsOf('brolgaBreeding', 'breeding'), ...recordsOf('brolgaSightings', 'sighting')] },
          { name: 'brolga_published', section: 'Wetlands and Brolga', title: `Published Brolga areas ${within}`, kind: 'polygon', fields: [f('id', 'id', 'C', 30), f('source', 'source', 'C', 40)], features: [...polysOf('brolgaGoldenPlains', 'Golden Plains 2023'), ...polysOf('brolgaWillatook', 'Willatook 2026')] },
          { name: 'brolga_flocking', section: 'Wetlands and Brolga', title: `Brolga flocking areas ${within}`, kind: 'polygon', fields: [f('id', 'id', 'C', 30), f('source', 'source', 'C', 40)], features: polysOf('brolgaFlocking', 'Flocking area') },
        ],
      });
    }

    if (what.has('titles')) {
      keys.push('titles');
      try {
        const t = await landowners.titleParcels(id, vid, meta.owners);
        const cols = ['prop_pfi', 'propnum', 'address', 'parcel_pfi', 'spi', 'title_ref', 'owner_basis', 'conflict', 'titled_pcl', ...(meta.owners ? ['owners'] : [])];
        const words: Record<string, string> = { prop_pfi: 'Vicmap property PFI', propnum: 'property number', address: 'street address (Vicmap Address, primary)', parcel_pfi: 'parcel PFI', spi: 'parcel reference (SPI)', title_ref: 'title volume/folio (when a title covers this parcel)', owner_basis: 'title / user-confirmed (not registry-verified) / unknown', conflict: 'titles disagree about the owner', titled_pcl: 'parcels of the property with a title', owners: 'owner names (personal information)' };
        parts.push({
          section: 'Titles and parcel references',
          headline: [`${n(t.properties)} properties · ${n(t.withTitle)} with a title · ${n(t.ownersKnown)} owners known${meta.owners ? '' : ' (names not included)'}`],
          layers: [{ name: 'parcels_titles', section: 'Titles and parcel references', title: 'Parcels with titles', kind: 'polygon', fields: cols.map((c) => f(c.slice(0, 10), words[c] ?? '', 'C', c === 'owners' ? 254 : 60)), features: t.rows.map((r) => ({ geometry: (t.features.find((x) => x.values === r)?.geometry ?? null) as Geom | null, values: Object.fromEntries(cols.map((c) => [c.slice(0, 10), r[c] ?? ''])) })) }],
        });
      } catch {
        parts.push({ section: 'Titles and parcel references', headline: ['Not available on this computer (the parcel data or the land index is missing).'], layers: [] });
      }
    }

    if (what.has('around')) {
      keys.push('around');
      parts.push(aroundPart({ boundary, wants, references, fauna, rulesIn }));
    }
    if (what.has('wind')) {
      keys.push('wind');
      parts.push(windPart(settings));
    }
    if (what.has('site')) {
      keys.push('site');
      const sb = (version.settings?.setbacks ?? {}) as { internalM?: unknown; externalM?: unknown };
      parts.push(
        sitePart({
          boundary,
          wants,
          land,
          addresses,
          pfis: [...new Set(pieces.filter((p) => typeof p.pfi === 'string').map((p) => String(p.pfi)))],
          meta: { aoiName: meta.aoiName, variationName: meta.variationName, version: version.version, areaHa: version.derived?.areaHa ?? 0, properties: version.derived?.propertyCount ?? 0 },
          settings,
          gapJoinM: version.settings?.gapJoinM,
          setbacks: sb,
          landResult,
          turbines,
          ...(meta.project ? { project: { words: meta.project.words, layout: realLayout } } : {}),
          dwellings: effective,
          wetlands: wetEffective,
        }),
      );
    }

    if (what.has('notes')) {
      keys.push('notes');
      const notes = normaliseNotes(version.notes);
      const steps = normaliseNextSteps(version.nextSteps);
      parts.push({
        section: 'Notes and next steps',
        headline: [`${n(steps.filter((s) => !s.done).length)} next steps open · ${n(steps.filter((s) => s.done).length)} done${notes.trim() ? ' · notes included' : ''}`],
        layers: [{ name: 'next_steps', section: 'Notes and next steps', title: 'Next steps', kind: 'table', fields: [f('text', 'the step', 'C', 254), f('detail', 'detail', 'C', 254), f('done', 'Yes when finished', 'C', 3), f('by', 'last changed by', 'C', 40), f('at', 'when', 'C', 25)], features: steps.map((s) => ({ geometry: null, values: { text: s.text, detail: s.detail, done: s.done ? 'Yes' : 'No', by: s.by ?? '', at: s.at ?? '' } })) }],
        files: notes.trim() ? [{ name: 'notes.txt', data: Buffer.from(notes.replace(/\r?\n/g, '\r\n'), 'utf8') }] : [],
      });
    }
    // Only the layers that were asked for.
    return parts.map((p, i) => ({ ...p, layers: p.layers.filter((l) => keepsLayer(items, keys[i]!, l.name)), files: keepsFiles(items, keys[i]!) ? p.files : undefined }));
  }

  app.get<{ Params: { id: string }; Querystring: { what?: string; formats?: string; scope?: string; vid?: string; owners?: string; project?: string } }>('/api/aois/:id/export', async (req, reply: FastifyReply) => {
    const id = checkId(req.params.id, 'AOI');
    const what = wantedItems(req.query.what);
    const formats = (req.query.formats ?? 'shp').split(',').filter((x): x is ExportFormat => (EXPORT_FORMATS as readonly string[]).includes(x));
    if (!what.size) throw badRequest('Tick at least one thing to export.');
    if (!formats.length) throw badRequest('Tick at least one format.');
    const detail = (await store.get(id)) as { name?: string; crs?: unknown; activeVariationId?: string; variations?: { id: string; name?: string; binned?: unknown }[] };
    const all = req.query.scope === 'all';
    const vids = all ? (detail.variations ?? []).filter((v) => !v.binned).map((v) => v.id) : [checkId(req.query.vid ?? detail.activeVariationId ?? '', 'variation')];
    const aoiName = String(detail.name ?? id);
    // An AOI that is a real ACCIONA project says so in every file; ?project=1 exports its RenewMap turbines (the layout on screen).
    const link = readProjectLink((detail as { project?: unknown }).project);
    const data = projectFor(deps.acciona.read(), link);
    const project: LinkedProject | null = link ? { data, words: `${projectBadge(data).text} (${data?.name ?? link.name}; ${sourceWords(data ? deps.acciona.read().date : null)})`, asLayout: req.query.project === '1' } : null;
    const projectMeta = project ? { projectWords: project.words } : {};
    const now = new Date();
    const files: { name: string; data: Buffer }[] = [];
    const listed: { name: string; version: number; parts: ExportPart[]; prefix: string }[] = [];
    let zone = zoneOf(aoiEpsg(detail)) as MgaZone;
    for (const vid of vids) {
      let version: Version;
      try {
        version = (await store.version(id, vid, 'latest')) as unknown as Version;
      } catch {
        continue;
      }
      const variationName = String(detail.variations?.find((v) => v.id === vid)?.name ?? vid);
      if (version.derived?.boundary) zone = mgaZone(centreLon(version.derived.boundary));
      const parts = await partsFor(id, vid, version, what, { aoiName, variationName, owners: req.query.owners === '1', project });
      const prefix = all ? `${safeStem(variationName)}/` : '';
      const meta: ExportMeta = { title: `${aoiName} — ${variationName}`, aoiName, scopeWords: all ? `all variations (this one: ${variationName}, version ${version.version})` : `variation ${variationName}, version ${version.version}`, date: now.toISOString().slice(0, 10), user, zone, ownerNames: req.query.owners === '1', ...projectMeta };
      files.push(...exportFiles(parts, formats, meta, prefix));
      listed.push({ name: variationName, version: version.version, parts, prefix });
    }
    if (!listed.length) throw new ApiError(404, 'not-found', 'This AOI has no saved versions to export.');
    const meta: ExportMeta = { title: `${aoiName} export`, aoiName, scopeWords: all ? 'all variations' : `variation ${listed[0]!.name}, version ${listed[0]!.version}`, date: now.toISOString().slice(0, 10), user, zone, ownerNames: req.query.owners === '1', ...projectMeta };
    files.unshift({ name: 'README.txt', data: Buffer.from(exportReadme(meta, listed, formats), 'utf8') });
    const fileName = `${safeStem(aoiName)}_export_${meta.date}.zip`;
    return reply.type('application/zip').header('content-disposition', `attachment; filename="${fileName}"`).header('x-export-files', String(files.length)).send(zip(files, now));
  });

  // ---- the AOI file --------------------------------------------------------------------------
  app.get<{ Params: { id: string }; Querystring: { owners?: string } }>('/api/aois/:id/aoi-file', async (req, reply: FastifyReply) => {
    const id = checkId(req.params.id, 'AOI');
    const aoi = (await store.get(id)) as Json & { name?: string; color?: string; variations?: { id: string; name?: string; binned?: unknown; versions?: { version: number }[] }[] };
    const variations = [];
    for (const v of aoi.variations ?? []) {
      if (v.binned) continue;
      const versions = [];
      for (const x of v.versions ?? []) {
        const file = (await store.version(id, v.id, String(x.version))) as unknown as Json;
        const { carried: _c, from: _f, ...rest } = file;
        versions.push(rest);
      }
      variations.push({ name: v.name ?? v.id, versions });
    }
    const owners: Json[] = [];
    if (req.query.owners === '1') {
      for (const v of aoi.variations ?? []) {
        if (v.binned) continue;
        try {
          const t = await landowners.titleParcels(id, v.id, true);
          owners.push({ variation: v.name ?? v.id, rows: t.rows });
        } catch {
          // no parcel data here: no owner rows
        }
      }
    }
    const body = { format: 'web-gis-aoi', schema: 1, exportedAt: new Date().toISOString(), exportedBy: user, aoi: { name: aoi.name, color: aoi.color, ...(aoi.state ? { state: aoi.state } : {}), ...(aoi.crs ? { crs: aoi.crs } : {}) }, variations, ...(owners.length ? { owners } : {}), note: 'Preliminary prospecting information only. No title PDFs, attachments or file paths.' };
    const name = `${safeStem(String(aoi.name ?? id))}.aoi.json`;
    return reply.type('application/json').header('content-disposition', `attachment; filename="${name}"`).send(JSON.stringify(body, null, 1));
  });

  app.post<{ Querystring: { dryRun?: string } }>('/api/aoi-files', { bodyLimit: 200 * 1024 * 1024 }, async (req, reply: FastifyReply) => {
    const b = req.body as Json;
    if (!b || b.format !== 'web-gis-aoi' || b.schema !== 1 || !Array.isArray(b.variations)) throw badRequest('That is not an AOI file from this app.');
    const name = String((b.aoi as Json | undefined)?.name ?? 'Imported AOI').slice(0, 120).trim() || 'Imported AOI';
    const variations = (b.variations as Json[]).filter((v) => Array.isArray(v.versions) && (v.versions as unknown[]).length);
    if (!variations.length || variations.length > 50) throw badRequest('The AOI file has no versions to add.');
    // Opened while a private state is open: into that state's own store. A file from a private state is never added
    // to the shared store (another state open, or another computer): refused.
    const where = { localDataDir: deps.localDataDir, catalogPath: deps.catalogPath };
    const mine = privateTarget(where, { state: (req.query as { state?: unknown }).state });
    const fileState = (b.aoi as Json | undefined)?.state;
    if (!mine && typeof fileState === 'string' && readPrivateStatesSync(where).some((s) => s.id === fileState)) {
      throw badRequest('This AOI file is from a private section of the app. Open that section on the computer that holds it to add the AOI there.');
    }
    const existing = ((await store.list(mine ? mine.id : null)).aois as { name?: string }[]).map((a) => String(a.name ?? ''));
    let finalName = existing.includes(name) ? `${name} (copy)` : name;
    for (let i = 2; existing.includes(finalName); i++) finalName = `${name} (copy ${i})`;
    const counts = variations.map((v) => {
      const last = (v.versions as Json[]).at(-1)!;
      return { name: String(v.name ?? 'Variation').slice(0, 80), versions: (v.versions as Json[]).length, properties: ((last.pieces as unknown[]) ?? []).length, dwellings: ((last.dwellings as unknown[]) ?? []).length, turbines: ((last.turbines as unknown[]) ?? []).length, wetlands: ((last.wetlands as unknown[]) ?? []).length, nextSteps: ((last.nextSteps as unknown[]) ?? []).length };
    });
    const preview = { name: finalName, variations: counts, ownerRows: Array.isArray(b.owners) ? (b.owners as Json[]).reduce((s, o) => s + ((o.rows as unknown[]) ?? []).length, 0) : 0, note: 'A new AOI is created; nothing existing is changed. Owner rows in the file are shown here only and are not imported (titles and research stay in their own library).' };
    if (req.query.dryRun === '1') return preview;
    const aoiId = `aoi-${randomBytes(5).toString('hex')}`;
    const at = new Date().toISOString();
    const vids: string[] = [];
    const dir = join(mine ? join(mine.dir, 'aois') : join(deps.sharedDataDir, 'aois'), aoiId);
    for (const v of variations) {
      const vid = `var-${randomBytes(5).toString('hex')}`;
      vids.push(vid);
      const vdir = join(dir, 'variations', vid, 'versions');
      await mkdir(vdir, { recursive: true });
      await writeJsonAtomic(join(dir, 'variations', vid, 'variation.json'), { id: vid, name: String(v.name ?? 'Variation').slice(0, 80), createdAt: at, createdBy: user, binned: null });
      let k = 0;
      for (const raw of v.versions as Json[]) {
        k += 1;
        const file = { ...raw, aoiId, variationId: vid, version: k, basedOn: k > 1 ? k - 1 : null, carried: { importedFrom: 'aoi-file', importedAt: at, importedBy: user } };
        await writeJsonAtomic(join(vdir, `${String(k).padStart(4, '0')}.json`), file);
      }
    }
    const color = typeof (b.aoi as Json | undefined)?.color === 'string' ? String((b.aoi as Json).color) : '#e4572e';
    // The state and projection travel with the file (none = a Victorian AOI in EPSG:7855, as before).
    const from = (b.aoi ?? {}) as Json;
    const place = {
      ...(mine ? { state: mine.id } : {}),
      ...(!mine && typeof from.state === 'string' && /^[a-z]{2,4}$/.test(from.state) && from.state !== 'vic' ? { state: from.state } : {}),
      ...(from.crs !== undefined ? { crs: crsText(readEpsg(from.crs)) } : {}),
    };
    await writeJsonAtomic(join(dir, 'aoi.json'), { schema: 1, id: aoiId, name: finalName, number: null, color, ...place, createdAt: at, createdBy: user, abandoned: null, activeVariationId: vids[0], variationOrder: vids, legacy: null, importedFrom: 'aoi-file' });
    void readJson;
    return reply.code(201).send({ ...preview, id: aoiId });
  });
}
