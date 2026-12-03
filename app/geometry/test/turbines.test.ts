// Turbines (docs/aoi-model.md, "Turbines and available land contract"; spec 03 "Turbine layout algorithm").
// Synthetic land at real Victorian coordinates (EPSG:7855). Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import { deriveLand, fromMga, toMga } from '../src/land.ts';
import { RingIndex } from '../src/ringIndex.ts';
import { defaultRules } from '../src/rules.ts';
import {
  DEFAULT_TURBINE,
  DEFAULT_WIND,
  GenerationCancelled,
  capacityMw,
  ellipseAngleDeg,
  findProblems,
  generateLayout,
  generateLayoutSync,
  nextTurbineIds,
  normaliseKeepOuts,
  normaliseTurbineModel,
  normaliseTurbineSettings,
  normaliseTurbines,
  spacingEllipse,
  spacingOf,
  type StoredTurbine,
} from '../src/turbines.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): [number, number] => fromMga(E0 + x, N0 + y);
const at = (id: string, x: number, y: number, kept = false): StoredTurbine => {
  const [lon, lat] = ll(x, y);
  return { id, lon, lat, kept };
};
/** Square land of side `s` metres, as the generator sees it. */
const square = (s: number, x0 = 0, y0 = 0): RingIndex => new RingIndex([[E0 + x0, N0 + y0, E0 + x0 + s, N0 + y0, E0 + x0 + s, N0 + y0 + s, E0 + x0, N0 + y0 + s]]);
const xy = (t: StoredTurbine): [number, number] => {
  const [x, y] = toMga(t.lon, t.lat);
  return [x - E0, y - N0];
};

describe('stored model', () => {
  it('reads settings with defaults', () => {
    const s = normaliseTurbineSettings({ turbine: { model: 'X', ratingMw: 6.2, rotorM: 162, hubM: 150, spacing: { alongM: 1300, acrossM: 490 }, minM: 300 }, wind: { fromDeg: 300, source: 'legacy' } });
    expect(s.turbine).toEqual({ model: 'X', ratingMw: 6.2, rotorM: 162, hubM: 150, spacing: { alongM: 1300, acrossM: 490 }, minM: 300 });
    expect(s.wind).toEqual({ fromDeg: 300, source: 'legacy' });
    expect(s.rules).toEqual(defaultRules());
    expect(normaliseTurbineSettings(undefined)).toEqual({ turbine: DEFAULT_TURBINE, wind: DEFAULT_WIND, rules: defaultRules() });
    expect(normaliseTurbineModel({ ratingMw: 500, minM: 100, spacing: { alongM: 'x' } })).toEqual(DEFAULT_TURBINE);
  });

  it('reads turbines and keep-outs, dropping what is unreadable', () => {
    expect(normaliseTurbines([{ id: 'T001', lon: 143, lat: -38, kept: true, by: 'ari', at: 'now' }, { id: 'T002', lon: 'x' }, null, { id: 'T003', lon: 143.1, lat: -38 }])).toEqual([
      { id: 'T001', lon: 143, lat: -38, kept: true, by: 'ari', at: 'now' },
      { id: 'T003', lon: 143.1, lat: -38, kept: false },
    ]);
    expect(normaliseKeepOuts([{ id: 'ko-1', geometry: { type: 'Polygon', coordinates: [] } }, { id: 'ko-2', geometry: { type: 'Point' } }])).toEqual([
      { id: 'ko-1', geometry: { type: 'Polygon', coordinates: [] }, note: '' },
    ]);
  });

  it('spacing follows the rotor (8 along, 3 across) and never goes below the minimum', () => {
    expect(spacingOf(DEFAULT_TURBINE)).toEqual({ alongM: 1400, acrossM: 525 });
    expect(spacingOf({ ...DEFAULT_TURBINE, rotorM: 90 })).toEqual({ alongM: 720, acrossM: 300 });
    expect(spacingOf({ ...DEFAULT_TURBINE, spacing: { alongM: 400, acrossM: 600 } })).toEqual({ alongM: 600, acrossM: 600 });
  });

  it('turns the wind direction into the ellipse angle (spec 03)', () => {
    expect(ellipseAngleDeg(225)).toBe(45);
    expect(ellipseAngleDeg(300)).toBe(150);
    expect(ellipseAngleDeg(270)).toBe(0);
    expect(ellipseAngleDeg(0)).toBe(90);
  });

  it('draws the spacing ellipse along the wind', () => {
    const [lon, lat] = ll(0, 0);
    const ring = spacingEllipse(lon, lat, DEFAULT_TURBINE, { fromDeg: 270, source: 'manual' }).coordinates[0]!;
    const pts = ring.map(([a, b]) => toMga(a!, b!)).map(([x, y]) => [x - E0, y - N0]);
    expect(Math.max(...pts.map((p) => p[0]!))).toBeCloseTo(1400, 0); // wind from the west: long axis east-west
    expect(Math.max(...pts.map((p) => p[1]!))).toBeCloseTo(525, 0);
  });

  it('numbers new turbines T001 on, skipping ids in use, and counts MW', () => {
    expect(nextTurbineIds(['T001', 'T003'], 3)).toEqual(['T002', 'T004', 'T005']);
    expect(capacityMw(42, { ...DEFAULT_TURBINE, ratingMw: 6.2 })).toBe(260.4);
  });
});

