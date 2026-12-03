// Runways grouped into airports (26 Nov 2026: "these are all one runway / well one airport").
import { describe, expect, it } from 'vitest';
import { airportGroups, choicesOf, type RunwayInfo } from '../airports/runwayActions';
import type { OpenAoi } from '../state/store';

const rw = (id: string, a: [number, number], b: [number, number], airport: string | null = null): RunwayInfo =>
  ({ id, name: 'Unnamed runway', ends: [a, b], lengthM: 0, elevM: [null, null], suggestion: null, airport: airport ? { name: airport, hierarchy: 3 } : null }) as RunwayInfo;

describe('airport groups', () => {
  it('pieces of one strip and crossing runways are one airport; a runway 5 km away is another', () => {
    const list = [
      // Three pieces of one airport (as Vicmap has them), meeting at one point.
      rw('p1', [146.42396, -38.29664], [146.42617, -38.29555]),
      rw('p2', [146.42471, -38.29489], [146.42617, -38.29555]),
      rw('p3', [146.42617, -38.29555], [146.4286, -38.29435]),
      // Two runways crossing in an X.
      rw('x1', [146.46508, -38.2155], [146.47656, -38.20649]),
      rw('x2', [146.46541, -38.2051], [146.47577, -38.20613]),
      // Far away.
      rw('far', [146.6282, -38.3227], [146.6364, -38.3237]),
    ];
    const groups = airportGroups(list).map((g) => g.map((r) => r.id).sort());
    expect(groups).toHaveLength(3);
    expect(groups).toContainEqual(['p1', 'p2', 'p3']);
    expect(groups).toContainEqual(['x1', 'x2']);
    expect(groups).toContainEqual(['far']);
  });

  it('the same named airport point joins runways further apart', () => {
    const list = [rw('a', [146.0, -38.0], [146.01, -38.0], 'TESTVILLE'), rw('b', [146.0, -38.02], [146.01, -38.02], 'TESTVILLE')];
    expect(airportGroups(list)).toHaveLength(1);
  });
});

describe('one airport, one size', () => {
  it('a crossing runway with no choice of its own takes its airport size (Lethbridge, sized before sizes went per airport)', () => {
    const x1 = rw('rw-x1', [146.46508, -38.2155], [146.47656, -38.20649]);
    const x2 = rw('rw-x2', [146.46541, -38.2051], [146.47577, -38.20613]);
    const open = { id: 'a', variationId: 'v', version: { settings: { runways: { 'rw-x1': { option: 'small', ends: x1.ends, elevM: [100, 100] } } } } } as unknown as OpenAoi;
    const got = choicesOf(open, { key: 'a|v', pending: null, list: [x1, x2] });
    expect(got['rw-x1']?.option).toBe('small');
    expect(got['rw-x2']?.option).toBe('small');
    // Without the list (not loaded yet) only the saved one.
    expect(choicesOf(open, { key: 'a|v', pending: null })['rw-x2']).toBeUndefined();
  });
});
