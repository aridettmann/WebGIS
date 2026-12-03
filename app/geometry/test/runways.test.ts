// Runway obstacle surfaces (runways.ts) and their part in the airports land rule. Synthetic runways at real Victorian
// coordinates (EPSG:7855 metres near 143.9°E, 37.9°S). Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import { deriveLand, fromMga, toMga, type LandInput, type RuleSourceFeature } from '../src/land.ts';
import { defaultRules, type RuleSettings } from '../src/rules.ts';
import {
  RUNWAY_PRESETS,
  maxTipWords,
  normaliseRunwayChoices,
  prepareRunway,
  joinRunwayPieces,
  preparedRunways,
  runwayAxis,
  runwayId,
  spotAnswer,
  suggestOption,
  surfaceAt,
  surfaceOutlines,
  surfaceSlabs,
  zoneReach,
  withoutChosenAirports,
  zoneRects,
  type RunwayChoice,
  type RunwayOption,
} from '../src/runways.ts';
import type { TerrainGrid } from '../src/terrain.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): [number, number] => {
  const [lon, lat] = fromMga(E0 + x, N0 + y);
  return [lon, lat];
};
const TALL = { hubM: 150, rotorM: 175 }; // 237.5 m to the tip
const SHORT = { hubM: 80, rotorM: 100 }; // 130 m to the tip

/** A runway through (0, 0), `len` m long, pointing `deg` degrees anticlockwise from east. */
function choice(option: RunwayOption, deg = 0, len = 1000, elev: [number | null, number | null] = [100, 100]): RunwayChoice {
  const a = (deg * Math.PI) / 180;
  const dx = (Math.cos(a) * len) / 2;
  const dy = (Math.sin(a) * len) / 2;
  return { option, ends: [ll(-dx, -dy), ll(dx, dy)], elevM: elev };
}
/** A spot `along` m from the runway's middle along it and `across` m to its side (runway at `deg`). */
function at(deg: number, along: number, across: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [E0 + along * Math.cos(a) - across * Math.sin(a), N0 + along * Math.sin(a) + across * Math.cos(a)];
}
const prep = (c: RunwayChoice) => prepareRunway('rw-test', c)!;
/** Ground over (x0..x1, y0..y1) at one elevation, 25 m cells. */
function flatGrid(z: number, x0 = E0 - 20_000, y0 = N0 - 20_000, size = 40_000, step = 50): TerrainGrid {
  const cols = size / step + 1;
  return { id: `flat-${z}`, x0, y0, step, cols, rows: cols, z: new Float32Array(cols * cols).fill(z) };
}
/** Furthest distance from the runway middle along a ray at `deg` that lies in the zone (10 m steps). */
function reach(rects: [number, number, number, number][], deg: number): number {
  const a = (deg * Math.PI) / 180;
  let best = 0;
  for (let d = 0; d <= 20_000; d += 10) {
    const x = E0 + d * Math.cos(a);
    const y = N0 + d * Math.sin(a);
    if (rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) best = d;
  }
  return best;
}
const BIG_BOX: [number, number, number, number] = [E0 - 18_000, N0 - 18_000, E0 + 18_000, N0 + 18_000];

