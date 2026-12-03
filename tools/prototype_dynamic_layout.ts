// PROTOTYPE report: today's turbine generator next to a rose- and ground-driven try-out (app/geometry/src/
// dynamicLayout.ts) for AOIs that hold a 12-sector wind rose. Reads the AOI store READ-ONLY, the land rules,
// dwelling and land indexes and the elevation / 150 m wind value grids; writes one self-contained HTML page and a JSON
// of the numbers to web-gis-data/work/dynamic-layout/<date>/ (outside git: the page holds AOI shapes). No requests to
// anything outside this computer. Preliminary prospecting information only.
//
//   node tools/prototype_dynamic_layout.ts                       # the two AOIs with a stored rose
//   node tools/prototype_dynamic_layout.ts --slope 10 --window 90 --kernel 40 --weight freq
//   options: --aoi <aoiId>:<variationId> (repeatable), --out <folder>, --along 8 --across 3 (rotor diameters), --step 50
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LandSession, fromMga, toMga, type MultiPolygon } from '../app/geometry/src/land.ts';
import { siteScorer, terrainMeasures, cellAt, type TerrainGrid } from '../app/geometry/src/terrain.ts';
import { generateLayoutSync, normaliseTurbineSettings, normaliseTurbines, spacingEllipse, spacingOf as spacingOfModel, findProblems, type StoredTurbine } from '../app/geometry/src/turbines.ts';
import {
  ROSE_SPACING_DEFAULTS,
  ellipseSpacing,
  spacingArea,

  WAKE_DEFAULTS,
  padSlope,
  placeBestFirst,
  roseConflicts,
  roseSpacing,
  slopeAt,
  slopeRemoval,
  spacingShape,
  wakeLoss,
  type Pt,
  type RoseShare,
} from '../app/geometry/src/dynamicLayout.ts';
import { loadConfig } from '../app/server/src/config.ts';
import { sampleTerrain } from '../app/server/src/terrainRoutes.ts';
import { landInputFor } from '../app/server/scripts/landCheck.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const SLOPE_LIMIT = Number(opt('slope', '10'));
const SLOPE_WINDOW = Number(opt('window', '90'));
const KERNEL = Number(opt('kernel', String(ROSE_SPACING_DEFAULTS.kernelDeg)));
const ALONG_D = Number(opt('along', String(ROSE_SPACING_DEFAULTS.alongD)));
const ACROSS_D = Number(opt('across', String(ROSE_SPACING_DEFAULTS.acrossD)));
const WEIGHT = opt('weight', 'freq'); // 'power' uses a rose's power share when it has one
const STEP = Number(opt('step', '50'));
const aoiArgs = args.flatMap((a, i) => (args[i - 1] === '--aoi' ? [a] : []));
// Without --aoi: this computer's own list (not in git), tools/prototype-aois.local.json: [["aoi-…", "var-…"], …].
const LOCAL_TARGETS = join(import.meta.dirname, 'prototype-aois.local.json');
const TARGETS = aoiArgs.length
  ? aoiArgs.map((a) => a.split(':') as [string, string])
  : existsSync(LOCAL_TARGETS) ? (JSON.parse(readFileSync(LOCAL_TARGETS, 'utf8')) as [string, string][]) : [];
const date = new Date().toISOString().slice(0, 10);
const OUT = opt('out', `C:/Users/ari.dettmann_bec/code/web-gis-data/work/dynamic-layout/${date}`);

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));

interface LayoutStats {
  label: string;
  turbines: number;
  mw: number;
  meanWind: number | null;
  wakePct: number;
  /** Turbines × (1 − wake loss): a rough like-for-like count after wakes. */
  afterWakes: number;
  steepestPct: number | null;
  overLimit: number;
  ellipseProblems: number;
  roseConflicts: number;
  ms: number;
}

