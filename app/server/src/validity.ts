// OGC validity of a stored lon/lat boundary (spec 02 rule 4), checked with JTS (jsts) before saving.
import type { MultiPolygon, Position } from '@webgis/geometry';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js';
import GeoJSONReader from 'jsts/org/locationtech/jts/io/GeoJSONReader.js';
import GeoJSONWriter from 'jsts/org/locationtech/jts/io/GeoJSONWriter.js';

const factory = new GeometryFactory();

export function isValidMultiPolygon(g: MultiPolygon): boolean {
  try {
    const ring = (r: Position[]) => factory.createLinearRing(r.map((p) => new Coordinate(p[0], p[1])));
    const polygons = g.coordinates.map((rings) => factory.createPolygon(ring(rings[0]!), rings.slice(1).map(ring)));
    return IsValidOp.isValid(factory.createMultiPolygon(polygons));
  } catch {
    return false; // e.g. a ring with fewer than four points
  }
}

/**
 * A polygon or multipolygon made OGC-valid for export (a ring touching itself at a vertex, as the clipping can leave,
 * is rebuilt by a zero-distance buffer). Returns the input when it is already valid or cannot be read.
 */
export function validPolygonal<T extends { type: string; coordinates: unknown }>(g: T): T {
  try {
    const reader = new GeoJSONReader(factory);
    const geom = reader.read(g);
    if (IsValidOp.isValid(geom)) return g;
    const fixed = BufferOp.bufferOp(geom, 0);
    const out = new GeoJSONWriter().write(fixed) as unknown as T;
    return out && (out.type === 'Polygon' || out.type === 'MultiPolygon') ? out : g;
  } catch {
    return g;
  }
}
