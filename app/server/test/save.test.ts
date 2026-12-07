// Create / save endpoints (docs/aoi-model.md, "Saving") against a temporary store, never the real one.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { areaHa } from '@webgis/geometry';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { aoiColour, aoiNumber } from '../src/layoutSaving.ts';
import { isValidMultiPolygon } from '../src/validity.ts';
import { UNKNOWN_PIECE, buildFixtureStore } from './fixtureStore.ts';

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
const json = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const read = (...parts: string[]) => JSON.parse(readFileSync(join(aoisDir, ...parts), 'utf8'));
const versionsOf = (id: string, vid: string) => readdirSync(join(aoisDir, id, 'variations', vid, 'versions')).sort();

// A drawn square near the fixture properties (lon/lat), closed ring.
const drawn = (id: string, x: number, y: number, d = 0.002) => ({
  kind: 'shape',
  id,
  origin: 'drawn',
  geometry: { type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] },
});

describe('number and colour of a new AOI (same rules as the migration)', () => {
  it('reads the number from the name', () => {
    expect(aoiNumber('AOI 19')).toBe(19);
    expect(aoiNumber('aoi_07 Big')).toBe(7);
    expect(aoiNumber('Hilltop AOI')).toBeNull();
    expect(aoiNumber('AOI 10V2')).toBeNull();
  });
  it('matches the colours the migration wrote', () => {
    // values from tools/aoi_migration_core.old_colour and the migrated store
    expect(aoiColour('AOI 19', 'x')).toBe('#85df3a');
    expect(aoiColour('AOI 10 V2', 'x')).toBe('#d13adf');
    expect(aoiColour('AOI 18', 'x')).toBe('#df3ab5');
    expect(aoiColour('AOI 1', 'x')).toBe('#3adf6a');
    expect(aoiColour('Hilltop AOI', 'aoi-0123456789')).toBe('#573adf');
  });
});

