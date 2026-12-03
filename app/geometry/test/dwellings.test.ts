// Dwellings (spec 02 features 12-15, rules 14-15; docs/aoi-model.md "Dwellings contract"). Synthetic shapes at
// real Victorian coordinates (EPSG:7855 metres near 145.9°E, 37.9°S). Preliminary prospecting information only.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { deriveLayout, type Position } from '../src/index.ts';
import {
  BoundaryIndex,
  DEFAULT_SETBACKS,
  boundaryIndex,
  circleRing,
  circleSegments,
  deriveDwellings,
  distanceM,
  dwellingPoints,
  effectiveDwellings,
  normaliseDwellings,
  normaliseRecord,
  placePoints,
  setbackRadius,
  type Candidate,
  type DwellingRecord,
  type MultiPolygon,
  type Polygon,
} from '../src/dwellings.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): Position => transform.inverse([E0 + x, N0 + y]);
const xy = (p: Position): [number, number] => {
  const [x, y] = transform.forward([p[0]!, p[1]!]);
  return [x! - E0, y! - N0];
};
const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]],
});
const cand = (id: string, x: number, y: number): Candidate => {
  const [lon, lat] = ll(x, y);
  return { id, lon: lon!, lat: lat!, dwelling: 1 };
};
const rec = (id: string, candidateId: string | null, x: number, y: number, extra: Partial<DwellingRecord> = {}): DwellingRecord => {
  const [lon, lat] = ll(x, y);
  return { id, candidateId, lon: lon!, lat: lat!, class: 'house', ...extra };
};
const S = DEFAULT_SETBACKS;

