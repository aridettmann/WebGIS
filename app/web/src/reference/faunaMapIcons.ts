// Bird and bat records drawn as their species' line drawing on the map (owner, 30 Nov 2026: "can you add the birds to
// the map"; later the same day: "make the birds a bit bigger and get rid of the white circle background and replace it
// with a small white outline … maybe internal should be white as well"). From zoom 11 a record of a species with a
// drawing is a white bird: the drawing's silhouette filled white with a thin outline (bats: a dark outline), and the
// drawing's lines on top in the concern colour. Picked species: the silhouette in their own bright colour, the lines
// dark, a little larger, with a stronger white outline. Further out, and for species without a drawing, the plain dot
// stays. The drawings are SDF map images (two per species, registered once by reference/faunaMapImages.ts: the lines
// and the filled silhouette) so one image takes any colour. Pure: specs, expressions and the distance fields, so they
// can be tested.
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import type { SyncEntry } from '../map/layerSync';
import { FAUNA_ART } from './faunaArtNames';

/** Map image id prefixes: the drawing's lines and its filled silhouette. */
export const FAUNA_ICON_PREFIX = 'fauna-art:';
export const FAUNA_FILL_PREFIX = 'fauna-fill:';
export const faunaIconId = (slug: string): string => FAUNA_ICON_PREFIX + slug;
export const faunaFillId = (slug: string): string => FAUNA_FILL_PREFIX + slug;
/** From this zoom records are drawings; further out, hundreds of icons would only clutter. */
export const FAUNA_ICON_MINZOOM = 11;
/** The drawings' own box (32 x 32 viewBox). */
export const FAUNA_ART_BOX = 32;
/** The drawing's box across on screen (px) by zoom: [zoom, px]. Picked records get a little more. */
export const FAUNA_ICON_PX: ReadonlyArray<readonly [number, number]> = [
  [FAUNA_ICON_MINZOOM, 33],
  [16, 42],
];
/** Extra size (px across) of a picked species' drawing. */
export const PICKED_EXTRA_PX = 5;
/** The drawings are rasterised at their largest size on screen (CSS px across), so they are only ever drawn smaller. */
export const FAUNA_RASTER_PX = Math.max(...FAUNA_ICON_PX.map(([, px]) => px)) + PICKED_EXTRA_PX;
/** Share of the box the invisible click / hover target covers (the drawings do not fill their box). */
const HIT_SHARE = 0.4;
const DARK = '#1b1f24';
const WHITE = '#ffffff';
/** Outline round the silhouette (screen px, on top of the silhouette's own small margin). */
const OUTLINE = 1;
const PICKED_OUTLINE = 1.6;
/** The hover / click ring sits just outside the drawing. */
const RING_GAP = 1;
const DOT_RING_RADIUS = 9;

type Expr = ExpressionSpecification;
const expr = (parts: unknown[]): Expr => parts as unknown as Expr;

/** The drawing's box across (px) at a zoom, picked or not (for spacing records apart on screen). */
export function faunaIconPx(zoom: number, picked = false): number {
  const [[z0, p0], [z1, p1]] = FAUNA_ICON_PX as [readonly [number, number], readonly [number, number]];
  const t = Math.min(1, Math.max(0, (zoom - z0) / (z1 - z0)));
  return p0 + (p1 - p0) * t + (picked ? PICKED_EXTRA_PX : 0);
}

/** Scientific names (the records' `species`) that have a drawing among `slugs`. */
export function faunaArtSpecies(slugs: ReadonlySet<string>): string[] {
  return Object.entries(FAUNA_ART)
    .filter(([, slug]) => slugs.has(slug))
    .map(([sci]) => sci);
}

/** True for records whose species has a drawing. */
export function hasArt(slugs: ReadonlySet<string>): Expr {
  return expr(['in', ['get', 'species'], ['literal', faunaArtSpecies(slugs)]]);
}

/** The map image for a record: its species' drawing ('' when it has none); `idOf` picks lines or silhouette. */
export function faunaIconExpression(slugs: ReadonlySet<string>, idOf: (slug: string) => string = faunaIconId): Expr {
  const pairs = Object.entries(FAUNA_ART).filter(([, slug]) => slugs.has(slug)).flatMap(([sci, slug]) => [sci, idOf(slug)]);
  if (!pairs.length) return expr(['literal', '']);
  return expr(['match', ['get', 'species'], ...pairs, '']);
}

/** Zoom-stepped: `low` below the icon zoom, `high` from it. */
const fromIconZoom = (low: unknown, high: unknown): Expr => expr(['step', ['zoom'], low, FAUNA_ICON_MINZOOM, high]);

