// Hovering an available land constraint ("Houses · 2,189 ha"; owner, 30 Nov 2026): the legend's sub-rows (keys
// "tb-limit-<rule>", as LegendPanel prefixes the Turbines rows) and the Turbines section's list share one hovered
// constraint (store.legendHover); it lights that rule's land on the map, fades the others, and marks the legend row.
import { afterEach, describe, expect, it } from 'vitest';
import type { FilterSpecification } from 'maplibre-gl';
import type { LandRuleKey } from '@webgis/geometry/rules';
import { aoiRowHighlight, aoiRowHighlightOf, hoveredAoiRow, limitHighlight, limitRuleOf } from '../legend/aoiHighlight';
import { constraintHoverLayers } from '../map/highlightLayers';
import { LIMIT_COLORS, TB_LAND, turbineLegend } from '../turbines/turbineMap';
import { actions, useStore } from '../state/store';

const legendRows = (limits: { key: LandRuleKey; label: string }[]) =>
  turbineLegend(true, [], { turbines: 3, kept: 0, problems: 0, keepOuts: 0, land: true, limits, existing: [] }).map((r) => ({ ...r, key: `tb-${r.key}` }));

describe('constraint key -> legend row and map highlight', () => {
  it('reads the rule from the legend key, with or without the Turbines prefix', () => {
    expect(limitRuleOf('tb-limit-airports')).toBe('airports');
    expect(limitRuleOf('limit-dwellings')).toBe('dwellings');
    expect(limitRuleOf('tb-limits')).toBeNull();
    expect(limitRuleOf('tb-free')).toBeNull();
    expect(limitRuleOf('wl-setbacks')).toBeNull();
  });

  it('every constraint the legend can list lights the same area as the section list (the legend prefix once lit nothing)', () => {
    for (const rule of Object.keys(LIMIT_COLORS) as LandRuleKey[]) {
      const h = aoiRowHighlight(`tb-limit-${rule}`);
      expect(h).toEqual(limitHighlight(rule));
      expect(h).toMatchObject({ layerId: `aoi-row:limit-${rule}`, source: TB_LAND, area: true });
    }
  });

  it('the legend sub-rows each find their constraint', () => {
    const rows = legendRows([
      { key: 'airports', label: 'Airports · 4,451 ha' },
      { key: 'dwellings', label: 'Houses · 3,767 ha' },
      { key: 'edge', label: 'Edge of the site · 805 ha' },
    ]);
    const lit = rows.filter((r) => aoiRowHighlightOf(r)?.area).map((r) => r.key);
    expect(lit).toEqual(['tb-limit-airports', 'tb-limit-dwellings', 'tb-limit-edge']);
    // The heading row and the other Turbines rows light nothing of their own.
    expect(aoiRowHighlightOf(rows.find((r) => r.key === 'tb-limits')!)).toBeNull();
  });
});

describe('one hovered constraint', () => {
  afterEach(() => useStore.setState({ openAoi: null, legendHover: null }));
  const rows = legendRows([
    { key: 'airports', label: 'Airports · 4,451 ha' },
    { key: 'dwellings', label: 'Houses · 3,767 ha' },
  ]);

  it('hovering the section list marks the legend row; leaving clears it', () => {
    actions.setLegendHover(limitHighlight('dwellings'));
    expect(hoveredAoiRow(rows, useStore.getState().legendHover)).toBe('tb-limit-dwellings');
    actions.setLegendHover(limitHighlight('airports'));
    expect(hoveredAoiRow(rows, useStore.getState().legendHover)).toBe('tb-limit-airports');
    actions.setLegendHover(null);
    expect(hoveredAoiRow(rows, useStore.getState().legendHover)).toBeNull();
  });

  it('hovering the legend row is the same state as hovering the list', () => {
    const fromLegend = aoiRowHighlightOf(rows.find((r) => r.key === 'tb-limit-airports')!);
    expect(fromLegend?.layerId).toBe(limitHighlight('airports').layerId);
    actions.setLegendHover(fromLegend);
    expect(hoveredAoiRow(rows, useStore.getState().legendHover)).toBe('tb-limit-airports');
  });

  it('a constraint not in the legend (unticked) or a catalogue layer marks no row', () => {
    expect(hoveredAoiRow(rows, limitHighlight('roads'))).toBeNull();
    expect(hoveredAoiRow(rows, { layerId: 'planning-overlays', value: 'BMO' })).toBeNull();
  });

  it('opening another AOI drops the hovered constraint', () => {
    useStore.setState({ openAoi: { id: 'a1' } as never });
    actions.setLegendHover(limitHighlight('dwellings'));
    useStore.setState({ openAoi: { id: 'a2' } as never });
    expect(useStore.getState().legendHover).toBeNull();
  });
});

describe('map layers for a hovered constraint', () => {
  const feature = limitHighlight('dwellings').filter!;
  const shown: FilterSpecification = ['all', ['==', ['get', 'kind'], 'excluded'], ['!', ['in', ['get', 'rule'], ['literal', ['roads']]]]];

  it('fades the other shown constraints and washes this one yellow', () => {
    const [dim, fill] = constraintHoverLayers('overlay:legendhover', '#ffd400', TB_LAND, feature, shown);
    expect(dim).toMatchObject({ id: 'overlay:legendhover-dim', type: 'fill', source: TB_LAND, filter: ['all', shown, ['!', feature]] });
    expect(fill).toMatchObject({ id: 'overlay:legendhover-fill', type: 'fill', source: TB_LAND, paint: { 'fill-color': '#ffd400' } });
    expect(JSON.stringify(fill)).toContain(JSON.stringify(feature));
  });

  it('nothing to fade while the constraints layer is off', () => {
    expect(constraintHoverLayers('overlay:legendhover', '#ffd400', TB_LAND, feature, null).map((l) => l.id)).toEqual(['overlay:legendhover-fill']);
  });
});
