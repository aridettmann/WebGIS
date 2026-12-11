// "Add a local file": reads GeoJSON, KML / KMZ, a zipped shapefile or a CSV of points IN THE BROWSER (nothing is
// uploaded or saved on the server) into lon/lat GeoJSON. Pure apart from DecompressionStream (for ZIP / KMZ).
// GeoPackages, which can hold many layers, are read by geoPackage.ts.
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import proj4 from 'proj4';

export const MAX_FILE_BYTES = 60 * 1024 * 1024;
export const MAX_FEATURES = 200_000;

export interface ReadResult {
  fc: FeatureCollection;
  /** What was read, in words ("KML, 12 placemarks", notes about skipped rows). */
  notes: string[];
  format: string;
}

type Props = Record<string, string | number | boolean | null>;

// ---------------------------------------------------------------------------------------------
// ZIP (stored or deflated entries; central directory)
// ---------------------------------------------------------------------------------------------
export async function unzipEntries(buf: ArrayBuffer, maxBytes = 300 * 1024 * 1024): Promise<{ name: string; data: Uint8Array }[]> {
  const b = new Uint8Array(buf);
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This is not a KMZ or ZIP file, or it is damaged or only partly downloaded.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: { name: string; data: Uint8Array }[] = [];
  let total = 0;
  for (let n = 0; n < count && n < 2000; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('The ZIP file is damaged.');
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true);
    const clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    total += usize;
    if (total > maxBytes) throw new Error('The ZIP file unpacks to more than this app reads in the browser.');
    const lnlen = v.getUint16(local + 26, true);
    const lxlen = v.getUint16(local + 28, true);
    const body = b.subarray(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
    if (method === 0) out.push({ name, data: body.slice() });
    else if (method === 8) {
      const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      out.push({ name, data: new Uint8Array(await new Response(stream).arrayBuffer()) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// GeoJSON
// ---------------------------------------------------------------------------------------------
export function readGeoJson(text: string): ReadResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid GeoJSON.');
  }
  const o = json as { type?: string; features?: unknown[]; geometry?: unknown; crs?: { properties?: { name?: string } } };
  let features: Feature[];
  if (o?.type === 'FeatureCollection' && Array.isArray(o.features)) features = o.features as Feature[];
  else if (o?.type === 'Feature') features = [o as unknown as Feature];
  else if (o && typeof o.type === 'string' && 'coordinates' in (o as object)) features = [{ type: 'Feature', properties: {}, geometry: o as unknown as Geometry }];
  else throw new Error('The file is JSON but not GeoJSON (no "FeatureCollection").');
  const notes: string[] = [];
  const crs = o.crs?.properties?.name ?? '';
  const epsg = /EPSG:{1,2}(\d+)/i.exec(crs)?.[1];
  if (epsg === '4202' || epsg === '4203') throw new Error(OLD_DATUM);
  let fc: FeatureCollection = { type: 'FeatureCollection', features: features.filter((f) => f && f.geometry) };
  if (epsg && !['4326', '4283', '7844', 'CRS84'].includes(epsg)) {
    fc = reproject(fc, epsgDef(Number(epsg)));
    notes.push(`Converted from EPSG:${epsg} to longitude/latitude.`);
  } else if (!looksLonLat(fc)) throw new Error('The coordinates are not longitude/latitude and the file does not say its coordinate system.');
  return { fc, notes, format: 'GeoJSON' };
}

// ---------------------------------------------------------------------------------------------
// KML (Placemarks with Point / LineString / Polygon / MultiGeometry; name, description, ExtendedData)
// ---------------------------------------------------------------------------------------------
const tag = (xml: string, name: string): string[] => {
  const re = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => m[1]!);
};
export const text = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const coords = (s: string): number[][] =>
  s
    .trim()
    .split(/\s+/)
    .map((t) => t.split(',').map(Number).slice(0, 2))
    .filter((c) => c.length === 2 && c.every(Number.isFinite));

function kmlGeometries(xml: string): Geometry[] {
  const out: Geometry[] = [];
  for (const poly of tag(xml, 'Polygon')) {
    const outer = tag(poly, 'outerBoundaryIs').flatMap((o) => tag(o, 'coordinates')).map(coords);
    const inner = tag(poly, 'innerBoundaryIs').flatMap((o) => tag(o, 'coordinates')).map(coords);
    if (outer[0]?.length) out.push({ type: 'Polygon', coordinates: [outer[0], ...inner] });
  }
  const noPolys = xml.replace(/<(?:\w+:)?Polygon\b[\s\S]*?<\/(?:\w+:)?Polygon>/gi, '');
  for (const line of tag(noPolys, 'LineString')) {
    const c = tag(line, 'coordinates').map(coords)[0];
    if (c && c.length > 1) out.push({ type: 'LineString', coordinates: c });
  }
  for (const pt of tag(noPolys, 'Point')) {
    const c = tag(pt, 'coordinates').map(coords)[0]?.[0];
    if (c) out.push({ type: 'Point', coordinates: c });
  }
  return out;
}

export function readKml(xml: string): ReadResult {
  if (!/<kml\b/i.test(xml)) throw new Error('The file is not KML.');
  const features: Feature[] = [];
  for (const pm of tag(xml, 'Placemark')) {
    const props: Props = {};
    const name = tag(pm, 'name')[0];
    if (name !== undefined) props.name = text(name);
    const desc = tag(pm, 'description')[0];
    if (desc !== undefined) props.description = text(desc).slice(0, 2000);
    for (const m of pm.matchAll(/<(?:\w+:)?Data\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/gi)) props[m[1]!] = text(tag(m[2]!, 'value')[0] ?? '');
    for (const m of pm.matchAll(/<(?:\w+:)?SimpleData\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/(?:\w+:)?SimpleData>/gi)) props[m[1]!] = text(m[2]!);
    const geoms = kmlGeometries(pm);
    if (geoms.length === 1) features.push({ type: 'Feature', properties: props, geometry: geoms[0]! });
    else if (geoms.length > 1) features.push({ type: 'Feature', properties: props, geometry: { type: 'GeometryCollection', geometries: geoms } });
  }
  if (!features.length) {
    if (/<(?:\w+:)?NetworkLink\b/i.test(xml)) throw new Error('The file only holds a link to data kept somewhere else. Open it in Google Earth, then save the places themselves as a KMZ and add that.');
    if (/<(?:\w+:)?(?:Ground|Screen|Photo)Overlay\b/i.test(xml)) throw new Error('The file only holds a picture laid over the map. This app reads points, lines and areas, not pictures.');
    throw new Error('The file holds no points, lines or areas.');
  }
  // Positions that are not on the globe (map grid metres, latitude and longitude swapped) cannot be drawn or zoomed to.
  const parts = flattenCollections(features);
  const onGlobe = parts.filter((f) => looksLonLat({ type: 'FeatureCollection', features: [f] }));
  if (!onGlobe.length) throw new Error('The positions in the file are not longitude and latitude, so they cannot be placed on the map.');
  const left = parts.length - onGlobe.length;
  const notes = left ? [`${left.toLocaleString('en-AU')} ${left === 1 ? 'shape was' : 'shapes were'} left out: not at a longitude and latitude.`] : [];
  return { fc: { type: 'FeatureCollection', features: onGlobe }, notes, format: 'KML' };
}

/** MapLibre does not draw GeometryCollections: split them into one feature per part. */
export function flattenCollections(features: Feature[]): Feature[] {
  return features.flatMap((f) => (f.geometry?.type === 'GeometryCollection' ? f.geometry.geometries.map((g) => ({ ...f, geometry: g })) : [f]));
}

// ---------------------------------------------------------------------------------------------
// Shapefile (.shp + .dbf + .prj from a ZIP)
// ---------------------------------------------------------------------------------------------
function readDbf(buf: Uint8Array): Props[] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = v.getUint32(4, true);
  const headerLen = v.getUint16(8, true);
  const recLen = v.getUint16(10, true);
  const fields: { name: string; type: string; len: number; dec: number }[] = [];
  for (let p = 32; p < headerLen - 1 && buf[p] !== 0x0d; p += 32) {
    const name = new TextDecoder('latin1').decode(buf.subarray(p, p + 11)).replace(/\0.*$/, '').trim();
    fields.push({ name, type: String.fromCharCode(buf[p + 11]!), len: buf[p + 16]!, dec: buf[p + 17]! });
  }
  const dec = new TextDecoder('utf-8');
  const rows: Props[] = [];
  for (let r = 0; r < n; r++) {
    let p = headerLen + r * recLen + 1;
    const row: Props = {};
    for (const f of fields) {
      const raw = dec.decode(buf.subarray(p, p + f.len)).trim();
      p += f.len;
      row[f.name] = f.type === 'N' || f.type === 'F' ? (raw === '' ? null : Number(raw)) : f.type === 'L' ? /^[YyTt]/.test(raw) : raw;
    }
    rows.push(row);
  }
  return rows;
}

function readShp(buf: Uint8Array): (Geometry | null)[] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: (Geometry | null)[] = [];
  let p = 100;
  while (p + 8 <= buf.length && out.length <= MAX_FEATURES) {
    const len = v.getInt32(p + 4, false) * 2;
    const r = p + 8;
    const type = v.getInt32(r, true);
    if (type === 0) out.push(null);
    else if (type === 1 || type === 11 || type === 21) out.push({ type: 'Point', coordinates: [v.getFloat64(r + 4, true), v.getFloat64(r + 12, true)] });
    else if ([3, 5, 13, 15, 23, 25].includes(type)) {
      const nParts = v.getInt32(r + 36, true);
      const nPts = v.getInt32(r + 40, true);
      const parts: number[] = [];
      for (let i = 0; i < nParts; i++) parts.push(v.getInt32(r + 44 + i * 4, true));
      const at = r + 44 + nParts * 4;
      const rings: number[][][] = parts.map((s, i) => {
        const e = i + 1 < nParts ? parts[i + 1]! : nPts;
        const ring: number[][] = [];
        for (let k = s; k < e; k++) ring.push([v.getFloat64(at + k * 16, true), v.getFloat64(at + k * 16 + 8, true)]);
        return ring;
      });
      if (type % 10 === 3) out.push(rings.length === 1 ? { type: 'LineString', coordinates: rings[0]! } : { type: 'MultiLineString', coordinates: rings });
      else out.push(polygonFromRings(rings));
    } else if (type === 8 || type === 18 || type === 28) {
      const nPts = v.getInt32(r + 36, true);
      const pts: number[][] = [];
      for (let k = 0; k < nPts; k++) pts.push([v.getFloat64(r + 40 + k * 16, true), v.getFloat64(r + 40 + k * 16 + 8, true)]);
      out.push({ type: 'MultiPoint', coordinates: pts });
    } else out.push(null);
    p = r + len;
  }
  return out;
}

