// Street photos (26 Nov 2026): the Mapillary token is kept on this computer only and checked before it is kept.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { MAPILLARY_FILE } from '../src/streetPhotoRoutes.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

// A made-up token in the right shape (test value only).
const FAKE = `MLY|1234567890|${'ab'.repeat(16)}`;

describe('street photo token', () => {
  it('none at first; a wrong one is refused; a right one is kept on this computer and can be removed', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/street-photos/token' })).json()).toEqual({ token: null });
    const bad = await app.inject({ method: 'PUT', url: '/api/street-photos/token', payload: { token: 'not-a-token' } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/street-photos/token', payload: { token: ` ${FAKE} ` } });
    expect(ok.json()).toEqual({ token: FAKE });
    expect(existsSync(join(config.localDataDir, MAPILLARY_FILE))).toBe(true);
    expect(existsSync(join(config.sharedDataDir, MAPILLARY_FILE))).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/street-photos/token' })).json()).toEqual({ token: FAKE });
    expect((await app.inject({ method: 'DELETE', url: '/api/street-photos/token' })).json()).toEqual({ token: null });
    expect((await app.inject({ method: 'GET', url: '/api/street-photos/token' })).json()).toEqual({ token: null });
  });
});
