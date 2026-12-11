// Turbines on the map (section rethink, rule 5: the same moves as checking dwellings).
// Outside edit mode (Turbines on): clicking a turbine opens its card, clicking a keep-out area opens its card,
// clicking land inside the AOI that is not free opens "Why can't I put one here?".
// Edit turbines: click selects (Shift adds), drag a turbine moves it (its ellipse and its neighbours' show, the
// marker turns red where it would be a problem), double-click empty map adds a turbine, Delete removes the
// selection, Shift+drag over empty map selects with a box, a plain drag pans, Escape leaves, Ctrl+Z undoes.
// Drawing a keep-out area: click corners, double-click or Enter finishes, Backspace takes back a corner, Escape
// cancels. Keys never fire while typing in a box.
import { Point, type GeoJSONSource, type Map as MapLibreMap, type MapMouseEvent, type PointLike } from 'maplibre-gl';
import { findProblems, type StoredTurbine } from '@webgis/geometry/turbines';
import { isTyping } from '../dwellings/verifyInteraction';
import { useStore } from '../state/store';
import { turbineActions } from './turbineActions';
import { accionaShown, shownView } from './shownLayout';
import { TB_DRAG, TB_ELLIPSES, TB_KEEPOUTS_FILL, TB_POINTS_LAYER, TB_SKETCH, dragCollection, sketchCollection } from './turbineMap';
import { turbineScreens } from './turbineScreens';
import { useTurbineUi } from './turbineUi';
import { dragIn3d } from './turbine3dMap';
import { SHAPE_LAYERS, cameraAt, is3d, set3dGrabTest } from '../topography/view3d';

const get = useStore.getState;
const ui = useTurbineUi.getState;
const HIT_PX = 7;
const DRAG_PX = 6;

interface Down {
  x: number;
  y: number;
  id: string | null;
  shift: boolean;
  moved: boolean;
}

/** Turbines within `reach` metres of a point (rough lon/lat distance; for drawing neighbours' ellipses). */
export function neighbours(turbines: readonly StoredTurbine[], lon: number, lat: number, reachM: number, except: string | null): StoredTurbine[] {
  const k = Math.cos((lat * Math.PI) / 180);
  const r = reachM / 111_320;
  return turbines.filter((t) => t.id !== except && Math.hypot((t.lon - lon) * k, t.lat - lat) <= r);
}

/** Whether a dragged turbine would break a spacing rule at this spot (cheap: only its neighbours). */
export function spacingProblem(id: string, lon: number, lat: number, near: readonly StoredTurbine[], model: Parameters<typeof findProblems>[1], wind: Parameters<typeof findProblems>[2]): boolean {
  const moved: StoredTurbine = { id, lon, lat, kept: true };
  return findProblems([moved, ...near], model, wind, null).some((p) => p.turbineId === id && (p.kind === 'too-close' || p.kind === 'in-ellipse'));
}

export class TurbineInteraction {
  private readonly map: MapLibreMap;
  private active = false;
  private down: Down | null = null;
  private box: HTMLDivElement | null = null;
  private frame = 0;
  private dragAt: { lon: number; lat: number } | null = null;
  /** Latest "why" answer for the dragged spot (by position key), so the marker turns red over excluded land. */
  private whyKey = '';
  private whyBad = false;
  private whyBusy = false;
  private cursor: number[] | null = null;

  constructor(map: MapLibreMap) {
    this.map = map;
    // At eye level in 3D a press on a turbine picks it up instead of looking round.
    set3dGrabTest(map, (x, y) => this.active && !!this.turbineAt(new Point(x, y)));
    map.on('mousedown', this.onDown);
    map.on('mousemove', this.onMove);
    map.on('mouseup', this.onUp);
    map.on('dragstart', this.onPan);
    map.on('dblclick', this.onDoubleClick);
    window.addEventListener('mouseup', this.onWindowUp);
    window.addEventListener('keydown', this.onKeyDown);
  }

