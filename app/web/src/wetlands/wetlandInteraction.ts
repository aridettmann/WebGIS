// Brolga & wetlands on the map. With the section on, clicking a wetland opens its card (Shift+click adds it to the
// selection). While the section is in front, Shift+drag draws a box that selects the wetlands in it; a plain drag
// pans as usual. Keys (never while typing): 1 Not a wetland, 2 Wetland, 3 Possible Brolga breeding, 4 Brolga
// breeding (the selection, the current wetland in check mode, or the open card); in check mode Space skips, ← goes
// back, Escape leaves (the camera returns); Ctrl+Z undoes. Drawing a wetland: click corners, double-click or Enter
// finishes, Backspace takes back a corner, Escape stops. Also keeps the section's map data and camera in step.
import type { FeatureCollection } from 'geojson';
import { Marker, Popup, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent, type PointLike } from 'maplibre-gl';
import { checkDrawnArea, drawnPolygon } from '@webgis/geometry/drawing';
import type { MultiPolygon } from '@webgis/geometry/wetlands';
import type { WetlandAnswer } from '@webgis/geometry/wetlands';
import { isTyping } from '../dwellings/verifyInteraction';
import type { SyncEntry } from '../map/layerSync';
import { focusOf, sectionsOf, useStore } from '../state/store';
import { sketchCollection } from '../turbines/turbineMap';
import { useTurbineUi } from '../turbines/turbineUi';
import { currentRules, wetlandActions } from './wetlandActions';
import { WETLAND_ROWS, wetlandBandAt } from './wetlandState';
import { explainInputOf, whyOf } from './explainData';
import { STEPS, WL_EXPLAIN, boundsOf, collection, explainEntry, litFeatures, stepFeatures, whyFeatures } from './explainMap';
import { recordCardLines } from './wetlandMap';
import {
  WL_PUBLISHED,
  WL_RECORDS,
  WL_SETBACKS,
  WL_SKETCH,
  WL_WETLANDS,
  WL_WETLANDS_FILL,
  publishedCollection,
  recordCollection,
  setbackCollection,
  wetlandCollection,
  wetlandLowerEntries,
  wetlandTopEntries,
  type WetlandDisplay,
} from './wetlandMap';

const get = useStore.getState;
type State = ReturnType<typeof get>;
const HIT_PX = 3;
const DRAG_PX = 4;

export type WetlandKey = WetlandAnswer | 'leave' | 'undo';

/** What a key does (pure, for tests). */
export function wetlandKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): WetlandKey | null {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') return 'undo';
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case '1':
      return 'not-wetland';
    case '2':
      return 'wetland';
    case '3':
      return 'possible-breeding';
    case '4':
      return 'breeding';
    case 'Escape':
      return 'leave';
    default:
      return null;
  }
}

/** What the section draws: only with the section on, an AOI open and no layout edit. */
export function wetlandDisplay(s: State): WetlandDisplay & { explain: boolean } {
  const on = !s.editor && !!s.wetlands && sectionsOf(s.openAoi).includes('wetlands');
  const ex = on ? s.wetlands?.explain : null;
  // "Show on the map" and "Why this buffer?" draw only their own layer: the section's rows step aside (not changed).
  const alone = !!ex && (ex.step !== null || ex.pick !== null);
  return { on, hidden: alone ? WETLAND_ROWS : (s.wetlands?.hidden ?? []), drawing: on && !!s.wetlands?.drawing, explain: !!ex };
}

/** The wetland setbacks in force on the land: the Turbines land's wetland exclusion for this AOI. */
export function setbackShape(s: State): MultiPolygon | null {
  const tv = s.turbines;
  if (!tv || !s.wetlands || tv.aoiId !== s.wetlands.aoiId) return null;
  return (tv.land.summary?.exclusions as Record<string, MultiPolygon | undefined> | undefined)?.wetlands ?? null;
}

interface Down {
  x: number;
  y: number;
  shift: boolean;
  moved: boolean;
}

