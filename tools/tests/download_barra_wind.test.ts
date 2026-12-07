// The Bureau of Meteorology wind download's pure parts (no requests are made here).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BINS, CLIENT, DAY_FROM, DAY_TO, SECTORS, STATES, VARS, buildStateProduct, decodeTally, dodsInt32, encodeTally, estimate, fileUrl, fromDeg,
  hoursIn, isDayHour, monthsOf, packingOf, shuffle, tallyMonth, toSectors, unshuffle, windowOf,
} from '../download_barra_wind.ts';

/** An OPeNDAP .dods answer: text header, "Data:", the count twice, then big-endian Int32 values. */
function dods(values: number[], count = values.length): Uint8Array {
  const head = new TextEncoder().encode('Dataset {\n    Grid {\n      Int32 ua150m[time = 2][lat = 1][lon = 2];\n    } ua150m;\n} test;\nData:\n');
  const buf = new Uint8Array(head.length + 8 + values.length * 4);
  buf.set(head, 0);
  const v = new DataView(buf.buffer, head.length);
  v.setUint32(0, count);
  v.setUint32(4, count);
  values.forEach((x, i) => v.setInt32(8 + i * 4, x));
  return buf;
}

describe('download_barra_wind', () => {
  it('uses a generic client name and only the two 150 m wind components', () => {
    expect(CLIENT).toBe('web-gis-prospecting/1.0');
    expect([...VARS]).toEqual(['ua150m', 'va150m']);
    expect(fileUrl('ua150m', '200801')).toMatch(/^https:\/\/thredds\.nci\.org\.au\/thredds\/dodsC\/.*ua150m_AUS-11_.*_1hr_200801-200801\.nc$/);
  });

  it('counts months and hours (leap years included)', () => {
    expect(monthsOf(2008, 2009)).toHaveLength(24);
    expect(monthsOf(2008, 2008)[0]).toBe('200801');
    expect(hoursIn(2008, 2)).toBe(29 * 24);
    expect(hoursIn(2009, 2)).toBe(28 * 24);
  });

  it('takes the window of squares covering a box with one square of margin', () => {
    const lons = [140, 140.5, 141, 141.5, 142, 142.5, 143];
    const lats = [-40, -39.5, -39, -38.5, -38];
    const w = windowOf(lons, lats, [140.7, -39.2, 141.7, -38.6]);
    expect([w.x0, w.x1, w.y0, w.y1]).toEqual([1, 4, 1, 3]);
    expect(w.lons).toEqual([140.5, 141, 141.5, 142]);
    expect(w.lats).toEqual([-39.5, -39, -38.5]);
    // At the edges the window stops at the grid.
    expect(windowOf(lons, lats, [139, -41, 150, -30])).toMatchObject({ x0: 0, x1: 6, y0: 0, y1: 4 });
  });

  it('reads the packing of one variable from a .das answer', () => {
    const das = 'Attributes {\n    ua150m {\n        Int32 _FillValue -999;\n        Float64 add_offset 0.5;\n        Float64 scale_factor 1.0E-3;\n    }\n    va150m {\n        Float64 add_offset 0;\n    }\n}';
    expect(packingOf(das, 'ua150m')).toEqual({ add_offset: 0.5, scale_factor: 0.001, fill: -999 });
    expect(packingOf(das, 'va150m')).toBeNull(); // no scale factor
    expect(packingOf(das, 'other')).toBeNull();
  });

  it('reads the values of a .dods answer and refuses a wrong count or a short answer', () => {
    expect(Array.from(dodsInt32(dods([1, -2, 300000, -4]), 4))).toEqual([1, -2, 300000, -4]);
    expect(() => dodsInt32(dods([1, 2]), 4)).toThrow(/holds 2 values, expected 4/);
    expect(() => dodsInt32(dods([1, 2], 4), 4)).toThrow(/cut short/);
    expect(() => dodsInt32(new TextEncoder().encode('<html>error</html>'), 4)).toThrow(/no data section/);
  });

  it('gives the direction the wind comes FROM', () => {
    expect(fromDeg(0, -10)).toBeCloseTo(0, 9); // blowing south: from the north
    expect(fromDeg(-10, 0)).toBeCloseTo(90, 9); // blowing west: from the east
    expect(fromDeg(0, 10)).toBeCloseTo(180, 9);
    expect(fromDeg(10, 0)).toBeCloseTo(270, 9);
  });

  it('tallies a month by square and 5° bin, skipping missing values', () => {
    const p = { add_offset: 0, scale_factor: 0.01, fill: -999 };
    // 2 hours x 2 squares: square 0 has wind from the north (10 m/s) then from the east (5 m/s); square 1 one missing hour.
    const u = Int32Array.from([0, -999, -500, 0]);
    const v = Int32Array.from([-1000, 0, 0, -200]);
    const t = tallyMonth(u, v, p, p, 2, 2);
    expect(t.count[0]).toBe(1);
    expect(t.speed[0]).toBeCloseTo(10, 6);
    expect(t.cube[0]).toBeCloseTo(1000, 3);
    expect(t.count[18]).toBe(1); // 90° / 5
    expect(t.speed[18]).toBeCloseTo(5, 6);
    expect(t.count[BINS + 0]).toBe(1); // square 1: only the second hour (from the north, 2 m/s)
    expect(Array.from(t.count).reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('regroups 5° bins into 12 sectors centred on 0, 30 … 330, wrapping at north', () => {
    const bins = new Array(BINS).fill(0);
    bins[69] = 1; // 345-350° -> north sector
    bins[71] = 2; // 355-360°
    bins[2] = 4; // 10-15°
    bins[3] = 8; // 15-20° -> 30° sector
    bins[68] = 16; // 340-345° -> 330° sector
    const s = toSectors(bins, 0);
    expect(s).toHaveLength(SECTORS.length);
    expect(s[0]).toBe(7);
    expect(s[1]).toBe(8);
    expect(s[11]).toBe(16);
    // An offset reads a later square's bins.
    const two = [...new Array(BINS).fill(0), ...bins];
    expect(toSectors(two, BINS)).toEqual(s);
  });

  it('knows the five other states, with boxes matching catalog/states.json and their standard time zones', () => {
    expect(Object.keys(STATES).sort()).toEqual(['nsw', 'qld', 'sa', 'tas', 'wa']);
    const cat = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'catalog', 'states.json'), 'utf8')) as { states: { id: string; bounds: number[][] }[] };
    for (const id of ['nsw', 'qld', 'sa', 'wa']) {
      const b = cat.states.find((s) => s.id === id)!.bounds;
      expect(STATES[id]!.box).toEqual([b[0]![0], b[0]![1], b[1]![0], b[1]![1]]);
    }
    expect(STATES.sa!.utcOffset).toBe(9.5);
    expect(STATES.wa!.utcOffset).toBe(8);
    expect(STATES.tas!.utcOffset).toBe(10);
    // Tasmania's box stays south of Victoria's (the two grids do not overlap).
    expect(STATES.tas!.box[3]).toBeLessThan(-39.2);
  });

  it('estimates the windows (Tasmania as the server gave it: 45 x 41 squares)', () => {
    const t = estimate(STATES.tas!.box, 120);
    expect([t.cols, t.rows]).toEqual([45, 41]);
    expect(t.requests).toBe(480);
    const total = Object.values(STATES).reduce((a, s) => a + estimate(s.box, 120).transferBytes, 0);
    expect(total / 1e9).toBeGreaterThan(50); // the owner approved about 57 GB
    expect(total / 1e9).toBeLessThan(60);
  });

  it('splits day and night by local standard time (07:00 to 18:59 is day)', () => {
    expect([DAY_FROM, DAY_TO]).toEqual([7, 19]);
    // UTC+10: hour 0 (00:00 UTC) is 10:00 local (day); 09:00 UTC is 19:00 local (night); 21:00 UTC is 07:00 (day).
    expect(isDayHour(0, 10)).toBe(true);
    expect(isDayHour(8, 10)).toBe(true);
    expect(isDayHour(9, 10)).toBe(false);
    expect(isDayHour(20, 10)).toBe(false);
    expect(isDayHour(21, 10)).toBe(true);
    // UTC+9.5: 21:00 UTC is 06:30 (night), 22:00 UTC 07:30 (day). UTC+8: 23:00 UTC is 07:00 (day).
    expect(isDayHour(21, 9.5)).toBe(false);
    expect(isDayHour(22, 9.5)).toBe(true);
    expect(isDayHour(23, 8)).toBe(true);
    expect(isDayHour(10, 8)).toBe(true);
    expect(isDayHour(11, 8)).toBe(false);
    // Twelve day hours in every day, whatever the offset.
    for (const off of [8, 9.5, 10]) expect(Array.from({ length: 24 }, (_, h) => isDayHour(h + 48, off)).filter(Boolean)).toHaveLength(12);
  });

  it('tallies the daytime hours of each square too, and leaves Victoria-style tallies unchanged without it', () => {
    const p = { add_offset: 0, scale_factor: 0.01, fill: -999 };
    // 3 hours x 1 square: 10 m/s from the north, 5 m/s from the east, then 2 m/s from the north; only hour 1 is day.
    const u = Int32Array.from([0, -500, 0]);
    const v = Int32Array.from([-1000, 0, -200]);
    const plain = tallyMonth(u, v, p, p, 3, 1);
    expect('dayCount' in plain).toBe(false);
    const t = tallyMonth(u, v, p, p, 3, 1, (h) => h === 1);
    expect(Array.from(t.count)).toEqual(Array.from(plain.count));
    expect(t.dayCount[0]).toBe(1);
    expect(t.daySpeed[0]).toBeCloseTo(5, 6);
    expect(t.dayCube[0]).toBeCloseTo(125, 3);
  });

  it('stores a state tally compactly and reads it back exactly', () => {
    expect(Array.from(unshuffle(shuffle(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 4), 4))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(Array.from(shuffle(Uint8Array.from([1, 2, 3, 4]), 2))).toEqual([1, 3, 2, 4]);
    const cells = 30;
    const hours = 744;
    const u = new Int32Array(hours * cells);
    const v = new Int32Array(hours * cells);
    for (let i = 0; i < u.length; i++) {
      u[i] = Math.round(Math.sin(i * 0.37) * 1200);
      v[i] = Math.round(Math.cos(i * 0.11) * 900);
    }
    const p = { add_offset: 0, scale_factor: 0.01, fill: -999 };
    const t = tallyMonth(u, v, p, p, hours, cells, (h) => isDayHour(h, 10));
    const gz = encodeTally(t);
    expect(gz.length).toBeLessThan(cells * (BINS * 10 + 10)); // smaller than the raw arrays
    const back = decodeTally(gz, cells);
    for (const k of ['count', 'speed', 'cube', 'dayCount', 'daySpeed', 'dayCube'] as const) expect(Array.from(back[k])).toEqual(Array.from(t[k]));
    expect(() => decodeTally(gz, cells + 1)).toThrow(/expected/);
  });

  it('builds a state product: roses, mean, day and night speeds', () => {
    // 2 squares; square 0: day hours at 8 m/s from the west, night hours at 4 m/s from the west; square 1 all missing.
    const p = { add_offset: 0, scale_factor: 0.01, fill: -999 };
    const hours = 48;
    const u = new Int32Array(hours * 2);
    const v = new Int32Array(hours * 2);
    for (let h = 0; h < hours; h++) {
      u[h * 2] = isDayHour(h, 10) ? 800 : 400; // blowing east: from the west
      u[h * 2 + 1] = -999;
      v[h * 2 + 1] = -999;
    }
    const gz = encodeTally(tallyMonth(u, v, p, p, hours, 2, (h) => isDayHour(h, 10)));
    const grid = { x0: 0, x1: 1, y0: 0, y1: 0, lons: [145, 145.11], lats: [-42] };
    const out = buildStateProduct(grid, [{ ym: '200802', gz }, { ym: '200801', gz }], 'tas', '2026-12-07T00:00:00Z') as Record<string, any>;
    expect(out.source).toBe('bom');
    expect(out.state).toBe('tas');
    expect(out.period).toBe('2008–2008');
    expect(out.months).toBe(2);
    expect(out.hours).toBe(96);
    expect(out.freq[0][9]).toBe(100); // 270° sector
    expect(out.meanSpeed[0]).toBe(6);
    expect(out.daySpeed[0]).toBe(8);
    expect(out.nightSpeed[0]).toBe(4);
    expect(out.meanSpeed[1]).toBe(0);
    expect(out.daySpeed[1]).toBeNull();
    expect(out.dayNight.dayHours).toBe(48);
    expect(out.dayNight.day).toMatch(/07:00 to 18:59 local standard time \(UTC\+10/);
  });
});
