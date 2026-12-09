// Wind direction and wind roses (docs/spec/03 "Wind", docs/spec/05 "Wind"). Pure: no fetch, no map.
// A rose is a FREQUENCY rose: the share of time (percent) the wind blows FROM each direction sector. The dominant
// direction sets the turbine spacing ellipse; a rose is never invented (without one, only a direction is known).
// Preliminary prospecting information only.

export const ROSE_SOURCES = ['gwa', 'csv', 'bom'] as const;
export type RoseSource = (typeof ROSE_SOURCES)[number];

export interface RoseSector {
  /** Centre of the sector, degrees clockwise from north, the direction the wind blows FROM. */
  deg: number;
  /** Percent of the time. */
  pct: number;
}

export interface WindRose {
  kind: 'frequency';
  source: RoseSource;
  /** e.g. "Global Wind Atlas", or the CSV file's name. */
  sourceName: string;
  heightM: number | null;
  /** e.g. "2008–2017". */
  period: string | null;
  /** Where it was sampled (lon, lat), when known. */
  samplePoint: [number, number] | null;
  /** When it was fetched or imported (ISO time), when known. */
  capturedAt: string | null;
  sectors: RoseSector[];
}

export const MAX_SECTORS = 72;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const normDeg = (d: number): number => ((d % 360) + 360) % 360;
const round = (v: number, k = 4): number => Math.round(v * 10 ** k) / 10 ** k;

/**
 * Sectors summed per direction (0 and 360 are one direction; duplicates are added), sorted by direction.
 * Null when there is nothing usable (no sector, a negative or non-numeric share, or all zero).
 */
export function cleanSectors(raw: readonly { deg: number; pct: number }[]): RoseSector[] | null {
  const sums = new Map<number, number>();
  for (const s of raw) {
    if (!finite(s.deg) || !finite(s.pct) || s.pct < 0) return null;
    const d = round(normDeg(s.deg), 3);
    sums.set(d, (sums.get(d) ?? 0) + s.pct);
  }
  const sectors = [...sums].map(([deg, pct]) => ({ deg, pct: round(pct) })).sort((a, b) => a.deg - b.deg);
  if (!sectors.length || sectors.length > MAX_SECTORS || sectors.every((s) => s.pct === 0)) return null;
  return sectors;
}

