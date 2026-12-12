// Which state the page shows (owner, 3 Dec 2026: "the first page you see for the app will now be which state you want
// to look at"). The list comes from catalog/states.json (built into the app). The state is chosen once per page load,
// before the store starts, so every part of the app reads it as a fixed value; switching state reloads the page.
//   - the address bar carries it (#state=qld), so a reload or a copied link keeps it;
//   - an AOI link (#aoi=…) without a state is Victorian (every link made before 3 Dec 2026);
//   - otherwise this browser's last choice; with none, the start page asks.
// Victoria keeps the browser storage it always had; another state's view and place get their own keys.
import { isVictoriaOnlyRule } from '@webgis/geometry/rules';
import statesFile from '../../../../catalog/states.json';

export type StateId = string;

export interface StateInfo {
  id: StateId;
  name: string;
  short: string;
  blurb: string;
  /** Fit-to-state box: [[west, south], [east, north]]. */
  bounds: [[number, number], [number, number]];
  centre: [number, number];
  defaultCrs: string;
  /** Tiles sub-folder ('' = the tiles folder itself). */
  tiles: string;
  /** The AOI sections offered: 'all', or a list (empty = none yet). Others show greyed: "Not available for … yet". */
  sections: 'all' | string[];
  /**
   * Whether the land rules that need Victorian data (@webgis/geometry/rules VICTORIA_ONLY_RULES) apply. False for a
   * state that has AOIs but not that data (Queensland): those rules are off there. Default true.
   */
  victorianRules?: boolean;
  /**
   * Of those rules, the ones this state has its own data for (land-rules-<state>.sqlite, Queensland 7 Dec 2026): they
   * work as in Victoria. The others stay off.
   */
  stateRules?: string[];
  /** Per rule, plain words on how this state's data differs from Victoria's (shown under the rule in Turbines). */
  ruleNotes?: Record<string, string>;
  /**
   * Lots flagged 'reserve' in the property tiles cannot be chosen for AOIs (Queensland, owner 7 Dec 2026); the editor
   * says so in an About line. The rule itself follows the flag in any state (editor/reserves.ts, server layoutPieces.ts).
   */
  reservesNotSelectable?: boolean;
  /** When the owner OK'd Victoria's values for this state's AOIs (e.g. '7 Dec 2026'); absent = still to confirm. */
  victorianValuesOk?: string;
  /** Plain words shown where a state's AOIs use values copied from Victoria (setbacks, wind, turbine). */
  provisionalNote?: string;
  /** AOIs can be listed, opened and created. */
  aois: boolean;
  /** What All AOIs says when `aois` is false (default: "AOIs for <state> are coming…"). */
  aoisNote?: string;
  /** The address search (Vicmap Address) applies. */
  addressSearch: boolean;
  /** A live place search (qld/qldServices.ts): the state's own locator, shown in the same box as the address search. */
  locator?: 'qld';
  /** Basemap ids offered (map/basemaps.ts). */
  basemaps: string[];
  /** A small outline for the start page: an SVG path in a 100 x 100 box. */
  outline: string;
  /** A private state (server privateStates.ts): on this computer only, added at start-up from /api/states. */
  private?: boolean;
  /** URL folder of a private state's tiles (/private-tiles/<id>/), instead of /tiles/<tiles>/. */
  tilesUrl?: string;
  /** The layers the home map turns on (default: view.ts HOME_LAYERS, the grid and energy layers). */
  homeLayers?: string[];
}

const PUBLIC_STATES: readonly StateInfo[] = (statesFile as unknown as { states: StateInfo[] }).states;
/** Every state: those built into the app, then any private ones this computer's server added (registerStates). */
export const STATES: StateInfo[] = [...PUBLIC_STATES];

const isBox = (b: unknown): boolean => Array.isArray(b) && b.length === 2 && b.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number'));

/**
 * Adds private states (the server's /api/states `info`). A malformed entry, or one that would replace a state built
 * into the app, is skipped; returns how many were added. AOIs are on only when the server says so (its own store).
 */
export function registerStates(extra: readonly unknown[]): number {
  let added = 0;
  for (const raw of extra) {
    const s = raw as Partial<StateInfo> | null;
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[a-z]{2,4}$/.test(s.id) || typeof s.name !== 'string') continue;
    if (STATES.some((o) => o.id === s.id) || !isBox(s.bounds) || !Array.isArray(s.centre)) continue;
    STATES.push({
      short: s.name,
      blurb: '',
      defaultCrs: 'EPSG:7855',
      tiles: '',
      sections: [],
      addressSearch: false,
      basemaps: stateById(DEFAULT_STATE)?.basemaps ?? [],
      outline: '',
      ...s,
      // AOIs only when the server gave the state its own AOI store (server privateStates.ts).
      aois: s.aois === true,
      private: true,
    } as StateInfo);
    added++;
  }
  return added;
}
export const DEFAULT_STATE: StateId = 'vic';
export const STATE_KEY = 'webgis.state';
/** Address-bar word that opens the start page whatever was chosen before ("All states" in the state menu). */
export const PICK_STATE = 'pick-state';

export const stateById = (id: string | null | undefined): StateInfo | undefined => STATES.find((s) => s.id === id);

/** `state=` in the address bar's hash (only a known state), or null. */
export function hashState(hash: string): StateId | null {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('state');
  return id && stateById(id) ? id : null;
}

