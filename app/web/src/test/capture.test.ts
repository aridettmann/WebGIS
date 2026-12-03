// The slide picture's scale bar maths, its fixed width, and the named report deck.
import { describe, expect, it } from 'vitest';
import { CAPTURE_WIDTH, captureRatio, metresPerPixel, scaleBar } from '../slides/capture';
import { namedDeck } from '../slides/slides';

describe('slide pictures', () => {
  it('are drawn large enough for 3200 pixels beside the panel, within the largest drawing and never below the screen', () => {
    expect(CAPTURE_WIDTH).toBe(3200);
    expect(captureRatio(1400, 800, 0, 1)).toBeCloseTo(3200 / 1400);
    expect(captureRatio(1536, 730, 340, 1.25)).toBeCloseTo(4096 / 1536); // 3200 beside the panel would need more than the largest drawing
    expect(captureRatio(3440, 1300, 340, 1.5)).toBe(1.5);
  });
  it('choose a round scale bar no longer than allowed', () => {
    expect(scaleBar(3700)).toEqual({ m: 2000, words: '2 km' });
    expect(scaleBar(740)).toEqual({ m: 500, words: '500 m' });
    expect(scaleBar(10_000)).toEqual({ m: 10_000, words: '10 km' });
    expect(scaleBar(0)).toEqual({ m: 0, words: '' });
  });
  it('know the metres per pixel at a latitude and zoom', () => {
    // Zoom 0 at the equator: the whole earth over 512 px.
    expect(metresPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
    expect(metresPerPixel(60, 10)).toBeCloseTo(78_271.5 / 2 / 1024, 2);
  });
  it('use a named report deck only for a clean name in the address', () => {
    expect(namedDeck('?slidesDeck=report')).toBe('report');
    expect(namedDeck('?slidesDeck=Report_1')).toBeNull();
    expect(namedDeck('')).toBeNull();
  });
});
