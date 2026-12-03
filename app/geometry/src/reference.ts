// The reference sections' answers in words (docs/spec/05-section-rethink.md, "Airports, Birds & bats, Native
// vegetation, Telecom, Cultural heritage, Planning" and "Regional context"): distances from the AOI boundary, areas of
// the AOI covered by a layer's categories, and the sentences the sections open with. Pure: the shapes come from
// GET /api/reference/:layerId (lon/lat). Preliminary prospecting information only.
import { BoundaryDistance, kmWords, linesOf } from './grid.ts';
import { insideHaByGroup, toMga, type MultiPolygon, type Polygon } from './land.ts';
import { distanceWords } from './rules.ts';

export interface RefFeature {
  id: string;
  g: { type: string; coordinates: unknown };
  a?: Record<string, unknown>;
}

const n = (v: number): string => v.toLocaleString('en-AU');
/** "1,240 ha" (whole hectares; "less than 1 ha" below that). */
export const haWords = (ha: number): string => (ha < 1 ? 'less than 1 ha' : `${n(Math.round(ha))} ha`);

function insideRings(p: [number, number], rings: readonly [number, number][][]): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > p[1] !== yj > p[1] && p[0] < xi + ((p[1] - yi) * (xj - xi)) / (yj - yi)) inside = !inside;
    }
  return inside;
}

const polygonsOf = (g: RefFeature['g']): number[][][][] =>
  g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];

/**
 * Metres from each feature to the AOI boundary (0 when it touches, crosses, lies inside or covers the AOI). Points,
 * lines and polygons; other geometry types give Infinity.
 */
export function distancesToAoi(boundary: Polygon | MultiPolygon, features: readonly RefFeature[]): number[] {
  const bd = new BoundaryDistance(boundary);
  const firstCorner = (boundary.type === 'Polygon' ? boundary.coordinates[0]?.[0] : boundary.coordinates[0]?.[0]?.[0]) as number[] | undefined;
  const corner = firstCorner ? toMga(firstCorner[0]!, firstCorner[1]!) : null;
  return features.map((f) => {
    const g = f.g;
    if (!g) return Infinity;
    if (g.type === 'Point') {
      const [lon, lat] = g.coordinates as number[];
      return bd.toPoint(lon!, lat!);
    }
    if (g.type === 'MultiPoint') return Math.min(...(g.coordinates as number[][]).map((c) => bd.toPoint(c[0]!, c[1]!)));
    let m = Infinity;
    for (const l of linesOf(g)) {
      m = Math.min(m, bd.toLine(l));
      if (m === 0) return 0;
    }
    // A polygon that covers the whole AOI: the AOI's corner is inside it.
    if (corner)
      for (const poly of polygonsOf(g)) {
        const rings = poly.map((r) => r.map((c) => toMga(c[0]!, c[1]!)));
        if (insideRings(corner, rings)) return 0;
      }
    return m;
  });
}

/** Hectares of the AOI covered per category (only categories that cover some of it), largest first. */
export function areaByCategory(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], categoryOf: (f: RefFeature) => string | null): { category: string; ha: number }[] {
  const groups = new Map<string, (Polygon | MultiPolygon)[]>();
  for (const f of features) {
    if (f.g?.type !== 'Polygon' && f.g?.type !== 'MultiPolygon') continue;
    const c = categoryOf(f);
    if (c === null) continue;
    const list = groups.get(c) ?? [];
    list.push(f.g as Polygon | MultiPolygon);
    groups.set(c, list);
  }
  return [...insideHaByGroup(boundary, groups)].map(([category, ha]) => ({ category, ha })).sort((a, b) => b.ha - a.ha || a.category.localeCompare(b.category));
}

/**
 * The features whose lon/lat box meets `box` (w, s, e, n): a read made for "within 5 km" cut down cheaply before an
 * "on the AOI" sum, so the sum does not convert shapes that cannot touch the AOI.
 */
export function featuresMeeting(features: readonly RefFeature[], box: readonly [number, number, number, number]): RefFeature[] {
  const [w, s, e, n] = box;
  return features.filter((f) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const walk = (c: unknown): void => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === 'number') {
        const x = c[0];
        const y = c[1] as number;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      } else for (const p of c) walk(p);
    };
    walk(f.g?.coordinates);
    return x0 <= e && x1 >= w && y0 <= n && y1 >= s;
  });
}

