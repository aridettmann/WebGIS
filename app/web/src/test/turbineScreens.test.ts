// Turbines screens (pure parts): words, legend rows, map data, and the cheap spacing check while dragging.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TURBINE, DEFAULT_WIND, type StoredTurbine, type TurbineProblem } from '@webgis/geometry/turbines';
import { neighbours, spacingProblem } from '../turbines/turbineInteraction';
import { dragCollection, ellipseCollection, landCollection, sketchCollection, turbineCollection, turbineLegend, LIMIT_COLORS, turbineLowerEntries } from '../turbines/turbineMap';
import { aoiRowHighlight, limitHighlight } from '../legend/aoiHighlight';
import { freeLandText, headlineText, problemList, problemsText, whyWords } from '../turbines/turbineUi';

const t = (id: string, lon: number, lat = -37.8, kept = false): StoredTurbine => ({ id, lon, lat, kept });

describe('words', () => {
  it('headline leaves out "no problems"', () => {
    expect(headlineText(49, 333.2, 2)).toBe('49 turbines · 333 MW · 2 problems');
    expect(headlineText(1, 6.8, 0)).toBe('1 turbine · 6.8 MW');
    expect(problemsText(1)).toBe('1 problem');
    expect(problemsText(0)).toBe('');
  });
  it('free land in whole hectares', () => {
    expect(freeLandText(4917.4, 15576.6)).toBe('Free land: 4,917 of 15,577 ha');
  });
  it('problems grouped by turbine, each message once', () => {
    const p = (turbineId: string, message: string): TurbineProblem => ({ turbineId, kind: 'too-close', message });
    expect(problemList([p('T001', 'a'), p('T002', 'b'), p('T001', 'a'), p('T001', 'c')])).toEqual([
      { id: 'T001', messages: ['a', 'c'] },
      { id: 'T002', messages: ['b'] },
    ]);
  });
  it('why-card words, each rule once', () => {
    expect(whyWords([{ key: 'roads', label: 'Within 200 m of a road' }, { key: 'roads', label: 'Within 200 m of a road' }, { key: 'keepOuts', label: 'Keep-out area' }])).toEqual(['Within 200 m of a road', 'Keep-out area']);
  });
});

describe('legend rows', () => {
  it('only with Turbines on; kept and problem rings listed when present; switches on the six rows', () => {
    expect(turbineLegend(false, [], { turbines: 3, kept: 1, problems: 1, keepOuts: 1, land: true })).toEqual([]);
    const rows = turbineLegend(true, ['excluded', 'ellipses', 'limits'], { turbines: 3, kept: 1, problems: 1, keepOuts: 1, land: true });
    expect(rows.map((r) => [r.key, r.switchable, r.hidden])).toEqual([
      ['turbines', true, false],
      ['kept', false, false],
      ['problem', false, false],
      ['free', true, false],
      ['excluded', true, true],
      ['limits', true, true],
      ['keepOuts', true, false],
      ['ellipses', true, true],
    ]);
    expect(turbineLegend(true, [], { turbines: 0, kept: 0, problems: 0, keepOuts: 0, land: true }).map((r) => r.key)).toEqual(['free', 'excluded', 'limits']);
    // With the constraints shown, each has its own row and colour; one unticked is filtered out on the map.
    const limits = [{ key: 'dwellings' as const, label: 'Houses · 3,507 ha' }, { key: 'roads' as const, label: 'Roads · 12 ha' }];
    const shown = turbineLegend(true, [], { turbines: 0, kept: 0, problems: 0, keepOuts: 0, land: true, limits }).filter((r) => r.key.startsWith('limit-'));
    expect(shown.map((r) => r.label)).toEqual(['Houses · 3,507 ha', 'Roads · 12 ha']);
    expect(new Set(shown.map((r) => r.color)).size).toBe(2);
    expect(new Set(Object.values(LIMIT_COLORS)).size).toBeGreaterThan(13);
    const land = turbineLowerEntries({ on: true, hidden: ['free', 'excluded'], limitsHidden: ['roads'], dragging: false, drawing: false }).find((e) => e.id === 'aoi-turbine-land')!;
    expect(land.shown).toBe(true);
    expect(JSON.stringify(land.specs.find((x) => x.id === 'aoi-turbine-land::limit-fill'))).toContain('["literal",["roads"]]');
  });
});

