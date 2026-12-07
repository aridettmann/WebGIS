// NSW AOIs (7 Dec 2026): ready behind catalog/states.json. While New South Wales has `"aois": false` no NSW AOI can be
// made; once it is true, an AOI is made in the shared store from NSW properties (land-nsw.sqlite beside Victoria's
// land index: Valuer General properties, ids nsw-p<propid>) in the MGA zone of its middle (NSW spans 54, 55 and 56),
// with NSW dwelling candidates (dwellings-nsw.sqlite) and the Victoria-only land rules off. Victoria is unchanged.
// Made-up shapes only. Preliminary prospecting information only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore, polygonWkb } from './fixtureStore.ts';

const square = (x: number, y: number, d = 0.01): number[][][] => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];

/** A fixture store whose states.json gives NSW `aois` as asked, with NSW land and dwelling indexes beside Victoria's. */
async function appWith(nswAois: boolean) {
  const store = buildFixtureStore();
  const root = store.sharedDataDir;
  const catalogDir = join(root, 'catalog');
  mkdirSync(join(catalogDir, 'nsw'), { recursive: true });
  const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));
  write(join(catalogDir, 'states.json'), {
    version: 1,
    states: [
      { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '', aois: true },
      { id: 'nsw', name: 'New South Wales', catalog: 'nsw/layers.json', glossary: 'nsw/glossary.json', tiles: 'nsw', aois: nswAois, victorianRules: false },
    ],
  });
  write(join(catalogDir, 'layers.json'), { version: 2, groups: [], layers: [] });

  // NSW properties near Dubbo (148.6 E: zone 55) and in New England (151.6 E: zone 56), and a Crown reserve.
  const db = new DatabaseSync(join(store.landIndexPath, '..', 'land-nsw.sqlite'));
  db.exec(`CREATE TABLE properties(pfi TEXT PRIMARY KEY, wkb BLOB NOT NULL, area_ha REAL NOT NULL, propnum TEXT, lga TEXT,
           minx REAL, miny REAL, maxx REAL, maxy REAL, tenure TEXT, flag TEXT, locality TEXT, parts INTEGER, lot_area_ha REAL,
           epsg INTEGER, lots INTEGER, reserve_share REAL);
           CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);`);
  const ins = db.prepare('INSERT INTO properties VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const add = (pfi: string, x: number, y: number, flag = '', epsg = 7855) =>
    ins.run(pfi, polygonWkb([square(x, y)]), 101, pfi.replace('nsw-p', ''), null, x, y, x + 0.01, y + 0.01, 'Property', flag, null, 1, null, epsg, 2, null);
  add('nsw-p1001', 148.6, -32.3);
  add('nsw-p1002', 148.61, -32.3);
  add('nsw-p2001', 151.6, -30.5, '', 7856);
  add('nsw-p2002', 151.61, -30.5, '', 7856);
  add('nsw-p9001', 148.7, -32.3, 'reserve');
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('properties_version', 'nsw-property-test');
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('bounds', '148.6,-32.3,151.62,-30.49');
  db.close();

  const dw = new DatabaseSync(join(store.dwellingIndexPath, '..', 'dwellings-nsw.sqlite'));
  dw.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY, lon REAL, lat REAL, dwelling INTEGER, class TEXT,
           count_150m INTEGER, component_n INTEGER, other_n INTEGER, max_span_m REAL);
           CREATE INDEX candidates_lat_lon ON candidates(lat, lon);
           CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);`);
  dw.prepare('INSERT INTO candidates VALUES (?, ?, ?, 1, ?, 1, 1, 0, 10)').run('NSWB000001', 148.605, -32.295, 'building outline');
  dw.prepare('INSERT INTO candidates VALUES (?, ?, ?, 1, ?, 1, 1, 1, 0)').run('NSWD501', 151.605, -30.495, 'NSW mapped dwelling');
  dw.prepare('INSERT INTO meta VALUES (?, ?)').run('dwellings_version', 'nsw-clusters-test');
  dw.close();

  const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(root, 'tiles'), catalogPath: join(catalogDir, 'layers.json'), webDistDir: join(root, 'no-dist'), ...store };
  const app = await buildApp(config, 'tester');
  const post = async (url: string, payload: unknown) => {
    const res = await app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
    return { status: res.statusCode, body: res.json() };
  };
  const get = async (url: string) => {
    const res = await app.inject(url);
    return { status: res.statusCode, body: res.json() };
  };
  return { app, post, get };
}

const off = await appWith(false);
const on = await appWith(true);
afterAll(async () => {
  await off.app.close();
  await on.app.close();
});

const nswAoi = (name: string, pfis: string[]) => ({ name, state: 'nsw', pieces: pfis.map((pfi) => ({ kind: 'property', pfi })) });

describe('NSW AOIs while New South Wales has "aois": false', () => {
  it('refuses an NSW AOI and lists none, even with the NSW indexes on this computer', async () => {
    expect((await off.post('/api/aois', nswAoi('Dubbo', ['nsw-p1001']))).status).toBe(400);
    expect((await off.get('/api/aois?state=nsw')).body.aois).toEqual([]);
  });

  it('does not read the NSW indexes (a state without AOIs has none)', async () => {
    const { body } = await off.get('/api/land/properties?ids=100,nsw-p1001');
    expect(body.features.map((f: { id: string }) => f.id)).toEqual(['100']);
    expect(body.missing).toEqual(['nsw-p1001']);
  });

  it('keeps Victorian AOIs exactly as before', async () => {
    const res = await off.post('/api/aois', { name: 'Vic test', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(res.status).toBe(201);
    expect(res.body.aoi.state).toBeUndefined();
    expect(res.body.aoi.crs).toBe('EPSG:7855');
  });
});

describe('NSW AOIs once New South Wales has "aois": true', () => {
  it('looks NSW properties up beside Victorian ones', async () => {
    const { body } = await on.get('/api/land/properties?ids=100,nsw-p1001,nsw-p404');
    expect(body.features.map((f: { id: string }) => f.id).sort()).toEqual(['100', 'nsw-p1001']);
    expect(body.missing).toEqual(['nsw-p404']);
    expect(body.features.find((f: { id: string }) => f.id === 'nsw-p1001').properties).toMatchObject({ pfi: 'nsw-p1001', areaHa: 101, propnum: '1001', lga: null });
  });

  it('makes a Central-West AOI in MGA zone 55 and a New England AOI in zone 56', async () => {
    const dubbo = await on.post('/api/aois', nswAoi('Dubbo test', ['nsw-p1001', 'nsw-p1002']));
    expect(dubbo.status, JSON.stringify(dubbo.body)).toBe(201);
    expect(dubbo.body.aoi).toMatchObject({ state: 'nsw', crs: 'EPSG:7855' });
    expect(dubbo.body.derived.propertyCount).toBe(2);
    // Two 0.01 degree squares at 32.3 S: about 2 x 104 ha.
    expect(dubbo.body.derived.areaHa).toBeGreaterThan(200);
    expect(dubbo.body.derived.areaHa).toBeLessThan(214);
    const ne = await on.post('/api/aois', nswAoi('New England test', ['nsw-p2001', 'nsw-p2002']));
    expect(ne.status).toBe(201);
    expect(ne.body.aoi).toMatchObject({ state: 'nsw', crs: 'EPSG:7856' });
    const version = (await on.get(`/api/aois/${dubbo.body.id}/variations/${dubbo.body.variationId}/versions/1`)).body;
    expect(version.dataVersions.properties).toBe('nsw-property-test');
    const rules = version.settings.rules;
    for (const key of ['wetlands', 'watercourses', 'transmission', 'roads', 'airports', 'terrain', 'brolgaGoldenPlains']) expect(rules[key].on).toBe(false);
    expect(rules.dwellings.on).toBe(true);
    expect(rules.keepOuts.on).toBe(true);
    const ids = async (url: string) => (await on.get(url)).body.aois.map((a: { id: string }) => a.id);
    expect((await ids('/api/aois?state=nsw')).sort()).toEqual([dubbo.body.id, ne.body.id].sort());
    expect(await ids('/api/aois?state=vic')).not.toContain(dubbo.body.id);
  });

  it("refuses an NSW Crown reserve in a layout (flag reserve), as Queensland's reserves", async () => {
    const res = await on.post('/api/aois', nswAoi('With a reserve', ['nsw-p1001', 'nsw-p9001']));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('reserve-not-allowed');
  });

  it('refuses unknown NSW properties', async () => {
    const unknown = await on.post('/api/aois', nswAoi('Missing', ['nsw-p404']));
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe('unknown-property');
  });

  it('answers NSW dwelling candidates for an NSW box', async () => {
    const dubbo = (await on.get('/api/dwelling-candidates?bbox=148.5,-32.4,148.7,-32.2')).body;
    expect(dubbo.candidates.map((c: { id: string }) => c.id)).toEqual(['NSWB000001']);
    expect(dubbo.version).toBe('nsw-clusters-test');
    const ne = (await on.get('/api/dwelling-candidates?bbox=151.5,-30.6,151.7,-30.4')).body;
    expect(ne.candidates.map((c: { id: string }) => c.id)).toEqual(['NSWD501']);
  });

  it('finds NSW neighbours a route crosses', async () => {
    const { body } = await on.post('/api/land/crossed', { coordinates: [[148.595, -32.295], [148.625, -32.295]] });
    expect(body.pfis.sort()).toEqual(['nsw-p1001', 'nsw-p1002']);
  });
});
