// Available land and land rules (docs/aoi-model.md, "Turbines and available land contract"). Synthetic shapes at
// real Victorian coordinates (EPSG:7855 metres near 143.9°E, 37.9°S). Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import { LandSession, deriveLand, fromMga, ruleBuffer, ruleSourceBox, toMga, type LandInput, type RuleSourceFeature } from '../src/land.ts';
import { RingIndex } from '../src/ringIndex.ts';
import { AIRPORT_DEFAULT_M, RULE_INFO, defaultRules, distanceWords, newAoiRules, normaliseRules, ruleLabel, type RuleSettings } from '../src/rules.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): number[] => {
  const [lon, lat] = fromMga(E0 + x, N0 + y);
  return [lon, lat];
};
const rect = (x0: number, y0: number, x1: number, y1: number): number[][][] => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];
/** A 4 km × 4 km AOI (1,600 ha). */
const BOUNDARY = { type: 'Polygon' as const, coordinates: rect(0, 0, 4000, 4000) };

const allOff = (): RuleSettings => {
  const r = defaultRules();
  for (const k of Object.keys(r) as (keyof RuleSettings)[]) r[k] = { ...r[k], on: false };
  return r;
};
const input = (over: Partial<LandInput> = {}): LandInput => ({
  boundary: BOUNDARY,
  rules: allOff(),
  sources: { wetlands: [], watercourses: [], transmission: [], roads: [], airports: [], brolgaGoldenPlains: [], brolgaWillatook: [] },
  dwellingCircles: [],
  keepOuts: [],
  ...over,
});
const line = (id: string, ...pts: [number, number][]): RuleSourceFeature => ({ id, g: { type: 'LineString', coordinates: pts.map(([x, y]) => ll(x, y)) } });
const point = (id: string, x: number, y: number): RuleSourceFeature => ({ id, g: { type: 'Point', coordinates: ll(x, y) } });
const poly = (id: string, x0: number, y0: number, x1: number, y1: number): RuleSourceFeature => ({ id, g: { type: 'Polygon', coordinates: rect(x0, y0, x1, y1) } });
const on = (key: keyof RuleSettings, m?: number): RuleSettings => {
  const r = allOff();
  r[key] = m === undefined ? { on: true } : { on: true, m };
  return r;
};

