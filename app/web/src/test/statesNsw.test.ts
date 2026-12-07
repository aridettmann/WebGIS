// New South Wales as a state (owner, 3 Dec 2026): home map only, like Queensland; its own keys, API paths and tiles
// folder; Victoria unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AllAois } from '../aoi/AllAois';
import { basemapById, stateBasemaps } from '../map/basemaps';
import { STATES, hashState, setCurrentState, startState, stateById, stateKey, tilesBase, withState } from '../state/states';
import { StatePicker } from '../states/StatePicker';

afterEach(() => {
  setCurrentState('vic');
});

describe('New South Wales', () => {
  it('is in the states list with its box, a metre-based default zone and no AOIs yet (its sections are set, ready for when AOIs are switched on)', () => {
    const nsw = stateById('nsw')!;
    expect(nsw.name).toBe('New South Wales');
    expect(nsw.aois).toBe(false);
    // Ready for NSW AOIs (7 Dec 2026, nswAois.test.ts); offered only once `aois` is true.
    expect(nsw.sections).toEqual(['layout', 'dwellings', 'wind', 'turbines', 'land', 'nextsteps']);
    expect(nsw.addressSearch).toBe(false);
    expect(nsw.tiles).toBe('nsw');
    expect(nsw.defaultCrs).toMatch(/^EPSG:785[456]$/);
    const [[w, s], [e, n]] = nsw.bounds;
    expect(w).toBeLessThan(141.0);
    expect(e).toBeGreaterThan(153.6);
    expect(s).toBeLessThan(-37.5);
    expect(n).toBeGreaterThan(-28.2);
    expect(nsw.outline).toMatch(/^M[\d. L]+Z$/);
    expect(STATES[0]!.id).toBe('vic');
  });

  it('opens from #state=nsw and gets its own keys, ?state=nsw and the nsw tiles folder', () => {
    expect(hashState('#state=nsw')).toBe('nsw');
    expect(startState('#state=nsw', 'qld')).toBe('nsw');
    expect(startState('#aoi=aoi-10-c3d4', 'nsw')).toBe('vic');
    setCurrentState('nsw');
    expect(stateKey('webgis.view.v1')).toBe('webgis.view.v1.nsw');
    expect(withState('/api/catalog')).toBe('/api/catalog?state=nsw');
    expect(tilesBase()).toBe('/tiles/nsw/');
  });

  it('offers Google, plain and Esri backgrounds (no Vicmap aerial)', () => {
    setCurrentState('nsw');
    expect(stateBasemaps().map((b) => b.id)).toEqual(['google-hybrid', 'plain', 'esri-imagery']);
    expect(basemapById('vicmap-aerial').id).toBe('google-hybrid');
  });

  it('has a card on the start page, and All AOIs says AOIs are coming', () => {
    const html = renderToStaticMarkup(createElement(StatePicker, { current: 'nsw', onChoose: () => undefined }));
    expect(html).toContain('New South Wales');
    setCurrentState('nsw');
    const all = renderToStaticMarkup(createElement(AllAois));
    expect(all).toContain('AOIs for New South Wales are coming');
    expect(all).not.toContain('Create AOI');
  });
});
