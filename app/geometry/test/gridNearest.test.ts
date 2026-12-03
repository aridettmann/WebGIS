// The nearest transmission line (26 Nov 2026): skipping far lines gives exactly the old answer, faster.
import { describe, expect, it } from 'vitest';
import { fromMga, toMga } from '../src/land.ts';
import { nearestLine } from '../src/grid.ts';

type XY = [number, number];
/** The old way: every line corner tested for being inside, every segment against every outline edge. */
function oldDistance(rings: XY[][], line: XY[]): number {
  const inside = (p: XY): boolean => {
    let hit = false;
    for (const r of rings)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i]!;
        const [xj, yj] = r[j]!;
        if (yi > p[1] !== yj > p[1] && p[0] < xi + ((p[1] - yi) * (xj - xi)) / (yj - yi)) hit = !hit;
      }
    return hit;
  };
  const ps2 = (p: XY, a: XY, b: XY): number => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
    return (a[0] + t * dx - p[0]) ** 2 + (a[1] + t * dy - p[1]) ** 2;
  };
  const cr = (a: XY, b: XY, c: XY): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (line.some(inside)) return 0;
  let best = Infinity;
  for (const r of rings)
    for (let k = 1; k < r.length; k++) {
      const b0 = r[k - 1]!;
      const b1 = r[k]!;
      for (let i = 1; i < line.length; i++) {
        const s0 = line[i - 1]!;
        const s1 = line[i]!;
        if (cr(b0, b1, s0) * cr(b0, b1, s1) < 0 && cr(s0, s1, b0) * cr(s0, s1, b1) < 0) return 0;
        best = Math.min(best, ps2(b0, s0, s1), ps2(s0, b0, b1), ps2(s1, b0, b1));
      }
    }
  return Math.sqrt(best);
}

let seed = 7;
const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);

describe('nearest line', () => {
  it('matches the old answer on random outlines and lines', () => {
    for (let trial = 0; trial < 25; trial++) {
      const E = 400_000 + rand() * 50_000;
      const N = 5_800_000 + rand() * 50_000;
      const ring: XY[] = [];
      for (let k = 0; k < 40; k++) {
        const a = (k / 40) * 2 * Math.PI;
        const r = 3000 + rand() * 2500;
        ring.push([E + r * Math.cos(a), N + r * Math.sin(a)]);
      }
      ring.push(ring[0]!);
      const lines = Array.from({ length: 30 }, (_, i) => {
        const pts: XY[] = [];
        let x = E + (rand() - 0.5) * 40_000;
        let y = N + (rand() - 0.5) * 40_000;
        for (let k = 0; k < 6; k++) {
          pts.push([x, y]);
          x += (rand() - 0.5) * 3000;
          y += (rand() - 0.5) * 3000;
        }
        return { id: `L${i}`, pts, kv: [66, 220, 500][i % 3]! };
      });
      const boundary = { type: 'Polygon' as const, coordinates: [ring.map(([x, y]) => fromMga(x, y))] };
      const got = nearestLine(boundary, lines.map((l) => ({ id: l.id, g: { type: 'LineString', coordinates: l.pts.map(([x, y]) => fromMga(x, y)) }, a: { kv: l.kv } })))!;
      // The old answer, on the same projected points.
      const back = (pts: XY[]): XY[] => pts.map(([x, y]) => toMga(...(fromMga(x, y) as [number, number])) as XY);
      const rings = [back(ring)];
      let want: { id: string; m: number; kv: number } | null = null;
      for (const l of lines) {
        const m = oldDistance(rings, back(l.pts));
        if (!want || m < want.m - 0.5 || (Math.abs(m - want.m) <= 0.5 && l.kv > want.kv)) want = { id: l.id, m, kv: l.kv };
      }
      expect(got.id).toBe(want!.id);
      expect(got.m).toBeCloseTo(want!.m, 6);
    }
  });
});
