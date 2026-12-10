// The AOI export (docs/aoi-model.md, "Export (as built)"): one zip with the chosen parts of an AOI — layout,
// dwellings and setbacks, turbines / keep-outs / free land, grid, wetlands and Brolga, titles and parcel references,
// notes and next steps — in the chosen formats: Shapefile (ArcGIS), GeoJSON, CSV where it makes sense, one KMZ for
// Google Earth (a folder per part) and a short HTML report (each section's headline in words and a table per part).
// Coordinates are the stored lon/lat, GDA2020 (EPSG:7844); CSV points add easting/northing in the AOI's MGA zone.
// Nothing is written to the store. Owner names only when asked for. Preliminary prospecting information only.
import { MGA_DEFINITIONS, type MgaEpsg } from '@webgis/geometry/mga';
import proj4 from 'proj4';
import { shapefile, type DbfField, type DbfValue, type ShapeFeature, type ShapeKind } from './shapefile.ts';
import { legendHtml, legendPng, legendRows, qml } from './legend.ts';
import { zip } from './zip.ts';

export type Geom = ShapeFeature['geometry'];
/** An MGA zone the app supports (Victoria 54-55; Queensland and NSW 54-56). */
export type MgaZone = 54 | 55 | 56;

export interface ExportLayer {
  /** File name stem (letters, digits, underscores). */
  name: string;
  /** Section title for the report and the KMZ folder. */
  section: string;
  /** Plain words for the layer. */
  title: string;
  kind: ShapeKind | 'table';
  fields: (DbfField & { words: string })[];
  features: { geometry: Geom | null; values: Record<string, DbfValue> }[];
  /** Colour in the KMZ and the legend (#rrggbb); the default is by kind. */
  color?: string;
  /** Words in the legend (a coloured layer without them is not in it). */
  legend?: string;
}

export interface ExportPart {
  section: string;
  /** The section's headline in words. */
  headline: string[];
  layers: ExportLayer[];
  /** Extra files (e.g. notes.txt). */
  files?: { name: string; data: Buffer }[];
}

export type ExportFormat = 'shp' | 'geojson' | 'csv' | 'kmz' | 'html';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['shp', 'geojson', 'csv', 'kmz', 'html'];

const esc = (s: unknown): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const csvCell = (v: DbfValue): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function geojson(layer: ExportLayer): Buffer {
  return Buffer.from(
    JSON.stringify({
      type: 'FeatureCollection',
      name: `${layer.name} (GDA2020 EPSG:7844 longitude/latitude)`,
      features: layer.features.map((f) => ({ type: 'Feature', properties: f.values, geometry: f.geometry })),
    }),
    'utf8',
  );
}

function csv(layer: ExportLayer, zone: MgaZone): Buffer {
  const point = layer.kind === 'point';
  const project = proj4('EPSG:4326', MGA_DEFINITIONS[(7800 + zone) as MgaEpsg]);
  const head = [...layer.fields.map((f) => f.name), ...(point ? ['lon', 'lat', `easting_mga${zone}`, `northing_mga${zone}`] : [])];
  const lines = [head.join(',')];
  for (const f of layer.features) {
    const extra: string[] = [];
    if (point && f.geometry?.type === 'Point') {
      const [lon, lat] = f.geometry.coordinates as [number, number];
      const [x, y] = project.forward([lon, lat]) as [number, number];
      extra.push(lon.toFixed(7), lat.toFixed(7), x.toFixed(2), y.toFixed(2));
    }
    lines.push([...layer.fields.map((c) => csvCell(f.values[c.name])), ...extra].join(','));
  }
  return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');
}