describe('runway surfaces', () => {
  it('the sides rise steeply from the strip, the ends gently', () => {
    const rw = prep(choice('farm'));
    // Farm strip: strip 30 m each side, sides 20 % up to 45 m; approach 5 % from 30 m past the end.
    expect(surfaceAt(rw, ...at(0, 0, 20)).surface).toBe('strip');
    const side = surfaceAt(rw, ...at(0, 0, 130));
    expect(side.surface).toBe('sides');
    expect(side.limit - 100).toBeCloseTo(20, 5); // (130 - 30) × 20 %
    expect(surfaceAt(rw, ...at(0, 0, 400)).limit).toBe(Infinity); // past 45 m: a farm strip has no surface further out
    const end = surfaceAt(rw, ...at(0, 500 + 30 + 400, 0));
    expect(end.surface).toBe('approach');
    expect(end.limit - 100).toBeCloseTo(20, 5); // 400 m × 5 %
  });

  it('works the same for a runway at an angle', () => {
    for (const deg of [37, 135, 260]) {
      const rw = prep(choice('regional', deg));
      const straight = prep(choice('regional', 0));
      for (const [u, v] of [[0, 300], [900, 0], [3000, 200], [-6000, 500], [0, 4500]] as const) {
        expect(surfaceAt(rw, ...at(deg, u, v)).limit).toBeCloseTo(surfaceAt(straight, ...at(0, u, v)).limit, 1);
      }
    }
  });

  it('a tall turbine reaches much further off the ends than off the sides at a regional aerodrome', () => {
    const rw = prep(choice('regional', 25));
    const rects = zoneRects([rw], TALL, flatGrid(100), BIG_BOX);
    const side = reach(rects, 25 + 90);
    const end = reach(rects, 25);
    // Sides: level surface 4 km round the strip ends plus the 75 m cone (1.5 km) = about 5.5 km from the strip.
    expect(side).toBeGreaterThan(5400);
    expect(side).toBeLessThan(5700);
    // Ends: the approach stays at 150 m (below a 237.5 m tip) out to 15 km past the strip.
    expect(end).toBeGreaterThan(15_400);
  });

  it('sums up how far the zone reaches off the ends and the sides', () => {
    // Regional, 237.5 m tip: ends 60 m + 15 km of approach; sides (from the centreline at the middle) 4 km + 1.5 km of cone.
    const r = zoneReach(prep(choice('regional', 70)), TALL);
    expect(r.endM).toBeGreaterThan(15_000);
    expect(r.sideM).toBeGreaterThan(5400);
    expect(r.sideM).toBeLessThan(5600);
    // Farm strip: ends 30 m + 1.6 km of approach and take-off; sides 30 m strip + 45 m / 20 % = 255 m.
    const f = zoneReach(prep(choice('farm', 70)), TALL);
    expect(f.endM).toBeGreaterThan(1600);
    expect(f.endM).toBeLessThan(1700);
    expect(f.sideM).toBeGreaterThan(225);
    expect(f.sideM).toBeLessThan(275);
  });

  it('two turbine heights give different zones', () => {
    const rw = prep(choice('regional'));
    const tall = zoneRects([rw], TALL, flatGrid(100), BIG_BOX);
    const short = zoneRects([rw], SHORT, flatGrid(100), BIG_BOX);
    const area = (rs: typeof tall): number => rs.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
    expect(area(tall)).toBeGreaterThan(area(short) * 1.5);
    // 130 m tip off the end: the take-off surface (2 %) reaches 130 m 6.5 km past its start (60 m past the end).
    expect(reach(short, 0)).toBeGreaterThan(7000);
    expect(reach(short, 0)).toBeLessThan(7100);
  });

  it('higher ground makes the zone bigger', () => {
    const rw = prep(choice('small'));
    const low = { hubM: 50, rotorM: 40 }; // 70 m to the tip
    const level = zoneRects([rw], low, flatGrid(100), BIG_BOX);
    const higher = zoneRects([rw], low, flatGrid(130), BIG_BOX);
    // Small aerodrome, 70 m tip on level ground: level surface 2.5 km + 25 m of cone (500 m) from the strip's side.
    expect(reach(level, 90)).toBeGreaterThan(2950);
    expect(reach(level, 90)).toBeLessThan(3050);
    // 30 m higher ground: 55 m of cone, the whole of it (1.1 km).
    expect(reach(higher, 90)).toBeGreaterThan(3550);
  });

  it('without elevations the ground is taken level with the runway', () => {
    const rw = prep(choice('small', 0, 1000, [null, null]));
    expect(rw.flat).toBe(true);
    const flat = zoneRects([rw], SHORT, null, [E0 - 5000, N0 - 5000, E0 + 5000, N0 + 5000]);
    expect(reach(flat, 90)).toBeGreaterThan(3500);
  });

  it('a spot answer gives the tallest tip before the lowest surface', () => {
    const rw = prep(choice('farm'));
    const [lon, lat] = ll(0, 130);
    const a = spotAnswer([rw], lon, lat, SHORT, flatGrid(100));
    expect(a.maxTipM).toBeCloseTo(20, 4);
    expect(a.surface).toBe('sides');
    expect(a.pokes).toBe(true);
    expect(maxTipWords(a, SHORT)).toMatch(/Up to about 20 m .* pokes through/);
    const far = spotAnswer([rw], ...ll(0, 3000), SHORT, flatGrid(100));
    expect(far.maxTipM).toBe(Infinity);
    expect(far.pokes).toBe(false);
  });

  it('the turbulence gap applies at any height', () => {
    const c: RunwayChoice = { ...choice('custom'), dims: { ...RUNWAY_PRESETS.farm.dims, wakeD: 10 } };
    const rw = prep(c);
    const a = spotAnswer([rw], ...ll(0, 1500), { hubM: 30, rotorM: 160 }, flatGrid(100));
    expect(a.wake).toBe(true);
    expect(a.pokes).toBe(true);
  });

  it('"not relevant" has no surfaces', () => {
    expect(prepareRunway('rw-x', choice('none'))).toBeNull();
    expect(preparedRunways({ 'rw-a': choice('none'), 'rw-b': choice('farm') })).toHaveLength(1);
  });

  it('reads stored choices and refuses unreadable ones', () => {
    const good = choice('large');
    const raw = { 'rw-1': good, 'rw-2': { ...good, option: 'huge' }, 'rw-3': { ...good, option: 'custom' }, bad: good, 'rw-4': { ...good, option: 'custom', dims: RUNWAY_PRESETS.small.dims } };
    const out = normaliseRunwayChoices(raw);
    expect(Object.keys(out).sort()).toEqual(['rw-1', 'rw-4']);
    expect(normaliseRunwayChoices(undefined)).toEqual({});
  });

  it('a runway direction from the map line', () => {
    expect(runwayAxis([ll(0, 0), ll(800, 10)])).not.toBeNull();
    expect(runwayAxis([ll(0, 0), ll(400, 200), ll(800, 0)])).toBeNull(); // bent
    expect(runwayAxis([ll(0, 0), ll(50, 0)])).toBeNull(); // too short
    expect(runwayId(ll(0, 0), ll(800, 0))).toBe(runwayId(ll(800, 0), ll(0, 0)));
    expect(suggestOption(1, 2500)).toBe('large');
    expect(suggestOption(null, 700)).toBe('farm');
  });

  it('draws outlines and slabs', () => {
    const rw = prep(choice('regional', 60));
    expect(surfaceOutlines(rw).map((o) => o.kind)).toEqual(['strip', 'approach', 'take-off', 'approach', 'take-off', 'level', 'cone']);
    const slabs = surfaceSlabs(rw);
    expect(slabs.length).toBeGreaterThan(100);
    expect(Math.max(...slabs.map((s) => s.top))).toBeLessThan(330);
  });
});

