// Fixture tests for spec 02 "Rules the geometry must always obey" 1-9 and old-app defects 1, 2, 6, 11, 12.
// Small synthetic squares placed at real Victorian coordinates (EPSG:7855 metres near 145.9°E, 37.9°S).
import proj4 from 'proj4';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import { describe, expect, it } from 'vitest';
import {
  GEOMETRY_VERSION,
  LayoutSession,
  areaHa,
  deriveLayout,
  type Derived,
  type LandPiece,
  type MultiPolygon,
  type Polygon,
  type Position,
} from '../src/index.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const E0 = 400_000;
const N0 = 5_800_000;
/** Local metres (from a point near 145.9°E, 37.9°S) to lon/lat. */
const ll = (x: number, y: number): Position => transform.inverse([E0 + x, N0 + y]);
const ringOf = (pts: [number, number][]): Position[] => [...pts, pts[0]!].map(([x, y]) => ll(x, y));
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const poly = (...rings: [number, number][][]): Polygon => ({ type: 'Polygon', coordinates: rings.map(ringOf) });
const square = (x0: number, y0: number, x1: number, y1: number): Polygon => poly(rect(x0, y0, x1, y1));
const property = (pfi: string, geometry: Polygon | MultiPolygon): LandPiece => ({ key: pfi, geometry, propertyPfi: pfi, whole: true });
const drawn = (id: string, geometry: Polygon | MultiPolygon): LandPiece => ({ key: id, geometry, whole: false });

const m2 = (d: Derived): number => d.areaHa * 10_000;
const parts = (d: Derived): number => d.boundary?.coordinates.length ?? 0;
const holes = (d: Derived): number => (d.boundary?.coordinates ?? []).reduce((n, p) => n + p.length - 1, 0);
const bridgeM2 = (d: Derived): number => (d.bridges ? areaHa(d.bridges) * 10_000 : 0);

const factory = new GeometryFactory();
/** OGC validity of the lon/lat output, as stored. */
function isValid(g: MultiPolygon | null): boolean {
  if (!g) return true;
  const ring = (r: Position[]) => factory.createLinearRing(r.map((p) => new Coordinate(p[0]!, p[1]!)));
  const polygons = g.coordinates.map((rings) => factory.createPolygon(ring(rings[0]!), rings.slice(1).map(ring)));
  return IsValidOp.isValid(factory.createMultiPolygon(polygons));
}

/** Every hole and part of the boundary is at least 1 m² (rule 8). */
function noTinyRings(g: MultiPolygon | null): boolean {
  for (const rings of g?.coordinates ?? []) {
    for (const r of rings) if (areaHa({ type: 'Polygon', coordinates: [r] }) * 10_000 < 1) return false;
  }
  return true;
}