describe('available land', () => {
  it('is the whole AOI when no rule is on', () => {
    const land = deriveLand(input());
    expect(land.boundaryHa).toBeCloseTo(1600, 3);
    expect(land.availableHa).toBeCloseTo(1600, 3);
    expect(land.whyExcluded(...(ll(2000, 2000) as [number, number]))).toEqual([]);
  });

  it('cuts a buffered line: a road across the AOI with 200 m takes a 400 m strip', () => {
    const land = deriveLand(input({ rules: on('roads', 200), sources: { ...input().sources, roads: [line('r1', [-1000, 2000], [5000, 2000])] } }));
    expect(land.availableHa).toBeCloseTo(1600 - 160, 0); // 4,000 m × 400 m = 160 ha
    expect(land.rules.find((r) => r.key === 'roads')!.excludedHa).toBeCloseTo(160, 0);
    const [lon, lat] = ll(1000, 2150);
    expect(land.whyExcluded(lon!, lat!)).toEqual([{ key: 'roads', label: 'Within 200 m of a road' }]);
    expect(land.isAvailable(lon!, lat!)).toBe(false);
    const [lon2, lat2] = ll(1000, 2250);
    expect(land.isAvailable(lon2!, lat2!)).toBe(true);
  });

  it('draws circles round points, uses areas as drawn at 0 m, and needs a distance for points and lines', () => {
    const airports = deriveLand(input({ rules: on('airports', 1000), sources: { ...input().sources, airports: [point('a1', 2000, 2000)] } }));
    expect(airports.availableHa).toBeCloseTo(1600 - Math.PI * 100, 0); // π × 1 km² = 314 ha
    const wet = deriveLand(input({ rules: on('wetlands', 0), sources: { ...input().sources, wetlands: [poly('w1', 1000, 1000, 2000, 2000)] } }));
    expect(wet.availableHa).toBeCloseTo(1500, 3);
    expect(wet.whyExcluded(...(ll(1500, 1500) as [number, number]))).toEqual([{ key: 'wetlands', label: 'Wetland' }]);
    const wet50 = deriveLand(input({ rules: on('wetlands', 50), sources: { ...input().sources, wetlands: [poly('w1', 1000, 1000, 2000, 2000)] } }));
    expect(wet50.whyExcluded(...(ll(1520, 2030) as [number, number]))[0]!.label).toBe('Wetland setback (50 m)');
    const roads0 = deriveLand(input({ rules: on('roads', 0), sources: { ...input().sources, roads: [line('r1', [-1000, 2000], [5000, 2000])] } }));
    expect(roads0.availableHa).toBeCloseTo(1600, 3);
  });

  it('cuts house circles and names the setback of the house that covers the point', () => {
    const [lon, lat] = ll(1000, 1000);
    const [lon2, lat2] = ll(3000, 3000);
    const land = deriveLand(input({ rules: on('dwellings'), dwellingCircles: [{ lon: lon!, lat: lat!, radiusM: 1000 }, { lon: lon2!, lat: lat2!, radiusM: 500 }] }));
    expect(land.availableHa).toBeCloseTo(1600 - Math.PI * 100 - Math.PI * 25, 0);
    expect(land.whyExcluded(...(ll(1200, 1000) as [number, number]))).toEqual([{ key: 'dwellings', label: 'Within 1,000 m of a house' }]);
    expect(land.whyExcluded(...(ll(3100, 3000) as [number, number]))).toEqual([{ key: 'dwellings', label: 'Within 500 m of a house' }]);
  });

  it('cuts keep-out areas and says when a point is outside the AOI', () => {
    const land = deriveLand(input({ rules: on('keepOuts'), keepOuts: [{ id: 'ko-1', geometry: { type: 'Polygon', coordinates: rect(-500, -500, 500, 500) } }] }));
    expect(land.availableHa).toBeCloseTo(1575, 3); // only the quarter inside the AOI counts
    expect(land.whyExcluded(...(ll(200, 200) as [number, number]))).toEqual([{ key: 'keepOuts', label: 'Keep-out area' }]);
    expect(land.whyExcluded(...(ll(-200, 200) as [number, number]))).toEqual([{ key: 'outside', label: 'Outside the AOI' }]);
  });

  it('keeps turbines off the edge of the site: the outer edge and holes, never between properties', () => {
    const at = (x: number, y: number): [number, number] => ll(x, y) as [number, number];
    const land = deriveLand(input({ rules: on('edge', 100) }));
    expect(land.availableHa).toBeCloseTo(3.8 * 3.8 * 100, 1);
    expect(land.whyExcluded(...at(50, 2000))).toEqual([{ key: 'edge', label: 'Within 100 m of the edge of the site' }]);
    expect(land.whyExcluded(...at(101, 2000))).toEqual([]);
    expect(land.whyExcluded(...at(-5, 2000))[0]!.key).toBe('outside');
    // Off: exactly the AOI, and still offered in the list.
    const off = deriveLand(input());
    expect([off.availableHa, off.rules.find((r) => r.key === 'edge')!.present]).toEqual([off.boundaryHa, true]);
    // A hole is an edge too; a neck under 200 m wide is all edge; two parts each have their own edge.
    const hole = deriveLand(input({ boundary: { type: 'Polygon', coordinates: [...rect(0, 0, 4000, 4000), [...rect(1500, 1500, 2500, 2500)[0]!].reverse()] }, rules: on('edge', 100) }));
    expect(hole.whyExcluded(...at(1450, 2000))[0]!.key).toBe('edge');
    expect(hole.isAvailable(...at(1350, 2000))).toBe(true);
    const neck = deriveLand(input({ boundary: { type: 'MultiPolygon', coordinates: [rect(0, 0, 4000, 180), rect(0, 1000, 4000, 3000)] }, rules: on('edge', 100) }));
    expect(neck.isAvailable(...at(2000, 90))).toBe(false);
    expect(neck.availableHa).toBeCloseTo(3.8 * 1.8 * 100, 1);
    expect(deriveLand(input({ rules: on('edge', 0) })).availableHa).toBeCloseTo(1600, 3);
  });

  it('does not take a road between the AOI\'s own land for the edge of the site', () => {
    const at = (x: number, y: number): [number, number] => ll(x, y) as [number, number];
    const two = (gap: number) => deriveLand(input({ boundary: { type: 'MultiPolygon', coordinates: [rect(0, 0, 2000, 4000), rect(2000 + gap, 0, 4000, 4000)] }, rules: on('edge', 100) }));
    // A 30 m or 45 m road through the middle: no strip along it. A 60 m gap is an edge.
    for (const gap of [30, 45]) {
      const land = two(gap);
      expect(land.whyExcluded(...at(1980, 2000))).toEqual([]);
      expect(land.whyExcluded(...at(2000 + gap + 20, 2000))).toEqual([]);
      expect(land.whyExcluded(...at(1980, 60))[0]!.key).toBe('edge'); // the outer edge still counts beside the road
      expect(land.whyExcluded(...at(1000, 60))[0]!.key).toBe('edge');
      expect(land.availableHa).toBeCloseTo(3.8 * 3.8 * 100 - (3.8 * gap) / 10, 0);
    }
    expect(two(60).whyExcluded(...at(1980, 2000))[0]!.key).toBe('edge');
    // A road hole, a hairline speck and a real hole inside one piece of land.
    const holes = [rect(1000, 500, 1030, 3500)[0]!, rect(3000, 1000, 3000.3, 1005)[0]!, rect(2000, 2000, 2400, 2400)[0]!].map((r) => [...r].reverse());
    const land = deriveLand(input({ boundary: { type: 'Polygon', coordinates: [...rect(0, 0, 4000, 4000), ...holes] }, rules: on('edge', 100) }));
    expect(land.whyExcluded(...at(1050, 2000))).toEqual([]);
    expect(land.whyExcluded(...at(1015, 2000))[0]!.key).toBe('outside');
    expect(land.whyExcluded(...at(3010, 1002))).toEqual([]);
    expect(land.whyExcluded(...at(1950, 2200))[0]!.key).toBe('edge');
    // An inside corner keeps its full 100 m.
    const ell = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(4000, 0), ll(4000, 2000), ll(2000, 2000), ll(2000, 4000), ll(0, 4000), ll(0, 0)]] };
    const corner = deriveLand(input({ boundary: ell, rules: on('edge', 100) }));
    expect(corner.isAvailable(...at(1932, 1932))).toBe(false); // 96 m from the corner
    expect(corner.isAvailable(...at(1927, 1927))).toBe(true); // 103 m
  });

  it('lists every rule covering a point, in roll-up order', () => {
    const rules = allOff();
    rules.roads = { on: true, m: 200 };
    rules.transmission = { on: true, m: 300 };
    const land = deriveLand(input({ rules, sources: { ...input().sources, roads: [line('r', [-1000, 2000], [5000, 2000])], transmission: [line('t', [2000, -1000], [2000, 5000])] } }));
    expect(land.whyExcluded(...(ll(2100, 2100) as [number, number])).map((r) => r.label)).toEqual(['Within 300 m of a transmission line', 'Within 200 m of a road']);
  });

  it('does not depend on the order of sources, circles or keep-outs', () => {
    const roads = [line('r1', [-1000, 500], [5000, 900]), line('r2', [300, -500], [700, 4500]), line('r3', [-200, 3000], [4200, 2600])];
    const [a, b] = [ll(1000, 1000), ll(2500, 3000)];
    const circles = [{ lon: a[0]!, lat: a[1]!, radiusM: 700 }, { lon: b[0]!, lat: b[1]!, radiusM: 900 }];
    const rules = defaultRules();
    const one = deriveLand(input({ rules, sources: { ...input().sources, roads }, dwellingCircles: circles }));
    const two = deriveLand(input({ rules, sources: { ...input().sources, roads: [...roads].reverse() }, dwellingCircles: [...circles].reverse() }));
    expect(JSON.stringify(two.available)).toBe(JSON.stringify(one.available));
    expect(two.availableHa).toBe(one.availableHa);
  });

  it('recomputes only the rule that changed, and gives the same answer as a fresh calculation', () => {
    const rules = defaultRules();
    const base = input({ rules, sources: { ...input().sources, roads: [line('r1', [-1000, 2000], [5000, 2000])], transmission: [line('t', [1000, -1000], [1000, 5000])] } });
    const session = new LandSession();
    expect(session.update(base).timing.recomputed).toEqual(expect.arrayContaining(['boundary', 'roads', 'transmission', 'available']));
    const changed = { ...base, rules: { ...rules, roads: { on: true, m: 250 } } };
    const second = session.update(changed);
    expect(second.timing.recomputed).toEqual(['roads', 'available']);
    expect(second.availableHa).toBe(deriveLand(changed).availableHa);
    const off = session.update({ ...changed, rules: { ...changed.rules, roads: { on: false, m: 250 } } });
    expect(off.timing.recomputed).toEqual(['available']);
    expect(session.update(changed).timing.recomputed).toEqual(['available']); // roads reused from before it was switched off
    expect(session.update(changed).timing.recomputed).toEqual([]);
  });

  it('waits for rules whose shapes have not arrived, and reports which rules are present', () => {
    const rules = defaultRules();
    const land = deriveLand(input({ rules, sources: { roads: [line('r1', [-1000, 2000], [5000, 2000])] } }));
    expect(land.waitingFor).toEqual(['wetlands', 'watercourses', 'transmission', 'airports', 'brolgaGoldenPlains', 'brolgaFlocking']); // flocking is always on, Golden Plains on by default
    expect(land.availableHa).toBeCloseTo(1440, 0);
    const sources = { ...input().sources, brolgaWillatook: [poly('b', 50_000, 50_000, 51_000, 51_000)], brolgaGoldenPlains: [poly('g', 3000, 3000, 3500, 3500)] };
    const far = deriveLand(input({ rules, sources }));
    expect(far.rules.find((r) => r.key === 'brolgaWillatook')!.present).toBe(false);
    const gp = far.rules.find((r) => r.key === 'brolgaGoldenPlains')!;
    expect(gp.present).toBe(true);
    expect(gp.on).toBe(true); // on by default (owner, 30 Nov 2026)
    expect(gp.excludedHa).toBeCloseTo(25, 0); // the 500 m × 500 m area, used as drawn
    // Still switchable: off, the area is listed but keeps nothing out.
    const off = deriveLand(input({ rules: { ...rules, brolgaGoldenPlains: { on: false } }, sources }));
    expect(off.rules.find((r) => r.key === 'brolgaGoldenPlains')!).toMatchObject({ on: false, present: true });
    expect(off.availableHa - far.availableHa).toBeCloseTo(25, 0);
  });

  it('exclusion shapes come back as lon/lat multipolygons inside the AOI', () => {
    const land = deriveLand(input({ rules: on('roads', 200), sources: { ...input().sources, roads: [line('r1', [-1000, 2000], [5000, 2000])] } }));
    const shape = land.exclusion('roads')!;
    expect(shape.type).toBe('MultiPolygon');
    for (const ring of shape.coordinates[0]!) for (const [lon, lat] of ring) {
      const [x, y] = toMga(lon!, lat!);
      expect(x - E0).toBeGreaterThan(-0.05);
      expect(x - E0).toBeLessThan(4000.05);
      expect(y - N0).toBeGreaterThan(1799);
    }
    expect(land.exclusion('airports')).toBeNull();
  });

  it('asks the index for the boundary box grown by the rule distance', () => {
    const box = ruleSourceBox(BOUNDARY, 5000)!;
    const [w, s] = ll(-5100, -5100);
    expect(box[0]).toBeLessThanOrEqual(w!);
    expect(box[1]).toBeLessThanOrEqual(s!);
    expect(ruleSourceBox(null, 100)).toBeNull();
  });
});

