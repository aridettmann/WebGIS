// "Existing turbines' spacing" in the browser (owner, 30 Nov 2026: "the turbine ellipses should affect the available
// land constraint"): the worker leaves the existing turbines' ellipses out of the free land, the problem check and
// "Fill the free land" treat them as fixed neighbours, the roll-up lists the rule only where it reaches the AOI, and
// switching it off is saved like any other rule. Synthetic land near Hamilton.
import { describe, expect, it } from 'vitest';
import { existingSpacings } from '@webgis/geometry/existingTurbines';
import { fromMga, toMga, type LandInput } from '@webgis/geometry/land';
import { defaultRules, type RuleSettings } from '@webgis/geometry/rules';
import { DEFAULT_TURBINE, normaliseTurbineSettings, type StoredTurbine } from '@webgis/geometry/turbines';
import { TurbineEngineClient, type TurbineWorkerLike } from '../turbines/turbineClient';
import { createTurbineEngine, type LandSummary, type TurbineReply, type TurbineRequest } from '../turbines/turbineProtocol';
import { landLimits, rollUp, saveBody, setRule, viewFromVersion } from '../turbines/turbineState';
import { biggestLimits } from '../turbines/turbineUi';
import { LIMIT_COLORS } from '../turbines/turbineMap';

const E0 = 600_000;
const N0 = 5_820_000;
const ll = (x: number, y: number): [number, number] => fromMga(E0 + x, N0 + y) as [number, number];
const rect = (x0: number, y0: number, x1: number, y1: number): number[][][] => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];
const boundary = { type: 'Polygon' as const, coordinates: rect(0, 0, 6000, 6000) };
const wind = { fromDeg: 270, source: 'manual' as const };
const allOff = (): RuleSettings => {
  const r = defaultRules();
  for (const k of Object.keys(r) as (keyof RuleSettings)[]) r[k] = { ...r[k], on: false };
  return r;
};
const sources = { roads: [], wetlands: [], watercourses: [], transmission: [], airports: [], brolgaGoldenPlains: [], brolgaWillatook: [], brolgaFlocking: [] };
const [mx, my] = ll(3000, 3000);
/** An operating turbine in the middle of the AOI, 100 m rotor: 800 m along the wind, 300 m across. */
const existing = existingSpacings([{ id: 'wind-turbines:1', lon: mx, lat: my, project: 'Mt Example Wind Farm', stage: 'operating', rotorM: 100 }], DEFAULT_TURBINE, wind);
const land = (on: boolean, over: Partial<LandInput> = {}): LandInput => ({ boundary, rules: { ...allOff(), existingTurbines: { on } }, sources, dwellingCircles: [], keepOuts: [], existingTurbines: existing, ...over });

function fakeWorker(): TurbineWorkerLike {
  const w: TurbineWorkerLike = {
    onmessage: null,
    postMessage(message: TurbineRequest) {
      setTimeout(() => engine.handle(message), 0);
    },
    terminate() {},
  };
  const engine = createTurbineEngine((reply: TurbineReply) => w.onmessage?.({ data: reply } as MessageEvent<TurbineReply>));
  return w;
}
async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const insideEllipse = (t: StoredTurbine): boolean => {
  const [x, y] = toMga(t.lon, t.lat);
  return Math.hypot((x - E0 - 3000) / 800, (y - N0 - 3000) / 300) < 1;
};

describe('worker', () => {
  it('cuts the ellipse out of the free land, names the farm, and flags a turbine inside it once', async () => {
    const client = new TurbineEngineClient(fakeWorker());
    let summary: LandSummary | null = null;
    let problems: string[] = [];
    client.onLand = (l, p) => {
      summary = l;
      if (p) problems = p.map((x) => `${x.turbineId} ${x.kind}: ${x.message}`);
    };
    client.onProblems = (p) => (problems = p.map((x) => `${x.turbineId} ${x.kind}: ${x.message}`));
    const a = ll(3500, 3000);
    client.setTurbines({ turbines: [{ id: 'T001', lon: a[0], lat: a[1], kept: true }], model: DEFAULT_TURBINE, wind });
    client.updateLand(land(true));
    await until(() => !client.landPending && summary !== null && problems.length > 0);
    const s = summary as unknown as LandSummary;
    expect(s.availableHa).toBeCloseTo(3600 - (Math.PI * 800 * 300) / 10_000, 0);
    expect(s.exclusions.existingTurbines?.type).toBe('MultiPolygon');
    expect(problems).toEqual(['T001 existing-spacing: This turbine is inside the spacing of an existing turbine (Mt Example Wind Farm), 500 m away.']);
    expect(await client.why(...ll(3000, 3100))).toEqual([{ key: 'existingTurbines', label: 'Inside the spacing of an existing turbine at Mt Example Wind Farm' }]);
    // Switched off: the land is whole again and nothing is flagged.
    client.updateLand(land(false));
    await until(() => !client.landPending && problems.length === 0);
    expect(await client.why(...ll(3000, 3100))).toEqual([]);
  });

  it('while the existing turbines are still being read, the land waits for them', async () => {
    const client = new TurbineEngineClient(fakeWorker());
    let summary: LandSummary | null = null;
    client.onLand = (l) => (summary = l);
    client.updateLand(land(true, { existingTurbines: null }));
    await until(() => !client.landPending && summary !== null);
    expect((summary as unknown as LandSummary).waitingFor).toEqual(['existingTurbines']);
  });

  it('a land input without (or with a broken) existing-turbines list still works the land out (live "e is not iterable", 30 Nov 2026)', async () => {
    for (const over of [{ existingTurbines: undefined }, { existingTurbines: {} as unknown as [] }]) {
      const client = new TurbineEngineClient(fakeWorker());
      let summary: LandSummary | null = null;
      let error = '';
      client.onLand = (l) => (summary = l);
      client.onError = (m) => (error = m);
      const input = land(true, over);
      if (over.existingTurbines === undefined) delete input.existingTurbines;
      client.updateLand(input);
      await until(() => !client.landPending && (summary !== null || error !== ''));
      expect(error).toBe('');
      expect((summary as unknown as LandSummary).availableHa).toBeCloseTo(3600, 0);
    }
  });

  it('"Fill the free land" keeps out of the ellipse while the rule is on', async () => {
    const client = new TurbineEngineClient(fakeWorker());
    client.updateLand(land(true));
    const on = await client.generate({ turbines: [], model: DEFAULT_TURBINE, wind });
    expect(on.result.turbines.length).toBeGreaterThan(10);
    expect(on.result.turbines.some(insideEllipse)).toBe(false);
    expect(on.problems).toEqual([]);
    client.updateLand(land(false));
    const off = await client.generate({ turbines: [], model: DEFAULT_TURBINE, wind });
    expect(off.result.turbines.some(insideEllipse)).toBe(true); // off: the existing turbines are ignored
  }, 30_000);
});

