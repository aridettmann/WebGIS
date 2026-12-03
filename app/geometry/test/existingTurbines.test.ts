// "Existing turbines' spacing" (owner, 30 Nov 2026: "the turbine ellipses should affect the available land
// constraint"): the existing wind farms' turbines' ellipses leave the free land, the problem check flags a proposed
// turbine inside one, and the generator keeps out of them. Synthetic land at real Victorian coordinates (EPSG:7855).
import { describe, expect, it } from 'vitest';
import { existingModel, existingSpacings, typicalRotor, type ExistingTurbine } from '../src/existingTurbines.ts';
import { deriveLand, fromMga, toMga, type LandInput } from '../src/land.ts';
import { RingIndex } from '../src/ringIndex.ts';
import { RULE_INFO, defaultRules, existingSize, normaliseRules, ruleLabel, type RuleSettings } from '../src/rules.ts';
import { DEFAULT_TURBINE, ellipseAngleDeg, findProblems, generateLayoutSync, type ExistingSpacing, type StoredTurbine } from '../src/turbines.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): [number, number] => fromMga(E0 + x, N0 + y);
const rect = (x0: number, y0: number, x1: number, y1: number): number[][][] => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];
/** A 6 km × 6 km AOI (3,600 ha). */
const BOUNDARY = { type: 'Polygon' as const, coordinates: rect(0, 0, 6000, 6000) };
/** Wind from the west: the ellipses' long axis lies east-west (ellipseAngleDeg 0). */
const wind = { fromDeg: 270, source: 'manual' as const };
const at = (id: string, x: number, y: number, kept = false): StoredTurbine => {
  const [lon, lat] = ll(x, y);
  return { id, lon, lat, kept };
};
const existing = (id: string, x: number, y: number, rotorM: number | null = 100, project = 'Mt Example Wind Farm'): ExistingTurbine => {
  const [lon, lat] = ll(x, y);
  return { id, lon, lat, project, stage: 'operating', rotorM };
};
const allOff = (): RuleSettings => {
  const r = defaultRules();
  for (const k of Object.keys(r) as (keyof RuleSettings)[]) r[k] = { ...r[k], on: false };
  return r;
};
const onlyExisting = (on = true): RuleSettings => ({ ...allOff(), existingTurbines: { ...defaultRules().existingTurbines, on } });
const input = (over: Partial<LandInput> = {}): LandInput => ({
  boundary: BOUNDARY,
  rules: onlyExisting(),
  sources: { wetlands: [], watercourses: [], transmission: [], roads: [], airports: [], brolgaGoldenPlains: [], brolgaWillatook: [], brolgaFlocking: [] },
  dwellingCircles: [],
  keepOuts: [],
  ...over,
});
/** One existing turbine in the middle of the AOI: 100 m rotor, so 800 m along the wind and 300 m across. */
const middle = existingSpacings([existing('wind-turbines:1', 3000, 3000)], DEFAULT_TURBINE, wind);

