// GeoPackage files (.gpkg) for "Add a local file", read in the browser like the other formats: nothing is sent to the
// server or saved. A GeoPackage is an SQLite database (sqliteRead.ts) of layers; the page-by-page reading means a large
// file is fine as long as the layers chosen from it are not.
import type { Feature, Geometry, Position } from 'geojson';
import proj4 from 'proj4';
import { epsgDef, flattenCollections, mapCoords, MAX_FEATURES, MAX_FILE_BYTES, type ReadResult } from './readers';
import { SqliteFile, type Row, type Sliceable, type SqlValue } from './sqliteRead';

export interface GpkgLayer {
  name: string;
  geometryColumn: string;
  srsId: number;
  /** How many features the file says it has; null when it does not say. */
  count: number | null;
}

/** What is left of the limit for one go: shared by the layers added together. */
export interface Room {
  bytes: number;
  features: number;
}
export const fullRoom = (): Room => ({ bytes: MAX_FILE_BYTES, features: MAX_FEATURES });

const num = (n: number): string => n.toLocaleString('en-AU');
const text = (v: SqlValue | undefined): string => (typeof v === 'string' ? v : '');
const MB = MAX_FILE_BYTES / 1024 / 1024;
const SMALLER = 'Save the part you need as a new GeoPackage in QGIS, then add that.';
const QGIS_OWN = new Set(['layer_styles', 'qgis_projects']);
const DEGREES = new Set([4326, 4283, 7844, 4979, 4939, 7843]);

const names = (list: string[]): string => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');

export class GeoPackage {
  private constructor(
    private readonly db: SqliteFile,
    readonly layers: GpkgLayer[],
    /** What the file holds that is not shown, in words. */
    readonly notes: string[],
  ) {}

  static async open(file: Sliceable): Promise<GeoPackage> {
    if (file.size === 0) throw new Error('The file is empty.');
    const db = await SqliteFile.open(file);
    if (!db.kind('gpkg_contents')) throw new Error('This is a database, but not a GeoPackage.');
    const contents = await db.all('gpkg_contents');
    const typeOf = (c: Row): string => text(c.data_type).toLowerCase();
    const counts = new Map((await db.all('gpkg_ogr_contents')).map((r) => [text(r.table_name).toLowerCase(), r.feature_count]));
    const layers: GpkgLayer[] = [];
    const views: string[] = [];
    for (const g of await db.all('gpkg_geometry_columns')) {
      const name = text(g.table_name);
      if (!db.table(name)) {
        if (db.kind(name)) views.push(name);
        continue;
      }
      const count = counts.get(name.toLowerCase());
      layers.push({ name, geometryColumn: text(g.column_name), srsId: Number(g.srs_id), count: typeof count === 'number' ? count : null });
    }
    layers.sort((a, b) => a.name.localeCompare(b.name));
    const shapes = new Set([...layers.map((l) => l.name), ...views].map((n) => n.toLowerCase()));
    const others = contents.filter((c) => !shapes.has(text(c.table_name).toLowerCase()) && !QGIS_OWN.has(text(c.table_name).toLowerCase()));
    const pictures = others.filter((c) => /tile|coverage/.test(typeOf(c))).map((c) => text(c.table_name));
    const tables = others.filter((c) => !/tile|coverage/.test(typeOf(c))).map((c) => text(c.table_name));
    const notes: string[] = [];
    if (pictures.length) notes.push(`Left out (picture layers, not shapes): ${names(pictures)}.`);
    if (tables.length) notes.push(`Left out (tables without shapes): ${names(tables)}.`);
    if (views.length) notes.push(`Left out (saved queries, which this app does not run): ${names(views)}.`);
    if (!layers.length) throw new Error(`The GeoPackage holds no points, lines or areas this app can show.${notes.length ? ` ${notes.join(' ')}` : ''}`);
    if (db.openElsewhere) notes.push('The file may be open in QGIS: changes made just now may be missing. If so, close it there and add it again.');
    return new GeoPackage(db, layers, notes);
  }

