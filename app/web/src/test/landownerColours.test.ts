// Landowner colours (owner, 21 Nov 2026: "these colors are too pale"): strong fills, distinct saturated owner colours
// that neighbouring owners can tell apart, and a grey kept only for an owner not known yet.
import { describe, expect, it } from 'vitest';
import { OWNER_PALETTE, PROPERTY_FILL_OPACITY, UNKNOWN_OWNER } from '../landowners/landownerColours';

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
function lab(hex: string): [number, number, number] {
  const lin = rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const [r, g, b] = lin as [number, number, number];
  const xyz = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883];
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [fx, fy, fz] = xyz.map(f) as [number, number, number];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const deltaE = (a: string, b: string): number => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!));
const chroma = (hex: string): number => Math.hypot(lab(hex)[1], lab(hex)[2]);

describe('landowner colours', () => {
  it('fills clearly (about 0.6, was 0.38)', () => {
    expect(PROPERTY_FILL_OPACITY).toBeGreaterThanOrEqual(0.55);
    expect(PROPERTY_FILL_OPACITY).toBeLessThanOrEqual(0.65);
  });
  it('uses twelve distinct, saturated owner colours; neighbours in the list are far apart', () => {
    expect(new Set(OWNER_PALETTE).size).toBe(12);
    for (const c of OWNER_PALETTE) expect(chroma(c)).toBeGreaterThan(30);
    for (let i = 0; i < OWNER_PALETTE.length; i++) expect(deltaE(OWNER_PALETTE[i]!, OWNER_PALETTE[(i + 1) % OWNER_PALETTE.length]!)).toBeGreaterThan(25);
  });
  it('keeps grey for an owner not known yet, unlike every owner colour', () => {
    expect(chroma(UNKNOWN_OWNER)).toBeLessThan(10);
    for (const c of OWNER_PALETTE) expect(deltaE(c, UNKNOWN_OWNER)).toBeGreaterThan(20);
  });
});
