// Split property (spec 02 feature 6) and the drawn-shape checks. Synthetic shapes at real Victorian
// coordinates (EPSG:7855 metres near 145.9°E, 37.9°S). Preliminary prospecting information only.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import {
  SplitError,
  areaHa,
  deriveLayout,
  splitKeptSide,
  splitLandPiece,
  splitPieceKey,
  splitProperty,
  type MultiPolygon,
  type Polygon,
  type Position,
} from '../src/index.ts';
import { approxAreaM2, checkDrawnArea, checkDrawnGeometry, checkSplitLine, drawnPolygon, selfCrosses } from '../src/drawing.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): Position => transform.inverse([E0 + x, N0 + y]);
const ring = (pts: [number, number][]): Position[] => [...pts, pts[0]!].map(([x, y]) => ll(x, y));
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const square = (x0: number, y0: number, x1: number, y1: number): Polygon => ({ type: 'Polygon', coordinates: [ring(rect(x0, y0, x1, y1))] });
const line = (...pts: [number, number][]): Position[] => pts.map(([x, y]) => ll(x, y));
const m2 = (g: Polygon | MultiPolygon): number => areaHa(g) * 10_000;

/** An irregular property with many vertices (a wobbly 1.2 km × 0.9 km block) and a hole. */
function irregular(): Polygon {
  const outer: [number, number][] = [];
  for (let i = 0; i < 400; i++) {
    const t = (i / 400) * 2 * Math.PI;
    outer.push([600 * Math.cos(t) + 23.7 * Math.sin(7 * t), 450 * Math.sin(t) + 17.3 * Math.cos(5 * t)]);
  }
  const hole = rect(-250, 100, -180, 160).reverse();
  return { type: 'Polygon', coordinates: [ring(outer), ring(hole)] };
}

