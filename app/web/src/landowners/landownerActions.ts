// Landowners (docs/spec/05-section-rethink.md "Landowners", spec 04): follows the open AOI and loads its properties
// with parcels, titles, owners and research; one property page at a time; title uploads (on the page or dropped on the
// map), "Get titles" (the order list for Terrain, then "Add what you bought"); research notes saving by themselves.
// Personal information: nothing here is logged. The app never buys anything and never talks to Terrain.
import { create } from 'zustand';
import type { FeatureCollection } from 'geojson';
import type { Contact, OwnerType, PropertyOwners } from '@webgis/geometry/titles';
import { api, ApiFailure, errorText } from '../api';
import { stateHeaders } from '../state/states';
import { useStore, type OpenAoi } from '../state/store';
import { noteChange, registerUndo } from '../state/undo';
import { geometryBox } from './getTitlesPick';

export interface TitleSummary {
  id: string;
  filename: string;
  volume: string;
  folio: string;
  owners: string[];
  ownersFrom: 'title' | 'typed';
  ownerType: OwnerType;
  tenure: string;
  coOwnership: string;
  registration: string;
  readable: boolean;
  parcels: string[];
  confirmed: boolean;
  reason: string | null;
  binned: boolean;
  uploadedBy: string;
  uploadedAt: string;
  revision: number;
  address: string;
}

export interface ParcelRow {
  parcelPfi: string;
  spi: string;
  lot: string;
  plan: string;
  alternatives: string[];
  crown: boolean;
  areaHa: number;
}

export interface PropertyRow {
  pfi: string;
  propnum: string | null;
  areaHa: number | null;
  parcels: ParcelRow[];
  titles: TitleSummary[];
  confirmations: { id: string; owners: string[]; parcels: string[]; by: string; at: string; note: string }[];
  confirmationsRevision: number;
  owners: PropertyOwners;
  researchKey: string;
  research: { status: string; contacts: number; notes: boolean; files: number; revision: number } | null;
  contactColour: 'green' | 'amber' | 'purple' | 'blue' | 'grey';
  /** Street addresses at the property (Vicmap Address), primary first. */
  addresses: string[];
}

export interface OrderEvent {
  at: string;
  by: string;
  kind: string;
  properties: number;
  parcels: number;
  titleRows: number;
  notIncluded: number;
  attached?: number;
  needsProperty?: number;
  alreadyHeld?: number;
  note?: string;
}

export interface LandownerData {
  aoiId: string;
  variationId: string;
  properties: PropertyRow[];
  geometry: FeatureCollection;
  counts: { properties: number; ownersKnown: number; unknownProperties: number; titlesToGet: number; parcelsAvailable: boolean };
  orders: OrderEvent[];
}

export interface ImportResult {
  file: string;
  outcome: 'attached' | 'needs-property' | 'already-held' | 'skipped' | 'not-a-pdf' | 'failed';
  titleId: string | null;
  pfis: string[];
  reason: string | null;
}

export interface ResearchRecord {
  key: string;
  owners: string[];
  pfis: string[];
  status: string;
  reportedOwner: string;
  notes: string;
  links: string[];
  contacts: Contact[];
  files: { id: string; filename: string; bytes: number; uploadedBy: string; uploadedAt: string; binned: boolean }[];
  revision: number;
  updatedBy: string;
  updatedAt: string;
}

export type ColourBy = 'owner' | 'title' | 'contact';

interface LandownerState {
  aoiId: string | null;
  variationId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  message: string | null;
  data: LandownerData | null;
  colourBy: ColourBy;
  /** The property page shown (null: the list). */
  selected: string | null;
  /** Get titles: the properties ticked (null: not open). */
  getTitles: string[] | null;
  /** Get titles: the property under the pointer, on the map or in the list (each lights the other). */
  hoverPfi: string | null;
  hoverFrom: 'map' | 'list' | null;
  /** A property to frame on the map (a row's name clicked). */
  frame: { box: [number, number, number, number]; seq: number } | null;
  results: ImportResult[] | null;
  busy: string | null;
  research: { record: ResearchRecord; saving: boolean; dirty: boolean; message: string | null } | null;
}

