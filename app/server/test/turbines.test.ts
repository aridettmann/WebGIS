// Turbine saves (docs/aoi-model.md, "Turbines and available land contract") against a temporary store.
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

const URL_T = '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines';
const T1 = { id: 'T001', lon: 142.005, lat: -37.995, kept: false };
const T2 = { id: 'T002', lon: 142.015, lat: -37.995, kept: true };
const KO = {
  id: 'ko-1a',
  geometry: { type: 'Polygon', coordinates: [[[142.0, -38.0], [142.003, -38.0], [142.003, -37.997], [142.0, -37.997], [142.0, -38.0]]] },
  note: 'Centre pivot',
};
const MODEL = { model: 'Generic 6.2 MW', ratingMw: 6.2, rotorM: 162, hubM: 150, spacing: null, minM: 300 };

describe('POST /api/aois/:id/variations/:vid/turbines', () => {
  it('writes turbines, keep-outs and settings as a new version, copying everything else', async () => {
    const { status, body } = await json('POST', URL_T, {
      basedOn: 1,
      label: 'Generate layout',
      turbines: [T1, T2],
      keepOuts: [KO],
      settings: { turbine: MODEL, wind: { fromDeg: 300, source: 'manual' }, rules: { roads: { on: false, m: 250 }, brolgaWillatook: { on: true }, terrain: { on: true, slopePct: 15, valleyM: 8 }, existingTurbines: { on: false, alongD: 10, acrossD: 4.3, building: false } } },
    });
    expect(status).toBe(201);
    expect(body.version).toBe(2);
    const v2 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0002.json');
    const v1 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0001.json');
    expect(v2).toMatchObject({ version: 2, basedOn: 1, label: 'Generate layout', savedBy: 'tester' });
    expect(v2.turbines).toEqual([
      { ...T1, by: 'tester', at: v2.savedAt },
      { ...T2, by: 'tester', at: v2.savedAt },
    ]);
    expect(v2.keepOuts).toEqual([{ ...KO, by: 'tester', at: v2.savedAt }]);
    expect(v2.settings.turbine).toEqual(MODEL);
    expect(v2.settings.wind).toEqual({ fromDeg: 300, source: 'manual' });
    expect(v2.settings.rules.roads).toEqual({ on: false, m: 250 });
    expect(v2.settings.rules.brolgaWillatook).toEqual({ on: true });
    expect(v2.settings.rules.wetlands).toEqual({ on: true, m: 50 }); // defaults filled in
    expect(v2.settings.rules.terrain).toEqual({ on: true, slopePct: 15, valleyM: 8 });
    // "Existing turbines' spacing" switched off, its ellipse size kept (to the nearest 0.5 diameter).
    expect(v2.settings.rules.existingTurbines).toEqual({ on: false, alongD: 10, acrossD: 4.5, building: false });
    expect(v2.settings.gapJoinM).toBe(30);
    expect(v2.pieces).toEqual(v1.pieces);
    expect(v2.derived).toEqual(v1.derived);
    expect(v2.carried).toEqual(v1.carried);
    expect(v2.futureField).toEqual({ kept: true });
    expect(v2.dataVersions.landRules).toBe('land-rules-test');
  });

  it('keeps who and when on unchanged entries, and stamps changed ones', async () => {
    const before = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0002.json');
    const moved = { ...T2, lon: 142.016 };
    const { status } = await json('POST', URL_T, { basedOn: 2, turbines: [T1, moved] });
    expect(status).toBe(201);
    const v3 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0003.json');
    expect(v3.turbines[0].at).toBe(before.turbines[0].at);
    expect(v3.turbines[1].at).toBe(v3.savedAt);
    expect(v3.keepOuts).toEqual(before.keepOuts); // not sent: kept as they were
    expect(v3.settings).toEqual(before.settings); // not sent: unchanged
    expect(v3.label).toBe('Edit turbines');
  });

  it('refuses a stale basedOn with 409, writing nothing', async () => {
    const files = versionsOf('aoi-10-c3d4', 'v2-bb');
    const { status, body } = await json('POST', URL_T, { basedOn: 2, turbines: [] });
    expect(status).toBe(409);
    expect(body.error.code).toBe('stale');
    expect(body.latest.version).toBe(3);
    expect(versionsOf('aoi-10-c3d4', 'v2-bb')).toEqual(files);
  });

  it('refuses bad turbines, keep-outs and settings with 422 and the offending ids', async () => {
    const files = versionsOf('aoi-10-c3d4', 'v2-bb');
    const t = await json('POST', URL_T, { basedOn: 3, turbines: [T1, { ...T2, id: 'T001' }, { id: 'T009', lon: 100, lat: -38 }] });
    expect(t.status).toBe(422);
    expect(t.body.error.code).toBe('bad-turbines');
    expect(t.body.error.ids).toEqual(['T001', 'T009']);
    const crossing = { id: 'ko-x', geometry: { type: 'Polygon', coordinates: [[[142, -38], [142.01, -37.99], [142.01, -38], [142, -37.99], [142, -38]]] } };
    const k = await json('POST', URL_T, { basedOn: 3, turbines: [], keepOuts: [crossing] });
    expect(k.status).toBe(422);
    expect(k.body.error.code).toBe('bad-keep-outs');
    expect(k.body.error.message).toMatch(/crosses over itself/);
    const s = await json('POST', URL_T, {
      basedOn: 3,
      turbines: [],
      settings: {
        turbine: { ...MODEL, spacing: { alongM: 1000, acrossM: 200 } },
        rules: { pubs: { on: true }, roads: { on: true }, airports: { on: true, m: 5000, categories: ['x'] }, planning: { on: true, m: 0, categories: [3] }, terrain: { on: true, slopePct: 0 }, wetlands: { on: true, m: 50, valleyM: 5 }, existingTurbines: { on: true, alongD: 20, acrossD: 3 }, edge: { on: true, m: 100, acrossD: 3 } },
      },
    });
    expect(s.status).toBe(422);
    expect(s.body.error.code).toBe('bad-settings');
    expect(s.body.error.ids).toEqual(expect.arrayContaining(['rules.pubs', 'rules.roads.m', 'rules.airports.categories', 'rules.planning.categories', 'rules.terrain.slopePct', 'rules.wetlands', 'rules.existingTurbines.alongD', 'rules.edge']));
    expect(s.body.error.ids.some((w: string) => w.startsWith('turbine.spacing'))).toBe(true);
    expect(versionsOf('aoi-10-c3d4', 'v2-bb')).toEqual(files);
  });

  it('layout and dwelling saves keep turbines, keep-outs and the turbine settings', async () => {
    const before = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0003.json');
    const layout = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/versions', {
      basedOn: 3,
      pieces: [{ kind: 'property', pfi: '100' }],
      settings: { gapJoinM: 30, turbine: { model: 'sneaky' }, rules: {} },
    });
    expect(layout.status).toBe(201);
    const v4 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0004.json');
    expect(v4.turbines).toEqual(before.turbines);
    expect(v4.keepOuts).toEqual(before.keepOuts);
    expect(v4.settings.turbine).toEqual(before.settings.turbine);
    expect(v4.settings.wind).toEqual(before.settings.wind);
    expect(v4.settings.rules).toEqual(before.settings.rules);
    const dw = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/dwellings', { basedOn: 4, dwellings: [] });
    expect(dw.status).toBe(201);
    const v5 = read('aoi-10-c3d4', 'variations', 'v2-bb', 'versions', '0005.json');
    expect(v5.turbines).toEqual(before.turbines);
    expect(v5.keepOuts).toEqual(before.keepOuts);
    expect(v5.settings.turbine).toEqual(before.settings.turbine);
    expect(v5.settings.rules).toEqual(before.settings.rules);
  });
});

