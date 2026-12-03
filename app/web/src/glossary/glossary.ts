// The Layer glossary (catalog/glossary.json, made by tools/build_glossary.py): what each layer shows, where it came
// from, how current it is, how much to rely on it, how the app uses it and how to refresh it. Loaded once when first
// opened. The downloads (CSV and a readable Markdown page) are made here in the browser. Preliminary information.
import { create } from 'zustand';
import { api, errorText } from '../api';
import { withState } from '../state/states';

export type Rating = 'Current' | 'Ageing' | 'Old' | 'Old but stable' | 'Unknown' | 'Live';

export interface GlossaryRecord {
  id: string;
  name: string;
  group: string;
  what: string;
  kind: string;
  coverage: string;
  count: number | null;
  cells: string | null;
  bytes: number | null;
  crs: string | null;
  publisher: string;
  dataset: string;
  obtained: string;
  obtainedDate: string | null;
  sourceFile: string;
  sourceFileDate: string | null;
  dataDate: string | null;
  dataDateFrom: string | null;
  newestInData?: string | null;
  builtDate: string | null;
  rating: Rating;
  ratingReason: string;
  nature: string;
  rely: string;
  landRules: string[];
  sections: string[];
  display: string;
  updates: string;
  refresh: string;
  licence: string;
  credit: string | null;
  notRecorded: string[];
}

export interface Glossary {
  version: number;
  generated: string;
  note: string;
  layers: GlossaryRecord[];
}

interface GlossaryState {
  open: boolean;
  /** The record shown in full (null: the list). */
  focus: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  message: string | null;
  data: Glossary | null;
}

export const useGlossary = create<GlossaryState>(() => ({ open: false, focus: null, status: 'idle', message: null, data: null }));

async function load(): Promise<void> {
  const s = useGlossary.getState();
  if (s.status === 'loading' || s.status === 'ready') return;
  useGlossary.setState({ status: 'loading', message: null });
  try {
    const data = await api<Glossary>(withState('/api/glossary'));
    useGlossary.setState({ status: 'ready', data });
  } catch (error) {
    useGlossary.setState({ status: 'error', message: errorText(error) });
  }
}

export const glossaryActions = {
  /** Opens the glossary at the list, or at one layer's record. */
  open(layerId: string | null = null): void {
    useGlossary.setState({ open: true, focus: layerId });
    void load();
  },
  close(): void {
    useGlossary.setState({ open: false, focus: null });
  },
  show(layerId: string | null): void {
    useGlossary.setState({ focus: layerId });
  },
  retry(): void {
    useGlossary.setState({ status: 'idle' });
    void load();
  },
};

// ---------------------------------------------------------------------------------------------
// Plain words for the fields, and the downloads.
// ---------------------------------------------------------------------------------------------
const n = (v: number): string => v.toLocaleString('en-AU');
export const sizeWords = (bytes: number | null): string =>
  bytes === null ? '' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

/** "Current — data dated 2026-10-21 (...)". */
export const usesWords = (r: GlossaryRecord): string => {
  const parts: string[] = [];
  parts.push(r.display === 'built' ? 'Shown on the map' : r.display);
  if (r.landRules.length) parts.push(`land rule: ${r.landRules.join(', ')}`);
  if (r.sections.length) parts.push(`AOI sections: ${r.sections.join(', ')}`);
  return parts.join('; ');
};

/** The record as label -> text rows, in reading order (used by the page, the CSV and the Markdown). */
export function recordRows(r: GlossaryRecord): [string, string][] {
  const amount = r.cells ? r.cells : r.count !== null ? `${n(r.count)} features` : '';
  return [
    ['Name', r.name],
    ['Group', r.group],
    ['What it shows', r.what],
    ['Publisher / owner', r.publisher],
    ['Dataset', r.dataset],
    ['How our copy was obtained', r.obtained],
    ['Source file', r.sourceFile],
    ['Date of the data', r.dataDate ? `${r.dataDate} (${r.dataDateFrom ?? ''})` : 'not recorded'],
    ['Newest date inside the data', r.newestInData ?? ''],
    ['Copy obtained', r.obtainedDate ?? ''],
    ['Source file dated', r.sourceFileDate ?? ''],
    ['Tiles / index built', r.builtDate ?? ''],
    ['How current', `${r.rating} — ${r.ratingReason}`],
    ['Kind of data', r.nature],
    ['How much to rely on it', r.rely],
    ['How the app uses it', usesWords(r)],
    ['Coverage', r.coverage],
    ['Geometry', r.kind],
    ['Amount', amount],
    ['File size', sizeWords(r.bytes)],
    ['Coordinate system', r.crs ?? ''],
    ['Updates by itself', r.updates],
    ['How to refresh', r.refresh],
    ['Licence or terms', r.licence],
    ['Map credit', r.credit ?? ''],
    ['Not recorded yet', r.notRecorded.join(', ')],
  ];
}

const csvCell = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function glossaryCsv(g: Glossary): string {
  const head = ['Id', ...recordRows(g.layers[0]!).map(([k]) => k)];
  const lines = [head.map(csvCell).join(',')];
  for (const r of g.layers) lines.push([r.id, ...recordRows(r).map(([, v]) => v)].map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

export function glossaryMarkdown(g: Glossary): string {
  const out: string[] = [
    '# Layer glossary',
    '',
    `Made ${g.generated.slice(0, 10)}. Preliminary prospecting information only.`,
    '',
    `**Do any layers update by themselves?** ${g.note.replace(/^Preliminary prospecting information\. /, '')}`,
    '',
  ];
  let group = '';
  for (const r of [...g.layers].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))) {
    if (r.group !== group) {
      group = r.group;
      out.push(`## ${group}`, '');
    }
    out.push(`### ${r.name}`, '');
    for (const [k, v] of recordRows(r).slice(1)) if (v && k !== 'Group') out.push(`- **${k}:** ${v.replace(/\|/g, '/')}`);
    out.push('');
  }
  return out.join('\n');
}

export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
