// Which metre-based projection an AOI's maths uses (owner's handoff, 3 Dec 2026: "Each AOI needs its own
// metre-based projection, chosen from the zone of its centre and stored with the AOI"). Victoria works in
// EPSG:7855 (GDA2020 / MGA zone 55) as it always has; Queensland and NSW span MGA zones 54, 55 and 56
// (EPSG:7854 / 7855 / 7856), so an AOI there takes the zone its centre falls in.
//
// No dependencies (drawing.ts and the browser's main thread use it). The projections themselves (proj4) are in mga.ts.
//
// The "working" projection is the one every buffer, spacing, distance and area in this package is worked out in.
// It is 7855 unless the caller says otherwise: the browser sets it when an AOI opens (and each worker from the
// message it is sent); the server gives a source that reads the AOI of the request being answered.
// Preliminary prospecting information only.

export type MgaEpsg = 7854 | 7855 | 7856;

/** The projection Victoria has always used, and the one an AOI saved without `crs` uses (every AOI before Dec 2026). */
export const DEFAULT_EPSG: MgaEpsg = 7855;
/** The MGA zones the app supports (Victoria 54-55, Queensland and NSW 54-56). */
export const MIN_ZONE = 54;
export const MAX_ZONE = 56;

export const isMgaEpsg = (v: unknown): v is MgaEpsg => v === 7854 || v === 7855 || v === 7856;

/** The UTM / MGA zone a longitude falls in (zone 55 is 144°E to 150°E). A longitude on a boundary goes east. */
export function mgaZone(lon: number): number {
  if (!Number.isFinite(lon)) throw new Error('A longitude is needed to choose the MGA zone.');
  return Math.floor((lon + 180) / 6) + 1;
}

/** The GDA2020 MGA EPSG code for a longitude, limited to zones 54-56. */
export function epsgForLon(lon: number): MgaEpsg {
  const zone = Math.min(MAX_ZONE, Math.max(MIN_ZONE, mgaZone(lon)));
  return (7800 + zone) as MgaEpsg;
}

/** The zone number of an EPSG code (7856 -> 56). */
export const zoneOf = (epsg: MgaEpsg): number => epsg - 7800;
/** Central meridian of an MGA zone's projection, degrees east (zone 55: 147). */
export const centralMeridian = (epsg: MgaEpsg): number => zoneOf(epsg) * 6 - 183;
/** As stored with an AOI and shown in documents: "EPSG:7856". */
export const crsText = (epsg: MgaEpsg): string => `EPSG:${epsg}`;

/** A stored CRS ("EPSG:7856", 7856, "7856") as an EPSG code; anything else (missing, unknown) is 7855. */
export function readEpsg(raw: unknown): MgaEpsg {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(/^(?:EPSG:)?(\d+)$/i.exec(raw.trim())?.[1]) : NaN;
  return isMgaEpsg(n) ? n : DEFAULT_EPSG;
}

/** The projection of a stored AOI (aoi.json, or the AOI list / detail): its `crs`, or 7855 when it has none. */
export const aoiEpsg = (aoi: { crs?: unknown } | null | undefined): MgaEpsg => readEpsg(aoi?.crs);

/** Middle of the lon/lat box of some positions (nested GeoJSON coordinate arrays), or null when there are none. */
export function centreOf(coordinates: unknown): [number, number] | null {
  let w = Infinity;
  let e = -Infinity;
  let s = Infinity;
  let n = -Infinity;
  const visit = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      const [x, y] = c as number[];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x! < w) w = x!;
      if (x! > e) e = x!;
      if (y! < s) s = y!;
      if (y! > n) n = y!;
      return;
    }
    for (const item of c) visit(item);
  };
  visit(coordinates);
  return Number.isFinite(w) ? [(w + e) / 2, (s + n) / 2] : null;
}

/**
 * The projection for a new AOI. Victoria (or no state) is always 7855, exactly as before. Another state takes the
 * MGA zone of the AOI's centre (`centreLon`, from centreOf over its land), limited to 54-56; with no centre, 7855.
 */
export function epsgForNewAoi(state: string | null | undefined, centreLon: number | null | undefined): MgaEpsg {
  if (!state || state === 'vic') return DEFAULT_EPSG;
  return typeof centreLon === 'number' && Number.isFinite(centreLon) ? epsgForLon(centreLon) : DEFAULT_EPSG;
}

// ---------------------------------------------------------------------------------------------
// The working projection.
// ---------------------------------------------------------------------------------------------
let fixed: MgaEpsg = DEFAULT_EPSG;
let source: (() => MgaEpsg | null | undefined) | null = null;

/** The projection the maths uses right now. */
export const workingEpsg = (): MgaEpsg => source?.() ?? fixed;

/** Sets the working projection (the browser when an AOI opens or closes; a worker from its message). */
export function setWorkingEpsg(epsg: MgaEpsg): void {
  fixed = isMgaEpsg(epsg) ? epsg : DEFAULT_EPSG;
}

/**
 * A function that answers the working projection, consulted first (the server: the AOI of the request being
 * answered, through AsyncLocalStorage). It may answer null to fall back to the fixed one. null removes it.
 */
export function setWorkingEpsgSource(fn: (() => MgaEpsg | null | undefined) | null): void {
  source = fn;
}

/** Runs `fn` (synchronous) with `epsg` as the working projection, then puts the previous one back. */
export function withEpsg<T>(epsg: MgaEpsg, fn: () => T): T {
  const before = fixed;
  const beforeSource = source;
  fixed = isMgaEpsg(epsg) ? epsg : DEFAULT_EPSG;
  source = null;
  try {
    return fn();
  } finally {
    fixed = before;
    source = beforeSource;
  }
}
