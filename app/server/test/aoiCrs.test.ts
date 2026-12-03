// Each AOI's own MGA zone on the server (aoiCrs.ts): stored with a new AOI, returned by the API, used for the
// saved area, kept apart between AOIs in different zones, and carried by AOI files. Temporary store only;
// the NSW AOI here is written straight into the store (AOIs cannot be made outside Victoria yet).
import { readFileSync } from 'node:fs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { areaHa } from '@webgis/geometry';
import { withEpsg } from '@webgis/geometry/crs';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = {
  port: 0,
  host: '127.0.0.1',
  tilesDir: join(store.sharedDataDir, 'no-tiles'),
  catalogPath: join(store.sharedDataDir, 'no-catalog.json'),
  webDistDir: join(store.sharedDataDir, 'no-dist'),
  ...store,
};
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const aoisDir = join(store.sharedDataDir, 'aois');
const read = (...parts: string[]) => JSON.parse(readFileSync(join(aoisDir, ...parts), 'utf8'));
const json = async (method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};

/** A drawn square (lon/lat) of `d` degrees. */
const drawn = (id: string, x: number, y: number, d = 0.02) => ({
  kind: 'shape',
  id,
  origin: 'drawn',
  geometry: { type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] },
});

/** An AOI written straight into the store, with one empty version. */
function storedAoi(id: string, extra: Record<string, unknown>): void {
  const dir = join(aoisDir, id);
  mkdirSync(join(dir, 'variations', 'main-1', 'versions'), { recursive: true });
  writeFileSync(join(dir, 'aoi.json'), JSON.stringify({ schema: 1, id, name: id, number: null, color: '#e4572e', createdAt: '2026-12-03T00:00:00Z', createdBy: 'tester', abandoned: null, activeVariationId: 'main-1', variationOrder: ['main-1'], ...extra }));
  writeFileSync(join(dir, 'variations', 'main-1', 'variation.json'), JSON.stringify({ id: 'main-1', name: 'Main', createdAt: '2026-12-03T00:00:00Z', createdBy: 'tester', binned: null }));
  writeFileSync(
    join(dir, 'variations', 'main-1', 'versions', '0001.json'),
    JSON.stringify({ schema: 1, aoiId: id, variationId: 'main-1', version: 1, basedOn: null, savedAt: '2026-12-03T00:00:00Z', savedBy: 'tester', label: 'Created', settings: { gapJoinM: 30 }, pieces: [] }),
  );
}

// The NSW mid-north coast (zone 56; the layout checks still only take points inside a box around Victoria, which
// reaches 30°S) and an AOI there; a second one stored without crs (= 7855, like every old AOI).
const NSW = { lon: 152.9, lat: -31.4 };
storedAoi('aoi-nsw-56', { state: 'nsw', crs: 'EPSG:7856' });
storedAoi('aoi-old-nocrs', {});

describe('the AOI projection on the server', () => {
  it('stores EPSG:7855 with a new Victorian AOI and returns it from the API', async () => {
    const made = await json('POST', '/api/aois', { name: 'AOI 77', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(made.status).toBe(201);
    expect(read(made.body.id, 'aoi.json').crs).toBe('EPSG:7855');
    expect(made.body.aoi.crs).toBe('EPSG:7855');
    expect((await json('GET', `/api/aois/${made.body.id}`)).body.crs).toBe('EPSG:7855');
    const listed = (await json('GET', '/api/aois')).body.aois as { id: string; crs?: string }[];
    expect(listed.find((a) => a.id === made.body.id)?.crs).toBe('EPSG:7855');
    expect(listed.find((a) => a.id === 'aoi-nsw-56')?.crs).toBe('EPSG:7856');
    // Victoria's saved area is the zone 55 area, exactly as before.
    const v1 = read(made.body.id, 'variations', made.body.variationId, 'versions', '0001.json');
    expect(Math.abs(areaHa(v1.derived.boundary) - v1.derived.areaHa) * 10_000).toBeLessThan(0.01);
  });

  it('saves the area of an AOI in its own zone, and an AOI with no crs in EPSG:7855', async () => {
    const piece = drawn('s1', NSW.lon, NSW.lat);
    const [nsw, old] = await Promise.all([
      json('POST', '/api/aois/aoi-nsw-56/variations/main-1/versions', { basedOn: 1, pieces: [piece] }),
      json('POST', '/api/aois/aoi-old-nocrs/variations/main-1/versions', { basedOn: 1, pieces: [piece] }),
    ]);
    expect([nsw.status, old.status], JSON.stringify([nsw.body, old.body])).toEqual([201, 201]);
    const nswArea = read('aoi-nsw-56', 'variations', 'main-1', 'versions', '0002.json').derived.areaHa as number;
    const oldArea = read('aoi-old-nocrs', 'variations', 'main-1', 'versions', '0002.json').derived.areaHa as number;
    const square = piece.geometry as { type: 'Polygon'; coordinates: number[][][] };
    const in56 = withEpsg(7856, () => areaHa(square));
    const in55 = withEpsg(7855, () => areaHa(square));
    expect(Math.abs(nswArea - in56) / in56).toBeLessThan(1e-6);
    expect(Math.abs(oldArea - in55) / in55).toBeLessThan(1e-6);
    // 6° from zone 55's central meridian the zone 55 area is about 0.8 % too big.
    expect(oldArea / nswArea).toBeGreaterThan(1.006);
  });

  it('carries the state and projection through an AOI file', async () => {
    const file = (await app.inject('/api/aois/aoi-nsw-56/aoi-file')).json();
    expect(file.aoi).toMatchObject({ state: 'nsw', crs: 'EPSG:7856' });
    const made = await app.inject({ method: 'POST', url: '/api/aoi-files', payload: file });
    expect(made.statusCode).toBe(201);
    expect(read(made.json().id, 'aoi.json')).toMatchObject({ state: 'nsw', crs: 'EPSG:7856' });
    // A Victorian file (no crs) stays without one: EPSG:7855 when read.
    const vic = (await app.inject('/api/aois/aoi-old-nocrs/aoi-file')).json();
    expect(vic.aoi.crs).toBeUndefined();
    const vicMade = await app.inject({ method: 'POST', url: '/api/aoi-files', payload: vic });
    expect(read(vicMade.json().id, 'aoi.json').crs).toBeUndefined();
  });
});
