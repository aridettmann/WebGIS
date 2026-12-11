// "Import layout" (Turbines): points out of every kind of file, as turbines, in a layout of their own (invented data).
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { toMga } from '@webgis/geometry/mga';
import { DEFAULT_TURBINE, DEFAULT_WIND, findProblems, normaliseTurbineModel, type StoredTurbine } from '@webgis/geometry/turbines';
import { MAX_LAYOUTS, importLayout as addImported, type TurbineLayouts } from '@webgis/geometry/turbineLayouts';
import { setDropTaker, stopStrayDrops } from '../localFiles/strayDrop';
import { pointsToTurbines, readPointSets, tableSet, togetherSet, type PointSet } from '../turbines/layoutPoints';

const { useStore } = await import('../state/store');
const { turbineActions, setWorkerFactory, resetTurbineSession } = await import('../turbines/turbineActions');
const { importLayoutFiles, useLayoutImport } = await import('../turbines/LayoutImport');
const { useTurbineUi } = await import('../turbines/turbineUi');

/** A ZIP with its entries stored as they are. */
function zip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [n, content] of Object.entries(files)) {
    const name = enc.encode(n);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(26, name.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(16, offset, true);
  return new Uint8Array(Buffer.concat([...parts, ...central, new Uint8Array(end.buffer)]));
}
const file = (name: string, data: string | Uint8Array<ArrayBuffer>): { name: string; blob: Blob } => ({ name, blob: new Blob([data]) });

/** A shapefile of points. */
function shp(points: [number, number][]): Uint8Array<ArrayBuffer> {
  const v = new DataView(new ArrayBuffer(100 + points.length * 28));
  points.forEach(([x, y], i) => {
    const at = 100 + i * 28;
    v.setInt32(at, i + 1, false);
    v.setInt32(at + 4, 10, false);
    v.setInt32(at + 8, 1, true);
    v.setFloat64(at + 12, x, true);
    v.setFloat64(at + 20, y, true);
  });
  return new Uint8Array(v.buffer);
}
const LL_PRJ = 'GEOGCS["GCS_GDA_1994",DATUM["D_GDA_1994"]]';

const pm = (name: string, lon: number, lat = -37.9): string => `<Placemark><name>${name}</name><Point><coordinates>${lon},${lat},0</coordinates></Point></Placemark>`;
const AREA = '<Placemark><name>Site</name><Polygon><outerBoundaryIs><LinearRing><coordinates>142,-37 142.1,-37 142.1,-37.1 142,-37</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>';
const FOLDERS = `<kml><Document><name>doc</name><Folder><name>Masts</name>${pm('M1', 142.2)}</Folder><Folder><name>Layouts</name><Folder><name>Turbines v3 &amp; spare</name>${pm('WTG 1', 142)}${pm('WTG 2', 142.01)}</Folder></Folder>${AREA}</Document></kml>`;

describe('points out of a file', () => {
  it('a KMZ is read by folder, the likeliest turbines first, areas left aside', async () => {
    const sets = await readPointSets([file('Example Hill.kmz', zip({ 'doc.kml': FOLDERS }))]);
    expect(sets.map((s) => [s.name, s.points.length])).toEqual([['Turbines v3 & spare', 2], ['Masts', 1]]);
    const { turbines } = pointsToTurbines(sets[0]!, null);
    expect(turbines).toEqual([
      { id: 'WTG-1', lon: 142, lat: -37.9, kept: true },
      { id: 'WTG-2', lon: 142.01, lat: -37.9, kept: true },
    ]);
    expect(togetherSet('all', sets).points).toHaveLength(3);
  });

  it('a KMZ without folders takes the name of the file', async () => {
    const sets = await readPointSets([file('Example Hill.kmz', zip({ 'doc.kml': `<kml><Document>${pm('A', 142)}${AREA}</Document></kml>` }))]);
    expect(sets.map((s) => [s.name, s.points.length, s.otherShapes])).toEqual([['Example Hill', 1, 1]]);
    expect(pointsToTurbines(sets[0]!, null).notes).toEqual(['1 line or area left out.']);
  });

  it('a shapefile: zipped in a folder beside a README, or its parts picked together; alone without .prj it says what is missing', async () => {
    const parts = { 'GIS/Layout.shp': shp([[142, -37.9], [142.01, -37.9]]), 'GIS/Layout.prj': LL_PRJ, 'README.txt': 'hello' };
    expect((await readPointSets([file('a.zip', zip(parts))])).map((s) => [s.name, s.points.length])).toEqual([['Layout', 2]]);
    const grid = shp([[588_000, 5_804_000]]);
    const prj = 'PROJCS["GDA_1994_MGA_Zone_54",GEOGCS["GCS_GDA_1994"]]';
    const [set] = await readPointSets([file('T.prj', prj), file('T.SHP', grid)]);
    expect(set!.points[0]!.lon).toBeCloseTo(142.0, 1);
    await expect(readPointSets([file('T.shp', grid)])).rejects.toThrow('needs its .prj file');
    await expect(readPointSets([file('T.dbf', 'x')])).rejects.toThrow('only part of a shapefile');
  });

  it('a GeoPackage gives each layer that has points', async () => {
    const gpkg = readFileSync(new URL('./fixtures/layers.gpkg', import.meta.url));
    const sets = await readPointSets([file('layers.gpkg', new Uint8Array(gpkg))]);
    expect(sets.length).toBeGreaterThan(0);
    expect(sets.every((s) => s.points.length > 0)).toBe(true);
  });

  it('a CSV with a title above its headings, in eastings and northings, with or without a zone', async () => {
    const [x, y] = toMga(146.5, -37.9); // zone 55
    const [set] = await readPointSets([file('wtg.csv', `Example Hill\n\nWTG;Easting (m);Northing (m)\nT-1;${x};${y}\nT-2;;\n`)], [146, -38]);
    expect(set!.points[0]!.lon).toBeCloseTo(146.5, 6);
    expect(set!.points[0]!.lat).toBeCloseTo(-37.9, 6);
    expect(set!.notes).toEqual(['1 row without a readable position left out.', 'The file does not name its map zone; MGA zone 55 puts the points at this AOI.']);
    // Western Victoria is in zone 54, though the app works every Victorian AOI in zone 55.
    expect(tableSet([['E', 'N'], ['588000', '5804000']], 't', [142, -37.9])!.points[0]!.lon).toBeCloseTo(142.0, 2);
    const zoned = tableSet([['ID', 'X', 'Y', 'Zone'], ['1', '500000', '6000000', '54']], 't')!;
    expect(zoned.points[0]!.lon).toBeCloseTo(141, 6); // the middle of zone 54
    expect(zoned.notes).toEqual([]);
    expect(tableSet([['a', 'b'], ['1', '2']], 't')).toBeNull();
  });

  it('an Excel workbook: the sheet with positions', async () => {
    const sheet = (rows: string): string => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
    const book = zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Layout" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Turbine</t></si><si><r><t>Lat</t></r><r><t>itude</t></r></si><si><t>Longitude</t></si></sst>',
      'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>Hello</t></is></c></row>'),
      'xl/worksheets/sheet2.xml': sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="2"><c r="A2"><v>7</v></c><c r="B2" s="1"/><c r="C2"><v>-37.9</v></c><c r="D2"><v>142.5</v></c></row>'),
    });
    const [set] = await readPointSets([file('book.xlsx', book)]);
    expect(pointsToTurbines(set!, null).turbines).toEqual([{ id: '7', lon: 142.5, lat: -37.9, kept: true }]);
  });

  it('GPX waypoints, GeoJSON multi-points', async () => {
    const gpx = '<gpx><wpt lat="-37.9" lon="142"><name>A</name></wpt><wpt lon="142.1" lat="-37.9"/><trk/></gpx>';
    expect((await readPointSets([file('a.gpx', gpx)]))[0]).toMatchObject({ otherShapes: 1, points: [{ lon: 142, lat: -37.9 }, { lon: 142.1, lat: -37.9 }] });
    const json = JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: [[142, -37.9], [142.1, -37.9]] } });
    expect((await readPointSets([file('a.geojson', json)]))[0]!.points).toHaveLength(2);
  });

  it('a file without points, or of another kind, says so', async () => {
    await expect(readPointSets([file('a.kml', `<kml>${AREA}</kml>`)])).rejects.toThrow('no points');
    await expect(readPointSets([file('a.docx', 'x')])).rejects.toThrow('No turbine positions found');
  });
});

