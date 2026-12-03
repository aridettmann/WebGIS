// Wind roses and direction words (docs/spec/03 "Wind"). Global Wind Atlas on fixture data only: never fetched.
import { describe, expect, it } from 'vitest';
import { normaliseWind } from '../src/turbines.ts';
import {
  cleanSectors,
  compassPoint,
  distanceM,
  dominantFrom,
  gwaRequest,
  normaliseRose,
  roseFromCsv,
  roseFromFile,
  roseFromGwa,
  windSentence,
  type WindRose,
} from '../src/wind.ts';

const twelve = [11, 5, 5, 5, 7, 10, 8, 8, 8, 10, 12, 11].map((pct, i) => ({ deg: i * 30, pct }));
const rose: WindRose = { kind: 'frequency', source: 'gwa', sourceName: 'Global Wind Atlas', heightM: 150, period: '2008–2017', samplePoint: [142.092838, -38.138985], capturedAt: '2026-11-12T04:51:22Z', sectors: twelve };

describe('rose', () => {
  it('dominant direction; a tie keeps the current direction (null)', () => {
    expect(dominantFrom(twelve)).toBe(300);
    expect(dominantFrom([{ deg: 0, pct: 10 }, { deg: 90, pct: 10 }])).toBeNull();
  });
  it('0° and 360° and repeated directions are summed before choosing', () => {
    expect(cleanSectors([{ deg: 360, pct: 5 }, { deg: 0, pct: 6 }, { deg: 90, pct: 10 }])).toEqual([{ deg: 0, pct: 11 }, { deg: 90, pct: 10 }]);
    expect(cleanSectors([{ deg: 0, pct: -1 }])).toBeNull();
    expect(cleanSectors([{ deg: 0, pct: 0 }])).toBeNull();
  });
  it('normalises a stored rose and refuses an unreadable one', () => {
    expect(normaliseRose(rose)).toEqual(rose);
    expect(normaliseRose({ ...rose, source: 'nasa' })).toBeNull();
    expect(normaliseRose({ ...rose, sectors: [{ deg: 0, pct: 'x' }] })).toBeNull();
    expect(normaliseRose({ ...rose, samplePoint: [500, 1] })?.samplePoint).toBeNull();
    expect(normaliseWind({ fromDeg: 300, source: 'gwa', rose }).rose).toEqual(rose);
    expect(normaliseWind({ fromDeg: 300, source: 'gwa', rose: { sectors: [] } })).toEqual({ fromDeg: 300, source: 'gwa' });
  });
});

describe('words', () => {
  it('16-point compass and the sentence above the rose', () => {
    expect(compassPoint(247)).toBe('WSW');
    expect(compassPoint(359)).toBe('N');
    expect(windSentence(247, 'gwa', { ...rose })).toBe('Strongest wind from WSW (247°) — Global Wind Atlas, 150 m');
    expect(windSentence(300, 'legacy', null)).toBe('Strongest wind from WNW (300°) — from the old app');
    expect(windSentence(250.4, 'manual', rose)).toBe('Turbine rows face wind from WSW (250°) — set by hand');
  });
});

describe('CSV import', () => {
  it('reads direction_deg,frequency with a header, sums duplicates and 0/360', () => {
    const r = roseFromCsv('direction_deg,frequency\n0,5\n360,5\n90,30\n90,10\n180,50\n');
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.sectors).toEqual([{ deg: 0, pct: 10 }, { deg: 90, pct: 40 }, { deg: 180, pct: 50 }]);
    expect(r.notes.join(' ')).toMatch(/2 repeated directions were added together/);
    expect(r.notes.join(' ')).toMatch(/header/);
  });
  it('fractions become percent; bad lines are refused in words', () => {
    const r = roseFromCsv('0;0.25\n90;0.75');
    expect('error' in r ? r.error : r.sectors).toEqual([{ deg: 0, pct: 25 }, { deg: 90, pct: 75 }]);
    expect(roseFromCsv('')).toEqual({ error: 'The file is empty.' });
    expect(roseFromCsv('0,5\nx,y')).toEqual({ error: 'Line 2 is not "direction_deg,frequency" with two numbers.' });
    expect(roseFromCsv('0,-5')).toEqual({ error: 'Line 1 has a negative frequency.' });
    expect(roseFromCsv('400,5')).toEqual({ error: 'Line 1 has a direction outside 0–360°.' });
  });
});