/** "ESO2 (1,240 ha), SLO1 (310 ha), and 3 more" (the first `max`). */
export function areaList(rows: readonly { category: string; ha: number }[], max = 6): string {
  const shown = rows.slice(0, max).map((r) => `${r.category} (${haWords(r.ha)})`);
  const more = rows.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${n(more)} more` : shown.join(', ');
}

/** "Nearest airport: Warrnambool, 12 km — outside the 5.6 km buffer" (the AOI's own airport distance, unrounded). */
export function airportWords(nearest: { name: string; m: number } | null, ringM: number, searchedKm: number): string {
  if (!nearest) return `No airport within ${n(searchedKm)} km of the AOI`;
  const ring = `${distanceWords(ringM)} buffer`;
  const where = nearest.m <= 0.5 ? 'inside the AOI' : kmWords(nearest.m);
  return `Nearest airport: ${nearest.name.trim() || 'unnamed'}, ${where} — ${nearest.m > ringM ? `outside the ${ring}` : `the ${ring} reaches the AOI`}`;
}

/** "3 heritage places inside the AOI, 5 within 2 km". */
export function placesWords(inside: number, near: number, nearM: number, what = 'heritage place'): string {
  const plural = (k: number): string => `${n(k)} ${what}${k === 1 ? '' : 's'}`;
  return `${plural(inside)} inside the AOI, ${n(near)} within ${n(nearM / 1000)} km`;
}

export interface NearbyProject {
  id: string;
  name: string;
  type: string;
  status: string | null;
  mw: number | null;
  m: number;
  /** A point to zoom to (the shape's first corner) and its box. */
  box: [number, number, number, number];
}

function boxOf(g: RefFeature['g']): [number, number, number, number] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let nn = -Infinity;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      w = Math.min(w, c[0] as number);
      e = Math.max(e, c[0] as number);
      s = Math.min(s, c[1] as number);
      nn = Math.max(nn, c[1] as number);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(g.coordinates);
  return [w, s, e, nn];
}

/** Energy projects within `km` of the AOI boundary, nearest first, with counts by type (Wind, Solar, Battery…). */
export function nearbyProjects(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], km: number): { list: NearbyProject[]; counts: Record<string, number> } {
  const d = distancesToAoi(boundary, features);
  const list: NearbyProject[] = [];
  features.forEach((f, i) => {
    const m = d[i]!;
    if (!(m <= km * 1000)) return;
    const a = f.a ?? {};
    const mw = typeof a.size_mw === 'number' ? a.size_mw : Number.isFinite(Number(a.size_mw)) && a.size_mw !== null && a.size_mw !== '' ? Number(a.size_mw) : null;
    const status = [a.approval_status, a.construction_status].filter((x) => typeof x === 'string' && x.trim()).join(' · ') || null;
    list.push({ id: f.id, name: String(a.name ?? 'Unnamed project').trim(), type: String(a.type ?? 'Other').trim() || 'Other', status, mw, m, box: boxOf(f.g) });
  });
  list.sort((x, y) => x.m - y.m || x.name.localeCompare(y.name));
  // One project can be drawn as several shapes: listed once (its nearest shape).
  const seen = new Set<string>();
  const unique = list.filter((p) => {
    const k = `${p.name}|${p.type}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const counts: Record<string, number> = {};
  for (const p of unique) counts[p.type] = (counts[p.type] ?? 0) + 1;
  return { list: unique, counts };
}

/** "3 wind, 5 solar, 1 battery projects within 50 km". */
export function projectWords(counts: Record<string, number>, km: number): string {
  const c = (k: string): number => counts[k] ?? 0;
  const other = Object.entries(counts).filter(([k]) => !['Wind', 'Solar', 'Battery'].includes(k)).reduce((s, [, v]) => s + v, 0);
  return `${n(c('Wind'))} wind, ${n(c('Solar'))} solar, ${n(c('Battery'))} battery${other ? `, ${n(other)} other` : ''} projects within ${n(km)} km`;
}

