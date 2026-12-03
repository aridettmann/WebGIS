// GDA2020 MGA projections (EPSG:7854 / 7855 / 7856) through proj4, and lon/lat <-> metres in the working
// projection (crs.ts). GDA2020 is treated as WGS84 for lon/lat, as everywhere in this package.
// Preliminary prospecting information only.
import proj4 from 'proj4';
import { workingEpsg, type MgaEpsg } from './crs.ts';

export * from './crs.ts';

/** proj4 definitions of the GDA2020 MGA zones (GRS80, the same as GDA2020 for these purposes). */
export const MGA_DEFINITIONS: Record<MgaEpsg, string> = {
  7854: '+proj=utm +zone=54 +south +ellps=GRS80 +units=m +no_defs',
  7855: '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs',
  7856: '+proj=utm +zone=56 +south +ellps=GRS80 +units=m +no_defs',
};

type Converter = { forward(p: number[]): number[]; inverse(p: number[]): number[] };
const converters = new Map<MgaEpsg, Converter>();

/** lon/lat <-> metres in one MGA zone. */
export function mgaConverter(epsg: MgaEpsg): Converter {
  let c = converters.get(epsg);
  if (!c) {
    c = proj4('EPSG:4326', MGA_DEFINITIONS[epsg]) as Converter;
    converters.set(epsg, c);
  }
  return c;
}

let lastEpsg: MgaEpsg | null = null;
let last: Converter | null = null;
const current = (): Converter => {
  const epsg = workingEpsg();
  if (epsg !== lastEpsg) {
    last = mgaConverter(epsg);
    lastEpsg = epsg;
  }
  return last!;
};

/** lon/lat to easting/northing in the working projection. */
export const toMga = (lon: number, lat: number): [number, number] => current().forward([lon, lat]) as [number, number];
/** Easting/northing in the working projection to lon/lat. */
export const fromMga = (x: number, y: number): [number, number] => current().inverse([x, y]) as [number, number];
