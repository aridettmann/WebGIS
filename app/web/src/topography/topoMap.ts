// The Topography section on the map: the height or steepness heat map (a picture under the AOI outline), contour lines (under the AOI outline, index contours thicker and labelled),
// "View from here" (the clicked point, a line to each turbine and a ring round it coloured by what can be seen),
// and the 3D view (view3d.ts) with the AOI's turbines at their true size. With Topography in front a click on the
// map (never a pan: MapLibre sends no click after a drag) is the new viewpoint. Turbines are edited in the Turbines
// section ("Edit turbines" brings it to the front; its 3D view takes this one over at the same camera); a turbine
// dragged there while this 3D view is on has its shape drawn where the mouse is (dragIn3d). Preliminary prospecting only.
import type { Feature, FeatureCollection } from 'geojson';
import { Marker, type GeoJSONSource, type ImageSource, type Map as MapLibreMap, type MapMouseEvent } from 'maplibre-gl';
import { turbineExtrusions } from '@webgis/geometry/turbine3d';
import type { Sight } from '@webgis/geometry/viewshed';
import type { SyncEntry } from '../map/layerSync';
import { focusOf, sectionsOf, useStore } from '../state/store';
import { aoiTurbines, followAoi, topoActions, topoEllipses, useTopo, type TopoState } from './topoActions';
import { SP_IMAGES, SP_IMAGE_ZOOM, SP_SOURCE, streetPhotoActions, streetPhotoEntries, useStreetPhotos } from '../streetPhotos/streetPhotos';
import { eyeLevel, hide3d, lookFrom, riseUp, set3dShapes, show3d, turnView } from './view3d';
import { eyeHeightM } from './streetLens';
import { attachStreetLens } from './streetLensMap';
import { draggedIn3d, onDragIn3d } from '../turbines/turbine3dMap';
import { ELLIPSE_CASING_COLOR, ELLIPSE_CASING_WIDTH, ELLIPSE_WIDTH, TURBINE_COLORS, ellipseCollection } from '../turbines/turbineMap';

export const TP_CONTOURS = 'aoi-topo-contours';
export const TP_SIGHT = 'aoi-topo-sight';
export const TP_HEAT = 'aoi-topo-heat';
/** The proposed turbines' spacing ellipses, Topography's own copy (the Turbines section's layer has its own switches). */
export const TP_ELLIPSES = 'aoi-topo-ellipses';
const CLEAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const NOWHERE: [number, number][] = [[0, 0.001], [0.001, 0.001], [0.001, 0], [0, 0]];
export const CONTOUR_COLOR = '#f2c14e';
/** Contours over a heat map (the gold is lost on its yellows). */
export const CONTOUR_ON_HEAT = '#4a3420';
/** Green seen, orange blade tips only, grey hidden (owner, 26 Nov 2026: red read as "not seen"). */
export const SIGHT_COLORS: Record<Sight, string> = { seen: '#2f9e44', blades: '#f59f00', hidden: '#868e96', unknown: '#ced4da' };
const MAX_LABELS = 80;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

export const topoOn = (): boolean => {
  const s = useStore.getState();
  return !s.editor && sectionsOf(s.openAoi).includes('topography');
};
const inFront = (): boolean => topoOn() && focusOf(useStore.getState().openAoi) === 'topography';