describe('POST /api/aois', () => {
  it('creates an AOI with version 1, computing derived on the server', async () => {
    const { status, body } = await json('POST', '/api/aois', {
      name: '  AOI 19 ',
      pieces: [{ kind: 'property', pfi: '100' }, { kind: 'property', pfi: '300' }, UNKNOWN_PIECE],
    });
    expect(status).toBe(201);
    expect(body.id).toMatch(/^aoi-[0-9a-f]{10}$/);
    expect(body.variationId).toMatch(/^var-[0-9a-f]{10}$/);
    expect(body.version).toBe(1);
    const aoi = read(body.id, 'aoi.json');
    expect(aoi).toMatchObject({ schema: 1, id: body.id, name: 'AOI 19', number: 19, color: '#85df3a', createdBy: 'tester', abandoned: null });
    expect(aoi.variationOrder).toEqual([body.variationId]);
    const v1 = read(body.id, 'variations', body.variationId, 'versions', '0001.json');
    expect(v1).toMatchObject({ schema: 1, aoiId: body.id, version: 1, basedOn: null, savedBy: 'tester', settings: { gapJoinM: 50 } });
    expect(v1.pieces).toContainEqual(UNKNOWN_PIECE); // unknown kinds kept untouched
    expect(v1.dataVersions).toEqual({ properties: 'interim-test' });
    expect(v1.derived).toMatchObject({ by: 'geometry@2', propertyCount: 2, hasOtherLand: true, piecesNotIncluded: 1 });
    // two edge-sharing squares of 0.01° become one outline with no seam
    expect(v1.derived.boundary.coordinates).toHaveLength(1);
    expect(v1.derived.boundary.coordinates[0]).toHaveLength(1);
    expect(isValidMultiPolygon(v1.derived.boundary)).toBe(true);
    expect(Math.abs(areaHa(v1.derived.boundary) - v1.derived.areaHa) * 10_000).toBeLessThan(0.01);
    expect(readdirSync(aoisDir).filter((n) => n.startsWith('.new-'))).toEqual([]);
    const listed = (await json('GET', '/api/aois')).body.aois.find((a: { id: string }) => a.id === body.id);
    expect(listed.active).toMatchObject({ variationId: body.variationId, version: 1 });
  });

  it('refuses property ids missing from the land index (422) and writes nothing', async () => {
    const before = readdirSync(aoisDir).length;
    const { status, body } = await json('POST', '/api/aois', {
      name: 'AOI 20',
      pieces: [{ kind: 'property', pfi: '100' }, { kind: 'property', pfi: '999' }],
    });
    expect(status).toBe(422);
    expect(body.error).toMatchObject({ code: 'unknown-property', ids: ['999'] });
    expect(body.error.message).toContain('999');
    expect(readdirSync(aoisDir).length).toBe(before);
  });

  it.each([
    [{ pieces: [{ kind: 'property', pfi: '100' }] }, 'Please enter a name.'],
    [{ name: 'x'.repeat(121), pieces: [{ kind: 'property', pfi: '100' }] }, 'too long'],
    [{ name: 'A', pieces: [] }, 'at least one piece'],
    [{ name: 'A', pieces: 'nope' }, 'must be a list'],
    [{ name: 'A', pieces: [{ kind: 'property', pfi: '100' }, { kind: 'property', pfi: '100' }] }, 'twice'],
    [{ name: 'A', pieces: [{ kind: 'property' }] }, 'PFI'],
    [{ name: 'A', pieces: [{ kind: 'Bad Kind' }] }, 'kind'],
    [{ name: 'A', pieces: [{ ...drawn('s1', 142, -38), id: 'Bad Id' }] }, 'id of lowercase'],
    [{ name: 'A', pieces: [{ ...drawn('s1', 142, -38), origin: 'magic' }] }, 'origin'],
    [{ name: 'A', pieces: [drawn('s1', 5, 50)] }, 'outside Australia'],
    [{ name: 'A', pieces: [{ ...drawn('s1', 142, -38), geometry: { type: 'Point', coordinates: [142, -38] } }] }, 'Polygon'],
    [{ name: 'A', pieces: [{ ...drawn('s1', 142, -38), geometry: { type: 'Polygon', coordinates: [[[142, -38], [142.1, -38], [142, -38.1]]] } }] }, 'four points'],
    [{ name: 'A', pieces: [{ kind: 'property', pfi: '100' }], settings: { gapJoinM: -5 } }, 'gap-join'],
    [{ name: 'A', pieces: [{ kind: 'property', pfi: '100' }], settings: { gapJoinM: '30' } }, 'gap-join'],
  ])('rejects bad input in plain English (%#)', async (payload, message) => {
    const { status, body } = await json('POST', '/api/aois', payload);
    expect(status).toBe(400);
    expect(body.error.code).toBe('bad-request');
    expect(body.error.message).toContain(message);
  });

  it('keeps the person’s gap setting and drawn land', async () => {
    const { status, body } = await json('POST', '/api/aois', {
      name: 'Hilltop test',
      settings: { gapJoinM: 0 },
      pieces: [drawn('shp-a', 142.03, -38)],
    });
    expect(status).toBe(201);
    const v1 = read(body.id, 'variations', body.variationId, 'versions', '0001.json');
    expect(v1.settings).toEqual({ gapJoinM: 0, setbacks: { internalM: 1000, externalM: 1500 }, rules: expect.objectContaining({ edge: { on: true, m: 100 }, roads: { on: true, m: 200 } }) });
    expect(v1.derived).toMatchObject({ propertyCount: 0, hasOtherLand: true });
    expect(read(body.id, 'aoi.json').number).toBeNull();
  });
});