const P = (lon: number, props: Record<string, unknown> = {}) => ({ lon, lat: -37.9, props });
const SET = (points: PointSet['points']): PointSet => ({ name: 's', points, otherShapes: 0, notes: [] });

describe('points as turbines', () => {
  it('repeated points once, far points left out, names only when every one differs', () => {
    const r = pointsToTurbines(SET([P(142, { Name: 'A' }), P(142.000001, { Name: 'B' }), P(142.1, { Name: 'A' }), P(0)]), [141, -39, 143, -37]);
    expect(r.turbines.map((t) => t.id)).toEqual(['T001', 'T002']);
    expect(r.notes).toEqual(['1 repeated point left out.', '1 point far from this AOI left out.']);
    expect(() => pointsToTurbines(SET([P(150)]), [141, -39, 143, -37])).toThrow('near this AOI');
  });
  it('a row number column is not taken for a turbine name', () => {
    expect(pointsToTurbines(SET([P(142, { fid: 1 }), P(142.1, { fid: 2 })]), null).turbines.map((t) => t.id)).toEqual(['T001', 'T002']);
  });
});

const T = (id: string, lon: number): StoredTurbine => ({ id, lon, lat: -37.9, kept: true });

describe('the spacing ellipses as a guide', () => {
  const guide = { ...DEFAULT_TURBINE, guideSpacing: true as const };
  const two = [T('A', 142), T('B', 142.006)]; // about 530 m apart
  it('a turbine inside an ellipse is not a problem; one closer than the minimum is', () => {
    expect(findProblems(two, DEFAULT_TURBINE, DEFAULT_WIND, null).map((p) => p.kind)).toEqual(['in-ellipse', 'in-ellipse']);
    expect(findProblems(two, guide, DEFAULT_WIND, null)).toEqual([]);
    expect(findProblems([T('A', 142), T('B', 142.002)], guide, DEFAULT_WIND, null).map((p) => p.kind)).toEqual(['too-close', 'too-close']);
  });
  it('the same for existing wind farms’ turbines', () => {
    const existing = [{ id: 'e', lon: 142.006, lat: -37.9, project: 'Example', stage: 'operating' as const, rotorM: 100, alongM: 1400, acrossM: 600, angleDeg: 0 }];
    expect(findProblems([T('A', 142)], DEFAULT_TURBINE, DEFAULT_WIND, null, existing)).toHaveLength(1);
    expect(findProblems([T('A', 142)], guide, DEFAULT_WIND, null, existing)).toEqual([]);
    expect(findProblems([T('A', 142.004)], guide, DEFAULT_WIND, null, existing)[0]!.message).toContain('the minimum is 300 m');
  });
  it('is kept in the stored model, and absent from others', () => {
    expect(normaliseTurbineModel(guide)).toEqual(guide);
    expect('guideSpacing' in normaliseTurbineModel({ ...DEFAULT_TURBINE })).toBe(false);
  });
});

