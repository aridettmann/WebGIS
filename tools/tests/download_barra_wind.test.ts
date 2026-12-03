// The Bureau of Meteorology wind download's pure parts (no requests are made here).
import { describe, expect, it } from 'vitest';
import { BINS, CLIENT, SECTORS, VARS, dodsInt32, fileUrl, fromDeg, hoursIn, monthsOf, packingOf, tallyMonth, toSectors, windowOf } from '../download_barra_wind.ts';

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
});
