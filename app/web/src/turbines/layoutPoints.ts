// "Import layout" (owner, 11 Dec 2026: "just give you the ability to just chuck it in"): turbine positions out of any
// file of points. GeoPackage, KML / KMZ, shapefile (zipped, or its parts picked together), GeoJSON, GPX, Excel and CSV
// (longitude / latitude, or eastings / northings). Read in the browser with the "Files from this computer" readers;
// nothing is uploaded. No store, no map. Preliminary prospecting information only.
import type { Feature } from 'geojson';
import proj4 from 'proj4';
import { fromMga } from '@webgis/geometry/mga';
import { MAX_TURBINES, nextTurbineIds, type StoredTurbine } from '@webgis/geometry/turbines';
import { GeoPackage } from '../localFiles/geoPackage';
import { MAX_FILE_BYTES, asText, epsgDef, inPlainWords, isZip, readGeoJson, readKml, readShapefileParts, splitLine, text, unzipEntries } from '../localFiles/readers';

type Props = Record<string, unknown>;
export interface LayoutPoint {
  lon: number;
  lat: number;
  props: Props;
}

/** One set of points found in what was picked: a file, a GeoPackage layer, a KML folder, a sheet. */
export interface PointSet {
  name: string;
  points: LayoutPoint[];
  /** Lines and areas beside them, which are not turbines. */
  otherShapes: number;
  /** Said to the person when this set is used. */
  notes: string[];
}

/** For the file picker. */
export const LAYOUT_FILE_TYPES = '.kmz,.kml,.gpkg,.zip,.shp,.dbf,.prj,.shx,.cpg,.geojson,.json,.gpx,.xlsx,.csv,.txt,.tsv';
const KINDS = 'KMZ, KML, GeoPackage, shapefile, GeoJSON, GPX, Excel (.xlsx) or CSV';

interface Item {
  name: string;
  blob: Blob;
}
const ext = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
export const baseName = (name: string): string => name.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '');
const bytesOf = async (i: Item): Promise<ArrayBuffer> => {
  if (i.blob.size === 0) throw new Error('The file is empty.');
  if (i.blob.size > MAX_FILE_BYTES) throw new Error(`The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB, the most this app reads in the browser.`);
  return i.blob.arrayBuffer();
};

// ---------------------------------------------------------------------------------------------
// Points of features.
// ---------------------------------------------------------------------------------------------
function pointSet(name: string, features: readonly Feature[], notes: string[] = []): PointSet {
  const points: LayoutPoint[] = [];
  let otherShapes = 0;
  for (const f of features) {
    const g = f.geometry;
    if (g?.type === 'Point' || g?.type === 'MultiPoint') {
      for (const c of g.type === 'Point' ? [g.coordinates] : g.coordinates) {
        if (Number.isFinite(c[0]) && Number.isFinite(c[1])) points.push({ lon: c[0]!, lat: c[1]!, props: f.properties ?? {} });
      }
    } else if (g) otherShapes++;
  }
  return { name, points, otherShapes, notes };
}

/** A KML's placemarks by the folder they sit in: a KMZ often holds several layouts, masts and the boundary. */
function kmlSets(xml: string, fileName: string): PointSet[] {
  const folders: { name: string; marks: string[] }[] = [{ name: baseName(fileName), marks: [] }];
  const stack = [folders[0]!];
  for (const m of xml.matchAll(/<(?:\w+:)?Folder\b[^>]*>([\s\S]*?)(?=<(?:\w+:)?(?:Folder|Placemark)\b|<\/(?:\w+:)?Folder>)|<\/(?:\w+:)?Folder>|<(?:\w+:)?Placemark\b[\s\S]*?<\/(?:\w+:)?Placemark>/gi)) {
    if (/^<\//.test(m[0])) {
      if (stack.length > 1) stack.pop();
    } else if (m[1] !== undefined) {
      const name = text(/<(?:\w+:)?name\b[^>]*>([\s\S]*?)<\/(?:\w+:)?name>/i.exec(m[1])?.[1] ?? '');
      const folder = { name: name || 'Folder without a name', marks: [] };
      folders.push(folder);
      stack.push(folder);
    } else stack.at(-1)!.marks.push(m[0]);
  }
  const used = folders.filter((f) => f.marks.some((p) => /<(?:\w+:)?coordinates\b/i.test(p)));
  if (!used.length) return [pointSet(baseName(fileName), readKml(xml).fc.features)]; // says what is wrong with it
  return used.map((f) => pointSet(f.name, readKml(`<kml>${f.marks.join('')}</kml>`).fc.features));
}