describe('problems', () => {
  const land = deriveLand({
    boundary: { type: 'Polygon', coordinates: [[ll(0, 0), ll(5000, 0), ll(5000, 5000), ll(0, 5000), ll(0, 0)]] },
    rules: { ...defaultRules(), roads: { on: true, m: 200 }, wetlands: { on: false, m: 50 }, watercourses: { on: false, m: 100 }, transmission: { on: false, m: 300 }, airports: { on: false, m: 5000 } },
    sources: { roads: [{ id: 'r', g: { type: 'LineString', coordinates: [ll(-100, 2500), ll(5100, 2500)] } }] },
    dwellingCircles: [],
    keepOuts: [],
  });
  const wind = { fromDeg: 270, source: 'manual' as const }; // ellipse long axis east-west

  it('finds turbines outside the AOI and in excluded land, naming the rule', () => {
    const problems = findProblems([at('T001', -100, 4500), at('T002', 1000, 2550), at('T003', 1000, 1000)], DEFAULT_TURBINE, wind, land);
    expect(problems).toEqual([
      { turbineId: 'T001', kind: 'outside-aoi', message: 'This turbine is outside the AOI.' },
      { turbineId: 'T002', kind: 'excluded', message: 'This turbine is in excluded land: Within 200 m of a road.', rules: ['roads'] },
    ]);
  });

  it('finds turbines closer than the minimum and inside another turbine’s ellipse, for both turbines', () => {
    const problems = findProblems([at('T001', 1000, 1000), at('T002', 1240, 1000), at('T003', 1000, 4000), at('T004', 2000, 4000), at('T005', 1000, 4600)], DEFAULT_TURBINE, wind, land);
    const kinds = problems.map((p) => `${p.turbineId} ${p.kind} ${p.peerId}`);
    expect(kinds).toEqual([
      'T001 too-close T002',
      'T001 in-ellipse T002',
      'T002 too-close T001',
      'T002 in-ellipse T001',
      'T003 in-ellipse T004',
      'T004 in-ellipse T003',
    ]); // T005 is 600 m across the wind from T003: allowed (525 m)
    expect(problems[0]!.message).toBe('This turbine is 240 m from T002; the minimum is 300 m.');
    expect(problems.find((p) => p.turbineId === 'T003')!.message).toBe('This turbine is inside the spacing of T004 (1,400 m along the wind, 525 m across).');
  });

  it('checks spacing and ids even while the land is not ready', () => {
    const problems = findProblems([at('T001', 0, 0), at('T001', 5000, 0)], DEFAULT_TURBINE, wind, null);
    expect(problems.map((p) => p.kind)).toEqual(['duplicate-id', 'duplicate-id']);
  });
});

