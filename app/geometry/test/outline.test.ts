// The quick union tree and sweep (outlineTree.ts, outlineSweep.ts) against clipper-lib's own code: same rings, same
// first points, same tree. The shapes are strips cut from one another so that joining them splits rings many times.
import * as ClipperModule from 'clipper-lib';
import type { Paths, PolyNode } from 'clipper-lib';
import { describe, expect, it } from 'vitest';
import { Scanbeams, withQuickSweep } from '../src/outlineSweep.ts';
import { withQuickTree } from '../src/outlineTree.ts';
import { LayoutSession, deriveLayout, type LandPiece } from '../src/index.ts';

const ClipperLib = ((ClipperModule as unknown as { default?: typeof ClipperModule }).default ?? ClipperModule) as typeof ClipperModule;
const { Clipper, ClipType, PolyFillType, PolyTree, PolyType } = ClipperLib;
type AnyClipper = InstanceType<typeof Clipper>;

/** The same "random" numbers every time. */
function numbers(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Tree = [number[][], Tree[]];
const tree = (make: (c: AnyClipper) => AnyClipper, paths: Paths): Tree[] => {
  const c = make(new Clipper());
  c.AddPaths(paths, PolyType.ptSubject, true);
  const out = new PolyTree();
  c.Execute(ClipType.ctUnion, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  const read = (n: PolyNode): Tree => [n.Contour().map((p) => [p.X, p.Y]), n.Childs().map(read)];
  return out.Childs().map(read);
};
const flat = (make: (c: AnyClipper) => AnyClipper, type: number, a: Paths, b: Paths): Paths => {
  const c = make(new Clipper());
  c.AddPaths(a, PolyType.ptSubject, true);
  c.AddPaths(b, PolyType.ptClip, true);
  const out: Paths = [];
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out;
};
const plain = (c: AnyClipper): AnyClipper => c;
const quick = (c: AnyClipper): AnyClipper => withQuickTree(withQuickSweep(c));

/** Cells of a slanted or straight grid, most of them present, each its own ring: shared edges, holes and islands. */
function cells(seed: number, n: number, slant: number): Paths {
  const random = numbers(seed);
  const at = (i: number, j: number) => ({ X: i * 1000 + j * slant, Y: j * 1000 + i * slant });
  const out: Paths = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (random() < 0.35) continue;
      out.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
  }
  return out;
}
/** Triangles and quadrilaterals anywhere, overlapping. */
function scattered(seed: number, n: number, size: number): Paths {
  const random = numbers(seed);
  return Array.from({ length: n }, () => {
    const x = random() * 20_000;
    const y = random() * 20_000;
    const ring = Array.from({ length: 3 + Math.floor(random() * 2) }, () => ({
      X: Math.round(x + random() * size),
      Y: Math.round(y + random() * size),
    }));
    return Clipper.Area(ring) < 0 ? ring.reverse() : ring;
  });
}

describe('the quick union gives clipper-lib’s own answer', () => {
  it('as a tree, on grids of touching cells with holes and islands', () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (const slant of [0, 137]) {
        const paths = cells(seed, 14, slant);
        expect(tree(quick, paths)).toEqual(tree(plain, paths));
      }
    }
  });
  it('as a tree, when the output is put through the union again with other shapes', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const base = flat(plain, ClipType.ctUnion, cells(seed, 12, 0), scattered(seed, 40, 3000));
      const paths = [...base, ...cells(seed + 100, 12, 0), ...scattered(seed + 100, 60, 2000)];
      expect(tree(quick, paths)).toEqual(tree(plain, paths));
    }
  });
  it('as flat rings, for union, difference and intersection', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const a = [...cells(seed, 12, 0), ...scattered(seed, 40, 4000)];
      const b = scattered(seed + 50, 80, 3000);
      for (const type of [ClipType.ctUnion, ClipType.ctDifference, ClipType.ctIntersection]) {
        expect(flat(withQuickSweep, type, a, b)).toEqual(flat(plain, type, a, b));
      }
    }
  });
});

describe('Scanbeams', () => {
  it('gives each waiting height once, highest first, and takes one again after it was given', () => {
    const random = numbers(7);
    const beams = new Scanbeams();
    const waiting = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      if (random() < 0.6) {
        const y = Math.floor(random() * 200) - 100;
        beams.insert(y);
        waiting.add(y);
      } else {
        const top = waiting.size ? Math.max(...waiting) : undefined;
        expect(beams.pop()).toBe(top);
        if (top !== undefined) waiting.delete(top);
      }
    }
  });
});

describe('a click and a fresh build agree on a property of many parts', () => {
  it('LayoutSession gives exactly what deriveLayout gives', () => {
    const random = numbers(3);
    const size = 0.0012; // about 100 m
    const part = (i: number, j: number): number[][][] => {
      const [x, y] = [145.9 + i * size, -37.9 + j * size];
      const w = size * (0.75 + random() * 0.24); // gaps of about 1 to 25 m to the next part
      return [[[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]]];
    };
    const coordinates = Array.from({ length: 100 }, (_, k) => part(k % 10, Math.floor(k / 10)));
    const forest: LandPiece = { key: 'a', propertyPfi: 'a', whole: true, geometry: { type: 'MultiPolygon', coordinates } };
    const beside: LandPiece = { key: 'b', propertyPfi: 'b', whole: true, geometry: { type: 'Polygon', coordinates: part(10, 4) } };
    const far: LandPiece = { key: 'c', propertyPfi: 'c', whole: true, geometry: { type: 'Polygon', coordinates: part(30, 4) } };
    for (const gapJoinM of [0, 50, 120]) {
      const session = new LayoutSession({ gapJoinM });
      session.add(far);
      session.add(forest);
      expect(session.add(beside)).toEqual(deriveLayout([forest, beside, far], { gapJoinM }));
      expect(session.remove('b')).toEqual(deriveLayout([far, forest], { gapJoinM }));
    }
  });
});
