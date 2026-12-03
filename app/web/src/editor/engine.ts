// The one place the browser reaches the shared geometry module (the same code the server saves with).
import { LayoutSession, SplitError, splitKeptSide, splitProperty } from '@webgis/geometry';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Position } from './draft';
import type { SplitSideView } from './editorState';
import type { LayoutEngine } from './preview';

const failure = (error: unknown): { error: string } => ({
  error:
    error instanceof SplitError
      ? error.message
      : `The property could not be cut (${error instanceof Error ? error.message : String(error)}).`,
});

/** Both sides of a cut, or a plain message. */
export function splitSides(property: Polygon | MultiPolygon, line: Position[]): { left?: SplitSideView; right?: SplitSideView; error?: string } {
  try {
    const s = splitProperty(property, line);
    return { left: s.left, right: s.right };
  } catch (error) {
    return failure(error);
  }
}

/** The kept side of a stored split, or a plain message. */
export function keptSide(property: Polygon | MultiPolygon, line: Position[], keep: Position): { kept?: MultiPolygon; error?: string } {
  try {
    return { kept: splitKeptSide(property, line, keep) };
  } catch (error) {
    return failure(error);
  }
}

export function createEngine(gapJoinM: number): LayoutEngine | null {
  try {
    return new LayoutSession({ gapJoinM });
  } catch {
    // An unusable gap setting: the editor says the preview is not available.
    return null;
  }
}
