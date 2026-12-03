// Brolga & wetlands rules (docs/aoi-model.md "Brolga & wetlands contract"). Synthetic shapes at real Victorian
// coordinates (EPSG:7855 metres near 145.9°E, 37.9°S). Preliminary prospecting information only.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { deriveLand, type RuleSourceFeature } from '../src/land.ts';
import { BROLGA_REACH_M, defaultRules, normaliseRules } from '../src/rules.ts';
import {
  answerSetback,
  drawnWetlandSources,
  effectiveWetlands,
  familyOf,
  normaliseWetlands,
  wetlandKey,
  wetlandLabel,
  wetlandCorridors,
  wetlandSetbacks,
  WETLAND_SEARCH_M,
  type BreedingRecord,
  type WetlandRecord,
} from '../src/wetlands.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const E0 = 400_000;
const N0 = 5_800_000;
const ll = (x: number, y: number): number[] => transform.inverse([E0 + x, N0 + y]);
const square = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon' as const,
  coordinates: [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]],
});
const wet = (id: string, x: number, y: number, size = 100): RuleSourceFeature => ({ id, g: square(x, y, x + size, y + size) });

// A 4 km square AOI; wetlands inside, 800 m away, 2.5 km away and 11 km away (beyond the 10 km search).
const boundary = square(0, 0, 4000, 4000);
const sources = [wet('408:1', 1000, 1000), wet('411:2', 4800, 2000), wet('409:3', 6500, 2000), wet('410:4', 15_000, 2000)];
const rec = (sourceId: string, answer: WetlandRecord['answer'], extra: Partial<WetlandRecord> = {}): WetlandRecord => ({ id: `wl-${sourceId.replace(':', '-')}`, sourceId, answer, ...extra });

describe('which wetlands are checked', () => {
  it('searches 10 km out, the Brolga & wetlands reach (owner, 30 Nov 2026; was 5 km)', () => {
    expect(WETLAND_SEARCH_M).toBe(BROLGA_REACH_M);
    expect(BROLGA_REACH_M).toBe(10_000);
    const keys = effectiveWetlands(boundary, [...sources, wet('410:6', 10_000, 2000), wet('410:7', 13_900, 2000)], [], 50).map((w) => w.key);
    expect(keys).toContain('410:6'); // 6 km out: listed now
    expect(keys).toContain('410:7'); // 9.9 km out
    expect(keys).not.toContain('410:4'); // 11 km out
  });

  it('settles far and deep wetlands from their box: one deep inside a big AOI is kept, one past 10 km is not', () => {
    // A 30 km square AOI: a wetland in the middle is 15 km from every edge, so no corner is "near" an edge.
    const big = square(0, 0, 30_000, 30_000);
    const keys = effectiveWetlands(big, [wet('409:1', 15_000, 15_000), wet('409:2', 40_100, 15_000), wet('409:3', 39_000, 15_000, 2000)], [], 50).map((w) => w.key);
    expect(keys.sort()).toEqual(['409:1', '409:3']); // 409:3 spans 9-11 km out: its near corners count
  });

  it('keeps wetlands within the search; unchecked: modelled = potential breeding 300 m, others the plain distance', () => {
    const out = effectiveWetlands(boundary, sources, [], 50);
    expect(out.map((w) => [w.key, w.family, w.answer, w.checked, w.setbackM])).toEqual([
      ['408:1', 'modelled', 'possible-breeding', false, 300],
      ['409:3', 'international', 'wetland', false, 50],
      ['411:2', 'state', 'wetland', false, 50],
    ]);
  });

  it('pieces of one wetland are one wetland', () => {
    expect(wetlandKey('411:5:2')).toBe('411:5');
    expect(wetlandKey('408:17')).toBe('408:17');
    const out = effectiveWetlands(boundary, [wet('411:5:0', 1000, 1000), wet('411:5:1', 1100, 1000)], [], 50);
    expect(out).toHaveLength(1);
    expect(out[0]!.parts).toHaveLength(2);
    expect(familyOf('wl-abc')).toBe('drawn');
  });

  it('says which could affect the site at the largest setback (900 m)', () => {
    const out = effectiveWetlands(boundary, sources, [], 50);
    expect(Object.fromEntries(out.map((w) => [w.key, w.canAffect]))).toEqual({ '408:1': true, '411:2': true, '409:3': false });
  });

  it('a wetland drawn by hand is checked like any other', () => {
    const drawn: WetlandRecord = { id: 'wl-hand', sourceId: null, geometry: square(2000, 2000, 2100, 2100), answer: 'possible-breeding' };
    const out = effectiveWetlands(boundary, sources, [drawn], 50);
    expect(out.find((w) => w.key === 'wl-hand')).toMatchObject({ family: 'drawn', checked: true, setbackM: 300 });
    expect(drawnWetlandSources([drawn]).map((s) => s.id)).toEqual(['wl-hand']);
  });
});