export const useLandowners = create<LandownerState>(() => ({
  aoiId: null,
  variationId: null,
  status: 'idle',
  message: null,
  data: null,
  colourBy: 'owner',
  selected: null,
  getTitles: null,
  hoverPfi: null,
  hoverFrom: null,
  frame: null,
  results: null,
  busy: null,
  research: null,
}));

const set = useLandowners.setState;
const get = useLandowners.getState;
const base = (): string | null => {
  const s = get();
  return s.aoiId && s.variationId ? `/api/aois/${s.aoiId}/variations/${s.variationId}` : null;
};

let loadSeq = 0;
async function load(): Promise<void> {
  const url = base();
  if (!url) return;
  const seq = ++loadSeq;
  if (!get().data) set({ status: 'loading', message: null });
  try {
    const data = await api<LandownerData>(`${url}/landowners`);
    if (seq !== loadSeq) return;
    set({ data, status: 'ready', message: null });
  } catch (error) {
    if (seq !== loadSeq) return;
    set({ status: 'error', message: errorText(error) });
  }
}

function follow(open: OpenAoi | null): void {
  const aoiId = open?.id ?? null;
  const variationId = open?.variationId ?? null;
  const s = get();
  const versionNo = open?.version?.version ?? null;
  if (s.aoiId === aoiId && s.variationId === variationId) {
    if (versionNo !== null && versionNo !== lastVersion) {
      lastVersion = versionNo;
      void load(); // a layout change may add or drop properties
    }
    return;
  }
  void flushResearch();
  lastVersion = versionNo;
  set({ aoiId, variationId, data: null, status: aoiId ? 'loading' : 'idle', selected: null, getTitles: null, results: null, research: null, colourBy: get().colourBy });
  if (aoiId && variationId) void load();
}
let lastVersion: number | null = null;

useStore.subscribe((s, prev) => {
  if (s.openAoi?.id !== prev.openAoi?.id || s.openAoi?.variationId !== prev.openAoi?.variationId || s.openAoi?.version?.version !== prev.openAoi?.version?.version) follow(s.openAoi);
});

// ---------------------------------------------------------------------------------------------
// Uploads.
// ---------------------------------------------------------------------------------------------
async function sendFile(url: string, file: Blob, type: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': type, ...stateHeaders() }, body: file });
  } catch {
    throw new ApiFailure('The local server is not responding. Is it running?');
  }
  const body = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
  if (!res.ok) throw new ApiFailure(body?.error?.message ?? 'Something went wrong. Please try again.', res.status, body?.error?.code, body as Record<string, unknown> | null);
  return body;
}

const isZip = (f: File): boolean => /\.zip$/i.test(f.name) || f.type.includes('zip');

// ---------------------------------------------------------------------------------------------
// Research (one record per owner, or per property while its owner is unknown): saves by itself.
// ---------------------------------------------------------------------------------------------
let researchTimer: ReturnType<typeof setTimeout> | undefined;
let researchInFlight: Promise<void> | null = null;
const RESEARCH_DELAY_MS = 1500;
const EDITABLE = ['notes', 'reportedOwner', 'status', 'links', 'contacts'] as const;
type Editable = Pick<ResearchRecord, (typeof EDITABLE)[number]>;
const editable = (r: ResearchRecord): Editable => ({ notes: r.notes, reportedOwner: r.reportedOwner, status: r.status, links: r.links, contacts: r.contacts });
/** The research notes before each edit (the AOI's one undo); a run of typing in one box is one step. */
let researchUndo: { key: string; fields: Editable }[] = [];
let lastTyped: { what: string; at: number } | null = null;
const FIELD_WORDS: Record<string, string> = { notes: 'notes', reportedOwner: 'the reported owner', status: 'the status', links: 'links', contacts: 'contacts' };

