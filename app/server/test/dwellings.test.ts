// Dwelling candidates and dwelling saves (docs/aoi-model.md, "Dwellings contract") against a temporary store.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

const URL_DW = '/api/aois/aoi-10-c3d4/variations/v1-aa/dwellings';
const residential = { id: 'dw-1a', candidateId: 'C000001', lon: 142.005, lat: -37.995, class: 'house' };

describe('GET /api/dwelling-candidates', () => {
  it('returns candidates in the box, compactly, with the index version', async () => {
    const { status, body } = await json('GET', '/api/dwelling-candidates?bbox=141.99,-38.02,142.04,-37.98');
    expect(status).toBe(200);
    expect(body.version).toBe('building-clusters-test');
    expect(body.candidates.map((c: { id: string }) => c.id).sort()).toEqual(['C000001', 'C000002', 'C000003']);
    expect(body.candidates.find((c: { id: string }) => c.id === 'C000002')).toEqual({ id: 'C000002', lon: 142.015, lat: -37.985, dwelling: 0 });
  });

  it('refuses a missing, malformed or too large box with 400', async () => {
    expect((await json('GET', '/api/dwelling-candidates')).status).toBe(400);
    expect((await json('GET', '/api/dwelling-candidates?bbox=1,2,3')).status).toBe(400);
    expect((await json('GET', '/api/dwelling-candidates?bbox=142,-38,141,-37')).status).toBe(400);
    const big = await json('GET', '/api/dwelling-candidates?bbox=141,-39,143,-37');
    expect(big.status).toBe(400);
    expect(big.body.error.message).toMatch(/at most 1°/);
  });

  it('the server still starts without the index, and says dwellings are unavailable (503)', async () => {
    for (const dwellingIndexPath of ['', join(store.localDataDir, 'missing.sqlite')]) {
      const other = await buildApp({ ...config, dwellingIndexPath }, 'tester');
      const res = await other.inject('/api/dwelling-candidates?bbox=141.99,-38.02,142.04,-37.98');
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('no-dwelling-index');
      expect((await other.inject('/api/health')).json().dwellingIndex).toBe(false);
      expect((await other.inject('/api/aois')).statusCode).toBe(200);
      await other.close();
    }
  });
});

