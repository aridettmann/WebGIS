// The automatic Bureau of Meteorology wind rose: fetched once, without a button, when the roses file is on this
// computer and the open variation has no rose, with Wind or Turbines in front; another source's rose is kept; the
// switch replaces it. Fakes stand in for the server.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WIND, type WindSetting } from '@webgis/geometry/turbines';
import type { WindRose } from '@webgis/geometry/wind';
import { createBomAuto, wantsBomRose, type AutoState } from '../wind/bomRose';
import { movedCentre, roseCaption, sampleWords } from '../wind/windState';
import { layoutCentre } from '@webgis/geometry/wind';

const rose = (source: WindRose['source']): WindRose => ({ kind: 'frequency', source, sourceName: source === 'bom' ? 'Bureau of Meteorology BARRA-R2' : 'Global Wind Atlas', heightM: 150, period: '2008–2017', samplePoint: [142.0928, -38.139], capturedAt: '2026-11-21T10:00:00.000Z', sectors: [{ deg: 0, pct: 40 }, { deg: 180, pct: 60 }] });
const wind = (r: WindRose | null = null): WindSetting => ({ ...DEFAULT_WIND, ...(r ? { rose: r } : {}) });
const state = (over: Partial<AutoState> = {}): AutoState => ({ capability: true, aoiId: 'aoi-1', variationId: 'v1', wind: wind(), sections: ['layout', 'wind'], editing: false, ...over });

function fakes(fail?: { code: string; message: string }) {
  const calls: { aoiId: string; variationId: string; replace: boolean }[] = [];
  const messages: (string | null)[] = [];
  const refreshed: string[] = [];
  let flushed = 0;
  const auto = createBomAuto({
    post: async (aoiId, variationId, replace) => {
      calls.push({ aoiId, variationId, replace });
      if (fail) throw Object.assign(new Error(fail.message), { code: fail.code });
      return { kept: false, dominant: 180 };
    },
    flush: async () => {
      flushed++;
    },
    refresh: async (id) => {
      refreshed.push(id);
    },
    report: (m) => messages.push(m),
  });
  return { auto, calls, messages, refreshed, flushed: () => flushed };
}

describe('the centre of the whole layout', () => {
  const box = (x: number, y: number, w: number, h: number): number[][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  it('weighs every part by its area; holes count against; either winding', () => {
    expect(layoutCentre({ type: 'Polygon', coordinates: [box(142, -38, 0.2, 0.2)] })).toEqual([142.1, -37.9]);
    // Two equal parts: the middle of both, in the gap between them.
    const two = { type: 'MultiPolygon' as const, coordinates: [[box(142, -38, 0.2, 0.2)], [box(142.4, -38, 0.2, 0.2).reverse()]] };
    expect(layoutCentre(two)).toEqual([142.3, -37.9]);
    const holed = layoutCentre({ type: 'Polygon', coordinates: [box(0, 0, 4, 4), box(2, 1, 2, 2)] })!;
    expect(holed[0]).toBeCloseTo((16 * 2 - 4 * 3) / 12, 5);
    expect(holed[1]).toBeCloseTo(2, 5);
    expect(layoutCentre(null)).toBeNull();
    expect(movedCentre({ ...rose('bom'), samplePoint: [142.1, -37.9] }, two)).toEqual([142.3, -37.9]);
    expect(movedCentre({ ...rose('bom'), samplePoint: [142.3, -37.9] }, two)).toBeNull();
    expect(movedCentre(rose('gwa'), two)).toBeNull();
  });
});

describe('automatic Bureau of Meteorology rose', () => {
  it('is wanted only with the file on this computer, a variation without a rose, and Wind or Turbines in front', () => {
    expect(wantsBomRose(state())).toBe(true);
    expect(wantsBomRose(state({ sections: ['layout', 'turbines'] }))).toBe(true);
    expect(wantsBomRose(state({ sections: ['layout'] }))).toBe(false);
    expect(wantsBomRose(state({ capability: false }))).toBe(false);
    expect(wantsBomRose(state({ capability: null }))).toBe(false);
    expect(wantsBomRose(state({ wind: wind(rose('gwa')) }))).toBe(false);
    expect(wantsBomRose(state({ wind: null }))).toBe(false);
    expect(wantsBomRose(state({ editing: true }))).toBe(false);
    expect(wantsBomRose(state({ readOnly: true }))).toBe(false); // abandoned AOI or binned variation
    // A Bureau rose for another point than the layout's centre is taken again, unless there are turbines.
    expect(wantsBomRose(state({ wind: wind(rose('bom')) }))).toBe(false);
    expect(wantsBomRose(state({ wind: wind(rose('bom')), moved: [142, -38] }))).toBe(true);
    expect(wantsBomRose(state({ wind: wind(rose('bom')), moved: [142, -38], hasTurbines: true }))).toBe(false);
    expect(wantsBomRose(state({ wind: wind(rose('gwa')), moved: [142, -38] }))).toBe(false);
  });

  it('fetches and saves once per variation, after unsaved turbine changes, then reloads the AOI', async () => {
    const f = fakes();
    await f.auto.check(state());
    await f.auto.check(state());
    expect(f.calls).toEqual([{ aoiId: 'aoi-1', variationId: 'v1', replace: false }]);
    expect(f.flushed()).toBe(1);
    expect(f.refreshed).toEqual(['aoi-1']);
    await f.auto.check(state({ variationId: 'v2' }));
    expect(f.calls).toHaveLength(2);
  });

  it('keeps another source’s rose; the switch replaces it', async () => {
    const f = fakes();
    await f.auto.check(state({ wind: wind(rose('gwa')) }));
    expect(f.calls).toHaveLength(0);
    await f.auto.switchTo('aoi-1', 'v1');
    expect(f.calls).toEqual([{ aoiId: 'aoi-1', variationId: 'v1', replace: true }]);
  });

  it('says plainly when no rose could be saved, and does not try again in the same session', async () => {
    const f = fakes({ code: 'outside-grid', message: 'This AOI is outside the area the Bureau of Meteorology wind roses cover (Victoria), so no rose was saved.' });
    await f.auto.check(state());
    await f.auto.check(state());
    expect(f.calls).toHaveLength(1);
    expect(f.messages.at(-1)).toMatch(/^No Bureau of Meteorology wind rose was saved: This AOI is outside/);
    const g = fakes({ code: 'has-rose', message: 'x' });
    await g.auto.check(state());
    expect(g.messages).toEqual([]);
  });

  it('captions the rose in plain words', () => {
    expect(roseCaption(rose('bom'))).toBe('Frequency rose: share of time the wind blows from each direction · Bureau of Meteorology BARRA-R2 · 150 m · 2008–2017 · about 12 km squares; preliminary prospecting information');
    expect(sampleWords(rose('bom'))).toBe('For the square nearest 38.1390° S, 142.0928° E (roses file built 21 Nov 2026)');
  });
});
