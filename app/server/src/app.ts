import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { currentUser, registerAoiRoutes, storePeople } from './aoiRoutes.ts';
import type { Fetcher } from './wind/atlasRoutes.ts';
import { AoiStore } from './aoiStore.ts';
import { versionHeadersAt } from './versionHeaders.ts';
import { stateIndexFiles } from './stateIndexes.ts';
import { LandIndex } from './landIndex.ts';
import { registerLandownerRoutes } from './landowners/landownerRoutes.ts';
import { PropertyParcels } from './landowners/parcels.ts';
import { registerAoiExportRoutes } from './export/aoiExportRoutes.ts';
import { AddressIndex, registerAddressRoutes } from './addressIndex.ts';
import { FaunaIndex, registerFaunaRoutes } from './faunaIndex.ts';
import { registerRunwayRoutes } from './runwayRoutes.ts';
import { registerAccessTrackRoutes } from './accessTrackRoutes.ts';
import { registerSavedViewRoutes } from './savedViews.ts';
import { registerTeamRoutes } from './teamRoutes.ts';
import { registerChangeRequestRoutes } from './changeRequests.ts';
import { registerActivityRoutes } from './activity.ts';
import { DwellingIndex } from './dwellingIndex.ts';
import { LandRulesIndex } from './landRulesIndex.ts';
import type { ReferenceSources } from './referenceSources.ts';
import { readCatalog } from './catalog.ts';
import { PERSONAL_TILES_PREFIX, isPlainFile, readPersonalLayers, withPersonalGlossary, withPersonalLayers } from './personalLayers.ts';
import { stateFiles, stateParam, statesForPicker } from './states.ts';
import { PRIVATE_TILES_PREFIX, isLocalRequest, privateAoiRoots, privateTarget, readPrivateStates, requestScope, scopeOf } from './privateStates.ts';
import { ELEVATION_FILE, registerTerrainRoutes } from './terrainRoutes.ts';
import { registerDemTileRoutes } from './topography/demTiles.ts';
import { roseProducts, windRosesPath } from './wind/bomRoutes.ts';
import { registerStreetPhotoRoutes } from './streetPhotoRoutes.ts';
import { registerRasterRoutes } from './rasterRoutes.ts';
import { registerReferenceRoutes } from './referenceRoutes.ts';
import { registerAccionaRoutes } from './accionaProjects.ts';
import type { Config } from './config.ts';
import { ApiError } from './errors.ts';
import { appUpdateWatcher, startAppUpdate } from './appUpdate.ts';

