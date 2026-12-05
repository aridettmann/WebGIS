// South Australia and Western Australia as states (owner, 5 Dec 2026: "Can you make a South Australian and Western
// Australian state as well, even if there's not really any layers on Western Australia?"): home map only, like
// Queensland and New South Wales; listed after them and before Australia.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AllAois } from '../aoi/AllAois';
import { stateBasemaps } from '../map/basemaps';
import { STATES, hashState, setCurrentState, stateById, stateKey, tilesBase, withState } from '../state/states';
import { StatePicker } from '../states/StatePicker';

afterEach(() => {
  setCurrentState('vic');
});

describe('South Australia and Western Australia', () => {
  it('come after New South Wales and before Australia', () => {
    expect(STATES.map((s) => s.id)).toEqual(['vic', 'qld', 'nsw', 'sa', 'wa', 'aus']);
  });

  it.each([
    ['sa', 'South Australia', 'EPSG:7853', [129.0, -38.0, 141.0, -26.0]],
    ['wa', 'Western Australia', 'EPSG:7850', [113.2, -35.1, 129.0, -13.8]],
  ] as const)('%s has its box, its middle MGA zone, its own keys and tiles folder, and no AOIs yet', (id, name, crs, [w0, s0, e0, n0]) => {
    const st = stateById(id)!;
    expect(st.name).toBe(name);
    expect(st.defaultCrs).toBe(crs);
    expect([st.aois, st.addressSearch, st.sections]).toEqual([false, false, []]);
    const [[w, s], [e, n]] = st.bounds;
    expect(w).toBeLessThanOrEqual(w0);
    expect(s).toBeLessThanOrEqual(s0);
    expect(e).toBeGreaterThanOrEqual(e0);
    expect(n).toBeGreaterThanOrEqual(n0);
    expect(st.outline).toMatch(/^M[\d. L]+Z( M[\d. L]+Z)*$/);
    expect(hashState(`#state=${id}`)).toBe(id);
    setCurrentState(id);
    expect(stateKey('webgis.view.v1')).toBe(`webgis.view.v1.${id}`);
    expect(withState('/api/catalog')).toBe(`/api/catalog?state=${id}`);
    expect(tilesBase()).toBe(`/tiles/${id}/`);
    expect(stateBasemaps().map((b) => b.id)).toEqual(['google-hybrid', 'plain', 'esri-imagery']);
    expect(renderToStaticMarkup(createElement(AllAois))).toContain(`AOIs for ${name} are coming`);
  });

  it('have cards on the start page', () => {
    const html = renderToStaticMarkup(createElement(StatePicker, { current: 'sa', onChoose: () => undefined }));
    expect(html).toContain('South Australia');
    expect(html).toContain('Western Australia');
  });
});
