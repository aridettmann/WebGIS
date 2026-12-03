// PROTOTYPE report, version 2: today's packing with a rose-fitted ellipse at today's area (app/geometry/src/
// dynamicLayout.ts, "Version 2"), and a small search over ellipse directions and shapes as an upper bound, for every
// active AOI, all on the Bureau of Meteorology roses (index/wind-roses.json). Also slope and 150 m wind spread on each
// AOI's available land. Reads the AOI store READ-ONLY; writes one self-contained HTML page and a JSON of the numbers to
// web-gis-data/work/dynamic-layout/<date>-v2/ (outside git: the page holds AOI shapes). No requests outside this
// computer. Preliminary prospecting information only.
//
//   node tools/prototype_dynamic_layout_v2.ts [--rref-q 0.9] [--out <folder>] [--only <aoiId>]
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LandSession, fromMga, toMga, type MultiPolygon } from '../app/geometry/src/land.ts';
import type { TerrainGrid } from '../app/geometry/src/terrain.ts';
import { dominantFrom } from '../app/geometry/src/wind.ts';
import { generateLayoutSync, normaliseTurbineSettings, normaliseTurbines, spacingEllipse, spacingOf, type TurbineModel } from '../app/geometry/src/turbines.ts';
import { ELLIPSE_AREA_D2, fittedEllipse, padSlope, quantile, roseAxis, slopeRemoval, wakeLoss, type Pt, type RoseShare } from '../app/geometry/src/dynamicLayout.ts';
import { loadConfig } from '../app/server/src/config.ts';
import { sampleTerrain } from '../app/server/src/terrainRoutes.ts';
import { atlasPoint } from '../app/server/src/wind/atlasRoutes.ts';
import { nearestSquare } from '../app/server/src/wind/bomRoutes.ts';
import { landInputFor } from '../app/server/scripts/landCheck.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const RREF_Q = Number(opt('rref-q', '0.9'));
const ONLY = opt('only', '');
const date = new Date().toISOString().slice(0, 10);
const OUT = opt('out', `C:/Users/ari.dettmann_bec/code/web-gis-data/work/dynamic-layout/${date}-v2`);
const SEARCH_DIRS = Array.from({ length: 12 }, (_, i) => i * 15);
const SEARCH_ACROSS_D = [3, 3.475, 3.95, 4.425, Math.sqrt(ELLIPSE_AREA_D2)];

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));
const roses = read('C:/Users/ari.dettmann_bec/code/web-gis-data/index/wind-roses.json') as {
  sectorsDeg: number[];
  grid: { cols: number; rows: number; lons: number[]; lats: number[] };
  freq: (number[] | null)[];
  power: (number[] | null)[];
  meanSpeed: (number | null)[];
  sourceName: string;
  period: string;
  heightM: number;
};
const sharesOf = (row: number[] | null | undefined): RoseShare[] | null =>
  Array.isArray(row) && row.some((v) => v > 0) ? roses.sectorsDeg.map((deg, i) => ({ deg, share: row[i]! })) : null;

// ---------------------------------------------------------------------------------------------
// 1. R over every square of the roses file, and Rref.
// ---------------------------------------------------------------------------------------------
function distribution(kind: 'freq' | 'power'): { n: number; median: number; p10: number; p90: number; max: number; rref: number } {
  const rs = roses[kind].map((row) => sharesOf(row)).filter((x): x is RoseShare[] => !!x).map((s) => roseAxis(s).R).sort((a, b) => a - b);
  return { n: rs.length, median: quantile(rs, 0.5), p10: quantile(rs, 0.1), p90: quantile(rs, 0.9), max: rs.at(-1)!, rref: quantile(rs, RREF_Q) };
}
const distFreq = distribution('freq');
const distPower = distribution('power');
console.log(`R (frequency): ${distFreq.n} squares, median ${distFreq.median.toFixed(3)}, p10 ${distFreq.p10.toFixed(3)}, p90 ${distFreq.p90.toFixed(3)}, max ${distFreq.max.toFixed(3)}`);
console.log(`R (power share): ${distPower.n} squares, median ${distPower.median.toFixed(3)}, p10 ${distPower.p10.toFixed(3)}, p90 ${distPower.p90.toFixed(3)}, max ${distPower.max.toFixed(3)}`);

