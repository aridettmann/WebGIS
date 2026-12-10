// Landowners endpoints (docs/aoi-model.md, "Landowners (as built)"): the AOI's properties with their parcels,
// titles, owners and research; title uploads (one PDF on a property, or many PDFs / a zip for the whole AOI); title
// changes (names, bin); owner confirmations; research notes with files and revisions; the Terrain order list (no
// status changes); the titles-and-SPIs export. The app never buys anything and never talks to Terrain.
// Personal information: nothing here is logged, and error messages never quote names, titles or notes.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  RESEARCH_STATUSES,
  cleanOwners,
  contactColour,
  extractTitle,
  landownerCount,
  ownerSetKey,
  propertyOwners,
  spiKey,
  terrainOrder,
  terrainPlans,
  type Extracted,
  type PropertyOwners,
} from '@webgis/geometry/titles';
import type { AoiStore } from '../aoiStore.ts';
import { ApiError, badRequest, checkId } from '../errors.ts';
import type { LandIndex } from '../landIndex.ts';
import { shapefile, type DbfField } from '../export/shapefile.ts';
import { safeName } from '../export/dwellingsExport.ts';
import { unzip, zip } from '../export/zip.ts';
import { LandownerStore, PFI, RESEARCH_KEY, checkContacts, researchKeyFor, type OwnershipRecord, type ResearchRecord, type TitleRecord } from './landownerStore.ts';
import { PropertyParcels, type Parcel } from './parcels.ts';
import { pdfText } from './pdfText.ts';
import type { AddressIndex } from '../addressIndex.ts';

const UPLOAD_LIMIT = 200 * 1024 * 1024;
const PDF_LIMIT = 40 * 1024 * 1024;

/** Runs a handler; anything unexpected becomes a plain 500 whose log line names only the error kind (no data). */
async function guard<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = (error as NodeJS.ErrnoException).code ?? (error as Error).name ?? 'Error';
    console.error(`landowners: ${what} failed (${code})`);
    throw new ApiError(500, 'server-error', `Something went wrong while ${what}. Nothing was changed.`);
  }
}

interface PropertyRow {
  pfi: string;
  propnum: string | null;
  areaHa: number | null;
  parcels: Omit<Parcel, 'geometry'>[];
  titles: TitleSummary[];
  confirmations: OwnershipRecord['entries'];
  confirmationsRevision: number;
  owners: PropertyOwners;
  researchKey: string;
  research: { status: string; contacts: number; notes: boolean; files: number; revision: number } | null;
  contactColour: string;
  /** Street addresses at the property (Vicmap Address), primary first; empty without the address index. */
  addresses: string[];
}

