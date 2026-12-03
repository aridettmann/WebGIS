// Regional context shows the Renewable Energy Zones (owner, 30 Nov 2026: "in regional context can you add the REZs in
// as well"): the layer on with the section, a line saying the AOI's zone or the nearest one, and the zone names on the map.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import type { RefFeature } from '@webgis/geometry/reference';
import { REZ_LAYER, REZ_REACH_KM, workOut } from '../reference/referenceActions';
import { clipRing, insidePoint, piecesOf, rezLabelPoints, REZ_LABEL_LAYER } from '../reference/rezLabels';
import { SECTION_LAYERS, sectionShown } from '../sections/sectionLayers';

const ll = (x: number, y: number): [number, number] => fromMga(400_000 + x, 5_800_000 + y) as [number, number];
const square = (x0: number, y0: number, s: number) => ({ type: 'Polygon', coordinates: [[ll(x0, y0), ll(x0 + s, y0), ll(x0 + s, y0 + s), ll(x0, y0 + s), ll(x0, y0)]] });
const AOI = { type: 'Polygon' as const, coordinates: square(0, 0, 2000).coordinates };
const OPTS = { ringM: 5000, km: 50 };

describe('Regional context: REZ line', () => {
  it('adds the nearest zone under the projects line, read 100 km out whatever the project radius', async () => {
    const asked: string[] = [];
    const get = async (id: string): Promise<RefFeature[]> => {
      asked.push(id);
      return id === REZ_LAYER ? [{ id: 'r1', g: square(10_000, 0, 5000), a: { rezname: 'South West' } }] : [];
    };
    const a = await workOut('regional', AOI, OPTS, get);
    expect(asked.sort()).toEqual(['energy-projects', 'rez-2026']);
    expect(a.lines).toEqual(['0 wind, 0 solar, 0 battery projects within 50 km', 'Nearest REZ: South West, 8.0 km']);
    expect(REZ_REACH_KM).toBe(100);
  });

  it('says the zone the AOI is in', async () => {
    const get = async (id: string): Promise<RefFeature[]> => (id === REZ_LAYER ? [{ id: 'r1', g: square(-10_000, -10_000, 30_000), a: { rezname: 'Western' } }] : []);
    expect((await workOut('regional', AOI, OPTS, get)).lines[1]).toBe('In REZ: Western');
  });

  it('still lists the projects when the REZ source cannot be read', async () => {
    const get = async (id: string): Promise<RefFeature[]> => {
      if (id === REZ_LAYER) throw new Error('The source of this layer is not on this computer.');
      return [];
    };
    const a = await workOut('regional', AOI, OPTS, get);
    expect(a.status).toBe('ready');
    expect(a.lines).toHaveLength(1);
    expect(a.note).toContain('could not be read');
  });
});

describe('Regional context: REZ layer', () => {
  it('is on with the section', () => {
    const spec = SECTION_LAYERS.regional!.find((s) => s.layerId === 'rez-2026');
    expect(spec?.on).toBe(true);
    expect(sectionShown(['regional'], false, {}).get('rez-2026')).toBe(true);
    expect(REZ_LABEL_LAYER).toBe(REZ_LAYER);
  });
});

describe('REZ labels', () => {
  const ring = (w: number, s: number, e: number, n: number): [number, number][] => [[w, s], [e, s], [e, n], [w, n], [w, s]];

  it('cuts a zone to the view', () => {
    const c = clipRing(ring(0, 0, 10, 10), [5, 5, 20, 20]);
    expect(c.map((p) => p.join(',')).sort()).toEqual(['10,10', '10,5', '5,10', '5,5']);
    expect(clipRing(ring(0, 0, 1, 1), [5, 5, 6, 6])).toEqual([]);
  });

  it('puts a label inside a bent zone (its centroid is outside)', () => {
    // An L shape: the centroid (about 3.2, 3.2) is in the empty corner.
    const l: [number, number][] = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]];
    const p = insidePoint(l)!;
    const inL = (p[1] <= 2 && p[0] >= 0 && p[0] <= 10) || (p[0] <= 2 && p[1] >= 0 && p[1] <= 10);
    expect(inL).toBe(true);
  });

  it('labels each zone once, inside its largest piece in view, from the drawn tile features', () => {
    const pieces = piecesOf([
      { properties: { rezname: 'Western' }, geometry: { type: 'Polygon', coordinates: [ring(140, -38, 143, -36)] } },
      { properties: { rezname: 'Western' }, geometry: { type: 'Polygon', coordinates: [ring(143, -37, 143.1, -36.9)] } },
      { properties: { rezname: 'South West' }, geometry: { type: 'MultiPolygon', coordinates: [[ring(142.5, -39, 144, -38.2)]] } },
      { properties: { rezname: '' }, geometry: { type: 'Polygon', coordinates: [ring(0, 0, 1, 1)] } },
    ]);
    expect(pieces).toHaveLength(3);
    const labels = rezLabelPoints(pieces, [142, -38.5, 144, -36.5]);
    expect(labels.map((l) => l.name)).toEqual(['South West', 'Western']);
    const western = labels.find((l) => l.name === 'Western')!.at;
    // Inside the first piece's part in view (142.08..143, -38.42..-36.58), not out at 140.
    expect(western[0]).toBeGreaterThan(142);
    expect(western[0]).toBeLessThan(143);
    expect(rezLabelPoints(pieces, [150, -30, 151, -29])).toEqual([]);
  });
});
