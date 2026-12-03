// Airports: runway size choices are saved with the AOI (settings.runways), unreadable ones and stale saves refused,
// other saves keeping them; and the runway list near an AOI (GET /api/runways) without the layer on this computer.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const URL = '/api/aois/aoi-10-c3d4/variations/v2-bb/runways';
const latest = () => {
  const dir = join(store.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v2-bb', 'versions');
  return JSON.parse(readFileSync(join(dir, readdirSync(dir).sort().at(-1)!), 'utf8'));
};
const CHOICE = { option: 'farm', ends: [[143.9, -37.9], [143.91, -37.9]], elevM: [120, 121.5], name: 'Test strip' };

describe('runway choices', () => {
  it('saves them as a new version, refuses unreadable ones and stale saves, and other saves keep them', async () => {
    const v = latest();
    const ok = await app.inject({ method: 'POST', url: URL, payload: { basedOn: v.version, runways: { 'rw-a': CHOICE, 'rw-b': { ...CHOICE, option: 'none' } } } });
    expect(ok.statusCode).toBe(200);
    const saved = latest();
    expect(saved.label).toBe('Airports: runway sizes');
    expect(saved.settings.runways['rw-a']).toEqual(CHOICE);
    expect(saved.settings.runways['rw-b'].option).toBe('none');
    expect(saved.pieces).toEqual(v.pieces);
    expect((await app.inject({ method: 'POST', url: URL, payload: { basedOn: v.version, runways: {} } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: URL, payload: { basedOn: saved.version, runways: { 'rw-a': { ...CHOICE, option: 'huge' } } } })).statusCode).toBe(422);
    expect((await app.inject({ method: 'POST', url: URL, payload: { basedOn: saved.version, runways: { 'rw-a': { ...CHOICE, option: 'custom' } } } })).statusCode).toBe(422);
    // A turbine save keeps them.
    await app.inject({ method: 'POST', url: '/api/aois/aoi-10-c3d4/variations/v2-bb/turbines', payload: { basedOn: saved.version, turbines: [] } });
    expect(latest().settings.runways['rw-a']).toEqual(CHOICE);
    // Clearing every choice removes the setting.
    const cleared = await app.inject({ method: 'POST', url: URL, payload: { basedOn: latest().version, runways: {} } });
    expect(cleared.statusCode).toBe(200);
    expect(latest().settings.runways).toBeUndefined();
  });

  it('says plainly when the runway lines are not on this computer', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/runways?bbox=143.8,-38,144,-37.8' });
    expect([200, 503]).toContain(r.statusCode);
    if (r.statusCode === 503) expect(r.json().message).toMatch(/runway/i);
  });
});