function gpxSet(xml: string, name: string): PointSet {
  const points: LayoutPoint[] = [];
  for (const m of xml.matchAll(/<(?:\w+:)?wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?wpt>)/gi)) {
    const at = (k: string): number => Number(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)["']`, 'i').exec(m[1]!)?.[1] ?? NaN);
    const [lon, lat] = [at('lon'), at('lat')];
    if (Number.isFinite(lon) && Number.isFinite(lat)) points.push({ lon, lat, props: { name: text(/<(?:\w+:)?name>([\s\S]*?)<\/(?:\w+:)?name>/i.exec(m[2] ?? '')?.[1] ?? '') } });
  }
  return { name, points, otherShapes: [...xml.matchAll(/<(?:\w+:)?(?:trk|rte)\b/gi)].length, notes: [] };
}

// ---------------------------------------------------------------------------------------------
// Tables (CSV, Excel): longitude / latitude, or eastings / northings as wind teams usually have them.
// ---------------------------------------------------------------------------------------------
/** "Easting (m)" → "easting"; "Lat_DD" → "latdd". */
const plain = (h: string): string =>
  h
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z]/g, '');
const LAT = /^(lat|latitude|latdd|latitudedd|decimallatitude|latdeg|latitudedeg)$/;
const LON = /^(lon|lng|long|longitude|londd|longdd|longitudedd|decimallongitude|londeg|longitudedeg)$/;
const NORTH = /^(northing|northings|north|n|mgan|mganorth|mganorthing|utmn|utmnorth|utmnorthing|northingm)$/;
const EAST = /^(easting|eastings|east|e|mgae|mgaeast|mgaeasting|utme|utmeast|utmeasting|eastingm)$/;
const Y = /^(y|ycoord|ycoordinate|pointy|ym)$/;
const X = /^(x|xcoord|xcoordinate|pointx|xm)$/;

function columns(row: readonly string[]): { x: number; y: number } | null {
  const heads = row.map(plain);
  for (const [a, b] of [[LON, LAT], [EAST, NORTH], [X, Y]] as const) {
    const x = heads.findIndex((h) => a.test(h));
    const y = heads.findIndex((h) => b.test(h));
    if (x >= 0 && y >= 0) return { x, y };
  }
  return null;
}
const number = (s: string | undefined): number => (s === undefined || s.trim() === '' ? NaN : Number(s.replace(/[\s,]/g, '')));

const inZone = (zone: number, x: number, y: number): [number, number] => proj4(epsgDef(28300 + zone), 'EPSG:4326').forward([x, y]) as [number, number];
/** The MGA zone that puts a grid position nearest the AOI: tables rarely say, and the app's own zone may not be it. */
const zoneNear = (x: number, y: number, [lon, lat]: readonly [number, number]): number => {
  const off = (zone: number): number => {
    const p = inZone(zone, x, y);
    return Math.hypot(p[0] - lon, p[1] - lat);
  };
  return [49, 50, 51, 52, 53, 54, 55, 56].reduce((best, z) => (off(z) < off(best) ? z : best));
};

/**
 * The points of a table, or null when it has no columns of positions. Titles above the heading row are passed over.
 * `centre`: the middle of the AOI (lon, lat), to tell the map zone of eastings and northings that come without one.
 */
