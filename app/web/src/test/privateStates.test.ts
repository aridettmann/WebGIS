// Private states (owner, 5 Dec 2026: "show me all the finds but in a section that only I can see"): added at start-up
// from the server's /api/states on the one computer that holds the file; never built into the app.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import statesFile from '../../../../catalog/states.json';
import { sourceSpec } from '../map/layerSpecs';
import type { CatalogLayer } from '../catalog/types';
import { HOME_LAYERS, homeStartView } from '../state/view';
import { STATES, hashState, layerTilesBase, registerStates, rememberedState, setCurrentState, stateById, tilesBase } from '../state/states';
import { StatePicker } from '../states/StatePicker';
import { groupAois, type AoiSummary } from '../aoi/types';

afterEach(() => {
  setCurrentState('vic');
});

const study = {
  id: 'auto',
  name: 'Automated Siting Study',
  blurb: 'A study testing whether wind farm AOIs can be found algorithmically rather than by eye. Visible on this PC only.',
  bounds: [[141, -38.4], [144.3, -34.1]],
  centre: [142.6, -36.2],
  tilesUrl: '/private-tiles/auto/',
  homeLayers: ['ds-portfolio', 'state-border'],
  outline: 'M0 0L10 10Z',
  aois: true,
  private: true,
};

describe('private states', () => {
  it('are never in the states built into the app (the repo and every coworker install)', () => {
    const ids = (statesFile as { states: { id: string }[] }).states.map((s) => s.id);
    expect(ids).not.toContain('auto');
    expect(STATES.some((s) => s.private)).toBe(false);
    expect(renderToStaticMarkup(createElement(StatePicker, { current: null, onChoose: () => undefined }))).not.toContain('On this PC only');
    expect(hashState('#state=auto')).toBeNull();
    expect(rememberedState({ getItem: () => 'auto' })).toBeNull();
  });

  it('are added from the server answer, after the built-in states, with AOIs only when the server says', () => {
    expect(registerStates([study, { id: 'vic', name: 'Not Victoria', bounds: study.bounds, centre: study.centre }, { id: 'Bad id' }, null, { ...study, id: 'nost', aois: undefined }])).toBe(2);
    expect(STATES.slice(-2).map((s) => s.id)).toEqual(['auto', 'nost']);
    expect(stateById('vic')?.name).toBe('Victoria');
    // AOIs only when the server says so (the state has its own AOI store).
    expect(stateById('auto')).toMatchObject({ name: 'Automated Siting Study', aois: true, private: true });
    expect(stateById('nost')).toMatchObject({ aois: false, private: true });
    expect(hashState('#state=auto')).toBe('auto');
    expect(registerStates([study])).toBe(0); // only once
  });

  it('show in their own section of the start page', () => {
    const html = renderToStaticMarkup(createElement(StatePicker, { current: null, onChoose: () => undefined }));
    expect(html).toContain('On this PC only');
    expect(html).toContain('Automated Siting Study');
    expect(html.indexOf('Australia')).toBeLessThan(html.indexOf('Automated Siting Study'));
  });

  it('load their tiles from their own URL folder; a reused Victorian layer from /tiles/', () => {
    setCurrentState('auto');
    expect(tilesBase()).toBe('/private-tiles/auto/');
    expect(layerTilesBase({})).toBe('/private-tiles/auto/');
    expect(layerTilesBase({ base: 'vic' })).toBe('/tiles/');
    const layer = { id: 'wind-turbines', kind: 'circle', source: { type: 'pmtiles', file: 'wind-turbines.pmtiles', sourceLayer: 'wind-turbines', base: 'vic' } } as unknown as CatalogLayer;
    expect((sourceSpec(layer, 'http://x') as { url: string }).url).toBe('pmtiles://http://x/tiles/wind-turbines.pmtiles');
    setCurrentState('vic');
    expect(layerTilesBase({ base: 'vic' })).toBe('/tiles/');
    expect(tilesBase()).toBe('/tiles/');
  });

  it("open on their own home layers instead of Victoria's grid selection", () => {
    const catalog = {
      groups: [{ id: 'design-search', name: 'Design search', parent: null, order: 1 }, { id: 'sf5', name: 'SF5', parent: null, order: 2 }],
      layers: [
        { id: 'ds-portfolio', group: 'design-search', built: true },
        { id: 'sf5-sites', group: 'sf5', built: true },
        { id: 'state-border', group: null, built: true },
      ],
    } as unknown as Parameters<typeof homeStartView>[1];
    const view = { layers: {}, groupsOff: [] } as unknown as Parameters<typeof homeStartView>[0];
    setCurrentState('auto');
    const home = homeStartView(view, catalog);
    expect(home.layers['ds-portfolio']?.visible).toBe(true);
    expect(home.layers['state-border']?.visible).toBe(true);
    expect(home.groupsOff).toEqual(['sf5']);
    setCurrentState('vic');
    expect(homeStartView(view, catalog).groupsOff).toEqual(['design-search', 'sf5']);
    expect(HOME_LAYERS).toContain('wind-turbines');
  });
});

describe('All AOIs headings', () => {
  const aoi = (name: string, group?: string, groupOrder?: number): AoiSummary =>
    ({ id: name, name, number: null, color: '#000000', abandoned: null, activeVariationId: 'v', variations: [], active: null, ...(group ? { group, groupOrder } : {}) }) as AoiSummary;

  it('one untitled list when no AOI has a heading (every other state, as before)', () => {
    expect(groupAois([aoi('AOI 2'), aoi('AOI 1')])).toEqual([{ group: null, aois: [aoi('AOI 2'), aoi('AOI 1')] }]);
  });

  it("the study's sets in their order, each by name", () => {
    const list = [aoi('SF5 02', 'Site Finder v5', 4), aoi('DS 17 B', 'Design search (trade-off)', 2), aoi('DS 02 A', 'Design search (non-overlapping)', 1), aoi('DS 01 C', 'Design search (non-overlapping)', 1), aoi('SF5 01', 'Site Finder v5', 4), aoi('Loose')];
    expect(groupAois(list).map((g) => [g.group, g.aois.map((a) => a.name)])).toEqual([
      ['Design search (non-overlapping)', ['DS 01 C', 'DS 02 A']],
      ['Design search (trade-off)', ['DS 17 B']],
      ['Site Finder v5', ['SF5 01', 'SF5 02']],
      ['Other AOIs', ['Loose']],
    ]);
  });
});
