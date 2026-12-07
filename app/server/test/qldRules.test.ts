// Queensland land rules (7 Dec 2026): land-rules-qld.sqlite beside Victoria's land-rules.sqlite
// (tools/build_land_rules_index.py --state qld) is read for boxes inside its meta `bounds`, and a Queensland AOI starts
// with the rules catalog/states.json lists in "stateRules" on; the rules without Queensland data stay off.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { stateRuleData } from '../src/stateIndexes.ts';
import { buildFixtureStore, polygonWkb } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
mkdirSync(join(catalogDir, 'qld'), { recursive: true });
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));
const STATE_RULES = ['wetlands', 'watercourses', 'transmission', 'roads', 'airports', 'vegetation', 'heritage'];
write(join(catalogDir, 'states.json'), {
  version: 1,
  states: [
    { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '', aois: true },
    { id: 'qld', name: 'Queensland', catalog: 'qld/layers.json', glossary: 'qld/glossary.json', tiles: 'qld', aois: true, victorianRules: false, stateRules: STATE_RULES },
  ],
});
write(join(catalogDir, 'layers.json'), { version: 2, groups: [], layers: [] });

const square = (x: number, y: number, d = 0.01): number[][][] => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];

// One Queensland lot near Kingaroy.
const landQld = join(store.landIndexPath, '..', 'land-qld.sqlite');
const land = new DatabaseSync(landQld);
land.exec(`CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL, propnum TEXT, lga TEXT,
           minx REAL, miny REAL, maxx REAL, maxy REAL, tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER);
           CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);`);
land
  .prepare('INSERT INTO properties VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .run('1RP100', polygonWkb([square(151.8, -26.5)]), 110.3, '1RP100', 'South Burnett Regional', 151.8, -26.5, 151.81, -26.49, 'Freehold', '', 'Kingaroy', 1, 110.3, 7856);
land.prepare('INSERT INTO meta VALUES (?, ?)').run('bounds', '151.8,-26.5,151.81,-26.49');
land.close();

// Queensland's land rules: a state-controlled road through the lot, a runway centre and a remnant ecosystem.
const rulesQld = join(store.landRulesIndexPath, '..', 'land-rules-qld.sqlite');
const lr = new DatabaseSync(rulesQld);
lr.exec(`CREATE TABLE features (key TEXT, id TEXT, kind TEXT, cx INTEGER, cy INTEGER, minx REAL, miny REAL, maxx REAL, maxy REAL, g TEXT, a TEXT);
         CREATE INDEX features_cell ON features(key, cx, cy);
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
const add = (key: string, id: string, kind: string, g: { type: string; coordinates: unknown }, box: number[], a: unknown = null) =>
  lr
    .prepare('INSERT INTO features VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(key, id, kind, Math.floor(box[0]! / 0.05), Math.floor(box[1]! / 0.05), box[0]!, box[1]!, box[2]!, box[3]!, JSON.stringify(g), a === null ? null : JSON.stringify(a));
add('roads', 'qld-scr:1', 'line', { type: 'LineString', coordinates: [[151.79, -26.495], [151.83, -26.495]] }, [151.79, -26.495, 151.83, -26.495]);
add('airports', 'qld-rwy:7', 'point', { type: 'Point', coordinates: [151.84, -26.58] }, [151.84, -26.58, 151.84, -26.58]);
add('vegetation', 'qld-re:3', 'polygon', { type: 'Polygon', coordinates: square(151.802, -26.498, 0.002) }, [151.802, -26.498, 151.804, -26.496], { layer: 'qld-regional-ecosystems', status: 'Of concern' });
for (const [k, v] of [
  ['land_rules_version', 'land-rules-qld-test'],
  ['bounds', '137.4,-29.9,154.3,-8.5'],
  ['state', 'qld'],
] as const)
  lr.prepare('INSERT INTO meta VALUES (?, ?)').run(k, v);
lr.close();

const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(root, 'tiles'), catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const get = async (url: string) => {
  const res = await app.inject(url);
  return { status: res.statusCode, body: res.json() };
};

describe('Queensland land rules', () => {
  it('reads Queensland rule shapes for a Queensland box, Victoria\'s for a Victorian one', async () => {
    const qld = (await get('/api/land-rules/roads?bbox=151.7,-26.6,151.9,-26.4')).body;
    expect(qld.features.map((f: { id: string }) => f.id)).toEqual(['qld-scr:1']);
    expect(qld.version).toBe('land-rules-qld-test');
    const vic = (await get('/api/land-rules/roads?bbox=141.98,-38.01,142.04,-37.98')).body;
    expect(vic.features.map((f: { id: string }) => f.id)).toEqual(['430:1']);
    expect(vic.version).toBe('land-rules-test');
    // Category rows keep their layer and category for the rule's category filter.
    const veg = (await get('/api/land-rules/vegetation?bbox=151.7,-26.6,151.9,-26.4')).body;
    expect(veg.features[0].a).toEqual({ layer: 'qld-regional-ecosystems', status: 'Of concern' });
    // The overview names the Queensland file.
    const meta = (await get('/api/land-rules')).body;
    expect(meta.states.map((s: { meta: { state: string } }) => s.meta.state)).toEqual(['qld']);
  });

  it('starts a Queensland AOI with the rules Queensland has data for on, and the others off', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/aois', payload: { name: 'Kingaroy rules', state: 'qld', pieces: [{ kind: 'property', pfi: '1RP100' }] } });
    expect(res.statusCode).toBe(201);
    const made = res.json();
    const version = (await get(`/api/aois/${made.id}/variations/${made.variationId}/versions/1`)).body;
    const rules = version.settings.rules;
    for (const key of ['wetlands', 'watercourses', 'transmission', 'roads', 'airports']) expect(rules[key].on).toBe(true);
    // Off by default, as in Victoria (switched on in Turbines).
    expect(rules.vegetation.on).toBe(false);
    expect(rules.heritage.on).toBe(false);
    // No Queensland data: off.
    for (const key of ['planning', 'telecom', 'terrain', 'brolgaGoldenPlains', 'brolgaWillatook']) expect(rules[key].on).toBe(false);
    expect(rules.roads.m).toBe(200);
    // Made knowing Queensland's rule data: stamped, so it is never switched on again when read.
    expect(version.settings.stateRulesVersion).toBe(1);
  });

  it('stamps a Queensland save that writes the rules, so a rule saved off stays off', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/aois', payload: { name: 'Old Kingaroy', state: 'qld', pieces: [{ kind: 'property', pfi: '1RP100' }] } });
    const made = res.json();
    const saved = await app.inject({
      method: 'POST',
      url: `/api/aois/${made.id}/variations/${made.variationId}/turbines`,
      payload: { basedOn: 1, turbines: [], keepOuts: [], settings: { rules: { roads: { on: false, m: 200 } } } },
    });
    expect(saved.statusCode).toBeLessThan(300);
    const v2 = (await get(`/api/aois/${made.id}/variations/${made.variationId}/versions/2`)).body;
    expect(v2.settings.rules.roads.on).toBe(false);
    expect(v2.settings.stateRulesVersion).toBe(1);
  });

  it('lists the rules a state has data for, and every rule for Victoria', () => {
    expect(stateRuleData(config.catalogPath, 'qld')).toEqual(STATE_RULES);
    expect(stateRuleData(config.catalogPath, null)).toBe(true);
    expect(stateRuleData(config.catalogPath, 'vic')).toBe(true);
  });
});
