// Per-feature colours the old app computed in code (shadeBy, colorByHash, communityShade).
// MapLibre expressions cannot hash strings, so the map collects the keys it sees in loaded
// tiles, colours each one here, and passes the result to layerSpecs as a palette.
import type { ExpressionSpecification } from 'maplibre-gl';
import type { CatalogLayer } from '../catalog/types';

/** Feature key → colour, for one layer. */
export type Palette = ReadonlyMap<string, string>;

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** FNV-1a 32-bit hash: stable, fast, good spread for short codes. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Three independent fractions in [0, 1) from one string. */
function fractions(text: string): [number, number, number] {
  const h = fnv1a(text);
  return [(h & 0x3ff) / 1024, ((h >>> 10) & 0x3ff) / 1024, ((h >>> 20) & 0x3ff) / 1024];
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (channels: number[]): string =>
  '#' + channels.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');

/** Each channel multiplied by `factor` (the old app drew outlines at fill × 0.55). */
export const darken = (hex: string, factor = 0.55): string => toHex(rgb(hex).map((c) => c * factor));

/** h in degrees, s and l in 0..1. */
export function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return toHex([f(0), f(8), f(4)]);
}

function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((c) => c / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

/** Same hue, lightness moved by up to ±12 points depending on the code. */
export function shade(base: string, code: string): string {
  const [h, s, l] = hexToHsl(base);
  return hslToHex(h, s, clamp01(l + (fractions(code)[0] - 0.5) * 0.24));
}

/** Whether a layer needs a palette built from its features. */
export const hasPalette = (layer: CatalogLayer): boolean =>
  !!(layer.style?.shadeBy || layer.style?.colorByHash || layer.style?.communityShade);

/** The fields that make up a feature's palette key. */
function keyFields(layer: CatalogLayer): string[] {
  const style = layer.style ?? {};
  if (style.communityShade) return [style.categories?.field ?? 'status', ...style.communityShade.fields];
  if (style.shadeBy) return [style.categories?.field ?? style.shadeBy, style.shadeBy];
  return style.colorByHash ? [style.colorByHash] : [];
}

/** The same key as `featureKey`, as a MapLibre expression. */
export function keyExpression(layer: CatalogLayer): ExpressionSpecification {
  const parts = keyFields(layer).flatMap((field, i) => [...(i ? ['|'] : []), ['to-string', ['get', field]]]);
  return ['concat', ...parts] as unknown as ExpressionSpecification;
}

export const featureKey = (layer: CatalogLayer, properties: Record<string, unknown>): string =>
  keyFields(layer)
    .map((field) => (properties[field] === undefined || properties[field] === null ? '' : String(properties[field])))
    .join('|');

/** The colour of one feature, from its key fields. */
export function paletteColor(layer: CatalogLayer, properties: Record<string, unknown>, fallback: string): string {
  const style = layer.style ?? {};
  const categories = style.categories;
  const category = categories?.values.find((c) => String(c.value) === String(properties[categories.field]));
  if (style.communityShade) {
    const family = style.communityShade.families[String(properties[categories?.field ?? 'status'])];
    if (!family) return category?.color ?? fallback;
    const key = style.communityShade.fields.map((f) => String(properties[f] ?? '')).join('|');
    const [fh, fs, fl] = fractions(key);
    const pick = ([lo, hi]: [number, number], t: number): number => lo + (hi - lo) * t;
    return hslToHex(pick(family.h, fh) % 360, pick(family.s, fs) / 100, pick(family.l, fl) / 100);
  }
  if (style.colorByHash) {
    const [fh, fs, fl] = fractions(String(properties[style.colorByHash] ?? ''));
    return hslToHex(fh * 360, 0.55 + fs * 0.18, 0.4 + fl * 0.12);
  }
  if (style.shadeBy) return shade(category?.color ?? fallback, String(properties[style.shadeBy] ?? ''));
  return fallback;
}