// ---------------------------------------------------------------------------------------------
// 2. Every active AOI.
// ---------------------------------------------------------------------------------------------
interface Run {
  label: string;
  fromDeg: number;
  alongM: number;
  acrossM: number;
  turbines: number;
  wakePct: number;
  afterWakes: number;
  ms: number;
  points: Pt[];
}

interface AoiResult {
  name: string;
  id: string;
  variationId: string;
  version: number;
  boundaryHa: number;
  availableHa: number;
  rotorM: number;
  kept: number;
  R: { freq: number; power: number | null };
  square: { lon: number; lat: number };
  today: Run;
  formulaFreq: Run;
  formulaPower: Run | null;
  searchBestAfter: Run;
  searchBestWake: Run | null;
  searchRuns: number;
  searchMs: number;
  savedRose: { source: string; formula: Run } | null;
  slope: { window: number; removed10Ha: number; removed15Ha: number; steepestPct: number };
  wind: { min: number; median: number; max: number } | null;
  landMs: number;
  terrainMs: number;
  draw: { available: MultiPolygon | null; boundary: unknown; steepRects: string; view: { minX: number; minY: number; maxX: number; maxY: number }; model: TurbineModel };
}

const results: AoiResult[] = [];
const skipped: { name: string; id: string; why: string }[] = [];

