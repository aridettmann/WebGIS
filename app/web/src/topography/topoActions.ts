// The Topography section's state (owner, 24 Nov 2026): the AOI's ground heights (POST /api/terrain/grid, the same
// 25 m grid as terrain screening), its contour lines and lowest / highest ground, the 3D view switch, and "View from
// here": a clicked point and which turbines can be seen from it. Nothing here is saved; the turbines and their
// size are the Turbines section's. Ground only (no trees or buildings). Preliminary prospecting information only.
import { accionaShown, shownView } from '../turbines/shownLayout';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { create } from 'zustand';
import { ApiFailure, errorText } from '../api';
import { terrainGrid } from '../terrainGrid';
import { fromMga, toMga } from '@webgis/geometry/land';
import { coarsened, contourInterval, contourLines, groundAt, groundRange, insideMask, slopeDegrees, smoothed, type GridLike } from '@webgis/geometry/topography';
import { HEIGHT_RAMP, SLOPE_RAMP, SLOPE_TOP_DEG, heatCorners, heatPixels, pixelsUrl } from './heatImage';
import { countSights, sightOf, EYE_HEIGHT_M, type Sight, type SightResult } from '@webgis/geometry/viewshed';
import { DEFAULT_TURBINE, normaliseTurbineSettings, normaliseTurbines, type StoredTurbine, type TurbineModel, type WindSetting } from '@webgis/geometry/turbines';
import { sectionsOf, useStore, type OpenAoi } from '../state/store';
import { eyeHeightM, useStreetLens } from './streetLens';
import { dwellingActions } from '../dwellings/dwellingActions';
import { useTurbineUi } from '../turbines/turbineUi';

/** Legend rows: the two heat maps (one at a time), the contours, the view from a point, street photos and the turbines' spacing ellipses. */
export type TopoRow = 'height' | 'slope' | 'contours' | 'sight' | 'photos' | 'ellipses';
const HEATS: TopoRow[] = ['height', 'slope'];

export interface TopoSight extends SightResult {
  id: string;
  lon: number;
  lat: number;
}

export interface TopoState {
  aoiId: string | null;
  boundary: Polygon | MultiPolygon | null;
  status: 'idle' | 'loading' | 'ready' | 'none' | 'error';
  message: string | null;
  grid: GridLike | null;
  /** Contour interval chosen by hand (null = worked out from the relief). */
  intervalSet: number | null;
  interval: number;
  contours: FeatureCollection;
  range: { min: number; max: number } | null;
  /** The steepest ground inside the AOI (degrees). */
  steepest: number | null;
  /** The heat map pictures (PNG data URLs) and where they lie. */
  heat: { corners: [number, number][]; height: string | null; slope: string | null } | null;
  hidden: TopoRow[];
  view3d: boolean;
  /** `eyeM`: the eye height the sight lines were worked out for (1.7 m, 2.5 m with the Street View lens). */
  viewpoint: { lon: number; lat: number; groundM: number | null; eyeM?: number } | null;
  sights: TopoSight[] | null;
  sightStatus: 'idle' | 'working' | 'ready' | 'error';
  /** Goes up when "Look from here" asks the map to put the camera at the viewpoint. */
  look: number;
  /** A turn of the 3D view asked for by the section's buttons (`n` goes up with each press). */
  turn: { deg: number; n: number };
  /** Goes up when "Down to eye level" asks the map to put the camera 1.7 m above the ground. */
  eye: number;
  /** Goes up when "Back up in the air" asks the map to leave eye level. */
  rise: number;
}

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

export const useTopo = create<TopoState>(() => ({
  aoiId: null,
  boundary: null,
  status: 'idle',
  message: null,
  grid: null,
  intervalSet: null,
  interval: 10,
  contours: empty(),
  range: null,
  steepest: null,
  heat: null,
  // The height heat map shows first; steepness and contours are a tick away (owner, 26 Nov 2026).
  // Street photos too: nothing is asked of Mapillary until they are ticked. The spacing ellipses are off at first.
  hidden: ['slope', 'contours', 'photos', 'ellipses'],
  view3d: false,
  viewpoint: null,
  sights: null,
  sightStatus: 'idle',
  look: 0,
  turn: { deg: 0, n: 0 },
  eye: 0,
  rise: 0,
}));
const set = useTopo.setState;
const get = useTopo.getState;

