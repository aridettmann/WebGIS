// Ground elevations for terrain screening (POST /api/terrain/grid), read from a value grid like the one
// tools/build_terrain.py writes. Synthetic ground: an even 30% slope rising to the east near 143.9°E, 37.9°S.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fromMga, toMga } from '@webgis/geometry/land';
import { withEpsg } from '@webgis/geometry/crs';
import { terrainMeasures, cellAt } from '@webgis/geometry/terrain';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { terrainGridFor } from '../src/terrainRoutes.ts';
import { buildFixtureStore } from './fixtureStore.ts';
import { gridFile } from './valueGridFile.ts';

const store = buildFixtureStore();
const tilesDir = join(store.sharedDataDir, 'tiles-terrain');
mkdirSync(tilesDir, { recursive: true });
const catalogPath = join(store.sharedDataDir, 'catalog-terrain.json');
writeFileSync(catalogPath, JSON.stringify({ layers: [] }));
const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath, webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const [CX, CY] = toMga(143.9, -37.9);
const ll = (x: number, y: number): number[] => fromMga(CX + x, CY + y);
const square = (s: number) => ({ type: 'Polygon', coordinates: [[ll(0, 0), ll(s, 0), ll(s, s), ll(0, s), ll(0, 0)]] });

describe('terrain grid', () => {
  it('says plainly when the elevations are not on this computer', async () => {
    expect((await app.inject('/api/capabilities')).json().terrain).toBe(false);
    const r = await app.inject({ method: 'POST', url: '/api/terrain/grid', payload: { boundary: square(2000) } });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('no-elevation');
  });

  it('rejects a boundary that is not lon/lat', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/terrain/grid', payload: { boundary: { type: 'Polygon', coordinates: [[[400000, 5800000]]] } } });
    expect(r.statusCode).toBe(400);
  });

  it('samples 25 m cells over the AOI plus 500 m, and the slope reads 30%', async () => {
    // 0.0005° cells (about 44 m east-west) from 143.85°E, -37.85°: z rises 30 m per 100 m eastwards.
    const n = 240;
    const cells: number[][] = [];
    for (let r = 0; r < n; r++) {
      const row: number[] = [];
      for (let c = 0; c < n; c++) {
        const lon = 143.85 + (c + 0.5) * 0.0005;
        const lat = -37.85 - (r + 0.5) * 0.0005;
        row.push(0.3 * toMga(lon, lat)[0] - 0.3 * CX + 500);
      }
      cells.push(row);
    }
    writeFileSync(join(tilesDir, 'ground-elevation.values'), gridFile(cells, 64, [143.85, 0.0005, 0, -37.85, 0, -0.0005]));
    expect((await app.inject('/api/capabilities')).json().terrain).toBe(true);

    const r = await app.inject({ method: 'POST', url: '/api/terrain/grid', payload: { boundary: square(2000) } });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.step).toBe(25);
    expect(body.cols).toBeGreaterThanOrEqual(3000 / 25);
    expect(body.wind).toBeNull();
    const z = new Float32Array(Buffer.from(body.z, 'base64').buffer.slice(0));
    expect(z.length).toBe(body.cols * body.rows);
    const grid = { id: body.id, x0: body.x0, y0: body.y0, step: body.step, cols: body.cols, rows: body.rows, z };
    const m = terrainMeasures(grid);
    const i = cellAt(grid, CX + 1000, CY + 1000);
    // Nearest-cell sampling of 44 m source cells: within a couple of percent of 30%.
    expect(m.slope[i]).toBeGreaterThan(27);
    expect(m.slope[i]).toBeLessThan(33);
  });

  it('works in the MGA zone the browser asks for (?crs=), EPSG:7855 without it', async () => {
    const plain = (await app.inject({ method: 'POST', url: '/api/terrain/grid', payload: { boundary: square(2000) } })).json();
    const in54 = (await app.inject({ method: 'POST', url: '/api/terrain/grid?crs=EPSG:7854', payload: { boundary: square(2000) } })).json();
    const [x54, y54] = withEpsg(7854, () => toMga(143.9, -37.9));
    // The grid starts 500 m (rounded to a cell) left of and below the AOI's corner, in each zone's own metres.
    expect(Math.abs(plain.x0 - (CX - 500))).toBeLessThan(50);
    expect(Math.abs(in54.x0 - (x54 - 500))).toBeLessThan(50);
    expect(Math.abs(in54.y0 - (y54 - 500))).toBeLessThan(200);
    expect(Math.abs(in54.x0 - plain.x0)).toBeGreaterThan(100_000);
  });

  it('uses coarser cells for a very large AOI', () => {
    const g = terrainGridFor([0, 0, 60_000, 60_000]);
    expect(g.step).toBeGreaterThan(25);
    expect(g.cols * g.rows).toBeLessThanOrEqual(1_500_000);
  });
});
