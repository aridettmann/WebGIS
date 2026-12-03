// The terminal station symbol (owner, 26 Nov 2026: "the terminal station icons are not good"): a round white badge
// with a dark edge and a lightning bolt in the layer's colour, so it reads on imagery and on plain maps, sits above
// the lines meeting at the station, and is unlike proposed substations (purple squares) and wind farms (triangles).
// One drawing in a 32 x 32 box: the map image (canvas), the legend swatch (inline SVG) and slide pictures (canvas)
// all use these shapes. Drawn in code; no outside icons.

/** Edge of the badge: dark, so the white disc stands out on pale ground too. */
export const STATION_EDGE = '#1b1f24';
export const STATION_BOX = 32;
/** Lightning bolt inside the badge (SVG path in the 32 x 32 box). */
export const STATION_BOLT = 'M18.6 5.5 L9.2 17.6 H15.2 L13.2 26.5 L22.8 14.2 H16.8 Z';
/** Map image ids: one image per colour, made when the map first asks for it (`styleimagemissing`). */
export const STATION_IMAGE_PREFIX = 'station-badge:';
export const stationImageId = (color: string): string => STATION_IMAGE_PREFIX + color;
/** Pixel ratio of the map image (sharp on high-density screens and in 2x slide pictures). */
const RATIO = 3;

/** Draw the badge with its centre at (cx, cy), `size` pixels across. */
export function drawStation(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  const k = size / STATION_BOX;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.arc(16, 16, 13.6, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = STATION_EDGE;
  ctx.stroke();
  const bolt = new Path2D(STATION_BOLT);
  ctx.fillStyle = color;
  ctx.fill(bolt);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = color;
  ctx.stroke(bolt);
  ctx.restore();
}

/** The map image for one colour (non-SDF: the badge keeps its white disc and dark edge whatever the colour). */
export function stationImage(color: string): { image: ImageData; pixelRatio: number } {
  const px = STATION_BOX * RATIO;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = ctx.canvas.height = px;
  drawStation(ctx, px / 2, px / 2, px, color);
  return { image: ctx.getImageData(0, 0, px, px), pixelRatio: RATIO };
}

/** Badge size on screen (px) by zoom: small when the whole state is in view, larger close in. */
export const STATION_SIZES: ReadonlyArray<readonly [number, number]> = [
  [5, 13],
  [8, 19],
  [11, 26],
  [14, 32],
];

/** Radius (px) of the hover / click ring by zoom: just outside the badge. */
export const STATION_RING_RADIUS = ['interpolate', ['linear'], ['zoom'], ...STATION_SIZES.flatMap(([z, px]) => [z, px / 2 + 3])];