describe('POST …/dwellings', () => {
  it('writes a new version with the records, copying everything else; stamps who and when', async () => {
    const before = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0002.json');
    const { status, body } = await json('POST', URL_DW, {
      basedOn: 2,
      label: 'Check dwellings',
      dwellings: [residential, { id: 'dw-hand', candidateId: null, lon: 142.012, lat: -37.991, class: 'unverified' }],
    });
    expect(status).toBe(201);
    expect(body.version).toBe(3);
    const file = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0003.json');
    expect(file.label).toBe('Check dwellings');
    expect(file.basedOn).toBe(2);
    expect(file.savedBy).toBe('tester');
    expect(file.pieces).toEqual(before.pieces);
    expect(file.derived).toEqual(before.derived);
    expect(file.carried).toEqual(before.carried);
    expect(file.futureField).toEqual({ kept: true });
    expect(file.settings).toEqual(before.settings);
    expect(file.dataVersions).toEqual({ properties: 'interim-test', dwellings: 'building-clusters-test' });
    expect(file.dwellings).toHaveLength(2);
    for (const r of file.dwellings) {
      expect(r.by).toBe('tester');
      expect(typeof r.at).toBe('string');
    }
    // Never stored: internal/external, distances, circles.
    expect(JSON.stringify(file.dwellings)).not.toMatch(/internal|external|radius|location/i);
  });

  it('keeps an unchanged record’s stamp and restamps a changed one', async () => {
    const v3 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0003.json');
    const hand = v3.dwellings.find((r: { id: string }) => r.id === 'dw-hand');
    const fake = { ...v3.dwellings.find((r: { id: string }) => r.id === 'dw-1a'), by: 'someone-else', at: '2000-01-01T00:00:00Z' };
    const { status } = await json('POST', URL_DW, {
      basedOn: 3,
      label: 'Check dwellings',
      dwellings: [fake, { ...hand, class: 'shed', note: 'Hay shed' }],
    });
    expect(status).toBe(201);
    const v4 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0004.json');
    const kept = v4.dwellings.find((r: { id: string }) => r.id === 'dw-1a');
    expect(kept.by).toBe(v3.dwellings.find((r: { id: string }) => r.id === 'dw-1a').by); // the client cannot set by/at
    expect(kept.at).toBe(v3.dwellings.find((r: { id: string }) => r.id === 'dw-1a').at);
    expect(v4.dwellings.find((r: { id: string }) => r.id === 'dw-hand')).toMatchObject({ class: 'shed', note: 'Hay shed' });
  });

  it('saves setbacks with the label "Setbacks"', async () => {
    const v4 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0004.json');
    const { status, body } = await json('POST', URL_DW, {
      basedOn: 4,
      label: 'Setbacks',
      dwellings: v4.dwellings,
      setbacks: { internalM: 800, externalM: 2000 },
    });
    expect(status).toBe(201);
    expect(body.settings.setbacks).toEqual({ internalM: 800, externalM: 2000 });
    const v5 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0005.json');
    expect(v5.label).toBe('Setbacks');
    expect(v5.settings).toEqual({ gapJoinM: 30, setbacks: { internalM: 800, externalM: 2000 } });
  });

  it('answers 409 with the latest version when basedOn is not the latest, and writes nothing', async () => {
    const files = versionsOf('aoi-10-c3d4', 'v1-aa');
    const { status, body } = await json('POST', URL_DW, { basedOn: 2, label: 'Check dwellings', dwellings: [] });
    expect(status).toBe(409);
    expect(body.error.code).toBe('stale');
    expect(body.latest.version).toBe(5);
    expect(versionsOf('aoi-10-c3d4', 'v1-aa')).toEqual(files);
  });

  it('answers 422 with the offending ids and writes nothing', async () => {
    const files = versionsOf('aoi-10-c3d4', 'v1-aa');
    const bad = [
      { ...residential, id: 'dw-ok' },
      { ...residential, id: 'dw-class', candidateId: 'C000002', class: 'residential' },
      { ...residential, id: 'dw-far', candidateId: null, lon: 120, lat: -30 },
      { ...residential, id: 'dw-nan', candidateId: null, lon: 'x' },
      { ...residential, id: 'dw-big', candidateId: null, exception: { use: 'own', m: 20001, reason: 'agreement', note: '' } },
      { ...residential, id: 'dw-ok', candidateId: null },
      { ...residential, id: 'dw-twice', candidateId: 'C000001' },
      { ...residential, id: 'dw-exc-not-house', candidateId: null, class: 'nothing', exception: { use: 'inside', reason: 'other', note: '' } },
      { ...residential, id: 'dw-reason', candidateId: null, exception: { use: 'nearby', reason: 'because', note: '' } },
    ];
    const { status, body } = await json('POST', URL_DW, { basedOn: 5, label: 'Check dwellings', dwellings: bad });
    expect(status).toBe(422);
    expect(body.error.code).toBe('bad-dwellings');
    expect(body.error.ids).toEqual(['dw-class', 'dw-far', 'dw-nan', 'dw-big', 'dw-ok', 'dw-twice', 'dw-exc-not-house', 'dw-reason']);
    const setbacks = await json('POST', URL_DW, { basedOn: 5, dwellings: [], setbacks: { internalM: -1, externalM: 1500 } });
    expect(setbacks.status).toBe(422);
    expect(setbacks.body.error.ids).toEqual(['internalM']);
    expect(versionsOf('aoi-10-c3d4', 'v1-aa')).toEqual(files);
  });

  it('accepts the edge values 0 m and 20,000 m', async () => {
    const { status } = await json('POST', URL_DW, {
      basedOn: 5,
      label: 'Check dwellings',
      dwellings: [
        { ...residential, exception: { use: 'own', m: 0, reason: 'agreement', note: 'Owner agrees' } },
        { id: 'dw-other', candidateId: 'C000002', lon: 142.015, lat: -37.985, class: 'house', exception: { use: 'own', m: 20000, reason: 'other', note: '' } },
      ],
    });
    expect(status).toBe(201);
  });
});

