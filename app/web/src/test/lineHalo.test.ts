// A line layer with a halo (the state border, 3 Dec 2026): a light band under a dark line, so it reads on
// satellite and plain backgrounds alike; one catalogue layer, two map layers.
import { describe, expect, it } from 'vitest';
import { catalogIdOf, layerSpecs, mapLayerIds } from '../map/layerSpecs';
import { emptyView, resolveLayer } from '../state/view';
import { layer } from './fixtures';

const border = layer({ id: 'state-border', kind: 'line', style: { color: '#111827', width: 2.5, halo: '#ffffff', haloWidth: 1.5 } });
const plain = layer({ id: 'roads', kind: 'line', style: { color: '#444444', width: 2 } });

describe('a line layer with a halo', () => {
  it('draws the halo first (underneath), wider and in the halo colour', () => {
    const v = { ...emptyView(), layers: { 'state-border': { visible: true } } };
    const specs = layerSpecs(resolveLayer(border, v), null);
    expect(specs.map((s) => s.id)).toEqual(['state-border::halo', 'state-border']);
    expect(specs.map((s) => s.id)).toEqual(mapLayerIds(border));
    const [halo, line] = specs.map((s) => s.paint as Record<string, unknown>);
    expect(halo!['line-color']).toBe('#ffffff');
    expect(halo!['line-width']).toBe(5.5);
    expect(line!['line-color']).toBe('#111827');
    expect(line!['line-width']).toBe(2.5);
    expect(catalogIdOf('state-border::halo')).toBe('state-border');
  });

  it('leaves other line layers as one map layer', () => {
    expect(mapLayerIds(plain)).toEqual(['roads']);
    expect(layerSpecs(resolveLayer(plain, emptyView()), null)).toHaveLength(1);
  });
});
