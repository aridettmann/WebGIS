// Brolga & wetlands screens (pure parts): answers and records, the check queue, headline words, keys, legend rows,
// map data and the land input with per-wetland setbacks. Preliminary prospecting information only.
import { describe, expect, it } from 'vitest';
import type { RuleSourceFeature } from '@webgis/geometry/land';
import { defaultRules } from '@webgis/geometry/rules';
import type { WetlandRecord } from '@webgis/geometry/wetlands';
import { landInput } from '../turbines/turbineState';
import { wetlandKey } from '../wetlands/wetlandInteraction';
import { publishedCollection, recordCollection, wetlandCollection, wetlandLegend } from '../wetlands/wetlandMap';
import {
  EMPTY_REFERENCE,
  addDrawnWetland,
  answerChoices,
  answerDistance,
  answerWetlands,
  computeWetlands,
  countWetlands,
  noteWetland,
  removeDrawnWetland,
  sameWetlands,
  wetlandHeadline,
} from '../wetlands/wetlandState';

// About 1 km in degrees near 145.9°E, 37.9°S.
const KX = 0.01137;
const KY = 0.009;
const X0 = 145.9;
const Y0 = -37.9;
const sq = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon' as const,
  coordinates: [
    [
      [X0 + x0 * KX, Y0 + y0 * KY],
      [X0 + x1 * KX, Y0 + y0 * KY],
      [X0 + x1 * KX, Y0 + y1 * KY],
      [X0 + x0 * KX, Y0 + y1 * KY],
      [X0 + x0 * KX, Y0 + y0 * KY],
    ],
  ],
});
const wet = (id: string, x: number, y: number): RuleSourceFeature => ({ id, g: sq(x, y, x + 0.1, y + 0.1) });
// A 4 km AOI; one wetland inside, one 0.5 km out, one 2 km out (beyond 900 m), one 6 km out (listed: the 10 km
// reach since 30 Nov 2026), one 11 km out (not listed).
const boundary = sq(0, 0, 4, 4);
const sources = [wet('408:1', 1, 1), wet('411:2', 4.5, 2), wet('409:3', 6, 2), wet('410:4', 10, 2), wet('410:5', 15, 2)];
let n = 0;
const ids = (): string => `wl-${++n}`;

describe('answers and records', () => {
  it('an answer makes a record for an untouched wetland and changes an existing one', () => {
    const one = answerWetlands([], ['408:1'], 'breeding', ids);
    expect(one).toEqual([{ id: 'wl-1', sourceId: '408:1', answer: 'breeding' }]);
    const two = answerWetlands(one, ['408:1', '411:2'], 'not-wetland', ids);
    expect(two.map((r) => [r.sourceId, r.answer])).toEqual([
      ['408:1', 'not-wetland'],
      ['411:2', 'not-wetland'],
    ]);
  });
  it('a note makes a "wetland" record; an empty note is removed', () => {
    const r = noteWetland([], '409:3', '  reeds  ', ids);
    expect(r[0]).toMatchObject({ sourceId: '409:3', answer: 'wetland', note: 'reeds' });
    expect(noteWetland(r, '409:3', '')[0]!.note).toBeUndefined();
  });
  it('a drawn wetland is a wetland until answered; Remove takes it away', () => {
    const { records, key } = addDrawnWetland([], sq(2, 2, 2.1, 2.1), 'wl-hand');
    expect(key).toBe('wl-hand');
    expect(records[0]).toMatchObject({ sourceId: null, answer: 'wetland' });
    expect(removeDrawnWetland(records, 'wl-hand')).toEqual([]);
  });
  it('the same answers in another order are the same; who and when are ignored', () => {
    const a: WetlandRecord[] = [
      { id: 'a', sourceId: '408:1', answer: 'wetland' },
      { id: 'b', sourceId: '411:2', answer: 'breeding', by: 'x', at: '2026-01-01T00:00:00Z' },
    ];
    expect(sameWetlands(a, [{ id: 'b', sourceId: '411:2', answer: 'breeding' }, a[0]!])).toBe(true);
    expect(sameWetlands(a, [a[0]!, { id: 'b', sourceId: '411:2', answer: 'wetland' }])).toBe(false);
  });
});

