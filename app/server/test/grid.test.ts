// Grid saves (proposed substations, routes, route distance, transmission rule) and properties crossed by a route.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const json = async (method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const read = (...parts: string[]) => JSON.parse(readFileSync(join(store.sharedDataDir, 'aois', ...parts), 'utf8'));
const URL_G = '/api/aois/aoi-10-c3d4/variations/v2-bb/grid';
const SUB = { id: 'ss-1', name: 'Substation 1', lon: 142.005, lat: -37.995 };
const ROUTE = { id: 'rt-1', name: 'To the line', coordinates: [[142.005, -37.995], [142.015, -37.995]] };

describe('POST …/grid', () => {
  it('saves substations, routes, the route distance and the transmission rule as a new version "Grid"', async () => {
    const { status, body } = await json('POST', URL_G, { basedOn: 1, substations: [SUB], routes: [ROUTE], grid: { routeM: 150 }, rules: { transmission: { on: true, m: 400 } } });
    expect(status).toBe(201);
    expect(body.label).toBe('Grid');
    const v = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', `000${body.version}.json`);
    expect(v.substations).toEqual([{ ...SUB, by: 'tester', at: expect.any(String) }]);
    expect(v.routes[0].coordinates).toEqual(ROUTE.coordinates);
    expect(v.settings.grid).toEqual({ routeM: 150 });
    expect(v.settings.rules.transmission).toEqual({ on: true, m: 400 });
    // A layout save keeps them.
    const layout = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/versions', { basedOn: body.version, label: 'Layout edit', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(layout.status).toBe(201);
    const v2 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', `000${layout.body.version}.json`);
    expect(v2.substations).toHaveLength(1);
    expect(v2.routes).toHaveLength(1);
  });

  it('refuses bad input with the ids, rules from other sections, and stale saves', async () => {
    const bad = await json('POST', URL_G, { basedOn: 3, substations: [{ ...SUB, lon: 10 }], routes: [] });
    expect(bad.status).toBe(422);
    expect(bad.body.error.ids).toEqual(['ss-1']);
    const r = await json('POST', URL_G, { basedOn: 3, substations: [], routes: [{ ...ROUTE, coordinates: [[142, -38]] }] });
    expect(r.body.error.ids).toEqual(['rt-1']);
    const rules = await json('POST', URL_G, { basedOn: 3, substations: [], routes: [], rules: { roads: { on: false } } });
    expect(rules.status).toBe(422);
    expect((await json('POST', URL_G, { basedOn: 1, substations: [], routes: [] })).status).toBe(409);
  });
});

describe('POST …/grid with substation layouts', () => {
  const latest = async (): Promise<number> => (await json('GET', '/api/aois/aoi-10-c3d4/variations/v2-bb/versions/latest')).body.version;
  it('saves a layout with the substation, keeps an old substation without one unchanged, and stamps only what changed', async () => {
    let basedOn = await latest();
    const OLD = { id: 'ss-old', name: 'Old one', lon: 142.006, lat: -37.996 };
    const NEW = { ...SUB, layout: { option: 'collector-132', angle: 45 } };
    const first = await json('POST', URL_G, { basedOn, substations: [OLD, NEW], routes: [] });
    expect(first.status).toBe(201);
    let v = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', `${String(first.body.version).padStart(4, '0')}.json`);
    expect(v.substations[0]).toEqual({ ...OLD, by: 'tester', at: expect.any(String) });
    expect(v.substations[0].layout).toBeUndefined();
    expect(v.substations[1].layout).toEqual({ option: 'collector-132', angle: 45 });
    expect(first.body.substations[1].layout).toEqual({ option: 'collector-132', angle: 45 });
    const stamp = v.substations[0].at;
    // A custom size: round trip; the old substation keeps its stamp.
    basedOn = first.body.version;
    const custom = { ...SUB, layout: { option: 'custom', angle: 359, lengthM: 90, widthM: 75 } };
    const second = await json('POST', URL_G, { basedOn, substations: [OLD, custom], routes: [] });
    expect(second.status).toBe(201);
    v = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', `${String(second.body.version).padStart(4, '0')}.json`);
    expect(v.substations[1].layout).toEqual(custom.layout);
    expect(v.substations[0].at).toBe(stamp);
    // Taking the layout off (null) leaves a point.
    const third = await json('POST', URL_G, { basedOn: second.body.version, substations: [OLD, { ...SUB, layout: null }], routes: [] });
    expect(third.status).toBe(201);
    expect(third.body.substations[1].layout).toBeUndefined();
  });

  it('refuses unknown options, bad angles and custom sizes outside 20-500 m', async () => {
    const basedOn = await latest();
    for (const layout of [
      { option: 'connection-500', angle: 0 },
      { option: 'collector-66', angle: 360 },
      { option: 'collector-66', angle: 12.5 },
      { option: 'collector-66' },
      { option: 'custom', angle: 0, lengthM: 19, widthM: 50 },
      { option: 'custom', angle: 0, lengthM: 100, widthM: 501 },
      { option: 'custom', angle: 0 },
    ]) {
      const r = await json('POST', URL_G, { basedOn, substations: [{ ...SUB, layout }], routes: [] });
      expect(r.status).toBe(422);
      expect(r.body.error.ids).toEqual(['ss-1']);
    }
  });
});

describe('POST /api/land/crossed', () => {
  it('counts the properties a route crosses or lies in', async () => {
    const { body } = await json('POST', '/api/land/crossed', { coordinates: [[142.005, -37.995], [142.015, -37.995]] });
    expect(body.pfis.sort()).toEqual(['100', '200', '300']);
    const inside = await json('POST', '/api/land/crossed', { coordinates: [[142.002, -37.995], [142.004, -37.995]] });
    expect(inside.body.pfis.sort()).toEqual(['100', '200']);
    expect((await json('POST', '/api/land/crossed', { coordinates: [[142, -38]] })).status).toBe(400);
  });
});
