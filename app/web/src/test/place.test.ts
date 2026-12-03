// A reload comes back where the user was; a link beats the stored place; an AOI that no longer exists falls back home.
import { describe, expect, it } from 'vitest';
import { readPlace, startPlace, type Place } from '../state/place';

const place: Place = { aoiId: 'aoi-1', variationId: 'v2', sections: ['layout', 'turbines'], focus: 'turbines', tab: 'aois', editing: false };
const storage = (v: unknown) => ({ getItem: () => (typeof v === 'string' ? v : JSON.stringify(v)) });

describe('coming back after a reload', () => {
  it('restores the AOI, variation, sections and section in front (the map position is kept with the view)', () => {
    const stored = readPlace(storage(place));
    expect(stored).toEqual(place);
    expect(startPlace('', stored, ['aoi-1', 'aoi-2'])).toEqual({ kind: 'place', place });
  });
  it('a shared link beats the stored place', () => {
    expect(startPlace('#aoi=aoi-2&s=wind', place, ['aoi-1', 'aoi-2'])).toEqual({ kind: 'link' });
  });
  it('an AOI that no longer exists falls back to the home map; nothing stored shows the home map', () => {
    expect(startPlace('', place, ['aoi-2'])).toEqual({ kind: 'home', tab: 'layers' });
    expect(startPlace('', null, [])).toEqual({ kind: 'home', tab: 'layers' });
    expect(startPlace('', { ...place, aoiId: null }, [])).toEqual({ kind: 'home', tab: 'aois' });
  });
  it('reads a damaged or blocked store as nothing', () => {
    expect(readPlace(storage('{not json'))).toBeNull();
    expect(readPlace({ getItem: () => { throw new Error('blocked'); } })).toBeNull();
    expect(readPlace(null)).toBeNull();
  });
});
