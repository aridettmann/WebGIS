// The runway airspace in 3D (26 Nov 2026): one smooth surface over the runway's reach, left out under higher ground.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { preparedRunways } from '@webgis/geometry/runways';
import type { TerrainGrid } from '@webgis/geometry/terrain';
import { airspaceMesh } from '../airports/airspace3d';
import { reachBoxOf } from '../airports/runwayMap';

const E0 = 400_000;
const N0 = 5_800_000;
const ends: [[number, number], [number, number]] = [fromMga(E0 - 365, N0) as [number, number], fromMga(E0 + 365, N0) as [number, number]];

describe('airspace mesh', () => {
  const prepared = preparedRunways({ r: { option: 'small', ends, elevM: [256, 256] } });
  const box = reachBoxOf(prepared);
  const flat = (z: number): TerrainGrid => {
    const step = 100;
    const cols = Math.ceil((box[2] - box[0]) / step) + 1;
    const rows = Math.ceil((box[3] - box[1]) / step) + 1;
    return { id: `f${z}`, x0: box[0], y0: box[1], step, cols, rows, z: new Float32Array(cols * rows).fill(z) };
  };

  it('covers the runway area as triangles with a colour each, at heights above the ground', () => {
    const m = airspaceMesh(prepared, box, flat(250));
    expect(m.triangles).toBeGreaterThan(1000);
    expect(m.positions.length).toBe(m.triangles * 9);
    expect(m.colors.length).toBe(m.triangles * 12);
  });

  it('is left out where the ground is higher than the airspace', () => {
    expect(airspaceMesh(prepared, box, flat(2000)).triangles).toBe(0);
    const some = airspaceMesh(prepared, box, flat(305)).triangles; // above the flat 45 m level (301 m), under the cone
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(airspaceMesh(prepared, box, flat(250)).triangles);
  });
});
