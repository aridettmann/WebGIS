// Basemap choices. Imagery past `maxzoom` is over-zoomed (stretched), never left blank.
// Imagery is streamed from the chosen provider; "Plain" needs no outside service.
import { currentState, type StateInfo } from '../state/states';

export interface Basemap {
  id: string;
  name: string;
  /** XYZ tile URL template; absent for a plain background. */
  tiles?: string;
  /** Added to the URL on high-resolution screens, for providers that offer double-density tiles. */
  retinaSuffix?: string;
  maxzoom?: number;
  attribution?: string;
  /** Slide pictures: imagery without labels (drawn from closer-in tiles) and labels at their normal size, when separate. */
  capture?: { imagery: string; labels: string };
}

export const BASEMAPS: readonly Basemap[] = [
  {
    // Owner's choice (19 Nov 2026): the same public Google hybrid tiles the old app used.
    // These URLs are outside Google's licensed Maps API, so swap this entry for a licensed
    // source before the app is shared outside the team or sold. Streamed only: the browser's
    // normal cache applies, and nothing is saved in bulk.
    id: 'google-hybrid',
    name: 'Satellite (Google)',
    tiles: 'https://mt1.google.com/vt/lyrs=y&hl=en&x={x}&y={y}&z={z}',
    retinaSuffix: '&scale=2',
    maxzoom: 20,
    attribution: 'Imagery © Google',
    capture: { imagery: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}&scale=2', labels: 'https://mt1.google.com/vt/lyrs=h&hl=en&x={x}&y={y}&z={z}&scale=2' },
  },
  { id: 'plain', name: 'Plain' },
  {
    // Licensed service (see the WMTS capabilities' AccessConstraints): confirm the licence before relying on it.
    id: 'vicmap-aerial',
    name: 'Aerial (Vicmap)',
    tiles: 'https://base.maps.vic.gov.au/wmts/AERIAL_WM_256/EPSG:3857:256/{z}/{x}/{y}.png',
    maxzoom: 20,
    attribution: 'Vicmap Basemap © State of Victoria',
  },
  {
    id: 'esri-imagery',
    name: 'Aerial (Esri)',
    tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    // Rural Victoria shows "map data not yet available" placeholders at 19.
    maxzoom: 18,
    attribution: 'Esri, Maxar, Earthstar Geographics',
  },
];

export const DEFAULT_BASEMAP_ID = 'google-hybrid';

/** The basemaps this state offers (catalog/states.json), in the order above: Vicmap aerial is Victoria's only. */
export const stateBasemaps = (state: StateInfo = currentState()): Basemap[] => BASEMAPS.filter((b) => state.basemaps.includes(b.id));

export const basemapById = (id: string | undefined): Basemap => {
  const offered = stateBasemaps();
  return offered.find((b) => b.id === id) ?? offered.find((b) => b.id === DEFAULT_BASEMAP_ID) ?? offered[0] ?? BASEMAPS[0]!;
};