describe('named turbine layouts (owner, 30 Nov 2026)', () => {
  const URL_A = '/api/aois/aoi-10-c3d4/variations/v1-aa/turbines';
  const BIG = { model: 'Big 7 MW', ratingMw: 7, rotorM: 172, hubM: 160, spacing: null, minM: 300 };
  const file = (n: number) => read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', `000${n}.json`);

  it('a save without layouts leaves the old shape (one implicit "Layout A")', async () => {
    const { status, body } = await json('POST', URL_A, { basedOn: 2, turbines: [T1, T2], settings: { turbine: MODEL } });
    expect(status).toBe(201);
    expect(body.turbineLayouts).toBeUndefined();
    expect(file(3).turbineLayouts).toBeUndefined();
  });

  it('a new layout made active: the version’s turbines and model are the active layout’s, the other is in the list', async () => {
    const v3 = file(3);
    const { status, body } = await json('POST', URL_A, {
      basedOn: 3,
      label: 'Turbine layouts',
      turbines: [T1],
      settings: { turbine: BIG },
      layouts: { active: 'layout-2', list: [{ id: 'layout-1', name: 'Layout A', turbines: [T1, T2], turbine: MODEL }, { id: 'layout-2', name: ' Layout   B ' }] },
    });
    expect(status).toBe(201);
    const v4 = file(4);
    expect(v4.label).toBe('Turbine layouts');
    expect(v4.turbines.map((t: { id: string }) => t.id)).toEqual(['T001']);
    expect(v4.turbines[0].at).toBe(v4.savedAt); // new to Layout B
    expect(v4.settings.turbine).toEqual(BIG);
    expect(v4.turbineLayouts.active).toBe('layout-2');
    expect(v4.turbineLayouts.list.map((e: { id: string; name: string }) => [e.id, e.name])).toEqual([
      ['layout-1', 'Layout A'],
      ['layout-2', 'Layout B'],
    ]);
    expect(v4.turbineLayouts.list[1].turbines).toBeUndefined(); // the active one is the version's own turbines
    // Layout A's turbines kept who and when from when they were the version's own.
    expect(v4.turbineLayouts.list[0].turbines).toEqual(v3.turbines);
    expect(v4.turbineLayouts.list[0].turbine).toEqual(MODEL);
    expect(body.turbineLayouts).toEqual(v4.turbineLayouts);
  });

  it('switching back keeps who and when on both layouts; layout and dwelling saves carry the layouts over', async () => {
    const v3 = file(3);
    const v4 = file(4);
    const { status } = await json('POST', URL_A, {
      basedOn: 4,
      turbines: [T1, T2],
      settings: { turbine: MODEL },
      layouts: { active: 'layout-1', list: [{ id: 'layout-1', name: 'Layout A' }, { id: 'layout-2', name: 'Layout B', turbines: [T1], turbine: BIG }] },
    });
    expect(status).toBe(201);
    const v5 = file(5);
    expect(v5.turbines).toEqual(v3.turbines);
    expect(v5.settings.turbine).toEqual(MODEL);
    expect(v5.turbineLayouts.list[1].turbines).toEqual(v4.turbines);
    // An ordinary turbine edit (no layouts sent) edits the active layout and keeps the list.
    expect((await json('POST', URL_A, { basedOn: 5, turbines: [T2] })).status).toBe(201);
    expect(file(6).turbineLayouts).toEqual(v5.turbineLayouts);
    expect((await json('POST', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions', { basedOn: 6, pieces: [{ kind: 'property', pfi: '100' }], settings: { gapJoinM: 30 } })).status).toBe(201);
    expect(file(7).turbineLayouts).toEqual(v5.turbineLayouts);
    expect((await json('POST', '/api/aois/aoi-10-c3d4/variations/v1-aa/dwellings', { basedOn: 7, dwellings: [] })).status).toBe(201);
    expect(file(8).turbineLayouts).toEqual(v5.turbineLayouts);
  });

  it('refuses bad layouts with 422 bad-layouts and the offending ids, writing nothing', async () => {
    const files = versionsOf('aoi-10-c3d4', 'v1-aa');
    const bad = await json('POST', URL_A, {
      basedOn: 8,
      turbines: [],
      layouts: {
        active: 'layout-1',
        list: [
          { id: 'layout-1', name: 'Layout A' },
          { id: 'layout-2', name: 'layout a', turbines: [], turbine: MODEL },
          { id: 'Layout 3', name: 'C', turbines: [], turbine: MODEL },
          { id: 'layout-4', name: 'D', turbines: [{ id: 'T001', lon: 100, lat: -38 }], turbine: MODEL },
          { id: 'layout-5', name: 'E', turbines: [], turbine: { ...MODEL, rotorM: 0 } },
          { id: 'layout-6', name: '', turbines: [], turbine: MODEL },
        ],
      },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('bad-layouts');
    expect(bad.body.error.ids).toEqual(['layout-2', 'Layout 3', 'layout-4', 'layout-5', 'layout-6']);
    const missing = await json('POST', URL_A, { basedOn: 8, turbines: [], layouts: { active: 'layout-9', list: [{ id: 'layout-1', name: 'Layout A', turbines: [], turbine: MODEL }] } });
    expect(missing.status).toBe(422);
    expect(missing.body.error.ids).toEqual(['layout-9']);
    const many = await json('POST', URL_A, { basedOn: 8, turbines: [], layouts: { active: 'layout-1', list: Array.from({ length: 13 }, (_, i) => ({ id: `layout-${i + 1}`, name: `L${i}`, turbines: [], turbine: MODEL })) } });
    expect(many.status).toBe(400);
    expect((await json('POST', URL_A, { basedOn: 8, turbines: [], layouts: [] })).status).toBe(400);
    expect(versionsOf('aoi-10-c3d4', 'v1-aa')).toEqual(files);
  });

  it('the export names the active layout (README and a layout column)', async () => {
    const { unzip } = await import('../src/export/zip.ts');
    const res = await app.inject('/api/aois/aoi-10-c3d4/export?vid=v1-aa&formats=geojson&what=turbine_positions');
    expect(res.statusCode).toBe(200);
    const files = unzip(res.rawPayload);
    const readme = files.find((f) => f.name === 'README.txt')!.data.toString('utf8');
    expect(readme).toContain('Layout “Layout A” (the active one; not exported: Layout B)');
    const gj = JSON.parse(files.find((f) => f.name.endsWith('turbines.geojson'))!.data.toString('utf8'));
    expect(gj.features.map((f: { properties: { id: string; layout: string } }) => [f.properties.id, f.properties.layout])).toEqual([['T002', 'Layout A']]);
  });
});
