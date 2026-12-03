// Optional terrain screening (spec 03): slope and valley measures from the ground 250 m away, the plain words, the
// land rule "Steep ground or valley" and the site score used to break ties. Synthetic ground at real Victorian
// coordinates (EPSG:7855). Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import { deriveLand, fromMga, type LandInput } from '../src/land.ts';
import { defaultRules, normaliseRules, type RuleSettings } from '../src/rules.ts';
import { DEFAULT_TERRAIN, cellAt, flaggedRects, siteScorer, terrainFlag, terrainMeasures, terrainWords, type TerrainGrid } from '../src/terrain.ts';

const E0 = 400_000;
const N0 = 5_800_000;
const STEP = 50;
/** A grid from -1,000 m to 5,000 m each way round a 4 km AOI at (E0, N0), with z = f(x, y) in local metres. */
function grid(f: (x: number, y: number) => number, id = 'g', wind?: (x: number, y: number) => number): TerrainGrid {
  const cols = 121;
  const rows = 121;
  const z = new Float32Array(cols * rows);
  const w = wind ? new Float32Array(cols * rows) : null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = -1000 + c * STEP;
      const y = -1000 + r * STEP;
      z[r * cols + c] = f(x, y);
      if (w) w[r * cols + c] = wind!(x, y);
    }
  }
  return { id, x0: E0 - 1000, y0: N0 - 1000, step: STEP, cols, rows, z, wind: w };
}
const at = (g: TerrainGrid, x: number, y: number): number => cellAt(g, E0 + x, N0 + y);
const ll = (x: number, y: number): [number, number] => fromMga(E0 + x, N0 + y);
const rect = (x0: number, y0: number, x1: number, y1: number): number[][][] => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];

const terrainOn = (slopePct?: number, valleyM?: number): RuleSettings => {
  const r = defaultRules();
  for (const k of Object.keys(r) as (keyof RuleSettings)[]) r[k] = { ...r[k], on: false };
  r.terrain = { on: true, ...(slopePct ? { slopePct } : {}), ...(valleyM ? { valleyM } : {}) };
  return r;
};
const input = (over: Partial<LandInput>): LandInput => ({
  boundary: { type: 'Polygon', coordinates: rect(0, 0, 4000, 4000) },
  rules: terrainOn(),
  sources: {},
  dwellingCircles: [],
  keepOuts: [],
  ...over,
});

describe('terrain measures', () => {
  it('finds no slope and no valley on flat ground', () => {
    const g = grid(() => 100);
    const m = terrainMeasures(g);
    const i = at(g, 2000, 2000);
    expect(m.slope[i]).toBe(0);
    expect(m.tpi[i]).toBe(0);
    expect(terrainFlag(m.slope[i]!, m.tpi[i]!, DEFAULT_TERRAIN)).toBe(0);
  });

  it('measures the slope of an even hillside in percent, and leaves the edges without neighbours unmeasured', () => {
    const g = grid((x, y) => 0.24 * x + 0.07 * y);
    const m = terrainMeasures(g);
    const i = at(g, 2000, 2000);
    expect(m.slope[i]).toBeCloseTo(25, 3); // hypot(24, 7) = 25
    expect(m.tpi[i]).toBeCloseTo(0, 3);
    expect(terrainFlag(m.slope[i]!, m.tpi[i]!, DEFAULT_TERRAIN)).toBe(1);
    expect(terrainWords(m.slope[i]!, m.tpi[i]!, DEFAULT_TERRAIN)).toBe('On a 25% slope; the limit is 20%');
    expect(Number.isNaN(m.slope[at(g, -1000, 2000)]!)).toBe(true);
  });

  it('finds a valley floor: lower than the average of the eight neighbours by the valley depth or more', () => {
    const g = grid((_x, y) => 0.1 * Math.abs(y - 2000));
    const m = terrainMeasures(g);
    const i = at(g, 2000, 2000);
    // N and S 250 m away: 25 m; the four diagonals (200 m away on the grid): 20 m; E and W: 0 m. Average 16.25 m.
    expect(m.tpi[i]).toBeCloseTo(-16.25, 3);
    expect(m.slope[i]).toBe(0);
    expect(terrainFlag(m.slope[i]!, m.tpi[i]!, DEFAULT_TERRAIN)).toBe(2);
    expect(terrainWords(m.slope[i]!, m.tpi[i]!, DEFAULT_TERRAIN)).toBe('In a valley 16 m below the ground around it; the limit is 10 m');
    // A deeper limit lets it through.
    expect(terrainFlag(m.slope[i]!, m.tpi[i]!, { slopePct: 20, valleyM: 20 })).toBe(0);
    // Exactly at the slope limit is allowed (more than 20% is steep).
    expect(terrainFlag(20, 0, DEFAULT_TERRAIN)).toBe(0);
    expect(terrainFlag(20.5, -10, DEFAULT_TERRAIN)).toBe(3);
  });

  it('merges flagged cells along each row into rectangles', () => {
    const g = grid((x) => (x > 2000 ? 0.3 * x : 600));
    const m = terrainMeasures(g);
    const rects = flaggedRects(g, m, DEFAULT_TERRAIN);
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.length).toBeLessThanOrEqual(g.rows * 3);
    for (const [x0, y0, x1, y1] of rects) {
      expect(x1).toBeGreaterThan(x0);
      expect(y1 - y0).toBe(STEP);
    }
  });
});