const fromB64 = (s: string): Float32Array => {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
};

const fetchGrid = async (boundary: Polygon | MultiPolygon): Promise<GridLike> => {
  // Shared with the Turbines section (the same AOI boundary: one request).
  const r = await terrainGrid(boundary);
  return { x0: r.x0, y0: r.y0, step: r.step, cols: r.cols, rows: r.rows, z: fromB64(r.z) };
};

const ringsOf = (b: Polygon | MultiPolygon): number[][][] => (b.type === 'Polygon' ? b.coordinates : b.coordinates.flat());
const mgaRings = (b: Polygon | MultiPolygon): number[][][] => ringsOf(b).map((ring) => ring.map(([lon, lat]) => toMga(lon!, lat!)));

/** At most this many grid cells go into the contours (the grid is merged into blocks above it). */
const CONTOUR_CELLS = 400_000;

/** Contours as lon/lat lines (`level`, `index`). */
function contourCollection(grid: GridLike, interval: number): FeatureCollection {
  const g = coarsened(grid, CONTOUR_CELLS);
  const features: Feature[] = contourLines(g, interval, smoothed(g)).map((l) => ({
    type: 'Feature',
    properties: { level: l.level, index: l.index },
    geometry: { type: 'LineString', coordinates: l.points.map(([x, y]) => fromMga(x, y).map((v) => +v.toFixed(7))) },
  }));
  return { type: 'FeatureCollection', features };
}

/** Contours are worked out only while they are shown. */
let contoursOf: { grid: GridLike; interval: number } | null = null;
function redoContours(): void {
  const s = get();
  if (!s.grid) return;
  const interval = s.intervalSet ?? (s.range ? contourInterval(s.range.max - s.range.min) : 10);
  if (interval !== s.interval) set({ interval });
  if (s.hidden.includes('contours') || (contoursOf?.grid === s.grid && contoursOf.interval === interval)) return;
  contoursOf = { grid: s.grid, interval };
  set({ contours: contourCollection(s.grid, interval) });
}

/** The heat maps of the AOI's ground: height between its lowest and highest, and steepness. */
function heatOf(grid: GridLike, mask: Uint8Array, range: { min: number; max: number } | null): { heat: TopoState['heat']; steepest: number | null } {
  const slope = slopeDegrees(grid);
  let steepest = -Infinity;
  for (let i = 0; i < mask.length; i++) if (mask[i] && slope[i]! > steepest) steepest = slope[i]!;
  if (!range) return { heat: null, steepest: null };
  const picture = (values: Float32Array, ramp: readonly string[], lo: number, hi: number, stepped: boolean): string | null =>
    pixelsUrl(heatPixels(values, mask, grid.cols, grid.rows, ramp, lo, hi, stepped), grid.cols, grid.rows);
  return {
    heat: { corners: heatCorners(grid), height: picture(grid.z, HEIGHT_RAMP, range.min, range.max, true), slope: picture(slope, SLOPE_RAMP, 0, SLOPE_TOP_DEG, false) },
    steepest: Number.isFinite(steepest) ? steepest : null,
  };
}

type StoreState = ReturnType<typeof useStore.getState>;

/** Whether Topography shows the turbines' spacing ellipses (its legend row ticked; flat map or 3D). */
export const topoEllipses = (s: StoreState, t: Pick<TopoState, 'hidden'>): boolean => !s.editor && sectionsOf(s.openAoi).includes('topography') && !t.hidden.includes('ellipses');

