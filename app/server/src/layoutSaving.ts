// Create / save endpoints' logic (docs/aoi-model.md, "Saving"): the browser sends the chosen pieces and
// settings; the server resolves property pieces from the land index, computes `derived` with
// @webgis/geometry and writes a new, never-modified version file with exclusive create.
import { DEFAULT_AOI_TYPE, checkAoiType } from '@webgis/geometry/aoiType';
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GEOMETRY_VERSION, deriveLayout } from '@webgis/geometry';
import { centreOf, crsText, epsgForNewAoi, withEpsg, type MgaEpsg } from '@webgis/geometry/crs';
import type { AoiFile, AoiStore, VersionFile } from './aoiStore.ts';
import { checkDwellings, checkSetbacks, stampDwellings } from './dwellingInput.ts';
import type { DwellingIndex } from './dwellingIndex.ts';
import { WETLAND_RULE_KEYS, checkWetlands, wetlandContent } from './wetlandInput.ts';
import { GRID_RULE_KEYS, checkGridSettings, checkRoutes, checkSubstations, routeContent, substationContent } from './gridInput.ts';
import { STATE_RULES_VERSION, newAoiRules, withoutVictorianRules, type RuleData } from '@webgis/geometry/rules';
import { normaliseRoutes, normaliseSubstations } from '@webgis/geometry/grid';
import { MAX_NOTES, MAX_STEPS, MAX_STEP_DETAIL, MAX_STEP_TEXT, STEP_ID, normaliseNextSteps, type NextStep } from '@webgis/geometry/nextsteps';
import { normaliseWetlands } from '@webgis/geometry/wetlands';
import { applyDwellingDelta, dwellingDelta, normaliseDwellings, recordKey, type DwellingRecord, type Setbacks } from '@webgis/geometry/dwellings';
import { ApiError, badRequest } from './errors.ts';
import { isMissing, listDir, readJson, versionConflictCopies, writeJsonAtomic } from './files.ts';
import type { LandIndex } from './landIndex.ts';
import type { LandRulesIndex } from './landRulesIndex.ts';
import { normaliseKeepOuts, normaliseTurbines } from '@webgis/geometry/turbines';
import { checkKeepOuts, checkLayouts, checkTurbineSettings, checkTurbines, keepOutContent, stampEntries, turbineContent } from './turbineInput.ts';
import { readLayouts } from '@webgis/geometry/turbineLayouts';
import { ACCIONA_PLAN, readTrackPlans, type SavedTrackPlans, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import { resolvePieces } from './layoutPieces.ts';
import {
  checkLabel,
  checkPieces,
  checkSettings,
  checkVariationRef,
  checkVersionNumber,
  cleanName,
  conflict,
  type CheckedSettings,
} from './layoutInput.ts';
import { isValidMultiPolygon } from './validity.ts';

type Json = Record<string, unknown>;

/** Settings only a turbine save changes (docs/aoi-model.md, "Turbines and available land contract"). */
const TURBINE_SETTING_KEYS = ['turbine', 'wind', 'rules'] as const;

/** Settings for a brand-new AOI (spec 02; 50 m gap join since 24 Nov 2026, was 30 m; 1 km / 1.5 km setbacks). */
export const NEW_AOI_SETTINGS = { gapJoinM: 50, setbacks: { internalM: 1000, externalM: 1500 } };

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const now = (): string => new Date().toISOString();
const newId = (prefix: string): string => `${prefix}-${randomBytes(5).toString('hex')}`;
const pad = (n: number): string => `${String(n).padStart(4, '0')}.json`;

/**
 * Settings for a layout save: what was sent laid over the base, except that the setbacks stay as the base
 * version has them (a layout edit never changes setbacks; contract "Layout saves keep dwellings and setbacks").
 */
function layoutSettings(sent: unknown, base: VersionFile | null): CheckedSettings {
  const current = isObject(base?.settings) ? base.settings : NEW_AOI_SETTINGS;
  const settings = checkSettings(sent, current);
  if (isObject(base?.settings) && base.settings.setbacks !== undefined) settings.setbacks = base.settings.setbacks;
  // Turbine, wind and land rule settings belong to turbine saves; a layout edit keeps the base version's.
  for (const key of TURBINE_SETTING_KEYS) {
    if (isObject(base?.settings) && base.settings[key] !== undefined) settings[key] = base.settings[key];
    else delete settings[key];
  }
  // The highlighted bird and bat species belong to their own save (saveFauna).
  if (isObject(base?.settings) && base.settings.fauna !== undefined) settings.fauna = base.settings.fauna;
  else delete settings.fauna;
  return settings;
}

// ---------------------------------------------------------------------------------------------
// Number and colour for a new AOI, the same way the migration chose them (tools/aoi_migration_core.py).
// ---------------------------------------------------------------------------------------------
const NUMBER = /^\s*AOI[\s_-]*(\d+)(?=$|[\s._:()/-])/i;

/** "AOI 19" -> 19, "AOI 1 Big" -> 1, "Hilltop AOI" -> null. */
export function aoiNumber(name: string): number | null {
  const m = NUMBER.exec(name);
  return m ? Number(m[1]) : null;
}

function fnv1aUtf16(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** colorsys.hls_to_rgb, then #rrggbb as the migration wrote it. */
function hslHex(hueDeg: number, s: number, l: number): string {
  const h = hueDeg / 360;
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const m1 = 2 * l - m2;
  const v = (hue: number): number => {
    const x = ((hue % 1) + 1) % 1;
    if (x < 1 / 6) return m1 + (m2 - m1) * x * 6;
    if (x < 0.5) return m2;
    if (x < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - x) * 6;
    return m1;
  };
  return `#${[v(h + 1 / 3), v(h), v(h - 1 / 3)].map((c) => roundHalfEven(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** The old app's colour: hue from the AOI number (golden angle), or from a hash of the key when unnumbered. */
export function aoiColour(name: string, key: string): string {
  const n = aoiNumber(name);
  const index = n !== null ? n : fnv1aUtf16(key);
  const hue = Number(((index * 137.50776405) % 360).toFixed(2));
  return hslHex(hue, 0.72, 0.55);
}

// ---------------------------------------------------------------------------------------------
// Saving.
// ---------------------------------------------------------------------------------------------
const KNOWN_VERSION_KEYS = [
  'schema', 'aoiId', 'variationId', 'version', 'basedOn', 'from', 'savedAt', 'savedBy', 'savedByName', 'label',
  'dataVersions', 'settings', 'pieces', 'dwellings', 'turbines', 'keepOuts', 'turbineLayouts', 'wetlands', 'substations', 'routes', 'notes', 'nextSteps', 'constraints', 'derived', 'carried',
];

/** The lon/lat box of a version's saved boundary (which state's dwelling index it used), or undefined. */
function boundaryBox(version: unknown): [number, number, number, number] | undefined {
  const b = (version as { derived?: { boundary?: { coordinates?: unknown } } } | null)?.derived?.boundary?.coordinates;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      box[0] = Math.min(box[0], c[0]);
      box[1] = Math.min(box[1], c[1]);
      box[2] = Math.max(box[2], c[0]);
      box[3] = Math.max(box[3], c[1]);
      return;
    }
    c.forEach(visit);
  };
  visit(b);
  return Number.isFinite(box[0]) ? box : undefined;
}

export class LayoutSaver {
  private readonly store: AoiStore;
  private readonly land: LandIndex;
  private readonly dwellings: DwellingIndex | null;
  private readonly landRules: LandRulesIndex | null;
  /** The states other than Victoria whose AOIs are made in the shared store (catalog/states.json `"aois": true`). */
  private readonly aoiStates: () => readonly string[];
  /**
   * What a state's AOIs may use of Victoria-only land rules (catalog/states.json `"victorianRules"`, default every
   * rule, and `"stateRules"`, the rules a state has its own data for): @webgis/geometry/rules RuleData.
   */
  private readonly ruleData: (state: string | null) => RuleData;

  constructor(store: AoiStore, land: LandIndex, dwellings: DwellingIndex | null = null, landRules: LandRulesIndex | null = null, aoiStates: () => readonly string[] = () => [], ruleData: (state: string | null) => RuleData = () => true) {
    this.store = store;
    this.land = land;
    this.dwellings = dwellings;
    this.landRules = landRules;
    this.aoiStates = aoiStates;
    this.ruleData = ruleData;
  }

  /** Resolves the pieces and computes `derived`; refuses unknown pfis (422). */
  /**
   * The projection a new AOI keeps for good (stored as `crs`): EPSG:7855 in Victoria, as always; elsewhere the MGA
   * zone (54-56) of the middle of its land.
   */
  private newAoiEpsg(state: unknown, pieces: Json[]): MgaEpsg {
    if (typeof state !== 'string' || !state || state === 'vic') return epsgForNewAoi('vic', null);
    const centre = centreOf(resolvePieces(pieces, this.land).pieces.map((p) => p.geometry.coordinates));
    return epsgForNewAoi(state, centre?.[0]);
  }

  private derive(pieces: Json[], settings: CheckedSettings): { derived: Json; propertiesVersion: string | undefined } {
    const resolved = resolvePieces(pieces, this.land);
    if (resolved.missing.length) {
      const shown = resolved.missing.slice(0, 10).join(', ') + (resolved.missing.length > 10 ? ', …' : '');
      throw new ApiError(
        422,
        'unknown-property',
        `${resolved.missing.length === 1 ? 'This property is' : 'These properties are'} not in the land index, so the layout was not saved: ${shown}.`,
        undefined,
        { ids: resolved.missing },
      );
    }
    if (resolved.reserves.length) {
      const shown = resolved.reserves.slice(0, 10).join(', ') + (resolved.reserves.length > 10 ? ', …' : '');
      throw new ApiError(
        422,
        'reserve-not-allowed',
        `${resolved.reserves.length === 1 ? 'This lot is a reserve' : 'These lots are reserves'}, so the layout was not saved: reserves cannot be part of an AOI. Take ${resolved.reserves.length === 1 ? 'it' : 'them'} out and save again: ${shown}.`,
        undefined,
        { ids: resolved.reserves },
      );
    }
    if (resolved.problems.length) {
      throw new ApiError(
        422,
        'bad-split',
        `A split property could not be cut, so the layout was not saved. ${resolved.problems.slice(0, 5).join(' ')}`,
        undefined,
        { problems: resolved.problems },
      );
    }
    let result;
    try {
      result = deriveLayout(resolved.pieces, { gapJoinM: settings.gapJoinM });
    } catch (error) {
      throw badRequest(`The layout’s shapes could not be read: ${(error as Error).message}`);
    }
    if (result.boundary && !isValidMultiPolygon(result.boundary)) {
      throw new ApiError(500, 'invalid-geometry', 'The outline could not be made valid, so nothing was saved. Please report this AOI.');
    }
    const derived: Json = {
      by: `geometry@${GEOMETRY_VERSION}`,
      boundary: result.boundary,
      areaHa: result.areaHa,
      propertyCount: result.propertyCount,
      hasOtherLand: result.hasOtherLand || resolved.skippedKinds.length > 0,
      bridges: result.bridges,
    };
    if (result.repaired.length) derived.repaired = result.repaired;
    if (resolved.skippedKinds.length) derived.piecesNotIncluded = resolved.skippedKinds.length;
    // Victoria's land index version as before; another state's (e.g. qld-dcdb-2026-12-03) when its land came from there.
    const ids = pieces.filter((p) => p.kind === 'property' || p.kind === 'split').map((p) => String(p.pfi));
    const propertiesVersion = this.land.versionFor(ids);
    return { derived, propertiesVersion };
  }

  /** A version file: known fields in order, then everything else copied from the base version. */
  private versionFile(base: VersionFile | null, fields: Json, propertiesVersion: string | undefined): Json {
    const dataVersions: Json = { ...(isObject(base?.dataVersions) ? base.dataVersions : {}) };
    if (propertiesVersion) dataVersions.properties = propertiesVersion;
    const out: Json = {
      schema: 1,
      ...fields,
      dataVersions,
      // Older dwelling records are written in the current form (house / not a house, exceptions).
      dwellings: normaliseDwellings(base?.dwellings),
      constraints: base?.constraints ?? [],
    };
    // Turbines and keep-out areas belong to turbine saves; a layout save carries them over unchanged.
    if (base?.turbines !== undefined) out.turbines = base.turbines;
    if (base?.keepOuts !== undefined) out.keepOuts = base.keepOuts;
    // So are the named turbine layouts (the active one is `turbines` and `settings.turbine`).
    if (base?.turbineLayouts !== undefined) out.turbineLayouts = base.turbineLayouts;
    // Wetland answers belong to wetland saves; a layout save carries them over unchanged.
    if (base?.wetlands !== undefined) out.wetlands = base.wetlands;
    // Proposed substations and routes belong to Grid saves; carried over unchanged.
    if (base?.substations !== undefined) out.substations = base.substations;
    if (base?.routes !== undefined) out.routes = base.routes;
    if (base?.carried !== undefined) out.carried = base.carried;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(base ?? {})) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    return ordered;
  }

  /**
   * The person's name beside the Windows login (owner, 7 Dec 2026: "saves then record the person's name as well"):
   * `savedByName` right after `savedBy` when this computer's person has given their name; a name carried over from the
   * base version is never kept for someone else's save.
   */
  private withSaverName(file: Json): Json {
    const name = this.store.myName();
    const out: Json = {};
    for (const [key, value] of Object.entries(file)) {
      if (key === 'savedByName') continue;
      out[key] = value;
      if (key === 'savedBy' && name && value === this.store.user) out.savedByName = name;
    }
    return out;
  }

  private async writeVersionExclusive(path: string, file: Json): Promise<boolean> {
    try {
      await writeFile(path, JSON.stringify(this.withSaverName(file), null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
  }

  private async latestSummary(id: string, vid: string): Promise<Json | null> {
    const numbers = await this.store.versionNumbers(id, vid);
    const n = numbers.at(-1);
    if (n === undefined) return null;
    try {
      const f = await readJson<VersionFile>(this.store.versionPath(id, vid, n));
      return { version: n, savedAt: f.savedAt, savedBy: f.savedBy, label: f.label };
    } catch {
      return { version: n };
    }
  }

  /**
   * Rules written by a save in a state with its own rule data (Queensland): stamped, so a rule saved off stays off
   * (rules.ts STATE_RULES_VERSION). Victoria's version files are left as they were.
   */
  private async stampStateRules(id: string, settings: Json): Promise<void> {
    const state = (await this.store.readAoi(id)).state;
    const data = this.ruleData(typeof state === 'string' && state !== 'vic' ? state : null);
    if (data !== true && data.length) settings.stateRulesVersion = STATE_RULES_VERSION;
  }

  /** POST /api/aois: a new AOI with version 1 of its first variation. */
  async createAoi(body: Json): Promise<Json> {
    // No state = Victoria. Another state makes AOIs once catalog/states.json gives it `"aois": true` (Queensland,
    // 7 Dec 2026): in the shared store, carrying `state`, in the MGA zone of its middle.
    // A private state with its own AOI store (privateStates.ts) makes them there, as Victorian AOIs in every other way.
    const privateRoot = this.store.privateRoot(body.state);
    const otherState = typeof body.state === 'string' && body.state !== 'vic' && !privateRoot && this.aoiStates().includes(body.state) ? body.state : null;
    if (body.state !== undefined && body.state !== null && body.state !== 'vic' && !privateRoot && !otherState) throw badRequest('AOIs cannot be made in that state yet.');
    const name = cleanName(body.name);
    const settings = checkSettings(body.settings, NEW_AOI_SETTINGS);
    // A state without Victoria's rule data (Queensland) starts with those rules off, except the ones it has its own
    // data for (@webgis/geometry/rules).
    const data = this.ruleData(otherState);
    (settings as Json).rules ??= data === true ? newAoiRules() : withoutVictorianRules(newAoiRules(), data);
    // Made knowing the state's own rule data: never switched on again when read (rules.ts STATE_RULES_VERSION).
    if (data !== true && data.length) (settings as Json).stateRulesVersion = STATE_RULES_VERSION;
    const pieces = checkPieces(body.pieces);
    if (pieces.length === 0) throw badRequest('Choose at least one piece of land before creating the AOI.');
    const newType = body.type === undefined || body.type === null ? { ...DEFAULT_AOI_TYPE, hybridWith: [] } : checkAoiType(body.type);
    if (!newType) throw badRequest('The type must be Wind, Solar or Battery, with any hybrids.');
    const epsg = this.newAoiEpsg(privateRoot ? 'vic' : body.state, pieces);
    const { derived, propertiesVersion } = withEpsg(epsg, () => this.derive(pieces, settings));
    const user = this.store.user;
    const at = now();
    const root = privateRoot ?? this.store.root;
    await mkdir(root, { recursive: true });
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = newId('aoi');
      const vid = newId('var');
      const staging = join(root, `.new-${randomBytes(6).toString('hex')}`);
      try {
        const versions = join(staging, 'variations', vid, 'versions');
        await mkdir(versions, { recursive: true });
        await writeJsonAtomic(join(staging, 'variations', vid, 'variation.json'), { id: vid, name, createdAt: at, createdBy: user, binned: null });
        const version = this.versionFile(
          null,
          { aoiId: id, variationId: vid, version: 1, basedOn: null, savedAt: at, savedBy: user, label: checkLabel(body.label, 'Created'), settings, pieces, derived },
          propertiesVersion,
        );
        await this.writeVersionExclusive(join(versions, pad(1)), version);
        const aoi: AoiFile = {
          schema: 1,
          id,
          name,
          number: aoiNumber(name),
          color: aoiColour(name, id),
          createdAt: at,
          createdBy: user,
          // The owner is the person who made it (people.ts); anyone can hand it to someone else later.
          owner: { name: this.store.myName(), login: user },
          // Wind, Solar or Battery (and hybrids); Wind when the create box sent none (@webgis/geometry/aoiType).
          type: newType,
          abandoned: null,
          activeVariationId: vid,
          variationOrder: [vid],
          // The AOI's metre-based projection for every area, buffer and distance (aoiCrs.ts); never changed later.
          crs: crsText(epsg),
          ...(privateRoot || otherState ? { state: String(body.state) } : {}),
        };
        await writeJsonAtomic(join(staging, 'aoi.json'), aoi);
        try {
          await rename(staging, join(root, id)); // fails if that id already exists
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'EEXIST' || code === 'ENOTEMPTY' || code === 'EPERM') continue;
          throw error;
        }
        return { id, variationId: vid, version: 1, aoi, derived };
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }
    throw new ApiError(500, 'server-error', 'A new AOI could not be created. Please try again.');
  }

  private async writable(id: string): Promise<AoiFile> {
    const aoi = await this.store.readAoi(id);
    if (aoi.abandoned) throw conflict('abandoned', 'This AOI has been abandoned. Restore it before changing it.');
    return aoi;
  }

  /** POST /api/aois/:id/variations: a new variation (version 1) starting from an existing version. */
  async createVariation(id: string, body: Json): Promise<Json> {
    await this.writable(id);
    const name = cleanName(body.name, 'variation name');
    const from = checkVariationRef(body.basedOn);
    const base = await this.store.version(id, from.variationId, String(from.version));
    const settings = layoutSettings(body.settings, base);
    const pieces = checkPieces(body.pieces);
    const { derived, propertiesVersion } = this.derive(pieces, settings);
    const user = this.store.user;
    const at = now();
    const vid = newId('var');
    const staging = join(this.store.aoiDir(id), 'variations', `.new-${randomBytes(6).toString('hex')}`);
    try {
      await mkdir(join(staging, 'versions'), { recursive: true });
      await writeJsonAtomic(join(staging, 'variation.json'), { id: vid, name, createdAt: at, createdBy: user, binned: null });
      const version = this.versionFile(
        base,
        { aoiId: id, variationId: vid, version: 1, basedOn: null, from, savedAt: at, savedBy: user, label: checkLabel(body.label, 'New variation'), settings, pieces, derived },
        propertiesVersion,
      );
      await this.writeVersionExclusive(join(staging, 'versions', pad(1)), version);
      await rename(staging, this.store.variationDir(id, vid));
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    // The new variation joins the list and becomes the one in use (the person is looking at it).
    const aoi = await this.store.readAoi(id);
    await writeJsonAtomic(join(this.store.aoiDir(id), 'aoi.json'), {
      ...aoi,
      activeVariationId: vid,
      variationOrder: [...(aoi.variationOrder ?? []).filter((v) => v !== vid), vid],
    });
    return { id, variationId: vid, version: 1, derived };
  }

  /** POST /api/aois/:id/variations/:vid/versions: "Replace current" = the next version, never an overwrite. */
  async saveVersion(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after you started editing. Your changes are kept in the draft; reload the latest version to continue.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const settings = layoutSettings(body.settings, base);
    const pieces = checkPieces(body.pieces);
    const { derived, propertiesVersion } = this.derive(pieces, settings);
    const n = latest + 1;
    const user = this.store.user;
    const file = this.versionFile(
      base,
      { aoiId: id, variationId: vid, version: n, basedOn, savedAt: now(), savedBy: user, label: checkLabel(body.label, 'Layout edit'), settings, pieces, derived },
      propertiesVersion,
    );
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), file))) throw await stale();
    return { id, variationId: vid, version: n, derived };
  }

  /**
   * POST /api/aois/:id/variations/:vid/dwellings: the touched dwelling records (and optionally the setbacks)
   * as a new version; everything else (pieces, derived, carried, unknown fields) is copied from `basedOn`.
   */
  async saveDwellings(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    // The app sends only what changed ("changed" / "removed"): applied per dwelling on top of the latest version, so
    // two people checking the same AOI keep each other's answers. A full "dwellings" list replaces them all and still
    // needs the latest version (older callers and tests).
    if (body.changed !== undefined || body.removed !== undefined) return this.mergeDwellings(id, vid, basedOn, body);
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after your last change was loaded. Your latest dwelling changes were not saved; the AOI has been reloaded.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const records = checkDwellings(body.dwellings);
    const setbacks = body.setbacks === undefined ? undefined : checkSetbacks(body.setbacks);
    const user = this.store.user;
    const at = now();
    const settings: Json = { ...(isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS) };
    if (setbacks) settings.setbacks = setbacks;
    const dwellings = stampDwellings(records, base.dwellings, user, at);
    const n = latest + 1;
    const out: Json = {
      ...base,
      aoiId: id,
      variationId: vid,
      version: n,
      basedOn,
      savedAt: at,
      savedBy: user,
      label: checkLabel(body.label, 'Check dwellings'),
      settings,
      dwellings,
    };
    delete out.from; // `from` belongs to a variation's first version only
    const dwellingsVersion = this.dwellings?.version(boundaryBox(base));
    if (dwellingsVersion) out.dataVersions = { ...(isObject(base.dataVersions) ? base.dataVersions : {}), dwellings: dwellingsVersion };
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), ordered))) throw await stale();
    return { id, variationId: vid, version: n, savedAt: at, savedBy: user, label: ordered.label, dwellings, settings };
  }

  /**
   * Dwelling changes merged on top of the latest version (whoever saved it): the changed records replace what is
   * saved for those dwellings, removals happen only where nobody changed the dwelling since, everything else in the
   * latest version (other people's checks, turbines, layout) is kept. Dwelling checks in a save the sync program set
   * aside (two computers saving at the same moment) are merged in as well, once. `basedOn` only has to exist.
   */
  private async mergeDwellings(id: string, vid: string, basedOn: number, body: Json): Promise<Json> {
    const changed = checkDwellings(body.changed ?? []);
    const removed = checkDwellings(body.removed ?? []);
    const setbacks = body.setbacks === undefined ? undefined : checkSetbacks(body.setbacks);
    const label = checkLabel(body.label, 'Check dwellings');
    for (let attempt = 0; attempt < 5; attempt++) {
      const numbers = await this.store.versionNumbers(id, vid);
      const latest = numbers.at(-1);
      if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
      if (basedOn > latest) throw badRequest('“basedOn” names a version that does not exist.');
      const base = await this.store.version(id, vid, String(latest));
      const user = this.store.user;
      const at = now();
      const settings: Json = { ...(isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS) };
      const rescued = await this.rescueSetAside(id, vid, base);
      let records = rescued.records;
      if (rescued.setbacks) settings.setbacks = rescued.setbacks;
      // This person's changes last: they are the newest answer for the dwellings they touched.
      records = applyDwellingDelta(records, { changed: stampDwellings(changed, records, user, at), removed });
      if (setbacks) settings.setbacks = setbacks;
      const n = latest + 1;
      const out: Json = { ...base, aoiId: id, variationId: vid, version: n, basedOn: latest, savedAt: at, savedBy: user, label, settings, dwellings: records };
      if (rescued.names.length) out.mergedSetAside = rescued.names;
      delete out.from;
      const dwellingsVersion = this.dwellings?.version(boundaryBox(base));
      if (dwellingsVersion) out.dataVersions = { ...(isObject(base.dataVersions) ? base.dataVersions : {}), dwellings: dwellingsVersion };
      const ordered: Json = {};
      for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
      for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
      // Another save took this number between the read and the write (same computer): merge again on top of it.
      if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), ordered))) continue;
      return {
        id,
        variationId: vid,
        version: n,
        savedAt: at,
        savedBy: user,
        label,
        dwellings: records,
        settings,
        // Other saves were merged in (since `basedOn`, or set aside by the sync program): the app reloads the AOI.
        merged: latest !== basedOn || rescued.applied > 0,
      };
    }
    throw conflict('stale', 'The AOI kept changing while your dwelling checks were being saved. They are still on your screen; they will be saved again in a moment.', {
      latest: await this.latestSummary(id, vid),
    });
  }

  /**
   * Saves the sync program set aside in this variation ("0007-LAPTOP.json", docs/dev/coworker-setup.md) that no
   * version has merged yet: their dwelling checks (what they changed from the version they were based on) are put on
   * top of `latest`, except where a dwelling was changed again later. Setbacks too, if nobody changed them since.
   * Unreadable copies are left for next time. Returns the names merged (to be listed in the new version).
   */
  private async rescueSetAside(id: string, vid: string, latest: VersionFile): Promise<{ records: DwellingRecord[]; setbacks: Setbacks | null; names: string[]; applied: number }> {
    let records = normaliseDwellings(latest.dwellings);
    const done = Array.isArray((latest as Json).mergedSetAside) ? ((latest as Json).mergedSetAside as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    const dir = join(this.store.variationDir(id, vid), 'versions');
    const copies = versionConflictCopies(await listDir(dir)).filter((name) => !done.includes(name));
    const settingsOf = (f: VersionFile | null): Setbacks | null => {
      const s = isObject(f?.settings) ? (f.settings.setbacks as Setbacks | undefined) : undefined;
      return s && typeof s.internalM === 'number' && typeof s.externalM === 'number' ? { internalM: s.internalM, externalM: s.externalM } : null;
    };
    let setbacks: Setbacks | null = null;
    let applied = 0;
    const merged: string[] = [];
    for (const name of copies.sort()) {
      let copy: VersionFile;
      let before: VersionFile;
      try {
        copy = await readJson<VersionFile>(join(dir, name));
        const from = Number((copy as Json).basedOn);
        if (!Number.isInteger(from) || from < 1) {
          merged.push(name); // a first version: nothing to compare with, nothing to merge
          continue;
        }
        before = await readJson<VersionFile>(this.store.versionPath(id, vid, from));
      } catch (error) {
        if (isMissing(error)) merged.push(name); // its earlier version is gone: nothing to compare with
        continue; // still arriving or unreadable: tried again on the next dwelling save
      }
      const theirs = dwellingDelta(normaliseDwellings(before.dwellings), normaliseDwellings(copy.dwellings));
      const now = new Map(records.map((r) => [recordKey(r), r]));
      // A dwelling changed again after the set-aside save (a later stamp) keeps the later answer.
      const changed = theirs.changed.filter((r) => {
        const cur = now.get(recordKey(r));
        return !cur || (cur.at ?? '') <= (r.at ?? '');
      });
      const next = applyDwellingDelta(records, { changed, removed: theirs.removed });
      if (next.length !== records.length || next.some((r, i) => r !== records[i])) applied++;
      records = next;
      const was = settingsOf(before);
      const wanted = settingsOf(copy);
      const current = setbacks ?? settingsOf(latest);
      if (was && wanted && current && (was.internalM !== wanted.internalM || was.externalM !== wanted.externalM) && current.internalM === was.internalM && current.externalM === was.externalM) {
        setbacks = wanted;
        applied++;
      }
      merged.push(name);
    }
    return { records, setbacks, names: merged.length ? [...done, ...merged] : [], applied };
  }

  /**
   * POST /api/aois/:id/variations/:vid/turbines: the turbines, keep-out areas and (optionally) the turbine, wind and
   * land rule settings as a new version; everything else (pieces, derived, dwellings, carried, unknown fields) is
   * copied from `basedOn`. New and changed turbines and keep-outs are stamped with who and when.
   */
  async saveTurbines(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after your last change was loaded. Your latest turbine changes were not saved; the AOI has been reloaded.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const baseSettings: Json = isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS;
    const turbines = checkTurbines(body.turbines);
    const keepOuts = checkKeepOuts(body.keepOuts === undefined ? normaliseKeepOuts(base.keepOuts) : body.keepOuts);
    const sent = checkTurbineSettings(body.settings, baseSettings.rules);
    // Named layouts (owner, 30 Nov 2026): sent only when one is added, renamed, removed or switched to; otherwise the
    // base version's are carried over and this save edits the active layout.
    const layouts = body.layouts === undefined ? null : checkLayouts(body.layouts);
    const user = this.store.user;
    const at = now();
    // Who and when stay on turbines that were already in that layout, unchanged.
    const baseLayouts = readLayouts(base as Json);
    const before = (layoutId: string): unknown => baseLayouts.layouts.find((l) => l.id === layoutId)?.turbines ?? [];
    const activeId = layouts?.active ?? baseLayouts.active;
    const settings: Json = { ...baseSettings };
    for (const key of TURBINE_SETTING_KEYS) if (sent[key] !== undefined) settings[key] = sent[key];
    if (sent.rules) await this.stampStateRules(id, settings);
    const n = latest + 1;
    const out: Json = {
      ...base,
      aoiId: id,
      variationId: vid,
      version: n,
      basedOn,
      savedAt: at,
      savedBy: user,
      label: checkLabel(body.label, 'Edit turbines'),
      settings,
      turbines: stampEntries(turbines, before(activeId), turbineContent, normaliseTurbines, user, at),
      keepOuts: stampEntries(keepOuts, base.keepOuts, keepOutContent, normaliseKeepOuts, user, at),
    };
    if (layouts) {
      out.turbineLayouts = {
        active: layouts.active,
        list: layouts.list.map((e) => (e.turbines ? { ...e, turbines: stampEntries(e.turbines, before(e.id), turbineContent, normaliseTurbines, user, at) } : e)),
      };
    }
    delete out.from; // `from` belongs to a variation's first version only
    const rulesVersion = this.landRules?.version();
    if (rulesVersion) out.dataVersions = { ...(isObject(base.dataVersions) ? base.dataVersions : {}), landRules: rulesVersion };
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), ordered))) throw await stale();
    return { id, variationId: vid, version: n, savedAt: at, savedBy: user, label: ordered.label, turbines: ordered.turbines, keepOuts: ordered.keepOuts, ...(ordered.turbineLayouts !== undefined ? { turbineLayouts: ordered.turbineLayouts } : {}), settings };
  }

  /**
   * POST /api/aois/:id/variations/:vid/wetlands: the touched wetlands (and optionally the wetland rule and the
   * published Brolga rules) as a new version; everything else is copied from `basedOn`. New and changed records
   * are stamped with who and when.
   */
  async saveWetlands(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after your last change was loaded. Your latest wetland changes were not saved; the AOI has been reloaded.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const baseSettings: Json = isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS;
    const wetlands = checkWetlands(body.wetlands);
    if (body.rules !== undefined) {
      if (!isObject(body.rules)) throw badRequest('“rules” must be an object.');
      const other = Object.keys(body.rules).filter((k) => !(WETLAND_RULE_KEYS as readonly string[]).includes(k));
      if (other.length) {
        throw new ApiError(422, 'bad-settings', `These rules are not set in Brolga & wetlands: ${other.join(', ')}. Nothing was saved.`, undefined, { ids: other.map((k) => `rules.${k}`) });
      }
    }
    const sent = checkTurbineSettings(body.rules === undefined ? undefined : { rules: body.rules }, baseSettings.rules);
    const user = this.store.user;
    const at = now();
    const settings: Json = { ...baseSettings };
    if (sent.rules) settings.rules = sent.rules;
    if (sent.rules) await this.stampStateRules(id, settings);
    const n = latest + 1;
    const out: Json = {
      ...base,
      aoiId: id,
      variationId: vid,
      version: n,
      basedOn,
      savedAt: at,
      savedBy: user,
      label: checkLabel(body.label, 'Check wetlands'),
      settings,
      wetlands: stampEntries(wetlands, base.wetlands, wetlandContent, normaliseWetlands, user, at),
    };
    delete out.from; // `from` belongs to a variation's first version only
    const rulesVersion = this.landRules?.version();
    if (rulesVersion) out.dataVersions = { ...(isObject(base.dataVersions) ? base.dataVersions : {}), landRules: rulesVersion };
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), ordered))) throw await stale();
    return { id, variationId: vid, version: n, savedAt: at, savedBy: user, label: ordered.label, wetlands: ordered.wetlands, settings };
  }

  /**
   * Grid: proposed substations, connection routes, the route distance (`settings.grid.routeM`) and the transmission
   * rule. Same stale check as the other sections; label "Grid" (saves from 30 Nov 2026 may say "Connection").
   */
  async saveGrid(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after your last change was loaded. Your latest grid changes were not saved; the AOI has been reloaded.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const baseSettings: Json = isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS;
    const substations = checkSubstations(body.substations);
    const routes = checkRoutes(body.routes);
    const grid = checkGridSettings(body.grid);
    if (body.rules !== undefined) {
      if (!isObject(body.rules)) throw badRequest('“rules” must be an object.');
      const other = Object.keys(body.rules).filter((k) => !(GRID_RULE_KEYS as readonly string[]).includes(k));
      if (other.length) throw new ApiError(422, 'bad-settings', `These rules are not set in Grid: ${other.join(', ')}. Nothing was saved.`, undefined, { ids: other.map((k) => `rules.${k}`) });
    }
    const sent = checkTurbineSettings(body.rules === undefined ? undefined : { rules: body.rules }, baseSettings.rules);
    const user = this.store.user;
    const at = now();
    const settings: Json = { ...baseSettings };
    if (sent.rules) settings.rules = sent.rules;
    if (sent.rules) await this.stampStateRules(id, settings);
    if (grid) settings.grid = grid;
    const n = latest + 1;
    const out: Json = {
      ...base,
      aoiId: id,
      variationId: vid,
      version: n,
      basedOn,
      savedAt: at,
      savedBy: user,
      label: checkLabel(body.label, 'Grid'),
      settings,
      substations: stampEntries(substations, base.substations, substationContent, normaliseSubstations, user, at),
      routes: stampEntries(routes, base.routes, routeContent, normaliseRoutes, user, at),
    };
    delete out.from;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, n), ordered))) throw await stale();
    return { id, variationId: vid, version: n, savedAt: at, savedBy: user, label: ordered.label, substations: ordered.substations, routes: ordered.routes, settings };
  }

  /**
   * A wind rose fetched by the server (Global Wind Atlas): a new version with `settings.wind` replaced, based on the
   * latest version (label "Wind rose (Global Wind Atlas)"). Everything else is carried over.
   */
  async saveWind(id: string, vid: string, wind: Json, label = 'Wind rose (Global Wind Atlas)'): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    for (let attempt = 0; attempt < 3; attempt++) {
      const numbers = await this.store.versionNumbers(id, vid);
      const latest = numbers.at(-1);
      if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
      const base = await this.store.version(id, vid, String(latest));
      const settings: Json = { ...(isObject(base.settings) ? base.settings : NEW_AOI_SETTINGS), wind };
      const out: Json = { ...base, aoiId: id, variationId: vid, version: latest + 1, basedOn: latest, savedAt: now(), savedBy: this.store.user, label, settings };
      delete out.from;
      const ordered: Json = {};
      for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
      for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
      if (await this.writeVersionExclusive(this.store.versionPath(id, vid, latest + 1), ordered)) return { id, variationId: vid, version: latest + 1, settings };
    }
    throw conflict('stale', 'The AOI kept changing while the wind rose was being saved. Try again.', {});
  }

  /**
   * Birds & bats: the species picked to stand out on the map (`settings.fauna.highlight`), saved as a new version
   * labelled "Birds & bats: highlighted species" on top of `basedOn` (409 when someone saved in between).
   */
  async saveFauna(id: string, vid: string, highlight: string[], basedOn: number): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (latest !== basedOn) throw conflict('stale', 'Someone saved this variation in the meantime; the latest version has been loaded.', {});
    const base = await this.store.version(id, vid, String(latest));
    const old: Json = isObject(base.settings) ? base.settings : { ...NEW_AOI_SETTINGS };
    const settings: Json = { ...old, fauna: { ...(isObject(old.fauna) ? old.fauna : {}), highlight } };
    const out: Json = { ...base, aoiId: id, variationId: vid, version: latest + 1, basedOn: latest, savedAt: now(), savedBy: this.store.user, label: 'Birds & bats: highlighted species', settings };
    delete out.from;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, latest + 1), ordered))) throw conflict('stale', 'Someone saved this variation in the meantime; the latest version has been loaded.', {});
    return { id, variationId: vid, version: latest + 1, settings };
  }

  /**
   * Airports: the size chosen for each runway near the AOI (`settings.runways`, @webgis/geometry/runways), saved as a
   * new version on top of `basedOn` (409 when someone saved in between). Everything else is carried over; an older
   * app carries the choices over too (it keeps unknown settings) but does not use them.
   */
  async saveRunways(id: string, vid: string, runways: Json, basedOn: number, label: string): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (latest !== basedOn) throw conflict('stale', 'Someone saved this variation in the meantime; the latest version has been loaded.', {});
    const base = await this.store.version(id, vid, String(latest));
    const old: Json = isObject(base.settings) ? base.settings : { ...NEW_AOI_SETTINGS };
    const settings: Json = { ...old, runways };
    if (Object.keys(runways).length === 0) delete settings.runways;
    const out: Json = { ...base, aoiId: id, variationId: vid, version: latest + 1, basedOn: latest, savedAt: now(), savedBy: this.store.user, label, settings };
    delete out.from;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, latest + 1), ordered))) throw conflict('stale', 'Someone saved this variation in the meantime; the latest version has been loaded.', {});
    return { id, variationId: vid, version: latest + 1, settings };
  }

  /**
   * Access tracks: the plan of one turbine layout (`accessTracks.plans`, @webgis/geometry/accessTrackPlans), saved as a
   * new version on top of `basedOn` (409 when someone saved in between); `plan` null takes it away. Plans of layouts
   * that are gone are dropped. The field is the version's own, not listed in KNOWN_VERSION_KEYS, so every other save
   * carries it over as it does any field it does not know; an app from before access tracks does the same.
   */
  async saveAccessTracks(id: string, vid: string, layoutId: string, plan: TrackPlan | null, basedOn: number, label: string): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const latest = (await this.store.versionNumbers(id, vid)).at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    const stale = (): ApiError => conflict('stale', 'Someone saved this variation in the meantime; the latest version has been loaded.', {});
    if (latest !== basedOn) throw stale();
    const base = await this.store.version(id, vid, String(latest));
    const layouts = new Set([ACCIONA_PLAN, ...readLayouts(base as Json).layouts.map((l) => l.id)]);
    if (!layouts.has(layoutId)) throw badRequest('That turbine layout is not in this AOI any more. Nothing was saved.');
    const plans = Object.fromEntries(Object.entries(readTrackPlans(base.accessTracks)).filter(([key]) => layouts.has(key) && key !== layoutId));
    if (plan) plans[layoutId] = { ...plan, by: plan.by ?? this.store.myName() ?? this.store.user };
    const accessTracks: SavedTrackPlans = { schema: 1, plans };
    const out: Json = { ...base, aoiId: id, variationId: vid, version: latest + 1, basedOn: latest, savedAt: now(), savedBy: this.store.user, label, accessTracks };
    delete out.from;
    if (!Object.keys(plans).length) delete out.accessTracks;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, latest + 1), ordered))) throw stale();
    return { id, variationId: vid, version: latest + 1 };
  }

  /** Next steps: the AOI's notes box and checklist (label "Next steps"). Everything else is carried over. */
  async saveNextSteps(id: string, vid: string, body: Json): Promise<Json> {
    await this.writable(id);
    const variation = await this.store.readVariation(id, vid);
    if (variation.binned) throw conflict('binned', 'This variation is in the bin. Restore it before changing it.');
    const basedOn = checkVersionNumber(body.basedOn, '“basedOn”');
    const stale = async (): Promise<ApiError> =>
      conflict('stale', 'Someone saved this variation after your last change was loaded. Your latest next steps were not saved; the AOI has been reloaded.', {
        latest: await this.latestSummary(id, vid),
      });
    const numbers = await this.store.versionNumbers(id, vid);
    const latest = numbers.at(-1);
    if (latest === undefined) throw new ApiError(404, 'not-found', 'That variation has no saved versions.');
    if (basedOn !== latest) throw await stale();
    const base = await this.store.version(id, vid, String(basedOn));
    const out: Json = { ...base, aoiId: id, variationId: vid, version: latest + 1, basedOn, savedAt: now(), savedBy: this.store.user, label: checkLabel(body.label, 'Next steps') };
    if (body.notes !== undefined) {
      if (typeof body.notes !== 'string' || body.notes.length > MAX_NOTES) throw badRequest(`“notes” must be text of at most ${MAX_NOTES.toLocaleString('en-AU')} characters.`);
      out.notes = body.notes;
    }
    if (body.nextSteps !== undefined) {
      const raw = body.nextSteps;
      if (!Array.isArray(raw) || raw.length > MAX_STEPS) throw badRequest(`“nextSteps” must be a list of at most ${MAX_STEPS} items.`);
      const bad = raw
        .map((s, i) => (isObject(s) && typeof s.id === 'string' && STEP_ID.test(s.id) && typeof s.text === 'string' && s.text.trim() && s.text.length <= MAX_STEP_TEXT && (s.detail === undefined || (typeof s.detail === 'string' && s.detail.length <= MAX_STEP_DETAIL)) ? null : String(isObject(s) && typeof s.id === 'string' ? s.id : i)))
        .filter((x): x is string => x !== null);
      const ids = raw.map((s) => (isObject(s) ? s.id : null));
      if (new Set(ids).size !== ids.length) bad.push('duplicate ids');
      if (bad.length) throw new ApiError(422, 'bad-next-steps', `These next steps could not be saved: ${bad.join(', ')}. Nothing was saved.`, undefined, { ids: bad });
      const steps = normaliseNextSteps(raw.map((s) => ({ ...(s as Json), by: undefined, at: undefined })));
      out.nextSteps = stampEntries(steps, base.nextSteps, (s: NextStep) => JSON.stringify([s.id, s.text, s.detail, s.done]), normaliseNextSteps, this.store.user, out.savedAt as string);
    }
    delete out.from;
    const ordered: Json = {};
    for (const key of KNOWN_VERSION_KEYS) if (key in out) ordered[key] = out[key];
    for (const [key, value] of Object.entries(out)) if (!KNOWN_VERSION_KEYS.includes(key)) ordered[key] = value;
    if (!(await this.writeVersionExclusive(this.store.versionPath(id, vid, latest + 1), ordered))) throw await stale();
    return { id, variationId: vid, version: latest + 1, savedAt: ordered.savedAt, savedBy: ordered.savedBy, label: ordered.label, notes: ordered.notes ?? '', nextSteps: ordered.nextSteps ?? [] };
  }
}