/** Shapefile rings: clockwise = outer, counter-clockwise = hole of the outer before it. */
function polygonFromRings(rings: number[][][]): Geometry {
  const signed = (ring: number[][]): number => {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]![0]! - ring[i]![0]!) * (ring[j]![1]! + ring[i]![1]!);
    return a / 2;
  };
  const polys: number[][][][] = [];
  for (const ring of rings) {
    if (signed(ring) >= 0 || !polys.length) polys.push([ring]); // clockwise (outer) in shapefile order
    else polys[polys.length - 1]!.push(ring);
  }
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0]! } : { type: 'MultiPolygon', coordinates: polys };
}

const OLD_DATUM = 'The file uses the old Australian map datum (AGD66 or AGD84), which sits about 200 m away from current maps. Save it again in GDA94 or GDA2020 and add that.';

/** proj4 definition for a .prj (Australian MGA / geographic) or an EPSG number; null = already lon/lat. */
export function prjDef(prj: string): string | null {
  const p = prj.toUpperCase();
  if (/AUSTRALIAN[_ ]*(GEODETIC|19(66|84))|AGD[_ ]*(19)?(66|84)|\bAMG/.test(p)) throw new Error(OLD_DATUM);
  if (/^GEOGCS/.test(p.trim())) return null;
  const zone = /MGA[_ ]*(?:ZONE[_ ]*)?(\d{2})/.exec(p)?.[1] ?? /UTM[_ ]*ZONE[_ ]*(\d{2})S/.exec(p)?.[1];
  if (zone) return `+proj=utm +zone=${zone} +south +ellps=GRS80 +units=m +no_defs`;
  // VicGrid94 and VicGrid2020 share their parameters (GRS80; the datum shift is under 2 m).
  // A Lambert or Albers grid is known by its own numbers, not the word: NSW Lambert was once read as VicGrid (10 Dec 2026).
  const param = (name: string): number => parseFloat(p.split(`"${name}",`)[1] ?? '');
  const [east, meridian] = [param('FALSE_EASTING'), param('CENTRAL_MERIDIAN')];
  const lambert = /LAMBERT/.test(p);
  if (/VICGRID/.test(p) || (lambert && east === 2500000 && meridian === 145)) return epsgDef(3111);
  if (/NSW[_ ]*LAMBERT/.test(p) || (lambert && east === 9300000 && meridian === 147)) return epsgDef(3308);
  if (/ALBERS/.test(p) && east === 0 && meridian === 132) return epsgDef(3577);
  throw new Error('The shapefile uses a coordinate system this app does not know (it reads longitude/latitude, MGA zones, VicGrid, NSW Lambert and Australian Albers).');
}

