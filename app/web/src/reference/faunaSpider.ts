// Bird and bat records that share a spot on screen show as one numbered bird (owner, 30 Nov 2026: the always-on fans
// were "a bit of a mess" where many birds share a point; agreed design "Yes, build it"). Records at the same place, or
// closer than one drawing at the current zoom, are one spot: one drawing (the most concerning species there), a small
// number badge with the count, a tooltip listing the species, and a click spreads the records out round it with thin
// legs (one spread at a time; a click on the dot the legs come from, a click elsewhere, Esc, a zoom past the grouping or
// another AOI / section folds it back: owner, 30 Nov 2026, "if I click the bird point then can you hide the bird group
// again").
// Pure screen maths here (grouping, which species shows, placement, the spread's open / closed state; tested); the map
// part is reference/faunaSpiderMap.ts.

export interface Px {
  x: number;
  y: number;
}

/** A record on screen with what decides which species a spot shows. */
export interface SpotRecord extends Px {
  /** Stable record id (order, and the spot's key). */
  id: string;
  /** Species key (scientific name). */
  species: string;
  /** Name shown (common name). */
  name: string;
  /** Concern level ('Probable concern', 'Precautionary concern'). */
  concern: unknown;
  /** A species picked in the open AOI (it stands out, so it shows first). */
  picked?: boolean;
}

/** Probable (red) before Precautionary (amber) before anything else. */
export function concernRank(concern: unknown): number {
  const c = String(concern ?? '').toLowerCase();
  return c.startsWith('probable') ? 0 : c.startsWith('precaution') ? 1 : 2;
}

export interface SpeciesCount {
  species: string;
  name: string;
  count: number;
  rank: number;
  picked: boolean;
}

/** The species among some records, most concerning first: picked, then Probable before Precautionary, then most records, then name. */
export function speciesAtSpot(records: readonly SpotRecord[]): SpeciesCount[] {
  const by = new Map<string, SpeciesCount>();
  for (const r of records) {
    const s = by.get(r.species);
    if (s) s.count++;
    else by.set(r.species, { species: r.species, name: r.name || r.species, count: 1, rank: concernRank(r.concern), picked: !!r.picked });
  }
  return [...by.values()].sort((a, b) => Number(b.picked) - Number(a.picked) || a.rank - b.rank || b.count - a.count || a.name.localeCompare(b.name) || a.species.localeCompare(b.species));
}

export interface Spot {
  /** The record whose place the spot's drawing takes (index in the input). */
  centre: number;
  /** All the spot's records (indices; the centre first). */
  members: number[];
  /** Its species, most concerning first (the first is drawn). */
  species: SpeciesCount[];
  /** The record drawn: the first of the top species (index in the input). */
  top: number;
}

/**
 * Records into spots: the most concerning record not yet in a spot (picked, then concern level, then id) takes every
 * other free record closer than `dist` pixels, and so on. Spots' centres are therefore at least `dist` apart, so their
 * drawings never overlap; a lone record is a spot of one. Spots in that order.
 */
export function groupSpots(records: readonly SpotRecord[], dist: number): Spot[] {
  const order = records.map((_, i) => i).sort((a, b) => {
    const ra = records[a]!;
    const rb = records[b]!;
    return Number(!!rb.picked) - Number(!!ra.picked) || concernRank(ra.concern) - concernRank(rb.concern) || (ra.id < rb.id ? -1 : ra.id > rb.id ? 1 : a - b);
  });
  const rankOf = new Int32Array(records.length);
  order.forEach((i, k) => (rankOf[i] = k));
  // Grid of `dist`-sized cells: a record is compared with its own and the neighbouring cells only.
  const cells = new Map<string, number[]>();
  const cellOf = (p: Px): [number, number] => [Math.floor(p.x / dist), Math.floor(p.y / dist)];
  records.forEach((p, i) => {
    const [cx, cy] = cellOf(p);
    const key = `${cx},${cy}`;
    const list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  });
  const taken = new Uint8Array(records.length);
  const d2 = dist * dist;
  const spots: Spot[] = [];
  for (const i of order) {
    if (taken[i]) continue;
    taken[i] = 1;
    const p = records[i]!;
    const [cx, cy] = cellOf(p);
    const near: number[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (taken[j]) continue;
          const q = records[j]!;
          if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 < d2) near.push(j);
        }
      }
    }
    near.sort((a, b) => rankOf[a]! - rankOf[b]!);
    for (const j of near) taken[j] = 1;
    const members = [i, ...near];
    const species = speciesAtSpot(members.map((k) => records[k]!));
    const top = members.find((k) => records[k]!.species === species[0]!.species) ?? i;
    spots.push({ centre: i, members, species, top });
  }
  return spots;
}