describe('rules', () => {
  it('reads stored rules with defaults and drops what it does not know', () => {
    const r = normaliseRules({ roads: { on: false, m: 250 }, wetlands: { on: true, m: -5 }, keepOuts: { on: false, m: 9 }, pubs: { on: true } });
    expect(r.roads).toEqual({ on: false, m: 250 });
    expect(r.wetlands).toEqual({ on: true, m: 50 });
    expect(r.keepOuts).toEqual({ on: false });
    expect(r.brolgaWillatook).toEqual({ on: false });
    expect('pubs' in r).toBe(false);
  });

  it('labels in plain words', () => {
    expect(ruleLabel('dwellings', 1500)).toBe('Within 1,500 m of a house');
    expect(ruleLabel('wetlands', 50)).toBe('Wetland setback (50 m)');
    expect(ruleLabel('transmission', 300)).toBe('Within 300 m of a transmission line');
    expect(ruleLabel('brolgaGoldenPlains')).toBe('Published Brolga area (Golden Plains 2023)');
    expect(ruleLabel('brolgaWillatook')).toBe('Published Brolga area (Willatook 2026)');
    expect(ruleLabel('outside')).toBe('Outside the AOI');
    expect(ruleLabel('airports', 5600)).toBe('Within 5.6 km of an airport');
    expect(ruleLabel('airports', 5000)).toBe('Within 5 km of an airport');
    expect(ruleLabel('airports', 550)).toBe('Within 550 m of an airport');
  });

  // Owner, 30 Nov 2026: "the new default should be 5.5km", then "sorry 5.6".
  it('defaults the airport buffer to 5.6 km, keeping a stored distance', () => {
    expect(AIRPORT_DEFAULT_M).toBe(5600);
    expect(RULE_INFO.airports.defaultM).toBe(5600);
    expect(defaultRules().airports).toEqual({ on: true, m: 5600 });
    expect(normaliseRules({ airports: { on: true } }).airports).toEqual({ on: true, m: 5600 }); // no distance saved
    expect(normaliseRules({ airports: { on: true, m: 5000 } }).airports).toEqual({ on: true, m: 5000 }); // saved: kept
    expect(normaliseRules({ airports: { on: true, m: 5556 } }).airports).toEqual({ on: true, m: 5556 }); // saved: kept
    expect(normaliseRules({ airports: { on: false, m: 550 } }).airports).toEqual({ on: false, m: 550 });
    expect(distanceWords(AIRPORT_DEFAULT_M)).toBe('5.6 km');
  });

  // Owner, 30 Nov 2026: the Golden Plains 2023 Brolga areas are a turbine constraint, on by default (was off).
  it('turns the Golden Plains Brolga areas on by default, keeping a stored on/off and the switch', () => {
    expect(RULE_INFO.brolgaGoldenPlains).toMatchObject({ defaultOn: true, hasDistance: false, section: 'brolga-wetlands' });
    expect(RULE_INFO.brolgaGoldenPlains.always).toBeUndefined(); // still switchable, unlike the flocking areas
    expect(defaultRules().brolgaGoldenPlains).toEqual({ on: true });
    expect(newAoiRules().brolgaGoldenPlains).toEqual({ on: true });
    expect(normaliseRules({}).brolgaGoldenPlains).toEqual({ on: true }); // a save without the setting gets it
    expect(normaliseRules({ brolgaGoldenPlains: { on: false } }).brolgaGoldenPlains).toEqual({ on: false }); // saved off: kept
    expect(normaliseRules({ brolgaGoldenPlains: {} }).brolgaGoldenPlains).toEqual({ on: true }); // unreadable: default
    expect(defaultRules().brolgaWillatook).toEqual({ on: false }); // Willatook unchanged
  });
});

