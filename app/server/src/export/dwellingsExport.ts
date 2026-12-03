// "Export dwellings…" for the company GIS team (ArcGIS): one zip with the dwelling points (Shapefile, GeoJSON, CSV),
// the setback circles (Shapefile, GeoJSON) when asked, and a README. Coordinates are the stored lon/lat, GDA2020
// (EPSG:7844); the CSV adds MGA easting/northing in the zone of the AOI's centre (Victoria: 54 west of 144°E, else 55;
// Queensland and NSW also 56 east of 150°E). Pure apart from what the caller passes in.
// Preliminary prospecting information only. Notes are left out unless asked for (they can hold personal details).
import {
  circleRing,
  DEFAULT_SETBACKS,
  deriveDwellings,
  type Candidate,
  type DwellingRecord,
  type EffectiveDwelling,
  type MultiPolygon,
  type Polygon,
} from '@webgis/geometry/dwellings';
import { epsgForLon, MGA_DEFINITIONS, zoneOf } from '@webgis/geometry/mga';
import proj4 from 'proj4';
import type { MgaZone } from './aoiExport.ts';
import { shapefile, type DbfField, type ShapeFeature } from './shapefile.ts';

/** The MGA zone of an AOI's centre: 54 west of 144°E (EPSG:7854), 55 to 150°E (EPSG:7855), 56 east of that (EPSG:7856). */
export function mgaZone(centreLon: number): MgaZone {
  return zoneOf(epsgForLon(centreLon)) as MgaZone;
}
import { zip } from './zip.ts';

export interface DwellingExportOptions {
  /** "checked": checked dwellings only (default); "all": everything shown in the section. */
  scope: 'checked' | 'all';
  circles: boolean;
  notes: boolean;
}

export interface DwellingExportInput {
  aoiName: string;
  variationName: string;
  version: number;
  boundary: Polygon | MultiPolygon | null | undefined;
  candidates: readonly Candidate[];
  records: readonly DwellingRecord[];
  setbacks: unknown;
  user: string;
  now: Date;
  options: DwellingExportOptions;
}

function readSetbacks(value: unknown): { internalM: number; externalM: number } {
  const v = (value ?? {}) as Record<string, unknown>;
  const pick = (k: 'internalM' | 'externalM'): number => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : DEFAULT_SETBACKS[k]);
  return { internalM: pick('internalM'), externalM: pick('externalM') };
}

const TYPE: Record<string, string> = { unverified: 'Not checked', house: 'House', shed: 'Shed', nothing: 'Nothing there', other: 'Other' };
const REASON: Record<string, string> = { agreement: 'Agreement with owner', involved: 'Involved landowner', other: 'Other' };

export const POINT_FIELDS: DbfField[] = [
  { name: 'id', type: 'C', length: 40 },
  { name: 'type', type: 'C', length: 16 },
  { name: 'where', type: 'C', length: 12 },
  { name: 'setback_m', type: 'N', length: 8 },
  { name: 'sb_basis', type: 'C', length: 16 },
  { name: 'sb_reason', type: 'C', length: 24 },
  { name: 'checked', type: 'C', length: 3 },
  { name: 'chk_by', type: 'C', length: 40 },
  { name: 'chk_date', type: 'C', length: 10 },
  { name: 'added', type: 'C', length: 16 },
  { name: 'aoi', type: 'C', length: 80 },
  { name: 'variation', type: 'C', length: 80 },
  { name: 'version', type: 'N', length: 6 },
];
const NOTE_FIELD: DbfField = { name: 'note', type: 'C', length: 254 };

function basis(d: EffectiveDwelling): string {
  const e = d.exception;
  if (e?.use === 'own') return 'Own distance';
  if (e?.use === 'inside') return 'Inside distance';
  if (e?.use === 'nearby') return 'Nearby distance';
  return 'Default';
}

