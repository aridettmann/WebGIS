// How far around the AOI Native vegetation and Brolga & wetlands gather their data (owner, 30 Nov 2026: "the area
// around the AOI that you retrieve data should be 5 km for native veg and 10 km for brolga"): the shared distances,
// the Native vegetation answer within 5 km (and its fallback on the biggest AOIs), the 5 km area and the area sum.
import { describe, expect, it } from 'vitest';
import { aroundArea, fromMga, insideHaByGroup, ruleSourceBox } from '@webgis/geometry/land';
import type { RefFeature } from '@webgis/geometry/reference';
import { BROLGA_REACH_M, NATIVE_VEG_REACH_M, withinWords } from '@webgis/geometry/rules';
import { WETLAND_SEARCH_M } from '@webgis/geometry/wetlands';
import { areaHa } from '@webgis/geometry';
import { ApiFailure } from '../api';
import { VEG_LAYER, readNativeVeg, workOut } from '../reference/referenceActions';

const ll = (x: number, y: number): [number, number] => fromMga(400_000 + x, 5_800_000 + y) as [number, number];
const square = (x0: number, y0: number, s: number) => ({ type: 'Polygon' as const, coordinates: [[ll(x0, y0), ll(x0 + s, y0), ll(x0 + s, y0 + s), ll(x0, y0 + s), ll(x0, y0)]] });
// A 2 km square AOI (400 ha).
const AOI = square(0, 0, 2000);
const OPTS = { ringM: 5600, km: 50 };
const veg = (id: string, g: ReturnType<typeof square>, status: string, evc: string): RefFeature => ({ id, g, a: { status, evc_name: evc } });
const width = (box: [number, number, number, number]): number => box[2] - box[0];

describe('the two reaches', () => {
  it('are 5 km for Native vegetation and 10 km for Brolga & wetlands, in one place, with their words', () => {
    expect(NATIVE_VEG_REACH_M).toBe(5000);
    expect(BROLGA_REACH_M).toBe(10_000);
    expect(WETLAND_SEARCH_M).toBe(BROLGA_REACH_M);
    expect([withinWords(NATIVE_VEG_REACH_M), withinWords(BROLGA_REACH_M)]).toEqual(['within 5 km', 'within 10 km']);
  });
});

describe('Native vegetation within 5 km', () => {
  // Endangered on the AOI (100 ha); another endangered community 3 km out (25 ha, all within 5 km); a vulnerable
  // patch straddling the 5 km line (half in: 50 of 100 ha); one 8 km out (not counted).
  const shapes = [
    veg('a', square(500, 500, 1000), 'Endangered', 'Plains Grassland'),
    veg('b', square(5000, 0, 500), 'Endangered', 'Grassy Woodland'),
    veg('c', square(500, 6500, 1000), 'Vulnerable', 'Riparian Forest'),
    veg('d', square(10_000, 0, 500), 'Depleted', 'Box Ironbark Forest'),
  ];

  it('reads 5 km around the AOI once and answers for the AOI and within 5 km of it', async () => {
    const boxes: [number, number, number, number][] = [];
    const get = async (id: string, box: [number, number, number, number]): Promise<RefFeature[]> => {
      expect(id).toBe(VEG_LAYER);
      boxes.push(box);
      return shapes;
    };
    const a = await workOut('vegetation', AOI, OPTS, get);
    expect(boxes).toHaveLength(1);
    expect(width(boxes[0]!)).toBeCloseTo(width(ruleSourceBox(AOI, 5000)!), 6);
    expect(a.lines).toEqual([
      'Endangered on the AOI: Plains Grassland (100 ha) — 100 ha in all',
      'Endangered within 5 km of the AOI (AOI included): Plains Grassland (100 ha), Grassy Woodland (25 ha) — 125 ha in all',
      'Other mapped vegetation within 5 km: Vulnerable (50 ha)',
    ]);
    expect(a.note).toContain('within 5 km');
  });

  it('falls back to the AOI alone where 5 km around is more than the server answers at once', async () => {
    const boxes: number[] = [];
    const get = async (_id: string, box: [number, number, number, number]): Promise<RefFeature[]> => {
      boxes.push(width(box));
      if (boxes.length === 1) throw new ApiFailure('Too many features in that area. Ask for a smaller area.', 400);
      return [shapes[0]!];
    };
    const a = await workOut('vegetation', AOI, OPTS, get);
    expect(boxes[1]).toBeCloseTo(width(ruleSourceBox(AOI, 0)!), 6);
    expect(a.lines).toEqual(['Endangered on the AOI: Plains Grassland (100 ha) — 100 ha in all', 'Too much native vegetation within 5 km of this AOI to read at once: the figures are for the AOI only']);
    expect(a.note).toContain('on the AOI only');
  });

  it('passes other failures on', async () => {
    const get = async (): Promise<RefFeature[]> => {
      throw new ApiFailure('The server could not be reached.', 0);
    };
    await expect(readNativeVeg(AOI, get)).rejects.toThrow('could not be reached');
  });
});

describe('the area around the AOI and the area sum', () => {
  it('grows the AOI by 5 km with rounded corners', () => {
    // 2 km square + 5 km: 4 + 4 x 2 x 5 + pi x 25 km2, within 0.1 % (coarser arcs than the land's).
    const want = (4 + 40 + Math.PI * 25) * 100;
    expect(Math.abs(areaHa(aroundArea(AOI, 5000)!) - want) / want).toBeLessThan(0.001);
  });

  it('sums many overlapping shapes, and one big one, the same as one union (overlaps once)', () => {
    // 900 squares of 100 m every 80 m cover 0-2,420 m; the area is 1,000-3,000 m: 1,420 m x 1,420 m covered.
    const many = [];
    for (let i = 0; i < 30; i++) for (let j = 0; j < 30; j++) many.push(square(i * 80, j * 80, 100));
    const area = square(1000, 1000, 2000);
    const got = insideHaByGroup(area, new Map([['grid', many], ['big', [square(-5000, -5000, 7000)]]]));
    expect(got.get('grid')).toBeCloseTo(201.64, 1);
    expect(got.get('big')).toBeCloseTo(100, 1); // 1,000-2,000 m both ways
  });
});