export function tableSet(rows: readonly string[][], name: string, centre: readonly [number, number] | null = null): PointSet | null {
  const at = rows.slice(0, 30).findIndex((r) => columns(r));
  if (at < 0) return null;
  const head = rows[at]!;
  const { x, y } = columns(head)!;
  const zoneAt = head.map(plain).findIndex((h) => /^(zone|mgazone|utmzone)$/.test(h));
  const points: LayoutPoint[] = [];
  let skipped = 0;
  let guessed: number | null = null;
  for (const r of rows.slice(at + 1)) {
    if (!r.some((c) => c?.trim())) continue;
    const a = number(r[x]);
    const b = number(r[y]);
    let place: [number, number] | null = null;
    if (Math.abs(a) <= 180 && Math.abs(b) <= 90) place = [a, b];
    else if (a >= 100_000 && a <= 900_000 && b >= 5_000_000 && b <= 9_900_000) {
      const zone = zoneAt < 0 ? NaN : parseInt((r[zoneAt] ?? '').replace(/^\D+/, ''), 10);
      if (zone >= 49 && zone <= 56) place = inZone(zone, a, b);
      else if (!centre) place = fromMga(a, b);
      else place = inZone((guessed ??= zoneNear(a, b, centre)), a, b);
    }
    if (!place) {
      skipped++;
      continue;
    }
    const props: Props = {};
    head.forEach((h, i) => {
      if (i !== x && i !== y && h) props[h] = r[i] ?? '';
    });
    points.push({ lon: place[0], lat: place[1], props });
  }
  const notes: string[] = [];
  if (skipped) notes.push(`${skipped} ${skipped === 1 ? 'row' : 'rows'} without a readable position left out.`);
  if (guessed) notes.push(`The file does not name its map zone; MGA zone ${guessed} puts the points at this AOI.`);
  return { name, points, otherShapes: 0, notes };
}

