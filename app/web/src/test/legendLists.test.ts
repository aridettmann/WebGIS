// The map legend's lists (owner, 23 Nov 2026): bird and bat species under the two concern levels, category rows in
// AOI order with the ones not on the AOI folded, and tick boxes with all / none written into one hidden-categories list.
import { beforeEach, describe, expect, it } from 'vitest';
import { faunaLegendLevels, faunaLevelHeading, faunaSlideLevels } from '@webgis/geometry/reference';
import { computeLegend, type LegendSection } from '../legend/legend';
import { orderForAoi, othersWords } from '../legend/aoiOrder';
import { SPECIES, rowShown, setGroup, setLayer, toggleRow } from '../legend/categoryTicks';
import { HIDE } from '../legend/communities';
import { faunaLegendActions, faunaLegendFor, useFaunaView } from '../reference/faunaLegend';
import { picksOf, useFaunaPicks } from '../reference/faunaPicks';
import { actions, useStore, type OpenAoi } from '../state/store';
import * as V from '../state/view';
import { catalog } from './fixtures';

const rows = [
  { key: 'a', name: 'Little Eagle', rank: 0, records: 3 },
  { key: 'b', name: 'Southern Bent-wing Bat', rank: 0, records: 9 },
  { key: 'c', name: 'Brown Quail', rank: 1, records: 2 },
  { key: 'd', name: 'Nobody', rank: 1, records: 0 },
];

describe('bird and bat species in the legend', () => {
  it('lists each level, most records first, with its count; bats keep the ring; a level with none says so', () => {
    const levels = faunaLegendLevels(rows);
    expect(levels.map((l) => [l.label, l.rows.map((r) => r.key)])).toEqual([
      ['Probable concern', ['b', 'a']],
      ['Precautionary concern', ['c']],
    ]);
    expect(levels[0]!.rows[0]!.bat).toBe(true);
    expect(faunaLevelHeading(levels[0]!, 'within 5 km')).toBe('Probable concern · 2 species within 5 km');
    expect(faunaLevelHeading(faunaLegendLevels(rows.slice(0, 2))[1]!, 'within 5 km')).toBe('Precautionary concern · none within 5 km');
  });

  it('uses the AOI list inside an AOI and the view counts on the home map', () => {
    const view = [{ key: 'z', name: 'Grey Goshawk', rank: 1, records: 40 }];
    expect(faunaLegendFor(true, rows, view)![0]!.rows).toHaveLength(2);
    expect(faunaLegendFor(false, rows, view)![1]!.rows.map((r) => r.key)).toEqual(['z']);
    expect(faunaLegendFor(false, rows, null)).toBeNull();
  });

  it('keeps a slide readable: at most 8 a level and how many more', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ key: `s${i}`, name: `Species ${i}`, rank: 0, records: 20 - i }));
    const [p] = faunaSlideLevels(faunaLegendLevels(many));
    expect(p!.rows).toHaveLength(8);
    expect(p!.more).toBe(3);
  });

  it('a click ticks the species as a pick inside an AOI, and keeps it lit on the home map', () => {
    const open = { id: 'aoi-x', variationId: 'v1', sections: ['birds'], focus: 'birds', version: { settings: {} } } as unknown as OpenAoi;
    useStore.setState({ openAoi: open });
    faunaLegendActions.click('a', 'Little Eagle', true);
    expect(picksOf(open)).toEqual(['a']);
    expect(useFaunaPicks.getState().names.a).toBe('Little Eagle');
    faunaLegendActions.click('a', 'Little Eagle', true);
    expect(picksOf(open)).toEqual([]);
    useStore.setState({ openAoi: null });
    faunaLegendActions.click('a', 'Little Eagle', false);
    expect(useFaunaView.getState().pinned).toBe('a');
    expect(useStore.getState().legendHover?.filter).toBeTruthy();
    faunaLegendActions.click('a', 'Little Eagle', false);
    expect(useFaunaView.getState().pinned).toBeNull();
  });
});

