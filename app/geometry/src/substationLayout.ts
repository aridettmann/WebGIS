// A proposed substation's layout (Grid section): for now the wind farm's internal COLLECTOR substation only
// (33 kV collector cables in, stepped up to the transmission voltage for the line to the connection substation). The
// options are preliminary sizes from public projects (Golden Plains collector stations ~80 x 80 m, 2017 EES
// referral; Meering West collector stations up to 4 ha, EPBC referral 2025/10364; Southland Wind Farm NZ 33/220 kV
// substation ~130 x 145 m, EPA NZ fast-track application, Appendix S). The footprint is a rectangle centred on the
// substation point, turned so its high-voltage (HV) side faces `angle` (degrees clockwise from grid north), with an
// estimated 20 m buffer (bushfire break / access) and a simple schematic inside. All sizes in metres, worked out in
// EPSG:7855. Pure; proj4 only (through dwellings.ts). Preliminary prospecting information only.
import { fromMga, toMga } from './dwellings.ts';

export type LayoutOptionId = 'collector-66' | 'collector-132' | 'collector-132-large' | 'collector-220' | 'custom';

export interface SubstationLayout {
  option: LayoutOptionId;
  /** Which way the HV side faces: whole degrees clockwise from grid north, 0-359. */
  angle: number;
  /** Custom only: along the HV side, metres (20-500). */
  lengthM?: number;
  /** Custom only: across, metres (20-500). */
  widthM?: number;
}

export interface LayoutOption {
  id: LayoutOptionId;
  /** Chip label: "33/132 kV". */
  label: string;
  /** "~200 MW". */
  mw: string;
  lengthM: number;
  widthM: number;
  busbar: string;
  sectionalised: boolean;
  /** "1–2 transformers". */
  transformers: string;
  /** Transformer bays drawn in the schematic. */
  drawn: number;
  hvKv: number | null;
  statcom: boolean;
}

export const LAYOUT_OPTIONS: readonly LayoutOption[] = [
  { id: 'collector-66', label: '33/66 kV', mw: 'up to ~100 MW', lengthM: 80, widthM: 70, busbar: 'single busbar', sectionalised: false, transformers: '1 transformer', drawn: 1, hvKv: 66, statcom: false },
  { id: 'collector-132', label: '33/132 kV', mw: '~200 MW', lengthM: 120, widthM: 100, busbar: 'single or sectionalised busbar', sectionalised: false, transformers: '1–2 transformers', drawn: 2, hvKv: 132, statcom: false },
  { id: 'collector-132-large', label: '33/132 kV large', mw: '300–400 MW', lengthM: 150, widthM: 120, busbar: 'sectionalised busbar', sectionalised: true, transformers: '2–3 transformers', drawn: 3, hvKv: 132, statcom: false },
  { id: 'collector-220', label: '33/220 kV', mw: '300–600 MW', lengthM: 160, widthM: 140, busbar: 'sectionalised busbar', sectionalised: true, transformers: '2–3 transformers + reactive plant (STATCOM)', drawn: 3, hvKv: 220, statcom: true },
];
export const DEFAULT_LAYOUT_OPTION: LayoutOptionId = 'collector-132';
export const LAYOUT_OPTION_IDS: readonly LayoutOptionId[] = [...LAYOUT_OPTIONS.map((o) => o.id), 'custom'];
export const BUFFER_M = 20;
export const CUSTOM_MIN_M = 20;
export const CUSTOM_MAX_M = 500;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export const okCustomSize = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= CUSTOM_MIN_M && v <= CUSTOM_MAX_M;

/** Any angle as whole degrees 0-359. */
export const normaliseAngle = (a: number): number => (Number.isFinite(a) ? ((Math.round(a) % 360) + 360) % 360 : 0);

export function defaultLayout(): SubstationLayout {
  return { option: DEFAULT_LAYOUT_OPTION, angle: 0 };
}

/** A saved layout, or undefined when there is none (or it cannot be read: the substation stays a point). */
export function normaliseLayout(raw: unknown): SubstationLayout | undefined {
  if (!isObj(raw) || !LAYOUT_OPTION_IDS.includes(raw.option as LayoutOptionId)) return undefined;
  const angle = typeof raw.angle === 'number' ? normaliseAngle(raw.angle) : 0;
  if (raw.option === 'custom') {
    if (!okCustomSize(raw.lengthM) || !okCustomSize(raw.widthM)) return undefined;
    return { option: 'custom', angle, lengthM: Math.round(raw.lengthM), widthM: Math.round(raw.widthM) };
  }
  return { option: raw.option as LayoutOptionId, angle };
}