for (const id of readdirSync(root).sort()) {
  if (ONLY && id !== ONLY) continue;
  let aoi: Record<string, any>;
  try {
    aoi = read(join(root, id, 'aoi.json'));
  } catch {
    continue;
  }
  if (aoi.abandoned) continue;
  const vid = aoi.activeVariationId as string;
  const vdir = join(root, id, 'variations', vid, 'versions');
  const latest = readdirSync(vdir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1);
  if (!latest) {
    skipped.push({ name: aoi.name, id, why: 'no saved version' });
    continue;
  }
  const version = read(join(vdir, latest));
  const boundary = version.derived?.boundary;
  if (!boundary?.coordinates?.length) {
    skipped.push({ name: aoi.name, id, why: 'no outline' });
    continue;
  }
  const s = normaliseTurbineSettings(version.settings);
  console.log(`${aoi.name} (${id}/${vid} v${version.version}) …`);
  const t0 = performance.now();
  const terrain = await sampleTerrain(config.tilesDir, config.catalogPath, boundary);
  if (!terrain) throw new Error('No ground elevation on this computer.');
  const grid: TerrainGrid = { id: terrain.id, x0: terrain.x0, y0: terrain.y0, step: terrain.step, cols: terrain.cols, rows: terrain.rows, z: terrain.z, wind: terrain.wind };
  const terrainMs = performance.now() - t0;
  const t1 = performance.now();
  const input = landInputFor(version);
  if (s.rules.terrain?.on) input.terrain = grid; // the AOI's own terrain rule, when it has it on
  const land = new LandSession().update(input);
  const fill = land.fillableLand();
  const landMs = performance.now() - t1;
  if (!(land.availableHa > 0.5)) {
    skipped.push({ name: aoi.name, id, why: `no available land (${land.availableHa.toFixed(1)} ha)` });
    continue;
  }

  // Slope and wind spread on the available land.
  const { slope, windowM } = padSlope(grid, 90);
  const r10 = slopeRemoval(grid, slope, 10, fill);
  const r15 = slopeRemoval(grid, slope, 15, fill);
  const winds: number[] = [];
  for (let r = 0; r < grid.rows; r++)
    for (let c = 0; c < grid.cols; c++) {
      const x = grid.x0 + c * grid.step;
      const y = grid.y0 + r * grid.step;
      if (x < fill.minX || x > fill.maxX || y < fill.minY || y > fill.maxY || !fill.containsXY(x, y)) continue;
      const w = grid.wind?.[r * grid.cols + c];
      if (w !== undefined && Number.isFinite(w)) winds.push(w);
    }
  winds.sort((a, b) => a - b);

  // The Bureau rose for the AOI (the square nearest the point the app samples).
  const point = atlasPoint(boundary, null)!;
  const square = nearestSquare(roses.grid, point[0], point[1]);
  const freq = square ? sharesOf(roses.freq[square.index]) : null;
  if (!square || !freq) {
    skipped.push({ name: aoi.name, id, why: 'no Bureau rose for its square' });
    continue;
  }
  const power = sharesOf(roses.power[square.index]);
  const kept = normaliseTurbines(version.turbines).filter((t) => t.kept);
  const model = s.turbine;
  const D = model.rotorM;

  const run = (label: string, alongM: number, acrossM: number, fromDeg: number, spacing: TurbineModel['spacing'] | 'model' = { alongM, acrossM }): Run => {
    const t = performance.now();
    const m: TurbineModel = spacing === 'model' ? model : { ...model, spacing };
    const res = generateLayoutSync({ land: fill, model: m, wind: { fromDeg, source: 'manual' }, turbines: kept });
    const ms = performance.now() - t;
    const points = res.turbines.map((x) => {
      const [mx, my] = toMga(x.lon, x.lat);
      return { x: mx, y: my };
    });
    const wake = wakeLoss(points, freq, D);
    const sp = spacingOf(m);
    return { label, fromDeg, alongM: sp.alongM, acrossM: sp.acrossM, turbines: points.length, wakePct: wake * 100, afterWakes: points.length * (1 - wake), ms, points };
  };

  // Today: the AOI's saved machine and spacing, turned to the rose's top sector (as the app sets it from the Bureau rose).
  const top = dominantFrom(roses.sectorsDeg.map((deg, i) => ({ deg, pct: roses.freq[square.index]![i]! }))) ?? s.wind.fromDeg;
  const todaySp = spacingOf(model);
  const today = run("Today's (8 × 3 turned to the top sector)", todaySp.alongM, todaySp.acrossM, top, 'model');
  const ff = fittedEllipse(freq, D, model.minM, distFreq.rref);
  const formulaFreq = run('Formula ellipse (frequency rose)', ff.alongM, ff.acrossM, ff.fromDeg);
  let formulaPower: Run | null = null;
  let Rpower: number | null = null;
  if (power) {
    const fp = fittedEllipse(power, D, model.minM, distPower.rref);
    Rpower = fp.R;
    formulaPower = run('Formula ellipse (power-share rose)', fp.alongM, fp.acrossM, fp.fromDeg);
  }

  // Search (upper bound): directions every 15°, shapes at equal area from 3 D across to a 4.9 D circle.
  const ts = performance.now();
  const runs: Run[] = [];
  for (const acrossD of SEARCH_ACROSS_D) {
    const across = acrossD * D;
    const along = (ELLIPSE_AREA_D2 * D * D) / across;
    const dirs = Math.abs(along - across) < 1e-6 ? [0] : SEARCH_DIRS;
    for (const dir of dirs) runs.push(run(`Search: ${dir}°, ${(along / D).toFixed(1)} × ${acrossD.toFixed(1)} D`, along, across, dir));
  }
  const searchMs = performance.now() - ts;
  const byAfter = [...runs].sort((a, b) => b.afterWakes - a.afterWakes || a.fromDeg - b.fromDeg)[0]!;
  const enough = runs.filter((r) => r.turbines >= today.turbines).sort((a, b) => a.wakePct - b.wakePct || b.turbines - a.turbines);
  const byWake = enough[0] ?? null;

  // A saved Global Wind Atlas rose, where the AOI has one: does it change the formula's answer?
  let savedRose: AoiResult['savedRose'] = null;
  const saved = version.settings?.wind?.rose;
  if (saved?.sectors?.length && saved.source !== 'bom') {
    const shares: RoseShare[] = saved.sectors.map((x: { deg: number; pct: number }) => ({ deg: x.deg, share: x.pct }));
    const fs = fittedEllipse(shares, D, model.minM, distFreq.rref);
    savedRose = { source: saved.sourceName ?? saved.source, formula: { ...run('Formula ellipse (saved atlas rose)', fs.alongM, fs.acrossM, fs.fromDeg), wakePct: 0, afterWakes: 0 } };
    const w = wakeLoss(savedRose.formula.points, freq, D);
    savedRose.formula.wakePct = w * 100;
    savedRose.formula.afterWakes = savedRose.formula.points.length * (1 - w);
  }

  // Steep cells (10%) on the available land, as merged row runs, for the pictures.
  const steepParts: string[] = [];
  for (let r = 0; r < grid.rows; r++) {
    let start = -1;
    for (let c = 0; c <= grid.cols; c++) {
      const x = grid.x0 + c * grid.step;
      const y = grid.y0 + r * grid.step;
      const on = c < grid.cols && slope[r * grid.cols + c]! > 10 && fill.containsXY(x, y);
      if (on && start < 0) start = c;
      if (!on && start >= 0) {
        const h = grid.step / 2;
        steepParts.push(`{${grid.x0 + start * grid.step - h},${y - h},${grid.x0 + (c - 1) * grid.step + h},${y + h}}`);
        start = -1;
      }
    }
  }

  const result: AoiResult = {
    name: aoi.name,
    id,
    variationId: vid,
    version: version.version,
    boundaryHa: land.boundaryHa,
    availableHa: land.availableHa,
    rotorM: D,
    kept: kept.length,
    R: { freq: ff.R, power: Rpower },
    square: { lon: square.lon, lat: square.lat },
    today,
    formulaFreq,
    formulaPower,
    searchBestAfter: byAfter,
    searchBestWake: byWake,
    searchRuns: runs.length,
    searchMs,
    savedRose,
    slope: { window: windowM, removed10Ha: r10.removedHa, removed15Ha: r15.removedHa, steepestPct: r10.maxPct },
    wind: winds.length ? { min: winds[0]!, median: quantile(winds, 0.5), max: winds.at(-1)! } : null,
    landMs,
    terrainMs,
    draw: { available: land.available, boundary, steepRects: steepParts.join(''), view: { minX: fill.minX - 300, minY: fill.minY - 300, maxX: fill.maxX + 300, maxY: fill.maxY + 300 }, model },
  };
  results.push(result);
  const line = (r: Run | null): string => (r ? `${r.turbines} t, wake ${r.wakePct.toFixed(1)}%, after ${r.afterWakes.toFixed(1)} (${Math.round(r.fromDeg)}°, ${(r.alongM / D).toFixed(1)}×${(r.acrossM / D).toFixed(1)} D)` : '–');
  console.log(`  available ${land.availableHa.toFixed(0)} ha; R ${ff.R.toFixed(3)} / ${Rpower?.toFixed(3) ?? '–'}; land ${Math.round(landMs)} ms, terrain ${Math.round(terrainMs)} ms`);
  console.log(`  today   ${line(today)}`);
  console.log(`  formula ${line(formulaFreq)} | power ${line(formulaPower)}`);
  console.log(`  search  best after-wakes ${line(byAfter)} | best wake with ≥ today's count ${line(byWake)} (${runs.length} runs, ${(searchMs / 1000).toFixed(1)} s)`);
  if (savedRose) console.log(`  saved ${savedRose.source} rose: formula ${line(savedRose.formula)}`);
  console.log(`  slope removed 10%: ${r10.removedHa.toFixed(0)} ha, 15%: ${r15.removedHa.toFixed(0)} ha, steepest ${r10.maxPct.toFixed(1)}%; wind ${result.wind ? `${result.wind.min.toFixed(2)}–${result.wind.median.toFixed(2)}–${result.wind.max.toFixed(2)}` : '–'} m/s`);
}

