// How much detail the 3D view loads (owner, 30 Nov 2026: "the map detail is quite bad. but I also don't want to crash
// the page"; "only load what I am looking at"). Two parts:
//
//   - Where the map's middle sits. MapLibre picks each tile's detail from its distance AND from how far the camera is
//     above the map's middle: the lower that height, the faster detail falls away with distance. view3d's own camera
//     (wheel, swinging round, eye level) used to put the middle 100 m along the line of sight, in the air, so MapLibre
//     thought the camera was only ~35 m up (at 70° tilt) and loaded the middle and far distance 2 to 3 zoom levels
//     coarser: "it only loads what is under me". The middle now goes where the line of sight meets the ground (what
//     the screen's middle shows), as MapLibre's own camera has it.
//   - The imagery's and ground heights' tile level of detail (MapLibre's setSourceTileLodParams), in 3D only: Normal
//     sharper in the middle and far distance than MapLibre's own, High one zoom level finer than MapLibre's own
//     everywhere (near ground too: sharper on high-resolution screens); neither ever more than that one level finer. The tiles that drape imagery over the ground keep MapLibre's own level of detail
//     (there is no setting) and hold imagery only up to that one level finer, so loading more is wasted; uncapped, a
//     level view at eye height asked for 2,500 imagery tiles and a minute of work (measured on a test AOI).
//     Back to MapLibre's own when the 3D view ends.
import type { CalculateTileZoomFunction, Map as MapLibreMap } from 'maplibre-gl';
import { create } from 'zustand';

export type Detail3d = 'normal' | 'high';

/**
 * setSourceTileLodParams' two numbers (fewer zoom levels on screen keeps detail further out; the ratio caps the tiles),
 * and optionally whole zoom levels added to that choice everywhere.
 */
export interface Lod {
  maxZoomLevelsOnScreen: number;
  tileCountMaxMinRatio: number;
  plusLevels?: number;
}

/** MapLibre's own (covering_tiles.ts), put back when the 3D view ends. */
export const MAPLIBRE_LOD: Lod = { maxZoomLevelsOnScreen: 9.314, tileCountMaxMinRatio: 3 };

/** Measured on a test AOI tilted 70° and at eye level (30 Nov 2026). */
export const DETAIL_LOD: Record<Detail3d, Lod> = {
  normal: { maxZoomLevelsOnScreen: 7, tileCountMaxMinRatio: 3 },
  high: { maxZoomLevelsOnScreen: 9.314, tileCountMaxMinRatio: 3, plusLevels: 1 },
};

/** No imagery tile is asked for more than this many zoom levels finer than MapLibre's own choice (see above). */
export const MAX_EXTRA_LEVELS = 1;

/** A source's tile zoom: `wanted` plus `plus`, but never more than MAX_EXTRA_LEVELS finer than MapLibre's own (`own`). */
export const cappedTileZoom =
  (own: CalculateTileZoomFunction, wanted: CalculateTileZoomFunction, plus = 0): CalculateTileZoomFunction =>
  (...a) =>
    Math.min(wanted(...a) + plus, own(...a) + MAX_EXTRA_LEVELS);

/**
 * The least height MapLibre is told the camera stands above the map's middle (metres), so that a low camera looking
 * level does not have the land ahead loaded as if seen from a few metres up.
 */
export const LOD_HEIGHT_FLOOR_M = 40;

/** The middle is never nearer than this along the line of sight (closer would ask for a zoom past the map's limit). */
export const SIGHT_MIN_M = 100;
/** Nor further than this (looking at the sky, or level over flat land). */
export const SIGHT_MAX_M = 15_000;

const STORE_KEY = 'webgis.view3dDetail';
const saved = (): Detail3d => {
  try {
    return localStorage.getItem(STORE_KEY) === 'high' ? 'high' : 'normal';
  } catch {
    return 'normal';
  }
};

/** The 3D view's detail setting (this browser's own choice; Normal unless High was picked). */
export const useDetail3d = create<{ level: Detail3d }>(() => ({ level: saved() }));

export function setDetail3d(level: Detail3d): void {
  try {
    localStorage.setItem(STORE_KEY, level);
  } catch {
    // private window or blocked storage: the choice lasts until the page is closed
  }
  useDetail3d.setState({ level });
}

type Elevation = (lngLat: [number, number]) => number | null;

/**
 * How far along the line of sight (metres) the ground is met, from a camera at `lngLat`, `alt` m above sea level,
 * turned `bearingDeg` and tilted `pitchDeg` (0: straight down); null when not within `maxM` (sky, or ground not loaded).
 */
