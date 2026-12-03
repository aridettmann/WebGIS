// Synthetic free land for the turbine packing tests (turbinePacking.test.ts), at real Victorian coordinates
// (EPSG:7855). `oldCount` is what the generator replaced on 30 Nov 2026 (regular grids, 30,000-site limit) placed on
// the same land, recorded once with that code: the packing must never place fewer. Preliminary prospecting
// information only.
import { RingIndex } from '../src/ringIndex.ts';
import { DEFAULT_TURBINE, type FillableLand, type TurbineModel } from '../src/turbines.ts';

export const E0 = 400_000;
export const N0 = 5_800_000;

type Corner = [number, number];
const ring = (corners: Corner[]): number[] => corners.flatMap(([x, y]) => [E0 + x, N0 + y]);
export const rect = (x0: number, y0: number, w: number, h: number): number[] =>
  ring([
    [x0, y0],
    [x0 + w, y0],
    [x0 + w, y0 + h],
    [x0, y0 + h],
  ]);

/** Land as LandResult.fillableLand gives it: a point counts when it and the points 5 cm either side are inside. */
export function fillable(rings: number[][]): FillableLand & { index: RingIndex } {
  const index = new RingIndex(rings);
  const E = 0.05;
  const ok = (x: number, y: number): boolean => index.containsXY(x, y);
  return {
    index,
    containsXY: (x, y) => ok(x, y) && ok(x + E, y) && ok(x - E, y) && ok(x, y + E) && ok(x, y - E),
    minX: index.minX,
    minY: index.minY,
    maxX: index.maxX,
    maxY: index.maxY,
    edges: () => index.edges(),
  };
}

/** A small repeatable random number source (mulberry32). */
export function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Fixture {
  name: string;
  rings: number[][];
  fromDeg: number;
  model: TurbineModel;
  /** Turbines the replaced generator placed here (recorded 30 Nov 2026). */
  oldCount: number;
}

const shape = (name: string, rings: number[][], fromDeg: number, oldCount: number, model: TurbineModel = DEFAULT_TURBINE): Fixture => ({ name, rings, fromDeg, model, oldCount });

export const SHAPES: Fixture[] = [
  shape('a 6 km square', [rect(0, 0, 6000, 6000)], 270, OLD('a 6 km square')),
  shape(
    'an L',
    [
      ring([
        [0, 0],
        [7000, 0],
        [7000, 2500],
        [2500, 2500],
        [2500, 7000],
        [0, 7000],
      ]),
    ],
    225,
    OLD('an L'),
  ),
  shape(
    'thin strips along and across the wind',
    [...[0, 1, 2, 3, 4, 5].map((k) => rect(0, k * 900, 5000, 25)), ...[0, 1, 2, 3].map((k) => rect(6000 + k * 1500, 0, 20, 4000))],
    270,
    OLD('thin strips along and across the wind'),
  ),
  shape(
    'five separate pieces that do not line up',
    [rect(0, 0, 2100, 1300), rect(2633, 417, 1900, 1700), rect(311, 2251, 1700, 900), rect(5127, 2933, 2400, 1250), rect(2977, 3391, 1300, 2200)],
    300,
    OLD('five separate pieces that do not line up'),
  ),
  shape(
    'an 8 km square with four holes',
    [rect(0, 0, 8000, 8000), rect(1500, 1500, 1200, 1200), rect(4800, 1200, 1500, 900), rect(2600, 4700, 900, 2000), rect(5600, 5200, 1300, 1300)],
    180,
    OLD('an 8 km square with four holes'),
  ),
];

/** Twelve repeatable random shapes: a many-cornered outline with up to two holes, a random wind and rotor. */
export const RANDOM_SHAPES: Fixture[] = Array.from({ length: 12 }, (_, i) => {
  const random = randomFrom(1000 + i);
  const corners = 10 + Math.floor(random() * 10);
  const outline: Corner[] = [];
  for (let k = 0; k < corners; k++) {
    const angle = (2 * Math.PI * (k + 0.8 * random())) / corners;
    const radius = 1200 + random() * 3800;
    outline.push([5000 + radius * Math.cos(angle), 5000 + radius * Math.sin(angle)]);
  }
  const rings = [ring(outline)];
  const holes = Math.floor(random() * 3);
  for (let h = 0; h < holes; h++) rings.push(rect(4200 + random() * 900, 4200 + random() * 900, 150 + random() * 500, 150 + random() * 500));
  const rotorM = [120, 150, 175][Math.floor(random() * 3)]!;
  const name = `random shape ${i + 1}`;
  return shape(name, rings, Math.floor(random() * 24) * 15, OLD(name), { ...DEFAULT_TURBINE, rotorM });
});

/** Counts recorded with the replaced generator (see the top of the file). */
function OLD(name: string): number {
  const counts: Record<string, number> = {
    'a 6 km square': 59,
    'an L': 52,
    'thin strips along and across the wind': 42,
    'five separate pieces that do not line up': 32,
    'an 8 km square with four holes': 101,
    'random shape 1': 70,
    'random shape 2': 55,
    'random shape 3': 45,
    'random shape 4': 71,
    'random shape 5': 38,
    'random shape 6': 60,
    'random shape 7': 44,
    'random shape 8': 64,
    'random shape 9': 97,
    'random shape 10': 71,
    'random shape 11': 42,
    'random shape 12': 61,
  };
  const n = counts[name];
  if (n === undefined) throw new Error(`No recorded count for ${name}.`);
  return n;
}
