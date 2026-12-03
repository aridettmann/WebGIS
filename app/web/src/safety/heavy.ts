// Which layers count as "heavy": driven by the catalogue, never by hard-coded layer ids.
import type { CatalogLayer } from '../catalog/types';
import type { ResolvedLayer } from '../state/view';

/** Tile files at least this big hold dense data that can slow the page down (docs/dev/performance.md). */
export const HEAVY_BYTES = 40_000_000;

/** A catalogue `heavy` flag wins; otherwise the size of the tile file decides. Unknown size counts as light. */
export function isHeavy(layer: CatalogLayer): boolean {
  if (typeof layer.heavy === 'boolean') return layer.heavy;
  return (layer.fileBytes ?? 0) >= HEAVY_BYTES;
}

/**
 * Heavy layers that are switched on, heaviest (largest tile file) first.
 * With `zoom`, only those actually drawn at that zoom (a layer below its first zoom costs nothing).
 */
export function heavyShown(resolved: readonly ResolvedLayer[], zoom?: number): ResolvedLayer[] {
  const drawn = (r: ResolvedLayer): boolean => zoom === undefined || zoom >= (r.layer.displayMinzoom ?? r.layer.minzoom ?? 0);
  return resolved
    .filter((r) => r.shown && isHeavy(r.layer) && drawn(r))
    .sort((a, b) => (b.layer.fileBytes ?? 0) - (a.layer.fileBytes ?? 0));
}