export async function buildApp(config: Config, user?: string, options: { references?: ReferenceSources; fetcher?: Fetcher } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  // Whether each request came from this computer, kept for the whole request: private states (and their AOI store)
  // answer only those (privateStates.ts).
  app.addHook('onRequest', (req, _reply, done) => requestScope.run(scopeOf(req), done));
  // Landowner titles, ownership and research live in the team's shared library: not written from a private state
  // (its AOIs, or a page with it open), so nothing about a private AOI reaches the shared folder.
  app.addHook('preHandler', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    const path = req.url.split('?')[0]!;
    const aoi = /^\/api\/aois\/([^/]+)\/variations\/[^/]+\/landowners\//.exec(path)?.[1];
    if (!aoi && !/^\/api\/(titles|ownership|research)(\/|$)/.test(path)) return;
    const mine = privateTarget(config, { aoiId: aoi });
    if (mine) throw new ApiError(403, 'private-state', `Not available in the ${mine.name} (private): landowner titles, ownership and research are kept in the team's shared folder.`);
  });
  // Slow answers go to the server log (owner, 27 Nov 2026: a coworker's copy froze on a big AOI and nothing said why).
  app.addHook('onResponse', async (req, reply) => {
    const ms = reply.elapsedTime;
    if (ms > 3000) console.log(`${new Date().toISOString()} slow: ${req.method} ${req.url.split('?')[0]} ${Math.round(ms)} ms`);
  });

  // Every error leaves as { error: { code, message } } with a message the panel can show as-is.
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .code(error.status)
        .send({ ...error.extra, error: { ...error.fields, code: error.code, message: error.message } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 413) {
      return reply.code(413).send({ error: { code: 'too-large', message: 'That is too much data to save at once.' } });
    }
    if (status && status < 500) {
      return reply.code(status).send({ error: { code: 'bad-request', message: 'That request could not be understood.' } });
    }
    console.error(error);
    return reply.code(500).send({ error: { code: 'server-error', message: 'Something went wrong on this computer’s server.' } });
  });

  // Team activity (activity.ts): this copy's own record (counts only), and the owner's screen on the owner's computer.
  // Registered before the other routes so its onResponse hook sees every one of them.
  registerActivityRoutes(app, config, user ?? currentUser());

  app.get('/api/health', async () => ({
    ok: true,
    tilesDir: existsSync(config.tilesDir),
    catalog: existsSync(config.catalogPath),
    webApp: existsSync(config.webDistDir),
    aoiStore: existsSync(config.sharedDataDir),
    landIndex: existsSync(config.landIndexPath),
    dwellingIndex: !!config.dwellingIndexPath && existsSync(config.dwellingIndexPath),
    landRulesIndex: !!config.landRulesIndexPath && existsSync(config.landRulesIndexPath),
    // A coworker's copy: whether the shared folder from shared-folder.txt is in use, and if not, why (plain words).
    ...(config.sharedFolder ? { sharedFolder: config.sharedFolder } : {}),
  }));

  // A coworker's install: a newer version waiting in the team's install set (checked every few minutes; Start applies it).
  const appUpdate = config.installedPath && config.updateSourceFile ? appUpdateWatcher(config.updateSourceFile, config.installedPath) : null;

  // What this computer offers (outside services switched on, optional indexes present).
  app.get('/api/capabilities', async () => ({
    globalWindAtlas: config.outside?.globalWindAtlas === true,
    addresses: !!config.addressIndexPath && existsSync(config.addressIndexPath),
    fauna: !!config.faunaIndexPath && existsSync(config.faunaIndexPath),
    terrain: existsSync(join(config.tilesDir, ELEVATION_FILE)),
    windRoses: (await roseProducts(windRosesPath(config))).length > 0,
    ...(appUpdate ? { appUpdate: appUpdate() } : {}),
  }));

  // The start page's list of states (catalog/states.json) and whether each one's layers are on this computer.
  // A private state (privateStates.ts) is added for this computer only, and only when its file exists.
  app.get('/api/states', async (req) => statesForPicker(config, isLocalRequest(req)));

  // ?state=qld: that state's catalogue and tiles folder (states.ts); no state or vic: Victoria's, exactly as before.
  app.get('/api/catalog', async (req) => {
    const files = await stateFiles(config, stateParam(req.query), isLocalRequest(req));
    try {
      const own = await readCatalog(files.catalogPath, files.tilesDir, config.tilesDir);
      const catalog = files.withVictoria ? withVictoria(own, await readCatalog(config.catalogPath, config.tilesDir)) : own;
      const mine = isLocalRequest(req) ? await readPersonalLayers(config) : null;
      return mine ? await withPersonalLayers(catalog as Parameters<typeof withPersonalLayers>[0], mine) : catalog;
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new ApiError(
        503,
        missing ? 'no-catalog' : 'unreadable',
        missing ? 'The layer catalogue has not been built yet.' : 'The layer catalogue could not be read.',
      );
    }
  });

  // "Update now" on a coworker's copy. A JSON body naming the waiting version: another web page cannot send one.
  app.post<{ Body: { version?: unknown } | null }>('/api/app-update', async (req, reply) => {
    const waiting = appUpdate?.().waiting ?? null;
    if (!config.installedPath || !waiting || req.body?.version !== waiting) throw new ApiError(409, 'no-update', 'There is no update to bring in.');
    if (!startAppUpdate(config.installedPath)) throw new ApiError(503, 'not-an-install', 'This copy of Web GIS cannot update itself.');
    return reply.code(202).send({ version: waiting });
  });

  // The Layer glossary (tools/build_glossary.py writes it beside the catalogue).
  app.get('/api/glossary', async (req) => {
    const files = await stateFiles(config, stateParam(req.query), isLocalRequest(req));
    try {
      const own = JSON.parse(await readFile(files.glossaryPath, 'utf8')) as { layers?: { id?: string }[] };
      const mine = isLocalRequest(req) ? await readPersonalLayers(config) : null;
      const personal = <T extends { layers?: { id?: string }[] }>(g: T): T => (mine ? withPersonalGlossary(g, mine) : g);
      if (!files.withVictoria) return personal(own);
      const vic = JSON.parse(await readFile(join(dirname(config.catalogPath), 'glossary.json'), 'utf8')) as { layers?: { id?: string }[] };
      const ids = new Set((own.layers ?? []).map((l) => l.id));
      return personal({ ...own, layers: [...(own.layers ?? []), ...(vic.layers ?? []).filter((l) => !ids.has(l.id))] });
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new ApiError(503, missing ? 'no-glossary' : 'unreadable', missing ? 'The layer glossary has not been built yet (python tools/build_glossary.py).' : 'The layer glossary could not be read.');
    }
  });

  registerAoiRoutes(app, config, user, options.fetcher);
  registerRasterRoutes(app, config);
  registerTerrainRoutes(app, config);
  registerDemTileRoutes(app, config);
  registerStreetPhotoRoutes(app, config);
  const referenceDir = config.referenceDir ?? join(dirname(dirname(config.landIndexPath)), 'reference');
  const references = registerReferenceRoutes(app, options.references, referenceDir);
  const acciona = registerAccionaRoutes(app, referenceDir);
  registerRunwayRoutes(app, config, references);
  const landRules = new LandRulesIndex(config.landRulesIndexPath, () => stateIndexFiles(config, 'land-rules').map((f) => f.path));
  // The company's access track limits: confidential, so in the data folder's private part, never in the reference
  // folder (which goes to coworkers).
  registerAccessTrackRoutes(app, { landRules, references, catalogPath: config.catalogPath, limitsPath: config.accessTrackLimitsPath ?? join(dirname(dirname(config.landIndexPath)), 'private', 'access-track-limits.json') });
  const who = user ?? currentUser();
  const aoiStore = new AoiStore(config.sharedDataDir, who, () => privateAoiRoots(config), storePeople(config), versionHeadersAt(config.localDataDir));
  const landIndex = new LandIndex(config.landIndexPath, () => stateIndexFiles(config, 'land').map((f) => f.path));
  const addressIndex = new AddressIndex(config.addressIndexPath ?? '');
  registerAddressRoutes(app, addressIndex);
  const faunaIndex = new FaunaIndex(config.faunaIndexPath ?? '');
  registerFaunaRoutes(app, faunaIndex);
  // Private states' views, slides, suggestions and backups stay in their own store (privateStates.ts privateTarget).
  registerSavedViewRoutes(app, { shared: config.sharedDataDir, user: who, config });
  registerTeamRoutes(app, { shared: config.sharedDataDir, user: who, config });
  registerChangeRequestRoutes(app, config, who);
  const landowners = registerLandownerRoutes(app, {
    addresses: addressIndex,
    shared: config.sharedDataDir,
    store: aoiStore,
    land: landIndex,
    parcels: new PropertyParcels(references),
    user: who,
  });
  registerAoiExportRoutes(app, {
    store: aoiStore,
    land: landIndex,
    dwellings: new DwellingIndex(config.dwellingIndexPath, () => stateIndexFiles(config, 'dwellings').map((f) => f.path)),
    landRules,
    references,
    acciona,
    landowners,
    addresses: addressIndex,
    fauna: faunaIndex,
    user: who,
    sharedDataDir: config.sharedDataDir,
    tilesDir: config.tilesDir,
    catalogPath: config.catalogPath,
    localDataDir: config.localDataDir,
  });

  // Tiles: @fastify/static answers Range requests with 206, which PMTiles relies on.
  if (existsSync(config.tilesDir)) {
    await app.register(fastifyStatic, {
      root: config.tilesDir,
      prefix: '/tiles/',
      decorateReply: false,
      acceptRanges: true,
      index: false,
      list: false,
    });
  }

  // A private state's tiles (privateStates.ts): /private-tiles/<id>/<file>, to this computer only. The file is read
  // on every request, so a missing private-states.json simply means 404 (nothing else is exposed).
  await app.register(async (scope) => {
    await scope.register(fastifyStatic, { root: config.tilesDir, serve: false, acceptRanges: true, decorateReply: true });
    scope.get(`${PRIVATE_TILES_PREFIX}:state/:file`, async (req, reply) => {
      const { state, file } = req.params as { state: string; file: string };
      const mine = isLocalRequest(req) ? (await readPrivateStates(config)).find((s) => s.id === state) : undefined;
      if (!mine || !/^[\w.-]+$/.test(file) || file.startsWith('.') || !existsSync(join(mine.tilesDir, file))) {
        return reply.code(404).send({ error: { code: 'not-found', message: 'Not found.' } });
      }
      return reply.sendFile(file, mine.tilesDir);
    });
    // Personal layers' tiles (personalLayers.ts): /personal-tiles/<file>, to this computer only.
    scope.get(`${PERSONAL_TILES_PREFIX}:file`, async (req, reply) => {
      const { file } = req.params as { file: string };
      const mine = isLocalRequest(req) ? await readPersonalLayers(config) : null;
      if (!mine || !isPlainFile(file) || !existsSync(join(mine.tilesDir, file))) {
        return reply.code(404).send({ error: { code: 'not-found', message: 'Not found.' } });
      }
      return reply.sendFile(file, mine.tilesDir);
    });
  });

  // The built web app (production mode only; in dev, Vite serves it).
  if (existsSync(config.webDistDir)) {
    // The page itself is always sent whole and never kept by the browser. Every version's index.html has the same size,
    // and the same date in an install set, so its etag (size + date) never changed: a browser holding the old page was
    // told "not modified" and asked for code files that were gone (a white window after an update, 10 Dec 2026).
    const page = async (_req: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'no-store');
      try {
        const html = await readFile(join(config.webDistDir, 'index.html'));
        return reply.type('text/html; charset=utf-8').send(html);
      } catch {
        return reply.code(404).send({ error: { code: 'not-found', message: 'Not found.' } });
      }
    };
    app.get('/', page);
    app.get('/index.html', page);
    await app.register(fastifyStatic, { root: config.webDistDir, prefix: '/', decorateReply: false });
  }

  return app;
}

type CatalogJson = { groups?: { id?: string }[]; layers?: { id?: string; source?: Record<string, unknown> }[]; [k: string]: unknown };

/** A private state's catalogue with every Victorian group and layer added (its own come first and win on ids); the
 *  Victorian layers load from /tiles/ (source base "vic"). */
function withVictoria(own: CatalogJson, vic: CatalogJson): CatalogJson {
  const groups = new Set((own.groups ?? []).map((g) => g.id));
  const layers = new Set((own.layers ?? []).map((l) => l.id));
  return {
    ...own,
    groups: [...(own.groups ?? []), ...(vic.groups ?? []).filter((g) => !groups.has(g.id))],
    layers: [...(own.layers ?? []), ...(vic.layers ?? []).filter((l) => !layers.has(l.id)).map((l) => ({ ...l, source: { ...l.source, base: 'vic' } }))],
  };
}
