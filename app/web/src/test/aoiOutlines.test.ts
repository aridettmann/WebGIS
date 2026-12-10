// "Show AOI outlines on map" in the AOIs tab (owner, 7 Dec 2026): off by default, follows the list's filters, every
// state, thin outlines without a fill, the open AOI left to its own outline. Invented names only.
import type { Polygon } from 'geojson';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AoisTab } from '../aoi/AllAois';
import { OUTLINES_LINE, OUTLINES_SOURCE, outlineCollection, outlineEntry } from '../aoi/aoiMap';
import { filterList, filterFromText, listForAllStates, outlinesFromText, outlinesToText } from '../aoi/aoiOwners';
import type { AoiOwner, AoiSummary } from '../aoi/types';
import { setCurrentState } from '../state/states';

const square = (x: number): Polygon => ({ type: 'Polygon', coordinates: [[[x, -38], [x + 1, -38], [x + 1, -37], [x, -38]]] });
const owner = (name: string | null, login: string | null = null): AoiOwner => ({ name, login, set: false });
const aoi = (id: string, extra: Partial<AoiSummary> & { state?: string } = {}): AoiSummary & { state?: string } =>
  ({
    id,
    name: `Area ${id}`,
    number: null,
    color: '#336699',
    abandoned: null,
    activeVariationId: 'v',
    variations: [],
    active: { variationId: 'v', version: 1, derived: { boundary: square(140) } },
    ...extra,
  }) as AoiSummary;
const base = { aois: [], all: [aoi('x', { state: 'nsw' })], error: null, showAbandoned: false, me: 'terry.tester', myName: 'Terry Tester', groups: { open: [], closedInFilter: null, lastOpened: null } };

afterEach(() => setCurrentState('vic'));

describe('the outlines tick box', () => {
  it('is off unless "1" was saved', () => {
    expect(outlinesFromText(null)).toBe(false);
    expect(outlinesFromText('0')).toBe(false);
    expect(outlinesFromText(outlinesToText(true))).toBe(true);
  });

  it('shows in the AOIs tab, not ticked by default', () => {
    const html = renderToStaticMarkup(createElement(AoisTab, base));
    expect(html).toContain('Show AOI outlines on map');
    expect(html).toMatch(/<label class="aoi-list__outlines"[^>]*><input type="checkbox" class="checkbox"\/>/);
  });
});

describe('which AOIs are outlined', () => {
  it('the ones the list shows: every state, after the Owner and Type filters', () => {
    const here = [aoi('a', { owner: owner('Terry Tester', 'terry.tester'), type: { primary: 'wind', hybridWith: [] } }), aoi('b', { owner: owner('Pat Example'), type: { primary: 'solar', hybridWith: [] } })];
    const others = [aoi('c', { state: 'nsw', owner: owner('Terry Tester', 'terry.tester'), type: { primary: 'wind', hybridWith: [] } }), aoi('a', { state: 'vic' })];
    const rows = listForAllStates(here, others, 'vic');
    const me = { login: 'terry.tester', name: 'Terry Tester' };
    expect(filterList(rows, filterFromText('me'), 'all', me).map((a) => `${a.state}:${a.id}`)).toEqual(['vic:a', 'nsw:c']);
    expect(filterList(rows, filterFromText('everyone'), 'solar', me).map((a) => a.id)).toEqual(['b']);
  });

  it('leaves out the open AOI, abandoned ones and AOIs without a boundary', () => {
    const list = [aoi('a'), aoi('open'), aoi('gone', { abandoned: { at: 'T', by: 'x' } }), aoi('empty', { active: null })];
    expect(outlineCollection(list, 'open').features.map((f) => f.properties!.id)).toEqual(['a']);
    expect(outlineCollection(null, null).features).toEqual([]);
  });
});

describe('the outlines on the map', () => {
  it('a thin line in each AOI colour, no fill, thicker while hovered, with the name for the popup', () => {
    const entry = outlineEntry([aoi('a'), aoi('b')], null, true, 'b');
    expect(entry.id).toBe(OUTLINES_SOURCE);
    expect(entry.specs.map((s) => [s.id, s.type])).toEqual([[OUTLINES_LINE, 'line']]);
    const paint = entry.specs[0]!.paint as Record<string, unknown>;
    expect(paint['line-color']).toEqual(['get', 'color']);
    expect(paint['line-width']).toEqual(['case', ['==', ['get', 'id'], 'b'], 3, 1.4]);
    const data = (entry.source!.spec as { data: { features: { properties: Record<string, unknown> }[] } }).data;
    expect(data.features[0]!.properties).toMatchObject({ id: 'a', name: 'Area a', color: '#336699' });
  });

  it('hidden when off', () => {
    const entry = outlineEntry(null, null, false, null);
    expect(entry.shown).toBe(false);
    expect((entry.specs[0]!.layout as Record<string, unknown>).visibility).toBe('none');
  });
});