/** proj4 definition of an EPSG number, GDA94 and GDA2020 both treated as WGS84 (under 2 m apart), as everywhere in the app. */
export function epsgDef(epsg: number): string {
  // MGA zones 49-56 (GDA94 283xx, GDA2020 78xx) and the same UTM zones on WGS84 (327xx).
  const zone = [28300, 7800, 32700].map((base) => epsg - base).find((z) => z >= 49 && z <= 56);
  if (zone) return `+proj=utm +zone=${zone} +south +ellps=GRS80 +units=m +no_defs`;
  // NSW Lambert and Australian Albers, each on GDA94 and GDA2020.
  if (epsg === 3308 || epsg === 8058) return '+proj=lcc +lat_0=-33.25 +lon_0=147 +lat_1=-30.75 +lat_2=-35.75 +x_0=9300000 +y_0=4500000 +ellps=GRS80 +units=m +no_defs';
  if (epsg === 3577 || epsg === 9473) return '+proj=aea +lat_0=0 +lon_0=132 +lat_1=-18 +lat_2=-36 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs';
  if (epsg === 3111 || epsg === 7899) return '+proj=lcc +lat_0=-37 +lon_0=145 +lat_1=-36 +lat_2=-38 +x_0=2500000 +y_0=2500000 +ellps=GRS80 +units=m +no_defs';
  if (epsg === 3857) return '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +no_defs';
  throw new Error(`The file uses EPSG:${epsg}, which this app does not convert.`);
}

