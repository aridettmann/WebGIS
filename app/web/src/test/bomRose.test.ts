// The automatic Bureau of Meteorology wind rose: fetched once, without a button, when the roses file is on this
// computer and the open variation has no rose, with Wind or Turbines in front; another source's rose is kept; the
// switch replaces it. Fakes stand in for the server.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WIND, type WindSetting } from '@webgis/geometry/turbines';
import type { WindRose } from '@webgis/geometry/wind';
import { createBomAuto, wantsBomRose, type AutoState } from '../wind/bomRose';
import { roseCaption, sampleWords } from '../wind/windState';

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
