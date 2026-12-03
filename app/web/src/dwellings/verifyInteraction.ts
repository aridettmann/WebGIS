// Dwellings on the map (section rethink, rules 4 and 5; docs/decisions.md 20 Nov 2026: editing is always on while
// the section is in front, no separate mode). Clicking a point (not its setback
// circle) opens its card; Shift+click adds it to the selection; press-and-drag a point (at least 6 px)
// moves it; double-clicking empty map adds a house there and opens its card; Shift+drag over empty map selects with
// a box. A plain drag on empty map pans and the wheel zooms as usual.
// Keys: A house, S shed, D nothing there, F other; Delete removes a point added by hand; Ctrl+Z undo; Enter or Escape
// closes the card.
// Keys never fire while typing in a box.
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent, PointLike } from 'maplibre-gl';
import { focusOf, useStore } from '../state/store';
import { dwellingActions } from './dwellingActions';
import { DW_DRAG, DW_NOTHING_LAYER, DW_POINTS_LAYER, dragCollection } from './dwellingMap';
import { pointRow } from './dwellingState';

const get = useStore.getState;
const HIT_PX = 6;
const DRAG_PX = 6;

/** Whether a key press belongs to a text box, not to the map. */
export function isTyping(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export type CheckKey = 'house' | 'shed' | 'nothing' | 'other' | 'remove' | 'leave' | 'undo';
const TYPE_KEYS: readonly CheckKey[] = ['house', 'shed', 'nothing', 'other'];

/** What a key does in check mode (pure, for tests). */
export function checkKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): CheckKey | null {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') return 'undo';
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    // The left-hand home row, in the card's button order (A House, S Shed, D Nothing there, F Other).
    case 'a':
    case 'A':
      return 'house';
    case 's':
    case 'S':
      return 'shed';
    case 'd':
    case 'D':
      return 'nothing';
    case 'f':
    case 'F':
      return 'other';
    case 'Delete':
      return 'remove';
    case 'Escape':
    case 'Enter':
      return 'leave';
    default:
      return null;
  }
}

interface Down {
  x: number;
  y: number;
  key: string | null;
  shift: boolean;
  moved: boolean;
}

export class VerifyInteraction {
  private readonly map: MapLibreMap;
  private active = false;
  private down: Down | null = null;
  private box: HTMLDivElement | null = null;

  constructor(map: MapLibreMap) {
    this.map = map;
    map.on('mousedown', this.onDown);
    map.on('mousemove', this.onMove);
    map.on('mouseup', this.onUp);
    map.on('dragstart', this.onPan);
    map.on('dblclick', this.onDoubleClick);
    window.addEventListener('mouseup', this.onWindowUp);
    window.addEventListener('keydown', this.onKeyDown);
  }

  destroy(): void {
    this.setActive(false);
    window.removeEventListener('mouseup', this.onWindowUp);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Dwellings in front: Shift+drag selects instead of zooming; double-click adds instead of zooming. Panning stays. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.cancel();
    const handlers = [this.map.doubleClickZoom, this.map.boxZoom, this.map.keyboard];
    for (const h of handlers) {
      if (on) h.disable();
      else h.enable();
    }
    this.map.getCanvas().style.cursor = '';
  }

  /** The dwelling point under a screen point, if the points are drawn. */
  keyAt(point: PointLike & { x: number; y: number }): string | null {
    if (!this.map.getLayer(DW_POINTS_LAYER) || this.map.getLayoutProperty(DW_POINTS_LAYER, 'visibility') === 'none') return null;
    const layers = [DW_POINTS_LAYER, ...(this.map.getLayer(DW_NOTHING_LAYER) ? [DW_NOTHING_LAYER] : [])];
    const hits = this.map.queryRenderedFeatures(
      [
        [point.x - HIT_PX, point.y - HIT_PX],
        [point.x + HIT_PX, point.y + HIT_PX],
      ],
      { layers },
    );
    return hits.length ? String(hits[0]!.properties.key) : null;
  }

  private readonly onDown = (e: MapMouseEvent): void => {
    if (!this.active) return;
    if (e.originalEvent.button !== 0) return;
    const key = this.keyAt(e.point);
    const shift = e.originalEvent.shiftKey;
    // Moving a point or drawing a selection box must not pan the map; any other drag is an ordinary pan.
    if (key || shift) e.preventDefault();
    this.down = { x: e.point.x, y: e.point.y, key, shift, moved: false };
  };

