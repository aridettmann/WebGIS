// Per-AOI MGA zones (crs.ts, mga.ts): the zone chosen from an AOI's centre, Victoria unchanged in EPSG:7855, and
// distances and areas in zones 54 and 56 checked against the ellipsoid itself (formulas in this file, not proj4).
// Places are real Queensland / NSW coordinates; no AOI data. Preliminary prospecting information only.
import proj4 from 'proj4';
import { afterEach, describe, expect, it } from 'vitest';
import {
  aoiEpsg,
  centralMeridian,
  centreOf,
  DEFAULT_EPSG,
  epsgForLon,
  epsgForNewAoi,
  mgaZone,
  readEpsg,
  setWorkingEpsg,
  setWorkingEpsgSource,
  withEpsg,
  workingEpsg,
} from '../src/crs.ts';
import { fromMga, toMga } from '../src/mga.ts';
import { areaHa, deriveLayout } from '../src/index.ts';
import { distanceM } from '../src/dwellings.ts';
import { approxAreaM2 } from '../src/drawing.ts';

afterEach(() => {
  setWorkingEpsg(DEFAULT_EPSG);
  setWorkingEpsgSource(null);
});

// GRS80.
const A = 6_378_137;
const F = 1 / 298.257222101;
const B = A * (1 - F);
const E2 = F * (2 - F);
const RAD = Math.PI / 180;

/** Vincenty's inverse formula: the distance along the ellipsoid, metres (independent of proj4). */
function geodesicM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const L = (lon2 - lon1) * RAD;
  const U1 = Math.atan((1 - F) * Math.tan(lat1 * RAD));
  const U2 = Math.atan((1 - F) * Math.tan(lat2 * RAD));
  const [sinU1, cosU1, sinU2, cosU2] = [Math.sin(U1), Math.cos(U1), Math.sin(U2), Math.cos(U2)];
  let lambda = L;
  let sinS = 0, cosS = 0, sigma = 0, cos2A = 0, cos2Sm = 0;
  for (let i = 0; i < 200; i++) {
    const sinL = Math.sin(lambda), cosL = Math.cos(lambda);
    sinS = Math.hypot(cosU2 * sinL, cosU1 * sinU2 - sinU1 * cosU2 * cosL);
    cosS = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    sigma = Math.atan2(sinS, cosS);
    const sinA = (cosU1 * cosU2 * sinL) / sinS;
    cos2A = 1 - sinA * sinA;
    cos2Sm = cosS - (2 * sinU1 * sinU2) / cos2A;
    const C = (F / 16) * cos2A * (4 + F * (4 - 3 * cos2A));
    const prev = lambda;
    lambda = L + (1 - C) * F * sinA * (sigma + C * sinS * (cos2Sm + C * cosS * (-1 + 2 * cos2Sm * cos2Sm)));
    if (Math.abs(lambda - prev) < 1e-13) break;
  }
  const u2 = (cos2A * (A * A - B * B)) / (B * B);
  const AA = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const BB = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = BB * sinS * (cos2Sm + (BB / 4) * (cosS * (-1 + 2 * cos2Sm * cos2Sm) - (BB / 6) * cos2Sm * (-3 + 4 * sinS * sinS) * (-3 + 4 * cos2Sm * cos2Sm)));
  return B * AA * (sigma - dS);
}

/** Exact area on the ellipsoid of the cell between two meridians and two parallels, m² (authalic latitude). */
function cellAreaM2(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const e = Math.sqrt(E2);
  const q = (phi: number): number => {
    const s = Math.sin(phi * RAD);
    return s / (1 - E2 * s * s) + (1 / (2 * e)) * Math.log((1 + e * s) / (1 - e * s));
  };
  return Math.abs(((B * B) / 2) * (lon2 - lon1) * RAD * (q(lat2) - q(lat1)));
}

/** Meridian arc from the equator, GRS80, metres (series to e^8; for the "on the central meridian" check). */
function meridianArcM(lat: number): number {
  const phi = lat * RAD;
  const n = F / (2 - F);
  const n2 = n * n, n3 = n2 * n, n4 = n2 * n2;
  const G = (A / (1 + n)) * (1 + n2 / 4 + n4 / 64);
  return G * (phi - (3 * n / 2 - 9 * n3 / 16) * Math.sin(2 * phi) + (15 * n2 / 16 - 15 * n4 / 32) * Math.sin(4 * phi) - (35 * n3 / 48) * Math.sin(6 * phi) + (315 * n4 / 512) * Math.sin(8 * phi));
}

const cell = (lon: number, lat: number, d: number) => ({
  type: 'Polygon' as const,
  coordinates: [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]],
});

