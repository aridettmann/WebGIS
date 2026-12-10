// Trial run of the access track engine (@webgis/geometry accessTracks.ts) on a COPY of an AOI: reads one saved version
// and this computer's own index data read-only, and writes the tracks (GeoJSON), a summary (JSON) and a picture (HTML
// with an SVG) to <web-gis-data>/work/access-tracks/trial. Never reads or writes the shared store.
// Usage: node app/server/scripts/accessTracksTrial.ts <aoi-id> [variation-id] [--dial 0.5] [--no-terrain]
//          [--no-vegetation] [--no-limits] [--set name=value] [--name suffix] [--zoom lon,lat,km] [--existing <file>]
//        node app/server/scripts/accessTracksTrial.ts --case <file.json> [the same options]
// Limits: the "settings" of <web-gis-data>/private/access-track-limits.json are used when that file exists.
// --existing: GeoJSON lines (lon/lat) of tracks that exist, cheap to follow.
// --case: a farm that is not an AOI, to compare with its real or designed tracks: { name, epsg, boundary, turbines
//   [{ id, lon, lat }], reference [line, ...], ignoreRoads [id, ...] }; "reference" is only drawn, never used.
// The copies are in <web-gis-data>/work/access-tracks/aois (another folder: --aois <path>).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateSync } from 'node:zlib';
import { aoiEpsg, setWorkingEpsg } from '@webgis/geometry/crs';
import { deriveDwellings, normaliseDwellings, type Candidate } from '@webgis/geometry/dwellings';
import { ruleSourceBox, toMga, type MultiPolygon, type Polygon, type RuleSourceFeature } from '@webgis/geometry/land';
import type { TerrainGrid } from '@webgis/geometry/terrain';
import { planAccessTracksSync, type AccessRoad, type AccessTrackInput, type AccessTrackResult, type AccessTrackSettings } from '@webgis/geometry/accessTracks';
import { loadConfig } from '../src/config.ts';
import { LandIndex } from '../src/landIndex.ts';
import { LandRulesIndex } from '../src/landRulesIndex.ts';
import { ReferenceSources, tilesConfigPath } from '../src/referenceSources.ts';
import { sampleTerrain } from '../src/terrainRoutes.ts';

type Json = Record<string, any>;
const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const flag = (name: string): boolean => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const config = loadConfig();
const dataDir = dirname(config.tilesDir);
const work = join(dataDir, 'work', 'access-tracks');
const aois = option('aois') ?? join(work, 'aois');
const dial = Number(option('dial') ?? 0.5);
const suffix = option('name') ?? '';
const zoom = option('zoom')?.split(',').map(Number);
const noTerrain = flag('no-terrain');
const noVegetation = flag('no-vegetation');
const noLimits = flag('no-limits');
const existingPath = option('existing');
const casePath = option('case');
const limitsPath = join(dataDir, 'private', 'access-track-limits.json');
const limits: Json = !noLimits && existsSync(limitsPath) ? JSON.parse(readFileSync(limitsPath, 'utf8')).settings : {};
const settings: Json = { ...limits, dial };
for (let s = option('set'); s; s = option('set')) settings[s.split('=')[0]!] = Number(s.split('=')[1]);
const [aoiId, variation] = args;
if ((!aoiId && !casePath) || resolve(aois).startsWith(resolve(config.sharedDataDir))) throw new Error('Give an AOI id (its folder copied into the work folder, never the shared store).');

