// Minimal ISO WKB → GeoJSON geometry reader (2D; Z/M ordinates are read and dropped).

type Position = [number, number];
export type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString' | 'MultiPoint'; coordinates: Position[] }
  | { type: 'Polygon' | 'MultiLineString'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: Geometry[] };

export function wkbToGeoJSON(bytes: Uint8Array): Geometry {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  const read = (): Geometry => {
    const little = view.getUint8(offset) === 1;
    offset += 1;
    const code = view.getUint32(offset, little);
    offset += 4;
    const type = code % 1000;
    const dims = [2, 3, 3, 4][Math.floor(code / 1000)] ?? 2;
    const u32 = (): number => {
      const v = view.getUint32(offset, little);
      offset += 4;
      return v;
    };
    const point = (): Position => {
      const p: Position = [view.getFloat64(offset, little), view.getFloat64(offset + 8, little)];
      offset += 8 * dims;
      return p;
    };
    const points = (): Position[] => Array.from({ length: u32() }, point);
    const rings = (): Position[][] => Array.from({ length: u32() }, points);
    const parts = (): Geometry[] => Array.from({ length: u32() }, read);
    switch (type) {
      case 1:
        return { type: 'Point', coordinates: point() };
      case 2:
        return { type: 'LineString', coordinates: points() };
      case 3:
        return { type: 'Polygon', coordinates: rings() };
      case 4:
        return { type: 'MultiPoint', coordinates: parts().map((g) => (g as { coordinates: Position }).coordinates) };
      case 5:
        return { type: 'MultiLineString', coordinates: parts().map((g) => (g as { coordinates: Position[] }).coordinates) };
      case 6:
        return { type: 'MultiPolygon', coordinates: parts().map((g) => (g as { coordinates: Position[][] }).coordinates) };
      case 7:
        return { type: 'GeometryCollection', geometries: parts() };
      default:
        throw new Error(`Unsupported WKB geometry type ${code}`);
    }
  };

  return read();
}
