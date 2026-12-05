// The states the app can show (owner, 3 Dec 2026: "the first page you see for the app will now be which state you
// want to look at"). catalog/states.json, beside the Victorian catalogue, names each state's catalogue, glossary and
// tiles folder. Victoria always uses the paths in webgis.config.json exactly as before (catalogPath, tilesDir and the
// glossary beside the catalogue); another state's files sit in its own folders (catalog/qld/, <tiles>/qld/), so its
// data can be left out of an install without touching Victoria's.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { badRequest } from './errors.ts';
import type { Config } from './config.ts';
import { privateStateInfo, readPrivateStates } from './privateStates.ts';

export const DEFAULT_STATE = 'vic';
const STATE_ID = /^[a-z]{2,4}$/;

export interface StateEntry {
  id: string;
  name: string;
  /** Catalogue file, relative to the catalogue folder. */
  catalog: string;
  /** Glossary file, relative to the catalogue folder. */
  glossary: string;
  /** Sub-folder of the tiles folder ('' = the tiles folder itself). */
  tiles: string;
  aois?: boolean;
  [key: string]: unknown;
}

const VICTORIA: StateEntry = { id: 'vic', name: 'Victoria', catalog: 'layers.json', glossary: 'glossary.json', tiles: '', aois: true };

/** The states in catalog/states.json; Victoria alone when the file is missing or unreadable (an older install). */
export async function readStates(catalogPath: string): Promise<StateEntry[]> {
  try {
    const raw = JSON.parse(await readFile(join(dirname(catalogPath), 'states.json'), 'utf8')) as { states?: unknown };
    const list = (Array.isArray(raw.states) ? raw.states : []).filter(
      (s): s is StateEntry => !!s && typeof s === 'object' && typeof (s as StateEntry).id === 'string' && STATE_ID.test((s as StateEntry).id),
    );
    return list.some((s) => s.id === DEFAULT_STATE) ? list : [VICTORIA, ...list];
  } catch {
    return [VICTORIA];
  }
}

/** `?state=` as given: null when absent; a 400 for something that cannot be a state id. */
export function stateParam(query: unknown): string | null {
  const v = (query as { state?: unknown } | undefined)?.state;
  if (v === undefined || v === '') return null;
  if (typeof v !== 'string' || !STATE_ID.test(v)) throw badRequest('That state is not known.');
  return v;
}

/** A path inside `root` only (a malformed states.json cannot point outside the catalogue or tiles folder). */
function inside(root: string, rel: string): string {
  const full = resolve(root, rel);
  if (full !== resolve(root) && !full.startsWith(resolve(root) + sep)) throw badRequest('That state is not set up correctly.');
  return full;
}

export interface StateFiles {
  catalogPath: string;
  glossaryPath: string;
  tilesDir: string;
  /** A private state whose catalogue and glossary also carry every Victorian layer (privateStates.ts). */
  withVictoria?: boolean;
}

type StatesConfig = Pick<Config, 'catalogPath' | 'tilesDir'> & { localDataDir?: string };

/**
 * Where a state's catalogue, glossary and tiles are. Victoria (or no state given): the configured paths as before.
 * A private state (privateStates.ts) only for a request from this computer (`local`); otherwise it is not known.
 */
export async function stateFiles(config: StatesConfig, state: string | null, local = false): Promise<StateFiles> {
  const dir = dirname(config.catalogPath);
  if (!state || state === DEFAULT_STATE) return { catalogPath: config.catalogPath, glossaryPath: join(dir, 'glossary.json'), tilesDir: config.tilesDir };
  const states = await readStates(config.catalogPath);
  const entry = states.find((s) => s.id === state);
  if (!entry) {
    const mine = local ? (await readPrivateStates(config, states.map((s) => s.id))).find((s) => s.id === state) : undefined;
    if (mine) return { catalogPath: mine.catalogPath, glossaryPath: mine.glossaryPath, tilesDir: mine.tilesDir, ...(mine.withVictoria ? { withVictoria: true } : {}) };
    throw badRequest('That state is not known.');
  }
  return {
    catalogPath: inside(dir, entry.catalog),
    glossaryPath: inside(dir, entry.glossary),
    tilesDir: entry.tiles ? inside(config.tilesDir, entry.tiles) : config.tilesDir,
  };
}

export interface PickerState {
  id: string;
  name: string;
  installed: boolean;
  /** A private state (privateStates.ts): only ever in the answer to this computer, with what the card needs. */
  private?: true;
  info?: Record<string, unknown>;
}

/**
 * The list for the start page: every state, and whether its layers are on this computer. Private states follow,
 * for a request from this computer only (`local`) and only when their file exists.
 */
export async function statesForPicker(config: StatesConfig, local = false): Promise<{ states: PickerState[] }> {
  const states = await readStates(config.catalogPath);
  const out: PickerState[] = [];
  for (const s of states) {
    let installed = false;
    try {
      const files = await stateFiles(config, s.id);
      installed = existsSync(files.catalogPath);
    } catch {
      installed = false;
    }
    out.push({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id, installed });
  }
  if (local) {
    for (const p of await readPrivateStates(config, states.map((s) => s.id))) {
      const info = privateStateInfo(p);
      out.push({ id: p.id, name: info.name as string, installed: existsSync(p.catalogPath), private: true, info });
    }
  }
  return { states: out };
}

/** The state an AOI (or saved view) belongs to: missing = Victoria (every AOI made before 3 Dec 2026). */
export const stateOf = (item: { state?: unknown }): string => (typeof item.state === 'string' && item.state ? item.state : DEFAULT_STATE);