function statsOf(label: string, pts: Pt[], ms: number, ctx: Ctx): LayoutStats {
  const winds = pts.map((p) => {
    const i = cellAt(ctx.grid, p.x, p.y);
    const v = i >= 0 ? ctx.grid.wind?.[i] : undefined;
    return v !== undefined && Number.isFinite(v) ? v : NaN;
  }).filter(Number.isFinite);
  const slopes = pts.map((p) => slopeAt(ctx.grid, ctx.slope, p.x, p.y)).filter(Number.isFinite);
  const turbines: StoredTurbine[] = pts.map((p, i) => {
    const [lon, lat] = fromMga(p.x, p.y);
    return { id: `P${i}`, lon, lat, kept: false };
  });
  const spacingProblems = findProblems(turbines, ctx.model, ctx.wind, null).filter((p) => p.kind === 'in-ellipse' || p.kind === 'too-close');
  return {
    label,
    turbines: pts.length,
    mw: Math.round(pts.length * ctx.model.ratingMw * 10) / 10,
    meanWind: winds.length ? winds.reduce((a, b) => a + b, 0) / winds.length : null,
    wakePct: wakeLoss(pts, ctx.freq, ctx.model.rotorM) * 100,
    afterWakes: pts.length * (1 - wakeLoss(pts, ctx.freq, ctx.model.rotorM)),
    steepestPct: slopes.length ? Math.max(...slopes) : null,
    overLimit: slopes.filter((s) => s > SLOPE_LIMIT).length,
    ellipseProblems: new Set(spacingProblems.map((p) => p.turbineId)).size,
    roseConflicts: roseConflicts(pts, ctx.spacing),
    ms,
  };
}

interface Ctx {
  grid: TerrainGrid;
  slope: Float32Array;
  model: ReturnType<typeof normaliseTurbineSettings>['turbine'];
  wind: ReturnType<typeof normaliseTurbineSettings>['wind'];
  freq: RoseShare[];
  spacing: ReturnType<typeof roseSpacing>;
}

// ---------------------------------------------------------------------------------------------
// Drawing (SVG in metres, flipped so north is up).
// ---------------------------------------------------------------------------------------------
const f1 = (v: number): string => v.toFixed(1);
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function panel(title: string, view: { minX: number; minY: number; maxX: number; maxY: number }, available: MultiPolygon | null, boundary: any, steepRects: string, pts: Pt[], kept: number, shape: [number, number][] | null, shapeAt: Pt | null): string {
  const W = 560;
  const scale = W / (view.maxX - view.minX);
  const H = Math.ceil((view.maxY - view.minY) * scale);
  const sx = (x: number): string => f1((x - view.minX) * scale);
  const sy = (y: number): string => f1((view.maxY - y) * scale);
  const ringPath = (ring: number[][]): string => ring.map(([lon, lat], i) => {
    const [x, y] = toMga(lon!, lat!);
    return `${i ? 'L' : 'M'}${sx(x)} ${sy(y)}`;
  }).join('') + 'Z';
  const polys = (g: any): string => {
    if (!g) return '';
    const list = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    return list.map((rings: number[][][]) => rings.map(ringPath).join('')).join('');
  };
  const turbines = pts.map((p, i) => `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="4" class="${i < kept ? 'kept' : 't'}"/>`).join('');
  const zone = shape && shapeAt ? `<path d="${shape.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x)} ${sy(y)}`).join('')}Z" class="zone"/><circle cx="${sx(shapeAt.x)}" cy="${sy(shapeAt.y)}" r="5" class="sample"/>` : '';
  const steep = steepRects.replace(/\{(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\}/g, (_m, a, b, c, d) => {
    const x0 = Number(a), y0 = Number(b), x1 = Number(c), y1 = Number(d);
    return `<rect x="${sx(x0)}" y="${sy(y1)}" width="${f1((x1 - x0) * scale)}" height="${f1((y1 - y0) * scale)}"/>`;
  });
  return `<figure><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">
<path d="${polys(boundary)}" class="aoi"/><path d="${polys(available)}" class="avail" fill-rule="evenodd"/>
<g class="steep">${steep}</g>${zone}${turbines}</svg></figure>`;
}

