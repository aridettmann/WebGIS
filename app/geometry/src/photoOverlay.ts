// Turbines drawn into a street photo (Mapillary; owner, 26 Nov 2026). Pure: where each turbine falls in the picture,
// from the photo's position and compass direction, the turbine's ground height, size and distance, the curve of the
// earth (normal refraction, as viewshed.ts), and how much of it the ground hides (`seenFromM`, from sightOf).
//   360° photos (equirectangular): across the picture is 360° of direction, top to bottom 180° of height; the middle
//     column faces the photo's compass direction.
//   Ordinary photos: a level pinhole camera facing the compass direction (`focal` as a fraction of the longer side).
// Trees and buildings are only what the photo shows: the drawing is the ground's worst case. The camera is assumed
// level (a tilted camera puts turbines a little high or low; the viewer can nudge the direction). Preliminary
// prospecting information only.
import { curvatureDropM, type Sight } from './viewshed.ts';

export interface PhotoCamera {
  lon: number;
  lat: number;
  /** Height of the camera, m above sea level. */
  eyeZ: number;
  /** Compass direction the photo faces (degrees from true north). */
  headingDeg: number;
  kind: 'spherical' | 'perspective';
  /** Picture size in pixels. */
  width: number;
  height: number;
  /** Ordinary photos: focal length as a fraction of the longer side (Mapillary's camera_parameters[0]). */
  focal?: number;
}

export interface PhotoTurbine {
  id: string;
  lon: number;
  lat: number;
  /** Ground at the turbine, m above sea level. */
  groundM: number;
  hubM: number;
  rotorM: number;
  /** Lowest height on the turbine the ground lets the camera see (0 = all of it). */
  seenFromM: number;
  sight: Sight;
  /** Wind direction the rotor faces into (degrees). */
  windFromDeg: number;
}

export interface PhotoMark {
  id: string;
  sight: Sight;
  distanceM: number;
  /** Direction from the camera (degrees from true north). */
  bearingDeg: number;
  /** Where it falls in the picture (pixels); null when outside an ordinary photo's view. */
  x: number;
  /** Heights in the picture (pixels from the top): the turbine's base, hub, the lowest part the ground lets show. */
  yBase: number;
  yHub: number;
  ySeen: number;
  /** Rotor: half width across (foreshortened by the angle it faces) and radius up and down, in pixels. */
  rotorRx: number;
  rotorRy: number;
}

const rad = Math.PI / 180;
const wrap = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

/** Distance (m) and compass bearing (degrees) from one lon/lat to another (spherical earth; fine over tens of km). */
export function distanceBearing(lon1: number, lat1: number, lon2: number, lat2: number): { distanceM: number; bearingDeg: number } {
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dl = (lon2 - lon1) * rad;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const distanceM = 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { distanceM, bearingDeg: ((Math.atan2(y, x) / rad) % 360 + 360) % 360 };
}

/** The picture position (pixels) of a direction (degrees from the photo's facing) and a height angle (degrees up). */
function project(cam: PhotoCamera, rel: number, up: number): { x: number; y: number } | null {
  if (cam.kind === 'spherical') return { x: cam.width / 2 + (rel / 360) * cam.width, y: cam.height / 2 - (up / 180) * cam.height };
  if (Math.abs(rel) >= 89) return null;
  const f = (cam.focal ?? 0.8) * Math.max(cam.width, cam.height);
  return { x: cam.width / 2 + f * Math.tan(rel * rad), y: cam.height / 2 - (f * Math.tan(up * rad)) / Math.cos(rel * rad) };
}

/** Each turbine's place and size in the picture (`headingOffsetDeg`: a nudge to the photo's direction). */
export function photoMarks(cam: PhotoCamera, turbines: readonly PhotoTurbine[], headingOffsetDeg = 0): PhotoMark[] {
  const out: PhotoMark[] = [];
  for (const t of turbines) {
    const { distanceM, bearingDeg } = distanceBearing(cam.lon, cam.lat, t.lon, t.lat);
    if (distanceM < 1) continue;
    const rel = wrap(bearingDeg - (cam.headingDeg + headingOffsetDeg));
    const angleUp = (h: number): number => Math.atan2(t.groundM + h - curvatureDropM(distanceM) - cam.eyeZ, distanceM) / rad;
    const base = project(cam, rel, angleUp(0));
    const hub = project(cam, rel, angleUp(t.hubM));
    const seen = project(cam, rel, angleUp(Math.min(Number.isFinite(t.seenFromM) ? t.seenFromM : 0, t.hubM + t.rotorM / 2)));
    if (!base || !hub || !seen) continue;
    // Pixels per degree at the turbine (straight-ahead scale; good for the small angles a rotor spans).
    const perDeg = cam.kind === 'spherical' ? cam.width / 360 : ((cam.focal ?? 0.8) * Math.max(cam.width, cam.height) * rad) / Math.cos(rel * rad) ** 2;
    const rotorDeg = Math.atan2(t.rotorM / 2, distanceM) / rad;
    // The rotor faces into the wind: seen edge-on when the wind blows across the line of sight.
    const facing = Math.abs(Math.cos((bearingDeg - t.windFromDeg) * rad));
    out.push({
      id: t.id,
      sight: t.sight,
      distanceM,
      bearingDeg,
      x: hub.x,
      yBase: base.y,
      yHub: hub.y,
      ySeen: seen.y,
      rotorRx: Math.max(0.5, rotorDeg * perDeg * Math.max(0.08, facing)),
      rotorRy: rotorDeg * perDeg,
    });
  }
  return out.sort((a, b) => b.distanceM - a.distanceM);
}
