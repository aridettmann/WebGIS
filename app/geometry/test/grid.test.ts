// Grid: readers, distances from the AOI, headline words, route numbers.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import {
  BoundaryDistance,
  gridHeadline,
  kmWords,
  nearestLine,
  nearestPoint,
  nextSubstationName,
  normaliseGridSettings,
  normaliseRoutes,
  normaliseSubstations,
  pointsNearRoute,
  routeLengthKm,
  voltageWords,
} from '../src/grid.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const t = proj4('EPSG:4326', MGA55);
const ll = (x: number, y: number): [number, number] => t.inverse([400_000 + x, 5_800_000 + y]) as [number, number];
const boundary = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(1000, 0), ll(1000, 1000), ll(0, 1000), ll(0, 0)]] };

describe('readers', () => {
  it('keeps valid substations and routes only', () => {
    expect(normaliseSubstations([{ id: 'ss-1', name: ' A ', lon: 145, lat: -38 }, { id: 'ss-1', name: 'dup', lon: 145, lat: -38 }, { id: 'x', lon: 0, lat: 0 }, null])).toEqual([{ id: 'ss-1', name: 'A', lon: 145, lat: -38 }]);
    expect(normaliseRoutes([{ id: 'rt-1', name: '', coordinates: [[145, -38], [145.1, -38]] }, { id: 'rt-2', coordinates: [[145, -38]] }])).toEqual([{ id: 'rt-1', name: 'Connection route', coordinates: [[145, -38], [145.1, -38]] }]);
    expect(normaliseGridSettings({ routeM: 250 })).toEqual({ routeM: 250 });
    expect(normaliseGridSettings({ routeM: -1 })).toEqual({ routeM: 100 });
    expect(nextSubstationName([{ name: 'Substation 1' }, { name: 'Substation 3' }])).toBe('Substation 2');
  });
});

describe('distances', () => {
  const bd = new BoundaryDistance(boundary);
  it('points: 0 inside, metres outside', () => {
    expect(bd.toPoint(...ll(500, 500))).toBe(0);
    expect(bd.toPoint(...ll(1500, 500))).toBeCloseTo(500, 0);
  });
  it('lines: 0 when crossing, else the gap', () => {
    expect(bd.toLine([ll(-500, 500), ll(1500, 500)])).toBe(0);
    expect(bd.toLine([ll(-500, 3000), ll(1500, 3000)])).toBeCloseTo(2000, 0);
  });
  it('nearest line (ties: higher voltage) and station; headline words', () => {
    const line = (id: string, y: number, kv?: number) => ({ id, g: { type: 'LineString', coordinates: [ll(-5000, y), ll(5000, y)] }, a: kv ? { kv, name: id } : {} });
    const best = nearestLine(boundary, [line('a', 5200, 66), line('b', 4200, 220), line('c', 4200, 500)]);
    expect([best?.id, best?.kv, Math.round(best!.m)]).toEqual(['c', 500, 3200]);
    const st = nearestPoint(boundary, [{ g: { type: 'Point', coordinates: ll(500, -18000) }, n: 'far' }, { g: { type: 'Point', coordinates: ll(500, 5000) }, n: 'near' }]);
    expect([st?.item.n, Math.round(st!.m)]).toEqual(['near', 4000]);
    expect(gridHeadline({ id: 'b', kv: 220, name: null, m: 4200 }, { name: 'Moorabool ', m: 18_000 }, 35)).toBe('Nearest line: 220 kV, 4.2 km · nearest terminal station: Moorabool, 18 km');
    expect(gridHeadline({ id: 'x', kv: null, name: null, m: 0 }, null, 35)).toBe('Nearest line: unknown voltage, crosses the AOI · no terminal station within 35 km');
    expect([voltageWords(275), kmWords(600)]).toEqual(['275 kV', '0.6 km']);
  });
});

describe('routes', () => {
  it('length in km and houses within the route distance', () => {
    const r: [number, number][] = [ll(0, 0), ll(3000, 0), ll(3000, 4000)];
    expect(routeLengthKm(r)).toBeCloseTo(7, 2);
    const pts = [ll(1000, 90), ll(1000, 150), ll(3050, 2000)].map(([lon, lat]) => ({ lon, lat }));
    expect(pointsNearRoute(r, pts, 100)).toBe(2);
  });
});