// ---------------------------------------------------------------------------------------------
// 3. The page.
// ---------------------------------------------------------------------------------------------
const f1 = (v: number): string => v.toFixed(1);
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const pctChange = (a: number, b: number): number => (b ? (100 * (a - b)) / b : 0);

function panel(title: string, a: AoiResult, r: Run): string {
  const { view, available, boundary, steepRects, model } = a.draw;
  const W = 420;
  const scale = W / (view.maxX - view.minX);
  const H = Math.ceil((view.maxY - view.minY) * scale);
  const sx = (x: number): string => f1((x - view.minX) * scale);
  const sy = (y: number): string => f1((view.maxY - y) * scale);
  const ringPath = (ring: number[][]): string =>
    ring.map(([lon, lat], i) => {
      const [x, y] = toMga(lon!, lat!);
      return `${i ? 'L' : 'M'}${sx(x)} ${sy(y)}`;
    }).join('') + 'Z';
  const polys = (g: any): string => (!g ? '' : (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((rings: number[][][]) => rings.map(ringPath).join('')).join(''));
  const turbines = r.points.map((p, i) => `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="3.5" class="${i < a.kept ? 'kept' : 't'}"/>`).join('');
  const cx = (view.minX + view.maxX) / 2;
  const cy = (view.minY + view.maxY) / 2;
  const sample = [...r.points].sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy))[0];
  let zone = '';
  if (sample) {
    const [lon, lat] = fromMga(sample.x, sample.y);
    const ring = spacingEllipse(lon, lat, { ...model, spacing: { alongM: r.alongM, acrossM: r.acrossM } }, { fromDeg: r.fromDeg, source: 'manual' }).coordinates[0]!;
    zone = `<path d="${ringPath(ring)}" class="zone"/><circle cx="${sx(sample.x)}" cy="${sy(sample.y)}" r="4.5" class="sample"/>`;
  }
  const steep = steepRects.replace(/\{(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\}/g, (_m, p, q, u, v) => {
    const x0 = Number(p), y0 = Number(q), x1 = Number(u), y1 = Number(v);
    return `<rect x="${sx(x0)}" y="${sy(y1)}" width="${f1((x1 - x0) * scale)}" height="${f1((y1 - y0) * scale)}"/>`;
  });
  return `<figure><figcaption>${esc(title)}<br><span class="small">${r.turbines} turbines · indicative wake loss ${r.wakePct.toFixed(1)}% · ${r.afterWakes.toFixed(1)} after wakes · ${(r.alongM / a.rotorM).toFixed(1)} × ${(r.acrossM / a.rotorM).toFixed(1)} D, axis ${Math.round(r.fromDeg)}°/${(Math.round(r.fromDeg) + 180) % 360}°</span></figcaption><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">
<path d="${polys(boundary)}" class="aoi"/><path d="${polys(available)}" class="avail" fill-rule="evenodd"/><g class="steep">${steep}</g>${zone}${turbines}</svg></figure>`;
}