describe('internal and external (rule 14)', () => {
  const square = rect(0, 0, 1000, 1000);
  const index = new BoundaryIndex(square);

  it('a point is internal if and only if it lies inside the boundary', () => {
    const at = (x: number, y: number) => index.place(...(ll(x, y) as [number, number]), 2000);
    expect(at(500, 500)).toEqual({ internal: true, near: true });
    expect(at(1, 999)).toEqual({ internal: true, near: true });
    expect(at(-1, 500)).toEqual({ internal: false, near: true });
    expect(at(1001, 500).internal).toBe(false);
    expect(at(500, 1000.5).internal).toBe(false);
  });

  it('a hole is outside and holes count as edges for distance', () => {
    const withHole: Polygon = {
      type: 'Polygon',
      coordinates: [rect(0, 0, 3000, 3000).coordinates[0]!, [ll(1000, 1000), ll(1000, 2000), ll(2000, 2000), ll(2000, 1000), ll(1000, 1000)]],
    };
    const i = new BoundaryIndex(withHole);
    expect(i.place(...(ll(1500, 1500) as [number, number]), 2000)).toEqual({ internal: false, near: true });
    expect(i.place(...(ll(500, 500) as [number, number]), 2000).internal).toBe(true);
  });

  it('works for multipolygons (each part counts)', () => {
    const multi: MultiPolygon = { type: 'MultiPolygon', coordinates: [rect(0, 0, 100, 100).coordinates, rect(5000, 0, 5100, 100).coordinates] };
    const i = new BoundaryIndex(multi);
    expect(i.place(...(ll(50, 50) as [number, number]), 2000).internal).toBe(true);
    expect(i.place(...(ll(5050, 50) as [number, number]), 2000).internal).toBe(true);
    expect(i.place(...(ll(2550, 50) as [number, number]), 2000)).toEqual({ internal: false, near: false });
  });

  it('the search distance is measured to the boundary in metres (2,000 m)', () => {
    const at = (x: number, y: number) => index.place(...(ll(x, y) as [number, number]), 2000).near;
    expect(at(1000 + 1999, 500)).toBe(true);
    expect(at(1000 + 2001, 500)).toBe(false);
    expect(at(-1999, -10)).toBe(true); // nearest point is the corner region: sqrt(1999² + 10²) < 2000
    // diagonal from the corner (1000, 1000): 1400 m each way = 1980 m away; 1420 m each way = 2008 m away
    expect(at(2400, 2400)).toBe(true);
    expect(at(2420, 2420)).toBe(false);
  });

  it('a dwelling crossing the edited boundary changes label with the boundary', () => {
    // The dwelling sits 200 m east of a 1 km property. Adding the neighbouring property puts it inside;
    // removing that property again puts it back outside (labels follow every boundary change).
    const a = rect(0, 0, 1000, 1000);
    const b = rect(1000, 0, 2000, 1000);
    const dwelling = [cand('C1', 1200, 500)];
    const before = deriveLayout([{ key: 'a', geometry: a, whole: true, propertyPfi: 'a' }], { gapJoinM: 30 });
    const after = deriveLayout(
      [
        { key: 'a', geometry: a, whole: true, propertyPfi: 'a' },
        { key: 'b', geometry: b, whole: true, propertyPfi: 'b' },
      ],
      { gapJoinM: 30 },
    );
    const label = (boundary: MultiPolygon | null) => deriveDwellings(boundary, dwelling, [], S)[0]!;
    expect(label(before.boundary).internal).toBe(false);
    expect(label(before.boundary).radiusM).toBe(1500);
    expect(label(after.boundary).internal).toBe(true);
    expect(label(after.boundary).radiusM).toBe(1000);
    expect(label(before.boundary).internal).toBe(false);
  });

  it('a moved record is placed at its new position, not its candidate’s', () => {
    const square = rect(0, 0, 1000, 1000);
    const c = cand('C1', 500, 500);
    const moved = rec('dw-1', 'C1', 1500, 500, { class: 'unverified' });
    const [d] = deriveDwellings(square, [c], [moved], S);
    expect(d!.internal).toBe(false);
    expect(d!.key).toBe('C1');
    expect(d!.record).toBe(moved);
  });

  it('no boundary means nothing is internal or near', () => {
    expect(boundaryIndex(null)).toBeNull();
    expect(boundaryIndex({ type: 'MultiPolygon', coordinates: [] })).toBeNull();
    expect(Array.from(placePoints(null, [{ lon: 145, lat: -38 }]))).toEqual([0]);
  });

  it('is quick on a large boundary', () => {
    // A 20 km wobbly outline with 30,000 vertices and 2,000 points around it.
    const ring: Position[] = [];
    for (let i = 0; i < 30_000; i++) {
      const t = (i / 30_000) * 2 * Math.PI;
      ring.push(ll(10_000 + 9000 * Math.cos(t) + 300 * Math.sin(40 * t), 10_000 + 9000 * Math.sin(t)));
    }
    ring.push(ring[0]!);
    const boundary: Polygon = { type: 'Polygon', coordinates: [ring] };
    const points = Array.from({ length: 2000 }, (_, i) => {
      const [lon, lat] = ll((i * 7919) % 24_000 - 2000, (i * 104729) % 24_000 - 2000);
      return { lon: lon!, lat: lat! };
    });
    const start = Date.now();
    placePoints(boundaryIndex(boundary), points, 2000);
    expect(Date.now() - start).toBeLessThan(1500); // generous for slow CI; about 30 ms here
  });
});

