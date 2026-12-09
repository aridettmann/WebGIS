// Wind section (pure parts): legend rows and scales, rose drawing maths, sample-point note, value words.
import { describe, expect, it } from 'vitest';
import type { CatalogLayer } from '../catalog/types';
import { valueLine, valueText } from '../map/rasterValues';
import { scaleGradient, tickText } from '../ui/ColourScale';
import { windEntries } from '../wind/windActions';
import { angleOf, polar, rings, roseCaption, sampleNote, sampleWords, windRows } from '../wind/windState';

const speedLegend = { scale: 'speed', stops: [[3, '#30213f'], [6.5, '#79ac56'], [10, '#fff7e5']] as [number, string][], ticks: [3, 3.5, 4, 9.5, 10] };
const layer = (id: string, legend = speedLegend, built = true): CatalogLayer =>
  ({ id, name: id, group: 'wind-maps', kind: 'raster', source: { type: 'pmtiles', file: `${id}.pmtiles`, sourceLayer: id }, legend, values: { file: `${id}.values`, units: 'units not stated in the source' }, built }) as CatalogLayer;
const layers = [
  layer('wind-speed-blended-150m'),
  layer('wind-speed-day-150m'),
  layer('wind-speed-night-150m'),
  layer('wind-shear-alpha', { scale: 'shear', stops: [[-0.2, '#30213f'], [0.5, '#fff7e5']], ticks: [-0.2, -0.15, 0.5] }),
  layer('wind-value-power-price', speedLegend, false),
];

describe('legend rows', () => {
  it('lists built maps; the colour scale goes under the last visible map of each scale', () => {
    const rows = windRows(layers, ['night', 'value']);
    expect(rows.map((r) => [r.key, r.hidden, r.scale?.scale ?? null])).toEqual([
      ['mean', false, null],
      ['day', false, 'speed'],
      ['night', true, null],
      ['shear', false, 'shear'],
    ]);
    expect(windRows(layers, ['mean', 'day', 'night', 'shear', 'value']).every((r) => !r.scale)).toBe(true);
  });
  it('a state without the blended map (Queensland, New South Wales) shows the Global Wind Atlas map as the mean speed', () => {
    const gwa = layer('wind-speed-gwa-150m');
    expect(windRows([gwa], ['day']).map((r) => [r.key, r.layerId])).toEqual([['mean', 'wind-speed-gwa-150m']]);
    const e = windEntries(true, [], [gwa], 'http://x').find((x) => x.id === 'aoi-wind-mean');
    expect(e?.shown).toBe(true);
    expect(JSON.stringify(e?.source)).toContain('wind-speed-gwa-150m.pmtiles');
    // Victoria has both: its blended map stays the mean speed.
    expect(windRows([...layers, gwa], [])[0]!.layerId).toBe('wind-speed-blended-150m');
  });
  it('scale labels: half units with one decimal, ends marked; gradient by stop position', () => {
    expect(speedLegend.ticks.map((t, i) => tickText(t, speedLegend.ticks, i))).toEqual(['≤ 3.0', '3.5', '4.0', '9.5', '10.0+']);
    expect(tickText(-0.15, [-0.2, -0.15, 0.5], 1)).toBe('-0.15');
    expect(scaleGradient(speedLegend)).toBe('linear-gradient(0deg, #30213f 0.00%, #79ac56 50.00%, #fff7e5 100.00%)');
    // The wind speed maps' solid bands (26 Nov 2026): equal hard-edged bands.
    expect(scaleGradient({ ...speedLegend, stepped: true })).toBe('linear-gradient(0deg, #30213f 0.00% 33.33%, #79ac56 33.33% 66.67%, #fff7e5 66.67% 100.00%)');
  });
  it('map entries: one raster source per built map, shown only with the section on and its row on', () => {
    const e = windEntries(true, ['day', 'night', 'shear'], layers, 'http://x');
    expect(e.map((x) => [x.id, x.shown])).toEqual([
      ['aoi-wind-sample', false],
      ['aoi-wind-mean', true],
      ['aoi-wind-day', false],
      ['aoi-wind-night', false],
      ['aoi-wind-shear', false],
    ]);
    expect(windEntries(false, [], layers, 'http://x').some((x) => x.shown)).toBe(false);
    expect(windEntries(true, [], layers, 'http://x', [142, -38])[0]!.shown).toBe(true);
  });
});

describe('rose maths and words', () => {
  it('compass angles: 0 up, 90 right; dragging reads the angle back', () => {
    const [x, y] = polar(100, 100, 50, 90);
    expect([Math.round(x), Math.round(y)]).toEqual([150, 100]);
    expect(Math.round(angleOf(100, 100, 100, 50))).toBe(0);
    expect(Math.round(angleOf(100, 100, 50, 100))).toBe(270);
    expect(rings(12)).toEqual([5, 10]);
    expect(rings(3)).toEqual([1, 2, 3]);
  });
  const rose = { kind: 'frequency' as const, source: 'gwa' as const, sourceName: 'Global Wind Atlas', heightM: 150, period: '2008–2017', samplePoint: [142.0928, -38.139] as [number, number], capturedAt: '2026-11-12T04:51:22Z', sectors: [{ deg: 0, pct: 100 }] };
  it('caption names frequency, source, height, period, sample point and date', () => {
    expect(roseCaption(rose)).toBe('Frequency rose: share of time the wind blows from each direction · Global Wind Atlas · 150 m · 2008–2017');
    expect(sampleWords(rose)).toBe('Sampled at 38.1390° S, 142.0928° E on 12 Nov 2026');
  });
  it('a note only when the sample point is outside the AOI', () => {
    const square = (w: number, s: number, e: number, n: number) => ({ type: 'Polygon' as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
    expect(sampleNote(rose, square(142.0, -38.2, 142.2, -38.0))).toBeNull();
    expect(sampleNote(rose, square(142.2, -38.2, 142.4, -38.0))).toMatch(/^The rose was sampled 9\.\d km outside this AOI, so it may not describe the site well\.$/);
    expect(sampleNote(null, square(0, 0, 1, 1))).toBeNull();
  });
  it('value words keep units honest', () => {
    expect(valueText(7.4712)).toBe('7.47');
    expect(valueText(0.23831)).toBe('0.238');
    expect(valueText(null)).toBe('no value here');
    expect(valueLine({ layerId: 'x', name: 'x', measure: 'Mean wind speed at 150 m', units: 'units not stated in the source', value: 7.5 })).toBe('Mean wind speed at 150 m: 7.50 (units not stated in the source)');
  });
});
