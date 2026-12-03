// The Street View lens (30 Nov 2026): field-of-view conversion, Street View's heading and pitch, the Google Maps link,
// and the 3D camera still landing where it is put with Street View's wider field of view.
import { describe, expect, it, vi } from 'vitest';
import { EYE_HEIGHT_M } from '@webgis/geometry/viewshed';
import { MAPLIBRE_DEFAULT_VFOV_DEG, SV_CAMERA_HEIGHT_M, SV_DEFAULT_HFOV_DEG, eyeHeightM, horizontalFovOf, lensReadout, streetLensActions, streetViewHeading, streetViewPitch, streetViewUrl, useStreetLens, verticalFovFor } from '../topography/streetLens';

vi.mock('maplibre-gl', () => ({ NavigationControl: class {}, LngLat: class {} }));
const { cameraAt, placeCamera } = await import('../topography/view3d');

describe('field of view', () => {
  it('turns a horizontal field of view into the vertical one MapLibre takes, and back', () => {
    // Square view: the same both ways.
    expect(verticalFovFor(90, 800, 800)).toBeCloseTo(90, 9);
    // 16:9: 90 degrees across is about 58.7 degrees up and down.
    const v = verticalFovFor(SV_DEFAULT_HFOV_DEG, 1600, 900);
    expect(v).toBeCloseTo((2 * Math.atan(900 / 1600) * 180) / Math.PI, 9);
    expect(v).toBeCloseTo(58.72, 2);
    expect(horizontalFovOf(v, 1600, 900)).toBeCloseTo(90, 9);
    // A tall, narrow map needs a vertical field of view wider than the horizontal one.
    expect(verticalFovFor(90, 400, 800)).toBeGreaterThan(90);
    // MapLibre's own 36.87 degrees on a 16:9 map is about 61.3 degrees across.
    expect(horizontalFovOf(MAPLIBRE_DEFAULT_VFOV_DEG, 1600, 900)).toBeCloseTo(61.3, 1);
    // No size yet: left as given.
    expect(verticalFovFor(90, 0, 0)).toBe(90);
  });
});

describe('Street View heading and pitch', () => {
  it('heading is the map bearing from 0 to under 360', () => {
    expect(streetViewHeading(0)).toBe(0);
    expect(streetViewHeading(-90)).toBe(270);
    expect(streetViewHeading(450)).toBe(90);
    expect(streetViewHeading(-0.01)).toBe(0); // rounds to north, never "360"
  });
  it('pitch: MapLibre 90 (level) is 0, 0 (straight down) is -90', () => {
    expect(streetViewPitch(90)).toBe(0);
    expect(streetViewPitch(89)).toBe(-1);
    expect(streetViewPitch(0)).toBe(-90);
    expect(streetViewPitch(120)).toBe(30); // looking up, if the map ever allows it
  });
  it('reads out as whole degrees', () => {
    expect(lensReadout({ lat: -38.3, lng: 146.5, heading: 359.7, pitch: -0.4, fov: 90.2 })).toBe('heading 0°, pitch 0°, field of view 90°');
    expect(lensReadout({ lat: -38.3, lng: 146.5, heading: 123.4, pitch: -1.2, fov: 90 })).toBe('heading 123°, pitch -1°, field of view 90°');
  });
});

describe('Google Street View link', () => {
  it('is the public Maps URL (map_action=pano) with this spot, heading, pitch and field of view', () => {
    const url = streetViewUrl({ lat: -38.31234567, lng: 146.51234567, heading: -45, pitch: -1.04, fov: 90 });
    expect(url).toBe('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=-38.312346%2C146.512346&heading=315&pitch=-1&fov=90');
    const u = new URL(url);
    expect(u.searchParams.get('viewpoint')).toBe('-38.312346,146.512346');
    expect(u.searchParams.has('key')).toBe(false);
  });
  it('keeps the field of view inside the URL format range (10 to 100) and pitch inside -90 to 90', () => {
    const u = new URL(streetViewUrl({ lat: 0, lng: 0, heading: 0, pitch: -120, fov: 140 }));
    expect(u.searchParams.get('fov')).toBe('100');
    expect(u.searchParams.get('pitch')).toBe('-90');
    expect(new URL(streetViewUrl({ lat: 0, lng: 0, heading: 0, pitch: 0, fov: 3 })).searchParams.get('fov')).toBe('10');
  });
});

