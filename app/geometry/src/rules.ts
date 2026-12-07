// Land rules (docs/aoi-model.md, "Turbines and available land contract"): which rules cut the land available for
// turbines, their defaults, their plain-words labels, and the reader for `settings.rules` in a version file.
// No dependencies at all, so the browser's main thread, the worker and the server can all load it cheaply.
// Preliminary prospecting information only.

/** Every rule, in the order the roll-up lists them. */
export const LAND_RULE_KEYS = [
  'dwellings',
  'wetlands',
  'watercourses',
  'transmission',
  'roads',
  'airports',
  'planning',
  'vegetation',
  'telecom',
  'heritage',
  'edge',
  'keepOuts',
  'existingTurbines',
  'terrain',
  'brolgaGoldenPlains',
  'brolgaWillatook',
  'brolgaFlocking',
] as const;
export type LandRuleKey = (typeof LAND_RULE_KEYS)[number];

/** Rules whose source shapes come from the land rules index (GET /api/land-rules/:key). */
export const INDEXED_RULE_KEYS = ['wetlands', 'watercourses', 'transmission', 'roads', 'airports', 'planning', 'vegetation', 'telecom', 'heritage', 'brolgaGoldenPlains', 'brolgaWillatook', 'brolgaFlocking'] as const;
export type IndexedRuleKey = (typeof INDEXED_RULE_KEYS)[number];

/**
 * Rules built on a reference section's layers (spec 05: "Keeps turbines out: off - turn on"), off by default. Their
 * shapes are read from the layers' source GeoPackages (GET /api/reference/:layerId), not from the land rules index,
 * and only near the AOI. When on, they keep turbines out of the categories listed in `categories` (the categories
 * shown when the rule was switched on), plus the distance.
 */
export const CATEGORY_RULE_KEYS = ['planning', 'vegetation', 'telecom', 'heritage'] as const;
export type CategoryRuleKey = (typeof CATEGORY_RULE_KEYS)[number];
export const isCategoryRule = (key: string): key is CategoryRuleKey => (CATEGORY_RULE_KEYS as readonly string[]).includes(key);

/** Each category rule's layers (catalogue ids) and, for a layer with categories, the attribute that names them. */
export const CATEGORY_RULE_LAYERS: Record<CategoryRuleKey, readonly { layerId: string; field?: string }[]> = {
  planning: [{ layerId: 'planning-overlays', field: 'overlay_prefix' }],
  vegetation: [{ layerId: 'native-vegetation', field: 'status' }],
  telecom: [{ layerId: 'telecom-buffer' }],
  heritage: [{ layerId: 'heritage-register' }, { layerId: 'heritage-inventory' }, { layerId: 'cultural-heritage-sensitivity' }],
};

/**
 * Other states' category layers (Queensland, 7 Dec 2026). Their shapes come from the state's own land rules index
 * (land-rules-qld.sqlite, GET /api/land-rules/:key), each row naming its layer in `a.layer`, not from the reference
 * layers above, which are Victorian. Used to name a feature's category; Victoria's list above is what is fetched.
 */
export const STATE_CATEGORY_RULE_LAYERS: Record<string, Partial<Record<CategoryRuleKey, readonly { layerId: string; field?: string }[]>>> = {
  qld: {
    // Remnant regional ecosystems by biodiversity status (Endangered, Of concern, No concern at present).
    vegetation: [{ layerId: 'qld-regional-ecosystems', field: 'status' }],
    heritage: [{ layerId: 'qld-heritage-register' }],
  },
};

/** A category layer's definition, Victorian or another state's. */
function categoryLayer(key: CategoryRuleKey, layerId: string): { layerId: string; field?: string } | undefined {
  return (
    CATEGORY_RULE_LAYERS[key].find((l) => l.layerId === layerId) ??
    Object.values(STATE_CATEGORY_RULE_LAYERS)
      .flatMap((s) => s[key] ?? [])
      .find((l) => l.layerId === layerId)
  );
}

/** At most this many categories are kept on a rule; each at most MAX_CATEGORY_CHARS long. */
export const MAX_RULE_CATEGORIES = 500;
export const MAX_CATEGORY_CHARS = 160;

/**
 * The category key of a reference feature for a category rule: "<layerId>:<value>" for a layer with categories,
 * "<layerId>" for one without. `layerId` is the feature's catalogue layer (its `a.layer`, or the part of its id
 * before ":").
 */
