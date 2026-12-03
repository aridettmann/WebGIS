// Checks what the browser sends when saving the Grid section: proposed substations, connection routes, the route
// distance for house counts, and the transmission rule (docs/aoi-model.md, "Grid (as built)"). 422 with the
// offending ids, in plain English.
import { MAX_NAME, MAX_ROUTES, MAX_ROUTE_POINTS, MAX_SUBSTATIONS, type ConnectionRoute, type ProposedSubstation } from '@webgis/geometry/grid';
import { CUSTOM_MAX_M, CUSTOM_MIN_M, LAYOUT_OPTION_IDS, okCustomSize, type LayoutOptionId, type SubstationLayout } from '@webgis/geometry/substationLayout';
import { ApiError, ID_PATTERN, badRequest } from './errors.ts';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const VIC = { west: 140.8, east: 150.2, south: -39.3, north: -33.8 } as const;
const inVic = (lon: unknown, lat: unknown): boolean =>
  typeof lon === 'number' && typeof lat === 'number' && lon >= VIC.west && lon <= VIC.east && lat >= VIC.south && lat <= VIC.north;
const nameOk = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_NAME;

/** The rules this section sets. */
export const GRID_RULE_KEYS = ['transmission'] as const;

function refuse(code: string, what: string, bad: { id: string; why: string }[]): never {
  throw new ApiError(422, code, `Some ${what} could not be saved: ${bad.slice(0, 5).map((b) => `${b.id} (${b.why})`).join('; ')}. Nothing was saved.`, undefined, { ids: bad.map((b) => b.id) });
}

/** A substation's layout as sent: absent / null for none, else a known option, a whole-degree angle and (custom) sizes. */
function checkLayout(raw: unknown): { layout?: SubstationLayout; why?: string } {
  if (raw === undefined || raw === null) return {};
  if (!isObject(raw) || !LAYOUT_OPTION_IDS.includes(raw.option as LayoutOptionId)) return { why: `its layout must be one of ${LAYOUT_OPTION_IDS.join(', ')}` };
  const a = raw.angle;
  if (typeof a !== 'number' || !Number.isInteger(a) || a < 0 || a > 359) return { why: 'its layout angle must be a whole number of degrees from 0 to 359' };
  if (raw.option !== 'custom') return { layout: { option: raw.option as LayoutOptionId, angle: a } };
  if (!okCustomSize(raw.lengthM) || !okCustomSize(raw.widthM)) return { why: `a custom layout needs a length and width of ${CUSTOM_MIN_M} to ${CUSTOM_MAX_M} m` };
  return { layout: { option: 'custom', angle: a, lengthM: Math.round(raw.lengthM), widthM: Math.round(raw.widthM) } };
}

export function checkSubstations(value: unknown): ProposedSubstation[] {
  if (!Array.isArray(value)) throw badRequest('“substations” must be a list.');
  if (value.length > MAX_SUBSTATIONS) throw badRequest(`At most ${MAX_SUBSTATIONS} proposed substations can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const out: ProposedSubstation[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw) || !ID_PATTERN.test(id)) return bad.push({ id, why: 'its id is not valid' });
    if (ids.has(id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(id);
    if (!nameOk(raw.name)) return bad.push({ id, why: `the name must be 1 to ${MAX_NAME} characters` });
    if (!inVic(raw.lon, raw.lat)) return bad.push({ id, why: 'its position is not a longitude/latitude inside Victoria' });
    const layout = checkLayout(raw.layout);
    if (layout.why) return bad.push({ id, why: layout.why });
    out.push({ id, name: (raw.name as string).trim(), lon: raw.lon as number, lat: raw.lat as number, ...(layout.layout ? { layout: layout.layout } : {}) });
  });
  if (bad.length) refuse('bad-substations', 'proposed substations', bad);
  return out;
}

export function checkRoutes(value: unknown): ConnectionRoute[] {
  if (!Array.isArray(value)) throw badRequest('“routes” must be a list.');
  if (value.length > MAX_ROUTES) throw badRequest(`At most ${MAX_ROUTES} routes can be saved.`);
  const bad: { id: string; why: string }[] = [];
  const ids = new Set<string>();
  const out: ConnectionRoute[] = [];
  value.forEach((raw, i) => {
    const id = isObject(raw) && typeof raw.id === 'string' ? raw.id : `#${i + 1}`;
    if (!isObject(raw) || !ID_PATTERN.test(id)) return bad.push({ id, why: 'its id is not valid' });
    if (ids.has(id)) return bad.push({ id, why: 'the id is used twice' });
    ids.add(id);
    if (!nameOk(raw.name)) return bad.push({ id, why: `the name must be 1 to ${MAX_NAME} characters` });
    const c = raw.coordinates;
    if (!Array.isArray(c) || c.length < 2 || c.length > MAX_ROUTE_POINTS) return bad.push({ id, why: `a route needs 2 to ${MAX_ROUTE_POINTS} corners` });
    if (!c.every((p) => Array.isArray(p) && inVic(p[0], p[1]))) return bad.push({ id, why: 'a corner is not a longitude/latitude inside Victoria' });
    out.push({ id, name: (raw.name as string).trim(), coordinates: (c as number[][]).map((p) => [p[0]!, p[1]!] as [number, number]) });
  });
  if (bad.length) refuse('bad-routes', 'routes', bad);
  return out;
}

export function checkGridSettings(value: unknown): { routeM: number } | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value) || typeof value.routeM !== 'number' || !Number.isFinite(value.routeM) || value.routeM < 0 || value.routeM > 5000) {
    throw new ApiError(422, 'bad-settings', 'The route distance must be 0 to 5,000 m. Nothing was saved.', undefined, { ids: ['grid.routeM'] });
  }
  return { routeM: value.routeM };
}

export const substationContent = (s: ProposedSubstation): string => JSON.stringify([s.id, s.name, s.lon, s.lat, ...(s.layout ? [s.layout] : [])]);
export const routeContent = (r: ConnectionRoute): string => JSON.stringify([r.id, r.name, r.coordinates]);
