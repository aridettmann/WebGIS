// Measure tool (spec 01): click points on the map for a distance, or switch to Area for an area and its perimeter.
// Double-click (or "Finish") ends a measurement; Esc closes the tool. Nothing is saved: a look-only aid.
import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { create } from 'zustand';
import { areaWords, lengthWords, pathLengthM, ringAreaM2 } from '@webgis/geometry/drawing';
import type { SyncEntry } from '../map/layerSync';

export type MeasureMode = 'distance' | 'area';
type Pt = [number, number];

interface MeasureState {
  mode: MeasureMode;
  points: Pt[];
  /** Finished: the next click starts a new measurement. */
  done: boolean;
  /** Where the pointer is (the line follows it until finished). */
  cursor: Pt | null;
}

export const useMeasure = create<MeasureState>(() => ({ mode: 'distance', points: [], done: false, cursor: null }));

export const measureActions = {
  add(p: Pt): void {
    useMeasure.setState((s) => (s.done ? { points: [p], done: false } : { points: [...s.points, p] }));
  },
  finish(): void {
    useMeasure.setState((s) => ({ done: s.points.length > 1, cursor: null }));
  },
  undo(): void {
    useMeasure.setState((s) => ({ points: s.points.slice(0, -1), done: false }));
  },
  clear(): void {
    useMeasure.setState({ points: [], done: false, cursor: null });
  },
  setMode(mode: MeasureMode): void {
    useMeasure.setState({ mode, points: [], done: false, cursor: null });
  },
  setCursor(cursor: Pt | null): void {
    if (!useMeasure.getState().done) useMeasure.setState({ cursor });
  },
};

/** The readout: "Distance 4.23 km (3 points)" / "Area 125 ha (1.25 km²) · perimeter 4.6 km". */
export function measureWords(s: Pick<MeasureState, 'mode' | 'points' | 'cursor' | 'done'>): string {
  const pts = s.done || !s.cursor ? s.points : [...s.points, s.cursor];
  if (s.mode === 'distance') {
    if (pts.length < 2) return 'Click the map to start measuring.';
    return `Distance ${lengthWords(pathLengthM(pts))}`;
  }
  if (pts.length < 3) return pts.length ? 'Click at least three points for an area.' : 'Click the map to start the area.';
  return `Area ${areaWords(ringAreaM2(pts))} · perimeter ${lengthWords(pathLengthM(pts, true))}`;
}

export const MEASURE = 'measure-tool';

export function measureEntries(on: boolean): SyncEntry[] {
  const vis = on ? 'visible' : 'none';
  return [
    {
      id: MEASURE,
      shown: on,
      source: { id: MEASURE, spec: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      specs: [
        { id: `${MEASURE}::fill`, type: 'fill', source: MEASURE, filter: ['==', ['geometry-type'], 'Polygon'], layout: { visibility: vis }, paint: { 'fill-color': '#ff9f1c', 'fill-opacity': 0.18 } },
        { id: `${MEASURE}::halo`, type: 'line', source: MEASURE, filter: ['!=', ['geometry-type'], 'Point'], layout: { visibility: vis, 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.9 } },
        { id: `${MEASURE}::line`, type: 'line', source: MEASURE, filter: ['!=', ['geometry-type'], 'Point'], layout: { visibility: vis, 'line-join': 'round' }, paint: { 'line-color': '#e8590c', 'line-width': 2.5, 'line-dasharray': [2, 1] } },
        { id: `${MEASURE}::points`, type: 'circle', source: MEASURE, filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: vis }, paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': '#e8590c', 'circle-stroke-width': 2 } },
      ],
    },
  ];
}

/** Draws the measurement (called when it changes and when the map's sources are rebuilt). */
export function drawMeasure(map: MapLibreMap): void {
  const src = map.getSource(MEASURE) as GeoJSONSource | undefined;
  if (!src) return;
  const s = useMeasure.getState();
  const pts = s.done || !s.cursor ? s.points : [...s.points, s.cursor];
  const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
  for (const p of s.points) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } });
  if (s.mode === 'area' && pts.length >= 3) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]!]] } });
  else if (pts.length >= 2) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
  src.setData(fc);
}
