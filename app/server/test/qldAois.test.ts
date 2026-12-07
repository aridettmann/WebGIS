// Queensland AOIs (7 Dec 2026): once catalog/states.json gives Queensland `"aois": true`, an AOI can be made there in
// the shared store from Queensland lots (land-qld.sqlite beside Victoria's land index), in the MGA zone of its middle,
// with Queensland's dwelling candidates (dwellings-qld.sqlite). Victoria's AOIs and indexes are unchanged.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore, polygonWkb } from './fixtureStore.ts';

const store = buildFixtureStore();
const root = store.sharedDataDir;
const catalogDir = join(root, 'catalog');
mkdirSync(join(catalogDir, 'qld'), { recursive: true });
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));
write(join(catalogDir, 'states.json'), {
  version: 1,
  states: [
    { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '', aois: true },
    { id: 'qld', name: 'Queensland', catalog: 'qld/layers.json', glossary: 'qld/glossary.json', tiles: 'qld', aois: true, victorianRules: false },
    { id: 'nsw', name: 'New South Wales', catalog: 'nsw/layers.json', glossary: 'nsw/glossary.json', tiles: 'nsw', aois: false },
  ],
});
write(join(catalogDir, 'layers.json'), { version: 2, groups: [], layers: [] });

const square = (x: number, y: number, d = 0.01): number[][][] => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];

// Queensland lots near Kingaroy (151.8 E: MGA zone 56): two neighbours and a lease.
const landQld = join(store.landIndexPath, '..', 'land-qld.sqlite');
const db = new DatabaseSync(landQld);
db.exec(`CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL, propnum TEXT, lga TEXT,
         minx REAL, miny REAL, maxx REAL, maxy REAL, tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL, epsg INTEGER);
         CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);`);
const lot = db.prepare('INSERT INTO properties VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
lot.run('1RP100', polygonWkb([square(151.8, -26.5)]), 110.3, '1RP100', 'South Burnett Regional', 151.8, -26.5, 151.81, -26.49, 'Freehold', '', 'Kingaroy', 1, 110.3, 7856);
lot.run('2RP100', polygonWkb([square(151.81, -26.5)]), 110.3, '2RP100', 'South Burnett Regional', 151.81, -26.5, 151.82, -26.49, 'Freehold', '', 'Kingaroy', 1, 110.3, 7856);
lot.run('3PH9', polygonWkb([square(151.9, -26.6)]), 110.3, '3PH9', 'South Burnett Regional', 151.9, -26.6, 151.91, -26.59, 'Lands Lease', 'lease', 'Kingaroy', 1, 110.3, 7856);
lot.run('4R55', polygonWkb([square(151.85, -26.6)]), 110.3, '4R55', 'South Burnett Regional', 151.85, -26.6, 151.86, -26.59, 'Reserve', 'reserve', 'Kingaroy', 1, 110.3, 7856);
db.prepare('INSERT INTO meta VALUES (?, ?)').run('properties_version', 'qld-dcdb-test');
db.prepare('INSERT INTO meta VALUES (?, ?)').run('bounds', '151.8,-26.6,151.91,-26.49');
db.close();

// Queensland dwelling candidates: one inside lot 1RP100, one far away.
const dwQld = join(store.dwellingIndexPath, '..', 'dwellings-qld.sqlite');
const dw = new DatabaseSync(dwQld);
dw.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
         count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
         CREATE INDEX candidates_lat_lon ON candidates(lat, lon);
         CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
dw.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?, ?, 1, 1, 0, 10)').run('Q000001', 151.805, -26.495, 1, 'building cluster');
dw.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?, ?, 1, 1, 0, 10)').run('Q000002', 153.0, -27.5, 1, 'building cluster');
dw.prepare('INSERT INTO meta VALUES (?, ?)').run('dwellings_version', 'ms-buildings-qld-test');
dw.close();

const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(root, 'tiles'), catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const post = async (url: string, payload: unknown) => {
  const res = await app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
  return { status: res.statusCode, body: res.json() };
};
const get = async (url: string) => {
  const res = await app.inject(url);
  return { status: res.statusCode, body: res.json() };
};