const shuffle = <T>(xs: T[], seed: number): T[] => {
  const out = [...xs];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

const GAP = { gapJoinM: 30 };

describe('module surface', () => {
  it('exports the contract API', () => {
    expect(GEOMETRY_VERSION).toBe(2);
    const d = deriveLayout([], GAP);
    expect(d).toMatchObject({ boundary: null, bridges: null, areaHa: 0, propertyCount: 0, hasOtherLand: false, repaired: [] });
  });

  it('counts distinct properties and flags other land', () => {
    const d = deriveLayout(
      [
        property('1', square(0, 0, 100, 100)),
        { key: 'p1-part', geometry: square(200, 0, 300, 100), propertyPfi: '1', whole: false },
        property('2', square(400, 0, 500, 100)),
      ],
      GAP,
    );
    expect(d.propertyCount).toBe(2);
    expect(d.hasOtherLand).toBe(true);
    expect(deriveLayout([property('1', square(0, 0, 100, 100))], GAP).hasOtherLand).toBe(false);
  });

  it('refuses duplicate keys and bad settings', () => {
    expect(() => deriveLayout([property('1', square(0, 0, 1, 1)), property('1', square(5, 5, 6, 6))], GAP)).toThrow(/share the key/);
    expect(() => deriveLayout([], { gapJoinM: -1 })).toThrow(/gapJoinM/);
    expect(() => new LayoutSession({ gapJoinM: Number.NaN })).toThrow(/gapJoinM/);
  });

  it('measures area in EPSG:7855', () => {
    expect(areaHa(square(0, 0, 100, 100)) * 10_000).toBeCloseTo(10_000, 3);
    expect(areaHa(poly(rect(0, 0, 100, 100), rect(40, 40, 60, 60))) * 10_000).toBeCloseTo(9_600, 3);
  });
});

describe('rule 1 / defect 1: removing a piece never removes land another piece contributes', () => {
  it('keeps all 10,000 m² of a kept property that an overlapping removed property covered', () => {
    const kept = property('900000001', square(0, 0, 100, 100));
    const removed = property('900000002', square(50, -50, 200, 150)); // overlaps a quarter... half of kept
    const session = new LayoutSession(GAP);
    session.set([kept, removed]);
    const after = session.remove('900000002');
    expect(m2(after)).toBeCloseTo(10_000, 1);
    expect(after).toEqual(deriveLayout([kept], GAP));
  });

  it('keeps a drawn piece’s land under a removed property', () => {
    const d = new LayoutSession(GAP);
    d.set([property('9', square(0, 0, 300, 300)), drawn('shp-a', square(100, 100, 200, 200))]);
    expect(m2(d.remove('9'))).toBeCloseTo(10_000, 1);
  });
});

describe('rule 2: add then remove returns exactly the previous boundary', () => {
  const base = [property('1', square(0, 0, 100, 100)), property('2', square(120, 0, 220, 100)), drawn('shp-x', square(0, 115, 220, 160))];
  it.each([0, 30, 60])('gap %i m', (gapJoinM) => {
    const session = new LayoutSession({ gapJoinM });
    const before = session.set(base);
    session.add(property('3', square(240, -20, 330, 140)));
    const after = session.remove('3');
    expect(Math.abs(m2(after) - m2(before))).toBeLessThanOrEqual(0.05);
    expect(after).toEqual(before);
  });
});

describe('rule 3: preview, saved, new variation and reopened file agree', () => {
  const pieces = [
    property('1', square(0, 0, 100, 100)),
    property('2', square(110, 0, 210, 100)),
    property('3', square(0, 125, 100, 200)),
    drawn('shp-1', square(250, 50, 300, 300)),
    property('4', poly(rect(400, 0, 600, 200), rect(450, 50, 550, 150))),
  ];
  it('gives identical results for any click order, in deriveLayout and in a session', () => {
    const reference = deriveLayout(pieces, GAP);
    for (let seed = 1; seed <= 5; seed++) {
      const order = shuffle(pieces, seed);
      expect(deriveLayout(order, GAP)).toEqual(reference);
      const session = new LayoutSession(GAP);
      let last: Derived | null = null;
      for (const p of order) last = session.add(p);
      expect(last).toEqual(reference);
      // remove two and put them back in another order
      session.remove(order[0]!.key);
      session.remove(order[1]!.key);
      session.add(order[1]!);
      expect(session.add(order[0]!)).toEqual(reference);
    }
  });

  it('reopening the stored lon/lat boundary gives the same area', () => {
    const d = deriveLayout(pieces, GAP);
    const reopened = JSON.parse(JSON.stringify(d.boundary)) as MultiPolygon;
    expect(Math.abs(areaHa(reopened) - d.areaHa) * 10_000).toBeLessThan(0.01);
  });
});

describe('rule 4 / defect 2: the boundary is always valid, invalid input is repaired on a copy', () => {
  it('is valid after a JSON round trip for touching, overlapping and holed pieces', () => {
    const d = deriveLayout(
      [
        property('1', square(0, 0, 100, 100)),
        property('2', square(100, 0, 200, 100)), // shares an edge
        property('3', square(100, 100, 200, 200)), // touches 1 at a single corner
        property('4', square(150, 50, 260, 160)), // overlaps 2 and 3
        property('5', poly(rect(400, 0, 600, 200), rect(450, 50, 550, 150))),
      ],
      GAP,
    );
    expect(isValid(JSON.parse(JSON.stringify(d.boundary)))).toBe(true);
  });

  it('repairs a self-crossing (bow-tie) piece keeping both lobes and reports the area change', () => {
    const bowtie: Polygon = { type: 'Polygon', coordinates: [ringOf([[0, 0], [100, 100], [100, 0], [0, 100]])] };
    const d = deriveLayout([drawn('shp-bow', bowtie)], { gapJoinM: 0 });
    expect(isValid(d.boundary)).toBe(true);
    expect(parts(d)).toBe(2);
    expect(m2(d)).toBeCloseTo(5_000, 1);
    expect(d.repaired).toHaveLength(1);
    expect(d.repaired[0]!.key).toBe('shp-bow');
  });

  it('accepts repeated vertices, unclosed rings and clockwise shells without harm', () => {
    const ring = rect(0, 0, 100, 100).reverse().map(([x, y]) => ll(x, y));
    const messy: Polygon = { type: 'Polygon', coordinates: [[ring[0]!, ring[0]!, ...ring.slice(1), ring[3]!]] };
    const d = deriveLayout([drawn('shp-m', messy)], { gapJoinM: 0 });
    expect(isValid(d.boundary)).toBe(true);
    expect(m2(d)).toBeCloseTo(10_000, 1);
    expect(d.repaired).toEqual([]);
  });
});

describe('rule 5 / defect 12: gaps up to gapJoinM are bridged, larger ones are not', () => {
  const pair = (gap: number) => [property('1', square(0, 0, 100, 100)), property('2', square(100 + gap, 0, 200 + gap, 100))];
  it('bridges 29.9 m with a 30 m setting', () => {
    const d = deriveLayout(pair(29.9), GAP);
    expect(parts(d)).toBe(1);
    // Closing with a 15 m disk leaves concave ends on a strip this close to the limit.
    expect(bridgeM2(d)).toBeGreaterThan(2_000);
    expect(bridgeM2(d)).toBeLessThan(2_990);
    expect(Math.abs(m2(d) - (20_000 + bridgeM2(d)))).toBeLessThan(0.05);
  });
  it('bridges a 20 m road gap as a full-width strip apart from its rounded ends', () => {
    const d = deriveLayout(pair(20), GAP);
    expect(parts(d)).toBe(1);
    expect(bridgeM2(d)).toBeGreaterThan(1_850);
    expect(bridgeM2(d)).toBeLessThanOrEqual(2_000);
  });
  it('does not bridge 30.1 m with a 30 m setting', () => {
    const d = deriveLayout(pair(30.1), GAP);
    expect(parts(d)).toBe(2);
    expect(d.bridges).toBeNull();
  });
  it('uses the AOI’s own setting: 0 never bridges, 60 bridges 45 m', () => {
    expect(deriveLayout(pair(20), { gapJoinM: 0 }).bridges).toBeNull();
    expect(parts(deriveLayout(pair(45), GAP))).toBe(2);
    expect(parts(deriveLayout(pair(45), { gapJoinM: 60 }))).toBe(1);
  });
  it('does not join pieces that only face each other corner to corner (closing semantics; documented)', () => {
    const diag = (d: number) => [property('1', square(0, 0, 100, 100)), property('2', square(100 + d, 100 + d, 200 + d, 200 + d))];
    expect(parts(deriveLayout(diag(20 / Math.SQRT2), GAP))).toBe(2); // 20 m apart, corners only
    expect(parts(deriveLayout(diag(32 / Math.SQRT2), GAP))).toBe(2);
  });
});

describe('rule 6: bridges never fill a compact notch, a hole or an excluded parcel of one piece', () => {
  it('keeps a wide short notch of a single property', () => {
    const notched = property('7', poly([[0, 0], [100, 0], [100, 100], [60, 100], [60, 75], [40, 75], [40, 100], [0, 100]]));
    const d = deriveLayout([notched], GAP);
    expect(m2(d)).toBeCloseTo(10_000 - 500, 1);
    expect(d.bridges).toBeNull();
  });
  it('keeps an inside corner of a property as it is', () => {
    const ell = property('7', poly([[0, 0], [400, 0], [400, 200], [200, 200], [200, 400], [0, 400]]));
    expect(m2(deriveLayout([ell], { gapJoinM: 50 }))).toBeCloseTo(120_000, 0);
    const acute = property('7', poly([[0, 0], [400, 0], [400, 100], [100, 100], [400, 273], [0, 400]]));
    expect(m2(deriveLayout([acute], { gapJoinM: 50 }))).toBeCloseTo(m2(deriveLayout([acute], { gapJoinM: 0 })), 0);
  });
  it('keeps a 10 m hole of a single property', () => {
    const d = deriveLayout([property('8', poly(rect(0, 0, 100, 100), rect(45, 45, 55, 55)))], GAP);
    expect(m2(d)).toBeCloseTo(9_900, 1);
    expect(holes(d)).toBe(1);
  });
  it('keeps a notch of one piece even when another piece is bridged to it', () => {
    const notched = property('7', poly([[0, 0], [100, 0], [100, 100], [60, 100], [60, 70], [40, 70], [40, 100], [0, 100]]));
    const neighbour = property('9', square(0, 120, 100, 200));
    const d = deriveLayout([notched, neighbour], GAP);
    const solid = deriveLayout([property('7', square(0, 0, 100, 100)), neighbour], GAP);
    // the 20 m strip between the two is bridged; the notch (10 m × 60 m = 600 m²) stays open to that strip
    expect(parts(d)).toBe(1);
    expect(m2(solid) - m2(d)).toBeGreaterThan(500); // the mouth of the notch meets the rounded strip edge
    expect(m2(solid) - m2(d)).toBeLessThanOrEqual(600.05);
  });
  it('keeps an excluded parcel (a property drawn with its parcel cut out)', () => {
    // a property whose middle-east parcel (25 m wide) was excluded, leaving a U shape
    const withoutParcel = drawn('shp-u', poly([[0, 0], [100, 0], [100, 40], [75, 40], [75, 65], [100, 65], [100, 100], [0, 100]]));
    expect(m2(deriveLayout([withoutParcel], GAP))).toBeCloseTo(10_000 - 625, 1);
  });
});

describe('roads through one property (owner, 24 Nov 2026)', () => {
  const G50 = { gapJoinM: 50 };
  /** A 1 km square with a road 20-60 m wide up its middle: right through (two parts), a hole, or a dead end. */
  const through = (w: number) => [[rect(0, 0, 500 - w / 2, 1000)], [rect(500 + w / 2, 0, 1000, 1000)]];
  const deadEnd = (w: number) => poly([[0, 0], [1000, 0], [1000, 1000], [500 + w / 2, 1000], [500 + w / 2, 400], [500 - w / 2, 400], [500 - w / 2, 1000], [0, 1000]]);
  const multi = (parts2: number[][][][]) => ({ type: 'MultiPolygon' as const, coordinates: parts2.map((p) => (poly(p[0]!.map(([x, y]) => [x!, y!] as [number, number])) as { coordinates: number[][][] }).coordinates) });
  it('joins a 45 m road through, into and inside a whole property; not a 60 m one', () => {
    for (const w of [20, 45]) {
      const a = deriveLayout([property('1', multi(through(w)) as never)], G50);
      expect([parts(a), m2(a) > 1_000_000 - w * 60]).toEqual([1, true]);
      const b = deriveLayout([property('1', deadEnd(w))], G50);
      expect(m2(b)).toBeGreaterThan(1_000_000 - w * 60);
      const c = deriveLayout([property('1', poly(rect(0, 0, 1000, 1000), rect(500 - w / 2, 200, 500 + w / 2, 800)))], G50);
      expect(holes(c)).toBe(0);
    }
    expect(parts(deriveLayout([property('1', multi(through(60)) as never)], G50))).toBe(2);
    expect(m2(deriveLayout([property('1', deadEnd(60))], G50))).toBeCloseTo(1_000_000 - 36_000, 0);
    expect(parts(deriveLayout([property('1', multi(through(20)) as never)], { gapJoinM: 0 }))).toBe(2);
  });
  it('keeps a house lot inside a property, and land left out of chosen parcels unless it is a road', () => {
    expect(holes(deriveLayout([property('1', poly(rect(0, 0, 1000, 1000), rect(400, 400, 445, 445)))], G50))).toBe(1);
    const chosen = (hole: number[][]) => drawn('shp-1', poly(rect(0, 0, 1000, 1000), hole as never));
    expect(holes(deriveLayout([chosen(rect(400, 100, 440, 400))], G50))).toBe(1); // a 40 m x 300 m paddock
    expect(holes(deriveLayout([chosen(rect(400, 100, 425, 700))], G50))).toBe(0); // a 25 m x 600 m road
  });
  it('fills the middle of crossroads between four properties, and gives the same answer click by click', () => {
    const four = [property('1', square(0, 0, 490, 490)), property('2', square(510, 0, 1000, 490)), property('3', square(0, 510, 490, 1000)), property('4', square(510, 510, 1000, 1000))];
    const d = deriveLayout(four, G50);
    expect([parts(d), holes(d)]).toEqual([1, 0]);
    expect(m2(d)).toBeGreaterThan(1_000_000 - 4 * 150);
    const session = new LayoutSession(G50);
    let last = session.set([]);
    for (const p of [...four].reverse()) last = session.add(p);
    expect(JSON.stringify(last.boundary)).toBe(JSON.stringify(d.boundary));
  });
});

describe('rule 7: removing a piece removes the bridges only it needed', () => {
  it('leaves no orphan strip', () => {
    const a = property('1', square(0, 0, 100, 100));
    const b = property('2', square(120, 0, 220, 100));
    const c = property('3', square(0, 300, 100, 400));
    const session = new LayoutSession(GAP);
    expect(bridgeM2(session.set([a, b, c]))).toBeGreaterThan(1_800);
    const after = session.remove('2');
    expect(after.bridges).toBeNull();
    expect(m2(after)).toBeCloseTo(20_000, 1);
  });
});

describe('rule 8 / defect 6: no seams, slivers or tiny holes; real holes kept', () => {
  it('merges edge-sharing parcels into one outline with no interior rings', () => {
    const grid: LandPiece[] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) grid.push(drawn(`p${i}${j}`, square(i * 100, j * 100, i * 100 + 100, j * 100 + 100)));
    const d = deriveLayout(grid, { gapJoinM: 0 });
    expect(parts(d)).toBe(1);
    expect(holes(d)).toBe(0);
    expect(m2(d)).toBeCloseTo(90_000, 1);
  });

  it('after removing the middle parcel keeps the real 100 m hole and adds no stray strip', () => {
    const grid: LandPiece[] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) grid.push(drawn(`p${i}${j}`, square(i * 100, j * 100, i * 100 + 100, j * 100 + 100)));
    const session = new LayoutSession(GAP);
    session.set(grid);
    const d = session.remove('p11');
    expect(parts(d)).toBe(1);
    expect(holes(d)).toBe(1);
    expect(m2(d)).toBeCloseTo(80_000, 1);
    expect(d.bridges).toBeNull();
    // and removing an edge parcel leaves a clean 100 m notch
    session.add(grid[4]!);
    const notch = session.remove('p21');
    expect(holes(notch)).toBe(0);
    expect(m2(notch)).toBeCloseTo(80_000, 1);
  });

  it('closes a sub-1 m² hole and a 5 cm seam between neighbours that do not quite meet', () => {
    // four squares around a 0.5 m × 0.5 m hole
    const d = deriveLayout(
      [
        drawn('a', square(0, 0, 100, 50)),
        drawn('b', square(0, 50, 49.75, 100)),
        drawn('c', square(50.25, 50, 100, 100)),
        drawn('d', square(49.75, 50.5, 50.25, 100)),
      ],
      { gapJoinM: 0 },
    );
    expect(holes(d)).toBe(0);
    expect(noTinyRings(d.boundary)).toBe(true);
    // two parcels 5 cm apart along 100 m (a 5 m² seam) with no gap joining
    const seam = deriveLayout([drawn('l', square(0, 0, 100, 100)), drawn('r', square(100.05, -10, 200, 110))], { gapJoinM: 0 });
    expect(parts(seam)).toBe(2); // not joined: the gap is open at both ends, it is not a hole
    const enclosed = deriveLayout(
      [drawn('l', square(0, 0, 100, 100)), drawn('r', square(100.05, 0, 200, 100)), drawn('t', square(0, 100, 200, 150)), drawn('b', square(0, -50, 200, 0))],
      { gapJoinM: 0 },
    );
    expect(holes(enclosed)).toBe(0); // the 5 cm × 100 m enclosed seam is gone
    expect(noTinyRings(enclosed.boundary)).toBe(true);
    expect(isValid(enclosed.boundary)).toBe(true);
  });
});

