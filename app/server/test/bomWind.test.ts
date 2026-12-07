// Bureau of Meteorology 150 m wind roses from a local file: the nearest square's rose is saved; a direction set by
// hand is kept; a rose from another source is kept unless switching is asked for; outside the grid is refused in
// words; the capability follows the file. A tiny invented roses file stands in for the real one; no request leaves.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import type { Fetcher } from '../src/wind/atlasRoutes.ts';
import { checkProduct, nearestSquare, roseFrom, roseProducts, stateRoseFiles, type RoseProduct } from '../src/wind/bomRoutes.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const SECTORS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
/** A grid of 0.11° squares; square i's strongest sector is (i % 12) * 30°. */
function product(lon0: number, cols: number, lat0: number, rows: number): RoseProduct {
  const lons = Array.from({ length: cols }, (_, i) => Math.round((lon0 + i * 0.11) * 1000) / 1000);
  const lats = Array.from({ length: rows }, (_, i) => Math.round((lat0 + i * 0.11) * 1000) / 1000);
  const freq = Array.from({ length: cols * rows }, (_, i) => SECTORS.map((_, k) => (k === i % 12 ? 25 : 75 / 11)));
  return { source: 'bom', sourceName: 'Bureau of Meteorology BARRA-R2', licence: 'CC BY 4.0', heightM: 150, period: '2008–2017', months: 120, hours: 87672, builtAt: '2026-11-21T10:00:00.000Z', sectorsDeg: SECTORS, grid: { cols, rows, lons, lats }, freq };
}

const store = buildFixtureStore();
const dir = join(store.sharedDataDir, '..', 'roses');
mkdirSync(dir, { recursive: true });
const covering = product(141.5, 11, -39, 46);
writeFileSync(join(dir, 'roses.json'), JSON.stringify(covering));
writeFileSync(join(dir, 'far.json'), JSON.stringify(product(147, 3, -36, 3)));
const base: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const sent: string[] = [];
const fetcher: Fetcher = async (url) => {
  sent.push(url);
  return { status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ height: 150, rose: SECTORS.map((d) => ({ center_degrees: d, value: d === 180 ? 0.3 : 0.7 / 11 })) }) };
};
const none = await buildApp({ ...base, windRosesPath: join(dir, 'missing.json') }, 'tester', { fetcher });
const app = await buildApp({ ...base, windRosesPath: join(dir, 'roses.json'), outside: { globalWindAtlas: true } }, 'tester', { fetcher });
const far = await buildApp({ ...base, windRosesPath: join(dir, 'far.json') }, 'tester', { fetcher });
// Another state's roses beside the main file (wind-roses-<state>.json): Victoria's grid misses the AOI, the other holds it.
const multiDir = join(store.sharedDataDir, '..', 'roses-multi');
mkdirSync(multiDir, { recursive: true });
writeFileSync(join(multiDir, 'wind-roses.json'), JSON.stringify(product(147, 3, -36, 3)));
writeFileSync(join(multiDir, 'wind-roses-tas.json'), JSON.stringify(covering));
writeFileSync(join(multiDir, 'wind-roses-tas.json.2026-12-07T00-00-00-000Z.bak'), 'not read');
const multi = await buildApp({ ...base, windRosesPath: join(multiDir, 'wind-roses.json') }, 'tester', { fetcher });
afterAll(async () => {
  await none.close();
  await app.close();
  await far.close();
  await multi.close();
});
const URL = '/api/aois/aoi-10-c3d4/variations/v2-bb/wind/bom';
const latest = () => {
  const d = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions');
  return JSON.parse(readFileSync(join(d, readdirSync(d).sort().at(-1)!), 'utf8'));
};

