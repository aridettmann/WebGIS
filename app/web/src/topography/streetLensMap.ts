// The Street View lens on the map (streetLens.ts has the maths): while Topography's 3D view is on and the lens is
// ticked, the map's field of view is set so its HORIZONTAL width matches Street View's default (MapLibre itself only
// takes a vertical one, so it is worked out from the map's width and height, again whenever the map is resized), and
// eye level stands at Street View's camera height. MapLibre keeps the map's middle and zoom when the field of view
// changes, which would move the camera, so the camera is put back where it stood (placeCamera works with any field of
// view). Untick, or leave the 3D view, and MapLibre's own field of view comes back. Preliminary prospecting only.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { useTopo } from './topoActions';
import { cameraAt, eyeAt, eyeLevel, is3d, placeCamera, useEyeMode } from './view3d';
import { MAPLIBRE_DEFAULT_VFOV_DEG, SV_DEFAULT_HFOV_DEG, eyeHeightM, horizontalFovOf, lensFovApplies, streetViewHeading, streetViewPitch, useStreetLens, verticalFovFor } from './streetLens';

/** Puts the lens on the map while it is wanted; returns the undo (the map's own field of view back). */
export function attachStreetLens(map: MapLibreMap): () => void {
  let normalFov = map.getVerticalFieldOfView() || MAPLIBRE_DEFAULT_VFOV_DEG;
  let applied = false;
  let frame = 0;
  let waiting = false;
  const size = (): { w: number; h: number } => ({ w: map.getCanvas().clientWidth, h: map.getCanvas().clientHeight });
  // Only while standing at eye level (owner QA, 30 Nov 2026; streetLens.ts lensFovApplies).
  const wanted = (): boolean => is3d(map) && lensFovApplies(useStreetLens.getState().on, useTopo.getState().view3d, !!eyeAt(map));

  /** The field of view the map should have now, keeping the camera where it stands. */
  let gone = false;
  const apply = (): void => {
    if (gone) return;
    const want = wanted();
    if (!want && !applied) return;
    // Wait for a move under way (the tilt into 3D, the ease back to the flat map) to finish.
    if (map.isMoving()) {
      if (!waiting) {
        waiting = true;
        map.once('moveend', () => {
          waiting = false;
          apply();
        });
      }
      return;
    }
    if (want && !applied) normalFov = map.getVerticalFieldOfView();
    const { w, h } = size();
    const fov = want ? verticalFovFor(SV_DEFAULT_HFOV_DEG, w, h) : normalFov;
    applied = want;
    const eye = eyeAt(map);
    if (Math.abs(fov - map.getVerticalFieldOfView()) > 1e-3) {
      const here = eye ?? (is3d(map) ? cameraAt(map) : null);
      const bearing = map.getBearing();
      const pitch = map.getPitch();
      map.setVerticalFieldOfView(fov);
      if (here) placeCamera(map, here.lngLat, here.alt, bearing, pitch);
    }
    // At eye level the height follows the lens (2.5 m with it, 1.7 m without).
    if (eye && Math.abs(eye.aboveGroundM - eyeHeightM()) > 0.01) eyeLevel(map, eyeHeightM(), eye.lngLat);
    readout();
  };

  /** The current view in Street View's terms (for the section's readout and link). */
  const readout = (): void => {
    if (!applied) {
      if (useStreetLens.getState().view) useStreetLens.setState({ view: null });
      return;
    }
    const at = eyeAt(map)?.lngLat ?? cameraAt(map).lngLat;
    const { w, h } = size();
    useStreetLens.setState({ view: { lat: at[1], lng: at[0], heading: streetViewHeading(map.getBearing()), pitch: streetViewPitch(map.getPitch()), fov: horizontalFovOf(map.getVerticalFieldOfView(), w, h) } });
  };
  const onMove = (): void => {
    if (!applied || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      readout();
    });
  };
  // A new width or height: the vertical field of view worked out again, the camera back at the eye.
  const onResize = (): void => {
    if (!applied) return;
    const { w, h } = size();
    const fov = verticalFovFor(SV_DEFAULT_HFOV_DEG, w, h);
    const eye = eyeAt(map);
    if (Math.abs(fov - map.getVerticalFieldOfView()) > 1e-3) map.setVerticalFieldOfView(fov);
    if (eye) placeCamera(map, eye.lngLat, eye.alt, map.getBearing(), map.getPitch());
    readout();
  };

  const unLens = useStreetLens.subscribe((s, prev) => {
    if (s.on !== prev.on) apply();
  });
  const unTopo = useTopo.subscribe((t, prev) => {
    if (t.view3d !== prev.view3d) apply();
  });
  // Down to eye level or back up: the lens's field of view on or off.
  const unEye = useEyeMode.subscribe((e, prev) => {
    if (e.at !== prev.at) apply();
  });
  map.on('move', onMove);
  map.on('resize', onResize);
  apply();
  return () => {
    gone = true;
    unLens();
    unTopo();
    unEye();
    map.off('move', onMove);
    map.off('resize', onResize);
    if (frame) cancelAnimationFrame(frame);
    if (applied) map.setVerticalFieldOfView(normalFov);
    applied = false;
    useStreetLens.setState({ view: null });
  };
}
