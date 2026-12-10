import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { checkMigratedOwner, type MigratedOwner } from './people.ts';
import { checkViewerSetting, type ViewerSetting } from './activity.ts';

export interface Config {
  port: number;
  host: string;
  /** Folder holding the *.pmtiles files (outside the repo). */
  tilesDir: string;
  /** Layer catalogue written by tools/build_tiles.py. */
  catalogPath: string;
  /** Built web app (output of `npm run build`). */
  webDistDir: string;
  /** Team data (AOIs); later the SharePoint-synced folder. */
  sharedDataDir: string;
  /** This computer only (the unfinished draft, caches). */
  localDataDir: string;
  /** SQLite land index built by tools/build_land_index.py. */
  landIndexPath: string;
  /** SQLite dwelling candidate index built by tools/build_dwelling_index.py ('' = not configured). */
  dwellingIndexPath: string;
  /** SQLite land rules index built by tools/build_land_rules_index.py ('' = not configured). */
  landRulesIndexPath: string;
  /**
   * Another state's land and dwelling indexes (stateIndexes.ts), when not `<kind>-<state>.sqlite` beside Victoria's:
   * `{ "qld": { "land": "...", "dwellings": "...", "land-rules": "..." } }`. Relative paths are taken from the config file's folder.
   */
  stateIndexes?: Record<string, { land?: string; dwellings?: string; 'land-rules'?: string }>;
  /** SQLite address index built by tools/build_address_index.py ('' = not configured). */
  addressIndexPath?: string;
  /** SQLite bird and bat records index built by tools/build_fauna.py ('' = not configured). */
  faunaIndexPath?: string;
  /** Local copies of the reference layers (tools/build_reference_copies.py); default <data>/reference. */
  referenceDir?: string;
  /** The company's access track limits (accessTrackRoutes.ts); default <data>/private/access-track-limits.json. */
  accessTrackLimitsPath?: string;
  /** 150 m wind roses built by tools/download_barra_wind.ts --build (default <data>/index/wind-roses.json). */
  windRosesPath?: string;
  /**
   * "Request a change" files (docs/dev/change-requests.md). Default: "Change requests" beside the shared store, or
   * <localDataDir>/change-requests when no shared folder is in use.
   */
  changeRequestsDir?: string;
  /** The People folder (people.ts): default "People" beside the shared store, as changeRequestsDir. Tests override it. */
  peopleDir?: string;
  /**
   * Who the old app's migrated AOIs (createdBy "migrated") belong to: `{ name, login }`. Set only in this computer's
   * git-ignored webgis.config.json (no personal details in git); without it they show "No owner yet".
   */
  migratedAoiOwner?: MigratedOwner;
  /** The Activity folder (activity.ts): default "Activity" beside the shared store. Tests override it. */
  activityDir?: string;
  /**
   * The owner's PUBLIC key that each copy encrypts its Activity file with (tools/make-activity-key.mjs; a coworker's
   * install has it as ../activity-key.pem). Without it nothing is written to the team's Activity folder.
   */
  activityPublicKeyPath?: string;
  /**
   * The owner's "Team activity" screen, set only in the owner's own git-ignored webgis.config.json:
   * `{ "enabled": true, "login": "<owner's Windows login>", "privateKeyPath": "<outside OneDrive and the repo>" }`.
   * Shown only when the server runs as that login; every other copy has no screen and its route says not found.
   */
  teamActivityViewer?: ViewerSetting;
  /** Where raw answers of outside services are kept (default: <sharedDataDir>/../cache). */
  cacheDir?: string;
  /**
   * Outside services the owner approved (decisions.md, 21 Nov 2026). Each is OFF unless set to true here, so a copy of
   * the app never calls out by itself.
   */
  outside?: { globalWindAtlas?: boolean };
  /**
   * A copy of the app for a coworker (docs/dev/coworker-setup.md): a one-line text file holding the shared folder's
   * path. When it names a folder that exists, that folder is the shared data folder; otherwise `sharedDataDir` (a
   * private folder) is used and `sharedFolder.message` says why in plain words.
   */
  sharedDataDirFile?: string;
  /** A coworker's install: its installed.json (the installed version), for "an update is waiting". */
  installedPath?: string;
  /** A coworker's install: install-source.txt, naming the team's install set (its manifest.json says what is newest). */
  updateSourceFile?: string;
  /** Where the shared data folder came from (only set when `sharedDataDirFile` is configured). */
  sharedFolder?: { from: 'file' | 'private'; message: string | null };
}

export const repoRoot = resolve(import.meta.dirname, '../../..');

/**
 * The shared folder named in a one-line text file (the first line that is not empty or a # comment; quotes allowed),
 * or why it cannot be used. Pure apart from reading the file and checking the folder.
 */
