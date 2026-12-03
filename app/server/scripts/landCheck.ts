// Read-only evidence run: available land for real AOIs with the real indexes. Times a cold calculation, a change
// to one rule's distance, a change to one house, and a rule switched off; prints areas per rule.
// Never writes to the AOI store. Usage: node app/server/scripts/landCheck.ts [aoi-id ...]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deriveDwellings, normaliseDwellings, type Candidate } from '@webgis/geometry/dwellings';
import { LandSession, ruleSourceBox, type DwellingCircle, type LandInput, type RuleSourceFeature } from '@webgis/geometry/land';
import { INDEXED_RULE_KEYS, normaliseRules, ruleDistance, type IndexedRuleKey } from '@webgis/geometry/rules';
import { loadConfig } from '../src/config.ts';
import { LandRulesIndex } from '../src/landRulesIndex.ts';

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));
// Default AOIs: this computer's own list (not in git), check-aois.local.json next to this script: { "land": ["aoi-…"] }.
const LOCAL_IDS = join(import.meta.dirname, 'check-aois.local.json');
const DEFAULT_IDS: string[] = existsSync(LOCAL_IDS) ? (read(LOCAL_IDS).land ?? []) : [];
const ids = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_IDS;
const index = new LandRulesIndex(config.landRulesIndexPath);

export function latestVersion(id: string): { name: string; version: Record<string, any> } {
  const aoi = read(join(root, id, 'aoi.json'));
  const vdir = join(root, id, 'variations', aoi.activeVariationId, 'versions');
  const latest = readdirSync(vdir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!;
  return { name: aoi.name, version: read(join(vdir, latest)) };
}

export function candidatesIn(box: [number, number, number, number]): Candidate[] {
  const db = new DatabaseSync(config.dwellingIndexPath, { readOnly: true });
  try {
    return db
      .prepare('SELECT id, lon, lat, dwelling FROM candidates WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?')
      .all(box[1], box[3], box[0], box[2])
      .map((r: any) => ({ id: String(r.id), lon: r.lon, lat: r.lat, dwelling: r.dwelling }));
  } finally {
    db.close();
  }
}

export function landInputFor(version: Record<string, any>): LandInput {
  const boundary = version.derived?.boundary ?? null;
  const rules = normaliseRules(version.settings?.rules);
  const sources: LandInput['sources'] = {};
  for (const key of INDEXED_RULE_KEYS) {
    const box = ruleSourceBox(boundary, ruleDistance(rules, key));
    if (box) sources[key as IndexedRuleKey] = (JSON.parse(index.inBoxJson(key, box)).features as RuleSourceFeature[]);
  }
  const setbacks = version.settings?.setbacks ?? { internalM: 1000, externalM: 1500 };
  const dbox = ruleSourceBox(boundary, 2100)!;
  const dwellings = deriveDwellings(boundary, candidatesIn(dbox), normaliseDwellings(version.dwellings), setbacks);
  const dwellingCircles: DwellingCircle[] = dwellings.filter((d) => d.radiusM > 0).map((d) => ({ lon: d.lon, lat: d.lat, radiusM: d.radiusM }));
  return { boundary, rules, sources, dwellingCircles, keepOuts: version.keepOuts ?? [] };
}

const isMain = import.meta.url === `file:///${process.argv[1]!.replace(/\\/g, '/')}`;
if (isMain) {
  for (const id of ids) {
    const { name, version } = latestVersion(id);
    const t0 = performance.now();
    const input = landInputFor(version);
    const loadMs = performance.now() - t0;
    const session = new LandSession();
    let t = performance.now();
    const cold = session.update(input);
    const coldMs = performance.now() - t;
    void cold.available; // the lon/lat shape the map needs
    const geomMs = performance.now() - t;
    t = performance.now();
    const roads = session.update({ ...input, rules: { ...input.rules, roads: { on: true, m: 250 } } });
    const roadsMs = performance.now() - t;
    t = performance.now();
    const house = session.update({ ...input, rules: { ...input.rules, roads: { on: true, m: 250 } }, dwellingCircles: input.dwellingCircles.slice(1) });
    const houseMs = performance.now() - t;
    t = performance.now();
    const off = session.update({ ...input, rules: { ...input.rules, roads: { on: false, m: 250 } }, dwellingCircles: input.dwellingCircles.slice(1) });
    const offMs = performance.now() - t;
    // Per-rule cold times, to see what dominates.
    const per: string[] = [];
    for (const key of ['dwellings', ...INDEXED_RULE_KEYS] as const) {
      const only = Object.fromEntries(Object.entries(input.rules).map(([k, v]) => [k, { ...v, on: k === key && v.on }])) as typeof input.rules;
      const tt = performance.now();
      new LandSession().update({ ...input, rules: only });
      per.push(`${key} ${(performance.now() - tt).toFixed(0)}`);
    }
    console.log(`\n${name} (${id}): boundary ${cold.boundaryHa.toFixed(1)} ha, available ${cold.availableHa.toFixed(1)} ha; ${input.dwellingCircles.length} house circles`);
    console.log(`  input from indexes ${loadMs.toFixed(0)} ms; cold ${coldMs.toFixed(0)} ms (+ lon/lat shape ${(geomMs - coldMs).toFixed(0)} ms)`);
    console.log(`  roads 200 -> 250 m: ${roadsMs.toFixed(0)} ms (recomputed ${roads.timing.recomputed.join(', ')}), available ${roads.availableHa.toFixed(1)} ha`);
    console.log(`  one house fewer: ${houseMs.toFixed(0)} ms (recomputed ${house.timing.recomputed.join(', ')}), available ${house.availableHa.toFixed(1)} ha`);
    console.log(`  roads off: ${offMs.toFixed(0)} ms (recomputed ${off.timing.recomputed.join(', ')}), available ${off.availableHa.toFixed(1)} ha`);
    console.log(`  each rule alone, cold ms: ${per.join(', ')}`);
    console.log('  rules: ' + cold.rules.map((r) => `${r.key}${r.on ? '' : ' (off)'} ${r.present ? (r.excludedHa === null ? '-' : r.excludedHa.toFixed(1) + ' ha') : 'absent'}`).join('; '));
  }
}
