// A coworker's copy of the app (docs/dev/coworker-setup.md): the shared folder named in shared-folder.txt, paths
// relative to the config file, and what a synced shared folder can do to the store (half-arrived files, conflict
// copies). Temporary folders only.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { AoiStore } from '../src/aoiStore.ts';
import { loadConfig, readSharedFolderFile, repoRoot, type Config } from '../src/config.ts';
import { readJson, versionConflictCopies } from '../src/files.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const tmp = mkdtempSync(join(tmpdir(), 'webgis-coworker-'));

describe('shared-folder.txt', () => {
  const file = join(tmp, 'shared-folder.txt');
  const shared = join(tmp, 'Team Share', 'Web GIS');
  mkdirSync(shared, { recursive: true });

  it('says plainly when the file is missing, empty, not a full path or not found', () => {
    expect(readSharedFolderFile(join(tmp, 'nope.txt'))).toMatchObject({ dir: null, message: expect.stringMatching(/There is no shared-folder.txt/) });
    writeFileSync(file, '\r\n  \r\n# a comment\r\n');
    expect(readSharedFolderFile(file).message).toMatch(/is empty/);
    writeFileSync(file, 'Shared\\Web GIS\r\n');
    expect(readSharedFolderFile(file).message).toMatch(/not a full path/);
    writeFileSync(file, join(tmp, 'missing folder'));
    expect(readSharedFolderFile(file).message).toMatch(/cannot be found/);
  });

  it('takes the first real line, with or without quotes, a byte-order mark or a comment above it', () => {
    writeFileSync(file, `﻿# paste the shared folder below\r\n"${shared}"\r\n`);
    expect(readSharedFolderFile(file)).toEqual({ dir: shared, message: null });
    writeFileSync(file, `${shared}\n`);
    expect(readSharedFolderFile(file).dir).toBe(shared);
  });

  it('a config file resolves its relative paths from its own folder and uses the shared folder when it exists', () => {
    const app = join(tmp, 'pkg with space', 'app');
    mkdirSync(app, { recursive: true });
    const cfg = join(app, 'webgis.config.json');
    writeFileSync(
      cfg,
      JSON.stringify({ port: 8800, host: '127.0.0.1', tilesDir: '../data/tiles', catalogPath: 'catalog/layers.json', webDistDir: 'app/web/dist', sharedDataDir: '../private/shared', localDataDir: '../private/local', landIndexPath: '../data/index/land.sqlite', sharedDataDirFile: '../shared-folder.txt' }),
    );
    writeFileSync(join(tmp, 'pkg with space', 'shared-folder.txt'), shared);
    const c = loadConfig(cfg);
    expect(c.tilesDir).toBe(join(tmp, 'pkg with space', 'data', 'tiles'));
    expect(c.catalogPath).toBe(join(app, 'catalog', 'layers.json'));
    expect(c.sharedDataDir).toBe(shared);
    expect(c.sharedFolder).toEqual({ from: 'file', message: null });
    writeFileSync(join(tmp, 'pkg with space', 'shared-folder.txt'), 'PASTE THE SHARED FOLDER PATH HERE');
    const d = loadConfig(cfg);
    expect(d.sharedDataDir).toBe(join(tmp, 'pkg with space', 'private', 'shared'));
    expect(d.sharedFolder?.from).toBe('private');
    expect(d.sharedFolder?.message).toMatch(/not a full path/);
  });

  // webgis.config.json is this computer's own and not in git (webgis.config.example.json is): skipped on a fresh clone.
  it.skipIf(!existsSync(join(repoRoot, 'webgis.config.json')))('this laptop’s config is read exactly as before (no shared-folder file, nothing extra)', () => {
    const c = loadConfig();
    expect(c.sharedFolder).toBeUndefined();
    expect(c.catalogPath.replace(/\\/g, '/')).toMatch(/\/catalog\/layers\.json$/);
  });
});

// A fixture store with what a sync program can leave behind.
const fixture = buildFixtureStore();
const config: Config = {
  port: 0,
  host: '127.0.0.1',
  tilesDir: join(fixture.sharedDataDir, 'no-tiles'),
  catalogPath: join(fixture.sharedDataDir, 'no-catalog.json'),
  webDistDir: join(fixture.sharedDataDir, 'no-dist'),
  ...fixture,
};
const versions = join(fixture.sharedDataDir, 'aois', 'aoi-10-c3d4', 'variations', 'v1-aa', 'versions');
writeFileSync(join(versions, '0002-OTHERPC.json'), '{"version": 2, "label": "saved at the same time elsewhere"}');
writeFileSync(join(versions, '0003.json.tmp-99-abcd'), '{');
const views = join(fixture.sharedDataDir, 'views');
mkdirSync(views, { recursive: true });
const view = { id: 'v-hamilton', name: 'Hamilton', savedBy: 'tester', savedAt: '2026-11-21T00:00:00Z', view: {} };
writeFileSync(join(views, 'v-hamilton.json'), JSON.stringify(view));
writeFileSync(join(views, 'v-hamilton-OTHERPC.json'), JSON.stringify(view));
const app = await buildApp(config, 'tester');
afterAll(() => app.close());

describe('a synced shared folder', () => {
  it('recognises the copies sync programs leave beside a version file', () => {
    expect(versionConflictCopies(['0001.json', '0002.json', '0002-LAPTOP-7.json', '0003 (1).json', '0003 (conflicted copy).json', '0004.json.tmp-12-ab', 'variation.json'])).toEqual([
      '0002-LAPTOP-7.json',
      '0003 (1).json',
      '0003 (conflicted copy).json',
    ]);
  });

  it('a JSON file still arriving is read again before giving up', async () => {
    const path = join(tmp, 'arriving.json');
    writeFileSync(path, '{ "half": ');
    setTimeout(() => writeFileSync(path, '{ "half": false }'), 50);
    expect(await readJson<{ half: boolean }>(path)).toEqual({ half: false });
  });


  it('ignores conflict copies and temp files when listing versions, and names the conflict copy as a problem', async () => {
    const store = new AoiStore(fixture.sharedDataDir, 'tester');
    expect(await store.versionNumbers('aoi-10-c3d4', 'v1-aa')).toEqual([1, 2]);
    const res = await app.inject('/api/aois/aoi-10-c3d4');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.variations.find((v: { id: string }) => v.id === 'v1-aa').versions.map((v: { version: number }) => v.version)).toEqual([1, 2]);
    expect(body.problems).toEqual([expect.objectContaining({ message: expect.stringMatching(/set aside by the sync program as "0002-OTHERPC.json"/) })]);
    expect((await app.inject('/api/aois/aoi-10-c3d4/variations/v1-aa/versions/latest')).json().version).toBe(2);
  });

  it('a conflict copy of a saved view is not shown as a second view', async () => {
    const res = await app.inject('/api/views');
    expect(res.json().views.map((v: { id: string }) => v.id)).toEqual(['v-hamilton']);
  });

  it('a version still arriving answers 503 "try again", not a crash', async () => {
    const other = join(fixture.sharedDataDir, 'aois', 'aoi-2-e5f6', 'variations', 'main-11', 'versions', '0001.json');
    writeFileSync(other, '{ "schema": 1, "derived": ');
    const res = await app.inject('/api/aois/aoi-2-e5f6/variations/main-11/versions/1');
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('syncing');
  });
});
