import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { wkbToGeoJSON } from '../src/wkb.ts';
import { UNKNOWN_PIECE, buildFixtureStore, polygonWkb } from './fixtureStore.ts';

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

const json = async (method: 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const aoiFile = (id: string) => JSON.parse(readFileSync(join(store.sharedDataDir, 'aois', id, 'aoi.json'), 'utf8'));

describe('AOI read endpoints', () => {
  it('/api/me returns the signed-in user', async () => {
    expect((await json('GET', '/api/me')).body).toEqual({ user: 'tester', name: null, readable: 'Tester', teamActivity: false });
  });

  it('lists readable AOIs with the active variation’s derived result, and reports broken folders', async () => {
    const { status, body } = await json('GET', '/api/aois');
    expect(status).toBe(200);
    const ids = body.aois.map((a: { id: string }) => a.id).sort();
    expect(ids).toEqual(['aoi-10-c3d4', 'aoi-2-e5f6']);
    const ten = body.aois.find((a: { id: string }) => a.id === 'aoi-10-c3d4');
    expect(ten.variations).toEqual([
      { id: 'v1-aa', name: 'Main', binned: null, latestVersion: 2 },
      { id: 'v2-bb', name: 'Small', binned: null, latestVersion: 1 },
    ]);
    expect(ten.active).toMatchObject({ variationId: 'v1-aa', version: 2, derived: { areaHa: 200, hasOtherLand: true } });
    const paths = body.problems.map((p: { path: string }) => p.path.replaceAll('\\', '/'));
    expect(paths).toEqual(
      expect.arrayContaining(['aois/broken-1/aoi.json', 'aois/half-2/aoi.json', 'aois/aoi-2-e5f6/variations/lost-22/variation.json']),
    );
  });

  it('gets one AOI with each variation’s version history', async () => {
    const { body } = await json('GET', '/api/aois/aoi-10-c3d4');
    expect(body.variations[0].versions).toEqual([
      { version: 1, savedAt: '2026-11-01T01:00:00Z', savedBy: 'tester', label: 'Migrated' },
      { version: 2, savedAt: '2026-11-02T01:00:00Z', savedBy: 'tester', label: 'Layout edit' },
    ]);
  });

  it('returns a version file untouched, including unknown piece kinds; "latest" works', async () => {
    const latest = await json('GET', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions/latest');
    expect(latest.body.version).toBe(2);
    expect(latest.body.pieces).toContainEqual(UNKNOWN_PIECE);
    expect((await json('GET', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions/1')).body.version).toBe(1);
    expect((await json('GET', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions/9')).status).toBe(404);
  });

  it('rejects ids that are not plain ids (no path traversal)', async () => {
    for (const url of ['/api/aois/..%2F..%2Fsecret', '/api/aois/AOI-10', '/api/aois/aoi-10-c3d4/variations/..%5Cx/versions/1']) {
      const { status, body } = await json('GET', url);
      expect(status).toBe(404);
      expect(body.error.code).toBe('not-found');
    }
  });

  it('reports a broken AOI plainly instead of crashing', async () => {
    const { status, body } = await json('GET', '/api/aois/broken-1');
    // A half-written aoi.json is what a file still arriving through a synced shared folder looks like: 503, try again.
    expect(status).toBe(503);
    expect(body.error.code).toBe('syncing');
    expect(body.error.message).toMatch(/still arriving from the shared folder/);
    expect((await json('GET', '/api/aois/half-2')).status).toBe(404);
  });
});

describe('AOI writes', () => {
  it('renames and recolours atomically, keeping unknown fields, and validates input', async () => {
    const { status } = await json('PATCH', '/api/aois/aoi-2-e5f6', { name: '  Ridge Top  ', color: '#AABBCC' });
    expect(status).toBe(200);
    const file = aoiFile('aoi-2-e5f6');
    expect(file).toMatchObject({ name: 'Ridge Top', color: '#aabbcc', legacy: { projectId: 'x' } });
    const leftovers = readdirSync(join(store.sharedDataDir, 'aois', 'aoi-2-e5f6')).filter((f) => f.includes('.tmp-'));
    expect(leftovers).toEqual([]);
    expect((await json('PATCH', '/api/aois/aoi-2-e5f6', { name: '   ' })).body.error.message).toBe('Please enter a name.');
    expect((await json('PATCH', '/api/aois/aoi-2-e5f6', { id: 'x' })).status).toBe(400);
    expect((await json('PATCH', '/api/aois/aoi-2-e5f6', { activeVariationId: 'nope-1' })).status).toBe(404);
  });

  it('switches the active variation; refuses to bin the one in use; bins and restores another', async () => {
    expect((await json('PATCH', '/api/aois/aoi-10-c3d4/variations/v1-aa', { binned: true })).status).toBe(409);
    const binned = await json('PATCH', '/api/aois/aoi-10-c3d4/variations/v2-bb', { binned: true, name: 'Small (old)' });
    expect(binned.body).toMatchObject({ name: 'Small (old)', binned: { by: 'tester' } });
    expect((await json('PATCH', '/api/aois/aoi-10-c3d4', { activeVariationId: 'v2-bb' })).status).toBe(400);
    await json('PATCH', '/api/aois/aoi-10-c3d4/variations/v2-bb', { binned: false });
    expect((await json('PATCH', '/api/aois/aoi-10-c3d4', { activeVariationId: 'v2-bb' })).body.activeVariationId).toBe('v2-bb');
  });

  it('abandons and restores, recording who and when; never touches version files', async () => {
    const versions = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0002.json');
    const before = statSync(versions).mtimeMs;
    const abandoned = await json('POST', '/api/aois/aoi-10-c3d4/abandon');
    expect(abandoned.body.abandoned).toMatchObject({ by: 'tester' });
    const listed = (await json('GET', '/api/aois')).body.aois.find((a: { id: string }) => a.id === 'aoi-10-c3d4');
    expect(listed.abandoned).not.toBeNull();
    expect((await json('POST', '/api/aois/aoi-10-c3d4/restore')).body.abandoned).toBeNull();
    expect(statSync(versions).mtimeMs).toBe(before);
  });
});

describe('land index', () => {
  it('reads plain WKB polygons and multipolygons', () => {
    expect(wkbToGeoJSON(polygonWkb([[[[0, 0], [1, 0], [0, 1], [0, 0]]]]))).toEqual({
      type: 'Polygon',
      coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]],
    });
    expect(wkbToGeoJSON(polygonWkb([[[[0, 0], [1, 0], [0, 0]]], [[[2, 2], [3, 2], [2, 2]]]])).type).toBe('MultiPolygon');
  });

  it('returns properties by PFI as GeoJSON and lists unknown ids', async () => {
    const { body } = await json('GET', '/api/land/properties?ids=100,200,999');
    expect(body.features.map((f: { id: string }) => f.id).sort()).toEqual(['100', '200']);
    expect(body.features.find((f: { id: string }) => f.id === '200').geometry.type).toBe('MultiPolygon');
    expect(body.features.find((f: { id: string }) => f.id === '100').properties).toMatchObject({ areaHa: 12.5 });
    expect(body.missing).toEqual(['999']);
    expect((await json('GET', '/api/land/meta')).body).toEqual({ properties_version: 'interim-test' });
  });

  it('says plainly when the land index is missing', async () => {
    const other = await buildApp({ ...config, landIndexPath: join(store.localDataDir, 'none.sqlite') }, 'tester');
    const res = await other.inject('/api/land/meta');
    expect(res.statusCode).toBe(503);
    expect(res.json().error.message).toBe('The land index has not been built yet.');
    await other.close();
  });
});

describe('local draft', () => {
  it('is empty, then saved, read back and deleted', async () => {
    expect((await json('GET', '/api/draft')).body).toEqual({ draft: null });
    const draft = { schema: 1, mode: 'create', name: 'AOI 19', aoiId: null, variationId: null, basedOn: null, settings: { gapJoinM: 30 }, pieces: [{ kind: 'property', pfi: '100' }], undo: [] };
    expect((await json('PUT', '/api/draft', draft)).status).toBe(200);
    const saved = (await json('GET', '/api/draft')).body.draft;
    expect(saved).toMatchObject(draft);
    expect(typeof saved.updatedAt).toBe('string');
    await json('DELETE', '/api/draft');
    expect((await json('GET', '/api/draft')).body).toEqual({ draft: null });
  });
});