  private readonly onMove = (e: MapMouseEvent): void => {
    const d = this.down;
    if (!this.active || !d) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < DRAG_PX) return;
    d.moved = true;
    if (d.key) {
      // Moving a point: only the dragged marker redraws until the mouse is let go.
      (this.map.getSource(DW_DRAG) as GeoJSONSource | undefined)?.setData(dragCollection([e.lngLat.lng, e.lngLat.lat]));
      this.map.getCanvas().style.cursor = 'grabbing';
    } else if (d.shift) {
      this.drawBox(d.x, d.y, e.point.x, e.point.y);
    }
  };

  /** The map is being panned: letting go is not a click (the map sends no mouse moves while it pans; owner, 24 Nov 2026). */
  private readonly onPan = (): void => {
    if (this.down) this.down.moved = true;
  };

  private readonly onUp = (e: MapMouseEvent): void => {
    const d = this.down;
    if (!this.active || !d) return;
    this.down = null;
    if (Math.hypot(e.point.x - d.x, e.point.y - d.y) >= DRAG_PX) d.moved = true;
    if (d.key && d.moved) {
      (this.map.getSource(DW_DRAG) as GeoJSONSource | undefined)?.setData(dragCollection(null));
      dwellingActions.move(d.key, e.lngLat.lng, e.lngLat.lat);
      this.map.getCanvas().style.cursor = '';
    } else if (d.moved && d.shift) {
      this.removeBox();
      dwellingActions.select(this.keysInBox(d.x, d.y, e.point.x, e.point.y));
    } else if (d.moved) {
      // An ordinary pan: nothing to do.
    } else if (d.key) {
      dwellingActions.clickPoint(d.key, d.shift);
    } else if (!d.shift) {
      // Empty map, setback circles included (owner, 24 Nov 2026: only the point opens the card).
      dwellingActions.select([]);
    }
  };

  /** A drag that ends outside the map is dropped (nothing changes). */
  private readonly onWindowUp = (e: MouseEvent): void => {
    if (this.down && e.target !== this.map.getCanvas()) this.cancel();
  };

  private readonly onDoubleClick = (e: MapMouseEvent): void => {
    if (!this.active) return;
    e.preventDefault();
    if (this.keyAt(e.point)) return;
    dwellingActions.addAt(e.lngLat.lng, e.lngLat.lat);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const s = get();
    const dv = s.dwellings;
    if (!dv || s.editor || isTyping(e.target)) return;
    const action = checkKey(e);
    if (!action || focusOf(s.openAoi) !== 'dwellings') return;
    // Types on the selection or the open card, Delete, Ctrl+Z, Escape closes the card.
    if (action === 'undo') {
      // Ctrl+Z is the AOI's one undo (state/undo.ts, App.tsx).
    } else if (TYPE_KEYS.includes(action) && (dv.card || dv.selection.length)) {
      e.preventDefault();
      dwellingActions.answer(action as 'house' | 'shed' | 'nothing' | 'other');
    } else if (action === 'leave') {
      if (e.key === 'Enter') {
        // Done with this dwelling. Enter on a button outside the card still presses that button; on one in the card it
        // closes the card instead of answering again.
        const el = e.target as HTMLElement | null;
        if (!dv.card || (el?.closest?.('button, a, summary, [role="button"]') && !el.closest('.dw-card'))) return;
        e.preventDefault();
      }
      if (dv.card) dwellingActions.closeCard();
      else if (dv.selection.length) dwellingActions.select([]);
    } else if (action === 'remove') {
      const d = dv.effective.find((x) => x.key === dv.card && x.record?.candidateId === null);
      if (d) {
        e.preventDefault();
        dwellingActions.remove(d.key);
      }
    }
  };

  private cancel(): void {
    this.down = null;
    this.removeBox();
    (this.map.getSource(DW_DRAG) as GeoJSONSource | undefined)?.setData(dragCollection(null));
  }

  private drawBox(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.box) {
      this.box = document.createElement('div');
      this.box.className = 'verify-box';
      this.map.getContainer().appendChild(this.box);
    }
    Object.assign(this.box.style, {
      left: `${Math.min(x0, x1)}px`,
      top: `${Math.min(y0, y1)}px`,
      width: `${Math.abs(x1 - x0)}px`,
      height: `${Math.abs(y1 - y0)}px`,
    });
  }

  private removeBox(): void {
    this.box?.remove();
    this.box = null;
  }

  /** Keys of the shown dwellings whose point is inside the screen box. */
  private keysInBox(x0: number, y0: number, x1: number, y1: number): string[] {
    const [l, r] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
    const keys: string[] = [];
    const hidden = get().dwellings?.hidden ?? [];
    for (const d of get().dwellings?.effective ?? []) {
      if (hidden.includes(pointRow(d))) continue;
      const p = this.map.project([d.lon, d.lat]);
      if (p.x >= l && p.x <= r && p.y >= t && p.y <= b) keys.push(d.key);
    }
    return keys;
  }
}
