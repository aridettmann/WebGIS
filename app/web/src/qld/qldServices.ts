// Queensland live services (owner, 7 Dec 2026: "build 1-5"): state aerial and topo backgrounds, a live "what is at
// this point?" lot/plan lookup, the state place/lot search and planning link-outs. Pure helpers only (URL builders and
// response parsing); the fetching is in qldLive.ts. Official .qld.gov.au hosts only, no token, no bulk requests.
// Research and caveats: web-gis-qld-services-report.md (7 Dec 2026). Preliminary prospecting information only.

/**
 * LICENCE FLAG. The state aerial mosaic (Planet satellite parts "reproduced under licence") has no confirmed licence
 * for our use yet (check the QSpatial record). Set this to false to take the Queensland aerial and its labels out of
 * the app (and so out of a coworker build) in one place: `stateBasemaps()` drops them. The topo basemap is separate.
 * TODO(owner): confirm the licence, then delete this note or flip the flag.
 */
export const QLD_AERIAL_LICENCE_CONFIRMED = false;
/** Whether the Queensland aerial is offered at all. Kept on for the owner's own use until the licence check says no. */
export const QLD_AERIAL_ENABLED = true;

export const QLD_GIS = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services';
export const QLD_IMG = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services';

/** ArcGIS cache tiles are z/y/x (not z/x/y). */
export const QLD_AERIAL_TILES = `${QLD_IMG}/Basemaps/LatestStateProgram_AllUsers/ImageServer/tile/{z}/{y}/{x}`;
export const QLD_TOPO_TILES = `${QLD_GIS}/Basemaps/QldMap_Topo/MapServer/tile/{z}/{y}/{x}`;
/** Transparent road and place names, drawn over the aerial. */
export const QLD_LABEL_TILES = `${QLD_GIS}/Basemaps/QldImageryLabel/MapServer/tile/{z}/{y}/{x}`;
/** The services' own copyright lines. */
export const QLD_AERIAL_ATTRIBUTION =
  'Includes material © State of Queensland (Department of Natural Resources and Mines, Manufacturing and Regional and Rural Development); © Planet Labs Netherlands B.V. reproduced under licence from Planet and Geoplex, all rights reserved, 2026.';
export const QLD_TOPO_ATTRIBUTION = '© State of Queensland (Department of Natural Resources and Mines, Manufacturing and Regional and Rural Development) 2026';

const PARCEL_LAYER = `${QLD_GIS}/PlanningCadastre/LandParcelPropertyFramework/MapServer/4`;
const LOCATOR = `${QLD_GIS}/Location/QldLocator/GeocodeServer`;
const PARCEL_FIELDS = 'lot,plan,lotplan,tenure,lot_area,excl_area,locality,shire_name,parcel_typ,smis_map';

/** Below this zoom a click is not a property question, so no query is made. */
export const PARCEL_MIN_ZOOM = 10;

