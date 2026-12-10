// Access tracks in the exports: the saved plan of the turbine layout exported, as lines, entrances and crossings, and
// problems. With the company's limits nothing is written that their figures could be worked out from: only that they
// were used (@webgis/geometry/accessTrackPlans). Preliminary prospecting information only.
import { LIMIT_SET_WORDS, PROBLEM_HELP, REAL_TRACKS_NOTE, TRACK_GAPS, decodeLine, problemWords, trackAreas, trackFacts, trackLine, turbinesCode, type Position, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import type { ExportPart } from './aoiExport.ts';

type Turbine = { id: string; lon: number; lat: number };
const f = (name: string, words: string, type: 'C' | 'N', length: number) => ({ name, words, type, length });
const point = (at: Position) => ({ type: 'Point' as const, coordinates: at });
const list = (ids: readonly string[]): string => {
  const all = ids.join(', ');
  return all.length <= 254 ? all : `${all.slice(0, 250)}…`;
};

export function tracksPart(plan: TrackPlan | null, turbines: readonly Turbine[]): ExportPart {
  if (!plan) return { section: 'Access tracks', headline: ['No access tracks are planned for this turbine layout.'], layers: [] };
  const at = new Map(turbines.map((t) => [t.id, [t.lon, t.lat] as Position]));
  const moved = turbinesCode(turbines) !== plan.turbines;
  const areas = trackAreas(plan, null);
  return {
    section: 'Access tracks',
    headline: [
      ...(moved ? ['The turbines have moved since these tracks were planned.'] : []),
      ...trackFacts(plan, null)
        .filter((x) => areas || x.label !== 'Land cleared')
        .map((x) => `${x.label}: ${x.value}`),
      ...plan.gaps.map((g) => TRACK_GAPS[g]),
      `${LIMIT_SET_WORDS[plan.choices.limits]}.`,
      REAL_TRACKS_NOTE,
    ],
    layers: [
      {
        name: 'access_tracks', section: 'Access tracks', title: 'Access tracks (preliminary)', kind: 'line', color: '#ffd400',
        fields: [f('id', 'track id', 'C', 20), f('type', 'Main (two or more turbines) / To one turbine', 'C', 20), f('length_m', 'length, metres', 'N', 10), f('n_turbines', 'turbines that use it', 'N', 6), f('turbines', 'their ids', 'C', 254), f('creeks', 'creek crossings', 'N', 6), f('veg_m', 'metres in native vegetation', 'N', 10)],
        features: plan.tracks.flatMap((t) => {
          const line = trackLine(plan, t, at);
          return line.length < 2
            ? []
            : [{ geometry: { type: 'LineString' as const, coordinates: line }, values: { id: t.id, type: t.main ? 'Main' : 'To one turbine', length_m: t.lengthM, n_turbines: t.turbines.length, turbines: list(t.turbines), creeks: t.creeks ?? 0, veg_m: t.vegetationM ?? 0 } }];
        }),
      },
      {
        name: 'track_entrances', section: 'Access tracks', title: 'Entrances and crossings of the access tracks', kind: 'point', color: '#2b8a3e',
        fields: [f('id', 'id', 'C', 20), f('type', 'Entrance / Straight across a road / Creek crossing', 'C', 30), f('placed', 'Yes: placed by hand', 'C', 3), f('n_turbines', 'turbines that use it', 'N', 6), f('turbines', 'their ids', 'C', 254)],
        features: [
          ...plan.entrances.map((e) => ({ geometry: point(e.at), values: { id: e.id, type: e.crossing ? 'Straight across a road' : 'Entrance', placed: e.placed ? 'Yes' : 'No', n_turbines: e.turbines.length, turbines: list(e.turbines) } })),
          ...decodeLine(plan.creeks).map((p, i) => ({ geometry: point(p), values: { id: `C${i + 1}`, type: 'Creek crossing', placed: 'No', n_turbines: '', turbines: '' } })),
        ],
      },
      {
        name: 'track_problems', section: 'Access tracks', title: 'Problems on the access tracks', kind: 'point', color: '#e03131',
        fields: [f('problem', 'what is wrong', 'C', 120), f('note', 'what it means', 'C', 254)],
        features: [
          ...plan.notReached.flatMap((t) => (at.has(t.id) ? [{ geometry: point(at.get(t.id)!), values: { problem: `${t.id} has no track`, note: t.why } }] : [])),
          ...plan.problems.flatMap((p) => (p.at ? [{ geometry: point(p.at), values: { problem: problemWords(p), note: PROBLEM_HELP[p.kind] } }] : [])),
        ],
      },
    ],
  };
}
