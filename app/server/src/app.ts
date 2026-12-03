import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { currentUser, registerAoiRoutes } from './aoiRoutes.ts';
import type { Fetcher } from './wind/atlasRoutes.ts';
import { AoiStore } from './aoiStore.ts';
import { LandIndex } from './landIndex.ts';
import { registerLandownerRoutes } from './landowners/landownerRoutes.ts';
import { PropertyParcels } from './landowners/parcels.ts';
import { registerAoiExportRoutes } from './export/aoiExportRoutes.ts';
import { AddressIndex, registerAddressRoutes } from './addressIndex.ts';
import { FaunaIndex, registerFaunaRoutes } from './faunaIndex.ts';
import { registerRunwayRoutes } from './runwayRoutes.ts';
import { registerSavedViewRoutes } from './savedViews.ts';
import { registerTeamRoutes } from './teamRoutes.ts';
import { registerChangeRequestRoutes } from './changeRequests.ts';
import { DwellingIndex } from './dwellingIndex.ts';
import { LandRulesIndex } from './landRulesIndex.ts';
import type { ReferenceSources } from './referenceSources.ts';
import { readCatalog } from './catalog.ts';
import { stateFiles, stateParam, statesForPicker } from './states.ts';
import { ELEVATION_FILE, registerTerrainRoutes } from './terrainRoutes.ts';
import { registerDemTileRoutes } from './topography/demTiles.ts';
import { windRosesAt, windRosesPath } from './wind/bomRoutes.ts';
import { registerStreetPhotoRoutes } from './streetPhotoRoutes.ts';
import { registerRasterRoutes } from './rasterRoutes.ts';
import { registerReferenceRoutes } from './referenceRoutes.ts';
import type { Config } from './config.ts';
import { ApiError } from './errors.ts';
import { appUpdateWatcher, startAppUpdate } from './appUpdate.ts';

export async function buildApp(config: Config, user?: string, options: { references?: ReferenceSources; fetcher?: Fetcher } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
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
    windRoses: (await windRosesAt(windRosesPath(config)).product()) !== null,
    ...(appUpdate ? { appUpdate: appUpdate() } : {}),
  }));

  // The start page's list of states (catalog/states.json) and whether each one's layers are on this computer.
  app.get('/api/states', async () => statesForPicker(config));

  // ?state=qld: that state's catalogue and tiles folder (states.ts); no state or vic: Victoria's, exactly as before.
  app.get('/api/catalog', async (req) => {
    const files = await stateFiles(config, stateParam(req.query));
    try {
      return await readCatalog(files.catalogPath, files.tilesDir);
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
    const files = await stateFiles(config, stateParam(req.query));
    try {
      return JSON.parse(await readFile(files.glossaryPath, 'utf8')) as unknown;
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
  const references = registerReferenceRoutes(app, options.references, config.referenceDir ?? join(dirname(dirname(config.landIndexPath)), 'reference'));
  registerRunwayRoutes(app, config, references);
  const who = user ?? currentUser();
  const aoiStore = new AoiStore(config.sharedDataDir, who);
  const landIndex = new LandIndex(config.landIndexPath);
  const addressIndex = new AddressIndex(config.addressIndexPath ?? '');
  registerAddressRoutes(app, addressIndex);
  const faunaIndex = new FaunaIndex(config.faunaIndexPath ?? '');
  registerFaunaRoutes(app, faunaIndex);
  registerSavedViewRoutes(app, { shared: config.sharedDataDir, user: who });
  registerTeamRoutes(app, { shared: config.sharedDataDir, user: who });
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
    dwellings: new DwellingIndex(config.dwellingIndexPath),
    landRules: new LandRulesIndex(config.landRulesIndexPath),
    references,
    landowners,
    addresses: addressIndex,
    fauna: faunaIndex,
    user: who,
    sharedDataDir: config.sharedDataDir,
    tilesDir: config.tilesDir,
    catalogPath: config.catalogPath,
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

  // The built web app (production mode only; in dev, Vite serves it).
  if (existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, { root: config.webDistDir, prefix: '/', decorateReply: false });
  }

  return app;
}
