// AOIs that are real ACCIONA projects (owner, 10 Dec 2026: "I want the turbines from renew map to be the turbines that
// are shown on my map and I want it to be clear to everyone that these are existing acciona developments").
// aoi.json only holds a link ({ source, id, name, company }); the project's status, size and turbines are always read
// from this computer's RenewMap file (tools/build_acciona_projects.py -> GET /api/acciona-projects), never stored with
// the AOI. Pure: the browser (panel, map, lists) and the server (exports) use the same words and the same turbines.
// Preliminary prospecting information only.
import { BoundaryIndex } from './dwellings.ts';
import { toMga, type MultiPolygon, type Polygon } from './land.ts';
import { distancesToAoi, type RefFeature } from './reference.ts';
import { DEFAULT_TURBINE, type StoredTurbine, type TurbineModel } from './turbines.ts';

/** The link in aoi.json (`project`); who and when are added by the server. */
export interface ProjectLink {
  source: 'renewmap';
  id: string;
  /** As RenewMap had it when linked: shown when this computer has no RenewMap file. */
  name: string;
  company: 'ACCIONA';
  at?: string;
  by?: string;
  byName?: string;
}

/** One kind of turbine in a project; a list holds every value RenewMap gives (a mixed farm: [82, 77]). */
export interface ProjectMachine {
  mw: number[];
  oem: string;
  model: string;
  hubM: number[];
  rotorM: number[];
  tipM: number[];
}

export interface AccionaProject {
  id: string;
  name: string;
  state: string;
  technology: string;
  status: string;
  approval: string;
  sizeMw: number | null;
  /** How many turbines RenewMap's project record says (can differ from the points it maps). */
  turbinesListed: number | null;
  developer: string;
  owner: string;
  point: [number, number] | null;
  machines: ProjectMachine[];
  /** [lon, lat, index in `machines`]. */
  turbines: [number, number, number][];
}

/** GET /api/acciona-projects; `available` false when this computer does not have the file. */
export interface AccionaFile {
  available: boolean;
  /** The day RenewMap was downloaded, "2026-12-07". */
  date: string | null;
  projects: AccionaProject[];
}

export const NO_ACCIONA_FILE: AccionaFile = { available: false, date: null, projects: [] };

/** The link as sent or stored; null when it cannot be read (an AOI then behaves as if it had none). */
export function readProjectLink(raw: unknown): ProjectLink | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.source !== 'renewmap' || r.company !== 'ACCIONA') return null;
  if (typeof r.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(r.id)) return null;
  const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) return null;
  const text = (k: 'at' | 'by' | 'byName'): Partial<ProjectLink> => (typeof r[k] === 'string' && r[k] ? { [k]: r[k] as string } : {});
  return { source: 'renewmap', id: r.id, name, company: 'ACCIONA', ...text('at'), ...text('by'), ...text('byName') };
}

export const linkOf = (p: Pick<AccionaProject, 'id' | 'name'>): ProjectLink => ({ source: 'renewmap', id: p.id, name: p.name, company: 'ACCIONA' });
export const projectFor = (file: AccionaFile | null, link: Pick<ProjectLink, 'id'> | null | undefined): AccionaProject | null =>
  (link && file?.projects.find((p) => p.id === link.id)) || null;

// ---------------------------------------------------------------------------------------------
// Words.
// ---------------------------------------------------------------------------------------------
export type ProjectKind = 'wind' | 'solar' | 'battery' | 'other';

export function projectKind(technology: string): ProjectKind {
  const t = technology.toLowerCase();
  return t.includes('wind') ? 'wind' : t.includes('solar') ? 'solar' : t.includes('battery') || t.includes('bess') ? 'battery' : 'other';
}
const NOUN: Record<ProjectKind, string> = { wind: 'wind farm', solar: 'solar farm', battery: 'battery', other: 'project' };
export const kindNoun = (technology: string): string => NOUN[projectKind(technology)];

/** existing: running. building: built or commissioned now. planned: not built. ended: abandoned or taken down. */
export type ProjectTone = 'existing' | 'building' | 'planned' | 'ended' | 'unknown';

/**
 * The badge everyone sees, from the status in today's data. Only a running project is called existing; an unbuilt one
 * says so. `project` null: this computer's RenewMap file does not say (missing, or the project is not in it).
 */
