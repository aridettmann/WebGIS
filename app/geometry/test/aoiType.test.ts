// AOI types and the sections each shows (owner, 7 Dec 2026).
import { describe, expect, it } from 'vitest';
import {
  GENERAL_SECTIONS,
  SECTION_ORDER,
  SECTIONS_BY_KIND,
  WIND_SECTIONS,
  aoiTypeLabel,
  checkAoiType,
  hasKind,
  readAoiType,
  sectionsForType,
  showsTurbineTools,
} from '../src/aoiType';

describe('AOI type', () => {
  it('reads Wind for an AOI without a type, or with one that cannot be read', () => {
    for (const raw of [undefined, null, 'solar', {}, { primary: 'tidal' }, { primary: 'solar', hybridWith: 'battery' }]) {
      expect(readAoiType(raw)).toEqual({ primary: 'wind', hybridWith: [] });
    }
  });

  it('checks a type: hybrids in a fixed order, no repeats, never the primary', () => {
    expect(checkAoiType({ primary: 'solar', hybridWith: ['battery', 'battery', 'solar'] })).toEqual({ primary: 'solar', hybridWith: ['battery'] });
    expect(checkAoiType({ primary: 'battery', hybridWith: ['solar', 'wind'] })).toEqual({ primary: 'battery', hybridWith: ['wind', 'solar'] });
    expect(checkAoiType({ primary: 'wind' })).toEqual({ primary: 'wind', hybridWith: [] });
    expect(checkAoiType({ primary: 'wind', hybridWith: ['hydro'] })).toBeNull();
    expect(checkAoiType(['wind'])).toBeNull();
  });

  it('labels a type in plain words', () => {
    expect(aoiTypeLabel(readAoiType(undefined))).toBe('Wind');
    expect(aoiTypeLabel({ primary: 'solar', hybridWith: ['battery'] })).toBe('Solar + Battery');
    expect(hasKind({ primary: 'solar', hybridWith: ['battery'] }, 'battery')).toBe(true);
  });
});

describe('sections per type', () => {
  const wind = sectionsForType({ primary: 'wind', hybridWith: [] });
  const solar = sectionsForType({ primary: 'solar', hybridWith: [] });

  it('Wind shows exactly the sections of today (everything but the separate Available land)', () => {
    expect(wind).toEqual(SECTION_ORDER.filter((s) => s !== 'land'));
  });

  it('Solar and Battery hide the wind-only sections and keep the general ones, with Available land', () => {
    for (const s of WIND_SECTIONS) expect(solar).not.toContain(s);
    for (const s of GENERAL_SECTIONS) expect(solar).toContain(s);
    expect(solar).toContain('land');
    expect(sectionsForType({ primary: 'battery', hybridWith: [] })).toEqual(solar);
    expect(solar).toEqual(['layout', 'dwellings', 'vegetation', 'heritage', 'land', 'grid', 'topography', 'regional', 'planning', 'landowners', 'nextsteps']);
  });

  it('a hybrid shows the sections of each of its kinds; with wind the free land is in Turbines', () => {
    expect(sectionsForType({ primary: 'solar', hybridWith: ['battery'] })).toEqual(solar);
    expect(sectionsForType({ primary: 'solar', hybridWith: ['wind'] })).toEqual(wind);
    expect(showsTurbineTools({ primary: 'solar', hybridWith: ['wind'] })).toBe(true);
    expect(showsTurbineTools({ primary: 'battery', hybridWith: ['solar'] })).toBe(false);
  });

  it('every kind lists only known sections (later solar-only sections are added here)', () => {
    for (const list of Object.values(SECTIONS_BY_KIND)) for (const s of list) expect(SECTION_ORDER).toContain(s);
  });
});
