// Turbines in the browser (engine only, no screens): rule shapes cache, the worker protocol through a fake worker,
// the client's "latest wins", headline, roll-up, edits and save bodies. Synthetic land near Hamilton.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { defaultRules } from '@webgis/geometry/rules';
import { DEFAULT_TURBINE, GenerationCancelled, type StoredTurbine } from '@webgis/geometry/turbines';
import { RuleSourceCache, loadRuleSources, ruleBox, type Bbox } from '../turbines/ruleSources';
import { TurbineEngineClient, type TurbineWorkerLike } from '../turbines/turbineClient';
import { createTurbineEngine, type LandSummary, type TurbineReply, type TurbineRequest } from '../turbines/turbineProtocol';
import {
  addKeepOut,
  addTurbine,
  hasChanges,
  headline,
  landInput,
  machineLine,
  moveTurbine,
  removeTurbines,
  rollUp,
  saveBody,
  setKept,
  setRule,
  viewFromVersion,
} from '../turbines/turbineState';

const E0 = 600_000;
const N0 = 5_820_000;
const ll = (x: number, y: number): number[] => fromMga(E0 + x, N0 + y);
const rect = (x0: number, y0: number, x1: number, y1: number): number[][][] => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];
const boundary = { type: 'Polygon' as const, coordinates: rect(0, 0, 6000, 6000) };
const road = { id: 'r1', g: { type: 'LineString', coordinates: [ll(-500, 3000), ll(6500, 3000)] } };

/** A fake worker that runs the real engine in the same thread, answering on the next turn. */
function fakeWorker(): TurbineWorkerLike & { sent: TurbineRequest[] } {
  const w: TurbineWorkerLike & { sent: TurbineRequest[] } = {
    sent: [],
    onmessage: null,
    postMessage(message: TurbineRequest) {
      w.sent.push(message);
      setTimeout(() => engine.handle(message), 0);
    },
    terminate() {},
  };
  const engine = createTurbineEngine((reply: TurbineReply) => w.onmessage?.({ data: reply } as MessageEvent<TurbineReply>));
  return w;
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Waits until a condition holds (the fake worker answers on later turns). */
async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await tick(5);
}

describe('rule shapes cache', () => {
  it('asks once per rule and reuses a box that covers the new one', async () => {
    const asked: [string, Bbox][] = [];
    const cache = new RuleSourceCache(async (key, box) => {
      asked.push([key, box]);
      return { version: 'land-rules-test', features: key === 'roads' ? [road] : [] };
    });
    const rules = defaultRules();
    const got: Record<string, number> = {};
    await loadRuleSources(cache, boundary, rules, (key, f) => (got[key] = f.length));
    expect(Object.keys(got).sort()).toEqual(['airports', 'brolgaFlocking', 'brolgaGoldenPlains', 'brolgaWillatook', 'roads', 'transmission', 'watercourses', 'wetlands']);
    expect(got.roads).toBe(1);
    expect(asked).toHaveLength(8);
    await loadRuleSources(cache, boundary, { ...rules, roads: { on: true, m: 250 } }, () => undefined);
    expect(asked).toHaveLength(8); // 250 m still within the 1 km the first box covered
    await loadRuleSources(cache, boundary, { ...rules, roads: { on: true, m: 3000 } }, () => undefined);
    expect(asked.map(([k]) => k).slice(8)).toEqual(['roads']);
    expect(cache.version).toBe('land-rules-test');
    expect(cache.known('roads', ruleBox(boundary, rules, 'roads')!)).toEqual([road]);
  });
});

