// Wetland saves and Brolga reference shapes (docs/aoi-model.md, "Brolga & wetlands contract") on a temporary store.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
const json = async (method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const read = (...parts: string[]) => JSON.parse(readFileSync(join(aoisDir, ...parts), 'utf8'));
const versionsOf = (id: string, vid: string) => readdirSync(join(aoisDir, id, 'variations', vid, 'versions')).sort();

const URL_W = '/api/aois/aoi-10-c3d4/variations/v2-bb/wetlands';
const W1 = { id: 'wl-1', sourceId: '411:1', answer: 'breeding' };
const DRAWN = {
  id: 'wl-hand',
  sourceId: null,
  geometry: { type: 'Polygon', coordinates: [[[142.0, -38.0], [142.003, -38.0], [142.003, -37.997], [142.0, -37.997], [142.0, -38.0]]] },
  answer: 'possible-breeding',
  note: 'Drawn from the photo',
};

describe('POST …/wetlands', () => {
  it('writes the answers (and the wetland rules) as a new version, copying everything else; stamps who and when', async () => {
    const before = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0001.json');
    const { status, body } = await json('POST', URL_W, { basedOn: 1, wetlands: [W1, DRAWN], rules: { wetlands: { on: true, m: 75 }, brolgaWillatook: { on: true } }, label: 'Wetland rules' });
    expect(status).toBe(201);
    expect(body.version).toBe(2);
    const v = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0002.json');
    expect(v.label).toBe('Wetland rules');
    expect(v.pieces).toEqual(before.pieces);
    expect(v.wetlands.map((w: Record<string, unknown>) => [w.id, w.answer, w.by])).toEqual([
      ['wl-1', 'breeding', 'tester'],
      ['wl-hand', 'possible-breeding', 'tester'],
    ]);
    expect(v.settings.rules.wetlands).toEqual({ on: true, m: 75 });
    expect(v.settings.rules.brolgaWillatook).toEqual({ on: true });
    expect(v.settings.rules.roads.on).toBe(true); // the other rules as they were (defaults)
    expect(v.dataVersions.landRules).toBe('land-rules-test');
  });

  it('answers 409 when basedOn is not the latest, and 422 with the ids for bad records or other rules', async () => {
    expect((await json('POST', URL_W, { basedOn: 1, wetlands: [] })).status).toBe(409);
    const files = versionsOf('aoi-10-c3d4', 'v2-bb');
    const bad = await json('POST', URL_W, {
      basedOn: 2,
      wetlands: [
        { id: 'wl-a', sourceId: '411:1', answer: 'swamp' },
        { id: 'wl-b', sourceId: 'roads', answer: 'wetland' },
        { id: 'wl-c', sourceId: null, answer: 'wetland' },
        { id: 'wl-d', sourceId: '411:1', answer: 'wetland' },
        { id: 'wl-e', sourceId: '411:1', answer: 'wetland' },
      ],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('bad-wetlands');
    expect(bad.body.error.ids).toEqual(['wl-a', 'wl-b', 'wl-c', 'wl-e']);
    const rules = await json('POST', URL_W, { basedOn: 2, wetlands: [], rules: { roads: { on: false, m: 200 } } });
    expect(rules.status).toBe(422);
    expect(rules.body.error.ids).toEqual(['rules.roads']);
    expect(versionsOf('aoi-10-c3d4', 'v2-bb')).toEqual(files);
  });

  it('keeps an unchanged record’s stamp; layout and turbine saves keep the wetlands', async () => {
    const v2 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0002.json');
    expect((await json('POST', URL_W, { basedOn: 2, wetlands: [{ ...W1, by: 'x', at: 'y' }, { ...DRAWN, answer: 'breeding' }] })).status).toBe(201);
    const v3 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0003.json');
    expect(v3.wetlands[0].at).toBe(v2.wetlands[0].at);
    expect(v3.label).toBe('Check wetlands');
    const layout = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/versions', { basedOn: 3, label: 'Layout edit', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(layout.status).toBe(201);
    const turb = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines', { basedOn: 4, turbines: [] });
    expect(turb.status).toBe(201);
    expect(read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0005.json').wetlands).toEqual(v3.wetlands);
  });
});

describe('Brolga reference shapes', () => {
  it('are served by box like the rule shapes (an empty answer where there are none)', async () => {
    for (const key of ['brolgaBreeding', 'brolgaSightings', 'brolgaFlocking']) {
      const res = await json('GET', `/api/land-rules/${key}?bbox=142.0,-38.0,142.1,-37.9`);
      expect(res.status).toBe(200);
      expect(res.body.features).toEqual([]);
    }
  });
});
