// Topography: contour lines, ground range, the view from a point (curvature, refraction, a hill hiding a turbine)
// and turbines at true size (3D blocks, KML). Synthetic ground in EPSG:7855 metres. Preliminary prospecting only.
import { describe, expect, it } from 'vitest';
import { fromMga, toMga } from '../src/land.ts';
import { coarsened, contourInterval, contourLines, groundAt, groundRange, insideMask, insideRings, slopeDegrees, smoothed, type GridLike } from '../src/topography.ts';
import { countSights, curvatureDropM, sightHeadline, sightOf } from '../src/viewshed.ts';
import { onRotor, turbineExtrusions, turbinesKml } from '../src/turbine3d.ts';

const E0 = 400_000;
const N0 = 5_800_000;
function grid(f: (x: number, y: number) => number, cols = 81, rows = 81, step = 25): GridLike {
  const z = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) z[r * cols + c] = f(c * step, r * step);
  return { x0: E0, y0: N0, step, cols, rows, z };
}

describe('contours', () => {
  it('chooses about forty lines, never under 2 m', () => {
    expect(contourInterval(5)).toBe(2);
    expect(contourInterval(75)).toBe(2);
    expect(contourInterval(179)).toBe(5);
    expect(contourInterval(230)).toBe(10);
    expect(contourInterval(5000)).toBe(100);
  });

  it('draws straight lines at the right place on an even slope, every index contour marked', () => {
    // z = 100 + x / 10: a 10% slope rising east, 100 m to 300 m across 2 km.
    const g = grid((x) => 100 + x / 10);
    const lines = contourLines(g, 10);
    const levels = [...new Set(lines.map((l) => l.level))];
    expect(levels[0]).toBe(110); // 100 m lies exactly on the west edge (counted as above, so no line)
    expect(levels.at(-1)).toBe(300);
    const l150 = lines.filter((l) => l.level === 150);
    expect(l150).toHaveLength(1);
    expect(l150[0]!.index).toBe(true);
    expect(lines.find((l) => l.level === 160)!.index).toBe(false);
    // One whole line from the south edge to the north edge at x = 500 m.
    for (const [x] of l150[0]!.points) expect(x).toBeCloseTo(E0 + 500, 6);
    const ys = l150[0]!.points.map((p) => p[1]);
    expect(Math.min(...ys)).toBe(N0);
    expect(Math.max(...ys)).toBe(N0 + 2000);
  });

  it('closes the ring round a hill and leaves out cells without data', () => {
    const hill = grid((x, y) => 200 - Math.hypot(x - 1000, y - 1000) / 10);
    const ring = contourLines(hill, 20).find((l) => l.level === 160)!;
    expect(ring.points[0]).toEqual(ring.points.at(-1));
    for (const [x, y] of ring.points) expect(Math.hypot(x - E0 - 1000, y - N0 - 1000)).toBeGreaterThan(380);
    const holes = grid((x) => (x > 900 && x < 1100 ? NaN : 100 + x / 10));
    expect(contourLines(holes, 10).some((l) => l.level === 200)).toBe(false);
    expect(contourLines(holes, 10).some((l) => l.level === 250)).toBe(true);
  });

  it('smooths speckle and reads ground between cells', () => {
    const g = grid((x, y) => (x === 500 && y === 500 ? 130 : 100));
    const s = smoothed(g);
    expect(s[20 * 81 + 20]).toBeCloseTo(100 + 30 / 9, 4);
    const slope = grid((x) => 100 + x / 10);
    expect(groundAt(slope, E0 + 12.5, N0 + 7)).toBeCloseTo(101.25, 4);
    expect(groundAt(slope, E0 - 1, N0)).toBeNaN();
  });

  it('finds the lowest and highest ground inside the AOI only', () => {
    const g = grid((x) => 100 + x / 10);
    const square = [[[E0 + 200, N0 + 200], [E0 + 800, N0 + 200], [E0 + 800, N0 + 800], [E0 + 200, N0 + 800], [E0 + 200, N0 + 200]]];
    const r = groundRange(g, square[0] ? [square[0]] : [])!;
    expect(r.min).toBeCloseTo(120);
    expect(r.max).toBeGreaterThan(175); // cells on the east edge itself may fall either side
    expect(r.max).toBeLessThanOrEqual(180);
    expect(r.minAt[0]).toBe(E0 + 200);
  });
});

