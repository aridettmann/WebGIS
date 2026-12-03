// Existing wind farms' turbines near the AOI (owner, 30 Nov 2026): which RenewMap points count, the size of each
// one's spacing ellipse (own rotor, else the AOI's model), their muted map layers and legend rows, and the loader.
// Synthetic AOI near Hamilton.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { DEFAULT_TURBINE, DEFAULT_WIND, spacingEllipse } from '@webgis/geometry/turbines';
import { defaultRules } from '@webgis/geometry/rules';
import { EXISTING_SEARCH_M, existingModel, existingNear, existingSizeWords, existingSummaries, existingWords, rotorOf, stageOf, type ExistingTurbine } from '../turbines/existingTurbines';
import { existingKey, setExistingFetch, syncExisting } from '../turbines/existingTurbineLoader';
import { TURBINE_COLORS, ellipseCollection, turbineLegend, turbineLowerEntries } from '../turbines/turbineMap';
import { viewFromVersion } from '../turbines/turbineState';
import { useTurbineUi } from '../turbines/turbineUi';
import { useStore } from '../state/store';

const E0 = 600_000;
const N0 = 5_820_000;
const ll = (x: number, y: number): number[] => fromMga(E0 + x, N0 + y);
const boundary = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(6000, 0), ll(6000, 6000), ll(0, 6000), ll(0, 0)]] };
const point = (id: string, x: number, y: number, status: string, rotor: string | null = '66') => ({
  id: `wind-turbines:${id}`,
  g: { type: 'Point', coordinates: ll(x, y) },
  a: { project_name: `${status} Wind Farm`, project_status: status, rotor_diam: rotor },
});
const features = [
  point('1', 3000, 3000, 'Operating'), // inside the AOI
  point('2', 6000 + 5000, 3000, 'Operating'), // 5 km out
  point('3', 6000 + 15000, 3000, 'Operating'), // 15 km out: left out
  point('4', 3000, -1000, 'Development'), // not built: left out
  point('5', 3000, -2000, 'Construction', null), // being built, no rotor in the data
  point('6', 3000, -3000, 'Abandoned'),
];

describe('which existing turbines count', () => {
  it('operating and being built, by RenewMap status', () => {
    expect(stageOf('Operating')).toBe('operating');
    expect(stageOf(' operational ')).toBe('operating');
    expect(stageOf('Construction')).toBe('building');
    expect(stageOf('Commissioning')).toBe('building');
    expect(stageOf('Development')).toBeNull();
    expect(stageOf('Abandoned')).toBeNull();
    expect(stageOf(null)).toBeNull();
  });
  it('rotor diameters read from text, implausible ones dropped', () => {
    expect(rotorOf('162')).toBe(162);
    expect(rotorOf(66)).toBe(66);
    expect(rotorOf('')).toBeNull();
    expect(rotorOf(null)).toBeNull();
    expect(rotorOf('0')).toBeNull();
    expect(rotorOf('n/a')).toBeNull();
  });
  it('within 10 km of the boundary, inside included', () => {
    const list = existingNear(boundary, features);
    expect(list.map((t) => [t.id, t.stage, t.rotorM])).toEqual([
      ['wind-turbines:1', 'operating', 66],
      ['wind-turbines:2', 'operating', 66],
      ['wind-turbines:5', 'building', null],
    ]);
    expect(existingNear(boundary, features, 1000).map((t) => t.id)).toEqual(['wind-turbines:1']);
    expect(EXISTING_SEARCH_M).toBe(10_000);
  });
});

