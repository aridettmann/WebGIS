// AOI actions: load the list, open/close an AOI, rename, switch variation, abandon/restore, show/hide.
import { api, errorText } from '../api';
import { AOI_GROUP_ID } from '../catalog/tree';
import { actions, useStore, type OpenAoi, type Tab } from '../state/store';
import { rememberState, withState } from '../state/states';
import { compareAois, type AoiDetail, type AoiSummary, type LandCollection, type VersionFile } from './types';

const set = useStore.setState;
const get = useStore.getState;

const fail = (error: unknown): void => actions.setNotice(errorText(error));

/** Same settle time as map hovering: no highlight while the mouse is just passing over. */
export const HOVER_SETTLE_MS = 30;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;

/** Updates the open AOI only if it is still the one that was asked for (late answers are dropped). */
function patchOpen(id: string, patch: Partial<OpenAoi>): void {
  set((s) => (s.openAoi?.id === id ? { openAoi: { ...s.openAoi, ...patch } } : {}));
}

async function loadOpenAoi(id: string): Promise<void> {
  try {
    const detail = await api<AoiDetail>(`/api/aois/${id}`);
    const variationId = detail.activeVariationId;
    patchOpen(id, { detail, variationId });
    const variation = detail.variations.find((v) => v.id === variationId);
    if (!variation?.versions.length) {
      patchOpen(id, { version: null, land: null });
      return;
    }
    const version = await api<VersionFile>(`/api/aois/${id}/variations/${variationId}/versions/latest`);
    patchOpen(id, { version });
    const pfis = version.pieces.flatMap((p) => (p.kind === 'property' && typeof p.pfi === 'string' ? [p.pfi] : []));
    if (pfis.length === 0) return;
    try {
      patchOpen(id, { land: await api<LandCollection>(`/api/land/properties?ids=${pfis.map(encodeURIComponent).join(',')}`) });
    } catch (error) {
      patchOpen(id, { error: `Property shapes are not available: ${errorText(error)}` });
    }
  } catch (error) {
    patchOpen(id, { error: errorText(error) });
  }
}