/** A spot's key: its records' ids, sorted (the same records at another zoom or after a pan are the same spot). */
export function spotKey(records: readonly SpotRecord[], members: readonly number[]): string {
  return members
    .map((i) => records[i]!.id)
    .sort()
    .join('|');
}

/** The tooltip line of a numbered bird, e.g. "5 records: Brolga ×3, Southern Bent-wing Bat ×2". */
export function spotSummary(species: readonly Pick<SpeciesCount, 'name' | 'count'>[], max = 6): string {
  const total = species.reduce((s, x) => s + x.count, 0);
  const shown = species.slice(0, max).map((s) => (s.count > 1 ? `${s.name} ×${s.count}` : s.name));
  const more = species.length - shown.length;
  return `${total} record${total === 1 ? '' : 's'}: ${shown.join(', ')}${more > 0 ? `, and ${more} more species` : ''}`;
}

/** The number on a numbered bird's badge. */
export const badgeLabel = (count: number): string => (count > 999 ? '999+' : String(count));

/** Up to this many records go on one circle; more go on a spiral. */
export const CIRCLE_MAX = 8;

/**
 * Offsets (pixels, from the shared spot) for `n` items at least `spacing` apart and at least `spacing` from the spot:
 * evenly round one circle up to CIRCLE_MAX, else along a spiral whose turns are `spacing` apart. The first item sits
 * straight up (screen y grows down), then clockwise.
 */
export function fanOffsets(n: number, spacing: number): Px[] {
  if (n <= 0) return [];
  if (n <= CIRCLE_MAX) {
    // Neighbours on the circle are 2 r sin(pi / n) apart.
    const r = n === 1 ? spacing : Math.max(spacing, spacing / (2 * Math.sin(Math.PI / n)));
    return Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      return { x: r * Math.cos(a), y: r * Math.sin(a) };
    });
  }
  // Archimedean spiral r = r0 + b a, turns `gap` apart; consecutive items `step` apart along it.
  const gap = spacing * 1.05;
  const step = spacing * 1.1;
  const b = gap / (2 * Math.PI);
  const r0 = spacing * 1.2;
  const out: Px[] = [];
  let a = 0;
  for (let i = 0; i < n; i++) {
    const r = r0 + b * a;
    const t = a - Math.PI / 2;
    out.push({ x: r * Math.cos(t), y: r * Math.sin(t) });
    // Arc length r da ~ step (the chord is a little shorter: step carries the margin).
    a += step / Math.hypot(r, b);
  }
  return out;
}

export interface Placement {
  /** Index of the record in the input. */
  index: number;
  /** Where the record really is (pixels). */
  from: Px;
  /** Where its drawing goes while spread out (pixels). */
  to: Px;
}

/**
 * A spot's records spread out round `centre`. A record off the centre takes the free slot nearest its own direction
 * (so its leg is short and legs cross little); the records at the centre itself fill the other slots in order.
 */