describe('runways in the airports land rule', () => {
  const BOUNDARY = { type: 'Polygon' as const, coordinates: [[ll(1000, -2000), ll(5000, -2000), ll(5000, 2000), ll(1000, 2000), ll(1000, -2000)]] };
  const rules = (): RuleSettings => {
    const r = defaultRules();
    for (const k of Object.keys(r) as (keyof RuleSettings)[]) r[k] = { ...r[k], on: false };
    r.airports = { on: true, m: 2000 };
    return r;
  };
  const mid: RuleSourceFeature = { id: 'ap:1', g: { type: 'Point', coordinates: ll(0, 0) } };
  const far: RuleSourceFeature = { id: 'ap:2', g: { type: 'Point', coordinates: ll(6500, 0) } };
  const input = (over: Partial<LandInput> = {}): LandInput => ({ boundary: BOUNDARY, rules: rules(), sources: { airports: [mid, far] }, dwellingCircles: [], keepOuts: [], ...over });

  it('an AOI with no runway choices gives the same land as before', () => {
    const before = deriveLand(input());
    const same = deriveLand(input({ runways: { choices: {}, turbine: TALL }, terrain: flatGrid(100) }));
    expect(same.availableHa).toBeCloseTo(before.availableHa, 6);
    expect(same.waitingFor).toEqual([]);
  });

  it('a chosen runway replaces its round buffer with its surfaces, and changes with the turbine', () => {
    const before = deriveLand(input());
    const choices = { [runwayId(...choice('farm').ends)]: choice('farm') };
    const farm = deriveLand(input({ runways: { choices, turbine: TALL }, terrain: flatGrid(100) }));
    // The 2 km circle round the runway middle reached 1 km into the AOI; a farm strip's surfaces reach 1.63 km past its end.
    expect(farm.availableHa).toBeGreaterThan(before.availableHa);
    expect(farm.whyExcluded(...ll(1050, 0))[0]!.label).toMatch(/runway/);
    const big = { [runwayId(...choice('regional').ends)]: choice('regional') };
    const regional = deriveLand(input({ runways: { choices: big, turbine: TALL }, terrain: flatGrid(100) }));
    expect(regional.availableHa).toBeLessThan(farm.availableHa);
    const lower = deriveLand(input({ runways: { choices: big, turbine: { hubM: 20, rotorM: 20 } }, terrain: flatGrid(100) }));
    expect(lower.availableHa).toBeGreaterThan(regional.availableHa);
  });

  it('"not relevant" removes the runway\'s buffer and adds nothing', () => {
    const choices = { [runwayId(...choice('none').ends)]: choice('none') };
    const land = deriveLand(input({ runways: { choices, turbine: TALL }, terrain: flatGrid(100) }));
    const onlyFar = deriveLand(input({ sources: { airports: [far] } }));
    expect(land.availableHa).toBeCloseTo(onlyFar.availableHa, 6);
    expect(withoutChosenAirports([mid, far], choices)).toEqual([far]);
  });

  it('waits for the ground elevations, then works without them', () => {
    const choices = { 'rw-a': choice('small') };
    expect(deriveLand(input({ runways: { choices, turbine: TALL } })).waitingFor).toEqual(['airports']);
    const flat = deriveLand(input({ runways: { choices, turbine: TALL }, terrain: null }));
    expect(flat.waitingFor).toEqual([]);
    const [x] = toMga(...ll(4000, 0));
    expect(x).toBeGreaterThan(E0);
  });
});

