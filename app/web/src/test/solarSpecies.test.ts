// Solar species (VBA): records coloured by taxon group, older records dimmed, and the legend rows.
import { describe, expect, it } from 'vitest';
import { computeLegend } from '../legend/legend';
import { categoryFilter, layerSpecs } from '../map/layerSpecs';
import type { ResolvedLayer } from '../state/view';
import { layer } from './fixtures';

const GROUPS = ['Reptiles', 'Frogs', 'Insects', 'Ground mammals', 'Grassland and woodland birds'];
const solar = layer({
  id: 'solar-species-vba',
  name: 'Solar species (VBA)',
  kind: 'circle',
  style: {
    color: '#1f78b4',
    halo: '#ffffff',
    radius: 5,
    categories: { field: 'taxon_group', values: GROUPS.map((g, i) => ({ value: g, label: `${g} - ${i + 1} species`, color: `#00000${i}` })) },
    dim: { field: 'start_year', before: 1990, opacity: 0.35, label: 'Dimmed: record from before 1990 (or no year)' },
  },
});
const resolved = (opacity = 1, hiddenCategories: string[] = []): ResolvedLayer => ({ layer: solar, ticked: true, shown: true, opacity, color: '#1f78b4', hiddenCategories, groups: [] }) as unknown as ResolvedLayer;
const circle = (r: ResolvedLayer) => layerSpecs(r, null, undefined).find((s) => s.type === 'circle') as { paint: Record<string, unknown> };

describe('solar species layer', () => {
  it('draws records before 1990, and records with no year, at 35 percent of the layer opacity', () => {
    const expected = ['case', ['<', ['to-number', ['get', 'start_year'], 0], 1990], 0.35, 1];
    expect(circle(resolved()).paint['circle-opacity']).toEqual(expected);
    expect(circle(resolved()).paint['circle-stroke-opacity']).toEqual(expected);
    expect(circle(resolved(0.5)).paint['circle-opacity']).toEqual(['case', ['<', ['to-number', ['get', 'start_year'], 0], 1990], 0.175, 0.5]);
  });

  it('keeps a plain number opacity for layers with no dim setting', () => {
    const plain = { ...resolved(), layer: layer({ id: 'x', kind: 'circle', style: { color: '#123456' } }) } as ResolvedLayer;
    expect(circle(plain).paint['circle-opacity']).toBe(1);
  });

  it('lists the taxon groups present and the dim cue in the legend', () => {
    const legend = computeLegend([resolved()], { 'solar-species-vba': ['Frogs', 'Reptiles'] });
    expect(legend[0]!.rows.map((r) => r.label)).toEqual(['Reptiles - 1 species', 'Frogs - 2 species', 'Dimmed: record from before 1990 (or no year)']);
  });

  it('lets a taxon group be switched off from the legend', () => {
    expect(categoryFilter(resolved())).toBeUndefined();
    expect(JSON.stringify(categoryFilter(resolved(1, ['Frogs'])))).toContain('Frogs');
  });
});