export function fanAround(points: readonly Px[], members: readonly number[], centre: Px, spacing: number): Placement[] {
  const offsets = fanOffsets(members.length, spacing);
  const free = offsets.map((_, k) => k);
  const slot = new Map<number, number>();
  const angleOf = (dx: number, dy: number): number => Math.atan2(dy, dx);
  const turn = (a: number, b: number): number => {
    const d = Math.abs(a - b) % (2 * Math.PI);
    return d > Math.PI ? 2 * Math.PI - d : d;
  };
  const off = members.filter((i) => Math.hypot(points[i]!.x - centre.x, points[i]!.y - centre.y) >= 0.5);
  // Farthest first: they would have the longest legs.
  off.sort((a, b) => Math.hypot(points[b]!.x - centre.x, points[b]!.y - centre.y) - Math.hypot(points[a]!.x - centre.x, points[a]!.y - centre.y) || a - b);
  for (const i of off) {
    const a = angleOf(points[i]!.x - centre.x, points[i]!.y - centre.y);
    let best = 0;
    for (let k = 1; k < free.length; k++) {
      const o = offsets[free[k]!]!;
      const b = offsets[free[best]!]!;
      if (turn(angleOf(o.x, o.y), a) < turn(angleOf(b.x, b.y), a)) best = k;
    }
    slot.set(i, free.splice(best, 1)[0]!);
  }
  for (const i of members) if (!slot.has(i)) slot.set(i, free.shift()!);
  return members.map((index) => {
    const o = offsets[slot.get(index)!]!;
    return { index, from: points[index]!, to: { x: centre.x + o.x, y: centre.y + o.y } };
  });
}

/** What opens or folds the one spread-out spot. */
export type FanEvent =
  | { type: 'clickSpot'; key: string }
  | { type: 'clickRecord' }
  | { type: 'clickCentre' }
  | { type: 'clickElsewhere' }
  | { type: 'escape' }
  | { type: 'context' }
  | { type: 'layout'; keys: readonly string[] };

/**
 * The key of the spot spread out after `event` (null: none). A numbered bird's click spreads it (and folds any other);
 * a click on a spread-out record keeps it; a click on a dot the legs come from, a click elsewhere, Esc, another AOI or
 * section fold it; a new layout keeps
 * it only while the very same records still make one spot (zooming out merges it into a bigger one, zooming in splits it).
 */
export function fanReducer(open: string | null, event: FanEvent): string | null {
  switch (event.type) {
    case 'clickSpot':
      return event.key;
    case 'clickRecord':
      return open;
    case 'clickCentre':
      return null;
    case 'layout':
      return open !== null && event.keys.includes(open) ? open : null;
    default:
      return null;
  }
}

/**
 * A spread-out record's card pages through its whole spot (Previous / Next, "1 of N here"), starting at the record
 * clicked: the spot's records from `at` on, then those before it. All of them when `at` is not one of them.
 */
export function startingAt<T>(list: readonly T[], at: number): T[] {
  return at > 0 && at < list.length ? [...list.slice(at), ...list.slice(0, at)] : [...list];
}

/**
 * Whether a record's properties pass a simple map filter expression (the legend's hover filters: ==, !=, in with a
 * literal list, all, any, !). Anything else counts as no match.
 */
export function matchesFilter(filter: unknown, props: Record<string, unknown>): boolean {
  if (!Array.isArray(filter)) return false;
  const value = (e: unknown): unknown => {
    if (Array.isArray(e) && e[0] === 'get' && typeof e[1] === 'string') return props[e[1]];
    if (Array.isArray(e) && e[0] === 'literal') return e[1];
    return e;
  };
  const [op, a, b] = filter as [unknown, unknown, unknown];
  switch (op) {
    case '==':
      return value(a) === value(b);
    case '!=':
      return value(a) !== value(b);
    case 'in': {
      const list = value(b);
      return Array.isArray(list) ? list.includes(value(a)) : typeof list === 'string' ? list.includes(String(value(a))) : false;
    }
    case 'all':
      return filter.slice(1).every((f) => matchesFilter(f, props));
    case 'any':
      return filter.slice(1).some((f) => matchesFilter(f, props));
    case '!':
      return !matchesFilter(a, props);
    default:
      return false;
  }
}