describe('site score (tie-break only)', () => {
  it('weighs wind 65% and terrain position 35%', () => {
    const g = grid(() => 100, 'g', (x) => 6 + x / 6000); // 6 m/s at the west edge to 7 m/s at the east edge
    const score = siteScorer(g, terrainMeasures(g));
    // Flat ground: terrain position 0.5 everywhere.
    expect(score(E0 + 4000, N0 + 2000)).toBeCloseTo(0.65 * (5000 / 6000) + 0.35 * 0.5, 3);
    // No neighbours at the grid's edges: wind only (lowest in the west, highest in the east).
    expect(score(E0 - 1000, N0 + 2000)).toBeCloseTo(0, 3);
    expect(score(E0 + 5000, N0 + 2000)).toBeCloseTo(1, 3);
    expect(score(E0 + 2000, N0 + 2000)).toBeCloseTo(0.65 * 0.5 + 0.35 * 0.5, 3);
    expect(score(E0 + 99_999, N0)).toBe(0);
  });

  it('uses terrain alone without a wind map: a hilltop beats a valley', () => {
    const hill = grid((x, y) => 100 - 0.05 * Math.hypot(x - 2000, y - 2000));
    const score = siteScorer(hill, terrainMeasures(hill));
    expect(score(E0 + 2000, N0 + 2000)).toBeGreaterThan(score(E0 + 3000, N0 + 3000));
  });
});

describe('land rule "Steep ground or valley"', () => {
  const hillside = grid((x) => (x < 2000 ? 0 : 0.3 * (x - 2000)), 'hillside');

  it('is off by default and keeps its two limits when read back', () => {
    expect(defaultRules().terrain).toEqual({ on: false, slopePct: 20, valleyM: 10 });
    expect(normaliseRules({ terrain: { on: true, slopePct: 15, valleyM: 5 } }).terrain).toEqual({ on: true, slopePct: 15, valleyM: 5 });
    expect(normaliseRules({ terrain: { on: true, slopePct: -3, valleyM: 'x' } }).terrain).toEqual({ on: true, slopePct: 20, valleyM: 10 });
  });

  it('cuts the steep half of the AOI and says why in words', () => {
    const land = deriveLand(input({ terrain: hillside }));
    const row = land.rules.find((r) => r.key === 'terrain')!;
    expect(row.label).toBe('Steep ground or valley');
    expect(row.present).toBe(true);
    // Steep from about x = 2,100 m to the east edge (a 30% slope), plus the foot of the slope as a valley.
    expect(land.availableHa).toBeGreaterThan(1600 * 0.4);
    expect(land.availableHa).toBeLessThan(1600 * 0.55);
    expect(land.whyExcluded(...ll(3000, 2000))).toEqual([{ key: 'terrain', label: 'On a 30% slope; the limit is 20%' }]);
    expect(land.isAvailable(...ll(1000, 2000))).toBe(true);
    // A gentler limit leaves it all.
    const lenient = deriveLand(input({ terrain: hillside, rules: terrainOn(40, 50) }));
    expect(lenient.availableHa).toBeCloseTo(1600, 0);
  });

  it('waits while the elevations load and cuts nothing where there are none', () => {
    const loading = deriveLand(input({}));
    expect(loading.waitingFor).toContain('terrain');
    expect(loading.availableHa).toBeCloseTo(1600, 3);
    const none = deriveLand(input({ terrain: null }));
    expect(none.waitingFor).not.toContain('terrain');
    expect(none.rules.find((r) => r.key === 'terrain')!.present).toBe(false);
    expect(none.availableHa).toBeCloseTo(1600, 3);
  });
});