describe('setbacks', () => {
  it('four answers: 0 m, the plain distance, 300 m, 900 m (never below the plain distance)', () => {
    expect([answerSetback('not-wetland', 50), answerSetback('wetland', 50), answerSetback('possible-breeding', 50), answerSetback('breeding', 50)]).toEqual([0, 50, 300, 900]);
    expect(answerSetback('possible-breeding', 400)).toBe(400);
    expect(wetlandLabel('wetland', 50)).toBe('Wetland setback (50 m)');
    expect(wetlandLabel('possible-breeding', 300)).toBe('Potential Brolga breeding wetland buffer (300 m)');
    expect(wetlandLabel('breeding', 900)).toBe('Brolga breeding wetland buffer (900 m)');
  });

  it('a possible breeding wetland within 2 km of a breeding one gets 900 m; further away it keeps 300 m', () => {
    // 408:1 at x=1000; 411:2 at x=4800 (3.7 km apart); a third possible at x=2500 (1.4 km from 408:1).
    const more = [...sources, wet('408:9', 2500, 1000)];
    const records = [rec('408:1', 'breeding'), rec('411:2', 'possible-breeding'), rec('408:9', 'possible-breeding')];
    const out = effectiveWetlands(boundary, more, records, 50);
    const by = Object.fromEntries(out.map((w) => [w.key, [w.setbackM, w.nearBreeding]]));
    expect(by).toEqual({ '408:1': [900, false], '408:9': [900, true], '409:3': [50, false], '411:2': [300, false] });
    expect(wetlandSetbacks(out)['408:9']!.label).toBe('Brolga breeding wetland buffer (900 m)');
  });

  it('does not depend on the order of the wetlands or the records', () => {
    const more = [...sources, wet('408:9', 2500, 1000)];
    const records = [rec('408:1', 'breeding'), rec('411:2', 'not-wetland'), rec('408:9', 'possible-breeding')];
    const a = effectiveWetlands(boundary, more, records, 50).map((w) => [w.key, w.setbackM]);
    const b = effectiveWetlands(boundary, [...more].reverse(), [...records].reverse(), 50).map((w) => [w.key, w.setbackM]);
    expect(b).toEqual(a);
  });

  it('not a wetland cuts nothing', () => {
    const out = effectiveWetlands(boundary, sources, [rec('408:1', 'not-wetland')], 50);
    expect(wetlandSetbacks(out)['408:1']).toBeUndefined();
  });
});

describe('the wetlands land rule with per-wetland setbacks', () => {
  const rules = defaultRules();
  const input = (records: WetlandRecord[]) => {
    const eff = effectiveWetlands(boundary, sources, records, 50);
    return { boundary, rules, sources: { wetlands: sources }, dwellingCircles: [], keepOuts: [], wetlandSetbacks: wetlandSetbacks(eff) };
  };

  it('buffers each wetland by its own distance and names it', () => {
    const land = deriveLand(input([rec('408:1', 'breeding')]));
    const wet = land.rules.find((r) => r.key === 'wetlands')!;
    // A 100 m square grown by 900 m: 100² + 4 × 100 × 900 + π × 900² ≈ 291.5 ha, all inside the AOI.
    expect(wet.excludedHa!).toBeGreaterThan(290);
    expect(wet.excludedHa!).toBeLessThan(292);
    const [lon, lat] = ll(1050, 1700); // 650 m north of the wetland
    expect(land.whyExcluded(lon!, lat!)).toEqual([{ key: 'wetlands', label: 'Brolga breeding wetland buffer (900 m)' }]);
    const [lon2, lat2] = ll(1050, 1120);
    expect(land.whyExcluded(lon2!, lat2!)[0]!.label).toBe('Brolga breeding wetland buffer (900 m)');
  });

  it('"not Brolga habitat" has the plain distance; not a wetland frees its land', () => {
    const plain = deriveLand(input([rec('408:1', 'wetland')])).rules.find((r) => r.key === 'wetlands')!.excludedHa!;
    // 408:1 grown by 50 m: 100² + 4 × 100 × 50 + π × 50² ≈ 3.79 ha (the other wetlands are outside the AOI).
    expect(plain).toBeGreaterThan(3.7);
    expect(plain).toBeLessThan(3.9);
    const freed = deriveLand(input([rec('408:1', 'not-wetland')])).rules.find((r) => r.key === 'wetlands')!.excludedHa!;
    expect(freed).toBe(0);
    const land = deriveLand(input([rec('408:1', 'wetland')]));
    const [lon, lat] = ll(1050, 1120);
    expect(land.whyExcluded(lon!, lat!)).toEqual([{ key: 'wetlands', label: 'Wetland setback (50 m)' }]);
    // Unchecked, the modelled wetland is a potential breeding wetland: 300 m.
    const [lon3, lat3] = ll(1050, 1300);
    expect(deriveLand(input([])).whyExcluded(lon3!, lat3!)).toEqual([{ key: 'wetlands', label: 'Potential Brolga breeding wetland buffer (300 m)' }]);
  });
});