/** A stored rose in the current form, or null (unreadable parts make the whole rose unusable). */
export function normaliseRose(raw: unknown): WindRose | null {
  if (!isObj(raw) || !Array.isArray(raw.sectors)) return null;
  const sectors = cleanSectors(raw.sectors.map((s) => (isObj(s) ? { deg: s.deg as number, pct: s.pct as number } : { deg: NaN, pct: NaN })));
  if (!sectors) return null;
  const source = (ROSE_SOURCES as readonly string[]).includes(raw.source as string) ? (raw.source as RoseSource) : null;
  if (!source) return null;
  const pt = raw.samplePoint;
  const samplePoint: [number, number] | null =
    Array.isArray(pt) && finite(pt[0]) && finite(pt[1]) && Math.abs(pt[0]) <= 180 && Math.abs(pt[1]) <= 90 ? [pt[0], pt[1]] : null;
  const text = (v: unknown, n: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return {
    kind: 'frequency',
    source,
    sourceName: text(raw.sourceName, 120) ?? (source === 'gwa' ? 'Global Wind Atlas' : source === 'bom' ? 'Bureau of Meteorology BARRA-R2' : 'CSV file'),
    heightM: finite(raw.heightM) && raw.heightM > 0 && raw.heightM <= 1000 ? raw.heightM : null,
    period: text(raw.period, 40),
    samplePoint,
    capturedAt: text(raw.capturedAt, 40),
    sectors,
  };
}

/**
 * The direction the wind blows from most often, or null when two or more sectors tie for the top share (the
 * current direction is then kept, docs/spec/03).
 */
export function dominantFrom(sectors: readonly RoseSector[]): number | null {
  let best = -Infinity;
  let at: number[] = [];
  for (const s of sectors) {
    if (s.pct > best + 1e-9) {
      best = s.pct;
      at = [s.deg];
    } else if (Math.abs(s.pct - best) <= 1e-9) at.push(s.deg);
  }
  return at.length === 1 ? at[0]! : null;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
/** "WSW" for 247° (16-point compass). */
export const compassPoint = (deg: number): string => POINTS[Math.round(normDeg(deg) / 22.5) % 16]!;

export type WindSource = 'default' | 'manual' | 'legacy' | 'gwa' | 'csv' | 'bom';

/** Where the direction came from, for the sentence above the rose. */
export function sourceWords(source: WindSource, rose: WindRose | null): string {
  if (source === 'manual') return 'set by hand';
  if (source === 'legacy') return 'from the old app';
  if (source === 'default') return 'default, not yet checked';
  if (rose && rose.source === source) return [rose.sourceName, rose.heightM ? `${rose.heightM} m` : null].filter(Boolean).join(', ');
  return source === 'gwa' ? 'Global Wind Atlas' : source === 'bom' ? 'Bureau of Meteorology' : 'imported wind rose';
}

/** "Strongest wind from WSW (247°) — Global Wind Atlas, 150 m". */
export function windSentence(fromDeg: number, source: WindSource, rose: WindRose | null): string {
  const d = Math.round(normDeg(fromDeg)) % 360;
  const lead = source === 'manual' || source === 'default' ? 'Turbine rows face wind from' : 'Strongest wind from';
  return `${lead} ${compassPoint(d)} (${d}°) — ${sourceWords(source, rose)}`;
}

// ---------------------------------------------------------------------------------------------
// CSV import: `direction_deg,frequency` (a header line is optional; ; or tab also accepted).
// ---------------------------------------------------------------------------------------------
export interface CsvRose {
  sectors: RoseSector[];
  /** Plain words for what was done (duplicates summed, shares scaled to 100 %). */
  notes: string[];
}

/** A rose from CSV text, or an error in words. Shares are scaled to percent when they sum to about 1. */
export function roseFromCsv(text: string): CsvRose | { error: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return { error: 'The file is empty.' };
  const rows: { deg: number; pct: number }[] = [];
  let header = false;
  for (const [i, line] of lines.entries()) {
    const cells = line.split(/[,;\t]/).map((c) => c.trim());
    const deg = Number(cells[0]);
    const pct = Number(cells[1]);
    if (cells.length < 2 || cells[0] === '' || cells[1] === '' || !Number.isFinite(deg) || !Number.isFinite(pct)) {
      if (i === 0) {
        header = true;
        continue;
      }
      return { error: `Line ${i + 1} is not "direction_deg,frequency" with two numbers.` };
    }
    if (pct < 0) return { error: `Line ${i + 1} has a negative frequency.` };
    if (deg < 0 || deg > 360) return { error: `Line ${i + 1} has a direction outside 0–360°.` };
    rows.push({ deg, pct });
  }
  if (!rows.length) return { error: 'No direction and frequency rows were found.' };
  const notes: string[] = [];
  const total = rows.reduce((s, r) => s + r.pct, 0);
  const scale = total > 0.5 && total < 1.5 ? 100 : 1;
  if (scale === 100) notes.push('Frequencies were fractions; shown as percent.');
  const sectors = cleanSectors(rows.map((r) => ({ deg: r.deg, pct: r.pct * scale })));
  if (!sectors) return { error: rows.length > MAX_SECTORS ? `At most ${MAX_SECTORS} directions are allowed.` : 'All frequencies are zero.' };
  if (sectors.length < rows.length) notes.push(`${rows.length - sectors.length} repeated direction${rows.length - sectors.length === 1 ? ' was' : 's were'} added together (0° and 360° count as one).`);
  if (header) notes.push('The first line was read as a header.');
  const sum = sectors.reduce((s, r) => s + r.pct, 0);
  if (Math.abs(sum - 100) > 2) notes.push(`The frequencies add up to ${round(sum, 1)} %, not 100 %; they are shown as given.`);
  return { sectors, notes };
}

// ---------------------------------------------------------------------------------------------
// "Import a wind rose file": a file downloaded BY HAND (Global Wind Atlas website or elsewhere). The exact export of
// the Atlas website could not be checked offline, so the reader accepts what such files are known to look like:
//   - the Atlas's own JSON rose ({ rose: [{ center_degrees, value }], height });
//   - a WAsP generalised wind climate text file (.lib / .gwc, the Atlas's "GWC" download): line 2 gives the counts
//     of roughness classes, heights and sectors, line 5 the sector frequencies (percent);
//   - any table (chart export, spreadsheet): columns found by name (direction / dir / sector / bearing / angle /
//     category; frequency / freq / % / percent / share / probability / value / count), else the first two columns;
//     separators , ; tab or spaces; quotes ignored; directions as degrees ("0", "0°", "345-15" uses its middle) or
//     compass words (N, NNE, … NNW); decimal commas when ; separates the columns.
// ---------------------------------------------------------------------------------------------
export interface FileRose extends CsvRose {
  /** What the file was read as, in words. */
  format: string;
  heightM: number | null;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const DIR_NAMES = /^(direction|dir\b|wd\b|sector|bearing|angle|category|wind ?direction|degrees?|from)/i;
const FREQ_NAMES = /^(frequency|freq|%|percent|pct|share|probability|prob|value|count)/i;

function dirOf(cell: string): number | null {
  const c = cell.replace(/["'°º]/g, '').trim().toUpperCase();
  if (!c) return null;
  const k = COMPASS.indexOf(c);
  if (k >= 0) return k * 22.5;
  const range = c.match(/^(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)$/);
  if (range) {
    const a = Number(range[1]);
    let b = Number(range[2]);
    if (b < a) b += 360;
    return normDeg((a + b) / 2);
  }
  const d = Number(c);
  return Number.isFinite(d) ? d : null;
}

function readLib(lines: string[]): FileRose | null {
  if (lines.length < 5) return null;
  const counts = lines[1]!.trim().split(/\s+/).map(Number);
  if (counts.length < 3 || counts.some((v) => !Number.isInteger(v) || v <= 0)) return null;
  const nz = counts[1]!;
  const ns = counts[2]!;
  const heights = lines[3]!.trim().split(/\s+/).map(Number);
  const freqs = lines[4]!.trim().split(/\s+/).map(Number);
  if (freqs.length < ns || ns < 4 || ns > MAX_SECTORS || freqs.slice(0, ns).some((v) => !Number.isFinite(v) || v < 0)) return null;
  const sectors = cleanSectors(freqs.slice(0, ns).map((pct, i) => ({ deg: (i * 360) / ns, pct })));
  if (!sectors) return null;
  const notes = ['Read as a WAsP generalised wind climate file (GWC / .lib): the sector frequencies from line 5.'];
  const sum = sectors.reduce((s, r) => s + r.pct, 0);
  if (Math.abs(sum - 100) > 2) notes.push(`The frequencies add up to ${round(sum, 1)} %, not 100 %; they are shown as given.`);
  const hs = heights.slice(0, nz).filter((h) => Number.isFinite(h));
  if (hs.length) notes.push(`The file covers heights ${hs.join(', ')} m; its sector frequencies are the same for all of them.`);
  return { sectors, notes, format: 'WAsP generalised wind climate (GWC)', heightM: null };
}

function readTable(text: string): FileRose | { error: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return { error: 'The file is empty.' };
  const probe = lines.slice(0, 3).join('\n');
  const sep = probe.includes('\t') ? /\t/ : probe.includes(';') ? /;/ : probe.includes(',') ? /,/ : /\s+/;
  const semicolon = sep.source === ';';
  const split = (l: string): string[] => l.split(sep).map((c) => c.replace(/^["']|["']$/g, '').trim());
  const num = (c: string): number => Number((semicolon ? c.replace(',', '.') : c).replace(/%$/, '').trim());
  let di = 0;
  let fi = 1;
  let start = 0;
  const notes: string[] = [];
  const head = split(lines[0]!);
  if (head.some((c) => /[a-z]/i.test(c) && dirOf(c) === null)) {
    start = 1;
    const d = head.findIndex((c) => DIR_NAMES.test(c));
    if (d >= 0) di = d;
    const f = head.findIndex((c, i) => i !== di && FREQ_NAMES.test(c));
    fi = f >= 0 ? f : di === 0 ? 1 : 0;
    notes.push(`The first line was read as a header: "${head[di] ?? ''}" for direction, "${head[fi] ?? ''}" for frequency.`);
  }
  const rows: { deg: number; pct: number }[] = [];
  for (let i = start; i < lines.length; i++) {
    const cells = split(lines[i]!);
    const deg = dirOf(cells[di] ?? '');
    const pct = num(cells[fi] ?? '');
    if (deg === null || !Number.isFinite(pct) || (cells[fi] ?? '') === '') return { error: `Line ${i + 1} has no direction and frequency that can be read.` };
    if (pct < 0) return { error: `Line ${i + 1} has a negative frequency.` };
    if (deg < 0 || deg > 360) return { error: `Line ${i + 1} has a direction outside 0–360°.` };
    rows.push({ deg, pct });
  }
  if (!rows.length) return { error: 'No direction and frequency rows were found.' };
  const total = rows.reduce((s, r) => s + r.pct, 0);
  const scale = total > 0.5 && total < 1.5 ? 100 : 1;
  if (scale === 100) notes.push('Frequencies were fractions; shown as percent.');
  const sectors = cleanSectors(rows.map((r) => ({ deg: r.deg, pct: r.pct * scale })));
  if (!sectors) return { error: rows.length > MAX_SECTORS ? `At most ${MAX_SECTORS} directions are allowed.` : 'All frequencies are zero.' };
  if (sectors.length < rows.length) notes.push(`${rows.length - sectors.length} repeated direction${rows.length - sectors.length === 1 ? ' was' : 's were'} added together (0° and 360° count as one).`);
  const sum = sectors.reduce((s, r) => s + r.pct, 0);
  if (Math.abs(sum - 100) > 2) notes.push(`The frequencies add up to ${round(sum, 1)} %, not 100 %; they are shown as given.`);
  return { sectors, notes, format: 'table', heightM: null };
}

/** A rose from a file the owner downloaded or made (any of the forms above), or an error in words. */
export function roseFromFile(text: string, fileName = ''): FileRose | { error: string } {
  const t = text.replace(/^﻿/, '').trim();
  if (!t) return { error: 'The file is empty.' };
  if (t.startsWith('{') || t.startsWith('[')) {
    let json: unknown;
    try {
      json = JSON.parse(t);
    } catch {
      return { error: 'The file looks like JSON but could not be read.' };
    }
    const body = Array.isArray(json) ? { rose: json } : json;
    const r = roseFromGwa(body, [0, 0], '');
    if ('error' in r) return { error: 'The JSON file has no wind rose (expected "rose": [{ "center_degrees", "value" }]).' };
    return { sectors: r.sectors, notes: ['Read as a Global Wind Atlas wind rose (JSON).'], format: 'Global Wind Atlas JSON', heightM: isObj(body) && finite(body.height) ? body.height : null };
  }
  const lines = t.split(/\r?\n/);
  const isLib = /\.(lib|gwc)$/i.test(fileName);
  if (isLib || /^\s*\d+\s+\d+\s+\d+\s*$/.test(lines[1] ?? '')) {
    const lib = readLib(lines);
    if (lib) return lib;
    if (isLib) return { error: 'The GWC / .lib file could not be read (line 2 should give the counts, line 5 the sector frequencies).' };
  }
  return readTable(t);
}

// ---------------------------------------------------------------------------------------------
// Global Wind Atlas (outside service approved 21 Nov 2026; off unless `outside.globalWindAtlas` is set: the service
// refused honestly labelled requests when tried, so roses come from "Import a wind rose file" instead).
// ---------------------------------------------------------------------------------------------
/** Half-size of the sample square around the point, degrees (about 3 km across, the Atlas's standard pin area). */
export const GWA_HALF_DEG = { lon: 0.01715, lat: 0.01349 };
export const GWA_URL = 'https://globalwindatlas.info/api/gwa/custom/windFrequencyRose';

/**
 * The request the app WOULD send to Global Wind Atlas for the 150 m frequency rose at a point (as the old app did,
 * runtime "GWA_150m_Automation"): POST JSON `{ height: 150, coord: [[ring of the ~3 km square]], point: [lon, lat] }`
 * to GWA_URL. Not sent anywhere until the owner approves the outside service.
 */
export function gwaRequest(lon: number, lat: number, heightM = 150): { url: string; method: 'POST'; body: { height: number; coord: number[][][]; point: [number, number] } } {
  const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
  const [w, e, s, n] = [lon - GWA_HALF_DEG.lon, lon + GWA_HALF_DEG.lon, lat - GWA_HALF_DEG.lat, lat + GWA_HALF_DEG.lat];
  return {
    url: GWA_URL,
    method: 'POST',
    body: { height: heightM, coord: [[[w, s], [e, s], [e, n], [w, n], [w, s]]], point: [r6(lon), r6(lat)] },
  };
}

/** The rose from a Global Wind Atlas response (`{ rose: [{ value: 0.11, center_degrees: 0 }, …], height }`). */
export function roseFromGwa(json: unknown, samplePoint: [number, number], capturedAt: string): WindRose | { error: string } {
  if (!isObj(json) || !Array.isArray(json.rose)) return { error: 'The Global Wind Atlas answer has no rose.' };
  const raw = json.rose.map((s) => (isObj(s) ? { deg: s.center_degrees as number, pct: (s.value as number) * 100 } : { deg: NaN, pct: NaN }));
  const sectors = cleanSectors(raw);
  if (!sectors) return { error: 'The Global Wind Atlas rose could not be read.' };
  return {
    kind: 'frequency',
    source: 'gwa',
    sourceName: 'Global Wind Atlas',
    heightM: finite(json.height) ? json.height : 150,
    period: '2008–2017',
    samplePoint,
    capturedAt,
    sectors,
  };
}

/** Rough distance in metres between two lon/lat points (fine for "how far is the sample from the AOI"). */
/**
 * The centre of a whole layout: the area-weighted middle of every part together (not of its largest part), so the wind
 * rose stands for the layout rather than one property. It can fall in a gap between parts. Null without an area.
 */
export function layoutCentre(g: { type: string; coordinates: unknown } | null | undefined): [number, number] | null {
  if (!g) return null;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as number[][][][];
  const o = polys[0]?.[0]?.[0];
  if (!o) return null;
  let area = 0;
  let sx = 0;
  let sy = 0;
  for (const rings of polys)
    rings.forEach((ring, i) => {
      let a = 0;
      let x = 0;
      let y = 0;
      for (let k = 1; k < ring.length; k++) {
        const ax = ring[k - 1]![0]! - o[0]!;
        const ay = ring[k - 1]![1]! - o[1]!;
        const bx = ring[k]![0]! - o[0]!;
        const by = ring[k]![1]! - o[1]!;
        const c = ax * by - bx * ay;
        a += c;
        x += (ax + bx) * c;
        y += (ay + by) * c;
      }
      // The outer ring counts for, holes against, whichever way round they were drawn.
      const s = (a < 0 ? -1 : 1) * (i === 0 ? 1 : -1);
      area += s * a;
      sx += s * x;
      sy += s * y;
    });
  if (!(area > 0)) return null;
  const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
  return [r6(o[0]! + sx / (3 * area)), r6(o[1]! + sy / (3 * area))];
}

/** How far a Bureau rose's point may be from the layout's centre before the rose is taken again. */
export const CENTRE_TOLERANCE_M = 100;

export function distanceM(a: [number, number], b: [number, number]): number {
  const k = Math.PI / 180;
  const x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k);
  const y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6_371_000;
}
