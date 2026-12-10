// The page after an update (10 Dec 2026: a coworker's window stayed white until Ctrl+F5). Every version's index.html has
// the same size and, out of an install set, the same date, so a browser's "is my copy still good?" must never be
// answered from those: it got "not modified" and kept asking for code files that were gone.
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';

const root = mkdtempSync(join(tmpdir(), 'webgis-page-'));
const dist = join(root, 'dist');
const index = join(dist, 'index.html');
const ZIP_TIME = new Date('2026-01-01T00:00:00Z');
const pageOf = (hash: string): string => `<!doctype html><div id="root"></div><script type="module" src="/assets/index-${hash}.js"></script>`;
let app: Awaited<ReturnType<typeof buildApp>>;

function install(hash: string): void {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(index, pageOf(hash));
  writeFileSync(join(dist, 'assets', `index-${hash}.js`), `// ${hash}`);
  utimesSync(index, ZIP_TIME, ZIP_TIME);
}

beforeAll(async () => {
  install('AAAAAAAA');
  app = await buildApp(
    {
      port: 0,
      host: '127.0.0.1',
      tilesDir: join(root, 'no-tiles'),
      catalogPath: join(root, 'no.json'),
      webDistDir: dist,
      sharedDataDir: join(root, 'shared'),
      localDataDir: join(root, 'local'),
      landIndexPath: join(root, 'no-land.sqlite'),
      dwellingIndexPath: join(root, 'no-dwellings.sqlite'),
      landRulesIndexPath: join(root, 'no-land-rules.sqlite'),
    },
    'tester',
  );
});
afterAll(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe('the page after an update', () => {
  it.each(['/', '/index.html', '/?v=1'])('%s: a browser holding the old page gets the new one', async (url) => {
    install('AAAAAAAA');
    const before = statSync(index);
    // What the old server gave with the page (size and date, as @fastify/static makes it).
    const oldTag = `W/"${before.size.toString(16)}-${before.mtime.getTime().toString(16)}"`;
    expect((await app.inject({ url })).body).toBe(pageOf('AAAAAAAA'));

    install('BBBBBBBB');
    const after = statSync(index);
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);

    const res = await app.inject({ url, headers: { 'if-none-match': oldTag, 'if-modified-since': ZIP_TIME.toUTCString() } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(pageOf('BBBBBBBB'));
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.etag).toBeUndefined();
    expect(res.headers['last-modified']).toBeUndefined();
  });

  it('the code files are still served, and one that is gone says so', async () => {
    install('BBBBBBBB');
    expect((await app.inject({ url: '/assets/index-BBBBBBBB.js' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/assets/index-AAAAAAAA.js' })).statusCode).toBe(404);
  });

  it('HEAD / answers too', async () => {
    const res = await app.inject({ method: 'HEAD', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