export function groundAlongSight(elevation: Elevation, lngLat: [number, number], alt: number, bearingDeg: number, pitchDeg: number, maxM = SIGHT_MAX_M): number | null {
  const rad = Math.PI / 180;
  const p = pitchDeg * rad;
  const b = bearingDeg * rad;
  const k = 111_320 * Math.cos(lngLat[1] * rad);
  const at = (d: number): [number, number] => [lngLat[0] + (d * Math.sin(p) * Math.sin(b)) / k, lngLat[1] + (d * Math.sin(p) * Math.cos(b)) / 111_320];
  const above = (d: number): number | null => {
    const g = elevation(at(d));
    return g === null || !Number.isFinite(g) ? null : alt - d * Math.cos(p) - g;
  };
  // Steps growing with the distance (about 3 %): a couple of hundred looks out to 15 km.
  let prev = 0;
  let d = 10;
  while (d <= maxM) {
    const h = above(d);
    if (h !== null && h <= 0) {
      // the ground is met between prev and d: halve the gap a few times
      let lo = prev;
      let hi = d;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        const hm = above(mid);
        if (hm !== null && hm <= 0) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    prev = d;
    d = d * 1.03 + 10;
  }
  return null;
}

/**
 * MapLibre draws nothing nearer than 1/75 of the distance to the map's middle, and lifts the camera when the ground
 * reaches into that: with the middle kilometres ahead at eye height it rose from 1.7 m to 15 m (measured, 30 Nov 2026).
 * So the middle stays within this many times the camera's height above the ground (near limit at 1.6 x that height).
 */
export const SIGHT_PER_HEIGHT = 120;

/**
 * Where view3d puts the map's middle along the line of sight (metres from the camera): where the line meets the ground,
 * but at least far enough that the camera stands `floorM` above the middle; no further than SIGHT_PER_HEIGHT times
 * the camera's height above the ground (`aboveGroundM`; null: not known, 100 m), within SIGHT_MIN_M..SIGHT_MAX_M.
 */
export function sightCentreM(groundM: number | null, pitchDeg: number, floorM: number, aboveGroundM: number | null): number {
  const cos = Math.cos((pitchDeg * Math.PI) / 180);
  const forFloor = cos > 1e-6 ? floorM / cos : SIGHT_MAX_M;
  // The ground under the camera not known (not loaded yet): 100 m ahead, as before.
  const nearLimit = aboveGroundM !== null && Number.isFinite(aboveGroundM) ? Math.max(0, aboveGroundM) * SIGHT_PER_HEIGHT : SIGHT_MIN_M;
  const want = Math.min(Math.max(groundM ?? SIGHT_MAX_M, forFloor), nearLimit);
  return Math.max(SIGHT_MIN_M, Math.min(SIGHT_MAX_M, want));
}

/** The raster imagery and ground-height sources: those whose level of detail the 3D view sets. */
function rasterSources(map: MapLibreMap): string[] {
  const out: string[] = [];
  for (const [id, spec] of Object.entries(map.getStyle()?.sources ?? {})) if (spec.type === 'raster' || spec.type === 'raster-dem') out.push(id);
  return out;
}

/** Sets the sources' level of detail; anything but MapLibre's own is capped by cappedTileZoom. */
function applyLod(map: MapLibreMap, ids: readonly string[], lod: Lod): void {
  for (const id of ids) {
    const source = map.getSource(id);
    if (!source) continue;
    map.setSourceTileLodParams(MAPLIBRE_LOD.maxZoomLevelsOnScreen, MAPLIBRE_LOD.tileCountMaxMinRatio, id);
    const own = source.calculateTileZoom;
    if (lod === MAPLIBRE_LOD || !own) continue;
    map.setSourceTileLodParams(lod.maxZoomLevelsOnScreen, lod.tileCountMaxMinRatio, id);
    const wanted = source.calculateTileZoom;
    if (wanted) source.calculateTileZoom = cappedTileZoom(own, wanted, lod.plusLevels ?? 0);
  }
}

/**
 * The 3D view's level of detail on (the setting chosen, and again when it changes or imagery is added, e.g. another
 * basemap). Returns the undo: MapLibre's own level of detail on those sources again.
 */
export function detailOn(map: MapLibreMap): () => void {
  const done = new Set<string>();
  const apply = (): void => {
    const ids = rasterSources(map);
    applyLod(map, ids, DETAIL_LOD[useDetail3d.getState().level]);
    for (const id of ids) done.add(id);
    map.triggerRepaint();
  };
  // A source added while in 3D (another basemap, the heat map) is set when it first reports in.
  const added = (e: { sourceId?: string; sourceDataType?: string }): void => {
    if (e.sourceDataType !== 'metadata' || !e.sourceId || done.has(e.sourceId)) return;
    const spec = map.getStyle()?.sources?.[e.sourceId];
    if (spec?.type !== 'raster' && spec?.type !== 'raster-dem') return;
    applyLod(map, [e.sourceId], DETAIL_LOD[useDetail3d.getState().level]);
    done.add(e.sourceId);
  };
  apply();
  map.on('sourcedata', added);
  const unsub = useDetail3d.subscribe((s, prev) => {
    if (s.level !== prev.level) apply();
  });
  return () => {
    unsub();
    map.off('sourcedata', added);
    applyLod(map, [...done], MAPLIBRE_LOD);
  };
}