describe('nearest square', () => {
  it('takes the square whose centre is nearest, and nothing beyond the outer squares', () => {
    const g = covering.grid;
    expect(nearestSquare(g, 141.5, -39)).toEqual({ index: 0, lon: 141.5, lat: -39 });
    expect(nearestSquare(g, 141.66, -38.94)).toEqual({ index: 11 + 1, lon: 141.61, lat: -38.89 });
    expect(nearestSquare(g, 141.45, -39.05)?.index).toBe(0); // within half a square of the edge
    expect(nearestSquare(g, 141.4, -39)).toBeNull();
    expect(nearestSquare(g, 142, -33)).toBeNull();
  });
  it('accepts only a file of the expected shape', () => {
    expect(checkProduct(covering)).not.toBeNull();
    expect(checkProduct({ ...covering, source: 'gwa' })).toBeNull();
    expect(checkProduct({ ...covering, freq: covering.freq.slice(1) })).toBeNull();
  });
});

describe('POST …/wind/bom', () => {
  it('says whether this computer has the roses', async () => {
    expect((await none.inject('/api/capabilities')).json().windRoses).toBe(false);
    expect((await app.inject('/api/capabilities')).json().windRoses).toBe(true);
    const r = await none.inject({ method: 'POST', url: URL });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('no-wind-roses');
  });

  it('saves the nearest square’s rose and turns the rows to its top sector, without any outside request', async () => {
    const r = await app.inject({ method: 'POST', url: URL });
    expect(r.statusCode).toBe(200);
    const v = latest();
    expect(v.label).toBe('Wind rose (Bureau of Meteorology)');
    const rose = v.settings.wind.rose;
    expect(rose).toMatchObject({ kind: 'frequency', source: 'bom', sourceName: 'Bureau of Meteorology BARRA-R2', heightM: 150, period: '2008–2017', capturedAt: '2026-11-21T10:00:00.000Z' });
    const sq = nearestSquare(covering.grid, rose.samplePoint[0], rose.samplePoint[1])!;
    const top = (sq.index % 12) * 30;
    expect(r.json().square).toEqual({ lon: sq.lon, lat: sq.lat });
    expect(v.settings.wind).toMatchObject({ fromDeg: top, source: 'bom' });
    expect(rose.sectors).toHaveLength(12);
    expect(rose.sectors.find((s: { deg: number }) => s.deg === top).pct).toBe(25);
    expect(sent).toHaveLength(0);
  });

  it('keeps a rose from another source unless switching is asked for, and keeps a direction set by hand', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v2-bb/wind/atlas' })).statusCode).toBe(200);
    expect(latest().settings.wind.rose.source).toBe('gwa');
    const kept = await app.inject({ method: 'POST', url: URL });
    expect(kept.statusCode).toBe(409);
    expect(kept.json().error.code).toBe('has-rose');
    expect(latest().settings.wind.rose.source).toBe('gwa');
    await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines', payload: { basedOn: latest().version, turbines: [], settings: { wind: { fromDeg: 123, source: 'manual' } } } });
    const switched = await app.inject({ method: 'POST', url: URL, payload: { replace: true } });
    expect(switched.statusCode).toBe(200);
    expect(switched.json().kept).toBe(true);
    expect(latest().settings.wind).toMatchObject({ fromDeg: 123, source: 'manual', rose: { source: 'bom' } });
  });

  it('refuses in plain words when the AOI is outside the grid', async () => {
    const r = await far.inject({ method: 'POST', url: URL, payload: { replace: true } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('outside-grid');
    expect(r.json().error.message).toMatch(/outside the area/);
  });

  it("uses another state's grid beside the main file when the main grid does not hold the AOI", async () => {
    expect(stateRoseFiles(join(multiDir, 'wind-roses.json')).map((f) => basename(f))).toEqual(['wind-roses-tas.json']);
    const r = await multi.inject({ method: 'POST', url: URL, payload: { replace: true } });
    expect(r.statusCode).toBe(200);
    expect(r.json().rose.source).toBe('bom');
    // The main grid comes first where both hold a point.
    const both = await roseProducts(join(multiDir, 'wind-roses.json'));
    expect(both).toHaveLength(2);
    expect(roseFrom(both, [147.05, -35.95])).toMatchObject({ square: { lon: 147, lat: -36 } });
    expect(roseFrom(both, [100, 0])).toBe('outside');
  });
});