describe('wetlands near the AOI and words', () => {
  const effective = computeWetlands(boundary, sources, [], 50);
  it('lists wetlands within 10 km', () => {
    expect(effective.map((w) => w.key).sort()).toEqual(['408:1', '409:3', '410:4', '411:2']);
  });
  it('headline: wetlands, not checked, Brolga records within 10 km', () => {
    const pt = (x: number, y: number): RuleSourceFeature => ({ id: `403:${x}`, g: { type: 'Point', coordinates: [x, y] } as unknown as RuleSourceFeature['g'] });
    const c = countWetlands({ effective, reference: { ...EMPTY_REFERENCE, breeding: [pt(1, 1), pt(1, 1), pt(2, 2)] } });
    expect(wetlandHeadline(c)).toBe('4 wetlands within 10 km · 4 not checked yet · 2 Brolga breeding records within 10 km');
    expect(wetlandHeadline({ near: 1, notChecked: 0, breedingRecords: 0, sightings: 1 })).toBe('1 wetland within 10 km · all checked · 1 Brolga sighting within 10 km');
  });
  it('answer buttons say their distance (never below the plain one)', () => {
    expect(answerChoices(50).map((c) => [c.key, c.label, c.m])).toEqual([
      ['1', 'Not a wetland', 0],
      ['2', 'Wetland, not Brolga habitat', 50],
      ['3', 'Potential Brolga breeding wetland', 300],
      ['4', 'Brolga breeding wetland', 900],
    ]);
    expect(answerChoices(400).map((c) => c.m)).toEqual([0, 400, 400, 900]);
    expect([answerDistance(0), answerDistance(300)]).toEqual(['no setback', '300 m']);
  });
});

describe('keys', () => {
  it('1-4 answer; Escape, Ctrl+Z; other keys and modifiers do nothing', () => {
    expect(['1', '2', '3', '4', 'Escape', ' ', 'ArrowLeft'].map((key) => wetlandKey({ key }))).toEqual(['not-wetland', 'wetland', 'possible-breeding', 'breeding', 'leave', null, null]);
    expect(wetlandKey({ key: 'z', ctrlKey: true })).toBe('undo');
    expect(wetlandKey({ key: '1', ctrlKey: true })).toBeNull();
    expect(wetlandKey({ key: 'h' })).toBeNull();
  });
});