/** A radius by zoom: `dot` until the icon zoom, then `share` of the drawing's box (plus `extra` px) for records with a drawing. */
function iconRadius(has: Expr, dot: unknown, share: number, extra: number): Expr {
  const [[z0, p0], [z1, p1]] = FAUNA_ICON_PX as [readonly [number, number], readonly [number, number]];
  return expr(['interpolate', ['linear'], ['zoom'], z0 - 0.01, dot, z0, ['case', has, p0 * share + extra, dot], z1, ['case', has, p1 * share + extra, dot]]);
}

/** Radius of the hover / click / legend-hover ring for the bird and bat layer: just outside the drawing when there is one. */
export function faunaRingRadius(slugs: ReadonlySet<string>): Expr {
  return iconRadius(hasArt(slugs), DOT_RING_RADIUS, 0.5, RING_GAP);
}

const ALL_ART = new Set(Object.values(FAUNA_ART));
const ALL_RING = faunaRingRadius(ALL_ART);

/**
 * Records fanned out round their shared spot (reference/faunaSpider.ts): their rings at the true spot are drawn
 * with no radius (the fanned copy carries its own ring). Set by the spider whenever it lays the records out again.
 */
let spidered: readonly (string | number)[] = [];
export function setFaunaSpidered(ids: readonly (string | number)[]): void {
  spidered = ids;
}

/** `radius` (a zoom curve), but 0 for the records in `ids` (matched on their record_id). */
export function withoutRecords(radius: Expr, ids: readonly (string | number)[]): Expr {
  if (!ids.length) return radius;
  const out = (radius as unknown as unknown[]).slice();
  const test = ['in', ['get', 'record_id'], ['literal', [...ids]]];
  // Stops of the top-level zoom curve: [interpolate, how, input, z, v, z, v, ...].
  for (let i = 4; i < out.length; i += 2) out[i] = ['case', test, 0, out[i]];
  return expr(out);
}

/** The hover / click ring radius for a catalogue layer: the drawing-sized ring for the bird and bat records, else none. */
export const faunaHoverRadius = (layerId: string): Expr | undefined => (layerId === 'birds-bats-concern' ? withoutRecords(ALL_RING, spidered) : undefined);
/** The ring round a record, ignoring the fanned-out ones (for the spider's own copies). */
export const faunaRing = (): Expr => ALL_RING;

/** icon-size by zoom, so the drawing's box (rasterised FAUNA_RASTER_PX across) is FAUNA_ICON_PX across. */
function iconSize(extra: number): Expr {
  return expr(['interpolate', ['linear'], ['zoom'], ...FAUNA_ICON_PX.flatMap(([z, px]) => [z, (px + extra) / FAUNA_RASTER_PX])]);
}

interface Options {
  /** Drawings registered on the map (their slugs). */
  slugs: ReadonlySet<string>;
  /** The picked-species entry (silhouette in the pick colour, dark lines) rather than the layer itself. */
  picked: boolean;
  /** The layer's bat ring (catalogue style.ring): bats get a dark outline instead of the white one. */
  ring?: { field: string; value: string | number } | undefined;
}

type Loose = {
  id: string;
  type: string;
  source?: string;
  'source-layer'?: string;
  minzoom?: number;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};

/**
 * The entry's circle layers turned into drawings from the icon zoom: the circle stays as the (invisible) click and
 * hover target, with the filled silhouette and then the drawing's lines right above it. Dots stay dots.
 */