const section = (rs: LegendSection['rows']): LegendSection => ({ layerId: 'zones', name: 'Zones', swatch: 'area', detailed: true, rows: rs });

describe('category legends inside an AOI', () => {
  it('orders by area on the AOI with the amount, and folds what is not on it', () => {
    const s = orderForAoi(
      section([
        { key: 'k1', layerId: 'zones', label: 'Farming', color: '#1', value: 'FZ' },
        { key: 'k2', layerId: 'zones', label: 'Industrial', color: '#2', value: 'IN' },
        { key: 'k3', layerId: 'zones', label: 'Public use', color: '#3', value: 'PU' },
      ]),
      { byValue: new Map([['IN', 3.25], ['FZ', 1240]]) },
    );
    expect(s.rows.map((r) => r.label)).toEqual(['Farming · 1,240 ha', 'Industrial · 3.3 ha']);
    expect(s.others.map((r) => r.value)).toEqual(['PU']);
    expect(othersWords(s.others.length)).toBe('+ 1 other not on this AOI');
  });

  it('native vegetation keeps the conservation-status headings in order, with totals; Endangered always shows', () => {
    const c = (key: string, status: string, label: string): LegendSection['rows'][number] => ({ key, layerId: 'veg', label, color: '#0', value: HIDE + key, group: status, groupValue: status });
    const s = orderForAoi(
      section([c('1|x', 'Least Concern', 'Big LC'), c('2|x', 'Vulnerable', 'Small V'), c('3|x', 'Vulnerable', 'Big V'), c('4|x', 'Endangered', 'Gone')]),
      { byValue: new Map(), byCommunity: new Map([['1|x', 500], ['2|x', 2], ['3|x', 40]]) },
      true,
    );
    expect(s.rows.map((r) => [r.group, r.label])).toEqual([
      ['Vulnerable · 42 ha', 'Big V · 40 ha'],
      ['Vulnerable · 42 ha', 'Small V · 2 ha'],
      ['Least Concern · 500 ha', 'Big LC · 500 ha'],
    ]);
    expect(s.emptyHeadings).toEqual(['Endangered · none on this AOI']);
    expect(s.others.map((r) => r.label)).toEqual(['Gone']);
  });
});

describe('legend tick boxes', () => {
  it('all / none per heading touches only that heading', () => {
    const rowsP = ['sp:a', 'sp:b'];
    let hidden = setGroup([], 'Probable concern', rowsP, false);
    expect(rowShown(hidden, 'sp:a', 'Probable concern')).toBe(false);
    expect(rowShown(hidden, 'sp:c', 'Precautionary concern')).toBe(true);
    // "none" then tick one: only that one shows under the heading.
    hidden = toggleRow(hidden, 'sp:b', 'Probable concern', rowsP);
    expect(rowShown(hidden, 'sp:b', 'Probable concern')).toBe(true);
    expect(rowShown(hidden, 'sp:a', 'Probable concern')).toBe(false);
    hidden = setGroup(hidden, 'Probable concern', rowsP, true);
    expect(hidden).toEqual([]);
    expect(setLayer(['x', HIDE + 'k'], ['x', 'y'], false)).toEqual(['x', 'y']);
    expect(setLayer(['x', HIDE + 'k', SPECIES + 'a'], ['x', 'y'], true)).toEqual([]);
  });

  beforeEach(() => useStore.setState({ catalog, view: V.emptyView() }));

  it('the legend and the layer list share one hidden-categories list', () => {
    const layer = catalog.layers.find((l) => l.id === 'lines')!;
    const hidden = toggleRow([], 66, undefined, []);
    actions.setHiddenCategories('lines', hidden);
    const r = V.resolveLayer(layer, useStore.getState().view);
    expect(r.hiddenCategories).toEqual([66]);
    const legend = computeLegend([r], { lines: [66, 220] });
    expect(legend[0]!.rows.map((x) => [x.value, !!x.off])).toEqual([[66, true], [220, false]]);
  });
});
