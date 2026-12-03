// Research done outside the app, brought in from a CSV (spec 04 feature 14): one row per note / link / contact with
// the property's PFI. The preview says what each record would gain; adding appends notes (never overwrites), adds
// links that are not there yet and adds the contacts. Rows for properties outside this AOI's layout are left out.
import { CONTACT_STATUSES, type Contact } from '@webgis/geometry/titles';
import { api } from '../api';
import type { LandownerData, ResearchRecord } from './landownerActions';

export interface ImportRow {
  summary: string;
  apply: (() => Promise<boolean>) | null;
}

/** RFC 4180-ish CSV: quoted fields, doubled quotes, CR/LF line ends. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export function importPreview(text: string, data: LandownerData): ImportRow[] {
  const rows = parseCsv(text);
  if (rows.length < 2) return [{ summary: 'The file has no rows under its header.', apply: null }];
  const head = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string): string => (head.indexOf(name) >= 0 ? (r[head.indexOf(name)] ?? '').trim() : '');
  if (!head.includes('prop_pfi')) return [{ summary: 'The file needs a prop_pfi column (the property PFI).', apply: null }];
  const keyOf = new Map(data.properties.map((p) => [p.pfi, p.researchKey]));
  const pfisOf = new Map<string, string[]>();
  for (const p of data.properties) pfisOf.set(p.researchKey, [...(pfisOf.get(p.researchKey) ?? []), p.pfi]);
  const ownersOf = new Map(data.properties.map((p) => [p.researchKey, p.owners.owners]));
  const byKey = new Map<string, { notes: string[]; links: string[]; contacts: Contact[] }>();
  const outside = new Set<string>();
  for (const r of rows.slice(1)) {
    const pfi = col(r, 'prop_pfi').replace(/^0+/, '');
    const key = keyOf.get(pfi);
    if (!key) {
      if (pfi) outside.add(pfi);
      continue;
    }
    const g = byKey.get(key) ?? { notes: [], links: [], contacts: [] };
    if (col(r, 'notes')) g.notes.push(col(r, 'notes'));
    if (col(r, 'link')) g.links.push(col(r, 'link'));
    if (col(r, 'contact_name') || col(r, 'phone') || col(r, 'email') || col(r, 'business')) {
      const status = col(r, 'status');
      g.contacts.push({
        id: `ct-${Math.random().toString(16).slice(2, 12)}`,
        name: col(r, 'contact_name'),
        business: col(r, 'business'),
        phone: col(r, 'phone'),
        email: col(r, 'email'),
        status: (CONTACT_STATUSES as readonly string[]).includes(status) ? (status as Contact['status']) : 'unverified lead',
        source: col(r, 'source'),
        checked: /^\d{4}-\d{2}-\d{2}$/.test(col(r, 'checked')) ? col(r, 'checked') : '',
        note: col(r, 'contact_note'),
      });
    }
    byKey.set(key, g);
  }
  const out: ImportRow[] = [...byKey].map(([key, g]) => {
    const pfis = pfisOf.get(key) ?? [];
    return {
      summary: `Properties ${pfis.join(', ')}: ${g.notes.length} note(s) added to the end of the notes, ${g.links.length} link(s), ${g.contacts.length} contact(s).`,
      apply: async () => {
        const rec = await api<ResearchRecord>(`/api/research/${key}`);
        const notes = g.notes.length ? [rec.notes.trim(), `Imported ${new Date().toISOString().slice(0, 10)}:`, ...g.notes].filter(Boolean).join('\n\n') : rec.notes;
        const links = [...new Set([...rec.links, ...g.links])];
        await api(`/api/research/${key}`, {
          method: 'POST',
          body: { basedOn: rec.revision, notes, links, contacts: [...rec.contacts, ...g.contacts], owners: ownersOf.get(key) ?? [], pfis: [...new Set([...rec.pfis, ...pfis])] },
        });
        return true;
      },
    };
  });
  if (outside.size) out.push({ summary: `${outside.size} propert${outside.size === 1 ? 'y is' : 'ies are'} not in this AOI's layout and will be left out.`, apply: null });
  if (!out.length) out.push({ summary: 'Nothing in the file matches this AOI.', apply: null });
  return out;
}
