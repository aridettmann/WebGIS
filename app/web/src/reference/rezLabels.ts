// Area names on the map while their layer is drawn: Renewable Energy Zones (rez-2026, VicGrid) and Registered
// Aboriginal Party areas (rap-boundaries, First Peoples–State Relations). One small HTML label per area in view (the
// map has no fonts of its own), placed inside the part of the area that is on screen so it stays readable at an AOI's
// zoom as well as across the state. Read from the tiles already drawn (no extra requests).
// Preliminary prospecting information only.
import { Marker, type Map as MapLibreMap } from 'maplibre-gl';
import { sourceId } from '../map/layerSpecs';

export const REZ_LABEL_LAYER = 'rez-2026';
const NAME_FIELD = 'rezname';

/** Which layer's areas to name, from which field, with which CSS class and words. */
export interface AreaLabelSpec {
  layer: string;
  field: string;
  className: string;
  text: (name: string) => string;
}

export const REZ_LABELS: AreaLabelSpec = { layer: REZ_LABEL_LAYER, field: NAME_FIELD, className: 'rez-label', text: (name) => `${name} REZ` };
/** Traditional Owner areas: the RAP's short name ("Eastern Maar"); the full name is in Identify and the section. */
export const RAP_LABELS: AreaLabelSpec = { layer: 'rap-boundaries', field: 'short_name', className: 'rap-label', text: (name) => name };

type XY = [number, number];
export interface RezPiece {
  name: string;
  /** Outer ring, lon/lat. */
  ring: XY[];
}

/** A ring cut to a box (Sutherland–Hodgman; a zone outline is one simple ring per piece). */
export function clipRing(ring: readonly XY[], [w, s, e, n]: readonly [number, number, number, number]): XY[] {
  const edges: [(p: XY) => boolean, (a: XY, b: XY) => XY][] = [
    [(p) => p[0] >= w, (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= e, (a, b) => [e, a[1] + ((b[1] - a[1]) * (e - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= s, (a, b) => [a[0] + ((b[0] - a[0]) * (s - a[1])) / (b[1] - a[1]), s]],
    [(p) => p[1] <= n, (a, b) => [a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]), n]],
  ];
  let out: XY[] = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : [...ring];
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      if (inside(cur)) {
        if (!inside(prev)) out.push(cut(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cut(prev, cur));
    }
    if (!out.length) break;
  }
  return out;
}

/** Ring area (lon/lat units, x shrunk by cos latitude so pieces compare like for like). */
function ringArea(ring: readonly XY[]): number {
  if (ring.length < 3) return 0;
  const k = Math.cos((ring[0]![1] * Math.PI) / 180);
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j]![0] * k * ring[i]![1] - ring[i]![0] * k * ring[j]![1];
  return Math.abs(a / 2);
}

/** A point inside a ring: the middle of the widest crossing at its middle height (a bent zone's centroid can fall outside). */
export function insidePoint(ring: readonly XY[]): XY | null {
  if (ring.length < 3) return null;
  let s = Infinity;
  let n = -Infinity;
  for (const p of ring) {
    s = Math.min(s, p[1]);
    n = Math.max(n, p[1]);
  }
  let best: XY | null = null;
  let bestW = 0;
  for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const y = s + (n - s) * f;
    const xs: number[] = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const width = xs[i + 1]! - xs[i]!;
      if (width > bestW) {
        bestW = width;
        best = [(xs[i]! + xs[i + 1]!) / 2, y];
      }
    }
    if (best && f === 0.5) return best;
  }
  return best;
}

/** One label per zone name: inside its largest piece within the view (kept a little in from the edges). */
export function rezLabelPoints(pieces: readonly RezPiece[], view: readonly [number, number, number, number]): { name: string; at: XY }[] {
  const [w, s, e, n] = view;
  const mx = (e - w) * 0.04;
  const my = (n - s) * 0.04;
  const box: [number, number, number, number] = [w + mx, s + my, e - mx, n - my];
  const best = new Map<string, { area: number; ring: XY[] }>();
  for (const p of pieces) {
    const clipped = clipRing(p.ring, box);
    const area = ringArea(clipped);
    if (area > 0 && area > (best.get(p.name)?.area ?? 0)) best.set(p.name, { area, ring: clipped });
  }
  const out: { name: string; at: XY }[] = [];
  for (const [name, b] of [...best].sort((x, y) => x[0].localeCompare(y[0]))) {
    const at = insidePoint(b.ring);
    if (at) out.push({ name, at });
  }
  return out;
}

/** The zone outlines' pieces from drawn tile features (Polygon / MultiPolygon, lon/lat). */
export function piecesOf(features: readonly { properties?: Record<string, unknown> | null; geometry: { type: string; coordinates?: unknown } }[], field = NAME_FIELD): RezPiece[] {
  const out: RezPiece[] = [];
  for (const f of features) {
    const name = String(f.properties?.[field] ?? '').trim();
    if (!name) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as XY[][]] : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as XY[][][]) : [];
    for (const poly of polys) if (poly[0]?.length) out.push({ name, ring: poly[0] });
  }
  return out;
}

/** Keeps one layer's area labels in step with the map: drawn only while that layer is visible, redone when the map settles. */
export class RezLabelPart {
  private markers: Marker[] = [];
  private drawnFor = '';
  private sourceSeq = 0;

  constructor(
    private readonly map: MapLibreMap,
    private readonly spec: AreaLabelSpec = REZ_LABELS,
  ) {
    map.on('idle', this.onIdle);
    map.on('sourcedata', this.onSourceData);
  }

  private readonly onSourceData = (e: { sourceId?: string; isSourceLoaded?: boolean }): void => {
    if (e.sourceId === sourceId(this.spec.layer) && e.isSourceLoaded) this.sourceSeq++;
  };

  private visible(): boolean {
    const map = this.map;
    const layer = this.spec.layer;
    if (!map.getLayer(layer) || map.getLayoutProperty(layer, 'visibility') === 'none') return false;
    const min = map.getLayer(layer)?.minzoom ?? 0;
    return map.getZoom() >= min;
  }

  private readonly onIdle = (): void => {
    const on = this.visible();
    const b = this.map.getBounds();
    const view: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const key = on ? `${view.map((v) => v.toFixed(5)).join(',')}|${this.sourceSeq}` : 'off';
    if (key === this.drawnFor) return;
    this.drawnFor = key;
    this.clear();
    if (!on) return;
    const features = this.map.querySourceFeatures(sourceId(this.spec.layer), { sourceLayer: this.spec.layer });
    for (const { name, at } of rezLabelPoints(piecesOf(features, this.spec.field), view)) {
      const el = document.createElement('div');
      el.className = this.spec.className;
      el.textContent = this.spec.text(name);
      this.markers.push(new Marker({ element: el }).setLngLat(at).addTo(this.map));
    }
  };

  private clear(): void {
    for (const m of this.markers) m.remove();
    this.markers = [];
  }

  destroy(): void {
    this.map.off('idle', this.onIdle);
    this.map.off('sourcedata', this.onSourceData);
    this.clear();
  }
}