/** The open AOI's turbines (the Turbines section's working copy when it has one, else the saved version). */
export function aoiTurbines(s = useStore.getState()): { turbines: StoredTurbine[]; model: TurbineModel; windFromDeg: number; wind: WindSetting; defaultSize: boolean } | null {
  const open = s.openAoi;
  if (!open?.version) return null;
  const raw = (open.version as { settings?: { turbine?: { hubM?: unknown; rotorM?: unknown } } }).settings?.turbine;
  const tv = s.turbines && s.turbines.aoiId === open.id && s.turbines.variationId === open.variationId ? shownView(s.turbines) : null;
  const settings = tv?.settings ?? normaliseTurbineSettings((open.version as { settings?: unknown }).settings);
  // "Stated" = saved with the AOI, or changed in Turbines since; otherwise the app's default machine is used.
  const typed = (typeof raw?.hubM === 'number' && typeof raw?.rotorM === 'number') || settings.turbine.hubM !== DEFAULT_TURBINE.hubM || settings.turbine.rotorM !== DEFAULT_TURBINE.rotorM;
  return {
    turbines: tv?.turbines ?? normaliseTurbines((open.version as { turbines?: unknown }).turbines),
    model: settings.turbine,
    windFromDeg: settings.wind.fromDeg,
    wind: settings.wind,
    defaultSize: accionaShown(tv) ? !accionaShown(tv)!.layout.sizeKnown : !typed,
  };
}

let token = 0;

/** Follows the open AOI: loads its ground heights while the section is on (called by the map on every store change). */
export function followAoi(open: OpenAoi | null): void {
  const on = !!open && sectionsOf(open).includes('topography');
  const boundary = open?.version?.derived?.boundary ?? null;
  const s = get();
  if (!open || open.id !== s.aoiId) {
    // Another AOI (or none): start again; the 3D view ends.
    token++;
    set({ aoiId: open?.id ?? null, boundary: null, status: 'idle', message: null, grid: null, contours: empty(), range: null, steepest: null, heat: null, view3d: false, viewpoint: null, sights: null, sightStatus: 'idle' });
  }
  if (!on) {
    if (get().view3d) set({ view3d: false });
    return;
  }
  // Every save brings a new boundary object: only a different outline loads the ground again.
  if (!boundary || boundary === get().boundary || (get().boundary && JSON.stringify(boundary) === JSON.stringify(get().boundary))) return;
  const mine = ++token;
  set({ boundary, status: 'loading', message: null });
  fetchGrid(boundary)
    .then((grid) => {
      if (mine !== token) return;
      const mask = insideMask(grid, mgaRings(boundary));
      const r = groundRange(grid, mgaRings(boundary), mask);
      const range = r ? { min: r.min, max: r.max } : null;
      set({ grid, status: 'ready', range, ...heatOf(grid, mask, range) });
      redoContours();
      if (get().viewpoint) void topoActions.viewFrom(get().viewpoint!.lon, get().viewpoint!.lat);
    })
    .catch((error: unknown) => {
      if (mine !== token) return;
      const none = error instanceof ApiFailure && error.code === 'no-elevation';
      set({ status: none ? 'none' : 'error', message: none ? 'Ground heights are not on this computer yet.' : `Ground heights could not be loaded: ${errorText(error)}` });
    });
}

/** Does the grid reach every point (with a 100 m margin)? */
function covers(g: GridLike, pts: readonly [number, number][]): boolean {
  const m = 100;
  return pts.every(([x, y]) => x >= g.x0 + m && y >= g.y0 + m && x <= g.x0 + (g.cols - 1) * g.step - m && y <= g.y0 + (g.rows - 1) * g.step - m);
}

let sightGrid: GridLike | null = null;
let sightToken = 0;

