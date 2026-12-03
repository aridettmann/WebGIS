// The reference sections' answers in words (docs/spec/05-section-rethink.md): worked out for the open AOI from local
// data only (GET /api/reference/:layerId reads the layers' source GeoPackages near the AOI), when a section comes to
// the front, and kept for the session per AOI version. Airports also asks the map to frame the AOI and the nearest
// airport (the only section that moves the map). Preliminary prospecting information only.
import { create } from 'zustand';
import { ruleSourceBox, type MultiPolygon, type Polygon } from '@webgis/geometry/land';
import { nearestPoint } from '@webgis/geometry/grid';
import { AIRPORT_DEFAULT_M, NATIVE_VEG_REACH_M, withinWords } from '@webgis/geometry/rules';
import { areasOnAoi, type AreaRow, type CategorySpec } from './areas';
import { airportWords, faunaSpecies, faunaSummary, faunaWords, featuresMeeting, type FaunaSpeciesRow, areaList, distancesToAoi, haWords, nearbyProjects, placesWords, projectWords, rapWords, rezWords, type NearbyProject, type RefFeature } from '@webgis/geometry/reference';
import { api, ApiFailure, errorText } from '../api';
import { useFaunaPicks } from './faunaPicks';
import type { AoiSection } from '../dwellings/dwellingState';
import { focusOf, useStore, type OpenAoi } from '../state/store';

export type RefSection = 'airports' | 'birds' | 'vegetation' | 'telecom' | 'heritage' | 'planning' | 'regional';
export const REF_SECTIONS: readonly RefSection[] = ['airports', 'birds', 'vegetation', 'telecom', 'heritage', 'planning', 'regional'];
/** Birds & bats: records counted this far from the AOI. */
export const FAUNA_REACH_M = 5000;
export const isRefSection = (s: AoiSection | null | undefined): s is RefSection => !!s && (REF_SECTIONS as readonly string[]).includes(s);

export interface Answer {
  status: 'loading' | 'ready' | 'error';
  lines: string[];
  /** What the answer was worked out from (shown small under it). */
  note?: string;
  projects?: NearbyProject[];
  /** Birds & bats: each species recorded within reach. */
  species?: FaunaSpeciesRow[];
  /** Up to three key figures (big number, small label). */
  stats?: { value: string; label: string }[];
  /** Airports: the nearest airport and how far out it was looked for (the headline follows the AOI's distance). */
  nearestAirport?: { name: string; m: number } | null;
  searchedKm?: number;
}

/** The Airports headline with the AOI's airport distance now (the answer keeps the nearest airport, not the words). */
export function airportHeadline(answer: Answer, ringM: number): string | null {
  if (answer.status !== 'ready' || answer.searchedKm === undefined) return null;
  return airportWords(answer.nearestAirport ?? null, ringM, answer.searchedKm);
}

export const REGIONAL_KM = [10, 25, 50, 100] as const;
/** Regional context: the Renewable Energy Zones layer, looked for this far from the AOI. */
export const REZ_LAYER = 'rez-2026';
export const REZ_REACH_KM = 100;
/** Cultural heritage: Registered Aboriginal Party areas (Traditional Owners), the nearest other RAP looked for this far. */
export const RAP_LAYER = 'rap-boundaries';
export const RAP_REACH_KM = 50;
/** Heritage places counted "within 2 km". */
export const HERITAGE_NEAR_M = 2000;
/** Airports are looked for this far out, in steps. */
const AIRPORT_STEPS_KM = [25, 50, 100];

interface ReferenceState {
  /** `${aoiId}|${variationId}|${version}|${section}[|km]` -> answer. */
  answers: Record<string, Answer>;
  regionalKm: number;
  /** A map framing request (Airports): lon/lat box. */
  frame: { box: [number, number, number, number]; seq: number } | null;
}

export const useReference = create<ReferenceState>(() => ({ answers: {}, regionalKm: 50, frame: null }));

const boundaryOf = (open: OpenAoi | null): Polygon | MultiPolygon | null => (open?.version?.derived?.boundary as Polygon | MultiPolygon | undefined) ?? null;

/** Answers follow the AOI's boundary (a turbine or dwelling save keeps the same boundary object). */
const boundaryIds = new WeakMap<object, number>();
let nextBoundaryId = 1;
export function answerKey(open: OpenAoi | null, section: RefSection, km = useReference.getState().regionalKm): string | null {
  const boundary = boundaryOf(open);
  if (!open || !boundary) return null;
  let bid = boundaryIds.get(boundary);
  if (!bid) boundaryIds.set(boundary, (bid = nextBoundaryId++));
  return `${open.id}|${open.variationId}|${bid}|${section}${section === 'regional' ? `|${km}` : ''}`;
}

