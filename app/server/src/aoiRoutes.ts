// AOI, land, save and draft endpoints (docs/aoi-model.md, "API" and "Phase 2 contract").
import { mkdir, readFile, rm } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { registerAtlasRoutes, type Fetcher } from './wind/atlasRoutes.ts';
import { registerBomRoutes, windRosesAt, windRosesPath } from './wind/bomRoutes.ts';
import type { FastifyInstance } from 'fastify';
import { registerAoiCrs } from './aoiCrs.ts';
import { AoiStore } from './aoiStore.ts';
import type { Config } from './config.ts';
import { DwellingIndex, parseBbox } from './dwellingIndex.ts';
import { ApiError, badRequest, checkId } from './errors.ts';
import { MAX_FAUNA_PICKS, normaliseFaunaHighlight } from '@webgis/geometry/reference';
import { MAX_RUNWAY_CHOICES, normaliseRunwayChoices } from '@webgis/geometry/runways';
import { normaliseTrackPlan } from '@webgis/geometry/accessTrackPlans';
import { LAYOUT_ID } from '@webgis/geometry/turbineLayouts';
import { isMissing, readJson, writeJsonAtomic } from './files.ts';
import { LandIndex } from './landIndex.ts';
import { LandRulesIndex, checkRuleKey, parseRulesBbox } from './landRulesIndex.ts';
import { checkDraft } from './layoutInput.ts';
import { LayoutSaver } from './layoutSaving.ts';
import { exportDwellings } from './export/dwellingsExport.ts';
import { normaliseDwellings, type Candidate } from '@webgis/geometry/dwellings';
import type { MultiPolygon, Polygon } from 'geojson';
import { stateParam } from './states.ts';
import { aoiStates, stateIndexFiles, stateRuleData } from './stateIndexes.ts';
import { privateAoiRoots } from './privateStates.ts';
import { viewerAllowed } from './activity.ts';
import { meAnswer, myNameSync, peopleDir, peopleMap, readPeople, registerPeopleRoutes } from './people.ts';
import { versionHeadersAt } from './versionHeaders.ts';

/** The AOI store's view of people (people.ts): this install's person's name, and everyone's for owners. */
export const storePeople = (config: Config) => ({
  myName: () => myNameSync(config.localDataDir),
  people: async () => peopleMap(await readPeople(peopleDir(config))),
  migratedOwner: config.migratedAoiOwner ?? null,
});

function checkLine(c: unknown): [number, number][] {
  if (!Array.isArray(c) || c.length < 2 || c.length > 2000 || !c.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
    throw badRequest('“coordinates” must be a line of 2 to 2,000 longitude/latitude pairs.');
  }
  return (c as number[][]).map((p) => [p[0]!, p[1]!]);
}

function boundsOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
  for (const ring of rings)
    for (const [x, y] of ring) {
      b[0] = Math.min(b[0], x!);
      b[1] = Math.min(b[1], y!);
      b[2] = Math.max(b[2], x!);
      b[3] = Math.max(b[3], y!);
    }
  return b;
}

/** Layout saves and drafts can carry drawn and legacy shapes; allow more than Fastify's 1 MB default. */
const LAYOUT_BODY_LIMIT = 50 * 1024 * 1024;

type Body = Record<string, unknown>;

