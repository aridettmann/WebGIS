// What the route finder is given for the open AOI, gathered from what the app already reads: roads, creeks, wetlands,
// native vegetation, houses, keep-out areas, property edges and ground heights. A source this computer or state does
// not have is left out and named in `gaps`, so the plan still runs. No outside requests.
import type { MultiPolygon, Polygon } from 'geojson';
import type { AccessRoad, AccessTrackInput } from '@webgis/geometry/accessTracks';
import type { TrackGap } from '@webgis/geometry/accessTrackPlans';
import { ruleSourceBox, type RuleSourceFeature } from '@webgis/geometry/land';
import type { IndexedRuleKey } from '@webgis/geometry/rules';
import type { TerrainGrid } from '@webgis/geometry/terrain';
import { api } from '../api';
import { candidatesNear } from '../dwellings/dwellingActions';
import { computeEffective, readSetbacks } from '../dwellings/dwellingState';
import { isVictoria, ruleUsableHere } from '../state/states';
import type { OpenAoi } from '../state/store';
import { terrainGrid } from '../terrainGrid';
import { ruleSourceCache } from '../turbines/turbineActions';
import type { TurbineView } from '../turbines/turbineState';

type Gathered = Omit<AccessTrackInput, 'settings' | 'throughPoints' | 'entrances'>;

const heights = (text: string): Float32Array => Float32Array.from(new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer));

/** `tv`: the turbines as shown (shownView), so the read-only ACCIONA layout works too. */
export async function gatherInputs(open: OpenAoi, tv: TurbineView): Promise<{ input: Gathered; gaps: TrackGap[] } | null> {
  const boundary = open.version?.derived?.boundary as Polygon | MultiPolygon | undefined;
  if (!boundary) return null;
  const gaps: TrackGap[] = [];
  const near = (m: number): [number, number, number, number] => ruleSourceBox(boundary, m)!;
  const text = (b: readonly number[]): string => b.map((v) => v.toFixed(6)).join(',');
  /** A source that cannot be read is a gap, not a failure. */
  const or = async <T,>(gap: TrackGap, none: T, job: () => Promise<T>): Promise<T> => {
    try {
      return await job();
    } catch {
      gaps.push(gap);
      return none;
    }
  };
  const rule = (key: IndexedRuleKey, gap: TrackGap): Promise<RuleSourceFeature[]> =>
    or(gap, [], () => (ruleUsableHere(key) ? ruleSourceCache.get(key, near(50)) : Promise.reject(new Error(key))));

  const [roads, watercourses, wetlands, vegetation, houses, terrain] = await Promise.all([
    or<AccessRoad[]>('roads', [], async () => {
      const r = await api<{ roads: AccessRoad[]; classed: boolean }>(`/api/access-tracks/roads?bbox=${text(near(200))}`);
      if (!r.roads.length) throw new Error('none');
      if (!isVictoria()) gaps.push('main-roads');
      else if (!r.classed) gaps.push('road-classes');
      return r.roads;
    }),
    rule('watercourses', 'creeks'),
    rule('wetlands', 'wetlands'),
    isVictoria()
      ? or<RuleSourceFeature[]>('vegetation', [], async () => (await api<{ features: RuleSourceFeature[] }>(`/api/access-tracks/vegetation?bbox=${text(near(50))}`)).features)
      : rule('vegetation', 'vegetation'),
    or<{ lon: number; lat: number }[]>('houses', [], async () =>
      computeEffective(boundary, await candidatesNear(boundary), open.version?.dwellings ?? [], readSetbacks(open.version?.settings?.setbacks))
        .filter((d) => d.radiusM > 0)
        .map((d) => ({ lon: d.lon, lat: d.lat })),
    ),
    or<TerrainGrid | null>('ground', null, async () => {
      const r = await terrainGrid(boundary);
      return { id: r.id, x0: r.x0, y0: r.y0, step: r.step, cols: r.cols, rows: r.rows, z: heights(r.z) };
    }),
  ]);
  return {
    gaps,
    input: {
      boundary,
      turbines: tv.turbines.map((t) => ({ id: t.id, lon: t.lon, lat: t.lat })),
      roads,
      watercourses,
      wetlands,
      vegetation: vegetation.map((v) => ({ g: v.g })),
      houses,
      keepOuts: tv.keepOuts,
      properties: (open.land?.features ?? []).map((f) => ({ id: String(f.id ?? f.properties?.pfi ?? ''), geometry: f.geometry as Polygon | MultiPolygon })),
      terrain,
    },
  };
}
