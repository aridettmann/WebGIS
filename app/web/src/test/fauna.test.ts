// Bird and bat records: species near an AOI, picking up to 8 to stand out, the picked map layer and the bat ring.
import { describe, expect, it } from 'vitest';
import { faunaSpecies, highlightWords, normaliseFaunaHighlight } from '@webgis/geometry/reference';
import { fromMga } from '@webgis/geometry/land';
import { computeLegend } from '../legend/legend';
import { layerSpecs } from '../map/layerSpecs';
import { DIMMED, faunaEntries, pickedRows, togglePick } from '../reference/faunaPicks';
import type { ResolvedLayer } from '../state/view';
import { layer } from './fixtures';

const square = { type: 'Polygon' as const, coordinates: [[fromMga(400000, 5800000), fromMga(402000, 5800000), fromMga(402000, 5802000), fromMga(400000, 5802000), fromMga(400000, 5800000)]] };
const rec = (species: string, rank: number, x: number, date: string) => ({ id: `${species}${x}${date}`, g: { type: 'Point', coordinates: fromMga(400000 + x, 5801000) }, a: { species, comm_name: species.toUpperCase(), rank, record_date: date } });
const bird = layer({
  id: 'birds-bats-concern',
  kind: 'circle',
  style: {
    color: '#b2182b',
    halo: '#ffffff',
    radius: 6,
    categories: { field: 'concern', values: [{ value: 'Probable concern', label: 'Probable concern - 45 species', color: '#b2182b' }, { value: 'Precautionary concern', label: 'Precautionary concern - 12 species', color: '#f4a300' }] },
    ring: { field: 'taxon_type', value: 'Bats', color: '#1b1f24', width: 2.5, label: 'Bats: dark ring' },
  },
});
const resolved = (): ResolvedLayer => ({ layer: bird, ticked: true, shown: true, opacity: 1, color: '#b2182b', hiddenCategories: [], groups: [] }) as unknown as ResolvedLayer;

describe('species near an AOI', () => {
  it('lists each species within reach, Probable first, most records first, with nearest distance and latest year', () => {
    const rows = faunaSpecies(square, [rec('b', 1, 1000, '2001-01-01'), rec('a', 0, 2500, '2019-05-01'), rec('a', 0, 3000, '2003-01-01'), rec('c', 0, 1000, '2010-01-01'), rec('far', 0, 9000, '2020-01-01')], 5000);
    expect(rows.map((r) => [r.key, r.records, r.year])).toEqual([['a', 2, 2019], ['c', 1, 2010], ['b', 1, 2001]]);
    expect(rows[0]!.nearestM).toBeCloseTo(500, 0);
    expect(rows[1]!.nearestM).toBe(0);
  });
});

describe('picking species', () => {
  it('toggles, keeps at most 8 and says so plainly', () => {
    expect(togglePick([], 'a')).toEqual({ picks: ['a'], message: null });
    expect(togglePick(['a', 'b'], 'a')).toEqual({ picks: ['b'], message: null });
    const eight = Array.from({ length: 8 }, (_, i) => `s${i}`);
    expect(togglePick(eight, 'ninth')).toEqual({ picks: eight, message: 'At most 8 species can be highlighted; untick one first.' });
    expect(normaliseFaunaHighlight({ highlight: ['x', 'x', 3, '', ...eight] })).toEqual(['x', ...eight.slice(0, 7)]);
    expect(highlightWords(['A', 'B', 'C'])).toBe('3 species highlighted: A, B, C');
    expect(pickedRows(['a', 'b'], { a: 'Alpha' })).toEqual([{ key: 'a', name: 'Alpha', color: '#00b3ff' }, { key: 'b', name: 'b', color: '#7cfc00' }]);
  });

  it('draws the picked species on top in their own colours and dims the rest', () => {
    const base = (r: ResolvedLayer) => ({ id: r.layer.id, shown: r.shown, specs: [], opacity: r.opacity }) as never;
    expect(faunaEntries(resolved(), [], base)).toHaveLength(1);
    const [picked, dimmed] = faunaEntries(resolved(), ['a', 'b'], base) as unknown as [{ id: string; specs: { filter: unknown; paint: Record<string, unknown> }[] }, { opacity: number }];
    expect(picked.id).toBe('birds-bats-concern::picked');
    expect(picked.specs[0]!.filter).toEqual(['in', ['get', 'species'], ['literal', ['a', 'b']]]);
    expect(picked.specs[0]!.paint['circle-color']).toEqual(['match', ['get', 'species'], 'a', '#00b3ff', 'b', '#7cfc00', '#ffffff']);
    expect(dimmed.opacity).toBeCloseTo(DIMMED);
  });
});

describe('records coloured by concern level', () => {
  it('ring bats in dark and list the two levels plus the bat cue in the legend', () => {
    const spec = layerSpecs(resolved(), null, undefined).find((s) => s.type === 'circle') as { paint: Record<string, unknown> };
    expect(spec.paint['circle-stroke-color']).toEqual(['case', ['==', ['get', 'taxon_type'], 'Bats'], '#1b1f24', '#ffffff']);
    const legend = computeLegend([resolved()], { 'birds-bats-concern': ['Probable concern', 'Precautionary concern'] });
    expect(legend[0]!.rows.map((r) => r.label)).toEqual(['Probable concern - 45 species', 'Precautionary concern - 12 species', 'Bats: dark ring']);
  });
});
