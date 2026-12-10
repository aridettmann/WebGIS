// What the Turbines screens do (on top of the engine in turbineActions): edit mode, selection, cards, "Why can't
// I put one here?", walking through problem turbines, drawing a keep-out area and the legend switches.
import { checkDrawnArea, drawnPolygon } from '@webgis/geometry/drawing';
import type { LandRuleKey } from '@webgis/geometry/rules';
import { focusOf, useStore } from '../state/store';
import { turbineActions } from './turbineActions';
import { shownView } from './shownLayout';
import { initialUi, problemList, useTurbineUi, type TurbineCard, type TurbineRow } from './turbineUi';

const ui = useTurbineUi.getState;
const setUi = useTurbineUi.setState;
const get = useStore.getState;

let cameraSeq = 0;
function goTo(lon: number, lat: number, zoom: number | null): void {
  setUi({ camera: { center: [lon, lat], zoom, seq: ++cameraSeq } });
}

// A new AOI (or none): the screens start afresh; the legend switches are kept for the session.
// Editing is always on while Turbines is the section in front (docs/decisions.md, 20 Nov 2026): `edit` follows that.
const inFront = (s: ReturnType<typeof get>): boolean => !s.editor && (s.openAoi?.sections ?? []).includes('turbines') && focusOf(s.openAoi) === 'turbines';
useStore.subscribe((s, prev) => {
  if (s.openAoi?.id === prev.openAoi?.id) {
    const front = inFront(s);
    if (front && !ui().edit) setUi({ edit: true, problemAt: ui().problemAt });
    else if (!front && (ui().edit || ui().drawing)) turbineScreens.leaveEdit();
    return;
  }
  setUi({ ...initialUi(s.openAoi?.id ?? null, ui().hidden), edit: inFront(s) });
});

// A turbine card or a selection whose turbine has gone (removed, refilled) closes by itself.
useStore.subscribe((s, prev) => {
  const now = shownView(s.turbines)?.turbines;
  if (now === shownView(prev.turbines)?.turbines) return;
  const ids = new Set((now ?? []).map((t) => t.id));
  const u = ui();
  const card = u.card?.kind === 'turbine' && !ids.has(u.card.id) ? null : u.card;
  const selection = u.selection.filter((id) => ids.has(id));
  if (card !== u.card || selection.length !== u.selection.length) setUi({ card, selection });
});

export const turbineScreens = {
  toggleRow(row: TurbineRow): void {
    const h = ui().hidden;
    setUi({ hidden: h.includes(row) ? h.filter((r) => r !== row) : [...h, row] });
  },

  /** One constraint's tick under "Show available land constraints". */
  toggleLimit(key: LandRuleKey): void {
    const h = ui().limitsHidden;
    setUi({ limitsHidden: h.includes(key) ? h.filter((k) => k !== key) : [...h, key] });
  },

  /** Another layout is about to be shown: selection, card and problem walk-through end (its turbines may share ids). */
  layoutChanged(): void {
    setUi({ selection: [], card: null, problemAt: null });
  },

  /** Turbines went out of front (or off): selection and drawing end, changes are saved now. */
  leaveEdit(): void {
    setUi({ edit: false, selection: [], drawing: null });
    void turbineActions.flush();
  },

  select(ids: string[], add = false): void {
    const now = ui().selection;
    setUi({ selection: add ? [...new Set([...now, ...ids])] : ids });
  },

  /** Clicking a turbine: its card opens (Shift in edit mode adds it to the selection instead). */
  clickTurbine(id: string, add = false): void {
    if (add) {
      const now = ui().selection;
      setUi({ selection: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] });
      return;
    }
    setUi({ card: { kind: 'turbine', id }, selection: ui().edit ? [id] : [] });
  },

  clickKeepOut(id: string, lon: number, lat: number): void {
    setUi({ card: { kind: 'keepOut', id, lon, lat } });
  },

  /**
   * "Why can't I put one here?": land inside the AOI that is not free opens a card naming the rules. Free land and
   * land outside the AOI do nothing (the card closes).
   */
  async askWhy(lon: number, lat: number): Promise<void> {
    const pending: TurbineCard = { kind: 'why', lon, lat, reasons: null };
    setUi({ card: pending });
    const reasons = await turbineActions.whyExcluded(lon, lat);
    if (ui().card !== pending) return; // something else was clicked meanwhile
    const inside = reasons.filter((r) => r.key !== 'outside');
    setUi({ card: inside.length && !reasons.some((r) => r.key === 'outside') ? { ...pending, reasons: inside } : null });
  },

  closeCard(): void {
    setUi({ card: null });
  },

  removeSelected(): void {
    const ids = ui().selection;
    if (!ids.length) return;
    turbineActions.removeTurbines(ids);
    setUi({ selection: [], card: null });
  },

  // ---- problems, one at a time ----------------------------------------------------------------
  showProblem(index: number): void {
    const list = problemList(get().turbines?.problems ?? []);
    if (!list.length) return setUi({ problemAt: null });
    const i = ((index % list.length) + list.length) % list.length;
    const t = get().turbines?.turbines.find((x) => x.id === list[i]!.id);
    setUi({ problemAt: i, card: { kind: 'turbine', id: list[i]!.id } });
    if (t) goTo(t.lon, t.lat, Math.max(get().view.camera?.zoom ?? 0, 14));
  },
  nextProblem(): void {
    turbineScreens.showProblem((ui().problemAt ?? -1) + 1);
  },
  previousProblem(): void {
    turbineScreens.showProblem((ui().problemAt ?? 1) - 1);
  },
  closeProblems(): void {
    setUi({ problemAt: null });
  },

  // ---- drawing a keep-out area ----------------------------------------------------------------
  startDrawing(): void {
    setUi({ drawing: [], selection: [], card: null });
  },
  addCorner(lon: number, lat: number): void {
    const d = ui().drawing;
    if (d) setUi({ drawing: [...d, [lon, lat]] });
  },
  undoCorner(): void {
    const d = ui().drawing;
    if (d?.length) setUi({ drawing: d.slice(0, -1) });
  },
  cancelDrawing(): void {
    setUi({ drawing: null });
  },
  /** Double-click or Enter: the area is checked (closed, not crossing itself, at least 100 m²) and added. */
  finishDrawing(): string | null {
    const d = ui().drawing;
    if (!d) return null;
    const check = checkDrawnArea(d);
    if (!check.ok) return check.message;
    turbineActions.addKeepOut(drawnPolygon(d));
    setUi({ drawing: null });
    return null;
  },

  goTo,
};