  /** One layer as lon/lat features. Takes what it used off `room`; a layer that fails takes nothing. */
  async read(layer: GpkgLayer, room: Room = fullRoom()): Promise<ReadResult> {
    const tooBig = (what: string): Error => new Error(`${what}; this app draws at most ${num(MAX_FEATURES)} features and ${MB} MB from a GeoPackage at a time. ${SMALLER}`);
    const tooMany = (n: number): Error => tooBig(n > MAX_FEATURES ? `The layer has ${num(n)} features` : 'The layers added together are too big');
    if (layer.count !== null && layer.count > room.features) throw tooMany(layer.count);
    const { toLonLat, epsg } = await this.projection(layer.srsId);
    const table = this.db.table(layer.name)!;
    const geometryColumn = table.columns.find((c) => c.name.toLowerCase() === layer.geometryColumn.toLowerCase())?.name;
    if (!geometryColumn) throw new Error('The layer has no shape column, so it could not be read.');
    const yesNo = new Set(table.columns.filter((c) => c.type === 'BOOLEAN').map((c) => c.name));

    const features: Feature[] = [];
    const left = { empty: 0, curved: 0, misplaced: 0, damaged: 0 };
    let bytes = 0;
    let rows = 0;
    const onRead = (n: number): void => {
      if ((bytes += n) > room.bytes) throw tooBig(room.bytes < MAX_FILE_BYTES ? 'The layers added together are too big' : `The layer is larger than ${MB} MB`);
    };
    for await (const page of this.db.read(table, onRead)) {
      rows += page.length;
      if (rows > room.features) throw tooMany(rows);
      for (const row of page) {
        const blob = row[geometryColumn];
        const shape = blob instanceof Uint8Array ? readGeometry(blob) : blob === null ? 'empty' : 'damaged';
        if (typeof shape === 'string') {
          left[shape]++;
          continue;
        }
        const geometry = toLonLat ? mapCoords(shape, toLonLat) : shape;
        if (!inPlace(geometry, !!toLonLat && epsg !== 3857)) {
          left.misplaced++;
          continue;
        }
        const properties: Record<string, string | number | boolean | null> = {};
        for (const { name } of table.columns) {
          if (name === geometryColumn) continue;
          const v = row[name]!;
          properties[name] = v instanceof Uint8Array ? `(${num(v.length)} bytes of data)` : yesNo.has(name) && typeof v === 'number' ? v !== 0 : v;
        }
        features.push({ type: 'Feature', properties, geometry });
      }
    }
    if (!features.length) {
      if (left.misplaced) throw new Error(`The layer’s positions do not fit the coordinate system it names (EPSG:${epsg}), so they cannot be placed on the map.`);
      if (left.curved) throw new Error('The layer holds only curved shapes, which this app does not read. In QGIS, "Convert curved geometries to straight" makes a copy it can read.');
      if (left.damaged) throw new Error('The shapes in the layer are damaged and could not be read.');
      throw new Error('The layer has no shapes in it.');
    }
    const notes: string[] = [];
    const leftOut = (n: number, why: string): void => void (n && notes.push(`${num(n)} ${n === 1 ? 'shape was' : 'shapes were'} left out: ${why}.`));
    leftOut(left.empty, 'empty');
    leftOut(left.curved, 'curved, which this app does not read');
    leftOut(left.misplaced, 'not where its coordinate system says it can be');
    leftOut(left.damaged, 'damaged');
    if (toLonLat) notes.push(`Converted from EPSG:${epsg} to longitude/latitude.`);
    // Split after the count, so the count is what QGIS shows for nearly every layer.
    const flat = flattenCollections(flattenAll(features));
    if (flat.length > room.features) throw tooMany(flat.length);
    room.bytes -= bytes;
    room.features -= flat.length;
    return { fc: { type: 'FeatureCollection', features: flat }, notes, format: 'GeoPackage' };
  }

  /** How to turn a layer's positions into longitude and latitude (null: they already are). Throws when not known. */
  private async projection(srsId: number): Promise<{ epsg: number; toLonLat: ((c: number[]) => number[]) | null }> {
    const row = (await this.db.all('gpkg_spatial_ref_sys')).find((r) => r.srs_id === srsId);
    const ownNumber = Number(row?.organization_coordsys_id);
    const organization = text(row?.organization).toUpperCase();
    // Some programs name the system only in its description, which then ends with its EPSG number.
    const described = /(?:AUTHORITY|ID)\["EPSG",\s*"?(\d+)"?\]\s*\]\s*$/i.exec(text(row?.definition))?.[1];
    const epsg = organization === 'EPSG' ? ownNumber : described ? Number(described) : organization === 'OGC' && /CRS84/i.test(text(row?.srs_name)) ? 4326 : NaN;
    if (srsId <= 0 || !row || !Number.isInteger(epsg)) throw new Error(`The layer does not say which coordinate system it uses, so it cannot be placed on the map. In QGIS, save it again with one set (for example GDA2020 / MGA zone 55).`);
    if (DEGREES.has(epsg)) return { epsg, toLonLat: null };
    let def: string;
    try {
      def = epsgDef(epsg);
    } catch {
      const name = text(row.srs_name);
      throw new Error(`The layer uses a coordinate system this app does not know (${name && !/^\d+$/.test(name) ? `${name}, ` : ''}EPSG:${epsg}). It reads longitude/latitude, MGA zones 49 to 56, VicGrid, NSW Lambert, Australian Albers and web map positions. In QGIS, save it again in one of those.`);
    }
    const t = proj4(def, 'EPSG:4326');
    return { epsg, toLonLat: (c) => t.forward([c[0]!, c[1]!]) as number[] };
  }
}

