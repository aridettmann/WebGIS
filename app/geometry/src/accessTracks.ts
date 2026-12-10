// Access tracks (docs/spec/access-tracks.md): internal tracks joining every turbine of a layout to the public road.
//
//   1. Ground (accessTracksGround.ts). The AOI becomes a grid of 25 m cells, each with the price of a metre of track:
//      open paddock 1, dearer on steep or sloping ground, in wetlands and native vegetation, across watercourses and
//      near houses, very cheap along a track that exists. No-go shapes, keep-outs and land outside the AOI are
//      blocked. Public roads split the ground into pieces: a track joins a road or crosses it at a junction.
//   2. Network (accessTracksNetwork.ts). For each piece of ground, a shared tree from one or two entrances: each
//      turbine joins the nearest track, then every stretch, junction and entrance is moved while that saves anything.
//   3. Lines (accessTracksLines.ts). The tree as drivable lines: turns and gradients along the track priced, the
//      fewest straights, corners rounded to the bend radius. What cannot meet a limit is drawn and flagged.
//   4. This file: the input and settings, the network's segments, and the numbers.
//
// A turbine setback (for example 1 km from a house) is not a rule for tracks: pass as `noGo` only what a track itself
// must not touch. Input and output are lon/lat; all the maths is in the AOI's MGA zone (crs.ts). Pure TypeScript: no
// DOM, no Node APIs. Deterministic: the same input always gives the same tracks.
// Preliminary prospecting information only: not a road design.
import type { KeepOutShape, MultiPolygon, Polygon, RuleSourceFeature } from './land.ts';
import { fromMga, toMga } from './mga.ts';
import { RingIndex } from './ringIndex.ts';
import type { TerrainGrid } from './terrain.ts';
import { cellsAlong, EXISTING, Ground, nearestOnSegment, segmentsMeet, type Flat, type GroundArea, type GroundRoad } from './accessTracksGround.ts';
import { BlockNet, Field, type Entrance, type Target } from './accessTracksNetwork.ts';
import { LineBuilder, project, type Line, type Mark, type XY } from './accessTracksLines.ts';

// ---------------------------------------------------------------------------------------------
// Settings: every limit and price in one place.
// ---------------------------------------------------------------------------------------------

export interface AccessTrackSettings {
  /** 0 = shortest tracks, 1 = least impact. Scales the prices marked "impact" below. */
  dial: number;
  /** Width of the finished track, metres (area cleared = width x length). */
  trackWidthM: number;
  /** Extra cleared on each side of it (drains, batters), metres. */
  clearEachSideM: number;
  /**
   * Gradient along a track, percent, measured over `gradientOverM` metres of today's ground, in bands: up to
   * `preferredGradientPct` is fine, up to `flagGradientPct` costs more, up to `maxGradientPct` costs a lot and is
   * flagged. Steeper is not allowed: drawn only where nothing else reaches a turbine, and always reported.
   */
  preferredGradientPct: number;
  flagGradientPct: number;
  maxGradientPct: number;
  gradientOverM: number;
  /** Steepest ground a track may cut across (crossfall of the natural ground), percent. A price, not a block. */
  maxSideSlopePct: number;
  /** Bend radius (centre line), metres: aimed for, accepted at a small price, and the smallest (tighter ones are flagged). */
  preferredBendRadiusM: number;
  acceptableBendRadiusM: number;
  minBendRadiusM: number;
  /** Crane pad and laydown at each turbine, square metres: only counted, not drawn. */
  hardstandM2: number;
  /** Most entrances chosen by the app on one piece of ground (land between public roads). */
  maxEntrancesPerPart: number;
  /** An entrance for fewer turbines than this is given up where another way in costs at most `smallEntranceCostM` more. */
  smallEntranceTurbines: number;
  smallEntranceCostM: number;
  /** How far a track may run from the AOI to the centre line of the road it joins, metres (the road reserve). */
  roadReachM: number;
  /** Strips of other land up to this wide between two parts of the AOI may be crossed (creek and unused road reserves). */
  crossGapM: number;

  // Prices, in metres of open-ground track.
  /** A new entrance on a public road. */
  entranceCostM: number;
  /** Extra for joining a road marked "avoid" (a highway, a 4WD track). */
  entranceAvoidCostM: number;
  /** A metre driven inside the site to one turbine: what decides where entrances go, and whether a second is worth it. */
  haulCost: number;
  /** Carrying a track straight across a public road where another track already meets it. */
  roadCrossingCostM: number;
  /** One watercourse crossing (impact). */
  watercourseCrossingCostM: number;
  /** Each metre in a watercourse's cells, on top of 1 (impact). */
  watercourseAlongCost: number;
  /** Each metre in a wetland, on top of 1 (impact). */
  wetlandCost: number;
  /** Each metre in native vegetation, on top of 1 (impact). */
  vegetationCost: number;
  /** Each metre beside a house, on top of 1, falling to nothing at `houseNearM` (impact). */
  houseCost: number;
  houseNearM: number;
  /** Each metre outside the AOI, on top of 1 (see crossGapM). */
  gapCost: number;
  /** Each metre along a track that already exists, instead of 1. */
  existingTrackCost: number;
  /** Each metre at the preferred gradient, on top of 1 (it grows with the square of the gradient). */
  gradientCost: number;
  /** Each metre at the flagged gradient, on top of that. */
  penalisedGradientCost: number;
  /** Each metre at the steepest allowed gradient, on top of that. */
  flaggedGradientCost: number;
  /** Each metre at twice the steepest allowed gradient, roughly half of it, on top of that. */
  overGradientCost: number;
  /** Each metre across ground at the side slope limit, on top of 1 (impact, gently). */
  sideSlopeCost: number;
  /** A 90 degree turn. */
  turnCostM: number;

  /** Grid cell, metres; coarser when the AOI would need more than `maxCells`. */
  cellM: number;
  maxCells: number;
}

/**
 * TYPICAL FIGURES, TO BE CONFIRMED: the limits are what wind farm tracks are commonly drawn to, the prices were set by
 * trying real AOIs. A project's or company's own limits go in `settings`, which overrides any of these.
 */
export const DEFAULT_ACCESS_TRACKS: AccessTrackSettings = {
  dial: 0.5,
  trackWidthM: 6, // typical figure, to be confirmed
  clearEachSideM: 0, // typical figure, to be confirmed
  preferredGradientPct: 8, // typical figure, to be confirmed
  flagGradientPct: 12, // typical figure, to be confirmed
  maxGradientPct: 14, // typical figure, to be confirmed
  gradientOverM: 100, // typical figure, to be confirmed
  maxSideSlopePct: 15, // typical figure, to be confirmed
  preferredBendRadiusM: 100, // typical figure, to be confirmed
  acceptableBendRadiusM: 75, // typical figure, to be confirmed
  minBendRadiusM: 50, // typical figure, to be confirmed
  hardstandM2: 3000, // typical figure, to be confirmed
  maxEntrancesPerPart: 6, // typical figure, to be confirmed
  smallEntranceTurbines: 3, // typical figure, to be confirmed
  smallEntranceCostM: 2000, // typical figure, to be confirmed
  roadReachM: 60, // typical figure, to be confirmed
  crossGapM: 60, // typical figure, to be confirmed
  entranceCostM: 500, // typical figure, to be confirmed
  entranceAvoidCostM: 1500, // typical figure, to be confirmed
  haulCost: 0.02, // typical figure, to be confirmed
  roadCrossingCostM: 300, // typical figure, to be confirmed
  watercourseCrossingCostM: 300, // typical figure, to be confirmed
  watercourseAlongCost: 3, // typical figure, to be confirmed
  wetlandCost: 12, // typical figure, to be confirmed
  vegetationCost: 4, // typical figure, to be confirmed
  houseCost: 6, // typical figure, to be confirmed
  houseNearM: 300, // typical figure, to be confirmed
  gapCost: 4, // typical figure, to be confirmed
  existingTrackCost: 0.2, // typical figure, to be confirmed
  gradientCost: 0.5, // typical figure, to be confirmed
  penalisedGradientCost: 1.5, // typical figure, to be confirmed
  flaggedGradientCost: 4, // typical figure, to be confirmed
  overGradientCost: 30, // typical figure, to be confirmed
  sideSlopeCost: 0.7, // typical figure, to be confirmed
  turnCostM: 30, // typical figure, to be confirmed
  cellM: 25,
  maxCells: 2_000_000,
};