async function saveResearch(): Promise<void> {
  clearTimeout(researchTimer);
  if (researchInFlight) {
    await researchInFlight;
    return saveResearch();
  }
  const r = get().research;
  if (!r || !r.dirty) return;
  const sent = r.record;
  set({ research: { ...r, saving: true } });
  researchInFlight = (async () => {
    try {
      const body: Record<string, unknown> = { basedOn: sent.revision, owners: sent.owners, pfis: sent.pfis };
      for (const k of EDITABLE) body[k] = sent[k];
      const saved = await api<ResearchRecord>(`/api/research/${sent.key}`, { method: 'POST', body });
      const now = get().research;
      if (now?.record.key !== sent.key) return;
      const unchanged = now.record === sent;
      set({ research: { record: unchanged ? saved : { ...now.record, revision: saved.revision }, saving: false, dirty: !unchanged, message: null } });
      if (!unchanged) scheduleResearch();
      void load();
    } catch (error) {
      const now = get().research;
      const stale = error instanceof ApiFailure && error.status === 409;
      const latest = stale ? ((error as ApiFailure).body?.latest as ResearchRecord | undefined) : undefined;
      if (now?.record.key === sent.key && latest) researchUndo = [];
      if (now?.record.key === sent.key)
        set({ research: { record: latest ?? now.record, saving: false, dirty: !latest, message: stale ? 'Someone else saved these notes meanwhile; they have been reloaded. Your last change was not saved.' : `Not saved: ${errorText(error)}` } });
    }
  })();
  try {
    await researchInFlight;
  } finally {
    researchInFlight = null;
  }
}
function scheduleResearch(): void {
  clearTimeout(researchTimer);
  researchTimer = setTimeout(() => void saveResearch(), RESEARCH_DELAY_MS);
}
export const flushResearch = (): Promise<void> => saveResearch();

