// The red zone drawn smooth along the surfaces' outlines (26 Nov 2026).
import { describe, expect, it } from 'vitest';
import { fromMga, runwayZoneShape, toMga } from '../src/land.ts';
import { prepareRunway, zoneRects } from '../src/runways.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const ll = (dx: number, dy: number): [number, number] => fromMga(E0 + dx, N0 + dy) as [number, number];
const shoelace = (ring: number[][]): number => {
  let a = 0;
  for (let i = 1; i < ring.length; i++) a += ring[i - 1]![0]! * ring[i]![1]! - ring[i]![0]! * ring[i - 1]![1]!;
  return Math.abs(a) / 2;
};
const areaM2 = (mp: { coordinates: number[][][][] }): number =>
  mp.coordinates.reduce((sum, poly) => sum + poly.reduce((s, ring, i) => s + (i === 0 ? 1 : -1) * shoelace(ring.map(([lon, lat]) => toMga(lon!, lat!))), 0), 0);

describe('smooth red zone', () => {
  it('a turbine taller than every surface: the shape is the surfaces, its edge along their outlines, not cell steps', () => {
    const rw = prepareRunway('rw-t', { option: 'farm', ends: [ll(-400, 0), ll(400, 0)], elevM: [100, 100] })!;
    const box: [number, number, number, number] = [rw.mx - rw.reach, rw.my - rw.reach, rw.mx + rw.reach, rw.my + rw.reach];
    const tall = { hubM: 400, rotorM: 200 };
    const shape = runwayZoneShape([rw], tall, null, box, { stepM: 50 })!;
    const cells = zoneRects([rw], tall, null, box, { stepM: 50 });
    const cellArea = cells.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
    expect(shape).not.toBeNull();
    // Smooth: no bigger than the cells grown by half a cell, and trimmed back to the surfaces (cells overshoot them).
    expect(areaM2(shape)).toBeLessThan(cellArea * 1.02);
    expect(areaM2(shape)).toBeGreaterThan(cellArea * 0.85);
  });

  it('edges set by the ground keep their cells', () => {
    const rw = prepareRunway('rw-t', { option: 'small', ends: [ll(-400, 0), ll(400, 0)], elevM: [100, 100] })!;
    const box: [number, number, number, number] = [rw.mx - 2000, rw.my - 2000, rw.mx + 2000, rw.my + 2000];
    // A turbine that reaches only the flat 45 m level near the runway: its edge is the level's own outline inside the box.
    const shape = runwayZoneShape([rw], { hubM: 30, rotorM: 40 }, null, box, { stepM: 25 });
    expect(shape).not.toBeNull();
  });
});