/** What anyone may type for each setting. */
export const ACCESS_TRACK_RANGES: Record<keyof AccessTrackSettings, readonly [number, number]> = {
  dial: [0, 1],
  trackWidthM: [2, 30],
  clearEachSideM: [0, 30],
  preferredGradientPct: [1, 30],
  flagGradientPct: [1, 30],
  maxGradientPct: [2, 30],
  gradientOverM: [25, 500],
  maxSideSlopePct: [2, 60],
  preferredBendRadiusM: [10, 500],
  acceptableBendRadiusM: [10, 500],
  minBendRadiusM: [10, 300],
  hardstandM2: [0, 20_000],
  maxEntrancesPerPart: [1, 20],
  smallEntranceTurbines: [1, 50],
  smallEntranceCostM: [0, 20_000],
  roadReachM: [10, 200],
  crossGapM: [0, 200],
  entranceCostM: [0, 20_000],
  entranceAvoidCostM: [0, 20_000],
  haulCost: [0, 1],
  roadCrossingCostM: [0, 20_000],
  watercourseCrossingCostM: [0, 20_000],
  watercourseAlongCost: [0, 100],
  wetlandCost: [0, 100],
  vegetationCost: [0, 100],
  houseCost: [0, 100],
  houseNearM: [0, 2000],
  gapCost: [0, 100],
  existingTrackCost: [0.01, 1],
  gradientCost: [0, 20],
  penalisedGradientCost: [0, 50],
  flaggedGradientCost: [0, 50],
  overGradientCost: [0, 200],
  sideSlopeCost: [0, 20],
  turnCostM: [0, 1000],
  cellM: [10, 100],
  maxCells: [10_000, 8_000_000],
};

