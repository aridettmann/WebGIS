// AOI types on the server (owner, 7 Dec 2026), against a temporary fixture store only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

const aois = join(store.sharedDataDir, 'aois');
const raw = (id: string): string => readFileSync(join(aois, id, 'aoi.json'), 'utf8');
const json = async (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: res.json() };
};

describe('AOI types (server)', { timeout: 20000 }, () => {
  it('an AOI without a type reads as Wind, and its file is not rewritten', async () => {
    const before = raw('aoi-10-c3d4');
    const listed = (await json('GET', '/api/aois')).body.aois.find((a: { id: string }) => a.id === 'aoi-10-c3d4');
    expect(listed.type).toEqual({ primary: 'wind', hybridWith: [] });
    expect((await json('GET', '/api/aois/aoi-10-c3d4')).body.type).toEqual({ primary: 'wind', hybridWith: [] });
    expect(raw('aoi-10-c3d4')).toBe(before);
    expect(JSON.parse(before).type).toBeUndefined();
  });

  it('a new AOI keeps the type chosen when it was made, Wind when none was sent; a bad one is refused', async () => {
    const solar = await json('POST', '/api/aois', { name: 'Type test', pieces: [{ kind: 'property', pfi: '300' }], type: { primary: 'solar', hybridWith: ['battery'] } });
    expect(solar.status).toBe(201);
    expect(JSON.parse(raw(solar.body.id)).type).toEqual({ primary: 'solar', hybridWith: ['battery'] });
    const plain = await json('POST', '/api/aois', { name: 'Type test 2', pieces: [{ kind: 'property', pfi: '300' }] });
    expect(JSON.parse(raw(plain.body.id)).type).toEqual({ primary: 'wind', hybridWith: [] });
    const before = (await json('GET', '/api/aois')).body.aois.length;
    expect((await json('POST', '/api/aois', { name: 'Bad', pieces: [{ kind: 'property', pfi: '300' }], type: { primary: 'tidal' } })).status).toBe(400);
    expect((await json('GET', '/api/aois')).body.aois.length).toBe(before);
  });

  it('changes the type as a recorded change, keeping everything else', async () => {
    const before = JSON.parse(raw('aoi-2-e5f6'));
    expect((await json('PATCH', '/api/aois/aoi-2-e5f6', { type: { primary: 'battery', hybridWith: ['solar'] } })).status).toBe(200);
    const after = JSON.parse(raw('aoi-2-e5f6'));
    expect(after.type).toEqual({ primary: 'battery', hybridWith: ['solar'] });
    expect(after.typeChanges).toHaveLength(1);
    expect(after.typeChanges[0]).toMatchObject({ by: 'tester', from: { primary: 'wind', hybridWith: [] }, to: { primary: 'battery', hybridWith: ['solar'] } });
    for (const key of Object.keys(before)) expect(after[key]).toEqual(before[key]);
    const detail = (await json('GET', '/api/aois/aoi-2-e5f6')).body;
    expect(detail.typeChanges[0]).toMatchObject({ byName: 'Tester' });
    // The same type again records nothing new; undo sends the previous type back as a new change.
    await json('PATCH', '/api/aois/aoi-2-e5f6', { type: { primary: 'battery', hybridWith: ['solar'] } });
    await json('PATCH', '/api/aois/aoi-2-e5f6', { type: { primary: 'wind', hybridWith: [] } });
    expect(JSON.parse(raw('aoi-2-e5f6')).typeChanges.map((c: { to: { primary: string } }) => c.to.primary)).toEqual(['battery', 'wind']);
  });

  it('refuses a type it cannot read without writing anything', async () => {
    const before = raw('aoi-2-e5f6');
    for (const type of [null, 'solar', { primary: 'tidal' }, { primary: 'solar', hybridWith: ['x'] }]) {
      expect((await json('PATCH', '/api/aois/aoi-2-e5f6', { type })).status).toBe(400);
    }
    expect(raw('aoi-2-e5f6')).toBe(before);
  });
});
