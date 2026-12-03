import { describe, expect, it } from 'vitest';
import type { LayerSpecification } from 'maplibre-gl';
import { FAUNA_ART } from '../reference/faunaArtNames';
import {
  FAUNA_ICON_MINZOOM,
  faunaArtSpecies,
  faunaFillId,
  faunaHoverRadius,
  faunaIconExpression,
  faunaIconId,
  faunaIconPx,
  FAUNA_RASTER_PX,
  hasArt,
  sdfAlpha,
  setFaunaSpidered,
  silhouette,
  withFaunaArt,
  withoutRecords,
} from '../reference/faunaMapIcons';
import type { SyncEntry } from '../map/layerSync';

const all = new Set(Object.values(FAUNA_ART));
type Loose = { id: string; type: string; minzoom?: number; filter?: unknown; layout: Record<string, unknown>; paint: Record<string, unknown> };
const circle = (id: string, extra: Partial<Loose> = {}): LayerSpecification =>
  ({
    id,
    type: 'circle',
    source: 'src:birds-bats-concern',
    'source-layer': 'birds-bats-concern',
    minzoom: 5,
    layout: { visibility: 'visible' },
    paint: {
      'circle-color': ['match', ['get', 'concern'], 'Probable concern', '#b2182b', 'Precautionary concern', '#f4a300', '#b2182b'],
      'circle-radius': 6,
      'circle-opacity': 0.35,
      'circle-stroke-color': ['case', ['==', ['get', 'taxon_type'], 'Bats'], '#1b1f24', '#ffffff'],
      'circle-stroke-width': ['case', ['==', ['get', 'taxon_type'], 'Bats'], 2.5, 1.5],
    },
    ...extra,
  }) as unknown as LayerSpecification;
const entry = (spec: LayerSpecification): SyncEntry => ({ id: 'birds-bats-concern', shown: true, source: { id: 'src:birds-bats-concern', spec: { type: 'vector' } }, specs: [spec] });

