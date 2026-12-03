// Slides as files: the PowerPoint deck is a well-formed Office Open XML package (every part well-formed XML, every
// part has a content type, every relationship points at a part that exists), text is real text, pictures are
// embedded with their aspect kept; the pictures zip is numbered and named from the titles; the routes serve them.
import { join, posix } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { buildPicturesZip, buildPptx, pictureOf, type DeckMeta } from '../src/export/slidesExport.ts';
import { unzip } from '../src/export/zip.ts';
import { buildFixtureStore } from './fixtureStore.ts';

/** A JPEG header with a SOF0 of the given size (enough for the size reader and the package checks). */
function jpeg(width: number, height: number): string {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  return `data:image/jpeg;base64,${b.toString('base64')}`;
}
function png(width: number, height: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return `data:image/png;base64,${b.toString('base64')}`;
}

/** Well-formed XML: one root, balanced tags, quoted attributes, no stray "<" or "&". */
function wellFormed(xml: string): string | null {
  const s = xml.replace(/^﻿?<\?xml[^?]*\?>\s*/, '');
  const stack: string[] = [];
  let roots = 0;
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)|(<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[6]) return `stray "<" at ${m.index}`;
    if (m[5] !== undefined) {
      if (!stack.length && m[5].trim()) return 'text outside the root';
      if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(m[5])) return 'bad entity';
      continue;
    }
    const [, close, name, , self] = m;
    if (close) {
      if (stack.pop() !== name) return `mismatched </${name}>`;
    } else {
      if (!stack.length) roots++;
      if (!self) stack.push(name!);
    }
  }
  if (stack.length) return `unclosed <${stack.at(-1)}>`;
  return roots === 1 ? null : `${roots} roots`;
}

const META: DeckMeta = { aoiName: 'Test AOI <1> & co', variationName: 'V2', date: '21 November 2026', who: 'tester', deckTitle: 'Test deck' };
const SLIDES = [
  { title: 'Layout — overview', caption: 'First line\nSecond line with "quotes" & <angles>', image: jpeg(1920, 1080) },
  { title: 'Planning: overlays?', caption: '', image: png(1920, 1200) },
  { title: 'No picture', caption: 'Only words', image: null },
];

describe('PowerPoint deck', () => {
  const files = new Map(unzip(buildPptx(META, SLIDES, new Date('2026-11-21T10:00:00Z'))).map((f) => [f.name, f.data]));
  const text = (n: string): string => files.get(n)!.toString('utf8');

  it('every XML part is well-formed', () => {
    for (const [name, data] of files) if (name.endsWith('.xml') || name.endsWith('.rels')) expect(wellFormed(data.toString('utf8')), name).toBeNull();
  });

  it('every part has a content type and every relationship target exists', () => {
    const types = text('[Content_Types].xml');
    const defaults = [...types.matchAll(/Default Extension="([^"]+)"/g)].map((m) => m[1]);
    const overrides = new Set([...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]));
    for (const name of files.keys()) {
      if (name === '[Content_Types].xml') continue;
      expect(overrides.has(name) || defaults.includes(name.split('.').pop()!), name).toBe(true);
    }
    for (const o of overrides) expect(files.has(o!), `override ${o}`).toBe(true);
    for (const [name, data] of files) {
      if (!name.endsWith('.rels')) continue;
      const base = name === '_rels/.rels' ? '' : posix.dirname(posix.dirname(name));
      for (const m of data.toString('utf8').matchAll(/Target="([^"]+)"/g)) expect(files.has(posix.normalize(posix.join(base, m[1]!))), `${name} -> ${m[1]}`).toBe(true);
    }
  });

  it('a 16:9 title slide, then one slide per picture with real text, the picture and speaker notes', () => {
    expect(text('ppt/presentation.xml')).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
    expect([...text('ppt/presentation.xml').matchAll(/<p:sldId /g)]).toHaveLength(4);
    expect(text('ppt/slides/slide1.xml')).toContain('Test deck');
    expect(text('ppt/slides/slide1.xml')).toContain('Test AOI &lt;1&gt; &amp; co · V2');
    expect(text('ppt/slides/slide1.xml')).toContain('Preliminary prospecting information only');
    expect(text('ppt/slides/slide2.xml')).toContain('<a:t>Layout — overview</a:t>');
    expect(text('ppt/slides/slide2.xml')).toContain('<a:t>Second line with &quot;quotes&quot; &amp; &lt;angles&gt;</a:t>');
    expect(text('ppt/notesSlides/notesSlide2.xml')).toContain('<a:t>First line</a:t>');
    expect(files.has('ppt/media/image2.jpeg')).toBe(true);
    expect(files.has('ppt/media/image3.png')).toBe(true);
    expect(text('ppt/slides/slide4.xml')).toContain('No picture was captured');
    // The picture keeps its shape: 1920 x 1080 stays 16:9.
    const ext = /<p:pic>.*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(text('ppt/slides/slide2.xml'))!;
    expect(Number(ext[1]) / Number(ext[2])).toBeCloseTo(16 / 9, 3);
  });
});