/** 'fauna' reads the bird and bat records index (GET /api/fauna); any other id a reference layer's source. */
const fetched = new Map<string, Promise<RefFeature[]>>();
/** Kept for the session (a few dozen reads), so the legend's amounts on the AOI use the very shapes the section read. */
export const fetchLayer = (layerId: string, box: [number, number, number, number]): Promise<RefFeature[]> => {
  const url = `${layerId === 'fauna' ? '/api/fauna' : `/api/reference/${layerId}`}?bbox=${box.map((v) => v.toFixed(5)).join(',')}`;
  let p = fetched.get(url);
  if (!p) {
    p = api<{ features: RefFeature[] }>(url).then((r) => r.features);
    p.catch(() => fetched.delete(url));
    fetched.set(url, p);
    if (fetched.size > 40) fetched.delete(fetched.keys().next().value!);
  }
  return p;
};

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Native vegetation's catalogue layer (its section and the legend's AOI amounts read it the same way). */
export const VEG_LAYER = 'native-vegetation';

/**
 * Native vegetation within NATIVE_VEG_REACH_M (5 km) of the AOI, one read the section and the legend share. Where
 * that is more than the server answers at once (a 20,000-shape cap; the biggest AOIs), the shapes on the AOI's own
 * box instead, with `around: false`.
 */
export async function readNativeVeg(boundary: Polygon | MultiPolygon, get = fetchLayer): Promise<{ features: RefFeature[]; around: boolean }> {
  try {
    return { features: await get(VEG_LAYER, ruleSourceBox(boundary, NATIVE_VEG_REACH_M)!), around: true };
  } catch (error) {
    if (!(error instanceof ApiFailure && error.status === 400)) throw error;
    return { features: await get(VEG_LAYER, ruleSourceBox(boundary, 0)!), around: false };
  }
}

/** Native vegetation rows ("status|EVC" -> ha): the endangered communities by name, and the rest by status. */
function vegParts(rows: readonly AreaRow[]): { named: AreaRow[]; ha: number; others: AreaRow[] } {
  const endangered = rows.filter((r) => r.category.startsWith('Endangered|'));
  const byStatus = new Map<string, number>();
  for (const r of rows) {
    const st = r.category.split('|')[0] || 'Unknown';
    if (st !== 'Endangered') byStatus.set(st, (byStatus.get(st) ?? 0) + r.ha);
  }
  return {
    named: endangered.map((r) => ({ category: r.category.split('|')[1] || 'Unnamed community', ha: r.ha })),
    ha: endangered.reduce((s, r) => s + r.ha, 0),
    others: [...byStatus].sort((a, b) => b[1] - a[1]).map(([category, h]) => ({ category, ha: h })),
  };
}

function boxAround(boundary: Polygon | MultiPolygon, extra?: [number, number]): [number, number, number, number] | null {
  const b = ruleSourceBox(boundary, 0);
  if (!b) return null;
  if (!extra) return b;
  return [Math.min(b[0], extra[0]), Math.min(b[1], extra[1]), Math.max(b[2], extra[0]), Math.max(b[3], extra[1])];
}

