// The Grid section on the map: proposed substations (purple squares), connection routes (purple lines), the route
// being drawn, and the map part that answers clicks while Grid is in front: double-click adds a substation, drag
// moves one, click opens a card (substation, route, an existing line, a station or a substation outline), "Add a
// substation" puts one at the next click, and "Draw a connection route" takes corners until a double-click or Enter. Preliminary prospecting information only.
import type { FeatureCollection } from 'geojson';
import { Marker, Popup, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent, type PointLike } from 'maplibre-gl';
import { BoundaryDistance, kmWords, linesOf, voltageWords, type ProposedSubstation } from '@webgis/geometry/grid';
import { layoutShapes, type BlockKind } from '@webgis/geometry/substationLayout';
import { isTyping } from '../dwellings/verifyInteraction';
import type { SyncEntry } from '../map/layerSync';
import { stationWord } from '../sections/sectionLayers';
import { focusOf, sectionsOf, useStore } from '../state/store';
import { sketchCollection } from '../turbines/turbineMap';
import { gridActions, useGrid, type GridView } from './gridActions';
import { cardBeside } from './cardPlace';

export const GR_SUBS = 'aoi-grid-substations';
export const GR_SUBS_LAYER = `${GR_SUBS}::points`;
export const GR_ROUTES = 'aoi-grid-routes';
export const GR_ROUTES_LAYER = `${GR_ROUTES}::line`;
export const GR_SKETCH = 'aoi-grid-sketch';
/** Substation layouts: fence, buffer, schematic blocks and busbars. */
export const GR_LAYOUT = 'aoi-grid-layouts';
export const GR_FENCE_LAYER = `${GR_LAYOUT}::fence-fill`;
/** Schematic block colours: strong enough to read over satellite imagery. */
export const BLOCK_COLORS: Record<BlockKind, string> = { hv: '#c77dff', transformer: '#ff9f1c', statcom: '#2ec4b6', switchroom: '#4cc9f0', control: '#ffd166' };
export const GRID_COLORS = { substation: '#7b2cbf', route: '#7b2cbf', current: '#00b3ff' } as const;

const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const vis = (on: boolean): 'visible' | 'none' => (on ? 'visible' : 'none');