describe('contours of a large AOI', () => {
  it('merge the grid into blocks: a slope keeps its heights, and 600 x 600 cells are traced in well under a second', () => {
    const cols = 600;
    const rows = 600;
    const z = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) z[r * cols + c] = 100 + c * 0.3 + Math.sin(r / 20) * 15;
    const g: GridLike = { x0: 0, y0: 0, step: 30, cols, rows, z };
    const small = coarsened(g, 150_000);
    expect(small.cols * small.rows).toBeLessThanOrEqual(150_000);
    expect(small.step).toBe(60);
    // The block at the corner averages cells 0-1: its centre is half a cell in, and so is its height.
    expect(small.x0).toBe(15);
    expect(groundAt(small, 15 + 60 * 10, 15 + 60 * 5)).toBeCloseTo(groundAt(g, 15 + 60 * 10, 15 + 60 * 5), 0);
    expect(coarsened(small, 150_000)).toBe(small);
    const t = Date.now();
    const lines = contourLines(small, 10, smoothed(small));
    expect(Date.now() - t).toBeLessThan(1500);
    expect(lines.length).toBeGreaterThan(10);
  });
});

describe('view from here', () => {
  const flat = (): number => 100;
  const T = { hubM: 150, rotorM: 175 };

  it('uses curvature less refraction (about 6.8 m at 10 km)', () => {
    expect(curvatureDropM(10_000)).toBeCloseTo(6.83, 2);
    expect(curvatureDropM(0)).toBe(0);
  });

  it('sees the whole turbine across flat ground nearby', () => {
    const r = sightOf(flat, 0, 0, { x: 3000, y: 0, ...T });
    expect(r.sight).toBe('seen');
    expect(r.seenFromM).toBeLessThan(1);
    expect(r.seenM).toBeCloseTo(237.5, 0);
  });

  it('a hill between hides the turbine, a lower hill leaves only the blade tips', () => {
    // A ridge 1 km away across the view; the turbine is 4 km away on flat ground.
    const ridge = (h: number) => (x: number) => 100 + Math.max(0, h - Math.abs(x - 1000) / 2);
    const hidden = sightOf(ridge(80), 0, 0, { x: 4000, y: 0, ...T });
    // Over an 80 m ridge at 1 km the sight line reaches about 4 * 78 = 312 m at 4 km: above the 237.5 m tip.
    expect(hidden.sight).toBe('hidden');
    expect(hidden.seenM).toBe(0);
    expect(hidden.blockAt![0]).toBeCloseTo(1000, -1);
    const blades = sightOf(ridge(50), 0, 0, { x: 4000, y: 0, ...T });
    // About 4 * 48.3 = 193 m: above the hub (150 m), below the tip.
    expect(blades.sight).toBe('blades');
    expect(blades.seenFromM).toBeGreaterThan(150);
    expect(blades.seenFromM).toBeLessThan(237.5);
    const low = sightOf(ridge(20), 0, 0, { x: 4000, y: 0, ...T });
    expect(low.sight).toBe('seen');
  });

  it('the earth curve hides the base of a far turbine over flat ground', () => {
    const r = sightOf(flat, 0, 0, { x: 40_000, y: 0, ...T }, 100);
    // Without curvature nothing would be hidden; with it the lowest tens of metres are below the horizon.
    expect(r.seenFromM).toBeGreaterThan(40);
    expect(r.sight).toBe('seen');
  });

  it('says plainly when there is no ground height', () => {
    expect(sightOf(() => NaN, 0, 0, { x: 1000, y: 0, ...T }).sight).toBe('unknown');
    const c = countSights([{ sight: 'seen' }, { sight: 'blades' }, { sight: 'hidden' }, { sight: 'hidden' }]);
    expect(sightHeadline(c)).toBe('From here: 1 seen, 1 blade tips only, 2 hidden.');
  });
});