/** The signed-in Windows account name. */
export function currentUser(): string {
  try {
    return userInfo().username || 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The handbook's file name in <shared store>/reference. */
export const HANDBOOK_FILE = 'Vic renewable energy handbook.pdf';

function objectBody(body: unknown): Body {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Expected a JSON object.');
  return body as Body;
}

export function registerAoiRoutes(app: FastifyInstance, config: Config, user = currentUser(), fetcher?: Fetcher): void {
  const headers = versionHeadersAt(config.localDataDir);
  app.addHook('onClose', () => headers.flush());
  // A private state's AOIs live in its own store (privateStates.ts), for this computer's requests only.
  const store = new AoiStore(config.sharedDataDir, user, () => privateAoiRoots(config), storePeople(config), headers);
  // Victoria's indexes as before, plus another state's beside them (stateIndexes.ts: land-qld.sqlite, dwellings-qld.sqlite).
  const land = new LandIndex(config.landIndexPath, () => stateIndexFiles(config, 'land').map((f) => f.path));
  const dwellings = new DwellingIndex(config.dwellingIndexPath, () => stateIndexFiles(config, 'dwellings').map((f) => f.path));
  // Victoria's land rules, plus another state's beside them (land-rules-qld.sqlite), for boxes inside its bounds.
  const landRules = new LandRulesIndex(config.landRulesIndexPath, () => stateIndexFiles(config, 'land-rules').map((f) => f.path));
  const saver = new LayoutSaver(store, land, dwellings, landRules, () => aoiStates(config.catalogPath), (state) => stateRuleData(config.catalogPath, state));
  // Every /api/aois/:id… request works in that AOI's own MGA zone (aoiCrs.ts); registered before any route.
  registerAoiCrs(app, store);
  registerBomRoutes(app, { roses: windRosesAt(windRosesPath(config)), store, saver });
  // Birds & bats: the species picked to stand out (settings.fauna.highlight; at most 8 species keys).
  app.post<{ Params: { id: string; vid: string }; Body: { basedOn?: unknown; highlight?: unknown } }>('/api/aois/:id/variations/:vid/fauna', async (req) => {
    const b = req.body ?? {};
    if (!Number.isInteger(b.basedOn)) throw badRequest('“basedOn” must be the version this change is based on.');
    const list = b.highlight;
    if (!Array.isArray(list) || list.length > MAX_FAUNA_PICKS || !list.every((v) => typeof v === 'string' && v.trim() !== '' && v.length <= 120))
      throw new ApiError(422, 'bad-highlight', `“highlight” must be a list of at most ${MAX_FAUNA_PICKS} species.`);
    return saver.saveFauna(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), normaliseFaunaHighlight(list), b.basedOn as number);
  });
  // Airports: the size chosen for each runway (settings.runways; @webgis/geometry/runways). Every entry must be readable.
  app.post<{ Params: { id: string; vid: string }; Body: { basedOn?: unknown; runways?: unknown; label?: unknown } }>('/api/aois/:id/variations/:vid/runways', async (req) => {
    const b = req.body ?? {};
    if (!Number.isInteger(b.basedOn)) throw badRequest('“basedOn” must be the version this change is based on.');
    const raw = b.runways;
    const runways = normaliseRunwayChoices(raw);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || Object.keys(raw).length !== Object.keys(runways).length || Object.keys(raw).length > MAX_RUNWAY_CHOICES)
      throw new ApiError(422, 'bad-runways', 'These runway choices could not be read. Nothing was saved.');
    const label = typeof b.label === 'string' && b.label.trim() && b.label.length <= 120 ? b.label.trim() : 'Airports: runway sizes';
    return saver.saveRunways(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), runways as unknown as Record<string, unknown>, b.basedOn as number, label);
  });
  // Access tracks: the plan of one turbine layout, or null to take it away (@webgis/geometry/accessTrackPlans).
  app.post<{ Params: { id: string; vid: string }; Body: { basedOn?: unknown; layoutId?: unknown; plan?: unknown; label?: unknown } }>(
    '/api/aois/:id/variations/:vid/access-tracks',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req) => {
      const b = req.body ?? {};
      if (!Number.isInteger(b.basedOn)) throw badRequest('“basedOn” must be the version this change is based on.');
      if (typeof b.layoutId !== 'string' || !LAYOUT_ID.test(b.layoutId)) throw badRequest('“layoutId” must name the turbine layout.');
      const plan = b.plan === null ? null : normaliseTrackPlan(b.plan);
      if (b.plan !== null && !plan) throw new ApiError(422, 'bad-tracks', 'These tracks could not be read. Nothing was saved.');
      const label = typeof b.label === 'string' && b.label.trim() && b.label.length <= 120 ? b.label.trim() : 'Access tracks';
      return saver.saveAccessTracks(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), b.layoutId, plan, b.basedOn as number, label);
    },
  );
  registerAtlasRoutes(app, { enabled: config.outside?.globalWindAtlas === true, store, saver, cacheDir: config.cacheDir ?? join(dirname(config.sharedDataDir), 'cache'), ...(fetcher ? { fetcher } : {}) });
  const draftPath = join(config.localDataDir, 'draft.json');

  // The Windows login, and the name this computer's person gave ("What's your name?"; null until then).
  // `teamActivity`: whether this computer shows the owner's "Team activity" screen (activity.ts viewerAllowed).
  app.get('/api/me', async () => ({ ...(await meAnswer(config, user)), teamActivity: viewerAllowed(config, user) }));
  registerPeopleRoutes(app, config, user);

  // The Victorian renewable energy handbook, a copy kept in the shared store (reference/), opened from the Wetlands section.
  app.get('/api/reference/handbook.pdf', async (_req, reply) => {
    try {
      const data = await readFile(join(config.sharedDataDir, 'reference', HANDBOOK_FILE));
      return reply.type('application/pdf').header('content-disposition', `inline; filename="${HANDBOOK_FILE}"`).send(data);
    } catch (e) {
      if (isMissing(e)) throw new ApiError(404, 'no-handbook', `The handbook is not in the shared store yet (reference/${HANDBOOK_FILE}).`);
      throw e;
    }
  });

  // ?state=qld: only that state's AOIs (an AOI without a state is Victorian); no state: every AOI, as before.
  // ?all=1: every state's AOIs, each with its state (the AOIs list grouped by state; private ones for this computer only).
  app.get('/api/aois', async (req) => ((req.query as { all?: unknown } | undefined)?.all === '1' ? store.listAll() : store.list(stateParam(req.query))));

  app.get<{ Params: { id: string } }>('/api/aois/:id', async (req) => store.get(checkId(req.params.id, 'AOI')));

  // The newest version number only (a folder listing, no file read): the open AOI asks every so often, so saves made
  // by other people (arriving through the shared folder) show without a restart.
  app.get<{ Params: { id: string; vid: string } }>('/api/aois/:id/variations/:vid/latest', async (req) => {
    const numbers = await store.versionNumbers(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'));
    return { version: numbers.at(-1) ?? null };
  });

  app.get<{ Params: { id: string; vid: string; n: string } }>('/api/aois/:id/variations/:vid/versions/:n', async (req) =>
    store.version(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), req.params.n),
  );

  app.patch<{ Params: { id: string } }>('/api/aois/:id', async (req) =>
    store.patchAoi(checkId(req.params.id, 'AOI'), objectBody(req.body)),
  );

  app.post<{ Params: { id: string } }>('/api/aois/:id/abandon', async (req) =>
    store.setAbandoned(checkId(req.params.id, 'AOI'), true),
  );

  app.post<{ Params: { id: string } }>('/api/aois/:id/restore', async (req) =>
    store.setAbandoned(checkId(req.params.id, 'AOI'), false),
  );

  app.patch<{ Params: { id: string; vid: string } }>('/api/aois/:id/variations/:vid', async (req) =>
    store.patchVariation(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body)),
  );

  app.post('/api/aois', { bodyLimit: LAYOUT_BODY_LIMIT }, async (req, reply) =>
    reply.code(201).send(await saver.createAoi(objectBody(req.body))),
  );

  app.post<{ Params: { id: string } }>('/api/aois/:id/variations', { bodyLimit: LAYOUT_BODY_LIMIT }, async (req, reply) =>
    reply.code(201).send(await saver.createVariation(checkId(req.params.id, 'AOI'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/versions',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) =>
      reply
        .code(201)
        .send(await saver.saveVersion(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/dwellings',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) =>
      reply
        .code(201)
        .send(await saver.saveDwellings(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/turbines',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) =>
      reply
        .code(201)
        .send(await saver.saveTurbines(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/wetlands',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) =>
      reply
        .code(201)
        .send(await saver.saveWetlands(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/grid',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) => reply.code(201).send(await saver.saveGrid(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  app.post<{ Params: { id: string; vid: string } }>(
    '/api/aois/:id/variations/:vid/next-steps',
    { bodyLimit: LAYOUT_BODY_LIMIT },
    async (req, reply) => reply.code(201).send(await saver.saveNextSteps(checkId(req.params.id, 'AOI'), checkId(req.params.vid, 'variation'), objectBody(req.body))),
  );

  // Properties a route crosses (Grid route card): count and ids, from the land index.
  app.post<{ Body: { coordinates?: unknown } }>('/api/land/crossed', { bodyLimit: LAYOUT_BODY_LIMIT }, async (req) => land.crossed(checkLine(req.body?.coordinates)));

  // "Export dwellings…" (ArcGIS): one zip, built here from the latest version; nothing is written to the store.
  app.get<{ Params: { id: string; vid: string }; Querystring: { scope?: string; circles?: string; notes?: string } }>(
    '/api/aois/:id/variations/:vid/export/dwellings',
    async (req, reply) => {
      const id = checkId(req.params.id, 'AOI');
      const vid = checkId(req.params.vid, 'variation');
      const detail = (await store.get(id)) as { name?: string; variations?: { id: string; name?: string }[] };
      const version = (await store.version(id, vid, 'latest')) as unknown as {
        version: number;
        derived?: { boundary?: Polygon | MultiPolygon };
        dwellings?: unknown;
        settings?: { setbacks?: unknown };
      };
      const boundary = version.derived?.boundary;
      let candidates: Candidate[] = [];
      if (boundary) {
        const box = boundsOf(boundary);
        const pad = 0.03; // more than the 2 km search distance
        try {
          candidates = dwellings.inBox([box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad]).candidates as unknown as Candidate[];
        } catch {
          candidates = []; // without the dwelling index: the records only
        }
      }
      const out = exportDwellings({
        aoiName: String(detail.name ?? id),
        variationName: String(detail.variations?.find((v) => v.id === vid)?.name ?? vid),
        version: version.version,
        boundary,
        candidates,
        records: normaliseDwellings(version.dwellings),
        setbacks: version.settings?.setbacks,
        user,
        now: new Date(),
        options: { scope: req.query.scope === 'all' ? 'all' : 'checked', circles: req.query.circles !== '0', notes: req.query.notes === '1' },
      });
      return reply
        .type('application/zip')
        .header('content-disposition', `attachment; filename="${out.fileName}"`)
        .header('x-export-points', String(out.points))
        .send(out.data);
    },
  );

  // Reference candidates in a box (docs/aoi-model.md, "Candidates"); never copied into an AOI until touched.
  app.get<{ Querystring: { bbox?: string } }>('/api/dwelling-candidates', async (req) => dwellings.inBox(parseBbox(req.query.bbox)));

  // Land rule source shapes in a box (docs/aoi-model.md, "Turbines and available land"); sent as stored text.
  app.get('/api/land-rules', async () => ({ version: landRules.version() ?? null, meta: landRules.meta(), states: landRules.stateMeta() }));

  app.get<{ Params: { key: string }; Querystring: { bbox?: string } }>('/api/land-rules/:key', async (req, reply) => {
    const key = checkRuleKey(req.params.key);
    const body = landRules.inBoxJson(key, parseRulesBbox(req.query.bbox));
    return reply.type('application/json; charset=utf-8').send(body);
  });

  app.get<{ Querystring: { ids?: string } }>('/api/land/properties', async (req) =>
    land.properties((req.query.ids ?? '').split(',')),
  );

  app.get('/api/land/meta', async () => land.meta());

  app.get('/api/draft', async () => {
    try {
      return { draft: await readJson<unknown>(draftPath) };
    } catch (error) {
      if (isMissing(error)) return { draft: null };
      throw error;
    }
  });

  app.put('/api/draft', { bodyLimit: LAYOUT_BODY_LIMIT }, async (req) => {
    const draft = checkDraft(req.body);
    await mkdir(config.localDataDir, { recursive: true });
    await writeJsonAtomic(draftPath, draft);
    return { draft };
  });

  app.delete('/api/draft', async () => {
    await rm(draftPath, { force: true });
    return { draft: null };
  });
}
