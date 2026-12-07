// AOI types in the browser (owner, 7 Dec 2026): section tiles per type, the Type filter, the create draft, the
// sections switched on for a Solar AOI, the icons, and the name box's "Not now". Invented names only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SECTION_TILES, tilesFor } from '../aoi/AoiView';
import { AoiTypeFields, AoiTypeIcon } from '../aoi/AoiTypeUi';
import { matchesType, typeFilterFromText } from '../aoi/aoiOwners';
import type { AoiSummary } from '../aoi/types';
import { newDraft, parseDraft } from '../editor/draft';
import { sectionsOf, type OpenAoi } from '../state/store';
import { NOT_NOW_KEY, NOT_NOW_MS, notNowActive, rememberNotNow } from '../team/NamePrompt';

const SOLAR = { primary: 'solar', hybridWith: [] } as const;

describe('section tiles per type', () => {
  it('Wind (or no type) shows the tiles of today; Solar drops the wind-only ones and adds Available land', () => {
    const titles = (t: unknown) => tilesFor(t).map((x) => x.title);
    expect(titles(undefined)).toEqual(SECTION_TILES.filter((x) => x.id !== 'land').map((x) => x.title));
    expect(titles(SOLAR)).toEqual(['Layout', 'Dwellings', 'Native vegetation', 'Cultural heritage', 'Available land', 'Grid', 'Topography', 'Regional context', 'Planning', 'Landowners', 'Next steps']);
    expect(titles({ primary: 'solar', hybridWith: ['wind'] })).toContain('Turbines');
  });

  it('a Solar AOI never has a wind-only section on, even from a remembered place or link', () => {
    const open = { id: 'a', variationId: 'v', version: null, land: null, error: null, sections: ['layout', 'turbines', 'wind', 'land'], detail: { type: SOLAR } } as unknown as OpenAoi;
    expect(sectionsOf(open)).toEqual(['layout', 'land']);
    expect(sectionsOf({ ...open, detail: null })).toEqual(['layout', 'turbines', 'wind']);
  });
});

describe('the Type filter and the create box', () => {
  const aoi = (type?: unknown) => ({ type }) as Pick<AoiSummary, 'type'>;
  it('All, or one kind; a hybrid counts for each of its kinds; no type is Wind', () => {
    expect(matchesType(aoi(), 'wind')).toBe(true);
    expect(matchesType(aoi(SOLAR), 'wind')).toBe(false);
    expect(matchesType(aoi({ primary: 'solar', hybridWith: ['battery'] }), 'battery')).toBe(true);
    expect(matchesType(aoi(SOLAR), 'all')).toBe(true);
    expect(typeFilterFromText('solar')).toBe('solar');
    expect(typeFilterFromText('rubbish')).toBe('all');
  });

  it('the create draft keeps its type through a reload; an edit draft never carries one', () => {
    const d = newDraft('create', 'X', { aoiType: { primary: 'solar', hybridWith: ['battery'] } });
    expect(parseDraft(JSON.parse(JSON.stringify(d)))?.aoiType).toEqual({ primary: 'solar', hybridWith: ['battery'] });
    expect(parseDraft({ ...d, aoiType: { primary: 'tidal' } })?.aoiType).toBeUndefined();
    expect(parseDraft({ ...newDraft('edit', 'X', { aoiId: 'a', variationId: 'v' }), aoiType: SOLAR })?.aoiType).toBeUndefined();
  });

  it('draws the choice and the icons', () => {
    const html = renderToStaticMarkup(createElement(AoiTypeFields, { value: { primary: 'solar', hybridWith: ['battery'] }, onChange: () => undefined }));
    expect(html).toContain('Wind');
    expect(html).toContain('Hybrid with');
    expect(html).toMatch(/aria-checked="true"[^>]*>.*Solar/);
    const icon = renderToStaticMarkup(createElement(AoiTypeIcon, { type: { primary: 'solar', hybridWith: ['battery'] } }));
    expect(icon).toContain('Solar + Battery');
    expect(icon).toContain('aoi-type-icon__second');
    expect(renderToStaticMarkup(createElement(AoiTypeIcon, { type: undefined }))).toContain('aria-label="Wind"');
  });
});

describe('"Not now" on the name box', () => {
  const memory = (): Pick<Storage, 'getItem' | 'setItem'> => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
  };
  it('holds for 12 hours in this browser, then the box asks again', () => {
    const s = memory();
    expect(notNowActive(1_000, s)).toBe(false);
    rememberNotNow(1_000, s);
    expect(s.getItem(NOT_NOW_KEY)).toBe('1000');
    expect(notNowActive(1_000 + NOT_NOW_MS - 1, s)).toBe(true);
    expect(notNowActive(1_000 + NOT_NOW_MS, s)).toBe(false);
    expect(notNowActive(1_000, null)).toBe(false);
  });
});
