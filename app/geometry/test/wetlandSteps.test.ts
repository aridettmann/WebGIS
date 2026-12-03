// "How the buffers were worked out": the diagram's endings and counts are read from the same fields the buffers
// use, every wetland lands on exactly one ending, and "Why this buffer?" finds the record, the measuring line and
// the setback without that record. Synthetic shapes at real Victorian coordinates (EPSG:7855).
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { deriveLand, type RuleSourceFeature } from '../src/land.ts';
import { defaultRules } from '../src/rules.ts';
import { ENDINGS, closestEdges, countEndings, endingDistance, endingOf, wetlandBuffer, whyBuffer, type WetlandInputs } from '../src/wetlandSteps.ts';
import { effectiveWetlands, wetlandSetbacks, WETLAND_SEARCH_M, type BreedingRecord, type WetlandRecord } from '../src/wetlands.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const transform = proj4('EPSG:4326', MGA55);
const ll = (x: number, y: number): number[] => transform.inverse([400_000 + x, 5_800_000 + y]);
const square = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon' as const,
  coordinates: [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]],
});
const wet = (id: string, x: number, y: number, size = 100): RuleSourceFeature => ({ id, g: square(x, y, x + size, y + size) });
const now = new Date('2026-11-26T00:00:00Z');
const pt = (id: string, x: number, y: number, year: number, accM?: number): BreedingRecord => ({ id, g: { type: 'Point', coordinates: ll(x, y) }, a: { year, ...(accM ? { accM } : {}) } });
const rec = (sourceId: string, answer: WetlandRecord['answer']): WetlandRecord => ({ id: `wl-${sourceId.replace(':', '-')}`, sourceId, answer });

const boundary = square(0, 0, 4000, 4000);
// 408:1 breeding by a record; 409:2 1.5 km from it (near); 408:3 2.5 km from it (potential, modelled);
// 411:4 far (plain); 408:5 under 0.10 ha near the breeding one (plain); 410:6 answered "not a wetland".
const sources = [wet('408:1', 1000, 1000), wet('409:2', 2600, 1000), wet('408:3', 3600, 1000), wet('411:4', 1000, 3800), { id: '408:5', g: square(1300, 1000, 1320, 1020) }, wet('410:6', 3000, 3000)];
const records = [rec('410:6', 'not-wetland')];
const breedingRecords = [pt('404:1', 1050, 1050, 2012, 10), pt('405:9', 3650, 3650, 2001)];
const inputs: WetlandInputs = { boundary, sources, records, plainM: 50, breedingRecords, now };
const eff = effectiveWetlands(boundary, sources, records, 50, WETLAND_SEARCH_M, breedingRecords, now);

describe('the decision diagram', () => {
  it('every wetland lands on exactly one ending, and its distance is the setback the buffers use', () => {
    const counts = countEndings(eff);
    expect(ENDINGS.reduce((t, e) => t + counts[e].n, 0)).toBe(eff.length);
    expect(new Set(ENDINGS.flatMap((e) => counts[e].keys)).size).toBe(eff.length);
    const setbacks = wetlandSetbacks(eff);
    for (const w of eff) {
      expect(endingDistance(endingOf(w), 50)).toBe(w.setbackM);
      // The land rule gets the same distance (not-a-wetland ones cut nothing).
      expect(setbacks[w.key]?.m ?? 0).toBe(w.setbackM);
    }
    expect(Object.fromEntries(eff.map((w) => [w.key, endingOf(w)]))).toEqual({
      '408:1': 'breeding',
      '409:2': 'near',
      '408:3': 'potential',
      '411:4': 'plain',
      '408:5': 'plain',
      '410:6': 'none',
    });
    expect(counts.breeding).toEqual({ n: 1, unanswered: 1, keys: ['408:1'] });
    expect(counts.none.unanswered).toBe(0);
  });

  it('a bigger plain distance raises every ending the same way the buffers do', () => {
    const wide = effectiveWetlands(boundary, sources, records, 400, WETLAND_SEARCH_M, breedingRecords, now);
    for (const w of wide) expect(endingDistance(endingOf(w), 400)).toBe(w.setbackM);
  });
});

