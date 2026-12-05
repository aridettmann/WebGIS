// Which state the page shows (owner, 3 Dec 2026: "the first page you see for the app will now be which state you want
// to look at"). The list comes from catalog/states.json (built into the app). The state is chosen once per page load,
// before the store starts, so every part of the app reads it as a fixed value; switching state reloads the page.
//   - the address bar carries it (#state=qld), so a reload or a copied link keeps it;
//   - an AOI link (#aoi=…) without a state is Victorian (every link made before 3 Dec 2026);
//   - otherwise this browser's last choice; with none, the start page asks.
// Victoria keeps the browser storage it always had; another state's view and place get their own keys.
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
  /** The AOI sections offered: 'all', or a list (empty = none yet). */
  sections: 'all' | string[];
  /** AOIs can be listed, opened and created. */
  aois: boolean;
  /** What All AOIs says when `aois` is false (default: "AOIs for <state> are coming…"). */
  aoisNote?: string;
  /** The address search (Vicmap Address) applies. */
  addressSearch: boolean;
  /** Basemap ids offered (map/basemaps.ts). */
  basemaps: string[];
  /** A small outline for the start page: an SVG path in a 100 x 100 box. */
  outline: string;
}

export const STATES: readonly StateInfo[] = (statesFile as unknown as { states: StateInfo[] }).states;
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

/** The URL folder of this state's tile files: /tiles/ for Victoria, /tiles/qld/ for Queensland. */
export const tilesBase = (state: StateInfo = current): string => `/tiles/${state.tiles ? `${state.tiles.replace(/^\/+|\/+$/g, '')}/` : ''}`;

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