export function withFaunaArt(entry: SyncEntry, { slugs, picked, ring }: Options): SyncEntry {
  if (!slugs.size || !Array.isArray(entry.specs)) return entry;
  const has = hasArt(slugs);
  const extra = picked ? PICKED_EXTRA_PX : 0;
  const specs: LayerSpecification[] = [];
  for (const spec of entry.specs) {
    const s = spec as unknown as Loose;
    if (s.type !== 'circle') {
      specs.push(spec);
      continue;
    }
    const paint = { ...(s.paint ?? {}) };
    const color = paint['circle-color'] ?? DARK;
    const opacity = paint['circle-opacity'] ?? 1;
    const strokeOpacity = paint['circle-stroke-opacity'] ?? 1;
    // The circle is the drawing's click / hover target: there, but not drawn.
    paint['circle-radius'] = iconRadius(has, paint['circle-radius'] ?? 5, HIT_SHARE, extra * HIT_SHARE);
    paint['circle-opacity'] = fromIconZoom(opacity, expr(['case', has, 0, opacity]));
    paint['circle-stroke-opacity'] = fromIconZoom(strokeOpacity, expr(['case', has, 0, strokeOpacity]));
    specs.push({ ...s, paint } as unknown as LayerSpecification);
    const symbol = (suffix: string, image: Expr, symbolPaint: Record<string, unknown>): LayerSpecification =>
      ({
        id: `${s.id}${suffix}`,
        type: 'symbol',
        ...(s.source ? { source: s.source } : {}),
        ...(s['source-layer'] ? { 'source-layer': s['source-layer'] } : {}),
        minzoom: Math.max(FAUNA_ICON_MINZOOM, s.minzoom ?? 0),
        filter: s.filter ? ['all', s.filter, has] : has,
        layout: {
          visibility: s.layout?.visibility ?? 'visible',
          'icon-image': image,
          'icon-size': iconSize(extra),
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { ...symbolPaint, 'icon-opacity': opacity },
      }) as unknown as LayerSpecification;
    // White inside with a thin white outline (bats: dark); picked: the pick colour with a stronger white outline.
    const halo = picked ? WHITE : ring ? expr(['case', ['==', ['get', ring.field], ring.value], DARK, WHITE]) : WHITE;
    specs.push(
      symbol('::fill', faunaIconExpression(slugs, faunaFillId), {
        'icon-color': picked ? color : WHITE,
        'icon-halo-color': halo,
        'icon-halo-width': picked ? PICKED_OUTLINE : OUTLINE,
      }),
    );
    specs.push(symbol('::art', faunaIconExpression(slugs), { 'icon-color': picked ? DARK : color }));
  }
  return { ...entry, specs };
}

const INF = 1e20;

/** One line of a squared Euclidean distance transform (Felzenszwalb & Huttenlocher), in place. */
function edt1d(grid: Float64Array, offset: number, stride: number, length: number, f: Float64Array, v: Uint16Array, z: Float64Array): void {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset]!;
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride]!;
    const q2 = q * q;
    do {
      const r = v[k]!;
      s = (f[q]! - f[r]! + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k]! && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1]! < q) k++;
    const r = v[k]!;
    const qr = q - r;
    grid[offset + q * stride] = f[r]! + qr * qr;
  }
}

function edt(grid: Float64Array, w: number, h: number): void {
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const v = new Uint16Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) edt1d(grid, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1d(grid, y * w, 1, w, f, v, z);
}

/**
 * Signed distance field from a coverage mask (0..255 per pixel, antialiased), as MapLibre's SDF icons expect it:
 * 255 deep inside, about 191 on the edge, falling to 0 `radius` pixels outside. `grow` thickens thin lines (pixels).
 */
export function sdfAlpha(coverage: ArrayLike<number>, w: number, h: number, radius = 6, grow = 0, cutoff = 0.25): Uint8ClampedArray {
  const outer = new Float64Array(w * h);
  const inner = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = (coverage[i] ?? 0) / 255;
    if (a >= 1) {
      outer[i] = 0;
      inner[i] = INF;
    } else if (a <= 0) {
      outer[i] = INF;
      inner[i] = 0;
    } else {
      outer[i] = Math.max(0, 0.5 - a) ** 2;
      inner[i] = Math.max(0, a - 0.5) ** 2;
    }
  }
  edt(outer, w, h);
  edt(inner, w, h);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = Math.sqrt(outer[i]!) - Math.sqrt(inner[i]!) - grow;
    out[i] = Math.round(255 - 255 * (d / radius + cutoff));
  }
  return out;
}

/** Squared distance (pixels) from each pixel to the nearest pixel where `on` is true. */
function distanceTo(on: (i: number) => boolean, w: number, h: number): Float64Array {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) grid[i] = on(i) ? 0 : INF;
  edt(grid, w, h);
  return grid;
}

/**
 * The drawing's filled silhouette as a coverage mask (0 or 255): everything the outside cannot reach without crossing
 * the drawing's lines (gaps narrower than about 2 x `close` pixels count as closed), grown `margin` pixels past the
 * lines so it shows as a thin outline round them.
 */
export function silhouette(coverage: ArrayLike<number>, w: number, h: number, close = 4, margin = 1.5): Uint8ClampedArray {
  const ink = distanceTo((i) => (coverage[i] ?? 0) >= 96, w, h);
  const blocked = (i: number): boolean => ink[i]! <= close * close;
  // Flood the outside in from the border, never through pixels near a line.
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number): void => {
    if (!outside[i] && !blocked(i)) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  // The flood stopped `close` pixels short of the outer lines: take the silhouette back to `margin` past them.
  const fromOutside = distanceTo((i) => outside[i] === 1, w, h);
  const keep = Math.max(0, close - margin);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) out[i] = !outside[i] && fromOutside[i]! > keep * keep ? 255 : 0;
  return out;
}
