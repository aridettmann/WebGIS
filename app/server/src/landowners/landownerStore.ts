// Landowner data in the shared folder (docs/aoi-model.md, "Landowners (as built)"). Personal information: owner
// names, title documents, contacts and research notes. Nothing here is ever logged; error messages never quote it.
//
//   <shared>/titles/<sha256>.pdf            original title PDFs, unchanged, named by content (stored once)
//   <shared>/titles/<sha256>.json           one record per title: what was read, owners, link to properties, bin
//   <shared>/ownership/<pfi>.json           owners confirmed by other means (not registry-verified)
//   <shared>/research/<key>.json            notes, links, status, contacts, files of one owner (own-…) or property (prop-…)
//   <shared>/research/history/<key>/<n>.json every saved revision of a research record (restorable)
//   <shared>/research/files/<sha256>        research attachments, by content
//   <shared>/orders/<aoiId>.json            order-list downloads and documents received (history only)
//
// Every record keeps `revision`; saves name the revision they were based on (409 when it changed meanwhile). Titles
// and ownership keep their earlier states in `history` (latest 50), research in its history folder.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONTACT_STATUSES, RESEARCH_STATUSES, cleanOwners, ownerSetKey, type Contact, type Extracted } from '@webgis/geometry/titles';
import { ApiError, badRequest, notFound } from '../errors.ts';
import { isMissing, listDir, readJson, readJsonLimited, writeJsonAtomic } from '../files.ts';

export const SHA = /^[a-f0-9]{64}$/;
export const PFI = /^\d{1,12}$/;
export const RESEARCH_KEY = /^(?:own-[a-f0-9]{16}|prop-\d{1,12})$/;
const HISTORY_LIMIT = 50;

export interface TitleLinkRecord {
  /** Properties this title is filed under. */
  pfis: string[];
  /** Parcel references (SPI) it covers, when they match parcels of those properties. */
  parcels: string[];
  method: 'parcel' | 'chosen' | 'none';
  confirmed: boolean;
  /** Plain words when not confirmed ("owner from upload, parcel not confirmed: …"). */
  reason: string | null;
}

export interface TitleRecord {
  id: string;
  kind: 'title';
  filename: string;
  bytes: number;
  pages: number;
  uploadedBy: string;
  uploadedAt: string;
  extracted: Extracted;
  owners: string[];
  ownersFrom: 'title' | 'typed';
  link: TitleLinkRecord;
  binned: { by: string; at: string } | null;
  revision: number;
  updatedBy: string;
  updatedAt: string;
  /** Where the record came from when migrated (old app ids only, no paths). */
  migratedFrom?: Record<string, unknown>;
  history: { revision: number; by: string; at: string; change: string; before: Partial<TitleRecord> }[];
}

export interface OwnershipRecord {
  pfi: string;
  entries: { id: string; owners: string[]; parcels: string[]; by: string; at: string; note: string }[];
  revision: number;
  history: { revision: number; by: string; at: string; before: OwnershipRecord['entries'] }[];
}

export interface ResearchFile {
  id: string;
  filename: string;
  bytes: number;
  uploadedBy: string;
  uploadedAt: string;
  binned: boolean;
}

export interface ResearchRecord {
  key: string;
  /** The owner set this record belongs to (own-…), or the property (prop-…). */
  owners: string[];
  pfis: string[];
  status: (typeof RESEARCH_STATUSES)[number];
  reportedOwner: string;
  notes: string;
  links: string[];
  contacts: Contact[];
  files: ResearchFile[];
  revision: number;
  updatedBy: string;
  updatedAt: string;
}

export interface OrderEvent {
  at: string;
  by: string;
  kind: 'download' | 'received' | 'legacy-batch';
  properties: number;
  parcels: number;
  titleRows: number;
  notIncluded: number;
  attached?: number;
  needsProperty?: number;
  alreadyHeld?: number;
  note?: string;
}

export const researchKeyFor = (owners: readonly string[], pfi: string): string =>
  owners.length ? `own-${createHash('sha256').update(ownerSetKey(owners)).digest('hex').slice(0, 16)}` : `prop-${pfi}`;

const str = (v: unknown, max: number): string => String(v ?? '').replace(/\r\n/g, '\n').slice(0, max);
const oneLine = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function checkContacts(raw: unknown): Contact[] {
  if (!Array.isArray(raw) || raw.length > 100) throw badRequest('Contacts must be a list of at most 100 rows.');
  return raw.map((c, i) => {
    if (!c || typeof c !== 'object') throw badRequest(`Contact row ${i + 1} is not readable.`);
    const o = c as Record<string, unknown>;
    const status = CONTACT_STATUSES.includes(o.status as never) ? (o.status as Contact['status']) : 'unverified lead';
    const checked = /^\d{4}-\d{2}-\d{2}$/.test(String(o.checked ?? '')) ? String(o.checked) : '';
    const id = /^[a-z0-9-]{1,40}$/.test(String(o.id ?? '')) ? String(o.id) : `ct-${randomBytes(5).toString('hex')}`;
    return {
      id,
      name: oneLine(o.name, 200),
      business: oneLine(o.business, 200),
      phone: oneLine(o.phone, 60),
      email: oneLine(o.email, 200),
      status,
      source: oneLine(o.source, 500),
      checked,
      note: str(o.note, 2000),
    };
  });
}

