// Access tracks on the server: saved per turbine layout as a new version and carried by every other save; the roads
// with their class; vegetation read in pieces; the company limits offered but never stored; the exports.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_CHOICES, encodeLine, normaliseTrackPlan, turbinesCode, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import { inBoxSplit, readRoadClasses, roadsWithAccess } from '../src/accessTrackRoutes.ts';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { badRequest } from '../src/errors.ts';
import { unzip } from '../src/export/zip.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const dir = mkdtempSync(join(tmpdir(), 'webgis-tracks-'));
const limitsPath = join(dir, 'limits.json');
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(dir, 'layers.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), sharedDataDir: store.sharedDataDir, localDataDir: join(store.sharedDataDir, '..', 'local'), landIndexPath: store.landIndexPath, dwellingIndexPath: store.dwellingIndexPath, landRulesIndexPath: store.landRulesIndexPath, accessTrackLimitsPath: limitsPath };
const app = await buildApp(config, 'tester');
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const AOI = '/api/aois/aoi-10-c3d4/variations/v2-bb';
const latest = () => {
  const d = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions');
  return JSON.parse(readFileSync(join(d, readdirSync(d).sort().at(-1)!), 'utf8'));
};
const post = async (path: string, payload: object) => {
  const r = await app.inject({ method: 'POST', url: `${AOI}/${path}`, payload });
  return { status: r.statusCode, body: r.json() };
};
const TURBINES = [{ id: 'T001', lon: 142.005, lat: -37.995, kept: true }];
const plan = (extra: object = {}): TrackPlan =>
  normaliseTrackPlan({
    at: '2026-12-10T00:00:00Z', choices: DEFAULT_CHOICES, turbines: turbinesCode(TURBINES), land: 'x', gaps: ['ground'],
    tracks: [{ id: 'S1', main: false, lengthM: 500, turbines: ['T001'], from: 'E1', to: 'T001', line: encodeLine([[142.005, -38], [142.005, -37.995]]) }],
    entrances: [{ id: 'E1', at: [142.005, -38], turbines: ['T001'] }], creeks: encodeLine([[142.005, -37.998]]),
    problems: [{ kind: 'bend', at: [142.005, -37.997], value: 40 }], notReached: [],
    summary: { totalKm: 0.5, mainKm: 0, newKm: 0.5, turbines: 1, reached: 1, entrances: 1, crossings: 0, creeks: 1, vegetationKm: 0, steepestPct: null, overKm: null, nearKm: null, properties: 1, nearestHouseM: 700 },
    ...extra,
  })!;

describe('saving access tracks', { timeout: 30000 }, () => {
  it('is a new version that keeps everything else; stale, unreadable and unknown-layout saves are refused', async () => {
    const before = latest();
    expect((await post('access-tracks', { basedOn: before.version, layoutId: 'layout-1', plan: plan(), label: 'Access tracks: planned' })).status).toBe(200);
    const saved = latest();
    expect([saved.version, saved.basedOn, saved.label]).toEqual([before.version + 1, before.version, 'Access tracks: planned']);
    expect(saved.accessTracks.plans['layout-1']).toEqual({ ...plan(), by: 'tester' });
    expect(saved.pieces).toEqual(before.pieces);
    expect(saved.settings).toEqual(before.settings);
    expect((await post('access-tracks', { basedOn: before.version, layoutId: 'layout-1', plan: null })).body.error.code).toBe('stale');
    expect((await post('access-tracks', { basedOn: saved.version, layoutId: 'layout-1', plan: { tracks: 'no' } })).status).toBe(422);
    expect((await post('access-tracks', { basedOn: saved.version, layoutId: 'layout-9', plan: plan() })).status).toBe(400);
    expect(latest().version).toBe(saved.version);
  });

  it('other saves carry it, the ACCIONA layout has its own, and null takes one away', async () => {
    expect((await post('turbines', { basedOn: latest().version, turbines: TURBINES })).status).toBeLessThan(300);
    expect(latest().turbines).toHaveLength(1);
    expect(latest().accessTracks.plans['layout-1'].tracks).toHaveLength(1);
    expect((await post('access-tracks', { basedOn: latest().version, layoutId: 'acciona', plan: plan({ short: true }) })).status).toBe(200);
    expect(Object.keys(latest().accessTracks.plans).sort()).toEqual(['acciona', 'layout-1']);
    await post('access-tracks', { basedOn: latest().version, layoutId: 'acciona', plan: null });
    expect(Object.keys(latest().accessTracks.plans)).toEqual(['layout-1']);
  });

  it('is exported with the turbine layout: lines, entrances and crossings, problems, and the summary in words', async () => {
    const res = await app.inject('/api/aois/aoi-10-c3d4/export?formats=geojson,kmz,shp&what=access_tracks&vid=v2-bb');
    expect(res.statusCode).toBe(200);
    const files = unzip(res.rawPayload);
    const json = (n: string) => JSON.parse(files.find((x) => x.name.endsWith(`${n}.geojson`))!.data.toString('utf8')).features;
    expect(json('access_tracks')[0]).toMatchObject({ geometry: { type: 'LineString' }, properties: { type: 'To one turbine', length_m: 500, turbines: 'T001' } });
    expect(json('track_entrances').map((x: { properties: { type: string } }) => x.properties.type)).toEqual(['Entrance', 'Creek crossing']);
    expect(json('track_problems')[0].properties.problem).toBe('Bend too tight, about 40 m radius');
    expect(files.some((x) => x.name.endsWith('access_tracks.shp'))).toBe(true);
    const readme = files.find((x) => x.name.endsWith('README.txt'))!.data.toString('utf8');
    expect(readme).toContain('Total length: 0.5 km');
    expect(readme).toContain('Gradients not checked');
    expect(readme).not.toContain('have moved');
  });
});

describe('the company limits', () => {
  it('are offered while their file is there, named settings only, and never saved or exported', async () => {
    expect((await app.inject('/api/access-tracks/limits')).json()).toEqual({ available: false });
    writeFileSync(limitsPath, JSON.stringify({ about: 'invented', settings: { trackWidthM: 7.77, dial: 1, hardstandM2: 'x' } }));
    const r = await app.inject('/api/access-tracks/limits');
    expect(r.json()).toEqual({ available: true, settings: { trackWidthM: 7.77 } });
    expect(r.headers['cache-control']).toBe('no-store');
    const sent = { ...plan(), choices: { ...DEFAULT_CHOICES, limits: 'company', own: { trackWidthM: 7.77 } }, settings: { trackWidthM: 7.77 } };
    expect((await post('access-tracks', { basedOn: latest().version, layoutId: 'layout-1', plan: sent })).status).toBe(200);
    expect(JSON.stringify(latest())).not.toContain('7.77');
    const files = unzip((await app.inject('/api/aois/aoi-10-c3d4/export?formats=geojson,csv,html&what=access_tracks&vid=v2-bb')).rawPayload);
    const all = files.map((x) => x.data.toString('utf8')).join('\n');
    expect(all).not.toContain('7.77');
    expect(all).not.toContain('Land cleared');
    expect(all).toContain('Company limits.');
  });
});

describe('roads and vegetation', () => {
  const g = { type: 'LineString' as const, coordinates: [] as number[][] };
  it('freeways and 4WD tracks are closed, highways avoided, others and other states’ roads ordinary', () => {
    const path = join(dir, 'classes.json');
    writeFileSync(path, JSON.stringify({ version: 'v1', freeway: [5], highway: [7, 3], track: [20] }));
    const classes = readRoadClasses(path)!;
    const ids = ['430:5', '430:7', '430:10:2', '430:20', '430:6', 'qld-scr:5'];
    const { roads, classed } = roadsWithAccess(ids.map((id) => ({ id, g })) as never, 'v1', classes);
    expect(classed).toBe(true);
    expect(roads.map((r) => r.access ?? 'normal')).toEqual(['none', 'avoid', 'avoid', 'none', 'normal', 'normal']);
    // A list made for another index is not trusted.
    expect(roadsWithAccess(ids.map((id) => ({ id, g })) as never, 'v2', classes)).toMatchObject({ classed: false });
    expect(readRoadClasses(join(dir, 'missing.json'))).toBeNull();
  });

  it('the list in the repository can be read', () => {
    const c = readRoadClasses(join(import.meta.dirname, '../../../catalog/road-classes-vic.json'))!;
    expect(c.version).toMatch(/^land-rules-/);
    expect(c.access.size).toBeGreaterThan(50_000);
  });

  it('the roads route answers without the list', async () => {
    const r = await app.inject('/api/access-tracks/roads?bbox=141.9,-38.1,142.1,-37.9');
    expect(r.statusCode).toBe(200);
    expect(r.json().classed).toBe(false);
    expect(r.json().roads.length).toBeGreaterThan(0);
  });

  it('a box with too many features is read in quarters, each feature once; other errors pass', () => {
    let reads = 0;
    const read = ([w, , e]: [number, number, number, number]) => {
      reads++;
      if (e - w > 0.5) throw badRequest('Too many features in that area. Ask for a smaller area.');
      return [{ id: `f${w}`, g: { type: 'Point', coordinates: [w, 0] } }, { id: 'across', g: { type: 'Point', coordinates: [0.5, 0.5] } }] as never;
    };
    expect(inBoxSplit(read, [0, 0, 1, 1]).map((x) => x.id).sort()).toEqual(['across', 'f0', 'f0.5']);
    expect(reads).toBe(5);
    expect(() => inBoxSplit(() => { throw badRequest('No such layer.'); }, [0, 0, 1, 1])).toThrow('No such layer.');
  });
});
