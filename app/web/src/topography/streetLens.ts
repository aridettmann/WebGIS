// "Street View lens" (owner, 30 Nov 2026: "look at the lens of the google street view and see if we can recreate its
// view"): Topography's eye level at Street View's camera height with Street View's default field of view, so the 3D
// view and a Street View picture of the same spot can be put side by side. Only the maths, the conventions and the
// link here (no map: testable without a browser); streetLensMap.ts puts it on the map.
//
// What Street View uses (researched 30 Nov 2026):
// - Field of view: the Street View Static API's `fov` is the HORIZONTAL field of view, default 90 degrees, at most
//   120; the public Maps URL (map_action=pano) takes `fov` 10 to 100, default 90 (developers.google.com/maps/
//   documentation/streetview/request-streetview and /urls/get-started). The picture is the panorama redrawn as an
//   ordinary (rectilinear, perspective) camera view, which is what MapLibre draws too.
// - Heading: degrees clockwise from true north (0 north, 90 east), as the map's bearing.
// - Pitch: 0 level (relative to the Street View car, "often, but not always, flat horizontal"), +90 straight up,
//   -90 straight down. MapLibre's pitch is 0 looking straight down and 90 level, so Street View's = map pitch - 90.
// - Camera height: not published by Google. Car rigs about 2.5 m (Swiss reports: 2.45 to 2.8 m before the 2012
//   ruling that lowered it to 2 m there); the Trekker backpack about 2 m (its cameras sit about 0.6 m above the
//   wearer's shoulders). An estimate, not a confirmed figure.
// Preliminary prospecting information only.
import { create } from 'zustand';
import { EYE_HEIGHT_M } from '@webgis/geometry/viewshed';

/** Street View's car camera height above the road (an estimate: Google does not publish it). */
export const SV_CAMERA_HEIGHT_M = 2.5;
/** Street View's default horizontal field of view (Static API and Maps URLs default). */
export const SV_DEFAULT_HFOV_DEG = 90;
/** MapLibre's own vertical field of view (its default), put back when the lens is off. */
export const MAPLIBRE_DEFAULT_VFOV_DEG = 36.87;

const rad = Math.PI / 180;

/** The vertical field of view (degrees) that gives `hfovDeg` across a `width` x `height` view. */
export function verticalFovFor(hfovDeg: number, width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return hfovDeg;
  return (2 * Math.atan(Math.tan((hfovDeg * rad) / 2) * (height / width))) / rad;
}

/** The horizontal field of view (degrees) of a vertical one across a `width` x `height` view. */
export function horizontalFovOf(vfovDeg: number, width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return vfovDeg;
  return (2 * Math.atan(Math.tan((vfovDeg * rad) / 2) * (width / height))) / rad;
}

/** Street View's heading (0 to under 360, clockwise from north) for a map bearing. */
export function streetViewHeading(bearingDeg: number): number {
  const h = ((bearingDeg % 360) + 360) % 360;
  return h >= 359.95 ? 0 : h;
}

/** Street View's pitch (0 level, up positive, -90 straight down) for a MapLibre pitch (0 straight down, 90 level). */
export function streetViewPitch(mapPitchDeg: number): number {
  return Math.max(-90, Math.min(90, mapPitchDeg - 90));
}

export interface LensView {
  lat: number;
  lng: number;
  /** Street View heading, degrees. */
  heading: number;
  /** Street View pitch, degrees. */
  pitch: number;
  /** Horizontal field of view, degrees. */
  fov: number;
}

const round = (v: number, places: number): number => {
  const k = 10 ** places;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * Google Maps' public link that opens Street View nearest `viewpoint`, turned, tilted and zoomed as given
 * (developers.google.com/maps/documentation/urls/get-started, map_action=pano). It carries only the coordinates and
 * the view; no key. Google picks the panorama closest to the point.
 */
export function streetViewUrl(v: LensView): string {
  const fov = Math.round(Math.max(10, Math.min(100, v.fov)));
  const q = [
    'api=1',
    'map_action=pano',
    `viewpoint=${round(v.lat, 6)}%2C${round(v.lng, 6)}`,
    `heading=${round(streetViewHeading(v.heading), 1)}`,
    `pitch=${round(Math.max(-90, Math.min(90, v.pitch)), 1)}`,
    `fov=${fov}`,
  ];
  return `https://www.google.com/maps/@?${q.join('&')}`;
}

/** The readout's words: "heading 123°, pitch -1°, field of view 90°". */
export function lensReadout(v: LensView): string {
  return `heading ${Math.round(streetViewHeading(v.heading)) % 360}°, pitch ${Math.round(v.pitch) || 0}°, field of view ${Math.round(v.fov)}°`;
}

interface LensState {
  on: boolean;
  /** The current view in Street View's terms while the lens is on in 3D (null otherwise). */
  view: LensView | null;
}

export const useStreetLens = create<LensState>(() => ({ on: false, view: null }));

export const streetLensActions = {
  set(on: boolean): void {
    useStreetLens.setState({ on, ...(on ? {} : { view: null }) });
  },
};

/**
 * The lens's wider field of view is for standing at eye level (or "Look from here") only: up in the air it made the
 * houses and ellipses tiny (owner QA, 30 Nov 2026), so there the map keeps its own field of view.
 */
export const lensFovApplies = (lensOn: boolean, view3d: boolean, atEye: boolean): boolean => lensOn && view3d && atEye;

/** The eye height Topography's eye level uses: Street View's camera height with the lens on, else 1.7 m. */
export const eyeHeightM = (lensOn = useStreetLens.getState().on): number => (lensOn ? SV_CAMERA_HEIGHT_M : EYE_HEIGHT_M);