export function categoryKey(key: CategoryRuleKey, feature: { id: string; a?: Record<string, unknown> }): string | null {
  const layerId = typeof feature.a?.layer === 'string' ? feature.a.layer : feature.id.split(':')[0]!;
  const spec = categoryLayer(key, layerId);
  if (!spec) return null;
  if (!spec.field) return layerId;
  const v = feature.a?.[spec.field];
  return `${layerId}:${v === null || v === undefined ? '' : String(v)}`;
}

/** Whether a category rule keeps turbines out of a feature (no `categories` list: every category). */
export function ruleKeepsOut(key: CategoryRuleKey, setting: RuleSetting, feature: { id: string; a?: Record<string, unknown> }): boolean {
  const k = categoryKey(key, feature);
  if (k === null) return false;
  return !setting.categories || setting.categories.includes(k);
}

/** Reference shapes served from the same index (Brolga & wetlands section): shown, never cutting land. */
export const REFERENCE_SOURCE_KEYS = ['brolgaBreeding', 'brolgaSightings', 'substationOutlines'] as const;
export type ReferenceSourceKey = (typeof REFERENCE_SOURCE_KEYS)[number];
/** Every key GET /api/land-rules/:key answers. */
export const SOURCE_KEYS = [...INDEXED_RULE_KEYS, ...REFERENCE_SOURCE_KEYS] as const;
export type SourceKey = (typeof SOURCE_KEYS)[number];

/** Largest rule distance anyone may type (metres). */
export const MAX_RULE_M = 20_000;

export interface RuleSetting {
  on: boolean;
  /** Distance in metres, for the rules that have one (see RULE_INFO.hasDistance). */
  m?: number;
  /** Category rules only: the category keys (categoryKey) that keep turbines out; absent = all of them. */
  categories?: string[];
  /** Terrain rule only: steepest slope allowed (percent) and deepest valley allowed (metres below the ground around). */
  slopePct?: number;
  valleyM?: number;
  /**
   * Existing turbines' spacing only: each existing turbine's ellipse in its own rotor diameters, along and across the
   * AOI's wind (at least the AOI's minimum distance), and whether turbines being built count (operating ones always do).
   */
  alongD?: number;
  acrossD?: number;
  building?: boolean;
}
export type RuleSettings = Record<LandRuleKey, RuleSetting>;

export interface RuleInfo {
  /** Short name for the roll-up ("What limits the land"). */
  name: string;
  /** Whether the rule has its own distance (dwellings use the dwelling setbacks; areas are used as drawn). */
  hasDistance: boolean;
  defaultOn: boolean;
  defaultM: number;
  /** The section where the rule is set (spec 05 rule 7); the roll-up links there. */
  section: 'dwellings' | 'brolga-wetlands' | 'grid' | 'airports' | 'planning' | 'vegetation' | 'telecom' | 'heritage' | 'turbines';
  /**
   * Where the shapes come from: the dwelling rules, the land rules index, this AOI's version file, its boundary, or
   * the existing wind farms' turbines near it (RenewMap `wind-turbines`, existingTurbines.ts).
   */
  from: 'dwellings' | 'index' | 'version' | 'terrain' | 'boundary' | 'existing';
  /** Always applied, no switch offered (Brolga flocking areas: the handbook prohibits turbines inside them). */
  always?: boolean;
}

/**
 * The airports rule's default round buffer: 5,600 m, "5.6 km" (owner, 30 Nov 2026: "the new default should be
 * 5.5km", then "sorry 5.6"; was 5,000 m, briefly 3 nautical miles = 5,556 m). Saved AOIs keep the distance stored
 * with them.
 */
export const AIRPORT_DEFAULT_M = 5600;