describe('map data and legend', () => {
  it('records: one point per place, breeding drawn after sightings', () => {
    const p = (id: string, x: number): RuleSourceFeature => ({ id, g: { type: 'Point', coordinates: [x, 1] } as unknown as RuleSourceFeature['g'] });
    const fc = recordCollection({ ...EMPTY_REFERENCE, breeding: [p('403:1', 1), p('404:1', 1)], sightings: [p('405:1', 2)] });
    expect(fc.features.map((f) => f.properties!.kind)).toEqual(['sighting', 'breeding']);
  });
  it('wetlands carry family, row, answer and highlight', () => {
    const eff = computeWetlands(boundary, sources, answerWetlands([], ['411:2'], 'not-wetland', ids), 50);
    const fc = wetlandCollection(eff, ['409:3'], '408:1');
    const byKey = Object.fromEntries(fc.features.map((f) => [f.properties!.key, f.properties]));
    expect(byKey['408:1']).toMatchObject({ family: 'modelled', row: 'modelled', answer: 'unchecked', cur: true });
    expect(byKey['411:2']).toMatchObject({ row: 'significance', answer: 'not-wetland' });
    expect(byKey['409:3']).toMatchObject({ sel: true });
  });
  it('an area the index keeps in pieces is drawn as one shape, with no line along the cuts', () => {
    const cell = (id: string, x0: number, y0: number, x1: number, y1: number): RuleSourceFeature => ({ id, g: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
    const flocking = [cell('420:0:1', 143.61, -38.14, 143.65, -38.1), cell('420:0:2', 143.65, -38.14, 143.69, -38.1), cell('420:0:3', 143.61, -38.1, 143.65, -38.06), cell('420:0:4', 143.65, -38.1, 143.69, -38.06)];
    const fc = publishedCollection({ ...EMPTY_REFERENCE, flocking });
    expect(fc.features).toHaveLength(1);
    const g = fc.features[0]!.geometry as { type: string; coordinates: number[][][][] };
    expect([g.type, g.coordinates.length, g.coordinates[0]!.length]).toEqual(['MultiPolygon', 1, 1]);
    const ring = g.coordinates[0]![0]!;
    expect(ring.some(([x, y]) => Math.abs(x! - 143.65) < 1e-4 && Math.abs(y! + 38.1) < 1e-4)).toBe(false); // the middle is gone
    expect([Math.min(...ring.map((c) => c[0]!)), Math.max(...ring.map((c) => c[1]!))].map((v) => v.toFixed(4))).toEqual(['143.6100', '-38.0600']);
  });
  it('legend rows in the owner order, a swatch per wetland type, setbacks in force named', () => {
    const rows = wetlandLegend(true, ['sightings'], { breeding: 2, sightings: 1, families: ['state', 'modelled', 'international'], setbacksM: [50, 900], published: true, flocking: false });
    expect(rows.map((r) => [r.key, r.hidden])).toEqual([
      ['breeding', false],
      ['sightings', true],
      ['modelled', false],
      ['significance', false],
      ['setbacks', false],
      ['published', false],
    ]);
    expect(rows[3]!.swatches!.map((s) => s.label)).toEqual(['International significance', 'State significance']);
    expect(rows[4]!.label).toBe('Wetland setbacks (50 m, 900 m)');
    expect(wetlandLegend(false, [], { breeding: 1, sightings: 1, families: ['state'], setbacksM: [], published: false, flocking: false })).toEqual([]);
  });
});

describe('land input', () => {
  it('per-wetland setbacks and drawn wetlands go to the land only once the wetlands are loaded', () => {
    const view = { settings: { rules: defaultRules() } as never, keepOuts: [] };
    const drawn = [{ id: 'wl-hand', g: sq(2, 2, 2.1, 2.1) }];
    const setbacks = { '408:1': { m: 900, label: 'Brolga breeding wetland (900 m)' } };
    const before = landInput(boundary, view, {}, [], { setbacks, drawn });
    expect(before.wetlandSetbacks).toBeUndefined();
    const after = landInput(boundary, view, { wetlands: sources }, [], { setbacks, drawn });
    expect(after.wetlandSetbacks).toEqual(setbacks);
    expect(after.sources.wetlands!.map((f) => f.id)).toEqual(['408:1', '411:2', '409:3', '410:4', '410:5', 'wl-hand']);
  });
});

describe('click-to-act cards', () => {
  it('a click in a wetland’s setback band names that wetland (the nearest one within its own setback)', async () => {
    const { wetlandBandAt } = await import('../wetlands/wetlandState');
    const eff = computeWetlands(boundary, sources, answerWetlands([], ['408:1'], 'breeding', ids), 50);
    // 0.5 km east of 408:1 (inside its 900 m band); 0.2 km beyond 411:2's 50 m band: nothing
    expect(wetlandBandAt(eff, X0 + 1.6 * KX, Y0 + 1.05 * KY)).toBe('408:1');
    expect(wetlandBandAt(eff, X0 + 4.3 * KX, Y0 + 2.05 * KY)).toBeNull();
  });
  it('a Brolga record card says what it is and that records never cut land', async () => {
    const { recordCardLines } = await import('../wetlands/wetlandMap');
    const c = recordCardLines({ kind: 'breeding', lon: 142.1, lat: -38.2 });
    expect(c.title).toBe('Brolga breeding record');
    expect(c.rows).toContain('Date: not in the data on this computer');
    expect(c.rows.at(-1)).toBe('Evidence only: records never cut land by themselves.');
    expect(recordCardLines({ kind: 'sighting', lon: 142.1, lat: -38.2, date: '12 Oct 2015', accuracyM: 500 }).rows).toContain('Location accuracy: about 500 m');
  });
});