export function substationCollection(v: GridView | null, current: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (v?.substations ?? []).map((s) => ({ type: 'Feature', properties: { id: s.id, name: s.name, cur: s.id === current, lay: !!s.layout }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
  };
}

/** Every substation layout drawn (fence, buffer, blocks, busbars), each at its substation point. */
export function layoutCollection(subs: readonly ProposedSubstation[], current: string | null): FeatureCollection {
  const features: FeatureCollection['features'] = [];
  for (const s of subs) {
    if (!s.layout) continue;
    const sh = layoutShapes(s.lon, s.lat, s.layout);
    const cur = s.id === current;
    features.push({ type: 'Feature', properties: { id: s.id, kind: 'buffer', cur }, geometry: { type: 'LineString', coordinates: sh.buffer } });
    features.push({ type: 'Feature', properties: { id: s.id, kind: 'fence', cur }, geometry: { type: 'Polygon', coordinates: [sh.fence] } });
    for (const b of sh.blocks) features.push({ type: 'Feature', properties: { id: s.id, kind: 'block', block: b.kind, color: BLOCK_COLORS[b.kind] }, geometry: { type: 'Polygon', coordinates: [b.ring] } });
    for (const line of sh.busbars) features.push({ type: 'Feature', properties: { id: s.id, kind: 'bus' }, geometry: { type: 'LineString', coordinates: line } });
  }
  return { type: 'FeatureCollection', features };
}

export function routeCollection(v: GridView | null, current: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (v?.routes ?? []).map((r) => ({ type: 'Feature', properties: { id: r.id, name: r.name, cur: r.id === current }, geometry: { type: 'LineString', coordinates: r.coordinates } })),
  };
}

export function gridEntries(on: boolean, drawing: boolean): SyncEntry[] {
  return [
    {
      id: GR_SKETCH,
      shown: drawing,
      source: { id: GR_SKETCH, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${GR_SKETCH}::line`, type: 'line', source: GR_SKETCH, filter: ['==', ['get', 'kind'], 'line'], layout: { visibility: vis(drawing) }, paint: { 'line-color': GRID_COLORS.route, 'line-width': 2.5, 'line-dasharray': [2, 1] } },
        { id: `${GR_SKETCH}::vertex`, type: 'circle', source: GR_SKETCH, filter: ['==', ['get', 'kind'], 'vertex'], layout: { visibility: vis(drawing) }, paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': GRID_COLORS.route, 'circle-stroke-width': 2 } },
      ],
    },
    {
      id: GR_SUBS,
      shown: on,
      source: { id: GR_SUBS, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${GR_SUBS}::current`, type: 'circle', source: GR_SUBS, filter: ['==', ['get', 'cur'], true], layout: { visibility: vis(on) }, paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': GRID_COLORS.current, 'circle-stroke-width': 3 } },
        {
          id: GR_SUBS_LAYER,
          type: 'symbol',
          source: GR_SUBS,
          layout: { visibility: vis(on), 'icon-image': 'symbol-square', 'icon-size': 0.6, 'icon-allow-overlap': true },
          // With a layout drawn, the square fades at close zoom so the schematic under it reads.
          paint: { 'icon-color': GRID_COLORS.substation, 'icon-halo-color': '#ffffff', 'icon-halo-width': 1.5, 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 15, 1, 16.5, ['case', ['get', 'lay'], 0.35, 1]] },
        },
      ],
    },
    {
      id: GR_ROUTES,
      shown: on,
      source: { id: GR_ROUTES, spec: { type: 'geojson', data: empty() } },
      specs: [
        { id: `${GR_ROUTES}::casing`, type: 'line', source: GR_ROUTES, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': ['case', ['get', 'cur'], GRID_COLORS.current, '#ffffff'], 'line-width': 6 } },
        { id: GR_ROUTES_LAYER, type: 'line', source: GR_ROUTES, layout: { visibility: vis(on), 'line-join': 'round' }, paint: { 'line-color': GRID_COLORS.route, 'line-width': 3 } },
      ],
    },
    {
      id: GR_LAYOUT,
      shown: on,
      source: { id: GR_LAYOUT, spec: { type: 'geojson', data: empty() } },
      specs: [
        // The buffer (an estimate): white dashes on a dark casing, clear over imagery and pale ground alike.
        { id: `${GR_LAYOUT}::buffer-casing`, type: 'line', source: GR_LAYOUT, filter: ['==', ['get', 'kind'], 'buffer'], layout: { visibility: vis(on) }, paint: { 'line-color': 'rgba(20,0,40,0.55)', 'line-width': 3.5 } },
        { id: `${GR_LAYOUT}::buffer`, type: 'line', source: GR_LAYOUT, filter: ['==', ['get', 'kind'], 'buffer'], layout: { visibility: vis(on) }, paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-dasharray': [3, 2] } },
        { id: GR_FENCE_LAYER, type: 'fill', source: GR_LAYOUT, filter: ['==', ['get', 'kind'], 'fence'], layout: { visibility: vis(on) }, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.22 } },
        { id: `${GR_LAYOUT}::block`, type: 'fill', source: GR_LAYOUT, minzoom: 14, filter: ['==', ['get', 'kind'], 'block'], layout: { visibility: vis(on) }, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.9 } },
        { id: `${GR_LAYOUT}::block-line`, type: 'line', source: GR_LAYOUT, minzoom: 14, filter: ['==', ['get', 'kind'], 'block'], layout: { visibility: vis(on) }, paint: { 'line-color': '#2b1240', 'line-width': 1 } },
        { id: `${GR_LAYOUT}::bus`, type: 'line', source: GR_LAYOUT, minzoom: 14, filter: ['==', ['get', 'kind'], 'bus'], layout: { visibility: vis(on), 'line-cap': 'butt' }, paint: { 'line-color': '#240046', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1, 18, 4] } },
        { id: `${GR_LAYOUT}::fence-casing`, type: 'line', source: GR_LAYOUT, filter: ['==', ['get', 'kind'], 'fence'], layout: { visibility: vis(on), 'line-join': 'miter' }, paint: { 'line-color': ['case', ['get', 'cur'], GRID_COLORS.current, '#ffffff'], 'line-width': 5 } },
        { id: `${GR_LAYOUT}::fence`, type: 'line', source: GR_LAYOUT, filter: ['==', ['get', 'kind'], 'fence'], layout: { visibility: vis(on), 'line-join': 'miter' }, paint: { 'line-color': GRID_COLORS.substation, 'line-width': 2.5 } },
      ],
    },
  ];
}