/** Field values of one dwelling (shapefile names, at most 10 characters). */
export function dwellingValues(d: EffectiveDwelling, input: Pick<DwellingExportInput, 'aoiName' | 'variationName' | 'version' | 'options'>): Record<string, string | number> {
  const r = d.record;
  const checked = d.class !== 'unverified';
  const v: Record<string, string | number> = {
    id: r?.id ?? d.key,
    type: TYPE[d.class] ?? d.class,
    where: d.internal ? 'Inside AOI' : 'Nearby',
    setback_m: d.radiusM,
    sb_basis: basis(d),
    sb_reason: d.exception ? (REASON[d.exception.reason] ?? '') : '',
    checked: checked ? 'Yes' : 'No',
    chk_by: checked ? (r?.by ?? '') : '',
    chk_date: checked && r?.at ? r.at.slice(0, 10) : '',
    added: r && r.candidateId === null ? 'By hand' : 'Reference layer',
    aoi: input.aoiName,
    variation: input.variationName,
    version: input.version,
  };
  if (input.options.notes) v.note = [r?.note, d.exception?.note].filter(Boolean).join(' — ');
  return v;
}

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const safeName = (s: string): string => s.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'AOI';

function readme(input: DwellingExportInput, points: number, circles: number, fields: DbfField[], zone: MgaZone): string {
  const date = input.now.toISOString().slice(0, 10);
  return [
    'Dwellings export — preliminary prospecting information only',
    '',
    `AOI: ${input.aoiName}`,
    `Variation: ${input.variationName}`,
    `Version: ${input.version}`,
    `Exported: ${date} by ${input.user}`,
    `Included: ${input.options.scope === 'checked' ? 'checked dwellings only' : 'every dwelling shown in the Dwellings section (checked and not checked)'} (${points} points)`,
    input.options.circles ? `Setback circles: ${circles} (dwellings with a setback above 0 m)` : 'Setback circles: not included',
    `Notes: ${input.options.notes ? 'included (they may hold personal details; handle with care)' : 'not included'}`,
    '',
    'Files',
    '  dwellings_points.shp/.shx/.dbf/.prj/.cpg   points, Shapefile (open in ArcGIS Pro or add to ArcGIS Online as a zipped shapefile)',
    '  dwellings_points.geojson                   the same points as GeoJSON',
    `  dwellings_points.csv                       the same points as a table, with lon/lat and easting_mga${zone}/northing_mga${zone}`,
    ...(input.options.circles ? ['  dwelling_setbacks.shp/... and .geojson      the setback circles as polygons (true circles, at least 64 sides)'] : []),
    '',
    'Coordinate system',
    '  Shapefiles: GDA2020 geographic, EPSG:7844 (the .prj says so; ArcGIS places them exactly).',
    '  GeoJSON: the same GDA2020 longitude/latitude. GeoJSON readers assume WGS84, which differs from GDA2020 by about',
    '  1.5 m in Victoria; use the shapefile when that matters.',
    `  CSV: lon/lat in GDA2020 and easting/northing in GDA2020 / MGA zone ${zone} (EPSG:78${zone}), the zone of the AOI's centre`,
    zone === 56 ? '  (zone 54 west of 144°E, 55 from 144°E to 150°E, 56 east of 150°E).' : '  (zone 54 west of 144°E, zone 55 east of it).',
    '',
    'Fields',
    ...fields.map((f) => `  ${f.name.padEnd(10)} ${FIELD_WORDS[f.name] ?? ''}`),
    '',
    'Setbacks: houses take the AOI\'s inside / nearby distance; sheds and other buildings none unless given their own;',
    '"Nothing there" none. These are preliminary screening distances, not planning advice.',
    '',
  ].join('\r\n');
}

export const FIELD_WORDS: Record<string, string> = {
  id: 'record id (or the reference building id when not touched)',
  type: 'House / Shed / Nothing there / Other / Not checked',
  where: 'Inside AOI / Nearby (within 2 km)',
  setback_m: 'setback distance in force, metres (0 = none)',
  sb_basis: 'Default / Own distance / Inside distance / Nearby distance',
  sb_reason: 'reason for a different setback',
  checked: 'Yes when a person said what it is',
  chk_by: 'who checked it',
  chk_date: 'when (YYYY-MM-DD)',
  added: 'By hand / Reference layer (building cluster index)',
  aoi: 'AOI name',
  variation: 'variation name',
  version: 'AOI version exported',
  note: 'notes (only when asked for)',
};

