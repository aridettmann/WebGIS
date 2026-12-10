import { describe, expect, it } from 'vitest';
import {
  BALANCE_STEPS,
  DEFAULT_CHOICES,
  MIDDLE_BALANCE,
  decodeLine,
  encodeLine,
  landCode,
  metresApart,
  normaliseTrackPlan,
  planFromResult,
  problemWords,
  readTrackPlans,
  settingsFor,
  trackAreas,
  trackFacts,
  trackLine,
  turbinesCode,
  type CompanyLimits,
  type Position,
  type TrackChoices,
} from '../src/accessTrackPlans.ts';
import { DEFAULT_ACCESS_TRACKS, planAccessTracksSync, type AccessTrackResult } from '../src/accessTracks.ts';
import { fromMga } from '../src/mga.ts';

// Made-up ground in EPSG:7855, around (700000, 5780000): a 2 km square, a road along its south side, two turbines.
const ll = (x: number, y: number): Position => fromMga(700_000 + x, 5_780_000 + y) as Position;
const at = (id: string, x: number, y: number) => ({ id, lon: ll(x, y)[0], lat: ll(x, y)[1] });
const boundary = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(2000, 0), ll(2000, 2000), ll(0, 2000), ll(0, 0)]] };
const turbines = [at('T1', 700, 900), at('T2', 1300, 1500)];
const roads = [{ id: 'r', g: { type: 'LineString', coordinates: [ll(-500, -10), ll(2500, -10)] } }];
const result = planAccessTracksSync({ boundary, turbines, roads, terrain: null });
const about = (choices: Partial<TrackChoices> = {}, acciona = false) => ({ choices: { ...DEFAULT_CHOICES, ...choices }, turbines, land: landCode(boundary, 400), gaps: ['ground' as const], acciona, at: '2026-12-10T00:00:00Z' });
// Invented figures: never the company's own.
const INVENTED: CompanyLimits = { trackWidthM: 7.77, clearEachSideM: 3.33, maxGradientPct: 21.5, flagGradientPct: 17.5, preferredGradientPct: 9.5, minBendRadiusM: 61, acceptableBendRadiusM: 111, preferredBendRadiusM: 171, hardstandM2: 4321 };
/** The same result with every kind of trouble in it. */
const troubled: AccessTrackResult = {
  ...result,
  steep: [{ segmentId: result.segments[0]!.id, coordinates: result.segments[0]!.coordinates.slice(0, 3), steepestPct: 22.4, lengthM: 120, overLimit: true }, { segmentId: 'x', coordinates: [ll(0, 0), ll(9, 9)], steepestPct: 18, lengthM: 30, overLimit: false }],
  warnings: [
    { kind: 'bend', message: 'A bend of about 42 m radius; the limit is 61 m.', lon: ll(700, 500)[0], lat: ll(700, 500)[1] },
    { kind: 'gradient', message: '1 km of track is steeper than the 21.5% allowed' },
    { kind: 'side-slope', message: '0.2 km of track runs across ground steeper than 15%' },
  ],
  summary: { ...result.summary, overSideSlopeKm: 0.2, gradientChecked: 1 },
};

describe('lines as text', () => {
  it('come back within about 0.1 m, and an empty line is empty', () => {
    const line = result.segments[0]!.coordinates;
    const back = decodeLine(encodeLine(line));
    expect(back).toHaveLength(line.length);
    for (const [i, p] of back.entries()) expect(metresApart(p, line[i]!)).toBeLessThan(0.15);
    expect(decodeLine(encodeLine([]))).toEqual([]);
    expect(decodeLine(encodeLine([[-0.000001, 89.123456], [179.999999, -37.5]]))).toEqual([[-0.000001, 89.123456], [179.999999, -37.5]]);
  });
});

describe('a saved plan', () => {
  it('is compact, survives JSON unchanged and draws the same tracks', () => {
    const plan = planFromResult(result, about());
    const back = readTrackPlans(JSON.parse(JSON.stringify({ schema: 1, plans: { 'layout-1': plan, broken: { tracks: 1 } } })));
    expect(Object.keys(back)).toEqual(['layout-1']);
    expect(back['layout-1']).toEqual(plan);
    expect(plan.summary).toMatchObject({ turbines: 2, reached: 2, entrances: result.summary.entrances });
    expect(plan.summary.totalKm).toBeCloseTo(result.summary.totalKm, 2);
    // As near to each turbine as the route finder's own tracks (one passing a turbine on a bend cuts the corner).
    const nearest = (places: readonly Position[], t: { lon: number; lat: number }) => Math.min(...places.map((p) => metresApart(p, [t.lon, t.lat])));
    const places = plan.tracks.flatMap((t) => trackLine(plan, t, new Map()));
    for (const t of turbines) expect(Math.abs(nearest(places, t) - nearest(result.segments.flatMap((s) => s.coordinates), t))).toBeLessThan(0.5);
    expect(JSON.stringify(plan).length).toBeLessThan(JSON.stringify(result).length / 2);
  });

  it('says when turbines or land changed, not when they were only saved again in another order', () => {
    const code = turbinesCode(turbines);
    expect(turbinesCode([...turbines].reverse())).toBe(code);
    expect(turbinesCode([turbines[0]!, { ...turbines[1]!, lon: turbines[1]!.lon + 0.00001 }])).not.toBe(code);
    expect(turbinesCode(turbines.slice(1))).not.toBe(code);
    expect(landCode(boundary, 400.2)).toBe(landCode(boundary, 399.8));
    expect(landCode(boundary, 402)).not.toBe(landCode(boundary, 400));
  });

  it('of a real ACCIONA project does not hold its turbines: tracks stop short and are drawn up to them', () => {
    const plan = planFromResult(result, about({}, true));
    expect(plan.short).toBe(true);
    const places = plan.tracks.flatMap((t) => decodeLine(t.line));
    for (const t of turbines) {
      expect(Math.min(...places.map((p) => metresApart(p, [t.lon, t.lat])))).toBeGreaterThan(50);
      const text = JSON.stringify(plan);
      expect(text).not.toContain(t.lon.toFixed(5));
    }
    const known = new Map(turbines.map((t) => [t.id, [t.lon, t.lat] as Position]));
    const drawn = plan.tracks.flatMap((t) => trackLine(plan, t, known));
    for (const t of turbines) expect(Math.min(...drawn.map((p) => metresApart(p, [t.lon, t.lat])))).toBe(0);
  });

  it('says what happened to points placed by hand', () => {
    const tracks = planAccessTracksSync({ boundary, turbines, roads, terrain: null, entrances: [{ id: '1', lon: ll(1000, 400)[0], lat: ll(1000, 400)[1] }], throughPoints: [{ id: '1', lon: ll(5000, 5000)[0], lat: ll(5000, 5000)[1] }] });
    expect(planFromResult(tracks, about()).problems.map((p) => p.kind)).toEqual(expect.arrayContaining(['no-road', 'through']));
  });

  it('turns stretches and warnings into problems in plain words', () => {
    const plan = planFromResult(troubled, about());
    expect(plan.problems.map(problemWords)).toEqual(['Too steep for 120 m, up to 22.4%', 'Bend too tight, about 42 m radius', '200 m runs across a steep slope']);
  });
});

