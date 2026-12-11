// Adding a file must never move the app (10 Dec 2026: with an AOI open, picking a KMZ left the bottom half of the
// screen white). The hidden file input was laid out far below the scrolled panel; when it took the focus the browser
// scrolled the whole app to it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('..', import.meta.url));
const read = (file: string): string => readFileSync(join(src, file), 'utf8').replace(/\r\n/g, '\n');
const css = read('styles/app.css');
const rule = (selector: string): string => css.split(`\n${selector} {\n`)[1]?.split('\n}')[0] ?? '';

const inputs = (readdirSync(src, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.tsx'))
  .flatMap((file) => {
    const text = read(file);
    return [...text.matchAll(/<input\b(?:(?!\/>)[\s\S])*?type="file"[\s\S]*?\/>/g)].map((m) => ({ file, tag: m[0], before: text.slice(0, m.index) }));
  });

describe('file inputs', () => {
  it('finds every one of them', () => {
    expect(inputs.map((i) => i.file.replace(/\\/g, '/')).sort()).toEqual([
      'export/ExportDialog.tsx',
      'landowners/LandownersSection.tsx',
      'localFiles/LocalFilesBlock.tsx',
      'turbines/LayoutImport.tsx',
      'wind/WindSection.tsx',
    ]);
  });

  it.each(inputs)('$file: not drawn at all, or held inside its own button', ({ tag, before }) => {
    if (/^\s*hidden$/m.test(tag)) return; // display: none: takes no focus and no place
    expect(tag).toContain('className="visually-hidden"');
    const label = before.slice(before.lastIndexOf('<label'));
    expect(label).not.toContain('</label>');
    expect(label).toMatch(/^<label className="[^"]*\bfile-button\b/);
  });

  it('a file button holds its input, and the app itself can never be scrolled', () => {
    expect(rule('.file-button')).toContain('position: relative');
    const overflow = [...rule('.app').matchAll(/^\s*overflow: (\w+);/gm)].map((m) => m[1]);
    expect(overflow.at(-1)).toBe('clip');
  });
});
