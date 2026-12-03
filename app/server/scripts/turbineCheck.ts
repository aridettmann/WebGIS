// Read-only evidence run: generates a layout for migrated AOIs with the old layout's turbine settings and rules
// (read from the legacy payload: counts, settings and positions only) and compares the turbine count with the old
// app's saved layout. Never writes to the AOI store. Usage: node app/server/scripts/turbineCheck.ts [aoi-id ...]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LandSession } from '@webgis/geometry/land';
import { defaultRules, type RuleSettings } from '@webgis/geometry/rules';
import { findProblems, generateLayoutSync, normaliseTurbineModel, type StoredTurbine, type TurbineModel, type WindSetting } from '@webgis/geometry/turbines';
import { loadConfig } from '../src/config.ts';
import { landInputFor } from './landCheck.ts';

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));
// Default AOIs (active variations): this computer's own list (not in git), check-aois.local.json next to this script:
// { "turbines": ["aoi-…"] }.
const LOCAL_IDS = join(import.meta.dirname, 'check-aois.local.json');
const DEFAULT_IDS: string[] = existsSync(LOCAL_IDS) ? (read(LOCAL_IDS).turbines ?? []) : [];
const ids = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_IDS;

/** The same mapping as the migration (tools/aoi_migration_turbines.py). */
function oldRules(constraints: any[]): RuleSettings {
  const rules = defaultRules();
  const map: Record<string, keyof RuleSettings> = { golden_plains_brolga_2023: 'brolgaGoldenPlains', willatook_published_brolga_2026: 'brolgaWillatook' };
  for (const key of ['wetlands', 'watercourses', 'transmission', 'roads', 'airports'] as const) {
    const row = constraints.find((c) => c.key === key);
    rules[key] = row ? { on: !!row.enabled, m: Number(row.buffer_m) } : { on: false, m: rules[key].m! };
  }
  const dw = constraints.find((c) => c.key === 'dwellings');
  rules.dwellings = { on: dw ? !!dw.enabled : false };
  for (const [old, key] of Object.entries(map)) {
    const row = constraints.find((c) => c.key === old);
    if (row) rules[key] = { on: !!row.enabled };
  }
  return rules;
}

for (const id of ids) {
  const aoi = read(join(root, id, 'aoi.json'));
  const vid = aoi.activeVariationId as string;
  const index = read(join(root, id, 'legacy', 'index.json'));
  const entry = index.projects.flatMap((p: any) => p.variations).find((v: any) => v.variationId === vid);
  const layout = read(join(root, id, entry.versions.at(-1).legacyFile)).layouts.find((l: any) => l.id === entry.layoutId);
  const t = layout.settings.turbine;
  const model: TurbineModel = normaliseTurbineModel({
    model: t.model, ratingMw: t.rating_mw, rotorM: t.rotor_m, hubM: t.hub_m, minM: t.absolute_min_m,
    spacing: t.spacing_linked ? null : { alongM: t.a_m, acrossM: t.b_m },
  });
  const wind: WindSetting = { fromDeg: t.wind_from_deg, source: 'legacy' };
  const oldTurbines = layout.layers.turbines.features as any[];
  const truthy = (v: unknown): boolean => v === true || (typeof v === 'string' && ['1', 'true', 'yes', 'on', 'y'].includes(v.toLowerCase()));
  const turbines: StoredTurbine[] = oldTurbines.map((f) => ({
    id: String(f.properties.turbine_id), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
    kept: truthy(f.properties.locked) || truthy(f.properties.manual_move),
  }));
  const keepOuts = (layout.layers.no_go?.features ?? []).filter((f: any) => f.properties?.enabled !== false).map((f: any, i: number) => ({ id: `ko-${i}`, geometry: f.geometry }));
  const versionFiles = join(root, id, 'variations', vid, 'versions');
  const latest = read(join(versionFiles, readLatest(versionFiles)));
  const input = { ...landInputFor(latest), rules: oldRules(layout.settings.constraints), keepOuts };
  const t0 = performance.now();
  const land = new LandSession().update(input);
  const landMs = performance.now() - t0;
  const t1 = performance.now();
  const result = generateLayoutSync({ land: land.fillableLand(), model, wind, turbines });
  const genMs = performance.now() - t1;
  const problems = findProblems(result.turbines, model, wind, land);
  const oldProblems = findProblems(turbines, model, wind, land);
  const oldOutside = oldProblems.filter((p) => p.kind === 'excluded' || p.kind === 'outside-aoi').length;
  console.log(`\n${aoi.name} (${id}/${vid}): old saved ${oldTurbines.length} turbines (${turbines.filter((x) => x.kept).length} kept); new ${result.turbines.length} (${result.kept} kept + ${result.added} new) in ${genMs.toFixed(0)} ms (land ${landMs.toFixed(0)} ms)`);
  console.log(`  spacing ${model.spacing ? `${model.spacing.alongM}/${model.spacing.acrossM} m` : '8D/3D'}, wind from ${wind.fromDeg}°, rules ${Object.entries(input.rules).map(([k, v]) => `${k}${v.on ? '' : ' off'}${v.m !== undefined ? ' ' + v.m : ''}`).join(', ')}`);
  console.log(`  available now ${land.availableHa.toFixed(0)} ha of ${land.boundaryHa.toFixed(0)} ha; old app available ${layout.summary?.available_ha ?? 'n/a'} ha`);
  for (const p of problems) console.log(`    problem ${p.turbineId} ${p.kind}: ${p.message}`);
  console.log(`  sites ${result.sites}, search moves ${result.moves}${result.stoppedEarly ? " (stopped at the time limit)" : ""}; problems in the new layout ${problems.length}; old turbines on land excluded today ${oldOutside}`);
}

function readLatest(dir: string): string {
  return readdirSync(dir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!;
}