export class WetlandMapPart {
  private readonly map: MapLibreMap;
  private down: Down | null = null;
  private box: HTMLDivElement | null = null;
  private cursor: number[] | null = null;
  private frame = 0;
  private boxActive = false;

  constructor(map: MapLibreMap) {
    this.map = map;
    map.on('mousedown', this.onDown);
    map.on('mousemove', this.onMove);
    map.on('mouseup', this.onUp);
    map.on('dblclick', this.onDoubleClick);
    window.addEventListener('mouseup', this.onWindowUp);
    window.addEventListener('keydown', this.onKeyDown);
    (globalThis as Record<string, unknown>).__webgisWetlands = () => {
      const wv = get().wetlands;
      const land = get().turbines?.land;
      const rule = land?.summary?.rules.find((r) => r.key === 'wetlands');
      return (
        wv && {
          status: wv.status,
          near: wv.effective.length,
          checked: wv.effective.filter((w) => w.checked).length,
          card: wv.card,
          selection: wv.selection,
          dirty: wv.dirty,
          saving: wv.saving,
          basedOn: wv.basedOn,
          land: land && { status: land.status, ms: land.summary?.ms, recomputed: land.summary?.recomputed, wetlandsOn: rule?.on, wetlandsHa: rule?.excludedHa, availableHa: land.summary?.availableHa },
        }
      );
    };
    (globalThis as Record<string, unknown>).__webgisWetlandScreen = (key: string) => {
      const w = get().wetlands?.effective.find((x) => x.key === key);
      if (!w) return null;
      // A point inside the wetland (its box's middle can lie outside an odd shape), for tests that click it.
      const inside = (lon: number, lat: number): boolean =>
        w.parts.some((p) => {
          let hit = false;
          for (const ring of p.coordinates)
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
              const [xi, yi] = ring[i]!;
              const [xj, yj] = ring[j]!;
              if (yi! > lat !== yj! > lat && lon < xi! + ((lat - yi!) * (xj! - xi!)) / (yj! - yi!)) hit = !hit;
            }
          return hit;
        });
      for (let k = 1; k < 40; k++)
        for (let i = 1; i < k; i++) {
          const lon = w.bbox[0] + ((w.bbox[2] - w.bbox[0]) * i) / k;
          const lat = w.bbox[1] + ((w.bbox[3] - w.bbox[1]) * (k - i)) / k;
          if (inside(lon, lat)) return map.project([lon, lat]);
        }
      return map.project([(w.bbox[0] + w.bbox[2]) / 2, (w.bbox[1] + w.bbox[3]) / 2]);
    };
  }

  destroy(): void {
    this.infoPopup.remove();
    this.gapLabel?.remove();
    cancelAnimationFrame(this.frame);
    this.setBoxActive(false);
    window.removeEventListener('mouseup', this.onWindowUp);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  topEntries(s: State): SyncEntry[] {
    const d = wetlandDisplay(s);
    return [explainEntry(d.explain), ...wetlandTopEntries(d)];
  }

  lowerEntries(s: State): SyncEntry[] {
    return wetlandLowerEntries(wetlandDisplay(s));
  }

  static readonly SOURCES = [WL_RECORDS, WL_WETLANDS, WL_SETBACKS, WL_PUBLISHED, WL_SKETCH, WL_EXPLAIN];

  /** Shift+drag selects while the section is in front (and no other section's own mode is on). */
  private wantsBox(s: State): boolean {
    return wetlandDisplay(s).on && focusOf(s.openAoi) === 'wetlands' && !useTurbineUi.getState().edit;
  }

  private setBoxActive(on: boolean): void {
    if (on === this.boxActive) return;
    this.boxActive = on;
    this.cancel();
    if (on) this.map.boxZoom.disable();
    else this.map.boxZoom.enable();
  }

  /** Data, mode and camera follow the store. */
  onStore(s: State, prev: State | null): void {
    const wv = s.wetlands;
    const was = prev?.wetlands;
    this.setBoxActive(this.wantsBox(s));
    if (!prev || wv?.reference !== was?.reference) {
      this.setData(WL_RECORDS, recordCollection(wv?.reference ?? { breeding: [], sightings: [], flocking: [], goldenPlains: [], willatook: [] }));
      this.setData(WL_PUBLISHED, publishedCollection(wv?.reference ?? { breeding: [], sightings: [], flocking: [], goldenPlains: [], willatook: [] }));
    }
    if (!prev || wv?.effective !== was?.effective || wv?.selection !== was?.selection || wv?.card !== was?.card) {
      this.setData(WL_WETLANDS, wetlandCollection(wv?.effective ?? [], wv?.selection ?? [], wv?.card ?? null));
    }
    const shape = setbackShape(s);
    const corridors = s.turbines?.land.summary?.corridors ?? null;
    if (!prev || shape !== setbackShape(prev) || corridors !== (prev.turbines?.land.summary?.corridors ?? null)) this.setData(WL_SETBACKS, setbackCollection(shape, corridors));
    if (!prev || wv?.drawing !== was?.drawing) {
      if (!wv?.drawing) this.cursor = null;
      this.setData(WL_SKETCH, sketchCollection(wv?.drawing ?? null, this.cursor));
      this.map.getCanvas().style.cursor = wv?.drawing ? 'crosshair' : '';
    }
    this.onExplain(s, prev);
    const camera = wv?.camera;
    if (camera && camera.seq !== was?.camera?.seq) {
      if (camera.bbox) {
        const [w, so, e, n] = camera.bbox;
        this.map.fitBounds(
          [
            [w, so],
            [e, n],
          ],
          { padding: { top: 90, bottom: 90, left: 420, right: 90 }, maxZoom: 16, duration: 300 },
        );
      } else if (camera.center) this.map.easeTo({ center: camera.center, zoom: camera.zoom ?? this.map.getZoom(), duration: 300 });
    }
  }

  // ---- "How the buffers were worked out": its overlay, the measuring label, and the camera put back on close ----
  private savedCamera: { center: [number, number]; zoom: number; bearing: number; pitch: number } | null = null;
  private gapLabel: Marker | null = null;
  private shownExplain: unknown[] = [];

  private onExplain(s: State, prev: State | null): void {
    const wv = s.wetlands;
    const ex = wetlandDisplay(s).explain ? (wv?.explain ?? null) : null;
    const was = prev?.wetlands?.explain ?? null;
    if (ex && !this.savedCamera) {
      const c = this.map.getCenter();
      this.savedCamera = { center: [c.lng, c.lat], zoom: this.map.getZoom(), bearing: this.map.getBearing(), pitch: this.map.getPitch() };
    }
    if (!ex) {
      if (this.savedCamera && wv) this.map.jumpTo(this.savedCamera);
      this.savedCamera = null;
      this.gapLabel?.remove();
      this.gapLabel = null;
      if (this.shownExplain.length) this.setData(WL_EXPLAIN, collection([]));
      this.shownExplain = [];
      return;
    }
    const input = explainInputOf(s);
    if (!input) return;
    // A redraw (the overlay's source was just made): draw again, leave the camera alone.
    if (!prev) this.shownExplain = [];
    const lit = ex.hover ?? ex.lit;
    const why = whyOf(s, ex.pick);
    // Only redraw when something drawn changed (hovering the same box again costs nothing).
    const key = [input, ex.pick, ex.pick ? why : null, ex.step, ex.pick || ex.step !== null ? null : lit];
    if (key.length === this.shownExplain.length && key.every((v, i) => v === this.shownExplain[i])) return;
    this.shownExplain = key;
    const features = ex.pick ? whyFeatures(input, ex.pick, why) : ex.step !== null ? stepFeatures(STEPS[ex.step]!, input) : lit ? litFeatures(input, lit) : [];
    this.setData(WL_EXPLAIN, collection(features));
    // The distance on the measuring line.
    this.gapLabel?.remove();
    this.gapLabel = null;
    if (ex.pick && why?.gap && why.gap.m > 0) {
      const [a, b] = why.gap.line;
      const el = document.createElement('div');
      el.className = 'explain-gap';
      el.textContent = `${(why.gap.m / 1000).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;
      this.gapLabel = new Marker({ element: el }).setLngLat([(a![0]! + b![0]!) / 2, (a![1]! + b![1]!) / 2]).addTo(this.map);
    }
    // The camera: once to the whole 10 km area when the steps start, and to each picked wetland's reasons.
    const startSteps = ex.step !== null && (was?.step ?? null) === null && !ex.pick;
    const newPick = ex.pick && ex.pick !== (was?.pick ?? null);
    const box = !prev ? null : newPick ? boundsOf(features) : startSteps ? boundsOf(stepFeatures('ring', input).length ? stepFeatures('ring', input) : input.effective.map((w) => ({ type: 'Feature' as const, properties: {}, geometry: w.parts[0]! }))) : null;
    if (box)
      this.map.fitBounds(
        [
          [box[0], box[1]],
          [box[2], box[3]],
        ],
        { padding: this.explainPadding(), maxZoom: 15, duration: 0 },
      );
  }

  /** Room for the section panel on the left and the explainer on the right (less on a small window). */
  private explainPadding(): { top: number; bottom: number; left: number; right: number } {
    const { width, height } = this.map.getContainer().getBoundingClientRect();
    const side = Math.max(20, Math.min(440, (width - 160) / 2));
    return { top: Math.min(70, height / 6), bottom: Math.min(70, height / 6), left: Math.min(side, 300), right: side };
  }

  /** All the section's data again (after its sources were created). */
  redraw(): void {
    this.onStore(get(), null);
  }

  private setData(id: string, data: FeatureCollection): void {
    (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  /** The wetland under a screen point, if the section is on. */
  keyAt(point: PointLike & { x: number; y: number }): string | null {
    if (!this.map.getLayer(WL_WETLANDS_FILL) || this.map.getLayoutProperty(WL_WETLANDS_FILL, 'visibility') === 'none') return null;
    const hits = this.map.queryRenderedFeatures(
      [
        [point.x - HIT_PX, point.y - HIT_PX],
        [point.x + HIT_PX, point.y + HIT_PX],
      ],
      { layers: [WL_WETLANDS_FILL] },
    );
    // The smallest wetland under the mouse (a small wetland inside a large one stays clickable).
    let best: string | null = null;
    let bestArea = Infinity;
    for (const h of hits) {
      const key = String(h.properties.key);
      const w = get().wetlands?.effective.find((x) => x.key === key);
      const area = w ? (w.bbox[2] - w.bbox[0]) * (w.bbox[3] - w.bbox[1]) : Infinity;
      if (area < bestArea || best === null) {
        best = key;
        bestArea = area;
      }
    }
    return best;
  }

  /** A map click: a corner while drawing, else a wetland's card (Shift adds it to the selection). */
  click(e: MapMouseEvent): boolean {
    const s = get();
    if (!wetlandDisplay(s).on) return false;
    // With the explainer open, a wetland click asks "why this buffer?" instead of opening its card.
    const ex = s.wetlands?.explain;
    if (ex && !s.wetlands?.drawing) {
      const k = this.keyAt(e.point) ?? wetlandBandAt(s.wetlands!.effective, e.lngLat.lng, e.lngLat.lat);
      if (!k) return false;
      this.infoPopup.remove();
      wetlandActions.setExplain({ ...ex, pick: k, step: null, hover: null });
      return true;
    }
    if (s.wetlands?.drawing) {
      wetlandActions.addCorner(e.lngLat.lng, e.lngLat.lat);
      return true;
    }
    // A Brolga record (read-only card), then a wetland, then a wetland's setback band, then a published area.
    const record = this.recordAt(e.point);
    if (record) {
      this.info(e.lngLat.lng, e.lngLat.lat, recordCardLines(record));
      return true;
    }
    const key = this.keyAt(e.point) ?? (s.wetlands && !s.wetlands.hidden.includes('setbacks') ? wetlandBandAt(s.wetlands.effective, e.lngLat.lng, e.lngLat.lat) : null);
    if (key) {
      this.infoPopup.remove();
      wetlandActions.clickWetland(key, e.originalEvent.shiftKey);
      return true;
    }
    const published = this.publishedAt(e.point);
    if (published) {
      this.publishedCard(e.lngLat.lng, e.lngLat.lat, published);
      return true;
    }
    return false;
  }

  /** Small read-only or one-switch cards (records, published areas), in the same look as the other cards. */
  private readonly infoPopup = new Popup({ maxWidth: '300px', className: 'dwelling-card', closeOnClick: false, offset: 10, focusAfterOpen: false });

  private info(lon: number, lat: number, lines: { title: string; rows: string[] }): HTMLDivElement {
    wetlandActions.closeCard();
    const box = document.createElement('div');
    box.className = 'dw-card';
    const t = box.appendChild(document.createElement('p'));
    t.className = 'dw-card__what';
    t.textContent = lines.title;
    for (const r of lines.rows) {
      const p = box.appendChild(document.createElement('p'));
      p.className = 'dw-card__where';
      p.textContent = r;
    }
    this.infoPopup.setLngLat([lon, lat]).setDOMContent(box).addTo(this.map);
    return box;
  }

  closeInfo(): void {
    this.infoPopup.remove();
  }

  private recordAt(point: PointLike & { x: number; y: number }): { kind: string; lon: number; lat: number } | null {
    const layers = ['breeding', 'sighting'].map((k) => `${WL_RECORDS}::${k}`).filter((id) => this.map.getLayer(id) && this.map.getLayoutProperty(id, 'visibility') !== 'none');
    if (!layers.length) return null;
    const hits = this.map.queryRenderedFeatures(
      [
        [point.x - 5, point.y - 5],
        [point.x + 5, point.y + 5],
      ],
      { layers },
    );
    const h = hits.find((x) => x.properties.kind === 'breeding') ?? hits[0];
    if (!h) return null;
    const [lon, lat] = (h.geometry as { coordinates: number[] }).coordinates;
    return { kind: String(h.properties.kind), lon: lon!, lat: lat! };
  }

  private publishedAt(point: PointLike & { x: number; y: number }): 'brolgaGoldenPlains' | 'brolgaWillatook' | null {
    const id = `${WL_PUBLISHED}::published`;
    if (!this.map.getLayer(id) || this.map.getLayoutProperty(id, 'visibility') === 'none') return null;
    const hit = this.map.queryRenderedFeatures(point, { layers: [id] })[0];
    if (!hit) return null;
    return String(hit.properties.study) === 'willatook' ? 'brolgaWillatook' : 'brolgaGoldenPlains';
  }

  /** A published Brolga area: the study's name and the "Use in the layout" switch. */
  private publishedCard(lon: number, lat: number, key: 'brolgaGoldenPlains' | 'brolgaWillatook'): void {
    const on = currentRules()[key].on;
    const box = this.info(lon, lat, {
      title: key === 'brolgaWillatook' ? 'Published Brolga area — Willatook (2026)' : 'Published Brolga area — Golden Plains (2023)',
      rows: ['A buffer published by that project, used exactly as drawn.'],
    });
    const label = box.appendChild(document.createElement('label'));
    label.className = 'editor__check';
    const input = label.appendChild(document.createElement('input'));
    input.type = 'checkbox';
    input.className = 'checkbox';
    input.checked = on;
    input.addEventListener('change', () => wetlandActions.setRule(key, { on: input.checked }));
    label.appendChild(document.createTextNode(' Use in the layout (keeps turbines out)'));
  }

  private readonly onDown = (e: MapMouseEvent): void => {
    if (!this.boxActive || e.originalEvent.button !== 0 || get().wetlands?.drawing) return;
    const shift = e.originalEvent.shiftKey;
    if (shift) e.preventDefault();
    this.down = { x: e.point.x, y: e.point.y, shift, moved: false };
  };

  private readonly onMove = (e: MapMouseEvent): void => {
    if (get().wetlands?.drawing && wetlandDisplay(get()).on) {
      this.cursor = [e.lngLat.lng, e.lngLat.lat];
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => this.setData(WL_SKETCH, sketchCollection(get().wetlands?.drawing ?? null, this.cursor)));
      return;
    }
    const d = this.down;
    if (!d) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < DRAG_PX) return;
    d.moved = true;
    if (d.shift) this.drawBox(d.x, d.y, e.point.x, e.point.y);
  };

  private readonly onUp = (e: MapMouseEvent): void => {
    const d = this.down;
    if (!d) return;
    this.down = null;
    if (d.moved && d.shift) {
      this.removeBox();
      wetlandActions.select(this.keysInBox(d.x, d.y, e.point.x, e.point.y), true);
    }
  };

  private readonly onWindowUp = (e: MouseEvent): void => {
    if (this.down && e.target !== this.map.getCanvas()) this.cancel();
  };

  private readonly onDoubleClick = (e: MapMouseEvent): void => {
    if (!get().wetlands?.drawing || !wetlandDisplay(get()).on) return;
    e.preventDefault();
    // The double-click's two clicks added the last corner twice; one is enough.
    wetlandActions.undoCorner();
    this.finishDrawing();
  };

  private finishDrawing(): void {
    const d = get().wetlands?.drawing;
    if (!d) return;
    const check = checkDrawnArea(d);
    if (!check.ok) {
      useStore.setState({ notice: `The wetland was not added: ${check.message}` });
      return;
    }
    wetlandActions.finishDrawing(drawnPolygon(d) as Parameters<typeof wetlandActions.finishDrawing>[0]);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const s = get();
    const wv = s.wetlands;
    if (!wv || s.editor || isTyping(e.target) || !wetlandDisplay(s).on) return;
    if (wv.drawing) {
      if (e.key === 'Enter') this.finishDrawing();
      else if (e.key === 'Escape') wetlandActions.cancelDrawing();
      else if (e.key === 'Backspace') wetlandActions.undoCorner();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && wv.explain) {
      e.preventDefault();
      wetlandActions.setExplain(null);
      return;
    }
    const action = wetlandKey(e);
    if (!action) return;
    const front = focusOf(s.openAoi) === 'wetlands';
    // Answers for the selection or the open card; Escape closes; Ctrl+Z with the section in front.
    if (action === 'undo') {
      // Ctrl+Z is the AOI's one undo (state/undo.ts, App.tsx).
    } else if (action === 'leave') {
      if (wv.card) wetlandActions.closeCard();
      else if (wv.selection.length) wetlandActions.select([]);
    } else if ((wv.selection.length || wv.card) && front) {
      e.preventDefault();
      wetlandActions.answer(action);
    }
  };

  private cancel(): void {
    this.down = null;
    this.removeBox();
  }

  private drawBox(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.box) {
      this.box = document.createElement('div');
      this.box.className = 'verify-box';
      this.map.getContainer().appendChild(this.box);
    }
    Object.assign(this.box.style, { left: `${Math.min(x0, x1)}px`, top: `${Math.min(y0, y1)}px`, width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px` });
  }

  private removeBox(): void {
    this.box?.remove();
    this.box = null;
  }

  /** Wetlands drawn inside (or crossing) the screen box. */
  private keysInBox(x0: number, y0: number, x1: number, y1: number): string[] {
    if (!this.map.getLayer(WL_WETLANDS_FILL)) return [];
    const hits = this.map.queryRenderedFeatures(
      [
        [Math.min(x0, x1), Math.min(y0, y1)],
        [Math.max(x0, x1), Math.max(y0, y1)],
      ],
      { layers: [WL_WETLANDS_FILL] },
    );
    return [...new Set(hits.map((h) => String(h.properties.key)))];
  }
}