const ell = (r: Run, D: number): string => `${Math.round(r.fromDeg)}°, ${(r.alongM / D).toFixed(1)} × ${(r.acrossM / D).toFixed(1)}`;
const cells = (r: Run | null, D: number, withShape: boolean): string =>
  r ? `${withShape ? `<td>${ell(r, D)}</td>` : ''}<td>${r.turbines}</td><td>${r.wakePct.toFixed(1)}%</td><td>${r.afterWakes.toFixed(1)}</td>` : `${withShape ? '<td>–</td>' : ''}<td>–</td><td>–</td><td>–</td>`;
const summaryRows = results
  .map((a) => {
    const D = a.rotorM;
    return `<tr><th>${esc(a.name)}</th><td>${a.availableHa.toFixed(0)}</td><td>${a.R.freq.toFixed(2)} / ${a.R.power?.toFixed(2) ?? '–'}</td>${cells(a.today, D, false)}${cells(a.formulaFreq, D, true)}<td>${a.formulaPower ? `${a.formulaPower.turbines} / ${a.formulaPower.afterWakes.toFixed(1)}` : '–'}</td>${cells(a.searchBestAfter, D, true)}<td>${a.searchBestWake ? `${a.searchBestWake.turbines} / ${a.searchBestWake.wakePct.toFixed(1)}%` : '–'}</td><td>${a.slope.removed10Ha.toFixed(0)} / ${a.slope.removed15Ha.toFixed(0)}</td><td>${a.slope.steepestPct.toFixed(1)}%</td><td>${a.wind ? `${a.wind.min.toFixed(1)} – ${a.wind.median.toFixed(1)} – ${a.wind.max.toFixed(1)}` : '–'}</td></tr>`;
  })
  .join('');