/** Stored settings in the current form: every one present, unreadable ones at their default, the rest within range. */
export function normaliseAccessTrackSettings(raw: unknown): AccessTrackSettings {
  const out = { ...DEFAULT_ACCESS_TRACKS };
  if (typeof raw !== 'object' || raw === null) return out;
  for (const key of Object.keys(out) as (keyof AccessTrackSettings)[]) {
    const v = (raw as Record<string, unknown>)[key];
    const [lo, hi] = ACCESS_TRACK_RANGES[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.min(hi, Math.max(lo, v));
  }
  out.maxEntrancesPerPart = Math.round(out.maxEntrancesPerPart);
  out.smallEntranceTurbines = Math.round(out.smallEntranceTurbines);
  // The bands stay in order: the hard limits win.
  out.flagGradientPct = Math.min(out.flagGradientPct, out.maxGradientPct);
  out.preferredGradientPct = Math.min(out.preferredGradientPct, out.flagGradientPct);
  out.acceptableBendRadiusM = Math.max(out.acceptableBendRadiusM, out.minBendRadiusM);
  out.preferredBendRadiusM = Math.max(out.preferredBendRadiusM, out.acceptableBendRadiusM);
  return out;
}

/** What the dial multiplies the impact prices by: almost nothing at 0, as set at 0.5, four times at 1. */
export const dialScale = (dial: number): number => (dial <= 0.5 ? Math.pow(0.02, 1 - 2 * dial) : Math.pow(4, 2 * dial - 1));

// ---------------------------------------------------------------------------------------------
// Input and output.
// ---------------------------------------------------------------------------------------------

type Shape = { type: string; coordinates: unknown };

/** A public road. `access`: "avoid" = join it only when that saves a lot (a highway, a 4WD track); "none" = never (a freeway). */
export interface AccessRoad {
  id: string;
  g: Shape;
  access?: 'normal' | 'avoid' | 'none';
}
export interface TrackPoint {
  id: string;
  lon: number;
  lat: number;
}
export interface LockedTrack {
  id: string;
  coordinates: [number, number][];
}

export interface AccessTrackInput {
  boundary: Polygon | MultiPolygon;
  turbines: readonly TrackPoint[];
  /** Public roads in and around the AOI (the land rules index's `roads`; at least roadReachM beyond the AOI). */
  roads: readonly AccessRoad[];
  watercourses?: readonly Pick<RuleSourceFeature, 'g'>[];
  wetlands?: readonly Pick<RuleSourceFeature, 'g'>[];
  vegetation?: readonly Pick<RuleSourceFeature, 'g'>[];
  /** Farm or forest tracks that exist: very cheap to follow. */
  existingTracks?: readonly { g: Shape }[];
  houses?: readonly { lon: number; lat: number }[];
  /** Shapes a track must not enter, with plain words for the warnings ("Brolga flocking area"). */
  noGo?: readonly { label: string; geometry: Polygon | MultiPolygon }[];
  /** The user's track keep-out areas. */
  keepOuts?: readonly KeepOutShape[];
  /** Properties, to count the ones crossed (ids only). */
  properties?: readonly { id: string; geometry: Polygon | MultiPolygon }[];
  /** Ground heights (terrain.ts, POST /api/terrain/grid); without them gradients are not checked, and the result says so. */
  terrain?: TerrainGrid | null;
  /** Kept exactly and free to use; each is joined to the rest. */
  lockedTracks?: readonly LockedTrack[];
  /** Places the tracks must pass through. */
  throughPoints?: readonly TrackPoint[];
  /** Entrances fixed by the user. A piece of ground with one uses no other; pieces without one get their own. */
  entrances?: readonly TrackPoint[];
  settings?: Partial<AccessTrackSettings>;
}

export interface TrackSegment {
  id: string;
  /** spine: two or more turbines depend on it; spur: one (or none, on a locked track). */
  kind: 'spine' | 'spur';
  coordinates: [number, number][];
  lengthM: number;
  /** Turbines whose way to the public road uses it. */
  turbineIds: string[];
  /** Ends: an entrance id ("E1"), a turbine id, or a junction ("J3"). `from` is the end nearer the road. */
  from: string;
  to: string;
  /** The user's locked track it is (part of), unchanged. */
  lockedId: string | null;
  /** Steepest gradient on it, percent (null: not checked). */
  steepestPct: number | null;
  overGradientM: number;
  watercourseCrossings: number;
  vegetationM: number;
  existingM: number;
}

export interface TrackEntrance {
  id: string;
  lon: number;
  lat: number;
  /** crossing: tracks meet the road here on both sides of it. */
  kind: 'entrance' | 'crossing';
  /** The user's entrance it is, if any. */
  fixedId: string | null;
  roadId: string | null;
  turbineIds: string[];
}

export interface TurbineAccess {
  id: string;
  reached: boolean;
  /** Why not, in plain words. */
  reason: string | null;
  entranceId: string | null;
  /** Track from the turbine to the public road, and the part only this turbine uses, metres. */
  toRoadM: number;
  unsharedM: number;
}

export type TrackWarningKind =
  | 'unreachable'
  | 'gradient'
  | 'gradient-not-checked'
  | 'bend'
  | 'side-slope'
  | 'wetland'
  | 'outside-aoi'
  | 'blocked'
  | 'road'
  | 'entrance'
  | 'through-point'
  | 'locked'
  | 'grid';
export interface TrackWarning {
  kind: TrackWarningKind;
  message: string;
  /** Where to look, when it is about one place. */
  lon?: number;
  lat?: number;
  segmentId?: string;
  turbineId?: string;
}

export interface AccessTrackSummary {
  totalKm: number;
  /** Not on an existing or a locked track. */
  newKm: number;
  lockedKm: number;
  existingKm: number;
  spineKm: number;
  spurKm: number;
  kmPerTurbine: number | null;
  turbinesReached: number;
  turbinesNotReached: number;
  entrances: number;
  roadCrossings: number;
  watercourseCrossings: number;
  steepestPct: number | null;
  /** Over the steepest allowed gradient (not allowed). */
  overGradientKm: number | null;
  /** Between the flagged and the steepest allowed gradient. */
  flaggedGradientKm: number | null;
  /** Between the preferred and the flagged gradient. */
  penalisedGradientKm: number | null;
  overSideSlopeKm: number | null;
  /** Bends (corners of 12 degrees or more), by radius: under the preferred, the acceptable and the smallest. */
  bends: { total: number; underPreferred: number; underAcceptable: number; underMinimum: number };
  /** Width x length of everything not on an existing track. */
  clearedHa: number;
  /** Hardstands of the turbines reached, on top of clearedHa. */
  hardstandHa: number;
  vegetationHa: number;
  vegetationKm: number;
  wetlandKm: number;
  outsideAoiKm: number;
  propertiesCrossed: number | null;
  propertyIds: string[];
  nearestHouseM: number | null;
  /** Share of the track with ground heights, 0 to 1. */
  gradientChecked: number;
}

export interface AccessTrackResult {
  segments: TrackSegment[];
  entrances: TrackEntrance[];
  turbines: TurbineAccess[];
  summary: AccessTrackSummary;
  /** Where tracks cross a watercourse. */
  watercoursePoints: [number, number][];
  /** Stretches at a flagged gradient, and (overLimit) those steeper than allowed. */
  steep: { segmentId: string; coordinates: [number, number][]; steepestPct: number; lengthM: number; overLimit: boolean }[];
  warnings: TrackWarning[];
  settings: AccessTrackSettings;
  /** The cell the ground was read at, metres. */
  cellM: number;
}

export interface AccessTrackProgress {
  /** 0 to 1. */
  fraction: number;
  message: string;
}

// ---------------------------------------------------------------------------------------------
// Reading shapes.
// ---------------------------------------------------------------------------------------------

const flat = (line: readonly (readonly number[])[]): Flat => {
  const out = new Float64Array(line.length * 2);
  line.forEach((p, i) => {
    const [x, y] = toMga(p[0]!, p[1]!);
    out[2 * i] = x;
    out[2 * i + 1] = y;
  });
  return out;
};
/** Polygons of a shape, each as its rings. */
function polygonsOf(g: Shape | null | undefined): Flat[][] {
  if (g?.type === 'Polygon') return [(g.coordinates as number[][][]).map(flat)];
  if (g?.type === 'MultiPolygon') return (g.coordinates as number[][][][]).map((p) => p.map(flat));
  return [];
}
/** Lines of a shape (a polygon's outline counts: a wide river's banks). */
function linesOf(g: Shape | null | undefined): Flat[] {
  if (g?.type === 'LineString') return [flat(g.coordinates as number[][])];
  if (g?.type === 'MultiLineString' || g?.type === 'Polygon') return (g.coordinates as number[][][]).map(flat);
  if (g?.type === 'MultiPolygon') return (g.coordinates as number[][][][]).flat().map(flat);
  return [];
}
const round7 = (v: number): number => Math.round(v * 1e7) / 1e7;
const lonLat = (x: number, y: number): [number, number] => {
  const [lon, lat] = fromMga(x, y);
  return [round7(lon), round7(lat)];
};

/** Which shapes contain a point, for many points. */
class AreaLookup {
  private static readonly BIN = 1000;
  private readonly shapes: RingIndex[];
  private readonly bins = new Map<number, number[]>();
  constructor(shapes: readonly Flat[][]) {
    this.shapes = shapes.map((rings) => new RingIndex(rings));
    this.shapes.forEach((s, k) => {
      if (s.empty) return;
      for (let c = this.bin(s.minX); c <= this.bin(s.maxX); c++)
        for (let r = this.bin(s.minY); r <= this.bin(s.maxY); r++) {
          const key = c * 1e6 + r;
          const l = this.bins.get(key);
          if (l) l.push(k);
          else this.bins.set(key, [k]);
        }
    });
  }
  private bin(v: number): number {
    return Math.floor(v / AreaLookup.BIN);
  }
  at(x: number, y: number): number[] {
    return (this.bins.get(this.bin(x) * 1e6 + this.bin(y)) ?? []).filter((k) => this.shapes[k]!.containsXY(x, y));
  }
  has(x: number, y: number): boolean {
    return (this.bins.get(this.bin(x) * 1e6 + this.bin(y)) ?? []).some((k) => this.shapes[k]!.containsXY(x, y));
  }
}

const km = (m: number): string => (m >= 950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
const listWords = (ids: readonly string[]): string => (ids.length > 6 ? `${ids.slice(0, 6).join(', ')} and ${ids.length - 6} more` : ids.join(', '));

// ---------------------------------------------------------------------------------------------
// The engine.
// ---------------------------------------------------------------------------------------------

/** Locked tracks within this of a public road meet it; of each other, are joined. */
const LOCKED_ROAD_M = 30;
const LOCKED_JOIN_M = 10;
/** A user's entrance is moved onto a public road this near. */
const ENTRANCE_SNAP_M = 150;
/** Crossings of the same watercourse closer together than this along the track count once. */
const CROSSING_MERGE_M = 40;
const SAMPLE_M = 10;

/**
 * The engine as steps: yields progress at checkpoints and returns the result. `planAccessTracks` (async, with cancel)
 * and `planAccessTracksSync` drive it.
 */
export function* accessTrackSteps(input: AccessTrackInput): Generator<AccessTrackProgress, AccessTrackResult, void> {
  const s = normaliseAccessTrackSettings(input.settings);
  const warnings: TrackWarning[] = [];
  yield { fraction: 0, message: 'Reading the ground' };

  // 1. The ground.
  const scale = dialScale(s.dial);
  const roadIds: string[] = [];
  const roads: GroundRoad[] = [];
  for (const r of input.roads)
    for (const line of linesOf(r.g)) {
      roads.push({ line, access: r.access ?? 'normal' });
      roadIds.push(r.id);
    }
  const noGo: GroundArea[] = [
    ...(input.noGo ?? []).flatMap((n) => polygonsOf(n.geometry).map((rings) => ({ label: n.label, rings }))),
    ...(input.keepOuts ?? []).flatMap((k) => polygonsOf(k.geometry).map((rings) => ({ label: 'Keep-out area', rings }))),
  ];
  const vegetation = (input.vegetation ?? []).flatMap((f) => polygonsOf(f.g));
  const wetlands = (input.wetlands ?? []).flatMap((f) => polygonsOf(f.g));
  const houses = (input.houses ?? []).map((h) => {
    const [x, y] = toMga(h.lon, h.lat);
    return { x, y };
  });
  const g = new Ground({
    boundary: polygonsOf(input.boundary).flat(),
    roads,
    noGo,
    wetlands,
    vegetation,
    watercourses: (input.watercourses ?? []).flatMap((f) => linesOf(f.g)),
    existing: (input.existingTracks ?? []).flatMap((f) => linesOf(f.g)),
    houses,
    terrain: input.terrain ?? null,
    cellM: s.cellM,
    maxCells: s.maxCells,
    crossGapM: s.crossGapM,
    costs: {
      vegetationX: s.vegetationCost * scale,
      wetlandX: s.wetlandCost * scale,
      houseX: s.houseCost * scale,
      houseNearM: s.houseNearM,
      gapX: s.gapCost,
      existingX: s.existingTrackCost,
      waterAlongX: s.watercourseAlongCost * scale,
      waterCrossM: s.watercourseCrossingCostM * scale,
      preferredGradientPct: s.preferredGradientPct,
      flagGradientPct: s.flagGradientPct,
      maxGradientPct: s.maxGradientPct,
      gradeX: s.gradientCost,
      // Drivability is not for trading: where the dial raises the impact prices, the gradient prices keep up.
      gradePenaltyX: s.penalisedGradientCost * Math.max(1, scale),
      gradeFlagX: s.flaggedGradientCost * Math.max(1, scale),
      gradeOverX: s.overGradientCost * Math.max(1, scale),
      maxSidePct: s.maxSideSlopePct,
      sideX: s.sideSlopeCost * Math.sqrt(scale),
      entranceM: s.entranceCostM,
      entranceAvoidM: s.entranceAvoidCostM,
      roadReachM: s.roadReachM,
    },
  });
  if (g.step > s.cellM) warnings.push({ kind: 'grid', message: `This AOI is large, so the ground was read every ${g.step} m instead of ${s.cellM} m.` });
  yield { fraction: 0.15, message: 'Finding entrances' };

  // 2. What the tracks must reach, on each piece of ground.
  const builder = new LineBuilder(g, { preferredBendRadiusM: s.preferredBendRadiusM, acceptableBendRadiusM: s.acceptableBendRadiusM, minBendRadiusM: s.minBendRadiusM, turnM: s.turnCostM, flagGradientPct: s.flagGradientPct });
  const targets = new Map<number, Target[]>();
  const addTarget = (block: number, t: Target): void => {
    const l = targets.get(block);
    if (l) l.push(t);
    else targets.set(block, [t]);
  };
  const places: XY[] = input.turbines.map((t) => toMga(t.lon, t.lat));
  const reasons = new Map<number, string>();
  const blockOfTurbine = new Int32Array(places.length).fill(-1);
  places.forEach(([x, y], k) => {
    const by = g.blockedBy(x, y);
    if (by !== null) return void reasons.set(k, `It stands inside a place tracks must not enter (${by}).`);
    if (!g.aoi.containsXY(x, y)) return void reasons.set(k, 'It is outside the AOI.');
    const cell = nearestCell(g, x, y, 3);
    if (cell < 0) return void reasons.set(k, 'There is no ground beside it a track may use.');
    blockOfTurbine[k] = g.block[cell]!;
    addTarget(g.block[cell]!, { kind: 'turbine', ref: k, cells: [cell], roads: [] });
  });
  (input.throughPoints ?? []).forEach((p, k) => {
    const [x, y] = toMga(p.lon, p.lat);
    const cell = g.blockedAt(x, y) ? -1 : nearestCell(g, x, y, 3);
    if (cell < 0) {
      warnings.push({ kind: 'through-point', message: 'A pass-through point is on ground tracks may not use, so it was left out.', lon: p.lon, lat: p.lat });
      return;
    }
    addTarget(g.block[cell]!, { kind: 'through', ref: k, cells: [cell], roads: [] });
  });
  lockedTargets(input.lockedTracks ?? [], g, builder, addTarget);

  // Entrances the user fixed: onto the nearest public road, serving the ground beside them.
  const fixed = new Map<number, Entrance[]>();
  (input.entrances ?? []).forEach((e, k) => {
    const [x, y] = toMga(e.lon, e.lat);
    const road = nearestRoad(g, x, y, ENTRANCE_SNAP_M);
    const cell = nearestCell(g, x, y, Math.ceil((s.roadReachM + 60) / g.step), (i) => !g.labels.length || g.linkClear(i, road?.x ?? x, road?.y ?? y));
    if (cell < 0) {
      warnings.push({ kind: 'entrance', message: 'An entrance you placed is not beside AOI land a track may use, so it was left out.', lon: e.lon, lat: e.lat });
      return;
    }
    if (!road) warnings.push({ kind: 'entrance', message: 'An entrance you placed is not on a public road in the road data. It was used as placed.', lon: e.lon, lat: e.lat });
    const ex = road?.x ?? x;
    const ey = road?.y ?? y;
    const at: Entrance = { cell, x: ex, y: ey, road: road?.road ?? -1, kind: 'fixed', cost: 2 * Math.hypot(ex - g.x(cell), ey - g.y(cell)), ref: k };
    const block = g.block[cell]!;
    const l = fixed.get(block);
    if (l) l.push(at);
    else fixed.set(block, [at]);
  });

  const linksOf = new Map<number, [number, (typeof g.links extends Map<number, infer L> ? L : never)][]>();
  for (const entry of [...g.links].sort((a, b) => a[0] - b[0])) {
    const b = g.block[entry[0]]!;
    const l = linksOf.get(b);
    if (l) l.push(entry);
    else linksOf.set(b, [entry]);
  }

  // 3. The network of each piece of ground, the ones with most turbines first.
  const nets: BlockNet[] = [];
  for (const [block, list] of targets) {
    if (!list.some((t) => t.kind === 'turbine')) {
      for (const t of list) if (t.kind === 'through') {
        const p = input.throughPoints![t.ref]!;
        warnings.push({ kind: 'through-point', message: 'A pass-through point is on a piece of land with no turbine, so no track goes there.', lon: p.lon, lat: p.lat });
      }
      continue;
    }
    nets.push(new BlockNet(g, block, list, fixed.get(block) ?? [], linksOf.get(block) ?? [], s.maxEntrancesPerPart, s.roadCrossingCostM));
  }
  const turbinesIn = (n: BlockNet): number => n.targets.filter((t) => t.kind === 'turbine').length;
  nets.sort((a, b) => turbinesIn(b) - turbinesIn(a) || a.block - b.block);
  const total = Math.max(1, nets.reduce((k, n) => k + turbinesIn(n), 0));
  const fields: [Field, Field, Field] = [new Field(g.n), new Field(g.n), new Field(g.n)];
  const entrancesOf = (except: BlockNet): Entrance[] => nets.filter((n) => n !== except).flatMap((n) => [...n.roots.values()]);
  const seedsOf = new Map<BlockNet, Entrance[]>();
  const ready: BlockNet[] = [];
  let done = 0;
  for (const net of nets) {
    const seeds = net.openRoads(entrancesOf(net));
    seedsOf.set(net, seeds);
    const at = (part: number): number => 0.18 + (0.42 * (done + part * turbinesIn(net))) / total;
    if (net.hasRoad) {
      for (const _ of net.grow(fields[0])) yield { fraction: at(0.2), message: 'Joining turbines to the road' };
      for (let pass = 0; pass < 4; pass++) {
        let saved = 0;
        const steps = net.improve(fields);
        for (;;) {
          const next = steps.next();
          if (next.done) {
            saved = next.value;
            break;
          }
          yield { fraction: at(0.3 + 0.15 * pass), message: 'Shortening the tracks' };
        }
        if (saved < 0.002 * net.cost) break;
      }
      net.placeEntrances(fields[0], s.haulCost);
      ready.push(net);
    } else {
      const why = whyCutOff(g, net.block);
      for (const t of net.targets) if (t.kind === 'turbine') reasons.set(t.ref, why);
    }
    done += turbinesIn(net);
  }
  // Again, now that every entrance is known: tracks on both sides of a road can meet at one junction.
  for (const net of ready) {
    if (ready.length < 2) break;
    seedsOf.set(net, net.openRoads(entrancesOf(net)));
    for (const _ of net.improve(fields)) yield { fraction: 0.62, message: 'Shortening the tracks' };
  }
  // Entrances for a turbine or two are given up where a fair detour does instead, the smallest pieces of ground first.
  for (let round = 0; round < 3; round++) {
    let gone = 0;
    for (const net of [...ready].reverse()) {
      const others = entrancesOf(net);
      seedsOf.set(net, net.openRoads(others));
      gone += net.mergeSmall(fields[0], others, s.smallEntranceTurbines, s.smallEntranceCostM);
      yield { fraction: 0.64, message: 'Choosing the entrances' };
    }
    if (!gone) break;
  }
  for (const net of ready) {
    seedsOf.set(net, net.openRoads(entrancesOf(net)));
    net.passThrough(fields[0]);
    yield { fraction: 0.65, message: 'Drawing the tracks' };
  }

  // 4. The lines. A place on the road that two pieces of ground share stays exactly where it is.
  const met = ready.flatMap((n) => [...n.roots.values()]);
  builder.keepPlaces(met.filter((a) => met.some((b) => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < 1)));
  let drawn = 0;
  for (const net of ready) {
    for (const _ of builder.draw(net, seedsOf.get(net)!, places)) yield { fraction: 0.65 + (0.27 * drawn) / total, message: 'Drawing the tracks' };
    drawn += turbinesIn(net);
  }
  yield { fraction: 0.93, message: 'Measuring' };

  return report(input, s, g, builder, warnings, reasons, roadIds, { vegetation, wetlands, houses });
}

/** The nearest cell a track may use to a point, with a clear step between them; -1 when there is none near. */
function nearestCell(g: Ground, x: number, y: number, reach: number, ok: (i: number) => boolean = () => true): number {
  const c0 = Math.round((x - g.x0) / g.step);
  const r0 = Math.round((y - g.y0) / g.step);
  let best = -1;
  let score = Infinity;
  for (let r = r0 - reach; r <= r0 + reach; r++)
    for (let c = c0 - reach; c <= c0 + reach; c++) {
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) continue;
      const i = r * g.cols + c;
      if (g.block[i]! < 0) continue;
      const d = Math.hypot(g.x(i) - x, g.y(i) - y);
      // On this side of a road rather than across it.
      let v = d + (g.crossesRoad(x, y, g.x(i), g.y(i)) ? 1000 : 0);
      for (let k = 1; k < 8; k++) if (g.blockedBy(x + ((g.x(i) - x) * k) / 8, y + ((g.y(i) - y) * k) / 8) !== null) v += 500;
      if (v < score && ok(i)) {
        score = v;
        best = i;
      }
    }
  return best;
}

function nearestRoad(g: Ground, x: number, y: number, reach: number): { x: number; y: number; road: number; d: number } | null {
  let best: { x: number; y: number; road: number; d: number } | null = null;
  const k = Math.ceil(reach / g.step) + 1;
  const c0 = Math.round((x - g.x0) / g.step);
  const r0 = Math.round((y - g.y0) / g.step);
  for (let r = r0 - k; r <= r0 + k; r++)
    for (let c = c0 - k; c <= c0 + k; c++) {
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) continue;
      const list = g.roadCells.get(r * g.cols + c);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) {
        const l = g.roads[list[i]!]!.line;
        const q = 2 * list[i + 1]!;
        const { d2, t } = nearestOnSegment(x, y, l[q]!, l[q + 1]!, l[q + 2]!, l[q + 3]!);
        const d = Math.sqrt(d2);
        if (d <= reach && (!best || d < best.d)) best = { x: l[q]! + t * (l[q + 2]! - l[q]!), y: l[q + 1]! + t * (l[q + 3]! - l[q + 1]!), road: list[i]!, d };
      }
    }
  return best;
}

