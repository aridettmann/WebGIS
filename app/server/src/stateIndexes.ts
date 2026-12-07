// Index files for states other than Victoria (Queensland AOIs, 7 Dec 2026). Victoria keeps its configured files
// (landIndexPath, dwellingIndexPath) exactly as before. Another state that has AOIs (catalog/states.json
// `"aois": true`) may have its own land and dwelling index beside Victoria's: `<kind>-<state>.sqlite` in the same
// folder (land-qld.sqlite, dwellings-qld.sqlite), or a path set in webgis.config.json `stateIndexes`. A state whose
// file is missing simply has none; nothing errors. Its land rules (land-rules-qld.sqlite beside Victoria's
// land-rules.sqlite, tools/build_land_rules_index.py --state qld) are read the same way, for boxes inside the file's
// meta `bounds`; the rules a state has data for are listed in its `"stateRules"`. Preliminary prospecting information only.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type IndexKind = 'land' | 'dwellings' | 'land-rules';

export interface StateIndexConfig {
  catalogPath: string;
  landIndexPath: string;
  dwellingIndexPath?: string;
  landRulesIndexPath?: string;
  /** Per state, explicit paths (otherwise `<kind>-<state>.sqlite` beside Victoria's file). */
  stateIndexes?: Record<string, Partial<Record<IndexKind, string>>>;
}

const STATE_ID = /^[a-z]{2,4}$/;
interface AoiStates {
  ids: string[];
  noVicRules: string[];
  /** Per state without Victoria's rule data, the rules it has its own data for (`"stateRules"`). */
  stateRules: Record<string, string[]>;
}
let statesCache: ({ file: string; mtime: number } & AoiStates) | null = null;

function readAoiStates(catalogPath: string): AoiStates {
  const file = join(dirname(catalogPath), 'states.json');
  let mtime = -1;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    return { ids: [], noVicRules: [], stateRules: {} };
  }
  if (statesCache && statesCache.file === file && statesCache.mtime === mtime) return statesCache;
  let ids: string[] = [];
  let noVicRules: string[] = [];
  const stateRules: Record<string, string[]> = {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { states?: { id?: unknown; aois?: unknown; victorianRules?: unknown; stateRules?: unknown }[] };
    const own = (raw.states ?? []).filter((s) => typeof s.id === 'string' && STATE_ID.test(s.id) && s.id !== 'vic' && s.aois === true);
    ids = own.map((s) => s.id as string);
    noVicRules = own.filter((s) => s.victorianRules === false).map((s) => s.id as string);
    for (const s of own) {
      if (Array.isArray(s.stateRules)) stateRules[s.id as string] = s.stateRules.filter((k): k is string => typeof k === 'string');
    }
  } catch {
    ids = [];
  }
  statesCache = { file, mtime, ids, noVicRules, stateRules };
  return statesCache;
}

/** The states other than Victoria that have AOIs in catalog/states.json (read again when the file changes). */
export const aoiStates = (catalogPath: string): string[] => readAoiStates(catalogPath).ids;

/** Whether a state's AOIs use Victoria's land rule data: false for a state with `"victorianRules": false` (Queensland). */
export const usesVictorianRules = (catalogPath: string, state: string | null): boolean => !state || !readAoiStates(catalogPath).noVicRules.includes(state);

/**
 * What a state's AOIs may use of the Victoria-only land rules (@webgis/geometry/rules RuleData): every rule (no state,
 * or a state using Victoria's data), else the rules it lists in `"stateRules"` (none when it lists none).
 */
export function stateRuleData(catalogPath: string, state: string | null): true | string[] {
  if (usesVictorianRules(catalogPath, state)) return true;
  return readAoiStates(catalogPath).stateRules[state!] ?? [];
}

/** The path a state's index would have (whether or not it exists). */
export function stateIndexPath(config: StateIndexConfig, kind: IndexKind, state: string): string {
  const explicit = config.stateIndexes?.[state]?.[kind];
  if (explicit) return explicit;
  const base =
    kind === 'dwellings' && config.dwellingIndexPath ? config.dwellingIndexPath : kind === 'land-rules' && config.landRulesIndexPath ? config.landRulesIndexPath : config.landIndexPath;
  return join(dirname(base), `${kind}-${state}.sqlite`);
}

/** The other states' index files of one kind that exist on this computer (checked on every call: cheap). */
export function stateIndexFiles(config: StateIndexConfig, kind: IndexKind): { state: string; path: string }[] {
  return aoiStates(config.catalogPath)
    .map((state) => ({ state, path: stateIndexPath(config, kind, state) }))
    .filter((f) => existsSync(f.path));
}

export type Box = [number, number, number, number];

const boxes = new Map<string, { mtime: number; box: Box | null }>();

/**
 * The lon/lat box an index file covers: its meta `bounds` ("w,s,e,n") when it has one, otherwise worked out once from
 * its rows (`sql` returns min x, min y, max x, max y) and kept until the file changes. Null when it cannot be read.
 */
export function indexBox(path: string, sql: string): Box | null {
  let mtime: number;
  try {
    mtime = statSync(path).mtimeMs;
  } catch {
    return null;
  }
  const hit = boxes.get(path);
  if (hit && hit.mtime === mtime) return hit.box;
  let box: Box | null = null;
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const meta = (() => {
        try {
          return (db.prepare("SELECT value FROM meta WHERE key = 'bounds'").get() as { value?: unknown } | undefined)?.value;
        } catch {
          return undefined;
        }
      })();
      const parts = typeof meta === 'string' ? meta.split(',').map(Number) : [];
      if (parts.length === 4 && parts.every(Number.isFinite)) box = parts as Box;
      else {
        const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
        const v = row ? Object.values(row).map(Number) : [];
        box = v.length === 4 && v.every(Number.isFinite) ? (v as Box) : null;
      }
    } finally {
      db.close();
    }
  } catch {
    box = null;
  }
  boxes.set(path, { mtime, box });
  return box;
}

export const boxesMeet = (a: Box, b: Box): boolean => a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
