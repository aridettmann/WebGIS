// Substation layouts: reading saved layouts, the rotated footprint and buffer in metres, the schematic inside, and
// what "Face the connection" turns toward.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { normaliseSubstations } from '../src/grid.ts';
import {
  LAYOUT_OPTIONS,
  angleWords,
  bearingDeg,
  bufferAreaHa,
  faceTarget,
  fenceAreaHa,
  layoutShapes,
  normaliseAngle,
  normaliseLayout,
  optionOf,
  schematic,
} from '../src/substationLayout.ts';

const MGA55 = '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs';
const t = proj4('EPSG:4326', MGA55);
const X0 = 450_000;
const Y0 = 5_770_000;
const ll = (x: number, y: number): [number, number] => t.inverse([X0 + x, Y0 + y]) as [number, number];
const xy = (p: readonly number[]): [number, number] => {
  const [x, y] = t.forward([p[0]!, p[1]!]) as [number, number];
  return [x - X0, y - Y0];
};
const [lon, lat] = ll(0, 0);
const near = (a: [number, number], b: [number, number]) => {
  expect(a[0]).toBeCloseTo(b[0], 1);
  expect(a[1]).toBeCloseTo(b[1], 1);
};
/** Shoelace area of a lon/lat ring, square metres (in MGA). */
const area = (ring: readonly (readonly number[])[]): number => {
  const p = ring.map(xy);
  let a = 0;
  for (let i = 1; i < p.length; i++) a += p[i - 1]![0] * p[i]![1] - p[i]![0] * p[i - 1]![1];
  return a / 2;
};

describe('reading saved layouts', () => {
  it('old substations (no layout) load unchanged; new ones keep a valid layout; bad layouts are dropped', () => {
    const old = { id: 'ss-1', name: 'A', lon: 145, lat: -38 };
    expect(normaliseSubstations([old])).toEqual([old]);
    const withLayout = { ...old, id: 'ss-2', layout: { option: 'collector-220', angle: 30 } };
    expect(normaliseSubstations([withLayout])[0]).toEqual(withLayout);
    const custom = { ...old, id: 'ss-3', layout: { option: 'custom', angle: 370.4, lengthM: 90.4, widthM: 60 } };
    expect(normaliseSubstations([custom])[0]!.layout).toEqual({ option: 'custom', angle: 10, lengthM: 90, widthM: 60 });
    for (const layout of [{ option: 'nope', angle: 0 }, { option: 'custom', angle: 0, lengthM: 10, widthM: 60 }, { option: 'custom', angle: 0, lengthM: 600, widthM: 60 }, 'x'])
      expect(normaliseSubstations([{ ...old, layout }])).toEqual([old]);
    expect(normaliseLayout({ option: 'collector-132' })).toEqual({ option: 'collector-132', angle: 0 });
    expect([normaliseAngle(-15), normaliseAngle(359.6), normaliseAngle(720)]).toEqual([345, 0, 0]);
  });

  it('the options carry the researched sizes', () => {
    expect(LAYOUT_OPTIONS.map((o) => [o.id, o.lengthM, o.widthM, o.drawn, o.hvKv, o.statcom])).toEqual([
      ['collector-66', 80, 70, 1, 66, false],
      ['collector-132', 120, 100, 2, 132, false],
      ['collector-132-large', 150, 120, 3, 132, false],
      ['collector-220', 160, 140, 3, 220, true],
    ]);
    expect(fenceAreaHa(optionOf({ option: 'collector-132', angle: 0 }))).toBeCloseTo(1.2, 6);
    // 160 x 120 rectangle with rounded 20 m corners.
    expect(bufferAreaHa({ lengthM: 120, widthM: 80 })).toBeCloseTo((160 * 120 - (4 - Math.PI) * 400) / 10_000, 6);
  });
});

