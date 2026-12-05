// Saved views (spec 01 open question 4: "Saved views that anyone can save and name"): a named copy of the home map's
// layer choices (ticks, transparency, colours, hidden categories, list order, background) and, if asked, the map
// position. Shared with the team: one JSON file per view in <sharedDataDir>/views/. Deleting moves the file to
// views/deleted/ (never lost).
//   GET    /api/views              -> { views: [{ id, name, savedBy, savedAt, hasCamera }] }  (?state=qld: only that
//                                     state's views; a view without a state is Victorian)
//   GET    /api/views/:id          -> the view (with its `view` state)
//   POST   /api/views              { name, view, state? }  -> the saved view (a new id; never overwrites)
//   DELETE /api/views/:id          -> { ok }
import { randomBytes } from 'node:crypto';
import { mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';
import { isMissing, listDir, readJson, writeJsonAtomic } from './files.ts';
import { DEFAULT_STATE, stateOf, stateParam } from './states.ts';
import { privateDirs, privateTarget } from './privateStates.ts';

export interface SavedView {
  id: string;
  name: string;
  savedBy: string;
  savedAt: string;
  view: Record<string, unknown>;
  /** The state it was saved in; absent = Victoria. */
  state?: string;
}

const MAX_BYTES = 400_000;
/** Only these keys of the view state are kept (anything else sent is dropped). */
const VIEW_KEYS = ['layers', 'groupsOff', 'order', 'camera', 'basemapId', 'basemapOff', 'aoisHidden', 'identifyScope'];

export function registerSavedViewRoutes(app: FastifyInstance, opts: { shared: string; user: string; config?: { localDataDir?: string; catalogPath?: string } }): void {
  const shared = join(opts.shared, 'views');
  const where = opts.config ?? {};
  // A private state's views live in its own store (<store>/views), never the shared folder (privateStates.ts).
  const dirFor = (state: unknown): string => {
    const mine = privateTarget(where, { state });
    return mine ? join(mine.dir, 'views') : shared;
  };
  const fileOf = (id: string, dir?: string): string => {
    if (!ID_PATTERN.test(id)) throw badRequest('That view id is not valid.');
    if (dir) return join(dir, `${id}.json`);
    const own = privateDirs(where).map((p) => join(p.dir, 'views')).find((d) => existsSync(join(d, `${id}.json`)));
    return join(own ?? shared, `${id}.json`);
  };

  app.get('/api/views', async (req) => {
    const state = stateParam(req.query);
    const dir = dirFor(state);
    const views: (Omit<SavedView, 'view'> & { hasCamera: boolean })[] = [];
    for (const f of await listDir(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const v = await readJson<SavedView>(join(dir, f));
        if (f !== `${v.id}.json`) continue; // a sync program's conflict copy of a view ("x-LAPTOP.json"): not a second view
        if (state && stateOf(v) !== state) continue;
        views.push({ id: v.id, name: v.name, savedBy: v.savedBy, savedAt: v.savedAt, hasCamera: !!v.view?.camera });
      } catch {
        // a half-synced or broken file is skipped
      }
    }
    views.sort((a, b) => a.name.localeCompare(b.name));
    return { views };
  });

  app.get<{ Params: { id: string } }>('/api/views/:id', async (req) => {
    try {
      return await readJson<SavedView>(fileOf(req.params.id));
    } catch (error) {
      if (isMissing(error)) throw new ApiError(404, 'not-found', 'That saved view no longer exists.');
      throw error;
    }
  });

  app.post<{ Body: { name?: unknown; view?: unknown; state?: unknown } }>('/api/views', async (req) => {
    const state = stateParam({ state: req.body?.state ?? undefined });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
    if (!name) throw badRequest('Give the view a name.');
    const raw = req.body?.view;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('There is no view to save.');
    const view = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => VIEW_KEYS.includes(k)));
    if (JSON.stringify(view).length > MAX_BYTES) throw badRequest('That view is too large to save.');
    const id = `view-${randomBytes(5).toString('hex')}`;
    const saved: SavedView = { id, name, savedBy: opts.user, savedAt: new Date().toISOString(), view, ...(state && state !== DEFAULT_STATE ? { state } : {}) };
    const dir = dirFor(state);
    await mkdir(dir, { recursive: true });
    await writeJsonAtomic(fileOf(id, dir), saved);
    return saved;
  });

  app.delete<{ Params: { id: string } }>('/api/views/:id', async (req) => {
    const from = fileOf(req.params.id);
    const dir = dirname(from);
    await mkdir(join(dir, 'deleted'), { recursive: true });
    try {
      await rename(from, join(dir, 'deleted', `${req.params.id}-${Date.now()}.json`));
    } catch (error) {
      if (isMissing(error)) throw new ApiError(404, 'not-found', 'That saved view no longer exists.');
      throw error;
    }
    return { ok: true };
  });
}