describe('choosing the MGA zone', () => {
  it('takes the zone of the longitude, a boundary going east', () => {
    expect([138, 143.999, 144, 149.999, 150, 155.999, 156].map(mgaZone)).toEqual([54, 54, 55, 55, 56, 56, 57]);
    expect([138, 144, 150, 156].map(epsgForLon)).toEqual([7854, 7855, 7856, 7856]);
    // Outside zones 54-56 (far west of Queensland's box, Lord Howe Island) the nearest supported zone is used.
    expect([137.9, 132, 159.1].map(epsgForLon)).toEqual([7854, 7854, 7856]);
    expect([7854, 7855, 7856].map((e) => centralMeridian(e as 7854))).toEqual([141, 147, 153]);
  });

  it('keeps Victoria in EPSG:7855 and gives other states the zone of the AOI centre', () => {
    expect(epsgForNewAoi('vic', 141.5)).toBe(7855);
    expect(epsgForNewAoi(undefined, 141.5)).toBe(7855);
    expect(epsgForNewAoi(null, 149.9)).toBe(7855);
    expect(epsgForNewAoi('qld', 141.5)).toBe(7854);
    expect(epsgForNewAoi('qld', 146)).toBe(7855);
    expect(epsgForNewAoi('nsw', 151.2)).toBe(7856);
    expect(epsgForNewAoi('qld', null)).toBe(7855);
  });

  it('reads a stored CRS, and an AOI saved without one is EPSG:7855', () => {
    expect(aoiEpsg({})).toBe(7855);
    expect(aoiEpsg(null)).toBe(7855);
    expect(aoiEpsg({ crs: 'EPSG:7856' })).toBe(7856);
    expect(aoiEpsg({ crs: 'epsg:7854' })).toBe(7854);
    expect(aoiEpsg({ crs: 7856 })).toBe(7856);
    expect(readEpsg('EPSG:4326')).toBe(7855);
    expect(readEpsg('EPSG:28356')).toBe(7855);
    expect(readEpsg('nonsense')).toBe(7855);
  });

  it('finds the centre of nested coordinates', () => {
    expect(centreOf([[[150, -30], [152, -30], [152, -28]]])).toEqual([151, -29]);
    expect(centreOf([])).toBeNull();
  });
});

describe('the working projection', () => {
  it('is EPSG:7855 by default, exactly the projection Victoria always used', () => {
    expect(workingEpsg()).toBe(7855);
    const zone55 = proj4('EPSG:4326', '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs');
    for (const p of [[145.9, -37.9], [141.2, -36.5], [149.9, -37.5]] as [number, number][]) expect(toMga(p[0], p[1])).toEqual(zone55.forward(p));
    // A Victorian square measures the same with the default as with 7855 named.
    const sq = cell(143.9, -37.9, 0.01);
    expect(areaHa(sq)).toBe(withEpsg(7855, () => areaHa(sq)));
  });

  it('puts a point on each zone\'s central meridian at easting 500 000 m', () => {
    for (const [epsg, lon] of [[7854, 141], [7855, 147], [7856, 153]] as const) {
      const [x, y] = withEpsg(epsg, () => toMga(lon, -30));
      expect(x).toBeCloseTo(500_000, 3);
      // Northing: 10 000 000 m false northing less 0.9996 of the meridian arc to 30°S (about 6 681 215 m).
      expect(y).toBeCloseTo(10_000_000 + 0.9996 * meridianArcM(-30), 1);
      expect(withEpsg(epsg, () => fromMga(x, y))[0]).toBeCloseTo(lon, 9);
    }
  });

  it('withEpsg puts the previous projection back, and a source is asked first', () => {
    setWorkingEpsg(7854);
    expect(withEpsg(7856, () => workingEpsg())).toBe(7856);
    expect(workingEpsg()).toBe(7854);
    setWorkingEpsgSource(() => 7856);
    expect(workingEpsg()).toBe(7856);
    setWorkingEpsgSource(() => null);
    expect(workingEpsg()).toBe(7854);
  });
});

describe('distances and areas in zones 54 and 56', () => {
  const cases = [
    { name: 'zone 54 (south-west Queensland)', epsg: 7854, lon: 141.05, lat: -27.5 },
    { name: 'zone 56 (south-east Queensland)', epsg: 7856, lon: 153.05, lat: -27.5 },
    { name: 'zone 56 (NSW Hunter)', epsg: 7856, lon: 151.0, lat: -32.3 },
  ] as const;

  for (const c of cases) {
    it(`measures a 10 km line close to the ellipsoid in ${c.name}`, () => {
      const a = { lon: c.lon, lat: c.lat };
      const b = { lon: c.lon + 0.1, lat: c.lat - 0.02 };
      const truth = geodesicM(a.lon, a.lat, b.lon, b.lat);
      const own = withEpsg(c.epsg, () => distanceM(a, b));
      // MGA's grid scale is 0.9996 near the central meridian and at most ~1.0004 at a zone's edge.
      expect(Math.abs(own / truth - 1)).toBeLessThan(0.0005);
      // Measured in zone 55 instead (the old assumption) it is off by much more.
      const wrong = withEpsg(7855, () => distanceM(a, b));
      expect(Math.abs(wrong / truth - 1)).toBeGreaterThan(c.lon > 152 || c.lon < 142 ? 0.003 : 0.001);
    });

    it(`measures a 2 km square's area close to the ellipsoid in ${c.name}`, () => {
      const sq = cell(c.lon, c.lat, 0.02);
      const truth = cellAreaM2(c.lon, c.lat, c.lon + 0.02, c.lat + 0.02);
      const own = withEpsg(c.epsg, () => areaHa(sq)) * 10_000;
      expect(Math.abs(own / truth - 1)).toBeLessThan(0.001);
      // The boundary builder gives the same area as areaHa (within a millionth, as in Victoria), and the quick
      // on-screen estimate agrees.
      const built = withEpsg(c.epsg, () => deriveLayout([{ key: 'a', geometry: sq, whole: true }], { gapJoinM: 0 }));
      expect(Math.abs(built.areaHa * 10_000 / own - 1)).toBeLessThan(1e-6);
      const quick = withEpsg(c.epsg, () => approxAreaM2(sq.coordinates[0]!));
      expect(Math.abs(quick / own - 1)).toBeLessThan(0.001);
    });
  }
});