// The packing itself (counts, edges, existing turbines, site score, time and memory) is in turbinePacking.test.ts.
// These use a short search (searchMoves) to stay quick; the app always runs the full one.
describe('generateLayout', () => {
  const wind = { fromDeg: 270, source: 'manual' as const };
  const searchMoves = 1500;

  it('fills land with a layout that has no problems, deterministically', () => {
    const land = square(6000);
    const one = generateLayoutSync({ land, model: DEFAULT_TURBINE, wind, turbines: [], searchMoves });
    const two = generateLayoutSync({ land, model: DEFAULT_TURBINE, wind, turbines: [], searchMoves });
    expect(one.turbines.length).toBeGreaterThan(20);
    expect(two).toEqual(one);
    expect(one.turbines.map((t) => t.id).slice(0, 3)).toEqual(['T001', 'T002', 'T003']);
    for (const t of one.turbines) {
      const [x, y] = xy(t);
      expect(land.containsXY(x + E0, y + N0)).toBe(true);
    }
    expect(findProblems(one.turbines, DEFAULT_TURBINE, wind, null)).toEqual([]);
  });

  it('places about as many as the ideal triangular packing allows', () => {
    // A 10 km square in the rescaled space is 10000/1400 × 10000/525 ellipse units; a triangular packing of unit
    // circles of radius 1/2 holds about area / (√3/2) points.
    const result = generateLayoutSync({ land: square(10_000), model: DEFAULT_TURBINE, wind, turbines: [], searchMoves });
    const ideal = ((10_000 / 1400) * (10_000 / 525)) / (Math.sqrt(3) / 2);
    expect(result.turbines.length).toBeGreaterThan(ideal * 0.9);
  });

  it('keeps kept turbines exactly where they are, with their ids, and fills around them', () => {
    const kept = [at('T007', 3000, 3000, true), at('T001', 100, 100, true)];
    const loose = at('T002', 4000, 4000, false);
    const result = generateLayoutSync({ land: square(6000), model: DEFAULT_TURBINE, wind, turbines: [kept[0]!, loose, kept[1]!], searchMoves });
    expect(result.turbines.slice(0, 2)).toEqual(kept);
    expect(result.kept).toBe(2);
    expect(result.turbines.slice(2).map((t) => t.id).slice(0, 3)).toEqual(['T002', 'T003', 'T004']);
    expect(findProblems(result.turbines, DEFAULT_TURBINE, wind, null)).toEqual([]);
  });

  it('keeps a kept turbine that breaks a rule, and does not move it', () => {
    const outside = at('T050', -2000, 500, true);
    const result = generateLayoutSync({ land: square(3000), model: DEFAULT_TURBINE, wind, turbines: [outside], searchMoves });
    expect(result.turbines[0]).toEqual(outside);
  });

  it('returns only kept turbines when there is no land', () => {
    const result = generateLayoutSync({ land: new RingIndex([]), model: DEFAULT_TURBINE, wind, turbines: [at('T001', 0, 0, true), at('T002', 1, 1)] });
    expect(result.turbines.map((t) => t.id)).toEqual(['T001']);
  });

  it('reports progress, and can be cancelled', async () => {
    const seen: number[] = [];
    const result = await generateLayout({ land: square(6000), model: DEFAULT_TURBINE, wind, turbines: [], searchMoves }, { onProgress: (p) => seen.push(p.fraction), yieldEveryMs: 0 });
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((f, i) => i === 0 || f >= seen[i - 1]!)).toBe(true); // the bar never goes backwards
    expect(result).toEqual(generateLayoutSync({ land: square(6000), model: DEFAULT_TURBINE, wind, turbines: [], searchMoves }));
    const signal = { aborted: false };
    const run = generateLayout({ land: square(20_000), model: DEFAULT_TURBINE, wind, turbines: [] }, { signal, yieldEveryMs: 0, onProgress: () => (signal.aborted = true) });
    await expect(run).rejects.toBeInstanceOf(GenerationCancelled);
  });
});
