import { describe, expect, it } from 'vitest';
import { dedupeHits, identifyRows, popupCard, popupRows, webLink } from '../identify/identify';
import { hexToHsv, hsvToHex, normaliseHex } from '../layers/color';
import { boundsIntersect, categoriesToList, computeLegend, legendKey } from '../legend/legend';
import { catalogIdOf, categoryFilter, colorValue, layerSpecs, mapLayerIds, pointerLayerIds } from '../map/layerSpecs';
import { siteImageIds } from '../map/siteIcons';
import * as V from '../state/view';
import { googleEarthUrl } from '../tools/googleEarth';
import { catalog, layer } from './fixtures';

const find = (id: string) => catalog.layers.find((l) => l.id === id)!;
const resolve = (id: string, view: V.ViewState = V.emptyView()) => V.resolveLayer(find(id), view);

describe('visibility and the group checkbox', () => {
  const grid = (view: V.ViewState) => ['stations', 'lines', 'rez'].map((id) => resolve(id, view));

  it('uses catalogue defaults, never shows unbuilt layers', () => {
    expect(resolve('lines').shown).toBe(true);
    expect(resolve('rez').shown).toBe(false);
    expect(V.resolveLayer(find('zones'), { layers: { zones: { visible: true } }, groupsOff: [] }).shown).toBe(false);
  });

  it('defaults fill opacity to 0.7 and lets style.fillOpacity override it', () => {
    expect(resolve('rez').opacity).toBe(0.7);
    expect(V.defaultOpacity(layer({ id: 'x', style: { fillOpacity: 0.15 } }))).toBe(0.15);
    expect(resolve('stations').opacity).toBe(1);
  });

  it('group box off hides the group but keeps the ticks; on brings back exactly the ticked layers (owner, 21 Nov 2026)', () => {
    let view = V.emptyView();
    expect(V.groupCheck('grid', grid(view), view)).toBe('on'); // stations and lines ticked, rez not: no mixed state
    view = V.toggleGroup(view, 'grid', grid(view));
    expect(V.groupCheck('grid', grid(view), view)).toBe('off');
    expect(grid(view).filter((r) => r.shown)).toHaveLength(0);
    expect(grid(view).filter((r) => r.ticked).map((r) => r.layer.id)).toEqual(['stations', 'lines']);
    view = V.toggleGroup(view, 'grid', grid(view));
    expect(grid(view).filter((r) => r.shown).map((r) => r.layer.id)).toEqual(['stations', 'lines']);
    expect(resolve('rez', view).ticked).toBe(false);
  });

  it('a group with nothing ticked: its box ticks every layer with tiles and switches it on', () => {
    let view = V.emptyView();
    const land = (v: V.ViewState) => ['parcels', 'zones'].map((id) => resolve(id, v));
    expect(V.groupCheck('land', land(view), view)).toBe('off');
    view = V.toggleGroup(view, 'land', land(view));
    expect(V.groupCheck('land', land(view), view)).toBe('on');
    expect(resolve('parcels', view).shown).toBe(true);
    expect(resolve('zones', view).shown).toBe(false); // no tiles: skipped
    expect(view.layers.zones).toBeUndefined();
    expect(V.groupCheck('x', [resolve('zones', view)], view)).toBe('empty');
  });

  it('ticking one layer in a group that is off switches the group on, selecting nothing else', () => {
    let view = V.toggleGroup(V.emptyView(), 'grid', grid(V.emptyView()));
    view = V.setLayerTicked(view, resolve('rez', view), true);
    expect(view.groupsOff).toEqual([]);
    expect(grid(view).filter((r) => r.shown).map((r) => r.layer.id)).toEqual(['stations', 'lines', 'rez']);
  });

  it('"all" and "none" tick or untick every layer of the group', () => {
    let view = V.setGroupLayers(V.emptyView(), grid(V.emptyView()), true, 'grid');
    expect(grid(view).filter((r) => r.shown).map((r) => r.layer.id)).toEqual(['stations', 'lines', 'rez']);
    view = V.setGroupLayers(view, grid(view), false, 'grid');
    expect(grid(view).filter((r) => r.ticked)).toHaveLength(0);
    expect(V.groupCheck('grid', grid(view), view)).toBe('off');
  });

  it('switches force-off layers off on open, whatever was saved', () => {
    const saved: V.ViewState = { layers: { parcels: { visible: true, opacity: 0.4 } }, groupsOff: [] };
    const opened = V.applyOpenRules(saved, catalog);
    expect(opened.layers.parcels).toEqual({ visible: false, opacity: 0.4 });
  });
});

