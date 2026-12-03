// The bundled drawing URL for a species (Vite copies each SVG in ./fauna-art into the build).
import { faunaArtSlug } from './faunaArtNames';

const URLS = import.meta.glob<string>('./fauna-art/*.svg', { eager: true, query: '?url', import: 'default' });

/** The drawing's URL for a species, or null when it has none. */
export function faunaArtUrl(sci: string, common?: string): string | null {
  const slug = faunaArtSlug(sci, common);
  return slug ? (URLS[`./fauna-art/${slug}.svg`] ?? null) : null;
}