describe('reading a version file', () => {
  it('keeps valid records, drops the rest', () => {
    const raw = [
      { id: 'wl-1', sourceId: '408:1', answer: 'breeding', note: 'n', by: 'x', at: 'y' },
      { id: 'wl-2', sourceId: null, geometry: square(0, 0, 100, 100), answer: 'wetland' },
      { id: 'wl-3', sourceId: null, answer: 'wetland' }, // drawn without an outline
      { id: 'wl-4', sourceId: '408:2', answer: 'swamp' },
      { id: 'wl-1', sourceId: '408:3', answer: 'wetland' }, // id twice
      null,
    ];
    expect(normaliseWetlands(raw).map((r) => r.id)).toEqual(['wl-1', 'wl-2']);
    expect(normaliseWetlands(undefined)).toEqual([]);
  });
});

describe('handbook rules (Brolga appendix)', () => {
  const now = new Date('2026-11-20T00:00:00Z');
  const pt = (id: string, x: number, y: number, year?: number, accM?: number): BreedingRecord => ({
    id,
    g: { type: 'Point', coordinates: ll(x, y) },
    a: { ...(year ? { year } : {}), ...(accM !== undefined ? { accM } : {}) },
  });

  it('a modelled wetland under 0.10 ha gets no Brolga buffer (plain wetland); 0.10 ha or more: 300 m', () => {
    const tiny = { id: '408:5', g: square(1500, 1500, 1530, 1530) }; // 0.09 ha
    const big = { id: '408:6', g: square(2500, 2500, 2532, 2532) }; // 0.10 ha
    const out = effectiveWetlands(boundary, [tiny, big], [], 50);
    const by = Object.fromEntries(out.map((w) => [w.key, [w.answer, w.setbackM, w.small, w.basis]]));
    expect(by['408:5']).toEqual(['wetland', 50, true, 'No Brolga buffer: under 0.10 ha (plain wetland setback 50 m)']);
    expect(by['408:6']).toEqual(['possible-breeding', 300, false, '300 m: modelled potential breeding wetland']);
  });

  it('a breeding record from the last 20 years inside a wetland suggests breeding (900 m); an older one does not', () => {
    const recent = effectiveWetlands(boundary, sources, [], 50, undefined, [pt('404:1', 1050, 1050, 2015)], now);
    const w = recent.find((x) => x.key === '408:1')!;
    expect([w.answer, w.setbackM, w.checked, w.suggested]).toEqual(['breeding', 900, false, { year: 2015, recordId: '404:1' }]);
    expect(w.basis).toBe('900 m: breeding suggested by a record (2015)');
    const old = effectiveWetlands(boundary, sources, [], 50, undefined, [pt('404:1', 1050, 1050, 2005)], now);
    expect(old.find((x) => x.key === '408:1')!.suggested).toBeNull();
    // The owner's answer wins over the suggestion.
    const overruled = effectiveWetlands(boundary, sources, [rec('408:1', 'not-wetland')], 50, undefined, [pt('404:1', 1050, 1050, 2015)], now);
    expect(overruled.find((x) => x.key === '408:1')!.setbackM).toBe(0);
  });

  it('accuracy circles: one wetland -> it; several in a circle under 1 km -> the nearest; 1 km or more -> none', () => {
    const two = [wet('408:1', 1000, 1000), wet('408:2', 1400, 1000)];
    // Between the two: 200 m from 408:1's edge, 100 m from 408:2's; a 500 m circle holds both -> the nearest.
    const near = effectiveWetlands(boundary, two, [], 50, undefined, [pt('403:1', 1300, 1050, 2016, 500)], now);
    expect(near.filter((w) => w.suggested).map((w) => w.key)).toEqual(['408:2']);
    const wide = effectiveWetlands(boundary, two, [], 50, undefined, [pt('403:1', 1300, 1050, 2016, 1200)], now);
    expect(wide.some((w) => w.suggested)).toBe(false);
    const one = effectiveWetlands(boundary, [wet('408:1', 1000, 1000)], [], 50, undefined, [pt('403:1', 2500, 1050, 2016, 2000)], now);
    expect(one[0]!.suggested?.year).toBe(2016);
    expect(effectiveWetlands(boundary, sources, [], 50, undefined, [pt('404:9', 1050, 1050)], now).some((w) => w.suggested)).toBe(false);
  });

  it('2 km home range: every wetland (not "not a wetland", not under 0.10 ha) near a breeding one gets 900 m', () => {
    const more = [...sources, wet('409:7', 2500, 1000), { id: '408:8', g: square(1800, 1000, 1820, 1020) }];
    const out = effectiveWetlands(boundary, more, [rec('408:1', 'breeding'), rec('409:7', 'wetland')], 50);
    const by = Object.fromEntries(out.map((w) => [w.key, [w.setbackM, w.nearBreeding, w.homeOf]]));
    expect(by['409:7']).toEqual([900, true, ['408:1']]);
    expect(by['408:8']).toEqual([50, false, []]);
    expect(out.find((w) => w.key === '409:7')!.basis).toBe('900 m: within 2 km of a breeding wetland');
    const notWet = effectiveWetlands(boundary, more, [rec('408:1', 'breeding'), rec('409:7', 'not-wetland')], 50);
    expect(notWet.find((w) => w.key === '409:7')!.setbackM).toBe(0);
  });

  it('corridors: breeding-member pairs at 900 m, member-member pairs at 0 m, each pair once', () => {
    const more = [...sources, wet('409:7', 2500, 1000), wet('410:8', 1000, 2500)];
    const out = effectiveWetlands(boundary, more, [rec('408:1', 'breeding')], 50);
    expect(wetlandCorridors(out)).toEqual([
      { a: '408:1', b: '409:7', m: 900 },
      { a: '408:1', b: '410:8', m: 900 },
      { a: '409:7', b: '410:8', m: 0 },
    ]);
    expect(wetlandCorridors(effectiveWetlands(boundary, more, [], 50))).toEqual([]);
  });

  it('the corridor hull adds land between the buffers, named only where no buffer covers it', () => {
    // Two 100 m wetlands 1.9 km apart: their 900 m buffers barely meet; the hull fills the waist between them.
    const pair = [wet('408:1', 1000, 1500), wet('408:2', 3000, 1500)];
    const eff = effectiveWetlands(boundary, pair, [rec('408:1', 'breeding')], 50);
    const base = { boundary, rules: defaultRules(), sources: { wetlands: pair }, dwellingCircles: [], keepOuts: [], wetlandSetbacks: wetlandSetbacks(eff) };
    const without = deriveLand(base).rules.find((r) => r.key === 'wetlands')!.excludedHa!;
    const land = deriveLand({ ...base, wetlandCorridors: wetlandCorridors(eff) });
    const withC = land.rules.find((r) => r.key === 'wetlands')!.excludedHa!;
    expect(withC).toBeGreaterThan(without);
    const [lon, lat] = ll(2050, 1550 + 860);
    expect(land.whyExcluded(lon!, lat!)).toEqual([{ key: 'wetlands', label: 'Brolga movement corridor' }]);
    const [lon2, lat2] = ll(1050, 1550 + 500);
    expect(land.whyExcluded(lon2!, lat2!)).toEqual([{ key: 'wetlands', label: 'Brolga breeding wetland buffer (900 m)' }]);
  });

  it('flocking areas are an always-on land rule, used as drawn', () => {
    expect(normaliseRules({ brolgaFlocking: { on: false } }).brolgaFlocking).toEqual({ on: true });
    const flock = { id: '420:1', g: square(500, 500, 1500, 1500) };
    const land = deriveLand({ boundary, rules: defaultRules(), sources: { brolgaFlocking: [flock] }, dwellingCircles: [], keepOuts: [] });
    const f = land.rules.find((x) => x.key === 'brolgaFlocking')!;
    expect(f.excludedHa!).toBeGreaterThan(99);
    expect(f.excludedHa!).toBeLessThan(101);
    const [lon, lat] = ll(1000, 1000);
    expect(land.whyExcluded(lon!, lat!).map((x) => x.label)).toContain('Brolga flocking area');
  });
});