export const topoActions = {
  toggleRow(row: TopoRow): void {
    const h = get().hidden;
    const showing = h.includes(row);
    let hidden = showing ? h.filter((r) => r !== row) : [...h, row];
    // One heat map at a time: showing one hides the other.
    if (showing && HEATS.includes(row)) hidden = [...new Set([...hidden, ...HEATS.filter((x) => x !== row)])];
    set({ hidden });
    if (row === 'contours') redoContours();
  },

  setInterval(m: number | null): void {
    set({ intervalSet: m });
    redoContours();
  },

  set3d(on: boolean): void {
    set({ view3d: on });
  },

  /**
   * "Edit turbines" (owner, 30 Nov 2026): the Turbines section to the front, where turbines are edited. From the 3D
   * view its own 3D view opens at the same camera (it takes the shared 3D view over: turbine3dMap.ts); else the flat map.
   */
  editTurbines(): void {
    const in3d = get().view3d;
    dwellingActions.showSection('turbines');
    if (in3d) useTurbineUi.setState({ view3d: true });
  },

  /** The 3D camera down to eye level where it is. */
  eyeLevel(): void {
    set({ eye: get().eye + 1 });
  },

  /** From eye level back up in the air. */
  riseUp(): void {
    set({ rise: get().rise + 1 });
  },

  /** Turns the 3D view (degrees; positive clockwise). */
  turn(deg: number): void {
    set({ turn: { deg, n: get().turn.n + 1 } });
  },

  /** "View from here": which turbines the ground hides from a person standing at the point. */
  async viewFrom(lon: number, lat: number): Promise<void> {
    const t = aoiTurbines();
    const mine = ++sightToken;
    // The eye height in use: the sight lines from 2.5 m with the Street View lens on, as the 3D eye (owner QA, 30 Nov 2026).
    const eyeM = eyeHeightM();
    set({ viewpoint: { lon, lat, groundM: null, eyeM }, sightStatus: 'working', hidden: get().hidden.filter((r) => r !== 'sight') });
    const eye = toMga(lon, lat);
    const targets = (t?.turbines ?? []).map((x) => ({ ...x, xy: toMga(x.lon, x.lat) }));
    const pts: [number, number][] = [eye, ...targets.map((x) => x.xy)];
    let g = get().grid && covers(get().grid!, pts) ? get().grid! : sightGrid && covers(sightGrid, pts) ? sightGrid : null;
    try {
      if (!g) {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const box = [Math.min(...xs) - 200, Math.min(...ys) - 200, Math.max(...xs) + 200, Math.max(...ys) + 200] as const;
        const ring = [fromMga(box[0], box[1]), fromMga(box[2], box[1]), fromMga(box[2], box[3]), fromMga(box[0], box[3]), fromMga(box[0], box[1])];
        g = sightGrid = await fetchGrid({ type: 'Polygon', coordinates: [ring] });
        if (mine !== sightToken) return;
      }
      const grid = g;
      const ground = (x: number, y: number): number => groundAt(grid, x, y);
      const gEye = ground(eye[0], eye[1]);
      const sights: TopoSight[] = targets
        .map((x) => ({ id: x.id, lon: x.lon, lat: x.lat, ...sightOf(ground, eye[0], eye[1], { x: x.xy[0], y: x.xy[1], hubM: t!.model.hubM, rotorM: t!.model.rotorM }, grid.step / 2, eyeM) }))
        .sort((a, b) => a.distanceM - b.distanceM);
      set({ viewpoint: { lon, lat, groundM: Number.isFinite(gEye) ? gEye : null, eyeM }, sights, sightStatus: 'ready' });
    } catch (error) {
      if (mine !== sightToken) return;
      set({ sightStatus: 'error', message: `Ground heights could not be loaded: ${errorText(error)}` });
    }
  },

  clearView(): void {
    sightToken++;
    set({ viewpoint: null, sights: null, sightStatus: 'idle' });
  },

  /** Puts the 3D camera at the viewpoint, eye height, looking at the middle of the turbines. */
  lookFromHere(): void {
    set({ view3d: true, look: get().look + 1 });
  },
};

// The Street View lens ticked or unticked: the view from the point worked out again at the new eye height.
useStreetLens.subscribe((l, prev) => {
  const vp = get().viewpoint;
  if (l.on !== prev.on && vp && (vp.eyeM ?? EYE_HEIGHT_M) !== eyeHeightM(l.on)) void topoActions.viewFrom(vp.lon, vp.lat);
});

export const sightCounts = (s: readonly { sight: Sight }[] | null) => countSights(s ?? []);
export { EYE_HEIGHT_M };
