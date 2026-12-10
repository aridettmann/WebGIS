// NSW AOIs in the browser (7 Dec 2026): ready but off. New South Wales keeps `"aois": false` until the owner switches it
// on; everything else is set as for Queensland: the sections its data supports (the rest greyed, saying why), no
// Victorian land rules, reserves not selectable, AOIs in their own MGA zone, and the editor's property layer in its
// catalogue with the ids the server saves. Victoria is unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { epsgForNewAoi } from '@webgis/geometry/crs';
import nswCatalog from '../../../../catalog/nsw/layers.json';
import statesFile from '../../../../catalog/states.json';
import { tilesFor } from '../aoi/AoiView';
import { PROPERTY_FIELD, PROPERTY_LAYER_ID } from '../editor/editorMap';
import { DEFAULT_STATE, sectionOffered, setCurrentState, stateById, usesVictorianRules } from '../state/states';
import { StateRulesNote } from '../turbines/TurbinesSection';

afterEach(() => {
  setCurrentState(DEFAULT_STATE);
});

describe('NSW AOIs (ready, not yet on)', () => {
  const nsw = stateById('nsw')!;

  it('keeps AOIs off until the owner switches them on, with everything else set as for Queensland', () => {
    expect(nsw.aois).toBe(true); // owner switched NSW AOIs on, 8 Dec 2026
    expect(usesVictorianRules(nsw)).toBe(false);
    // Airports and Grid are on in Queensland only (10 Dec 2026).
    expect(nsw.sections).toEqual((stateById('qld')!.sections as string[]).filter((s) => s !== 'airports' && s !== 'grid'));
    const raw = (statesFile as { states: { id: string; reservesNotSelectable?: boolean; provisionalNote?: string }[] }).states.find((s) => s.id === 'nsw')!;
    expect(raw.reservesNotSelectable).toBe(true);
    expect(raw.provisionalNote).toContain('New South Wales');
    // Victoria's values are OK'd for Queensland only (7 Dec 2026); NSW says "owner to confirm" until the owner says so.
    expect(nsw.victorianValuesOk).toBeUndefined();
    expect(stateById('qld')!.victorianValuesOk).toBe('7 Dec 2026');
  });

  it('offers Layout, Dwellings, Wind, Turbines, Access tracks and Next steps; the rest are greyed with the reason', () => {
    const tiles = tilesFor(undefined, nsw);
    expect(tiles.filter((t) => t.id).map((t) => t.title)).toEqual(['Layout', 'Dwellings', 'Wind', 'Turbines', 'Access tracks', 'Next steps']);
    const greyed = tiles.filter((t) => !t.id);
    expect(greyed.map((t) => t.title)).toContain('Landowners');
    expect(greyed.every((t) => t.why === 'Not available for New South Wales yet: this section needs data the app only has for Victoria.')).toBe(true);
    expect(sectionOffered('land', nsw)).toBe(true);
    expect(sectionOffered('landowners', nsw)).toBe(false);
  });

  it('puts each NSW AOI in the MGA zone of its middle (54 far west, 55 Central West, 56 New England)', () => {
    expect(epsgForNewAoi('nsw', 141.6)).toBe(7854); // Broken Hill
    expect(epsgForNewAoi('nsw', 148.6)).toBe(7855); // Dubbo
    expect(epsgForNewAoi('nsw', 151.6)).toBe(7856); // Armidale
  });

  it('says which rules are off and that the values in use are provisional', () => {
    setCurrentState('nsw');
    const html = renderToStaticMarkup(createElement(StateRulesNote));
    expect(html).toContain('Not in New South Wales yet');
    expect(html).toContain('New South Wales for now');
  });

  it('gives the editor a property layer with the same ids the server saves (nsw-p<propid>)', () => {
    const layer = (nswCatalog as { layers: { id: string; source: { file: string; sourceLayer: string }; promoteId?: string; identify?: { field: string }[] }[] }).layers.find((l) => l.id === PROPERTY_LAYER_ID);
    expect(layer).toBeDefined();
    expect(layer!.source).toMatchObject({ file: 'nsw-properties.pmtiles', sourceLayer: 'properties' });
    expect(layer!.promoteId).toBe('_id');
    expect(layer!.identify?.[0]?.field).toBe(PROPERTY_FIELD);
  });
});
