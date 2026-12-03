// Topography heat maps (26 Nov 2026): lowest and highest at the two ends of the colours, north row first, outside clear.
import { describe, expect, it } from 'vitest';
import { HEIGHT_RAMP, heatCorners, heatPixels } from '../topography/heatImage';

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe('heat map pixels', () => {
  it('colours the lowest and highest cells with the ends of the ramp, leaves the rest clear', () => {
    // 2 columns x 2 rows, row 0 is the south row: lowest at south-west, highest at north-east, north-west outside.
    const values = Float32Array.from([100, 150, 999, 200]);
    const mask = Uint8Array.from([1, 1, 0, 1]);
    const px = heatPixels(values, mask, 2, 2, HEIGHT_RAMP, 100, 200);
    const at = (row: number, col: number): number[] => [...px.slice((row * 2 + col) * 4, (row * 2 + col) * 4 + 4)];
    expect(at(1, 0)).toEqual([...rgb(HEIGHT_RAMP[0]), 255]); // south-west, drawn on the bottom row
    expect(at(0, 1)).toEqual([...rgb(HEIGHT_RAMP[26]), 255]); // north-east, top row
    expect(at(0, 0)[3]).toBe(0); // outside the AOI
    at(1, 1).forEach((v, i) => expect(Math.abs(v - [...rgb(HEIGHT_RAMP[13]), 255][i]!)).toBeLessThanOrEqual(2)); // halfway (blended)
    // Solid bands: halfway is the middle band's own colour; the highest is the top band.
    const banded = heatPixels(values, mask, 2, 2, HEIGHT_RAMP, 100, 200, true);
    expect([...banded.slice(12, 15)]).toEqual(rgb(HEIGHT_RAMP[13]));
    expect([...banded.slice(4, 7)]).toEqual(rgb(HEIGHT_RAMP[26]));
  });

  it('lies over the outer edges of the cells', () => {
    const c = heatCorners({ x0: 600_000, y0: 5_760_000, step: 25, cols: 10, rows: 10 });
    expect(c).toHaveLength(4);
    expect(c[0]![1]).toBeGreaterThan(c[3]![1]); // top above bottom
    expect(c[1]![0]).toBeGreaterThan(c[0]![0]); // right of left
  });
});
