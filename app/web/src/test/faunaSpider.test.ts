import { describe, expect, it } from 'vitest';
import {
  CIRCLE_MAX,
  badgeLabel,
  concernRank,
  fanAround,
  fanOffsets,
  fanReducer,
  groupSpots,
  matchesFilter,
  speciesAtSpot,
  spotKey,
  spotSummary,
  startingAt,
  type Px,
  type SpotRecord,
} from '../reference/faunaSpider';

const dist = (a: Px, b: Px): number => Math.hypot(a.x - b.x, a.y - b.y);

function minPairDistance(points: readonly Px[]): number {
  let min = Infinity;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) min = Math.min(min, dist(points[i]!, points[j]!));
  return min;
}

const P = 'Probable concern';
const A = 'Precautionary concern';
let n = 0;
const rec = (x: number, y: number, species: string, concern: string, extra: Partial<SpotRecord> = {}): SpotRecord => ({
  x,
  y,
  id: `r${String(++n).padStart(4, '0')}`,
  species,
  name: species,
  concern,
  ...extra,
});

describe('bird and bat records sharing a spot: one numbered bird', () => {
  it('ranks Probable before Precautionary before anything else', () => {
    expect(concernRank(P)).toBe(0);
    expect(concernRank(A)).toBe(1);
    expect(concernRank(undefined)).toBe(2);
  });

  it('orders a spot’s species: picked, then concern, then most records, then name', () => {
    const records = [rec(0, 0, 'Bat', A), rec(0, 0, 'Bat', A), rec(0, 0, 'Bat', A), rec(0, 0, 'Crane', P), rec(0, 0, 'Brolga', P), rec(0, 0, 'Brolga', P), rec(0, 0, 'Avocet', P)];
    expect(speciesAtSpot(records).map((s) => [s.species, s.count])).toEqual([
      ['Brolga', 2],
      ['Avocet', 1],
      ['Crane', 1],
      ['Bat', 3],
    ]);
    // A picked species stands out, so it shows first.
    const picked = [...records, rec(0, 0, 'Owl', A, { picked: true })];
    expect(speciesAtSpot(picked)[0]!.species).toBe('Owl');
  });

  it('shows one drawing per spot: the most concerning species, with the spot’s count', () => {
    const records = [rec(100, 100, 'Bat', A), rec(100, 100, 'Bat', A), rec(100, 100, 'Brolga', P), rec(400, 400, 'Bat', A)];
    const spots = groupSpots(records, 30);
    expect(spots).toHaveLength(2);
    const big = spots.find((s) => s.members.length > 1)!;
    expect(big.members).toHaveLength(3); // badge 3
    expect(records[big.top]!.species).toBe('Brolga');
    expect(big.species.map((s) => `${s.name} ×${s.count}`)).toEqual(['Brolga ×1', 'Bat ×2']);
    expect(spots.find((s) => s.members.length === 1)!.members).toEqual([3]); // a lone record: no badge
  });

  it('groups by zoom: near points merge zoomed out and split zoomed in', () => {
    // Two survey sites 20 px apart at one zoom; 4 zoom levels further in they are 320 px apart.
    const at = (scale: number): SpotRecord[] => [rec(100, 100, 'Brolga', P), rec(100, 100, 'Bat', A), rec(100 + 20 * scale, 100, 'Bat', A)];
    n = 0;
    const out = groupSpots(at(1), 30);
    expect(out).toHaveLength(1);
    expect(out[0]!.members).toHaveLength(3);
    n = 0;
    const inside = groupSpots(at(16), 30);
    expect(inside.map((s) => s.members.length).sort()).toEqual([1, 2]);
    // The same records make the same spot key wherever they are on screen.
    n = 0;
    const a = at(1);
    n = 0;
    const b = at(1).map((r) => ({ ...r, x: r.x + 500 }));
    expect(spotKey(a, groupSpots(a, 30)[0]!.members)).toBe(spotKey(b, groupSpots(b, 30)[0]!.members));
  });

  it('keeps spots’ drawings at least one drawing apart, the most concerning record at the centre', () => {
    let seed = 7;
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const records = Array.from({ length: 3000 }, () => rec(Math.round(rand() * 1600), Math.round(rand() * 900), rand() < 0.3 ? 'Brolga' : 'Bat', rand() < 0.3 ? P : A));
    // Fast enough for a map redraw: the best of three runs, so a busy machine does not fail it.
    let spots = groupSpots(records, 30);
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      spots = groupSpots(records, 30);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(500);
    expect(spots.reduce((s, x) => s + x.members.length, 0)).toBe(records.length);
    const centres = spots.map((s) => records[s.centre]!);
    // Grid check of the closest pair over all spots (no two drawings overlap): any pair closer than 30 px shares or
    // neighbours a 30 px cell. One expect at the end, not one per pair (hundreds of thousands timed out on a busy laptop).
    const cells = new Map<string, Px[]>();
    for (const c of centres) {
      const key = `${Math.floor(c.x / 30)},${Math.floor(c.y / 30)}`;
      cells.set(key, [...(cells.get(key) ?? []), c]);
    }
    let closest = Infinity;
    for (const c of centres) {
      const cx = Math.floor(c.x / 30);
      const cy = Math.floor(c.y / 30);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const o of cells.get(`${cx + dx},${cy + dy}`) ?? []) if (o !== c) closest = Math.min(closest, dist(c, o));
    }
    expect(closest).toBeGreaterThanOrEqual(30);
    const problems: string[] = [];
    for (const s of spots) {
      const centre = records[s.centre]!;
      for (const m of s.members) {
        const r = records[m]!;
        if (!(dist(r, centre) < 30)) problems.push(`${r.id} is ${dist(r, centre)} px from its spot's centre ${centre.id}`);
        if (concernRank(centre.concern) > concernRank(r.concern)) problems.push(`${r.id} is more concerning than its spot's centre ${centre.id}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('writes the tooltip and the badge number', () => {
    expect(spotSummary([{ name: 'Brolga', count: 3 }, { name: 'Southern Bent-wing Bat', count: 2 }])).toBe('5 records: Brolga ×3, Southern Bent-wing Bat ×2');
    expect(spotSummary([{ name: 'A', count: 1 }, { name: 'B', count: 1 }, { name: 'C', count: 1 }], 2)).toBe('3 records: A, B, and 1 more species');
    expect(badgeLabel(7)).toBe('7');
    expect(badgeLabel(1200)).toBe('999+');
  });

  it('spreads on click only, one at a time; folds on a click elsewhere, Esc, another section or a zoom past the grouping', () => {
    let open = fanReducer(null, { type: 'layout', keys: ['a', 'b'] });
    expect(open).toBeNull(); // nothing spread out by itself
    open = fanReducer(open, { type: 'clickSpot', key: 'a' });
    expect(open).toBe('a');
    expect(fanReducer(open, { type: 'clickRecord' })).toBe('a'); // a spread-out bird's card
    expect(fanReducer(open, { type: 'layout', keys: ['a', 'b'] })).toBe('a'); // a pan: the same records
    expect(fanReducer(open, { type: 'layout', keys: ['a|b'] })).toBeNull(); // zoomed out: merged into a bigger spot
    expect(fanReducer(open, { type: 'clickSpot', key: 'b' })).toBe('b'); // only one at a time
    expect(fanReducer(open, { type: 'clickElsewhere' })).toBeNull();
    expect(fanReducer(open, { type: 'escape' })).toBeNull();
    expect(fanReducer(open, { type: 'context' })).toBeNull();
  });

  it('folds back on a click on the dot the legs come from (owner: "if I click the bird point ... hide the bird group again")', () => {
    const open = fanReducer(null, { type: 'clickSpot', key: 'a' });
    expect(fanReducer(open, { type: 'clickCentre' })).toBeNull();
    // Then a click on the numbered bird spreads it again.
    expect(fanReducer(fanReducer(open, { type: 'clickCentre' }), { type: 'clickSpot', key: 'a' })).toBe('a');
  });

  it('pages a spread-out record’s card through its spot from that record', () => {
    expect(startingAt(['a', 'b', 'c', 'd'], 2)).toEqual(['c', 'd', 'a', 'b']);
    expect(startingAt(['a', 'b', 'c'], 0)).toEqual(['a', 'b', 'c']);
    expect(startingAt(['a', 'b'], -1)).toEqual(['a', 'b']); // not one of them: all, in order
  });

  it('matches the legend’s hover filters on a record', () => {
    const p = { species: 'Grus rubicunda', concern: P };
    expect(matchesFilter(['==', ['get', 'species'], 'Grus rubicunda'], p)).toBe(true);
    expect(matchesFilter(['==', ['get', 'concern'], A], p)).toBe(false);
    expect(matchesFilter(['in', ['get', 'species'], ['literal', ['x', 'Grus rubicunda']]], p)).toBe(true);
    expect(matchesFilter(['all', ['==', ['get', 'concern'], P], ['!', ['==', ['get', 'species'], 'x']]], p)).toBe(true);
    expect(matchesFilter(['>', ['get', 'x'], 1], p)).toBe(false);
  });
});

describe('spreading a spot’s records out', () => {
  it('puts up to eight on one circle, evenly, the first straight up, none closer than the spacing', () => {
    for (let k = 2; k <= CIRCLE_MAX; k++) {
      const offsets = fanOffsets(k, 30);
      expect(offsets).toHaveLength(k);
      expect(minPairDistance(offsets)).toBeGreaterThanOrEqual(30 - 1e-9);
      const radii = offsets.map((o) => Math.hypot(o.x, o.y));
      for (const r of radii) expect(r).toBeCloseTo(radii[0]!);
      expect(radii[0]).toBeGreaterThanOrEqual(30);
    }
    const [first] = fanOffsets(3, 30);
    expect(first!.x).toBeCloseTo(0);
    expect(first!.y).toBeLessThan(0);
    expect(fanOffsets(0, 30)).toEqual([]);
  });

  it('puts more on a spiral with no two closer than the spacing, all clear of the spot', () => {
    for (const k of [9, 12, 25, 60, 150]) {
      const offsets = fanOffsets(k, 30);
      expect(offsets).toHaveLength(k);
      expect(minPairDistance(offsets)).toBeGreaterThanOrEqual(30);
      for (const o of offsets) expect(Math.hypot(o.x, o.y)).toBeGreaterThanOrEqual(30);
      expect(Math.max(...offsets.map((o) => Math.hypot(o.x, o.y)))).toBeLessThan(30 * (1.5 + Math.sqrt(k)));
    }
  });

  it('spreads round the numbered bird, keeps each record’s true spot, legs crossing little', () => {
    const points = [
      { x: 200, y: 200 },
      { x: 200, y: 200 },
      { x: 200, y: 200 },
      { x: 215, y: 200 },
    ];
    const centre = points[0]!;
    const placements = fanAround(points, [0, 1, 2, 3], centre, 30);
    expect(placements.map((p) => p.index).sort()).toEqual([0, 1, 2, 3]);
    for (const p of placements) expect(p.from).toEqual(points[p.index]);
    expect(minPairDistance(placements.map((p) => p.to))).toBeGreaterThanOrEqual(30 - 1e-9);
    for (const p of placements) expect(dist(p.to, centre)).toBeGreaterThanOrEqual(30 - 1e-9);
    // The record a little to the right goes on the right of the circle.
    expect(placements.find((p) => p.index === 3)!.to.x).toBeGreaterThan(centre.x);
    expect(fanAround(points, [], centre, 30)).toEqual([]);
  });

  it('lays a big survey site out without overlaps', () => {
    const points = Array.from({ length: 40 }, () => ({ x: 300, y: 300 }));
    const placements = fanAround(points, points.map((_, i) => i), points[0]!, 47);
    expect(placements).toHaveLength(40);
    expect(minPairDistance(placements.map((p) => p.to))).toBeGreaterThanOrEqual(47);
  });
});
