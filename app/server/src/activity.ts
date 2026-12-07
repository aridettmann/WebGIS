// Team activity (owner, 7 Dec 2026): "a screen for me on my Web GIS that shows who has downloaded it and what they have
// done and how long they were active" — and "only I can see the team activity".
//
//   <localDataDir>/activity.json            this copy's own record, plain (this computer only; the copy cannot read
//                                           back the encrypted file, so it keeps its own here)
//   <Activity folder>/<login>.json          the same record, encrypted for the owner (activityCrypto.ts); written only
//                                           by that person's own copy, so two computers never write the same file
//   <Activity folder>/<login>.install.json  install start and finish, encrypted, written by the installer
//
// The Activity folder sits beside the shared store, as People and "Change requests" do: "<team folder>/Activity". It
// never holds AOI data (counts only: no AOI names, geometry or content), and nothing is written inside an AOI folder.
// Without the owner's public key (config `activityPublicKeyPath`) nothing at all goes to the team folder.
//
// What is recorded: when the app is open and in front (a beat from the page about every 2 minutes; gaps under
// 5 minutes join one session), and per day how many things were saved, by kind. The last 90 days are kept, plus
// running totals. Writes to the team folder are small and at most every 10 minutes (it is synced by OneDrive).
//
// The "Team activity" screen (GET /api/team-activity) answers only on the owner's computer: its webgis.config.json
// has `teamActivityViewer: { enabled: true, login, privateKeyPath }`, this server runs as that login, and the private
// key opens the files. Everywhere else the route says "not found" and /api/me says `teamActivity: false`.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { decryptActivity, encryptActivity } from './activityCrypto.ts';
import { appVersionOf } from './changeRequests.ts';
import type { Config } from './config.ts';
import { ApiError } from './errors.ts';
import { readJson, writeJsonAtomic } from './files.ts';
import { myNameSync, peopleDir, personFile, personLogin, readPeople, readableLogin } from './people.ts';

// ---- the record (pure) -----------------------------------------------------------------------------------------