describe('worker protocol and client', () => {
  const rules = { ...defaultRules(), wetlands: { on: false, m: 50 }, watercourses: { on: false, m: 100 }, transmission: { on: false, m: 300 }, airports: { on: false, m: 5000 } };
  const sources = { roads: [road], wetlands: [], watercourses: [], transmission: [], airports: [], brolgaGoldenPlains: [], brolgaWillatook: [], brolgaFlocking: [] };
  const wind = { fromDeg: 270, source: 'manual' as const };

  it('works the land out, keeps only the newest answer, and answers "why"', async () => {
    const client = new TurbineEngineClient(fakeWorker());
    const lands: LandSummary[] = [];
    client.onLand = (land) => lands.push(land);
    client.updateLand({ boundary, rules, sources, dwellingCircles: [], keepOuts: [] });
    client.updateLand({ boundary, rules: { ...rules, roads: { on: true, m: 300 } }, sources, dwellingCircles: [], keepOuts: [] });
    client.updateLand({ boundary, rules: { ...rules, roads: { on: true, m: 400 } }, sources, dwellingCircles: [], keepOuts: [] });
    await until(() => !client.landPending);
    expect(lands).toHaveLength(1); // the first answer was out of date when it came; only the newest is delivered
    expect(lands[0]!.availableHa).toBeCloseTo(3600 - 480, 0); // 6 km × 800 m
    expect(lands[0]!.exclusions.roads?.type).toBe('MultiPolygon');
    const [lon, lat] = ll(3000, 3100);
    expect(await client.why(lon!, lat!)).toEqual([{ key: 'roads', label: 'Within 400 m of a road' }]);
    expect(client.landPending).toBe(false);
  });

  it('keeps problems up to date with the turbines and the land', async () => {
    const client = new TurbineEngineClient(fakeWorker());
    let problems: string[] = [];
    client.onProblems = (p) => (problems = p.map((x) => `${x.turbineId} ${x.kind}`));
    client.onLand = (_land, p) => p && (problems = p.map((x) => `${x.turbineId} ${x.kind}`));
    const [a, b] = [ll(1000, 3100), ll(1000, 1000)];
    const turbines: StoredTurbine[] = [{ id: 'T001', lon: a[0]!, lat: a[1]!, kept: false }, { id: 'T002', lon: b[0]!, lat: b[1]!, kept: false }];
    client.setTurbines({ turbines, model: DEFAULT_TURBINE, wind });
    client.updateLand({ boundary, rules, sources, dwellingCircles: [], keepOuts: [] });
    await until(() => !client.landPending && problems.length > 0);
    expect(problems).toEqual(['T001 excluded']);
  });

  it('generates with progress, keeps kept turbines, and can be cancelled', { timeout: 60_000 }, async () => {
    const client = new TurbineEngineClient(fakeWorker());
    client.updateLand({ boundary, rules, sources, dwellingCircles: [], keepOuts: [] });
    const [k] = [ll(500, 500)];
    const kept: StoredTurbine = { id: 'T009', lon: k[0]!, lat: k[1]!, kept: true };
    const seen: number[] = [];
    const { result, problems } = await client.generate({ turbines: [kept], model: DEFAULT_TURBINE, wind }, (p) => seen.push(p.fraction));
    expect(result.turbines[0]).toEqual(kept);
    expect(result.turbines.length).toBeGreaterThan(10);
    expect(problems.map((p) => p.message)).toEqual([]);
    expect(seen.at(-1)).toBe(1);
    const run = client.generate({ turbines: [], model: DEFAULT_TURBINE, wind });
    client.cancel();
    await expect(run).rejects.toBeInstanceOf(GenerationCancelled);
    expect(client.generating).toBe(false);
  });
});