/** The option behind a layout; custom sizes get a 33/132 kV schematic (1 transformer, 2 from 120 m long). */
export function optionOf(l: SubstationLayout): LayoutOption {
  const known = LAYOUT_OPTIONS.find((o) => o.id === l.option);
  if (known) return known;
  const lengthM = l.lengthM ?? 120;
  const widthM = l.widthM ?? 100;
  const drawn = lengthM >= 120 ? 2 : 1;
  return { id: 'custom', label: 'Custom', mw: 'size typed in', lengthM, widthM, busbar: 'busbar', sectionalised: false, transformers: `${drawn} transformer${drawn > 1 ? 's' : ''} drawn`, drawn, hvKv: null, statcom: false };
}

export const fenceAreaHa = (o: Pick<LayoutOption, 'lengthM' | 'widthM'>): number => (o.lengthM * o.widthM) / 10_000;
/** The fence plus the buffer around it (rounded corners). */
export const bufferAreaHa = (o: Pick<LayoutOption, 'lengthM' | 'widthM'>, b = BUFFER_M): number =>
  ((o.lengthM + 2 * b) * (o.widthM + 2 * b) - (4 - Math.PI) * b * b) / 10_000;

// ---------------------------------------------------------------------------------------------
// The schematic in the substation's own frame: x along the HV side (to the right when facing out of it), y toward
// the HV side; the fence runs from -length/2..length/2 by -width/2..width/2.
// ---------------------------------------------------------------------------------------------
export type BlockKind = 'hv' | 'transformer' | 'statcom' | 'switchroom' | 'control';
export interface LocalRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface SchematicBlock {
  kind: BlockKind;
  label: string;
  rect: LocalRect;
}

export function schematic(o: LayoutOption): { blocks: SchematicBlock[]; busbars: [number, number, number][] } {
  const L = o.lengthM;
  const W = o.widthM;
  const m = Math.max(2, Math.min(8, 0.05 * Math.min(L, W)));
  const left = -L / 2 + m;
  const right = L / 2 - m;
  const top = W / 2 - m;
  const bottom = -W / 2 + m;
  const iL = right - left;
  const iW = top - bottom;
  const blocks: SchematicBlock[] = [];
  // HV bay and busbar along the HV side.
  const hvDepth = 0.3 * iW;
  const kv = o.hvKv ? `${o.hvKv} kV` : 'HV';
  blocks.push({ kind: 'hv', label: `${kv} bay & busbar`, rect: { x0: left, y0: top - hvDepth, x1: right, y1: top } });
  const barY = top - hvDepth * 0.35;
  const barL = left + 0.05 * iL;
  const barR = right - 0.05 * iL;
  const busbars: [number, number, number][] = o.sectionalised ? [[barL, -0.03 * iL, barY], [0.03 * iL, barR, barY]] : [[barL, barR, barY]];
  // Transformer row (and reactive plant) in the middle.
  const rowTop = top - hvDepth - 0.06 * iW;
  const rowDepth = 0.26 * iW;
  const slots = o.drawn + (o.statcom ? 1 : 0);
  const slotW = iL / slots;
  const blockW = Math.min(slotW * 0.7, rowDepth * 1.3);
  for (let i = 0; i < slots; i++) {
    const cx = left + slotW * (i + 0.5);
    const statcom = o.statcom && i === slots - 1;
    blocks.push({ kind: statcom ? 'statcom' : 'transformer', label: statcom ? 'STATCOM' : `TX${i + 1}`, rect: { x0: cx - blockW / 2, y0: rowTop - rowDepth, x1: cx + blockW / 2, y1: rowTop } });
  }
  // 33 kV switchroom and control building along the back.
  const backDepth = 0.2 * iW;
  blocks.push({ kind: 'switchroom', label: '33 kV switchroom', rect: { x0: left, y0: bottom, x1: left + 0.45 * iL, y1: bottom + backDepth } });
  blocks.push({ kind: 'control', label: 'Control building', rect: { x0: right - 0.25 * iL, y0: bottom, x1: right, y1: bottom + backDepth } });
  return { blocks, busbars };
}

// ---------------------------------------------------------------------------------------------
// On the ground.
// ---------------------------------------------------------------------------------------------
type LonLat = [number, number];

/** Local metres (x right along the HV side, y toward it) to lon/lat, for a substation at lon/lat turned `angle`. */
export function placer(lon: number, lat: number, angle: number): (x: number, y: number) => LonLat {
  const [cx, cy] = toMga(lon, lat);
  const t = (angle * Math.PI) / 180;
  const u: [number, number] = [Math.sin(t), Math.cos(t)]; // toward the HV side
  const v: [number, number] = [Math.cos(t), -Math.sin(t)]; // along it, to the right
  return (x, y) => {
    const [a, b] = fromMga(cx + x * v[0] + y * u[0], cy + x * v[1] + y * u[1]);
    return [a, b];
  };
}

const rectRing = (r: LocalRect, at: (x: number, y: number) => LonLat): LonLat[] => [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1), at(r.x0, r.y0)];