// ---- KMZ (KML 2.2, one folder per part, one sub-folder per layer) ------------------------------
const KML_COLOURS: Record<string, string> = { point: 'ff2f6fd6', line: 'ff7b2cbf', polygon: 'ff1e90ff' };
const coords = (c: number[][]): string => c.map((p) => `${p[0]},${p[1]},0`).join(' ');
function kmlGeometry(g: Geom): string {
  switch (g.type) {
    case 'Point':
      return `<Point><coordinates>${g.coordinates[0]},${g.coordinates[1]},0</coordinates></Point>`;
    case 'LineString':
      return `<LineString><tessellate>1</tessellate><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
    case 'MultiLineString':
      return `<MultiGeometry>${g.coordinates.map((l) => `<LineString><tessellate>1</tessellate><coordinates>${coords(l)}</coordinates></LineString>`).join('')}</MultiGeometry>`;
    case 'Polygon':
    case 'MultiPolygon': {
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      const one = (rings: number[][][]): string =>
        `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(rings[0] ?? [])}</coordinates></LinearRing></outerBoundaryIs>${rings
          .slice(1)
          .map((r) => `<innerBoundaryIs><LinearRing><coordinates>${coords(r)}</coordinates></LinearRing></innerBoundaryIs>`)
          .join('')}</Polygon>`;
      return polys.length === 1 ? one(polys[0]!) : `<MultiGeometry>${polys.map(one).join('')}</MultiGeometry>`;
    }
  }
}

/** "#rrggbb" as KML's aabbggrr. */
const kmlColour = (hex: string): string => `ff${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;
/** Buffers and the AOI outline are drawn as an edge only (what they take is its own layer). */
const edgeOnly = (l: ExportLayer): boolean => l.name.startsWith('buffer_') || l.name === 'aoi_outline';
const styleOf = (l: ExportLayer): string => (l.color ? `${edgeOnly(l) ? 'e' : 'c'}${l.color.slice(1)}` : l.kind);

function kml(title: string, parts: ExportPart[], legend: boolean): string {
  const own = new Set(parts.flatMap((p) => p.layers.flatMap((l) => (l.color ? [l.color] : []))));
  const styles = [...Object.entries(KML_COLOURS), ...[...own].map((hex): [string, string] => [`c${hex.slice(1)}`, kmlColour(hex)])]
    .map(([k, c]) => `<Style id="${k}"><IconStyle><color>${c}</color><scale>0.8</scale></IconStyle><LineStyle><color>${c}</color><width>2</width></LineStyle><PolyStyle><color>40${c.slice(2)}</color></PolyStyle></Style>`)
    .join('') + [...own].map((hex) => `<Style id="e${hex.slice(1)}"><LineStyle><color>${kmlColour(hex)}</color><width>2</width></LineStyle><PolyStyle><fill>0</fill></PolyStyle></Style>`).join('');
  const overlay = legend ? '<ScreenOverlay><name>Legend</name><Icon><href>legend.png</href></Icon><overlayXY x="0" y="1" xunits="fraction" yunits="fraction"/><screenXY x="0.01" y="0.98" xunits="fraction" yunits="fraction"/><size x="0" y="0.55" xunits="fraction" yunits="fraction"/></ScreenOverlay>' : '';
  const folders = parts
    .map(
      (p) =>
        `<Folder><name>${esc(p.section)}</name><description>${esc(p.headline.join(' · '))}</description>${p.layers
          .filter((l) => l.kind !== 'table' && l.features.length)
          .map(
            (l) =>
              `<Folder><name>${esc(l.title)} (${l.features.length})</name>${l.name === 'limits_all' ? '<visibility>0</visibility>' : ''}${l.features
                .filter((f) => f.geometry)
                .map(
                  (f) =>
                    `<Placemark>${l.name === 'limits_all' ? '<visibility>0</visibility>' : ''}<name>${esc(f.values.name || f.values.rule || f.values.id || '')}</name><styleUrl>#${styleOf(l)}</styleUrl><ExtendedData>${l.fields
                      .map((c) => `<Data name="${esc(c.name)}"><value>${esc(f.values[c.name])}</value></Data>`)
                      .join('')}</ExtendedData>${kmlGeometry(f.geometry!)}</Placemark>`,
                )
                .join('')}</Folder>`,
          )
          .join('')}</Folder>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(title)}</name><description>Preliminary prospecting information only.</description>${styles}${overlay}${folders}</Document></kml>\n`;
}

// ---- HTML report ---------------------------------------------------------------------------------
function report(meta: ExportMeta, parts: ExportPart[]): string {
  const table = (l: ExportLayer): string => {
    const rows = l.features.slice(0, 300);
    return `<h3>${esc(l.title)} <small>(${l.features.length})</small></h3>${
      l.features.length
        ? `<table><thead><tr>${l.fields.map((f) => `<th title="${esc(f.words)}">${esc(f.name)}</th>`).join('')}</tr></thead><tbody>${rows
            .map((r) => `<tr>${l.fields.map((f) => `<td>${esc(r.values[f.name])}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>${l.features.length > rows.length ? `<p class="m">First ${rows.length} rows; every row is in the CSV / Shapefile.</p>` : ''}`
        : '<p class="m">None.</p>'
    }`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(meta.title)}</title>
<style>body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px;color:#1c2430}h1{font-size:22px}h2{font-size:18px;border-bottom:1px solid #ccd;padding-bottom:4px;margin-top:28px}h3{font-size:15px}table{border-collapse:collapse;width:100%;font-size:12px;margin:6px 0 12px}th,td{border:1px solid #d5d9e0;padding:3px 6px;text-align:left;vertical-align:top}th{background:#eef1f5}.m{color:#5b6878}.note{background:#fff6e0;padding:8px 10px;border-radius:6px}</style></head><body>
<h1>${esc(meta.title)}</h1><p class="m">${esc(meta.scopeWords)} · exported ${esc(meta.date)} by ${esc(meta.user)}</p>${meta.projectWords ? `<p><strong>${esc(meta.projectWords)}</strong></p>` : ''}
<p class="note">Preliminary prospecting information only. Not planning, engineering or legal advice.</p>
${parts.map((p) => `<h2>${esc(p.section)}</h2>${p.headline.map((h) => `<p><strong>${esc(h)}</strong></p>`).join('')}${p.layers.map(table).join('')}`).join('\n')}
</body></html>\n`;
}

export interface ExportMeta {
  title: string;
  aoiName: string;
  scopeWords: string;
  date: string;
  user: string;
  zone: MgaZone;
  ownerNames: boolean;
  /** "Existing ACCIONA wind farm · Operating (Example WF; RenewMap, 7 Dec 2026)", for an AOI linked to a real project. */
  projectWords?: string;
}

/** The files of one variation's export, under `prefix` (empty, or "<variation>/" for all variations). */
export function exportFiles(parts: ExportPart[], formats: readonly ExportFormat[], meta: ExportMeta, prefix = ''): { name: string; data: Buffer }[] {
  const files: { name: string; data: Buffer }[] = [];
  const on = new Set(formats);
  for (const p of parts) {
    for (const l of p.layers) {
      if (!l.features.length) continue;
      if (l.kind !== 'table' && on.has('shp'))
        files.push(...shapefile(`${prefix}shapefile/${l.name}`, l.kind, l.fields, l.features.filter((f) => f.geometry) as ShapeFeature[]), ...(l.color ? [{ name: `${prefix}shapefile/${l.name}.qml`, data: Buffer.from(qml(l), 'utf8') }] : []));
      if (l.kind !== 'table' && on.has('geojson')) files.push({ name: `${prefix}geojson/${l.name}.geojson`, data: geojson(l) });
      // CSV: every layer's attributes (points with their coordinates); tables always (they have no other form).
      if (on.has('csv') || l.kind === 'table') files.push({ name: `${prefix}csv/${l.name}.csv`, data: csv(l, meta.zone) });
    }
    for (const f of p.files ?? []) files.push({ name: `${prefix}${f.name}`, data: f.data });
  }
  const rows = legendRows(parts);
  const picture = rows.length ? legendPng(meta.title, rows) : null;
  if (picture) files.push({ name: `${prefix}legend.html`, data: Buffer.from(legendHtml(meta.title, rows, [`${meta.scopeWords} · exported ${meta.date}`]), 'utf8') }, { name: `${prefix}legend.png`, data: picture });
  if (on.has('kmz')) files.push({ name: `${prefix}${safeStem(meta.title)}.kmz`, data: zip([{ name: 'doc.kml', data: Buffer.from(kml(meta.title, parts, !!picture), 'utf8') }, ...(picture ? [{ name: 'legend.png', data: picture }] : [])]) });
  if (on.has('html')) files.push({ name: `${prefix}report.html`, data: Buffer.from(report(meta, parts), 'utf8') });
  return files;
}

export const safeStem = (s: string): string => s.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'AOI';

/** README: what each file holds, its fields, the coordinate system, date, version and the preliminary note. */
export function exportReadme(meta: ExportMeta, variations: { name: string; version: number; parts: ExportPart[]; prefix: string }[], formats: readonly ExportFormat[]): string {
  const lines = [
    `${meta.title} — preliminary prospecting information only`,
    '',
    `AOI: ${meta.aoiName}`,
    ...(meta.projectWords ? [`ACCIONA project: ${meta.projectWords}`] : []),
    `Scope: ${meta.scopeWords}`,
    `Exported: ${meta.date} by ${meta.user}`,
    `Formats: ${formats.map((f) => ({ shp: 'Shapefile', geojson: 'GeoJSON', csv: 'CSV', kmz: 'KMZ (Google Earth)', html: 'HTML report' })[f]).join(', ')}`,
    `Owner names: ${meta.ownerNames ? 'INCLUDED (personal information: share with care)' : 'not included'}`,
    '',
    'Coordinate system',
    '  Shapefiles: GDA2020 geographic, EPSG:7844 (the .prj says so).',
    '  GeoJSON and KMZ: the same GDA2020 longitude/latitude (readers that assume WGS84 are about 1.5 m off in Victoria).',
    `  CSV points: lon/lat in GDA2020 and easting/northing in GDA2020 / MGA zone ${meta.zone} (EPSG:78${meta.zone}), the zone of the AOI's centre.`,
    '',
  ];
  for (const v of variations) {
    lines.push(`Variation "${v.name}", version ${v.version}${v.prefix ? ` (folder ${v.prefix})` : ''}`);
    for (const p of v.parts) {
      lines.push(`  ${p.section}: ${p.headline.join(' · ')}`);
      for (const l of p.layers) {
        lines.push(`    ${l.name}: ${l.title}, ${l.features.length} ${l.kind === 'table' ? 'rows' : `${l.kind}s`}${l.features.length ? '' : ' (no file: none)'}`);
        for (const f of l.fields) lines.push(`      ${f.name.padEnd(10)} ${f.words}`);
      }
      for (const f of p.files ?? []) lines.push(`    ${f.name}`);
    }
    lines.push('');
  }
  if (variations.some((v) => legendRows(v.parts).length)) lines.push('Legend: legend.html (opens in any browser) and legend.png. The KMZ shows it on the map. QGIS reads the .qml beside each shapefile', 'and uses the same colours; in ArcGIS set the colours from the legend.', '');
  lines.push('Distances, setbacks and free land are preliminary screening results, not planning advice. One parcel\'s title never proves ownership of a whole property.', '');
  return lines.join('\r\n');
}