  destroy(): void {
    set3dGrabTest(this.map, null);
    this.setActive(false);
    cancelAnimationFrame(this.frame);
    window.removeEventListener('mouseup', this.onWindowUp);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Edit mode on: double-click adds instead of zooming; Shift+drag selects instead of zooming to a box. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.cancel();
    for (const h of [this.map.doubleClickZoom, this.map.boxZoom]) {
      if (on) h.disable();
      else h.enable();
    }
    this.map.getCanvas().style.cursor = '';
  }

  private hit(point: PointLike & { x: number; y: number }, layer: string): Record<string, unknown> | null {
    if (!this.map.getLayer(layer) || this.map.getLayoutProperty(layer, 'visibility') === 'none') return null;
    const box: [PointLike, PointLike] = [
      [point.x - HIT_PX, point.y - HIT_PX],
      [point.x + HIT_PX, point.y + HIT_PX],
    ];
    const hits = this.map.queryRenderedFeatures(layer === TB_KEEPOUTS_FILL ? point : box, { layers: [layer] });
    return hits[0]?.properties ?? null;
  }

  turbineAt(point: PointLike & { x: number; y: number }): string | null {
    const p = this.hit(point, TB_POINTS_LAYER);
    if (p) return String(p.id);
    // In 3D: the turbine's tower, nacelle or blades under the mouse (owner, 27 Nov 2026: pick it up in 3D).
    if (!is3d(this.map)) return null;
    const layers = SHAPE_LAYERS.filter((l) => this.map.getLayer(l));
    if (!layers.length) return null;
    const ids = new Set((shownView(get().turbines)?.turbines ?? []).map((t) => t.id));
    const hits = this.map.queryRenderedFeatures(
      [
        [point.x - 3, point.y - 3],
        [point.x + 3, point.y + 3],
      ],
      { layers },
    );
    const hit = hits.map((h) => String(h.properties?.id ?? '')).find((id) => ids.has(id));
    return hit ?? this.baseAt(point);
  }

