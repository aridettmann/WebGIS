// Layout section colours (owner, 30 Nov 2026): properties side by side came out in near-identical greens. Neighbours
// (touching or within 20 m, measured in metres) now never share a colour, and the colours stay put between openings.
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { landCollection } from '../aoi/aoiMap';
import { NEIGHBOUR_GAP_M, PROPERTY_COLOURS, colourGraph, deltaE, lab, neighbourLists, propertyColours } from '../aoi/propertyColours';
import type { LandCollection, VersionFile } from '../aoi/types';

/** A square in metres (EPSG:7855, near Ballarat), as lon/lat. */
const box = (x: number, y: number, w: number, h = w): Polygon => {
  const [x0, y0] = [700_000 + x, 5_830_000 + y];
  return { type: 'Polygon', coordinates: [[fromMga(x0, y0), fromMga(x0 + w, y0), fromMga(x0 + w, y0 + h), fromMga(x0, y0 + h), fromMga(x0, y0)]] };
};

/** A rows × cols block of 400 m properties side by side, keyed like PFIs. */
const grid = (rows: number, cols: number): { key: string; geometry: Polygon }[] =>
  Array.from({ length: rows * cols }, (_, i) => ({ key: String(5_000_000 + i * 37), geometry: box((i % cols) * 400, Math.floor(i / cols) * 400, 400) }));

const chroma = (hex: string): number => Math.hypot(lab(hex)[1], lab(hex)[2]);

describe('property colour palette', () => {
  it('has ten strong colours, every pair clearly different', () => {
    expect(new Set(PROPERTY_COLOURS).size).toBe(10);
    for (const c of PROPERTY_COLOURS) expect(chroma(c)).toBeGreaterThan(25);
    for (const a of PROPERTY_COLOURS) for (const b of PROPERTY_COLOURS) if (a !== b) expect(deltaE(a, b)).toBeGreaterThan(25);
  });
  it("stays clear of the map's hover yellow, identify cyan, editor magenta and problem reds", () => {
    for (const reserved of ['#ffd400', '#00b3ff', '#ff3df5', '#e00000', '#d62728']) for (const c of PROPERTY_COLOURS) expect(deltaE(c, reserved)).toBeGreaterThan(30);
  });
});

describe('neighbouring properties', () => {
  const pairs = (geoms: Polygon[]): number[][] => neighbourLists(geoms);
  it('counts a shared edge, a shared corner, a small gap and one inside another; not a gap over 20 m', () => {
    expect(NEIGHBOUR_GAP_M).toBe(20);
    expect(pairs([box(0, 0, 100), box(100, 0, 100)])).toEqual([[1], [0]]); // shared edge
    expect(pairs([box(0, 0, 100), box(100, 100, 100)])).toEqual([[1], [0]]); // corner
    expect(pairs([box(0, 0, 100), box(115, 0, 100)])).toEqual([[1], [0]]); // 15 m road between
    expect(pairs([box(0, 0, 100), box(130, 0, 100)])).toEqual([[], []]); // 30 m apart
    expect(pairs([box(0, 0, 1000), box(400, 400, 50)])).toEqual([[1], [0]]); // a house lot inside a farm
    expect(pairs([box(0, 0, 100), box(0, 0, 100)])).toEqual([[1], [0]]); // the same land twice
  });
});

describe('Layout colours', () => {
  it('gives every pair of neighbours different, well-separated colours', () => {
    const items = grid(6, 6);
    const colours = propertyColours(items);
    const near = neighbourLists(items.map((x) => x.geometry));
    expect(near[7]!.length).toBe(8); // inner squares touch eight others (edges and corners)
    near.forEach((list, i) => list.forEach((j) => expect(deltaE(colours[i]!, colours[j]!)).toBeGreaterThan(25)));
    expect(new Set(colours).size).toBeGreaterThan(4);
  });

  it('opens in the same colours every time, whatever order the properties come in', () => {
    const items = grid(5, 5);
    const once = propertyColours(items);
    expect(propertyColours(items)).toEqual(once);
    const reversed = propertyColours([...items].reverse()).reverse();
    expect(reversed).toEqual(once);
  });

  it('changes few other colours when a property is added or removed', () => {
    const items = grid(5, 5);
    const before = propertyColours(items);
    const added = propertyColours([...items, { key: '6000001', geometry: box(2000, 800, 400) }]); // east edge, beside two
    const changed = before.filter((c, i) => added[i] !== c).length;
    expect(changed).toBeLessThanOrEqual(2);
    const removed = propertyColours(items.filter((_, i) => i !== 12)); // the middle one
    const changedR = before.filter((_, i) => i !== 12).filter((c, k) => removed[k] !== c).length;
    expect(changedR).toBeLessThanOrEqual(2);
  });

  it('shares a colour only when a property has more neighbours than there are colours', () => {
    // A hub touching twelve others: ten colours cannot all differ, but the hub never matches more than it must.
    const ring = Array.from({ length: 12 }, (_, i) => [i]);
    const keys = ['hub', ...ring.map((_, i) => `n${i}`)];
    const nb = [ring.map((_, i) => i + 1), ...ring.map(() => [0])];
    const colours = colourGraph(keys, nb);
    expect(colours.slice(1).filter((c) => c === colours[0]).length).toBe(0); // the hub goes first (largest degree)
  });

  it('colours the open AOI on the map so touching properties differ (and reuses the work while nothing changed)', () => {
    const version: VersionFile = {
      version: 3,
      savedAt: 'x',
      savedBy: 'y',
      label: 'Layout edit',
      pieces: [
        { kind: 'property', pfi: '1' },
        { kind: 'property', pfi: '2' },
        { kind: 'property', pfi: '3' },
        { kind: 'shape', id: 's1', geometry: box(1200, 0, 300), origin: 'drawn' },
      ],
      derived: { boundary: box(0, 0, 1500, 400) },
    } as VersionFile;
    const land: LandCollection = {
      type: 'FeatureCollection',
      features: ['1', '2', '3'].map((pfi, i) => ({ type: 'Feature', id: pfi, properties: { pfi }, geometry: box(i * 400, 0, 400) })),
      missing: [],
    };
    const fc = landCollection(version, land);
    const colours = fc.features.filter((f) => f.properties!.kind === 'land').map((f) => String(f.properties!.color));
    expect(colours).toHaveLength(4);
    for (let i = 0; i + 1 < colours.length; i++) expect(colours[i]).not.toBe(colours[i + 1]);
    expect(landCollection(version, land)).toBe(fc);
  });
});
