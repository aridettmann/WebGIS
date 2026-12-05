// Private states (owner, 5 Dec 2026: "in the app can you show me all the finds but in a section that only I can
// see"). A state card that exists only on the computer that holds its file: <localDataDir>/private-states.json (or
// the file WEBGIS_PRIVATE_STATES names). That file, its catalogue, glossary and tiles all live outside the repo, so
// neither git nor the coworker package ever carries them; with the file missing nothing shows and nothing errors.
//
// The file:
//   { "states": [ { "id": "auto", "catalogPath": "E:/…/layers.json", "glossaryPath": "E:/…/glossary.json",
//                   "tilesDir": "E:/…/tiles", "info": { …the start page's StateInfo: name, blurb, bounds, … } } ] }
// Its tiles are served at /private-tiles/<id>/<file>. A catalogue layer with "source": {"base": "vic"} reuses a
// Victorian tile from the main tiles folder instead of a copy.
//
// Optional:
//   "aoiStore": "E:/…/store"   the state's own AOI store (AOIs in <aoiStore>/aois). With it the state has AOIs: they
//                              are listed, opened, saved and made there, never in the shared folder (AoiStore).
//   "withVictoria": true       its catalogue and glossary also carry every Victorian layer (reused from /tiles/), so
//                              the AOI view's sections find the layers they use.
//
// Private states are answered to this computer only (loopback requests), even if the server is ever opened to the
// network: another computer never sees the card, the catalogue, the tiles or the AOIs. The request's origin is kept
// for the whole request (requestScope), so the AOI store can ask without being handed the request.
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

const STATE_ID = /^[a-z]{2,4}$/;
export const PRIVATE_TILES_PREFIX = '/private-tiles/';

export interface PrivateState {
  id: string;
  catalogPath: string;
  glossaryPath: string;
  tilesDir: string;
  /** The state's own AOI store folder (AOIs in <aoiStore>/aois); absent = no AOIs. */
  aoiStore?: string;
  /** Its catalogue and glossary also carry every Victorian layer. */
  withVictoria?: boolean;
  /** What the start page needs to draw the card and open the map (web: StateInfo). */
  info: Record<string, unknown>;
}

/** Where the private states file is looked for. */
export const privateStatesPath = (config: { localDataDir?: string }): string | null =>
  process.env.WEBGIS_PRIVATE_STATES || (config.localDataDir ? join(config.localDataDir, 'private-states.json') : null);

const isPath = (p: unknown): p is string => typeof p === 'string' && p.length > 0 && isAbsolute(p);

function parse(text: string, publicIds: readonly string[]): PrivateState[] {
  const raw = JSON.parse(text) as { states?: unknown };
  const list = Array.isArray(raw.states) ? raw.states : [];
  const out: PrivateState[] = [];
  for (const s of list as Partial<PrivateState>[]) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !STATE_ID.test(s.id)) continue;
    // A private entry can never replace Victoria or another public state.
    if (s.id === 'vic' || publicIds.includes(s.id) || out.some((o) => o.id === s.id)) continue;
    if (!isPath(s.catalogPath) || !isPath(s.glossaryPath) || !isPath(s.tilesDir)) continue;
    const info = s.info && typeof s.info === 'object' ? (s.info as Record<string, unknown>) : {};
    out.push({
      id: s.id,
      catalogPath: s.catalogPath,
      glossaryPath: s.glossaryPath,
      tilesDir: s.tilesDir,
      ...(isPath(s.aoiStore) ? { aoiStore: s.aoiStore } : {}),
      ...(s.withVictoria === true ? { withVictoria: true } : {}),
      info,
    });
  }
  return out;
}

/** The private states on this computer: none when the file is missing, unreadable or malformed (never an error). */
export async function readPrivateStates(config: { localDataDir?: string }, publicIds: readonly string[] = []): Promise<PrivateState[]> {
  const path = privateStatesPath(config);
  if (!path || !existsSync(path)) return [];
  try {
    return parse(await readFile(path, 'utf8'), publicIds);
  } catch {
    return [];
  }
}

/** The public state ids (catalog/states.json beside the catalogue), read synchronously. */
function publicIdsSync(catalogPath: string | undefined): string[] {
  if (!catalogPath) return [];
  try {
    const raw = JSON.parse(readFileSync(join(dirname(catalogPath), 'states.json'), 'utf8')) as { states?: { id?: unknown }[] };
    return (raw.states ?? []).map((s) => (typeof s?.id === 'string' ? s.id : '')).filter(Boolean);
  } catch {
    return [];
  }
}

