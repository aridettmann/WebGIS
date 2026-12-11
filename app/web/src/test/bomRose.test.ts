// The Bureau of Meteorology wind rose: offered when the roses file is on this computer and the open variation has no rose
// or one for another point; saved only when a person asks. Fakes stand in for the server.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WIND, type WindSetting } from '@webgis/geometry/turbines';
import type { WindRose } from '@webgis/geometry/wind';
import { bomOffer, createBomSaver, type OfferState } from '../wind/bomRose';
import { movedCentre, roseCaption, sampleWords } from '../wind/windState';
import { layoutCentre } from '@webgis/geometry/wind';

const rose = (source: WindRose['source']): WindRose => ({ kind: 'frequency', source, sourceName: source === 'bom' ? 'Bureau of Meteorology BARRA-R2' : 'Global Wind Atlas', heightM: 150, period: '2008–2017', samplePoint: [142.0928, -38.139], capturedAt: '2026-11-21T10:00:00.000Z', sectors: [{ deg: 0, pct: 40 }, { deg: 180, pct: 60 }] });
const wind = (r: WindRose | null = null): WindSetting => ({ ...DEFAULT_WIND, ...(r ? { rose: r } : {}) });
const state = (over: Partial<OfferState> = {}): OfferState => ({ capability: true, aoiId: 'aoi-1', variationId: 'v1', wind: wind(), editing: false, ...over });

function fakes(fail?: { code: string; message: string }) {
  const calls: { aoiId: string; variationId: string; replace: boolean }[] = [];
  const messages: (string | null)[] = [];
  const refreshed: string[] = [];
  let flushed = 0;
  const saver = createBomSaver({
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
  return { saver, calls, messages, refreshed, flushed: () => flushed };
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

describe('the Bureau of Meteorology rose is offered, never taken by itself', () => {
  it('is offered only with the file on this computer, to a variation without a rose or with one for another point', () => {
    expect(bomOffer(state())).toBe('new');
    expect(bomOffer(state({ capability: false }))).toBeNull();
    expect(bomOffer(state({ capability: null }))).toBeNull();
    expect(bomOffer(state({ wind: null }))).toBeNull();
    expect(bomOffer(state({ editing: true }))).toBeNull();
    expect(bomOffer(state({ readOnly: true }))).toBeNull(); // abandoned AOI or binned variation
    expect(bomOffer(state({ wind: wind(rose('bom')) }))).toBeNull();
    expect(bomOffer(state({ wind: wind(rose('bom')), moved: [142, -38] }))).toBe('moved');
    expect(bomOffer(state({ wind: wind(rose('gwa')), moved: [142, -38] }))).toBeNull();
  });

  it('opening an AOI without a rose, with Wind and Turbines in front, sends nothing', async () => {
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: { method?: string }) => {
      sent.push(`${init?.method ?? 'GET'} ${String(url)}`);
      return new Response(JSON.stringify({ windRoses: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const { useStore } = await import('../state/store');
      const { bomOfferNow } = await import('../wind/windActions');
      const { useCapabilities } = await import('../state/capabilities');
      useCapabilities.setState({ caps: { windRoses: true } } as never);
      const open = { id: 'aoi-1', variationId: 'v1', sections: ['layout', 'wind', 'turbines'], section: 'turbines', detail: null, version: null };
      useStore.setState({ openAoi: open, turbines: { aoiId: 'aoi-1', variationId: 'v1', turbines: [], settings: { wind: wind() } } } as never);
      await new Promise((r) => setTimeout(r, 20));
      expect(bomOfferNow()).toBe('new');
      expect(sent.filter((x) => x.includes('/wind/bom'))).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('saves when asked, after unsaved turbine changes, then reloads the AOI', async () => {
    const f = fakes();
    await f.saver.save('aoi-1', 'v1');
    expect(f.calls).toEqual([{ aoiId: 'aoi-1', variationId: 'v1', replace: true }]);
    expect(f.flushed()).toBe(1);
    expect(f.refreshed).toEqual(['aoi-1']);
  });

  it('says plainly when no rose could be saved, and can be asked again', async () => {
    const f = fakes({ code: 'outside-grid', message: 'This AOI is outside the area the Bureau of Meteorology wind roses cover (Victoria), so no rose was saved.' });
    await f.saver.save('aoi-1', 'v1');
    expect(f.messages.at(-1)).toMatch(/^No Bureau of Meteorology wind rose was saved: This AOI is outside/);
    await f.saver.save('aoi-1', 'v1');
    expect(f.calls).toHaveLength(2);
  });

  it('captions the rose in plain words', () => {
    expect(roseCaption(rose('bom'))).toBe('Frequency rose: share of time the wind blows from each direction · Bureau of Meteorology BARRA-R2 · 150 m · 2008–2017 · about 12 km squares; preliminary prospecting information');
    expect(sampleWords(rose('bom'))).toBe('For the square nearest 38.1390° S, 142.0928° E (roses file built 21 Nov 2026)');
  });
});