/** The zip (file name and bytes). */
export function exportDwellings(input: DwellingExportInput): { fileName: string; data: Buffer; points: number; circles: number } {
  const all = deriveDwellings(input.boundary, input.candidates as Candidate[], input.records as DwellingRecord[], readSetbacks(input.setbacks));
  const chosen = input.options.scope === 'checked' ? all.filter((d) => d.class !== 'unverified') : all;
  const fields = input.options.notes ? [...POINT_FIELDS, NOTE_FIELD] : POINT_FIELDS;
  const points: ShapeFeature[] = chosen.map((d) => ({ geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, values: dwellingValues(d, input) }));
  const files: { name: string; data: Buffer }[] = [...shapefile('dwellings_points', 'point', fields, points)];
  const gj = (features: ShapeFeature[]): Buffer =>
    Buffer.from(JSON.stringify({ type: 'FeatureCollection', name: 'GDA2020 (EPSG:7844) longitude/latitude', features: features.map((f) => ({ type: 'Feature', properties: f.values, geometry: f.geometry })) }), 'utf8');
  files.push({ name: 'dwellings_points.geojson', data: gj(points) });
  const lons = chosen.map((d) => d.lon);
  const centre = input.boundary ? centreLon(input.boundary) : lons.length ? (Math.min(...lons) + Math.max(...lons)) / 2 : 145;
  const zone = mgaZone(centre);
  const project = proj4('EPSG:4326', MGA_DEFINITIONS[epsgForLon(centre)]);
  const head = [...fields.map((f) => f.name), 'lon', 'lat', `easting_mga${zone}`, `northing_mga${zone}`];
  const lines = [head.join(',')];
  for (const [i, d] of chosen.entries()) {
    const [x, y] = project.forward([d.lon, d.lat]) as [number, number];
    lines.push([...fields.map((f) => csvCell(points[i]!.values[f.name])), d.lon.toFixed(7), d.lat.toFixed(7), x.toFixed(2), y.toFixed(2)].join(','));
  }
  files.push({ name: 'dwellings_points.csv', data: Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8') });
  let circles = 0;
  if (input.options.circles) {
    const polys: ShapeFeature[] = chosen
      .filter((d) => d.radiusM > 0)
      .map((d) => {
        const v = dwellingValues(d, input);
        return { geometry: { type: 'Polygon', coordinates: [circleRing(d.lon, d.lat, d.radiusM) as number[][]] }, values: { id: v.id!, type: v.type!, where: v.where!, setback_m: v.setback_m!, sb_basis: v.sb_basis!, aoi: v.aoi!, version: v.version! } };
      });
    circles = polys.length;
    const circleFields: DbfField[] = POINT_FIELDS.filter((f) => ['id', 'type', 'where', 'setback_m', 'sb_basis', 'aoi', 'version'].includes(f.name));
    files.push(...shapefile('dwelling_setbacks', 'polygon', circleFields, polys));
    files.push({ name: 'dwelling_setbacks.geojson', data: gj(polys) });
  }
  files.push({ name: 'README.txt', data: Buffer.from(readme(input, chosen.length, circles, fields, zone), 'utf8') });
  const fileName = `${safeName(input.aoiName)}_dwellings_${input.now.toISOString().slice(0, 10)}.zip`;
  return { fileName, data: zip(files, input.now), points: chosen.length, circles };
}

function centreLon(g: Polygon | MultiPolygon): number {
  let w = Infinity;
  let e = -Infinity;
  const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
  for (const ring of rings)
    for (const p of ring) {
      w = Math.min(w, p[0]!);
      e = Math.max(e, p[0]!);
    }
  return (w + e) / 2;
}