describe('effective dwellings', () => {
  const square = rect(0, 0, 1000, 1000);

  it('records replace their candidate; plain candidates are unverified', () => {
    const cands = [cand('C1', 500, 500), cand('C2', 1500, 500)];
    const records = [rec('dw-a', 'C2', 1500, 500, { class: 'shed' })];
    const points = dwellingPoints(cands, records);
    expect(points.map((p) => p.key)).toEqual(['C1', 'C2']);
    const out = effectiveDwellings(points, placePoints(boundaryIndex(square), points), S);
    expect(out.map((d) => [d.key, d.class, d.internal, d.radiusM])).toEqual([
      ['C1', 'unverified', true, 1000],
      ['C2', 'shed', false, 0],
    ]);
  });

  it('says whether a nearby circle reaches the boundary', () => {
    // 1,200 m east of the square: a 1,500 m circle reaches it; with a 1,000 m exception it does not.
    const out = deriveDwellings(square, [cand('C1', 2200, 500)], [], S);
    expect(out[0]).toMatchObject({ internal: false, radiusM: 1500, canAffect: true });
    const own = rec('dw-x', 'C1', 2200, 500, { exception: { use: 'own', m: 1000, reason: 'agreement', note: '' } });
    expect(deriveDwellings(square, [cand('C1', 2200, 500)], [own], S)[0]).toMatchObject({ radiusM: 1000, canAffect: false });
    const gone = rec('dw-y', 'C1', 2200, 500, { class: 'nothing' });
    expect(deriveDwellings(square, [cand('C1', 2200, 500)], [gone], S)[0]!.canAffect).toBe(false);
  });

  it('hand-added records count when within the search distance; records outside it are kept but not shown', () => {
    const records = [rec('dw-near', null, 1800, 500), rec('dw-far', null, 5000, 500), rec('dw-movedaway', 'C1', 9000, 500)];
    const out = deriveDwellings(square, [cand('C1', 500, 500)], records, S);
    expect(out.map((d) => d.key)).toEqual(['dw-near']);
  });

  it('a candidate appears once even if listed twice', () => {
    const out = deriveDwellings(square, [cand('C1', 500, 500), cand('C1', 500, 500)], [], S);
    expect(out).toHaveLength(1);
  });
});

describe('setback radius', () => {
  const house = { class: 'house' as const };
  it('uses inside/nearby by location; unchecked counts as a house', () => {
    expect(setbackRadius(house, true, S)).toBe(1000);
    expect(setbackRadius(house, false, S)).toBe(1500);
    expect(setbackRadius({ class: 'unverified' }, false, { internalM: 600, externalM: 2000 })).toBe(2000);
  });
  it('nothing there has none; a shed or other building none unless given its own distance', () => {
    expect(setbackRadius({ class: 'nothing' }, true, S)).toBe(0);
    expect(setbackRadius({ class: 'nothing', exception: { use: 'own', m: 500, reason: 'other', note: '' } }, true, S)).toBe(0);
    expect(setbackRadius({ class: 'shed' }, true, S)).toBe(0);
    expect(setbackRadius({ class: 'other' }, false, S)).toBe(0);
    expect(setbackRadius({ class: 'shed', exception: { use: 'own', m: 250, reason: 'other', note: '' } }, true, S)).toBe(250);
    expect(setbackRadius({ class: 'other', exception: { use: 'nearby', reason: 'other', note: '' } }, true, S)).toBe(1500);
  });
  it('an exception uses the inside distance, the nearby distance or its own', () => {
    const e = (use: 'inside' | 'nearby' | 'own', m?: number) => ({ ...house, exception: { use, reason: 'agreement' as const, note: '', ...(m === undefined ? {} : { m }) } });
    expect(setbackRadius(e('inside'), false, S)).toBe(1000);
    expect(setbackRadius(e('nearby'), true, S)).toBe(1500);
    expect(setbackRadius(e('own', 600), false, S)).toBe(600);
    expect(setbackRadius(e('own', 0), false, S)).toBe(0);
  });
});