/** One point, WGS84, no geometry back (the live service only adds attributes to the offline outlines). */
export function parcelQueryUrl(lon: number, lat: number): string {
  const q = new URLSearchParams({
    geometry: `${round(lon)},${round(lat)}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: PARCEL_FIELDS,
    returnGeometry: 'false',
    f: 'json',
  });
  return `${PARCEL_LAYER}/query?${q.toString()}`;
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

export interface Parcel {
  lot: string;
  plan: string;
  lotplan: string;
  tenure: string;
  /** Lot area in square metres. */
  areaM2: number | null;
  locality: string;
  council: string;
  parcelType: string;
  /** The state's SmartMap page for the lot, only when it is an https .qld.gov.au link. */
  smartMapUrl: string | null;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Only an https link on a .qld.gov.au host is ever offered as a link. */
export function officialQldUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && /(^|\.)qld\.gov\.au$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The first parcel of a layer-4 query answer; null when no lot is at the point or the answer is an error. */
export function parseParcel(json: unknown): Parcel | null {
  const f = (json as { features?: { attributes?: Record<string, unknown> }[] } | null)?.features?.[0]?.attributes;
  if (!f) return null;
  const lot = text(f.lot);
  const plan = text(f.plan);
  const lotplan = text(f.lotplan) || `${lot}${plan}`;
  if (!lotplan) return null;
  const area = typeof f.lot_area === 'number' && Number.isFinite(f.lot_area) ? f.lot_area : null;
  return {
    lot,
    plan,
    lotplan,
    tenure: text(f.tenure),
    areaM2: area,
    locality: text(f.locality),
    council: text(f.shire_name),
    parcelType: text(f.parcel_typ),
    smartMapUrl: officialQldUrl(f.smis_map),
  };
}

/** "2,136 m²" up to 1 ha, otherwise hectares. */
export function formatParcelArea(m2: number | null): string {
  if (m2 === null) return '—';
  if (m2 < 10_000) return `${Math.round(m2).toLocaleString('en-AU')} m²`;
  return `${(m2 / 10_000).toLocaleString('en-AU', { maximumFractionDigits: 2 })} ha`;
}

export interface FieldRow {
  label: string;
  value: string;
}

export function parcelRows(p: Parcel): FieldRow[] {
  return [
    { label: 'Lot on plan', value: p.lotplan },
    { label: 'Tenure', value: p.tenure || '—' },
    { label: 'Area', value: formatParcelArea(p.areaM2) },
    { label: 'Locality', value: p.locality || '—' },
    { label: 'Council', value: p.council || '—' },
  ];
}

// ---- Search (QldLocator) ----

export function suggestUrl(textIn: string): string {
  return `${LOCATOR}/suggest?${new URLSearchParams({ text: textIn.trim(), maxSuggestions: '6', f: 'json' }).toString()}`;
}

/** magicKey comes from a suggestion; without one the text is searched as typed (Enter before a choice). */
export function candidatesUrl(textIn: string, magicKey?: string): string {
  const q = new URLSearchParams({ SingleLine: textIn.trim(), outSR: '4326', maxLocations: '5', f: 'json' });
  if (magicKey) q.set('magicKey', magicKey);
  return `${LOCATOR}/findAddressCandidates?${q.toString()}`;
}

export interface Suggestion {
  text: string;
  magicKey: string;
}

export function parseSuggestions(json: unknown): Suggestion[] {
  const list = (json as { suggestions?: { text?: unknown; magicKey?: unknown; isCollection?: unknown }[] } | null)?.suggestions;
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => typeof s.text === 'string' && typeof s.magicKey === 'string' && s.magicKey && s.isCollection !== true)
    .map((s) => ({ text: s.text as string, magicKey: s.magicKey as string }));
}

export interface Place {
  label: string;
  lon: number;
  lat: number;
}

/** Candidates inside Queensland's box only (a locator may answer far away for odd text), best first. */
export function parseCandidates(json: unknown): Place[] {
  const list = (json as { candidates?: { address?: unknown; location?: { x?: unknown; y?: unknown }; score?: unknown }[] } | null)?.candidates;
  if (!Array.isArray(list)) return [];
  const out: Place[] = [];
  for (const c of list) {
    const { x, y } = c.location ?? {};
    if (typeof c.address !== 'string' || typeof x !== 'number' || typeof y !== 'number') continue;
    if (x < 137 || x > 155 || y < -30 || y > -9) continue;
    out.push({ label: c.address, lon: x, lat: y });
  }
  return out;
}

// ---- Planning link-outs ----

/** The state's SPP / SARA mapping viewer. Only `type=spp` is verified; no other parameter is added. */
export const STATE_PLANNING_MAP_URL = 'https://planning.dsdmip.qld.gov.au/maps?type=spp';
export const STATE_PLANNING_MAP_LABEL = 'Open in State planning map';
/**
 * No single official list of council planning schemes could be verified (planning.qld.gov.au refused an automated
 * read), so there is no council link, only this plain note naming the council.
 */
export const councilSchemeNote = (council: string): string =>
  council
    ? `Zoning and overlays come from the ${council} planning scheme: find it on the council's website.`
    : "Zoning and overlays come from the local council's planning scheme: find it on the council's website.";
/** Queensland Globe: no verified deep link, so the plain Globe page and a hint to paste the lot on plan. */
export const QLD_GLOBE_URL = 'https://qldglobe.information.qld.gov.au/';

// ---- The property card (model; the DOM is built in parcelCard.ts) ----

export interface ParcelCardModel {
  title: string;
  /** Plain message when there is no table (no lot here, or the service did not answer). */
  message?: string;
  rows: FieldRow[];
  links: { label: string; url: string }[];
  /** What to tell the user about zoning (plain words, no link). */
  planningNote?: string;
  /** Lot on plan to copy into the Queensland Globe's search box. */
  globeHint?: string;
}

export function parcelCardModel(answer: { status: 'found'; parcel: Parcel } | { status: 'none' } | { status: 'unavailable' }): ParcelCardModel {
  if (answer.status === 'unavailable') {
    return { title: 'Property (Queensland)', message: 'The Queensland parcel service did not answer, so no live details are shown. The map itself still works. Try clicking again in a moment.', rows: [], links: [] };
  }
  if (answer.status === 'none') {
    return { title: 'Property (Queensland)', message: 'No lot found at this spot (road, water or outside the parcel map).', rows: [], links: [] };
  }
  const p = answer.parcel;
  const links = [{ label: STATE_PLANNING_MAP_LABEL, url: STATE_PLANNING_MAP_URL }];
  if (p.smartMapUrl) links.unshift({ label: 'SmartMap', url: p.smartMapUrl });
  return {
    title: `Lot ${p.lotplan}`,
    rows: parcelRows(p),
    links,
    planningNote: councilSchemeNote(p.council),
    globeHint: p.lotplan,
  };
}