describe('the company limits', () => {
  it('are used for planning but never saved, nor anything that gives them away', () => {
    const choices: TrackChoices = { ...DEFAULT_CHOICES, limits: 'company' };
    expect(settingsFor(choices, null)).toBeNull();
    expect(settingsFor(choices, INVENTED)).toMatchObject(INVENTED);
    const plan = planFromResult({ ...troubled, settings: settingsFor(choices, INVENTED)! }, about({ limits: 'company' }));
    const text = JSON.stringify(plan);
    for (const v of Object.values(INVENTED)) expect(text).not.toMatch(new RegExp(`[^0-9.]${String(v).replace('.', '[.]')}[^0-9]`));
    expect(plan.choices).toEqual({ balance: MIDDLE_BALANCE, limits: 'company', through: [], entrances: [] });
    expect(plan.problems.some((p) => 'value' in p)).toBe(false);
    expect(plan.tracks.some((t) => 'steepestPct' in t)).toBe(false);
    // Areas show only where the limits are.
    expect(trackAreas(plan, null)).toBeNull();
    expect(trackAreas(plan, INVENTED)!.clearedHa).toBeCloseTo((plan.summary.newKm * (7.77 + 6.66)) / 10, 6);
    expect(trackFacts(plan, null).find((f) => f.label === 'Land cleared')!.value).toBe('Needs the company limits');
  });

  it('a sent plan is stripped to what belongs in it', () => {
    const plan = planFromResult(troubled, about());
    const sneaky = { ...plan, settings: INVENTED, choices: { ...plan.choices, limits: 'company', own: INVENTED }, summary: { ...plan.summary, clearedHa: 12.34 } };
    const text = JSON.stringify(normaliseTrackPlan(sneaky));
    for (const word of ['settings', 'own', 'clearedHa', '"value"', 'steepestPct":2']) expect(text).not.toContain(word);
    expect(normaliseTrackPlan(null)).toBeNull();
    expect(normaliseTrackPlan({ tracks: [] })).toBeNull();
  });
});

describe('the control and the limits', () => {
  it('the middle is the route finder as it is; each way changes what an entrance is worth', () => {
    const of = (balance: number) => settingsFor({ ...DEFAULT_CHOICES, balance }, null)!;
    expect(of(MIDDLE_BALANCE)).toEqual(DEFAULT_ACCESS_TRACKS);
    const costs = Array.from({ length: BALANCE_STEPS }, (_, i) => of(i).smallEntranceCostM);
    expect([...costs].sort((a, b) => b - a)).toEqual(costs);
    expect(new Set(costs).size).toBe(BALANCE_STEPS);
  });

  it('fewer entrances gives no more entrances and no less track than least track', () => {
    // Three turbines close to a road and far apart: an entrance each, or a track they share.
    const row = [100, 1000, 1900].map((x, i) => at(`R${i}`, x, 250));
    const run = (balance: number) => planAccessTracksSync({ boundary, turbines: row, roads, terrain: null, settings: settingsFor({ ...DEFAULT_CHOICES, balance }, null)! }).summary;
    const [few, less] = [run(0), run(BALANCE_STEPS - 1)];
    expect(few.entrances).toBeLessThan(less.entrances);
    expect(few.totalKm).toBeGreaterThan(less.totalKm);
  });

  it('typed limits are kept and stay within range', () => {
    const plan = planFromResult(result, about({ limits: 'own', own: { trackWidthM: 9, maxGradientPct: 10, minBendRadiusM: 80, hardstandM2: 2500 } }));
    expect(plan.choices.own).toEqual({ trackWidthM: 9, maxGradientPct: 10, minBendRadiusM: 80, hardstandM2: 2500 });
    const s = settingsFor(plan.choices, null)!;
    expect([s.trackWidthM, s.maxGradientPct, s.flagGradientPct, s.minBendRadiusM, s.acceptableBendRadiusM]).toEqual([9, 10, 10, 80, 80]);
    const wild = normaliseTrackPlan({ ...plan, choices: { ...plan.choices, balance: 99, own: { trackWidthM: 900 } } })!;
    expect(wild.choices.balance).toBe(BALANCE_STEPS - 1);
    expect(wild.choices.own!.trackWidthM).toBe(30);
  });
});