describe('bird and bat drawings on the map', () => {
  it('names each drawing as a map image and matches records by their species field', () => {
    expect(faunaIconId('brolga')).toBe('fauna-art:brolga');
    const some = new Set(['white-bellied-sea-eagle', 'swift-parrot']);
    expect(faunaArtSpecies(some).sort()).toEqual(['Haliaeetus leucogaster', 'Lathamus discolor']);
    expect(faunaIconExpression(some)).toEqual(['match', ['get', 'species'], 'Lathamus discolor', 'fauna-art:swift-parrot', 'Haliaeetus leucogaster', 'fauna-art:white-bellied-sea-eagle', '']);
    expect(hasArt(some)).toEqual(['in', ['get', 'species'], ['literal', ['Lathamus discolor', 'Haliaeetus leucogaster']]]);
    // Every species with a drawing gets its own image; nothing drawn: no match at all.
    const full = faunaIconExpression(all) as unknown[];
    expect((full.length - 3) / 2).toBe(58);
    expect(faunaIconExpression(new Set())).toEqual(['literal', '']);
  });

  it('draws a white bird with lines in the concern colour from the icon zoom, keeping filters, opacity and the bat outline', () => {
    const filter = ['!', ['in', ['get', 'species'], ['literal', ['Lathamus discolor']]]];
    const out = withFaunaArt(entry(circle('birds-bats-concern', { filter })), { slugs: all, picked: false, ring: { field: 'taxon_type', value: 'Bats' } });
    const [hit, fill, art] = out.specs as unknown as [Loose, Loose, Loose];
    expect(out.specs.map((s) => s.id)).toEqual(['birds-bats-concern', 'birds-bats-concern::fill', 'birds-bats-concern::art']);
    expect(out.source?.id).toBe('src:birds-bats-concern');
    // The circle stays a dot below the icon zoom; from it, records with a drawing keep only an invisible click target.
    const color = (circle('x') as unknown as Loose).paint['circle-color'];
    expect(hit.paint['circle-color']).toEqual(color);
    expect(hit.paint['circle-opacity']).toEqual(['step', ['zoom'], 0.35, FAUNA_ICON_MINZOOM, ['case', hasArt(all), 0, 0.35]]);
    expect(hit.paint['circle-stroke-opacity']).toEqual(['step', ['zoom'], 1, FAUNA_ICON_MINZOOM, ['case', hasArt(all), 0, 1]]);
    expect((hit.paint['circle-radius'] as unknown[]).slice(0, 5)).toEqual(['interpolate', ['linear'], ['zoom'], FAUNA_ICON_MINZOOM - 0.01, 6]);
    expect(hit.filter).toEqual(filter);
    for (const s of [fill, art]) {
      expect(s.type).toBe('symbol');
      expect(s.minzoom).toBe(FAUNA_ICON_MINZOOM);
      expect(s.filter).toEqual(['all', filter, hasArt(all)]);
      expect(s.layout['icon-allow-overlap']).toBe(true);
      expect(s.paint['icon-opacity']).toBe(0.35);
    }
    // White silhouette with a thin outline (dark for bats) under the lines in the concern colour.
    expect(fill.layout['icon-image']).toEqual(faunaIconExpression(all, faunaFillId));
    expect(fill.paint['icon-color']).toBe('#ffffff');
    expect(fill.paint['icon-halo-color']).toEqual(['case', ['==', ['get', 'taxon_type'], 'Bats'], '#1b1f24', '#ffffff']);
    expect(art.layout['icon-image']).toEqual(faunaIconExpression(all));
    expect(art.paint['icon-color']).toEqual(color);
    // About a quarter bigger than the 26-33 px drawings before (owner, 30 Nov 2026: "a bit bigger").
    expect(faunaIconPx(FAUNA_ICON_MINZOOM)).toBe(33);
    expect(faunaIconPx(16)).toBe(42);
    expect(faunaIconPx(13.5)).toBeCloseTo(37.5);
    expect(faunaIconPx(20, true)).toBe(47);
    // Rasterised at the largest size drawn (a picked drawing close in), so never scaled up.
    expect(FAUNA_RASTER_PX).toBe(47);
    expect(art.layout['icon-size']).toEqual(['interpolate', ['linear'], ['zoom'], FAUNA_ICON_MINZOOM, 33 / 47, 16, 42 / 47]);
  });

  it('fills the picked species in their own colour with dark lines, a little larger, and leaves other layers alone', () => {
    const pickColor = ['match', ['get', 'species'], 'a', '#00b3ff', '#ffffff'];
    const picked = circle('birds-bats-concern::picked', { paint: { 'circle-color': pickColor, 'circle-radius': 8, 'circle-stroke-color': '#1b1f24', 'circle-stroke-width': 2 } });
    const out = withFaunaArt(entry(picked), { slugs: all, picked: true });
    const [hit, fill, art] = out.specs as unknown as [Loose, Loose, Loose];
    expect(hit.paint['circle-color']).toEqual(pickColor);
    expect(hit.paint['circle-stroke-color']).toBe('#1b1f24');
    expect(fill.id).toBe('birds-bats-concern::picked::fill');
    expect(fill.paint['icon-color']).toEqual(pickColor);
    expect(fill.paint['icon-halo-color']).toBe('#ffffff');
    expect(art.id).toBe('birds-bats-concern::picked::art');
    expect(art.paint['icon-color']).toBe('#1b1f24');
    expect(art.layout['icon-size']).not.toEqual((withFaunaArt(entry(circle('x')), { slugs: all, picked: false }).specs[2] as unknown as Loose).layout['icon-size']);
    // Nothing loaded: the entry is unchanged.
    const plain = entry(circle('birds-bats-concern'));
    expect(withFaunaArt(plain, { slugs: new Set(), picked: false })).toBe(plain);
    expect(faunaHoverRadius('birds-bats-concern')).toBeDefined();
    expect(faunaHoverRadius('brolga-sighting-records')).toBeUndefined();
  });

  it('gives fanned-out records no ring at their true spot', () => {
    const ring = faunaHoverRadius('birds-bats-concern') as unknown[];
    const without = withoutRecords(ring as never, [7, 'x']) as unknown[];
    expect(without.slice(0, 4)).toEqual(ring.slice(0, 4));
    const test = ['in', ['get', 'record_id'], ['literal', [7, 'x']]];
    for (let i = 4; i < ring.length; i += 2) expect(without[i]).toEqual(['case', test, 0, ring[i]]);
    expect(withoutRecords(ring as never, [])).toBe(ring);
    setFaunaSpidered([7]);
    expect(JSON.stringify(faunaHoverRadius('birds-bats-concern'))).toContain('record_id');
    setFaunaSpidered([]);
    expect(faunaHoverRadius('birds-bats-concern')).toEqual(ring);
  });

  it('makes a signed distance field MapLibre can draw (inside 255, edge about 191, far outside 0)', () => {
    const w = 20;
    const mask = new Uint8ClampedArray(w * w);
    for (let y = 6; y < 14; y++) for (let x = 6; x < 14; x++) mask[y * w + x] = 255;
    const sdf = sdfAlpha(mask, w, w, 6);
    expect(sdf[10 * w + 10]).toBe(255);
    expect(sdf[0]).toBe(0);
    const edge = sdf[10 * w + 6]!;
    expect(edge).toBeGreaterThan(170);
    expect(edge).toBeLessThan(255);
    // Falls off outward, and thickening raises the outside values.
    expect(sdf[10 * w + 4]!).toBeLessThan(sdf[10 * w + 5]!);
    expect(sdfAlpha(mask, w, w, 6, 1)[10 * w + 5]!).toBeGreaterThan(sdf[10 * w + 5]!);
  });

  it('fills the silhouette: enclosed areas inside, a thin margin past the lines, the outside empty', () => {
    // A ring of ink (a closed outline) with a 2 px gap in it, inside a 40 x 40 image.
    const w = 40;
    const mask = new Uint8ClampedArray(w * w);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - 20, y - 20);
        if (d >= 9 && d <= 11 && !(y < 20 && Math.abs(x - 20) <= 1)) mask[y * w + x] = 255;
      }
    }
    const sil = silhouette(mask, w, w);
    expect(sil[20 * w + 20]).toBe(255); // the enclosed middle (the small gap counts as closed)
    expect(sil[20 * w + 31]).toBe(255); // ink
    expect(sil[20 * w + 12]).toBe(255); // inside the ring, next to it
    expect(sil[20 * w + 33]).toBe(0); // well outside
    expect(sil[0]).toBe(0);
    // A little past the outer edge of the lines (the outline margin), not more.
    expect(sil[20 * w + 32]).toBe(255);
    expect(sil[20 * w + 34]).toBe(0);
  });
});