/**
 * Regional context's Renewable Energy Zone line (VicGrid rez_2026, field `rezname`): "In REZ: Western", "Partly in
 * REZ: Western (1,240 ha of the AOI)", "Nearest REZ: South West, 12 km" or "No REZ within 100 km of the AOI". Areas
 * and distances in EPSG:7855 metres, from the AOI boundary.
 */
export function rezWords(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], searchedKm: number, nameField = 'rezname'): string {
  const name = (f: RefFeature): string => String(f.a?.[nameField] ?? '').trim() || 'unnamed';
  const zones = features.filter((f) => f.g?.type === 'Polygon' || f.g?.type === 'MultiPolygon');
  const inside = areaByCategory(boundary, zones, name);
  if (inside.length) {
    const aoiHa = insideHaByGroup(boundary, new Map([['aoi', [boundary]]])).get('aoi') ?? 0;
    const total = inside.reduce((s, r) => s + r.ha, 0);
    // Within 0.5% of the AOI counts as all of it (slivers along a simplified outline).
    if (inside.length === 1 && aoiHa > 0 && total >= aoiHa * 0.995) return `In REZ: ${inside[0]!.category}`;
    if (inside.length === 1) return `Partly in REZ: ${inside[0]!.category} (${haWords(inside[0]!.ha)} of the AOI)`;
    return `In REZs: ${areaList(inside)}`;
  }
  const d = distancesToAoi(boundary, zones);
  let best = -1;
  d.forEach((m, i) => {
    if (m <= searchedKm * 1000 && (best < 0 || m < d[best]!)) best = i;
  });
  if (best < 0) return `No REZ within ${n(searchedKm)} km of the AOI`;
  return `Nearest REZ: ${name(zones[best]!)}, ${d[best]! <= 0.5 ? 'touches the AOI' : kmWords(d[best]!)}`;
}

/** Who acts where no Registered Aboriginal Party is appointed (Aboriginal Heritage Act 2006). */
export const NO_RAP_WORDS = 'First Peoples–State Relations / Aboriginal Heritage Council';

/**
 * Cultural heritage's Traditional Owner lines (First Peoples–State Relations RAP areas, DataVic `rap`, field `name`):
 * "Registered Aboriginal Party: Eastern Maar Aboriginal Corporation", "Partly in: A (1,240 ha), B (310 ha)" (with
 * "; no RAP appointed for the other N ha — …" when some of the AOI is in none), or "No RAP appointed here — …"; then
 * "Nearest other RAP: …, 7.1 km" when another RAP is within `searchedKm` of the AOI boundary. EPSG:7855 metres.
 */
export function rapWords(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], searchedKm: number, nameField = 'name'): string[] {
  const name = (f: RefFeature): string => String(f.a?.[nameField] ?? '').trim() || 'unnamed';
  const areas = features.filter((f) => f.g?.type === 'Polygon' || f.g?.type === 'MultiPolygon');
  const inside = areaByCategory(boundary, areas, name);
  const aoiHa = insideHaByGroup(boundary, new Map([['aoi', [boundary]]])).get('aoi') ?? 0;
  const total = inside.reduce((s, r) => s + r.ha, 0);
  // Within 0.5% of the AOI counts as all of it (slivers along the outlines); RAP areas do not overlap.
  const rest = aoiHa - total > aoiHa * 0.005 ? aoiHa - total : 0;
  let first: string;
  if (!inside.length) first = `No RAP appointed here — ${NO_RAP_WORDS}`;
  else if (inside.length === 1 && !rest) first = `Registered Aboriginal Party: ${inside[0]!.category}`;
  else first = `Partly in: ${areaList(inside)}${rest ? `; no RAP appointed for the other ${haWords(rest)} — ${NO_RAP_WORDS}` : ''}`;
  const on = new Set(inside.map((r) => r.category));
  const others = areas.filter((f) => !on.has(name(f)));
  const d = distancesToAoi(boundary, others);
  let best = -1;
  d.forEach((m, i) => {
    if (m <= searchedKm * 1000 && (best < 0 || m < d[best]!)) best = i;
  });
  if (best < 0) return [first];
  const m = d[best]!;
  const where = m <= 0.5 ? 'borders the AOI' : m < 1000 ? `${Math.round(m)} m from the AOI` : kmWords(m);
  return [first, `Nearest other RAP: ${name(others[best]!)}, ${where}`];
}