describe('pictures zip', () => {
  it('numbers and names the pictures from the titles and lists titles and captions', () => {
    const files = unzip(buildPicturesZip(META, SLIDES));
    expect(files.map((f) => f.name)).toEqual(['01 Layout - overview.jpg', '02 Planning overlays.png', 'slides.txt']);
    const list = files[2]!.data.toString('utf8');
    expect(list).toContain('01. Layout — overview (01 Layout - overview.jpg, 1920 x 1080 px)');
    expect(list).toContain('    Second line with "quotes" & <angles>');
    expect(list).toContain('03. No picture (no picture)');
    expect(list).toContain('Preliminary prospecting information only.');
  });
  it('reads picture sizes', () => {
    expect(pictureOf(jpeg(1920, 1017))).toMatchObject({ ext: 'jpeg', width: 1920, height: 1017 });
    expect(pictureOf(png(800, 600))).toMatchObject({ ext: 'png', width: 800, height: 600 });
    expect(pictureOf('data:text/plain;base64,AAAA')).toBeNull();
  });
});

describe('routes', () => {
  const store = buildFixtureStore();
  const config: Config = { port: 0, host: '127.0.0.1', tilesDir: join(store.sharedDataDir, 'no-tiles'), catalogPath: join(store.sharedDataDir, 'no-catalog.json'), webDistDir: join(store.sharedDataDir, 'no-dist'), ...store };
  const base = '/api/aois/aoi-10-c3d4/variations/v2-bb/slides';
  let app: Awaited<ReturnType<typeof buildApp>>;
  afterAll(async () => app?.close());

  it('serve the deck, the pictures and one picture; a named report deck stays apart from My slides', async () => {
    app = await buildApp(config, 'tester');
    const slides = SLIDES.map((s, i) => ({ id: `s${i + 1}`, on: true, ...s }));
    expect((await app.inject({ method: 'PUT', url: `${base}?deck=report`, payload: { basedOn: 0, title: 'Report', slides } })).statusCode).toBe(200);
    expect((await app.inject(base)).json().slides).toEqual([]); // My slides untouched
    expect((await app.inject(`${base}/others`)).json().decks).toEqual([]);
    const pptx = await app.inject(`${base}/pptx?deck=report`);
    expect(pptx.statusCode).toBe(200);
    expect(pptx.headers['content-type']).toContain('presentationml');
    expect(pptx.headers['content-disposition']).toContain('Report.pptx');
    expect(unzip(pptx.rawPayload).some((f) => f.name === 'ppt/slides/slide4.xml')).toBe(true);
    const pics = await app.inject(`${base}/pictures?deck=report`);
    expect(unzip(pics.rawPayload).map((f) => f.name)).toContain('slides.txt');
    const one = await app.inject(`${base}/1/image?deck=report`);
    expect(one.headers['content-type']).toBe('image/jpeg');
    expect(one.headers['x-image-size']).toBe('1920x1080');
    expect((await app.inject(`${base}/s2/image?deck=report`)).headers['content-type']).toBe('image/png');
    expect((await app.inject(`${base}/3/image?deck=report`)).statusCode).toBe(404);
    expect((await app.inject(`${base}/pptx`)).statusCode).toBe(404); // no slides of my own
    expect((await app.inject(`${base}?deck=Bad_Name`)).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: base })).statusCode).toBe(400); // never my own slides
    expect((await app.inject({ method: 'DELETE', url: `${base}?deck=report` })).json()).toEqual({ deleted: true });
    expect((await app.inject(`${base}?deck=report`)).json().slides).toEqual([]);
  });
});
