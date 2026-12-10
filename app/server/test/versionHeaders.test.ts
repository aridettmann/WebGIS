// The version headers remembered on this computer (versionHeaders.ts): opening an AOI again does not read its history.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Counts whole-file reads of version files; everything else is the real file system.
const reads: string[] = [];
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    readFile: ((path: string, ...rest: unknown[]) => {
      if (/versions[\\/][^\\/]+\.json$/.test(String(path))) reads.push(String(path).replace(/^.*[\\/]/, ''));
      return (real.readFile as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof real.readFile,
  };
});
const { AoiStore } = await import('../src/aoiStore.ts');
const { VersionHeaders } = await import('../src/versionHeaders.ts');

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

let shared = '';
let local = '';
let versions = '';
const cacheFile = (): string => join(local, 'version-headers.json');
const file = (n: number): string => join(versions, `${String(n).padStart(4, '0')}.json`);
const write = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));
const body = (n: number, more: object = {}): object => ({ version: n, savedAt: `2026-12-0${n}T00:00:00Z`, savedBy: 'ana', label: `Save ${n}`, derived: { areaHa: n }, pieces: [], ...more });

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'webgis-headers-'));
  made.push(dir);
  shared = join(dir, 'shared');
  local = join(dir, 'local');
  const variation = join(shared, 'aois', 'aoi-1', 'variations', 'var-1');
  versions = join(variation, 'versions');
  mkdirSync(versions, { recursive: true });
  write(join(shared, 'aois', 'aoi-1', 'aoi.json'), { schema: 1, id: 'aoi-1', name: 'One', activeVariationId: 'var-1', variationOrder: ['var-1'] });
  write(join(variation, 'variation.json'), { id: 'var-1', name: 'Main', binned: null });
  for (const n of [1, 2, 3]) write(file(n), body(n));
  reads.length = 0;
});

interface Got {
  variations: { versions: { version: number; label: string; savedByName?: string }[] }[];
  problems: { path: string; message: string }[];
}
/** A server that has just started: nothing in memory, only what is in the local data folder. */
const restart = () => {
  const headers = new VersionHeaders(local);
  const people = { people: async () => new Map([['ana', 'Ana B']]) };
  const store = new AoiStore(shared, 'tester', () => new Map(), people, headers);
  return { headers, store, get: async () => (await store.get('aoi-1')) as unknown as Got };
};
const labels = (g: Got): string[] => g.variations[0]!.versions.map((v) => v.label);

describe('version headers', () => {
  it('reads each version once, then neither the same server nor a restarted one reads it again', async () => {
    const a = restart();
    const first = await a.get();
    expect(first.variations[0]!.versions).toEqual([1, 2, 3].map((n) => ({ version: n, savedAt: `2026-12-0${n}T00:00:00Z`, savedBy: 'ana', savedByName: 'Ana B', label: `Save ${n}` })));
    expect(reads.sort()).toEqual(['0001.json', '0002.json', '0003.json']);
    reads.length = 0;
    expect(await a.get()).toEqual(first);
    await a.headers.flush();
    expect(await restart().get()).toEqual(first);
    expect(reads).toEqual([]);
  });

  it('reads only what is new or changed', async () => {
    const a = restart();
    await a.get();
    await a.headers.flush();
    reads.length = 0;
    write(file(4), body(4));
    write(file(2), body(2, { label: 'Swap 2' })); // same length, as the sync program swapping two saves could leave
    utimesSync(file(2), new Date(), new Date(Date.now() + 5000));
    const b = restart();
    expect(labels(await b.get())).toEqual(['Save 1', 'Swap 2', 'Save 3', 'Save 4']);
    expect(reads.sort()).toEqual(['0002.json', '0004.json']);
  });

  it('two requests at once read a version once', async () => {
    const a = restart();
    await Promise.all([a.get(), a.get()]);
    expect(reads).toHaveLength(3);
  });

  it('a damaged cache file is ignored and replaced', async () => {
    const a = restart();
    const good = await a.get();
    await a.headers.flush();
    const text = readFileSync(cacheFile(), 'utf8');
    const other = JSON.parse(text) as { folders: Record<string, Record<string, unknown>> };
    other.folders[versions] = { '0001.json': { size: statSync(file(1)).size, mtimeMs: statSync(file(1)).mtimeMs, header: { label: 5 } }, '0002.json': null };
    for (const bad of [text.slice(0, text.length / 2), '', 'null', '[]', '{"schema":1,"folders":[1]}', '{"schema":99,"folders":{}}', JSON.stringify(other)]) {
      writeFileSync(cacheFile(), bad);
      reads.length = 0;
      const b = restart();
      expect(await b.get()).toEqual(good);
      expect(reads).toHaveLength(3);
      await b.headers.flush();
      expect(JSON.parse(readFileSync(cacheFile(), 'utf8'))).toEqual(JSON.parse(text));
    }
  });

  it('works when the cache cannot be written', async () => {
    writeFileSync(local, 'a file where the folder should be');
    const a = restart();
    expect(labels(await a.get())).toHaveLength(3);
    await a.headers.flush();
    expect(labels(await a.get())).toHaveLength(3);
  });

  it('a version that is gone is neither listed nor remembered; an unreadable one is a problem until it can be read', async () => {
    const a = restart();
    await a.get();
    rmSync(file(2));
    writeFileSync(file(3), '{"version": 3, "savedAt');
    const got = await a.get();
    expect(labels(got)).toEqual(['Save 1']);
    expect(got.problems.map((p) => [p.path.replaceAll('\\', '/'), p.message])).toEqual([['aois/aoi-1/variations/var-1/versions/3', 'not valid JSON']]);
    await a.headers.flush();
    expect(readFileSync(cacheFile(), 'utf8')).not.toContain('0002.json');
    write(file(3), body(3, { label: 'Arrived' }));
    expect(labels(await a.get())).toEqual(['Save 1', 'Arrived']);
    await expect(a.headers.header(file(2))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('set-aside saves are reported the same from the cache', async () => {
    write(join(versions, '0002-LAPTOP.json'), body(2));
    write(file(3), body(3, { mergedSetAside: ['0002-LAPTOP.json'] }));
    const a = restart();
    const first = await a.get();
    expect(first.problems).toHaveLength(1);
    expect(first.problems[0]!.message).toContain('have been merged in');
    await a.headers.flush();
    expect(await restart().get()).toEqual(first);
  });

  it('the list shows the newest derived result, also after a save', async () => {
    const { store } = restart();
    const active = async () => ((await store.list()).aois[0] as { active: unknown }).active;
    expect(await active()).toEqual({ variationId: 'var-1', version: 3, derived: { areaHa: 3 } });
    reads.length = 0;
    await active();
    expect(reads).toEqual([]);
    write(file(4), body(4));
    expect(await active()).toEqual({ variationId: 'var-1', version: 4, derived: { areaHa: 4 } });
  });

  it('writes nothing into the shared store', async () => {
    const before = readdirSync(shared, { recursive: true }).sort();
    const a = restart();
    await a.get();
    await a.store.list();
    await a.headers.flush();
    expect(readdirSync(shared, { recursive: true }).sort()).toEqual(before);
    expect(readdirSync(local)).toEqual(['version-headers.json']);
  });
});