const syncCache = new Map<string, { stamp: string; states: PrivateState[] }>();

/** readPrivateStates, synchronously and cached until the file changes (for the AOI store's path lookups). */
export function readPrivateStatesSync(config: { localDataDir?: string; catalogPath?: string }): PrivateState[] {
  const path = privateStatesPath(config);
  if (!path) return [];
  try {
    const st = statSync(path);
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = syncCache.get(path);
    if (hit && hit.stamp === stamp) return hit.states;
    const states = parse(readFileSync(path, 'utf8'), publicIdsSync(config.catalogPath));
    syncCache.set(path, { stamp, states });
    return states;
  } catch {
    return [];
  }
}

/** A request from this computer (the only one that may see private states). */
export function isLocalRequest(req: { ip?: string; socket?: { remoteAddress?: string } }): boolean {
  const ip = req.ip ?? req.socket?.remoteAddress ?? '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.');
}

/**
 * The request being answered: whether it came from this computer, and the state the page has open (the web sends it
 * as the x-webgis-state header outside Victoria). app.ts sets it for every request; outside one: not local.
 */
export const requestScope = new AsyncLocalStorage<{ local: boolean; state: string | null }>();
export const requestIsLocal = (): boolean => requestScope.getStore()?.local === true;
export const STATE_HEADER = 'x-webgis-state';

/** The scope for a request: local or not, and the page's state from its header (only a well-formed id). */
export function scopeOf(req: { ip?: string; socket?: { remoteAddress?: string }; headers?: Record<string, unknown> }): { local: boolean; state: string | null } {
  const h = req.headers?.[STATE_HEADER];
  return { local: isLocalRequest(req), state: typeof h === 'string' && STATE_ID.test(h) ? h : null };
}

type Where = { localDataDir?: string; catalogPath?: string };

/**
 * The private state a request's data belongs to, with its store folder (null: the shared folder, as before). It is
 * private when the AOI it is about lives in a private store, when it names a private state, or when the page that
 * sent it has a private state open (header). Never for another computer. Team features (slides, suggestions, change
 * requests, saved views, AOI files, backups) use this so nothing about a private AOI reaches the shared folder.
 */
export function privateTarget(config: Where, opts: { aoiId?: unknown; state?: unknown } = {}): { id: string; name: string; dir: string } | null {
  if (!requestIsLocal()) return null;
  const states = readPrivateStatesSync(config).filter((s) => s.aoiStore);
  const hit = (s: PrivateState) => ({ id: s.id, name: typeof s.info.name === 'string' ? s.info.name : s.id, dir: s.aoiStore! });
  const named = (v: unknown) => (typeof v === 'string' ? states.find((s) => s.id === v) : undefined);
  const byState = named(opts.state) ?? named(requestScope.getStore()?.state);
  if (byState) return hit(byState);
  const id = opts.aoiId;
  if (typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/.test(id)) {
    const owner = states.find((s) => existsSync(join(s.aoiStore!, 'aois', id, 'aoi.json')));
    if (owner) return hit(owner);
  }
  return null;
}

/** Every private store folder this request may see (to list suggestions and views from them too). */
export function privateDirs(config: Where): { id: string; dir: string }[] {
  if (!requestIsLocal()) return [];
  return readPrivateStatesSync(config).flatMap((s) => (s.aoiStore ? [{ id: s.id, dir: s.aoiStore }] : []));
}

/** The private AOI stores this request may use: state id -> its aois folder (none for another computer). */
export function privateAoiRoots(config: { localDataDir?: string; catalogPath?: string }): Map<string, string> {
  const out = new Map<string, string>();
  if (!requestIsLocal()) return out;
  for (const s of readPrivateStatesSync(config)) if (s.aoiStore) out.set(s.id, join(s.aoiStore, 'aois'));
  return out;
}

/** The web's StateInfo for a private state: its info, with the id and the tiles URL folder; AOIs only with a store. */
export function privateStateInfo(s: PrivateState): Record<string, unknown> {
  const aois = !!s.aoiStore && s.info.aois !== false;
  return {
    ...s.info,
    id: s.id,
    name: typeof s.info.name === 'string' ? s.info.name : s.id,
    private: true,
    tiles: '',
    tilesUrl: `${PRIVATE_TILES_PREFIX}${s.id}/`,
    aois,
    sections: aois ? (s.info.sections ?? 'all') : [],
  };
}
