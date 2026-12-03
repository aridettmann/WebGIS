// Every layer in each state's catalogue (catalog/states.json) must give MapLibre a valid style: one bad paint value
// (e.g. a halo of `true` instead of a colour, 3 Dec 2026) stops the whole Queensland map from drawing.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import type { CatalogLayer } from '../catalog/types';
import { layerSpecs, sourceSpec } from '../map/layerSpecs';
import { emptyView, resolveLayer } from '../state/view';

const catalogDir = resolve(import.meta.dirname, '../../../../catalog');
const states = (JSON.parse(readFileSync(resolve(catalogDir, 'states.json'), 'utf8')) as { states: { id: string; catalog: string }[] }).states;
const COLOR = /^(#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(.+\)|hsla?\(.+\))$/i;

function styleColours(style: Record<string, unknown> | undefined): [string, unknown][] {
  if (!style) return [];
  const out: [string, unknown][] = [];
  for (const key of ['color', 'outline', 'halo']) if (key in style && style[key] !== null) out.push([key, style[key]]);
  const cats = style.categories as { values?: { color?: unknown; outline?: unknown }[]; other?: { color?: unknown } } | undefined;
  for (const v of cats?.values ?? []) {
    out.push(['categories.color', v.color]);
    if (v.outline !== undefined && v.outline !== null) out.push(['categories.outline', v.outline]);
  }
  if (cats?.other) out.push(['categories.other.color', cats.other.color]);
  return out;
}

for (const state of states.filter((s) => s.id !== 'vic')) {
  const catalog = JSON.parse(readFileSync(resolve(catalogDir, state.catalog), 'utf8')) as { layers: CatalogLayer[] };
  const vector = catalog.layers.filter((l) => l.kind !== 'raster');

  describe(`${state.id} catalogue styles`, () => {
    it('has only colour strings in every style colour field', () => {
      const bad = vector.flatMap((l) =>
        styleColours(l.style as unknown as Record<string, unknown>).filter(([, v]) => typeof v !== 'string' || !COLOR.test(v)).map(([k, v]) => `${l.id}.${k} = ${JSON.stringify(v)}`),
      );
      expect(bad).toEqual([]);
    });

    it('gives MapLibre a valid style for every layer', () => {
      const sources: Record<string, unknown> = {};
      const layers: unknown[] = [];
      for (const l of vector) {
        const r = resolveLayer(l, emptyView());
        sources[`src:${l.id}`] = sourceSpec(l, 'http://127.0.0.1:8800');
        layers.push(...layerSpecs(r, null));
      }
      const errors = validateStyleMin({ version: 8, sources, layers, glyphs: 'http://127.0.0.1/{fontstack}/{range}.pbf' } as never);
      expect(errors.map((e) => e.message)).toEqual([]);
    });
  });
}
