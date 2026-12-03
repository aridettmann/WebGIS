// Keeps the browser's layout preview equal to the draft's land, one cheap step per click.
// The maths is @webgis/geometry's LayoutSession (see engine.ts); this file only decides what to add or remove.
import type { MultiPolygon, Polygon } from 'geojson';
import type { Piece } from '../aoi/types';
import { isSplit, pieceKey } from './draft';

/** Same shapes as @webgis/geometry (docs/aoi-model.md, "Phase 2 contract"). */
export interface LandPiece {
  key: string;
  geometry: Polygon | MultiPolygon;
  propertyPfi?: string;
  whole: boolean;
}

export interface PreviewDerived {
  boundary: MultiPolygon | null;
  bridges: MultiPolygon | null;
  areaHa: number;
  propertyCount: number;
  hasOtherLand: boolean;
  /** Pieces whose own shape was invalid and was repaired on a copy, with the area change (m²). */
  repaired?: { key: string; areaChangeM2: number }[];
}

export interface LayoutEngine {
  set(pieces: LandPiece[]): PreviewDerived;
  add(piece: LandPiece): PreviewDerived;
  remove(key: string): PreviewDerived;
}

const isArea = (g: unknown): g is Polygon | MultiPolygon =>
  !!g && typeof g === 'object' && ((g as Polygon).type === 'Polygon' || (g as MultiPolygon).type === 'MultiPolygon');

/**
 * The draft's pieces that can be drawn now: properties whose shape has arrived, stored shapes, and split
 * properties whose kept side has been worked out (`splitShapes`, by piece key).
 * Kinds this build cannot draw (parcels, …) are left out of the preview but kept in the draft.
 */
export function landPieces(
  pieces: Piece[],
  shapes: ReadonlyMap<string, Polygon | MultiPolygon>,
  splitShapes: Readonly<Record<string, MultiPolygon>> = {},
): LandPiece[] {
  const out: LandPiece[] = [];
  pieces.forEach((piece, i) => {
    const key = pieceKey(piece, i);
    if (piece.kind === 'property' && typeof piece.pfi === 'string') {
      const geometry = shapes.get(piece.pfi);
      if (geometry) out.push({ key, geometry, propertyPfi: piece.pfi, whole: true });
    } else if (piece.kind === 'shape' && isArea(piece.geometry)) {
      out.push({
        key,
        geometry: piece.geometry,
        ...(typeof piece.pfi === 'string' ? { propertyPfi: piece.pfi } : {}),
        whole: false,
      });
    } else if (isSplit(piece)) {
      const geometry = splitShapes[key];
      if (geometry) out.push({ key, geometry, propertyPfi: piece.pfi, whole: false });
    }
  });
  return out;
}

export interface Timing {
  op: 'set' | 'add' | 'remove';
  ms: number;
  pieces: number;
}

/** Wraps one LayoutSession: `update` brings it to exactly the wanted pieces, whatever happened before. */
export class Preview {
  private readonly engine: LayoutEngine;
  private readonly inEngine = new Set<string>();
  private derived: PreviewDerived | null = null;
  private readonly now: () => number;
  readonly timings: Timing[] = [];

  constructor(engine: LayoutEngine, now: () => number = () => performance.now()) {
    this.engine = engine;
    this.now = now;
  }

  private timed(op: Timing['op'], run: () => PreviewDerived): PreviewDerived {
    const start = this.now();
    const result = run();
    this.timings.push({ op, ms: this.now() - start, pieces: this.inEngine.size });
    if (this.timings.length > 200) this.timings.shift();
    return result;
  }

  /**
   * The preview for `wanted`; only the difference from the last call is recalculated.
   * If the geometry fails, the error is passed on and the next call starts again with a full calculation.
   */
  update(wanted: LandPiece[]): PreviewDerived {
    try {
      return this.step(wanted);
    } catch (error) {
      this.derived = null;
      this.inEngine.clear();
      throw error;
    }
  }

  private step(wanted: LandPiece[]): PreviewDerived {
    const want = new Map(wanted.map((p) => [p.key, p]));
    if (this.derived === null) {
      // First call: one full calculation.
      want.forEach((_, key) => this.inEngine.add(key));
      this.derived = this.timed('set', () => this.engine.set([...want.values()]));
      return this.derived;
    }
    for (const key of [...this.inEngine]) {
      if (want.has(key)) continue;
      this.inEngine.delete(key);
      this.derived = this.timed('remove', () => this.engine.remove(key));
    }
    for (const [key, piece] of want) {
      if (this.inEngine.has(key)) continue;
      this.inEngine.add(key);
      this.derived = this.timed('add', () => this.engine.add(piece));
    }
    return this.derived;
  }
}