const get = useStore.getState;
export const gridDisplayOn = (): boolean => {
  const s = get();
  return !s.editor && !!useGrid.getState().view && sectionsOf(s.openAoi).includes('grid');
};
const inFront = (): boolean => gridDisplayOn() && focusOf(get().openAoi) === 'grid';

/** The map part of Grid (created by MapController once the map has loaded). */
export class GridMapPart {
  private readonly map: MapLibreMap;
  private dragging: { id: string; x: number; y: number; moved: boolean; dLon: number; dLat: number } | null = null;
  private labels: Marker[] = [];
  private labelled: readonly ProposedSubstation[] | null = null;
  private cursor: number[] | null = null;
  readonly cardPopup = new Popup({ maxWidth: '320px', className: 'dwelling-card', closeOnClick: false, offset: 12, focusAfterOpen: false });
  private placing = false;

  private readonly host: HTMLElement;

  constructor(map: MapLibreMap, host: HTMLElement) {
    this.map = map;
    this.host = host;
    this.cardPopup.setDOMContent(host);
    this.cardPopup.on('close', () => {
      if (!this.placing && useGrid.getState().view?.card) gridActions.closeCard();
    });
    map.on('mousedown', this.onDown);
    map.on('mousemove', this.onMove);
    map.on('mouseup', this.onUp);
    map.on('dblclick', this.onDoubleClick);
    map.on('zoomend', this.onZoom);
    window.addEventListener('keydown', this.onKey);
  }

  destroy(): void {
    this.cardPopup.remove();
    this.clearLabels();
    this.map.off('zoomend', this.onZoom);
    window.removeEventListener('keydown', this.onKey);
  }

  static readonly SOURCES = [GR_SUBS, GR_ROUTES, GR_SKETCH, GR_LAYOUT];

  /** Data and the card follow the working copy. */
  draw(v: GridView | null, prev: GridView | null | undefined): void {
    const cur = v?.card && v.card.kind !== 'info' ? v.card.id : null;
    if (!prev || v?.substations !== prev.substations || v?.card !== prev.card) {
      this.setData(GR_SUBS, substationCollection(v, cur));
      this.setData(GR_LAYOUT, layoutCollection(v?.substations ?? [], cur));
      this.placeLabels(v?.substations ?? null, !prev);
    }
    if (!prev || v?.routes !== prev.routes || v?.card !== prev.card) this.setData(GR_ROUTES, routeCollection(v, cur));
    if (!prev || v?.drawing !== prev.drawing || v?.placing !== prev.placing) {
      if (!v?.drawing) this.cursor = null;
      this.setData(GR_SKETCH, sketchCollection(v?.drawing ? v.drawing : null, this.cursor));
      this.map.getCanvas().style.cursor = v?.drawing || v?.placing ? 'crosshair' : '';
    }
    if (!prev || v?.card !== prev.card || v?.substations !== prev.substations || v?.routes !== prev.routes) this.placeCard(v);
  }

  redraw(): void {
    this.draw(useGrid.getState().view, null);
  }