describe('Queensland AOIs', () => {
  it('looks Queensland lots up beside Victorian properties', async () => {
    const { body } = await get('/api/land/properties?ids=100,1RP100,9XX9');
    expect(body.features.map((f: { id: string }) => f.id).sort()).toEqual(['100', '1RP100']);
    expect(body.missing).toEqual(['9XX9']);
    const qld = body.features.find((f: { id: string }) => f.id === '1RP100');
    expect(qld.properties).toEqual({ pfi: '1RP100', areaHa: 110.3, propnum: '1RP100', lga: 'South Burnett Regional', flag: '', tenure: 'Freehold' });
    // Victorian properties have no flag or tenure: exactly as before.
    expect(Object.keys(body.features.find((f: { id: string }) => f.id === '100').properties).sort()).toEqual(['areaHa', 'lga', 'pfi', 'propnum']);
  });

  it('refuses a Queensland reserve in a layout (whole, or part of a property), and keeps lease land selectable', async () => {
    const whole = await post('/api/aois', { name: 'With a reserve', state: 'qld', pieces: [{ kind: 'property', pfi: '1RP100' }, { kind: 'property', pfi: '4R55' }] });
    expect(whole.status).toBe(422);
    expect(whole.body.error.code).toBe('reserve-not-allowed');
    expect(whole.body.error.message).toContain('reserves cannot be part of an AOI');
    expect(whole.body.error.message).toContain('4R55');
    const part = await post('/api/aois', {
      name: 'Part of a reserve',
      state: 'qld',
      pieces: [{ kind: 'shape', id: 'part-4r55', origin: 'cut', pfi: '4R55', geometry: { type: 'Polygon', coordinates: square(151.85, -26.6, 0.005) } }],
    });
    expect(part.status).toBe(422);
    expect(part.body.error.code).toBe('reserve-not-allowed');
    const lease = await post('/api/aois', { name: 'Lease land', state: 'qld', pieces: [{ kind: 'property', pfi: '3PH9' }] });
    expect(lease.status).toBe(201);
  });

  it('makes a Queensland AOI in the shared store, in MGA zone 56, from Queensland lots', async () => {
    const res = await post('/api/aois', { name: 'Kingaroy test', state: 'qld', pieces: [{ kind: 'property', pfi: '1RP100' }, { kind: 'property', pfi: '2RP100' }] });
    expect(res.status).toBe(201);
    expect(res.body.aoi.state).toBe('qld');
    expect(res.body.aoi.crs).toBe('EPSG:7856');
    expect(res.body.derived.propertyCount).toBe(2);
    // Two 0.01 degree squares at 26.5 S, measured in zone 56: about 2 x 110 ha.
    expect(res.body.derived.areaHa).toBeGreaterThan(215);
    expect(res.body.derived.areaHa).toBeLessThan(226);
    const version = (await get(`/api/aois/${res.body.id}/variations/${res.body.variationId}/versions/1`)).body;
    expect(version.dataVersions.properties).toBe('qld-dcdb-test');
    // Rules that need Victoria-only data start off; houses, keep-outs and the edge work everywhere.
    const rules = version.settings.rules;
    for (const key of ['wetlands', 'watercourses', 'transmission', 'roads', 'airports', 'terrain', 'brolgaGoldenPlains']) expect(rules[key].on).toBe(false);
    expect(rules.roads.m).toBe(200); // Victoria's distance kept for when Queensland data comes
    expect(rules.dwellings.on).toBe(true);
    expect(rules.keepOuts.on).toBe(true);
    expect(rules.edge.on).toBe(true);
    // Listed under Queensland only.
    const ids = async (url: string) => (await get(url)).body.aois.map((a: { id: string }) => a.id);
    expect(await ids('/api/aois?state=qld')).toContain(res.body.id);
    expect(await ids('/api/aois?state=vic')).not.toContain(res.body.id);
  });

  it('still refuses a state without AOIs, and unknown Queensland lots', async () => {
    expect((await post('/api/aois', { name: 'NSW', state: 'nsw', pieces: [{ kind: 'property', pfi: '1RP100' }] })).status).toBe(400);
    const unknown = await post('/api/aois', { name: 'Missing', state: 'qld', pieces: [{ kind: 'property', pfi: '7SP7' }] });
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe('unknown-property');
  });

  it('keeps Victorian AOIs exactly as before (no state, EPSG:7855, Victoria\'s land version)', async () => {
    const res = await post('/api/aois', { name: 'Vic test', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(res.status).toBe(201);
    expect(res.body.aoi.state).toBeUndefined();
    expect(res.body.aoi.crs).toBe('EPSG:7855');
    const version = (await get(`/api/aois/${res.body.id}/variations/${res.body.variationId}/versions/1`)).body;
    expect(version.dataVersions.properties).toBe('interim-test');
    expect(version.settings.rules.roads.on).toBe(true);
  });

  it('answers dwelling candidates from the Queensland index for a Queensland box, Victoria\'s for a Victorian one', async () => {
    const qld = (await get('/api/dwelling-candidates?bbox=151.7,-26.6,151.9,-26.4')).body;
    expect(qld.candidates.map((c: { id: string }) => c.id)).toEqual(['Q000001']);
    expect(qld.version).toBe('ms-buildings-qld-test');
    const vic = (await get('/api/dwelling-candidates?bbox=141.99,-38.02,142.04,-37.98')).body;
    expect(vic.candidates.map((c: { id: string }) => c.id).sort()).toEqual(['C000001', 'C000002', 'C000003']);
    expect(vic.version).toBe('building-clusters-test');
  });

  it('finds Queensland neighbours a route crosses', async () => {
    const { body } = await post('/api/land/crossed', { coordinates: [[151.795, -26.495], [151.825, -26.495]] });
    expect(body.pfis.sort()).toEqual(['1RP100', '2RP100']);
  });
});