/** The answer for one section (exported for tests; the fetcher is injectable). */
export async function workOut(section: RefSection, boundary: Polygon | MultiPolygon, opts: { ringM: number; km: number }, get = fetchLayer): Promise<Answer & { airport?: [number, number] }> {
  const reach = (m: number): [number, number, number, number] => ruleSourceBox(boundary, m)!;
  switch (section) {
    case 'airports': {
      for (const km of AIRPORT_STEPS_KM) {
        const found = nearestPoint(boundary, await get('airports', reach(km * 1000)));
        if (found && found.m <= km * 1000) {
          const at = found.item.g.coordinates as [number, number];
          const nearest = { name: str(found.item.a?.name), m: found.m };
          return { status: 'ready', lines: [airportWords(nearest, opts.ringM, km)], nearestAirport: nearest, searchedKm: km, note: 'Airport locations (387); distance from the AOI boundary.', airport: at };
        }
      }
      return { status: 'ready', lines: [airportWords(null, opts.ringM, AIRPORT_STEPS_KM.at(-1)!)], nearestAirport: null, searchedKm: AIRPORT_STEPS_KM.at(-1)!, note: 'Airport locations (387).' };
    }
    case 'birds': {
      const records = await get('fauna', reach(FAUNA_REACH_M));
      const s = faunaSummary(boundary, records, FAUNA_REACH_M);
      const species = faunaSpecies(boundary, records, FAUNA_REACH_M);
      useFaunaPicks.setState((p) => ({ names: { ...p.names, ...Object.fromEntries(species.map((r) => [r.key, r.name])) } }));
      return {
        status: 'ready',
        species,
        stats: [
          { value: s.species.toLocaleString('en-AU'), label: 'species' },
          { value: s.within.toLocaleString('en-AU'), label: 'records' },
          { value: s.nearest ? (s.nearest.m === 0 ? 'inside' : s.nearest.m < 1000 ? `${Math.round(s.nearest.m)} m` : `${(s.nearest.m / 1000).toLocaleString('en-AU', { maximumFractionDigits: 1 })} km`) : '–', label: 'nearest' },
        ],
        lines: faunaWords(s, FAUNA_REACH_M),
        note: 'Victorian Biodiversity Atlas Fauna 25 / 100 records of the 46 Probable and 12 Precautionary Gipps 2024 concern species, Brolga removed, 1980 onwards; distance from the AOI boundary. A screening order, not a risk score.',
      };
    }
    case 'heritage': {
      const box = reach(HERITAGE_NEAR_M);
      // RAP areas: a computer without their source still gets the heritage places and sensitivity.
      const [register, inventory, sensitivity, rap] = await Promise.all([
        get('heritage-register', box),
        get('heritage-inventory', box),
        get('cultural-heritage-sensitivity', reach(0)),
        get(RAP_LAYER, reach(RAP_REACH_KM * 1000)).catch(() => null),
      ]);
      const places = [...register, ...inventory];
      const d = distancesToAoi(boundary, places);
      const inside = d.filter((m) => m === 0).length;
      const near = d.filter((m) => m > 0 && m <= HERITAGE_NEAR_M).length;
      const sens = (await areasOnAoi(boundary, sensitivity, { kind: 'all' }))[0]?.ha ?? 0;
      return {
        status: 'ready',
        lines: [
          placesWords(inside, near, HERITAGE_NEAR_M),
          sens > 0 ? `Cultural heritage sensitivity covers ${haWords(sens)} of the AOI` : 'No cultural heritage sensitivity area on the AOI',
          ...(rap ? rapWords(boundary, rap, RAP_REACH_KM) : []),
        ],
        note: `Heritage register and inventory places (390, 391) within 2 km, sensitivity areas (392) on the AOI; only shapes within that reach are read. Registered Aboriginal Party areas (First Peoples–State Relations, DataVic rap, 3 Dec 2026)${rap ? `, nearest other RAP within ${RAP_REACH_KM} km` : ' could not be read on this computer'}; distances from the AOI boundary.`,
      };
    }
    case 'planning': {
      const box = reach(0);
      const [overlays, zones] = await Promise.all([get('planning-overlays', box), get('planning-zones', box)]);
      const [o, z] = await Promise.all([
        areasOnAoi(boundary, overlays, { kind: 'fields', fields: ['overlay_code'], emptyIsNone: true }),
        areasOnAoi(boundary, zones, { kind: 'fields', fields: ['zone_code'], emptyIsNone: true }),
      ]);
      return {
        status: 'ready',
        lines: [o.length ? `Planning overlays on the AOI: ${areaList(o)}` : 'No planning overlays on the AOI', z.length ? `Zones: ${areaList(z)}` : 'No planning zone found on the AOI'],
        note: 'Planning overlays (464) and zones (462) on the AOI only.',
      };
    }
    case 'vegetation': {
      const { features: veg, around } = await readNativeVeg(boundary, get);
      const spec: CategorySpec = { kind: 'fields', fields: ['status', 'evc_name'], emptyIsNone: false };
      // The AOI's own sum reads only the shapes that can touch it; the 5 km sum all of them.
      const [rows, near] = await Promise.all([areasOnAoi(boundary, around ? featuresMeeting(veg, reach(0)) : veg, spec), around ? areasOnAoi(boundary, veg, spec, NATIVE_VEG_REACH_M) : Promise.resolve([])]);
      const on = vegParts(rows);
      const out = vegParts(near);
      const within = withinWords(NATIVE_VEG_REACH_M);
      return {
        status: 'ready',
        lines: [
          on.named.length ? `Endangered on the AOI: ${areaList(on.named)} — ${haWords(on.ha)} in all` : 'No endangered vegetation community on the AOI',
          ...(on.others.length ? [`Other mapped vegetation on the AOI: ${areaList(on.others)}`] : []),
          ...(!around
            ? [`Too much native vegetation ${within} of this AOI to read at once: the figures are for the AOI only`]
            : [
                out.named.length ? `Endangered ${within} of the AOI (AOI included): ${areaList(out.named)} — ${haWords(out.ha)} in all` : `No endangered vegetation community ${within} of the AOI`,
                ...(out.others.length ? [`Other mapped vegetation ${within}: ${areaList(out.others)}`] : []),
              ]),
        ],
        note: around
          ? `Native vegetation communities 2005 (415) on the AOI and ${within} of its boundary (the source is 2 GB; only shapes ${within} are read).`
          : 'Native vegetation communities 2005 (415) on the AOI only (the source is 2 GB; only shapes on the AOI are read).',
      };
    }
    case 'telecom': {
      const t = await get('telecom-buffer', reach(0));
      const ha = (await areasOnAoi(boundary, t, { kind: 'all' }))[0]?.ha ?? 0;
      return {
        status: 'ready',
        lines: [ha > 0 ? `${haWords(ha)} of the AOI is inside the telecommunications buffer` : 'None of the AOI is inside the telecommunications buffer'],
        note: 'The buffer is the ACMA distance raster (389) cells closer than 200 m to a telecom line, as the old map showed it; cells are about 90 × 110 m.',
      };
    }
    case 'regional': {
      // REZs are looked for 100 km out whatever the project radius (one read, kept for the session); a computer
      // without the REZ source still gets the projects.
      const [all, rez] = await Promise.all([get('energy-projects', reach(opts.km * 1000)), get(REZ_LAYER, reach(REZ_REACH_KM * 1000)).catch(() => null)]);
      const { list, counts } = nearbyProjects(boundary, all, opts.km);
      return {
        status: 'ready',
        lines: [projectWords(counts, opts.km), ...(rez ? [rezWords(boundary, rez, REZ_REACH_KM)] : [])],
        projects: list,
        note: `Wind, solar and battery project layouts (453); Renewable Energy Zones (VicGrid rez_2026, 492)${rez ? '' : ' could not be read on this computer'}; distances from the AOI boundary.`,
      };
    }
  }
}