  private placeCard(v: GridView | null): void {
    let at: [number, number] | null = null;
    const c = v?.card;
    if (c?.kind === 'substation') {
      const s = v!.substations.find((x) => x.id === c.id);
      if (s) at = [s.lon, s.lat];
    } else if (c?.kind === 'route') {
      const r = v!.routes.find((x) => x.id === c.id);
      if (r) at = r.coordinates[Math.floor(r.coordinates.length / 2)]!;
    } else if (c?.kind === 'info') at = [c.lon, c.lat];
    const sub = c?.kind === 'substation' ? v!.substations.find((x) => x.id === c.id) : undefined;
    this.placing = true;
    try {
      if (!at || !gridDisplayOn()) this.cardPopup.remove();
      else if (sub) this.placeBeside(sub);
      else {
        this.cardPopup.options.anchor = undefined;
        this.cardPopup.setOffset(12);
        this.host.style.maxHeight = '';
        this.cardPopup.setLngLat(at);
        if (!this.cardPopup.isOpen()) this.cardPopup.addTo(this.map);
      }
    } finally {
      this.placing = false;
    }
  }

  /**
   * The substation's card beside its footprint (fence and buffer), not on it, below the map's top bar, and scrolling
   * inside when taller than the room left (grid/cardPlace.ts; owner QA, 30 Nov 2026).
   */
  private placeBeside(s: ProposedSubstation): void {
    const ring = s.layout ? layoutShapes(s.lon, s.lat, s.layout).buffer : [[s.lon, s.lat]];
    const pts = ring.map((p) => this.map.project(p as [number, number]));
    const box = { left: Math.min(...pts.map((p) => p.x)) - 10, right: Math.max(...pts.map((p) => p.x)) + 10, top: Math.min(...pts.map((p) => p.y)) - 10, bottom: Math.max(...pts.map((p) => p.y)) + 10 };
    const canvas = this.map.getCanvas();
    const panel = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--panel-width'), 10) || 0;
    const place = cardBeside(box, { width: canvas.clientWidth, height: canvas.clientHeight, left: panel + 20 });
    this.cardPopup.options.anchor = place.anchor;
    this.cardPopup.setOffset(0);
    this.host.style.maxHeight = `${Math.round(place.maxHeight - 24)}px`;
    this.cardPopup.setLngLat(this.map.unproject([place.x, place.y]));
    // Opens it too: only moving it left a closed card closed, so no substation card ever showed (30 Nov 2026).
    if (!this.cardPopup.isOpen()) this.cardPopup.addTo(this.map);
  }

  private clearLabels(): void {
    for (const m of this.labels) m.remove();
    this.labels = [];
    this.labelled = null;
  }

  /** Small HTML labels on the schematic blocks (the map has no fonts of its own), once a fence is about 220 px long. */
  private placeLabels(subs: readonly ProposedSubstation[] | null, force = false): void {
    if (!force && subs === this.labelled) return;
    this.clearLabels();
    if (!subs || !gridDisplayOn() || this.dragging?.moved) return;
    this.labelled = subs;
    // MapLibre's zoom counts 512 px tiles.
    const metresPerPx = (78271.51696 * Math.cos((this.map.getCenter().lat * Math.PI) / 180)) / 2 ** this.map.getZoom();
    for (const s of subs) {
      if (!s.layout) continue;
      const sh = layoutShapes(s.lon, s.lat, s.layout);
      const px = sh.option.lengthM / metresPerPx;
      if (px < 220) continue;
      for (const b of sh.blocks) {
        const el = document.createElement('div');
        el.textContent = b.label;
        el.style.cssText = `font: 600 ${px > 420 ? 11 : 9.5}px/1.1 system-ui, sans-serif; color: #1a0033; background: rgba(255,255,255,0.85); padding: 1px 3px; border-radius: 3px; pointer-events: none; white-space: nowrap;`;
        this.labels.push(new Marker({ element: el }).setLngLat(b.centre).addTo(this.map));
      }
    }
  }

