// Turbines at their true size in 3D (Topography section, owner 24 Nov 2026): a tower to the hub height, a nacelle
// and three blades whose tips reach hub + rotor / 2, the rotor facing the dominant wind. Two outputs from the same
// shapes: upright blocks ("extrusions": a footprint with a bottom and top height above the ground) for the map's
// 3D view, and a KML document for Google Earth (relative to Google's own ground). Pure; lon/lat in and out, sizes
// worked out in EPSG:7855 metres. The look is indicative (a generic tower, nacelle and blade shape); the heights
// and the rotor diameter are the AOI's. Preliminary prospecting information only.
import { fromMga, toMga } from './land.ts';

export interface TurbineSize {
  hubM: number;
  rotorM: number;
}

/** An upright block: footprint ring (lon/lat, closed) from `baseM` to `topM` above the ground. */
export interface Extrusion {
  ring: [number, number][];
  baseM: number;
  topM: number;
  /** What it is part of; the 3D view colours by it (`solid` and `glass` are for other users of the view). */
  part: 'tower' | 'nacelle' | 'blade' | 'solid' | 'glass';
  /** Optional colour (#rrggbb) for `solid` and `glass`. */
  color?: string;
  /** The object it belongs to (a turbine id). */
  id?: string;
}

const dir = (bearingDeg: number): [number, number] => {
  const b = (bearingDeg * Math.PI) / 180;
  return [Math.sin(b), Math.cos(b)];
};

/** The frame of one turbine: `along` points up-wind (where the wind comes from), `across` lies in the rotor plane. */
function frame(lon: number, lat: number, windFromDeg: number) {
  const [x, y] = toMga(lon, lat);
  const along = dir(windFromDeg);
  const across = dir(windFromDeg + 90);
  /** Lon/lat of a point `a` metres up-wind and `u` metres across from the tower. */
  const at = (u: number, a: number): [number, number] => {
    const [lo, la] = fromMga(x + across[0] * u + along[0] * a, y + across[1] * u + along[1] * a);
    return [+lo.toFixed(8), +la.toFixed(8)];
  };
  return { at };
}

const rect = (at: (u: number, a: number) => [number, number], u0: number, u1: number, a0: number, a1: number): [number, number][] => [at(u0, a0), at(u1, a0), at(u1, a1), at(u0, a1), at(u0, a0)];

/** Proportions of a generic modern turbine, scaled from the rotor and hub height. */
export function proportions(size: TurbineSize) {
  const D = size.rotorM;
  return {
    towerRadius: Math.min(3.5, Math.max(1.5, size.hubM / 50)),
    nacelleLength: Math.min(20, Math.max(6, 0.08 * D)),
    nacelleHalfWidth: Math.min(3, Math.max(1.2, 0.013 * D)),
    /** Rotor plane in front of the tower (up-wind), m. */
    overhang: Math.min(8, Math.max(2, 0.04 * D)),
    rootChord: Math.max(1.5, 0.026 * D),
    hubRadius: Math.max(1.2, 0.012 * D),
  };
}

/** Is (u, h) — across the rotor plane and up from the hub, m — on a blade (blade 1 pointing straight up) or the hub? */
export function onRotor(u: number, h: number, size: TurbineSize, pad = 0): boolean {
  const R = size.rotorM / 2;
  const p = proportions(size);
  if (Math.hypot(u, h) <= p.hubRadius) return true;
  for (const deg of [0, 120, 240]) {
    const a = (deg * Math.PI) / 180;
    const s = u * Math.sin(a) + h * Math.cos(a);
    if (s < 0 || s > R) continue;
    const off = Math.abs(-u * Math.cos(a) + h * Math.sin(a));
    const chord = p.rootChord * (1 - 0.75 * (s / R));
    if (off <= chord / 2 + pad) return true;
  }
  return false;
}

/**
 * The upright blocks of one turbine. The blades are cut into thin vertical strips across the rotor plane (each
 * strip's covered heights as one or more blocks), since a map block cannot lean.
 */
export function turbineExtrusions(lon: number, lat: number, size: TurbineSize, windFromDeg: number, id?: string): Extrusion[] {
  const { at } = frame(lon, lat, windFromDeg);
  const p = proportions(size);
  const R = size.rotorM / 2;
  const hub = size.hubM;
  const out: Extrusion[] = [];
  const ring: [number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const a = ((i % 16) / 16) * 2 * Math.PI;
    ring.push(at(p.towerRadius * Math.cos(a), p.towerRadius * Math.sin(a)));
  }
  out.push({ ring, baseM: 0, topM: hub, part: 'tower', ...(id ? { id } : {}) });
  out.push({
    ring: rect(at, -p.nacelleHalfWidth, p.nacelleHalfWidth, -p.nacelleLength + p.overhang, p.overhang),
    baseM: hub - p.nacelleHalfWidth,
    topM: hub + p.nacelleHalfWidth * 1.1,
    part: 'nacelle',
    ...(id ? { id } : {}),
  });
  // Blades: strips about D/70 wide, heights read every half metre.
  const w = Math.max(0.8, size.rotorM / 70);
  const thick = 0.8;
  const a0 = p.overhang;
  const n = Math.ceil(R / w);
  for (let k = -n; k <= n; k++) {
    const u = k * w;
    // Half-metre rows from -R to +R; each run of rows on a blade becomes one block.
    const rows = Math.round((2 * R) / 0.5);
    let start = -1;
    for (let i = 0; i <= rows + 1; i++) {
      const h = -R + i * 0.5;
      const on = i <= rows && onRotor(u, h, size, w / 2);
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        const bottom = -R + start * 0.5;
        const top = Math.min(R, -R + i * 0.5);
        if (top > bottom) out.push({ ring: rect(at, u - w / 2, u + w / 2, a0, a0 + thick), baseM: hub + bottom, topM: hub + top, part: 'blade', ...(id ? { id } : {}) });
        start = -1;
      }
    }
  }
  return out;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const coord = (p: [number, number], alt: number): string => `${p[0]},${p[1]},${+alt.toFixed(2)}`;

