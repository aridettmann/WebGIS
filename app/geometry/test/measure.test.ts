// The measure tool's lengths and areas.
import { describe, expect, it } from 'vitest';
describe('measure tool maths', () => {
  it('measures lengths and areas in metres', async () => {
    const { haversineM, pathLengthM, ringAreaM2, lengthWords, areaWords } = await import('../src/drawing.ts');
    // 0.01 degree of latitude is about 1,112 m.
    expect(Math.round(haversineM([144, -38], [144, -37.99]))).toBe(1112);
    const sq: [number, number][] = [[144, -38], [144.01, -38], [144.01, -37.99], [144, -37.99]];
    expect(Math.round(pathLengthM(sq, true))).toBe(Math.round(2 * 1112 + 2 * haversineM([144, -38], [144.01, -38])));
    const a = ringAreaM2(sq);
    expect(a / 10_000).toBeGreaterThan(96);
    expect(a / 10_000).toBeLessThan(98.5);
    expect(lengthWords(850.4)).toBe('850 m');
    expect(lengthWords(4234)).toBe('4.23 km');
    expect(areaWords(4200)).toBe('0.42 ha');
    expect(areaWords(1_250_000)).toBe('125 ha (1.25 km²)');
  });
});