export function projectBadge(project: Pick<AccionaProject, 'status' | 'technology'> | null): { text: string; tone: ProjectTone } {
  if (!project) return { text: 'ACCIONA project · Status not known on this computer', tone: 'unknown' };
  const noun = kindNoun(project.technology);
  switch (project.status.trim().toLowerCase()) {
    case 'operating':
    case 'operational':
      return { text: `Existing ACCIONA ${noun} · Operating`, tone: 'existing' };
    case 'commissioning':
      return { text: `ACCIONA ${noun} · Being commissioned`, tone: 'building' };
    case 'construction':
      return { text: `ACCIONA ${noun} · Being built`, tone: 'building' };
    case 'development': {
      const kind = projectKind(project.technology);
      return { text: `ACCIONA ${kind === 'solar' || kind === 'battery' ? `${kind} ` : ''}development · Not built yet`, tone: 'planned' };
    }
    case 'abandoned':
      return { text: `ACCIONA ${noun} project · Abandoned, not built`.replace('project project', 'project'), tone: 'ended' };
    case 'decommissioned':
      return { text: `Former ACCIONA ${noun} · Decommissioned`, tone: 'ended' };
    default:
      return { text: `ACCIONA ${noun} · Status not known`, tone: 'unknown' };
  }
}

const n = (v: number): string => v.toLocaleString('en-AU', { maximumFractionDigits: 1 });
const list = (v: readonly number[]): string => v.map(n).join('/');