export const RULE_INFO: Record<LandRuleKey, RuleInfo> = {
  dwellings: { name: 'Houses', hasDistance: false, defaultOn: true, defaultM: 0, section: 'dwellings', from: 'dwellings' },
  wetlands: { name: 'Wetlands', hasDistance: true, defaultOn: true, defaultM: 50, section: 'brolga-wetlands', from: 'index' },
  watercourses: { name: 'Watercourses', hasDistance: true, defaultOn: true, defaultM: 100, section: 'turbines', from: 'index' },
  transmission: { name: 'Transmission lines', hasDistance: true, defaultOn: true, defaultM: 300, section: 'grid', from: 'index' },
  roads: { name: 'Roads', hasDistance: true, defaultOn: true, defaultM: 200, section: 'turbines', from: 'index' },
  airports: { name: 'Airports', hasDistance: true, defaultOn: true, defaultM: AIRPORT_DEFAULT_M, section: 'airports', from: 'index' },
  planning: { name: 'Planning overlays', hasDistance: true, defaultOn: false, defaultM: 0, section: 'planning', from: 'index' },
  vegetation: { name: 'Native vegetation', hasDistance: true, defaultOn: false, defaultM: 0, section: 'vegetation', from: 'index' },
  telecom: { name: 'Telecommunications buffer', hasDistance: true, defaultOn: false, defaultM: 0, section: 'telecom', from: 'index' },
  heritage: { name: 'Cultural heritage', hasDistance: true, defaultOn: false, defaultM: 0, section: 'heritage', from: 'index' },
  edge: { name: 'Edge of the site', hasDistance: true, defaultOn: false, defaultM: 100, section: 'turbines', from: 'boundary' },
  keepOuts: { name: 'Keep-out areas', hasDistance: false, defaultOn: true, defaultM: 0, section: 'turbines', from: 'version' },
  // Owner, 30 Nov 2026: "the turbine ellipses should affect the available land constraint". On by default (saved AOIs
  // without the setting get it); listed only where existing turbines' ellipses reach the AOI.
  existingTurbines: { name: 'Existing turbines’ spacing', hasDistance: false, defaultOn: true, defaultM: 0, section: 'turbines', from: 'existing' },
  terrain: { name: 'Steep ground or valley', hasDistance: false, defaultOn: false, defaultM: 0, section: 'turbines', from: 'terrain' },
  // Owner, 30 Nov 2026: a turbine constraint that should apply by default, like the flocking areas (was off). Still
  // switchable; saved AOIs keep the on/off stored with them, and only saves without the setting get it.
  brolgaGoldenPlains: { name: 'Published Brolga areas (Golden Plains 2023)', hasDistance: false, defaultOn: true, defaultM: 0, section: 'brolga-wetlands', from: 'index' },
  brolgaWillatook: { name: 'Published Brolga areas (Willatook 2026)', hasDistance: false, defaultOn: false, defaultM: 0, section: 'brolga-wetlands', from: 'index' },
  brolgaFlocking: { name: 'Brolga flocking areas', hasDistance: false, defaultOn: true, defaultM: 0, section: 'brolga-wetlands', from: 'index', always: true },
};

/** "1,500 m" (en-AU grouping, whole metres). */
export const metres = (m: number): string => `${Math.round(m).toLocaleString('en-AU')} m`;

/** A buffer distance in words without rounding that changes it: "550 m", "1.25 km", "5 km" (km from 1 km up). */
export const distanceWords = (m: number): string => {
  const r = Math.round(m);
  return r < 1000 ? `${r.toLocaleString('en-AU')} m` : `${(r / 1000).toLocaleString('en-AU', { maximumFractionDigits: 3 })} km`;
};

// How far around the AOI two sections gather their data, from the AOI boundary (owner, 30 Nov 2026: "the area around
// the AOI that you retrieve data should be 5 km for native veg and 10 km for brolga"). One place for the browser and
// the server; the sections' words follow these (withinWords).
/** Native vegetation: communities read and summed on the AOI and within this distance of it. */
export const NATIVE_VEG_REACH_M = 5000;
/**
 * Brolga & wetlands: wetlands listed for checking, Brolga breeding records and sightings, flocking and published
 * Brolga areas, within this distance (wider than the handbook's 5 km assessment area; was 5 km until 30 Nov 2026).
 */
export const BROLGA_REACH_M = 10_000;
/** "within 5 km", "within 10 km". */
export const withinWords = (m: number): string => `within ${distanceWords(m)}`;

/**
 * Plain words for "why can't I put a turbine here": the rule and its distance. For houses, `m` is the setback of
 * the house that covers the point.
 */
export function ruleLabel(key: LandRuleKey | 'outside', m = 0): string {
  switch (key) {
    case 'outside':
      return 'Outside the AOI';
    case 'dwellings':
      return `Within ${metres(m)} of a house`;
    case 'wetlands':
      return m > 0 ? `Wetland setback (${metres(m)})` : 'Wetland';
    case 'watercourses':
      return `Within ${metres(m)} of a watercourse`;
    case 'transmission':
      return `Within ${metres(m)} of a transmission line`;
    case 'roads':
      return `Within ${metres(m)} of a road`;
    case 'airports':
      return `Within ${distanceWords(m)} of an airport`;
    case 'planning':
      return m > 0 ? `Within ${metres(m)} of a planning overlay` : 'Planning overlay';
    case 'vegetation':
      return m > 0 ? `Within ${metres(m)} of native vegetation` : 'Native vegetation';
    case 'telecom':
      return m > 0 ? `Within ${metres(m)} of the telecommunications buffer` : 'Telecommunications buffer';
    case 'heritage':
      return m > 0 ? `Within ${metres(m)} of a heritage place or sensitive area` : 'Heritage place or sensitive area';
    case 'edge':
      return `Within ${metres(m)} of the edge of the site`;
    case 'keepOuts':
      return 'Keep-out area';
    case 'existingTurbines':
      return 'Inside the spacing of an existing turbine';
    case 'terrain':
      return 'Steep ground or valley';
    case 'brolgaGoldenPlains':
      return 'Published Brolga area (Golden Plains 2023)';
    case 'brolgaWillatook':
      return 'Published Brolga area (Willatook 2026)';
    case 'brolgaFlocking':
      return 'Brolga flocking area';
  }
}