/** Birds & bats: records of the concern species within reach of the AOI (spec 05: the answer in words first). */
export interface FaunaSummary {
  within: number;
  species: number;
  inside: number;
  /** Concern groups of the species within reach (rank 0 Probable, 1 Precautionary). */
  probableSpecies: number;
  precautionarySpecies: number;
  nearest: { name: string; m: number; date: string | null } | null;
}

export function faunaSummary(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], reachM: number): FaunaSummary {
  const d = distancesToAoi(boundary, features);
  const species = new Map<string, number>();
  let within = 0;
  let inside = 0;
  let best = -1;
  features.forEach((f, i) => {
    const m = d[i]!;
    if (!(m <= reachM)) return;
    within++;
    if (m === 0) inside++;
    species.set(String(f.a?.species ?? ''), Number(f.a?.rank ?? 0));
    if (best < 0 || m < d[best]! || (m === d[best]! && String(f.a?.record_date ?? '') > String(features[best]!.a?.record_date ?? ''))) best = i;
  });
  const ranks = [...species.values()];
  const b = best >= 0 ? features[best]! : null;
  return {
    within,
    species: species.size,
    inside,
    probableSpecies: ranks.filter((r) => r === 0).length,
    precautionarySpecies: ranks.filter((r) => r === 1).length,
    nearest: b ? { name: String(b.a?.comm_name || b.a?.species || 'Unnamed species'), m: d[best]!, date: (b.a?.record_date as string | null) ?? null } : null,
  };
}

/** "42 records of 6 concern species within 5 km; nearest: Little Eagle, 1.2 km (2019)" and a second line. */
export function faunaWords(s: FaunaSummary, reachM: number): string[] {
  const reach = `${n(reachM / 1000)} km`;
  if (!s.within) return [`No records of the concern species within ${reach}`, 'No record does not mean the species are absent.'];
  const near = s.nearest!;
  const where = near.m === 0 ? 'inside the AOI' : kmWords(near.m);
  const year = near.date ? ` (${near.date.slice(0, 4)})` : '';
  return [
    `${n(s.within)} record${s.within === 1 ? '' : 's'} of ${n(s.species)} concern species within ${reach}; nearest: ${near.name}, ${where}${year}`,
    `${n(s.inside)} inside the AOI · ${n(s.probableSpecies)} Probable and ${n(s.precautionarySpecies)} Precautionary concern species`,
  ];
}

// ---------------------------------------------------------------------------------------------
// Birds & bats: the species near an AOI, and the species picked to stand out on the map (owner, 22 Nov 2026).
// ---------------------------------------------------------------------------------------------
export interface FaunaSpeciesRow {
  /** The species key (scientific name, the records' `species`). */
  key: string;
  name: string;
  /** 0 = Probable concern, 1 = Precautionary concern (Gipps 2024). */
  rank: number;
  records: number;
  /** Nearest record's distance from the AOI boundary, metres (0 inside). */
  nearestM: number;
  /** Most recent record's year, when dated. */
  year: number | null;
}

/** Each species recorded within `reachM` of the AOI: Probable first, then Precautionary; most records first. */
export function faunaSpecies(boundary: Polygon | MultiPolygon, features: readonly RefFeature[], reachM: number): FaunaSpeciesRow[] {
  const d = distancesToAoi(boundary, features);
  const rows = new Map<string, FaunaSpeciesRow>();
  features.forEach((f, i) => {
    const m = d[i]!;
    if (!(m <= reachM)) return;
    const key = String(f.a?.species ?? '');
    if (!key) return;
    const year = Number(String(f.a?.record_date ?? '').slice(0, 4)) || null;
    const r = rows.get(key) ?? { key, name: String(f.a?.comm_name || key), rank: Number(f.a?.rank ?? 0), records: 0, nearestM: Infinity, year: null };
    r.records++;
    r.nearestM = Math.min(r.nearestM, m);
    if (year && (!r.year || year > r.year)) r.year = year;
    rows.set(key, r);
  });
  return [...rows.values()].sort((a, b) => a.rank - b.rank || b.records - a.records || a.name.localeCompare(b.name));
}