const read = (path: string): Json => JSON.parse(readFileSync(path, 'utf8'));
const farm = casePath ? read(casePath) : null;
const aoi = farm ?? read(join(aois, aoiId!, 'aoi.json'));
const vid: string = farm ? 'case' : (variation ?? aoi.activeVariationId);
const version = farm ? { version: 1, pieces: [], turbines: farm.turbines, derived: { boundary: farm.boundary, areaHa: 0 } } : latestVersion();
function latestVersion(): Json {
  const dir = join(aois, aoiId!, 'variations', vid, 'versions');
  return read(join(dir, readdirSync(dir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!));
}
setWorkingEpsg(farm ? farm.epsg : aoiEpsg(aoi));
const boundary = version.derived.boundary as Polygon | MultiPolygon;

/** Vicmap's road class (the land rules index does not keep it): freeways closed, highways and 4WD tracks avoided. */
function roadAccess(features: readonly RuleSourceFeature[]): AccessRoad[] {
  const rules = new DatabaseSync(config.landRulesIndexPath, { readOnly: true });
  const meta = rules.prepare("SELECT value FROM meta WHERE key = 'source_430'").get() as { value: string } | undefined;
  rules.close();
  const path = meta ? (JSON.parse(meta.value).path as string) : '';
  if (!existsSync(path)) {
    console.log('  (road classes not on this computer: every road treated alike)');
    return features.map((f) => ({ id: f.id, g: f.g }));
  }
  const db = new DatabaseSync(path, { readOnly: true });
  const get = db.prepare('SELECT class_code AS c FROM features WHERE _local_fid = ?');
  const out = features.map((f): AccessRoad => {
    const c = Number((get.get(Number(/^\d+:(\d+)/.exec(f.id)?.[1] ?? -1)) as { c?: number } | undefined)?.c ?? 5);
    return { id: f.id, g: f.g, access: c === 0 ? 'none' : c === 1 || c >= 7 ? 'avoid' : 'normal' };
  });
  db.close();
  return out;
}

function houses(): { lon: number; lat: number }[] {
  const box = ruleSourceBox(boundary, 500)!;
  const db = new DatabaseSync(config.dwellingIndexPath, { readOnly: true });
  const found = db.prepare('SELECT id, lon, lat, dwelling FROM candidates WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?').all(box[1], box[3], box[0], box[2]);
  db.close();
  const candidates: Candidate[] = found.map((r: Json) => ({ id: String(r.id), lon: r.lon, lat: r.lat, dwelling: r.dwelling }));
  const setbacks = version.settings?.setbacks ?? { internalM: 1000, externalM: 1500 };
  return deriveDwellings(boundary, candidates, normaliseDwellings(version.dwellings), setbacks).filter((d) => d.radiusM > 0).map((d) => ({ lon: d.lon, lat: d.lat }));
}

const t0 = performance.now();
const index = new LandRulesIndex(config.landRulesIndexPath);
const source = (key: 'roads' | 'watercourses' | 'wetlands', m: number): RuleSourceFeature[] => JSON.parse(index.inBoxJson(key, ruleSourceBox(boundary, m)!)).features;
const vegetation = noVegetation
  ? []
  : new ReferenceSources(tilesConfigPath(resolve(import.meta.dirname, '../../..')), undefined, join(dataDir, 'reference')).inBox('native-vegetation', ruleSourceBox(boundary, 50)!);
const pfis = (version.pieces as Json[]).filter((p) => p.kind === 'property' && p.pfi).map((p) => String(p.pfi));
const properties = new LandIndex(config.landIndexPath).properties(pfis).features;
const terrain: TerrainGrid | null = noTerrain ? null : await sampleTerrain(config.tilesDir, config.catalogPath, boundary);
const input: AccessTrackInput = {
  boundary,
  turbines: (version.turbines as Json[]).map((t) => ({ id: t.id, lon: t.lon, lat: t.lat })),
  roads: roadAccess(source('roads', 200)).filter((x) => !(farm?.ignoreRoads ?? []).includes(x.id)),
  watercourses: source('watercourses', 50),
  wetlands: source('wetlands', 50),
  vegetation: vegetation.map((v) => ({ g: v.g as RuleSourceFeature['g'] })),
  existingTracks: existingPath ? (read(existingPath).features as Json[]).map((x) => ({ g: x.geometry })) : [],
  houses: houses(),
  keepOuts: version.keepOuts ?? [],
  properties: properties.map((p) => ({ id: String(p.id ?? (p.properties as Json | undefined)?.pfi), geometry: p.geometry as Polygon | MultiPolygon })),
  terrain,
  settings: settings as Partial<AccessTrackSettings>,
};
const t1 = performance.now();
const at: [number, string][] = [];
const result = planAccessTracksSync(input, (p) => at.at(-1)?.[1] !== p.message && at.push([performance.now() - t1, p.message]));
const ms = performance.now() - t1;

console.log(`\n${aoi.name} (${aoiId}/${vid} version ${version.version}), ${Math.round(version.derived.areaHa).toLocaleString('en-AU')} ha, ${input.turbines.length} turbines, dial ${dial}`);
console.log(`  read ${(t1 - t0).toFixed(0)} ms; tracks ${ms.toFixed(0)} ms at ${result.cellM} m cells (${at.map(([t, m]) => `${m} ${(t / 1000).toFixed(1)} s`).join(', ')})`);
console.log(`  ${JSON.stringify(result.summary, (k, v) => (k === 'propertyIds' ? undefined : v))}`);
for (const w of result.warnings.slice(0, 40)) console.log(`  ${w.kind}: ${w.message}${w.lon !== undefined ? ` (${w.lon.toFixed(5)}, ${w.lat!.toFixed(5)})` : ''}`);
if (result.warnings.length > 40) console.log(`  and ${result.warnings.length - 40} more`);

const out = join(work, 'trial');
mkdirSync(out, { recursive: true });
const base = join(out, `${String(aoi.name).replace(/[^A-Za-z0-9]+/g, '-')}${suffix ? `-${suffix}` : ''}`);
const feature = (properties: Json, type: string, coordinates: unknown): Json => ({ type: 'Feature', properties, geometry: { type, coordinates } });
writeFileSync(
  `${base}.geojson`,
  JSON.stringify({
    type: 'FeatureCollection',
    features: [
      ...result.segments.map(({ coordinates, ...p }) => feature({ what: 'track', ...p }, 'LineString', coordinates)),
      ...result.entrances.map(({ lon, lat, ...p }) => feature({ what: 'entrance', ...p }, 'Point', [lon, lat])),
      ...result.turbines.map((t, i) => feature({ what: 'turbine', ...t }, 'Point', [input.turbines[i]!.lon, input.turbines[i]!.lat])),
      ...result.steep.map(({ coordinates, ...p }) => feature({ what: 'too steep', ...p }, 'LineString', coordinates)),
    ],
  }),
);
writeFileSync(`${base}.summary.json`, JSON.stringify({ aoi: aoi.name, aoiId, variation: vid, version: version.version, ms: Math.round(ms), cellM: result.cellM, summary: { ...result.summary, propertyIds: undefined }, turbines: result.turbines, warnings: result.warnings, settings: result.settings }, null, 1));
writeFileSync(`${base}.html`, picture(result));
console.log(`  ${base}.html`);

// ---------------------------------------------------------------------------------------------
// The picture.
// ---------------------------------------------------------------------------------------------
function picture(r: AccessTrackResult): string {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: any): void => {
    if (typeof c[0] === 'number') {
      const [x, y] = toMga(c[0], c[1]);
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    } else for (const d of c) visit(d);
  };
  if (zoom) {
    const [x, y] = toMga(zoom[0]!, zoom[1]!);
    const h = zoom[2]! * 500;
    [x0, y0, x1, y1] = [x - h, y - h, x + h, y + h];
  } else visit(boundary.coordinates);
  const pad = (x1 - x0) * 0.02;
  [x0, y0, x1, y1] = [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  const W = 2000;
  const k = W / (x1 - x0);
  const H = Math.round((y1 - y0) * k);
  const P = (c: readonly number[]): string => {
    const [x, y] = toMga(c[0]!, c[1]!);
    return `${((x - x0) * k).toFixed(1)} ${((y1 - y) * k).toFixed(1)}`;
  };
  const path = (g: Json, close: boolean): string => {
    const lines: number[][][] = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' || g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
    return lines.map((l) => `M${l.map(P).join('L')}${close ? 'Z' : ''}`).join('');
  };
  const layer = (list: readonly { g: Json }[], attrs: string, close: boolean): string => `<path d="${list.map((f) => path(f.g, close)).join('')}" ${attrs}/>`;
  const dot = (c: readonly number[], radius: number, attrs: string): string => {
    const [x, y] = P(c).split(' ');
    return `<circle cx="${x}" cy="${y}" r="${radius}" ${attrs}/>`;
  };
  const text = (c: readonly number[], words: string, attrs = ''): string => {
    const [x, y] = P(c).split(' ').map(Number);
    return `<text x="${x! + 9}" y="${y! - 7}" ${attrs}>${words}</text>`;
  };
  const z = Math.max(1, Math.min(2.2, (k * 1000) / 110));
  const s = r.summary;
  const unreached = new Set(r.turbines.filter((t) => !t.reached).map((t) => t.id));
  const row = (a: string, b: unknown): string => `<tr><td>${a}</td><td>${b}</td></tr>`;
  const roads = (a: string): { g: Json }[] => input.roads.filter((x) => (x.access ?? 'normal') === a).map((x) => ({ g: x.g as Json }));
  return `<!doctype html><meta charset="utf-8"><title>${aoi.name}: access tracks</title>
<style>body{font:14px system-ui,sans-serif;margin:12px;background:#fff;color:#222}svg{border:1px solid #bbb;max-width:100%;height:auto}text{font:600 ${11 * z}px system-ui;paint-order:stroke;stroke:#fff;stroke-width:3px}td{padding:1px 12px 1px 0}.k{display:inline-block;width:26px;height:0;border-top:4px solid;vertical-align:middle;margin:0 5px 0 16px}</style>
<h2 style="margin:0 0 4px">${aoi.name}: access tracks, dial ${dial}. Preliminary prospecting information only.</h2>
<p style="margin:4px 0">${s.totalKm} km (${s.spineKm} km shared), ${s.kmPerTurbine} km a turbine, ${s.entrances} places on public roads of which ${s.roadCrossings} crossings, ${s.watercourseCrossings} watercourse crossings, steepest ${s.steepestPct ?? 'not checked'}%, ${s.overGradientKm ?? '-'} km over ${r.settings.maxGradientPct}%, ${s.clearedHa} ha cleared (${s.vegetationHa} ha native vegetation), ${s.turbinesNotReached} turbines not reached.</p>
<p style="margin:4px 0"><span class="k" style="color:#c2410c"></span>shared track<span class="k" style="color:#f59e0b"></span>spur<span class="k" style="color:#e11dda"></span>over the gradient limit<span class="k" style="color:#a855f7"></span>flagged gradient<span class="k" style="color:#555"></span>public road<span class="k" style="color:#999;border-top-style:dashed"></span>road avoided<span class="k" style="color:#2b7fd4"></span>watercourse<span class="k" style="color:#9fd3f0"></span>wetland<span class="k" style="color:#a9cf9a"></span>native vegetation${farm ? '<span class="k" style="color:#93b1f5"></span>their tracks' : ''}${existingPath ? '<span class="k" style="color:#8b5e3c;border-top-style:dotted"></span>existing track' : ''} &nbsp; square: entrance, diamond: crossing, small black dot: house</p>
<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
${terrain ? `<image href="data:image/png;base64,${hillshade(terrain)}" x="${((terrain.x0 - terrain.step / 2 - x0) * k).toFixed(1)}" y="${((y1 - terrain.y0 - (terrain.rows - 0.5) * terrain.step) * k).toFixed(1)}" width="${(terrain.cols * terrain.step * k).toFixed(1)}" height="${(terrain.rows * terrain.step * k).toFixed(1)}" preserveAspectRatio="none" opacity="0.5"/>` : ''}
${layer(vegetation.map((v) => ({ g: v.g as Json })), 'fill="#7fbf6a" fill-opacity="0.4" fill-rule="evenodd"', true)}
${layer((input.wetlands ?? []).map((w) => ({ g: w.g as Json })), 'fill="#56b4e9" fill-opacity="0.5" fill-rule="evenodd"', true)}
<path d="M0 0H${W}V${H}H0Z${path(boundary as Json, true)}" fill="#888" fill-opacity="0.28" fill-rule="evenodd"/>
<path d="${path(boundary as Json, true)}" fill="none" stroke="#222" stroke-width="1.5"/>
${layer((input.watercourses ?? []).map((w) => ({ g: w.g as Json })), 'fill="none" stroke="#2b7fd4" stroke-width="1.3"', false)}
${layer((input.existingTracks ?? []).map((t) => ({ g: t.g as Json })), `fill="none" stroke="#8b5e3c" stroke-width="${1.2 * z}" stroke-dasharray="3 3"`, false)}
${layer(roads('normal'), `fill="none" stroke="#555" stroke-width="${2 * z}"`, false)}
${layer(roads('avoid'), `fill="none" stroke="#999" stroke-width="${2 * z}" stroke-dasharray="7 4"`, false)}
${layer(roads('none'), 'fill="none" stroke="#000" stroke-width="5"', false)}
${(input.houses ?? []).map((h) => dot([h.lon, h.lat], 3 * z, 'fill="#111"')).join('')}
${farm ? layer([{ g: { type: 'MultiLineString', coordinates: farm.reference } }], `fill="none" stroke="#2563eb" stroke-width="${7 * z}" stroke-opacity="0.45" stroke-linecap="round"`, false) : ''}
${layer(r.segments.filter((q) => q.kind === 'spur').map((q) => ({ g: { type: 'LineString', coordinates: q.coordinates } })), `fill="none" stroke="#f59e0b" stroke-width="${3 * z}" stroke-linecap="round"`, false)}
${layer(r.segments.filter((q) => q.kind === 'spine').map((q) => ({ g: { type: 'LineString', coordinates: q.coordinates } })), `fill="none" stroke="#c2410c" stroke-width="${3.4 * z}" stroke-linecap="round"`, false)}
${layer(r.steep.filter((q) => !q.overLimit).map((q) => ({ g: { type: 'LineString', coordinates: q.coordinates } })), `fill="none" stroke="#a855f7" stroke-width="${3.4 * z}"`, false)}
${layer(r.steep.filter((q) => q.overLimit).map((q) => ({ g: { type: 'LineString', coordinates: q.coordinates } })), `fill="none" stroke="#e11dda" stroke-width="${3.4 * z}"`, false)}
${input.turbines.map((t) => dot([t.lon, t.lat], 4.5 * z, `fill="${unreached.has(t.id) ? '#d00' : '#fff'}" stroke="#111" stroke-width="1.6"`) + text([t.lon, t.lat], t.id)).join('')}
${r.entrances.map((e) => {
  const [x, y] = P([e.lon, e.lat]).split(' ');
  return `<rect x="${Number(x) - 6 * z}" y="${Number(y) - 6 * z}" width="${12 * z}" height="${12 * z}" fill="#15803d" stroke="#fff" stroke-width="1.5"${e.kind === 'crossing' ? ` transform="rotate(45 ${x} ${y})"` : ''}/>${text([e.lon, e.lat], e.id, 'fill="#14532d"')}`;
}).join('')}
${r.warnings.filter((w) => w.kind === 'bend').map((w) => dot([w.lon!, w.lat!], 9 * z, 'fill="none" stroke="#d00" stroke-width="2"')).join('')}
<path d="M30 ${H - 30}h${(k * 1000).toFixed(1)}" stroke="#000" stroke-width="5"/><text x="30" y="${H - 40}">1 km</text>
</svg>
<table>${row('Run time', `${(ms / 1000).toFixed(1)} s at ${r.cellM} m cells`)}${r.warnings.map((w) => row(w.kind, w.message)).join('')}</table>`;
}

/** Light from the north-west on the ground, as a small grey PNG. */
function hillshade(t: TerrainGrid): string {
  const raw = Buffer.alloc((t.cols + 1) * t.rows);
  for (let r = 0; r < t.rows; r++) {
    const line = (t.rows - 1 - r) * (t.cols + 1);
    for (let c = 0; c < t.cols; c++) {
      const z = (a: number, b: number): number => t.z[Math.min(t.rows - 1, Math.max(0, b)) * t.cols + Math.min(t.cols - 1, Math.max(0, a))]!;
      const dx = (z(c + 1, r) - z(c - 1, r)) / (2 * t.step);
      const dy = (z(c, r + 1) - z(c, r - 1)) / (2 * t.step);
      const v = 190 + 420 * (dx * 0.7 - dy * 0.7);
      raw[line + 1 + c] = Number.isFinite(v) ? Math.max(40, Math.min(255, v)) : 255;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let crc = 0xffffffff;
    for (const b of body) crc = crcTable[(crc ^ b) & 255]! ^ (crc >>> 8);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, tail]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(t.cols, 0);
  head.writeUInt32BE(t.rows, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
