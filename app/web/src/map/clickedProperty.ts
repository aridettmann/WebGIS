// The clicked property (owner, 26 Nov 2026: "When I click a property can you highlight it on the map"): one at a time,
// a bright outline with a dark casing drawn above everything (MapController.drawClickedProperty). Set by a click on a
// property on the map (Landowners, Get titles, a Layout card) or in a list (Landowners, Get titles); cleared by another
// click, an empty place, Esc, its card closing, or leaving the AOI. It never ticks or changes anything by itself.
import { create } from 'zustand';
import { useStore } from '../state/store';

interface ClickedProperty {
  pfi: string | null;
  /** Clicked in a list: the map moves to it if it is off screen (a map click never moves the map). */
  reveal: boolean;
  /** Set together with a card on the map: the highlight goes when that card closes. */
  card: boolean;
  /** Counts every change, so a map click can tell whether it set one. */
  seq: number;
}

export const useClickedProperty = create<ClickedProperty>(() => ({ pfi: null, reveal: false, card: false, seq: 0 }));

const set = useClickedProperty.setState;
const get = useClickedProperty.getState;

export const clickedProperty = {
  show(pfi: string, how: { reveal?: boolean; card?: boolean } = {}): void {
    set({ pfi, reveal: !!how.reveal, card: !!how.card, seq: get().seq + 1 });
  },
  clear(): void {
    if (get().pfi) set({ pfi: null, reveal: false, card: false, seq: get().seq + 1 });
  },
  /** Clears only when this property is the one highlighted. */
  clearIf(pfi: string | null): void {
    if (pfi && get().pfi === pfi) clickedProperty.clear();
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !get().pfi) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    clickedProperty.clear();
  });
  // Another AOI, no AOI, or the layout editor: nothing stays highlighted.
  useStore.subscribe((s, prev) => {
    if (s.openAoi?.id !== prev.openAoi?.id || (s.editor === null) !== (prev.editor === null)) clickedProperty.clear();
  });
}
