// The exported slides file is self-contained and escapes what people typed.
import { describe, expect, it } from 'vitest';
import { slidesHtml } from '../slides/slides';

describe('slides export', () => {
  it('makes one self-contained HTML file with every slide, escaped', () => {
    const html = slidesHtml('Invented <deck>', 'AOI 99', [
      { title: 'Overview & access', caption: 'Line 1\nLine 2', image: 'data:image/jpeg;base64,AAAA' },
      { title: 'No picture', caption: '', image: null },
    ], new Date('2026-11-21T10:00:00'));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Invented &lt;deck&gt;</title>');
    expect(html).toContain('Overview &amp; access');
    expect(html).toContain('Line 1<br>Line 2');
    expect(html).toContain('src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('No picture was captured for this slide.');
    expect(html).toContain('2 / 2');
    expect(html).not.toMatch(/<(script|link)[^>]+src=/);
    expect(html).toContain('preliminary prospecting information only');
  });
});