describe('RingIndex', () => {
  it('counts holes as outside', () => {
    const outer = [0, 0, 100, 0, 100, 100, 0, 100];
    const hole = [40, 40, 40, 60, 60, 60, 60, 40];
    const idx = new RingIndex([outer, hole]);
    expect(idx.containsXY(10, 10)).toBe(true);
    expect(idx.containsXY(50, 50)).toBe(false);
    expect(idx.containsXY(150, 50)).toBe(false);
    expect(new RingIndex([]).containsXY(0, 0)).toBe(false);
  });
});

describe('rule buffer on the map (Airports)', () => {
  const ringHa = (shape: ReturnType<typeof ruleBuffer>): number => {
    let a = 0;
    for (const poly of shape?.coordinates ?? []) {
      const ring = poly[0]!.map(([lon, lat]) => toMga(lon!, lat!));
      for (let i = 0; i < ring.length - 1; i++) a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
    }
    return Math.abs(a) / 2 / 10_000;
  };
  it('is the circle the rule uses, whole (not cut to the AOI), and follows the distance', () => {
    const airport = [point('a', 4500, 2000)];
    const small = ruleBuffer(airport, 550, BOUNDARY);
    const big = ruleBuffer(airport, 5000, BOUNDARY);
    expect(ringHa(small)).toBeGreaterThan(Math.PI * 550 * 550 / 10_000 * 0.98);
    expect(ringHa(small)).toBeLessThan(Math.PI * 550 * 550 / 10_000 * 1.01);
    expect(ringHa(big)).toBeGreaterThan(Math.PI * 5000 * 5000 / 10_000 * 0.98);
    // The part inside the AOI is what the land rule keeps turbines out of.
    const land = deriveLand(input({ rules: on('airports', 550), sources: { ...input().sources, airports: airport } }));
    const kept = land.rules.find((r) => r.key === 'airports')!.excludedHa;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(ringHa(small));
    expect(ruleBuffer(airport, 0, BOUNDARY)).toBeNull();
  });
});