function roseSvg(freq: RoseShare[], share: Float64Array): string {
  const R = 90;
  const c = 110;
  const max = Math.max(...freq.map((s) => s.share));
  const width = 360 / freq.length;
  const wedges = freq.map((s) => {
    const r = (s.share / max) * R;
    const a0 = ((s.deg - width / 2) * Math.PI) / 180;
    const a1 = ((s.deg + width / 2) * Math.PI) / 180;
    return `<path d="M${c} ${c}L${f1(c + r * Math.sin(a0))} ${f1(c - r * Math.cos(a0))}A${f1(r)} ${f1(r)} 0 0 1 ${f1(c + r * Math.sin(a1))} ${f1(c - r * Math.cos(a1))}Z" class="wedge"/>`;
  }).join('');
  const smax = Math.max(...share);
  const curve = Array.from({ length: 361 }, (_, b) => {
    const r = (share[b % 180]! / smax) * R;
    const a = (b * Math.PI) / 180;
    return `${b ? 'L' : 'M'}${f1(c + r * Math.sin(a))} ${f1(c - r * Math.cos(a))}`;
  }).join('');
  return `<svg viewBox="0 0 220 220" width="220" height="220" role="img"><circle cx="${c}" cy="${c}" r="${R}" class="ring"/>${wedges}<path d="${curve}" class="folded"/>
<text x="${c}" y="14" class="lbl">N</text><text x="${c + R + 8}" y="${c + 4}" class="lbl">E</text><text x="${c}" y="${2 * c - 2}" class="lbl">S</text><text x="${c - R - 16}" y="${c + 4}" class="lbl">W</text></svg>`;
}

// ---------------------------------------------------------------------------------------------
// Each AOI.
// ---------------------------------------------------------------------------------------------
const sections: string[] = [];
const numbers: Record<string, unknown>[] = [];

