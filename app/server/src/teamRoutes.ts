// Team features kept in the shared folder (spec 04 features 16, 18, 19 and the backup):
//  - Slides: one presentation per person per AOI variation, <shared>/slides/<aoiId>/<variationId>/<person>.json
//    (saved as edited; a revision number: 409 with the newer copy); other people's are listed read only.
//  - Suggestions ("Suggest a change"): one file each in <shared>/review/, ticked off by the owner.
//  - Back up now: the whole shared folder copied to <data>/backups/<date-time>/ (never over an existing folder).
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ApiError, ID_PATTERN, badRequest, checkId } from './errors.ts';
import { isMissing, listDir, readJson, writeJsonAtomic } from './files.ts';
import { buildPicturesZip, buildPptx, pictureOf, safeName, type DeckMeta, type ExportSlide } from './export/slidesExport.ts';
import { privateDirs, privateTarget } from './privateStates.ts';

type PrivateWhere = { localDataDir?: string; catalogPath?: string };

const SLIDES_LIMIT = 200 * 1024 * 1024;
export const MAX_SLIDES = 40;

export interface SlideDeck {
  schema: 1;
  revision: number;
  title: string;
  savedBy: string;
  savedAt: string;
  slides: Record<string, unknown>[];
}

export interface Suggestion {
  id: string;
  text: string;
  by: string;
  at: string;
  aoiId: string | null;
  aoiName: string | null;
  variationId: string | null;
  section: string | null;
  /** Where the map was (lon, lat, zoom) and the link to that place. */
  camera: { center: [number, number]; zoom: number } | null;
  link: string | null;
  reviewed: { by: string; at: string } | null;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Saves one suggestion to the review list (<shared>/review/<id>.json); used by "Suggest a change" and "Request a change". */
export async function saveSuggestion(shared: string, user: string, b: Record<string, unknown>): Promise<Suggestion> {
  const text = str(b.text, 4000);
  if (!text) throw badRequest('Write what should change.');
  const cam = b.camera as { center?: unknown; zoom?: unknown } | undefined | null;
  const camera =
    cam && Array.isArray(cam.center) && cam.center.length === 2 && cam.center.every((v) => typeof v === 'number' && Number.isFinite(v)) && typeof cam.zoom === 'number'
      ? { center: cam.center as [number, number], zoom: cam.zoom }
      : null;
  const id = `sug-${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString('hex')}`;
  const s: Suggestion = {
    id,
    text,
    by: user,
    at: new Date().toISOString(),
    aoiId: str(b.aoiId, 100) || null,
    aoiName: str(b.aoiName, 200) || null,
    variationId: str(b.variationId, 100) || null,
    section: str(b.section, 40) || null,
    camera,
    link: str(b.link, 1000) || null,
    reviewed: null,
  };
  const dir = join(shared, 'review');
  await mkdir(dir, { recursive: true });
  await writeJsonAtomic(join(dir, `${id}.json`), s);
  return s;
}

async function folderSize(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const s = await folderSize(p);
      files += s.files;
      bytes += s.bytes;
    } else if (e.isFile()) {
      files++;
      bytes += (await stat(p)).size;
    }
  }
  return { files, bytes };
}