/** On the globe; for an Australian map grid also near Australia (degrees saved as metres would land at the pole). */
function inPlace(g: Geometry, australian: boolean): boolean {
  let ok = true;
  mapCoords(g, (c) => {
    const [x, y] = c as [number, number];
    if (!(Math.abs(x) <= 180 && Math.abs(y) <= 90) || (australian && !(x > 90 && y < 0 && y > -60))) ok = false;
    return c;
  });
  return ok;
}

/** A collection inside a collection, opened until none is left (flattenCollections opens one level). */
function flattenAll(features: Feature[]): Feature[] {
  let out = features;
  while (out.some((f) => f.geometry.type === 'GeometryCollection' && f.geometry.geometries.some((g) => g.type === 'GeometryCollection'))) out = flattenCollections(out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The shapes: a GeoPackage header, then well-known binary (ISO, or with PostGIS's flags). Heights and measures are
// dropped, as with the other formats.
// ---------------------------------------------------------------------------------------------
const CURVED = new Error('curved');

export function readGeometry(b: Uint8Array): Geometry | 'empty' | 'curved' | 'damaged' {
  if (b.length < 8 || b[0] !== 0x47 || b[1] !== 0x50) return 'damaged';
  const flags = b[3]!;
  const envelope = [0, 32, 48, 48, 64][(flags >> 1) & 7];
  // Bit 5: a shape in some program's own format, not in the standard one.
  if (envelope === undefined || flags & 0x20) return 'damaged';
  try {
    return new Wkb(new DataView(b.buffer, b.byteOffset, b.byteLength), 8 + envelope).read() ?? 'empty';
  } catch (error) {
    return error === CURVED ? 'curved' : 'damaged';
  }
}

const isNumber = (n: number): boolean => Number.isFinite(n);

class Wkb {
  constructor(
    private readonly v: DataView,
    private at: number,
  ) {}

  private count(little: boolean, size: number): number {
    const n = this.v.getUint32(this.at, little);
    this.at += 4;
    // A damaged count must not run away.
    if (n * size > this.v.byteLength - this.at) throw new RangeError('count');
    return n;
  }

  /** null: an empty shape. */
  read(depth = 0): Geometry | null {
    if (depth > 20) throw new RangeError('depth');
    const { v } = this;
    const little = v.getUint8(this.at) === 1;
    const raw = v.getUint32(this.at + 1, little);
    this.at += 5;
    if (raw & 0x20000000) this.at += 4; // PostGIS: the coordinate system's number
    const iso = raw & 0x0fffffff;
    const type = iso % 1000;
    const over = Math.floor(iso / 1000);
    const size = 8 * (2 + Number(over === 1 || over === 3 || (raw & 0x80000000) !== 0) + Number(over === 2 || over === 3 || (raw & 0x40000000) !== 0));
    const point = (): Position => {
      const p = [v.getFloat64(this.at, little), v.getFloat64(this.at + 8, little)];
      this.at += size;
      return p;
    };
    const line = (): Position[] => {
      const out: Position[] = [];
      for (let n = this.count(little, size); n > 0; n--) {
        const p = point();
        if (!p.every(isNumber)) throw new RangeError('position');
        out.push(p);
      }
      return out;
    };
    const parts = (): Geometry[] => {
      const out: Geometry[] = [];
      for (let n = this.count(little, 5); n > 0; n--) {
        const g = this.read(depth + 1);
        if (g) out.push(g);
      }
      return out;
    };
    if (type === 1) {
      const p = point();
      if (p.every(Number.isNaN)) return null; // how an empty point is saved
      if (!p.every(isNumber)) throw new RangeError('position');
      return { type: 'Point', coordinates: p };
    }
    if (type === 2) {
      const c = line();
      return c.length ? { type: 'LineString', coordinates: c } : null;
    }
    if (type === 3 || type === 17) {
      const rings: Position[][] = [];
      for (let n = this.count(little, 4); n > 0; n--) rings.push(line());
      return rings[0]?.length ? { type: 'Polygon', coordinates: rings.filter((r) => r.length) } : null;
    }
    if (type === 8) throw CURVED; // a true arc
    if (type === 9) {
      // Lines joined end to end (arcs among them have thrown above).
      const c = parts().flatMap((g, i) => (g as { coordinates: Position[] }).coordinates.slice(i ? 1 : 0));
      return c.length ? { type: 'LineString', coordinates: c } : null;
    }
    if (type === 10) {
      const rings = parts().map((g) => (g as { coordinates: Position[] }).coordinates);
      return rings.length ? { type: 'Polygon', coordinates: rings } : null;
    }
    const all = [4, 5, 6, 7, 11, 12, 15, 16].includes(type) ? parts() : null;
    if (!all) throw new RangeError('type');
    if (!all.length) return null;
    if (type === 7) return { type: 'GeometryCollection', geometries: all };
    const one = type === 4 ? 'Point' : type === 5 || type === 11 ? 'LineString' : 'Polygon';
    if (all.some((g) => g.type !== one)) throw new RangeError('part');
    return { type: `Multi${one}`, coordinates: all.map((g) => (g as { coordinates: unknown }).coordinates) } as Geometry;
  }
}