export function mapCoords(g: Geometry, f: (c: number[]) => number[]): Geometry {
  const deep = (x: unknown): unknown => (Array.isArray(x) && typeof x[0] === 'number' ? f(x as number[]) : Array.isArray(x) ? x.map(deep) : x);
  if (g.type === 'GeometryCollection') return { ...g, geometries: g.geometries.map((x) => mapCoords(x, f)) };
  return { ...g, coordinates: deep(g.coordinates) } as Geometry;
}

function reproject(fc: FeatureCollection, def: string): FeatureCollection {
  const t = proj4(def, 'EPSG:4326');
  return { ...fc, features: fc.features.map((f) => (f.geometry ? { ...f, geometry: mapCoords(f.geometry, (c) => t.forward([c[0]!, c[1]!]) as number[]) } : f)) };
}

function looksLonLat(fc: FeatureCollection): boolean {
  let ok = true;
  let seen = 0;
  for (const f of fc.features) {
    if (!f.geometry || seen > 200) continue;
    mapCoords(f.geometry, (c) => {
      seen++;
      if (Math.abs(c[0]!) > 180 || Math.abs(c[1]!) > 90) ok = false;
      return c;
    });
  }
  return ok;
}

export function readShapefileParts(shp: Uint8Array, dbf: Uint8Array | null, prj: string | null): ReadResult {
  const geoms = readShp(shp);
  const rows = dbf ? readDbf(dbf) : [];
  const notes: string[] = [];
  let fc: FeatureCollection = {
    type: 'FeatureCollection',
    features: geoms.flatMap((g, i) => (g ? [{ type: 'Feature' as const, properties: rows[i] ?? {}, geometry: g }] : [])),
  };
  if (geoms.length > fc.features.length) notes.push(`${geoms.length - fc.features.length} empty shapes were left out.`);
  const def = prj ? prjDef(prj) : null;
  if (def) {
    fc = reproject(fc, def);
    notes.push('Converted from map grid coordinates to longitude/latitude.');
  } else if (!looksLonLat(fc)) throw new Error('The shapefile has no .prj file and its coordinates are not longitude/latitude.');
  if (!dbf) notes.push('No .dbf file: the shapes have no attributes.');
  return { fc, notes, format: 'Shapefile' };
}

