// The map's 3D view, reusable by any section (Topography now; Airports' runway surfaces later): the ground raised
// from the local elevation file (GET /api/terrain/dem/{z}/{x}/{y}, no outside service) under whatever imagery the map
// shows, the map tilted, turning and tilting with the middle or right mouse button (or Ctrl + drag), the compass and
// turnView (the section's turn buttons), and
// upright 3D shapes ("extrusions", @webgis/geometry/turbine3d) drawn at their true heights above the ground.
//
//   show3d(map)                 terrain on, tilted; nothing else changes
//   set3dShapes(map, key, shapes)  one named set of shapes (each caller its own key; [] removes them)
//   lookFrom(map, eye, eyeAlt, target, targetAlt)  camera at a point (heights in m above sea level)
//   turnView(map, deg)          turn the view (positive: clockwise, the ground seems to turn left)
//   eyeLevel(map)               the camera straight down to 1.7 m above the ground where it is, looking level
//   cameraAt(map)               where the camera is (lon/lat and metres above sea level)
//   hide3d(map)                 back to the flat, north-up map; every shape set removed
//
// Ground only (trees and buildings are not in the elevations). Preliminary prospecting information only.
import { NavigationControl, LngLat, type FillExtrusionLayerSpecification, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { create } from 'zustand';
import type { Extrusion } from '@webgis/geometry/turbine3d';
import { LOD_HEIGHT_FLOOR_M, detailOn, groundAlongSight, sightCentreM } from './view3dDetail';

export const DEM_SOURCE = 'topo-3d-ground';
const SHAPES = 'topo-3d-shapes';
/** The 3D shapes' solid layer (others draw under it to stay behind the turbines). */
export const SHAPES_SOLID = `${SHAPES}::solid`;
/** Colours of the parts (white turbines with a light grey tower, as they stand in the landscape). */
export const PART_COLORS: Record<Extrusion['part'], string> = { tower: '#e9ecef', nacelle: '#f8f9fa', blade: '#ffffff', solid: '#ced4da', glass: '#74c0fc' };

interface State {
  /** Who has the 3D view on (Topography, Airports): it ends when the last lets go. */
  holders: Set<string>;
  sets: Map<string, Extrusion[]>;
  compass: NavigationControl | null;
  before: { pitch: number; bearing: number; maxPitch: number } & FlatView;
  /** The view up in the air just before going down to eye level (cleared by "Back up"): where the flat map goes back to. */
  beforeEye: FlatView | null;
  /** Removes the middle-button turning and the eye's watch. */
  unMiddle: () => void;
  /** MapLibre's own tile level of detail again (view3dDetail). */
  unDetail: () => void;
  /**
   * Where the camera stands after "Down to eye level" or "Look from here" (until the map is moved by hand): turning
   * keeps it there. Worked out again for every turn it drifted on steep ground (a hilly test AOI, 26 Nov 2026).
   */
  eye: { lngLat: [number, number]; aboveGroundM: number; alt: number } | null;
}
const states = new WeakMap<MapLibreMap, State>();

/** A flat map's middle and zoom. */
export interface FlatView {
  center: [number, number];
  zoom: number;
}

/**
 * Where "Back to the flat map" lands. From eye level the camera sits at about zoom 19 over a spot 100 m ahead, which
 * left the flat map at a single house (owner QA, 30 Nov 2026): back to the view in the air just before going down.
 * Otherwise where the 3D view was, unless it had flown in closer than both zoom 16 and the view it started from:
 * then that starting zoom again.
 */
export function flatViewAfter3d(now: FlatView, before: FlatView, beforeEye: FlatView | null): FlatView {
  if (beforeEye) return beforeEye;
  if (now.zoom > Math.max(before.zoom, 16)) return { center: now.center, zoom: before.zoom };
  return now;
}

const flatViewOf = (map: MapLibreMap): FlatView => ({ center: map.getCenter().toArray() as [number, number], zoom: map.getZoom() });

/** Whether the camera stands at eye level (the section shows "Back up" and how to look round). */
export const useEyeMode = create<{ at: boolean }>(() => ({ at: false }));

/**
 * Standing at eye level or not. At eye level dragging the map would grab ground kilometres away near the horizon and
 * fling the view there (owner, 26 Nov 2026), so the map's own dragging, wheel zoom and keys are off: a
 * drag looks round (as in Street View) and the wheel walks forward or back. Back up in the air puts them on again.
 */
function setEye(map: MapLibreMap, st: State, eye: State['eye']): void {
  const was = !!st.eye;
  if (!was && eye && !st.beforeEye) st.beforeEye = flatViewOf(map);
  st.eye = eye;
  useEyeMode.setState({ at: !!eye });
  if (was === !!eye) return;
  for (const h of [map.dragPan, map.scrollZoom, map.keyboard, map.doubleClickZoom]) {
    if (eye) h.disable();
    else h.enable();
  }
}

export const is3d = (map: MapLibreMap): boolean => states.has(map);

/** Where the camera stands at eye level (null up in the air): the Street View lens keeps it there (streetLensMap.ts). */
export const eyeAt = (map: MapLibreMap): Readonly<{ lngLat: [number, number]; aboveGroundM: number; alt: number }> | null => states.get(map)?.eye ?? null;

/** Something under the mouse that a section drags itself (a turbine): the 3D view leaves that press alone. */
const grabTests = new WeakMap<MapLibreMap, (x: number, y: number) => boolean>();
export function set3dGrabTest(map: MapLibreMap, test: ((x: number, y: number) => boolean) | null): void {
  if (test) grabTests.set(map, test);
  else grabTests.delete(map);
}

/** The 3D shapes' layers (for finding which object is under the mouse). */
export const SHAPE_LAYERS = [`${SHAPES}::solid`, `${SHAPES}::glass`];

function shapesCollection(sets: Map<string, Extrusion[]>): FeatureCollection {
  const features: FeatureCollection['features'] = [];
  for (const shapes of sets.values())
    for (const s of shapes)
      features.push({
        type: 'Feature',
        properties: { base: s.baseM, top: s.topM, color: s.color ?? PART_COLORS[s.part], glass: s.part === 'glass', id: s.id ?? '' },
        geometry: { type: 'Polygon', coordinates: [s.ring] },
      });
  return { type: 'FeatureCollection', features };
}

const layer = (id: string, glass: boolean): FillExtrusionLayerSpecification => ({
  id,
  type: 'fill-extrusion',
  source: SHAPES,
  filter: ['==', ['get', 'glass'], glass],
  paint: {
    'fill-extrusion-color': ['get', 'color'],
    'fill-extrusion-base': ['get', 'base'],
    'fill-extrusion-height': ['get', 'top'],
    'fill-extrusion-opacity': glass ? 0.45 : 1,
    'fill-extrusion-vertical-gradient': true,
  },
});

/** Turns the 3D view on (the ground raised, the map tilted towards the north-east of the current view). */
export function show3d(map: MapLibreMap, who = 'topography'): void {
  const had = states.get(map);
  if (had) {
    had.holders.add(who);
    return;
  }
  const st: State = { holders: new Set([who]), sets: new Map(), compass: null, before: { pitch: map.getPitch(), bearing: map.getBearing(), maxPitch: map.getMaxPitch(), ...flatViewOf(map) }, beforeEye: null, unMiddle: () => undefined, unDetail: () => undefined, eye: null };
  states.set(map, st);
  const unTurn = pointerControls(map);
  // Moving the map by hand some other way (events from the user carry the browser's event) leaves the eye.
  const leave = (e: { originalEvent?: unknown }): void => {
    if (e.originalEvent && st.eye) setEye(map, st, null);
  };
  map.on('movestart', leave);
  st.unMiddle = () => {
    unTurn();
    map.off('movestart', leave);
  };
  if (!map.getSource(DEM_SOURCE)) {
    map.addSource(DEM_SOURCE, { type: 'raster-dem', tiles: [`${window.location.origin}/api/terrain/dem/{z}/{x}/{y}`], tileSize: 256, minzoom: 0, maxzoom: 12, encoding: 'mapbox', attribution: 'Ground: Geoscience Australia DEM-H (1 second)' });
  }
  map.setTerrain({ source: DEM_SOURCE, exaggeration: 1 });
  // Sharper imagery and ground in the distance, within a tile budget (view3dDetail: Normal or High).
  st.unDetail = detailOn(map);
  map.setSky({ 'sky-color': '#8cc4f2', 'horizon-color': '#e4f0fb', 'sky-horizon-blend': 0.6, 'fog-color': '#f1f5f9', 'fog-ground-blend': 0.7, 'horizon-fog-blend': 0.6 });
  // No simplification: blade strips are a metre or two wide and would vanish from the coarser tiles drawn far away.
  if (!map.getSource(SHAPES)) map.addSource(SHAPES, { type: 'geojson', data: shapesCollection(st.sets), tolerance: 0, buffer: 8 });
  if (!map.getLayer(`${SHAPES}::solid`)) map.addLayer(layer(`${SHAPES}::solid`, false));
  if (!map.getLayer(`${SHAPES}::glass`)) map.addLayer(layer(`${SHAPES}::glass`, true));
  map.setMaxPitch(89.5);
  // Turning and tilting: the middle or right mouse button or Ctrl + drag (pointerControls: round the spot pressed on),
  // and the compass (click: north up again). MapLibre's own right-button turning circles the screen's middle: off.
  map.dragRotate.disable();
  st.compass = new NavigationControl({ showZoom: false, showCompass: true, visualizePitch: true });
  map.addControl(st.compass, 'top-right');
  map.easeTo({ pitch: 65, duration: 800 });
}

/** The ground spot under a screen point (lon/lat and height), or null over the sky or very far off. */
function groundUnder(map: MapLibreMap, x: number, y: number): { lngLat: [number, number]; alt: number } | null {
  const ll = map.unproject([x, y]);
  const alt = map.queryTerrainElevation(ll);
  if (alt === null || !Number.isFinite(alt)) return null;
  const cam = cameraAt(map);
  const far = Math.hypot((ll.lng - cam.lngLat[0]) * 111_320 * Math.cos((ll.lat * Math.PI) / 180), (ll.lat - cam.lngLat[1]) * 111_320);
  return far < 60_000 ? { lngLat: [ll.lng, ll.lat], alt } : null;
}

/** Where the camera starts, as metres east, north and up from the spot it turns round. */
interface Orbit {
  pivot: { lngLat: [number, number]; alt: number };
  east: number;
  north: number;
  up: number;
}

function orbitOf(map: MapLibreMap, pivot: Orbit['pivot']): Orbit {
  const cam = cameraAt(map);
  const k = 111_320 * Math.cos((pivot.lngLat[1] * Math.PI) / 180);
  return { pivot, east: (cam.lngLat[0] - pivot.lngLat[0]) * k, north: (cam.lngLat[1] - pivot.lngLat[1]) * 111_320, up: cam.alt - pivot.alt };
}

/**
 * The camera swung round the spot: `turn` degrees round it (as the view turns), and `tilt` degrees over it (more
 * tilt: lower, looking across). The view turns and tilts by the same amounts, so the spot stays where it was on screen.
 */
function orbitTo(map: MapLibreMap, o: Orbit, bearing0: number, pitch0: number, turn: number, tilt: number): void {
  const rad = Math.PI / 180;
  const flat = Math.hypot(o.east, o.north);
  const r = Math.hypot(flat, o.up);
  const pitch = Math.max(0, Math.min(89.4, pitch0 + tilt));
  const rise = Math.max(1, Math.min(89.9, Math.atan2(o.up, flat) / rad - (pitch - pitch0))) * rad;
  const around = Math.atan2(o.east, o.north) + turn * rad;
  const k = 111_320 * Math.cos(o.pivot.lngLat[1] * rad);
  const lngLat: [number, number] = [o.pivot.lngLat[0] + (r * Math.cos(rise) * Math.sin(around)) / k, o.pivot.lngLat[1] + (r * Math.cos(rise) * Math.cos(around)) / 111_320];
  const ground = map.queryTerrainElevation(lngLat);
  const alt = Math.max(o.pivot.alt + r * Math.sin(rise), ground !== null && Number.isFinite(ground) ? ground + 5 : -Infinity);
  placeCamera(map, lngLat, alt, bearing0 + turn, pitch);
}

/**
 * The 3D view's own mouse handling. Up in the air: the middle or right button, or Ctrl + drag, swings the view round
 * the ground spot pressed on (the side of a hill: round the hill; owner, 26 Nov 2026), turning with a sideways drag and
 * tilting with an up-and-down one. At eye level: any button drags the view round from where you stand (what is under
 * the mouse follows it), and the wheel walks forward or back along the ground. Returns the undo.
 */
function pointerControls(map: MapLibreMap): () => void {
  const el = map.getCanvasContainer();
  let start: { x: number; y: number; bearing: number; pitch: number; eye: State['eye']; button: number; orbit: Orbit | null } | null = null;
  const move = (e: MouseEvent): void => {
    if (!start) return;
    e.preventDefault();
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (start.eye) {
      const perPixel = map.getVerticalFieldOfView() / map.getCanvas().clientHeight;
      placeCamera(map, start.eye.lngLat, start.eye.alt, start.bearing - dx * perPixel, Math.max(20, Math.min(89.4, start.pitch + dy * perPixel)));
    } else if (start.orbit) orbitTo(map, start.orbit, start.bearing, start.pitch, dx * 0.5, -dy * 0.3);
    else map.jumpTo({ bearing: start.bearing + dx * 0.8, pitch: Math.max(0, Math.min(map.getMaxPitch(), start.pitch - dy * 0.5)) });
  };
  const up = (e: MouseEvent): void => {
    if (!start || e.button !== start.button) return;
    start = null;
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  const down = (e: MouseEvent): void => {
    const eye = states.get(map)?.eye ?? null;
    const turning = e.button === 1 || e.button === 2 || (e.button === 0 && e.ctrlKey);
    if (!turning && !eye) return;
    if (!turning) {
      const box0 = el.getBoundingClientRect();
      if (grabTests.get(map)?.(e.clientX - box0.left, e.clientY - box0.top)) return;
    }
    // Keep MapLibre out of a turn (Ctrl + drag would pan); at eye level a plain click still reaches it (a new viewpoint).
    if (turning) {
      e.preventDefault();
      e.stopPropagation();
    }
    map.stop();
    const box = el.getBoundingClientRect();
    const pivot = eye ? null : groundUnder(map, e.clientX - box.left, e.clientY - box.top);
    start = { x: e.clientX, y: e.clientY, bearing: map.getBearing(), pitch: map.getPitch(), eye, button: e.button, orbit: pivot ? orbitOf(map, pivot) : null };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  // A middle click would otherwise start the browser's scrolling circle; at eye level the right button's menu is off.
  const aux = (e: MouseEvent): void => {
    if (e.button === 1) e.preventDefault();
  };
  // In 3D the right button turns the view: no menu.
  const menu = (e: MouseEvent): void => {
    if (states.has(map)) e.preventDefault();
  };
  // At eye level the wheel walks: about 30 m a notch, forward when rolled away.
  const wheel = (e: WheelEvent): void => {
    const st = states.get(map);
    if (!st) return;
    if (!st.eye) {
      flyTowards(e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const metres = Math.max(-200, Math.min(200, -e.deltaY * (e.deltaMode === 1 ? 10 : 0.3)));
    const rad = Math.PI / 180;
    const b = map.getBearing() * rad;
    const [lng, lat] = st.eye.lngLat;
    const to: [number, number] = [lng + (metres * Math.sin(b)) / (111_320 * Math.cos(lat * rad)), lat + (metres * Math.cos(b)) / 111_320];
    standAt(map, st, to, st.eye.aboveGroundM, map.getBearing(), map.getPitch());
  };
  /**
   * In 3D the map's own zoom only crept forward a little a notch close up (owner, 26 Nov 2026): the wheel flies a
   * quarter of the way to the ground spot under the mouse (back out the same), never below 2 m; with the mouse over the
   * sky it flies straight ahead (a quarter of the height above the ground, at least 50 m).
   */
  const flyTowards = (e: WheelEvent): void => {
    const cam = cameraAt(map);
    const below = map.queryTerrainElevation(cam.lngLat);
    if (below === null) return;
    const box = el.getBoundingClientRect();
    let spot = groundUnder(map, e.clientX - box.left, e.clientY - box.top);
    if (!spot) {
      const rad = Math.PI / 180;
      const ahead = Math.max(200, 4 * (cam.alt - below));
      const b = map.getBearing() * rad;
      const lat = cam.lngLat[1] + (ahead * Math.cos(b)) / 111_320;
      const lng = cam.lngLat[0] + (ahead * Math.sin(b)) / (111_320 * Math.cos(cam.lngLat[1] * rad));
      spot = { lngLat: [lng, lat], alt: cam.alt };
    }
    e.preventDefault();
    e.stopPropagation();
    const notches = Math.max(-4, Math.min(4, -e.deltaY / (e.deltaMode === 1 ? 3 : 100)));
    const f = notches >= 0 ? 1 - 0.75 ** notches : 1 - (1 / 0.75) ** -notches; // >0: towards the spot
    const k = 111_320 * Math.cos((cam.lngLat[1] * Math.PI) / 180);
    const east = (spot.lngLat[0] - cam.lngLat[0]) * k;
    const north = (spot.lngLat[1] - cam.lngLat[1]) * 111_320;
    const to: [number, number] = [cam.lngLat[0] + (east * f) / k, cam.lngLat[1] + (north * f) / 111_320];
    const ground = map.queryTerrainElevation(to);
    const alt = Math.max(cam.alt + (spot.alt - cam.alt) * f, ground !== null ? ground + 2 : -Infinity);
    placeCamera(map, to, alt, map.getBearing(), map.getPitch());
  };
  // Before MapLibre's own handlers (Ctrl + drag would otherwise pan or box-zoom).
  el.addEventListener('mousedown', down, { capture: true });
  el.addEventListener('auxclick', aux);
  el.addEventListener('contextmenu', menu);
  // Before MapLibre's own wheel zoom, so it can be taken over close to the ground.
  el.addEventListener('wheel', wheel, { passive: false, capture: true });
  return () => {
    el.removeEventListener('mousedown', down, { capture: true });
    el.removeEventListener('auxclick', aux);
    el.removeEventListener('contextmenu', menu);
    el.removeEventListener('wheel', wheel, { capture: true });
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
}

/** From eye level back up in the air: looking down at where you stood from about 1 km away, the map's controls back. */
export function riseUp(map: MapLibreMap): void {
  const st = states.get(map);
  if (!st?.eye) return;
  const [lng, lat] = st.eye.lngLat;
  setEye(map, st, null);
  st.beforeEye = null;
  map.setCenterClampedToGround(true);
  map.easeTo({ center: [lng, lat], zoom: 14.5, pitch: 60, duration: 900 });
}

/** Turns the 3D view by `deg` (positive: clockwise): on the spot at eye level, else round the middle. */
export function turnView(map: MapLibreMap, deg: number): void {
  const st = states.get(map);
  if (!st) return;
  if (st.eye) {
    map.setCenterClampedToGround(false);
    placeCamera(map, st.eye.lngLat, st.eye.alt, map.getBearing() + deg, map.getPitch());
  } else map.easeTo({ bearing: map.getBearing() + deg, duration: 700 });
}

/**
 * The camera standing at `lngLat`, `aboveGroundM` above the ground the map draws there, turned and tilted as given.
 * Once the finer ground has loaded (the map is idle) the height is checked again and put right.
 */
function standAt(map: MapLibreMap, st: State, lngLat: [number, number], aboveGroundM: number, bearing: number, pitch: number): void {
  const ground = map.queryTerrainElevation(lngLat);
  if (ground === null || !Number.isFinite(ground)) return;
  const eye = { lngLat, aboveGroundM, alt: ground + aboveGroundM };
  setEye(map, st, eye);
  map.setCenterClampedToGround(false);
  placeCamera(map, lngLat, eye.alt, bearing, Math.min(pitch, map.getMaxPitch()));
  map.once('idle', () => {
    const g = map.queryTerrainElevation(lngLat);
    if (st.eye !== eye || g === null || Math.abs(g + aboveGroundM - eye.alt) < 0.2) return;
    eye.alt = g + aboveGroundM;
    placeCamera(map, lngLat, eye.alt, map.getBearing(), map.getPitch());
  });
}

export interface CameraAt {
  lngLat: [number, number];
  /** Metres above sea level. */
  alt: number;
}

const EARTH_M = 40_075_016.686;

/**
 * The camera at `lngLat`, `alt` m above sea level, turned and tilted as given. MapLibre's own way of doing this guesses
 * the height of the ground far ahead and on hills put the camera tens of metres off (a hilly test AOI, 26 Nov 2026); here
 * the map's middle is a point along the line of sight, at its true height, so the camera lands exactly. That point is
 * where the line of sight meets the ground (what the screen's middle shows), not 100 m ahead in the air: MapLibre
 * loads detail by the camera's height above the middle, and 100 m ahead left the middle and far distance several zoom
 * levels blurrier ("it only loads what is under me", owner, 30 Nov 2026; view3dDetail).
 */
export function placeCamera(map: MapLibreMap, lngLat: [number, number], alt: number, bearing: number, pitch: number): void {
  const rad = Math.PI / 180;
  const pitchDeg = Math.min(pitch, map.getMaxPitch());
  const elevation = (ll: [number, number]): number | null => map.queryTerrainElevation(ll);
  const below = elevation(lngLat);
  const ahead = sightCentreM(groundAlongSight(elevation, lngLat, alt, bearing, pitchDeg), pitchDeg, LOD_HEIGHT_FLOOR_M, below === null ? null : alt - below);
  const p = pitchDeg * rad;
  const flat = ahead * Math.sin(p);
  const lat = lngLat[1] + (flat * Math.cos(bearing * rad)) / 111_320;
  // The middle's own latitude, as cameraAt works back from it: exact however far ahead the middle is.
  const lng = lngLat[0] + (flat * Math.sin(bearing * rad)) / (111_320 * Math.cos(lat * rad));
  const metresPerPixel = ahead / ((0.5 / Math.tan((map.getVerticalFieldOfView() * rad) / 2)) * map.getCanvas().clientHeight);
  const zoom = Math.log2((EARTH_M * Math.cos(lat * rad)) / (512 * metresPerPixel));
  map.setCenterClampedToGround(false);
  map.jumpTo({ center: [lng, lat], elevation: alt - ahead * Math.cos(p), zoom, bearing, pitch: p / rad });
}

/** Where the camera is, worked out from the centre, its height, the zoom, tilt, turn and field of view. */
export function cameraAt(map: MapLibreMap): CameraAt {
  const c = map.getCenter();
  const rad = Math.PI / 180;
  const metresPerPixel = (EARTH_M * Math.cos(c.lat * rad)) / (512 * 2 ** map.getZoom());
  const dist = (0.5 / Math.tan((map.getVerticalFieldOfView() * rad) / 2)) * map.getCanvas().clientHeight * metresPerPixel;
  const pitch = map.getPitch() * rad;
  const bearing = map.getBearing() * rad;
  const back = dist * Math.sin(pitch);
  const lat = c.lat - (back * Math.cos(bearing)) / 111_320;
  const lng = c.lng - (back * Math.sin(bearing)) / (111_320 * Math.cos(c.lat * rad));
  return { lngLat: [lng, lat], alt: map.getCenterElevation() + dist * Math.cos(pitch) };
}

/** The camera straight down to `aboveGroundM` above the ground where it is, looking level (1 degree down). */
export function eyeLevel(map: MapLibreMap, aboveGroundM = 1.7, at?: [number, number]): void {
  const st = states.get(map);
  if (!st) return;
  // `at`: a spot the user chose (Topography's viewpoint: "it wont go to this exact spot", owner, 30 Nov 2026).
  standAt(map, st, at ?? st.eye?.lngLat ?? cameraAt(map).lngLat, aboveGroundM, map.getBearing(), 89);
}

/** One caller's 3D shapes (replacing what that caller drew before). */
export function set3dShapes(map: MapLibreMap, key: string, shapes: readonly Extrusion[]): void {
  const st = states.get(map);
  if (!st) return;
  if (shapes.length) st.sets.set(key, [...shapes]);
  else st.sets.delete(key);
  (map.getSource(SHAPES) as GeoJSONSource | undefined)?.setData(shapesCollection(st.sets));
}

/**
 * The camera at `eye` (lon/lat, `eyeAltM` m above sea level) looking towards `target` (`targetAltM` m above sea level).
 * The camera itself is put at the eye (not worked back from the target: that left it well above the ground, owner
 * 26 Nov 2026), `aboveGroundM` above the ground the map draws there.
 */
export function lookFrom(map: MapLibreMap, eye: [number, number], eyeAltM: number, target: [number, number], targetAltM: number, aboveGroundM = 1.7): void {
  const st = states.get(map);
  if (!st) return;
  const aim = map.calculateCameraOptionsFromTo(new LngLat(eye[0], eye[1]), eyeAltM, new LngLat(target[0], target[1]), targetAltM);
  standAt(map, st, eye, aboveGroundM, aim.bearing ?? map.getBearing(), aim.pitch ?? 89);
}

/** Back to the flat, north-up map, at a sensible zoom (flatViewAfter3d). */
export function hide3d(map: MapLibreMap, who = 'topography'): void {
  const st = states.get(map);
  if (!st) return;
  st.holders.delete(who);
  if (st.holders.size) return;
  states.delete(map);
  const flat = flatViewAfter3d(flatViewOf(map), st.before, st.beforeEye);
  setEye(map, st, null);
  st.unMiddle();
  st.unDetail();
  map.setTerrain(null);
  map.setCenterClampedToGround(true);
  for (const id of [`${SHAPES}::glass`, `${SHAPES}::solid`]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SHAPES)) map.removeSource(SHAPES);
  if (st.compass) map.removeControl(st.compass);
  map.dragRotate.disable();
  (map.dragRotate as unknown as { _pitchWithRotate: boolean })._pitchWithRotate = false;
  map.easeTo({ pitch: 0, bearing: 0, center: flat.center, zoom: flat.zoom, duration: 600 });
  map.once('moveend', () => {
    if (!states.has(map)) map.setMaxPitch(st.before.maxPitch);
  });
}