/** The lines from the viewpoint, the rings round the turbines and the viewpoint itself. */
export function sightCollection(t: Pick<TopoState, 'viewpoint' | 'sights'>): FeatureCollection {
  const vp = t.viewpoint;
  if (!vp) return empty();
  const features: Feature[] = [];
  for (const s of t.sights ?? []) {
    features.push({ type: 'Feature', properties: { kind: 'line', sight: s.sight }, geometry: { type: 'LineString', coordinates: [[vp.lon, vp.lat], [s.lon, s.lat]] } });
    features.push({ type: 'Feature', properties: { kind: 'ring', sight: s.sight, id: s.id }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
  }
  features.push({ type: 'Feature', properties: { kind: 'eye' }, geometry: { type: 'Point', coordinates: [vp.lon, vp.lat] } });
  return { type: 'FeatureCollection', features };
}

const sightColor = ['match', ['get', 'sight'], 'seen', SIGHT_COLORS.seen, 'blades', SIGHT_COLORS.blades, 'hidden', SIGHT_COLORS.hidden, SIGHT_COLORS.unknown] as unknown as string;

/** Contours: drawn with the open AOI's layout, just under its outline. */
export function contourEntries(on: boolean, overHeat = false): SyncEntry[] {
  return [
    {
      id: TP_CONTOURS,
      shown: on,
      source: { id: TP_CONTOURS, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: `${TP_CONTOURS}::line`,
          type: 'line',
          source: TP_CONTOURS,
          layout: { visibility: vis(on), 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': overHeat ? CONTOUR_ON_HEAT : CONTOUR_COLOR, 'line-opacity': overHeat ? 0.75 : 0.9, 'line-width': ['case', ['get', 'index'], 1.8, 0.8] },
        },
      ],
    },
  ];
}

/** The heat map: drawn with the open AOI's layout, under its outline. */
type Corners = [[number, number], [number, number], [number, number], [number, number]];
/** `picture`: the heat map's PNG and corners (the source starts with it: a later swap can lose to the first load). */
export function heatEntries(picture: { url: string; corners: [number, number][] } | null): SyncEntry[] {
  const on = !!picture;
  return [
    {
      id: TP_HEAT,
      shown: on,
      source: { id: TP_HEAT, spec: { type: 'image', url: picture?.url ?? CLEAR_PNG, coordinates: (picture?.corners ?? NOWHERE) as Corners } },
      specs: [{ id: `${TP_HEAT}::raster`, type: 'raster', source: TP_HEAT, layout: { visibility: vis(on) }, paint: { 'raster-opacity': 0.75, 'raster-fade-duration': 0 } }],
    },
  ];
}

/**
 * View from here: on top with the other tools. `flat`: the flat map (the lines are left out in 3D, and the rings drawn
 * small and the same size near and far: close ones were drawn huge and swamped the view, owner 26 Nov 2026).
 */
export function sightEntries(on: boolean, flat = on): SyncEntry[] {
  return [
    {
      id: TP_SIGHT,
      shown: on,
      source: { id: TP_SIGHT, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${TP_SIGHT}::line`, type: 'line', source: TP_SIGHT, filter: ['==', ['get', 'kind'], 'line'], layout: { visibility: vis(flat) }, paint: { 'line-color': sightColor, 'line-width': 1.5, 'line-opacity': 0.85, 'line-dasharray': [3, 2] } },
        { id: `${TP_SIGHT}::ring`, type: 'circle', source: TP_SIGHT, filter: ['==', ['get', 'kind'], 'ring'], layout: { visibility: vis(on) }, paint: { 'circle-radius': flat ? 11 : 5, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': sightColor, 'circle-stroke-width': flat ? 3 : 2, 'circle-pitch-scale': 'viewport', 'circle-pitch-alignment': 'viewport' } },
        { id: `${TP_SIGHT}::eye`, type: 'circle', source: TP_SIGHT, filter: ['==', ['get', 'kind'], 'eye'], layout: { visibility: vis(on) }, paint: { 'circle-radius': flat ? 7 : 4, 'circle-color': '#212529', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': flat ? 2.5 : 1.5, 'circle-pitch-scale': 'viewport', 'circle-pitch-alignment': 'viewport' } },
      ],
    },
  ];
}

/** The spacing ellipses (lines on the ground, also in 3D), in the Turbines section's ellipse colour. */
export function ellipseEntries(on: boolean): SyncEntry[] {
  return [
    {
      id: TP_ELLIPSES,
      shown: on,
      source: { id: TP_ELLIPSES, spec: { type: 'geojson', data: empty() } },
      // Thicker, over a dark casing, as the Turbines section's (turbineMap.ts ELLIPSE_WIDTH; owner QA, 30 Nov 2026).
      specs: [
        { id: `${TP_ELLIPSES}::casing`, type: 'line', source: TP_ELLIPSES, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': ELLIPSE_CASING_COLOR, 'line-width': ELLIPSE_CASING_WIDTH } },
        { id: `${TP_ELLIPSES}::line`, type: 'line', source: TP_ELLIPSES, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': TURBINE_COLORS.ellipse, 'line-width': ELLIPSE_WIDTH, 'line-opacity': 1 } },
      ],
    },
  ];
}

/** The map part of Topography (created by MapController once the map has loaded). */
export class TopographyMapPart {
  static readonly SOURCES = [TP_CONTOURS, TP_SIGHT, TP_HEAT, TP_ELLIPSES];
  private readonly map: MapLibreMap;
  private readonly resync: () => void;
  private labels: Marker[] = [];
  private labelled: FeatureCollection | null = null;
  private unsubTopo: () => void;
  private unsubStore: () => void;
  private unsubPhotos: () => void;
  private unsubDrag: () => void;
  private unLens: () => void;
  private shapesKey = '';
  private ellipsesKey = '';
  private heatUrl: string | null = null;

  constructor(map: MapLibreMap, resync: () => void) {
    this.map = map;
    this.resync = resync;
    followAoi(useStore.getState().openAoi);
    this.unsubTopo = useTopo.subscribe((t, prev) => {
      if (t.contours !== prev.contours || t.hidden !== prev.hidden || t.viewpoint !== prev.viewpoint || t.sights !== prev.sights || t.heat !== prev.heat || t.status !== prev.status) {
        this.resync();
        this.redraw();
      }
      if (t.view3d !== prev.view3d) {
        this.set3d();
        this.resync();
      }
      if (t.look !== prev.look) this.look();
      if (t.turn !== prev.turn) turnView(this.map, t.turn.deg);
      // At the viewpoint when one is chosen (the dot), else straight down where the camera is.
      if (t.eye !== prev.eye) eyeLevel(this.map, eyeHeightM(), t.viewpoint ? [t.viewpoint.lon, t.viewpoint.lat] : undefined);
      if (t.rise !== prev.rise) riseUp(this.map);
    });
    this.unsubDrag = onDragIn3d(() => this.drawShapes());
    this.unsubPhotos = useStreetPhotos.subscribe((p, prev) => {
      if (p.token !== prev.token) this.resync();
    });
    this.unsubStore = useStore.subscribe((s, prev) => {
      if (s.openAoi !== prev.openAoi) followAoi(s.openAoi);
      if (s.openAoi !== prev.openAoi || s.editor !== prev.editor) this.redraw();
      if (s.turbines !== prev.turbines || s.openAoi !== prev.openAoi) {
        this.drawShapes();
        this.drawEllipses();
      }
    });
    // After the 3D view's own subscription, so the lens finds the 3D view already on or off.
    this.unLens = attachStreetLens(map);
  }

  destroy(): void {
    this.unLens();
    this.unsubTopo();
    this.unsubStore();
    this.unsubPhotos();
    this.unsubDrag();
    this.clearLabels();
    hide3d(this.map);
  }

  /** Sync entries: [contours (with the layout), sight (on top)]. */
  contourEntries(): SyncEntry[] {
    const t = useTopo.getState();
    return contourEntries(topoOn() && t.status === 'ready' && !t.hidden.includes('contours'), !!this.heatShown());
  }

  /** The heat map shown (height or steepness), or none. */
  private heatShown(): string | null {
    const t = useTopo.getState();
    if (!topoOn() || t.status !== 'ready' || !t.heat) return null;
    return !t.hidden.includes('height') ? t.heat.height : !t.hidden.includes('slope') ? t.heat.slope : null;
  }

  heatEntries(): SyncEntry[] {
    const url = this.heatShown();
    return heatEntries(url ? { url, corners: useTopo.getState().heat!.corners } : null);
  }

  sightEntries(): SyncEntry[] {
    const t = useTopo.getState();
    const on = topoOn() && !!t.viewpoint && !t.hidden.includes('sight');
    // In 3D the lines lie on the ground and get in the way of the view; the rings stay, small.
    return [
      ...sightEntries(on, on && !t.view3d),
      ...streetPhotoEntries(topoOn() && !t.hidden.includes('photos'), useStreetPhotos.getState().token),
      ...ellipseEntries(topoEllipses(useStore.getState(), t)),
    ];
  }

  redraw(): void {
    const t = useTopo.getState();
    const on = topoOn();
    (this.map.getSource(TP_CONTOURS) as GeoJSONSource | undefined)?.setData(on ? t.contours : empty());
    (this.map.getSource(TP_SIGHT) as GeoJSONSource | undefined)?.setData(on ? sightCollection(t) : empty());
    this.drawLabels(on && !t.hidden.includes('contours') ? t.contours : null);
    this.ellipsesKey = '';
    this.drawEllipses();
    const heat = this.heatShown();
    const img = this.map.getSource(TP_HEAT) as ImageSource | undefined;
    if (img && heat && heat !== this.heatUrl) {
      img.updateImage({ url: heat, coordinates: t.heat!.corners as Corners });
      this.heatUrl = heat;
    } else if (!img) this.heatUrl = null;
    if (!on && t.view3d) topoActions.set3d(false);
  }

  /** With Topography in front, a click is the new viewpoint. */
  click(e: MapMouseEvent): boolean {
    if (!inFront()) return false;
    // Street photos: a photo spot opens the photo; a line of photos further out zooms in to its spots.
    if (!useTopo.getState().hidden.includes('photos') && this.map.getLayer(SP_IMAGES)) {
      const box: [[number, number], [number, number]] = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
      const photo = this.map.queryRenderedFeatures(box, { layers: [SP_IMAGES] })[0];
      if (photo?.properties?.id !== undefined) {
        streetPhotoActions.open(String(photo.properties.id));
        return true;
      }
      if (this.map.getZoom() < SP_IMAGE_ZOOM && this.map.queryRenderedFeatures(box, { layers: [`${SP_SOURCE}::sequence`] }).length) {
        this.map.easeTo({ center: e.lngLat, zoom: SP_IMAGE_ZOOM + 1, duration: 700 });
        return true;
      }
    }
    void topoActions.viewFrom(+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6));
    return true;
  }

  private clearLabels(): void {
    for (const m of this.labels) m.remove();
    this.labels = [];
    this.labelled = null;
  }

  /** "150 m" on each index contour, once, at its middle (HTML labels: the map has no fonts of its own). */
  private drawLabels(c: FeatureCollection | null): void {
    if (c === this.labelled) return;
    this.clearLabels();
    this.labelled = c;
    if (!c) return;
    const lines = c.features.filter((f) => f.properties?.index && f.geometry.type === 'LineString' && f.geometry.coordinates.length >= 12);
    lines.sort((a, b) => (b.geometry as { coordinates: unknown[] }).coordinates.length - (a.geometry as { coordinates: unknown[] }).coordinates.length);
    for (const f of lines.slice(0, MAX_LABELS)) {
      const pts = (f.geometry as unknown as { coordinates: [number, number][] }).coordinates;
      const el = document.createElement('div');
      el.className = 'topo-label';
      el.textContent = `${f.properties!.level} m`;
      this.labels.push(new Marker({ element: el }).setLngLat(pts[Math.floor(pts.length / 2)]!).addTo(this.map));
    }
  }

  private set3d(): void {
    if (useTopo.getState().view3d) {
      show3d(this.map);
      this.shapesKey = '';
      this.drawShapes();
    } else {
      // Its own turbine shapes go now: the Turbines section's 3D view can still hold the 3D view (hide3d then keeps it).
      set3dShapes(this.map, 'turbines', []);
      hide3d(this.map);
    }
  }

  /** The proposed turbines' spacing ellipses (worked out only while the row is ticked). */
  private drawEllipses(): void {
    const src = this.map.getSource(TP_ELLIPSES) as GeoJSONSource | undefined;
    if (!src) return;
    const t = topoEllipses(useStore.getState(), useTopo.getState()) ? aoiTurbines() : null;
    const key = t ? JSON.stringify([t.turbines.map((x) => [x.lon, x.lat]), t.model, t.wind]) : '';
    if (key === this.ellipsesKey) return;
    this.ellipsesKey = key;
    src.setData(t ? ellipseCollection(t.turbines, t.model, t.wind) : empty());
  }

  /** The AOI's turbines at true size while the 3D view is on (the one being dragged where the mouse is). */
  private drawShapes(): void {
    if (!useTopo.getState().view3d) return;
    const t = aoiTurbines();
    const d = draggedIn3d();
    const at = (x: { id: string; lon: number; lat: number }): { lon: number; lat: number } => (d && d.id === x.id ? d : x);
    const key = t ? JSON.stringify([t.turbines.map((x) => [x.id, at(x).lon, at(x).lat]), t.model.hubM, t.model.rotorM, t.windFromDeg]) : '';
    if (key === this.shapesKey) return;
    this.shapesKey = key;
    set3dShapes(this.map, 'turbines', t ? t.turbines.flatMap((x) => turbineExtrusions(at(x).lon, at(x).lat, t.model, t.windFromDeg, x.id)) : []);
  }

  private look(): void {
    const t = useTopo.getState();
    const vp = t.viewpoint;
    const sights = (t.sights ?? []).filter((s) => Number.isFinite(s.groundM));
    const tb = aoiTurbines();
    if (!vp || vp.groundM === null || !sights.length || !tb) return;
    const go = (): void => {
      const lon = sights.reduce((a, s) => a + s.lon, 0) / sights.length;
      const lat = sights.reduce((a, s) => a + s.lat, 0) / sights.length;
      // Look straight towards the turbines, 1 degree down from level (as a person would; the map cannot look up).
      // Eye height: 1.7 m, or Street View's camera height with the Street View lens on (streetLens.ts).
      const eyeM = eyeHeightM();
      const eyeAlt = vp.groundM! + eyeM;
      const dist = sights.reduce((a, s) => a + s.distanceM, 0) / sights.length;
      lookFrom(this.map, [vp.lon, vp.lat], eyeAlt, [lon, lat], eyeAlt - dist * Math.tan(Math.PI / 180), eyeM);
    };
    // Straight after switching 3D on, wait for the tilt to finish.
    if (this.map.isMoving()) this.map.once('moveend', go);
    else go();
  }
}