/** The default for every rule. */
export function defaultRules(): RuleSettings {
  const out = {} as RuleSettings;
  for (const key of LAND_RULE_KEYS) {
    const info = RULE_INFO[key];
    out[key] = info.hasDistance ? { on: info.defaultOn, m: info.defaultM } : { on: info.defaultOn };
  }
  out.terrain = { on: false, slopePct: TERRAIN_DEFAULTS.slopePct, valleyM: TERRAIN_DEFAULTS.valleyM };
  out.existingTurbines = { on: RULE_INFO.existingTurbines.defaultOn, ...EXISTING_SIZE_DEFAULTS };
  return out;
}

/**
 * Rules whose shapes come only from Victorian data: the land rules index (wetlands, watercourses, transmission, roads,
 * airports, Brolga areas), the Victorian reference layers (planning, vegetation, telecom, heritage) and the Victorian
 * elevations (terrain). In a state whose entry in catalog/states.json has `"victorianRules": false` (Queensland, 7 Dec
 * 2026) they are off and cannot be switched on, because there they would cut nothing and the free land would look
 * bigger than it is, except the ones the state lists in `"stateRules"`: those it has its own data for
 * (land-rules-qld.sqlite), which work as in Victoria. Houses, keep-out areas, the edge of the site and existing
 * turbines' spacing work everywhere.
 */
export const VICTORIA_ONLY_RULES: readonly LandRuleKey[] = [
  'wetlands',
  'watercourses',
  'transmission',
  'roads',
  'airports',
  'planning',
  'vegetation',
  'telecom',
  'heritage',
  'terrain',
  'brolgaGoldenPlains',
  'brolgaWillatook',
  'brolgaFlocking',
];
export const isVictoriaOnlyRule = (key: string): boolean => (VICTORIA_ONLY_RULES as readonly string[]).includes(key);

/** The Victoria-only rules a state has no data for (`withData`: its `"stateRules"` in catalog/states.json). */
export const rulesWithoutData = (withData: readonly string[] = []): LandRuleKey[] => VICTORIA_ONLY_RULES.filter((k) => !withData.includes(k));

/**
 * `rules` with every Victoria-only rule off (distances kept), for an AOI in a state without that data, except the
 * rules in `withData`, which the state has its own data for (kept as they are).
 */
export function withoutVictorianRules(rules: RuleSettings, withData: readonly string[] = []): RuleSettings {
  const out = { ...rules };
  for (const key of rulesWithoutData(withData)) out[key] = { ...rules[key], on: false };
  return out;
}

/**
 * The state rules version a version file's `settings.stateRulesVersion` carries once its rules were saved knowing the
 * state's own rule data (Queensland, 8 Dec 2026). A Queensland AOI saved before that (no stamp) had those rules
 * forced off; when read, the ones on by default (wetlands, watercourses, transmission, roads, airports) are switched on
 * (owner, 8 Dec 2026: "switch the rules on" for existing Queensland AOIs). A save that writes the rules stamps it, so a
 * later deliberate "off" stays off.
 */
export const STATE_RULES_VERSION = 1;

/** `rules` of an unstamped version in a state with its own data: that data's default-on rules switched on. */
export function withStateRulesOn(rules: RuleSettings, withData: readonly string[]): RuleSettings {
  const out = { ...rules };
  for (const key of VICTORIA_ONLY_RULES) if (withData.includes(key) && RULE_INFO[key].defaultOn) out[key] = { ...rules[key], on: true };
  return out;
}

/**
 * What a state's AOIs may use of the Victoria-only rules: `true` (Victoria, every rule) or the list of rules the state
 * has its own data for (an empty list: none of them).
 */
export type RuleData = true | readonly string[];

/** The rules a brand-new AOI starts with: the defaults, with turbines kept 100 m from the edge (owner, 24 Nov 2026). */
export const newAoiRules = (): RuleSettings => ({ ...defaultRules(), edge: { on: true, m: RULE_INFO.edge.defaultM } });

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const okM = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_RULE_M;