describe('turbines at true size', () => {
  const [lon, lat] = fromMga(E0, N0);
  const size = { hubM: 150, rotorM: 175 };

  it('the tower reaches the hub, the blades reach hub + rotor / 2 and no lower than hub - rotor / 2', () => {
    const parts = turbineExtrusions(lon, lat, size, 225, 'T001');
    const tower = parts.find((p) => p.part === 'tower')!;
    expect(tower.baseM).toBe(0);
    expect(tower.topM).toBe(150);
    const blades = parts.filter((p) => p.part === 'blade');
    expect(Math.max(...blades.map((b) => b.topM))).toBeCloseTo(237.5, 1);
    expect(Math.min(...blades.map((b) => b.baseM))).toBeGreaterThanOrEqual(62.5);
    expect(Math.min(...blades.map((b) => b.baseM))).toBeLessThan(110);
    expect(parts.every((p) => p.id === 'T001')).toBe(true);
    // The rotor spans its diameter across the wind: blade strips 175 m apart at most, at right angles to 225°.
    const xs = blades.map((b) => toMga(b.ring[0]![0], b.ring[0]![1]));
    let span = 0;
    for (const a of xs) for (const b of xs) span = Math.max(span, Math.hypot(a[0] - b[0], a[1] - b[1]));
    expect(span).toBeGreaterThan(140);
    expect(span).toBeLessThan(180);
  });

  it('blade 1 points straight up, the others at 120 degrees', () => {
    expect(onRotor(0, 80, size)).toBe(true);
    expect(onRotor(0, -80, size)).toBe(false);
    expect(onRotor(80 * Math.sin((2 * Math.PI) / 3), 80 * Math.cos((2 * Math.PI) / 3), size)).toBe(true);
  });

  it('writes KML relative to the ground, with the sizes in the description', () => {
    const kml = turbinesKml('Site <A>', [{ id: 'T001', lon, lat }], size, 225, 'Rotor faces the wind from the south-west.');
    expect(kml).toContain('<name>Site &lt;A&gt;</name>');
    expect(kml).toContain('Hub height 150 m, rotor diameter 175 m, blade tip 237.5 m');
    expect(kml).toContain('<extrude>1</extrude>');
    expect(kml).toContain(`${lon},${lat},237.5`);
    expect(kml).not.toContain('absolute');
    expect(kml.match(/<Polygon>/g)!.length).toBe(1 + 6 + 3);
  });
});

describe('heat maps', () => {
  const plane = (cols: number, rows: number, f: (c: number, r: number) => number): GridLike => ({
    x0: 0, y0: 0, step: 25, cols, rows, z: Float32Array.from({ length: cols * rows }, (_, i) => f(i % cols, Math.floor(i / cols))),
  });

  it('the inside mask agrees with the point-in-polygon test', () => {
    const g = plane(40, 30, () => 0);
    const rings = [[[30, 40], [700, 90], [610, 640], [120, 700], [30, 40]], [[200, 200], [400, 200], [400, 400], [200, 400], [200, 200]]];
    const mask = insideMask(g, rings);
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) expect(mask[r * g.cols + c]).toBe(insideRings(c * 25, r * 25, rings) ? 1 : 0);
  });

  it('steepness in degrees: flat 0, a 1 in 1 slope 45', () => {
    expect(slopeDegrees(plane(5, 5, () => 100))[12]).toBe(0);
    const s = slopeDegrees(plane(5, 5, (c) => c * 25));
    for (const v of s) expect(v).toBeCloseTo(45, 5);
    const n = plane(3, 3, (_c, r) => r * 2.5);
    n.z[4] = NaN;
    const t = slopeDegrees(n);
    expect(t[4]).toBeNaN();
    expect(t[1]).toBe(0); // nothing above or below it
    expect(t[0]).toBeCloseTo((Math.atan(0.1) * 180) / Math.PI, 5);
  });
});
