// One request for an AOI's ground heights, shared (26 Nov 2026: Turbines, Topography and Airports each asked for the
// same 2-7 MB answer, up to four times on opening an AOI). Kept per boundary object while it is in use: a saved new
// version brings a new boundary object and a new request; the server keeps its last few answers as well.
import { api } from './api';
import { withCrs } from './projection';

export type GridAnswer = { id: string; x0: number; y0: number; step: number; cols: number; rows: number; z: string; wind: string | null };

const asked = new WeakMap<object, Promise<GridAnswer>>();

/** POST /api/terrain/grid for a boundary, once per boundary object (a failed request is asked again next time). */
export function terrainGrid(boundary: object): Promise<GridAnswer> {
  let p = asked.get(boundary);
  if (!p) {
    p = api<GridAnswer>(withCrs('/api/terrain/grid'), { method: 'POST', body: { boundary } }); // in the open AOI's MGA zone
    asked.set(boundary, p);
    p.catch(() => asked.delete(boundary));
  }
  return p;
}