describe('POST /api/aois/:id/variations/:vid/versions ("Replace current")', () => {
  const base = '/api/aois/aoi-2-e5f6/variations/main-11/versions';

  it('writes the next version, copying carried and unknown fields, never touching older files', async () => {
    const v1Path = join(aoisDir, 'aoi-2-e5f6', 'variations', 'main-11', 'versions', '0001.json');
    const before = readFileSync(v1Path, 'utf8');
    const mtime = statSync(v1Path).mtimeMs;
    const { status, body } = await json('POST', base, {
      basedOn: 1,
      label: 'Layout edit',
      pieces: [{ kind: 'property', pfi: '200' }, UNKNOWN_PIECE],
    });
    expect(status).toBe(201);
    expect(body.version).toBe(2);
    const v2 = read('aoi-2-e5f6', 'variations', 'main-11', 'versions', '0002.json');
    expect(v2).toMatchObject({ version: 2, basedOn: 1, label: 'Layout edit', savedBy: 'tester', settings: { gapJoinM: 30 } });
    expect(v2.carried).toEqual({ legacyFile: 'legacy/x/r0001.json', sections: ['dwellings', 'turbines'] });
    expect(v2.futureField).toEqual({ kept: true });
    expect(v2.pieces).toContainEqual(UNKNOWN_PIECE);
    expect(v2.derived.by).toBe('geometry@2');
    expect(v2.derived.boundary.coordinates).toHaveLength(2); // pfi 200 is two separate squares
    expect(readFileSync(v1Path, 'utf8')).toBe(before);
    expect(statSync(v1Path).mtimeMs).toBe(mtime);
  });

  it('refuses a stale basedOn with 409 and the latest version, writing nothing', async () => {
    const files = versionsOf('aoi-2-e5f6', 'main-11');
    const { status, body } = await json('POST', base, { basedOn: 1, pieces: [{ kind: 'property', pfi: '100' }] });
    expect(status).toBe(409);
    expect(body.error.code).toBe('stale');
    expect(body.latest).toMatchObject({ version: 2, savedBy: 'tester', label: 'Layout edit' });
    expect(versionsOf('aoi-2-e5f6', 'main-11')).toEqual(files);
  });

  it('validates basedOn and refuses unknown properties', async () => {
    expect((await json('POST', base, { pieces: [] })).body.error.message).toContain('basedOn');
    const missing = await json('POST', base, { basedOn: 2, pieces: [{ kind: 'property', pfi: 'nope-1' }] });
    expect(missing.status).toBe(422);
    expect(missing.body.error.ids).toEqual(['nope-1']);
  });

  it('only one of two simultaneous saves on the same version wins', async () => {
    const payload = { basedOn: 2, pieces: [{ kind: 'property', pfi: '100' }] };
    const results = await Promise.all([json('POST', base, payload), json('POST', base, payload)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(versionsOf('aoi-2-e5f6', 'main-11')).toEqual(['0001.json', '0002.json', '0003.json']);
  });

  it('refuses to save into an abandoned AOI or a binned variation', async () => {
    await json('POST', '/api/aois/aoi-2-e5f6/abandon');
    const abandoned = await json('POST', base, { basedOn: 3, pieces: [{ kind: 'property', pfi: '100' }] });
    expect(abandoned.status).toBe(409);
    expect(abandoned.body.error.code).toBe('abandoned');
    await json('POST', '/api/aois/aoi-2-e5f6/restore');
    await json('PATCH', '/api/aois/aoi-10-c3d4/variations/v2-bb', { binned: true });
    const binned = await json('POST', '/api/aois/aoi-10-c3d4/variations/v2-bb/versions', { basedOn: 1, pieces: [] });
    expect(binned.body.error.code).toBe('binned');
    await json('PATCH', '/api/aois/aoi-10-c3d4/variations/v2-bb', { binned: false });
  });
});

describe('POST /api/aois/:id/variations ("Save as new variation")', () => {
  it('creates version 1 of a new variation from an existing version and makes it the one in use', async () => {
    const { status, body } = await json('POST', '/api/aois/aoi-10-c3d4/variations', {
      name: 'Big',
      basedOn: { variationId: 'v1-aa', version: 2 },
      pieces: [{ kind: 'property', pfi: '100' }, drawn('s1', 142.02, -38), UNKNOWN_PIECE],
    });
    expect(status).toBe(201);
    expect(body.variationId).toMatch(/^var-[0-9a-f]{10}$/);
    expect(body.version).toBe(1);
    const aoi = read('aoi-10-c3d4', 'aoi.json');
    expect(aoi.variationOrder.at(-1)).toBe(body.variationId);
    expect(aoi.activeVariationId).toBe(body.variationId);
    expect(read('aoi-10-c3d4', 'variations', body.variationId, 'variation.json')).toMatchObject({ name: 'Big', binned: null, createdBy: 'tester' });
    const v1 = read('aoi-10-c3d4', 'variations', body.variationId, 'versions', '0001.json');
    expect(v1).toMatchObject({ version: 1, basedOn: null, from: { variationId: 'v1-aa', version: 2 }, futureField: { kept: true } });
    expect(v1.carried.sections).toEqual(['dwellings', 'turbines']);
    expect(v1.derived).toMatchObject({ by: 'geometry@2', propertyCount: 1, hasOtherLand: true });
    expect(readdirSync(join(aoisDir, 'aoi-10-c3d4', 'variations')).filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('needs a name and an existing starting version', async () => {
    const url = '/api/aois/aoi-10-c3d4/variations';
    const pieces = [{ kind: 'property', pfi: '100' }];
    expect((await json('POST', url, { basedOn: { variationId: 'v1-aa', version: 2 }, pieces })).body.error.message).toBe(
      'Please enter a variation name.',
    );
    expect((await json('POST', url, { name: 'X', basedOn: { variationId: 'v1-aa', version: 9 }, pieces })).status).toBe(404);
    expect((await json('POST', url, { name: 'X', basedOn: 'v1-aa', pieces })).status).toBe(400);
    expect((await json('POST', '/api/aois/nope-1/variations', { name: 'X', basedOn: { variationId: 'v1-aa', version: 1 }, pieces })).status).toBe(404);
  });
});

describe('PUT /api/draft (contract shape)', () => {
  it('accepts an edit draft and rejects malformed ones', async () => {
    const draft = {
      schema: 1,
      mode: 'edit',
      name: 'AOI 10',
      aoiId: 'aoi-10-c3d4',
      variationId: 'v1-aa',
      basedOn: 2,
      settings: { gapJoinM: 60 },
      pieces: [{ kind: 'property', pfi: '100' }, drawn('s9', 142.05, -38)],
      undo: [{ op: 'add', pfi: '100' }],
      extra: 'kept',
    };
    const ok = await json('PUT', '/api/draft', draft);
    expect(ok.status).toBe(200);
    expect(ok.body.draft).toMatchObject({ ...draft });
    for (const bad of [{ ...draft, mode: 'other' }, { ...draft, aoiId: null }, { ...draft, pieces: 'x' }, { ...draft, settings: { gapJoinM: -1 } }, { ...draft, schema: 2 }]) {
      expect((await json('PUT', '/api/draft', bad)).status).toBe(400);
    }
    expect((await json('GET', '/api/draft')).body.draft.mode).toBe('edit');
  });
});

describe('part of a property (parcels)', () => {
  it('saves the chosen parcels as part of their property, and refuses one without its parcel list', async () => {
    const piece = { ...drawn('parcels-100-abc', 142.0, -38.0, 0.004), origin: 'parcels', pfi: '100', parcelPfis: ['5001', '5002'] };
    const { status, body } = await json('POST', '/api/aois', { name: 'Parcels test', pieces: [piece, { kind: 'property', pfi: '300' }] });
    expect(status).toBe(201);
    const v1 = read(body.id, 'variations', body.variationId, 'versions', '0001.json');
    expect(v1.pieces[0]).toMatchObject({ origin: 'parcels', pfi: '100', parcelPfis: ['5001', '5002'] });
    expect(v1.derived).toMatchObject({ propertyCount: 2, hasOtherLand: true });
    const bad = await json('POST', '/api/aois', { name: 'Bad', pieces: [{ ...piece, parcelPfis: [] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/parcel ids/);
    const twice = await json('POST', '/api/aois', { name: 'Twice', pieces: [piece, { kind: 'property', pfi: '100' }] });
    expect(twice.status).toBe(400);
  });
});