/** The user's locked tracks: drawn first, exactly; each stretch on one piece of ground is something to join. */
function lockedTargets(locked: readonly LockedTrack[], g: Ground, builder: LineBuilder, add: (block: number, t: Target) => void): void {
  const own: { ref: number; block: number; t: Target }[] = [];
  const lineOf: number[] = [];
  locked.forEach((track, ref) => {
    const pts: XY[] = track.coordinates.map((p) => toMga(p[0], p[1]));
    if (pts.length < 2) return;
    const line = builder.addLine(pts, ref);
    lineOf[ref] = line;
    let run: Target | null = null;
    let block = -1;
    for (let i = 1; i < pts.length; i++)
      cellsAlong([...pts[i - 1]!, ...pts[i]!], g.x0, g.y0, g.step, (c, r) => {
        const cell = c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
        const b = cell < 0 ? -1 : g.block[cell]!;
        if (b < 0) return;
        if (!run || b !== block) {
          run = { kind: 'locked', ref, cells: [], roads: [] };
          block = b;
          own.push({ ref, block: b, t: run });
        }
        if (!run.cells.includes(cell)) run.cells.push(cell);
      });
    // Where it meets a public road: crossing it, or ending beside it.
    const l = builder.lines[line]!;
    const contacts: XY[] = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1]!;
      const [bx, by] = pts[i]!;
      const seen = new Set<string>();
      cellsAlong([ax, ay, bx, by], g.x0, g.y0, g.step, (c, r) => {
        if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return;
        const list = g.roadCells.get(r * g.cols + c) ?? [];
        for (let k = 0; k < list.length; k += 2) {
          const name = `${list[k]}:${list[k + 1]}`;
          if (seen.has(name)) continue;
          seen.add(name);
          const road = g.roads[list[k]!]!;
          const q = 2 * list[k + 1]!;
          const t = segmentsMeet(ax, ay, bx, by, road.line[q]!, road.line[q + 1]!, road.line[q + 2]!, road.line[q + 3]!);
          if (t !== null && road.access !== 'none') contacts.push([ax + t * (bx - ax), ay + t * (by - ay)]);
        }
      });
    }
    for (const end of [pts[0]!, pts.at(-1)!]) {
      const near = nearestRoad(g, end[0], end[1], LOCKED_ROAD_M);
      if (near && g.roads[near.road]!.access !== 'none') contacts.push(end);
    }
    const kept: XY[] = [];
    for (const c of contacts) if (!kept.some((k) => Math.hypot(k[0] - c[0], k[1] - c[1]) < LOCKED_ROAD_M)) kept.push(c);
    for (const [x, y] of kept) {
      let used = false;
      for (const o of own) {
        if (o.ref !== ref) continue;
        let cell = -1;
        let d = 3.5 * g.step;
        for (const i of o.t.cells) {
          const v = Math.hypot(g.x(i) - x, g.y(i) - y);
          if (v < d) {
            d = v;
            cell = i;
          }
        }
        if (cell < 0) continue;
        o.t.roads.push({ cell, x, y });
        used = true;
      }
      if (!used) continue;
      const entrance: Entrance = { cell: -1, x, y, road: nearestRoad(g, x, y, LOCKED_ROAD_M + 5)?.road ?? -1, kind: 'locked', cost: 0, ref };
      const p = project(l, x, y);
      l.marks.push({ m: p.m, x: p.x, y: p.y, node: builder.addNode(p.x, p.y, 'entrance', entrance) });
      builder.join(line);
    }
  });
  // Locked tracks that cross or touch each other share a place.
  const shared = new Set<number>();
  for (let a = 0; a < locked.length; a++)
    for (let b = a + 1; b < locked.length; b++) {
      if (lineOf[a] === undefined || lineOf[b] === undefined) continue;
      const pa = builder.lines[lineOf[a]!]!.pts;
      const pb = builder.lines[lineOf[b]!]!.pts;
      for (let i = 1; i < pa.length; i++)
        for (let j = 1; j < pb.length; j++) {
          const t = segmentsMeet(...pa[i - 1]!, ...pa[i]!, ...pb[j - 1]!, ...pb[j]!);
          if (t === null) continue;
          const x = pa[i - 1]![0] + t * (pa[i]![0] - pa[i - 1]![0]);
          const y = pa[i - 1]![1] + t * (pa[i]![1] - pa[i - 1]![1]);
          const k = builder.markAt(lineOf[b]!, x, y, 1);
          const at = project(builder.lines[lineOf[a]!]!, x, y);
          builder.lines[lineOf[a]!]!.marks.push({ m: at.m, x: at.x, y: at.y, node: k.node });
          shared.add(g.cell(x, y));
        }
    }
  for (let a = 0; a < locked.length; a++)
    for (let b = 0; b < locked.length; b++) {
      if (a === b || lineOf[a] === undefined || lineOf[b] === undefined) continue;
      const la = builder.lines[lineOf[a]!]!;
      for (const [x, y] of [la.pts[0]!, la.pts.at(-1)!]) {
        const p = project(builder.lines[lineOf[b]!]!, x, y);
        if (p.d > LOCKED_JOIN_M) continue;
        const k = builder.markAt(lineOf[b]!, x, y, 1);
        const at = project(la, x, y);
        if (la.marks.some((m) => Math.abs(m.m - at.m) < 1)) continue;
        la.marks.push({ m: at.m, x: at.x, y: at.y, node: k.node });
        const cell = nearestCell(g, x, y, 2);
        shared.add(cell);
        for (const o of own) if ((o.ref === a || o.ref === b) && cell >= 0 && g.block[cell] === o.block && !o.t.cells.includes(cell)) {
          const near = o.t.cells.reduce((m, i, j) => (Math.hypot(g.x(i) - x, g.y(i) - y) < m.d ? { d: Math.hypot(g.x(i) - x, g.y(i) - y), j } : m), { d: Infinity, j: 0 });
          o.t.cells.splice(near.j, 0, cell);
        }
      }
    }
  // Merely passing through the same cell is not touching: the cell stays with the first.
  const taken = new Map<number, number>();
  for (const o of own) {
    o.t.cells = o.t.cells.filter((c) => shared.has(c) || (taken.get(c) ?? o.ref) === o.ref);
    for (const c of o.t.cells) if (!taken.has(c)) taken.set(c, o.ref);
    o.t.roads = o.t.roads.filter((r) => o.t.cells.includes(r.cell));
    if (o.t.cells.length) add(o.block, o.t);
  }
  // A track that meets the road makes the ones that touch it meet it too.
  for (const k of lineOf) if (k !== undefined && builder.lines[k]!.marks.some((m) => builder.nodes[m.node]!.kind === 'entrance')) builder.join(k);
}