describe('the whole restriction beyond the AOI (26 Nov 2026)', () => {
  it('a box left out is not drawn twice, the rest reaches past it, and a large airport is quick', () => {
    const rw = prep(choice('large'));
    const inner: [number, number, number, number] = [E0 - 2000, N0 - 2000, E0 + 2000, N0 + 2000];
    const reach: [number, number, number, number] = [rw.mx - rw.reach, rw.my - rw.reach, rw.mx + rw.reach, rw.my + rw.reach];
    const t0 = Date.now();
    const outer = zoneRects([rw], TALL, null, reach, { stepM: 100, skip: inner });
    const ms = Date.now() - t0;
    expect(outer.length).toBeGreaterThan(0);
    // Nothing drawn inside the box left out.
    const centreInside = (r: [number, number, number, number]): boolean => {
      const x = (r[0] + r[2]) / 2;
      const y = (r[1] + r[3]) / 2;
      return x > inner[0] + 60 && x < inner[2] - 60 && y > inner[1] + 60 && y < inner[3] - 60;
    };
    expect(outer.some(centreInside)).toBe(false);
    // It reaches well past the box (a large airport's approach runs about 15 km past each end).
    expect(Math.max(...outer.map((r) => Math.max(Math.abs(r[0] - E0), Math.abs(r[2] - E0), Math.abs(r[1] - N0), Math.abs(r[3] - N0))))).toBeGreaterThan(10_000);
    expect(ms).toBeLessThan(1500);
  });
});

describe('pieces of one runway joined (26 Nov 2026)', () => {
  it("Lethbridge's four lines (each runway cut where the other crosses) are two runways", () => {
    const row = (a: [number, number], b: [number, number], elev: [number, number]) => ({ id: runwayId(a, b), ends: [a, b] as [[number, number], [number, number]], lengthM: 0, elevM: elev as [number | null, number | null] });
    const centre: [number, number] = [144.10091, -37.92119];
    const rows = [
      row([144.09746, -37.9203], centre, [180, 181]),
      row([144.09996, -37.91658], centre, [182, 181]),
      row(centre, [144.10186, -37.92586], [181, 179]),
      row(centre, [144.10998, -37.92353], [181, 176]),
    ];
    const out = joinRunwayPieces(rows);
    expect(out).toHaveLength(2);
    for (const r of out) expect(r.pieces).toHaveLength(2);
    const lengths = out.map((r) => r.lengthM).sort((p, q) => p - q);
    expect(lengths[0]).toBeGreaterThan(1000);
    expect(lengths[1]).toBeGreaterThan(1100);
    // The joined runway runs from end to end, with those ends' elevations.
    const ew = out.find((r) => r.ends![0][0] < 144.098 || r.ends![1][0] < 144.098)!;
    expect(ew.elevM).toContain(180);
    expect(ew.elevM).toContain(176);
  });

  it('lines at an angle, or side by side far apart, stay separate', () => {
    const a = { id: 'a', ends: [[146.42396, -38.29664], [146.42617, -38.29555]] as [[number, number], [number, number]], lengthM: 228, elevM: [null, null] as [null, null] };
    const b = { id: 'b', ends: [[146.42471, -38.29489], [146.42617, -38.29555]] as [[number, number], [number, number]], lengthM: 147, elevM: [null, null] as [null, null] };
    const c = { id: 'c', ends: [[146.42617, -38.29555], [146.4286, -38.29435]] as [[number, number], [number, number]], lengthM: 249, elevM: [null, null] as [null, null] };
    const out = joinRunwayPieces([a, b, c]);
    expect(out).toHaveLength(2); // a and c are in line; b is at an angle
    expect(out.find((r) => r.pieces)?.pieces?.sort()).toEqual(['a', 'c']);
  });
});
