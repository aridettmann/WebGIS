// Turbines drawn into a street photo (26 Nov 2026): direction, height and size in the picture.
import { describe, expect, it } from 'vitest';
import { distanceBearing, photoMarks, type PhotoCamera, type PhotoTurbine } from '../src/photoOverlay.ts';

const cam: PhotoCamera = { lon: 146.66, lat: -38.4, eyeZ: 200, headingDeg: 0, kind: 'spherical', width: 3600, height: 1800 };
// 3 km due east, on ground at 200 m: about 0.03° east per... worked from the distance.
const east = (dLonDeg: number, extra: Partial<PhotoTurbine> = {}): PhotoTurbine => ({
  id: 'T1', lon: 146.66 + dLonDeg, lat: -38.4, groundM: 200, hubM: 150, rotorM: 160, seenFromM: 0, sight: 'seen', windFromDeg: 90, ...extra,
});

describe('distance and bearing', () => {
  it('due north and due east', () => {
    const n = distanceBearing(146, -38, 146, -37.99);
    expect(n.bearingDeg).toBeCloseTo(0, 3);
    expect(n.distanceM).toBeCloseTo(1112, -1);
    expect(distanceBearing(146, -38, 146.01, -38).bearingDeg).toBeCloseTo(90, 1);
  });
});

describe('turbines in a 360° photo', () => {
  it('east of a north-facing photo sits a quarter of the way right of the middle; the hub above the base', () => {
    const [m] = photoMarks(cam, [east(0.0343)]); // about 3 km
    expect(m!.distanceM).toBeCloseTo(3000, -2);
    expect(m!.x).toBeCloseTo(3600 / 2 + 900, -1);
    // Base at the eye's height (less the earth's curve): just under the middle line.
    expect(m!.yBase).toBeGreaterThan(900);
    expect(m!.yBase).toBeLessThan(902);
    // Hub 150 m up at 3 km: atan(150/3000) = 2.86° = 28.6 px above the base on a 10 px-a-degree picture.
    expect(m!.yBase - m!.yHub).toBeCloseTo(28.6, 0);
    // Wind from the east: the rotor faces the camera, full width.
    expect(m!.rotorRx).toBeCloseTo(m!.rotorRy, 3);
  });

  it('a rotor seen edge-on is narrow; a nudge moves it across; hidden lower parts lift the seen line', () => {
    const [edge] = photoMarks(cam, [east(0.0343, { windFromDeg: 0 })]);
    expect(edge!.rotorRx).toBeLessThan(edge!.rotorRy * 0.1);
    const [nudged] = photoMarks(cam, [east(0.0343)], 10);
    expect(nudged!.x).toBeCloseTo(3600 / 2 + 800, -1);
    const [part] = photoMarks(cam, [east(0.0343, { seenFromM: 100, sight: 'seen' })]);
    expect(part!.ySeen).toBeLessThan(part!.yBase);
    expect(part!.ySeen).toBeGreaterThan(part!.yHub);
  });
});

describe('turbines in an ordinary photo', () => {
  it('straight ahead in the middle; behind the camera left out', () => {
    const p: PhotoCamera = { ...cam, kind: 'perspective', width: 2000, height: 1500, focal: 0.8, headingDeg: 90 };
    const marks = photoMarks(p, [east(0.0343), { ...east(-0.0343), id: 'T2' }]);
    expect(marks.map((m) => m.id)).toEqual(['T1']);
    expect(marks[0]!.x).toBeCloseTo(1000, 0);
  });
});