describe('the footprint on the ground', () => {
  it('angle 0: a 120 x 100 m fence centred on the point, long side east-west, HV side north', () => {
    const sh = layoutShapes(lon, lat, { option: 'collector-132', angle: 0 });
    expect(sh.fence).toHaveLength(5);
    near(xy(sh.fence[0]!), [-60, -50]);
    near(xy(sh.fence[2]!), [60, 50]);
    expect(area(sh.fence)).toBeCloseTo(12_000, -1); // anticlockwise, so positive
    near(xy(sh.hvSide), [0, 50]);
    expect(sh.areaHa).toBeCloseTo(1.2, 6);
  });

  it('angle 90: the HV side faces east and the long side runs north-south', () => {
    const sh = layoutShapes(lon, lat, { option: 'collector-132', angle: 90 });
    near(xy(sh.hvSide), [50, 0]);
    const ys = sh.fence.map((p) => xy(p)[1]);
    const xs = sh.fence.map((p) => xy(p)[0]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(120, 1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(100, 1);
  });

  it('angle 45: corners at the rotated positions; the buffer is 20 m outside the fence everywhere', () => {
    const sh = layoutShapes(lon, lat, { option: 'custom', angle: 45, lengthM: 100, widthM: 40 });
    const s2 = Math.SQRT1_2;
    // Local (x, y) -> east = x cos45 + y sin45, north = -x sin45 + y cos45.
    near(xy(sh.fence[2]!), [50 * s2 + 20 * s2, -50 * s2 + 20 * s2]);
    for (const p of sh.buffer.slice(0, -1)) {
      const [e, n] = xy(p);
      const lx = e * s2 - n * s2;
      const ly = e * s2 + n * s2;
      const dx = Math.max(0, Math.abs(lx) - 50);
      const dy = Math.max(0, Math.abs(ly) - 20);
      expect(Math.hypot(dx, dy)).toBeCloseTo(20, 1);
    }
  });
});

describe('the schematic', () => {
  it('transformers from the option, reactive plant for 220 kV, everything inside the fence', () => {
    for (const o of LAYOUT_OPTIONS) {
      const { blocks, busbars } = schematic(o);
      expect(blocks.filter((b) => b.kind === 'transformer')).toHaveLength(o.drawn);
      expect(blocks.filter((b) => b.kind === 'statcom')).toHaveLength(o.statcom ? 1 : 0);
      expect(blocks.filter((b) => b.kind === 'switchroom' || b.kind === 'control')).toHaveLength(2);
      expect(busbars).toHaveLength(o.sectionalised ? 2 : 1);
      const hv = blocks.find((b) => b.kind === 'hv')!;
      expect(hv.label).toBe(`${o.hvKv} kV bay & busbar`);
      expect(hv.rect.y1).toBeGreaterThan(o.widthM / 2 - 10); // along the HV side
      for (const b of blocks) {
        expect(b.rect.x0).toBeGreaterThanOrEqual(-o.lengthM / 2);
        expect(b.rect.x1).toBeLessThanOrEqual(o.lengthM / 2);
        expect(b.rect.y0).toBeGreaterThanOrEqual(-o.widthM / 2);
        expect(b.rect.y1).toBeLessThanOrEqual(o.widthM / 2);
        expect(b.rect.x1).toBeGreaterThan(b.rect.x0);
        expect(b.rect.y1).toBeGreaterThan(b.rect.y0);
      }
      // No two blocks overlap (the HV bay holds only its busbar).
      for (let i = 0; i < blocks.length; i++)
        for (let j = i + 1; j < blocks.length; j++) {
          const a = blocks[i]!.rect;
          const b = blocks[j]!.rect;
          expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0).toBe(true);
        }
    }
  });

  it('blocks are placed in metres and turn with the layout', () => {
    const o = optionOf({ option: 'collector-66', angle: 0 });
    const hv = schematic(o).blocks.find((b) => b.kind === 'hv')!;
    const sh = layoutShapes(lon, lat, { option: 'collector-66', angle: 180 });
    const turned = sh.blocks.find((b) => b.kind === 'hv')!;
    // Turned 180°: the HV bay sits on the south side, mirrored through the centre.
    near(xy(turned.centre), [-(hv.rect.x0 + hv.rect.x1) / 2, -(hv.rect.y0 + hv.rect.y1) / 2]);
  });
});

describe('facing the connection', () => {
  const sub = { id: 'ss-1', lon, lat, layout: { option: 'collector-132' as const, angle: 0 } };
  it('a route that starts at the substation: the way it leaves; else the nearest end, substation or station', () => {
    const leaving = { name: 'Route A', coordinates: [ll(10, 5), ll(500, 0), ll(500, 3000)] };
    const t1 = faceTarget(sub, [leaving], [{ id: 'ss-2', name: 'Other', lon: ll(0, 300)[0], lat: ll(0, 300)[1] }]);
    expect(t1?.what).toBe('Route A');
    expect(bearingDeg([lon, lat], [t1!.lon, t1!.lat])).toBe(90);
    const far = { name: 'Route B', coordinates: [ll(-2000, 0), ll(-5000, 0)] };
    const t2 = faceTarget(sub, [far], [{ id: 'ss-2', name: 'Other', lon: ll(0, -900)[0], lat: ll(0, -900)[1] }]);
    expect([t2?.what, bearingDeg([lon, lat], [t2!.lon, t2!.lat])]).toEqual(['Other', 180]);
    const t3 = faceTarget(sub, [far], [], [{ name: 'Moorabool terminal station', lon: ll(-3000, 3000)[0], lat: ll(-3000, 3000)[1] }]);
    expect(t3?.what).toBe('the end of Route B');
    expect(faceTarget(sub, [], [{ id: 'ss-1', name: 'Itself', lon, lat }])).toBeNull();
    expect(angleWords(225)).toBe('225° (SW)');
  });
});