describe('reading older files', () => {
  const old = (extra: Record<string, unknown>) => ({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, custom: false, setbackM: null, ...extra });
  it('maps the old classes to the four types with exceptions', () => {
    expect(normaliseRecord(old({ class: 'residential' }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'house' });
    expect(normaliseRecord(old({ class: 'residential', custom: true, setbackM: 750 }))!.exception).toEqual({ use: 'own', m: 750, reason: 'other', note: '' });
    expect(normaliseRecord(old({ class: 'shed' }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'shed' });
    expect(normaliseRecord(old({ class: 'not-exist' }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'nothing' });
    expect(normaliseRecord(old({ class: 'shed', note: 'Hay shed' }))!.note).toBe('Hay shed');
    expect(normaliseRecord(old({ class: 'other', setbackM: 300 }))).toMatchObject({ class: 'other', exception: { use: 'own', m: 300, reason: 'other' } });
    expect(normaliseRecord(old({ class: 'other', setbackM: 0 }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'other' });
    expect(normaliseRecord(old({ class: 'other', setbackM: null }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'other' });
    expect(normaliseRecord(old({ class: 'unverified', by: 'x', at: 'y' }))).toEqual({ id: 'dw-1', candidateId: 'C1', lon: 145, lat: -38, class: 'unverified', by: 'x', at: 'y' });
  });
  it('keeps the current form and drops what cannot be read', () => {
    const now = { id: 'dw-2', candidateId: null, lon: 145, lat: -38, class: 'house', exception: { use: 'nearby', reason: 'involved', note: 'n' } };
    expect(normaliseRecord(now)).toEqual(now);
    // "Not a house" (the first form of the section rethink) by its note.
    const nh = { id: 'dw-2', candidateId: null, lon: 145, lat: -38, class: 'not-house' };
    expect(normaliseRecord({ ...nh, note: 'Shed' })).toEqual({ ...nh, class: 'shed' });
    expect(normaliseRecord({ ...nh, note: 'Nothing there' })).toEqual({ ...nh, class: 'nothing' });
    expect(normaliseRecord({ ...nh, note: 'Water tank' })).toEqual({ ...nh, class: 'other', note: 'Water tank' });
    expect(normaliseRecord({ ...nh })).toEqual({ ...nh, class: 'other' });
    expect(normaliseRecord({ ...now, class: 'nothing' })).toEqual({ id: 'dw-2', candidateId: null, lon: 145, lat: -38, class: 'nothing' }); // no setback kept
    expect(normaliseRecord({ ...now, class: 'shed' })).toEqual({ ...now, class: 'shed' });
    expect(normaliseDwellings([now, { id: 3 }, null, { ...now, class: 'castle' }])).toHaveLength(1);
    expect(normaliseDwellings(undefined)).toEqual([]);
  });
});
describe('setback circles (rule 15)', () => {
  it('is a true circle of the stated radius with at least 64 segments', () => {
    const [lon, lat] = ll(123.4, 567.8);
    for (const r of [10, 600, 1000, 1500, 2000, 20_000]) {
      const ring = circleRing(lon!, lat!, r);
      expect(ring.length - 1).toBeGreaterThanOrEqual(64);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      const [cx, cy] = xy([lon!, lat!]);
      for (const p of ring) {
        const [x, y] = xy(p);
        expect(Math.abs(Math.hypot(x - cx, y - cy) - r)).toBeLessThan(0.02); // 1 cm rounding of the stored degrees
      }
      // smooth: the gap between chord and arc stays under 0.3 m (under 1 m for the 20 km maximum)
      const n = ring.length - 1;
      expect(r * (1 - Math.cos(Math.PI / n))).toBeLessThan(r > 5000 ? 1 : 0.3);
    }
  });

  it('is anticlockwise (GeoJSON exterior ring)', () => {
    const ring = circleRing(145.9, -37.9, 1000).map(xy);
    let twice = 0;
    for (let i = 0; i + 1 < ring.length; i++) twice += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
    expect(twice).toBeGreaterThan(0);
  });

  it('segment count grows with the radius and is capped', () => {
    expect(circleSegments(10)).toBe(64);
    expect(circleSegments(1500)).toBeGreaterThan(64);
    expect(circleSegments(1e9)).toBe(512);
  });

  it('distanceM measures in EPSG:7855', () => {
    const a = ll(0, 0);
    const b = ll(300, 400);
    expect(distanceM({ lon: a[0]!, lat: a[1]! }, { lon: b[0]!, lat: b[1]! })).toBeCloseTo(500, 6);
  });
});