export function readSharedFolderFile(file: string): { dir: string | null; message: string | null } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return { dir: null, message: `There is no shared-folder.txt next to the start script, so this copy uses its own private folder and shows no shared AOIs. Put the shared folder's path in shared-folder.txt and start again.` };
  }
  const line = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'));
  const path = line?.replace(/^"(.*)"$/, '$1').trim();
  if (!path) return { dir: null, message: "shared-folder.txt is empty, so this copy uses its own private folder and shows no shared AOIs. Paste the shared folder's path into it and start again." };
  if (!isAbsolute(path)) return { dir: null, message: `The path in shared-folder.txt (${path}) is not a full path such as C:\\Users\\you\\Shared\\Web GIS, so this copy uses its own private folder.` };
  let isDir = false;
  try {
    isDir = existsSync(path) && statSync(path).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return { dir: null, message: `The shared folder in shared-folder.txt cannot be found (${path}). Check that it is synced to this computer, or fix the path. Until then this copy uses its own private folder and shows no shared AOIs.` };
  return { dir: path, message: null };
}

/**
 * Reads webgis.config.json. Relative paths are taken from the folder the config file is in (the repository root on
 * the development laptop, where it always was; the app folder of a coworker's copy).
 */
export function loadConfig(path = resolve(repoRoot, 'webgis.config.json')): Config {
  if (!existsSync(path)) throw new Error(`${path} is missing: copy webgis.config.example.json to webgis.config.json and set this computer's paths (it is not kept in git).`);
  const base = dirname(resolve(path));
  const fromRoot = (p: string): string => (isAbsolute(p) ? p : resolve(base, p));
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Omit<Config, 'dwellingIndexPath' | 'landRulesIndexPath'> & {
    dwellingIndexPath?: string;
    landRulesIndexPath?: string;
  };
  const optional = (p: string | undefined): string => (p ? fromRoot(p) : '');
  return {
    port: raw.port,
    host: raw.host,
    tilesDir: fromRoot(raw.tilesDir),
    catalogPath: fromRoot(raw.catalogPath),
    webDistDir: fromRoot(raw.webDistDir),
    localDataDir: fromRoot(raw.localDataDir),
    landIndexPath: fromRoot(raw.landIndexPath),
    // Optional: without it the server still starts and the dwelling features say they are unavailable.
    dwellingIndexPath: raw.dwellingIndexPath ? fromRoot(raw.dwellingIndexPath) : '',
    // Optional too: without it the land rules answer 503 and the server still starts.
    landRulesIndexPath: raw.landRulesIndexPath ? fromRoot(raw.landRulesIndexPath) : '',
    addressIndexPath: optional(raw.addressIndexPath),
    ...(raw.stateIndexes && typeof raw.stateIndexes === 'object'
      ? { stateIndexes: Object.fromEntries(Object.entries(raw.stateIndexes).map(([k, v]) => [k, { ...(v?.land ? { land: fromRoot(v.land) } : {}), ...(v?.dwellings ? { dwellings: fromRoot(v.dwellings) } : {}), ...(v?.['land-rules'] ? { 'land-rules': fromRoot(v['land-rules']) } : {}) }])) }
      : {}),
    faunaIndexPath: optional(raw.faunaIndexPath),
    ...(raw.referenceDir ? { referenceDir: fromRoot(raw.referenceDir) } : {}),
    ...(raw.cacheDir ? { cacheDir: fromRoot(raw.cacheDir) } : {}),
    ...(raw.changeRequestsDir ? { changeRequestsDir: fromRoot(raw.changeRequestsDir) } : {}),
    ...(raw.accessTrackLimitsPath ? { accessTrackLimitsPath: fromRoot(raw.accessTrackLimitsPath) } : {}),
    ...(raw.windRosesPath ? { windRosesPath: fromRoot(raw.windRosesPath) } : {}),
    ...(checkMigratedOwner(raw.migratedAoiOwner) ? { migratedAoiOwner: checkMigratedOwner(raw.migratedAoiOwner)! } : {}),
    ...(raw.activityDir ? { activityDir: fromRoot(raw.activityDir) } : {}),
    ...(raw.activityPublicKeyPath ? { activityPublicKeyPath: fromRoot(raw.activityPublicKeyPath) } : {}),
    ...viewerFrom(raw.teamActivityViewer, fromRoot),
    outside: { globalWindAtlas: raw.outside?.globalWindAtlas === true },
    ...(raw.installedPath ? { installedPath: fromRoot(raw.installedPath) } : {}),
    ...(raw.updateSourceFile ? { updateSourceFile: fromRoot(raw.updateSourceFile) } : {}),
    ...sharedFrom(raw.sharedDataDirFile ? fromRoot(raw.sharedDataDirFile) : null, fromRoot(raw.sharedDataDir)),
  };
}

function viewerFrom(raw: unknown, fromRoot: (p: string) => string): Pick<Config, 'teamActivityViewer'> {
  const v = checkViewerSetting(raw);
  return v ? { teamActivityViewer: { login: v.login, privateKeyPath: fromRoot(v.privateKeyPath) } } : {};
}

function sharedFrom(file: string | null, fallback: string): Pick<Config, 'sharedDataDir'> & Partial<Pick<Config, 'sharedDataDirFile' | 'sharedFolder'>> {
  if (!file) return { sharedDataDir: fallback };
  const { dir, message } = readSharedFolderFile(file);
  return dir ? { sharedDataDir: dir, sharedDataDirFile: file, sharedFolder: { from: 'file', message: null } } : { sharedDataDir: fallback, sharedDataDirFile: file, sharedFolder: { from: 'private', message } };
}