// ---------------------------------------------------------------------------------------------
// CSV of points (latitude / longitude columns, or easting / northing with an MGA zone column absent = refused)
// ---------------------------------------------------------------------------------------------
/** The cells of one line, quoted ones included. */
export function splitLine(l: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i]!;
    if (ch === '"') {
      if (q && l[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === sep && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function readCsvPoints(textIn: string): ReadResult {
  const lines = textIn.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('The CSV file needs a header line and at least one row.');
  const sep = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(';') && !lines[0]!.includes(',') ? ';' : ',';
  const split = (l: string): string[] => splitLine(l, sep);
  const head = split(lines[0]!);
  const find = (re: RegExp): number => head.findIndex((h) => re.test(h.trim()));
  const lat = find(/^(lat|latitude|y|lat_dd|latitude_dd|decimallatitude)$/i);
  const lon = find(/^(lon|lng|long|longitude|x|lon_dd|long_dd|longitude_dd|decimallongitude)$/i);
  if (lat < 0 || lon < 0) throw new Error('The CSV file needs latitude and longitude columns (e.g. "lat" and "lon").');
  const features: Feature[] = [];
  let skipped = 0;
  for (const line of lines.slice(1)) {
    const c = split(line);
    const y = Number(c[lat]);
    const x = Number(c[lon]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) {
      skipped++;
      continue;
    }
    const props: Props = {};
    head.forEach((h, i) => {
      if (i !== lat && i !== lon && h) props[h] = c[i] ?? '';
    });
    features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [x, y] } });
  }
  if (!features.length) throw new Error('No row had a readable latitude and longitude.');
  return { fc: { type: 'FeatureCollection', features }, notes: skipped ? [`${skipped} rows without a readable position were left out.`] : [], format: 'CSV points' };
}

// ---------------------------------------------------------------------------------------------
// Any supported file
// ---------------------------------------------------------------------------------------------
export const readLocalFile = (file: LocalFile): Promise<ReadResult> => inPlainWords(file.name, () => readAnyFile(file));

