// Slides, suggestions and "Back up now" against a temporary shared folder (never the real one).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildFixtureStore } from './fixtureStore.ts';

const store = buildFixtureStore();
const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
const app = await buildApp(config, 'tester');
afterAll(() => app.close());
const url = '/api/aois/aoi-10-c3d4/variations/v1-aa/slides';

describe('slides: one presentation per person', () => {
  it('keeps a presentation per person, lists the others, and refuses a stale save', async () => {
    const other = await buildApp(config, 'Other Person');
    try {
      expect((await app.inject(url)).json()).toMatchObject({ revision: 0, slides: [] });
      const slide = { id: 's1', by: 'tester', title: 'Site overview', caption: 'Invented caption', camera: { center: [142, -38], zoom: 12 }, view: { layers: {} } };
      const saved = (await app.inject({ method: 'PUT', url, payload: { basedOn: 0, title: 'Deck', slides: [slide] } })).json();
      expect(saved).toMatchObject({ revision: 1, title: 'Deck', savedBy: 'tester', slides: [{ id: 's1' }] });
      expect((await app.inject({ method: 'PUT', url, payload: { basedOn: 0, slides: [] } })).statusCode).toBe(409);
      expect((await app.inject({ method: 'PUT', url, payload: { basedOn: 1, slides: Array.from({ length: 41 }, (_, i) => ({ id: `s${i}` })) } })).statusCode).toBe(400);
      // The other person starts with their own empty presentation and sees the tester's under "Other people's slides".
      expect((await other.inject(url)).json().slides).toEqual([]);
      const others = (await other.inject(`${url}/others`)).json().decks;
      expect(others.map((d: { person: string; slides: unknown[] }) => [d.person, d.slides.length])).toEqual([['tester', 1]]);
      expect((await app.inject(`${url}/others`)).json().decks).toEqual([]);
      await other.inject({ method: 'PUT', url, payload: { basedOn: 0, title: 'Mine', slides: [{ id: 'o1', title: 'Other view' }] } });
      expect((await app.inject(url)).json().title).toBe('Deck');
      expect((await app.inject(`${url}/others`)).json().decks.map((d: { person: string }) => d.person)).toEqual(['Other Person']);
    } finally {
      await other.close();
    }
  });

  it('moves a presentation saved before per-person slides to its author', async () => {
    const dir = join(store.sharedDataDir, 'slides', 'aoi-10-c3d4');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'v2-bb.json'), JSON.stringify({ schema: 1, revision: 3, title: 'Old shared deck', savedBy: 'Someone Else', savedAt: '2026-11-21T05:00:00Z', slides: [{ id: 'x', by: 'Old Author', title: 'Old' }] }));
    const url2 = '/api/aois/aoi-10-c3d4/variations/v2-bb/slides';
    expect((await app.inject(url2)).json().slides).toEqual([]);
    const others = (await app.inject(`${url2}/others`)).json().decks;
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ title: 'Old shared deck', revision: 3 });
    expect(existsSync(join(dir, 'v2-bb.json'))).toBe(false);
    expect(existsSync(join(dir, 'v2-bb', 'old-author.json'))).toBe(true);
  });
});

describe('suggestions', () => {
  it('saves a suggestion with where the map was, lists it, and ticks it off', async () => {
    const s = (await app.inject({ method: 'POST', url: '/api/suggestions', payload: { text: 'Invented: show the 66 kV lines thicker', aoiId: 'aoi-10-c3d4', section: 'grid', camera: { center: [142, -38], zoom: 11 }, link: 'http://x/#aoi=aoi-10-c3d4' } })).json();
    expect(s).toMatchObject({ by: 'tester', section: 'grid', reviewed: null, camera: { zoom: 11 } });
    expect((await app.inject('/api/suggestions')).json().suggestions.map((x: { id: string }) => x.id)).toContain(s.id);
    const done = (await app.inject({ method: 'POST', url: `/api/suggestions/${s.id}/reviewed`, payload: { reviewed: true } })).json();
    expect(done.reviewed.by).toBe('tester');
    expect((await app.inject({ method: 'POST', url: '/api/suggestions', payload: { text: '  ' } })).statusCode).toBe(400);
  });
});

describe('back up now', () => {
  it('copies the shared folder to a new dated folder each time, never over one', async () => {
    const a = (await app.inject({ method: 'POST', url: '/api/backup' })).json();
    const b = (await app.inject({ method: 'POST', url: '/api/backup' })).json();
    expect(a.folder).not.toBe(b.folder);
    expect(a.files).toBeGreaterThan(0);
    expect(dirname(a.folder)).toBe(join(dirname(store.sharedDataDir), 'backups'));
    expect(existsSync(join(a.folder, 'shared', 'aois'))).toBe(true);
    expect(readdirSync(join(dirname(store.sharedDataDir), 'backups')).length).toBe(2);
    expect((await app.inject('/api/backups')).json().backups).toHaveLength(2);
  });
});

describe('slide pictures are files beside the deck', () => {
  it('keeps pictures out of the deck file, answers with them, and takes "kept" for the ones it has', async () => {
    const base = '/api/aois/aoi-10-c3d4/variations/v1-aa/slides?deck=pictures-test';
    const jpg = (n: number): string => `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, n, 0, 20, 1, 1, 0x11, 0, 0xff, 0xd9]).toString('base64')}`;
    const put = (basedOn: number, slides: unknown[]) => app.inject({ method: 'PUT', url: base, payload: { basedOn, title: 'T', slides } });
    expect((await put(0, [{ id: 'a', image: jpg(10) }, { id: 'b', image: null }])).statusCode).toBe(200);
    expect((await app.inject(base)).json().slides.map((s: { image: unknown }) => s.image)).toEqual([jpg(10), null]);
    const dir = join(store.sharedDataDir, 'slides', 'aoi-10-c3d4', 'v1-aa', 'named-decks');
    expect(readFileSync(join(dir, 'pictures-test.json'), 'utf8')).not.toContain('base64');
    expect(readdirSync(join(dir, 'pictures', 'pictures-test'))).toHaveLength(1);
    expect((await put(1, [{ id: 'a', title: 'new title', image: 'kept' }, { id: 'c', image: jpg(11) }, { id: 'zz', image: 'kept' }])).statusCode).toBe(200);
    expect((await app.inject(base)).json().slides.map((s: { image: unknown }) => s.image)).toEqual([jpg(10), jpg(11), null]);
    // A picture that has not synced yet is kept by name, not lost, when only a caption changes.
    const [first] = readdirSync(join(dir, 'pictures', 'pictures-test')).filter((f) => f.endsWith('.jpg'));
    const bytes = readFileSync(join(dir, 'pictures', 'pictures-test', first!));
    rmSync(join(dir, 'pictures', 'pictures-test', first!));
    const before = (await app.inject(base)).json().slides as { id: string; image: string | null }[];
    expect(before.some((s) => s.image === null && s.id !== 'zz')).toBe(true);
    await put(2, before.map((s) => ({ ...s, image: 'kept' })));
    writeFileSync(join(dir, 'pictures', 'pictures-test', first!), bytes);
    expect((await app.inject(base)).json().slides.map((s: { image: unknown }) => s.image)).toEqual([jpg(10), jpg(11), null]);
    expect((await app.inject({ method: 'DELETE', url: base })).json()).toEqual({ deleted: true });
  });
});