describe('land as drawn on the map (no stray triangles; owner, 24 Nov 2026)', () => {
  type Shape = { coordinates: number[][][][] } | null;
  const mga = (shape: Shape): [number, number][][][] => (shape?.coordinates ?? []).map((p) => p.map((r) => r.map(([lon, lat]) => toMga(lon!, lat!))));
  const ringArea = (r: [number, number][]): number => {
    let a = 0;
    for (let i = 0; i < r.length - 1; i++) a += r[i]![0] * r[i + 1]![1] - r[i + 1]![0] * r[i]![1];
    return a / 2;
  };
  const shapeHa = (shape: Shape): number => mga(shape).reduce((s, p) => s + p.reduce((t, r, i) => t + (i === 0 ? 1 : -1) * Math.abs(ringArea(r)), 0), 0) / 10_000;
  const inside = (shape: Shape, x: number, y: number): boolean => new RingIndex(mga(shape).flat().map((r) => Float64Array.from(r.flat()))).containsXY(E0 + x, N0 + y);
  const distToSeg = (p: [number, number], a: [number, number], b: [number, number]): number => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
  };
  /** Problems a triangulation trips over: zero-length edges, and edges of any rings that cross or touch (closer than 1 mm). */
  const problems = (shape: Shape): string[] => {
    const out: string[] = [];
    const segs: { r: number; i: number; n: number; a: [number, number]; b: [number, number] }[] = [];
    mga(shape).flat().forEach((ring, r) => {
      for (let i = 0; i < ring.length - 1; i++) {
        if (ring[i]![0] === ring[i + 1]![0] && ring[i]![1] === ring[i + 1]![1]) out.push(`zero-length edge in ring ${r}`);
        segs.push({ r, i, n: ring.length - 1, a: ring[i]!, b: ring[i + 1]! });
      }
    });
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const s = segs[i]!;
        const t = segs[j]!;
        if (s.r === t.r && (Math.abs(s.i - t.i) <= 1 || Math.abs(s.i - t.i) === s.n - 1)) continue;
        const d = Math.min(distToSeg(s.a, t.a, t.b), distToSeg(s.b, t.a, t.b), distToSeg(t.a, s.a, s.b), distToSeg(t.b, s.a, s.b));
        const o = (p: [number, number], q: [number, number], z: [number, number]): number => (q[0] - p[0]) * (z[1] - p[1]) - (q[1] - p[1]) * (z[0] - p[0]);
        const cross = o(s.a, s.b, t.a) * o(s.a, s.b, t.b) < 0 && o(t.a, t.b, s.a) * o(t.a, t.b, s.b) < 0;
        if (cross || d < 0.001) out.push(`rings ${s.r} and ${t.r} ${cross ? 'cross' : 'touch'} near ${s.a.map((v) => Math.round(v)).join(',')}`);
      }
    }
    return out;
  };

  // Two properties 1 cm apart (a hairline crack), a 2 cm wide slit 500 m into the first from the top, a triangular hole
  // touching the bottom edge of the second, and a real 10 m wide strip of land sticking out of the right side.
  const crackSlitHole = {
    type: 'MultiPolygon' as const,
    coordinates: [
      [[ll(0, 0), ll(2000, 0), ll(2000, 4000), ll(1000.01, 4000), ll(1000.01, 3500), ll(999.99, 3500), ll(999.99, 4000), ll(0, 4000), ll(0, 0)]],
      [
        [ll(2000.01, 0), ll(4000, 0), ll(4000, 2000), ll(4500, 2000), ll(4500, 2010), ll(4000, 2010), ll(4000, 4000), ll(2000.01, 4000), ll(2000.01, 0)],
        [ll(3000, 0), ll(2800, 200), ll(3200, 200), ll(3000, 0)],
      ],
    ],
  };

  it('closes hairline cracks and dead-end slits, cures a hole touching the outline, keeps a real 10 m strip, keeps the numbers exact', () => {
    const land = deriveLand(input({ boundary: crackSlitHole }));
    const drawn = land.available;
    expect(problems(drawn)).toEqual([]);
    // The exact answer is unchanged: the crack, slit and hole are not free land, and the numbers come from it.
    const exactHa = 1600 + 0.5 - (4000 * 0.01 + 500 * 0.02) / 10_000 - (400 * 200) / 2 / 10_000;
    expect(land.availableHa).toBeCloseTo(exactHa, 2);
    expect(land.isAvailable(...(ll(2000.005, 1000) as [number, number]))).toBe(false);
    // Drawn: one piece, crack and slit closed, the hole still a hole, the 10 m strip still there.
    expect(drawn!.coordinates).toHaveLength(1);
    expect(inside(drawn, 2000.005, 1000)).toBe(true);
    expect(inside(drawn, 1000, 3800)).toBe(true);
    expect(inside(drawn, 3000, 150)).toBe(false);
    expect(inside(drawn, 4400, 2005)).toBe(true);
    expect(Math.abs(shapeHa(drawn) - land.availableHa)).toBeLessThan(0.01);
  });

  it('drops free-land spikes and slivers no turbine can use, without hiding excluded land', () => {
    // A road 200 m either side leaves a 1.5 m sliver of free land between it and a keep-out area.
    const keepOut = { id: 'k1', geometry: { type: 'Polygon' as const, coordinates: rect(-100, 2201.5, 4100, 2600) } };
    const rules = on('roads', 200);
    rules.keepOuts = { on: true };
    const land = deriveLand(input({ rules, sources: { ...input().sources, roads: [line('r1', [-1000, 2000], [5000, 2000])] }, keepOuts: [keepOut] }));
    const drawn = land.available;
    expect(problems(drawn)).toEqual([]);
    expect(inside(drawn, 2000, 2200.75)).toBe(false);
    expect(drawn!.coordinates).toHaveLength(2);
    expect(Math.abs(shapeHa(drawn) - land.availableHa)).toBeLessThan(0.7); // the 4,000 m x 1.5 m sliver (0.6 ha) only
    // Excluded land is drawn whole.
    expect(Math.abs(shapeHa(land.exclusion('roads')) - land.rules.find((r) => r.key === 'roads')!.excludedHa!)).toBeLessThan(0.01);
    expect(Math.abs(shapeHa(land.exclusion('keepOuts')) - land.rules.find((r) => r.key === 'keepOuts')!.excludedHa!)).toBeLessThan(0.01);
  });

  it('draws the edge strip of a site with a crack between its properties as clean shapes', () => {
    const land = deriveLand(input({ boundary: crackSlitHole, rules: on('edge', 100) }));
    expect(problems(land.exclusion('edge'))).toEqual([]);
    expect(problems(land.available)).toEqual([]);
    expect(Math.abs(shapeHa(land.exclusion('edge')) - land.rules.find((r) => r.key === 'edge')!.excludedHa!)).toBeLessThan(0.01);
  });
});
