// Raster map values (wind maps) read from a value grid file (format: tools/wind_rasters.py) without GDAL.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';
import { gridFile } from './valueGridFile.ts';

const store = buildFixtureStore();
const tilesDir = join(store.sharedDataDir, 'tiles');
mkdirSync(tilesDir, { recursive: true });
// 4 x 3 cells of 0.1°, top-left at 142.0, -38.0; one no-data cell.
const cells = [
  [7.1, 7.2, 7.3, 7.4],
  [8.1, -9999, 8.3, 8.4],
  [9.1, 9.2, 9.3, 9.4],
];
writeFileSync(join(tilesDir, 'wind-test.values'), gridFile(cells, 2, [142.0, 0.1, 0, -38.0, 0, -0.1]));
writeFileSync(join(tilesDir, 'wind-test.pmtiles'), 'x');
const catalogPath = join(store.sharedDataDir, 'catalog.json');
writeFileSync(
  catalogPath,
  JSON.stringify({
    layers: [
      { id: 'wind-test', kind: 'raster', source: { file: 'wind-test.pmtiles' }, values: { file: 'wind-test.values', measure: 'Mean wind speed at 150 m', units: 'units not stated in the source' } },
      { id: 'no-values', kind: 'raster', source: { file: 'wind-test.pmtiles' } },
      { id: 'missing-file', kind: 'raster', source: { file: 'wind-test.pmtiles' }, values: { file: 'gone.values' } },
    ],
  }),
);
// Another state (catalog/states.json beside the catalogue): its own catalogue and tiles folder, one cell of 0.1°.
mkdirSync(join(tilesDir, 'nsw'), { recursive: true });
mkdirSync(join(store.sharedDataDir, 'nsw'), { recursive: true });
writeFileSync(join(tilesDir, 'nsw', 'gwa-test.values'), gridFile([[8.89]], 2, [150.0, 0.1, 0, -33.0, 0, -0.1]));
writeFileSync(join(tilesDir, 'nsw', 'gwa-test.pmtiles'), 'x');
writeFileSync(
  join(store.sharedDataDir, 'states.json'),
  JSON.stringify({ states: [{ id: 'nsw', name: 'New South Wales', catalog: 'nsw/layers.json', glossary: 'nsw/glossary.json', tiles: 'nsw' }] }),
);
writeFileSync(
  join(store.sharedDataDir, 'nsw', 'layers.json'),
  JSON.stringify({ layers: [{ id: 'gwa-test', kind: 'raster', source: { file: 'gwa-test.pmtiles' }, values: { file: 'gwa-test.values', measure: 'Mean wind speed at 150 m (Global Wind Atlas)', units: 'm/s' } }] }),
);
const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath, webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const f32 = (v: number): number => Math.fround(v);

describe('raster values', () => {
  it('returns the exact source cell under a point, null for no-data or outside', async () => {
    const at = async (lon: number, lat: number) => (await app.inject(`/api/raster-values/wind-test?lon=${lon}&lat=${lat}`)).json();
    expect(await at(142.05, -38.05)).toEqual({ layerId: 'wind-test', value: f32(7.1), measure: 'Mean wind speed at 150 m', units: 'units not stated in the source' });
    expect((await at(142.35, -38.25)).value).toBe(f32(9.4));
    expect((await at(142.25, -38.15)).value).toBe(f32(8.3));
    expect((await at(142.15, -38.15)).value).toBeNull();
    expect((await at(141.9, -38.05)).value).toBeNull();
  });

  it('averages the cells whose centre lies inside a polygon', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/raster-values/wind-test/average',
      payload: { geometry: { type: 'Polygon', coordinates: [[[142.0, -38.0], [142.2, -38.0], [142.2, -38.2], [142.0, -38.2], [142.0, -38.0]]] } },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.cells).toBe(3);
    expect(body.mean).toBeCloseTo((f32(7.1) + f32(7.2) + f32(8.1)) / 3, 6);
    expect(body.min).toBe(f32(7.1));
    const none = await app.inject({ method: 'POST', url: '/api/raster-values/wind-test/average', payload: { geometry: { type: 'Polygon', coordinates: [[[150, -30], [150.1, -30], [150.1, -30.1], [150, -30]]] } } });
    expect(none.json().mean).toBeNull();
  });

  it("reads another state's map from that state's catalogue and tiles folder (?state=)", async () => {
    const res = await app.inject('/api/raster-values/gwa-test?lon=150.05&lat=-33.05&state=nsw');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ layerId: 'gwa-test', value: f32(8.89), measure: 'Mean wind speed at 150 m (Global Wind Atlas)', units: 'm/s' });
    // Not Victoria's: without the state the layer is unknown, and a Victorian map is not in the NSW catalogue.
    expect((await app.inject('/api/raster-values/gwa-test?lon=150.05&lat=-33.05')).statusCode).toBe(404);
    expect((await app.inject('/api/raster-values/wind-test?lon=142.05&lat=-38.05&state=nsw')).statusCode).toBe(404);
    expect((await app.inject('/api/raster-values/gwa-test?lon=150.05&lat=-33.05&state=zz')).statusCode).toBe(400);
    const avg = await app.inject({
      method: 'POST',
      url: '/api/raster-values/gwa-test/average?state=nsw',
      payload: { geometry: { type: 'Polygon', coordinates: [[[150.0, -33.0], [150.1, -33.0], [150.1, -33.1], [150.0, -33.1], [150.0, -33.0]]] } },
    });
    expect(avg.json().mean).toBeCloseTo(f32(8.89), 5);
  });

  it('refuses bad input and maps without values', async () => {
    expect((await app.inject('/api/raster-values/wind-test?lon=x&lat=1')).statusCode).toBe(400);
    expect((await app.inject('/api/raster-values/no-values?lon=142&lat=-38')).statusCode).toBe(404);
    expect((await app.inject('/api/raster-values/unknown?lon=142&lat=-38')).statusCode).toBe(404);
    expect((await app.inject('/api/raster-values/missing-file?lon=142&lat=-38')).statusCode).toBe(503);
    const bad = await app.inject({ method: 'POST', url: '/api/raster-values/wind-test/average', payload: { geometry: { type: 'Point', coordinates: [1, 2] } } });
    expect(bad.statusCode).toBe(400);
  });
});
