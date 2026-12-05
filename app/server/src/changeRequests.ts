// "Request a change" (owner, 3 Dec 2026): anyone using the app asks for a change; each request becomes one JSON file
// in a "Change requests" folder beside the shared store, which a task on the owner's laptop reads (it texts the owner
// and drafts a proposed fix for approval). The file contract is in docs/dev/change-requests.md.
// The request is also put on the existing review list (Suggest a change, <shared>/review), so nothing is lost when
// the laptop task is not running.
import { privateTarget } from './privateStates.ts';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.ts';
import { ApiError, badRequest } from './errors.ts';
import { writeJsonAtomic } from './files.ts';
import { saveSuggestion } from './teamRoutes.ts';

export const MAX_TEXT = 4000;
export const MAX_WHERE = 500;
/** Light rate limit per server (one person's copy): at most this many requests in RATE_WINDOW_MS. */
export const RATE_LIMIT = 5;
export const RATE_WINDOW_MS = 10 * 60_000;

export type ChangeRequestStatus = 'new' | 'drafting' | 'proposed' | 'approved' | 'declined';

export interface ChangeRequestContext {
  center: [number, number] | null;
  zoom: number | null;
  /** Names of the map layers shown at the time (at most 80). */
  layers: string[];
  aoiId: string | null;
  aoiName: string | null;
  variationId: string | null;
  section: string | null;
  /** The state the map was showing ("vic", "qld"). */
  state: string | null;
  link: string | null;
}

export interface ChangeRequest {
  schema: 1;
  id: string;
  createdAt: string;
  /** Windows user name of the computer that sent it (from the server process; never an e-mail address). */
  requester: string;
  appVersion: string;
  text: string;
  where: string | null;
  context: ChangeRequestContext | null;
  status: ChangeRequestStatus;
  /** Added by the laptop task when it has a proposed change (docs/dev/change-requests.md). */
  proposal?: { summary: string; branch?: string; worktree?: string };
}

/**
 * Where the files go: "Change requests" beside the shared store when a shared folder is in use (the owner's laptop
 * and every coworker's synced copy name the same team folder); otherwise <localDataDir>/change-requests.
 * `config.changeRequestsDir` overrides both (tests).
 */
export function changeRequestsDir(config: Pick<Config, 'sharedDataDir' | 'localDataDir' | 'sharedFolder' | 'changeRequestsDir'>): string {
  if (config.changeRequestsDir) return config.changeRequestsDir;
  let sharedThere = false;
  try {
    sharedThere = existsSync(config.sharedDataDir) && statSync(config.sharedDataDir).isDirectory();
  } catch {
    sharedThere = false;
  }
  if (config.sharedFolder?.from === 'private' || !sharedThere) return join(config.localDataDir, 'change-requests');
  return join(dirname(config.sharedDataDir), 'Change requests');
}

/** "20261203T051522Z": the UTC time for the file name (sorts in time order). */
export const fileStamp = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');

/** The app's version: the coworker install's version, else the built web app's script name, else "development". */
export function appVersionOf(config: Pick<Config, 'installedPath' | 'webDistDir'>): string {
  try {
    if (config.installedPath) {
      const v = (JSON.parse(readFileSync(config.installedPath, 'utf8')) as { version?: unknown }).version;
      if (typeof v === 'string' && v) return v;
    }
  } catch {
    // not readable: fall through
  }
  try {
    const html = readFileSync(join(config.webDistDir, 'index.html'), 'utf8');
    const script = /<script[^>]+src="[^"]*\/assets\/([^"/]+)\.js"/.exec(html)?.[1];
    if (script) return `build ${script}`;
  } catch {
    // no built app (development)
  }
  return 'development';
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The context the page attached ("attach what I'm looking at"), cleaned; null when none was sent. */
export function cleanContext(raw: unknown): ChangeRequestContext | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const center = Array.isArray(c.center) && c.center.length === 2 && c.center.every((v) => num(v) !== null) ? (c.center as [number, number]) : null;
  const layers = Array.isArray(c.layers) ? c.layers.filter((l): l is string => typeof l === 'string' && !!l.trim()).slice(0, 80).map((l) => l.trim().slice(0, 120)) : [];
  return {
    center,
    zoom: num(c.zoom),
    layers,
    aoiId: str(c.aoiId, 100) || null,
    aoiName: str(c.aoiName, 200) || null,
    variationId: str(c.variationId, 100) || null,
    section: str(c.section, 40) || null,
    state: str(c.state, 10) || null,
    link: str(c.link, 1000) || null,
  };
}

export function registerChangeRequestRoutes(app: FastifyInstance, config: Config, user: string, now: () => Date = () => new Date()): void {
  const dir = changeRequestsDir(config);
  const sent: number[] = [];

  app.post<{ Body: Record<string, unknown> | null }>('/api/change-requests', async (req, reply) => {
    const b = req.body ?? {};
    if (typeof b.text !== 'string' || !b.text.trim()) throw badRequest('Write what you would like changed.');
    if (b.text.trim().length > MAX_TEXT) throw badRequest(`Please keep it under ${MAX_TEXT.toLocaleString('en-AU')} characters.`);
    if (b.where !== undefined && b.where !== null && typeof b.where !== 'string') throw badRequest('“Where” must be text.');
    const at = now();
    const t = at.getTime();
    while (sent.length && sent[0]! <= t - RATE_WINDOW_MS) sent.shift();
    if (sent.length >= RATE_LIMIT) throw new ApiError(429, 'too-many', 'That is a lot of requests in a few minutes. Please wait a little and send the rest together.');

    const context = b.attach === false ? null : cleanContext(b.context);
    const cr: ChangeRequest = {
      schema: 1,
      id: `cr-${randomBytes(4).toString('hex')}`,
      createdAt: at.toISOString(),
      requester: user,
      appVersion: appVersionOf(config),
      text: b.text.trim(),
      where: str(b.where, MAX_WHERE) || null,
      context,
      status: 'new',
    };
    // From a private state (its AOI, its open page, or the state named): kept in that state's own store, never the
    // team's change-request folder or the shared review list (privateStates.ts).
    const mine = privateTarget(config, { aoiId: context?.aoiId ?? undefined, state: context?.state ?? b.state });
    const into = mine ? join(mine.dir, 'change-requests') : dir;
    const file = join(into, `${fileStamp(at)}-${cr.id.slice(3)}.json`);
    await mkdir(into, { recursive: true });
    // Temp file then rename (writeJsonAtomic): the sync program and the laptop task never see half a file.
    await writeJsonAtomic(file, cr);
    sent.push(t);

    // Also on the review list (All AOIs > More), as "Suggest a change" did. A failure there does not lose the request.
    try {
      await saveSuggestion(mine?.dir ?? config.sharedDataDir, user, {
        text: cr.where ? `${cr.text}\n(Where: ${cr.where})` : cr.text,
        aoiId: context?.aoiId,
        aoiName: context?.aoiName,
        variationId: context?.variationId,
        section: context?.section,
        camera: context?.center && context.zoom !== null ? { center: context.center, zoom: context.zoom } : null,
        link: context?.link,
      });
    } catch (error) {
      console.error('change request: not added to the review list', error);
    }
    return reply.code(201).send({ id: cr.id, file: file.slice(into.length + 1), status: cr.status, ...(mine ? { private: true } : {}) });
  });
}