describe('rule 9: source geometry is never modified, snapped or simplified', () => {
  it('leaves the input untouched and keeps every source vertex', () => {
    const circle: [number, number][] = Array.from({ length: 360 }, (_, i) => [
      150 * Math.cos((i * Math.PI) / 180),
      150 * Math.sin((i * Math.PI) / 180),
    ]);
    const pieces = [drawn('circle', poly(circle)), property('2', square(160, -20, 260, 20))];
    const before = JSON.stringify(pieces);
    const d = deriveLayout(pieces, GAP);
    expect(JSON.stringify(pieces)).toBe(before);
    const out = d.boundary!.coordinates.flat(2).map((p) => transform.forward([p[0]!, p[1]!]));
    // every circle vertex away from the bridge is still in the outline, within the 1 mm working grid
    for (const [x, y] of circle.filter(([x]) => x < 100)) {
      const near = out.some(([e, n]) => Math.hypot(e! - (E0 + x), n! - (N0 + y)) < 0.001);
      expect(near).toBe(true);
    }
  });
});

describe('defect 11: every hectare is traceable to a piece or a recorded bridge', () => {
  it('boundary area = land area + bridge area', () => {
    const pieces = [
      property('1', square(0, 0, 100, 100)),
      property('2', square(125, 0, 225, 100)),
      property('3', square(50, 120, 150, 220)), // overlaps nothing; 20 m from 1 and 2
      drawn('shp-1', square(200, 50, 300, 300)), // overlaps 2
    ];
    const withBridges = deriveLayout(pieces, GAP);
    const landOnly = deriveLayout(pieces, { gapJoinM: 0 });
    expect(Math.abs(m2(withBridges) - (m2(landOnly) + bridgeM2(withBridges)))).toBeLessThan(0.05);
    expect(isValid(withBridges.bridges)).toBe(true);
  });
});

describe('triple junction (documented limitation check)', () => {
  it('bridges each pair of three pieces around a small square', () => {
    const d = deriveLayout(
      [property('1', square(0, 0, 100, 100)), property('2', square(120, 0, 220, 100)), property('3', square(0, 120, 220, 220))],
      GAP,
    );
    expect(parts(d)).toBe(1);
    expect(isValid(d.boundary)).toBe(true);
  });
});
