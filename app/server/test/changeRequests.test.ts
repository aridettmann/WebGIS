// "Request a change": the route and the file contract (docs/dev/change-requests.md), against temporary folders only.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { RATE_LIMIT, appVersionOf, changeRequestsDir, fileStamp, registerChangeRequestRoutes } from '../src/changeRequests.ts';
import type { Config } from '../src/config.ts';
import { ApiError } from '../src/errors.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const folder = join(dirname(store.sharedDataDir), 'Change requests');
const files = (dir = folder): string[] => readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

describe('request a change', () => {
  it('writes one complete JSON file per request beside the shared store, and puts it on the review list', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/change-requests',
      payload: {
        text: '  Make the dwelling buffer editable  ',
        where: 'Invented AOI, Dwellings',
        attach: true,
        context: { center: [144.1, -37.2], zoom: 12.5, layers: ['Dwellings', 'Property boundaries', 42], aoiId: 'aoi-10-c3d4', aoiName: 'Invented AOI', variationId: 'v1-aa', section: 'dwellings', state: 'vic', link: 'http://127.0.0.1:8800/#aoi=aoi-10-c3d4', extra: 'dropped' },
      },
    });
    expect(res.statusCode).toBe(201);
    const { id, file, status } = res.json();
    expect(status).toBe('new');
    expect(id).toMatch(/^cr-[0-9a-f]{8}$/);
    expect(file).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/);
    expect(file.endsWith(`${id.slice(3)}.json`)).toBe(true);
    expect(files()).toEqual([file]); // no temp file left behind
    const cr = JSON.parse(readFileSync(join(folder, file), 'utf8'));
    expect(Object.keys(cr).sort()).toEqual(['appVersion', 'context', 'createdAt', 'id', 'requester', 'schema', 'status', 'text', 'where'].sort());
    expect(cr).toMatchObject({ schema: 1, id, requester: 'tester', appVersion: 'development', text: 'Make the dwelling buffer editable', where: 'Invented AOI, Dwellings', status: 'new' });
    expect(cr.context).toEqual({ center: [144.1, -37.2], zoom: 12.5, layers: ['Dwellings', 'Property boundaries'], aoiId: 'aoi-10-c3d4', aoiName: 'Invented AOI', variationId: 'v1-aa', section: 'dwellings', state: 'vic', link: 'http://127.0.0.1:8800/#aoi=aoi-10-c3d4' });
    expect(new Date(cr.createdAt).toISOString()).toBe(cr.createdAt);
    expect(file.startsWith(fileStamp(new Date(cr.createdAt)))).toBe(true);
    const review = (await app.inject('/api/suggestions')).json().suggestions;
    expect(review[0]).toMatchObject({ text: 'Make the dwelling buffer editable\n(Where: Invented AOI, Dwellings)', by: 'tester', aoiId: 'aoi-10-c3d4', section: 'dwellings', camera: { center: [144.1, -37.2], zoom: 12.5 } });
  });

  it('leaves the context out when "attach what I\'m looking at" is off', async () => {
    const before = files();
    const res = await app.inject({ method: 'POST', url: '/api/change-requests', payload: { text: 'Bigger labels', attach: false, context: { zoom: 9 } } });
    expect(res.statusCode).toBe(201);
    const cr = JSON.parse(readFileSync(join(folder, res.json().file), 'utf8'));
    expect(cr).toMatchObject({ text: 'Bigger labels', where: null, context: null });
    expect(files()).toHaveLength(before.length + 1);
  });

  it('refuses empty, too long and wrongly typed requests without writing anything', async () => {
    const before = files();
    for (const payload of [{}, { text: '   ' }, { text: 7 }, { text: 'x'.repeat(4001) }, { text: 'ok', where: 3 }]) {
      const res = await app.inject({ method: 'POST', url: '/api/change-requests', payload });
      expect(res.statusCode, JSON.stringify(payload).slice(0, 40)).toBe(400);
      expect(res.json().error.message).toBeTruthy();
    }
    expect((await app.inject({ method: 'POST', url: '/api/change-requests', payload: { text: 'x'.repeat(4000) } })).statusCode).toBe(201);
    expect(files()).toHaveLength(before.length + 1);
  });

  it('limits a burst of requests and accepts again after the window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'webgis-cr-'));
    let clock = Date.parse('2026-12-03T05:00:00Z');
    const small = Fastify();
    small.setErrorHandler((e, _q, reply) => reply.code(e instanceof ApiError ? e.status : 500).send({ error: { message: (e as Error).message } }));
    registerChangeRequestRoutes(small, { ...config, changeRequestsDir: dir }, 'tester', () => new Date(clock));
    for (let i = 0; i < RATE_LIMIT; i++) {
      expect((await small.inject({ method: 'POST', url: '/api/change-requests', payload: { text: `Change ${i}` } })).statusCode).toBe(201);
      clock += 1000;
    }
    expect((await small.inject({ method: 'POST', url: '/api/change-requests', payload: { text: 'One more' } })).statusCode).toBe(429);
    clock += 11 * 60_000;
    expect((await small.inject({ method: 'POST', url: '/api/change-requests', payload: { text: 'Later' } })).statusCode).toBe(201);
    expect(files(dir)).toHaveLength(RATE_LIMIT + 1);
    expect(files(dir)[0]).toMatch(/^20261203T050000Z-[0-9a-f]{8}\.json$/);
    await small.close();
  });
});

describe('where the files go', () => {
  it('beside the shared store; a local folder when no shared folder is in use; an explicit folder wins', () => {
    const root = mkdtempSync(join(tmpdir(), 'webgis-crdir-'));
    const shared = join(root, '3 Web GIS', 'Shared store');
    mkdirSync(shared, { recursive: true });
    const local = join(root, 'local');
    expect(changeRequestsDir({ sharedDataDir: shared, localDataDir: local })).toBe(join(root, '3 Web GIS', 'Change requests'));
    expect(changeRequestsDir({ sharedDataDir: shared, localDataDir: local, sharedFolder: { from: 'private', message: 'x' } })).toBe(join(local, 'change-requests'));
    expect(changeRequestsDir({ sharedDataDir: join(root, 'missing'), localDataDir: local })).toBe(join(local, 'change-requests'));
    expect(changeRequestsDir({ sharedDataDir: shared, localDataDir: local, changeRequestsDir: join(root, 'x') })).toBe(join(root, 'x'));
  });

  it('names the app version: the installed version, else the built script, else development', () => {
    const root = mkdtempSync(join(tmpdir(), 'webgis-crver-'));
    writeFileSync(join(root, 'installed.json'), JSON.stringify({ version: '2026-12-03 14:05' }));
    mkdirSync(join(root, 'dist'));
    writeFileSync(join(root, 'dist', 'index.html'), '<script type="module" crossorigin src="/assets/index-D0P0ufa7.js"></script>');
    expect(appVersionOf({ installedPath: join(root, 'installed.json'), webDistDir: join(root, 'dist') })).toBe('2026-12-03 14:05');
    expect(appVersionOf({ webDistDir: join(root, 'dist') })).toBe('build index-D0P0ufa7');
    expect(appVersionOf({ webDistDir: join(root, 'none') })).toBe('development');
  });
});
