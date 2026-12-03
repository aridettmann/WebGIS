// Native vegetation by community: legend order, show/hide/Only entries, the map filter and communities in view.
import { readFileSync } from 'node:fs';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import type { CatalogLayer } from '../catalog/types';
import { amountsFrom } from '../legend/aoiAmounts';
import { computeLegend } from '../legend/legend';
import { HIDE, KEY_EXPR, communityKey, communityFilter, communityLabel, communityShown, onlyCommunity, plainHidden, sortCommunities, toggleCommunity, type CommunityRow } from '../legend/communities';
import { communitiesInView } from '../map/backgroundWork';
import { baseColor, categoryFilter } from '../map/layerSpecs';
import { paletteColor } from '../map/shading';
import * as V from '../state/view';
import { layer } from './fixtures';

const row = (key: string, name: string, status: string, d: number): CommunityRow => ({ key, name, evc: key.split('|')[0]!, bioregion: key.split('|')[1]!, status, color: '#f00', d });

describe('native vegetation communities', () => {
  it('orders by status (most threatened first), then nearest the centre', () => {
    const rows = [row('3|A', 'Grassland', 'Least Concern', 0.1), row('55|VVP', 'Plains Grassy Woodland', 'Endangered', 0.5), row('125|VVP', 'Plains Grassy Wetland', 'Endangered', 0.2), row('9|B', 'Heath', 'Vulnerable', 0)];
    expect(sortCommunities(rows).map((r) => r.name)).toEqual(['Plains Grassy Wetland', 'Plains Grassy Woodland', 'Heath', 'Grassland']);
    expect(communityLabel(rows[1]!)).toBe('Plains Grassy Woodland — EVC 55 · VVP');
  });

  it('hides, shows and shows only one community, and the map filter follows', () => {
    let hidden = toggleCommunity([], '55|VVP', false);
    expect(hidden).toEqual(['evc:55|VVP']);
    expect(communityShown(hidden, '55|VVP', 'Endangered')).toBe(false);
    expect(communityShown(hidden, '125|VVP', 'Endangered')).toBe(true);
    expect(communityFilter(hidden)).toEqual([['match', expect.anything(), ['55|VVP'], false, true]]);
    hidden = onlyCommunity([...hidden, 'Vulnerable', 'Endangered'], '125|VVP', 'Endangered');
    expect(hidden).toEqual(['Vulnerable', 'evc-only:125|VVP']);
    expect(communityShown(hidden, '55|VVP', 'Endangered')).toBe(false);
    expect(plainHidden(hidden)).toEqual(['Vulnerable']);
    expect(toggleCommunity(hidden, '55|VVP', true)).toEqual(['Vulnerable', 'evc-only:125|VVP', 'evc-only:55|VVP']);
    const veg = layer({ id: 'veg', kind: 'fill', style: { categories: { field: 'status', values: [] }, communityShade: { fields: ['evc', 'evc_name', 'bioregion'], families: {} } } });
    const r = { ...V.resolveLayer(veg, V.emptyView()), hiddenCategories: hidden };
    expect(categoryFilter(r)).toEqual(['all', ['match', expect.anything(), ['125|VVP'], true, false], ['match', ['get', 'status'], ['Vulnerable'], false, true]]);
  });

  it('collects the communities in view with their distance from the centre, skipping patches outside it', () => {
    const square = (x: number, y: number) => ({ type: 'Polygon' as const, coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y]]] });
    const f = (evc: string, name: string, x: number, y: number) => ({ properties: { evc, evc_name: name, bioregion: 'VVP', status: 'Endangered' }, geometry: square(x, y) });
    const rows = communitiesInView([f('55', 'Woodland', 144.0, -37.0), f('55', 'Woodland', 144.19, -37.21), f('125', 'Wetland', 144.3, -37.3), f('9', 'Far away', 150, -30), { properties: { evc: 1, status: 'Endangered' }, geometry: square(144, -37) }], [143.9, -37.5, 144.5, -36.9], () => '#c00');
    expect(rows.map((r) => r.name).sort()).toEqual(['Wetland', 'Woodland']);
    const woodland = rows.find((r) => r.name === 'Woodland')!;
    expect(woodland.d).toBeLessThan(0.02); // its nearer patch counts
  });

  // Owner, 30 Nov 2026: "the legend doesn't show the orange native veg". The zoom 10-11 tiles carry no bioregion, and
  // EVC 23 is Endangered in one bioregion and Vulnerable in another: both were one legend row (the red one), so the
  // orange Vulnerable patches the map drew had no row.
  it('gives every colour the map draws a legend row, also where one EVC has two statuses and no bioregion', () => {
    const catalogue = JSON.parse(readFileSync(new URL('../../../../catalog/layers.json', import.meta.url), 'utf8')) as { layers: CatalogLayer[] };
    const veg = catalogue.layers.find((l) => l.id === 'native-vegetation')!;
    const r = { ...V.resolveLayer(veg, V.emptyView()), shown: true };
    const square = (x: number, y: number) => ({ type: 'Polygon' as const, coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]] });
    const zoom10 = (status: string, x: number) => ({ properties: { status, evc: 23, evc_name: 'Herb-rich Foothill Forest' }, geometry: square(x, -38.3) });
    const zoom12 = { properties: { status: 'Endangered', evc: 55, evc_name: 'Plains Grassy Woodland', bioregion: 'Gippsland Plain' }, geometry: square(146.6, -38.3) };
    const features = [zoom10('Endangered', 146.5), zoom10('Vulnerable', 146.52), zoom10('Vulnerable', 146.54), zoom12];
    // What the map paints: each feature's palette colour (MapController fills the palette with paletteColor).
    const painted = (p: Record<string, unknown>): string => paletteColor(veg, p, baseColor(r));
    const communities = communitiesInView(features, [146.4, -38.4, 146.7, -38.2], painted);
    const [section] = computeLegend([r], { [veg.id]: ['Endangered', 'Vulnerable'] }, { [veg.id]: communities });
    const rows = section!.rows;
    const drawn = new Set(features.map((f) => painted(f.properties)));
    const orange = painted(zoom10('Vulnerable', 0).properties);
    expect(orange).not.toBe(painted(zoom10('Endangered', 0).properties));
    for (const color of drawn) expect(rows.map((x) => x.color)).toContain(color);
    expect(rows.find((x) => x.color === orange)).toMatchObject({ label: 'Herb-rich Foothill Forest — EVC 23', group: 'Vulnerable' });
    expect(new Set(rows.map((x) => x.key)).size).toBe(rows.length);
    // Each row's hover highlight, show/hide and Only pick out its own patches: the map's key matches the row's.
    const key = createExpression(KEY_EXPR, 'layers[0].filter');
    if (key.result !== 'success') throw new Error('KEY_EXPR does not compile');
    for (const f of features) {
      const onMap = key.value.evaluate({ zoom: 10 }, { type: 'Polygon', properties: f.properties } as never);
      expect(onMap).toBe(communityKey(f.properties));
      expect(rows.filter((x) => x.value === HIDE + onMap)).toHaveLength(1);
    }
    expect(communityFilter(['evc:23|*Vulnerable'])).toEqual([['match', KEY_EXPR, ['23|*Vulnerable'], false, true]]);
    // On an open AOI the rows keep their areas: the full shapes carry the bioregion, the zoom 10-11 rows add them up.
    const boundary = { type: 'Polygon' as const, coordinates: [[[146.4, -38.4], [146.7, -38.4], [146.7, -38.2], [146.4, -38.2], [146.4, -38.4]]] };
    const full = (id: string, status: string, bioregion: string, x: number) => ({ id, g: square(x, -38.3), a: { status, evc: 23, evc_name: 'Herb-rich Foothill Forest', bioregion } });
    const a = amountsFrom(veg, boundary, [full('1', 'Endangered', 'Gippsland Plain', 146.5), full('2', 'Vulnerable', 'Highlands - Southern Fall', 146.52), full('3', 'Vulnerable', 'Strzelecki Ranges', 146.54)]);
    expect(a.byCommunity!.get('23|*Vulnerable')).toBeCloseTo((a.byCommunity!.get('23|Highlands - Southern Fall') ?? 0) + (a.byCommunity!.get('23|Strzelecki Ranges') ?? 0), 6);
    expect(a.byCommunity!.get('23|*Vulnerable')).toBeGreaterThan(a.byCommunity!.get('23|*Endangered')!);
  });
});