/** Why no track can reach a piece of ground. */
function whyCutOff(g: Ground, block: number): string {
  const around = new Set<string>();
  let cells = 0;
  for (let i = 0; i < g.n; i++) {
    if (g.block[i] !== block) continue;
    cells++;
    for (let d = 0; d < 16; d += 4) {
      const k = g.kind[i + g.dirStep[d]!]!;
      if (k === 1) around.add('land outside the AOI');
      else if (k >= 2) around.add(g.labels[k - 2]!.toLowerCase());
    }
  }
  const ha = (cells * g.step * g.step) / 10_000;
  const size = `${ha >= 10 ? Math.round(ha).toLocaleString('en-AU') : ha.toFixed(1)} ha`;
  if (g.closedRoadBlocks.has(block)) return `The only public road beside its land (${size}) is one tracks may not join.`;
  if (!g.roads.length) return 'There is no public road in the data for this area.';
  return `No public road touches the land it stands on (${size}), which is surrounded by ${[...around].sort().join(' and ') || 'ground tracks may not use'}.`;
}

// ---------------------------------------------------------------------------------------------
// The result: segments, turbines, numbers.
// ---------------------------------------------------------------------------------------------

interface Sample {
  m: number;
  x: number;
  y: number;
  grade: number;
  side: number;
  vegetation: boolean;
  wetland: boolean;
  existing: boolean;
  outside: boolean;
  blocked: boolean;
}
interface Piece {
  line: number;
  a: Mark;
  b: Mark;
  turbines: number[];
  id: string;
  flip: boolean;
}

