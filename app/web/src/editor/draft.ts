// The layout draft (docs/aoi-model.md, "Draft") and the pure rules for clicking and undoing.
// No React, no map, no server: every function returns a new draft.
import { checkAoiType, type AoiType } from '@webgis/geometry/aoiType';
import { splitPieceKey } from '@webgis/geometry/drawing';
import type { Piece } from '../aoi/types';

export type Position = number[];

export type DraftMode = 'create' | 'edit';

/** One click, as it can be reversed: pieces it added (by key) and pieces it removed (with their place). */
export interface UndoStep {
  added: string[];
  removed: { piece: Piece; index: number }[];
}

export interface Draft {
  schema: 1;
  mode: DraftMode;
  name: string;
  aoiId: string | null;
  variationId: string | null;
  /** The version the edit started from (edit only). */
  basedOn: number | null;
  settings: { gapJoinM: number };
  pieces: Piece[];
  undo: UndoStep[];
  updatedAt: string;
  /** Create only: Wind, Solar or Battery and hybrids, chosen in the Create AOI box (absent = Wind). */
  aoiType?: AoiType;
}

export const DEFAULT_GAP_JOIN_M = 50;
/** The most the server takes (layoutInput.ts). */
export const MAX_GAP_JOIN_M = 1000;

export function newDraft(
  mode: DraftMode,
  name: string,
  from: { aoiId?: string; variationId?: string; basedOn?: number; gapJoinM?: number; pieces?: Piece[]; aoiType?: AoiType } = {},
): Draft {
  return {
    ...(from.aoiType ? { aoiType: from.aoiType } : {}),
    schema: 1,
    mode,
    name,
    aoiId: from.aoiId ?? null,
    variationId: from.variationId ?? null,
    basedOn: from.basedOn ?? null,
    settings: { gapJoinM: from.gapJoinM ?? DEFAULT_GAP_JOIN_M },
    pieces: from.pieces ?? [],
    undo: [],
    updatedAt: new Date().toISOString(),
  };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * Stable key of a piece within a layout: the PFI of a whole property, the id of a stored shape, and for a
 * split property its PFI plus a fingerprint of the cut (the same key @webgis/geometry gives its land).
 */
export function pieceKey(piece: Piece, index = 0): string {
  if (piece.kind === 'property') return str(piece.pfi) ?? `property:${index}`;
  if (piece.kind === 'shape') return str(piece.id) ?? `shape:${index}`;
  if (isSplit(piece)) return splitPieceKey(piece.pfi, piece.line, piece.keep);
  const p = piece as Record<string, unknown>;
  return `${piece.kind}:${str(p.parcelPfi) ?? str(p.pfi) ?? str(p.id) ?? str(p.featureId) ?? index}`;
}

/** A stored shape that is an old saved copy of one property: clicking that property removes it. */
export const isLegacyProperty = (piece: Piece): boolean =>
  piece.kind === 'shape' && piece.origin === 'legacy-property' && typeof piece.pfi === 'string';

/** A split property: `{ kind: 'split', pfi, line, keep }` (keep = a point inside the kept side). */
export interface SplitPiece {
  kind: 'split';
  pfi: string;
  line: Position[];
  keep: Position;
}
export const isSplit = (piece: Piece): piece is Piece & SplitPiece =>
  piece.kind === 'split' && typeof piece.pfi === 'string' && Array.isArray(piece.line) && Array.isArray(piece.keep);

/** "Use part of a property": some parcels of one property, stored as their joined shape with the parcel ids. */
export interface ParcelsPiece {
  kind: 'shape';
  id: string;
  origin: 'parcels';
  pfi: string;
  parcelPfis: string[];
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
}
export const isParcels = (piece: Piece): piece is Piece & ParcelsPiece =>
  piece.kind === 'shape' && piece.origin === 'parcels' && typeof piece.pfi === 'string' && Array.isArray((piece as { parcelPfis?: unknown }).parcelPfis);

/**
 * A part of a property that was cut again with "Split property" (owner, 24 Nov 2026: the yellow areas could not be
 * split): what is left of some parcels, an earlier split or an old saved copy, stored as its own shape.
 */
export interface CutPiece {
  kind: 'shape';
  id: string;
  origin: 'cut';
  pfi: string;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
}
export const isCut = (piece: Piece): piece is Piece & CutPiece => piece.kind === 'shape' && piece.origin === 'cut' && typeof piece.pfi === 'string';

/** Shape id of a parcels piece: the property plus a fingerprint of the parcels chosen (a new choice is a change). */
export function parcelsPieceId(pfi: string, parcelPfis: readonly string[]): string {
  let h = 2166136261;
  for (const ch of [...parcelPfis].sort().join(',')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return `parcels-${pfi}-${(h >>> 0).toString(36)}`;
}

/** "Other land": a stored shape that is not a property (old unexplained land, drawn areas). */
export const isOtherLand = (piece: Piece): boolean => piece.kind === 'shape' && !(typeof piece.pfi === 'string' && piece.pfi);

/** Stored pieces of kinds this build cannot show or edit yet (kept untouched in the layout). */
export const isUnhandled = (piece: Piece): boolean => piece.kind !== 'property' && piece.kind !== 'shape' && !isSplit(piece);

/** PFIs whose property shape the editor needs: whole properties and split properties. */
export const neededPfis = (pieces: Piece[]): string[] =>
  pieces.flatMap((p) => ((p.kind === 'property' || isSplit(p)) && typeof p.pfi === 'string' ? [p.pfi] : []));

/** PFIs of the whole properties in the layout (highlighted on the property tiles). */
export const selectedPfis = (pieces: Piece[]): string[] =>
  pieces.flatMap((p) => (p.kind === 'property' && typeof p.pfi === 'string' ? [p.pfi] : []));

/** Whether a click on this property would remove land (it, its split, or its old saved copy is in the layout). */
const matchesPfi = (piece: Piece, pfi: string): boolean =>
  ((piece.kind === 'property' || isSplit(piece)) && piece.pfi === pfi) || ((isLegacyProperty(piece) || isParcels(piece) || isCut(piece)) && piece.pfi === pfi);

/** Whether this property is in the layout whole (it can be split). */
export const isWholeSelected = (draft: Draft, pfi: string): boolean => draft.pieces.some((p) => p.kind === 'property' && p.pfi === pfi);

export const isSelected = (draft: Draft, pfi: string): boolean => draft.pieces.some((p) => matchesPfi(p, pfi));

const stamp = (draft: Draft, pieces: Piece[], undo: UndoStep[]): Draft => ({
  ...draft,
  pieces,
  undo,
  updatedAt: new Date().toISOString(),
});

/** Clicking a property: removes it (and any old saved copy of it) if it is in the layout, otherwise adds it. */
export function toggleProperty(draft: Draft, pfi: string): { draft: Draft; added: boolean } {
  const removed = draft.pieces.flatMap((piece, index) => (matchesPfi(piece, pfi) ? [{ piece, index }] : []));
  if (removed.length) {
    const pieces = draft.pieces.filter((p) => !matchesPfi(p, pfi));
    return { draft: stamp(draft, pieces, [...draft.undo, { added: [], removed }]), added: false };
  }
  const piece: Piece = { kind: 'property', pfi };
  return { draft: stamp(draft, [...draft.pieces, piece], [...draft.undo, { added: [pfi], removed: [] }]), added: true };
}

/** Adds a piece (a drawn area); one undo step. */
export function addPiece(draft: Draft, piece: Piece): Draft {
  return stamp(draft, [...draft.pieces, piece], [...draft.undo, { added: [pieceKey(piece, draft.pieces.length)], removed: [] }]);
}

/** Removes the piece with this key (for example an "other land" area); one undo step. */
export function removePiece(draft: Draft, key: string): Draft {
  const index = draft.pieces.findIndex((p, i) => pieceKey(p, i) === key);
  if (index < 0) return draft;
  const piece = draft.pieces[index]!;
  return stamp(draft, draft.pieces.filter((_, i) => i !== index), [...draft.undo, { added: [], removed: [{ piece, index }] }]);
}

/**
 * Splits a whole property that is in the layout: it is replaced, in the same place, by the kept side of the
 * cut. One undo step brings the whole property back.
 */
export function splitPropertyIn(draft: Draft, pfi: string, line: Position[], keep: Position): Draft {
  const index = draft.pieces.findIndex((p) => p.kind === 'property' && p.pfi === pfi);
  if (index < 0) return draft;
  const piece: SplitPiece = { kind: 'split', pfi, line, keep };
  const pieces = [...draft.pieces];
  const removed = pieces.splice(index, 1, piece as Piece);
  return stamp(draft, pieces, [...draft.undo, { added: [pieceKey(piece as Piece, index)], removed: [{ piece: removed[0]!, index }] }]);
}

/** The piece of this property in the layout that Split property would cut (whole, some parcels, split, cut or old copy). */
export const pieceOfProperty = (draft: Draft, pfi: string): { piece: Piece; key: string } | null => {
  const index = draft.pieces.findIndex((p) => matchesPfi(p, pfi));
  return index < 0 ? null : { piece: draft.pieces[index]!, key: pieceKey(draft.pieces[index]!, index) };
};

/** Cuts a part of a property again: it is replaced, in the same place, by the side kept. One undo step brings it back. */
export function cutPartIn(draft: Draft, pfi: string, geometry: CutPiece['geometry']): Draft {
  const index = draft.pieces.findIndex((p) => p.kind !== 'property' && matchesPfi(p, pfi));
  if (index < 0) return draft;
  let h = 2166136261;
  for (const ch of JSON.stringify(geometry.coordinates)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const piece = { kind: 'shape', id: `cut-${pfi.toLowerCase()}-${(h >>> 0).toString(36)}`, origin: 'cut', pfi, geometry } as unknown as Piece;
  const pieces = [...draft.pieces];
  const removed = pieces.splice(index, 1, piece);
  return stamp(draft, pieces, [...draft.undo, { added: [pieceKey(piece, index)], removed: [{ piece: removed[0]!, index }] }]);
}

/**
 * "Use part of a property": the property's land in the layout (whole, split, an old copy or other parcels) is
 * replaced by the chosen parcels; all of them means the whole property. One undo step brings back what was there.
 */
export function applyParcels(draft: Draft, pfi: string, parcelPfis: string[], geometry: ParcelsPiece['geometry'], all: boolean): Draft {
  const removed = draft.pieces.flatMap((piece, index) => (matchesPfi(piece, pfi) ? [{ piece, index }] : []));
  const at = removed.length ? removed[0]!.index : draft.pieces.length;
  const piece: Piece = all
    ? { kind: 'property', pfi }
    : ({ kind: 'shape', id: parcelsPieceId(pfi, parcelPfis), origin: 'parcels', pfi, parcelPfis: [...parcelPfis].sort(), geometry } as unknown as Piece);
  const pieces = draft.pieces.filter((p) => !matchesPfi(p, pfi));
  pieces.splice(Math.min(at, pieces.length), 0, piece);
  return stamp(draft, pieces, [...draft.undo, { added: [pieceKey(piece, at)], removed }]);
}

/**
 * Parcel mode: a click adds or removes one parcel of a property (owner, 23 Nov 2026). The parcels now chosen: a whole
 * property loses the parcel clicked, a part-of-property piece gains or loses it, anything else starts with just it.
 * Every parcel chosen makes the whole property again; none removes the property's land. One undo step.
 */
export function toggleParcel(
  draft: Draft,
  pfi: string,
  allParcels: readonly string[],
  parcelPfi: string,
  join: (chosen: string[]) => ParcelsPiece['geometry'] | null,
): Draft | null {
  const current = draft.pieces.find((p) => matchesPfi(p, pfi));
  const before = !current ? [] : current.kind === 'property' ? [...allParcels] : isParcels(current) ? current.parcelPfis.filter((x) => allParcels.includes(x)) : [];
  const chosen = before.includes(parcelPfi) ? before.filter((x) => x !== parcelPfi) : [...before, parcelPfi];
  if (chosen.length === 0) {
    const removed = draft.pieces.flatMap((piece, index) => (matchesPfi(piece, pfi) ? [{ piece, index }] : []));
    return stamp(draft, draft.pieces.filter((p) => !matchesPfi(p, pfi)), [...draft.undo, { added: [], removed }]);
  }
  const all = allParcels.every((x) => chosen.includes(x));
  const geometry = all ? ({ type: 'MultiPolygon', coordinates: [] } as ParcelsPiece['geometry']) : join(chosen);
  if (!geometry) return null;
  return applyParcels(draft, pfi, chosen, geometry, all);
}

/** A new id for a drawn area (lowercase letters, digits and dashes, as the server requires). */
export function newDrawnId(random: () => number = Math.random): string {
  let id = 'drawn-';
  for (let i = 0; i < 10; i++) id += Math.floor(random() * 16).toString(16);
  return id;
}

/** Steps back one click. */
export function undo(draft: Draft): Draft {
  const step = draft.undo.at(-1);
  if (!step) return draft;
  const added = new Set(step.added);
  const pieces = draft.pieces.filter((p, i) => !added.has(pieceKey(p, i)));
  for (const { piece, index } of [...step.removed].sort((a, b) => a.index - b.index)) {
    pieces.splice(Math.min(index, pieces.length), 0, piece);
  }
  return stamp(draft, pieces, draft.undo.slice(0, -1));
}

/**
 * Takes back a property that was added but whose shape the server does not have.
 * Its click disappears from the undo list too, as if it never happened.
 */
export function dropAdded(draft: Draft, pfi: string): Draft {
  if (!draft.pieces.some((p) => p.kind === 'property' && p.pfi === pfi)) return draft;
  const pieces = draft.pieces.filter((p) => !(p.kind === 'property' && p.pfi === pfi));
  const steps = draft.undo
    .map((s) => ({ ...s, added: s.added.filter((k) => k !== pfi) }))
    .filter((s) => s.added.length || s.removed.length);
  return stamp(draft, pieces, steps);
}

/** The layout's land as a sorted list of keys: equal lists mean the same choice of land. */
export const layoutKeys = (pieces: Piece[]): string[] => pieces.map((p, i) => pieceKey(p, i)).sort();

export const sameLayout = (a: string[], b: string[]): boolean => a.length === b.length && a.every((k, i) => k === b[i]);

/** A draft read back from the server, if it has the expected shape. */
export function parseDraft(value: unknown): Draft | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Partial<Draft>;
  if (d.schema !== 1 || (d.mode !== 'create' && d.mode !== 'edit') || !Array.isArray(d.pieces)) return null;
  if (d.mode === 'edit' && (!d.aoiId || !d.variationId)) return null;
  return {
    schema: 1,
    mode: d.mode,
    name: typeof d.name === 'string' ? d.name : '',
    aoiId: d.aoiId ?? null,
    variationId: d.variationId ?? null,
    basedOn: typeof d.basedOn === 'number' ? d.basedOn : null,
    settings: { gapJoinM: typeof d.settings?.gapJoinM === 'number' ? d.settings.gapJoinM : DEFAULT_GAP_JOIN_M },
    pieces: d.pieces,
    undo: Array.isArray(d.undo) ? d.undo.filter((s) => s && Array.isArray(s.added) && Array.isArray(s.removed)) : [],
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
    ...(d.mode === 'create' && checkAoiType(d.aoiType) ? { aoiType: checkAoiType(d.aoiType)! } : {}),
  };
}

/** "AOI 19" -> a suggested name for a new variation: "AOI 19 (2)", "(3)", … not already used. */
export function suggestVariationName(base: string, taken: string[]): string {
  // Editing "Main (2)" suggests "Main (3)", not "Main (2) (2)".
  base = base.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) {
    const name = `${base} (${n})`;
    if (!taken.includes(name)) return name;
  }
}