describe('wind rose files downloaded by hand', () => {
  it('reads a chart-style table with compass words, quotes and other column names', () => {
    const r = roseFromFile('"Category","Frequency (%)"\n"N",10\n"E",20\n"S",30\n"W",40\n', 'rose.csv');
    expect('error' in r ? r.error : r.sectors).toEqual([{ deg: 0, pct: 10 }, { deg: 90, pct: 20 }, { deg: 180, pct: 30 }, { deg: 270, pct: 40 }]);
    if (!('error' in r)) expect(r.notes[0]).toMatch(/"Category" for direction, "Frequency \(%\)" for frequency/);
    const s = roseFromFile('Sector;Speed;Freq\n345-15;7,1;12,5\n15-45;6,0;87,5', 'x.csv');
    expect('error' in s ? s.error : s.sectors).toEqual([{ deg: 0, pct: 12.5 }, { deg: 30, pct: 87.5 }]);
    const t = roseFromFile('dir\tshare\n0°\t0.5\n180°\t0.5');
    expect('error' in t ? t.error : t.sectors).toEqual([{ deg: 0, pct: 50 }, { deg: 180, pct: 50 }]);
    expect(roseFromFile('direction,frequency\nN,x')).toEqual({ error: 'Line 2 has no direction and frequency that can be read.' });
  });
  it('reads the Atlas JSON rose and a WAsP GWC (.lib) file', () => {
    const j = roseFromFile(JSON.stringify({ height: 150, rose: [{ center_degrees: 0, value: 0.25 }, { center_degrees: 270, value: 0.75 }] }), 'gwa.json');
    expect('error' in j ? j.error : [j.sectors, j.heightM, j.format]).toEqual([[{ deg: 0, pct: 25 }, { deg: 270, pct: 75 }], 150, 'Global Wind Atlas JSON']);
    const lib = ['Invented site <coordinates>', '2 2 4', '0.00 0.03', '50 150', '10 20 30 40', '5.0 6.0 7.0 8.0', '2.0 2.0 2.0 2.0'].join('\n');
    const l = roseFromFile(lib, 'site.lib');
    expect('error' in l ? l.error : l.sectors).toEqual([{ deg: 0, pct: 10 }, { deg: 90, pct: 20 }, { deg: 180, pct: 30 }, { deg: 270, pct: 40 }]);
    expect(roseFromFile('bad\nfile', 'site.gwc')).toMatchObject({ error: expect.stringMatching(/GWC/) });
  });
});

describe('Global Wind Atlas (fixture only, never sent)', () => {
  it('builds the request it would send: a ~3 km square around the point, 150 m', () => {
    const q = gwaRequest(142.092838, -38.138985);
    expect(q.url).toBe('https://globalwindatlas.info/api/gwa/custom/windFrequencyRose');
    expect(q.body.height).toBe(150);
    expect(q.body.point).toEqual([142.092838, -38.138985]);
    const ring = q.body.coord[0]!;
    expect(ring).toHaveLength(5);
    expect(distanceM(ring[0] as [number, number], ring[1] as [number, number])).toBeGreaterThan(2900);
    expect(distanceM(ring[0] as [number, number], ring[1] as [number, number])).toBeLessThan(3100);
  });
  it('reads an Atlas answer (fixture of the old app’s saved raw answer)', () => {
    const fixture = { rose: [0.11, 0.05, 0.05, 0.05, 0.07, 0.1, 0.08, 0.08, 0.08, 0.1, 0.12, 0.11].map((value, i) => ({ value, sector: i + 1, center_degrees: i * 30 })), total: 130, variable: 'wdfreq', height: 150 };
    const r = roseFromGwa(fixture, [142.092838, -38.138985], '2026-11-12T04:51:22Z');
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(dominantFrom(r.sectors)).toBe(300);
    expect(r.sectors[0]).toEqual({ deg: 0, pct: 11 });
    expect(roseFromGwa({ nothing: true }, [0, 0], '')).toEqual({ error: 'The Global Wind Atlas answer has no rose.' });
  });
});
