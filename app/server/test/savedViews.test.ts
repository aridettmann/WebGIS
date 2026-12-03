// Saved views: named copies of the home map's layer choices, shared through the team folder.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

describe('saved views', () => {
  it('saves, lists, reads and deletes (deleted files are kept)', async () => {
    expect((await app.inject('/api/views')).json()).toEqual({ views: [] });
    const view = { layers: { roads: { visible: true, opacity: 0.5 } }, groupsOff: [], camera: { center: [144, -37.8], zoom: 9 }, secret: 'dropped' };
    const saved = (await app.inject({ method: 'POST', url: '/api/views', payload: { name: '  My   prospecting view ', view } })).json();
    expect(saved).toMatchObject({ name: 'My prospecting view', savedBy: 'tester', view: { layers: { roads: { visible: true, opacity: 0.5 } }, camera: { zoom: 9 } } });
    expect(saved.view.secret).toBeUndefined();
    const second = (await app.inject({ method: 'POST', url: '/api/views', payload: { name: 'My prospecting view', view: { layers: {} } } })).json();
    expect(second.id).not.toBe(saved.id);
    const list = (await app.inject('/api/views')).json().views;
    expect(list.map((v: { hasCamera: boolean }) => v.hasCamera).sort()).toEqual([false, true]);
    expect((await app.inject(`/api/views/${saved.id}`)).json().view.camera.zoom).toBe(9);
    expect((await app.inject({ method: 'POST', url: '/api/views', payload: { name: '', view } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/api/views/${saved.id}` })).json()).toEqual({ ok: true });
    expect((await app.inject(`/api/views/${saved.id}`)).statusCode).toBe(404);
    expect(readdirSync(join(store.sharedDataDir, 'views', 'deleted'))).toHaveLength(1);
    expect(existsSync(join(store.sharedDataDir, 'views', `${second.id}.json`))).toBe(true);
  });
});
