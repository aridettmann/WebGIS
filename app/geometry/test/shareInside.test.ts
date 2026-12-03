import { describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import { shareInside } from '../src/land.ts';

const sq = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

describe('shareInside', () => {
  // A property about 2.6 km square, and parcels in, out and half in it.
  const property = sq(146.6, -38.3, 146.63, -38.276);
  it('tells parcels inside, outside and half inside apart', () => {
    const [inside, outside, half] = shareInside(property, [sq(146.605, -38.295, 146.61, -38.29), sq(146.65, -38.295, 146.655, -38.29), sq(146.625, -38.295, 146.635, -38.29)]);
    expect(inside!.share).toBe(1);
    expect(inside!.wholeHa).toBeGreaterThan(20);
    expect(outside!.share).toBe(0);
    expect(half!.share).toBeGreaterThan(0.45);
    expect(half!.share).toBeLessThan(0.55);
  });
  it('handles a property with a hole', () => {
    const holed: Polygon = { type: 'Polygon', coordinates: [sq(146.6, -38.3, 146.63, -38.276).coordinates[0]!, sq(146.604, -38.296, 146.612, -38.288).coordinates[0]!] };
    const [inHole] = shareInside(holed, [sq(146.605, -38.295, 146.61, -38.29)]);
    expect(inHole!.share).toBe(0);
  });
});
