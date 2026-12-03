// PROTOTYPE dynamic layout (dynamicLayout.ts): rose-shaped spacing, steep ground, best sites first, wake indicator.
import { describe, expect, it } from 'vitest';
import {
  ROSE_SPACING_DEFAULTS,
  axialShare,
  bearingOf,
  ellipseSpacing,
  fittedEllipse,
  quantile,
  roseAxis,
  spacingArea,
  padSlope,
  placeBestFirst,
  requiredAt,
  roseConflicts,
  roseSpacing,
  slopeRemoval,
  spacingShape,
  wakeLoss,
  type RoseShare,
} from '../src/dynamicLayout.ts';
import { RingIndex } from '../src/ringIndex.ts';
import type { TerrainGrid } from '../src/terrain.ts';

const even: RoseShare[] = Array.from({ length: 12 }, (_, i) => ({ deg: i * 30, share: 1 }));
const westOnly: RoseShare[] = Array.from({ length: 12 }, (_, i) => ({ deg: i * 30, share: i * 30 === 270 ? 1 : 0 }));
const square = (s: number): RingIndex => new RingIndex([[0, 0, s, 0, s, s, 0, s]]);

describe('rose-shaped spacing', () => {
  it('an even rose gives 5.5 rotor diameters all round', () => {
    const share = axialShare(even);
    for (const v of share) expect(v).toBeCloseTo(1, 6);
    const sp = roseSpacing(even, 175, 300);
    for (const b of [0, 37, 90, 145]) expect(requiredAt(sp, b)).toBeCloseTo(5.5 * 175, 3);
  });

  it('a rose from one direction gives 8 D along it and 3 D across', () => {
    const sp = roseSpacing(westOnly, 175, 300);
    expect(requiredAt(sp, 90)).toBeCloseTo(8 * 175, 3); // the line east-west lies along a west wind
    expect(requiredAt(sp, 270)).toBeCloseTo(8 * 175, 3);
    expect(requiredAt(sp, 0)).toBeCloseTo(3 * 175, 3);
    expect(requiredAt(sp, 180)).toBeCloseTo(3 * 175, 3);
  });

  it('folds opposite directions together and never goes below the minimum', () => {
    const eastOnly = westOnly.map((s) => ({ deg: s.deg, share: s.deg === 90 ? 1 : 0 }));
    expect([...axialShare(eastOnly)]).toEqual([...axialShare(westOnly)]);
    const small = roseSpacing(westOnly, 60, 300); // 3 D = 180 m
    expect(requiredAt(small, 0)).toBe(300);
  });

  it('keeps its numbers as parameters', () => {
    const sp = roseSpacing(even, 100, 1, { ...ROSE_SPACING_DEFAULTS, alongD: 9, acrossD: 5 });
    expect(requiredAt(sp, 10)).toBeCloseTo(700, 3);
  });

  it('bearings are clockwise from north, and the drawn shape matches the distances', () => {
    expect(bearingOf(0, 1)).toBe(0);
    expect(bearingOf(1, 0)).toBe(90);
    expect(bearingOf(-1, 0)).toBe(270);
    const sp = roseSpacing(westOnly, 175, 300);
    const ring = spacingShape(sp, 0, 0, 4);
    expect(ring[1]![0]).toBeCloseTo(1400, 3); // east
    expect(ring[0]![1]).toBeCloseTo(525, 3); // north
  });
});

describe('ellipse as a spacing table', () => {
  it("matches today's 8 × 3 ellipse along and across the wind, and its area", () => {
    const sp = ellipseSpacing(1400, 525, 270, 175, 300);
    expect(requiredAt(sp, 90)).toBeCloseTo(1400, 6);
    expect(requiredAt(sp, 0)).toBeCloseTo(525, 6);
    expect(spacingArea(sp)).toBeCloseTo(Math.PI * 1400 * 525, -3);
    expect(spacingArea(roseSpacing(even, 175, 300))).toBeCloseTo(Math.PI * (5.5 * 175) ** 2, -3);
  });
});