for (const [aoiId, vid] of TARGETS) {
  const aoi = read(join(root, aoiId, 'aoi.json'));
  const vdir = join(root, aoiId, 'variations', vid, 'versions');
  const latest = readdirSync(vdir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!;
  const version = read(join(vdir, latest));
  const s = normaliseTurbineSettings(version.settings);
  const rose = version.settings?.wind?.rose;
  if (!rose?.sectors?.length) {
    console.log(`${aoi.name}: no stored wind rose, skipped`);
    continue;
  }
  const freq: RoseShare[] = rose.sectors.map((x: { deg: number; pct: number }) => ({ deg: x.deg, share: x.pct }));
  const power: RoseShare[] | null = Array.isArray(rose.power) ? rose.power.map((x: { deg: number; pct: number }) => ({ deg: x.deg, share: x.pct })) : null;
  const spacingRose = WEIGHT === 'power' && power ? power : freq;
  const boundary = version.derived?.boundary;
  console.log(`${aoi.name} (${aoiId}/${vid} v${version.version}): working out the land …`);
  const t0 = performance.now();
  const input = landInputFor(version);
  const land = new LandSession().update(input);
  const fill = land.fillableLand();
  const landMs = performance.now() - t0;
  const t1 = performance.now();
  const terrain = await sampleTerrain(config.tilesDir, config.catalogPath, boundary);
  if (!terrain) throw new Error('No ground elevation on this computer.');
  const grid: TerrainGrid = { id: terrain.id, x0: terrain.x0, y0: terrain.y0, step: terrain.step, cols: terrain.cols, rows: terrain.rows, z: terrain.z, wind: terrain.wind };
  const { slope, windowM } = padSlope(grid, SLOPE_WINDOW);
  const terrainMs = performance.now() - t1;
  const spacing = roseSpacing(spacingRose, s.turbine.rotorM, s.turbine.minM, { ...ROSE_SPACING_DEFAULTS, kernelDeg: KERNEL, alongD: ALONG_D, acrossD: ACROSS_D });
  const ctx: Ctx = { grid, slope, model: s.turbine, wind: s.wind, freq, spacing };
  const kept = normaliseTurbines(version.turbines).filter((t) => t.kept);
  const keptPts = kept.map((t) => {
    const [x, y] = toMga(t.lon, t.lat);
    return { x, y };
  });

  // Today's generator, exactly as the app runs it (terrain rule off for both AOIs, so no site score).
  let t = performance.now();
  const today = generateLayoutSync({ land: fill, model: s.turbine, wind: s.wind, turbines: kept });
  const todayMs = performance.now() - t;
  const todayPts = today.turbines.map((x) => {
    const [mx, my] = toMga(x.lon, x.lat);
    return { x: mx, y: my };
  });

  // The prototype: rose-shaped spacing, slope limit, best sites first.
  const score = siteScorer(grid, terrainMeasures(grid));
  const steep = (x: number, y: number): boolean => slopeAt(grid, slope, x, y) > SLOPE_LIMIT;
  t = performance.now();
  const proto = placeBestFirst({ land: fill, spacing, score, blocked: steep, kept: keptPts, stepM: STEP });
  const protoMs = performance.now() - t;
  // For an honest comparison: the same prototype without the slope limit, and today's generator with the slope limit.
  t = performance.now();
  const protoFlat = placeBestFirst({ land: fill, spacing, score, kept: keptPts, stepM: STEP });
  const protoFlatMs = performance.now() - t;
  // Best sites first with today's ellipse: separates the effect of the placement order from that of the spacing rule.
  const sToday = spacingOfModel(s.turbine);
  const ellipseTable = ellipseSpacing(sToday.alongM, sToday.acrossM, s.wind.fromDeg, s.turbine.rotorM, s.turbine.minM);
  t = performance.now();
  const bestEllipse = placeBestFirst({ land: fill, spacing: ellipseTable, score, blocked: steep, kept: keptPts, stepM: STEP });
  const bestEllipseMs = performance.now() - t;
  const fillNoSteep = { ...fill, containsXY: (x: number, y: number) => fill.containsXY(x, y) && !steep(x, y) };
  t = performance.now();
  const todaySteep = generateLayoutSync({ land: fillNoSteep, model: s.turbine, wind: s.wind, turbines: kept });
  const todaySteepMs = performance.now() - t;
  const todaySteepPts = todaySteep.turbines.map((x) => {
    const [mx, my] = toMga(x.lon, x.lat);
    return { x: mx, y: my };
  });

  const removal = slopeRemoval(grid, slope, SLOPE_LIMIT, fill);
  const rows = [
    statsOf("Today's generator", todayPts, todayMs, ctx),
    statsOf('Prototype (rose spacing, slope limit, best sites first)', proto.points, protoMs, ctx),
    statsOf('Prototype without the slope limit', protoFlat.points, protoFlatMs, ctx),
    statsOf("Today's generator with the slope limit", todaySteepPts, todaySteepMs, ctx),
    statsOf("Best sites first with today's ellipse (slope limit on)", bestEllipse.points, bestEllipseMs, ctx),
  ];
  numbers.push({ aoi: aoi.name, aoiId, variationId: vid, version: version.version, boundaryHa: land.boundaryHa, availableHa: land.availableHa, slopeLimitPct: SLOPE_LIMIT, slopeWindowM: windowM, removal, spacingM: { min: Math.min(...spacing.table), max: Math.max(...spacing.table) }, spacingAreaKm2: { rose: spacingArea(spacing) / 1e6, ellipse: spacingArea(ellipseTable) / 1e6 }, landMs, terrainMs, gridStepM: grid.step, rows });
  console.log(`  land ${Math.round(landMs)} ms, terrain grid ${Math.round(terrainMs)} ms (${grid.cols}×${grid.rows} cells of ${grid.step} m)`);
  for (const r of rows) console.log(`  ${r.label}: ${r.turbines} turbines, ${r.mw} MW, wind ${r.meanWind?.toFixed(2)} m/s, wake ${r.wakePct.toFixed(1)}% (${r.afterWakes.toFixed(1)} after wakes), steepest ${r.steepestPct?.toFixed(1)}% (${r.overLimit} over), ellipse problems ${r.ellipseProblems}, rose conflicts ${r.roseConflicts}, ${Math.round(r.ms)} ms`);
  console.log(`  room per turbine: rose ${(spacingArea(spacing) / 1e6).toFixed(2)} km², ellipse ${(spacingArea(ellipseTable) / 1e6).toFixed(2)} km²; steepest available ground ${removal.maxPct.toFixed(1)}%`);
  console.log(`  slope limit removes ${removal.removedHa.toFixed(0)} of ${removal.availableHa.toFixed(0)} ha; rose spacing ${Math.round(Math.min(...spacing.table))}-${Math.round(Math.max(...spacing.table))} m`);

  // Drawing.
  const view = { minX: fill.minX - 300, minY: fill.minY - 300, maxX: fill.maxX + 300, maxY: fill.maxY + 300 };
  const steepParts: string[] = [];
  for (let r = 0; r < grid.rows; r++) {
    let start = -1;
    for (let c = 0; c <= grid.cols; c++) {
      const x = grid.x0 + c * grid.step;
      const y = grid.y0 + r * grid.step;
      const on = c < grid.cols && slope[r * grid.cols + c]! > SLOPE_LIMIT && fill.containsXY(x, y);
      if (on && start < 0) start = c;
      if (!on && start >= 0) {
        const h = grid.step / 2;
        steepParts.push(`{${grid.x0 + start * grid.step - h},${y - h},${grid.x0 + (c - 1) * grid.step + h},${y + h}}`);
        start = -1;
      }
    }
  }
  const steepRects = steepParts.join('');
  const available = land.available;
  const mid = (pts: Pt[]): Pt | null => {
    if (!pts.length) return null;
    const cx = (fill.minX + fill.maxX) / 2;
    const cy = (fill.minY + fill.maxY) / 2;
    return [...pts].sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0]!;
  };
  const tSample = mid(todayPts);
  const ellipse = tSample ? (() => {
    const [lon, lat] = fromMga(tSample.x, tSample.y);
    return spacingEllipse(lon, lat, s.turbine, s.wind).coordinates[0]!.map(([a, b]) => toMga(a!, b!));
  })() : null;
  const pSample = mid(proto.points);
  const row = (r: LayoutStats): string =>
    `<tr><th>${esc(r.label)}</th><td>${r.turbines}</td><td>${r.mw.toLocaleString('en-AU')}</td><td>${r.meanWind === null ? '–' : r.meanWind.toFixed(2)}</td><td>${r.wakePct.toFixed(1)}%</td><td>${r.afterWakes.toFixed(1)}</td><td>${r.steepestPct === null ? '–' : r.steepestPct.toFixed(1) + '%'}${r.overLimit ? ` (${r.overLimit} over ${SLOPE_LIMIT}%)` : ''}</td><td>${r.ellipseProblems}</td><td>${r.roseConflicts}</td><td>${(r.ms / 1000).toFixed(2)} s</td></tr>`;
  const sp = (b: number): number => Math.round(spacing.table[b % 180]!);
  sections.push(`<section><h2>${esc(aoi.name)}</h2>
<p class="meta">Version ${version.version} of the variation shown in the app. Boundary ${land.boundaryHa.toFixed(0)} ha; available land ${land.availableHa.toFixed(0)} ha (the AOI's own rules; wetlands at one flat distance — see notes). Wind rose: ${esc(rose.sourceName ?? 'stored rose')}${rose.heightM ? `, ${rose.heightM} m` : ''}, ${freq.length} sectors, ${WEIGHT === 'power' && power ? 'power share' : 'frequency'}.</p>
<div class="row">
${panel("Today's generator: one ellipse (8 × 3 rotor diameters) turned to the main wind", view, available, boundary, steepRects, todayPts, kept.length, ellipse, tSample)}
${panel(`Prototype: rose-shaped spacing, no turbine on ground steeper than ${SLOPE_LIMIT}%, best sites first`, view, available, boundary, steepRects, proto.points, kept.length, pSample ? spacingShape(spacing, pSample.x, pSample.y) : null, pSample)}
<figure><figcaption>Wind rose (bars, share of time the wind blows from each direction) and the folded, smoothed share that sets the spacing (line)</figcaption>${roseSvg(freq, spacing.share)}
<p class="small">Required clear distance by direction of the line between two turbines: N–S ${sp(0)} m, NE–SW ${sp(45)} m, E–W ${sp(90)} m, SE–NW ${sp(135)} m (rotor ${s.turbine.rotorM} m; ${(sp(0) / s.turbine.rotorM).toFixed(1)}–${(Math.max(...spacing.table) / s.turbine.rotorM).toFixed(1)} rotor diameters).</p></figure>
</div>
<table><thead><tr><th>Layout</th><th>Turbines</th><th>MW</th><th>Mean 150 m wind at the turbines, m/s</th><th>Indicative wake loss</th><th>Turbines × (1 − wake loss)</th><th>Steepest ground under a turbine (${windowM} m window)</th><th>Turbines breaking today's spacing ellipse</th><th>Pairs closer than the rose spacing</th><th>Time</th></tr></thead>
<tbody>${rows.map(row).join('')}</tbody></table>
<p class="small">Land removed by the ${SLOPE_LIMIT}% slope limit: ${removal.removedHa.toFixed(0)} ha of ${removal.availableHa.toFixed(0)} ha available (${removal.availableHa ? ((100 * removal.removedHa) / removal.availableHa).toFixed(1) : '0'}%), counted on ${grid.step} m cells. Shaded red on both maps. The steepest available ground anywhere is ${removal.maxPct.toFixed(1)}%. Room each turbine claims (area of its spacing shape): rose ${(spacingArea(spacing) / 1e6).toFixed(2)} km², today's ellipse ${(spacingArea(ellipseTable) / 1e6).toFixed(2)} km². ${kept.length ? `${kept.length} kept turbine(s) shown in black on both.` : ''}</p>
</section>`);
}

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dynamic layout prototype</title>
<style>
:root{--bg:#fff;--fg:#1d2329;--muted:#5b6670;--line:#d5dbe0;--avail:#cfe8c8;--aoi:#f4f6f8;--steep:#d6453d;--t:#1f6feb;--zone:#e08a00}
@media (prefers-color-scheme:dark){:root{--bg:#14181c;--fg:#e6eaee;--muted:#9aa5ae;--line:#38424b;--avail:#2f4a2c;--aoi:#1d2329;--steep:#e0625a;--t:#6aa7ff;--zone:#f2a93b}}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,Segoe UI,sans-serif;margin:0 16px 40px}
h1{font-size:22px;margin:20px 0 4px}h2{font-size:18px;margin:28px 0 4px}.meta,.small{color:var(--muted)}.small{font-size:12.5px}
.warn{border-left:4px solid var(--zone);padding:6px 10px;margin:10px 0}
.row{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}figure{margin:0;max-width:100%}figcaption{font-weight:600;margin:6px 0;max-width:560px}
svg{max-width:100%;height:auto;border:1px solid var(--line);background:var(--bg)}
.aoi{fill:var(--aoi);stroke:var(--muted);stroke-width:1}.avail{fill:var(--avail);stroke:none}.steep rect{fill:var(--steep);opacity:.55}
.t{fill:var(--t);stroke:var(--bg);stroke-width:1}.kept{fill:var(--fg);stroke:var(--bg);stroke-width:1}.zone{fill:none;stroke:var(--zone);stroke-width:2}.sample{fill:var(--zone)}
.ring{fill:none;stroke:var(--line)}.wedge{fill:var(--t);opacity:.35}.folded{fill:none;stroke:var(--zone);stroke-width:2}.lbl{fill:var(--muted);font-size:11px;text-anchor:middle}
table{border-collapse:collapse;margin:12px 0;font-size:13px;display:block;overflow-x:auto}th,td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:right;vertical-align:top}th:first-child,thead th{text-align:left}
ul{padding-left:20px}
</style></head><body>
<h1>Dynamic turbine layout — prototype</h1>
<p class="warn"><strong>Preliminary prospecting information only.</strong> A try-out to compare against today's generator, not a change to it. Turbine positions are not planning-ready, not engineered and not wake-optimised. The wake figure is a rough indicator for comparing layouts, not an energy yield.</p>
<p>Today's generator keeps every pair of turbines outside one ellipse — 8 rotor diameters along the main wind direction, 3 across — and packs them in a grid. The prototype instead sets the distance in every direction from the wind rose (more room along directions the wind often blows, less across), keeps turbines off ground steeper than ${SLOPE_LIMIT}%, and places the best sites first (windiest and highest ground; today's scoring: 65% wind speed at 150 m, 35% height above the ground around).</p>
${sections.join('\n')}
<h2>How the numbers are worked out</h2>
<ul class="small">
<li><strong>Rose spacing</strong> (rule of thumb): shares of opposite directions are added (a wake matters both ways along a line), spread over each sector and smoothed (${KERNEL}° wide). Distance = rotor × between ${ACROSS_D} and ${ALONG_D} diameters, ${ALONG_D} where the share is at least twice an even share; never under the turbine's minimum (300 m). An even rose gives ${(ACROSS_D + ALONG_D) / 2} diameters all round. Published rules of thumb are 5–9 diameters along the prevailing wind and 3–5 across.</li>
<li><strong>Slope</strong>: over about ${SLOPE_WINDOW} m (a turbine pad), from the 1-second ground elevation; limit ${SLOPE_LIMIT}% (published siting criteria use about 10%; heavy-transport roads about 11%, 1 in 9). Steep ground also brings turbulence; ridges speed the wind up (the site score favours higher ground).</li>
<li><strong>Indicative wake loss</strong>: Jensen / Park top-hat wakes (thrust coefficient ${WAKE_DEFAULTS.ct}, wake decay ${WAKE_DEFAULTS.k}), deficits combined as root-sum-square, power as speed³, averaged over the turbines and over the rose's sectors (5 directions in each sector), with the same free wind everywhere. Good only for comparing layouts.</li>
<li><strong>Mean wind</strong>: the 150 m wind speed map at each turbine (nearest ${'25'} m cell).</li>
<li><strong>Available land</strong>: worked out on this computer from the AOI's saved rules with the land rules index, the dwelling index and its saved dwellings; wetlands use one flat distance here (the app also applies checked wetlands and Brolga corridors), so the land can differ a little from what the app shows. Both layouts use the same land.</li>
<li>Kept turbines stay where they are in both. Positions are not saved anywhere.</li>
</ul>
<p class="small">Made ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by tools/prototype_dynamic_layout.ts.</p>
</body></html>`;

mkdirSync(OUT, { recursive: true });
const htmlPath = join(OUT, 'dynamic-layout-prototype.html');
writeFileSync(htmlPath, html, 'utf8');
writeFileSync(join(OUT, 'dynamic-layout-prototype.json'), JSON.stringify({ made: new Date().toISOString(), slopeLimitPct: SLOPE_LIMIT, slopeWindowM: SLOPE_WINDOW, kernelDeg: KERNEL, alongD: ALONG_D, acrossD: ACROSS_D, weight: WEIGHT, stepM: STEP, results: numbers }, null, 2), 'utf8');
console.log(`Wrote ${htmlPath}`);
