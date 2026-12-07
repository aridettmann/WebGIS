// Split and drawn pieces on the three save endpoints and the draft, against a temporary store
// (never the real one). Preliminary prospecting information only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deriveLayout, splitLandPiece, splitProperty, type Polygon } from '@webgis/geometry';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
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
const json = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
const read = (...parts: string[]) => JSON.parse(readFileSync(join(aoisDir, ...parts), 'utf8'));

// Fixture property 100 is the 0.01° square with its south-west corner at 142°E, 38°S.
const property100: Polygon = {
  type: 'Polygon',
  coordinates: [[[142, -38], [142.01, -38], [142.01, -37.99], [142, -37.99], [142, -38]]],
};
const cut = [
  [142.004, -38.001],
  [142.004, -37.989],
];
const sides = splitProperty(property100, cut);
const split = (keep = sides.left.point) => ({ kind: 'split', pfi: '100', line: cut, keep });
const drawn = (id: string, ring: number[][]) => ({ kind: 'shape', id, origin: 'drawn', geometry: { type: 'Polygon', coordinates: [ring] } });
const extra = drawn('drawn-a1', [[142.02, -38], [142.022, -38], [142.022, -37.998], [142.02, -37.998], [142.02, -38]]);

describe('split pieces when saving', () => {
  it('creates an AOI from a split property: counted as that property, with other land, area of the kept side', async () => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 31 split', pieces: [split()] });
    expect(status).toBe(201);
    const expected = deriveLayout([splitLandPiece(property100, { pfi: '100', line: cut, keep: sides.left.point })], { gapJoinM: 30 });
    expect(body.derived).toMatchObject({ propertyCount: 1, hasOtherLand: true });
    expect(body.derived.areaHa).toBe(expected.areaHa);
    expect(body.derived.areaHa).toBeCloseTo(sides.left.areaHa, 6);
    expect(isValidMultiPolygon(body.derived.boundary)).toBe(true);
    const v1 = read(body.id, 'variations', body.variationId, 'versions', '0001.json');
    // Stored exactly as chosen: the property id, the line and the point inside the kept side.
    expect(v1.pieces).toEqual([split()]);
  });

  it('keeps the other side when the point is on the other side', async () => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 32 split', pieces: [split(sides.right.point)] });
    expect(status).toBe(201);
    expect(body.derived.areaHa).toBeCloseTo(sides.right.areaHa, 6);
  });

  it.each([
    [{ ...split(), line: [cut[0]] }, 'between 2 and'],
    [{ ...split(), line: [[142.004, -38.001], [5, 50]] }, 'outside Australia'],
    [{ ...split(), line: [[142.001, -38.001], [142.009, -37.991], [142.009, -38.001], [142.001, -37.991]] }, 'crosses over itself'],
    [{ ...split(), keep: 'west' }, 'side to keep'],
    [{ kind: 'split', line: cut, keep: sides.left.point }, 'PFI'],
  ])('rejects a malformed split in plain English (%#)', async (piece, message) => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 33', pieces: [piece] });
    expect(status).toBe(400);
    expect(body.error.message).toContain(message);
  });

  it('refuses a property that is both whole and split', async () => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 33', pieces: [{ kind: 'property', pfi: '100' }, split()] });
    expect(status).toBe(400);
    expect(body.error.message).toContain('twice');
  });

  it('refuses (422) a cut line that does not cross the property, and writes nothing', async () => {
    const before = (await json('GET', '/api/aois')).body.aois.length;
    const miss = { ...split(), line: [[142.02, -38.001], [142.02, -37.989]] };
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 34', pieces: [miss] });
    expect(status).toBe(422);
    expect(body.error.code).toBe('bad-split');
    expect(body.error.message).toContain('does not cross');
    expect((await json('GET', '/api/aois')).body.aois.length).toBe(before);
  });

  it('refuses (422) a split of a property the land index does not have', async () => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 35', pieces: [{ ...split(), pfi: '999' }] });
    expect(status).toBe(422);
    expect(body.error.code).toBe('unknown-property');
  });
});

describe('drawn areas when saving', () => {
  it.each([
    [[[142.02, -38], [142.022, -37.998], [142.022, -38], [142.02, -37.998], [142.02, -38]], 'crosses over itself'],
    [[[142.02, -38], [142.02005, -38], [142.02005, -37.99995], [142.02, -38]], 'too small'],
  ])('rejects a self-crossing or tiny drawn area (%#)', async (ring, message) => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 36', pieces: [drawn('drawn-x', ring)] });
    expect(status).toBe(400);
    expect(body.error.message).toContain(message);
  });

  it('creates an AOI from a drawn area alone (Draw an area)', async () => {
    const { status, body } = await json('POST', '/api/aois', { name: 'AOI 37', pieces: [extra] });
    expect(status).toBe(201);
    expect(body.derived).toMatchObject({ propertyCount: 0, hasOtherLand: true });
    expect(body.derived.areaHa).toBeGreaterThan(3);
  });
});

describe('Replace current and new variation with split and drawn land', () => {
  it('saves a new version with a split, an extra drawn area and an unknown kind kept untouched', async () => {
    const base = '/api/aois/aoi-10-c3d4/variations/v1-aa/versions';
    const pieces = [split(), extra, UNKNOWN_PIECE];
    const { status, body } = await json('POST', base, { basedOn: 2, pieces });
    expect(status).toBe(201);
    const v3 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0003.json');
    expect(v3.pieces).toEqual(pieces);
    expect(v3.derived).toMatchObject({ propertyCount: 1, hasOtherLand: true, piecesNotIncluded: 1 });
    const expected = deriveLayout(
      [
        splitLandPiece(property100, { pfi: '100', line: cut, keep: sides.left.point }),
        { key: 'drawn-a1', geometry: extra.geometry as Polygon, whole: false },
      ],
      { gapJoinM: 30 },
    );
    expect(body.derived.areaHa).toBe(expected.areaHa);
    // Reopening gives the same figures.
    const reopened = await json('GET', `${base}/3`);
    expect(reopened.body.derived.areaHa).toBe(expected.areaHa);
  });

  it('saves a new variation with a split', async () => {
    const { status, body } = await json('POST', '/api/aois/aoi-10-c3d4/variations', {
      name: 'Split west',
      basedOn: { variationId: 'v1-aa', version: 1 },
      pieces: [split(sides.right.point)],
    });
    expect(status).toBe(201);
    expect(body.derived.areaHa).toBeCloseTo(sides.right.areaHa, 6);
  });
});

describe('the draft keeps split and drawn pieces', () => {
  it('accepts an edit draft with a split and a drawn area, and refuses a bad split', async () => {
    const draft = {
      schema: 1,
      mode: 'edit',
      name: 'AOI 10',
      aoiId: 'aoi-10-c3d4',
      variationId: 'v1-aa',
      basedOn: 3,
      settings: { gapJoinM: 30 },
      pieces: [split(), extra],
      undo: [{ added: ['x'], removed: [{ piece: { kind: 'property', pfi: '100' }, index: 0 }] }],
    };
    expect((await json('PUT', '/api/draft', draft)).status).toBe(200);
    const back = await json('GET', '/api/draft');
    expect(back.body.draft.pieces).toEqual([split(), extra]);
    const bad = await json('PUT', '/api/draft', { ...draft, pieces: [{ ...split(), line: [cut[0]] }] });
    expect(bad.status).toBe(400);
  });
});