describe('older records', () => {
  it('are read in the current form when the next version is written, and keep their stamp', async () => {
    // Version 6 (written above) is rewritten by hand into the old form, as a file from before the rethink.
    const path = ['aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0006.json'] as const;
    const v6 = read(...path);
    const old = v6.dwellings.map((r: Record<string, unknown>) =>
      r.id === 'dw-1a' ? { ...r, class: 'residential', custom: true, setbackM: 0, exception: undefined } : { id: r.id, candidateId: r.candidateId, lon: r.lon, lat: r.lat, class: 'shed', custom: false, setbackM: null, by: r.by, at: r.at },
    );
    writeFileSync(join(aoisDir, ...path), JSON.stringify({ ...v6, dwellings: old }));
    const { status, body } = await json('POST', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions', { basedOn: 6, label: 'Layout edit', pieces: [{ kind: 'property', pfi: '100' }] });
    expect(status).toBe(201);
    const next = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', `000${body.version}.json`);
    expect(next.dwellings.map((r: Record<string, unknown>) => [r.class, r.exception ?? null, r.note ?? null])).toEqual([
      ['house', { use: 'own', m: 0, reason: 'other', note: '' }, null],
      ['shed', null, null],
    ]);
    expect(JSON.stringify(next.dwellings)).not.toMatch(/custom|setbackM/);
  });
});

describe('layout saves keep dwellings and setbacks', () => {
  it('a layout edit copies the dwellings and keeps the setbacks even if others are sent', async () => {
    const v6 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0007.json');
    const { status, body } = await json('POST', '/api/aois/aoi-10-c3d4/variations/v1-aa/versions', {
      basedOn: 7,
      label: 'Layout edit',
      pieces: [{ kind: 'property', pfi: '100' }],
      settings: { gapJoinM: 30, setbacks: { internalM: 1, externalM: 1, shedM: 1 } },
    });
    expect(status).toBe(201);
    const v7 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', `000${body.version}.json`);
    expect(v7.dwellings).toEqual(v6.dwellings);
    expect(v7.settings.setbacks).toEqual({ internalM: 800, externalM: 2000 });
    expect(v7.dataVersions.dwellings).toBe('building-clusters-test');
  });

  it('a new variation starts with the dwellings and setbacks of the version it came from', async () => {
    const { status, body } = await json('POST', '/api/aois/aoi-10-c3d4/variations', {
      name: 'With dwellings',
      basedOn: { variationId: 'v1-aa', version: 7 },
      pieces: [{ kind: 'property', pfi: '100' }],
      settings: { gapJoinM: 30 },
    });
    expect(status).toBe(201);
    const v1 = read('aoi-10-c3d4', 'variations', body.variationId, 'versions', '0001.json');
    const v6 = read('aoi-10-c3d4', 'variations', 'v1-aa', 'versions', '0007.json');
    expect(v1.dwellings).toEqual(v6.dwellings);
    expect(v1.settings.setbacks).toEqual(v6.settings.setbacks);
  });

  it('refuses dwellings on an abandoned AOI (409) and an unknown variation (404)', async () => {
    expect((await json('POST', '/api/aois/aoi-2-e5f6/variations/nope-1/dwellings', { basedOn: 1, dwellings: [] })).status).toBe(404);
    await json('POST', '/api/aois/aoi-2-e5f6/abandon');
    const r = await json('POST', '/api/aois/aoi-2-e5f6/variations/main-11/dwellings', { basedOn: 1, dwellings: [] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('abandoned');
    await json('POST', '/api/aois/aoi-2-e5f6/restore');
  });
});