describe('eye height', () => {
  it('is 1.7 m, or Street View camera height with the lens on', () => {
    expect(eyeHeightM(false)).toBe(EYE_HEIGHT_M);
    expect(eyeHeightM(true)).toBe(SV_CAMERA_HEIGHT_M);
    streetLensActions.set(true);
    expect(eyeHeightM()).toBe(SV_CAMERA_HEIGHT_M);
    streetLensActions.set(false);
    expect(useStreetLens.getState()).toMatchObject({ on: false, view: null });
  });
});

/** Just enough of a MapLibre map for placeCamera / cameraAt (the same camera distance MapLibre uses). */
function fakeMap(fov: number, width = 1600, height = 900) {
  const s = { center: { lng: 0, lat: 0 }, zoom: 10, pitch: 0, bearing: 0, elevation: 0, fov };
  return {
    s,
    getMaxPitch: () => 89.5,
    getVerticalFieldOfView: () => s.fov,
    setVerticalFieldOfView: (f: number) => void (s.fov = f),
    getCanvas: () => ({ clientWidth: width, clientHeight: height }),
    setCenterClampedToGround: () => undefined,
    // No ground loaded: placeCamera keeps the map's middle 100 m ahead (view3dDetail.sightCentreM).
    queryTerrainElevation: () => null,
    jumpTo: (o: { center: [number, number]; elevation: number; zoom: number; bearing: number; pitch: number }) => Object.assign(s, { center: { lng: o.center[0], lat: o.center[1] }, elevation: o.elevation, zoom: o.zoom, bearing: o.bearing, pitch: o.pitch }),
    getCenter: () => s.center,
    getZoom: () => s.zoom,
    getPitch: () => s.pitch,
    getBearing: () => s.bearing,
    getCenterElevation: () => s.elevation,
  };
}

describe('the 3D camera with Street View field of view', () => {
  const at: [number, number] = [146.52, -38.31];
  it('lands exactly where it is put, with MapLibre field of view and with the lens', () => {
    for (const fov of [MAPLIBRE_DEFAULT_VFOV_DEG, verticalFovFor(90, 1600, 900), verticalFovFor(90, 700, 900)]) {
      const map = fakeMap(fov);
      placeCamera(map as never, at, 312.5, 237, 89);
      const cam = cameraAt(map as never);
      expect(Math.abs(cam.lngLat[0] - at[0])).toBeLessThan(1e-7);
      expect(Math.abs(cam.lngLat[1] - at[1])).toBeLessThan(1e-7);
      expect(cam.alt).toBeCloseTo(312.5, 3);
      expect(map.s.bearing).toBe(237);
    }
  });
  it('a new field of view alone moves the camera (so the lens puts it back)', () => {
    const map = fakeMap(MAPLIBRE_DEFAULT_VFOV_DEG);
    placeCamera(map as never, at, 312.5, 0, 89);
    map.setVerticalFieldOfView(verticalFovFor(90, 1600, 900));
    const moved = cameraAt(map as never);
    expect(Math.abs(moved.lngLat[1] - at[1]) * 111_320).toBeGreaterThan(10);
    placeCamera(map as never, at, 312.5, 0, 89);
    const back = cameraAt(map as never);
    expect(Math.abs(back.lngLat[1] - at[1])).toBeLessThan(1e-7);
    expect(back.alt).toBeCloseTo(312.5, 3);
  });
});
