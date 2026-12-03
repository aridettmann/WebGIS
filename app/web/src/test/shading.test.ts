import { describe, expect, it } from 'vitest';
import { layerSpecs } from '../map/layerSpecs';
import { darken, featureKey, fnv1a, keyExpression, paletteColor, shade } from '../map/shading';
import * as V from '../state/view';
import { layer } from './fixtures';

const hue = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
};

const zones = layer({
  id: 'planning-zones',
  style: {
    color: '#81868b',
    shadeBy: 'zone_code',
    categories: { field: 'family', values: [{ value: 'Residential', label: 'Residential', color: '#d78b3d', outline: '#764c22' }] },
  },
});

describe('old-app shading rules', () => {
  it('darkens outlines to 55 %', () => {
    expect(darken('#ffffff')).toBe('#8c8c8c');
  });

  it('shadeBy keeps the family hue and varies lightness per code, stably', () => {
    const a = paletteColor(zones, { family: 'Residential', zone_code: 'GRZ1' }, '#000000');
    const b = paletteColor(zones, { family: 'Residential', zone_code: 'NRZ1' }, '#000000');
    expect(Math.abs(hue(a) - hue('#d78b3d'))).toBeLessThanOrEqual(2);
    expect(a).not.toBe(b);
    expect(paletteColor(zones, { family: 'Residential', zone_code: 'GRZ1' }, '#000000')).toBe(a);
    expect(shade('#d78b3d', 'X')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('colorByHash gives each value its own colour; communityShade stays in its status family', () => {
    const schemes = layer({ id: 's', style: { color: '#7d8b8f', colorByHash: 'scheme' } });
    expect(paletteColor(schemes, { scheme: 'ARAR' }, '#000')).not.toBe(paletteColor(schemes, { scheme: 'MOYN' }, '#000'));
    const veg = layer({
      id: 'v',
      style: {
        color: '#999999',
        categories: { field: 'status', values: [{ value: 'Endangered', label: 'Endangered', color: '#e61e21' }] },
        communityShade: { fields: ['evc', 'bioregion'], families: { Endangered: { h: [350, 368], s: [72, 88], l: [38, 64] } } },
      },
    });
    const c = paletteColor(veg, { status: 'Endangered', evc: 55, bioregion: 'Wimmera' }, '#000');
    const h = hue(c);
    expect(h >= 349 || h <= 9).toBe(true);
    expect(fnv1a('a')).toBe(0xe40c292c);
  });

  it('applies a palette through a key expression, with catalogue colours as fallback', () => {
    const r = V.resolveLayer(zones, V.emptyView());
    const key = featureKey(zones, { family: 'Residential', zone_code: 'GRZ1' });
    expect(key).toBe('Residential|GRZ1');
    const [fill] = layerSpecs(r, null, new Map([[key, '#123456']]));
    const color = (fill!.paint as Record<string, unknown>)['fill-color'] as unknown[];
    expect(color.slice(0, 4)).toEqual(['match', keyExpression(zones), key, '#123456']);
    expect((color[4] as unknown[])[0]).toBe('match');
  });
});
