// Where the mouse is while drawing (for the rubber band's running area in the hint box). Kept apart from
// the main store, so moving the mouse re-renders only the hint, never the panel or the map sync.
import { create } from 'zustand';
import type { Position } from './draft';

export const useSketchCursor = create<{ cursor: Position | null }>(() => ({ cursor: null }));
