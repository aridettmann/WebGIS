// Dwelling candidates from GET /api/dwelling-candidates, fetched by 0.1° cells and kept for the session, so
// an AOI or an edited layout that grows only asks for the new cells. Pure apart from the injected fetcher.
import type { Candidate } from '@webgis/geometry/dwellings';

export type Bbox = [number, number, number, number];

/** Cell size in degrees; the server accepts boxes up to 1° a side. */
export const CELL_DEG = 0.1;
const MAX_REQUEST_CELLS = 10;
/** About 2.6 km at Victoria's latitudes: the 2 km search distance plus room. */
export const SEARCH_MARGIN_DEG = 0.035;

const cellOf = (v: number): number => Math.floor(v / CELL_DEG + 1e-9);
const cellKey = (i: number, j: number): string => `${i}:${j}`;

/** The cells covering a box (lon/lat). */
export function cellsFor(box: Bbox): { i: number; j: number }[] {
  const out: { i: number; j: number }[] = [];
  for (let i = cellOf(box[0]); i <= cellOf(box[2]); i++) for (let j = cellOf(box[1]); j <= cellOf(box[3]); j++) out.push({ i, j });
  return out;
}

/** Missing cells grouped into request boxes of at most 10 × 10 cells (one 1° box each). */
export function requestBoxes(cells: { i: number; j: number }[]): Bbox[] {
  const groups = new Map<string, { i0: number; j0: number; i1: number; j1: number }>();
  for (const { i, j } of cells) {
    const key = `${Math.floor(i / MAX_REQUEST_CELLS)}:${Math.floor(j / MAX_REQUEST_CELLS)}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { i0: i, j0: j, i1: i, j1: j });
    else {
      g.i0 = Math.min(g.i0, i);
      g.j0 = Math.min(g.j0, j);
      g.i1 = Math.max(g.i1, i);
      g.j1 = Math.max(g.j1, j);
    }
  }
  // Shrink a hair inside the cell edges so a box never exceeds the server's 1° limit by rounding.
  const r = (v: number): number => Math.round(v * 1e6) / 1e6;
  return [...groups.values()].map((g) => [r(g.i0 * CELL_DEG), r(g.j0 * CELL_DEG), r((g.i1 + 1) * CELL_DEG - 1e-6), r((g.j1 + 1) * CELL_DEG - 1e-6)]);
}

/** A box grown by the search margin. */
export const grow = (box: Bbox, d = SEARCH_MARGIN_DEG): Bbox => [box[0] - d, box[1] - d, box[2] + d, box[3] + d];

export type Fetcher = (box: Bbox) => Promise<{ version: string | null; candidates: Candidate[] }>;

/** Session cache of candidates by cell. */
export class CandidateCache {
  private readonly fetcher: Fetcher;
  private readonly cells = new Map<string, Candidate[]>();
  private readonly inFlight = new Map<string, Promise<void>>();
  version: string | null = null;

  constructor(fetcher: Fetcher) {
    this.fetcher = fetcher;
  }

  /** Candidates in the box (whole cells; callers decide what is near). Fetches only cells not seen yet. */
  async get(box: Bbox): Promise<Candidate[]> {
    const cells = cellsFor(box);
    const missing = cells.filter(({ i, j }) => !this.cells.has(cellKey(i, j)) && !this.inFlight.has(cellKey(i, j)));
    for (const req of requestBoxes(missing)) {
      const job = this.fetcher(req).then((answer) => {
        this.version = answer.version;
        const byCell = new Map<string, Candidate[]>();
        for (const c of answer.candidates) {
          const key = cellKey(cellOf(c.lon), cellOf(c.lat));
          const list = byCell.get(key);
          if (list) list.push(c);
          else byCell.set(key, [c]);
        }
        for (const { i, j } of cellsFor(req)) this.cells.set(cellKey(i, j), byCell.get(cellKey(i, j)) ?? []);
      });
      const settled = job.finally(() => cellsFor(req).forEach(({ i, j }) => this.inFlight.delete(cellKey(i, j))));
      for (const { i, j } of cellsFor(req)) this.inFlight.set(cellKey(i, j), settled);
    }
    await Promise.all([...new Set(cells.map(({ i, j }) => this.inFlight.get(cellKey(i, j))).filter(Boolean))]);
    const out: Candidate[] = [];
    for (const { i, j } of cells) out.push(...(this.cells.get(cellKey(i, j)) ?? []));
    return out;
  }

  /** Candidates already loaded in the box, without fetching (for instant redraws). */
  known(box: Bbox): Candidate[] {
    const out: Candidate[] = [];
    for (const { i, j } of cellsFor(box)) out.push(...(this.cells.get(cellKey(i, j)) ?? []));
    return out;
  }
}