const isAoiLink = (hash: string): boolean => /(^#?|&)aoi=/.test(hash);

/** The state to open, or null for the start page. */
export function startState(hash: string, remembered: string | null): StateId | null {
  if (new URLSearchParams(hash.replace(/^#/, '')).has(PICK_STATE)) return null;
  const fromHash = hashState(hash);
  if (fromHash) return fromHash;
  if (isAoiLink(hash)) return DEFAULT_STATE;
  return stateById(remembered) ? remembered : null;
}

type Reader = Pick<Storage, 'getItem'> | null;
type Writer = Pick<Storage, 'setItem'> | null;
const browserStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** This browser's last choice (null when none or storage is blocked). */
export function rememberedState(store: Reader = browserStorage()): StateId | null {
  try {
    const id = store?.getItem(STATE_KEY) ?? null;
    return stateById(id) ? id : null;
  } catch {
    return null;
  }
}

export function rememberState(id: StateId, store: Writer = browserStorage()): void {
  try {
    store?.setItem(STATE_KEY, id);
  } catch {
    // storage blocked or full: the choice is simply not remembered
  }
}

let current: StateInfo = stateById(DEFAULT_STATE) ?? STATES[0]!;

/** The state this page shows (Victoria until the start chooses another; tests see Victoria). */
export const currentState = (): StateInfo => current;
export const isVictoria = (): boolean => current.id === DEFAULT_STATE;

/** Why a section is greyed in this state. */
export const sectionNotOfferedWhy = (state: StateInfo = current): string =>
  `Not available for ${state.name} yet: this section needs data the app only has for Victoria.`;
/** Whether this state's AOIs use the land rules built on Victorian data (false for Queensland). */
export const usesVictorianRules = (state: StateInfo = current): boolean => state.victorianRules !== false;
/**
 * What this state's AOIs may use of the Victoria-only rules (@webgis/geometry/rules RuleData): every rule, or the ones
 * the state has its own data for.
 */
export const ruleDataHere = (state: StateInfo = current): true | readonly string[] => (usesVictorianRules(state) ? true : (state.stateRules ?? []));
/** Whether a rule can be used in this state (every rule in Victoria; elsewhere the general ones and the state's own). */
export const ruleUsableHere = (key: string, state: StateInfo = current): boolean => {
  const data = ruleDataHere(state);
  return data === true || !isVictoriaOnlyRule(key) || data.includes(key);
};
/** How this state's data for a rule differs from Victoria's, in plain words (none in Victoria). */
export const ruleNoteHere = (key: string, state: StateInfo = current): string | undefined => state.ruleNotes?.[key];

export function setCurrentState(id: StateId): StateInfo {
  current = stateById(id) ?? current;
  return current;
}

/** A browser-storage key for this state: Victoria keeps the key it always had; others get `<key>.<state>`. */
export const stateKey = (key: string, state: StateInfo = current): string => (state.id === DEFAULT_STATE ? key : `${key}.${state.id}`);

/** An API path for this state: unchanged for Victoria, `?state=qld` (or `&state=qld`) otherwise. */
export function withState(path: string, state: StateInfo = current): string {
  if (state.id === DEFAULT_STATE) return path;
  return `${path}${path.includes('?') ? '&' : '?'}state=${encodeURIComponent(state.id)}`;
}

/** The URL folder of this state's tile files: /tiles/ for Victoria, /tiles/qld/ for Queensland, a private state's own. */
export const tilesBase = (state: StateInfo = current): string =>
  state.tilesUrl ? state.tilesUrl : `/tiles/${state.tiles ? `${state.tiles.replace(/^\/+|\/+$/g, '')}/` : ''}`;

/** The URL folder of one layer's tile file: a Victorian tile reused by another state (`base: 'vic'`) comes from /tiles/,
 *  another state's (`base: 'nsw'`) from /tiles/nsw/, a personal layer (`base: 'personal'`, this computer only) from
 *  /personal-tiles/. */
export const layerTilesBase = (source: { base?: string }, state: StateInfo = current): string =>
  source.base === 'vic'
    ? '/tiles/'
    : source.base === 'personal'
      ? '/personal-tiles/'
      : source.base && /^[a-z]{2,4}$/.test(source.base)
        ? `/tiles/${source.base}/`
        : tilesBase(state);

/**
 * The header every API call carries outside Victoria: the state the page has open. The server keeps a private
 * state's team data (slides, suggestions, change requests, views) in its own store by it (server privateStates.ts).
 */
export const stateHeaders = (state: StateInfo = current): Record<string, string> => (state.id === DEFAULT_STATE ? {} : { 'x-webgis-state': state.id });

/** Whether an AOI section is offered in this state. */
export const sectionOffered = (section: string, state: StateInfo = current): boolean => state.sections === 'all' || state.sections.includes(section);

/** The hash for a state's page: `#state=qld`. */
export const stateHash = (id: StateId): string => `#state=${encodeURIComponent(id)}`;

/** The hash to show once a state is open: an AOI link is left alone (it is read, then replaced); otherwise `state=`. */
export function hashFor(hash: string, id: StateId): string | null {
  if (isAoiLink(hash)) return null;
  return hashState(hash) === id ? null : stateHash(id);
}

/** Opens another state (or the start page with `PICK_STATE`): remembers it and reloads into it. */
export function goToState(id: StateId | typeof PICK_STATE): void {
  if (id !== PICK_STATE) rememberState(id);
  history.replaceState(null, '', window.location.pathname + window.location.search + (id === PICK_STATE ? `#${PICK_STATE}` : stateHash(id)));
  window.location.reload();
}
