// Checks what the browser sends when saving a layout or a draft (docs/aoi-model.md, "Saving" and "Draft").
// Every message is plain English so the panel can show it as-is.
import { APP_AREA, OUTSIDE_AREA } from './area.ts';
import { MAX_DRAWN_POINTS, checkDrawnGeometry, checkSplitLine } from '@webgis/geometry/drawing';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';

type Json = Record<string, unknown>;

export const MAX_PIECES = 5000;
const MAX_VERTICES_PER_SHAPE = 250_000;
const PFI = /^[0-9A-Za-z_-]{1,40}$/;
const KIND = /^[a-z][a-z0-9-]{0,40}$/;
const SHAPE_ORIGINS = new Set(['drawn', 'legacy-property', 'legacy-residual', 'parcels', 'cut']);
/** The app's area (area.ts; lon/lat). Anything outside is a mistake, not land. */
const LON = [APP_AREA.west, APP_AREA.east] as const;
const LAT = [APP_AREA.south, APP_AREA.north] as const;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function cleanName(value: unknown, what = 'name'): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw badRequest(`Please enter a ${what}.`);
  if (name.length > 120) throw badRequest(`That ${what} is too long (120 characters at most).`);
  return name;
}

function checkRing(ring: unknown, where: string): number {
  if (!Array.isArray(ring) || ring.length < 4) throw badRequest(`${where}: each ring needs at least four points.`);
  for (const p of ring) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw badRequest(`${where}: a coordinate is not a pair of numbers.`);
    }
    if (p[0] < LON[0] || p[0] > LON[1] || p[1] < LAT[0] || p[1] > LAT[1]) {
      throw badRequest(`${where}: a point lies ${OUTSIDE_AREA} (coordinates must be longitude, latitude).`);
    }
  }
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) throw badRequest(`${where}: each ring must end where it starts.`);
  return ring.length;
}

function checkPosition(p: unknown, where: string): void {
  if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
    throw badRequest(`${where}: a coordinate is not a pair of numbers.`);
  }
  if (p[0] < LON[0] || p[0] > LON[1] || p[1] < LAT[0] || p[1] > LAT[1]) {
    throw badRequest(`${where}: a point lies ${OUTSIDE_AREA} (coordinates must be longitude, latitude).`);
  }
}

function checkPolygonal(geometry: unknown, where: string): void {
  if (!isObject(geometry)) throw badRequest(`${where} has no geometry.`);
  let polygons: unknown[];
  if (geometry.type === 'Polygon') polygons = [geometry.coordinates];
  else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) polygons = geometry.coordinates;
  else throw badRequest(`${where} must be a Polygon or MultiPolygon.`);
  if (polygons.length === 0) throw badRequest(`${where} has no polygons.`);
  let vertices = 0;
  for (const rings of polygons) {
    if (!Array.isArray(rings) || rings.length === 0) throw badRequest(`${where}: a polygon has no rings.`);
    for (const ring of rings) vertices += checkRing(ring, where);
  }
  if (vertices > MAX_VERTICES_PER_SHAPE) throw badRequest(`${where} has too many points (${MAX_VERTICES_PER_SHAPE.toLocaleString('en-AU')} at most).`);
}

/**
 * Validates stored pieces. Property and shape pieces are checked fully; pieces of other kinds (later
 * slices, or newer versions of the app) are kept exactly as sent, as long as they are small JSON objects.
 */
export function checkPieces(value: unknown): Json[] {
  if (!Array.isArray(value)) throw badRequest('“pieces” must be a list.');
  if (value.length > MAX_PIECES) throw badRequest(`A layout can have at most ${MAX_PIECES} pieces.`);
  const keys = new Set<string>();
  const claim = (key: string, what: string): void => {
    if (keys.has(key)) throw badRequest(`${what} is in the layout twice.`);
    keys.add(key);
  };
  value.forEach((piece, i) => {
    const where = `Piece ${i + 1}`;
    if (!isObject(piece) || typeof piece.kind !== 'string' || !KIND.test(piece.kind)) throw badRequest(`${where} has no valid “kind”.`);
    if (piece.kind === 'property') {
      if (typeof piece.pfi !== 'string' || !PFI.test(piece.pfi)) throw badRequest(`${where}: the property id (PFI) is missing or not valid.`);
      claim(piece.pfi, `Property ${piece.pfi}`);
    } else if (piece.kind === 'shape') {
      if (typeof piece.id !== 'string' || !ID_PATTERN.test(piece.id)) throw badRequest(`${where}: a shape needs an id of lowercase letters, digits and dashes.`);
      claim(piece.id, `Shape ${piece.id}`);
      if (typeof piece.origin !== 'string' || !SHAPE_ORIGINS.has(piece.origin)) throw badRequest(`${where}: a shape’s origin must be drawn, parcels, cut, legacy-property or legacy-residual.`);
      if (piece.pfi !== undefined && (typeof piece.pfi !== 'string' || !PFI.test(piece.pfi))) throw badRequest(`${where}: the shape’s PFI is not valid.`);
      if (piece.note !== undefined && (typeof piece.note !== 'string' || piece.note.length > 1000)) throw badRequest(`${where}: the note must be text of 1,000 characters at most.`);
      checkPolygonal(piece.geometry, where);
      if (piece.origin === 'parcels') {
        // "Use part of a property": some parcels of one property (their union is the geometry).
        if (typeof piece.pfi !== 'string') throw badRequest(`${where}: part of a property needs the property's PFI.`);
        claim(piece.pfi, `Property ${piece.pfi}`);
        const ids = piece.parcelPfis;
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((x) => typeof x !== 'string' || !PFI.test(x))) {
          throw badRequest(`${where}: part of a property needs its list of parcel ids.`);
        }
      }
      if (piece.origin === 'cut') {
        // A part of a property that was split again: the side kept is its geometry.
        if (typeof piece.pfi !== 'string') throw badRequest(`${where}: part of a property needs the property's PFI.`);
        claim(piece.pfi, `Property ${piece.pfi}`);
      }
      if (piece.origin === 'drawn') {
        const problem = checkDrawnGeometry(piece.geometry as { type: string; coordinates: unknown });
        if (problem) throw badRequest(`${where}: ${problem}`);
      }
    } else if (piece.kind === 'split') {
      // A property cut along a line, keeping the side the point `keep` lies on (docs/aoi-model.md).
      if (typeof piece.pfi !== 'string' || !PFI.test(piece.pfi)) throw badRequest(`${where}: the property id (PFI) is missing or not valid.`);
      claim(piece.pfi, `Property ${piece.pfi}`);
      if (!Array.isArray(piece.line) || piece.line.length < 2 || piece.line.length > MAX_DRAWN_POINTS) {
        throw badRequest(`${where}: the cut line needs between 2 and ${MAX_DRAWN_POINTS.toLocaleString('en-AU')} points.`);
      }
      for (const p of piece.line) checkPosition(p, where);
      const lineProblem = checkSplitLine(piece.line as number[][]);
      if (lineProblem) throw badRequest(`${where}: ${lineProblem}`);
      checkPosition(piece.keep, `${where} (side to keep)`);
      if (piece.note !== undefined && (typeof piece.note !== 'string' || piece.note.length > 1000)) throw badRequest(`${where}: the note must be text of 1,000 characters at most.`);
    } else if (JSON.stringify(piece).length > 5_000_000) {
      throw badRequest(`${where} is too large.`);
    }
  });
  return value as Json[];
}