const tot = (f: (a: AoiResult) => number): number => results.reduce((s, a) => s + f(a), 0);
const totals = {
  todayAfter: tot((a) => a.today.afterWakes),
  formulaAfter: tot((a) => a.formulaFreq.afterWakes),
  formulaPowerAfter: tot((a) => (a.formulaPower ?? a.formulaFreq).afterWakes),
  searchAfter: tot((a) => a.searchBestAfter.afterWakes),
  todayTurbines: tot((a) => a.today.turbines),
  formulaTurbines: tot((a) => a.formulaFreq.turbines),
  searchTurbines: tot((a) => a.searchBestAfter.turbines),
};

// Pictures: the three AOIs whose result differs most from today's, and the hilliest.
const diff = (a: AoiResult): number => Math.max(Math.abs(pctChange(a.formulaFreq.afterWakes, a.today.afterWakes)), Math.abs(pctChange(a.searchBestAfter.afterWakes, a.today.afterWakes)));
const picked = [...results].sort((a, b) => diff(b) - diff(a)).slice(0, 3);
const hilliest = [...results].sort((a, b) => b.slope.removed10Ha / b.availableHa - a.slope.removed10Ha / a.availableHa || b.slope.steepestPct - a.slope.steepestPct)[0];
if (hilliest && !picked.includes(hilliest)) picked.push(hilliest);
const pictures = picked
  .map(
    (a) => `<section><h3>${esc(a.name)}${a === hilliest ? ' (hilliest)' : ''}</h3>
<p class="small">Available ${a.availableHa.toFixed(0)} ha; Bureau rose square at ${a.square.lon.toFixed(2)}, ${a.square.lat.toFixed(2)}; R ${a.R.freq.toFixed(2)} (frequency). Red: ground steeper than 10% over a ${a.slope.window} m pad (${a.slope.removed10Ha.toFixed(0)} ha). Orange: the spacing ellipse around one turbine.</p>
<div class="row">${panel("Today's: 8 × 3 turned to the top sector", a, a.today)}${panel('Formula ellipse (frequency rose)', a, a.formulaFreq)}${panel('Search best (most turbines after wakes)', a, a.searchBestAfter)}</div></section>`,
  )
  .join('\n');