describe('why this buffer', () => {
  it('a wetland near a breeding one: the breeding wetland, its record, the gap edge to edge, and the setback without the record', () => {
    const why = whyBuffer('409:2', eff, inputs)!;
    expect(why.ending).toBe('near');
    expect(why.isDefault).toBe(true);
    expect(why.breeding?.key).toBe('408:1');
    expect(why.breeding?.answered).toBe(false);
    expect(why.breeding?.record).toMatchObject({ id: '404:1', year: 2012, accM: 10, circleM: 500, edgeM: 0 });
    expect(why.gap!.m).toBeCloseTo(1500, 0);
    expect(why.withoutRecord).toEqual({ setbackM: 50, ending: 'plain', stillBy: null }); // not modelled: the plain distance
  });

  it('a second record pointing to the same breeding wetland keeps it: "still" names that record', () => {
    const two = [...breedingRecords, pt('404:2', 1080, 1020, 2015)];
    const e2 = effectiveWetlands(boundary, sources, records, 50, WETLAND_SEARCH_M, two, now);
    const why = whyBuffer('409:2', e2, { ...inputs, breedingRecords: two })!;
    expect(why.withoutRecord).toEqual({ setbackM: 900, ending: 'near', stillBy: { year: 2012, recordId: '404:1' } });
  });

  it('a wetland beyond 2 km: the nearest breeding wetland and its distance', () => {
    const why = whyBuffer('408:3', eff, inputs)!;
    expect(why.ending).toBe('potential');
    expect(why.gap!.m).toBeCloseTo(2500, 0);
    expect(why.withoutRecord?.setbackM).toBe(300);
  });

  it('a breeding wetland answered by hand has no record to discount', () => {
    const answered = [...records, rec('408:1', 'breeding')];
    const e2 = effectiveWetlands(boundary, sources, answered, 50, WETLAND_SEARCH_M, breedingRecords, now);
    const why = whyBuffer('408:1', e2, { ...inputs, records: answered })!;
    expect(why.ending).toBe('breeding');
    expect(why.isDefault).toBe(false);
    expect(why.breeding?.answered).toBe(true);
    expect(why.withoutRecord).toBeNull();
    expect(why.gap).toBeNull();
  });

  it('closest edges: overlapping outlines are 0 m apart', () => {
    expect(closestEdges([square(0, 0, 100, 100)], [square(50, 50, 300, 300)])!.m).toBe(0);
    expect(closestEdges([square(0, 0, 100, 100)], [square(400, 0, 500, 100)])!.m).toBeCloseTo(300, 3);
  });
});

describe('step shapes', () => {
  it('the 900 m buffers drawn are the land rule\'s own buffers inside the AOI', () => {
    const near = eff.filter((w) => ['breeding', 'near'].includes(endingOf(w)));
    const whole = wetlandBuffer(near, 900)!;
    expect(whole.coordinates.length).toBeGreaterThan(0);
    const land = deriveLand({ boundary, rules: defaultRules(), sources: { wetlands: sources }, dwellingCircles: [], keepOuts: [], wetlandSetbacks: wetlandSetbacks(eff) });
    // A point 800 m north of 408:1 is in both; 1,000 m north is in neither.
    const [lon, lat] = ll(1050, 1100 + 800);
    expect(land.whyExcluded(lon!, lat!).map((x) => x.label)).toContain('Brolga breeding wetland buffer (900 m)');
    const inWhole = (x: number, y: number): boolean => {
      const [px, py] = ll(x, y);
      return whole.coordinates.some((poly) => {
        let hit = false;
        for (const ring of poly)
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i]!;
            const [xj, yj] = ring[j]!;
            if (yi! > py! !== yj! > py! && px! < xi! + ((py! - yi!) * (xj! - xi!)) / (yj! - yi!)) hit = !hit;
          }
        return hit;
      });
    };
    expect(inWhole(1050, 1100 + 800)).toBe(true);
    expect(inWhole(1050, 1100 + 1000)).toBe(false);
  });
});
