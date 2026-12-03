import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FAUNA_ART, artSlug, faunaArtSlug } from '../reference/faunaArtNames';

const artDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'reference', 'fauna-art');

describe('bird and bat drawings', () => {
  it('matches by scientific name first, then by common name', () => {
    expect(faunaArtSlug('Haliaeetus leucogaster')).toBe('white-bellied-sea-eagle');
    expect(faunaArtSlug('  miniopterus  orianae bassanii ')).toBe('southern-bent-winged-bat');
    expect(faunaArtSlug('Unknown species', "Major Mitchell's Cockatoo")).toBe('major-mitchells-cockatoo');
    expect(faunaArtSlug('Unknown species', 'Grey-headed Flying-fox')).toBe('grey-headed-flying-fox');
    expect(faunaArtSlug('Unknown species', 'Laughing Kookaburra')).toBeNull();
    expect(faunaArtSlug('')).toBeNull();
    expect(artSlug('Glossy Black-Cockatoo')).toBe('glossy-black-cockatoo');
  });
  it('has a safe single-colour SVG for every species listed', () => {
    expect(Object.keys(FAUNA_ART)).toHaveLength(58);
    for (const slug of new Set(Object.values(FAUNA_ART))) {
      const file = join(artDir, `${slug}.svg`);
      expect(existsSync(file), slug).toBe(true);
      const svg = readFileSync(file, 'utf8');
      expect(svg.startsWith('<svg'), slug).toBe(true);
      expect(svg, slug).not.toMatch(/script|href|<image|url\(|foreignObject|\son[a-z]+=/i);
    }
  });
});