  /** In 3D: the turbine whose foot on the ground is within a few pixels (its shape can be tiny far away). */
  private baseAt(point: { x: number; y: number }): string | null {
    let best: string | null = null;
    let bestPx = HIT_PX + 2;
    // Only turbines in front of the camera (one behind it can land on screen mirrored).
    const cam = cameraAt(this.map).lngLat;
    const b = (this.map.getBearing() * Math.PI) / 180;
    const k = Math.cos((cam[1] * Math.PI) / 180);
    for (const t of shownView(get().turbines)?.turbines ?? []) {
      if ((t.lon - cam[0]) * k * Math.sin(b) + (t.lat - cam[1]) * Math.cos(b) <= 0) continue;
      const p = this.map.project([t.lon, t.lat]);
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < bestPx) {
        bestPx = d;
        best = t.id;
      }
    }
    return best;
  }

  /** The turbine whose spacing ellipse outline is under the mouse (when the ellipses are shown). */
  ellipseAt(point: PointLike & { x: number; y: number }): string | null {
    const layer = `${TB_ELLIPSES}::line`;
    if (!this.map.getLayer(layer) || this.map.getLayoutProperty(layer, 'visibility') === 'none') return null;
    const hits = this.map.queryRenderedFeatures(
      [
        [point.x - 4, point.y - 4],
        [point.x + 4, point.y + 4],
      ],
      { layers: [layer] },
    );
    return hits[0] ? String(hits[0].properties.id) : null;
  }

  keepOutAt(point: PointLike & { x: number; y: number }): string | null {
    const p = this.hit(point, TB_KEEPOUTS_FILL);
    return p ? String(p.id) : null;
  }

  /**
   * A click outside edit mode while Turbines is on (called by the map): turbine card, keep-out card, or "why".
   * Returns false when the click was not for the Turbines section.
   */
  click(e: MapMouseEvent): boolean {
    const id = this.turbineAt(e.point);
    if (id) {
      turbineScreens.clickTurbine(id);
      return true;
    }
    const el = this.ellipseAt(e.point);
    if (el) {
      turbineScreens.clickTurbine(el);
      return true;
    }
    const ko = this.keepOutAt(e.point);
    if (ko) {
      turbineScreens.clickKeepOut(ko, e.lngLat.lng, e.lngLat.lat);
      return true;
    }
    // A real wind farm is on screen: "Why can't I put one here?" is not a question there.
    if (get().turbines?.land.summary && !accionaShown(get().turbines)) {
      void turbineScreens.askWhy(e.lngLat.lng, e.lngLat.lat);
      return true;
    }
    return false;
  }

  private readonly onDown = (e: MapMouseEvent): void => {
    if (!this.active || e.originalEvent.button !== 0) return;
    if (ui().drawing) {
      e.preventDefault();
      return;
    }
    const id = this.turbineAt(e.point);
    const shift = e.originalEvent.shiftKey;
    // Moving a turbine or drawing a selection box must not pan the map; any other drag is an ordinary pan.
    if (id || shift) e.preventDefault();
    this.down = { x: e.point.x, y: e.point.y, id, shift, moved: false };
  };

  private readonly onMove = (e: MapMouseEvent): void => {
    if (!this.active) return;
    if (ui().drawing) {
      this.cursor = [e.lngLat.lng, e.lngLat.lat];
      this.schedule(() => this.setData(TB_SKETCH, sketchCollection(ui().drawing, this.cursor)));
      return;
    }
    const d = this.down;
    if (!d) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < DRAG_PX) return;
    d.moved = true;
    if (d.id) {
      this.dragAt = { lon: e.lngLat.lng, lat: e.lngLat.lat };
      this.map.getCanvas().style.cursor = 'grabbing';
      this.schedule(() => this.drawDrag(d.id!));
    } else if (d.shift) {
      this.drawBox(d.x, d.y, e.point.x, e.point.y);
    }
  };

  /** One redraw per animation frame at most. */
  private schedule(run: () => void): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(run);
  }

  /** The dragged turbine: its ellipse and its neighbours'; red where it would be a problem. */
  private drawDrag(id: string): void {
    const tv = get().turbines;
    const at = this.dragAt;
    if (!tv || !at) return;
    const start = performance.now();
    const model = tv.settings.turbine;
    const wind = tv.settings.wind;
    const reach = 2.2 * Math.max(model.spacing?.alongM ?? 8 * model.rotorM, model.minM);
    const near = neighbours(tv.turbines, at.lon, at.lat, reach, id);
    const spacing = spacingProblem(id, at.lon, at.lat, near, model, wind);
    // Excluded land: asked of the worker, one question at a time; the latest answer colours the marker.
    const key = `${at.lon.toFixed(5)},${at.lat.toFixed(5)}`;
    if (key !== this.whyKey && !this.whyBusy) {
      this.whyBusy = true;
      const asked = key;
      void turbineActions.whyExcluded(at.lon, at.lat).then((reasons) => {
        this.whyBusy = false;
        this.whyKey = asked;
        this.whyBad = reasons.length > 0;
        if (this.down?.id === id) this.schedule(() => this.drawDrag(id));
      });
    }
    this.setData(TB_DRAG, dragCollection(at, spacing || this.whyBad, near, model, wind, !model.guideSpacing || !ui().hidden.includes('ellipses')));
    if (is3d(this.map)) dragIn3d({ id, lon: at.lon, lat: at.lat });
    const frames = ui().dragFrameMs;
    useTurbineUi.setState({ dragFrameMs: [...frames.slice(-99), Math.round((performance.now() - start) * 10) / 10] });
  }

  /** The map is being panned: letting go is not a click (the map sends no mouse moves while it pans; owner, 24 Nov 2026). */
  private readonly onPan = (): void => {
    if (this.down) this.down.moved = true;
  };

  private readonly onUp = (e: MapMouseEvent): void => {
    if (!this.active) return;
    if (ui().drawing) {
      turbineScreens.addCorner(e.lngLat.lng, e.lngLat.lat);
      this.setData(TB_SKETCH, sketchCollection(ui().drawing, this.cursor));
      return;
    }
    const d = this.down;
    if (!d) return;
    this.down = null;
    if (Math.hypot(e.point.x - d.x, e.point.y - d.y) >= DRAG_PX) d.moved = true;
    if (d.id && d.moved) {
      cancelAnimationFrame(this.frame);
      this.setData(TB_DRAG, dragCollection(null, false, [], get().turbines!.settings.turbine, get().turbines!.settings.wind));
      this.dragAt = null;
      this.whyKey = '';
      this.whyBad = false;
      turbineActions.moveTurbine(d.id, e.lngLat.lng, e.lngLat.lat);
      dragIn3d(null);
      this.map.getCanvas().style.cursor = '';
    } else if (d.moved && d.shift) {
      this.removeBox();
      turbineScreens.select(this.idsInBox(d.x, d.y, e.point.x, e.point.y), true);
    } else if (!d.moved) {
      const el = d.id ? null : this.ellipseAt(e.point);
      if (d.id) turbineScreens.clickTurbine(d.id, d.shift);
      else if (el) turbineScreens.clickTurbine(el, d.shift);
      else {
        const ko = this.keepOutAt(e.point);
        if (ko) turbineScreens.clickKeepOut(ko, e.lngLat.lng, e.lngLat.lat);
        else {
          if (!d.shift) turbineScreens.select([]);
          void turbineScreens.askWhy(e.lngLat.lng, e.lngLat.lat);
        }
      }
    }
  };

  private readonly onWindowUp = (e: MouseEvent): void => {
    if (this.down && e.target !== this.map.getCanvas()) this.cancel();
  };

  private readonly onDoubleClick = (e: MapMouseEvent): void => {
    if (!this.active) return;
    e.preventDefault();
    if (ui().drawing) {
      // The double-click's two clicks added the last corner twice; one is enough.
      turbineScreens.undoCorner();
      this.finishDrawing();
      return;
    }
    if (this.turbineAt(e.point)) return;
    turbineActions.addTurbine(e.lngLat.lng, e.lngLat.lat);
    const added = get().turbines?.turbines.at(-1);
    if (added) turbineScreens.clickTurbine(added.id);
  };

  private finishDrawing(): void {
    const problem = turbineScreens.finishDrawing();
    if (problem) useStore.setState({ notice: `The keep-out area was not added: ${problem}` });
    this.cursor = null;
    this.setData(TB_SKETCH, sketchCollection(ui().drawing, null));
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.active || isTyping(e.target) || get().editor) return;
    const drawing = ui().drawing;
    if (drawing) {
      if (e.key === 'Enter') this.finishDrawing();
      else if (e.key === 'Escape') {
        turbineScreens.cancelDrawing();
        this.cursor = null;
        this.setData(TB_SKETCH, sketchCollection(null, null));
      } else if (e.key === 'Backspace') {
        turbineScreens.undoCorner();
        this.setData(TB_SKETCH, sketchCollection(ui().drawing, this.cursor));
      } else return;
      e.preventDefault();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      turbineScreens.removeSelected();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (ui().card) turbineScreens.closeCard();
      else turbineScreens.select([]);
    }
  };

  private setData(source: string, data: GeoJSON.FeatureCollection): void {
    (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
  }

  private cancel(): void {
    // A turbine let go of without a mouse-up (edit mode ended mid-drag): its 3D shape and marker go back.
    if (this.down?.id && this.down.moved) {
      dragIn3d(null);
      const tv = get().turbines;
      if (tv) this.setData(TB_DRAG, dragCollection(null, false, [], tv.settings.turbine, tv.settings.wind));
    }
    this.down = null;
    this.dragAt = null;
    this.removeBox();
    cancelAnimationFrame(this.frame);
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

  private idsInBox(x0: number, y0: number, x1: number, y1: number): string[] {
    const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
    return (get().turbines?.turbines ?? []).filter((tb) => {
      const p = this.map.project([tb.lon, tb.lat]);
      return p.x >= l && p.x <= r && p.y >= t && p.y <= b;
    }).map((tb) => tb.id);
  }
}