// ---------------------------------------------------------------------------------------------
// What the screens call.
// ---------------------------------------------------------------------------------------------
export const landownerActions = {
  reload: load,
  setColourBy(colourBy: ColourBy): void {
    set({ colourBy });
  },
  async select(pfi: string | null): Promise<void> {
    await flushResearch();
    set({ selected: pfi, research: null, getTitles: null });
    const row = get().data?.properties.find((p) => p.pfi === pfi);
    if (!row) return;
    const key = row.researchKey;
    try {
      const record = await api<ResearchRecord>(`/api/research/${key}`);
      if (get().selected !== pfi) return;
      const pfis = [...new Set([...(record.pfis ?? []), ...propertiesOfKey(key)])];
      set({ research: { record: { ...record, owners: row.owners.owners, pfis }, saving: false, dirty: false, message: null } });
    } catch (error) {
      set({ research: null, message: errorText(error) });
    }
  },
  editResearch(patch: Partial<Pick<ResearchRecord, (typeof EDITABLE)[number]>>): void {
    const r = get().research;
    if (!r) return;
    const what = Object.keys(patch).sort().join(',');
    const now = Date.now();
    const sameRun = lastTyped?.what === `${r.record.key}:${what}` && now - lastTyped.at < 4000 && researchUndo.at(-1)?.key === r.record.key;
    lastTyped = { what: `${r.record.key}:${what}`, at: now };
    if (!sameRun) {
      researchUndo.push({ key: r.record.key, fields: editable(r.record) });
      if (researchUndo.length > 100) researchUndo.shift();
      noteChange('research', `Landowners: ${Object.keys(patch).map((k) => FIELD_WORDS[k] ?? k).join(', ')}`);
    }
    set({ research: { ...r, record: { ...r.record, ...patch }, dirty: true, message: null } });
    scheduleResearch();
  },
  /** One step back on the open research notes (the AOI's undo calls this); saved again by itself. */
  undoResearch(): void {
    const r = get().research;
    const last = researchUndo.at(-1);
    if (!r || !last || last.key !== r.record.key) return;
    researchUndo.pop();
    lastTyped = null;
    set({ research: { ...r, record: { ...r.record, ...last.fields }, dirty: true, message: null } });
    scheduleResearch();
  },
  async addResearchFile(file: File): Promise<void> {
    await flushResearch();
    const r = get().research;
    if (!r) return;
    set({ busy: 'Adding the file…' });
    try {
      const saved = (await sendFile(`/api/research/${r.record.key}/files?name=${encodeURIComponent(file.name)}&basedOn=${r.record.revision}`, file, 'application/octet-stream')) as ResearchRecord;
      const now = get().research;
      if (now?.record.key === saved.key) set({ research: { ...now, record: { ...now.record, files: saved.files, revision: saved.revision } } });
    } catch (error) {
      set({ message: errorText(error) });
    } finally {
      set({ busy: null });
    }
  },
  async binResearchFile(id: string, binned: boolean): Promise<void> {
    await flushResearch();
    const r = get().research;
    if (!r) return;
    try {
      const saved = await api<ResearchRecord>(`/api/research/${r.record.key}`, { method: 'POST', body: { basedOn: r.record.revision, ...(binned ? { binFile: id } : { restoreFile: id }) } });
      const now = get().research;
      if (now?.record.key === saved.key) set({ research: { ...now, record: { ...now.record, files: saved.files, revision: saved.revision } } });
    } catch (error) {
      set({ message: errorText(error) });
    }
  },
  async restoreResearch(revision: number): Promise<void> {
    await flushResearch();
    const r = get().research;
    if (!r) return;
    try {
      const saved = await api<ResearchRecord>(`/api/research/${r.record.key}/restore`, { method: 'POST', body: { revision, basedOn: r.record.revision } });
      set({ research: { record: saved, saving: false, dirty: false, message: null } });
      void load();
    } catch (error) {
      set({ message: errorText(error) });
    }
  },

  /** A title dropped on a property (its page or the map). */
  async uploadTitles(pfi: string, files: File[]): Promise<void> {
    const results: ImportResult[] = [];
    set({ busy: `Reading ${files.length === 1 ? 'the title' : `${files.length} titles`}…`, message: null });
    for (const f of files) {
      try {
        if (isZip(f)) {
          const url = base();
          if (!url) continue;
          const r = (await sendFile(`${url}/landowners/import?name=${encodeURIComponent(f.name)}`, f, 'application/zip')) as { results: ImportResult[] };
          results.push(...r.results);
        } else {
          const r = (await sendFile(`/api/titles?pfi=${pfi}&name=${encodeURIComponent(f.name)}`, f, 'application/pdf')) as Omit<ImportResult, 'file'>;
          results.push({ file: f.name, ...r });
        }
      } catch (error) {
        results.push({ file: f.name, outcome: 'failed', titleId: null, pfis: [], reason: errorText(error) });
      }
    }
    set({ busy: null, results });
    await load();
  },
  /** "Add what you bought": PDFs or the zip, matched to the AOI's parcels. */
  async importDocuments(files: File[]): Promise<void> {
    const url = base();
    if (!url) return;
    const results: ImportResult[] = [];
    set({ busy: 'Adding the documents…', message: null });
    for (const f of files) {
      try {
        const r = (await sendFile(`${url}/landowners/import?name=${encodeURIComponent(f.name)}`, f, isZip(f) ? 'application/zip' : 'application/pdf')) as { results: ImportResult[] };
        results.push(...r.results);
      } catch (error) {
        results.push({ file: f.name, outcome: 'failed', titleId: null, pfis: [], reason: errorText(error) });
      }
    }
    set({ busy: null, results });
    await load();
  },
  dismissResults(): void {
    set({ results: null });
  },
  async changeTitle(t: TitleSummary, patch: { owners?: string[]; binned?: boolean; pfi?: string }): Promise<void> {
    try {
      await api(`/api/titles/${t.id}`, { method: 'POST', body: { basedOn: t.revision, ...patch } });
    } catch (error) {
      set({ message: errorText(error) });
    }
    await load();
  },
  async confirmOwners(row: PropertyRow, entries: PropertyRow['confirmations']): Promise<void> {
    try {
      await api(`/api/ownership/${row.pfi}`, { method: 'POST', body: { basedOn: row.confirmationsRevision, entries } });
    } catch (error) {
      set({ message: errorText(error) });
    }
    await load();
  },

  // ---- Get titles ------------------------------------------------------------------------------
  openGetTitles(): void {
    const props = get().data?.properties ?? [];
    set({ getTitles: props.filter((p) => p.owners.titleStatus === 'none').map((p) => p.pfi), selected: null, results: null });
  },
  closeGetTitles(): void {
    set({ getTitles: null, hoverPfi: null, hoverFrom: null });
  },
  /** Replaces the ticks (a quick choice: all, none, one-parcel only, biggest 10). */
  setTicks(pfis: string[]): void {
    if (get().getTitles) set({ getTitles: pfis });
  },
  hover(pfi: string | null, from: 'map' | 'list'): void {
    if (get().hoverPfi !== pfi) set({ hoverPfi: pfi, hoverFrom: pfi ? from : null });
  },
  /** Frames a property on the map. */
  zoomTo(pfi: string): void {
    const f = get().data?.geometry.features.find((x) => String(x.id) === pfi);
    const box = geometryBox(f?.geometry as { type: string; coordinates: unknown } | undefined);
    if (box) set({ frame: { box, seq: (get().frame?.seq ?? 0) + 1 } });
  },
  tick(pfi: string, on: boolean): void {
    const t = get().getTitles;
    if (t) set({ getTitles: on ? [...new Set([...t, pfi])] : t.filter((x) => x !== pfi) });
  },
  /** Step 1: the order list (and the references Terrain cannot take). Changes no status. */
  async downloadOrder(): Promise<{ titleRows: number; notIncluded: number; alreadyHeld: number } | null> {
    const url = base();
    const pfis = get().getTitles ?? [];
    if (!url || !pfis.length) return null;
    try {
      const r = await api<{ fileName: string; titlesCsv: string; notIncludedName: string; notIncludedCsv: string | null; plansName: string; plansCsv: string; counts: { titleRows: number; notIncluded: number; alreadyHeld: number } }>(`${url}/landowners/order`, { method: 'POST', body: { pfis } });
      saveText(r.fileName, r.titlesCsv);
      if (r.notIncludedCsv) saveText(r.notIncludedName, r.notIncludedCsv);
      void load();
      return r.counts;
    } catch (error) {
      set({ message: errorText(error) });
      return null;
    }
  },
  async downloadPlans(pfis: string[]): Promise<void> {
    const url = base();
    if (!url || !pfis.length) return;
    try {
      const r = await api<{ plansName: string; plansCsv: string }>(`${url}/landowners/order`, { method: 'POST', body: { pfis } });
      if (r.plansCsv) saveText(r.plansName, r.plansCsv);
      else set({ message: 'None of these parcels has a survey plan reference (PS, LP, TP or RP).' });
      void load();
    } catch (error) {
      set({ message: errorText(error) });
    }
  },
  dismissMessage(): void {
    set({ message: null });
  },
};

/** Properties of the AOI whose research lives under this key (an owner's properties). */
function propertiesOfKey(key: string): string[] {
  return (get().data?.properties ?? []).filter((p) => p.researchKey === key).map((p) => p.pfi);
}

/** Saves text as a file in the browser's downloads (UTF-8, no BOM: Terrain's format). */
export function saveText(name: string, text: string, type = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

registerUndo('research', {
  count: () => {
    const key = get().research?.record.key;
    return key ? researchUndo.filter((u) => u.key === key).length : 0;
  },
  undo: () => landownerActions.undoResearch(),
  capture: () => {
    const r = get().research;
    return r ? { key: r.record.key, fields: editable(r.record) } : null;
  },
  restore: (snap) => {
    const s = snap as { key: string; fields: Editable } | null;
    const r = get().research;
    if (!s || !r || r.record.key !== s.key) return;
    lastTyped = null;
    landownerActions.editResearch(s.fields);
  },
});
