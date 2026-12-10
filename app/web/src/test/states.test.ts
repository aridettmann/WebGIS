// States (owner, 3 Dec 2026): the start page asks which state; #state= keeps it on reload and in links; old AOI links
// open Victoria; Victoria keeps its storage keys, API paths and tile folder exactly as before.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AllAois } from '../aoi/AllAois';
import { basemapById, stateBasemaps } from '../map/basemaps';
import { startPlace, type Place } from '../state/place';
import {
  PICK_STATE,
  STATES,
  currentState,
  hashFor,
  hashState,
  rememberState,
  rememberedState,
  sectionOffered,
  setCurrentState,
  startState,
  stateKey,
  tilesBase,
  withState,
} from '../state/states';
import { StatePicker } from '../states/StatePicker';

afterEach(() => {
  setCurrentState('vic');
});

describe('the states list (catalog/states.json)', () => {
  it('has Victoria and Queensland, Victoria with the bounds the map always fitted', () => {
    expect(STATES.map((s) => s.id).slice(0, 2)).toEqual(['vic', 'qld']);
    const vic = STATES[0]!;
    expect(vic.bounds).toEqual([[140.96, -39.2], [149.98, -33.98]]);
    expect(vic.centre).toEqual([145.2, -36.7]);
    expect(vic.sections).toBe('all');
    const qld = STATES[1]!;
    // AOIs since 7 Dec 2026, with only the sections its data supports and no Victorian land rules.
    expect(qld.aois).toBe(true);
    expect(qld.sections).toEqual(['layout', 'dwellings', 'wind', 'airports', 'turbines', 'tracks', 'land', 'grid', 'nextsteps']);
    expect(qld.victorianRules).toBe(false);
    expect(qld.basemaps).not.toContain('vicmap-aerial');
    expect(qld.bounds[0][0]).toBeLessThan(138.1);
    expect(qld.bounds[1][1]).toBeGreaterThan(-11);
  });
});

describe('choosing the state on start', () => {
  it('follows #state= in the address bar (a reload or a copied link keeps the state)', () => {
    expect(startState('#state=qld', null)).toBe('qld');
    expect(startState('#state=vic', 'qld')).toBe('vic');
    expect(hashState('#state=qld')).toBe('qld');
    expect(hashState('#state=mars')).toBeNull();
  });
  it('opens old AOI links (#aoi=… without a state) in Victoria, whatever was chosen last', () => {
    expect(startState('#aoi=aoi-10-c3d4&s=wind', 'qld')).toBe('vic');
    expect(startState('#aoi=aoi-1', null)).toBe('vic');
  });
  it("uses this browser's last choice, and shows the start page when there is none", () => {
    expect(startState('', 'qld')).toBe('qld');
    expect(startState('', null)).toBeNull();
    expect(startState('', 'mars')).toBeNull();
    expect(startState('#state=mars', null)).toBeNull();
  });
  it('shows the start page when asked, whatever was chosen before', () => {
    expect(startState(`#${PICK_STATE}`, 'vic')).toBeNull();
  });
  it('remembers the choice per browser and survives blocked storage', () => {
    const box: Record<string, string> = {};
    rememberState('qld', { setItem: (k, v) => void (box[k] = v) });
    expect(rememberedState({ getItem: (k) => box[k] ?? null })).toBe('qld');
    expect(() => rememberState('qld', { setItem: () => { throw new Error('blocked'); } })).not.toThrow();
    expect(rememberedState({ getItem: () => { throw new Error('blocked'); } })).toBeNull();
    expect(rememberedState(null)).toBeNull();
  });
  it('puts the state in the address bar, but leaves an AOI link for the app to read', () => {
    expect(hashFor('', 'qld')).toBe('#state=qld');
    expect(hashFor('', 'vic')).toBe('#state=vic');
    expect(hashFor('#state=qld', 'qld')).toBeNull();
    expect(hashFor('#aoi=aoi-1&s=wind', 'vic')).toBeNull();
  });
  it('a reload of #state=vic still restores the stored place (it is not an AOI link)', () => {
    const place: Place = { aoiId: 'aoi-1', variationId: null, sections: [], focus: null, tab: 'layers', editing: false };
    expect(startPlace('#state=vic', place, ['aoi-1'])).toEqual({ kind: 'place', place });
  });
});

describe('per-state storage, API paths and tiles', () => {
  it('Victoria keeps its keys, paths and tile folder exactly as before', () => {
    expect(currentState().id).toBe('vic');
    expect(stateKey('webgis.view.v1')).toBe('webgis.view.v1');
    expect(stateKey('webgis.place')).toBe('webgis.place');
    expect(withState('/api/catalog')).toBe('/api/catalog');
    expect(withState('/api/aois')).toBe('/api/aois');
    expect(tilesBase()).toBe('/tiles/');
    expect(sectionOffered('wetlands')).toBe(true);
  });
  it('Queensland gets its own keys, ?state=qld and the qld tiles folder', () => {
    setCurrentState('qld');
    expect(stateKey('webgis.view.v1')).toBe('webgis.view.v1.qld');
    expect(withState('/api/catalog')).toBe('/api/catalog?state=qld');
    expect(withState('/api/views?x=1')).toBe('/api/views?x=1&state=qld');
    expect(tilesBase()).toBe('/tiles/qld/');
    expect(sectionOffered('wetlands')).toBe(false);
  });
  it('offers only the basemaps the state has (no Vicmap aerial in Queensland)', () => {
    expect(stateBasemaps().map((b) => b.id)).toEqual(['google-hybrid', 'plain', 'vicmap-aerial', 'esri-imagery']);
    setCurrentState('qld');
    expect(stateBasemaps().map((b) => b.id)).toEqual(['google-hybrid', 'plain', 'esri-imagery', 'qld-aerial', 'qld-topo']);
    expect(basemapById('vicmap-aerial').id).toBe('google-hybrid');
    expect(basemapById('plain').id).toBe('plain');
  });
});

describe('the start page and a state without AOIs', () => {
  it('shows a card per state with its outline, marking the last one used', () => {
    const html = renderToStaticMarkup(createElement(StatePicker, { current: 'qld', onChoose: () => undefined }));
    expect(html).toContain('Which state do you want to look at?');
    expect(html).toContain('Victoria');
    expect(html).toContain('Queensland');
    expect(html.match(/<path d="M/g)).toHaveLength(STATES.length);
    expect(html).toContain('Last used');
  });
  it('All AOIs in a state without AOIs (South Australia): a plain note, no Create AOI', () => {
    setCurrentState('sa');
    const html = renderToStaticMarkup(createElement(AllAois));
    expect(html).toContain('AOIs for South Australia are coming');
    expect(html).not.toContain('Create AOI');
  });
  it('All AOIs in Victoria still offers Create AOI', () => {
    const html = renderToStaticMarkup(createElement(AllAois));
    expect(html).not.toContain('are coming');
  });
});
