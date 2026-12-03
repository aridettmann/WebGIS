// The turbine packing (turbinePacking.ts; spec 03 "How generation works"): validity, repeatability, kept and
// existing turbines, never fewer than the generator it replaced, and its time and memory on large broken-up land.
// Synthetic land at real Victorian coordinates (EPSG:7855). Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import { fromMga, toMga } from '../src/land.ts';
import { existingSpacings, type ExistingTurbine } from '../src/existingTurbines.ts';
import { PAIR_LIMIT, SEARCH_MOVES, packSteps, type PackInput, type PackResult } from '../src/turbinePacking.ts';
import { DEFAULT_TURBINE, ellipseAngleDeg, findProblems, generateLayoutSync, spacingOf, type GenerateResult, type StoredTurbine } from '../src/turbines.ts';
import { E0, N0, RANDOM_SHAPES, SHAPES, fillable, randomFrom, rect, type Fixture } from './packingFixtures.ts';

const windOf = (f: Fixture) => ({ fromDeg: f.fromDeg, source: 'manual' as const });

/** Every new turbine is on the land and the app's own problem check finds nothing. */
function expectValid(result: GenerateResult, f: Fixture, land = fillable(f.rings)): void {
  for (const t of result.turbines.filter((x) => !x.kept)) {
    const [x, y] = toMga(t.lon, t.lat);
    expect(land.index.containsXY(x, y)).toBe(true);
  }
  expect(findProblems(result.turbines, f.model, windOf(f), null)).toEqual([]);
}