function report(
  input: AccessTrackInput,
  s: AccessTrackSettings,
  g: Ground,
  builder: LineBuilder,
  warnings: TrackWarning[],
  reasons: Map<number, string>,
  roadIds: readonly string[],
  areas: { vegetation: Flat[][]; wetlands: Flat[][]; houses: { x: number; y: number }[] },
): AccessTrackResult {
  const { lines, nodes } = builder;
  const locked = input.lockedTracks ?? [];

  // Each line cut where something joins it.
  const pieces: Piece[] = [];
  lines.forEach((line, k) => {
    const end = line.cum.at(-1)!;
    const marks = line.marks.slice().sort((p, q) => p.m - q.m || p.node - q.node);
    if (!marks.length || marks[0]!.m > 0.5) marks.unshift({ m: 0, x: line.pts[0]![0], y: line.pts[0]![1], node: builder.addNode(line.pts[0]![0], line.pts[0]![1], 'end') });
    const tail = line.pts.at(-1)!;
    if (marks.at(-1)!.m < end - 0.5) marks.push({ m: end, x: tail[0], y: tail[1], node: builder.addNode(tail[0], tail[1], 'end') });
    for (let i = 1; i < marks.length; i++) if (marks[i]!.node !== marks[i - 1]!.node) pieces.push({ line: k, a: marks[i - 1]!, b: marks[i]!, turbines: [], id: '', flip: false });
  });

  // Each turbine's shortest way to an entrance.
  const touching = new Map<number, number[]>();
  pieces.forEach((p, k) => {
    for (const n of [p.a.node, p.b.node]) {
      const l = touching.get(n);
      if (l) l.push(k);
      else touching.set(n, [k]);
    }
  });
  const dist = new Float64Array(nodes.length).fill(Infinity);
  const via = new Int32Array(nodes.length).fill(-1);
  const open = new Set<number>();
  nodes.forEach((n, k) => {
    if (n.kind === 'entrance') {
      dist[k] = 0;
      open.add(k);
    }
  });
  while (open.size) {
    let at = -1;
    for (const k of open) if (at < 0 || dist[k]! < dist[at]! || (dist[k] === dist[at] && k < at)) at = k;
    open.delete(at);
    for (const k of touching.get(at) ?? []) {
      const p = pieces[k]!;
      const to = p.a.node === at ? p.b.node : p.a.node;
      const d = dist[at]! + p.b.m - p.a.m;
      if (d < dist[to]! - 1e-6) {
        dist[to] = d;
        via[to] = k;
        open.add(to);
      }
    }
  }
  const nodeOf = new Map<number, number>();
  nodes.forEach((n, k) => {
    for (const t of n.turbines) nodeOf.set(t, k);
  });
  const wayOf = (turbine: number): { pieces: number[]; entrance: number } | null => {
    const n = nodeOf.get(turbine);
    if (n === undefined || dist[n] === Infinity) return null;
    const out: number[] = [];
    let at = n;
    while (via[at]! >= 0) {
      const p = pieces[via[at]!]!;
      out.push(via[at]!);
      p.flip = p.a.node === at;
      at = p.flip ? p.b.node : p.a.node;
    }
    return { pieces: out, entrance: at };
  };
  const ways = input.turbines.map((_, t) => {
    const w = wayOf(t);
    for (const p of w?.pieces ?? []) pieces[p]!.turbines.push(t);
    return w;
  });

  // Names: entrances and segments by how many turbines use them, junctions as met.
  const usedBy = new Map<number, number[]>();
  ways.forEach((w, t) => {
    if (!w) return;
    const l = usedBy.get(w.entrance);
    if (l) l.push(t);
    else usedBy.set(w.entrance, [t]);
  });
  const entranceNodes = nodes.map((n, k) => ({ n, k })).filter(({ n }) => n.kind === 'entrance');
  entranceNodes.sort((p, q) => (usedBy.get(q.k)?.length ?? 0) - (usedBy.get(p.k)?.length ?? 0) || p.k - q.k);
  const nodeName = new Map<number, string>();
  entranceNodes.forEach(({ k }, i) => nodeName.set(k, `E${i + 1}`));
  const ordered = pieces
    .filter((p) => p.b.m - p.a.m > 0.5 && (p.turbines.length > 0 || lines[p.line]!.locked >= 0 || nodes[p.a.node]!.through.length + nodes[p.b.node]!.through.length > 0 || touching.get(p.b.node)!.length > 1))
    .sort((p, q) => Number(q.turbines.length > 1) - Number(p.turbines.length > 1) || p.line - q.line || p.a.m - q.a.m);
  let junctions = 0;
  const nameOf = (k: number): string => {
    let name = nodeName.get(k);
    if (!name) {
      const n = nodes[k]!;
      name = n.turbines.length ? input.turbines[n.turbines[0]!]!.id : `J${++junctions}`;
      nodeName.set(k, name);
    }
    return name;
  };
  ordered.forEach((p, i) => (p.id = `S${i + 1}`));

  // Measurements, every 10 m.
  const inVegetation = new AreaLookup(areas.vegetation);
  const inWetland = new AreaLookup(areas.wetlands);
  const inProperty = input.properties ? new AreaLookup(input.properties.map((p) => polygonsOf(p.geometry).flat())) : null;
  const propertyIds = new Set<string>();
  const entranceAt = entranceNodes.map(({ n }) => n);
  const samplesOf = lines.map((line) => sampleLine(line, s, g, inVegetation, inWetland, entranceAt));
  let nearestHouse = Infinity;

  const segments: TrackSegment[] = [];
  const steep: AccessTrackResult['steep'] = [];
  const watercoursePoints: [number, number][] = [];
  const crossingsOf = lines.map((line) => waterCrossings(line, g));
  const sum = { total: 0, locked: 0, existing: 0, newM: 0, spine: 0, spur: 0, over: 0, flagged: 0, penalised: 0, side: 0, vegetation: 0, vegetationNew: 0, wetland: 0, outside: 0, checked: 0, crossings: 0, steepest: -1 };
  const blockedSegments: string[] = [];
  let steepestAt: { seg: string; x: number; y: number } | null = null;
  for (const p of ordered) {
    const line = lines[p.line]!;
    const length = p.b.m - p.a.m;
    const isLocked = line.locked >= 0;
    const inside = samplesOf[p.line]!.filter((q) => q.m >= p.a.m && q.m < p.b.m);
    // Each sample stands for an equal share of the segment.
    const share = inside.length ? length / inside.length : 0;
    let over = 0;
    let steepest = -1;
    let vegetationM = 0;
    let existingM = 0;
    let blocked = false;
    let stretch: Sample[] = [];
    let stretchOver = false;
    const closeStretch = (): void => {
      if (stretch.length) {
        const coords = cut(line, stretch[0]!.m, Math.min(p.b.m, stretch.at(-1)!.m + SAMPLE_M)).map((q) => lonLat(q.x, q.y));
        if (coords.length > 1) steep.push({ segmentId: p.id, coordinates: coords, steepestPct: Math.round(Math.max(...stretch.map((q) => q.grade)) * 10) / 10, lengthM: Math.round(stretch.length * share), overLimit: stretchOver });
      }
      stretch = [];
    };
    for (const q of inside) {
      if (q.grade === q.grade) {
        sum.checked += share;
        if (q.grade > steepest) steepest = q.grade;
        const overLimit = q.grade > s.maxGradientPct;
        if (overLimit) over += share;
        else if (q.grade > s.flagGradientPct) sum.flagged += share;
        else if (q.grade > s.preferredGradientPct) sum.penalised += share;
        if (q.grade <= s.flagGradientPct || overLimit !== stretchOver) closeStretch();
        if (q.grade > s.flagGradientPct) {
          stretch.push(q);
          stretchOver = overLimit;
        }
        if (q.grade > sum.steepest) {
          sum.steepest = q.grade;
          steepestAt = { seg: p.id, x: q.x, y: q.y };
        }
        if (q.side > s.maxSideSlopePct) sum.side += share;
      }
      if (q.existing) existingM += share;
      if (q.vegetation) {
        vegetationM += share;
        if (!q.existing) sum.vegetationNew += share;
      }
      if (q.wetland) sum.wetland += share;
      if (q.outside) sum.outside += share;
      blocked ||= q.blocked;
      if (inProperty) for (const k of inProperty.at(q.x, q.y)) propertyIds.add(input.properties![k]!.id);
      for (const h of areas.houses) {
        const d = Math.hypot(h.x - q.x, h.y - q.y);
        if (d < nearestHouse) nearestHouse = d;
      }
    }
    closeStretch();
    const crossed = crossingsOf[p.line]!.filter((m) => m >= p.a.m && m < p.b.m);
    for (const m of crossed) {
      const q = pointAt(line, m);
      watercoursePoints.push(lonLat(q.x, q.y));
    }
    const kind = p.turbines.length > 1 ? 'spine' : 'spur';
    sum.total += length;
    if (isLocked) sum.locked += length;
    else sum.newM += length - existingM;
    sum.existing += existingM;
    if (kind === 'spine') sum.spine += length;
    else sum.spur += length;
    sum.over += over;
    sum.vegetation += vegetationM;
    sum.crossings += crossed.length;
    const path = cut(line, p.a.m, p.b.m);
    const original = isLocked ? locked[line.locked]!.coordinates : null;
    const coordinates = path.map((q) => (original && q.vertex >= 0 ? ([original[q.vertex]![0], original[q.vertex]![1]] as [number, number]) : lonLat(q.x, q.y)));
    if (p.flip) coordinates.reverse();
    const [from, to] = p.flip ? [p.b.node, p.a.node] : [p.a.node, p.b.node];
    if (blocked) blockedSegments.push(p.id);
    segments.push({
      id: p.id,
      kind,
      coordinates,
      lengthM: Math.round(length * 10) / 10,
      turbineIds: p.turbines.map((t) => input.turbines[t]!.id),
      from: nameOf(from),
      to: nameOf(to),
      lockedId: isLocked ? locked[line.locked]!.id : null,
      steepestPct: steepest >= 0 ? Math.round(steepest * 10) / 10 : null,
      overGradientM: Math.round(over),
      watercourseCrossings: crossed.length,
      vegetationM: Math.round(vegetationM),
      existingM: Math.round(existingM),
    });
  }

  // Entrances: one road point used from both sides is a crossing.
  const entrances: TrackEntrance[] = entranceNodes.flatMap(({ n, k }) => {
    const list = touching.get(k) ?? [];
    if (!list.length) return [];
    const sides = new Set(list.map((i) => sideOf(g, lines[pieces[i]!.line]!, pieces[i]!, k)));
    const e = n.entrance!;
    const [lon, lat] = lonLat(n.x, n.y);
    return [
      {
        id: nodeName.get(k)!,
        lon,
        lat,
        kind: sides.size > 1 ? ('crossing' as const) : ('entrance' as const),
        fixedId: e.kind === 'fixed' ? input.entrances![e.ref]!.id : null,
        roadId: roadIds[e.road] ?? null,
        turbineIds: (usedBy.get(k) ?? []).map((t) => input.turbines[t]!.id),
      },
    ];
  });

  const turbines: TurbineAccess[] = input.turbines.map((t, k) => {
    const w = ways[k];
    if (!w) return { id: t.id, reached: false, reason: reasons.get(k) ?? 'No way was found to it.', entranceId: null, toRoadM: 0, unsharedM: 0 };
    const own = w.pieces.filter((p) => pieces[p]!.turbines.length === 1).reduce((m, p) => m + pieces[p]!.b.m - pieces[p]!.a.m, 0);
    return { id: t.id, reached: true, reason: null, entranceId: nodeName.get(w.entrance)!, toRoadM: Math.round(dist[nodeOf.get(k)!]!), unsharedM: Math.round(own) };
  });

  // Warnings, the ones that matter most first.
  const out: TrackWarning[] = [];
  for (const [k, t] of turbines.entries()) if (!t.reached) out.push({ kind: 'unreachable', message: `${t.id} has no track. ${t.reason}`, turbineId: t.id, lon: input.turbines[k]!.lon, lat: input.turbines[k]!.lat });
  const gradientChecked = sum.total > 0 ? Math.min(1, sum.checked / sum.total) : 0;
  if (!g.z) out.push({ kind: 'gradient-not-checked', message: 'Gradients were not checked: there are no ground heights for this area.' });
  else if (sum.over >= SAMPLE_M && steepestAt) {
    const [lon, lat] = lonLat(steepestAt.x, steepestAt.y);
    out.push({ kind: 'gradient', message: `${km(sum.over)} of track is steeper than the ${s.maxGradientPct}% allowed, on today's ground (steepest ${sum.steepest.toFixed(0)}%). It would need cut and fill, or the turbine moved.`, lon, lat, segmentId: steepestAt.seg });
  }
  if (g.z && sum.flagged >= SAMPLE_M) out.push({ kind: 'gradient', message: `${km(sum.flagged)} of track is between ${s.flagGradientPct}% and ${s.maxGradientPct}%: allowed, but check it with the civil designer.` });
  if (g.z && gradientChecked < 0.95 && sum.total > 0) out.push({ kind: 'gradient-not-checked', message: `Gradients were checked on ${Math.round(gradientChecked * 100)}% of the tracks; the rest has no ground heights.` });
  if (g.z && sum.side >= 100) out.push({ kind: 'side-slope', message: `${km(sum.side)} of track runs across ground steeper than ${s.maxSideSlopePct}%, which means side cutting.` });
  lines.forEach((line, k) => {
    for (const b of line.tight) {
      const m = project(line, b.x, b.y).m;
      const seg = ordered.find((p) => p.line === k && p.a.m <= m && p.b.m >= m);
      const [lon, lat] = lonLat(b.x, b.y);
      if (seg) out.push({ kind: 'bend', message: `A bend of about ${Math.round(b.radiusM)} m radius; the limit is ${s.minBendRadiusM} m.`, lon, lat, segmentId: seg.id });
    }
  });
  const bends = lines.filter((l) => l.locked < 0).flatMap((l) => l.bends);
  for (const id of blockedSegments) {
    const seg = segments.find((q) => q.id === id)!;
    const [lon, lat] = seg.coordinates[Math.floor(seg.coordinates.length / 2)]!;
    out.push(
      seg.lockedId
        ? { kind: 'locked', message: 'A locked track runs through a keep-out area or outside the AOI. It was kept as drawn.', segmentId: id, lon, lat }
        : { kind: 'blocked', message: 'A track clips ground it should not enter. Check it.', segmentId: id, lon, lat },
    );
  }
  if (sum.wetland >= SAMPLE_M) out.push({ kind: 'wetland', message: `${km(sum.wetland)} of track is in a mapped wetland.` });
  if (sum.outside >= SAMPLE_M) out.push({ kind: 'outside-aoi', message: `${km(sum.outside)} of track crosses narrow strips between parts of the AOI that are not in it (a road or creek reserve): permission would be needed.` });
  const avoided = entrances.filter((e, i) => e.turbineIds.length && entranceRoad(g, entranceNodes[i]!.n.entrance!) === 'avoid');
  if (avoided.length) out.push({ kind: 'road', message: `${listWords(avoided.map((e) => e.id))} ${avoided.length > 1 ? 'join roads' : 'joins a road'} better avoided (a main road or a 4WD track).`, lon: avoided[0]!.lon, lat: avoided[0]!.lat });
  (input.entrances ?? []).forEach((e) => {
    if (!entrances.some((x) => x.fixedId === e.id) && !warnings.some((w) => w.kind === 'entrance' && w.lon === e.lon && w.lat === e.lat && w.message.includes('left out')))
      out.push({ kind: 'entrance', message: 'An entrance you placed is not used: another one is nearer to every turbine.', lon: e.lon, lat: e.lat });
  });
  nodes.forEach((n, k) => {
    for (const t of n.through) {
      const p = input.throughPoints![t]!;
      const ends = (touching.get(k) ?? []).length;
      if (ends < 2 && !n.turbines.length) out.push({ kind: 'through-point', message: 'The track to a pass-through point ends there: no turbine is reached more sensibly through it.', lon: p.lon, lat: p.lat });
    }
  });
  out.push(...warnings);

  const reached = turbines.filter((t) => t.reached).length;
  const width = s.trackWidthM + 2 * s.clearEachSideM;
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  return {
    segments,
    entrances,
    turbines,
    summary: {
      totalKm: r2(sum.total / 1000),
      newKm: r2(sum.newM / 1000),
      lockedKm: r2(sum.locked / 1000),
      existingKm: r2(sum.existing / 1000),
      spineKm: r2(sum.spine / 1000),
      spurKm: r2(sum.spur / 1000),
      kmPerTurbine: reached ? r2(sum.total / 1000 / reached) : null,
      turbinesReached: reached,
      turbinesNotReached: turbines.length - reached,
      entrances: entrances.length,
      roadCrossings: entrances.filter((e) => e.kind === 'crossing').length,
      watercourseCrossings: sum.crossings,
      steepestPct: sum.steepest >= 0 ? Math.round(sum.steepest * 10) / 10 : null,
      overGradientKm: g.z ? r2(sum.over / 1000) : null,
      flaggedGradientKm: g.z ? r2(sum.flagged / 1000) : null,
      penalisedGradientKm: g.z ? r2(sum.penalised / 1000) : null,
      overSideSlopeKm: g.z ? r2(sum.side / 1000) : null,
      bends: {
        total: bends.length,
        underPreferred: bends.filter((r) => r < 0.95 * s.preferredBendRadiusM).length,
        underAcceptable: bends.filter((r) => r < 0.95 * s.acceptableBendRadiusM).length,
        underMinimum: bends.filter((r) => r < 0.95 * s.minBendRadiusM).length,
      },
      clearedHa: r2(((sum.total - sum.existing) * width) / 10_000),
      hardstandHa: r2((reached * s.hardstandM2) / 10_000),
      vegetationHa: r2((sum.vegetationNew * width) / 10_000),
      vegetationKm: r2(sum.vegetation / 1000),
      wetlandKm: r2(sum.wetland / 1000),
      outsideAoiKm: r2(sum.outside / 1000),
      propertiesCrossed: inProperty ? propertyIds.size : null,
      propertyIds: [...propertyIds].sort(),
      nearestHouseM: Number.isFinite(nearestHouse) ? Math.round(nearestHouse) : null,
      gradientChecked: r2(gradientChecked),
    },
    watercoursePoints,
    steep,
    warnings: out,
    settings: s,
    cellM: g.step,
  };
}