describe('split property: two sides that add up to the property', () => {
  it('cuts a 100 m × 100 m property with a straight line into 40 % and 60 %', () => {
    const p = square(0, 0, 100, 100);
    const s = splitProperty(p, line([40, -10], [40, 110]));
    // Walking north, the left side is the west part.
    expect(s.left.areaHa * 10_000).toBeCloseTo(4000, 1);
    expect(s.right.areaHa * 10_000).toBeCloseTo(6000, 1);
    expect(Math.abs((s.left.areaHa + s.right.areaHa - s.propertyHa) * 10_000)).toBeLessThan(0.05);
    // The stored lon/lat sides measure the same.
    expect(Math.abs(m2(s.left.geometry) + m2(s.right.geometry) - s.propertyHa * 10_000)).toBeLessThan(0.05);
  });

  it('adds up to the property within 0.05 m² for a bent line across an irregular property with a hole', () => {
    const p = irregular();
    const s = splitProperty(p, line([-700, -300], [-100, 20], [37.3, -12.9], [250, 400], [400, 600]));
    expect(s.left.areaHa).toBeGreaterThan(1);
    expect(s.right.areaHa).toBeGreaterThan(1);
    expect(Math.abs((s.left.areaHa + s.right.areaHa - s.propertyHa) * 10_000)).toBeLessThan(0.05);
    expect(Math.abs(m2(s.left.geometry) + m2(s.right.geometry) - s.propertyHa * 10_000)).toBeLessThan(0.05);
    // And the property's own lon/lat area agrees with the working-grid figure to well under a square metre.
    expect(Math.abs(m2(p) - s.propertyHa * 10_000)).toBeLessThan(0.5);
  });

  it('a line that crosses a concave property several times puts every piece on its own side', () => {
    // A U shape: two arms joined at the bottom; the line cuts across both arms.
    const u: Polygon = {
      type: 'Polygon',
      coordinates: [ring([[0, 0], [300, 0], [300, 300], [200, 300], [200, 100], [100, 100], [100, 300], [0, 300]])],
    };
    const s = splitProperty(u, line([-20, 200], [320, 200]));
    // Walking east, the left side is north: the tops of both arms (2 × 100 × 100). South: the rest.
    expect(s.left.areaHa * 10_000).toBeCloseTo(20_000, 0);
    expect(s.left.geometry.coordinates).toHaveLength(2);
    expect(s.right.areaHa * 10_000).toBeCloseTo(50_000, 0);
  });

  it('splits a multi-part property: a part the line does not touch goes with the side it faces', () => {
    const multi: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [square(0, 0, 100, 100).coordinates, square(300, 0, 400, 100).coordinates],
    };
    // A north-south line through the first part only: the second part lies east (right) of it.
    const s = splitProperty(multi, line([50, -10], [50, 110]));
    expect(s.left.areaHa * 10_000).toBeCloseTo(5000, 1);
    expect(s.right.areaHa * 10_000).toBeCloseTo(15_000, 1);
    expect(s.right.geometry.coordinates).toHaveLength(2);
    expect(Math.abs((s.left.areaHa + s.right.areaHa - s.propertyHa) * 10_000)).toBeLessThan(0.05);
  });

  it('never changes the source geometry', () => {
    const p = irregular();
    const before = JSON.stringify(p);
    splitProperty(p, line([-700, 0], [700, 0]));
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('split property: the kept side is stable when reloaded', () => {
  const p = square(0, 0, 100, 100);
  const cut = line([40, -10], [40, 110]);

  it('keeps the side its stored point lies in, after a JSON round trip, whichever way the line was drawn', () => {
    const s = splitProperty(p, cut);
    const keep = s.right.point;
    const stored = JSON.parse(JSON.stringify({ pfi: '42', line: cut, keep }));
    const kept = splitKeptSide(p, stored.line, stored.keep);
    expect(m2(kept)).toBeCloseTo(6000, 1);
    // The same line drawn the other way keeps the same land.
    expect(m2(splitKeptSide(p, [...cut].reverse(), keep))).toBeCloseTo(6000, 1);
    // And the result is identical each time it is worked out.
    expect(JSON.stringify(splitKeptSide(p, stored.line, stored.keep))).toBe(JSON.stringify(kept));
  });

  it('the stored point lies well inside its side', () => {
    const s = splitProperty(p, cut);
    const [x] = transform.forward(s.left.point as [number, number]);
    expect(x - E0).toBeGreaterThan(5);
    expect(x - E0).toBeLessThan(35);
  });

  it('becomes a land piece with the property id, not whole, so the layout counts it as that property with other land', () => {
    const s = splitProperty(p, cut);
    const piece = splitLandPiece(p, { pfi: '42', line: cut, keep: s.left.point });
    expect(piece.key).toBe(splitPieceKey('42', cut, s.left.point));
    expect(piece.propertyPfi).toBe('42');
    expect(piece.whole).toBe(false);
    const d = deriveLayout([piece], { gapJoinM: 30 });
    expect(d.propertyCount).toBe(1);
    expect(d.hasOtherLand).toBe(true);
    expect(d.areaHa * 10_000).toBeCloseTo(4000, 1);
    // A different cut of the same property is a different piece.
    expect(splitPieceKey('42', cut, s.right.point)).not.toBe(piece.key);
  });
});

describe('split property: plain errors for lines that cannot split', () => {
  const p = square(0, 0, 100, 100);
  const problem = (fn: () => unknown): string => {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(SplitError);
      return (error as SplitError).problem;
    }
    return 'none';
  };

  it('a line that does not cross the property', () => {
    expect(problem(() => splitProperty(p, line([150, -10], [150, 110])))).toBe('misses');
  });
  it('a line that stops inside the property', () => {
    expect(problem(() => splitProperty(p, line([50, -10], [50, 50])))).toBe('ends-inside');
    expect(() => splitProperty(p, line([50, -10], [50, 50]))).toThrow(/outside the property/);
  });
  it('a line with one point, or one that crosses itself', () => {
    expect(problem(() => splitProperty(p, line([50, -10])))).toBe('short-line');
    expect(problem(() => splitProperty(p, line([-10, 20], [110, 80], [110, 20], [-10, 80])))).toBe('line-crosses-itself');
  });
  it('a line that only cuts a corner off a hole-ringed property and ends in the hole', () => {
    const annulus: Polygon = { type: 'Polygon', coordinates: [ring(rect(0, 0, 100, 100)), ring(rect(40, 40, 60, 60).reverse())] };
    expect(problem(() => splitProperty(annulus, line([50, -10], [50, 50])))).toBe('ends-inside');
  });
});

describe('drawn shapes and cut lines: checks before they become land', () => {
  it('accepts a normal area and reports its approximate size', () => {
    const r = checkDrawnArea(ring(rect(0, 0, 200, 100)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Math.abs(r.areaM2 - 20_000)).toBeLessThan(2); // within 0.01 % of the MGA zone 55 area
  });
  it('refuses fewer than three corners, a self-crossing shape and anything under 100 m²', () => {
    expect(checkDrawnArea(line([0, 0], [10, 10]))).toMatchObject({ ok: false, message: expect.stringMatching(/three corners/) });
    expect(checkDrawnArea(line([0, 0], [100, 100], [100, 0], [0, 100]))).toMatchObject({ ok: false, message: expect.stringMatching(/crosses over itself/) });
    expect(checkDrawnArea(line([0, 0], [9, 0], [9, 9], [0, 9]))).toMatchObject({ ok: false, message: expect.stringMatching(/too small/) });
  });
  it('makes a closed anticlockwise polygon whatever direction it was drawn in', () => {
    const cw = drawnPolygon(line([0, 0], [0, 100], [100, 100], [100, 0]));
    const r = cw.coordinates[0]!;
    expect(r[0]).toEqual(r[r.length - 1]);
    expect(r).toHaveLength(5);
    let s = 0;
    for (let i = 0; i + 1 < r.length; i++) s += (r[i + 1]![0]! - r[i]![0]!) * (r[i + 1]![1]! + r[i]![1]!);
    expect(s).toBeLessThan(0); // anticlockwise
    expect(Math.abs(approxAreaM2(r) - m2(cw))).toBeLessThan(10);
  });
  it('checks stored drawn geometry the same way the server does', () => {
    expect(checkDrawnGeometry(square(0, 0, 50, 50))).toBeNull();
    expect(checkDrawnGeometry(square(0, 0, 5, 5))).toMatch(/too small/);
    expect(checkDrawnGeometry({ type: 'Polygon', coordinates: [ring([[0, 0], [100, 100], [100, 0], [0, 100]])] })).toMatch(/crosses/);
  });
  it('checks cut lines', () => {
    expect(checkSplitLine(line([0, 0]))).toMatch(/two points/);
    expect(checkSplitLine(line([0, 0], [100, 0]))).toBeNull();
    expect(checkSplitLine(line([0, 0], [100, 0], [100, 100], [50, -50]))).toMatch(/crosses over itself/);
    expect(selfCrosses(line([0, 0], [100, 0], [100, 100], [50, -50]), false)).toBe(true);
  });
});