/** At most this many species picked at once, each in its own colour (bright, clear of the two level colours). */
export const MAX_FAUNA_PICKS = 8;
export const FAUNA_PICK_COLORS = ['#00b3ff', '#7cfc00', '#ff00ff', '#ffe600', '#00e5c4', '#8a5cff', '#ffffff', '#ff7ab6'] as const;
/** The two concern levels' colours (deep red, amber; colour-blind-safe pair) and the dark ring on bats. */
export const FAUNA_LEVEL_COLORS = { 'Probable concern': '#b2182b', 'Precautionary concern': '#f4a300' } as const;
export const FAUNA_BAT_RING = '#1b1f24';

/** `settings.fauna.highlight` as stored: species keys (strings up to 120 characters), no repeats, at most 8. */
export function normaliseFaunaHighlight(raw: unknown): string[] {
  const list = Array.isArray((raw as { highlight?: unknown } | null)?.highlight) ? ((raw as { highlight: unknown[] }).highlight) : Array.isArray(raw) ? raw : [];
  return [...new Set(list.filter((v): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 120))].slice(0, MAX_FAUNA_PICKS);
}

/** The colour of each picked species, by its place in the list. */
export const faunaPickColor = (index: number): string => FAUNA_PICK_COLORS[index % FAUNA_PICK_COLORS.length]!;

/** "3 species highlighted: A, B, C" (empty when none). */
export function highlightWords(names: readonly string[]): string {
  if (!names.length) return '';
  return `${names.length} species highlighted: ${names.join(', ')}`;
}

// ---------------------------------------------------------------------------------------------
// Birds & bats in the map legend (owner, 23 Nov 2026: "so I can scan over and see what animals are going to be a
// problem"): the species under their concern level, most records first, only those with records in the area asked.
// ---------------------------------------------------------------------------------------------
export interface FaunaLegendRow {
  key: string;
  name: string;
  rank: number;
  records: number;
  /** A bat (drawn with the dark ring on the map). */
  bat: boolean;
}

export interface FaunaLegendLevel {
  label: 'Probable concern' | 'Precautionary concern';
  color: string;
  rows: FaunaLegendRow[];
}

/** Bats by their common name ("… Bat", "… Bent-wing Bat"): the index keeps no taxon group. */
export const isBatName = (name: string): boolean => /\bbats?\b/i.test(name);

/** The two levels with their species (records above zero), most records first, then by name. */
export function faunaLegendLevels(rows: readonly { key: string; name: string; rank: number; records: number }[]): FaunaLegendLevel[] {
  const levels: FaunaLegendLevel[] = [
    { label: 'Probable concern', color: FAUNA_LEVEL_COLORS['Probable concern'], rows: [] },
    { label: 'Precautionary concern', color: FAUNA_LEVEL_COLORS['Precautionary concern'], rows: [] },
  ];
  for (const r of rows) {
    if (!(r.records > 0)) continue;
    levels[r.rank === 1 ? 1 : 0]!.rows.push({ key: r.key, name: r.name || r.key, rank: r.rank === 1 ? 1 : 0, records: r.records, bat: isBatName(r.name) });
  }
  for (const l of levels) l.rows.sort((a, b) => b.records - a.records || a.name.localeCompare(b.name));
  return levels;
}

/** "Probable concern · 7 species within 5 km"; a level with none says so (both levels always show). */
export const faunaLevelHeading = (l: FaunaLegendLevel, where = 'here'): string =>
  l.rows.length ? `${l.label} · ${n(l.rows.length)} species ${where}` : `${l.label} · none ${where}`;

/** A slide picture's share: at most `top` species per level, most records first, and how many were left out. */
export function faunaSlideLevels(levels: readonly FaunaLegendLevel[], top = 8): { label: string; color: string; rows: FaunaLegendRow[]; more: number }[] {
  return levels.filter((l) => l.rows.length).map((l) => ({ label: l.label, color: l.color, rows: l.rows.slice(0, top), more: Math.max(0, l.rows.length - top) }));
}