function textRows(content: string): string[][] {
  const lines = content.replace(/^﻿/, '').split(/\r?\n/);
  const start = lines.slice(0, 30).join('\n');
  const sep = ['\t', ';', ','].map((s) => ({ s, n: start.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s;
  return lines.map((l) => splitLine(l, sep));
}

/** The sheets of an Excel workbook (.xlsx) as rows of text: values only, no formulas worked out. */
async function sheets(buf: ArrayBuffer): Promise<{ name: string; rows: string[][] }[]> {
  const files = new Map((await unzipEntries(buf)).map((e) => [e.name.replace(/^\//, ''), e.data]));
  const part = (name: string): string => (files.has(name) ? asText(files.get(name)!) : '');
  const words = (xml: string): string => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => text(m[1]!)).join('');
  const shared = [...part('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => words(m[1]!));
  const targets = new Map([...part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])?.[1] ?? '', /\bTarget="([^"]*)"/.exec(m[0])?.[1] ?? '']));
  const out: { name: string; rows: string[][] }[] = [];
  for (const m of part('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const target = targets.get(/\br:id="([^"]*)"/.exec(m[0])?.[1] ?? '') ?? '';
    const xml = part(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const row: string[] = [];
      for (const c of (r[1] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const letters = /\br="([A-Z]+)\d+"/.exec(c[1]!)?.[1];
        const i = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : row.length;
        if (i > 2000) continue;
        const type = /\bt="(\w+)"/.exec(c[1]!)?.[1];
        const v = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2] ?? '')?.[1];
        while (row.length < i) row.push('');
        row[i] = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? words(c[2] ?? '') : text(v ?? '');
      }
      rows.push(row);
    }
    out.push({ name: text(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? 'Sheet'), rows });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Whatever was picked or dropped.
// ---------------------------------------------------------------------------------------------
/** ZIP and KMZ files opened, as deep as three. */
async function unpack(items: readonly Item[], depth = 0): Promise<Item[]> {
  const out: Item[] = [];
  for (const i of items) {
    if (/(^|\/)(__MACOSX\/|\._)/.test(i.name)) continue;
    const zip = ['zip', 'kmz', 'kml'].includes(ext(i.name)) && i.blob.size > 4 && isZip(new Uint8Array(await i.blob.slice(0, 2).arrayBuffer()));
    if (!zip || depth > 2) out.push(i);
    else {
      const inside = await unzipEntries(await bytesOf(i));
      // A KMZ's only KML is called doc.kml: the KMZ's own name says more.
      const kmls = inside.filter((e) => ext(e.name) === 'kml').length;
      out.push(...(await unpack(inside.map((e) => ({ name: kmls === 1 && ext(e.name) === 'kml' ? `${baseName(i.name)}.kml` : e.name, blob: new Blob([e.data as BlobPart]) })), depth + 1)));
    }
  }
  return out;
}

async function setsOf(i: Item, all: readonly Item[], centre: readonly [number, number] | null): Promise<PointSet[]> {
  const name = baseName(i.name);
  switch (ext(i.name)) {
    case 'gpkg': {
      const pkg = await GeoPackage.open(i.blob);
      const out: PointSet[] = [];
      let first: unknown = null;
      for (const layer of pkg.layers) {
        try {
          out.push(pointSet(pkg.layers.length > 1 ? layer.name : name, (await pkg.read(layer)).fc.features));
        } catch (error) {
          first ??= error;
        }
      }
      if (!out.some((s) => s.points.length) && first) throw first;
      return out;
    }
    case 'shp': {
      const stem = i.name.slice(0, -4).toLowerCase();
      const part = async (e: string): Promise<Uint8Array | null> => {
        const p = all.find((x) => x.name.toLowerCase() === `${stem}.${e}`);
        return p ? new Uint8Array(await p.blob.arrayBuffer()) : null;
      };
      const [dbf, prj] = [await part('dbf'), await part('prj')];
      try {
        return [pointSet(name, readShapefileParts(new Uint8Array(await bytesOf(i)), dbf, prj && asText(prj)).fc.features)];
      } catch (error) {
        if (!prj && error instanceof Error && /no \.prj/.test(error.message)) throw new Error('The shapefile needs its .prj file, which says where it is. Pick the .shp, .dbf and .prj files together, or a ZIP of them.');
        throw error;
      }
    }
    case 'kml':
    case 'kmz':
      return kmlSets(asText(await bytesOf(i)), i.name);
    case 'geojson':
    case 'json':
      return [pointSet(name, readGeoJson(asText(await bytesOf(i))).fc.features)];
    case 'gpx':
      return [gpxSet(asText(await bytesOf(i)), name)];
    case 'csv':
    case 'tsv':
    case 'txt': {
      const set = tableSet(textRows(asText(await bytesOf(i))), name, centre);
      if (!set) throw new Error('The table needs a heading row with longitude and latitude, or easting and northing.');
      return [set];
    }
    case 'xlsx': {
      const found = (await sheets(await bytesOf(i))).flatMap((s) => tableSet(s.rows, s.name, centre) ?? []);
      if (!found.length) throw new Error('No sheet has a heading row with longitude and latitude, or easting and northing.');
      return found.length === 1 ? [{ ...found[0]!, name }] : found;
    }
    default:
      return [];
  }
}

const turbineLike = (s: PointSet): boolean => /turbine|\bwtgs?\b|\bwts?\b|layout/i.test(s.name.replace(/_/g, ' '));

/** Every set of points in the picked files, the likeliest turbines first. Throws, in plain words, when there are none. */
export async function readPointSets(files: readonly { name: string; blob: Blob }[], centre: readonly [number, number] | null = null): Promise<PointSet[]> {
  const shown = files.length === 1 ? files[0]!.name : `${files.length} files`;
  const items = await inPlainWords(shown, () => unpack(files));
  const sets: PointSet[] = [];
  let first: unknown = null;
  for (const i of items) {
    // A README or a licence beside the layout in a ZIP is not a table that failed.
    if (ext(i.name) === 'txt' && items.length > 1 && !files.some((f) => f.name === i.name)) continue;
    try {
      sets.push(...(await inPlainWords(i.name, () => setsOf(i, items, centre))));
    } catch (error) {
      first ??= error;
    }
  }
  const found = sets.filter((s) => s.points.length > 0);
  if (found.length) return found.sort((a, b) => Number(turbineLike(b)) - Number(turbineLike(a)));
  if (first) throw first;
  if (sets.some((s) => s.otherShapes)) throw new Error('The file holds lines or areas but no points, so there are no turbines to import.');
  if (items.some((i) => ['dbf', 'prj', 'shx', 'cpg'].includes(ext(i.name)))) throw new Error('This is only part of a shapefile. Pick the .shp, .dbf and .prj files together, or a ZIP of them.');
  throw new Error(`No turbine positions found. Choose a ${KINDS} file of points.`);
}

/** Several sets as one layout. */
export const togetherSet = (name: string, sets: readonly PointSet[]): PointSet => ({
  name,
  points: sets.flatMap((s) => s.points),
  otherShapes: sets.reduce((n, s) => n + s.otherShapes, 0),
  notes: [...new Set(sets.flatMap((s) => s.notes))],
});

// ---------------------------------------------------------------------------------------------
// Points as turbines.
// ---------------------------------------------------------------------------------------------
const ID_FIELDS = [/^(wtg|turbine|wt)(id|no|nr|num|number|name|label|ref)?$/, /^(name|label|title)$/, /^(id|no|nr|num|number|ref|code|siteid|pointid)$/];
const cleanId = (v: unknown): string =>
  String(v ?? '')
    .trim()
    .replace(/^(\d+)\.0+$/, '$1')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);

/** The file's own turbine names when every point has a different one ("WTG-07"), else T001, T002, … */
function turbineIds(points: readonly LayoutPoint[]): string[] {
  const keys = [...new Set(points.flatMap((p) => Object.keys(p.props)))];
  for (const re of ID_FIELDS) {
    for (const k of keys.filter((x) => re.test(plain(x)))) {
      const ids = points.map((p) => cleanId(p.props[k]));
      if (ids.every(Boolean) && new Set(ids).size === ids.length) return ids;
    }
  }
  return nextTurbineIds([], points.length);
}

const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;

/**
 * The points as turbines that stay where the file puts them. Repeated points (within about a metre) are taken once;
 * points outside `box` (the AOI and well around it) are left out, since they cannot belong to it.
 */
export function pointsToTurbines(set: PointSet, box: readonly [number, number, number, number] | null): { turbines: StoredTurbine[]; notes: string[] } {
  const notes = [...set.notes];
  const near = box ? set.points.filter((p) => p.lon >= box[0] && p.lat >= box[1] && p.lon <= box[2] && p.lat <= box[3]) : set.points;
  if (!near.length) throw new Error('None of the points are near this AOI. Check that it is the right file for it.');
  const seen = new Set<string>();
  const points = near.filter((p) => {
    const key = `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
    return !seen.has(key) && !!seen.add(key);
  });
  if (points.length > MAX_TURBINES) throw new Error(`The file has ${points.length.toLocaleString('en-AU')} points here; a layout holds at most ${MAX_TURBINES.toLocaleString('en-AU')} turbines.`);
  const say = (n: number, one: string, many: string): void => void (n && notes.push(`${n.toLocaleString('en-AU')} ${n === 1 ? one : many} left out.`));
  say(set.otherShapes, 'line or area', 'lines or areas');
  say(near.length - points.length, 'repeated point', 'repeated points');
  say(set.points.length - near.length, 'point far from this AOI', 'points far from this AOI');
  const ids = turbineIds(points);
  return { turbines: points.map((p, i) => ({ id: ids[i]!, lon: round7(p.lon), lat: round7(p.lat), kept: true })), notes };
}