export async function inPlainWords<T>(name: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // The readers' own words are for the person; anything else (a broken length or offset inside the file) is a slip
    // they cannot act on, so say what it means. The details stay in the browser's console.
    if (error instanceof Error && error.constructor === Error) throw error;
    console.error(`${name} could not be read`, error);
    if (error instanceof DOMException && ['NotReadableError', 'NotFoundError'].includes(error.name)) throw new Error('The file was changed, moved or locked by another program. Close it there, then add it again.');
    throw new Error('The file is damaged or only partly downloaded, so it could not be read. Try downloading or saving it again.');
  }
}

interface LocalFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b;
/** Text in the encoding its first bytes say (Windows programs save some KML as UTF-16); UTF-8 without them. */
export const asText = (b: ArrayBuffer | Uint8Array): string => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  const enc = u[0] === 0xff && u[1] === 0xfe ? 'utf-16le' : u[0] === 0xfe && u[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(enc).decode(u);
};

async function readAnyFile(file: LocalFile): Promise<ReadResult> {
  if (file.size === 0) throw new Error('The file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error(`The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB, the most this app reads in the browser.`);
  const name = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  const zipped = isZip(new Uint8Array(buf, 0, Math.min(2, buf.byteLength)));
  let result: ReadResult;
  if (/\.(geo)?json$/.test(name)) result = readGeoJson(asText(buf));
  // A KML renamed to .kmz, or the other way round, is read as what it is.
  else if (name.endsWith('.kml') && !zipped) result = readKml(asText(buf));
  else if (name.endsWith('.kmz') && !zipped && /<kml\b/i.test(asText(buf))) result = readKml(asText(buf));
  else if (name.endsWith('.csv') || name.endsWith('.txt')) result = readCsvPoints(asText(buf));
  else if (name.endsWith('.kmz') || name.endsWith('.kml') || name.endsWith('.zip')) {
    const entries = await unzipEntries(buf);
    const kml = entries.find((e) => e.name.toLowerCase().endsWith('.kml'));
    const shp = entries.find((e) => e.name.toLowerCase().endsWith('.shp'));
    if (kml && !shp) {
      result = { ...readKml(asText(kml.data)), format: 'KMZ' };
      const kmls = entries.filter((e) => e.name.toLowerCase().endsWith('.kml')).length;
      if (kmls > 1) result.notes.push(`The KMZ holds ${kmls} KML files; only "${kml.name}" was read.`);
    }
    else if (shp) {
      const base = shp.name.slice(0, -4).toLowerCase();
      const part = (ext: string) => entries.find((e) => e.name.toLowerCase() === base + ext);
      result = readShapefileParts(shp.data, part('.dbf')?.data ?? null, part('.prj') ? asText(part('.prj')!.data) : null);
      const others = entries.filter((e) => e.name.toLowerCase().endsWith('.shp')).length - 1;
      if (others > 0) result.notes.push(`The ZIP holds ${others + 1} shapefiles; only "${shp.name}" was read.`);
    } else {
      const json = entries.find((e) => /\.(geo)?json$/i.test(e.name));
      if (!json && entries.some((e) => e.name.toLowerCase().endsWith('.gpkg'))) throw new Error('The ZIP file holds a GeoPackage. Unzip it first, then add the .gpkg file itself.');
      if (!json) throw new Error(`The ${name.endsWith('.zip') ? 'ZIP' : 'KMZ'} file has no shapefile (.shp), KML or GeoJSON inside.`);
      result = readGeoJson(asText(json.data));
    }
  } else throw new Error('Choose a GeoPackage (.gpkg), GeoJSON, KML, KMZ, zipped shapefile (.zip) or CSV file with latitude and longitude.');
  if (result.fc.features.length > MAX_FEATURES) throw new Error(`The file has ${result.fc.features.length.toLocaleString('en-AU')} features; this app draws at most ${MAX_FEATURES.toLocaleString('en-AU')} from a local file.`);
  result.fc = { type: 'FeatureCollection', features: flattenCollections(result.fc.features) };
  return result;
}
