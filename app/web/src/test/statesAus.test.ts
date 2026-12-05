// Australia as a "state" (owner, 5 Dec 2026: "Put an Australia-wide section on there, and that will have all of the
// data that is Australia-wide on it"): last on the start page, the national layers only, no AOIs; Victoria unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AllAois } from '../aoi/AllAois';
import { stateBasemaps } from '../map/basemaps';
import { STATES, hashState, setCurrentState, startState, stateById, stateKey, tilesBase, withState } from '../state/states';
import { StatePicker } from '../states/StatePicker';

afterEach(() => {
  setCurrentState('vic');
});

describe('Australia', () => {
  it('is the last card, with the whole country as its box and no AOIs, sections or address search', () => {
    const aus = stateById('aus')!;
    expect(STATES[STATES.length - 1]!.id).toBe('aus');
    expect(STATES[0]!.id).toBe('vic');
    expect([aus.name, aus.short, aus.tiles]).toEqual(['Australia', 'AUS', 'aus']);
    expect([aus.aois, aus.addressSearch, aus.sections]).toEqual([false, false, []]);
    const [[w, s], [e, n]] = aus.bounds;
    expect(w).toBeLessThan(113.2);
    expect(e).toBeGreaterThan(153.6);
    expect(s).toBeLessThan(-43.6);
    expect(n).toBeGreaterThan(-10.7);
    // Mainland and Tasmania: two closed shapes in the 100 x 100 box.
    expect(aus.outline).toMatch(/^M[\d. L]+Z M[\d. L]+Z$/);
  });

  it('opens from #state=aus with its own keys, ?state=aus and the aus tiles folder', () => {
    expect(hashState('#state=aus')).toBe('aus');
    expect(startState('#state=aus', 'vic')).toBe('aus');
    setCurrentState('aus');
    expect(stateKey('webgis.view.v1')).toBe('webgis.view.v1.aus');
    expect(withState('/api/catalog')).toBe('/api/catalog?state=aus');
    expect(tilesBase()).toBe('/tiles/aus/');
    expect(stateBasemaps().map((b) => b.id)).toEqual(['google-hybrid', 'plain', 'esri-imagery']);
  });

  it('has a card on the start page, and All AOIs says there are none here rather than "coming"', () => {
    const html = renderToStaticMarkup(createElement(StatePicker, { current: 'aus', onChoose: () => undefined }));
    expect(html).toContain('Australia');
    setCurrentState('aus');
    const all = renderToStaticMarkup(createElement(AllAois));
    expect(all).toContain('has no AOIs');
    expect(all).not.toContain('are coming');
    expect(all).not.toContain('Create AOI');
    setCurrentState('nsw');
    expect(renderToStaticMarkup(createElement(AllAois))).toContain('AOIs for New South Wales are coming');
  });
});