/** What is counted per day (and in the running totals). Counts only. */
export const ACTION_KINDS = [
  'aoisCreated',
  'versionsSaved',
  'variationsCreated',
  'changeRequests',
  'exports',
  'slidesSaved',
  'landownerEdits',
  'viewsSaved',
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export type Counts = { activeSeconds: number } & Record<ActionKind, number>;

export interface Session {
  start: string;
  end: string;
}

export interface ActivityRecord {
  schema: 1;
  login: string;
  name: string | null;
  computer: string | null;
  appVersion: string | null;
  installStartedAt: string | null;
  installFinishedAt: string | null;
  firstOpenedAt: string | null;
  lastSeenAt: string | null;
  sessions: Session[];
  /** Local date "YYYY-MM-DD" -> that day's counts. */
  days: Record<string, Counts>;
  /** Since the record began (days drop off after 90 days; totals do not). */
  totals: Counts;
  updatedAt: string | null;
}

export const BEAT_MS = 2 * 60_000;
/** Beats closer than this join one session. */
export const SESSION_GAP_MS = 5 * 60_000;
export const KEEP_DAYS = 90;
export const MAX_SESSIONS = 3000;

export const emptyCounts = (): Counts => ({ activeSeconds: 0, aoisCreated: 0, versionsSaved: 0, variationsCreated: 0, changeRequests: 0, exports: 0, slidesSaved: 0, landownerEdits: 0, viewsSaved: 0 });

export function emptyRecord(login: string): ActivityRecord {
  return { schema: 1, login, name: null, computer: null, appVersion: null, installStartedAt: null, installFinishedAt: null, firstOpenedAt: null, lastSeenAt: null, sessions: [], days: {}, totals: emptyCounts(), updatedAt: null };
}

/** This computer's local date, "YYYY-MM-DD". */
export function dayKey(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

function cleanCounts(raw: unknown): Counts {
  const c = emptyCounts();
  if (raw && typeof raw === 'object') for (const k of Object.keys(c) as (keyof Counts)[]) c[k] = num((raw as Record<string, unknown>)[k]);
  return c;
}

/** A record as read from a file (any field may be missing or wrong): always a usable record. */
export function cleanRecord(raw: unknown, login: string): ActivityRecord {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const days: Record<string, Counts> = {};
  if (r.days && typeof r.days === 'object') {
    for (const [k, v] of Object.entries(r.days as Record<string, unknown>)) if (/^\d{4}-\d{2}-\d{2}$/.test(k)) days[k] = cleanCounts(v);
  }
  const sessions = Array.isArray(r.sessions)
    ? r.sessions.flatMap((s) => {
        const start = iso((s as Session | null)?.start);
        const end = iso((s as Session | null)?.end);
        return start && end ? [{ start, end }] : [];
      })
    : [];
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  return {
    schema: 1,
    login: str(r.login) ?? login,
    name: str(r.name),
    computer: str(r.computer),
    appVersion: str(r.appVersion),
    installStartedAt: iso(r.installStartedAt),
    installFinishedAt: iso(r.installFinishedAt),
    firstOpenedAt: iso(r.firstOpenedAt),
    lastSeenAt: iso(r.lastSeenAt),
    sessions,
    days,
    totals: cleanCounts(r.totals),
    updatedAt: iso(r.updatedAt),
  };
}

const dayOf = (rec: ActivityRecord, now: Date): Counts => (rec.days[dayKey(now)] ??= emptyCounts());

/**
 * The page is open and in front at `now`: the last session goes on to now when it ended less than 5 minutes ago
 * (the time in between counts as active, on today's date), otherwise a new session starts. Changes `rec`.
 */
export function recordBeat(rec: ActivityRecord, now: Date): ActivityRecord {
  const at = now.toISOString();
  const last = rec.sessions.at(-1);
  const gap = last ? now.getTime() - Date.parse(last.end) : Infinity;
  if (last && gap >= 0 && gap < SESSION_GAP_MS) {
    const seconds = Math.round(gap / 1000);
    dayOf(rec, now).activeSeconds += seconds;
    rec.totals.activeSeconds += seconds;
    last.end = at;
  } else if (!last || gap >= SESSION_GAP_MS) {
    rec.sessions.push({ start: at, end: at });
    dayOf(rec, now);
  }
  // (a clock that went back: nothing is added, the beat only marks the person as seen)
  rec.firstOpenedAt ??= at;
  rec.lastSeenAt = at;
  return boundRecord(rec, now);
}

/** One thing done at `now` (an AOI made, a version saved, …). Changes `rec`. */
export function recordAction(rec: ActivityRecord, kind: ActionKind, now: Date): ActivityRecord {
  dayOf(rec, now)[kind] += 1;
  rec.totals[kind] += 1;
  return boundRecord(rec, now);
}

/** Keeps the last 90 days of sessions and days (and at most MAX_SESSIONS sessions); totals stay. Changes `rec`. */
export function boundRecord(rec: ActivityRecord, now: Date): ActivityRecord {
  const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
  rec.sessions = rec.sessions.filter((s) => Date.parse(s.end) >= cutoff).slice(-MAX_SESSIONS);
  const firstDay = dayKey(new Date(cutoff));
  for (const k of Object.keys(rec.days)) if (k < firstDay) delete rec.days[k];
  return rec;
}

/**
 * What a finished request counts as, from its method, its route pattern (Fastify's `routeOptions.url`) and its status;
 * null for anything that is not counted. Only successful requests count.
 */
export function classifyRequest(method: string, route: string | undefined, status: number): ActionKind | null {
  if (!route || status < 200 || status >= 300) return null;
  const m = method.toUpperCase();
  if (m === 'GET') {
    if (route === '/api/aois/:id/export' || route === '/api/aois/:id/aoi-file' || /\/slides\/(pptx|pictures)$/.test(route) || /\/export\//.test(route)) return 'exports';
    return null;
  }
  if (m === 'POST' && route === '/api/aois') return 'aoisCreated';
  if (m === 'POST' && route === '/api/aois/:id/variations') return 'variationsCreated';
  if (m === 'POST' && (route === '/api/change-requests' || route === '/api/suggestions')) return 'changeRequests';
  if (m === 'PUT' && route.endsWith('/slides')) return 'slidesSaved';
  if (m === 'POST' && route === '/api/views') return 'viewsSaved';
  if (m === 'POST' && route === '/api/aoi-files') return 'aoisCreated';
  if (m === 'POST' && (/^\/api\/(titles|ownership|research)(\/|$)/.test(route) || /\/landowners\//.test(route))) return 'landownerEdits';
  // Every other save on an AOI's variation writes a new version (layout, dwellings, turbines, grid, wetlands, wind, …).
  if ((m === 'POST' || m === 'PATCH') && /^\/api\/aois\/:id\/variations\/:vid(\/|$)/.test(route) && !/\/slides/.test(route)) return 'versionsSaved';
  if (m === 'PATCH' && route === '/api/aois/:id') return 'versionsSaved';
  return null;
}

// ---- where the files are ---------------------------------------------------------------------------------------

type ActivityConfig = Pick<Config, 'sharedDataDir' | 'localDataDir' | 'sharedFolder'> & { activityDir?: string };

/**
 * The Activity folder beside the shared store, or null when no shared folder is in use (nothing then goes anywhere
 * but this computer). `config.activityDir` overrides it (tests).
 */
export function activityDir(config: ActivityConfig): string | null {
  if (config.activityDir) return config.activityDir;
  let sharedThere = false;
  try {
    sharedThere = existsSync(config.sharedDataDir) && statSync(config.sharedDataDir).isDirectory();
  } catch {
    sharedThere = false;
  }
  if (config.sharedFolder?.from === 'private' || !sharedThere) return null;
  return join(dirname(config.sharedDataDir), 'Activity');
}

/** A person's Activity file name (as their People file: the login in lower case, anything unusual replaced). */
export const activityFile = personFile;
/** The installer's file for the same person. */
export const installFile = (login: string): string => personFile(login).replace(/\.json$/, '.install.json');

/** This copy's own plain record. */
export const localActivityPath = (localDataDir: string): string => join(localDataDir, 'activity.json');

function readKey(path: string | undefined): string | null {
  if (!path) return null;
  try {
    const pem = readFileSync(path, 'utf8');
    return /-----BEGIN [A-Z ]*KEY-----/.test(pem) ? pem : null;
  } catch {
    return null;
  }
}

/** Install start and finish as the installer recorded them in installed.json (a coworker's copy); nulls otherwise. */
export function installTimes(installedPath: string | undefined): { installStartedAt: string | null; installFinishedAt: string | null } {
  if (!installedPath) return { installStartedAt: null, installFinishedAt: null };
  try {
    const raw = JSON.parse(readFileSync(installedPath, 'utf8').replace(/^﻿/, '')) as Record<string, unknown>;
    return { installStartedAt: iso(raw.installStartedAt), installFinishedAt: iso(raw.installFinishedAt) };
  } catch {
    return { installStartedAt: null, installFinishedAt: null };
  }
}

// ---- this copy's recorder -----------------------------------------------------------------------------------------

export interface RecorderOptions {
  user: string;
  localDataDir: string;
  /** The Activity folder, or null (nothing leaves this computer). */
  sharedDir: string | null;
  publicKeyPath?: string;
  installedPath?: string;
  webDistDir?: string;
  computer?: string;
  now?: () => Date;
  /** Wait before writing this computer's own file after a change. */
  localDelayMs?: number;
  /** Wait before the first write to the team folder, and the least time between two writes there. */
  firstSharedMs?: number;
  sharedEveryMs?: number;
}

/**
 * Keeps this copy's record and writes it: here (plain) a few seconds after a change, and to the team folder
 * (encrypted, own file only) at most every 10 minutes. Never throws into a request.
 */
export class ActivityRecorder {
  readonly login: string | null;
  private rec: ActivityRecord | null = null;
  private localTimer: NodeJS.Timeout | null = null;
  private sharedTimer: NodeJS.Timeout | null = null;
  private lastShared = 0;
  private dirty = false;
  private writing: Promise<void> = Promise.resolve();
  private readonly o: Required<Pick<RecorderOptions, 'localDelayMs' | 'firstSharedMs' | 'sharedEveryMs'>> & RecorderOptions;

  constructor(options: RecorderOptions) {
    this.o = { localDelayMs: 5_000, firstSharedMs: 30_000, sharedEveryMs: 10 * 60_000, ...options };
    this.login = personLogin(options.user);
  }

  private now = (): Date => (this.o.now ? this.o.now() : new Date());

  /** The record (read from this computer's file the first time). */
  record(): ActivityRecord | null {
    if (!this.login) return null;
    if (!this.rec) {
      let raw: unknown = null;
      try {
        raw = JSON.parse(readFileSync(localActivityPath(this.o.localDataDir), 'utf8'));
      } catch {
        raw = null;
      }
      this.rec = cleanRecord(raw, this.login);
      this.rec.login = this.login;
    }
    return this.rec;
  }

  beat(): void {
    const rec = this.record();
    if (!rec) return;
    recordBeat(rec, this.now());
    this.changed();
  }

  action(kind: ActionKind): void {
    const rec = this.record();
    if (!rec) return;
    recordAction(rec, kind, this.now());
    this.changed();
  }

  private changed(): void {
    this.dirty = true;
    if (!this.localTimer) {
      this.localTimer = setTimeout(() => {
        this.localTimer = null;
        void this.writeLocal();
      }, this.o.localDelayMs);
      this.localTimer.unref?.();
    }
    if (!this.sharedTimer && this.o.sharedDir) {
      const wait = this.lastShared ? Math.max(this.o.firstSharedMs, this.lastShared + this.o.sharedEveryMs - Date.now()) : this.o.firstSharedMs;
      this.sharedTimer = setTimeout(() => {
        this.sharedTimer = null;
        void this.writeShared();
      }, wait);
      this.sharedTimer.unref?.();
    }
  }

  /** Fills in who and what before a write (name, computer, version, install times). */
  private stamp(): ActivityRecord | null {
    const rec = this.record();
    if (!rec) return null;
    rec.name = myNameSync(this.o.localDataDir) ?? rec.name;
    rec.computer = this.o.computer ?? safeHostname();
    rec.appVersion = appVersionOf({ installedPath: this.o.installedPath, webDistDir: this.o.webDistDir ?? '' } as Pick<Config, 'installedPath' | 'webDistDir'>);
    const inst = installTimes(this.o.installedPath);
    rec.installStartedAt = inst.installStartedAt ?? rec.installStartedAt;
    rec.installFinishedAt = inst.installFinishedAt ?? rec.installFinishedAt;
    rec.updatedAt = this.now().toISOString();
    return rec;
  }

  private queue(job: () => Promise<void>): Promise<void> {
    this.writing = this.writing.then(job, job);
    return this.writing;
  }

  writeLocal(): Promise<void> {
    return this.queue(async () => {
      if (!this.rec) return; // nothing happened yet: nothing to write
      const rec = this.stamp();
      if (!rec) return;
      try {
        await mkdir(this.o.localDataDir, { recursive: true });
        await writeJsonAtomic(localActivityPath(this.o.localDataDir), rec);
      } catch (error) {
        console.error('activity: this computer\'s record could not be written', error);
      }
    });
  }

  /** The encrypted copy in the team folder: this login's own file only; nothing without the owner's public key. */
  writeShared(): Promise<void> {
    return this.queue(async () => {
      const dir = this.o.sharedDir;
      const rec = this.stamp();
      if (!dir || !rec || !this.login || !this.dirty) return;
      const key = readKey(this.o.publicKeyPath);
      if (!key) return; // no key: nothing is written to the team folder (never plain text)
      const name = activityFile(this.login);
      try {
        const envelope = encryptActivity(key, name, rec);
        await mkdir(dir, { recursive: true });
        await writeJsonAtomic(join(dir, name), envelope);
        this.lastShared = Date.now();
        this.dirty = false;
      } catch (error) {
        console.error('activity: the team folder could not be written just now', error);
      }
    });
  }

  /** Writes both now (server closing; tests). */
  async flush(): Promise<void> {
    for (const t of [this.localTimer, this.sharedTimer]) if (t) clearTimeout(t);
    this.localTimer = this.sharedTimer = null;
    await this.writeLocal();
    await this.writeShared();
  }
}

function safeHostname(): string | null {
  try {
    return hostname() || null;
  } catch {
    return null;
  }
}

// ---- the owner's screen -------------------------------------------------------------------------------------------

/** `teamActivityViewer` as read from webgis.config.json; null unless enabled with a login and a private key path. */
export interface ViewerSetting {
  login: string;
  privateKeyPath: string;
}

export function checkViewerSetting(raw: unknown): ViewerSetting | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const login = personLogin(r.login);
  if (r.enabled !== true || !login || typeof r.privateKeyPath !== 'string' || !r.privateKeyPath.trim()) return null;
  return { login, privateKeyPath: r.privateKeyPath.trim() };
}

/** Whether this server may show the Team activity screen: the setting is on and it runs as the login it names. */
export function viewerAllowed(config: Pick<Config, 'teamActivityViewer'>, user: string): boolean {
  const v = config.teamActivityViewer;
  const me = personLogin(user);
  return !!v && !!me && v.login.toLowerCase() === me.toLowerCase();
}

export type UseLabel = 'Made new AOIs' | 'Edited AOIs' | 'Looked at the map only';
export type Status = 'Install not finished' | 'Installed, never opened' | 'Active';

export interface CreatedAoi {
  id: string;
  name: string;
  createdAt: string | null;
  state: string;
  abandoned: boolean;
}

export interface DayRow extends Counts {
  date: string;
  newAois: number;
  label: UseLabel | null;
}

export interface PersonRow {
  login: string;
  name: string;
  computer: string | null;
  appVersion: string | null;
  installStartedAt: string | null;
  installFinishedAt: string | null;
  firstOpenedAt: string | null;
  lastSeenAt: string | null;
  status: Status;
  active7: number;
  active30: number;
  /** Things done in the last 30 days, by kind. */
  last30: Counts;
  newAois30: number;
  newAoisTotal: number;
  /** What kind of use the most recent active day was. */
  lastLabel: UseLabel | null;
  lastLabelDate: string | null;
  days: DayRow[];
  aois: CreatedAoi[];
}

/** "Made new AOIs", "Edited AOIs" or "Looked at the map only" for one day; null for a day with nothing. */
export function useLabel(c: Counts, newAois = 0): UseLabel | null {
  if (c.aoisCreated > 0 || newAois > 0) return 'Made new AOIs';
  if (c.versionsSaved + c.variationsCreated + c.changeRequests + c.slidesSaved + c.landownerEdits > 0) return 'Edited AOIs';
  if (c.activeSeconds > 0 || c.exports + c.viewsSaved > 0) return 'Looked at the map only';
  return null;
}

/** Where a person stands: installed and opened, installed but never opened, or an install that never finished. */
export function statusOf(rec: Pick<ActivityRecord, 'installStartedAt' | 'installFinishedAt' | 'firstOpenedAt'>): Status {
  if (rec.firstOpenedAt) return 'Active';
  if (rec.installFinishedAt) return 'Installed, never opened';
  return 'Install not finished';
}

/** One person's row from their record, their install file and the AOIs they made. Pure. */
export function personRow(login: string, name: string, rec: ActivityRecord | null, install: Partial<ActivityRecord> | null, aois: CreatedAoi[], now: Date): PersonRow {
  const r = rec ?? emptyRecord(login);
  const installStartedAt = install?.installStartedAt ?? r.installStartedAt;
  const installFinishedAt = install?.installFinishedAt ?? r.installFinishedAt;
  const madeOn = new Map<string, number>();
  for (const a of aois) if (a.createdAt) madeOn.set(dayKey(new Date(a.createdAt)), (madeOn.get(dayKey(new Date(a.createdAt))) ?? 0) + 1);
  const dates = [...new Set([...Object.keys(r.days), ...madeOn.keys()])].sort().reverse();
  const days: DayRow[] = dates.map((date) => {
    const c = r.days[date] ?? emptyCounts();
    const newAois = madeOn.get(date) ?? 0;
    return { date, ...c, newAois, label: useLabel(c, newAois) };
  });
  const since = (n: number): string => dayKey(new Date(now.getTime() - (n - 1) * 86_400_000));
  const d7 = since(7);
  const d30 = since(30);
  const last30 = emptyCounts();
  for (const d of days) {
    if (d.date < d30) continue;
    for (const k of Object.keys(last30) as (keyof Counts)[]) last30[k] += d[k];
  }
  const latest = days.find((d) => d.label);
  return {
    login,
    name,
    computer: r.computer ?? install?.computer ?? null,
    appVersion: r.appVersion ?? install?.appVersion ?? null,
    installStartedAt,
    installFinishedAt,
    firstOpenedAt: r.firstOpenedAt,
    lastSeenAt: r.lastSeenAt,
    status: statusOf({ installStartedAt, installFinishedAt, firstOpenedAt: r.firstOpenedAt }),
    active7: days.filter((d) => d.date >= d7).reduce((s, d) => s + d.activeSeconds, 0),
    active30: last30.activeSeconds,
    last30,
    newAois30: days.filter((d) => d.date >= d30).reduce((s, d) => s + d.newAois, 0),
    newAoisTotal: aois.length,
    lastLabel: latest?.label ?? null,
    lastLabelDate: latest?.date ?? null,
    days,
    aois: [...aois].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
  };
}

/**
 * Who made which AOI, read from the shared store's aoi.json files at the time the screen is opened (`createdBy`,
 * `createdAt`; the old app's migrated AOIs have no creator). Names stay out of the Activity files.
 */
export async function aoisByCreator(sharedDataDir: string): Promise<Map<string, CreatedAoi[]>> {
  const root = join(sharedDataDir, 'aois');
  const out = new Map<string, CreatedAoi[]>();
  let ids: string[];
  try {
    ids = await readdir(root);
  } catch {
    return out;
  }
  for (const id of ids) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) continue;
    try {
      const a = await readJson<Record<string, unknown>>(join(root, id, 'aoi.json'));
      const login = personLogin(a.createdBy);
      if (!login) continue;
      const list = out.get(login.toLowerCase()) ?? [];
      list.push({
        id,
        name: typeof a.name === 'string' ? a.name : id,
        createdAt: iso(a.createdAt),
        state: typeof a.state === 'string' ? a.state : 'vic',
        abandoned: !!a.abandoned,
      });
      out.set(login.toLowerCase(), list);
    } catch {
      // half-synced or unreadable: left out this time
    }
  }
  return out;
}

export interface TeamActivityAnswer {
  people: PersonRow[];
  /** Files that could not be opened (another key, damaged, still syncing). */
  unreadable: number;
  folder: string | null;
  at: string;
}

/** Everything the Team activity screen shows, from the Activity folder (decrypted here), People and the AOI store. */
export async function readTeamActivity(dir: string | null, privateKeyPem: string, sharedDataDir: string, peopleFolder: string, now: Date): Promise<TeamActivityAnswer> {
  const records = new Map<string, ActivityRecord>();
  const installs = new Map<string, Partial<ActivityRecord>>();
  let unreadable = 0;
  let files: string[] = [];
  if (dir) {
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
    } catch {
      files = [];
    }
  }
  for (const f of files) {
    try {
      const value = decryptActivity(privateKeyPem, f, JSON.parse(await readFile(join(dir!, f), 'utf8')));
      const isInstall = f.endsWith('.install.json');
      const rec = cleanRecord(value, f.replace(/(\.install)?\.json$/, ''));
      const login = personLogin(rec.login);
      // A file must be the one its person's own copy writes (name from the login inside it).
      if (!login || (isInstall ? installFile(login) : activityFile(login)) !== f.toLowerCase()) {
        unreadable += 1;
        continue;
      }
      if (isInstall) installs.set(login.toLowerCase(), rec);
      else records.set(login.toLowerCase(), rec);
    } catch {
      unreadable += 1;
    }
  }
  const names = new Map((await readPeople(peopleFolder)).map((p) => [p.login.toLowerCase(), p.name]));
  const made = await aoisByCreator(sharedDataDir);
  const logins = new Set([...records.keys(), ...installs.keys()]);
  const people = [...logins].map((key) => {
    const rec = records.get(key) ?? null;
    const login = rec?.login ?? (installs.get(key)?.login as string | undefined) ?? key;
    const name = names.get(key) ?? rec?.name ?? readableLogin(login);
    return personRow(login, name, rec, installs.get(key) ?? null, made.get(key) ?? [], now);
  });
  people.sort((a, b) => (b.lastSeenAt ?? b.installStartedAt ?? '').localeCompare(a.lastSeenAt ?? a.installStartedAt ?? '') || a.name.localeCompare(b.name, 'en-AU'));
  return { people, unreadable, folder: dir, at: now.toISOString() };
}

// ---- routes ----------------------------------------------------------------------------------------------------

export function registerActivityRoutes(app: FastifyInstance, config: Config, user: string, now: () => Date = () => new Date()): ActivityRecorder {
  const recorder = new ActivityRecorder({
    user,
    localDataDir: config.localDataDir,
    sharedDir: activityDir(config),
    ...(config.activityPublicKeyPath ? { publicKeyPath: config.activityPublicKeyPath } : {}),
    ...(config.installedPath ? { installedPath: config.installedPath } : {}),
    webDistDir: config.webDistDir,
    now,
  });

  // The page is open and in front (sent about every 2 minutes; team/heartbeat.ts).
  app.post('/api/activity/beat', async (_req, reply) => {
    recorder.beat();
    return reply.code(204).send();
  });

  // Count what each finished request did (counts only; see classifyRequest).
  app.addHook('onResponse', async (req, reply) => {
    const kind = classifyRequest(req.method, req.routeOptions?.url, reply.statusCode);
    if (kind) recorder.action(kind);
  });
  app.addHook('onClose', async () => {
    await recorder.flush();
  });

  // The owner's screen: on any other computer (or another login) this route does not exist as far as callers can tell.
  app.get('/api/team-activity', async () => {
    const viewer = config.teamActivityViewer;
    if (!viewer || !viewerAllowed(config, user)) throw new ApiError(404, 'not-found', 'Not found.');
    const key = readKey(viewer.privateKeyPath);
    if (!key || !/PRIVATE KEY/.test(key)) {
      throw new ApiError(503, 'no-key', `The key that opens the team's activity is not on this computer (${viewer.privateKeyPath}). See docs/dev/team-activity.md.`);
    }
    return readTeamActivity(activityDir(config), key, config.sharedDataDir, peopleDir(config), now());
  });

  return recorder;
}