export class LandownerStore {
  readonly root: string;
  private titleCache: { stamp: string; titles: TitleRecord[] } | null = null;

  constructor(sharedDataDir: string) {
    this.root = sharedDataDir;
  }

  private dir = (...parts: string[]): string => join(this.root, ...parts);

  // ---- titles --------------------------------------------------------------------------------
  titlePdfPath = (id: string): string => this.dir('titles', `${id}.pdf`);

  async titles(): Promise<TitleRecord[]> {
    const names = (await listDir(this.dir('titles'))).filter((n) => /^[a-f0-9]{64}\.json$/.test(n));
    const stamps = await Promise.all(names.map(async (n) => `${n}:${(await stat(this.dir('titles', n))).mtimeMs}`));
    const key = stamps.sort().join('|');
    if (this.titleCache?.stamp === key) return this.titleCache.titles;
    // An unreadable record is skipped (the PDF stays).
    const read = await Promise.allSettled(names.map((n) => readJsonLimited<TitleRecord>(this.dir('titles', n))));
    const titles = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    this.titleCache = { stamp: key, titles };
    return titles;
  }

  async title(id: string): Promise<TitleRecord> {
    if (!SHA.test(id)) throw badRequest('That is not a title id.');
    try {
      return await readJson<TitleRecord>(this.dir('titles', `${id}.json`));
    } catch (error) {
      if (isMissing(error)) throw notFound('That title is not in the library.');
      throw error;
    }
  }

  async hasTitle(id: string): Promise<boolean> {
    try {
      await stat(this.dir('titles', `${id}.json`));
      return true;
    } catch {
      return false;
    }
  }

