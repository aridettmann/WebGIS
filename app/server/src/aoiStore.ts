// The shared AOI store (docs/aoi-model.md): many small JSON files under <sharedDataDir>/aois.
// Reads skip and report broken or half-written folders; version files are never rewritten.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError, badRequest, checkId, notFound } from './errors.ts';
import { isMissing, isSyncTrouble, listDir, readJson, readJsonLimited, versionConflictCopies, writeJsonAtomic } from './files.ts';
import { cleanName } from './layoutInput.ts';
import { stateOf } from './states.ts';
import { checkAoiType, readAoiType, sameAoiType } from '@webgis/geometry/aoiType';
import { readProjectLink } from '@webgis/geometry/accionaProjects';
import { cleanPersonName, nameForLogin, personLogin, resolveOwner, type MigratedOwner, type PeopleMap } from './people.ts';
import { VersionHeaders, type VersionHeader } from './versionHeaders.ts';

type Json = Record<string, unknown>;
type Stamp = { at: string; by: string } | null;

export interface AoiFile extends Json {
  schema: number;
  id: string;
  name: string;
  number: number | null;
  color: string;
  abandoned: Stamp;
  activeVariationId: string;
  variationOrder: string[];
  /** The state the AOI is in ('qld' …); absent = Victoria (every AOI made before 3 Dec 2026). */
  state?: string;
  /** The AOI's metre-based projection, "EPSG:7854" / "EPSG:7855" / "EPSG:7856"; absent = EPSG:7855 (AOIs made before
   *  per-AOI zones, Dec 2026). Set when the AOI is made and never changed (@webgis/geometry/crs, aoiCrs.ts). */
  crs?: string;
  /** Windows login of whoever made it ("migrated" for the old app's AOIs). */
  createdBy?: unknown;
  /** The owner someone chose: { name, login, at, by, byName? } (people.ts); absent = the creator. */
  owner?: unknown;
  /** Every owner change, oldest first: { at, by, byName?, from, to }. */
  ownerChanges?: unknown;
  /** Wind, Solar or Battery and what it is a hybrid with (@webgis/geometry/aoiType); absent = Wind. */
  type?: unknown;
  /** Every type change, oldest first: { at, by, byName?, from, to }. */
  typeChanges?: unknown;
  /** The real ACCIONA project this AOI is, { source, id, name, company, at, by, byName? } (@webgis/geometry/accionaProjects);
   *  absent = none. Only the link: its status and turbines are read from this computer's RenewMap file. */
  project?: unknown;
  /** Every link and unlink, oldest first: { at, by, byName?, from, to } (names; null = none). */
  projectChanges?: unknown;
}

export interface VariationFile extends Json {
  id: string;
  name: string;
  binned: Stamp;
}

export interface VersionFile extends Json {
  version: number;
  savedAt: string;
  savedBy: string;
  label: string;
  derived?: Json;
}

/** Something in the store that could not be read; listed, never fatal. */
export interface Problem {
  path: string;
  message: string;
}

export interface VariationSummary {
  id: string;
  name: string;
  binned: Stamp;
  latestVersion: number | null;
}

