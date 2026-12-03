// Areas on the AOI worked out off the page (26 Nov 2026): the same answers as the old sums for each way of reading a
// category.
import { describe, expect, it } from 'vitest';
import { areaByCategory, type RefFeature } from '@webgis/geometry/reference';
import { areasOnAoi } from '../reference/areas';

const sq = (x: number, y: number, d: number): number[][][] => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];
const boundary = { type: 'Polygon' as const, coordinates: sq(144, -38, 0.05) };
const features: RefFeature[] = [
  { id: 'a', g: { type: 'Polygon', coordinates: sq(144.01, -37.99, 0.02) }, a: { status: 'Endangered', evc_name: 'Plains Grassland', overlay_code: 'ESO1', zone_code: 'FZ' } },
  { id: 'b', g: { type: 'Polygon', coordinates: sq(144.03, -37.97, 0.03) }, a: { status: 'Vulnerable', evc_name: '', overlay_code: '', zone_code: 'FZ' } },
  { id: 'c', g: { type: 'Polygon', coordinates: sq(143.9, -37.9, 0.01) }, a: { status: null } },
] as unknown as RefFeature[];
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

describe('areas on the AOI', () => {
  it('match the old sums', async () => {
    expect(await areasOnAoi(boundary, features, { kind: 'all' })).toEqual(areaByCategory(boundary, features, () => 'all'));
    expect(await areasOnAoi(boundary, features, { kind: 'fields', fields: ['overlay_code'], emptyIsNone: true })).toEqual(areaByCategory(boundary, features, (f) => str(f.a?.overlay_code) || null));
    expect(await areasOnAoi(boundary, features, { kind: 'fields', fields: ['status', 'evc_name'], emptyIsNone: false })).toEqual(
      areaByCategory(boundary, features, (f) => `${str(f.a?.status)}|${str(f.a?.evc_name)}`),
    );
    expect(await areasOnAoi(boundary, features, { kind: 'value', field: 'zone_code' })).toEqual(
      areaByCategory(boundary, features, (f) => (f.a?.zone_code === undefined || f.a?.zone_code === null ? null : String(f.a.zone_code))),
    );
    expect((await areasOnAoi(boundary, features, { kind: 'all' }))[0]!.ha).toBeGreaterThan(0);
  });
});