export function registerTeamRoutes(app: FastifyInstance, opts: { shared: string; user: string; config?: PrivateWhere }): void {
  // A private state's AOI (privateStates.ts): its slides, suggestions and backups stay in that state's own store.
  const where = opts.config ?? {};
  const baseFor = (aoiId?: unknown, state?: unknown): string => privateTarget(where, { aoiId, state })?.dir ?? opts.shared;
  // ---- slides: one presentation per person (owner, 21 Nov 2026) -------------------------------
  // <shared>/slides/<aoiId>/<variationId>/<person>.json; a presentation saved before that (one shared file,
  // <variationId>.json) is moved to its author (the first slide's `by`, else who saved it) the first time it is read.
  const varDir = (id: string, vid: string): string => join(baseFor(id), 'slides', checkId(id, 'AOI'), checkId(vid, 'variation'));
  const personKey = (who: string): string => who.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'unknown';
  const deckFile = (id: string, vid: string, who = opts.user): string => join(varDir(id, vid), `${personKey(who)}.json`);
  /**
   * A named deck instead of my own ("?deck=report"): <variation>/named-decks/<name>.json, for pictures made for a
   * report (docs/dev/report-pictures.md) so they never land in anyone's "My slides". Not listed as anyone's slides.
   */
  const NAMED = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const fileFor = (id: string, vid: string, deck: unknown): string => {
    if (deck === undefined || deck === '') return deckFile(id, vid);
    if (typeof deck !== 'string' || !NAMED.test(deck)) throw badRequest('A deck name is lower-case letters, digits and dashes (at most 40).');
    return join(varDir(id, vid), 'named-decks', `${deck}.json`);
  };
  // Pictures are files beside the deck (pictures/<deck>/<hash>.jpg), named by their content, so a caption edit writes a
  // small file to the synced folder. In the deck a picture is "file:<hash>.jpg"; every answer carries the picture itself.
  const picturesDir = (file: string): string => join(dirname(file), 'pictures', basename(file, '.json'));
  const PICTURE = /^file:([0-9a-f]{24}\.(?:jpg|png))$/;
  const withPictures = async (file: string, deck: SlideDeck): Promise<SlideDeck> => ({
    ...deck,
    slides: await Promise.all(
      (deck.slides ?? []).map(async (s) => {
        const name = typeof s.image === 'string' ? PICTURE.exec(s.image)?.[1] : undefined;
        if (!name) return s;
        try {
          return { ...s, image: `data:image/${name.endsWith('.png') ? 'png' : 'jpeg'};base64,${(await readFile(join(picturesDir(file), name))).toString('base64')}` };
        } catch {
          return { ...s, image: null }; // not synced to this computer yet: the deck keeps its name
        }
      }),
    ),
  });
  /** The slides as stored: "kept" takes the picture the deck already has; a picture sent becomes its own file. */
  const storePictures = async (file: string, slides: Record<string, unknown>[], current: SlideDeck | null): Promise<Record<string, unknown>[]> => {
    const had = new Map((current?.slides ?? []).map((s) => [s.id, s.image]));
    const out: Record<string, unknown>[] = [];
    for (const s of slides) {
      const image = s.image === 'kept' ? (had.get(s.id) ?? null) : s.image;
      const pic = pictureOf(typeof image === 'string' ? image : null);
      if (!pic) {
        out.push({ ...s, image: typeof image === 'string' && PICTURE.test(image) ? image : null });
        continue;
      }
      const name = `${createHash('sha256').update(pic.data).digest('hex').slice(0, 24)}.${pic.ext === 'png' ? 'png' : 'jpg'}`;
      const to = join(picturesDir(file), name);
      if (!existsSync(to)) {
        await mkdir(picturesDir(file), { recursive: true });
        await writeFile(`${to}.part`, pic.data);
        await rename(`${to}.part`, to);
      }
      out.push({ ...s, image: `file:${name}` });
    }
    return out;
  };
  const empty = (): SlideDeck => ({ schema: 1, revision: 0, title: '', savedBy: opts.user, savedAt: '', slides: [] });

  const migrate = async (id: string, vid: string): Promise<void> => {
    const legacy = join(baseFor(id), 'slides', checkId(id, 'AOI'), `${checkId(vid, 'variation')}.json`);
    if (!existsSync(legacy)) return;
    let deck: SlideDeck;
    try {
      deck = await readJson<SlideDeck>(legacy);
    } catch {
      return;
    }
    const firstBy = typeof deck.slides?.[0]?.by === 'string' ? (deck.slides[0]!.by as string) : '';
    const author = firstBy || deck.savedBy || 'unknown';
    const target = deckFile(id, vid, author);
    await mkdir(varDir(id, vid), { recursive: true });
    if (existsSync(target)) return; // never over a person's own presentation; the old file stays where it is
    await writeJsonAtomic(target, { ...deck, savedBy: deck.savedBy || author });
    await rename(legacy, join(varDir(id, vid), `.migrated-from-shared-${Date.now()}.json`));
  };

  app.get<{ Params: { id: string; vid: string }; Querystring: { deck?: string } }>('/api/aois/:id/variations/:vid/slides', async (req) => {
    await migrate(req.params.id, req.params.vid);
    try {
      const file = fileFor(req.params.id, req.params.vid, req.query.deck);
      return await withPictures(file, await readJson<SlideDeck>(file));
    } catch (error) {
      if (isMissing(error)) return empty();
      throw error;
    }
  });

  /** Other people's presentations for this variation (read only in the app). */
  app.get<{ Params: { id: string; vid: string } }>('/api/aois/:id/variations/:vid/slides/others', async (req) => {
    await migrate(req.params.id, req.params.vid);
    const mine = `${personKey(opts.user)}.json`;
    const decks: (SlideDeck & { person: string })[] = [];
    for (const f of await listDir(varDir(req.params.id, req.params.vid))) {
      if (!f.endsWith('.json') || f.startsWith('.') || f === mine) continue;
      try {
        const file = join(varDir(req.params.id, req.params.vid), f);
        const d = await withPictures(file, await readJson<SlideDeck>(file));
        if (d.slides?.length) decks.push({ ...d, person: d.savedBy || f.replace(/\.json$/, '') });
      } catch {
        // half-synced file: skipped
      }
    }
    decks.sort((a, b) => a.person.localeCompare(b.person));
    return { decks };
  });

  app.put<{ Params: { id: string; vid: string }; Querystring: { deck?: string }; Body: { basedOn?: unknown; title?: unknown; slides?: unknown } }>(
    '/api/aois/:id/variations/:vid/slides',
    { bodyLimit: SLIDES_LIMIT },
    async (req) => {
      await migrate(req.params.id, req.params.vid);
      const file = fileFor(req.params.id, req.params.vid, req.query.deck);
      const slides = req.body?.slides;
      if (!Array.isArray(slides)) throw badRequest('“slides” must be a list.');
      if (slides.length > MAX_SLIDES) throw badRequest(`A presentation can have at most ${MAX_SLIDES} slides.`);
      for (const s of slides) if (!s || typeof s !== 'object' || Array.isArray(s) || typeof (s as { id?: unknown }).id !== 'string') throw badRequest('Each slide needs an id.');
      let current: SlideDeck | null = null;
      try {
        current = await readJson<SlideDeck>(file);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      const basedOn = Number(req.body?.basedOn ?? 0);
      if ((current?.revision ?? 0) !== basedOn) {
        throw new ApiError(409, 'changed', 'Your slides were changed from another window in the meantime; that version is shown now.', { latest: current ? await withPictures(file, current) : null });
      }
      const deck: SlideDeck = { schema: 1, revision: basedOn + 1, title: str(req.body?.title, 200), savedBy: opts.user, savedAt: new Date().toISOString(), slides: await storePictures(file, slides as Record<string, unknown>[], current) };
      await mkdir(dirname(file), { recursive: true });
      await writeJsonAtomic(file, deck);
      return { ...deck, slides: slides as Record<string, unknown>[] };
    },
  );

  /** Deletes a NAMED deck (report pictures) when it is no longer needed; anyone's own slides cannot be deleted here. */
  app.delete<{ Params: { id: string; vid: string }; Querystring: { deck?: string } }>('/api/aois/:id/variations/:vid/slides', async (req) => {
    if (!req.query.deck) throw badRequest('Only a named deck (?deck=…) can be deleted this way.');
    const file = fileFor(req.params.id, req.params.vid, req.query.deck);
    try {
      await rm(file);
    } catch (error) {
      if (!isMissing(error)) throw error;
      return { deleted: false };
    }
    await rm(picturesDir(file), { recursive: true, force: true });
    return { deleted: true };
  });

  // ---- slides as files: PowerPoint, a zip of pictures, one picture (read only) ---------------------
  const readDeck = async (id: string, vid: string, deck: unknown): Promise<SlideDeck> => {
    await migrate(id, vid);
    try {
      const file = fileFor(id, vid, deck);
      return await withPictures(file, await readJson<SlideDeck>(file));
    } catch (error) {
      if (isMissing(error)) throw new ApiError(404, 'no-slides', 'There are no saved slides for this AOI variation yet.');
      throw error;
    }
  };
  const metaOf = async (id: string, vid: string, deck: SlideDeck): Promise<DeckMeta> => {
    const aoi = await readJson<{ name?: string }>(join(opts.shared, 'aois', checkId(id, 'AOI'), 'aoi.json')).catch(() => ({}) as { name?: string });
    const variation = await readJson<{ name?: string }>(join(opts.shared, 'aois', id, 'variations', checkId(vid, 'variation'), 'variation.json')).catch(() => ({}) as { name?: string });
    const aoiName = aoi.name || id;
    return {
      aoiName,
      variationName: variation.name ?? '',
      date: new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' }),
      who: deck.savedBy || opts.user,
      deckTitle: deck.title || `${aoiName} slides`,
    };
  };
  const exportSlides = (deck: SlideDeck): ExportSlide[] =>
    deck.slides
      .filter((s) => s.on !== false)
      .map((s) => ({ title: typeof s.title === 'string' ? s.title : '', caption: typeof s.caption === 'string' ? s.caption : '', image: typeof s.image === 'string' ? s.image : null }));
  const attachment = (name: string): string => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

  app.get<{ Params: { id: string; vid: string }; Querystring: { deck?: string } }>('/api/aois/:id/variations/:vid/slides/pptx', async (req, reply) => {
    const deck = await readDeck(req.params.id, req.params.vid, req.query.deck);
    const slides = exportSlides(deck);
    if (!slides.length) throw new ApiError(404, 'no-slides', 'No slides are in the presentation.');
    const meta = await metaOf(req.params.id, req.params.vid, deck);
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    reply.header('content-disposition', attachment(`${safeName(meta.deckTitle, 'slides')}.pptx`));
    return reply.send(buildPptx(meta, slides));
  });

  app.get<{ Params: { id: string; vid: string }; Querystring: { deck?: string } }>('/api/aois/:id/variations/:vid/slides/pictures', async (req, reply) => {
    const deck = await readDeck(req.params.id, req.params.vid, req.query.deck);
    const slides = exportSlides(deck);
    if (!slides.length) throw new ApiError(404, 'no-slides', 'No slides are in the presentation.');
    const meta = await metaOf(req.params.id, req.params.vid, deck);
    reply.header('content-type', 'application/zip');
    reply.header('content-disposition', attachment(`${safeName(meta.deckTitle, 'slides')} pictures.zip`));
    return reply.send(buildPicturesZip(meta, slides));
  });

  /** One slide's picture as a file (JPEG or PNG), by its id or its number (1 = the first slide, in or out). */
  app.get<{ Params: { id: string; vid: string; sid: string }; Querystring: { deck?: string } }>('/api/aois/:id/variations/:vid/slides/:sid/image', async (req, reply) => {
    const deck = await readDeck(req.params.id, req.params.vid, req.query.deck);
    const n = /^\d{1,3}$/.test(req.params.sid) ? Number(req.params.sid) : NaN;
    const slide = Number.isFinite(n) ? deck.slides[n - 1] : deck.slides.find((s) => s.id === req.params.sid);
    const pic = pictureOf(typeof slide?.image === 'string' ? slide.image : null);
    if (!slide) throw new ApiError(404, 'not-found', 'That slide is not in this presentation.');
    if (!pic) throw new ApiError(404, 'no-picture', 'That slide has no picture.');
    reply.header('content-type', pic.ext === 'png' ? 'image/png' : 'image/jpeg');
    reply.header('x-image-size', `${pic.width}x${pic.height}`);
    return reply.send(pic.data);
  });

  // ---- suggestions -----------------------------------------------------------------------------
  // The shared review list, then (this computer only) each private state's own (<store>/review).
  const reviewDirs = (): string[] => [join(opts.shared, 'review'), ...privateDirs(where).map((p) => join(p.dir, 'review'))];
  const suggestionFile = (id: string): string => {
    if (!ID_PATTERN.test(id)) throw badRequest('That suggestion id is not valid.');
    const dirs = reviewDirs();
    return join(dirs.slice(1).find((d) => existsSync(join(d, `${id}.json`))) ?? dirs[0]!, `${id}.json`);
  };

  app.get('/api/suggestions', async () => {
    const out: Suggestion[] = [];
    for (const dir of reviewDirs()) {
      for (const f of await listDir(dir)) {
        if (!f.endsWith('.json')) continue;
        try {
          out.push(await readJson<Suggestion>(join(dir, f)));
        } catch {
          // half-synced file: skipped
        }
      }
    }
    out.sort((a, b) => (a.at < b.at ? 1 : -1));
    return { suggestions: out };
  });

  app.post<{ Body: Record<string, unknown> }>('/api/suggestions', async (req) =>
    saveSuggestion(baseFor(req.body?.aoiId, req.body?.state), opts.user, req.body ?? {}),
  );

  app.post<{ Params: { sid: string }; Body: { reviewed?: unknown } }>('/api/suggestions/:sid/reviewed', async (req) => {
    const file = suggestionFile(req.params.sid);
    let s: Suggestion;
    try {
      s = await readJson<Suggestion>(file);
    } catch (error) {
      if (isMissing(error)) throw new ApiError(404, 'not-found', 'That suggestion no longer exists.');
      throw error;
    }
    s.reviewed = req.body?.reviewed === false ? null : { by: opts.user, at: new Date().toISOString() };
    await writeJsonAtomic(file, s);
    return s;
  });

  // ---- back up now -----------------------------------------------------------------------------
  const backupsDir = join(dirname(opts.shared), 'backups');

  app.get('/api/backups', async () => {
    const names = (await listDir(backupsDir)).filter((n) => /^\d{4}-\d{2}-\d{2}_\d{6}/.test(n)).sort().reverse();
    return { folder: backupsDir, backups: names };
  });

  app.post('/api/backup', async () => {
    // A private state's store (this computer only) is backed up beside it (<store>/../backups/<date-time>/store), never
    // into the shared folder's backups.
    const privateBackups = [];
    for (const p of privateDirs(where)) {
      if (!existsSync(p.dir)) continue;
      const d = new Date();
      const pad = (n: number): string => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      const root = join(dirname(p.dir), 'backups');
      let target = join(root, stamp);
      for (let n = 2; existsSync(target); n++) target = join(root, `${stamp}-${n}`);
      await mkdir(target, { recursive: true });
      await cp(p.dir, join(target, basename(p.dir)), { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      privateBackups.push({ state: p.id, folder: target, ...(await folderSize(target)) });
    }
    if (!existsSync(opts.shared)) {
      if (privateBackups.length) return { folder: null, files: 0, bytes: 0, seconds: 0, private: privateBackups };
      throw new ApiError(503, 'no-shared', 'The shared folder is not on this computer.');
    }
    const d = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    let target = join(backupsDir, stamp);
    for (let n = 2; existsSync(target); n++) target = join(backupsDir, `${stamp}-${n}`);
    await mkdir(backupsDir, { recursive: true });
    const t0 = Date.now();
    // Never over an existing folder; every file and folder of the shared folder, as it is now.
    await cp(opts.shared, join(target, basename(opts.shared)), { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    const size = await folderSize(target);
    return { folder: target, ...size, seconds: Math.round((Date.now() - t0) / 100) / 10, ...(privateBackups.length ? { private: privateBackups } : {}) };
  });
}