/**
 * `settings.rules` of a version file in the current form: every rule present, unknown keys dropped, a missing or
 * unreadable setting replaced by its default. A rule without a distance never carries `m`.
 */
export function normaliseRules(raw: unknown): RuleSettings {
  const out = defaultRules();
  if (!isObj(raw)) return out;
  for (const key of LAND_RULE_KEYS) {
    const v = raw[key];
    if (!isObj(v)) continue;
    const info = RULE_INFO[key];
    const on = info.always ? true : typeof v.on === 'boolean' ? v.on : info.defaultOn;
    out[key] = info.hasDistance ? { on, m: okM(v.m) ? v.m : info.defaultM } : { on };
    const cats = isCategoryRule(key) ? readCategories(v.categories) : undefined;
    if (cats) out[key].categories = cats;
    if (key === 'terrain') {
      out.terrain.slopePct = okIn(v.slopePct, TERRAIN_RANGES.slopePct) ? v.slopePct : TERRAIN_DEFAULTS.slopePct;
      out.terrain.valleyM = okIn(v.valleyM, TERRAIN_RANGES.valleyM) ? v.valleyM : TERRAIN_DEFAULTS.valleyM;
    }
    if (key === 'existingTurbines') {
      out.existingTurbines.alongD = okIn(v.alongD, EXISTING_SIZE_RANGES.alongD) ? snapD(v.alongD) : EXISTING_SIZE_DEFAULTS.alongD;
      out.existingTurbines.acrossD = okIn(v.acrossD, EXISTING_SIZE_RANGES.acrossD) ? snapD(v.acrossD) : EXISTING_SIZE_DEFAULTS.acrossD;
      out.existingTurbines.building = typeof v.building === 'boolean' ? v.building : EXISTING_SIZE_DEFAULTS.building;
    }
  }
  return out;
}

/**
 * Existing turbines' ellipse size (owner, 30 Nov 2026: "make the operating turbine ellipse size be editable as
 * well"): rotor diameters along and across the wind, the values anyone may type (steps of 0.5), and whether turbines
 * being built count.
 */
export const EXISTING_SIZE_DEFAULTS = { alongD: 8, acrossD: 3, building: true } as const;
export const EXISTING_SIZE_RANGES = { alongD: [1, 15] as [number, number], acrossD: [1, 10] as [number, number] };
export const EXISTING_SIZE_STEP = 0.5;
/** A diameter count to the nearest step (0.5). */
export const snapD = (v: number): number => Math.round(v / EXISTING_SIZE_STEP) * EXISTING_SIZE_STEP;
export interface ExistingSize {
  alongD: number;
  acrossD: number;
  building: boolean;
}
/** The existing turbines' ellipse size and stages (defaults where unset, as in saves from before it could be set). */
export const existingSize = (rules: RuleSettings | null | undefined): ExistingSize => {
  const r = rules?.existingTurbines;
  return {
    alongD: okIn(r?.alongD, EXISTING_SIZE_RANGES.alongD) ? r.alongD : EXISTING_SIZE_DEFAULTS.alongD,
    acrossD: okIn(r?.acrossD, EXISTING_SIZE_RANGES.acrossD) ? r.acrossD : EXISTING_SIZE_DEFAULTS.acrossD,
    building: typeof r?.building === 'boolean' ? r.building : EXISTING_SIZE_DEFAULTS.building,
  };
};

/** Terrain screening defaults (spec 03 "Optional terrain screening") and the values anyone may type. */
export const TERRAIN_DEFAULTS = { slopePct: 20, valleyM: 10 } as const;
export const TERRAIN_RANGES = { slopePct: [1, 100] as [number, number], valleyM: [1, 200] as [number, number] };
const okIn = (v: unknown, [lo, hi]: [number, number]): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** The terrain rule's two limits (defaults where unset). */
export const terrainLimits = (rules: RuleSettings): { slopePct: number; valleyM: number } => ({
  slopePct: rules.terrain?.slopePct ?? TERRAIN_DEFAULTS.slopePct,
  valleyM: rules.terrain?.valleyM ?? TERRAIN_DEFAULTS.valleyM,
});

/** A category list as stored (strings, no repeats, at most MAX_RULE_CATEGORIES), or undefined. */
export function readCategories(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = [...new Set(raw.filter((c): c is string => typeof c === 'string' && c.length <= MAX_CATEGORY_CHARS))];
  return out.slice(0, MAX_RULE_CATEGORIES);
}

/** A rule's distance in metres (0 for rules without one). */
export const ruleDistance = (rules: RuleSettings, key: LandRuleKey): number => (RULE_INFO[key].hasDistance ? (rules[key].m ?? RULE_INFO[key].defaultM) : 0);