const savedNotes = results
  .filter((a) => a.savedRose)
  .map((a) => `<li>${esc(a.name)}: with its saved ${esc(a.savedRose!.source)} rose the formula gives ${a.savedRose!.formula.turbines} turbines, ${a.savedRose!.formula.afterWakes.toFixed(1)} after wakes (axis ${Math.round(a.savedRose!.formula.fromDeg)}°, ${(a.savedRose!.formula.alongM / a.rotorM).toFixed(1)} × ${(a.savedRose!.formula.acrossM / a.rotorM).toFixed(1)} D), against ${a.formulaFreq.turbines} and ${a.formulaFreq.afterWakes.toFixed(1)} with the Bureau rose.</li>`)
  .join('');

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dynamic layout v2</title>
<style>
:root{--bg:#fff;--fg:#1d2329;--muted:#5b6670;--line:#d5dbe0;--avail:#cfe8c8;--aoi:#f4f6f8;--steep:#d6453d;--t:#1f6feb;--zone:#e08a00}
@media (prefers-color-scheme:dark){:root{--bg:#14181c;--fg:#e6eaee;--muted:#9aa5ae;--line:#38424b;--avail:#2f4a2c;--aoi:#1d2329;--steep:#e0625a;--t:#6aa7ff;--zone:#f2a93b}}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,Segoe UI,sans-serif;margin:0 16px 40px}
h1{font-size:22px;margin:20px 0 4px}h2{font-size:18px;margin:28px 0 6px}h3{font-size:16px;margin:22px 0 4px}.small{color:var(--muted);font-size:12.5px}
.warn{border-left:4px solid var(--zone);padding:6px 10px;margin:10px 0}
.row{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start}figure{margin:0;max-width:100%}figcaption{font-weight:600;margin:6px 0;max-width:420px}
svg{max-width:100%;height:auto;border:1px solid var(--line);background:var(--bg)}
.aoi{fill:var(--aoi);stroke:var(--muted);stroke-width:1}.avail{fill:var(--avail);stroke:none}.steep rect{fill:var(--steep);opacity:.55}
.t{fill:var(--t);stroke:var(--bg);stroke-width:1}.kept{fill:var(--fg)}.zone{fill:none;stroke:var(--zone);stroke-width:2}.sample{fill:var(--zone)}
table{border-collapse:collapse;margin:12px 0;font-size:12.5px;display:block;overflow-x:auto}th,td{border-bottom:1px solid var(--line);padding:4px 7px;text-align:right;vertical-align:top;white-space:nowrap}tbody th,thead th:first-child{text-align:left}thead th{text-align:center;white-space:normal}
ul{padding-left:20px}
</style></head><body>
<h1>Dynamic turbine layout — version 2</h1>
<p class="warn"><strong>Preliminary prospecting information only.</strong> A try-out, not a change to the app. Positions are not planning-ready and not engineered. The wake figure is a rough indicator for comparing layouts (Jensen / Park, same free wind everywhere), not an energy yield, and nothing here is wake-optimised: the search only tries 49 ellipses and keeps the best by that rough indicator.</p>
<p>Every layout uses today's packing (a grid of turbines turned and shifted to fit the most in). Only the spacing ellipse changes. <strong>Today's</strong>: 8 rotor diameters along the wind × 3 across, turned to the rose's top sector. <strong>Formula</strong>: the same area (24 D²), turned to the rose's main line (opposite directions counted together) and rounder when the rose is more even: a 4.9 D circle for an even rose, today's 8 × 3 for a rose as one-directional as the 90th percentile of Victoria. <strong>Search</strong>: 49 ellipses of the same area (directions every 15°, five shapes from 8 × 3 to the circle), as an upper bound for this whole idea. All on the Bureau of Meteorology roses (${esc(roses.sourceName)}, ${roses.heightM} m, ${esc(roses.period)}), wake weighted by the frequency rose.</p>
<h2>Summary</h2>
<table><thead><tr><th rowspan="2">AOI</th><th rowspan="2">Available ha</th><th rowspan="2">Rose R (freq / power)</th><th colspan="3">Today's</th><th colspan="4">Formula ellipse (frequency rose)</th><th rowspan="2">Formula, power-share rose: turbines / after wakes</th><th colspan="4">Search best (after wakes)</th><th rowspan="2">Search: lowest wake with at least today's count</th><th rowspan="2">Slope removed ha, 10% / 15%</th><th rowspan="2">Steepest available ground</th><th rowspan="2">150 m wind on available land, m/s (min – median – max)</th></tr>
<tr><th>Turbines</th><th>Wake loss</th><th>After wakes</th><th>Axis, along × across D</th><th>Turbines</th><th>Wake loss</th><th>After wakes</th><th>Axis, along × across D</th><th>Turbines</th><th>Wake loss</th><th>After wakes</th></tr></thead>
<tbody>${summaryRows}</tbody>
<tfoot><tr><th>All</th><td></td><td></td><td>${totals.todayTurbines}</td><td></td><td>${totals.todayAfter.toFixed(1)}</td><td></td><td>${totals.formulaTurbines}</td><td></td><td>${totals.formulaAfter.toFixed(1)}</td><td>${totals.formulaPowerAfter.toFixed(1)}</td><td></td><td>${totals.searchTurbines}</td><td></td><td>${totals.searchAfter.toFixed(1)}</td><td colspan="4"></td></tr></tfoot></table>
<p class="small">"After wakes" = turbines × (1 − indicative wake loss): a rough like-for-like count. R = how one-directional the rose is along one line (0 even, 1 one line only). ${skipped.length ? `Not included: ${skipped.map((x) => `${esc(x.name)} (${esc(x.why)})`).join('; ')}.` : ''} Abandoned AOIs are left out.</p>
<h2>How one-directional are Victoria's roses?</h2>
<p>R over all squares of the Bureau roses file: frequency ${distFreq.n} squares, median ${distFreq.median.toFixed(2)}, 10th percentile ${distFreq.p10.toFixed(2)}, 90th ${distFreq.p90.toFixed(2)}, max ${distFreq.max.toFixed(2)}; power share ${distPower.n} squares, median ${distPower.median.toFixed(2)}, 10th ${distPower.p10.toFixed(2)}, 90th ${distPower.p90.toFixed(2)}, max ${distPower.max.toFixed(2)}. Rref is the ${Math.round(RREF_Q * 100)}th percentile of each kind (frequency ${distFreq.rref.toFixed(2)}, power share ${distPower.rref.toFixed(2)}).</p>
${savedNotes ? `<h2>Saved Global Wind Atlas roses</h2><ul>${savedNotes}</ul>` : ''}
<h2>Pictures</h2>
${pictures}
<h2>Notes</h2>
<ul class="small">
<li>Available land is worked out on this computer from each AOI's saved rules with the land rules index, the dwelling index and its saved dwellings; wetlands use one flat distance here (the app also applies checked wetlands and Brolga corridors), so it can differ a little from the app. Every layout of an AOI uses the same land.</li>
<li>Today's uses each AOI's saved machine and spacing (some AOIs have spacing set by hand), turned to the top sector of the Bureau rose; the formula and the search always use 24 D² with the AOI's rotor.</li>
<li>Slope over a ${results[0]?.slope.window ?? 100} m pad from the 1-second ground elevation; wind from the 150 m speed map (cells of ${results.length ? '25 m or coarser' : '–'}).</li>
<li>Kept turbines stay where they are in every layout.</li>
</ul>
<p class="small">Made ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by tools/prototype_dynamic_layout_v2.ts.</p>
</body></html>`;

mkdirSync(OUT, { recursive: true });
const htmlPath = join(OUT, 'dynamic-layout-v2.html');
writeFileSync(htmlPath, html, 'utf8');
const strip = (r: Run | null) => (r ? { ...r, points: undefined } : null);
writeFileSync(
  join(OUT, 'dynamic-layout-v2.json'),
  JSON.stringify(
    {
      made: new Date().toISOString(),
      rrefQuantile: RREF_Q,
      distribution: { freq: distFreq, power: distPower },
      totals,
      skipped,
      results: results.map((a) => ({ ...a, draw: undefined, today: strip(a.today), formulaFreq: strip(a.formulaFreq), formulaPower: strip(a.formulaPower), searchBestAfter: strip(a.searchBestAfter), searchBestWake: strip(a.searchBestWake), savedRose: a.savedRose ? { source: a.savedRose.source, formula: strip(a.savedRose.formula) } : null })),
      pictures: picked.map((a) => a.name),
    },
    null,
    2,
  ),
  'utf8',
);
console.log(`Totals after wakes: today ${totals.todayAfter.toFixed(1)}, formula ${totals.formulaAfter.toFixed(1)} (power ${totals.formulaPowerAfter.toFixed(1)}), search ${totals.searchAfter.toFixed(1)}; turbines ${totals.todayTurbines} / ${totals.formulaTurbines} / ${totals.searchTurbines}`);
console.log(`Wrote ${htmlPath}`);
