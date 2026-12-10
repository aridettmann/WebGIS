// Access tracks on the map while the section is on: main tracks and spurs, entrances and crossings, creek crossings,
// and the problems (stretches that are too steep, bends too tight, turbines with no track, other spots to check).
// With the section in front a click opens a short card. Preliminary prospecting information only.
import type { Feature, FeatureCollection } from 'geojson';
import { Popup, type ExpressionSpecification, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent } from 'maplibre-gl';
import { decodeLine, trackLine, type Position, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import type { SyncEntry } from '../map/layerSync';
import { useStore } from '../state/store';
import { shownView } from '../turbines/shownLayout';
import { shownChoices, shownPlan, trackActions, tracksInFront, tracksOn, useTracks, type TrackCard } from './trackActions';

export const AT_LINES = 'aoi-access-tracks';
export const AT_POINTS = 'aoi-access-track-points';
export const TRACK_COLORS = { main: '#ffd400', spur: '#ffec99', casing: '#212529', steep: '#e03131', entrance: '#2b8a3e', creek: '#1098ad', problem: '#e03131', placed: '#e64980', current: '#00b3ff' } as const;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const kind = (...k: string[]): ExpressionSpecification => ['in', ['get', 'kind'], ['literal', k]];
const width = (at8: number, at14: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 8, at8, 14, at14] as unknown as ExpressionSpecification;

export function trackEntries(on: boolean): SyncEntry[] {
  const layout = { visibility: on ? ('visible' as const) : ('none' as const) };
  const line = { ...layout, 'line-cap': 'round' as const, 'line-join': 'round' as const };
  const circle = (id: string, filter: ExpressionSpecification, color: string, ring: string, radius: ExpressionSpecification, ringWidth = 2) => ({
    id: `${AT_POINTS}::${id}`,
    type: 'circle' as const,
    source: AT_POINTS,
    filter,
    layout,
    paint: { 'circle-radius': radius, 'circle-color': color, 'circle-stroke-color': ring, 'circle-stroke-width': ringWidth },
  });
  return [
    {
      id: AT_POINTS,
      shown: on,
      source: { id: AT_POINTS, spec: { type: 'geojson', data: empty() } },
      specs: [
        circle('creek', kind('creek'), TRACK_COLORS.creek, '#ffffff', width(2, 5), 1.5),
        circle('crossing', kind('crossing'), '#ffffff', TRACK_COLORS.entrance, width(3, 7), 3),
        circle('entrance', kind('entrance'), TRACK_COLORS.entrance, '#ffffff', width(4, 8)),
        // Rings, so what they are about stays visible inside them.
        circle('problem', kind('problem'), 'rgba(224, 49, 49, 0.15)', TRACK_COLORS.problem, width(5, 12), 2.5),
        circle('placed', kind('placed'), TRACK_COLORS.placed, '#ffffff', width(4, 7)),
        circle('current', ['==', ['get', 'cur'], true], 'rgba(0, 0, 0, 0)', TRACK_COLORS.current, width(9, 16), 4),
      ],
    },
    {
      id: AT_LINES,
      shown: on,
      source: { id: AT_LINES, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${AT_LINES}::casing`, type: 'line', source: AT_LINES, filter: kind('main', 'spur'), layout: line, paint: { 'line-color': ['case', ['get', 'cur'], TRACK_COLORS.current, TRACK_COLORS.casing], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 14, ['case', ['==', ['get', 'kind'], 'main'], 7.5, 5.5]], 'line-opacity': 0.9 } },
        { id: `${AT_LINES}::line`, type: 'line', source: AT_LINES, filter: kind('main', 'spur'), layout: line, paint: { 'line-color': ['match', ['get', 'kind'], 'main', TRACK_COLORS.main, TRACK_COLORS.spur], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 14, ['case', ['==', ['get', 'kind'], 'main'], 5, 3]] } },
        { id: `${AT_LINES}::steep`, type: 'line', source: AT_LINES, filter: kind('steep'), layout: line, paint: { 'line-color': TRACK_COLORS.steep, 'line-width': width(2.5, 7) } },
      ],
    },
  ];
}

const feature = (properties: Record<string, unknown>, type: 'Point' | 'LineString', coordinates: unknown): Feature => ({ type: 'Feature', properties, geometry: { type, coordinates } as Feature['geometry'] });

/** The plan as map shapes; `cur` marks what the open card is about. */
export function trackCollections(plan: TrackPlan | null, turbines: ReadonlyMap<string, Position>, card: TrackCard | null, placed: { entrances: readonly Position[]; through: readonly Position[] }): { lines: FeatureCollection; points: FeatureCollection } {
  const lines: Feature[] = [];
  const points: Feature[] = [];
  const point = (c: TrackCard, shape: string): void => {
    const cur = !!card && JSON.stringify({ ...card, at: 0 }) === JSON.stringify({ ...c, at: 0 }) && (card.kind !== 'creek' || card.at.join() === c.at.join());
    points.push(feature({ kind: shape, cur, card: JSON.stringify(c) }, 'Point', c.at));
  };
  if (plan) {
    for (const t of plan.tracks) {
      const line = trackLine(plan, t, turbines);
      if (line.length > 1) lines.push(feature({ kind: t.main ? 'main' : 'spur', id: t.id, cur: card?.kind === 'track' && card.id === t.id }, 'LineString', line));
    }
    for (const p of plan.problems) if (p.line) lines.push(feature({ kind: 'steep' }, 'LineString', decodeLine(p.line)));
    for (const at of decodeLine(plan.creeks)) point({ kind: 'creek', at }, 'creek');
    for (const e of plan.entrances) point({ kind: 'entrance', id: e.id, at: e.at }, e.crossing ? 'crossing' : 'entrance');
    plan.problems.forEach((p, index) => p.at && point({ kind: 'problem', index, at: p.at }, 'problem'));
    for (const t of plan.notReached) {
      const at = turbines.get(t.id);
      if (at) point({ kind: 'turbine', id: t.id, at }, 'problem');
    }
  }
  for (const what of ['entrances', 'through'] as const) placed[what].forEach((at, index) => point({ kind: 'placed', what, index, at }, 'placed'));
  return { lines: { type: 'FeatureCollection', features: lines }, points: { type: 'FeatureCollection', features: points } };
}

export interface TrackLegendRow {
  key: string;
  label: string;
  color: string;
  swatch: 'line' | 'circle';
  /** The swatch's own look (a ring). */
  paint?: string;
}
const ring = (inside: string, color: string): string => `radial-gradient(circle, ${inside} 0 38%, ${color} 42%)`;
/** Legend rows: only what the plan has. */
export function trackLegendRows(plan: TrackPlan | null): TrackLegendRow[] {
  if (!plan) return [];
  const steep = plan.problems.some((p) => p.kind === 'steep');
  const other = plan.notReached.length > 0 || plan.problems.some((p) => p.at && p.kind !== 'steep');
  return [
    { key: 'main', label: 'Main access track', color: TRACK_COLORS.main, swatch: 'line' },
    { key: 'spur', label: 'Track to one turbine', color: TRACK_COLORS.spur, swatch: 'line' },
    { key: 'entrance', label: 'Entrance from a public road', color: TRACK_COLORS.entrance, swatch: 'circle' },
    ...(plan.summary.crossings ? [{ key: 'crossing', label: 'Straight across a road', color: TRACK_COLORS.entrance, swatch: 'circle' as const, paint: ring('#ffffff', TRACK_COLORS.entrance) }] : []),
    ...(plan.creeks ? [{ key: 'creek', label: 'Creek crossing', color: TRACK_COLORS.creek, swatch: 'circle' as const }] : []),
    ...(steep ? [{ key: 'steep', label: 'Track too steep', color: TRACK_COLORS.steep, swatch: 'line' as const }] : []),
    ...(steep || other ? [{ key: 'problem', label: 'Problem (click it)', color: TRACK_COLORS.problem, swatch: 'circle' as const, paint: ring('#ffffff', TRACK_COLORS.problem) }] : []),
  ];
}

/** The map part (created by MapController once the map has loaded). */
export class TrackMapPart {
  static readonly SOURCES = [AT_LINES, AT_POINTS];
  private readonly map: MapLibreMap;
  private readonly popup = new Popup({ maxWidth: '300px', className: 'dwelling-card', closeOnClick: false, offset: 14, focusAfterOpen: false });
  private readonly stop: (() => void)[];
  private frame = 0;
  private wasOn = false;
  private placing = false;
  private drawn: unknown[] = [];

  constructor(map: MapLibreMap, host: HTMLElement, onShownChange: () => void) {
    this.map = map;
    this.popup.setDOMContent(host);
    this.popup.on('close', () => {
      if (!this.placing) trackActions.closeCard();
    });
    const later = (): void => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => {
        if (tracksOn() !== this.wasOn) {
          this.wasOn = !this.wasOn;
          onShownChange();
        }
        this.redraw();
      });
    };
    this.stop = [
      useTracks.subscribe(later),
      useStore.subscribe((s, prev) => {
        if (s.openAoi !== prev.openAoi || s.editor !== prev.editor || s.turbines !== prev.turbines) later();
      }),
    ];
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.popup.remove();
    for (const s of this.stop) s();
  }

  redraw(again = false): void {
    const s = useStore.getState();
    const t = useTracks.getState();
    const on = tracksOn(s);
    const plan = on ? shownPlan(s, t) : null;
    const turbines = shownView(s.turbines)?.turbines ?? [];
    const choices = shownChoices(s, t);
    const card = tracksInFront(s) ? t.card : null;
    const now = [on, plan, turbines, card, choices];
    if (again || now.some((v, i) => v !== this.drawn[i])) {
      this.drawn = now;
      const c = trackCollections(plan, new Map(turbines.map((x) => [x.id, [x.lon, x.lat] as Position])), card, on ? choices : { entrances: [], through: [] });
      (this.map.getSource(AT_LINES) as GeoJSONSource | undefined)?.setData(c.lines);
      (this.map.getSource(AT_POINTS) as GeoJSONSource | undefined)?.setData(c.points);
    }
    this.map.getCanvas().classList.toggle('is-placing-track-point', on && !!t.placing);
    const at = tracksInFront(s) ? t.card?.at : null;
    this.placing = true;
    if (!at) this.popup.remove();
    else {
      this.popup.setLngLat(at);
      if (!this.popup.isOpen()) this.popup.addTo(this.map);
    }
    this.placing = false;
  }

  /** A click with Access tracks in front: true when it was taken. */
  click(e: MapMouseEvent): boolean {
    if (!tracksInFront()) return false;
    const at: Position = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)];
    if (useTracks.getState().placing) {
      trackActions.place(at);
      return true;
    }
    const hit = (layers: string[], px: number) => {
      const there = layers.filter((l) => this.map.getLayer(l));
      return there.length ? this.map.queryRenderedFeatures([[e.point.x - px, e.point.y - px], [e.point.x + px, e.point.y + px]], { layers: there })[0] : undefined;
    };
    const p = hit(['placed', 'problem', 'entrance', 'crossing', 'creek'].map((k) => `${AT_POINTS}::${k}`), 4);
    if (p) trackActions.openCard(JSON.parse(String(p.properties.card)) as TrackCard);
    else {
      const l = hit([`${AT_LINES}::line`], 6);
      if (!l) {
        trackActions.closeCard();
        return false;
      }
      trackActions.openCard({ kind: 'track', id: String(l.properties.id), at });
    }
    return true;
  }
}