export const aoiActions = {
  async loadMe(): Promise<void> {
    try {
      const me = await api<{ user: string; name?: string | null; teamActivity?: boolean }>('/api/me');
      set({ me: me.user, myName: me.name ?? null, meLoaded: true, teamActivity: me.teamActivity === true });
    } catch {
      // Not essential: the name is only shown as a quiet note (and no name box is shown without an answer).
    }
  },

  /** "What's your name?": saved for this computer and the team's People folder (server people.ts). */
  async saveMyName(name: string): Promise<string | null> {
    try {
      const me = await api<{ user: string; name: string; warning?: string }>('/api/me', { method: 'PUT', body: { name } });
      set({ me: me.user, myName: me.name, meLoaded: true });
      void aoiActions.loadPeople();
      void aoiActions.loadAois();
      if (get().allAois) void aoiActions.loadAllAois();
      return me.warning ?? null;
    } catch (error) {
      throw new Error(errorText(error));
    }
  },

  async loadPeople(): Promise<void> {
    try {
      set({ people: (await api<{ people: { login: string; name: string }[] }>('/api/people')).people });
    } catch {
      // Older server or no People folder: the owner choices come from the AOIs alone.
    }
  },

  /** Every state's AOIs for the AOIs list (grouped by state). */
  async loadAllAois(): Promise<void> {
    try {
      const { aois } = await api<{ aois: (AoiSummary & { state?: string })[] }>('/api/aois?all=1');
      set({ allAois: aois });
    } catch {
      // The list still shows this state's AOIs.
    }
  },

  /** The AOIs tab's "Show AOI outlines on map": the AOIs to outline (null: none). Unchanged lists leave the map alone. */
  showOutlines(list: (AoiSummary & { state?: string })[] | null): void {
    const now = get().aoiOutlines;
    const key = (l: typeof list): string => (l ? l.map((a) => `${a.state ?? ''}:${a.id}:${a.color}:${a.active?.version ?? ''}`).join('|') : '');
    if (now === list || (now !== null && list !== null && key(now) === key(list))) return;
    set({ aoiOutlines: list });
  },

  /** An AOI in another state: open that state's map with the AOI (the page reloads into it, as a link would). */
  openInState(state: string, id: string): void {
    rememberState(state);
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}#state=${encodeURIComponent(state)}&aoi=${encodeURIComponent(id)}`);
    window.location.reload();
  },

  /** Hands the AOI to someone (null: back to its creator). The caller records the undo step (aoi/ownerActions.ts). */
  async setOwner(id: string, owner: { name: string; login: string | null } | null): Promise<boolean> {
    try {
      await api(`/api/aois/${id}`, { method: 'PATCH', body: { owner } });
      await aoiActions.refresh(id);
      if (get().allAois) void aoiActions.loadAllAois();
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  },

  async loadAois(): Promise<void> {
    try {
      const { aois } = await api<{ aois: AoiSummary[] }>(withState('/api/aois'));
      set({ aois: [...aois].sort(compareAois), aoisError: null });
    } catch (error) {
      set({ aoisError: errorText(error) });
    }
  },

  /** `keepView` opens it without zooming the map (after Create AOI, or when resuming a draft). */
  open(id: string, keepView = false): Promise<void> {
    set({ openAoi: { id, variationId: null, detail: null, version: null, land: null, error: null, keepView }, hoverAoiId: null });
    return loadOpenAoi(id);
  },

  /** Reloads the list and the open AOI after a save, so the new version or variation shows at once. */
  async refresh(id: string): Promise<void> {
    await Promise.all([aoiActions.loadAois(), get().openAoi?.id === id ? loadOpenAoi(id) : Promise.resolve()]);
  },

  /** Joins gaps up to `gapJoinM` in the open variation: its outline is worked out again and saved as a new version. */
  async joinGaps(gapJoinM: number): Promise<void> {
    const open = get().openAoi;
    if (!open?.version || !open.variationId) return;
    try {
      await api(`/api/aois/${open.id}/variations/${open.variationId}/versions`, {
        method: 'POST',
        body: { basedOn: open.version.version, label: `Gaps joined up to ${gapJoinM} m`, pieces: open.version.pieces, settings: { gapJoinM } },
      });
      await aoiActions.refresh(open.id);
    } catch (error) {
      fail(error);
      await aoiActions.refresh(open.id);
    }
  },

  /** Leaves the AOI view for All AOIs or the Layers list; the map stays where it is. */
  close(tab: Tab): void {
    set({ openAoi: null, tab, showAbandoned: false });
  },

  async rename(id: string, name: string): Promise<boolean> {
    try {
      await api(`/api/aois/${id}`, { method: 'PATCH', body: { name } });
      await aoiActions.loadAois();
      if (get().openAoi?.id === id) await loadOpenAoi(id);
      if (get().allAois) void aoiActions.loadAllAois();
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  },

  /** Names only: the layout and its versions stay as they are, so nothing else is loaded again. */
  async renameVariation(id: string, variationId: string, name: string): Promise<boolean> {
    try {
      await api(`/api/aois/${id}/variations/${variationId}`, { method: 'PATCH', body: { name } });
      patchOpen(id, { detail: await api<AoiDetail>(`/api/aois/${id}`) });
      void aoiActions.loadAois();
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  },

  async chooseVariation(id: string, variationId: string): Promise<void> {
    try {
      await api(`/api/aois/${id}`, { method: 'PATCH', body: { activeVariationId: variationId } });
      patchOpen(id, { variationId, version: null, land: null, error: null });
      await Promise.all([aoiActions.loadAois(), loadOpenAoi(id)]);
    } catch (error) {
      fail(error);
    }
  },

  async setAbandoned(id: string, abandoned: boolean): Promise<void> {
    try {
      await api(`/api/aois/${id}/${abandoned ? 'abandon' : 'restore'}`, { method: 'POST' });
      if (abandoned && get().openAoi?.id === id) aoiActions.close('aois');
      await aoiActions.loadAois();
      if (get().allAois) void aoiActions.loadAllAois();
    } catch (error) {
      fail(error);
    }
  },

  setVisible(id: string, visible: boolean): void {
    set((s) => {
      const hidden = (s.view.aoisHidden ?? []).filter((x) => x !== id);
      // Ticking an AOI inside a switched-off group switches the group back on, as for layers.
      const groupsOff = visible ? s.view.groupsOff.filter((g) => g !== AOI_GROUP_ID) : s.view.groupsOff;
      return { view: { ...s.view, groupsOff, aoisHidden: visible ? hidden : [...hidden, id] } };
    });
  },

  /** The AOI group's box: master switch over the ticked AOIs; with none ticked it ticks them all and switches on. */
  toggleGroup(): void {
    const { view, aois } = get();
    const live = (aois ?? []).filter((a) => !a.abandoned);
    const noneTicked = live.every((a) => view.aoisHidden?.includes(a.id));
    const groupOff = view.groupsOff.includes(AOI_GROUP_ID);
    if (noneTicked) {
      set({ view: { ...view, aoisHidden: (view.aoisHidden ?? []).filter((id) => !live.some((a) => a.id === id)), groupsOff: view.groupsOff.filter((g) => g !== AOI_GROUP_ID) } });
    } else {
      set({ view: { ...view, groupsOff: groupOff ? view.groupsOff.filter((g) => g !== AOI_GROUP_ID) : [...view.groupsOff, AOI_GROUP_ID] } });
    }
  },
  /** "all" / "none" on the AOI group row. */
  selectAll(on: boolean): void {
    const { view, aois } = get();
    const live = (aois ?? []).filter((a) => !a.abandoned).map((a) => a.id);
    set({
      view: {
        ...view,
        aoisHidden: on ? (view.aoisHidden ?? []).filter((id) => !live.includes(id)) : [...new Set([...(view.aoisHidden ?? []), ...live])],
        groupsOff: on ? view.groupsOff.filter((g) => g !== AOI_GROUP_ID) : view.groupsOff,
      },
    });
  },

  /** Highlights an AOI once the mouse has rested on it for a moment; clears at once on leaving. */
  setHover(hoverAoiId: string | null): void {
    clearTimeout(hoverTimer);
    if (hoverAoiId === null) {
      if (get().hoverAoiId !== null) set({ hoverAoiId: null });
      return;
    }
    hoverTimer = setTimeout(() => {
      if (get().hoverAoiId !== hoverAoiId) set({ hoverAoiId });
    }, HOVER_SETTLE_MS);
  },

  showAbandoned: (showAbandoned: boolean) => set({ showAbandoned }),
};
