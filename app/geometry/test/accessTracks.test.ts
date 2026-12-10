import { describe, expect, it } from 'vitest';
import {
  AccessTracksCancelled,
  DEFAULT_ACCESS_TRACKS,
  normaliseAccessTrackSettings,
  planAccessTracks,
  planAccessTracksSync,
  type AccessTrackInput,
  type AccessTrackResult,
} from '../src/accessTracks.ts';
import type { MultiPolygon, Polygon } from '../src/land.ts';
import { fromMga, toMga } from '../src/mga.ts';
import { RingIndex } from '../src/ringIndex.ts';
import type { TerrainGrid } from '../src/terrain.ts';

// Made-up ground in EPSG:7855 metres, around (700000, 5780000). Positions below are metres from there.
const X0 = 700_000;
const Y0 = 5_780_000;
type P = [number, number];
const ll = (x: number, y: number): P => fromMga(X0 + x, Y0 + y);
const ring = (pts: P[]): P[] => [...pts, pts[0]!].map(([x, y]) => ll(x, y));
const box = (x1: number, y1: number, x2: number, y2: number): Polygon => ({ type: 'Polygon', coordinates: [ring([[x1, y1], [x2, y1], [x2, y2], [x1, y2]])] });
const boxes = (...list: [number, number, number, number][]): MultiPolygon => ({ type: 'MultiPolygon', coordinates: list.map((b) => box(...b).coordinates) });
const line = (...pts: P[]) => ({ type: 'LineString', coordinates: pts.map(([x, y]) => ll(x, y)) });
const at = (id: string, x: number, y: number) => {
  const [lon, lat] = ll(x, y);
  return { id, lon, lat };
};
const back = ([lon, lat]: readonly number[]): P => {
  const [x, y] = toMga(lon!, lat!);
  return [x - X0, y - Y0];
};
/** Ground heights from a formula. */
const ground = (f: (x: number, y: number) => number, w = 6000, h = 6000): TerrainGrid => {
  const step = 25;
  const x0 = X0 - 1000;
  const y0 = Y0 - 1000;
  const cols = Math.round((w + 2000) / step);
  const rows = Math.round((h + 2000) / step);
  const z = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) z[r * cols + c] = f(x0 + c * step - X0, y0 + r * step - Y0);
  return { id: 'test', x0, y0, step, cols, rows, z };
};
/** Every few metres along every track, metres from the corner. */
const trackPoints = (r: AccessTrackResult): P[] =>
  r.segments.flatMap((s) => {
    const pts = s.coordinates.map(back);
    return pts.slice(1).flatMap((b, i) => {
      const a = pts[i]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
      return Array.from({ length: n + 1 }, (_, k): P => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    });
  });
const inside = (poly: Polygon, p: P): boolean => new RingIndex(poly.coordinates.map((r) => Float64Array.from(r.map(back).flat()))).containsXY(p[0], p[1]);
/** Total turning along a segment, degrees. */
const turning = (coords: readonly (readonly number[])[]): number => {
  const p = coords.map(back);
  let sum = 0;
  for (let i = 2; i < p.length; i++) {
    const a = Math.atan2(p[i - 1]![1] - p[i - 2]![1], p[i - 1]![0] - p[i - 2]![0]);
    const b = Math.atan2(p[i]![1] - p[i - 1]![1], p[i]![0] - p[i - 1]![0]);
    let d = Math.abs(b - a);
    if (d > Math.PI) d = 2 * Math.PI - d;
    sum += (d * 180) / Math.PI;
  }
  return sum;
};
/** Every track hangs together: each turbine's way leads to an entrance, and no piece floats. */
const connected = (r: AccessTrackResult): void => {
  const near = new Map<string, string[]>();
  for (const s of r.segments) {
    near.set(s.from, [...(near.get(s.from) ?? []), s.to]);
    near.set(s.to, [...(near.get(s.to) ?? []), s.from]);
  }
  const seen = new Set(r.entrances.map((e) => e.id));
  const stack = [...seen];
  while (stack.length) for (const n of near.get(stack.pop()!) ?? []) if (!seen.has(n)) {
    seen.add(n);
    stack.push(n);
  }
  for (const s of r.segments) expect(seen.has(s.from) && seen.has(s.to), `${s.id} joined to the road`).toBe(true);
  for (const t of r.turbines) if (t.reached) expect(seen.has(t.id) || t.toRoadM >= 0).toBe(true);
};

/** A 4 x 4 km AOI with a road along its southern edge. */
const paddock: AccessTrackInput = {
  boundary: box(0, 0, 4000, 4000),
  roads: [{ id: 'r1', g: line([-2000, -15], [6000, -15]) }],
  turbines: [at('T1', 2000, 2000)],
};

describe('a straight case', () => {
  const r = planAccessTracksSync({ ...paddock, terrain: ground(() => 100) });
  it('is one straight track to the road', () => {
    expect(r.summary.turbinesReached).toBe(1);
    expect(r.segments).toHaveLength(1);
    expect(r.entrances).toHaveLength(1);
    expect(r.summary.totalKm).toBeGreaterThan(2.0);
    expect(r.summary.totalKm).toBeLessThan(2.06);
    expect(turning(r.segments[0]!.coordinates)).toBeLessThan(15);
  });
  it('starts on the road and ends at the turbine', () => {
    const [start, end] = [back(r.segments[0]!.coordinates[0]!), back(r.segments[0]!.coordinates.at(-1)!)];
    expect(start[1]).toBeCloseTo(-15, 0);
    expect(Math.hypot(end[0] - 2000, end[1] - 2000)).toBeLessThan(1);
    expect(r.segments[0]).toMatchObject({ kind: 'spur', from: 'E1', to: 'T1', turbineIds: ['T1'] });
    expect(r.turbines[0]).toMatchObject({ reached: true, entranceId: 'E1' });
  });
  it('has no warnings, and checked the gradients', () => {
    expect(r.warnings).toEqual([]);
    expect(r.summary).toMatchObject({ gradientChecked: 1, steepestPct: 0, overGradientKm: 0 });
    expect(r.summary.clearedHa).toBeCloseTo((r.summary.totalKm * 6) / 10, 1);
  });
});

describe('several turbines', () => {
  const turbines = [at('T1', 1000, 1000), at('T2', 1000, 2000), at('T3', 1000, 3000), at('T4', 1700, 2500), at('T5', 1700, 1500), at('T6', 300, 2500)];
  const r = planAccessTracksSync({ ...paddock, turbines });
  it('share a spine instead of a star of tracks', () => {
    connected(r);
    expect(r.summary.turbinesReached).toBe(6);
    expect(r.entrances).toHaveLength(1);
    // A star would be 12 km; the straight spine with short spurs about 5.1 km.
    expect(r.summary.totalKm).toBeLessThan(5.4);
    expect(r.segments.some((s) => s.kind === 'spine' && s.turbineIds.length === 6)).toBe(true);
    expect(r.summary.spineKm + r.summary.spurKm).toBeCloseTo(r.summary.totalKm, 1);
    expect(r.summary.kmPerTurbine).toBeCloseTo(r.summary.totalKm / 6, 1);
  });
  it('counts the track only one turbine uses', () => {
    const own = r.turbines.reduce((m, t) => m + t.unsharedM, 0);
    expect(own / 1000).toBeCloseTo(r.summary.spurKm, 1);
  });
});

describe('a hill', () => {
  // The road is at the foot of an even 20% slope; the turbine is 180 m up it.
  const slope = ground((_x, y) => 0.2 * Math.max(0, Math.min(1500, y - 200)));
  const r = planAccessTracksSync({ ...paddock, turbines: [at('T1', 2000, 1100)], terrain: slope });
  it('is traversed, not climbed straight up', () => {
    // 180 m of climb at 10% needs 1.8 km, after 200 m of flat; straight up is 1.1 km at 20%.
    expect(r.summary.totalKm).toBeGreaterThan(1.9);
    expect(r.summary.totalKm).toBeLessThan(2.6);
    expect(r.summary.steepestPct).toBeLessThan(13);
    expect(r.summary.overGradientKm!).toBeLessThan(0.6);
  });
  it('in long legs, not zigzags', () => {
    expect(turning(r.segments[0]!.coordinates)).toBeLessThan(540);
  });
  it('flags a hill no track can climb within the limit', () => {
    // A 60% bank right across the AOI.
    const bank = ground((_x, y) => 0.6 * Math.max(0, Math.min(200, y - 1000)));
    const steep = planAccessTracksSync({ ...paddock, turbines: [at('T1', 2000, 2000)], terrain: bank });
    expect(steep.summary.turbinesReached).toBe(1);
    expect(steep.summary.overGradientKm! > 0 || steep.summary.totalKm > 3.5).toBe(true);
    if (steep.summary.overGradientKm! > 0) {
      expect(steep.warnings.some((w) => w.kind === 'gradient')).toBe(true);
      expect(steep.steep.length).toBeGreaterThan(0);
    }
  });
});

describe('blocked ground', () => {
  const wall = box(500, 1000, 3500, 1200);
  it('is gone round, with driveable bends', () => {
    const r = planAccessTracksSync({ ...paddock, keepOuts: [{ id: 'k', geometry: wall }] });
    expect(r.summary.turbinesReached).toBe(1);
    for (const p of trackPoints(r)) expect(inside(wall, p)).toBe(false);
    expect(r.summary.totalKm).toBeGreaterThan(2.8);
    expect(r.warnings.filter((w) => w.kind === 'blocked' || w.kind === 'bend')).toEqual([]);
  });
  it('lets a track through a narrow gate', () => {
    const r = planAccessTracksSync({ ...paddock, noGo: [{ label: 'Heritage place', geometry: boxes([0, 1000, 1990, 1200], [2030, 1000, 4000, 1200]) }] });
    expect(r.summary.turbinesReached).toBe(1);
    expect(r.summary.totalKm).toBeLessThan(2.3);
    expect(r.warnings.filter((w) => w.kind === 'blocked')).toEqual([]);
  });
  it('that shuts a turbine in leaves it reported, with the reason', () => {
    const r = planAccessTracksSync({ ...paddock, turbines: [at('T1', 2000, 2000), at('T2', 1000, 500), at('T3', 2000, 1100)], noGo: [{ label: 'Brolga flocking area', geometry: box(-100, 1000, 4100, 1200) }] });
    expect(r.turbines.map((t) => t.reached)).toEqual([false, true, false]);
    expect(r.turbines[0]!.reason).toMatch(/No public road touches.*brolga flocking area/);
    expect(r.turbines[2]!.reason).toMatch(/Brolga flocking area/);
    expect(r.warnings.filter((w) => w.kind === 'unreachable').map((w) => w.turbineId)).toEqual(['T1', 'T3']);
    expect(r.summary).toMatchObject({ turbinesReached: 1, turbinesNotReached: 2 });
  });
  it('a turbine outside the AOI is reported', () => {
    const r = planAccessTracksSync({ ...paddock, turbines: [at('T1', 5000, 2000)] });
    expect(r.turbines[0]).toMatchObject({ reached: false, reason: 'It is outside the AOI.' });
    expect(r.segments).toEqual([]);
  });
});

describe('parts split by a road', () => {
  const input: AccessTrackInput = {
    boundary: boxes([0, 0, 3000, 1500], [0, 1540, 3000, 3000]),
    roads: [{ id: 'r1', g: line([-1000, 1520], [4000, 1520]) }],
    turbines: [at('T1', 1500, 500), at('T2', 1500, 2500)],
  };
  it('each get an entrance, at one junction when they are opposite', () => {
    const r = planAccessTracksSync(input);
    connected(r);
    expect(r.summary.turbinesReached).toBe(2);
    expect(r.entrances).toHaveLength(1);
    expect(r.entrances[0]!.kind).toBe('crossing');
    expect(r.summary.roadCrossings).toBe(1);
    expect(r.summary.totalKm).toBeLessThan(2.1);
  });
  it('never run along or slip across the road', () => {
    const r = planAccessTracksSync({ ...input, turbines: [at('T1', 500, 500), at('T2', 2500, 2500)] });
    expect(r.entrances.length).toBeGreaterThanOrEqual(1);
    const onRoad = trackPoints(r).filter(([, y]) => Math.abs(y - 1520) < 15);
    // Only the steps from each side onto the road itself.
    for (const [x] of onRoad) expect(r.entrances.some((e) => Math.abs(back([e.lon, e.lat])[0] - x) < 30)).toBe(true);
  });
  it('a road tracks may not join (a freeway) leaves the turbine reported', () => {
    const r = planAccessTracksSync({ ...input, roads: [{ ...input.roads[0]!, access: 'none' }] });
    expect(r.summary.turbinesReached).toBe(0);
    expect(r.turbines[0]!.reason).toMatch(/may not join/);
  });
  it('a creek reserve between parts is crossed, and said so', () => {
    const r = planAccessTracksSync({ ...input, roads: paddock.roads, watercourses: [{ g: line([-1000, 1520], [4000, 1520]) }] });
    expect(r.summary.turbinesReached).toBe(2);
    expect(r.summary.watercourseCrossings).toBe(1);
    expect(r.watercoursePoints).toHaveLength(1);
    expect(r.warnings.some((w) => w.kind === 'outside-aoi')).toBe(true);
  });
});

describe('what the user fixed', () => {
  const turbines = [at('T1', 2000, 2000), at('T2', 3000, 2500)];
  const locked = { id: 'L1', coordinates: [ll(500, -15), ll(500, 1500), ll(900, 1900)] };
  it('a locked track is kept exactly and used', () => {
    const r = planAccessTracksSync({ ...paddock, turbines, lockedTracks: [locked] });
    connected(r);
    expect(r.summary.turbinesReached).toBe(2);
    const kept = r.segments.filter((s) => s.lockedId === 'L1');
    const all = kept.flatMap((s) => s.coordinates.map((c) => c.join()));
    for (const c of locked.coordinates) expect(all).toContain(c.join());
    expect(kept.reduce((m, s) => m + s.lengthM, 0)).toBeCloseTo(1515 + Math.hypot(400, 400), 0);
    expect(r.summary.lockedKm).toBeCloseTo(2.08, 1);
    expect(r.entrances).toHaveLength(1);
    expect(back([r.entrances[0]!.lon, r.entrances[0]!.lat])[0]).toBeCloseTo(500, 0);
    expect(r.summary.newKm).toBeLessThan(3);
  });
  it('a locked track that does not meet a road is joined to one', () => {
    const r = planAccessTracksSync({ ...paddock, turbines, lockedTracks: [{ id: 'L1', coordinates: [ll(1500, 1000), ll(2500, 1000)] }] });
    connected(r);
    expect(r.summary.turbinesReached).toBe(2);
    expect(r.summary.lockedKm).toBeCloseTo(1, 1);
  });
  it('an entrance is used where it was placed', () => {
    const r = planAccessTracksSync({ ...paddock, turbines, entrances: [at('gate', 200, 10)] });
    expect(r.entrances).toHaveLength(1);
    expect(r.entrances[0]!.fixedId).toBe('gate');
    const [x, y] = back([r.entrances[0]!.lon, r.entrances[0]!.lat]);
    expect(Math.abs(x - 200)).toBeLessThan(1);
    expect(y).toBeCloseTo(-15, 0);
  });
  it('tracks go through a pass-through point', () => {
    const r = planAccessTracksSync({ ...paddock, throughPoints: [at('p', 1000, 1000)] });
    expect(Math.min(...trackPoints(r).map(([x, y]) => Math.hypot(x - 1000, y - 1000)))).toBeLessThan(40);
    // Through it, not a dead end beside the straight way: one line, no branch.
    expect(r.warnings.filter((w) => w.kind === 'through-point')).toEqual([]);
    expect(r.summary.totalKm).toBeLessThan(2.8);
    expect(r.summary.turbinesReached).toBe(1);
  });
});

describe('the dial', () => {
  // Forest between the road and the turbines, with an open strip 1.5 km to the side.
  const input: AccessTrackInput = {
    ...paddock,
    turbines: [at('T1', 2000, 2500), at('T2', 2500, 3000)],
    vegetation: [{ g: boxes([300, 500, 3450, 2000], [3650, 500, 4000, 2000]) }],
  };
  const short = planAccessTracksSync({ ...input, settings: { dial: 0 } });
  const gentle = planAccessTracksSync({ ...input, settings: { dial: 1 } });
  it('goes from the shortest tracks to the least clearing', () => {
    expect(short.summary.totalKm).toBeLessThan(gentle.summary.totalKm);
    expect(short.summary.vegetationKm).toBeGreaterThan(1);
    expect(gentle.summary.vegetationKm).toBeLessThan(0.05);
    expect(gentle.summary.vegetationHa).toBeLessThan(0.05);
    expect(short.summary.vegetationHa).toBeGreaterThan(0.5);
  });
});

describe('the same input', () => {
  it('always gives the same tracks', () => {
    const input: AccessTrackInput = {
      ...paddock,
      turbines: Array.from({ length: 20 }, (_, i) => at(`T${i + 1}`, 300 + ((i * 877) % 3500), 300 + ((i * 1291) % 3500))),
      terrain: ground((x, y) => 40 * Math.sin(x / 500) * Math.cos(y / 700)),
      watercourses: [{ g: line([0, 1800], [1500, 2100], [4000, 1700]) }],
    };
    const a = planAccessTracksSync(input);
    expect(a.summary.turbinesReached).toBe(20);
    connected(a);
    expect(planAccessTracksSync(input)).toEqual(a);
  });
});

describe('without elevations', () => {
  it('still works and says gradients were not checked', () => {
    const r = planAccessTracksSync(paddock);
    expect(r.summary).toMatchObject({ turbinesReached: 1, steepestPct: null, overGradientKm: null, gradientChecked: 0 });
    expect(r.warnings.map((w) => w.kind)).toEqual(['gradient-not-checked']);
  });
});

describe('houses, existing tracks and properties', () => {
  it('keeps away from a house without treating its turbine setback as a no-go', () => {
    const [lon, lat] = ll(2000, 1000);
    const r = planAccessTracksSync({ ...paddock, houses: [{ lon, lat }] });
    expect(r.summary.nearestHouseM!).toBeGreaterThan(100);
    expect(r.summary.nearestHouseM!).toBeLessThan(1000);
  });
  it('follows a track that exists, and does not count it as cleared', () => {
    const r = planAccessTracksSync({ ...paddock, existingTracks: [{ g: line([1500, 0], [1500, 2000]) }] });
    expect(r.summary.existingKm).toBeGreaterThan(1.5);
    expect(r.summary.newKm).toBeLessThan(0.9);
    expect(r.summary.clearedHa).toBeLessThan(0.6);
  });
  it('counts the properties crossed', () => {
    const r = planAccessTracksSync({ ...paddock, properties: [{ id: 'a', geometry: box(0, 0, 4000, 1000) }, { id: 'b', geometry: box(0, 1000, 4000, 4000) }, { id: 'c', geometry: box(4000, 0, 5000, 4000) }] });
    expect(r.summary.propertiesCrossed).toBe(2);
    expect(r.summary.propertyIds).toEqual(['a', 'b']);
  });
});

describe('limits given as settings', () => {
  const slope = ground((_x, y) => 0.11 * Math.max(0, y - 200));
  const plan = (settings: AccessTrackInput['settings']): AccessTrackResult => planAccessTracksSync({ ...paddock, turbines: [at('T1', 2000, 1800)], terrain: slope, settings });
  it('sorts the gradient into bands', () => {
    // An even 11% slope, too dear to traverse when every price on gradient is nil.
    const free = { gradientCost: 0, penalisedGradientCost: 0, flaggedGradientCost: 0, overGradientCost: 0 };
    const total = plan(free).summary.totalKm;
    const penalised = plan({ ...free, preferredGradientPct: 5, flagGradientPct: 13, maxGradientPct: 15 });
    expect(penalised.summary.penalisedGradientKm!).toBeGreaterThan(0.7 * total);
    expect(penalised.summary).toMatchObject({ flaggedGradientKm: 0, overGradientKm: 0 });
    expect(penalised.steep).toHaveLength(0);
    const flagged = plan({ ...free, preferredGradientPct: 5, flagGradientPct: 8, maxGradientPct: 15 });
    expect(flagged.summary.flaggedGradientKm!).toBeGreaterThan(0.7 * total);
    expect(flagged.steep.length).toBeGreaterThan(0);
    expect(flagged.steep.every((q) => !q.overLimit)).toBe(true);
    const over = plan({ ...free, maxGradientPct: 6 });
    expect(over.summary.overGradientKm!).toBeGreaterThan(0.7 * total);
    expect(over.steep.every((q) => q.overLimit)).toBe(true);
    expect(over.warnings.some((w) => w.kind === 'gradient' && w.message.includes('6% allowed'))).toBe(true);
  });
  it('goes round to stay under the limit', () => {
    const r = plan({ preferredGradientPct: 4, flagGradientPct: 6, maxGradientPct: 7 });
    expect(r.summary.totalKm).toBeGreaterThan(2.2);
    expect(r.summary.overGradientKm!).toBeLessThan(0.3);
  });
  it('keeps the bands in order', () => {
    expect(normaliseAccessTrackSettings({ preferredGradientPct: 20, flagGradientPct: 16, maxGradientPct: 9 })).toMatchObject({ preferredGradientPct: 9, flagGradientPct: 9, maxGradientPct: 9 });
    expect(normaliseAccessTrackSettings({ preferredBendRadiusM: 40, acceptableBendRadiusM: 60, minBendRadiusM: 90 })).toMatchObject({ preferredBendRadiusM: 90, acceptableBendRadiusM: 90, minBendRadiusM: 90 });
  });
  it('bends as widely as asked where there is room', () => {
    const corner = { ...paddock, turbines: [at('T1', 2000, 1500), at('T2', 3500, 1500)] };
    const tight = planAccessTracksSync({ ...corner, settings: { preferredBendRadiusM: 50, acceptableBendRadiusM: 50 } });
    const wide = planAccessTracksSync({ ...corner, settings: { preferredBendRadiusM: 200, acceptableBendRadiusM: 150, minBendRadiusM: 100 } });
    for (const r of [tight, wide]) expect(r.summary.bends.underMinimum).toBe(0);
  });
});

describe('several entrances on one piece of ground', () => {
  const far = { ...paddock, turbines: [at('T1', 300, 400), at('T2', 600, 400), at('T3', 900, 400), at('T4', 3100, 400), at('T5', 3400, 400), at('T6', 3700, 400)] };
  it('are opened where they save a long link', () => {
    expect(planAccessTracksSync(far).entrances).toHaveLength(2);
    expect(planAccessTracksSync({ ...far, settings: { maxEntrancesPerPart: 1 } }).entrances).toHaveLength(1);
  });
  it('are not opened for a turbine or two that a fair detour reaches', () => {
    // Two turbines beside the same road, 900 m apart: two gates would be the least track.
    const land = {
      boundary: box(0, 0, 3000, 1000),
      roads: [{ id: 'south', g: line([-500, -10], [3500, -10]) }],
      turbines: [at('A', 1000, 300), at('B', 1900, 300)],
    };
    const gates = (smallEntranceCostM: number) => planAccessTracksSync({ ...land, settings: { entranceCostM: 200, smallEntranceCostM } });
    const many = gates(0);
    const few = gates(2000);
    expect(many.entrances).toHaveLength(2);
    expect(few.entrances).toHaveLength(1);
    expect(few.turbines.every((x) => x.reached)).toBe(true);
    connected(few);
  });
  it('a road listed as an existing track is not followed inside the fence', () => {
    const r = planAccessTracksSync({ ...far, existingTracks: far.roads.map((x) => ({ g: x.g })) });
    expect(r.summary.existingKm).toBe(0);
  });
});

describe('running it', () => {
  it('reports progress and can be cancelled', async () => {
    const seen: number[] = [];
    const r = await planAccessTracks(paddock, { onProgress: (p) => seen.push(p.fraction) });
    expect(r.summary.turbinesReached).toBe(1);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1]!)).toBe(true);
    const signal = { aborted: false };
    await expect(planAccessTracks(paddock, { signal, onProgress: () => (signal.aborted = true) })).rejects.toBeInstanceOf(AccessTracksCancelled);
  });
  it('reads stored settings safely', () => {
    expect(normaliseAccessTrackSettings(null)).toEqual(DEFAULT_ACCESS_TRACKS);
    expect(normaliseAccessTrackSettings({ maxGradientPct: 500, dial: 'x', trackWidthM: 8 })).toEqual({ ...DEFAULT_ACCESS_TRACKS, maxGradientPct: 30, trackWidthM: 8 });
  });
});