  /** After each map sync: the block labels go with the section's layers (on or off). */
  shown(on: boolean): void {
    if (!on && this.labels.length) this.clearLabels();
    else if (on && !this.labelled) this.placeLabels(useGrid.getState().view?.substations ?? null, true);
  }

  private readonly onZoom = (): void => {
    const v = useGrid.getState().view;
    this.placeLabels(v?.substations ?? null, true);
    // The footprint grew or shrank on screen: the substation's card beside it again.
    if (v?.card?.kind === 'substation' && this.cardPopup.isOpen()) this.placeCard(v);
  };

  private setData(id: string, data: FeatureCollection): void {
    (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  private hit(point: PointLike & { x: number; y: number }, layers: string[], px = 6) {
    const ok = layers.filter((l) => this.map.getLayer(l) && this.map.getLayoutProperty(l, 'visibility') !== 'none');
    if (!ok.length) return [];
    return this.map.queryRenderedFeatures(
      [
        [point.x - px, point.y - px],
        [point.x + px, point.y + px],
      ],
      { layers: ok },
    );
  }

  /** A click while Grid is in front: true when Grid answered it. */
  click(e: MapMouseEvent): boolean {
    if (!inFront()) return false;
    const v = useGrid.getState().view!;
    // "Add a substation": this click only places it (no card of what is under it).
    if (gridActions.placeSubstation(e.lngLat.lng, e.lngLat.lat)) return true;
    if (v.drawing) {
      gridActions.addCorner(e.lngLat.lng, e.lngLat.lat);
      return true;
    }
    const sub = this.hit(e.point, [GR_SUBS_LAYER])[0];
    if (sub) {
      gridActions.openCard({ kind: 'substation', id: String(sub.properties.id) });
      return true;
    }
    const route = this.hit(e.point, [GR_ROUTES_LAYER])[0];
    if (route) {
      gridActions.openCard({ kind: 'route', id: String(route.properties.id) });
      return true;
    }
    const fence = this.hit(e.point, [GR_FENCE_LAYER], 0)[0];
    if (fence) {
      gridActions.openCard({ kind: 'substation', id: String(fence.properties.id) });
      return true;
    }
    // Existing network (the catalogue layers the section shows).
    const station = this.hit(e.point, ['terminal-stations'])[0];
    if (station) {
      const p = station.properties as Record<string, unknown>;
      gridActions.openCard({ kind: 'info', lon: e.lngLat.lng, lat: e.lngLat.lat, title: `${stationWord() === 'substation' ? 'Substation' : 'Terminal station'}: ${String(p.name ?? '').trim() || 'unnamed'}`, rows: [p.voltage_kv ? `${p.voltage_kv} kV` : '', String(p.operator ?? '').trim(), String(p.status ?? '').trim()].filter(Boolean) });
      return true;
    }
    const line = this.hit(e.point, ['transmission-lines'], 4)[0];
    if (line) {
      const p = line.properties as Record<string, unknown>;
      const boundary = get().openAoi?.version?.derived?.boundary;
      let m = Infinity;
      if (boundary) {
        const bd = new BoundaryDistance(boundary);
        for (const l of linesOf(line.geometry as { type: string; coordinates: unknown })) m = Math.min(m, bd.toLine(l));
      }
      gridActions.openCard({
        kind: 'info',
        lon: e.lngLat.lng,
        lat: e.lngLat.lat,
        title: `Transmission line: ${voltageWords(Number(p.capacitykv) || null)}`,
        rows: [String(p.name ?? '').trim() || 'No name in the data', Number.isFinite(m) ? (m <= 0.5 ? 'Crosses the AOI' : `${kmWords(m)} from the AOI (this piece)`) : '', String(p.status ?? '').trim()].filter(Boolean),
      });
      return true;
    }
    const outline = this.hit(e.point, ['substation-outlines'], 4)[0];
    if (outline) {
      gridActions.openCard({ kind: 'info', lon: e.lngLat.lng, lat: e.lngLat.lat, title: `Substation: ${String((outline.properties as Record<string, unknown>).name ?? '').trim() || 'unnamed'}`, rows: ['Existing substation footprint (read only)'] });
      return true;
    }
    return false;
  }

  private readonly onDown = (e: MapMouseEvent): void => {
    if (!inFront() || e.originalEvent.button !== 0 || useGrid.getState().view?.drawing || useGrid.getState().view?.placing) return;
    // The square or anywhere inside a layout's fence picks the substation up.
    const sub = this.hit(e.point, [GR_SUBS_LAYER])[0] ?? this.hit(e.point, [GR_FENCE_LAYER], 0)[0];
    const s = sub && useGrid.getState().view?.substations.find((x) => x.id === String(sub.properties.id));
    if (!s) return;
    e.preventDefault(); // dragging a substation must not pan the map
    this.dragging = { id: s.id, x: e.point.x, y: e.point.y, moved: false, dLon: s.lon - e.lngLat.lng, dLat: s.lat - e.lngLat.lat };
  };

  private readonly onMove = (e: MapMouseEvent): void => {
    const v = useGrid.getState().view;
    if (v?.drawing && inFront()) {
      this.cursor = [e.lngLat.lng, e.lngLat.lat];
      this.setData(GR_SKETCH, sketchCollection(v.drawing, this.cursor));
      return;
    }
    const d = this.dragging;
    if (!d) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < 6) return;
    if (!d.moved) this.clearLabels();
    d.moved = true;
    this.map.getCanvas().style.cursor = 'grabbing';
    const s = v?.substations.find((x) => x.id === d.id);
    if (s && v) {
      // The footprint follows while dragging.
      const subs = v.substations.map((x) => (x.id === d.id ? { ...x, lon: e.lngLat.lng + d.dLon, lat: e.lngLat.lat + d.dLat } : x));
      this.setData(GR_SUBS, substationCollection({ ...v, substations: subs }, null));
      this.setData(GR_LAYOUT, layoutCollection(subs, null));
    }
  };

  private readonly onUp = (e: MapMouseEvent): void => {
    const d = this.dragging;
    this.dragging = null;
    if (!d) return;
    this.map.getCanvas().style.cursor = '';
    if (d.moved) {
      gridActions.moveSubstation(d.id, e.lngLat.lng + d.dLon, e.lngLat.lat + d.dLat);
      this.placeLabels(useGrid.getState().view?.substations ?? null, true);
    }
  };

  private readonly onDoubleClick = (e: MapMouseEvent): void => {
    if (!inFront()) return;
    e.preventDefault();
    const v = useGrid.getState().view;
    if (v?.drawing) {
      gridActions.undoCorner(); // the double-click's two clicks added the last corner twice
      const problem = gridActions.finishRoute();
      if (problem) useStore.setState({ notice: problem });
      return;
    }
    if (this.hit(e.point, [GR_SUBS_LAYER])[0] || this.hit(e.point, [GR_FENCE_LAYER], 0)[0]) return;
    gridActions.addSubstation(e.lngLat.lng, e.lngLat.lat);
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (!inFront() || isTyping(e.target)) return;
    const v = useGrid.getState().view;
    if (v?.placing && e.key === 'Escape') {
      gridActions.stopPlacing();
      e.preventDefault();
      return;
    }
    if (v?.drawing) {
      if (e.key === 'Enter') {
        const problem = gridActions.finishRoute();
        if (problem) useStore.setState({ notice: problem });
      } else if (e.key === 'Escape') gridActions.cancelRoute();
      else if (e.key === 'Backspace') gridActions.undoCorner();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && v?.card) gridActions.closeCard();
    else if (e.key === 'Delete' && v?.card?.kind === 'substation') gridActions.removeSubstation(v.card.id);
    else if (e.key === 'Delete' && v?.card?.kind === 'route') gridActions.removeRoute(v.card.id);
  };
}