  /** Stores a new title (PDF once, by content) and its record. */
  async addTitle(pdf: Buffer, record: TitleRecord): Promise<void> {
    await mkdir(this.dir('titles'), { recursive: true });
    const path = this.titlePdfPath(record.id);
    try {
      await stat(path);
    } catch {
      await writeFile(path, pdf, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
    await writeJsonAtomic(this.dir('titles', `${record.id}.json`), record);
    this.titleCache = null;
  }

  /** Changes a title record; `basedOn` must be its current revision. */
  async changeTitle(id: string, basedOn: number | null, by: string, change: string, edit: (t: TitleRecord) => void): Promise<TitleRecord> {
    const t = await this.title(id);
    if (basedOn !== null && basedOn !== t.revision) throw new ApiError(409, 'stale', 'This title changed meanwhile. It has been reloaded; please make the change again.', { latest: t });
    const before: Partial<TitleRecord> = { owners: t.owners, ownersFrom: t.ownersFrom, link: t.link, binned: t.binned };
    edit(t);
    const at = new Date().toISOString();
    t.history = [{ revision: t.revision, by, at, change, before }, ...(t.history ?? [])].slice(0, HISTORY_LIMIT);
    t.revision += 1;
    t.updatedBy = by;
    t.updatedAt = at;
    await writeJsonAtomic(this.dir('titles', `${id}.json`), t);
    this.titleCache = null;
    return t;
  }

  // ---- ownership confirmations -------------------------------------------------------------
  async ownership(pfi: string): Promise<OwnershipRecord> {
    if (!PFI.test(pfi)) throw badRequest('That is not a property id.');
    try {
      return await readJsonLimited<OwnershipRecord>(this.dir('ownership', `${pfi}.json`));
    } catch (error) {
      if (isMissing(error)) return { pfi, entries: [], revision: 0, history: [] };
      throw error;
    }
  }

  async ownershipMany(pfis: readonly string[]): Promise<Map<string, OwnershipRecord>> {
    const have = new Set(await listDir(this.dir('ownership')));
    const wanted = pfis.filter((p) => have.has(`${p}.json`));
    return new Map(await Promise.all(wanted.map(async (p) => [p, await this.ownership(p)] as const)));
  }

  async saveOwnership(pfi: string, basedOn: number, by: string, entries: OwnershipRecord['entries']): Promise<OwnershipRecord> {
    const now = await this.ownership(pfi);
    if (basedOn !== now.revision) throw new ApiError(409, 'stale', 'The owners of this property changed meanwhile. They have been reloaded; please make the change again.', { latest: now });
    const at = new Date().toISOString();
    const next: OwnershipRecord = {
      pfi,
      entries,
      revision: now.revision + 1,
      history: [{ revision: now.revision, by, at, before: now.entries }, ...now.history].slice(0, HISTORY_LIMIT),
    };
    await mkdir(this.dir('ownership'), { recursive: true });
    await writeJsonAtomic(this.dir('ownership', `${pfi}.json`), next);
    return next;
  }

  // ---- research -------------------------------------------------------------------------------
  emptyResearch(key: string): ResearchRecord {
    return { key, owners: [], pfis: [], status: 'To research', reportedOwner: '', notes: '', links: [], contacts: [], files: [], revision: 0, updatedBy: '', updatedAt: '' };
  }

  async research(key: string): Promise<ResearchRecord> {
    if (!RESEARCH_KEY.test(key)) throw badRequest('That is not a research record id.');
    try {
      return await readJsonLimited<ResearchRecord>(this.dir('research', `${key}.json`));
    } catch (error) {
      if (isMissing(error)) return this.emptyResearch(key);
      throw error;
    }
  }

  async researchMany(keys: readonly string[]): Promise<Map<string, ResearchRecord>> {
    const have = new Set(await listDir(this.dir('research')));
    const wanted = [...new Set(keys)].filter((k) => have.has(`${k}.json`));
    return new Map(await Promise.all(wanted.map(async (k) => [k, await this.research(k)] as const)));
  }

  /** Saves a research record (a new revision; the earlier one stays in the history folder). */
  async saveResearch(key: string, basedOn: number, by: string, patch: Partial<ResearchRecord>): Promise<ResearchRecord> {
    const now = await this.research(key);
    if (basedOn !== now.revision) throw new ApiError(409, 'stale', 'These notes changed meanwhile (someone else saved them). They have been reloaded; your last change was not saved.', { latest: now });
    const next: ResearchRecord = { ...now, ...patch, key, revision: now.revision + 1, updatedBy: by, updatedAt: new Date().toISOString() };
    await mkdir(this.dir('research', 'history', key), { recursive: true });
    if (now.revision > 0) await writeJsonAtomic(this.dir('research', 'history', key, `${now.revision}.json`), now);
    await writeJsonAtomic(this.dir('research', `${key}.json`), next);
    return next;
  }

  async researchHistory(key: string): Promise<{ revision: number; updatedBy: string; updatedAt: string }[]> {
    if (!RESEARCH_KEY.test(key)) throw badRequest('That is not a research record id.');
    const out: { revision: number; updatedBy: string; updatedAt: string }[] = [];
    for (const n of await listDir(this.dir('research', 'history', key))) {
      if (!/^\d+\.json$/.test(n)) continue;
      const r = await readJson<ResearchRecord>(this.dir('research', 'history', key, n));
      out.push({ revision: r.revision, updatedBy: r.updatedBy, updatedAt: r.updatedAt });
    }
    return out.sort((a, b) => b.revision - a.revision);
  }

  async researchRevision(key: string, revision: number): Promise<ResearchRecord> {
    if (!RESEARCH_KEY.test(key) || !Number.isInteger(revision) || revision < 1) throw badRequest('That revision does not exist.');
    try {
      return await readJson<ResearchRecord>(this.dir('research', 'history', key, `${revision}.json`));
    } catch (error) {
      if (isMissing(error)) throw notFound('That revision does not exist.');
      throw error;
    }
  }

  researchFilePath = (id: string): string => this.dir('research', 'files', id);

  async addResearchFile(data: Buffer): Promise<string> {
    const id = createHash('sha256').update(data).digest('hex');
    await mkdir(this.dir('research', 'files'), { recursive: true });
    await writeFile(this.researchFilePath(id), data, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    return id;
  }

  async readResearchFile(id: string): Promise<Buffer> {
    if (!SHA.test(id)) throw badRequest('That is not a file id.');
    try {
      return await readFile(this.researchFilePath(id));
    } catch (error) {
      if (isMissing(error)) throw notFound('That file is not in the library.');
      throw error;
    }
  }

  // ---- order history -------------------------------------------------------------------------
  async orders(aoiId: string): Promise<OrderEvent[]> {
    try {
      return (await readJson<{ events: OrderEvent[] }>(this.dir('orders', `${aoiId}.json`))).events ?? [];
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }

  async addOrderEvent(aoiId: string, event: OrderEvent): Promise<void> {
    const events = await this.orders(aoiId);
    await mkdir(this.dir('orders'), { recursive: true });
    await writeJsonAtomic(this.dir('orders', `${aoiId}.json`), { aoiId, events: [event, ...events].slice(0, 500) });
  }
}

export const cleanNames = cleanOwners;