function pack(input: PackInput): PackResult {
  const steps = packSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

describe('turbine packing', () => {
  for (const f of SHAPES) {
    it(`fills ${f.name} with no problems and at least as many turbines as the old generator (${f.oldCount})`, { timeout: 60_000 }, () => {
      const land = fillable(f.rings);
      const result = generateLayoutSync({ land, model: f.model, wind: windOf(f), turbines: [] });
      expectValid(result, f, land);
      expect(result.turbines.length).toBeGreaterThanOrEqual(f.oldCount);
      expect(result.stoppedEarly).toBe(false);
      expect(result.moves).toBe(SEARCH_MOVES);
    });
  }

  it('uses thin strips and the land’s edge: strips along and across the wind are filled end to end', { timeout: 60_000 }, () => {
    // Six 25 m strips 5 km long along the wind take 4 each (1,400 m apart); four 20 m strips 4 km long across it take 8
    // each (525 m apart): 56. The old generator found 42.
    const f = SHAPES.find((x) => x.name.startsWith('thin strips'))!;
    const result = generateLayoutSync({ land: fillable(f.rings), model: f.model, wind: windOf(f), turbines: [] });
    expect(result.turbines.length).toBe(56);
  });

  it('gives the same layout every time', { timeout: 60_000 }, () => {
    const f = SHAPES[3]!;
    const run = (): GenerateResult => generateLayoutSync({ land: fillable(f.rings), model: f.model, wind: windOf(f), turbines: [], searchMoves: 4000 });
    expect(run()).toEqual(run());
  });

  it('on random shapes, winds and rotors: always valid, never fewer than the old generator', { timeout: 120_000 }, () => {
    for (const f of RANDOM_SHAPES) {
      const land = fillable(f.rings);
      const result = generateLayoutSync({ land, model: f.model, wind: windOf(f), turbines: [], searchMoves: 3000 });
      expectValid(result, f, land);
      expect(result.turbines.length, f.name).toBeGreaterThanOrEqual(f.oldCount);
    }
  });

  it('keeps kept turbines where they are (also one off the land and two too close together) and fills around them', { timeout: 60_000 }, () => {
    const f = SHAPES[0]!;
    const at = (id: string, x: number, y: number): StoredTurbine => {
      const [lon, lat] = fromMga(E0 + x, N0 + y);
      return { id, lon, lat, kept: true, by: 'someone', at: '2026-11-30T00:00:00Z' };
    };
    const kept = [at('T007', 3000, 3000), at('T003', 3100, 3050), at('T050', -900, 500), at('T001', 5999, 5999)];
    const loose: StoredTurbine = { ...at('T002', 1000, 1000), kept: false };
    const result = generateLayoutSync({ land: fillable(f.rings), model: f.model, wind: windOf(f), turbines: [kept[0]!, loose, ...kept.slice(1)], searchMoves: 3000 });
    expect(result.turbines.slice(0, 4)).toEqual(kept);
    expect(result.kept).toBe(4);
    expect(result.added).toBe(result.turbines.length - 4);
    expect(result.added).toBeGreaterThan(30);
    expect(new Set(result.turbines.map((t) => t.id)).size).toBe(result.turbines.length);
    // The only problems are the kept pair's own; no new turbine is inside any kept turbine's ellipse.
    const problems = findProblems(result.turbines, f.model, windOf(f), null);
    expect([...new Set(problems.map((p) => p.turbineId))].sort()).toEqual(['T003', 'T007']);
  });

  it('puts no turbine inside an existing wind farm turbine’s spacing', { timeout: 60_000 }, () => {
    const f = SHAPES[0]!;
    const wind = windOf(f);
    const farm: ExistingTurbine[] = [
      [1500, 1500],
      [3000, 3200],
      [4600, 2100],
      [6100, 3000],
    ].map(([x, y], i) => {
      const [lon, lat] = fromMga(E0 + x!, N0 + y!);
      return { id: `E${i}`, lon, lat, project: 'Made-up Wind Farm', stage: 'operating' as const, rotorM: 140 };
    });
    const existing = existingSpacings(farm, f.model, wind);
    const land = fillable(f.rings);
    const result = generateLayoutSync({ land, model: f.model, wind, turbines: [], existing, searchMoves: 3000 });
    expect(findProblems(result.turbines, f.model, wind, null, existing)).toEqual([]);
    const without = generateLayoutSync({ land, model: f.model, wind, turbines: [], searchMoves: 3000 });
    expect(result.turbines.length).toBeLessThan(without.turbines.length);
    expect(result.turbines.length).toBeGreaterThan(40);
  });

  it('a site score never costs a turbine and moves the layout towards the better sites', { timeout: 60_000 }, () => {
    const f = SHAPES[4]!;
    const land = fillable(f.rings);
    const plain = generateLayoutSync({ land, model: f.model, wind: windOf(f), turbines: [], searchMoves: 4000 });
    const scored = generateLayoutSync({ land, model: f.model, wind: windOf(f), turbines: [], searchMoves: 4000, siteScore: (_x, y) => (y - N0) / 8000 });
    expectValid(scored, f, land);
    expect(scored.turbines.length).toBeGreaterThanOrEqual(plain.turbines.length);
    const northing = (r: GenerateResult): number => r.turbines.reduce((a, t) => a + toMga(t.lon, t.lat)[1], 0) / r.turbines.length;
    expect(northing(scored)).toBeGreaterThan(northing(plain));
  });

  it('works without the land’s edge lines (an even grid of sites alone)', { timeout: 60_000 }, () => {
    const f = SHAPES[1]!;
    const { edges: _edges, ...land } = fillable(f.rings);
    const result = generateLayoutSync({ land, model: f.model, wind: windOf(f), turbines: [], searchMoves: 3000 });
    expectValid(result, f);
    expect(result.turbines.length).toBeGreaterThanOrEqual(f.oldCount - 2);
  });

  it('returns nothing new for no land, land too small to matter, or land a kept turbine fills', () => {
    const wind = { fromDeg: 270, source: 'manual' as const };
    expect(generateLayoutSync({ land: fillable([]), model: DEFAULT_TURBINE, wind, turbines: [] }).turbines).toEqual([]);
    const speck = generateLayoutSync({ land: fillable([rect(0, 0, 2, 2)]), model: DEFAULT_TURBINE, wind, turbines: [] });
    expect(speck.turbines.length).toBe(1);
    expect(findProblems(speck.turbines, DEFAULT_TURBINE, wind, null)).toEqual([]);
    const [lon, lat] = fromMga(E0 + 100, N0 + 100);
    const kept: StoredTurbine = { id: 'T001', lon, lat, kept: true };
    expect(generateLayoutSync({ land: fillable([rect(0, 0, 200, 200)]), model: DEFAULT_TURBINE, wind, turbines: [kept] }).turbines).toEqual([kept]);
  });

  it('large broken-up land (500 pieces over 40 x 30 km): done in seconds, memory within its limit', { timeout: 120_000 }, () => {
    const random = randomFrom(7);
    const rings: number[][] = [];
    for (let i = 0; i < 500; i++) {
      const w = 40 + random() * (i % 10 === 0 ? 1800 : 500);
      const h = 40 + random() * (i % 10 === 0 ? 1800 : 500);
      rings.push(rect(Math.floor(i % 25) * 1600 + random() * 500, Math.floor(i / 25) * 1500 + random() * 400, w, h));
    }
    const land = fillable(rings);
    const model = DEFAULT_TURBINE;
    const wind = { fromDeg: 270, source: 'manual' as const };
    const s = spacingOf(model);
    const angle = (ellipseAngleDeg(wind.fromDeg) * Math.PI) / 180;
    const start = Date.now();
    const packed = pack({ land, a: s.alongM + 0.03, b: s.acrossM + 0.03, cos: Math.cos(angle), sin: Math.sin(angle), kept: [] });
    const seconds = (Date.now() - start) / 1000;
    expect(packed.stoppedEarly).toBe(false);
    expect(packed.moves).toBe(SEARCH_MOVES);
    expect(packed.points.length).toBeGreaterThan(350);
    expect(packed.pairs).toBeLessThanOrEqual(PAIR_LIMIT);
    expect(seconds).toBeLessThan(30); // about 2 s on the work laptop; generous for a busy test run
    const result = generateLayoutSync({ land, model, wind, turbines: [] });
    expect(result.turbines.length).toBe(packed.points.length);
    expect(findProblems(result.turbines, model, wind, null)).toEqual([]);
  });

  it('large open land (30 x 30 km): a coarser grid of sites keeps memory within its limit', { timeout: 120_000 }, () => {
    const land = fillable([rect(0, 0, 30_000, 30_000)]);
    const s = spacingOf(DEFAULT_TURBINE);
    const packed = pack({ land, a: s.alongM + 0.03, b: s.acrossM + 0.03, cos: 1, sin: 0, kept: [], searchMoves: 2000 });
    expect(packed.pairs).toBeLessThanOrEqual(PAIR_LIMIT);
    const ideal = ((30_000 / 1400) * (30_000 / 525)) / (Math.sqrt(3) / 2);
    expect(packed.points.length).toBeGreaterThan(ideal * 0.95);
  });

  it('stops at its time limit with the best layout so far, and says so', { timeout: 60_000 }, () => {
    const land = fillable(SHAPES[0]!.rings);
    const s = spacingOf(DEFAULT_TURBINE);
    const packed = pack({ land, a: s.alongM + 0.03, b: s.acrossM + 0.03, cos: 1, sin: 0, kept: [], maxSearchMs: -1 });
    expect(packed.stoppedEarly).toBe(true);
    expect(packed.moves).toBeLessThan(SEARCH_MOVES);
    expect(packed.points.length).toBeGreaterThan(50);
  });
});