/** The rounded ring `b` metres outside a length x width rectangle (6 steps per corner). */
function bufferRing(L: number, W: number, b: number, at: (x: number, y: number) => LonLat): LonLat[] {
  const out: LonLat[] = [];
  const corners: [number, number, number][] = [
    [L / 2, -W / 2, -90],
    [L / 2, W / 2, 0],
    [-L / 2, W / 2, 90],
    [-L / 2, -W / 2, 180],
  ];
  for (const [x, y, start] of corners)
    for (let i = 0; i <= 6; i++) {
      const a = ((start + (90 * i) / 6) * Math.PI) / 180;
      out.push(at(x + b * Math.cos(a), y + b * Math.sin(a)));
    }
  out.push(out[0]!);
  return out;
}

export interface LayoutShapes {
  option: LayoutOption;
  /** The fence (closed lon/lat ring, anticlockwise). */
  fence: LonLat[];
  /** The buffer outline around the fence. */
  buffer: LonLat[];
  blocks: { kind: BlockKind; label: string; ring: LonLat[]; centre: LonLat }[];
  busbars: LonLat[][];
  /** Middle of the fence's HV side. */
  hvSide: LonLat;
  areaHa: number;
  bufferHa: number;
}

export function layoutShapes(lon: number, lat: number, layout: SubstationLayout): LayoutShapes {
  const o = optionOf(layout);
  const at = placer(lon, lat, layout.angle);
  const L = o.lengthM;
  const W = o.widthM;
  const s = schematic(o);
  return {
    option: o,
    fence: rectRing({ x0: -L / 2, y0: -W / 2, x1: L / 2, y1: W / 2 }, at),
    buffer: bufferRing(L, W, BUFFER_M, at),
    blocks: s.blocks.map((b) => ({ kind: b.kind, label: b.label, ring: rectRing(b.rect, at), centre: at((b.rect.x0 + b.rect.x1) / 2, (b.rect.y0 + b.rect.y1) / 2) })),
    busbars: s.busbars.map(([x0, x1, y]) => [at(x0, y), at(x1, y)]),
    hvSide: at(0, W / 2),
    areaHa: fenceAreaHa(o),
    bufferHa: bufferAreaHa(o),
  };
}

/** Grid bearing from one point to another, whole degrees 0-359. */
export function bearingDeg(from: LonLat, to: LonLat): number {
  const [ax, ay] = toMga(from[0], from[1]);
  const [bx, by] = toMga(to[0], to[1]);
  return normaliseAngle((Math.atan2(bx - ax, by - ay) * 180) / Math.PI);
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** "45° (NE)". */
export const angleWords = (a: number): string => `${normaliseAngle(a)}° (${COMPASS[Math.round(normaliseAngle(a) / 45) % 8]})`;

/**
 * What "Face the connection" turns the HV side toward: a connection route that starts at the substation (its first
 * corner beyond the buffer: the way the line leaves), else the nearest route end, other proposed substation or
 * existing station. Null when there is nothing.
 */
export function faceTarget(
  sub: { id: string; lon: number; lat: number; layout?: SubstationLayout },
  routes: readonly { name: string; coordinates: readonly LonLat[] }[],
  others: readonly { id: string; name: string; lon: number; lat: number }[],
  stations: readonly { name: string; lon: number; lat: number }[] = [],
): { lon: number; lat: number; what: string } | null {
  const c = toMga(sub.lon, sub.lat);
  const dist = (p: LonLat): number => {
    const [x, y] = toMga(p[0], p[1]);
    return Math.hypot(x - c[0], y - c[1]);
  };
  const o = sub.layout ? optionOf(sub.layout) : { lengthM: 0, widthM: 0 };
  const reach = Math.hypot(o.lengthM, o.widthM) / 2 + BUFFER_M + 30;
  let best: { lon: number; lat: number; what: string; m: number } | null = null;
  const consider = (p: LonLat, what: string, m: number): void => {
    if (m > 1 && (!best || m < best.m)) best = { lon: p[0], lat: p[1], what, m };
  };
  for (const r of routes) {
    if (r.coordinates.length < 2) continue;
    for (const ends of [r.coordinates, [...r.coordinates].reverse()]) {
      if (dist(ends[0]!) <= reach) {
        const out = ends.find((p) => dist(p) > reach) ?? ends.at(-1)!;
        if (dist(out) > 1 && (!best || best.m > 0)) best = { lon: out[0], lat: out[1], what: r.name, m: 0 };
      } else consider(ends[0]!, `the end of ${r.name}`, dist(ends[0]!));
    }
  }
  for (const s of others) if (s.id !== sub.id) consider([s.lon, s.lat], s.name, dist([s.lon, s.lat]));
  for (const s of stations) consider([s.lon, s.lat], s.name, dist([s.lon, s.lat]));
  const b = best as { lon: number; lat: number; what: string; m: number } | null;
  return b ? { lon: b.lon, lat: b.lat, what: b.what } : null;
}
