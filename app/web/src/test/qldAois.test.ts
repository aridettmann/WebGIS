// Queensland AOIs in the browser (7 Dec 2026): Queensland has AOIs with only the sections its data supports (the rest
// greyed, saying why), the land rules that need Victorian data off, and the editor's property layer in its catalogue.
// Victoria is unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { VICTORIA_ONLY_RULES, defaultRules, withoutVictorianRules } from '@webgis/geometry/rules';
import { normaliseTurbineSettings } from '@webgis/geometry/turbines';
import qldCatalog from '../../../../catalog/qld/layers.json';
import { SECTION_TILES, tilesFor } from '../aoi/AoiView';
import { PROPERTY_FIELD, PROPERTY_LAYER_ID } from '../editor/editorMap';
import { DEFAULT_STATE, sectionOffered, setCurrentState, stateById, usesVictorianRules } from '../state/states';
import { StateRulesNote } from '../turbines/TurbinesSection';

afterEach(() => {
  setCurrentState(DEFAULT_STATE);
});

describe('Queensland AOIs', () => {
  const qld = stateById('qld')!;

  it('has AOIs, its own MGA zones and no Victorian rules; Victoria keeps every section and rule', () => {
    expect(qld.aois).toBe(true);
    expect(usesVictorianRules(qld)).toBe(false);
    const vic = stateById('vic')!;
    expect(usesVictorianRules(vic)).toBe(true);
    expect(SECTION_TILES.every((t) => !t.id || sectionOffered(t.id, vic))).toBe(true);
  });

  it('offers Layout, Dwellings, Wind, Airports, Turbines, Access tracks, Grid and Next steps; the rest are greyed with the reason', () => {
    const tiles = tilesFor(undefined, qld);
    const open = tiles.filter((t) => t.id).map((t) => t.title);
    expect(open).toEqual(['Layout', 'Dwellings', 'Wind', 'Airports', 'Turbines', 'Access tracks', 'Grid', 'Next steps']);
    const greyed = tiles.filter((t) => !t.id);
    expect(greyed.map((t) => t.title)).toContain('Landowners');
    expect(greyed.map((t) => t.title)).toContain('Brolga & wetlands');
    expect(greyed.every((t) => t.why === 'Not available for Queensland yet: this section needs data the app only has for Victoria.')).toBe(true);
    // A Solar AOI in Queensland: Available land is offered.
    expect(tilesFor({ primary: 'solar', hybridWith: [] }, qld).filter((t) => t.id).map((t) => t.title)).toEqual(['Layout', 'Dwellings', 'Available land', 'Grid', 'Next steps']);
    // Victoria: exactly the tiles of before.
    expect(tilesFor(undefined, stateById('vic')!)).toEqual(SECTION_TILES.filter((x) => x.id !== 'land'));
  });

  it('turns the Victoria-only land rules off (distances kept) and keeps houses, keep-outs, edge and existing turbines', () => {
    const rules = withoutVictorianRules(defaultRules());
    for (const key of VICTORIA_ONLY_RULES) expect(rules[key].on).toBe(false);
    expect(rules.roads.m).toBe(200);
    expect(rules.dwellings.on).toBe(true);
    expect(rules.keepOuts.on).toBe(true);
    expect(rules.existingTurbines.on).toBe(true);
    // A saved version that has roads on still reads them off in Queensland, on in Victoria.
    const saved = { rules: { roads: { on: true, m: 250 } } };
    expect(normaliseTurbineSettings(saved, false).rules.roads).toEqual({ on: false, m: 250 });
    expect(normaliseTurbineSettings(saved).rules.roads).toEqual({ on: true, m: 250 });
  });

  it('says which rules are off and that Victorian values are used for now, only outside Victoria', () => {
    expect(renderToStaticMarkup(createElement(StateRulesNote))).toBe('');
    setCurrentState('qld');
    const html = renderToStaticMarkup(createElement(StateRulesNote));
    expect(html).toContain('Not in Queensland yet');
    // Queensland has its own data for roads and the others in "stateRules" (qldRules.test.ts); planning stays off.
    expect(html).toContain('planning overlays');
    expect(html).not.toContain('roads');
    expect(html).toContain('Victorian values used for Queensland for now (owner OK, 7 Dec 2026)');
    expect(html).not.toContain('owner to confirm');
  });

  it('gives the editor a property layer with the same ids the server saves (lots on plan)', () => {
    const layer = (qldCatalog as { layers: { id: string; source: { file: string; sourceLayer: string }; promoteId?: string; identify?: { field: string }[] }[] }).layers.find((l) => l.id === PROPERTY_LAYER_ID);
    expect(layer).toBeDefined();
    expect(layer!.source).toMatchObject({ file: 'qld-properties.pmtiles', sourceLayer: 'properties' });
    expect(layer!.promoteId).toBe('_id');
    expect(layer!.identify?.[0]?.field).toBe(PROPERTY_FIELD);
  });
});
