// Many points at once give the same values as one point at a time (Topography's ground heights, 26 Nov 2026).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { averageIn, openGrid, valueAt, valuesAt } from '../src/valueGrid.ts';
import { gridFile } from './valueGridFile.ts';

describe('valuesAt', () => {
  it('matches valueAt everywhere, inside, outside and on no-data cells', async () => {
    const cells = Array.from({ length: 23 }, (_, r) => Array.from({ length: 31 }, (_, c) => ((r * 7 + c) % 11 === 0 ? -9999 : r * 100 + c + 0.25)));
    const path = join(mkdtempSync(join(tmpdir(), 'values-at-')), 'g.values');
    writeFileSync(path, gridFile(cells, 8, [143, 0.01, 0, -38, 0, -0.01]));
    const g = await openGrid(path);
    const pts: number[] = [];
    for (let i = 0; i < 2000; i++) pts.push(142.98 + ((i * 37) % 350) / 1000, -37.98 - ((i * 53) % 270) / 1000);
    const many = await valuesAt(g, Float64Array.from(pts));
    for (let i = 0; i < pts.length / 2; i++) {
      const one = await valueAt(g, pts[2 * i]!, pts[2 * i + 1]!);
      if (one === null) expect(many[i]).toBeNaN();
      else expect(many[i]).toBe(Math.fround(one));
    }
    expect([...many].some(Number.isNaN)).toBe(true);
    expect([...many].some(Number.isFinite)).toBe(true);
  });
});

describe('averageIn', () => {
  /** The old way: every cell centre against every edge (even-odd). */
  const insideSlow = (x: number, y: number, polys: number[][][][]): boolean => {
    let hit = false;
    for (const rings of polys)
      for (const ring of rings)
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i]!;
          const [xj, yj] = ring[j]!;
          if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) hit = !hit;
        }
    return hit;
  };

  it('gives the same answer as testing every cell against every edge (holes, two parts, edges on cell centres)', async () => {
    const cells = Array.from({ length: 40 }, (_, r) => Array.from({ length: 50 }, (_, c) => ((r * 13 + c * 7) % 17 === 0 ? -9999 : r * 0.37 + c * 0.11)));
    const path = join(mkdtempSync(join(tmpdir(), 'average-')), 'g.values');
    const gt = [143, 0.01, 0, -38, 0, -0.01];
    writeFileSync(path, gridFile(cells, 16, gt));
    const g = await openGrid(path);
    const geometry = {
      type: 'MultiPolygon' as const,
      coordinates: [
        [
          [[143.013, -38.021], [143.4, -38.05], [143.355, -38.32], [143.205, -38.105], [143.045, -38.395], [143.013, -38.021]],
          [[143.1, -38.1], [143.2, -38.1], [143.2, -38.2], [143.1, -38.2], [143.1, -38.1]],
        ],
        [[[143.425, -38.005], [143.495, -38.005], [143.495, -38.385], [143.425, -38.385], [143.425, -38.005]]],
      ],
    };
    let sum = 0;
    let count = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let r = 0; r < 40; r++)
      for (let c = 0; c < 50; c++) {
        const v = Math.fround(cells[r]![c]!);
        if (v === -9999 || !insideSlow(143 + (c + 0.5) * 0.01, -38 - (r + 0.5) * 0.01, geometry.coordinates)) continue;
        sum += v;
        count++;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    const got = (await averageIn(g, geometry))!;
    expect(got.cells).toBe(count);
    expect(got.mean).toBeCloseTo(sum / count, 9);
    expect(got.min).toBe(min);
    expect(got.max).toBe(max);
  });
});