describe('hovering a land constraint', () => {
  it('lights the excluded land of that rule as a whole area, from the legend row and the section list (owner, 30 Nov 2026)', () => {
    const h = aoiRowHighlight('limit-brolgaFlocking');
    expect(h).toEqual({
      layerId: 'aoi-row:limit-brolgaFlocking',
      source: 'aoi-turbine-land',
      filter: ['all', ['==', ['get', 'kind'], 'excluded'], ['==', ['get', 'rule'], 'brolgaFlocking']],
      area: true,
    });
    expect(limitHighlight('brolgaFlocking')).toEqual(h);
    // The filter picks out exactly the feature landCollection makes for that rule.
    const square = { type: 'MultiPolygon' as const, coordinates: [[[[142, -37.8], [142.01, -37.8], [142.01, -37.79], [142, -37.8]]]] };
    const fc = landCollection({ boundaryHa: 1, availableHa: 1, available: square, rules: [], waitingFor: [], exclusions: { dwellings: square, roads: square }, ms: 0, recomputed: [] });
    const roads = aoiRowHighlight('limit-roads')!;
    const rule = (roads.filter as unknown[])[2] as [string, [string, string], string];
    expect(fc.features.filter((f) => f.properties!.kind === 'excluded' && f.properties!.rule === rule[2]).length).toBe(1);
    // Other rows keep their outline-only look.
    expect(aoiRowHighlight('wl-setbacks')?.area).toBeUndefined();
    expect(aoiRowHighlight('limits')).toBeNull();
  });
});

describe('map data', () => {
  it('turbine points carry kept, problem, selected and current', () => {
    const fc = turbineCollection([t('T001', 142, -37.8, true), t('T002', 142.01)], new Set(['T002']), ['T001'], 'T002');
    expect(fc.features.map((f) => f.properties)).toEqual([
      { id: 'T001', kept: true, problem: false, sel: true, cur: false },
      { id: 'T002', kept: false, problem: true, sel: false, cur: true },
    ]);
  });
  it('free land and each excluded rule', () => {
    const square = { type: 'MultiPolygon' as const, coordinates: [[[[142, -37.8], [142.01, -37.8], [142.01, -37.79], [142, -37.8]]]] };
    const fc = landCollection({ boundaryHa: 1, availableHa: 1, available: square, rules: [], waitingFor: [], exclusions: { roads: square, wetlands: null }, ms: 0, recomputed: [] });
    expect(fc.features.map((f) => f.properties)).toEqual([{ kind: 'free' }, { kind: 'excluded', rule: 'roads' }]);
    expect(landCollection(null).features).toEqual([]);
  });
  it('ellipses, the dragged turbine and the keep-out sketch', () => {
    expect(ellipseCollection([t('T001', 142)], DEFAULT_TURBINE, DEFAULT_WIND).features).toHaveLength(1);
    const drag = dragCollection({ lon: 142, lat: -37.8 }, true, [t('T002', 142.02)], DEFAULT_TURBINE, DEFAULT_WIND);
    expect(drag.features.map((f) => f.properties)).toEqual([
      { kind: 'ellipse', bad: false },
      { kind: 'ellipse', bad: true },
      { kind: 'marker', bad: true },
    ]);
    expect(sketchCollection(null, null).features).toEqual([]);
    expect(sketchCollection([[142, -37.8], [142.01, -37.8]], [142.01, -37.79]).features.map((f) => f.properties!.kind)).toEqual(['fill', 'line', 'vertex', 'vertex']);
  });
});

describe('dragging a turbine', () => {
  it('neighbours within reach, without itself', () => {
    const list = [t('T001', 142), t('T002', 142.01), t('T003', 142.2)];
    expect(neighbours(list, 142, -37.8, 2000, 'T001').map((x) => x.id)).toEqual(['T002']);
  });
  it('a spot too close to a neighbour, or inside its spacing, is a problem; far enough is not', () => {
    // Default model: 175 m rotor -> 1,400 m along the wind, 525 m across; minimum 300 m.
    const near = [t('T002', 142)];
    expect(spacingProblem('T001', 142.002, -37.8, near, DEFAULT_TURBINE, DEFAULT_WIND)).toBe(true); // about 176 m
    expect(spacingProblem('T001', 142.05, -37.8, near, DEFAULT_TURBINE, DEFAULT_WIND)).toBe(false); // about 4.4 km
  });
});