const VERSION_FILE = /^(\d{4,})\.json$/;
const versionFileName = (n: number): string => `${String(n).padStart(4, '0')}.json`;
/** The version numbers among a folder's file names, ascending. */
const numbersIn = (names: readonly string[]): number[] =>
  names
    .map((name) => VERSION_FILE.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
const COLOR = /^#[0-9a-fA-F]{6}$/;
const now = (): string => new Date().toISOString();

/** A file that cannot be read yet because it is still arriving from the shared folder: 503 with a plain message. */
const stillSyncing = (what: string): ApiError =>
  new ApiError(503, 'syncing', `${what} is still arriving from the shared folder (it is being synced, or was saved on another computer a moment ago). Try again in a moment.`);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A version entry's `savedByName`: the name stored with the save, else the saver's name if they have given it since. */
function savedByName(file: VersionHeader, people: PeopleMap): { savedByName?: string } {
  if (typeof file.savedByName === 'string' && file.savedByName) return { savedByName: file.savedByName };
  const login = personLogin(file.savedBy);
  const name = login ? people.get(login.toLowerCase()) : undefined;
  return name ? { savedByName: name } : {};
}

/** PATCH `owner`: null (back to the creator) or { name, login? }. */
function checkOwner(value: unknown): { name: string; login: string | null } | null {
  if (value === null) return null;
  if (!isRecord(value)) throw badRequest('The owner must be { name, login } or null.');
  const name = cleanPersonName(value.name);
  const raw = value.login;
  if (raw !== undefined && raw !== null && (typeof raw !== 'string' || !/^[^\s\\/:*?"<>|]{1,64}$/.test(raw))) throw badRequest('That Windows login cannot be read.');
  return { name, login: personLogin(raw) };
}

const describe = (error: unknown): string =>
  isMissing(error) ? 'missing' : error instanceof SyntaxError ? 'not valid JSON' : String((error as Error).message ?? error);

/** A private state's own AOI folders for this request: state id -> <store>/aois (privateStates.ts). */
export type PrivateAoiRoots = () => Map<string, string>;

/** Who is saving (people.ts): this install's person's name, and everyone's names for showing owners. */
export interface StorePeople {
  /** The name this computer's person gave ("What's your name?"), or null. */
  myName?: () => string | null;
  /** Login -> name of everyone who has given theirs. */
  people?: () => Promise<PeopleMap>;
  /** Who the old app's migrated AOIs belong to (config `migratedAoiOwner`), or null/absent for "No owner yet". */
  migratedOwner?: MigratedOwner | null;
}

/** At most this many owner changes are kept in aoi.json (the oldest drop off). */
export const MAX_OWNER_CHANGES = 200;

export class AoiStore {
  /** The shared store's aois folder (every public state's AOIs). */
  readonly root: string;
  readonly user: string;
  private readonly privateRoots: PrivateAoiRoots;
  private readonly who: StorePeople;
  /** Version files' header fields, remembered on this computer (versionHeaders.ts). */
  private readonly headers: VersionHeaders;

  constructor(sharedDataDir: string, user: string, privateRoots: PrivateAoiRoots = () => new Map(), who: StorePeople = {}, headers = new VersionHeaders()) {
    this.root = join(sharedDataDir, 'aois');
    this.user = user;
    this.privateRoots = privateRoots;
    this.who = who;
    this.headers = headers;
  }

  /** The name of the person saving on this computer, or null until they have given it. */
  myName = (): string | null => this.who.myName?.() ?? null;

  private async peopleNow(): Promise<PeopleMap> {
    try {
      return (await this.who.people?.()) ?? new Map();
    } catch {
      return new Map();
    }
  }

  /** The creator's login from the first version (only for an aoi.json without `createdBy`). */
  private async firstSavedBy(root: string, aoi: AoiFile): Promise<unknown> {
    if (aoi.createdBy !== undefined) return undefined;
    const vid = aoi.variationOrder?.[0] ?? aoi.activeVariationId;
    if (typeof vid !== 'string' || !/^[a-z0-9-]+$/.test(vid)) return undefined;
    try {
      return (await this.headers.header(join(root, aoi.id, 'variations', vid, 'versions', '0001.json'))).savedBy;
    } catch {
      return undefined;
    }
  }

  /**
   * The aois folder an AOI lives in: a private state's own store when the AOI is there (and this request may see it),
   * otherwise the shared store. Private AOIs are never written to or listed from the shared store.
   */
  rootOf(id: string): string {
    checkId(id, 'AOI');
    for (const root of this.privateRoots().values()) if (existsSync(join(root, id, 'aoi.json'))) return root;
    return this.root;
  }

  /** A private state's aois folder (null for a public state, or a request that may not see it). */
  privateRoot = (state: unknown): string | null => (typeof state === 'string' ? (this.privateRoots().get(state) ?? null) : null);

  /** Where a new AOI of this state goes: its private store, or the shared store. */
  rootForNew = (state: unknown): string => this.privateRoot(state) ?? this.root;

  aoiDir = (id: string): string => join(this.rootOf(id), checkId(id, 'AOI'));
  variationDir = (id: string, vid: string): string =>
    join(this.aoiDir(id), 'variations', checkId(vid, 'variation'));

  async readAoi(id: string): Promise<AoiFile> {
    try {
      return await readJson<AoiFile>(join(this.aoiDir(id), 'aoi.json'));
    } catch (error) {
      if (isMissing(error)) throw notFound('That AOI no longer exists.');
      if (isSyncTrouble(error)) throw stillSyncing('This AOI');
      throw new ApiError(500, 'unreadable', 'That AOI could not be read.');
    }
  }

  /** Version numbers present for a variation, ascending. */
  async versionNumbers(id: string, vid: string): Promise<number[]> {
    return numbersIn(await listDir(join(this.variationDir(id, vid), 'versions')));
  }

  versionPath = (id: string, vid: string, n: number): string =>
    join(this.variationDir(id, vid), 'versions', versionFileName(n));

  /** Variations in the AOI's order (then any others found on disk), skipping unreadable ones. */
  private async variations(aoi: AoiFile, problems: Problem[]): Promise<VariationFile[]> {
    const dir = join(this.aoiDir(aoi.id), 'variations');
    const onDisk = (await listDir(dir)).filter((name) => /^[a-z0-9-]+$/.test(name));
    const ids = [...new Set([...(aoi.variationOrder ?? []).filter((v) => onDisk.includes(v)), ...onDisk])];
    const read = await Promise.allSettled(ids.map(async (vid) => readJsonLimited<VariationFile>(join(dir, checkId(vid, 'variation'), 'variation.json'))));
    const found: VariationFile[] = [];
    read.forEach((r, i) => {
      if (r.status === 'fulfilled') found.push(r.value);
      else problems.push({ path: join('aois', aoi.id, 'variations', ids[i]!, 'variation.json'), message: describe(r.reason) });
    });
    return found;
  }

  private async summarise(id: string, vid: string, variation: VariationFile): Promise<VariationSummary> {
    const numbers = await this.versionNumbers(id, vid);
    return { id: variation.id, name: variation.name, binned: variation.binned ?? null, latestVersion: numbers.at(-1) ?? null };
  }

  /** Every AOI, abandoned ones included, with its active variation's latest derived result; only one state's when
   *  `state` is given (an AOI without a state is Victorian). */
  async list(state: string | null = null, people?: PeopleMap): Promise<{ aois: Json[]; problems: Problem[] }> {
    const names = people ?? (await this.peopleNow());
    // A private state's AOIs come from its own store only; every other list from the shared store, as before.
    const root = this.privateRoot(state) ?? this.root;
    const ids = (await listDir(root)).filter((id) => /^[a-z0-9][a-z0-9-]*$/.test(id));
    const entries = await Promise.all(ids.map((id) => this.listEntry(root, id, state, names)));
    return { aois: entries.flatMap((e) => (e.aoi ? [e.aoi] : [])), problems: entries.flatMap((e) => e.problems) };
  }

  /** One AOI of the list (null: unreadable, or another state's), with what could not be read. */
  private async listEntry(root: string, id: string, state: string | null, names: PeopleMap): Promise<{ aoi: Json | null; problems: Problem[] }> {
    const problems: Problem[] = [];
    let aoi: AoiFile;
    try {
      aoi = await readJsonLimited<AoiFile>(join(root, id, 'aoi.json'));
    } catch (error) {
      return { aoi: null, problems: [{ path: join('aois', id, 'aoi.json'), message: describe(error) }] };
    }
    if (aoi.id !== id) return { aoi: null, problems: [{ path: join('aois', id, 'aoi.json'), message: `id "${String(aoi.id)}" does not match its folder` }] };
    if (state && stateOf(aoi) !== state) return { aoi: null, problems };
    const variations = await Promise.all(
      (await this.variations(aoi, problems)).map((v) => this.summarise(id, v.id, v)),
    );
    const active = variations.find((v) => v.id === aoi.activeVariationId);
    let derived: Json | null = null;
    if (active?.latestVersion) {
      try {
        derived = await this.headers.derived(this.versionPath(id, active.id, active.latestVersion));
      } catch (error) {
        problems.push({ path: join('aois', id, 'variations', active.id, 'versions'), message: describe(error) });
      }
    }
    const { ownerChanges: _changes, typeChanges: _typeChanges, projectChanges: _projectChanges, project: _project, ...identity } = aoi;
    const project = readProjectLink(aoi.project);
    return {
      aoi: {
        ...identity,
        // Wind when the AOI has no type (made before 7 Dec 2026); worked out here, never written back.
        type: readAoiType(aoi.type),
        ...(project ? { project } : {}),
        // The owner to show: the one chosen, else the creator (people.ts); nothing is written for older AOIs.
        owner: resolveOwner(aoi, names, await this.firstSavedBy(root, aoi), this.who.migratedOwner ?? null),
        variations,
        active: active ? { variationId: active.id, version: active.latestVersion, derived } : null,
      },
      problems,
    };
  }

  /**
   * Every AOI in every state this request may see, for the AOIs list grouped by state: the shared store's (each with
   * its `state`, Victoria when absent) and each private state's own store (privateStates.ts; this computer only).
   */
  async listAll(): Promise<{ aois: Json[]; problems: Problem[] }> {
    const names = await this.peopleNow();
    const shared = await this.list(null, names);
    const aois = shared.aois.map((a) => ({ ...a, state: stateOf(a) }));
    const problems = [...shared.problems];
    for (const id of this.privateRoots().keys()) {
      const mine = await this.list(id, names);
      aois.push(...mine.aois.map((a) => ({ ...a, state: id })));
      problems.push(...mine.problems);
    }
    return { aois, problems };
  }

  /** One AOI with every readable variation and its version list. */
  async get(id: string): Promise<Json> {
    const aoi = await this.readAoi(id);
    const names = await this.peopleNow();
    const problems: Problem[] = [];
    const variations = [];
    for (const v of await this.variations(aoi, problems)) {
      const dir = join(this.variationDir(id, v.id), 'versions');
      const files = await listDir(dir);
      const numbers = numbersIn(files);
      this.headers.keepOnly(dir, files);
      const read = await Promise.allSettled(numbers.map((n) => this.headers.header(join(dir, versionFileName(n)))));
      const versions: Json[] = [];
      let mergedSetAside: unknown = [];
      read.forEach((r, i) => {
        const n = numbers[i]!;
        if (r.status === 'fulfilled') {
          const file = r.value;
          versions.push({ version: n, savedAt: file.savedAt, savedBy: file.savedBy, ...savedByName(file, names), label: file.label });
          mergedSetAside = file.mergedSetAside ?? [];
        } else problems.push({ path: join('aois', id, 'variations', v.id, 'versions', `${n}`), message: describe(r.reason) });
      });
      // Two computers saving the same variation before their shared folder synced: the sync program keeps one file
      // under the version's name and sets the other aside under another name. Nothing is lost; say so.
      for (const name of versionConflictCopies(files)) {
        const dwellingsMerged = Array.isArray(mergedSetAside) && mergedSetAside.includes(name);
        problems.push({
          path: join('aois', id, 'variations', v.id, 'versions', name),
          message: dwellingsMerged
            ? `a save made on another computer at the same time was set aside by the sync program as "${name}"; its dwelling checks have been merged in, anything else in it is not shown, nothing was deleted`
            : `a save made on another computer at the same time was set aside by the sync program as "${name}"; it is not shown, nothing was deleted`,
        });
      }
      variations.push({ ...v, versions });
    }
    const owner = resolveOwner(aoi, names, await this.firstSavedBy(this.rootOf(id), aoi), this.who.migratedOwner ?? null);
    // Owner changes, oldest first, with readable names for who made them (shown in the version history).
    const ownerChanges = (Array.isArray(aoi.ownerChanges) ? aoi.ownerChanges : []).filter(isRecord).map((c) => ({
      ...c,
      byName: nameForLogin(c.by, names) ?? (typeof c.byName === 'string' ? c.byName : String(c.by ?? '')),
    }));
    const typeChanges = (Array.isArray(aoi.typeChanges) ? aoi.typeChanges : []).filter(isRecord).map((c) => ({
      ...c,
      byName: nameForLogin(c.by, names) ?? (typeof c.byName === 'string' ? c.byName : String(c.by ?? '')),
    }));
    const projectChanges = (Array.isArray(aoi.projectChanges) ? aoi.projectChanges : []).filter(isRecord).map((c) => ({
      ...c,
      byName: nameForLogin(c.by, names) ?? (typeof c.byName === 'string' ? c.byName : String(c.by ?? '')),
    }));
    const { project: _project, ...rest } = aoi;
    const project = readProjectLink(aoi.project);
    return { ...rest, ...(project ? { project } : {}), type: readAoiType(aoi.type), owner, ownerChanges, typeChanges, projectChanges, variations, problems };
  }

  async version(id: string, vid: string, n: string): Promise<VersionFile> {
    await this.readAoi(id);
    const numbers = await this.versionNumbers(id, vid);
    const wanted = n === 'latest' ? numbers.at(-1) : /^\d+$/.test(n) ? Number(n) : undefined;
    if (wanted === undefined || !numbers.includes(wanted)) throw notFound('That version does not exist.');
    try {
      return await readJson<VersionFile>(this.versionPath(id, vid, wanted));
    } catch (error) {
      if (isSyncTrouble(error)) throw stillSyncing('This version');
      throw new ApiError(500, 'unreadable', 'That version could not be read.');
    }
  }

  /** Rename, choose the active variation or recolour. Unknown fields in aoi.json are kept. */
  async patchAoi(id: string, patch: Json): Promise<AoiFile> {
    const aoi = await this.readAoi(id);
    const next: AoiFile = { ...aoi };
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'name') next.name = cleanName(value);
      else if (key === 'color') {
        if (typeof value !== 'string' || !COLOR.test(value)) throw badRequest('Colour must look like #a1b2c3.');
        next.color = value.toLowerCase();
      } else if (key === 'activeVariationId') {
        const variation = await this.readVariation(id, String(value));
        if (variation.binned) throw badRequest('That variation is in the bin. Restore it first.');
        next.activeVariationId = variation.id;
      } else if (key === 'group') {
        // A heading All AOIs lists it under (the Automated Siting Study's sets); null removes it.
        if (value === null) delete next.group;
        else if (typeof value === 'string' && value.trim() && value.trim().length <= 80) next.group = value.trim();
        else throw badRequest('The group must be a short text (80 characters at most) or null.');
      } else if (key === 'owner') {
        // Hand the AOI to someone (owner, 7 Dec 2026). Recorded with who and when, and the change kept in
        // `ownerChanges`; null goes back to the creator. Undo in the browser sends the previous owner back.
        const to = checkOwner(value);
        const before = resolveOwner(aoi, await this.peopleNow(), undefined, this.who.migratedOwner ?? null);
        const at = now();
        const byName = this.myName();
        if (to) next.owner = { name: to.name, login: to.login, at, by: this.user, ...(byName ? { byName } : {}) };
        else delete next.owner;
        const change = { at, by: this.user, ...(byName ? { byName } : {}), from: before.name || before.login ? { name: before.name, login: before.login } : null, to };
        next.ownerChanges = [...(Array.isArray(aoi.ownerChanges) ? aoi.ownerChanges : []), change].slice(-MAX_OWNER_CHANGES);
      } else if (key === 'type') {
        // Wind / Solar / Battery and hybrids (owner, 7 Dec 2026): recorded like an owner change.
        const to = checkAoiType(value);
        if (!to) throw badRequest('The type must be { primary: "wind" | "solar" | "battery", hybridWith: [...] }.');
        const from = readAoiType(aoi.type);
        const at = now();
        const byName = this.myName();
        next.type = to;
        if (!sameAoiType(from, to)) {
          const change = { at, by: this.user, ...(byName ? { byName } : {}), from, to };
          next.typeChanges = [...(Array.isArray(aoi.typeChanges) ? aoi.typeChanges : []), change].slice(-MAX_OWNER_CHANGES);
        }
      } else if (key === 'project') {
        // This AOI is a real ACCIONA project (owner, 10 Dec 2026), or null to unlink: recorded like an owner change.
        const to = value === null ? null : readProjectLink(value);
        if (value !== null && !to) throw badRequest('The project must be { source: "renewmap", id, name, company: "ACCIONA" } or null.');
        const from = readProjectLink(aoi.project);
        const at = now();
        const byName = this.myName();
        const who = { at, by: this.user, ...(byName ? { byName } : {}) };
        if (to?.id === from?.id) continue;
        if (to) next.project = { source: to.source, id: to.id, name: to.name, company: to.company, ...who };
        else delete next.project;
        const change = { ...who, from: from ? { id: from.id, name: from.name } : null, to: to ? { id: to.id, name: to.name } : null };
        next.projectChanges = [...(Array.isArray(aoi.projectChanges) ? aoi.projectChanges : []), change].slice(-MAX_OWNER_CHANGES);
      } else if (key === 'groupOrder') {
        if (value === null) delete next.groupOrder;
        else if (typeof value === 'number' && Number.isFinite(value)) next.groupOrder = value;
        else throw badRequest('The group order must be a number or null.');
      } else throw badRequest(`“${key}” cannot be changed here.`);
    }
    await writeJsonAtomic(join(this.aoiDir(id), 'aoi.json'), next);
    return next;
  }

  async setAbandoned(id: string, abandoned: boolean): Promise<AoiFile> {
    const aoi = await this.readAoi(id);
    const next: AoiFile = { ...aoi, abandoned: abandoned ? { at: now(), by: this.user } : null };
    await writeJsonAtomic(join(this.aoiDir(id), 'aoi.json'), next);
    return next;
  }

  async readVariation(id: string, vid: string): Promise<VariationFile> {
    try {
      return await readJson<VariationFile>(join(this.variationDir(id, vid), 'variation.json'));
    } catch (error) {
      if (isMissing(error)) throw notFound('That variation does not exist.');
      if (isSyncTrouble(error)) throw stillSyncing('This variation');
      throw new ApiError(500, 'unreadable', 'That variation could not be read.');
    }
  }

  /** Rename, bin or restore one variation. The active variation cannot be binned. */
  async patchVariation(id: string, vid: string, patch: Json): Promise<VariationFile> {
    const aoi = await this.readAoi(id);
    const variation = await this.readVariation(id, vid);
    const next: VariationFile = { ...variation };
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'name') next.name = cleanName(value);
      else if (key === 'binned') {
        if (value && aoi.activeVariationId === vid) {
          throw new ApiError(409, 'active-variation', 'This is the variation in use. Switch to another one before binning it.');
        }
        next.binned = value ? { at: now(), by: this.user } : null;
      } else throw badRequest(`“${key}” cannot be changed here.`);
    }
    await writeJsonAtomic(join(this.variationDir(id, vid), 'variation.json'), next);
    return next;
  }
}