const entranceRoad = (g: Ground, e: Entrance): string => g.roads[e.road]?.access ?? 'normal';

/** The piece of ground a track comes from where it meets the road. */
function sideOf(g: Ground, line: Line, p: Piece, node: number): number {
  const dir = p.a.node === node ? 1 : -1;
  const from = p.a.node === node ? p.a.m : p.b.m;
  for (let m = 5; m <= 4 * g.step + 60 && m <= p.b.m - p.a.m; m += 5) {
    const q = pointAt(line, from + dir * m);
    const c = g.cell(q.x, q.y);
    if (c >= 0 && g.block[c]! >= 0) return g.block[c]!;
  }
  return -1;
}

function pointAt(line: Line, m: number): { x: number; y: number } {
  const { pts, cum } = line;
  let i = 1;
  while (i < pts.length - 1 && cum[i]! < m) i++;
  const span = cum[i]! - cum[i - 1]!;
  const t = span > 0 ? Math.max(0, Math.min(1, (m - cum[i - 1]!) / span)) : 0;
  return { x: pts[i - 1]![0] + t * (pts[i]![0] - pts[i - 1]![0]), y: pts[i - 1]![1] + t * (pts[i]![1] - pts[i - 1]![1]) };
}

/** Part of a line; `vertex` is the line's own point, or -1 for a cut end. */
function cut(line: Line, a: number, b: number): { x: number; y: number; vertex: number }[] {
  const { pts, cum } = line;
  const end = (m: number): { x: number; y: number; vertex: number } => {
    const v = cum.findIndex((c) => Math.abs(c - m) < 0.01);
    return v >= 0 ? { x: pts[v]![0], y: pts[v]![1], vertex: v } : { ...pointAt(line, m), vertex: -1 };
  };
  const out = [end(a)];
  for (let i = 0; i < pts.length; i++) if (cum[i]! > a + 0.01 && cum[i]! < b - 0.01) out.push({ x: pts[i]![0], y: pts[i]![1], vertex: i });
  out.push(end(b));
  return out;
}