interface TitleSummary {
  id: string;
  filename: string;
  volume: string;
  folio: string;
  owners: string[];
  ownersFrom: TitleRecord['ownersFrom'];
  ownerType: string;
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

const summary = (t: TitleRecord): TitleSummary => ({
  id: t.id,
  filename: t.filename,
  volume: t.extracted.volume,
  folio: t.extracted.folio,
  owners: t.owners,
  ownersFrom: t.ownersFrom,
  ownerType: t.extracted.ownerType,
  tenure: t.extracted.tenure,
  coOwnership: t.extracted.coOwnership,
  registration: t.extracted.registration,
  readable: t.extracted.readable,
  parcels: t.link.parcels,
  confirmed: t.link.confirmed,
  reason: t.link.reason,
  binned: !!t.binned,
  uploadedBy: t.uploadedBy,
  uploadedAt: t.uploadedAt,
  revision: t.revision,
  address: t.extracted.address,
});

const NOT_CONFIRMED = 'Owner from upload, parcel not confirmed';

/** How a title's parcel references meet a property's parcels. */
function linkTo(extracted: Extracted, pfi: string, parcels: readonly Parcel[]): TitleRecord['link'] {
  const keys = new Set(parcels.map((p) => spiKey(p.spi)));
  const matched = extracted.spis.map(spiKey).filter((k) => keys.has(k));
  if (matched.length) return { pfis: [pfi], parcels: [...new Set(matched)], method: 'parcel', confirmed: true, reason: null };
  const why = !extracted.readable
    ? 'no text could be read from this PDF (a scan?): type the owner names'
    : !extracted.spis.length
      ? extracted.matchingNote || 'no parcel reference could be read from the title'
      : "the title's parcel reference does not match this property's parcels";
  return { pfis: [pfi], parcels: [], method: 'chosen', confirmed: false, reason: `${NOT_CONFIRMED}: ${why}.` };
}

const pdfMagic = (b: Buffer): boolean => b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-';
const zipMagic = (b: Buffer): boolean => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;
const fileNameOf = (raw: unknown, fallback: string): string => {
  let s = String(raw ?? '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep as is
  }
  s = s.replace(/^.*[\\/]/, '').replace(/[^\w .()-]/g, '_').slice(0, 150).trim();
  return s || fallback;
};

export interface LandownerExports {
  titleParcels: (id: string, vid: string, withOwners: boolean) => Promise<{ rows: Record<string, string | number>[]; features: { geometry: Polygon | MultiPolygon; values: Record<string, string | number> }[]; properties: number; withTitle: number; ownersKnown: number }>;
}

export function registerLandownerRoutes(app: FastifyInstance, opts: { shared: string; store: AoiStore; land: LandIndex; parcels: PropertyParcels; user: string; addresses?: AddressIndex }): LandownerExports {
  const lo = new LandownerStore(opts.shared);
  const { store, land, parcels, user } = opts;

  for (const type of ['application/pdf', 'application/zip', 'application/x-zip-compressed', 'application/octet-stream']) {
    app.addContentTypeParser(type, { parseAs: 'buffer', bodyLimit: UPLOAD_LIMIT }, (_req, body, done) => done(null, body));
  }

  interface AoiProperties {
    name: string;
    pfis: string[];
    /** The whole property's outline (land index): parcels and titles are worked out from it. */
    geometry: Map<string, Polygon | MultiPolygon>;
    meta: Map<string, { propnum: string | null; areaHa: number | null }>;
    /** Part of a property (Edit layout, "Use part of a property"): the parcels the layout uses and their saved shape. */
    parts: Map<string, { parcelPfis: Set<string>; geometry: Polygon | MultiPolygon | null }>;
  }

  async function aoiProperties(id: string, vid: string): Promise<AoiProperties> {
    const detail = await store.readAoi(id); // only its name: store.get would look up every version too
    type SavedPiece = { kind?: string; pfi?: string; origin?: string; parcelPfis?: unknown; geometry?: Polygon | MultiPolygon };
    const version = (await store.version(id, vid, 'latest')) as unknown as { pieces?: SavedPiece[] };
    // A property kept as its old saved shape (origin legacy-property) is still that property: it has an owner too.
    const isProperty = (p: SavedPiece): boolean => p.kind === 'property' || p.kind === 'split' || p.kind === undefined || (p.kind === 'shape' && p.origin === 'legacy-property');
    // So is part of a property (some of its parcels): the owner of those parcels is a landowner of the AOI.
    const isPart = (p: SavedPiece): boolean => p.kind === 'shape' && p.origin === 'parcels' && Array.isArray(p.parcelPfis);
    const pieces = (version.pieces ?? []).filter((p) => p.pfi);
    const whole = new Set(pieces.filter(isProperty).map((p) => String(p.pfi)));
    const parts: AoiProperties['parts'] = new Map();
    for (const p of pieces.filter(isPart)) {
      const pfi = String(p.pfi);
      if (whole.has(pfi)) continue; // the whole property is in the layout too
      const g = p.geometry?.type === 'Polygon' || p.geometry?.type === 'MultiPolygon' ? p.geometry : null;
      const had = parts.get(pfi);
      parts.set(pfi, { parcelPfis: new Set([...(had?.parcelPfis ?? []), ...(p.parcelPfis as unknown[]).map(String)]), geometry: had ? null : g });
    }
    const pfis = [...new Set(pieces.filter((p) => isProperty(p) || isPart(p)).map((p) => String(p.pfi)))];
    const geometry = new Map<string, Polygon | MultiPolygon>();
    const meta = new Map<string, { propnum: string | null; areaHa: number | null }>();
    if (pfis.length) {
      const fc = land.properties(pfis);
      for (const f of fc.features) {
        geometry.set(f.id, f.geometry as Polygon | MultiPolygon);
        meta.set(f.id, { propnum: f.properties.propnum, areaHa: f.properties.areaHa });
      }
    }
    return { name: String(detail.name ?? id), pfis, geometry, meta, parts };
  }

  /** The parcels of a property the layout uses: all of them, or only the chosen ones for part of a property. */
  function layoutParcels(aoi: AoiProperties, pfi: string): Parcel[] {
    const all = parcelsOf(pfi, aoi.geometry.get(pfi));
    const part = aoi.parts.get(pfi);
    if (!part) return all;
    const chosen = all.filter((p) => part.parcelPfis.has(p.parcelPfi));
    return chosen.length ? chosen : all; // parcel ids changed since the layout was saved: show every parcel rather than none
  }

  /** What the map draws for a property: the saved shape for part of a property (when one piece holds it), else the whole property. */
  const drawnShape = (aoi: AoiProperties, pfi: string): Polygon | MultiPolygon | undefined => aoi.parts.get(pfi)?.geometry ?? aoi.geometry.get(pfi);

  function parcelsOf(pfi: string, g: Polygon | MultiPolygon | undefined): Parcel[] {
    if (!g || !parcels.available()) return [];
    try {
      return parcels.of(pfi, g);
    } catch {
      return [];
    }
  }

  async function landowners(id: string, vid: string) {
    const aoi = await aoiProperties(id, vid);
    const titles = await lo.titles();
    const byPfi = new Map<string, TitleRecord[]>();
    for (const t of titles) for (const p of t.link.pfis) (byPfi.get(p) ?? byPfi.set(p, []).get(p)!).push(t);
    const owned = await lo.ownershipMany(aoi.pfis);
    const rows: PropertyRow[] = [];
    for (const pfi of aoi.pfis) {
      const ps = layoutParcels(aoi, pfi);
      const ts = byPfi.get(pfi) ?? [];
      const conf = owned.get(pfi);
      const owners = propertyOwners(
        ps.map((p) => p.spi),
        ts.map((t) => ({ id: t.id, owners: t.owners, parcels: t.link.parcels, confirmed: t.link.confirmed, binned: !!t.binned, ownerType: t.extracted.ownerType })),
        (conf?.entries ?? []).map((e) => ({ owners: e.owners, parcels: e.parcels })),
      );
      rows.push({
        pfi,
        propnum: aoi.meta.get(pfi)?.propnum ?? null,
        areaHa: aoi.meta.get(pfi)?.areaHa ?? null,
        parcels: ps.map(({ geometry: _g, ...rest }) => rest),
        titles: ts.map(summary),
        confirmations: conf?.entries ?? [],
        confirmationsRevision: conf?.revision ?? 0,
        owners,
        researchKey: researchKeyFor(owners.owners, pfi),
        research: null,
        contactColour: 'grey',
        addresses: [],
      });
    }
    let addresses: Record<string, string[]> = {};
    try {
      addresses = opts.addresses?.atProperties(rows.map((r) => r.pfi)) ?? {};
    } catch {
      addresses = {};
    }
    for (const r of rows) r.addresses = addresses[r.pfi] ?? [];
    const research = await lo.researchMany(rows.map((r) => r.researchKey));
    for (const r of rows) {
      const rec = research.get(r.researchKey);
      if (rec) {
        r.research = { status: rec.status, contacts: rec.contacts.length, notes: !!rec.notes.trim(), files: rec.files.filter((f) => !f.binned).length, revision: rec.revision };
        r.contactColour = contactColour(rec.contacts);
      }
    }
    const count = landownerCount(rows.map((r) => r.owners));
    const features = aoi.pfis
      .filter((p) => drawnShape(aoi, p))
      .map((pfi) => ({ type: 'Feature' as const, id: pfi, properties: { pfi }, geometry: drawnShape(aoi, pfi)! }));
    return {
      aoiId: id,
      variationId: vid,
      properties: rows,
      geometry: { type: 'FeatureCollection' as const, features },
      counts: {
        properties: rows.length,
        ownersKnown: count.known,
        unknownProperties: count.unknownProperties,
        titlesToGet: rows.filter((r) => r.owners.titleStatus === 'none').length,
        parcelsAvailable: parcels.available(),
      },
      orders: await lo.orders(id),
    };
  }

  // Edit layout, "Use part of a property": the parcels of one property (parcel id, SPI, area, shape). Parcel
  // references only; nothing about owners.
  app.get<{ Params: { pfi: string } }>('/api/land/parcels/:pfi', async (req) => {
    const pfi = String(req.params.pfi);
    if (!/^\d{1,12}$/.test(pfi)) throw badRequest('That property id is not valid.');
    if (!parcels.available()) throw new ApiError(503, 'no-parcels', 'The parcel map is not available on this computer, so a property cannot be divided into parcels here.');
    const g = land.properties([pfi]).features[0]?.geometry as Polygon | MultiPolygon | undefined;
    if (!g) throw new ApiError(404, 'not-found', 'That property is not in the property map.');
    return {
      pfi,
      parcels: parcels.of(pfi, g).map((p) => ({ parcelPfi: p.parcelPfi, spi: p.spi, areaHa: p.areaHa, crown: p.crown, geometry: p.geometry })),
    };
  });

  app.get<{ Params: { id: string; vid: string } }>('/api/aois/:id/variations/:vid/landowners', async (req) =>
    guard('reading the landowners', () => landowners(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'))),
  );

  // ---- titles ---------------------------------------------------------------------------------
  /** Reads, stores and links one PDF. `pfi`: the property chosen; else the AOI's parcels decide. */
  async function takeTitle(
    pdf: Buffer,
    filename: string,
    target: { pfi: string; geometry: Polygon | MultiPolygon | undefined } | { aoi: { pfis: string[]; geometry: Map<string, Polygon | MultiPolygon> } },
  ): Promise<{ outcome: 'attached' | 'needs-property' | 'already-held' | 'not-a-pdf'; titleId: string | null; pfis: string[]; reason: string | null }> {
    if (!pdfMagic(pdf)) return { outcome: 'not-a-pdf', titleId: null, pfis: [], reason: 'This file is not a PDF.' };
    if (pdf.length > PDF_LIMIT) return { outcome: 'not-a-pdf', titleId: null, pfis: [], reason: 'This PDF is too large (over 40 MB).' };
    const id = createHash('sha256').update(pdf).digest('hex');
    if (await lo.hasTitle(id)) {
      const t = await lo.title(id);
      if ('pfi' in target && !t.link.pfis.includes(target.pfi)) {
        const link = linkTo(t.extracted, target.pfi, parcelsOf(target.pfi, target.geometry));
        const next = await lo.changeTitle(id, null, user, 'filed under another property', (x) => {
          x.link = { ...x.link, pfis: [...x.link.pfis, target.pfi], parcels: [...new Set([...x.link.parcels, ...link.parcels])], confirmed: x.link.confirmed || link.confirmed };
          if (x.binned) x.binned = null;
        });
        return { outcome: 'already-held', titleId: id, pfis: next.link.pfis, reason: 'This title was already in the library; it is now also filed under this property.' };
      }
      return { outcome: 'already-held', titleId: id, pfis: t.link.pfis, reason: 'This title is already in the library.' };
    }
    let text = '';
    let pages = 0;
    try {
      ({ text, pages } = await pdfText(pdf));
    } catch {
      text = '';
    }
    const extracted = extractTitle(text);
    let link: TitleRecord['link'];
    if ('pfi' in target) link = linkTo(extracted, target.pfi, parcelsOf(target.pfi, target.geometry));
    else {
      const keys = new Set(extracted.spis.map(spiKey));
      const hits = new Map<string, string[]>();
      for (const pfi of target.aoi.pfis) {
        const ps = parcelsOf(pfi, target.aoi.geometry.get(pfi)).map((p) => spiKey(p.spi)).filter((k) => keys.has(k));
        if (ps.length) hits.set(pfi, ps);
      }
      link = hits.size
        ? { pfis: [...hits.keys()], parcels: [...new Set([...hits.values()].flat())], method: 'parcel', confirmed: true, reason: null }
        : {
            pfis: [],
            parcels: [],
            method: 'none',
            confirmed: false,
            reason: !extracted.readable ? 'No text could be read from this PDF: choose its property and type the owner names.' : "Its parcel reference matches no property of this AOI's layout: choose its property.",
          };
    }
    const at = new Date().toISOString();
    const record: TitleRecord = {
      id,
      kind: 'title',
      filename,
      bytes: pdf.length,
      pages,
      uploadedBy: user,
      uploadedAt: at,
      extracted,
      owners: cleanOwners(extracted.owners),
      ownersFrom: 'title',
      link,
      binned: null,
      revision: 1,
      updatedBy: user,
      updatedAt: at,
      history: [],
    };
    await lo.addTitle(pdf, record);
    return { outcome: link.pfis.length ? 'attached' : 'needs-property', titleId: id, pfis: link.pfis, reason: link.reason };
  }

  // One PDF dropped on a property (its card or the map).
  app.post<{ Querystring: { pfi?: string; name?: string } }>('/api/titles', async (req) =>
    guard('adding the title', async () => {
      const pfi = String(req.query.pfi ?? '');
      if (!PFI.test(pfi)) throw badRequest('Drop the title on a property.');
      const body = req.body;
      if (!Buffer.isBuffer(body)) throw badRequest('Send the PDF itself.');
      const g = land.properties([pfi]).features[0]?.geometry as Polygon | MultiPolygon | undefined;
      const result = await takeTitle(body, fileNameOf(req.query.name, 'title.pdf'), { pfi, geometry: g });
      if (result.outcome === 'not-a-pdf') throw badRequest(result.reason!);
      return result;
    }),
  );

  // "Add what you bought": PDFs or the zip from Terrain, for the whole AOI.
  app.post<{ Params: { id: string; vid: string }; Querystring: { name?: string } }>('/api/aois/:id/variations/:vid/landowners/import', async (req) =>
    guard('adding the documents', async () => {
      const id = checkId(req.params.id, 'AOI');
      const vid = checkId(req.params.vid, 'variation');
      const body = req.body;
      if (!Buffer.isBuffer(body)) throw badRequest('Send the PDF or zip file itself.');
      const aoi = await aoiProperties(id, vid);
      const name = fileNameOf(req.query.name, 'document.pdf');
      let files: { name: string; data: Buffer }[];
      if (zipMagic(body)) {
        try {
          files = unzip(body);
        } catch (error) {
          throw badRequest(`That zip file could not be opened (${(error as Error).message}).`);
        }
      } else files = [{ name, data: body }];
      const results: { file: string; outcome: string; titleId: string | null; pfis: string[]; reason: string | null }[] = [];
      for (const f of files) {
        const fname = fileNameOf(f.name, 'document.pdf');
        if (!/\.pdf$/i.test(fname) && !pdfMagic(f.data)) {
          results.push({ file: fname, outcome: 'skipped', titleId: null, pfis: [], reason: 'Not a PDF.' });
          continue;
        }
        results.push({ file: fname, ...(await takeTitle(f.data, fname, { aoi })) });
      }
      const n = (o: string): number => results.filter((r) => r.outcome === o).length;
      await lo.addOrderEvent(id, { at: new Date().toISOString(), by: user, kind: 'received', properties: new Set(results.flatMap((r) => r.pfis)).size, parcels: 0, titleRows: 0, notIncluded: 0, attached: n('attached'), needsProperty: n('needs-property'), alreadyHeld: n('already-held') });
      return { results };
    }),
  );

  app.get<{ Params: { tid: string } }>('/api/titles/:tid/pdf', async (req, reply: FastifyReply) =>
    guard('opening the title', async () => {
      const t = await lo.title(req.params.tid);
      const { readFile } = await import('node:fs/promises');
      const data = await readFile(lo.titlePdfPath(t.id));
      return reply.type('application/pdf').header('content-disposition', `inline; filename="${fileNameOf(t.filename, 'title.pdf')}"`).send(data);
    }),
  );

  // Names corrected inline, filed under a property, bin / restore.
  app.post<{ Params: { tid: string }; Body: Record<string, unknown> }>('/api/titles/:tid', async (req) =>
    guard('changing the title', async () => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const basedOn = Number(b.basedOn);
      if (!Number.isInteger(basedOn)) throw badRequest('Say which revision of the title this change is based on.');
      let change = '';
      return lo.changeTitle(req.params.tid, basedOn, user, 'edit', (t) => {
        if (b.owners !== undefined) {
          if (!Array.isArray(b.owners)) throw badRequest('Owner names must be a list.');
          t.owners = cleanOwners(b.owners);
          t.ownersFrom = 'typed';
          change = 'owner names';
        }
        if (b.binned !== undefined) {
          t.binned = b.binned ? { by: user, at: new Date().toISOString() } : null;
          change = b.binned ? 'binned' : 'restored';
        }
        if (typeof b.pfi === 'string') {
          if (!PFI.test(b.pfi)) throw badRequest('Choose a property.');
          const g = land.properties([b.pfi]).features[0]?.geometry as Polygon | MultiPolygon | undefined;
          const link = linkTo(t.extracted, b.pfi, parcelsOf(b.pfi, g));
          t.link = t.link.pfis.length ? { ...t.link, pfis: [...new Set([...t.link.pfis, b.pfi])], parcels: [...new Set([...t.link.parcels, ...link.parcels])], confirmed: t.link.confirmed || link.confirmed } : link;
          change = 'filed under a property';
        }
        if (!change) throw badRequest('Nothing to change.');
      });
    }),
  );

  // ---- owners confirmed by other means ------------------------------------------------------
  app.post<{ Params: { pfi: string }; Body: Record<string, unknown> }>('/api/ownership/:pfi', async (req) =>
    guard('saving the owners', async () => {
      const pfi = req.params.pfi;
      if (!PFI.test(pfi)) throw badRequest('That is not a property id.');
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (!Array.isArray(b.entries) || b.entries.length > 20) throw badRequest('Send the list of owner confirmations.');
      const at = new Date().toISOString();
      const entries = (b.entries as Record<string, unknown>[]).map((e, i) => {
        const owners = cleanOwners(e?.owners);
        if (!owners.length) throw badRequest(`Confirmation ${i + 1} has no owner name.`);
        return {
          id: /^[a-z0-9-]{1,40}$/.test(String(e.id ?? '')) ? String(e.id) : `oc-${createHash('sha256').update(`${pfi}${at}${i}`).digest('hex').slice(0, 10)}`,
          owners,
          parcels: Array.isArray(e.parcels) ? e.parcels.map((p) => String(p).slice(0, 80)).slice(0, 200) : [],
          by: typeof e.by === 'string' && e.by ? e.by.slice(0, 80) : user,
          at: typeof e.at === 'string' && e.at ? e.at.slice(0, 40) : at,
          note: String(e.note ?? '').slice(0, 1000),
        };
      });
      return lo.saveOwnership(pfi, Number(b.basedOn ?? 0), user, entries);
    }),
  );

  // ---- research -------------------------------------------------------------------------------
  app.get<{ Params: { key: string } }>('/api/research/:key', async (req) => guard('reading the notes', () => lo.research(req.params.key)));

  app.post<{ Params: { key: string }; Body: Record<string, unknown> }>('/api/research/:key', async (req) =>
    guard('saving the notes', async () => {
      const key = req.params.key;
      if (!RESEARCH_KEY.test(key)) throw badRequest('That is not a research record id.');
      const b = (req.body ?? {}) as Record<string, unknown>;
      const basedOn = Number(b.basedOn);
      if (!Number.isInteger(basedOn) || basedOn < 0) throw badRequest('Say which revision these notes are based on.');
      const patch: Partial<ResearchRecord> = {};
      if (b.notes !== undefined) patch.notes = String(b.notes).slice(0, 50_000);
      if (b.reportedOwner !== undefined) patch.reportedOwner = String(b.reportedOwner).slice(0, 500);
      if (b.status !== undefined) {
        if (!RESEARCH_STATUSES.includes(b.status as never)) throw badRequest('Choose one of the research statuses.');
        patch.status = b.status as ResearchRecord['status'];
      }
      if (b.links !== undefined) {
        if (!Array.isArray(b.links) || b.links.length > 100) throw badRequest('Links must be a list of at most 100.');
        patch.links = b.links.map((l) => String(l).trim().slice(0, 1000)).filter(Boolean);
      }
      if (b.contacts !== undefined) patch.contacts = checkContacts(b.contacts);
      if (b.owners !== undefined) patch.owners = cleanOwners(b.owners);
      if (b.pfis !== undefined) patch.pfis = Array.isArray(b.pfis) ? b.pfis.map(String).filter((p) => PFI.test(p)).slice(0, 500) : [];
      if (b.binFile !== undefined || b.restoreFile !== undefined) {
        const now = await lo.research(key);
        const target = String(b.binFile ?? b.restoreFile);
        patch.files = now.files.map((f) => (f.id === target ? { ...f, binned: b.binFile !== undefined } : f));
      }
      return lo.saveResearch(key, basedOn, user, patch);
    }),
  );

  app.post<{ Params: { key: string }; Querystring: { name?: string; basedOn?: string } }>('/api/research/:key/files', async (req) =>
    guard('adding the file', async () => {
      const key = req.params.key;
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Send the file itself.');
      if (body.length > PDF_LIMIT) throw badRequest('That file is too large (over 40 MB).');
      const now = await lo.research(key);
      const id = await lo.addResearchFile(body);
      const files = now.files.some((f) => f.id === id)
        ? now.files.map((f) => (f.id === id ? { ...f, binned: false } : f))
        : [...now.files, { id, filename: fileNameOf(req.query.name, 'file'), bytes: body.length, uploadedBy: user, uploadedAt: new Date().toISOString(), binned: false }];
      return lo.saveResearch(key, Number(req.query.basedOn ?? now.revision), user, { files });
    }),
  );

  app.get<{ Params: { key: string; fid: string } }>('/api/research/:key/files/:fid', async (req, reply: FastifyReply) =>
    guard('opening the file', async () => {
      const rec = await lo.research(req.params.key);
      const f = rec.files.find((x) => x.id === req.params.fid);
      if (!f) throw new ApiError(404, 'not-found', 'That file is not attached to these notes.');
      const data = await lo.readResearchFile(f.id);
      return reply.type('application/octet-stream').header('content-disposition', `attachment; filename="${fileNameOf(f.filename, 'file')}"`).send(data);
    }),
  );

  app.get<{ Params: { key: string } }>('/api/research/:key/history', async (req) => guard('reading the history', async () => ({ revisions: await lo.researchHistory(req.params.key) })));

  app.get<{ Params: { key: string; rev: string } }>('/api/research/:key/history/:rev', async (req) => guard('reading the revision', () => lo.researchRevision(req.params.key, Number(req.params.rev))));

  app.post<{ Params: { key: string }; Body: { revision?: unknown; basedOn?: unknown } }>('/api/research/:key/restore', async (req) =>
    guard('restoring the notes', async () => {
      const old = await lo.researchRevision(req.params.key, Number(req.body?.revision));
      const { key: _k, revision: _r, updatedBy: _u, updatedAt: _a, ...content } = old;
      return lo.saveResearch(req.params.key, Number(req.body?.basedOn), user, content);
    }),
  );

  // ---- the Terrain order list (prepared here, bought by the user in Terrain) ------------------
  app.post<{ Params: { id: string; vid: string }; Body: { pfis?: unknown } }>('/api/aois/:id/variations/:vid/landowners/order', async (req) =>
    guard('preparing the order list', async () => {
      const id = checkId(req.params.id, 'AOI');
      const vid = checkId(req.params.vid, 'variation');
      const wanted = Array.isArray(req.body?.pfis) ? new Set(req.body.pfis.map(String)) : null;
      if (!wanted || !wanted.size) throw badRequest('Tick at least one property.');
      const data = await landowners(id, vid);
      const chosen = data.properties.filter((p) => wanted.has(p.pfi));
      const parcelsOut: { pfi: string; parcelPfi: string; spi: string; address: string }[] = [];
      let held = 0;
      for (const p of chosen) {
        const titled = new Set(p.owners.titledParcels);
        for (const parcel of p.parcels) {
          if (titled.has(spiKey(parcel.spi))) {
            held += 1; // a title is already held for this parcel: left out
            continue;
          }
          parcelsOut.push({ pfi: p.pfi, parcelPfi: parcel.parcelPfi, spi: parcel.spi, address: p.addresses[0] ?? '' });
        }
      }
      const order = terrainOrder(parcelsOut);
      const plans = terrainPlans(parcelsOut.map((p) => p.spi));
      const name = safeName((await store.readAoi(id)).name ?? id);
      await lo.addOrderEvent(id, { at: new Date().toISOString(), by: user, kind: 'download', properties: chosen.length, parcels: parcelsOut.length, titleRows: order.titleRows, notIncluded: order.notIncluded.length, note: held ? `${held} parcels already have a title and were left out` : undefined });
      return {
        fileName: `${name} - TITLES - Terrain upload.csv`,
        titlesCsv: order.titlesCsv,
        notIncludedName: 'References not included.csv',
        notIncludedCsv: order.notIncludedCsv,
        plansName: `${name} - PLANS - Terrain upload.csv`,
        plansCsv: plans,
        counts: { properties: chosen.length, parcels: parcelsOut.length, titleRows: order.titleRows, notIncluded: order.notIncluded.length, alreadyHeld: held, noParcels: chosen.filter((p) => !p.parcels.length).length },
      };
    }),
  );

  /** One row per parcel of the current layout with its title and owners (owners only when asked for). */
  async function titleParcels(id: string, vid: string, withOwners: boolean) {
    const aoi = await aoiProperties(id, vid);
    const data = await landowners(id, vid);
    const rows: Record<string, string | number>[] = [];
    const features: { geometry: Polygon | MultiPolygon; values: Record<string, string | number> }[] = [];
    for (const p of data.properties) {
      const ps = layoutParcels(aoi, p.pfi);
      const titleRef = (spi: string): string => {
        const t = p.titles.find((x) => !x.binned && x.confirmed && x.parcels.includes(spiKey(spi)));
        return t?.volume ? `${t.volume}/${t.folio}` : '';
      };
      const base = { prop_pfi: p.pfi, propnum: p.propnum ?? '', address: p.addresses[0] ?? '', owner_basis: p.owners.basis === 'user-confirmed' ? 'user-confirmed (not registry-verified)' : p.owners.basis, conflict: p.owners.conflict ? 'yes' : 'no', titled_pcl: `${p.owners.titledParcels.length} of ${ps.length}` };
      const owners = withOwners ? p.owners.ownerSets.map((s) => s.join('; ')).join(' || ') : '';
      if (!ps.length) {
        const v = { ...base, spi: '', parcel_pfi: '', title_ref: '', ...(withOwners ? { owners } : {}) };
        rows.push(v);
        continue;
      }
      for (const parcel of ps) {
        const v = { ...base, spi: parcel.spi, parcel_pfi: parcel.parcelPfi, title_ref: titleRef(parcel.spi), ...(withOwners ? { owners } : {}) };
        rows.push(v);
        features.push({ geometry: parcel.geometry, values: v });
      }
    }
    return { rows, features, properties: data.properties.length, withTitle: data.properties.filter((p) => p.owners.titleStatus !== 'none').length, ownersKnown: data.counts.ownersKnown };
  }

  // ---- "Layout + titles and SPIs" export (CSV and shapefile; owner names only when ticked) ----
  app.get<{ Params: { id: string; vid: string }; Querystring: { owners?: string } }>('/api/aois/:id/variations/:vid/export/titles', async (req, reply: FastifyReply) =>
    guard('making the export', async () => {
      const id = checkId(req.params.id, 'AOI');
      const vid = checkId(req.params.vid, 'variation');
      const withOwners = req.query.owners === '1';
      const aoi = await aoiProperties(id, vid);
      const { rows, features } = await titleParcels(id, vid, withOwners);
      const cols = ['prop_pfi', 'propnum', 'address', 'parcel_pfi', 'spi', 'title_ref', 'owner_basis', 'conflict', 'titled_pcl', ...(withOwners ? ['owners'] : [])];
      const cell = (v: unknown): string => {
        const s = String(v ?? '');
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = `﻿${[cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`;
      const fields: DbfField[] = cols.map((c) => ({ name: c.slice(0, 10), type: 'C', length: c === 'owners' ? 254 : 60 }));
      const shp = shapefile('parcels', 'polygon', fields, features.map((f) => ({ geometry: f.geometry, values: Object.fromEntries(cols.map((c) => [c.slice(0, 10), f.values[c] ?? ''])) })) as never);
      const readme = [
        `Layout + titles and SPIs: ${aoi.name}`,
        `Made ${new Date().toISOString().slice(0, 10)} by ${user} from the current layout (one row per parcel; road parcels left out). Title PDFs are not included.`,
        withOwners ? 'Owner names ARE included (personal information: share with care).' : 'Owner names are NOT included (tick "Include owner names" to add them).',
        'owner_basis: title = from a registered title; user-confirmed = entered by the team, not registry-verified; unknown = no owner recorded.',
        'Preliminary prospecting information only. One parcel\'s title never proves ownership of a whole property.',
      ].join('\r\n');
      const fileName = `${safeName(aoi.name)}-titles-and-SPIs.zip`;
      const out = zip([{ name: 'README.txt', data: Buffer.from(readme, 'utf8') }, { name: 'titles-and-SPIs.csv', data: Buffer.from(csv, 'utf8') }, ...shp]);
      return reply.type('application/zip').header('content-disposition', `attachment; filename="${fileName}"`).header('x-export-rows', String(rows.length)).send(out);
    }),
  );
  return { titleParcels };
}

export { ownerSetKey, type PropertyRow };
