// Airports on the map, while Airports is in front: the runways near the AOI (orange when a size is chosen, blue when
// not set yet, grey when "not relevant"), the outlines of the chosen runways' surfaces, and where the AOI's turbine
// would reach them (red). Clicking a runway opens its card; clicking a spot under a surface opens the nearest chosen
// runway's card with "how tall could a turbine be here". Panning is never a click (MapLibre sends no click after a
// drag). Preliminary prospecting information only; needs an aviation assessment.
import { shownView } from '../turbines/shownLayout';
import { withCrs } from '../projection';
import type { Feature, FeatureCollection } from 'geojson';
import { Marker, Popup, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent } from 'maplibre-gl';
import { fromMga, runwayZoneShape, toMga } from '@webgis/geometry/land';
import { preparedRunways, surfaceAt, surfaceOutlines, zoneRects, type PreparedRunway, type RunwayChoices } from '@webgis/geometry/runways';
import type { TerrainGrid } from '@webgis/geometry/terrain';
import { api } from '../api';
import type { Catalog } from '../catalog/types';
import type { SyncEntry } from '../map/layerSync';
import { focusOf, useStore } from '../state/store';
import { currentTerrain } from '../turbines/turbineActions';
import { aoiTurbines } from '../topography/topoActions';
import { choicesOf, runwayActions, useRunways, type RunwayInfo } from './runwayActions';
import { turbineExtrusions } from '@webgis/geometry/turbine3d';
import { groundAt, spotAnswer } from '@webgis/geometry/runways';
import { SHAPES_SOLID, eyeLevel, hide3d, riseUp, set3dShapes, show3d } from '../topography/view3d';
import { AIRSPACE_LAYER, airspaceLayer, airspaceMesh } from './airspace3d';

export const RW_LINES = 'aoi-runways';
export const RW_LINES_LAYER = `${RW_LINES}::line`;
export const RW_SURFACES = 'aoi-runway-surfaces';
export const RW_ZONE = 'aoi-runway-zone';
export const RUNWAY_COLORS = { set: '#f08c00', unset: '#1c7ed6', none: '#868e96', surface: '#f08c00', zone: '#e03131', current: '#00b3ff' } as const;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

/** Airports in front, outside the layout editor. */
/** Runway lines and sizes exist where the state's layers have runway lines (Queensland has airport points only, 10 Dec 2026). */
export const hasRunwayLines = (catalog: Catalog | null): boolean => !catalog || catalog.layers.some((l) => l.id === 'airport-runways');
export const runwaysOn = (): boolean => {
  const s = useStore.getState();
  return hasRunwayLines(s.catalog) && !s.editor && !!s.openAoi?.version && focusOf(s.openAoi) === 'airports';
};

/** One legend row of the Airports map (the section's list and the map legend share them). */
export interface RunwayLegendRow {
  key: string;
  /** Short (the map legend). */
  label: string;
  /** The longer explanation (the Airports section's list). */
  detail: string;
  color: string;
  swatch: 'line' | 'area';
  /** A dashed line's look. */
  paint?: string;
}

/** What the Airports map shows, in plain words (owner, 26 Nov 2026: "show what these red things mean"). */
export function runwayLegendRows(tipM: number | null): RunwayLegendRow[] {
  const dashed = `repeating-linear-gradient(to right, ${RUNWAY_COLORS.surface} 0 5px, transparent 5px 8px)`;
  return [
    { key: 'unset', label: 'Runway, no size chosen', detail: 'only the round buffer applies; click it to choose its size', color: RUNWAY_COLORS.unset, swatch: 'line' },
    { key: 'set', label: 'Runway with a size', detail: 'its protected airspace is drawn', color: RUNWAY_COLORS.set, swatch: 'line' },
    { key: 'surfaces', label: 'Edge of its airspace', detail: 'dashed: the outer edges of the runway’s obstacle surfaces', color: RUNWAY_COLORS.surface, swatch: 'line', paint: dashed },
    { key: 'none', label: 'Runway not relevant', detail: 'no buffer or airspace', color: RUNWAY_COLORS.none, swatch: 'line' },
    {
      key: 'zone',
      label: tipM ? `Red: ${Math.round(tipM)} m turbine too tall` : 'Red: turbine too tall here',
      detail: 'a turbine here would reach into that airspace; further out, or on lower ground, it fits under. Away from the AOI it is worked out with the ground taken level with the runway (the same red: a two-shade edge read as a cut-off line)',
      color: RUNWAY_COLORS.zone,
      swatch: 'area',
    },
  ];
}