describe('an imported layout beside the others', () => {
  const entry = { turbines: [T('A', 142)], turbine: DEFAULT_TURBINE };
  it('takes a free name, and stops at the most layouts', () => {
    let l: TurbineLayouts = { active: 'layout-1', layouts: [{ id: 'layout-1', name: 'Layout A', ...entry }] };
    for (let i = 1; i < MAX_LAYOUTS; i++) l = addImported(l, entry, 'design', entry)!;
    expect(l.layouts.slice(0, 4).map((x) => x.name)).toEqual(['Layout A', 'design', 'design 2', 'design 3']);
    expect(addImported(l, entry, 'design', entry)).toBeNull();
  });
});

describe('import in the Turbines section', () => {
  const stored = { version: 1, savedAt: '', savedBy: 't', label: 'x', pieces: [], turbines: [] as StoredTurbine[], keepOuts: [], settings: {} };
  const open = (id: string): void => {
    const ring = [[141.9, -38], [142.3, -38], [142.3, -37.8], [141.9, -37.8], [141.9, -38]];
    useStore.setState({ editor: null, openAoi: { id, variationId: 'v1', detail: null, version: { ...stored, derived: { boundary: { type: 'Polygon', coordinates: [ring] } } } as never, land: null, error: null, sections: ['turbines'], focus: 'turbines' } });
  };
  beforeAll(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{"error":{"code":"x","message":"x"}}', { status: 404 }))));
    setWorkerFactory(() => null);
    open('aoi-1');
  });
  afterAll(() => {
    resetTurbineSession();
    useStore.setState({ openAoi: null, turbines: null });
    vi.unstubAllGlobals();
  });
  const csv = (name: string, rows: string): File => new File([`name,lat,lon\n${rows}`], name);
  const tv = () => useStore.getState().turbines!;
  const names = () => tv().layouts.layouts.map((l) => l.name);

  it('fills an empty layout, then adds beside it; turbines can be moved; undo takes it back', async () => {
    await importLayoutFiles([csv('First.csv', 'A,-37.9,142\nB,-37.9,142.05\n')]);
    expect(names()).toEqual(['First']);
    expect(tv().turbines.map((t) => [t.id, t.kept])).toEqual([['A', true], ['B', true]]);
    expect(tv().settings.turbine.guideSpacing).toBe(true);
    expect(useLayoutImport.getState().done).toContain('Imported 2 turbines as “First”');
    turbineActions.moveTurbine('A', 142.01, -37.91);
    expect(tv().turbines[0]).toMatchObject({ id: 'A', lon: 142.01, lat: -37.91 });
    await importLayoutFiles([csv('Second.csv', 'C,-37.9,142.1\n')]);
    expect(names()).toEqual(['First', 'Second']);
    expect(tv().turbines.map((t) => t.id)).toEqual(['C']);
    turbineActions.undo();
    expect(names()).toEqual(['First']);
    expect(tv().turbines[0]).toMatchObject({ lon: 142.01 });
  });

  it('a file for somewhere else changes nothing and says so', async () => {
    const before = tv().turbines;
    await importLayoutFiles([csv('Far.csv', 'A,-20,130\n')]);
    expect(useLayoutImport.getState().error).toContain('near this AOI');
    expect(tv().turbines).toBe(before);
  });

  it('several sets of points ask first', async () => {
    const before = tv().turbines;
    await importLayoutFiles([new File([zip({ 'doc.kml': FOLDERS })], 'x.kmz')]);
    expect(useLayoutImport.getState().choice!.sets.map((s) => s.name)).toEqual(['Turbines v3 & spare', 'Masts']);
    expect(tv().turbines).toBe(before);
  });

  it('a file dropped in the window goes to the section that takes it', () => {
    const on: Record<string, (e: unknown) => void> = {};
    const stop = stopStrayDrops({ addEventListener: (k: string, f: never) => void (on[k] = f), removeEventListener: () => undefined } as never);
    const take = vi.fn(() => true);
    setDropTaker(take);
    const f = csv('a.csv', '');
    useStore.setState({ notice: null });
    on.drop!({ defaultPrevented: false, preventDefault: () => undefined, dataTransfer: { types: ['Files'], files: [f] } });
    expect(take).toHaveBeenCalledWith([f]);
    expect(useStore.getState().notice).toBeNull();
    setDropTaker(null);
    stop();
    expect(useTurbineUi.getState().hidden).toContain('ellipses');
  });
});