describe('MapLibre styling', () => {
  it('draws a solid same-hue outline and puts transparency on the fill only', () => {
    const view = V.setOpacity(V.emptyView(), 'rez', 0.25);
    const [fill, outline] = layerSpecs(resolve('rez', view), null);
    expect(fill).toMatchObject({ type: 'fill', paint: { 'fill-color': '#9b6ad6', 'fill-opacity': 0.25 } });
    expect(outline).toMatchObject({ type: 'line', paint: { 'line-color': '#6a3fb0' } });
    expect(outline!.paint).not.toHaveProperty('line-opacity');
  });

  it('outlines a recoloured layer in the new hue (fill × 0.55, as v6.12)', () => {
    const view = V.setColor(V.emptyView(), 'rez', '#ff0000');
    const [fill, outline] = layerSpecs(resolve('rez', view), null);
    expect(fill!.paint).toMatchObject({ 'fill-color': '#ff0000' });
    expect(outline!.paint).toMatchObject({ 'line-color': '#8c0000' });
  });

  it('honours step ramps, per-category outline widths, halos, metre widths and line opacity', () => {
    const r = (l: Parameters<typeof V.resolveLayer>[0]) => V.resolveLayer(l, V.emptyView());
    const ramp = layer({ id: 'b', style: { color: '#000000', ramp: { field: 'n', type: 'step', stops: [[2, '#111111'], [5, '#555555']] } } });
    expect(layerSpecs(r(ramp), null)[0]!.paint).toMatchObject({
      'fill-color': ['step', ['to-number', ['get', 'n'], 0], '#111111', 2, '#111111', 5, '#555555'],
    });
    const mining = layer({
      id: 'm',
      style: { color: '#888888', outlineWidth: 2.2, categories: { field: 't', values: [{ value: 'A', label: 'A', color: '#aa0000', outlineWidth: 4 }] } },
    });
    expect(layerSpecs(r(mining), null)[1]!.paint).toMatchObject({ 'line-width': ['match', ['get', 't'], 'A', 4, 2.2] });
    const brolga = layer({ id: 'br', kind: 'circle', style: { color: '#c00', halo: '#ffffff', haloWidth: 2.2 } });
    expect(layerSpecs(r(brolga), null)[0]!.paint).toMatchObject({ 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.2 });
    const roads = layer({ id: 'rd', kind: 'line', style: { color: '#999', width: 500, widthUnits: 'metres', lineOpacity: 0.28 } });
    const roadSpec = layerSpecs(r(roads), null)[0]!.paint as Record<string, unknown>;
    expect(roadSpec['line-opacity']).toBe(0.28);
    const w = roadSpec['line-width'] as [string, unknown, unknown, number, number, number, number];
    expect(w[0]).toBe('interpolate');
    // 500 m at zoom 14 in Victoria is about 65 px.
    expect((w[4] * 2 ** 14) | 0).toBe(65);
  });

  it('draws terminal stations as a badge in the layer colour that grows with zoom and never drops out', () => {
    const stations = layer({ id: 'ts', kind: 'circle', style: { color: '#0f766e', symbol: 'grid-station', outline: '#ffffff', outlineWidth: 1.8 } });
    const r = V.resolveLayer(stations, V.emptyView());
    const [spec] = layerSpecs(r, null);
    expect(spec).toMatchObject({
      type: 'symbol',
      layout: { 'icon-image': 'station-badge:#0f766e', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-opacity': r.opacity },
    });
    const size = (spec as { layout: { 'icon-size': unknown[] } }).layout['icon-size'];
    expect(size.slice(0, 3)).toEqual(['interpolate', ['linear'], ['zoom']]);
    const px = (s: unknown[]): number[] => s.slice(3).filter((_, i) => i % 2 === 1).map((k) => (k as number) * 32);
    expect(px(size)[0]!).toBeLessThan(px(size).at(-1)!);
    // A hovered legend row makes the badge larger; a colour from the layer-look card picks its own image.
    const [hot] = layerSpecs(r, { layerId: 'ts' });
    expect(px((hot as { layout: { 'icon-size': unknown[] } }).layout['icon-size'])[0]!).toBeGreaterThan(px(size)[0]!);
    const [red] = layerSpecs({ ...r, color: '#ff0000' }, null);
    expect((red as { layout: { 'icon-image': string } }).layout['icon-image']).toBe('station-badge:#ff0000');
  });

  it('colours categories from the catalogue, with the "other" colour as fallback', () => {
    expect(colorValue(resolve('lines'))).toEqual(['match', ['get', 'kv'], 66, '#111111', 220, '#222222', '#8b9298']);
  });

  it('filters out hidden categories', () => {
    const view = V.setHiddenCategories(V.emptyView(), 'lines', [66]);
    expect(categoryFilter(resolve('lines', view))).toEqual(['match', ['get', 'kv'], [66], false, true]);
    expect(categoryFilter(resolve('lines'))).toBeUndefined();
  });

  it('pins a category fill opacity (outline-only zones) and thickens a highlighted category', () => {
    const zones = layer({
      id: 'z',
      style: { categories: { field: 'f', values: [{ value: 'Rural', label: 'Rural', color: '#0a0', fillOpacity: 0 }] } },
    });
    const r = V.resolveLayer(zones, V.emptyView());
    const [fill, outline] = layerSpecs(r, { layerId: 'z', value: 'Rural' });
    expect(fill!.paint).toMatchObject({ 'fill-opacity': ['match', ['get', 'f'], 'Rural', 0, 0.7] });
    expect(outline!.paint).toMatchObject({ 'line-width': ['case', ['==', ['get', 'f'], 'Rural'], 4, 1.5] });
  });

  it('hides switched-off layers through layout visibility', () => {
    expect(layerSpecs(resolve('rez'), null)[0]!.layout).toMatchObject({ visibility: 'none' });
  });
});

describe('legend', () => {
  const layers = ['stations', 'lines', 'rez'].map((id) => resolve(id));

  it('lists only shown layers and categories present in view, in list order', () => {
    const sections = computeLegend(layers, { stations: true, lines: [220, 999], rez: true });
    expect(sections.map((s) => s.layerId)).toEqual(['stations', 'lines']);
    expect(sections[1]!.rows.map((r) => r.label)).toEqual(['220 kV', 'Unknown voltage']);
    expect(sections[1]!.rows[0]!.key).toBe(legendKey('lines', 220));
  });

  it('keeps categories the user hid listed, greyed (owner, 23 Nov 2026: tick them back from the legend)', () => {
    const view = V.setHiddenCategories(V.emptyView(), 'lines', [220]);
    const sections = computeLegend([resolve('lines', view)], { lines: [220] });
    expect(sections[0]!.rows.map((r) => [r.value, r.off])).toEqual([[220, true]]);
  });

  it('lists categories in view plus the ones changed by hand', () => {
    const view = V.setHiddenCategories(V.emptyView(), 'lines', [66]);
    expect(categoriesToList(resolve('lines', view), [220]).map((c) => c.value)).toEqual([66, 220]);
    expect(categoriesToList(resolve('lines'), undefined)).toHaveLength(2);
  });

  it('tests bounds overlap', () => {
    expect(boundsIntersect([140, -39, 150, -34], [144, -38, 145, -37])).toBe(true);
    expect(boundsIntersect([140, -39, 150, -34], [151, -38, 152, -37])).toBe(false);
  });
});

describe('identify and tools', () => {
  it('drops repeated tile pieces of the same feature', () => {
    const geometry = { type: 'Point' as const, coordinates: [0, 0] };
    const hits = dedupeHits([
      { layerId: 'a', id: 1, properties: {}, geometry },
      { layerId: 'a', id: 1, properties: {}, geometry },
      { layerId: 'b', id: 1, properties: {}, geometry },
    ]);
    expect(hits).toHaveLength(2);
  });

  it('uses friendly labels when the catalogue has them, raw attributes otherwise', () => {
    const withLabels = layer({ id: 'p', identify: [{ field: 'area_ha', label: 'Area (ha)' }] });
    expect(identifyRows(withLabels, { area_ha: 1234.567 })).toEqual([{ label: 'Area (ha)', value: '1,234.57' }]);
    expect(identifyRows(layer({ id: 'q' }), { zone: 'FZ' })).toEqual([{ label: 'zone', value: 'FZ' }]);
    expect(popupRows([{ field: 'a', label: 'A' }, { field: 'b', label: 'B' }], { a: 'x', b: '' })).toEqual([
      { label: 'A', value: 'x' },
    ]);
  });

  it('links a value only when it is one web address, and shows the site name', () => {
    expect(webLink('https://www.acenergy.com.au/projects/')).toEqual({ href: 'https://www.acenergy.com.au/projects/', text: 'acenergy.com.au' });
    for (const text of ['Tilt Renewables', '', '—', 'see https://a.com', 'https://a.com and https://b.com', 'javascript:alert(1)', 'https://']) {
      expect(webLink(text)).toBeNull();
    }
  });

  it('heads a card with the project, shows the short list and keeps the rest for "More details"', () => {
    const farm = layer({
      id: 'wf',
      popupTitle: 'farm',
      popup: [{ field: 'owner', label: 'Owner' }, { field: 'mw', label: 'MW' }],
      identify: [{ field: 'farm', label: 'Wind farm' }, { field: 'owner', label: 'Owner' }, { field: 'source', label: 'Source' }, { field: 'note', label: 'Note' }],
    });
    expect(popupCard(farm, { farm: 'Nonowie', owner: 'Acme', source: 'EIS p3', note: '' })).toEqual({
      title: 'Nonowie',
      main: [{ label: 'Owner', value: 'Acme' }],
      more: [{ label: 'Source', value: 'EIS p3' }],
    });
    // No short list of its own: six rows, then the drop-down; nothing is dropped. One row left over just shows.
    const card = (n: number) => popupCard(layer({ id: 'x', identify: undefined }), Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, i + 1])));
    expect([card(12).main.length, card(12).more.length]).toEqual([6, 6]);
    expect([card(7).main.length, card(7).more.length]).toEqual([7, 0]);
    expect(card(3).title).toBeUndefined();
  });

  it('gives a polygon layer with a marker a badge per category that answers clicks', () => {
    const sites = layer({
      id: 'sites',
      kind: 'fill',
      style: { color: '#facc15', marker: { glyph: 'sun', byValue: { Battery: 'battery' }, maxzoom: 13 }, categories: { field: 'type', values: [{ value: 'Solar', label: 'Solar', color: '#facc15' }, { value: 'Battery', label: 'Battery', color: '#c084fc' }] } },
    });
    const badge = layerSpecs(V.resolveLayer(sites, V.emptyView()), null)[2]! as unknown as { id: string; maxzoom: number; layout: Record<string, unknown> };
    expect([badge.id, badge.maxzoom]).toEqual(['sites::marker', 13]);
    expect(siteImageIds(badge.layout['icon-image'])).toEqual(['site-badge:sun:#facc15', 'site-badge:battery:#c084fc', 'site-badge:sun:#facc15']);
    expect(mapLayerIds(sites)).toEqual(['sites', 'sites::outline', 'sites::marker']);
    expect(pointerLayerIds(sites)).toEqual(['sites', 'sites::marker']);
    expect(catalogIdOf('sites::marker')).toBe('sites');
  });

  it('builds a Google Earth link that pins the clicked point', () => {
    expect(googleEarthUrl(-37.5, 144.25)).toBe(
      'https://earth.google.com/web/search/-37.500000,144.250000/@-37.500000,144.250000,0a,1500d,35y,0h,0t,0r',
    );
  });

  it('converts colours for the colour wheel', () => {
    expect(normaliseHex('ABC')).toBe('#aabbcc');
    expect(normaliseHex('nope')).toBeNull();
    for (const hex of ['#9b6ad6', '#000000', '#ffffff', '#1f6feb']) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });
});