describe('turbine view', () => {
  const version = {
    version: 4,
    settings: { gapJoinM: 30, turbine: { ...DEFAULT_TURBINE, ratingMw: 6.2, rotorM: 162 }, rules: { roads: { on: false, m: 200 } } },
    turbines: [
      { id: 'T001', lon: 142.1, lat: -37.7, kept: false, by: 'migrated', at: 'x' },
      { id: 'T002', lon: 142.11, lat: -37.7, kept: true },
    ],
    keepOuts: [],
  };

  it('reads a version and shows the headline and machine line', () => {
    const view = viewFromVersion('aoi-1', 'var-1', version);
    expect(view.basedOn).toBe(4);
    expect(view.settings.rules.roads).toEqual({ on: false, m: 200 });
    expect(headline({ ...view, problems: [{ turbineId: 'T001', kind: 'excluded', message: '' }, { turbineId: 'T001', kind: 'too-close', message: '' }] }).text).toBe(
      '2 turbines · 12.4 MW · 1 problem',
    );
    expect(machineLine(view.settings.turbine)).toBe('Turbine: 6.2 MW · 162 m rotor · 150 m hub');
  });

  it('rolls up the rules in force and the ones present but off', () => {
    const view = viewFromVersion('aoi-1', 'var-1', version);
    const summary: LandSummary = {
      boundaryHa: 100,
      availableHa: 50,
      available: null,
      waitingFor: ['wetlands'],
      exclusions: {},
      ms: 1,
      recomputed: [],
      rules: [
        { key: 'dwellings', on: true, m: 0, loaded: true, present: true, excludedHa: 30, label: 'Within 0 m of a house' },
        { key: 'roads', on: false, m: 200, loaded: true, present: true, excludedHa: null, label: 'Within 200 m of a road' },
        { key: 'brolgaWillatook', on: false, m: 0, loaded: true, present: false, excludedHa: null, label: 'Published Brolga area (Willatook 2026)' },
        { key: 'brolgaGoldenPlains', on: false, m: 0, loaded: true, present: true, excludedHa: null, label: 'Published Brolga area (Golden Plains 2023)' },
      ],
    };
    const rows = rollUp({ settings: view.settings, land: { status: 'ready', message: null, summary } });
    expect(rows.map((r) => `${r.key}${r.on ? '' : ' (off)'}${r.loading ? ' …' : ''}`)).toEqual([
      'dwellings',
      'wetlands …',
      'watercourses',
      'transmission',
      'roads (off)',
      'airports',
      'keepOuts',
      'brolgaGoldenPlains', // not in the save: on by default (owner, 30 Nov 2026)
    ]);
    expect(rows[0]!.excludedHa).toBe(30);
    expect(rows.find((r) => r.key === 'transmission')!.section).toBe('grid');
  });

  it('edits: hand-placed and moved turbines are kept; release; remove; keep-outs; rules', () => {
    const view = viewFromVersion('aoi-1', 'var-1', version);
    const added = addTurbine(view.turbines, 142.2, -37.71);
    expect(added.at(-1)).toEqual({ id: 'T003', lon: 142.2, lat: -37.71, kept: true });
    expect(moveTurbine(view.turbines, 'T001', 142.3, -37.7)[0]).toEqual({ id: 'T001', lon: 142.3, lat: -37.7, kept: true });
    expect(setKept(view.turbines, ['T002'], false)[1]!.kept).toBe(false);
    expect(removeTurbines(view.turbines, ['T001']).map((t) => t.id)).toEqual(['T002']);
    expect(addKeepOut([], { type: 'Polygon', coordinates: [] }, 'ko-1')).toEqual([{ id: 'ko-1', geometry: { type: 'Polygon', coordinates: [] }, note: '' }]);
    expect(setRule(view.settings.rules, 'roads', { on: true }).roads).toEqual({ on: true, m: 200 });
    expect(setRule(view.settings.rules, 'keepOuts', { on: false }).keepOuts).toEqual({ on: false });
  });

  it('builds the save body with only the settings that changed', () => {
    const view = viewFromVersion('aoi-1', 'var-1', version);
    expect(hasChanges(view)).toBe(false);
    const moved = { ...view, turbines: moveTurbine(view.turbines, 'T001', 142.3, -37.7) };
    expect(hasChanges(moved)).toBe(true);
    expect(saveBody(moved, 'Edit turbines')).toEqual({
      basedOn: 4,
      label: 'Edit turbines',
      turbines: [
        { id: 'T001', lon: 142.3, lat: -37.7, kept: true },
        { id: 'T002', lon: 142.11, lat: -37.7, kept: true },
      ],
      keepOuts: [],
    });
    const ruled = { ...view, settings: { ...view.settings, rules: setRule(view.settings.rules, 'roads', { on: true }) } };
    expect(Object.keys((saveBody(ruled, 'Land rules').settings as object) ?? {})).toEqual(['rules']);
    expect(landInput(boundary, view, {}, []).rules).toBe(view.settings.rules);
  });
});
