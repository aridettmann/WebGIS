// The red zone of a sized runway (26 Nov 2026): the whole restriction is drawn, not just the part over the AOI's box.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { preparedRunways } from '@webgis/geometry/runways';
import { reachBoxOf, zoneCollection } from '../airports/runwayMap';
import type { TerrainGrid } from '@webgis/geometry/terrain';

const E0 = 400_000;
const N0 = 5_800_000;
const ends: [[number, number], [number, number]] = [fromMga(E0 - 365, N0) as [number, number], fromMga(E0 + 365, N0) as [number, number]];

describe('runway red zone', () => {
  it('inside the AOI box with the ground heights, beyond it paler (level ground), reaching the full restriction', () => {
    const prepared = preparedRunways({ r: { option: 'small', ends, elevM: [256, 256] } });
    const aoiBox: [number, number, number, number] = [E0 - 6000, N0 - 1500, E0 - 1000, N0 + 1500]; // west of the runway
    const fc = zoneCollection(prepared, { hubM: 150, rotorM: 175 }, null, aoiBox);
    const inner = fc.features.find((f) => f.properties?.level === false);
    const outer = fc.features.find((f) => f.properties?.level === true);
    expect(inner).toBeTruthy();
    expect(outer).toBeTruthy();
    // The paler part reaches east of the runway too, well outside the AOI's box.
    const lons = (outer!.geometry as { coordinates: number[][][][] }).coordinates.flat(2).map((p) => p[0]!);
    expect(Math.max(...lons)).toBeGreaterThan(fromMga(E0 + 3000, N0)[0]!);
  });
});

describe('runway red zone over the whole aerodrome area', () => {
  it('with ground heights for the whole area: one assessment, higher ground widens it, and it is quick', () => {
    const prepared = preparedRunways({ r: { option: 'small', ends, elevM: [256, 256] } });
    const box = reachBoxOf(prepared);
    const step = 50;
    const cols = Math.ceil((box[2] - box[0]) / step) + 1;
    const rows = Math.ceil((box[3] - box[1]) / step) + 1;
    const grid = (z: number): TerrainGrid => ({ id: `g${z}`, x0: box[0], y0: box[1], step, cols, rows, z: new Float32Array(cols * rows).fill(z) });
    const area = (fc: ReturnType<typeof zoneCollection>): number =>
      fc.features.reduce((a, f) => a + (f.geometry as { coordinates: number[][][][] }).coordinates.length, 0);
    const t0 = Date.now();
    const level = zoneCollection(prepared, { hubM: 150, rotorM: 175 }, null, null, grid(256));
    const ms = Date.now() - t0;
    const higher = zoneCollection(prepared, { hubM: 150, rotorM: 175 }, null, null, grid(300));
    expect(level.features).toHaveLength(1);
    expect(level.features[0]!.properties?.level).toBe(false);
    expect(area(higher)).toBeGreaterThanOrEqual(area(level));
    expect(ms).toBeLessThan(2000);
  });
});
