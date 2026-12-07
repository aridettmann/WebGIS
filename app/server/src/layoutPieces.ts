// Turns a version file's stored pieces into @webgis/geometry land pieces (docs/aoi-model.md, "Land pieces").
// Property geometry always comes from the land index; shapes carry their own geometry.
import { SplitError, splitLandPiece, type LandPiece, type MultiPolygon, type Polygon, type Position } from '@webgis/geometry';
import { RESERVE_FLAG, type LandIndex } from './landIndex.ts';

type Json = Record<string, unknown>;

export interface Resolved {
  pieces: LandPiece[];
  /** Property pfis not found in the land index. */
  missing: string[];
  /** Stored pieces of kinds this version of the app cannot turn into land yet (kept untouched in the file). */
  skippedKinds: string[];
  /** Split pieces whose cut could not be made (plain messages). */
  problems: string[];
  /**
   * Queensland reserve lots in the layout (whole, split, or part of a property): they cannot be part of an AOI
   * (owner, 7 Dec 2026, "everything except reserves"); the save is refused while any is there.
   */
  reserves: string[];
}

export function resolvePieces(stored: Json[], land: LandIndex): Resolved {
  const pfis = stored.filter((p) => p.kind === 'property' || p.kind === 'split').map((p) => String(p.pfi));
  const found = pfis.length ? land.properties(pfis) : { features: [], missing: [] };
  const geometryOf = new Map(found.features.map((f) => [f.id, f.geometry]));
  // Parts of a property (stored shapes that name their property) are checked by their property's flag too.
  const shapePfis = stored.filter((p) => p.kind === 'shape' && typeof p.pfi === 'string' && p.pfi && !geometryOf.has(p.pfi)).map((p) => String(p.pfi));
  let shapeLots: typeof found.features = [];
  try {
    shapeLots = shapePfis.length ? land.properties(shapePfis).features : [];
  } catch {
    shapeLots = []; // no land index: such shapes keep their own geometry, as before
  }
  const reserves = [...new Set([...found.features, ...shapeLots].filter((f) => f.properties.flag === RESERVE_FLAG).map((f) => f.id))];
  const pieces: LandPiece[] = [];
  const skippedKinds: string[] = [];
  const missing = [...new Set(found.missing)];
  const problems: string[] = [];
  const landOf = (pfi: string): Polygon | MultiPolygon | null => {
    const geometry = geometryOf.get(pfi);
    if (!geometry) return null;
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
      if (!missing.includes(pfi)) missing.push(pfi); // not land: treat as unknown rather than save without it
      return null;
    }
    return geometry as Polygon | MultiPolygon;
  };
  for (const p of stored) {
    if (p.kind === 'property') {
      const geometry = landOf(String(p.pfi));
      if (geometry) pieces.push({ key: String(p.pfi), geometry, propertyPfi: String(p.pfi), whole: true });
    } else if (p.kind === 'split') {
      // The property's own shape from the land index, cut along the stored line; the kept side is
      // worked out again from `keep` (never stored), with the same code the browser preview uses.
      const geometry = landOf(String(p.pfi));
      if (!geometry) continue;
      try {
        pieces.push(splitLandPiece(geometry, { pfi: String(p.pfi), line: p.line as Position[], keep: p.keep as Position }));
      } catch (error) {
        if (!(error instanceof SplitError)) throw error;
        problems.push(`Property ${String(p.pfi)}: ${error.message}`);
      }
    } else if (p.kind === 'shape') {
      const piece: LandPiece = { key: String(p.id), geometry: p.geometry as Polygon | MultiPolygon, whole: false };
      if (typeof p.pfi === 'string' && p.pfi) piece.propertyPfi = p.pfi;
      pieces.push(piece);
    } else skippedKinds.push(String(p.kind));
  }
  return { pieces, missing, skippedKinds, problems, reserves };
}