describe('the rule', () => {
  it('is on by default, switchable, and old saved rules without it get it on', () => {
    expect(RULE_INFO.existingTurbines).toMatchObject({ name: 'Existing turbines’ spacing', defaultOn: true, hasDistance: false, section: 'turbines' });
    expect(defaultRules().existingTurbines).toEqual({ on: true, alongD: 8, acrossD: 3, building: true });
    const old = { ...defaultRules() } as Record<string, unknown>;
    delete old.existingTurbines;
    expect(normaliseRules(old).existingTurbines).toEqual({ on: true, alongD: 8, acrossD: 3, building: true });
    // Saved before the size could be set: the defaults (8 and 3 diameters, turbines being built counted).
    expect(normaliseRules({ ...old, existingTurbines: { on: false } }).existingTurbines).toEqual({ on: false, alongD: 8, acrossD: 3, building: true });
    expect(normaliseRules({ existingTurbines: { on: false, m: 50 } }).existingTurbines).not.toHaveProperty('m'); // no distance kept
    expect(ruleLabel('existingTurbines')).toBe('Inside the spacing of an existing turbine');
  });

  it("sizes each ellipse from the turbine's own rotor (else the AOI's model), turned to the AOI's wind", () => {
    expect(middle[0]).toMatchObject({ alongM: 800, acrossM: 300, angleDeg: 0, project: 'Mt Example Wind Farm', rotorM: 100 });
    const [noRotor] = existingSpacings([existing('x', 0, 0, null)], DEFAULT_TURBINE, { fromDeg: 225, source: 'default' });
    expect(noRotor).toMatchObject({ alongM: 8 * 175, acrossM: 3 * 175, angleDeg: ellipseAngleDeg(225) });
    expect(existingModel({ rotorM: null }, DEFAULT_TURBINE)).toEqual({ ...DEFAULT_TURBINE, spacing: { alongM: 8 * 175, acrossM: 3 * 175 } });
  });

  it('keeps an edited size, to the nearest 0.5 diameter, within 1-15 along and 1-10 across', () => {
    const r = (v: Record<string, unknown>) => normaliseRules({ existingTurbines: v }).existingTurbines;
    expect(r({ on: true, alongD: 10, acrossD: 4, building: false })).toEqual({ on: true, alongD: 10, acrossD: 4, building: false });
    expect(r({ on: true, alongD: 6.3, acrossD: 2.7 })).toEqual({ on: true, alongD: 6.5, acrossD: 2.5, building: true });
    expect(r({ on: true, alongD: 16, acrossD: 0.5 })).toEqual({ on: true, alongD: 8, acrossD: 3, building: true }); // out of range: defaults
    expect(r({ on: true, alongD: 'x', acrossD: null, building: 'yes' })).toEqual({ on: true, alongD: 8, acrossD: 3, building: true });
    expect(existingSize(undefined)).toEqual({ alongD: 8, acrossD: 3, building: true });
    expect(existingSize({ ...defaultRules(), existingTurbines: { on: true } })).toEqual({ alongD: 8, acrossD: 3, building: true });
  });

  it('sizes each ellipse from the edited diameters, at least the minimum, never shorter along than across', () => {
    const size = { alongD: 10, acrossD: 4, building: true };
    expect(existingSpacings([existing('a', 0, 0, 100)], DEFAULT_TURBINE, wind, size)[0]).toMatchObject({ alongM: 1000, acrossM: 400 });
    // 2 x 100 m = 200 m across is under the 300 m minimum; along follows across up.
    expect(existingSpacings([existing('a', 0, 0, 100)], DEFAULT_TURBINE, wind, { alongD: 2.5, acrossD: 2, building: true })[0]).toMatchObject({ alongM: 300, acrossM: 300 });
    expect(existingSpacings([existing('a', 0, 0, 100)], DEFAULT_TURBINE, wind, { alongD: 3, acrossD: 5, building: true })[0]).toMatchObject({ alongM: 500, acrossM: 500 });
    // No rotor in the data: the AOI's rotor at the edited size.
    expect(existingSpacings([existing('a', 0, 0, null)], DEFAULT_TURBINE, wind, size)[0]).toMatchObject({ alongM: 1750, acrossM: 700 });
  });

  it('leaves out turbines being built when they do not count', () => {
    const list = [existing('op', 0, 0), { ...existing('b', 100, 0), stage: 'building' as const }];
    expect(existingSpacings(list, DEFAULT_TURBINE, wind).map((t) => t.id)).toEqual(['op', 'b']);
    expect(existingSpacings(list, DEFAULT_TURBINE, wind, { alongD: 8, acrossD: 3, building: false }).map((t) => t.id)).toEqual(['op']);
  });

  it('the typical rotor is the most common one', () => {
    expect(typicalRotor([existing('a', 0, 0, 125), existing('b', 0, 0, 125), existing('c', 0, 0, 150), existing('d', 0, 0, null)])).toBe(125);
    expect(typicalRotor([existing('d', 0, 0, null)])).toBeNull();
  });
});