describe('ellipse size', () => {
  const own: ExistingTurbine = { id: 'x1', lon: ll(3000, 3000)[0]!, lat: ll(3000, 3000)[1]!, project: 'Toora', stage: 'operating', rotorM: 66 };
  const none: ExistingTurbine = { ...own, id: 'x2', rotorM: null, stage: 'building' };
  it("the turbine's own rotor (8 and 3 diameters, at least the AOI's minimum), else the AOI's model", () => {
    expect(existingModel(own, DEFAULT_TURBINE)).toEqual({ ...DEFAULT_TURBINE, rotorM: 66, spacing: { alongM: 8 * 66, acrossM: 3 * 66 } });
    expect(existingModel(none, DEFAULT_TURBINE)).toEqual({ ...DEFAULT_TURBINE, spacing: { alongM: 8 * 175, acrossM: 3 * 175 } });
    // The AOI's spacing by hand is for its own turbines; existing ones follow the rule's diameters.
    const byHand = { ...DEFAULT_TURBINE, spacing: { alongM: 1000, acrossM: 400 } };
    expect(existingModel(none, byHand, { alongD: 10, acrossD: 4 })).toEqual({ ...DEFAULT_TURBINE, spacing: { alongM: 1750, acrossM: 700 } });
  });
  it('existing ellipses join the proposed ones, marked by stage', () => {
    const fc = ellipseCollection([{ id: 'T001', lon: 142, lat: -37.8, kept: false }], DEFAULT_TURBINE, DEFAULT_WIND, [own, none]);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { id: 'x1', stage: 'operating', project: 'Toora' },
      { id: 'x2', stage: 'building', project: 'Toora' },
      { id: 'T001' },
    ]);
    expect(fc.features[0]!.geometry).toEqual(spacingEllipse(own.lon, own.lat, { ...DEFAULT_TURBINE, rotorM: 66, spacing: null }, DEFAULT_WIND, 64));
    expect(fc.features[1]!.geometry).toEqual(spacingEllipse(none.lon, none.lat, DEFAULT_TURBINE, DEFAULT_WIND, 64));
    // The rule's size draws them: 12 x 5 diameters of the 66 m rotor.
    const rules = { ...defaultRules(), existingTurbines: { on: true, alongD: 12, acrossD: 5, building: false } };
    const sized = ellipseCollection([], DEFAULT_TURBINE, DEFAULT_WIND, [own, none], rules);
    expect(sized.features[0]!.geometry).toEqual(spacingEllipse(own.lon, own.lat, { ...DEFAULT_TURBINE, rotorM: 66, spacing: { alongM: 792, acrossM: 330 } }, DEFAULT_WIND, 64));
    expect(sized.features).toHaveLength(2); // turbines being built are drawn even when they do not count
    expect(ellipseCollection([], DEFAULT_TURBINE, DEFAULT_WIND).features).toEqual([]);
  });
  it('legend detail says how they are sized', () => {
    const [op, b] = existingSummaries([own, none], DEFAULT_TURBINE, DEFAULT_WIND);
    expect(op!.detail).toContain("1 operating turbine within 10 km (Toora, RenewMap); sized from each turbine's own rotor (66 m");
    expect(b!.detail).toContain("1 turbine being built within 10 km (Toora, RenewMap); sized from this AOI's turbine rotor (175 m, 8 diameters along the wind and 3 across");
    const [, b2] = existingSummaries([own, none], DEFAULT_TURBINE, DEFAULT_WIND, { alongD: 10, acrossD: 4, building: false });
    expect(b2!.detail).toContain('10 diameters along the wind and 4 across');
    expect(b2!.detail).toContain('Not counted');
    expect(existingSizeWords(125, DEFAULT_TURBINE, { alongD: 8, acrossD: 3 })).toBe('≈ 1,000 m × 375 m for a 125 m rotor');
    expect(existingSizeWords(66, DEFAULT_TURBINE, { alongD: 8, acrossD: 3 })).toBe('≈ 528 m × 300 m for a 66 m rotor'); // the minimum
    expect(op!.detail).toContain('While “Existing turbines’ spacing” is on (What limits the land), no turbine is placed inside them');
    expect(existingWords({ status: 'ready', list: [own, none] })).toBe('Also drawn (white) around 1 operating and 1 being built wind farm turbines within 10 km.');
    expect(existingWords({ status: 'ready', list: [] })).toBe('No operating or being-built wind farm turbines within 10 km.');
  });
});

