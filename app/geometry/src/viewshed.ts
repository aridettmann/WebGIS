// "View from here" (Topography section, owner 24 Nov 2026): from a person's eye 1.7 m above the ground, which
// turbines can be seen over the terrain, which show only their blade tips, and which the ground hides. The sight
// line follows the ground profile with the earth's curvature and normal atmospheric refraction (k = 0.13), the
// usual allowance in visual assessments. Ground only: trees, buildings and haze are not included, so it is a worst
// case (more may be seen here than in reality). Pure; EPSG:7855 metres. Preliminary prospecting information only.

export const EARTH_RADIUS_M = 6_371_000;
/** Coefficient of refraction: light bends slightly round the earth, so far things look a little higher. */
export const REFRACTION_K = 0.13;
export const EYE_HEIGHT_M = 1.7;

/** How far a level sight line drops below a far point because of curvature less refraction, m. */
export const curvatureDropM = (distanceM: number, k = REFRACTION_K): number => ((1 - k) * distanceM * distanceM) / (2 * EARTH_RADIUS_M);

export type Sight = 'seen' | 'blades' | 'hidden' | 'unknown';

export const SIGHT_WORDS: Record<Sight, string> = {
  seen: 'Seen (hub and blades)',
  blades: 'Blade tips only',
  hidden: 'Hidden by the ground',
  unknown: 'No ground heights there',
};

export interface SightTarget {
  x: number;
  y: number;
  hubM: number;
  rotorM: number;
}

export interface SightResult {
  sight: Sight;
  distanceM: number;
  /** Ground at the turbine, m AHD. */
  groundM: number;
  /** Everything from this height above the turbine's base up to the blade tip is in view (0 = the whole turbine). */
  seenFromM: number;
  /** Metres of the turbine in view, down from the blade tip. */
  seenM: number;
  /** Where the ground that hides the most stands (null when nothing is in the way). */
  blockAt: [number, number] | null;
}

/**
 * The view of one turbine from an eye `eyeM` above the ground at (ex, ey). `ground(x, y)` gives the ground height
 * (NaN where unknown); the profile is read every `stepM` metres, leaving out the ground at the eye and at the
 * turbine's own base.
 */
export function sightOf(ground: (x: number, y: number) => number, ex: number, ey: number, t: SightTarget, stepM = 12.5, eyeM = EYE_HEIGHT_M): SightResult {
  const dx = t.x - ex;
  const dy = t.y - ey;
  const D = Math.hypot(dx, dy);
  const gEye = ground(ex, ey);
  const gT = ground(t.x, t.y);
  const tipM = t.hubM + t.rotorM / 2;
  if (!Number.isFinite(gEye) || !Number.isFinite(gT)) return { sight: 'unknown', distanceM: D, groundM: gT, seenFromM: NaN, seenM: 0, blockAt: null };
  const eyeZ = gEye + eyeM;
  // The lowest height at the turbine (in the curved frame) that the eye can see over every point of the profile.
  let need = -Infinity;
  let blockAt: [number, number] | null = null;
  const n = Math.floor(D / stepM);
  for (let i = 1; i < n; i++) {
    const s = i * stepM;
    if (D - s < stepM) break;
    const z = ground(ex + (dx * s) / D, ey + (dy * s) / D);
    if (!Number.isFinite(z)) continue;
    const zc = z - curvatureDropM(s);
    const req = eyeZ + ((zc - eyeZ) * D) / s;
    if (req > need) {
      need = req;
      blockAt = [ex + (dx * s) / D, ey + (dy * s) / D];
    }
  }
  const baseC = gT - curvatureDropM(D);
  const seenFrom = Math.max(0, need - baseC);
  if (seenFrom <= 0) blockAt = null;
  const seenM = Math.max(0, tipM - seenFrom);
  const sight: Sight = seenFrom <= t.hubM ? 'seen' : seenFrom < tipM ? 'blades' : 'hidden';
  return { sight, distanceM: D, groundM: gT, seenFromM: seenFrom, seenM, blockAt };
}

export interface SightCounts {
  seen: number;
  blades: number;
  hidden: number;
  unknown: number;
}

export function countSights(results: readonly { sight: Sight }[]): SightCounts {
  const out: SightCounts = { seen: 0, blades: 0, hidden: 0, unknown: 0 };
  for (const r of results) out[r.sight]++;
  return out;
}

/** "From here: 12 seen, 3 blade tips only, 5 hidden" in plain words. */
export function sightHeadline(c: SightCounts): string {
  const total = c.seen + c.blades + c.hidden + c.unknown;
  if (!total) return 'No turbines to look at yet.';
  const parts = [`${c.seen} seen`];
  if (c.blades) parts.push(`${c.blades} blade tips only`);
  parts.push(`${c.hidden} hidden`);
  if (c.unknown) parts.push(`${c.unknown} unknown`);
  return `From here: ${parts.join(', ')}.`;
}