describe('best sites first', () => {
  it('places the best site first and keeps every pair at the rose distance', () => {
    const sp = roseSpacing(westOnly, 175, 300);
    const land = square(5000);
    const score = (x: number): number => x / 5000; // windier to the east
    const r = placeBestFirst({ land, spacing: sp, score });
    expect(r.points[0]).toEqual({ x: 4950, y: 0 }); // the east edge itself is not inside
    expect(roseConflicts(r.points, sp)).toBe(0);
    expect(r.points.length).toBeGreaterThan(10);
    expect(placeBestFirst({ land, spacing: sp, score })).toEqual(r);
  });

  it('honours kept turbines and blocked (steep) sites', () => {
    const sp = roseSpacing(even, 175, 300);
    const kept = [{ x: 2500, y: 2500 }];
    const r = placeBestFirst({ land: square(5000), spacing: sp, score: () => 1, kept, blocked: (x) => x < 1000 });
    expect(r.points[0]).toEqual(kept[0]);
    expect(r.points.slice(1).every((p) => p.x >= 1000)).toBe(true);
    expect(r.blocked).toBeGreaterThan(0);
    expect(roseConflicts(r.points, sp)).toBe(0);
  });
});

describe('steep ground', () => {
  // A plane rising 20 m per 100 m to the east (20%) on its east half, flat on the west half.
  const cols = 40;
  const rows = 20;
  const z = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) z[r * cols + c] = c < 20 ? 0 : (c - 20) * 25 * 0.2;
  const g: TerrainGrid = { id: 't', x0: 0, y0: 0, step: 25, cols, rows, z };

  it('measures slope across a pad-sized window', () => {
    const { slope, windowM } = padSlope(g, 90);
    expect(windowM).toBe(100);
    expect(slope[10 * cols + 30]).toBeCloseTo(20, 3);
    expect(slope[10 * cols + 5]).toBeCloseTo(0, 6);
    expect(Number.isNaN(slope[0]!)).toBe(true); // no neighbour beyond the edge
  });

  it('reports the land the limit takes away', () => {
    const { slope } = padSlope(g, 90);
    const land = new RingIndex([[0, 0, 975, 0, 975, 475, 0, 475]]);
    const r = slopeRemoval(g, slope, 10, land);
    expect(r.removedHa).toBeGreaterThan(0);
    expect(r.removedHa).toBeLessThan(r.availableHa);
  });
});

describe('wake indicator', () => {
  it('is zero for one turbine, larger for turbines in a row along the wind than across it', () => {
    expect(wakeLoss([{ x: 0, y: 0 }], westOnly, 175)).toBe(0);
    const along = wakeLoss([{ x: 0, y: 0 }, { x: 700, y: 0 }], westOnly, 175);
    const across = wakeLoss([{ x: 0, y: 0 }, { x: 0, y: 700 }], westOnly, 175);
    expect(along).toBeGreaterThan(0.1);
    expect(across).toBe(0);
    const far = wakeLoss([{ x: 0, y: 0 }, { x: 2800, y: 0 }], westOnly, 175);
    expect(far).toBeLessThan(along);
  });
});

describe('version 2: rose-fitted ellipse at equal area', () => {
  it('finds the principal axis with opposite directions folded, and how one-directional the rose is', () => {
    const w = roseAxis(westOnly);
    expect(w.axisDeg).toBeCloseTo(90, 6); // wind from the west blows along the east-west line
    expect(w.R).toBeCloseTo(1, 6);
    const both = roseAxis(westOnly.map((s) => ({ deg: s.deg, share: s.deg === 270 || s.deg === 90 ? 1 : 0 })));
    expect(both.R).toBeCloseTo(1, 6); // east and west together are still one line
    expect(roseAxis(even).R).toBeCloseTo(0, 6);
    const ne = roseAxis([{ deg: 30, share: 1 }, { deg: 60, share: 1 }]);
    expect(ne.axisDeg).toBeCloseTo(45, 6);
  });

  it('keeps 24 D² and goes from a 4.9 D circle (even rose) to 8 × 3 (one-directional)', () => {
    const e = fittedEllipse(even, 175, 300, 0.4);
    expect(e.alongM).toBeCloseTo(Math.sqrt(24) * 175, 6);
    expect(e.acrossM).toBeCloseTo(Math.sqrt(24) * 175, 6);
    const w = fittedEllipse(westOnly, 175, 300, 0.4);
    expect(w.acrossM).toBeCloseTo(525, 6);
    expect(w.alongM).toBeCloseTo(1400, 6);
    expect(w.fromDeg).toBeCloseTo(90, 6);
    const half = fittedEllipse([{ deg: 270, share: 1 }, ...even], 175, 300, 0.4);
    expect(half.alongM * half.acrossM).toBeCloseTo(24 * 175 * 175, 3);
    expect(fittedEllipse(westOnly, 60, 300, 0.4).acrossM).toBe(300);
  });

  it('quantiles', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(quantile([0, 10], 0.9)).toBeCloseTo(9, 9);
  });
});
