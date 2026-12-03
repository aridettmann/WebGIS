// The bird and bat drawings as map images (reference/faunaMapIcons.ts): rasterised once, the first time the layer is
// shown, at 2x as SDF images so each takes its record's colour (two per species: the lines, and the filled silhouette
// drawn white under them); added to the map again whenever the map lacks them.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { FAUNA_ART } from './faunaArtNames';
import { faunaArtUrl } from './faunaArt';
import { FAUNA_ART_BOX, FAUNA_RASTER_PX, faunaFillId, faunaIconId, sdfAlpha, silhouette } from './faunaMapIcons';

/** Pixel ratio of the images (sharp on high-density screens). */
const RATIO = 2;
/** Room round the drawing for the distance field (image pixels). */
const PAD = 6;
/** Distance field spread and line thickening (image pixels): the drawings' lines are thin at icon size. */
const SDF_RADIUS = 6;
/** Image pixels per drawing unit, against the 2 the line thickening and silhouette settings were tuned at. */
const SCALE = (FAUNA_RASTER_PX * RATIO) / FAUNA_ART_BOX / 2;
const GROW = 0.6 * SCALE;
/** Silhouette gap closing and margin past the lines (image pixels), scaled with the drawing. */
const CLOSE = 4 * SCALE;
const MARGIN = 1.5 * SCALE;

const LAYER_ID = 'birds-bats-concern';
const EMPTY: ReadonlySet<string> = new Set();

interface Images {
  lines: ImageData;
  fill: ImageData;
}

let images: Map<string, Images> | null = null;
let slugs: ReadonlySet<string> = EMPTY;
let loading = false;

/** Whether the drawings are ready to draw (the map's bird and bat entries add their icon layers only then). */
export const faunaArtReady = (): boolean => images !== null;
/** The drawings ready to draw (their slugs). */
export const loadedFaunaArt = (): ReadonlySet<string> => slugs;

/** A distance field as a white map image (MapLibre reads the alpha). */
function sdfImage(alpha: Uint8ClampedArray, px: number): ImageData {
  const out = new ImageData(px, px);
  for (let i = 0; i < alpha.length; i++) {
    out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = 255;
    out.data[i * 4 + 3] = alpha[i]!;
  }
  return out;
}

async function rasterise(url: string): Promise<Images> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const art = FAUNA_RASTER_PX * RATIO;
  const px = art + 2 * PAD;
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  ctx.canvas.width = ctx.canvas.height = px;
  ctx.drawImage(img, PAD, PAD, art, art);
  const rgba = ctx.getImageData(0, 0, px, px);
  const coverage = new Uint8ClampedArray(px * px);
  for (let i = 0; i < coverage.length; i++) coverage[i] = rgba.data[i * 4 + 3]!;
  return {
    lines: sdfImage(sdfAlpha(coverage, px, px, SDF_RADIUS, GROW), px),
    fill: sdfImage(sdfAlpha(silhouette(coverage, px, px, CLOSE, MARGIN), px, px, SDF_RADIUS), px),
  };
}

async function load(): Promise<void> {
  const unique = [...new Set(Object.values(FAUNA_ART))];
  const done = new Map<string, Images>();
  await Promise.all(
    unique.map(async (slug) => {
      const url = faunaArtUrl(Object.keys(FAUNA_ART).find((sci) => FAUNA_ART[sci] === slug)!);
      if (!url) return;
      try {
        done.set(slug, await rasterise(url));
      } catch (error) {
        console.warn(`Bird and bat drawing ${slug} could not be drawn; its records stay dots`, error);
      }
    }),
  );
  images = done;
  slugs = new Set(done.keys());
}

/**
 * Called before each map sync. While the bird and bat layer is shown: starts drawing the images the first time
 * (then `resync` once they are ready), and adds any the map lacks (first use, or a rebuilt style).
 */
export function prepareFaunaIcons(map: Pick<MapLibreMap, 'hasImage' | 'addImage'>, entries: readonly { id: string; shown: boolean }[], resync: () => void): void {
  if (!entries.some((e) => e.shown && e.id.startsWith(LAYER_ID))) return;
  if (!images) {
    if (!loading) {
      loading = true;
      void load().then(resync);
    }
    return;
  }
  for (const [slug, { lines, fill }] of images) {
    if (!map.hasImage(faunaIconId(slug))) map.addImage(faunaIconId(slug), lines, { pixelRatio: RATIO, sdf: true });
    if (!map.hasImage(faunaFillId(slug))) map.addImage(faunaFillId(slug), fill, { pixelRatio: RATIO, sdf: true });
  }
}