describe('an edited size', () => {
  const big = existingSpacings([existing('wind-turbines:1', 3000, 3000)], DEFAULT_TURBINE, wind, { alongD: 12, acrossD: 5, building: true });
  it('takes more land, as drawn', () => {
    const ha = (l: ReturnType<typeof deriveLand>) => l.rules.find((r) => r.key === 'existingTurbines')!.excludedHa!;
    const small = ha(deriveLand(input({ existingTurbines: middle })));
    const large = ha(deriveLand(input({ existingTurbines: big })));
    expect(large).toBeGreaterThan((Math.PI * 1200 * 500) / 10_000);
    expect(large).toBeGreaterThan(small * 2);
  });
  it('flags a proposed turbine inside the larger ellipse only', () => {
    const t = at('T001', 4000, 3000); // 1,000 m east, along the wind: outside 8D (800 m), inside 12D (1,200 m)
    expect(findProblems([t], DEFAULT_TURBINE, wind, null, middle).filter((p) => p.kind === 'existing-spacing')).toEqual([]);
    expect(findProblems([t], DEFAULT_TURBINE, wind, null, big).map((p) => p.kind)).toContain('existing-spacing');
  });
});

describe('free land', () => {
  it("leaves the land inside an existing turbine's ellipse out, and says why", () => {
    const land = deriveLand(input({ existingTurbines: middle }));
    const ellipseHa = (Math.PI * 800 * 300) / 10_000; // 75.4 ha
    const state = land.rules.find((r) => r.key === 'existingTurbines')!;
    expect(state).toMatchObject({ on: true, loaded: true, present: true });
    expect(state.excludedHa!).toBeGreaterThan(ellipseHa);
    expect(state.excludedHa!).toBeLessThan(ellipseHa * 1.002); // the polygon just covers the true ellipse
    expect(land.availableHa).toBeCloseTo(3600 - state.excludedHa!, 1);
    // Inside along the wind at 790 m; free at 810 m. Across: inside at 290 m, free at 310 m.
    const why = (x: number, y: number) => land.whyExcluded(...ll(x, y));
    expect(why(3790, 3000)).toEqual([{ key: 'existingTurbines', label: 'Inside the spacing of an existing turbine at Mt Example Wind Farm' }]);
    expect(why(3000, 3290)).toHaveLength(1);
    expect(why(3810, 3000)).toEqual([]);
    expect(why(3000, 3310)).toEqual([]);
    expect(land.isAvailable(...ll(3000, 3000))).toBe(false);
    expect(land.exclusion('existingTurbines')?.type).toBe('MultiPolygon');
  });

  it('an ellipse reaching in from outside the AOI cuts only the part inside', () => {
    const outside = existingSpacings([existing('wind-turbines:2', -500, 3000)], DEFAULT_TURBINE, wind);
    const land = deriveLand(input({ existingTurbines: outside }));
    const ha = land.rules.find((r) => r.key === 'existingTurbines')!.excludedHa!;
    expect(ha).toBeGreaterThan(5);
    expect(ha).toBeLessThan(30);
    expect(land.whyExcluded(...ll(200, 3000))[0]?.key).toBe('existingTurbines');
    // Far away: nothing, and not listed as present.
    const far = deriveLand(input({ existingTurbines: existingSpacings([existing('far', -9000, 3000)], DEFAULT_TURBINE, wind) }));
    expect(far.rules.find((r) => r.key === 'existingTurbines')).toMatchObject({ present: false, excludedHa: 0 });
  });

  it('switched off it cuts nothing but is still present; null waits; missing means none', () => {
    const off = deriveLand(input({ rules: onlyExisting(false), existingTurbines: middle }));
    expect(off.availableHa).toBeCloseTo(3600, 0);
    expect(off.rules.find((r) => r.key === 'existingTurbines')).toMatchObject({ on: false, present: true, excludedHa: null });
    const waiting = deriveLand(input({ existingTurbines: null }));
    expect(waiting.waitingFor).toEqual(['existingTurbines']);
    const none = deriveLand(input());
    expect(none.waitingFor).toEqual([]);
    expect(none.availableHa).toBeCloseTo(3600, 0);
  });
});

