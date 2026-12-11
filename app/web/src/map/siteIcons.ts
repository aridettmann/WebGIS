// Drawings for wind, solar and battery projects: the turbine symbol (takes any layer colour, with a halo) and the round
// site badges that stand in for a project's outline while it is too small to see. All shapes live in one 32 x 32 box and
// are shared by the map (canvas) and the layer list (inline SVG). Drawn in code; no outside icons.

export const SITE_BOX = 32;
export type SiteGlyph = 'turbine' | 'sun' | 'battery' | 'hybrid';

const n = (v: number): string => v.toFixed(2);

/** A point given as (along the blade, across it), turned `deg` clockwise from straight up round the hub. */
function turned(cx: number, cy: number, along: number, across: number, deg: number): string {
  const a = (deg * Math.PI) / 180;
  return `${n(cx + along * Math.sin(a) + across * Math.cos(a))} ${n(cy - along * Math.cos(a) + across * Math.sin(a))}`;
}

function turbinePath(cx: number, cy: number, blade: number, foot: number, thick: number): string {
  const wing = [0, 120, 240].map((deg) => {
    const p = (along: number, across: number): string => turned(cx, cy, along * blade, across * thick, deg);
    return `M${p(0, -0.9)} L${p(0.28, -1.15)} L${p(1, -0.35)} L${p(1, 0.35)} L${p(0.1, 1)} Z`;
  });
  const hub = `M${n(cx - thick * 1.25)} ${n(cy)} a${n(thick * 1.25)} ${n(thick * 1.25)} 0 1 0 ${n(thick * 2.5)} 0 a${n(thick * 1.25)} ${n(thick * 1.25)} 0 1 0 ${n(-thick * 2.5)} 0 Z`;
  const tower = `M${n(cx - thick * 0.55)} ${n(cy)} L${n(cx + thick * 0.55)} ${n(cy)} L${n(cx + thick * 0.95)} ${n(foot)} L${n(cx - thick * 0.95)} ${n(foot)} Z`;
  return [...wing, hub, tower].join(' ');
}

function sunPath(cx: number, cy: number, r: number, inner: number, outer: number): string {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const p = (along: number, across: number): string => turned(cx, cy, along, across, i * 45);
    return `M${p(inner, -0.95)} L${p(outer, -0.95)} L${p(outer, 0.95)} L${p(inner, 0.95)} Z`;
  });
  return `M${n(cx - r)} ${n(cy)} a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0 a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0 Z ${rays.join(' ')}`;
}

/** The turbine as drawn at each turbine: the hub is the middle of the box, so it sits on the turbine's position. */
export const TURBINE_PATH = turbinePath(16, 16, 12.5, 29, 1.75);

/** What goes inside a badge. */
export const GLYPHS: Record<SiteGlyph, string> = {
  turbine: turbinePath(16, 14.2, 8.6, 25, 1.45),
  sun: sunPath(16, 16, 4, 5.8, 9),
  battery: 'M9 10.5 H21.5 V13.5 H23.5 V18.5 H21.5 V21.5 H9 Z',
  hybrid: `${sunPath(16, 11.4, 2.7, 4, 6.2)} M9.8 19.2 H21 V20.6 H22.6 V23 H21 V24.4 H9.8 Z`,
};

const BADGE_EDGE = '#ffffff';
const BADGE_INK = '#1b1f24';

export const SITE_IMAGE_PREFIX = 'site-badge:';
export const siteImageId = (glyph: SiteGlyph, color: string): string => `${SITE_IMAGE_PREFIX}${glyph}:${color}`;

/** Every badge image a map layer may ask for (its icon is one id, or an expression listing several). */
export function siteImageIds(icon: unknown): string[] {
  if (typeof icon === 'string') return icon.startsWith(SITE_IMAGE_PREFIX) ? [icon] : [];
  return Array.isArray(icon) ? icon.flatMap(siteImageIds) : [];
}

/** The badge: a disc in the category's colour with a white edge and a dark drawing. */
export function siteImage(id: string): { image: ImageData; pixelRatio: number } {
  const [glyph, color] = id.slice(SITE_IMAGE_PREFIX.length).split(/:(.*)/) as [SiteGlyph, string];
  const ratio = 3;
  const px = SITE_BOX * ratio;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = ctx.canvas.height = px;
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.arc(16, 16, 15.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(16, 16, 13.4, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = BADGE_EDGE;
  ctx.stroke();
  ctx.fillStyle = BADGE_INK;
  ctx.fill(new Path2D(GLYPHS[glyph]));
  return { image: ctx.getImageData(0, 0, px, px), pixelRatio: ratio };
}

/** Badge size on screen (px) by zoom. */
export const SITE_SIZES: ReadonlyArray<readonly [number, number]> = [
  [4, 15],
  [7, 21],
  [10, 27],
];

/** Turbine size on screen (px) by zoom: a speck with the whole state in view, a clear turbine close in. */
export const TURBINE_SIZES: ReadonlyArray<readonly [number, number]> = [
  [4, 4],
  [7, 7],
  [9, 11],
  [11, 19],
  [13, 30],
  [15, 40],
];
export const TURBINE_RING_RADIUS = ['interpolate', ['linear'], ['zoom'], ...TURBINE_SIZES.flatMap(([z, px]) => [z, px / 2 + 2])];

/** The turbine as a true distance field, so it stays sharp at any size and can carry a halo. */
export function turbineImage(): { image: ImageData; pixelRatio: number } {
  const ratio = 2;
  const px = SITE_BOX * ratio;
  const fine = 4; // shape samples per image pixel, each way
  const big = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  big.canvas.width = big.canvas.height = px * fine;
  big.scale(ratio * fine, ratio * fine);
  big.fill(new Path2D(TURBINE_PATH));
  const side = px * fine;
  const solid = big.getImageData(0, 0, side, side).data;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < side && y < side && solid[(y * side + x) * 4 + 3]! > 127;
  const reach = 8 * ratio; // MapLibre's field: 8 px from the edge value to nothing
  const out = new ImageData(px, px);
  const span = reach * fine;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const cx = x * fine + fine / 2;
      const cy = y * fine + fine / 2;
      const here = inside(cx, cy);
      let best = span * span;
      for (let dy = -span; dy <= span; dy += 2) {
        for (let dx = -span; dx <= span; dx += 2) {
          const d = dx * dx + dy * dy;
          if (d < best && inside(cx + dx, cy + dy) !== here) best = d;
        }
      }
      const d = ((here ? -1 : 1) * Math.sqrt(best)) / fine;
      out.data[(y * px + x) * 4 + 3] = Math.max(0, Math.min(255, Math.round(255 * (0.75 - d / reach))));
    }
  }
  return { image: out, pixelRatio: ratio };
}