function polygon(coords: string[], extrude = false): string {
  return `<Polygon>${extrude ? '<extrude>1</extrude>' : ''}<altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${coords.join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
}

/** One turbine as KML geometry: an extruded tower, a nacelle box and three flat blades upright in the rotor plane. */
export function turbineKmlGeometry(lon: number, lat: number, size: TurbineSize, windFromDeg: number): string {
  const { at } = frame(lon, lat, windFromDeg);
  const p = proportions(size);
  const hub = size.hubM;
  const R = size.rotorM / 2;
  const parts: string[] = [];
  const tower: string[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = ((i % 16) / 16) * 2 * Math.PI;
    tower.push(coord(at(p.towerRadius * Math.cos(a), p.towerRadius * Math.sin(a)), hub));
  }
  parts.push(polygon(tower, true));
  // Nacelle: a box (four sides, top and bottom).
  const u0 = -p.nacelleHalfWidth;
  const u1 = p.nacelleHalfWidth;
  const b0 = p.overhang - p.nacelleLength;
  const b1 = p.overhang;
  const lo = hub - p.nacelleHalfWidth;
  const hi = hub + p.nacelleHalfWidth * 1.1;
  const corners: [number, number][] = [
    [u0, b0],
    [u1, b0],
    [u1, b1],
    [u0, b1],
  ];
  for (const z of [lo, hi]) parts.push(polygon([...corners, corners[0]!].map(([u, a]) => coord(at(u, a), z))));
  for (let i = 0; i < 4; i++) {
    const [ua, aa] = corners[i]!;
    const [ub, ab] = corners[(i + 1) % 4]!;
    parts.push(polygon([coord(at(ua, aa), lo), coord(at(ub, ab), lo), coord(at(ub, ab), hi), coord(at(ua, aa), hi), coord(at(ua, aa), lo)]));
  }
  // Blades: outline in the rotor plane (u across, h up from the hub), set just up-wind of the tower.
  for (const deg of [0, 120, 240]) {
    const a = (deg * Math.PI) / 180;
    const along: [number, number] = [Math.sin(a), Math.cos(a)];
    const perp: [number, number] = [Math.cos(a), -Math.sin(a)];
    const side = (sign: number): [number, number][] =>
      [0, 0.25, 0.5, 0.75, 1].map((f) => {
        const s = f * R;
        const half = (p.rootChord * (1 - 0.75 * f)) / 2;
        return [along[0] * s + sign * perp[0] * half, along[1] * s + sign * perp[1] * half];
      });
    const outline = [...side(1), ...side(-1).reverse()];
    outline.push(outline[0]!);
    parts.push(polygon(outline.map(([u, h]) => coord(at(u, p.overhang), hub + h))));
  }
  return `<MultiGeometry>${parts.join('')}</MultiGeometry>`;
}

export interface KmlTurbine {
  id: string;
  lon: number;
  lat: number;
}

/** A KML document of the turbines at true size, for Google Earth (wrapped as doc.kml in a .kmz by the caller). */
export function turbinesKml(name: string, turbines: readonly KmlTurbine[], size: TurbineSize, windFromDeg: number, note: string): string {
  const tip = size.hubM + size.rotorM / 2;
  const describe = `Hub height ${size.hubM} m, rotor diameter ${size.rotorM} m, blade tip ${tip} m. ${note} Preliminary prospecting information only.`;
  const marks = turbines
    .map(
      (t) =>
        `<Placemark><name>${esc(t.id)}</name><description>${esc(describe)}</description><styleUrl>#turbine</styleUrl>${turbineKmlGeometry(t.lon, t.lat, size, windFromDeg)}</Placemark>` +
        `<Placemark><name>${esc(t.id)}</name><styleUrl>#label</styleUrl><Point><altitudeMode>relativeToGround</altitudeMode><coordinates>${t.lon},${t.lat},${tip}</coordinates></Point></Placemark>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${esc(name)}</name>
<description>${esc(describe)}</description>
<Style id="turbine"><LineStyle><color>ff9a9a9a</color><width>1</width></LineStyle><PolyStyle><color>fff4f4f4</color></PolyStyle></Style>
<Style id="label"><IconStyle><scale>0</scale></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle></Style>
${marks}
</Document>
</kml>
`;
}