const running = new Set<string>();

/** Works out the answer for the section in front, if it is a reference section and not known yet. */
export async function ensureAnswer(open: OpenAoi | null = useStore.getState().openAoi, section: AoiSection | null = focusOf(open)): Promise<void> {
  if (!isRefSection(section)) return;
  const boundary = boundaryOf(open);
  const key = answerKey(open, section);
  if (!boundary || !key || running.has(key)) return;
  const have = useReference.getState().answers[key];
  if (have && have.status !== 'error') {
    if (section === 'airports' && have.status === 'ready') frameAirport(boundary, key);
    return;
  }
  running.add(key);
  const set = (a: Answer): void => useReference.setState((s) => ({ answers: { ...s.answers, [key]: a } }));
  set({ status: 'loading', lines: ['Working it out…'] });
  try {
    const ringM = useStore.getState().turbines?.settings.rules.airports.m ?? AIRPORT_DEFAULT_M;
    const { airport, ...answer } = await workOut(section, boundary, { ringM, km: useReference.getState().regionalKm });
    airports.set(key, airport ?? null);
    set(answer);
    if (section === 'airports' && focusOf(useStore.getState().openAoi) === 'airports') frameAirport(boundary, key);
  } catch (error) {
    set({ status: 'error', lines: [`This could not be worked out: ${errorText(error)}`] });
  } finally {
    running.delete(key);
  }
}

const airports = new Map<string, [number, number] | null>();
let framedFor: string | null = null;

/** Opening Airports frames the AOI and the nearest airport (once per opening). */
function frameAirport(boundary: Polygon | MultiPolygon, key: string): void {
  if (framedFor === key) return;
  framedFor = key;
  const at = airports.get(key);
  const box = boxAround(boundary, at ?? undefined);
  if (box) useReference.setState((s) => ({ frame: { box, seq: (s.frame?.seq ?? 0) + 1 } }));
}

export const referenceActions = {
  setRegionalKm(km: number): void {
    useReference.setState({ regionalKm: km });
    void ensureAnswer();
  },
  retry(section: RefSection): void {
    const key = answerKey(useStore.getState().openAoi, section);
    if (key) useReference.setState((s) => ({ answers: Object.fromEntries(Object.entries(s.answers).filter(([k]) => k !== key)) }));
    void ensureAnswer();
  },
};

// The section in front changing (or the AOI's version) works out its answer; leaving Airports allows framing again.
useStore.subscribe((s, prev) => {
  if (s.openAoi === prev.openAoi) return;
  const f = focusOf(s.openAoi);
  if (f !== 'airports') framedFor = null;
  if (isRefSection(f) && (f !== focusOf(prev.openAoi) || boundaryOf(s.openAoi) !== boundaryOf(prev.openAoi))) void ensureAnswer(s.openAoi, f);
});
