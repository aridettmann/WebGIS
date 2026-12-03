// The 3D view's detail (owner, 30 Nov 2026: "only load what I am looking at"): the map's middle where the line of
// sight meets the ground, so MapLibre loads detail for what the screen's middle shows; the camera still lands exactly.
import { describe, expect, it, vi } from 'vitest';
import { DETAIL_LOD, MAPLIBRE_LOD, MAX_EXTRA_LEVELS, cappedTileZoom, SIGHT_MAX_M, SIGHT_MIN_M, SIGHT_PER_HEIGHT, groundAlongSight, setDetail3d, sightCentreM, useDetail3d } from '../topography/view3dDetail';

vi.mock('maplibre-gl', () => ({ NavigationControl: class {}, LngLat: class {} }));
const { cameraAt, placeCamera } = await import('../topography/view3d');

const at: [number, number] = [146.52, -38.31];
const flat = (h: number) => (): number => h;

describe('where the line of sight meets the ground', () => {
  it('over flat ground: height / cos(tilt)', () => {
    // 500 m up, tilted 70°: 500 / cos 70° = 1462 m along the line.
    const d = groundAlongSight(flat(100), at, 600, 30, 70)!;
    expect(d).toBeCloseTo(500 / Math.cos((70 * Math.PI) / 180), -1);
  });
  it('a hill ahead is met first', () => {
    const k = 111_320 * Math.cos((at[1] * Math.PI) / 180);
    // Ground 100 m, a 500 m cliff from 800 m east (the line of sight is at 459 m there).
    const hill = (ll: [number, number]): number => ((ll[0] - at[0]) * k > 800 ? 500 : 100);
    const d = groundAlongSight(hill, at, 600, 90, 80)!;
    expect(d * Math.sin((80 * Math.PI) / 180)).toBeGreaterThan(799);
    expect(d * Math.sin((80 * Math.PI) / 180)).toBeLessThan(830);
  });
  it('looking at the sky, or no ground loaded: none', () => {
    expect(groundAlongSight(flat(100), at, 600, 0, 95)).toBeNull();
    expect(groundAlongSight(() => null, at, 600, 0, 70)).toBeNull();
  });
});

describe("where the map's middle goes", () => {
  it('up in the air: the ground at the screen middle', () => {
    expect(sightCentreM(1462, 70, 40, 500)).toBe(1462);
  });
  it('never nearer than 100 m nor beyond 15 km', () => {
    expect(sightCentreM(20, 30, 40, 500)).toBe(SIGHT_MIN_M);
    expect(sightCentreM(null, 70, 40, 5000)).toBe(SIGHT_MAX_M);
  });
  it('at eye height: within 120 x the height above the ground (MapLibre would lift the camera)', () => {
    expect(sightCentreM(97, 89, 40, 1.7)).toBeCloseTo(1.7 * SIGHT_PER_HEIGHT, 6);
    expect(sightCentreM(97, 89, 40, 0.5)).toBe(SIGHT_MIN_M);
    expect(sightCentreM(97, 89, 40, 10)).toBeCloseTo(10 * SIGHT_PER_HEIGHT, 6);
  });
  it('a low camera looking level gets the height floor', () => {
    // 30 m up, looking 2° down, ground met at 860 m: the floor of 40 m asks for 40 / cos 88° = 1146 m.
    expect(sightCentreM(860, 88, 40, 30)).toBeCloseTo(40 / Math.cos((88 * Math.PI) / 180), 6);
  });
  it('ground under the camera not known: 100 m, as before', () => {
    expect(sightCentreM(1462, 70, 40, null)).toBe(SIGHT_MIN_M);
  });
});

/** Just enough of a MapLibre map for placeCamera / cameraAt, with flat ground at `ground` m. */
function fakeMap(ground: number) {
  const s = { center: { lng: 0, lat: 0 }, zoom: 10, pitch: 0, bearing: 0, elevation: 0 };
  return {
    s,
    getMaxPitch: () => 89.5,
    getVerticalFieldOfView: () => 36.87,
    getCanvas: () => ({ clientWidth: 1600, clientHeight: 900 }),
    setCenterClampedToGround: () => undefined,
    queryTerrainElevation: () => ground,
    jumpTo: (o: { center: [number, number]; elevation: number; zoom: number; bearing: number; pitch: number }) => Object.assign(s, { center: { lng: o.center[0], lat: o.center[1] }, elevation: o.elevation, zoom: o.zoom, bearing: o.bearing, pitch: o.pitch }),
    getCenter: () => s.center,
    getZoom: () => s.zoom,
    getPitch: () => s.pitch,
    getBearing: () => s.bearing,
    getCenterElevation: () => s.elevation,
  };
}

describe('placeCamera with the middle on the ground', () => {
  it('500 m up at 70°: the middle on the ground ahead, the camera exactly where it was put', () => {
    const map = fakeMap(100);
    placeCamera(map as never, at, 600, 30, 70);
    expect(map.s.elevation).toBeCloseTo(100, 0);
    const cam = cameraAt(map as never);
    expect(Math.abs(cam.lngLat[0] - at[0]) * 111_320).toBeLessThan(0.01);
    expect(Math.abs(cam.lngLat[1] - at[1]) * 111_320).toBeLessThan(0.01);
    expect(cam.alt).toBeCloseTo(600, 3);
  });
  it('at eye height looking level: still exactly at 1.7 m', () => {
    const map = fakeMap(100);
    placeCamera(map as never, at, 101.7, 200, 89);
    const cam = cameraAt(map as never);
    expect(cam.alt).toBeCloseTo(101.7, 3);
    expect(Math.abs(cam.lngLat[1] - at[1]) * 111_320).toBeLessThan(0.01);
  });
});

describe('the detail setting', () => {
  it('Normal unless High is picked; High loads detail further out than Normal, Normal than MapLibre', () => {
    expect(useDetail3d.getState().level).toBe('normal');
    setDetail3d('high');
    expect(useDetail3d.getState().level).toBe('high');
    setDetail3d('normal');
    expect(DETAIL_LOD.normal.maxZoomLevelsOnScreen).toBeLessThan(MAPLIBRE_LOD.maxZoomLevelsOnScreen);
    expect(DETAIL_LOD.high.plusLevels).toBe(MAX_EXTRA_LEVELS);
  });
});

describe('the tile level of detail cap', () => {
  it('never more than one zoom level finer than MapLibre would load (the draped ground cannot show more)', () => {
    const own = (z: number): number => z - 3;
    const capped = cappedTileZoom(own, (z) => z);
    expect(capped(15, 0, 0, 0, 36.87)).toBe(15 - 3 + MAX_EXTRA_LEVELS);
    // a coarser wish stays as it is
    expect(cappedTileZoom(own, (z) => z - 5)(15, 0, 0, 0, 36.87)).toBe(10);
    // High: MapLibre's own plus one level, which is the cap
    expect(cappedTileZoom(own, own, 1)(15, 0, 0, 0, 36.87)).toBe(13);
  });
});