describe('roll-up, colour and saving', () => {
  const version = { version: 3, settings: { turbine: DEFAULT_TURBINE, rules: { roads: { on: true, m: 200 } } }, turbines: [], keepOuts: [] };
  const summary = (present: boolean, excludedHa: number | null): LandSummary => ({
    boundaryHa: 3600,
    availableHa: 3500,
    available: null,
    waitingFor: [],
    exclusions: {},
    ms: 1,
    recomputed: [],
    rules: [
      { key: 'roads', on: true, m: 200, loaded: true, present: true, excludedHa: 40, label: 'Within 200 m of a road' },
      { key: 'existingTurbines', on: true, m: 0, loaded: true, present, excludedHa, label: 'Inside the spacing of an existing turbine' },
    ],
  });

  it('is on for an AOI saved before it existed, listed only where existing ellipses reach the AOI', () => {
    const view = viewFromVersion('aoi-1', 'v1', version);
    expect(view.settings.rules.existingTurbines).toEqual({ on: true, alongD: 8, acrossD: 3, building: true });
    const none = rollUp({ settings: view.settings, land: { status: 'ready', message: null, summary: summary(false, 0) } });
    expect(none.map((r) => r.key)).not.toContain('existingTurbines');
    const tv = { ...view, land: { status: 'ready' as const, message: null, summary: summary(true, 75.4) } };
    const rows = rollUp(tv);
    expect(rows.find((r) => r.key === 'existingTurbines')).toMatchObject({ name: 'Existing turbines’ spacing', on: true, excludedHa: 75.4, section: 'turbines' });
    expect(landLimits(tv).map((l) => [l.key, l.ha])).toEqual([
      ['existingTurbines', 75.4],
      ['roads', 40],
    ]);
    expect(biggestLimits(rows)).toEqual(['existing turbines’ spacing', 'roads']);
    expect(LIMIT_COLORS.existingTurbines).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(Object.values(LIMIT_COLORS)).size).toBe(Object.keys(LIMIT_COLORS).length);
  });

  it('switching it off is saved with the other rules and read back off', () => {
    const view = viewFromVersion('aoi-1', 'v1', version);
    const rules = setRule(view.settings.rules, 'existingTurbines', { on: false });
    const off = { on: false, alongD: 8, acrossD: 3, building: true };
    expect(rules.existingTurbines).toEqual(off);
    const body = saveBody({ ...view, settings: { ...view.settings, rules } }, 'Land rules') as { settings: { rules: RuleSettings } };
    expect(body.settings.rules.existingTurbines).toEqual(off);
    expect(normaliseTurbineSettings({ ...version.settings, rules: body.settings.rules }).rules.existingTurbines).toEqual(off);
  });

  it('the ellipse size and stages are set, bounded and saved with the rule', () => {
    const view = viewFromVersion('aoi-1', 'v1', version);
    let rules = setRule(view.settings.rules, 'existingTurbines', { alongD: 10.2 });
    expect(rules.existingTurbines).toEqual({ on: true, alongD: 10, acrossD: 3, building: true });
    rules = setRule(rules, 'existingTurbines', { acrossD: 40, building: false });
    expect(rules.existingTurbines).toEqual({ on: true, alongD: 10, acrossD: 10, building: false }); // at most 10
    rules = setRule(rules, 'existingTurbines', { alongD: 0, on: false });
    expect(rules.existingTurbines).toEqual({ on: false, alongD: 1, acrossD: 10, building: false }); // at least 1
    const body = saveBody({ ...view, settings: { ...view.settings, rules } }, 'Land rules') as { settings: { rules: RuleSettings } };
    expect(normaliseTurbineSettings({ ...version.settings, rules: body.settings.rules }).rules.existingTurbines).toEqual(rules.existingTurbines);
  });
});