export interface CheckedSettings extends Json {
  gapJoinM: number;
}

/** Settings sent with a save, laid over the settings already in use (unknown fields are kept). */
export function checkSettings(value: unknown, current: Json): CheckedSettings {
  if (value !== undefined && !isObject(value)) throw badRequest('“settings” must be an object.');
  const merged: Json = { ...current, ...(value ?? {}) };
  const g = merged.gapJoinM;
  if (typeof g !== 'number' || !Number.isFinite(g) || g < 0 || g > 1000) throw badRequest('The gap-join distance must be a number of metres from 0 to 1,000.');
  if (merged.setbacks !== undefined) {
    if (!isObject(merged.setbacks)) throw badRequest('“setbacks” must be an object.');
    for (const [k, v] of Object.entries(merged.setbacks)) {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100_000) throw badRequest(`Setback “${k}” must be a number of metres from 0 to 100,000.`);
    }
  }
  return merged as CheckedSettings;
}

export function checkLabel(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || value.trim().length === 0) throw badRequest('The label must be text.');
  if (value.trim().length > 120) throw badRequest('The label is too long (120 characters at most).');
  return value.trim();
}

export function checkVersionNumber(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw badRequest(`${what} must be a version number (1 or more).`);
  return value;
}

export function checkVariationRef(value: unknown): { variationId: string; version: number } {
  if (!isObject(value)) throw badRequest('“basedOn” must say which variation and version this starts from.');
  if (typeof value.variationId !== 'string' || !ID_PATTERN.test(value.variationId)) throw badRequest('“basedOn.variationId” is not a valid id.');
  return { variationId: value.variationId, version: checkVersionNumber(value.version, '“basedOn.version”') };
}

/** The one local draft (docs/aoi-model.md, "Draft"). Unknown fields are kept. */
export function checkDraft(value: unknown): Json {
  if (!isObject(value)) throw badRequest('Expected a JSON object.');
  const draft: Json = { ...value };
  if (draft.schema !== undefined && draft.schema !== 1) throw badRequest('This draft was made by a newer version of the app.');
  draft.schema = 1;
  if (draft.mode !== 'create' && draft.mode !== 'edit') throw badRequest('A draft’s mode must be “create” or “edit”.');
  if (draft.name !== undefined && (typeof draft.name !== 'string' || draft.name.length > 120)) throw badRequest('The draft’s name must be text of 120 characters at most.');
  for (const key of ['aoiId', 'variationId'] as const) {
    const v = draft[key];
    if (v !== undefined && v !== null && (typeof v !== 'string' || !ID_PATTERN.test(v))) throw badRequest(`The draft’s ${key} is not a valid id.`);
  }
  if (draft.mode === 'edit' && (typeof draft.aoiId !== 'string' || typeof draft.variationId !== 'string')) {
    throw badRequest('An edit draft must say which AOI and variation it edits.');
  }
  const b = draft.basedOn;
  if (b !== undefined && b !== null && !(typeof b === 'number' && Number.isInteger(b) && b >= 1) && !isObject(b)) {
    throw badRequest('The draft’s “basedOn” must be a version number.');
  }
  draft.settings = checkSettings(draft.settings, { gapJoinM: 50 });
  draft.pieces = checkPieces(draft.pieces ?? []);
  if (draft.undo !== undefined && !Array.isArray(draft.undo)) throw badRequest('The draft’s undo list must be a list.');
  if (draft.updatedAt !== undefined && typeof draft.updatedAt !== 'string') throw badRequest('“updatedAt” must be a date string.');
  draft.updatedAt = new Date().toISOString();
  return draft;
}

export const conflict = (code: string, message: string, extra?: Json): ApiError => new ApiError(409, code, message, extra);