describe('problem check', () => {
  it('a proposed turbine inside an existing ellipse is a problem, named by its wind farm, said once', () => {
    const turbines = [at('T001', 3600, 3000), at('T002', 3000, 4000)];
    const land = deriveLand(input({ existingTurbines: middle }));
    const problems = findProblems(turbines, DEFAULT_TURBINE, wind, land, middle);
    expect(problems.map((p) => `${p.turbineId} ${p.kind}`)).toEqual(['T001 existing-spacing']);
    expect(problems[0]!.message).toBe('This turbine is inside the spacing of an existing turbine (Mt Example Wind Farm), 600 m away.');
    expect(problems[0]).toMatchObject({ peerId: 'wind-turbines:1', project: 'Mt Example Wind Farm' });
    // Without the existing turbines (rule off) the land alone would name it; with nothing, no problem.
    expect(findProblems(turbines, DEFAULT_TURBINE, wind, land).map((p) => p.kind)).toEqual(['excluded']);
    expect(findProblems(turbines, DEFAULT_TURBINE, wind, null)).toEqual([]);
  });

  it('closer than the minimum distance to an existing turbine is a problem', () => {
    const small: ExistingSpacing[] = [{ ...middle[0]!, alongM: 200, acrossM: 200 }];
    const problems = findProblems([at('T001', 3250, 3000)], DEFAULT_TURBINE, wind, null, small);
    expect(problems.map((p) => p.message)).toEqual(['This turbine is 250 m from an existing turbine (Mt Example Wind Farm); the minimum is 300 m.']);
  });
});

describe('generator', () => {
  const square = (s: number): RingIndex => new RingIndex([[E0, N0, E0 + s, N0, E0 + s, N0 + s, E0, N0 + s]]);
  const inside = (t: StoredTurbine, e: ExistingSpacing): boolean => {
    const [x, y] = toMga(t.lon, t.lat);
    const [cx, cy] = toMga(e.lon, e.lat);
    return Math.hypot((x - cx) / e.alongM, (y - cy) / e.acrossM) < 1;
  };

  // A short search (searchMoves) keeps this quick; the next test runs the full one on real free land.
  it('keeps new turbines out of existing ellipses even on land that is free (fixed neighbours)', () => {
    const plain = generateLayoutSync({ land: square(6000), model: DEFAULT_TURBINE, wind, turbines: [], searchMoves: 1500 });
    expect(plain.turbines.some((t) => inside(t, middle[0]!))).toBe(true); // without them it would build there
    const result = generateLayoutSync({ land: square(6000), model: DEFAULT_TURBINE, wind, turbines: [], existing: middle, searchMoves: 1500 });
    expect(result.turbines.length).toBeGreaterThan(10);
    expect(result.turbines.some((t) => inside(t, middle[0]!))).toBe(false);
    expect(findProblems(result.turbines, DEFAULT_TURBINE, wind, null, middle)).toEqual([]);
  });

  it('fills the free land the rule leaves without a problem at the ellipse edges', { timeout: 60_000 }, () => {
    const row = existingSpacings([existing('a', 2000, 3000), existing('b', 3200, 3000, 120), existing('c', 4400, 2600, null)], DEFAULT_TURBINE, wind);
    const land = deriveLand(input({ existingTurbines: row }));
    const result = generateLayoutSync({ land: land.fillableLand(), model: DEFAULT_TURBINE, wind, turbines: [], existing: row });
    expect(result.turbines.length).toBeGreaterThan(5);
    expect(findProblems(result.turbines, DEFAULT_TURBINE, wind, land, row)).toEqual([]);
    // The free land alone (no fixed neighbours) also stays clear of the true ellipses: the polygons cover them.
    const landOnly = generateLayoutSync({ land: land.fillableLand(), model: DEFAULT_TURBINE, wind, turbines: [] });
    expect(findProblems(landOnly.turbines, DEFAULT_TURBINE, wind, land, row)).toEqual([]);
  });
});