describe('map layers and legend', () => {
  it('muted dashed layers under the amber one, which leaves them out', () => {
    const e = turbineLowerEntries({ on: true, hidden: [], limitsHidden: [], dragging: false, drawing: false }).find((x) => x.id === 'aoi-turbine-ellipses')!;
    expect(e.specs.map((s) => s.id)).toEqual(['aoi-turbine-ellipses::casing', 'aoi-turbine-ellipses::existing-building', 'aoi-turbine-ellipses::existing', 'aoi-turbine-ellipses::line']);
    const [, building, operating, proposed] = e.specs as { filter: unknown; paint: Record<string, unknown> }[];
    expect(operating!.filter).toEqual(['==', ['get', 'stage'], 'operating']);
    expect(operating!.paint['line-color']).toBe(TURBINE_COLORS.existing);
    // Longer dashes and thicker lines than before (owner QA, 30 Nov 2026); the proposed ones solid.
    expect(operating!.paint['line-dasharray']).toEqual([5, 2.5]);
    expect(proposed!.paint['line-dasharray']).toBeUndefined();
    expect(building!.filter).toEqual(['==', ['get', 'stage'], 'building']);
    expect(proposed!.filter).toEqual(['!', ['has', 'stage']]);
  });
  it("an \"Existing turbines' spacing\" row while the ellipses are shown", () => {
    const existing = existingSummaries([{ id: 'x1', lon: 142, lat: -37.8, project: 'Toora', stage: 'operating', rotorM: 66 }], DEFAULT_TURBINE, DEFAULT_WIND);
    const present = { turbines: 2, kept: 0, problems: 0, keepOuts: 0, land: false, existing };
    const rows = turbineLegend(true, [], present);
    expect(rows.map((r) => r.key)).toEqual(['turbines', 'ellipses', 'existing-operating']);
    expect(rows[2]).toMatchObject({ label: "Existing turbines' spacing", color: TURBINE_COLORS.existing, swatch: 'line', switchable: false });
    expect(rows[2]!.detail).toContain('Toora');
    expect(turbineLegend(true, ['ellipses'], present).map((r) => r.key)).toEqual(['turbines', 'ellipses']);
  });
});

describe('loader', () => {
  it('reads the points near the open AOI into the working copy, ellipses shown or not (the land rule needs them)', async () => {
    const asked: string[] = [];
    setExistingFetch(async (bbox) => {
      asked.push(bbox);
      return features;
    });
    useTurbineUi.setState({ hidden: ['ellipses'] });
    useStore.setState({ openAoi: { id: 'aoi-1', variationId: 'v1', version: { version: 1, derived: { boundary } } } as never, turbines: viewFromVersion('aoi-1', 'v1', { version: 1 }) });
    syncExisting();
    expect(useStore.getState().turbines?.existing?.status).toBe('loading'); // ellipses off: read all the same
    await new Promise((r) => setTimeout(r, 0));
    const ex = useStore.getState().turbines!.existing!;
    expect(ex.status).toBe('ready');
    expect(ex.key).toBe(existingKey('aoi-1', boundary)!.key);
    expect(ex.list.map((t) => t.id)).toEqual(['wind-turbines:1', 'wind-turbines:2', 'wind-turbines:5']);
    // A reloaded working copy keeps the list; nothing is read again.
    useStore.setState({ turbines: viewFromVersion('aoi-1', 'v1', { version: 2 }, useStore.getState().turbines) });
    expect(useStore.getState().turbines?.existing).toBe(ex);
    expect(asked).toHaveLength(1);
    useStore.setState({ openAoi: null, turbines: null });
    useTurbineUi.setState({ hidden: ['excluded', 'ellipses', 'limits'] });
  });
});