/** "3 MW · Nordex AW125 · 125 m rotor · 87.5 m hub", only what RenewMap has; '' when it has nothing. */
export function machineWords(m: ProjectMachine): string {
  return [
    m.mw.length ? `${list(m.mw)} MW` : '',
    [m.oem, m.model].filter(Boolean).join(' '),
    m.rotorM.length ? `${list(m.rotorM)} m rotor` : '',
    m.hubM.length ? `${list(m.hubM)} m hub` : '',
    m.tipM.length ? `${list(m.tipM)} m tip` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "RenewMap, 7 Dec 2026". */
export function sourceWords(date: string | null): string {
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return d ? `RenewMap, ${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}` : 'RenewMap';
}

// ---------------------------------------------------------------------------------------------
// The project's turbines as the AOI's layout.
// ---------------------------------------------------------------------------------------------
export const ACCIONA_LAYOUT_NAME = 'ACCIONA layout (RenewMap)';
/** Legend and slide words for its dots. */
export const ACCIONA_TURBINES_LABEL = 'ACCIONA turbines (RenewMap)';

export interface ProjectLayout {
  /** Every turbine of the project, inside the AOI or not. RenewMap has no turbine names: ids are "RM1", "RM2", …. */
  turbines: StoredTurbine[];
  inside: number;
  outside: number;
  /** The farm's MW: RenewMap's project size, else its turbines' ratings added up, else null. */
  mw: number | null;
  /** The machine drawn (the most common one); sizes RenewMap lacks come from `fallback`. */
  model: TurbineModel;
  /** False when RenewMap gives no rotor or no hub height, so the drawn size is the fallback's. */
  sizeKnown: boolean;
}

type LonLat = readonly number[];
function inBoundary(boundary: Polygon | MultiPolygon | null, points: readonly LonLat[]): boolean[] {
  if (!boundary) return points.map(() => false);
  const index = new BoundaryIndex(boundary);
  return points.map((p) => index.containsXY(...toMga(p[0]!, p[1]!)));
}

/** Null when RenewMap maps no turbines for it (a solar farm, a battery, or a wind farm without points). */
export function projectLayout(project: AccionaProject, boundary: Polygon | MultiPolygon | null, fallback: TurbineModel = DEFAULT_TURBINE): ProjectLayout | null {
  if (!project.turbines.length) return null;
  const inside = inBoundary(boundary, project.turbines).filter(Boolean).length;
  const count = new Map<number, number>();
  for (const t of project.turbines) count.set(t[2], (count.get(t[2]) ?? 0) + 1);
  const main = project.machines[[...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0]];
  const rotorM = main?.rotorM[0];
  const hubM = main?.hubM[0];
  // Often only the tip height is known: with the rotor drawn, the hub is put where the tip comes out right.
  const tipM = main?.tipM[0];
  const drawnRotor = rotorM ?? fallback.rotorM;
  const drawnHub = hubM ?? (tipM !== undefined && tipM > drawnRotor ? Math.round((tipM - drawnRotor / 2) * 10) / 10 : fallback.hubM);
  const rated = project.turbines.map((t) => project.machines[t[2]]?.mw[0]);
  const total = project.turbines.length;
  const mw = project.sizeMw ?? (rated.every((v) => v !== undefined) ? Math.round(rated.reduce((a, b) => a! + b!, 0)! * 10) / 10 : null);
  const ratingMw = main?.mw[0] ?? (mw !== null ? Math.round((mw / total) * 100) / 100 : fallback.ratingMw);
  return {
    turbines: project.turbines.map((t, i) => ({ id: `RM${i + 1}`, lon: t[0], lat: t[1], kept: false })),
    inside,
    outside: total - inside,
    mw,
    model: { model: [main?.oem, main?.model].filter(Boolean).join(' ') || 'Model not in RenewMap', ratingMw, rotorM: drawnRotor, hubM: drawnHub, spacing: null, minM: fallback.minM },
    sizeKnown: rotorM !== undefined && hubM !== undefined,
  };
}

/** The machine of turbine "RM<n>". */
export const machineOf = (project: AccionaProject, turbineId: string): ProjectMachine | null => {
  const t = project.turbines[Number(/^RM(\d+)$/.exec(turbineId)?.[1] ?? 0) - 1];
  return (t && project.machines[t[2]]) || null;
};

/** "148 inside, 13 outside the AOI outline"; "all 44 inside the AOI outline". */
export const insideWords = (l: Pick<ProjectLayout, 'inside' | 'outside'>): string =>
  l.outside === 0 ? `all ${n(l.inside)} inside the AOI outline` : `${n(l.inside)} inside, ${n(l.outside)} outside the AOI outline`;

// ---------------------------------------------------------------------------------------------
// Which project to offer.
// ---------------------------------------------------------------------------------------------
/** Projects this near the AOI are listed first. */
export const PROJECT_NEAR_M = 20_000;

export interface ProjectOffer {
  project: AccionaProject;
  /** Turbines inside the AOI. */
  inside: number;
  /** About how many metres from the AOI to the project's nearest turbine or its point; null when further than PROJECT_NEAR_M. */
  m: number | null;
}

/** Every project, those in or near the AOI first (most turbines inside, then nearest), the rest by name. */
export function projectOffers(boundary: Polygon | MultiPolygon | null, projects: readonly AccionaProject[]): ProjectOffer[] {
  const index = boundary && new BoundaryIndex(boundary);
  // Measuring to a detailed outline is slow (5 s for a 67,000 ha AOI and every project, 10 Dec 2026), so the outline's
  // box in degrees decides which projects are near at all, and which of a project's points are worth measuring.
  const corners = boundary ? (boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates).flatMap((p) => p[0] ?? []) : [];
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of corners) [w, s, e, n] = [Math.min(w, c[0]!), Math.min(s, c[1]!), Math.max(e, c[0]!), Math.max(n, c[1]!)];
  const k = Math.cos((s * Math.PI) / 180);
  const fromBox = (p: LonLat): number => 111_000 * Math.hypot(Math.max(w - p[0]!, 0, p[0]! - e) * k, Math.max(s - p[1]!, 0, p[1]! - n));
  const offers = projects.map((project): ProjectOffer => {
    const far: ProjectOffer = { project, inside: 0, m: null };
    if (!boundary || !index) return far;
    const points = [...project.turbines, ...(project.point ? [project.point] : [])].map((p) => ({ p, d: fromBox(p) })).sort((a, b) => a.d - b.d);
    if (!points.length || points[0]!.d > PROJECT_NEAR_M * 1.1) return far;
    const holds = (p: LonLat): boolean => index.containsXY(...toMga(p[0]!, p[1]!));
    const inside = project.turbines.filter(holds).length;
    if (inside || points.some((x) => x.d === 0 && holds(x.p))) return { project, inside, m: 0 };
    const m = Math.min(...distancesToAoi(boundary, points.slice(0, 3).map(({ p }) => ({ id: '', g: { type: 'Point', coordinates: [p[0], p[1]] }, a: {} }) as unknown as RefFeature)));
    return { project, inside, m: m <= PROJECT_NEAR_M ? Math.round(m) : null };
  });
  return offers.sort((a, b) => b.inside - a.inside || (a.m ?? PROJECT_NEAR_M * 2) - (b.m ?? PROJECT_NEAR_M * 2) || a.project.name.localeCompare(b.project.name, 'en-AU'));
}

/**
 * The project an unlinked AOI clearly holds: more than half of its turbines are inside; or, for a Solar or Battery
 * AOI, the location of a project of that kind is inside. Never an abandoned one. Only ever a suggestion.
 */
export function suggestedProject(offers: readonly ProjectOffer[], primary: 'wind' | 'solar' | 'battery' = 'wind'): ProjectOffer | null {
  const live = offers.filter((o) => projectBadge(o.project).tone !== 'ended');
  const farm = live.find((o) => o.inside > 0 && o.inside > o.project.turbines.length / 2);
  if (farm) return farm;
  return primary === 'wind' ? null : (live.find((o) => o.m === 0 && projectKind(o.project.technology) === primary) ?? null);
}