export function runwayEntries(on: boolean): SyncEntry[] {
  return [
    {
      id: RW_ZONE,
      shown: on,
      source: { id: RW_ZONE, spec: { type: 'geojson', data: empty() } },
      specs: [{ id: `${RW_ZONE}::fill`, type: 'fill', source: RW_ZONE, layout: { visibility: vis(on) }, paint: { 'fill-color': RUNWAY_COLORS.zone, 'fill-opacity': 0.3, 'fill-antialias': false } }],
    },
    {
      id: RW_SURFACES,
      shown: on,
      source: { id: RW_SURFACES, spec: { type: 'geojson', data: empty() } },
      specs: [
        {
          id: `${RW_SURFACES}::line`,
          type: 'line',
          source: RW_SURFACES,
          layout: { visibility: vis(on) },
          paint: { 'line-color': RUNWAY_COLORS.surface, 'line-width': ['case', ['==', ['get', 'kind'], 'strip'], 1.5, 1], 'line-dasharray': [3, 2], 'line-opacity': 0.9 },
        },
      ],
    },
    {
      id: RW_LINES,
      shown: on,
      source: { id: RW_LINES, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${RW_LINES}::casing`, type: 'line', source: RW_LINES, layout: { visibility: vis(on), 'line-cap': 'round' }, paint: { 'line-color': ['case', ['get', 'cur'], RUNWAY_COLORS.current, '#ffffff'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 14, 12] } },
        {
          id: RW_LINES_LAYER,
          type: 'line',
          source: RW_LINES,
          layout: { visibility: vis(on), 'line-cap': 'round' },
          paint: { 'line-color': ['match', ['get', 'state'], 'set', RUNWAY_COLORS.set, 'none', RUNWAY_COLORS.none, RUNWAY_COLORS.unset], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 14, 8] },
        },
      ],
    },
  ];
}

export function runwayLineCollection(list: readonly RunwayInfo[], choices: RunwayChoices, current: string | null): FeatureCollection {
  const features: Feature[] = [];
  const seen = new Set<string>();
  const add = (id: string, ends: [[number, number], [number, number]]): void => {
    seen.add(id);
    const c = choices[id];
    features.push({ type: 'Feature', properties: { id, state: !c ? 'unset' : c.option === 'none' ? 'none' : 'set', cur: id === current }, geometry: { type: 'LineString', coordinates: ends } });
  };
  for (const r of list) if (r.ends) add(r.id, r.ends);
  // Chosen runways the list no longer has (or before it loads) still show.
  for (const [id, c] of Object.entries(choices)) if (!seen.has(id)) add(id, c.ends);
  return { type: 'FeatureCollection', features };
}

export function surfaceCollection(prepared: readonly PreparedRunway[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: prepared.flatMap((rw) => surfaceOutlines(rw).map((o) => ({ type: 'Feature' as const, properties: { id: rw.id, kind: o.kind }, geometry: { type: 'LineString' as const, coordinates: o.ring } }))),
  };
}

/** The area every sized runway's surfaces cover (EPSG:7855 box). */
export function reachBoxOf(prepared: readonly PreparedRunway[]): [number, number, number, number] {
  return [
    Math.min(...prepared.map((rw) => rw.mx - rw.reach)),
    Math.min(...prepared.map((rw) => rw.my - rw.reach)),
    Math.max(...prepared.map((rw) => rw.mx + rw.reach)),
    Math.max(...prepared.map((rw) => rw.my + rw.reach)),
  ];
}

/** The grid in blocks of `f` x `f` cells, each the HIGHEST ground in it (a turbine on the high spot counts). */
function highest(grid: TerrainGrid, maxCells: number): TerrainGrid {
  const f = Math.ceil(Math.sqrt((grid.cols * grid.rows) / maxCells));
  if (f <= 1) return grid;
  const cols = Math.floor(grid.cols / f);
  const rows = Math.floor(grid.rows / f);
  const z = new Float32Array(cols * rows).fill(NaN);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let m = -Infinity;
      for (let dr = 0; dr < f; dr++)
        for (let dc = 0; dc < f; dc++) {
          const v = grid.z[(r * f + dr) * grid.cols + c * f + dc]!;
          if (v > m) m = v;
        }
      if (Number.isFinite(m)) z[r * cols + c] = m;
    }
  const half = ((f - 1) * grid.step) / 2;
  return { id: `${grid.id}|max${f}`, x0: grid.x0 + half, y0: grid.y0 + half, step: grid.step * f, cols, rows, z };
}

/** Ground heights over a box in the open AOI's MGA zone (EPSG:7855 in Victoria; the same grid as terrain screening), at most `maxCells` cells (highest ground kept). */
export async function groundOver(box: [number, number, number, number], maxCells = 400_000): Promise<TerrainGrid> {
  const corners = [fromMga(box[0], box[1]), fromMga(box[2], box[1]), fromMga(box[2], box[3]), fromMga(box[0], box[3]), fromMga(box[0], box[1])];
  const r = await api<{ id: string; x0: number; y0: number; step: number; cols: number; rows: number; z: string }>(withCrs('/api/terrain/grid'), { method: 'POST', body: { boundary: { type: 'Polygon', coordinates: [corners] } } });
  const bin = atob(r.z);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return highest({ id: r.id, x0: r.x0, y0: r.y0, step: r.step, cols: r.cols, rows: r.rows, z: new Float32Array(bytes.buffer) }, maxCells);
}

/**
 * Where the turbine would reach the surfaces. With `wide` (ground heights over every runway's whole area, owner
 * 26 Nov 2026: "assess only where the max aerodrome area is") the whole area is assessed on the real ground. Until it
 * has loaded: the AOI's own grid near the AOI and the ground taken level with the runway elsewhere.
 */
export function zoneCollection(prepared: readonly PreparedRunway[], turbine: { hubM: number; rotorM: number }, grid: TerrainGrid | null | undefined, boundaryBox: [number, number, number, number] | null, wide: TerrainGrid | null = null): FeatureCollection {
  if (!prepared.length) return empty();
  const poly = ([x0, y0, x1, y1]: [number, number, number, number]) => [[fromMga(x0, y0), fromMga(x1, y0), fromMga(x1, y1), fromMga(x0, y1), fromMga(x0, y0)]];
  if (wide) {
    // One shape whose edges follow the surfaces' outlines where they are the edge (land.ts runwayZoneShape).
    const shape = runwayZoneShape(prepared, turbine, wide, reachBoxOf(prepared));
    return { type: 'FeatureCollection', features: shape ? [{ type: 'Feature', properties: { level: false }, geometry: shape }] : [] };
  }
  if (!boundaryBox) return empty();
  const box: [number, number, number, number] = grid
    ? [grid.x0, grid.y0, grid.x0 + (grid.cols - 1) * grid.step, grid.y0 + (grid.rows - 1) * grid.step]
    : [boundaryBox[0] - 500, boundaryBox[1] - 500, boundaryBox[2] + 500, boundaryBox[3] + 500];
  const rects = zoneRects(prepared, turbine, grid, box);
  // Beyond the AOI's ground heights the rest of the restriction, out to each runway's full reach, with the ground taken
  // level with the runway (100 m cells): only a part was drawn before, cut off square (owner, 26 Nov 2026).
  const reach: [number, number, number, number] = [
    Math.min(box[0], ...prepared.map((rw) => rw.mx - rw.reach)),
    Math.min(box[1], ...prepared.map((rw) => rw.my - rw.reach)),
    Math.max(box[2], ...prepared.map((rw) => rw.mx + rw.reach)),
    Math.max(box[3], ...prepared.map((rw) => rw.my + rw.reach)),
  ];
  const outer = zoneRects(prepared, turbine, null, reach, { stepM: 100, skip: box });
  const features: Feature[] = [];
  if (rects.length) features.push({ type: 'Feature', properties: { level: false }, geometry: { type: 'MultiPolygon', coordinates: rects.map(poly) } });
  if (outer.length) features.push({ type: 'Feature', properties: { level: true }, geometry: { type: 'MultiPolygon', coordinates: outer.map(poly) } });
  return { type: 'FeatureCollection', features };
}

function mgaBox(geometry: unknown): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = toMga(c[0] as number, c[1] as number);
      box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk((geometry as { coordinates?: unknown } | null)?.coordinates);
  return box;
}

/** The map part of the runway choices (created by MapController once the map has loaded). */
export class RunwayMapPart {
  private readonly map: MapLibreMap;
  // Opens to the right of the runway (the panel is on the left).
  readonly cardPopup = new Popup({ maxWidth: '340px', className: 'dwelling-card', closeOnClick: false, offset: 14, focusAfterOpen: false, anchor: 'left' });
  private placing = false;
  private readonly unsubscribe: (() => void)[] = [];
  private frame = 0;
  private wasOn = false;

  constructor(map: MapLibreMap, host: HTMLElement, onShownChange: () => void) {
    this.map = map;
    this.cardPopup.setDOMContent(host);
    this.cardPopup.on('close', () => {
      if (!this.placing) runwayActions.closeCard();
    });
    const later = (): void => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => {
        const on = runwaysOn();
        if (on !== this.wasOn) {
          this.wasOn = on;
          onShownChange();
        }
        if (on) runwayActions.ensure();
        this.redraw();
      });
    };
    this.unsubscribe.push(
      useRunways.subscribe(later),
      useStore.subscribe((s, prev) => {
        if (s.openAoi !== prev.openAoi || s.editor !== prev.editor || shownView(s.turbines)?.settings.turbine !== shownView(prev.turbines)?.settings.turbine || s.turbines?.land !== prev.turbines?.land) later();
      }),
    );
  }

  static readonly SOURCES = [RW_LINES, RW_SURFACES, RW_ZONE];

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.cardPopup.remove();
    for (const u of this.unsubscribe) u();
    this.set3d(false);
    this.drawDot?.remove();
  }

  /** The Airports 3D view: the main map's 3D (shared with Topography) with the airspace and the turbines. */
  private on3d = false;
  private meshKey = '';
  private shapesKey = '';
  private eyeSeen = 0;
  private riseSeen = 0;

  private set3d(on: boolean): void {
    if (on === this.on3d) return;
    this.on3d = on;
    if (on) show3d(this.map, 'airports');
    else {
      if (this.map.getLayer(AIRSPACE_LAYER)) this.map.removeLayer(AIRSPACE_LAYER);
      set3dShapes(this.map, 'airport-turbines', []);
      hide3d(this.map, 'airports');
    }
    this.meshKey = '';
    this.shapesKey = '';
  }

  private draw3d(prepared: readonly PreparedRunway[], choices: RunwayChoices, turbine: { hubM: number; rotorM: number } | undefined, wide: TerrainGrid | null): void {
    const r = useRunways.getState();
    if (r.eye !== this.eyeSeen) {
      this.eyeSeen = r.eye;
      eyeLevel(this.map, 1.7);
    }
    if (r.rise !== this.riseSeen) {
      this.riseSeen = r.rise;
      riseUp(this.map);
    }
    const mk = `${JSON.stringify(choices)}|${wide?.id ?? '-'}`;
    if (mk !== this.meshKey) {
      this.meshKey = mk;
      if (this.map.getLayer(AIRSPACE_LAYER)) this.map.removeLayer(AIRSPACE_LAYER);
      // Under the 3D shapes (the turbines stand in front of it).
      if (prepared.length) this.map.addLayer(airspaceLayer(airspaceMesh(prepared, reachBoxOf(prepared), wide)), this.map.getLayer(SHAPES_SOLID) ? SHAPES_SOLID : undefined);
    }
    const t = aoiTurbines();
    const size = turbine ?? t?.model;
    const sk = `${mk}|${size?.hubM}|${size?.rotorM}|${t?.windFromDeg}|${JSON.stringify(t?.turbines.map((x) => [x.lon, x.lat]) ?? [])}`;
    if (sk !== this.shapesKey) {
      this.shapesKey = sk;
      const grid = wide ?? currentTerrain();
      set3dShapes(
        this.map,
        'airport-turbines',
        size && t
          ? t.turbines.flatMap((x) => {
              const pokes = spotAnswer(prepared, x.lon, x.lat, size, grid).pokes;
              return turbineExtrusions(x.lon, x.lat, size, t.windFromDeg, x.id).map((e) => (pokes ? { ...e, color: RUNWAY_COLORS.zone } : e));
            })
          : [],
      );
    }
  }

  private memo: { key: unknown[]; zone: FeatureCollection } | null = null;
  private linesKey: unknown[] | null = null;
  /** Ground heights over the sized runways' whole area (loaded once per area). */
  private wide: { key: string; grid: TerrainGrid | null } | null = null;

  private wideGrid(prepared: readonly PreparedRunway[]): TerrainGrid | null {
    if (!prepared.length) return null;
    const box = reachBoxOf(prepared);
    const key = box.map((v) => Math.round(v / 100)).join(',');
    if (this.wide?.key !== key) {
      const mine = { key, grid: null as TerrainGrid | null };
      this.wide = mine;
      groundOver(box)
        .then((g) => {
          if (this.wide !== mine) return;
          mine.grid = g;
          this.memo = null;
          this.redraw();
        })
        .catch(() => undefined); // stays on the level-ground estimate
    }
    return this.wide.grid;
  }

  redraw(): void {
    const on = runwaysOn();
    const r = useRunways.getState();
    const s = useStore.getState();
    const choices = choicesOf(s.openAoi);
    const prepared = preparedRunways(choices);
    // Only when what they show has changed (redraw runs on every change of the runway state).
    const linesKey = [on, r.list, choices, r.card?.id ?? null];
    if (!this.linesKey || this.linesKey.some((v, i) => v !== linesKey[i])) {
      this.linesKey = linesKey;
      this.setData(RW_LINES, on ? runwayLineCollection(r.list ?? [], choices, r.card?.id ?? null) : empty());
      this.setData(RW_SURFACES, on ? surfaceCollection(prepared) : empty());
    }
    // The Turbines section's size when open, else the AOI's saved one (the red zone shows with Turbines closed too).
    const turbine = shownView(s.turbines)?.settings.turbine ?? aoiTurbines()?.model;
    const grid = currentTerrain();
    const boundary = s.openAoi?.version?.derived?.boundary ?? null;
    const wide = on ? this.wideGrid(prepared) : null;
    const key = [choices, turbine?.hubM, turbine?.rotorM, grid, boundary, on, wide];
    if (!this.memo || this.memo.key.some((v, i) => v !== key[i])) this.memo = { key, zone: on && turbine ? zoneCollection(prepared, turbine, grid, mgaBox(boundary), wide) : empty() };
    // The 3D view only while Airports is in front with a sized runway.
    const want3d = on && useRunways.getState().view3d && prepared.length > 0;
    if (!on && useRunways.getState().view3d) runwayActions.set3d(false);
    this.set3d(want3d);
    if (want3d) this.draw3d(prepared, choices, turbine, wide);
    this.setData(RW_ZONE, this.memo.zone);
    this.placeCard(on);
  }

  private placeCard(on: boolean): void {
    const card = useRunways.getState().card;
    let at: [number, number] | null = null;
    if (on && card) {
      if (card.spot) at = card.spot;
      else {
        const info = useRunways.getState().list?.find((x) => x.id === card.id);
        const ends = info?.ends ?? choicesOf()[card.id]?.ends;
        if (ends) at = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
      }
    }
    this.placing = true;
    try {
      if (!at) this.cardPopup.remove();
      else {
        this.cardPopup.setLngLat(at);
        if (!this.cardPopup.isOpen()) this.cardPopup.addTo(this.map);
      }
    } finally {
      this.placing = false;
    }
  }

  private setData(id: string, data: FeatureCollection): void {
    (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  /** A click while Airports is in front: true when a runway (or a spot under a chosen runway's surfaces) answered it. */
  /** The first end of a runway being drawn. */
  private drawDot: Marker | null = null;

  click(e: MapMouseEvent): boolean {
    if (!runwaysOn()) return false;
    const drawing = useRunways.getState().drawing;
    if (drawing) {
      const at: [number, number] = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)];
      if (!drawing.first) {
        useRunways.setState({ drawing: { first: at } });
        this.drawDot?.remove();
        const el = document.createElement('div');
        el.className = 'runway-draw-dot';
        this.drawDot = new Marker({ element: el }).setLngLat(at).addTo(this.map);
        return true;
      }
      const a = drawing.first;
      const [ax, ay] = toMga(a[0], a[1]);
      const [bx, by] = toMga(at[0], at[1]);
      if (Math.hypot(bx - ax, by - ay) < 100) return true; // under 100 m: not a runway; keep drawing
      this.drawDot?.remove();
      this.drawDot = null;
      // Ground heights at both ends (the runway's level), from this computer's elevation file.
      const pad = 300;
      void groundOver([Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad], 200_000)
        .then((g) => [groundAt(g, ax, ay), groundAt(g, bx, by)] as [number | null, number | null])
        .catch(() => [null, null] as [number | null, number | null])
        .then((elev) => runwayActions.addDrawn(a, at, elev));
      useRunways.setState({ drawing: null });
      return true;
    }
    const px = 6;
    const layers = [RW_LINES_LAYER].filter((l) => this.map.getLayer(l));
    const hit = layers.length
      ? this.map.queryRenderedFeatures(
          [
            [e.point.x - px, e.point.y - px],
            [e.point.x + px, e.point.y + px],
          ],
          { layers },
        )[0]
      : undefined;
    if (hit) {
      runwayActions.openCard(String(hit.properties.id));
      return true;
    }
    // A spot under a chosen runway's surfaces: the card of the runway whose surface is lowest there.
    const prepared = preparedRunways(choicesOf());
    if (!prepared.length) return false;
    const [x, y] = toMga(e.lngLat.lng, e.lngLat.lat);
    let best: { id: string; limit: number } | null = null;
    for (const rw of prepared) {
      const s = surfaceAt(rw, x, y);
      if (Number.isFinite(s.limit) && (!best || s.limit < best.limit)) best = { id: rw.id, limit: s.limit };
    }
    if (!best) return false;
    runwayActions.openCard(best.id, [e.lngLat.lng, e.lngLat.lat]);
    return true;
  }
}