/** The line every 10 m: gradient over the measuring length, and what it stands on. */
function sampleLine(line: Line, s: AccessTrackSettings, g: Ground, vegetation: AreaLookup, wetland: AreaLookup, entrances: readonly { x: number; y: number }[]): Sample[] {
  const total = line.cum.at(-1)!;
  const n = Math.max(1, Math.round(total / SAMPLE_M));
  const xs: XY[] = [];
  const z: number[] = [];
  let i = 1;
  for (let k = 0; k <= n; k++) {
    const m = (k * total) / n;
    while (i < line.pts.length - 1 && line.cum[i]! < m) i++;
    const span = line.cum[i]! - line.cum[i - 1]!;
    const t = span > 0 ? Math.max(0, Math.min(1, (m - line.cum[i - 1]!) / span)) : 0;
    const x = line.pts[i - 1]![0] + t * (line.pts[i]![0] - line.pts[i - 1]![0]);
    const y = line.pts[i - 1]![1] + t * (line.pts[i]![1] - line.pts[i - 1]![1]);
    xs.push([x, y]);
    z.push(g.heightAt(x, y));
  }
  const half = Math.max(1, Math.round((s.gradientOverM / 2 / Math.max(1, total)) * n));
  const out: Sample[] = [];
  for (let k = 0; k < n; k++) {
    // The middle of each 10 m, so every sample stands for its own piece.
    const x = (xs[k]![0] + xs[k + 1]![0]) / 2;
    const y = (xs[k]![1] + xs[k + 1]![1]) / 2;
    const a = Math.max(0, k - half);
    const b = Math.min(n, k + half);
    const run = ((b - a) * total) / n;
    // A stub shorter than half the measuring length says nothing about gradient beyond its own ends.
    const grade = run > 0 ? (Math.abs(z[b]! - z[a]!) / Math.max(run, s.gradientOverM / 2)) * 100 : 0;
    let side = NaN;
    if (g.z) {
      const len = Math.hypot(xs[k + 1]![0] - xs[k]![0], xs[k + 1]![1] - xs[k]![1]) || 1;
      const nx = (-(xs[k + 1]![1] - xs[k]![1]) / len) * g.step;
      const ny = ((xs[k + 1]![0] - xs[k]![0]) / len) * g.step;
      side = (Math.abs(g.heightAt(x + nx, y + ny) - g.heightAt(x - nx, y - ny)) / (2 * g.step)) * 100;
    }
    const cell = g.cell(x, y);
    // The last steps over the road reserve are outside the AOI by nature.
    const atRoad = entrances.some((e) => Math.hypot(e.x - x, e.y - y) <= Math.max(s.roadReachM, 2.2 * g.step) + 10);
    const inAoi = g.aoi.containsXY(x, y);
    out.push({
      m: ((k + 0.5) * total) / n,
      x,
      y,
      grade,
      side,
      vegetation: vegetation.has(x, y),
      wetland: wetland.has(x, y),
      existing: cell >= 0 && (g.flags[cell]! & EXISTING) !== 0,
      outside: !inAoi && !atRoad,
      blocked: g.blockedBy(x, y) !== null || (g.blockedAt(x, y) && !atRoad),
    });
  }
  return out;
}

/** Where a line crosses watercourses (metres along it), crossings of one braided stream counted once. */
function waterCrossings(line: Line, g: Ground): number[] {
  const at: number[] = [];
  for (let i = 1; i < line.pts.length; i++) {
    const [ax, ay] = line.pts[i - 1]!;
    const [bx, by] = line.pts[i]!;
    const seen = new Set<string>();
    cellsAlong([ax, ay, bx, by], g.x0, g.y0, g.step, (c, r) => {
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return;
      const list = g.waterCells.get(r * g.cols + c) ?? [];
      for (let k = 0; k < list.length; k += 2) {
        const name = `${list[k]}:${list[k + 1]}`;
        if (seen.has(name)) continue;
        seen.add(name);
        const l = g.waterLines[list[k]!]!;
        const q = 2 * list[k + 1]!;
        const t = segmentsMeet(ax, ay, bx, by, l[q]!, l[q + 1]!, l[q + 2]!, l[q + 3]!);
        if (t !== null) at.push(line.cum[i - 1]! + t * (line.cum[i]! - line.cum[i - 1]!));
      }
    });
  }
  at.sort((a, b) => a - b);
  return at.filter((m, k) => k === 0 || m - at[k - 1]! > CROSSING_MERGE_M);
}

// ---------------------------------------------------------------------------------------------
// Running it.
// ---------------------------------------------------------------------------------------------

export class AccessTracksCancelled extends Error {
  constructor() {
    super('Drawing the access tracks was cancelled.');
  }
}

/** Runs the engine to the end without pausing (server, tests). */
export function planAccessTracksSync(input: AccessTrackInput, onProgress?: (p: AccessTrackProgress) => void): AccessTrackResult {
  const steps = accessTrackSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    onProgress?.(next.value);
  }
}

export interface AccessTrackOptions {
  onProgress?: (p: AccessTrackProgress) => void;
  /** Checked at every checkpoint; when `aborted` is true the run stops with AccessTracksCancelled. */
  signal?: { readonly aborted: boolean };
  /** Give the event loop a turn this often (ms), so a worker can receive "cancel". Default 30. */
  yieldEveryMs?: number;
}

/** setTimeout exists in Web Workers and in Node; this package is typed without either environment. */
const timers = globalThis as unknown as { setTimeout(callback: () => void, ms: number): unknown };

/** Runs the engine, pausing now and then so messages (cancel) get through. Works in a Web Worker and in Node. */
export async function planAccessTracks(input: AccessTrackInput, options: AccessTrackOptions = {}): Promise<AccessTrackResult> {
  const every = options.yieldEveryMs ?? 30;
  const steps = accessTrackSteps(input);
  let last = Date.now();
  for (;;) {
    if (options.signal?.aborted) throw new AccessTracksCancelled();
    const next = steps.next();
    if (next.done) return next.value;
    options.onProgress?.(next.value);
    if (Date.now() - last >= every) {
      await new Promise<void>((resolve) => timers.setTimeout(resolve, 0));
      last = Date.now();
    }
  }
}
