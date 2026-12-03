// Ground height tiles for the 3D view (GET /api/terrain/dem/:z/:x/:y): Mapbox terrain-RGB PNGs read from the value
// grid tools/build_terrain.py writes. Synthetic ground: 0.0005° cells from 143.85°E, 37.85°S, z = 100 + 1000 * (lon - 143.85).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';
import { gridFile } from './valueGridFile.ts';

const store = buildFixtureStore();
const tilesDir = join(store.sharedDataDir, 'tiles-dem');
mkdirSync(tilesDir, { recursive: true });
const catalogPath = join(store.sharedDataDir, 'catalog-dem.json');
writeFileSync(catalogPath, JSON.stringify({ layers: [] }));
const config: Config = { port: 0, host: '127.0.0.1', tilesDir, catalogPath, webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const tileOf = (lon: number, lat: number, z: number): [number, number] => {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};

/** Height of each pixel of a terrain-RGB PNG written by the server (unfiltered rows). */
function heights(png: Buffer): number[] {
  let at = 8;
  const idat: Buffer[] = [];
  let width = 0;
  while (at < png.length) {
    const len = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') width = data.readUInt32BE(0);
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const out: number[] = [];
  for (let r = 0; r * (width * 3 + 1) < raw.length; r++)
    for (let c = 0; c < width; c++) {
      const i = r * (width * 3 + 1) + 1 + c * 3;
      out.push(-10000 + (raw[i]! * 65536 + raw[i + 1]! * 256 + raw[i + 2]!) / 10);
    }
  return out;
}

describe('ground height tiles', () => {
  it('answers 404 while the elevations are not on this computer', async () => {
    const [x, y] = tileOf(143.9, -37.9, 12);
    expect((await app.inject(`/api/terrain/dem/12/${x}/${y}`)).statusCode).toBe(404);
  });

  it('encodes the ground as terrain-RGB, flat below zoom 8 and outside the data', async () => {
    const n = 240;
    const cells: number[][] = [];
    for (let r = 0; r < n; r++) cells.push(Array.from({ length: n }, (_, c) => 100 + 1000 * (c + 0.5) * 0.0005));
    writeFileSync(join(tilesDir, 'ground-elevation.values'), gridFile(cells, 64, [143.85, 0.0005, 0, -37.85, 0, -0.0005]));
    const [x, y] = tileOf(143.9, -37.9, 12);
    const r = await app.inject(`/api/terrain/dem/12/${x}/${y}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    const h = heights(r.rawPayload);
    expect(h).toHaveLength(256 * 256);
    // Pixel centres of the tile's top row: ground rises 0.5 m per 0.0005° eastwards from 100 m at 143.85°E.
    const west = (x / 4096) * 360 - 180;
    for (const c of [10, 128, 250]) {
      const lon = west + ((c + 0.5) / 256) * (360 / 4096);
      if (lon > 143.85 && lon < 143.97) expect(Math.abs(h[c]! - (100 + 1000 * (lon - 143.85)))).toBeLessThan(0.6);
    }
    const low = heights((await app.inject(`/api/terrain/dem/6/${tileOf(143.9, -37.9, 6).join('/')}`)).rawPayload);
    expect(new Set(low)).toEqual(new Set([0]));
    expect((await app.inject('/api/terrain/dem/13/0/0')).statusCode).toBe(400);
  });
});
