// "Add a local file": GeoJSON, KML / KMZ, zipped shapefile (MGA 55) and CSV points, read in memory (invented data).
import { deflateRawSync } from 'node:zlib';
import proj4 from 'proj4';
import { describe, expect, it, vi } from 'vitest';
import { readCsvPoints, readGeoJson, readKml, readLocalFile, unzipEntries } from '../localFiles/readers';

function zip(files: { name: string; data: Uint8Array }[]): ArrayBuffer {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const comp = new Uint8Array(deflateRawSync(f.data));
    const name = new TextEncoder().encode(f.name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, 8, true);
    local.setUint32(18, comp.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, comp);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(10, 8, true);
    c.setUint32(20, comp.length, true);
    c.setUint32(24, f.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out.buffer;
}

/** A one-polygon shapefile (a 1 km square in MGA zone 55, clockwise) with one text attribute. */
function shapefile(): { shp: Uint8Array; dbf: Uint8Array } {
  const ring = [[300000, 5800000], [300000, 5801000], [301000, 5801000], [301000, 5800000], [300000, 5800000]];
  const content = 44 + 4 + ring.length * 16;
  const shp = new DataView(new ArrayBuffer(100 + 8 + content));
  shp.setInt32(0, 9994, false);
  shp.setInt32(24, (100 + 8 + content) / 2, false);
  shp.setInt32(100, 1, false);
  shp.setInt32(104, content / 2, false);
  shp.setInt32(108, 5, true);
  shp.setInt32(108 + 36, 1, true);
  shp.setInt32(108 + 40, ring.length, true);
  shp.setInt32(108 + 44, 0, true);
  ring.forEach(([x, y], i) => {
    shp.setFloat64(108 + 48 + i * 16, x!, true);
    shp.setFloat64(108 + 48 + i * 16 + 8, y!, true);
  });
  const dbf = new Uint8Array(32 + 32 + 1 + 1 + 10);
  const v = new DataView(dbf.buffer);
  v.setUint32(4, 1, true);
  v.setUint16(8, 65, true);
  v.setUint16(10, 11, true);
  dbf.set(new TextEncoder().encode('NAME'), 32);
  dbf[32 + 11] = 'C'.charCodeAt(0);
  dbf[32 + 16] = 10;
  dbf[64] = 0x0d;
  dbf.set(new TextEncoder().encode(' Site A    '), 65);
  return { shp: new Uint8Array(shp.buffer), dbf };
}

const file = (name: string, data: ArrayBuffer | string) => {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
  return { name, size: buf.byteLength, arrayBuffer: async () => buf as ArrayBuffer };
};

describe('local files', () => {
  it('reads GeoJSON (and converts a stated MGA zone)', () => {
    const r = readGeoJson(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'Point', coordinates: [144, -37] } }] }));
    expect(r.fc.features).toHaveLength(1);
    const mga = readGeoJson(JSON.stringify({ type: 'FeatureCollection', crs: { properties: { name: 'urn:ogc:def:crs:EPSG::7855' } }, features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [300000, 5800000] } }] }));
    const [lon, lat] = (mga.fc.features[0]!.geometry as { coordinates: number[] }).coordinates;
    expect(lon).toBeCloseTo(144.73, 1);
    expect(lat).toBeCloseTo(-37.93, 1);
    expect(() => readGeoJson(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [300000, 5800000] } }] }))).toThrow(/not longitude\/latitude/);
  });

  it('reads KML placemarks with names and extended data, and KMZ', async () => {
    const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>Mast &amp; hut</name><ExtendedData><Data name="height"><value>80</value></Data></ExtendedData><Point><coordinates>144.1,-37.2,0</coordinates></Point></Placemark>
      <Placemark><name>Area</name><Polygon><outerBoundaryIs><LinearRing><coordinates>144,-37 144.1,-37 144.1,-37.1 144,-37</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
      <Placemark><name>Two</name><MultiGeometry><Point><coordinates>144,-37</coordinates></Point><LineString><coordinates>144,-37 145,-38</coordinates></LineString></MultiGeometry></Placemark>
    </Document></kml>`;
    const r = readKml(kml);
    expect(r.fc.features.map((f) => f.geometry.type)).toEqual(['Point', 'Polygon', 'LineString', 'Point']);
    expect(r.fc.features[0]!.properties).toEqual({ name: 'Mast & hut', height: '80' });
    const kmz = await readLocalFile(file('site.kmz', zip([{ name: 'doc.kml', data: new TextEncoder().encode(kml) }])));
    expect(kmz.format).toBe('KMZ');
    expect(kmz.fc.features).toHaveLength(4);
  });

  it('reads a zipped shapefile in MGA zone 55 with its attributes', async () => {
    const { shp, dbf } = shapefile();
    const prj = 'PROJCS["GDA2020_MGA_Zone_55",GEOGCS["GCS_GDA2020"]]';
    const entries = await unzipEntries(zip([{ name: 'sites/site.shp', data: shp }, { name: 'sites/site.dbf', data: dbf }, { name: 'sites/site.prj', data: new TextEncoder().encode(prj) }]));
    expect(entries.map((e) => e.name)).toEqual(['sites/site.shp', 'sites/site.dbf', 'sites/site.prj']);
    const r = await readLocalFile(file('sites.zip', zip([{ name: 'site.shp', data: shp }, { name: 'site.dbf', data: dbf }, { name: 'site.prj', data: new TextEncoder().encode(prj) }])));
    expect(r.format).toBe('Shapefile');
    expect(r.fc.features[0]!.properties).toEqual({ NAME: 'Site A' });
    const g = r.fc.features[0]!.geometry as { type: string; coordinates: number[][][] };
    expect(g.type).toBe('Polygon');
    const expected = proj4('+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs', 'EPSG:4326').forward([300000, 5800000]);
    expect(g.coordinates[0]![0]![0]).toBeCloseTo(expected[0]!, 6);
    expect(g.coordinates[0]![0]![1]).toBeCloseTo(expected[1]!, 6);
  });

  it('reads CSV points by their latitude / longitude columns', async () => {
    const r = readCsvPoints('Name,Latitude,Longitude,Note\n"Hut, north",-37.5,144.2,ok\nBad,x,y,\n');
    expect(r.fc.features).toHaveLength(1);
    expect(r.fc.features[0]!.properties).toEqual({ Name: 'Hut, north', Note: 'ok' });
    expect(r.notes[0]).toMatch(/1 rows without a readable position/);
    expect(() => readCsvPoints('a,b\n1,2')).toThrow(/latitude and longitude/);
    await expect(readLocalFile(file('x.docx', 'nope'))).rejects.toThrow(/Choose a GeoPackage/);
  });
});

describe('a file that cannot be read says why', () => {
  const k = (body: string): Uint8Array => new TextEncoder().encode(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`);
  const at = (c: string, name = 'A'): string => `<Placemark><name>${name}</name><Point><coordinates>${c}</coordinates></Point></Placemark>`;
  const read = (name: string, data: Uint8Array | ArrayBuffer) => {
    const b = data instanceof ArrayBuffer ? data : (data.slice().buffer as ArrayBuffer);
    return readLocalFile({ name, size: b.byteLength, arrayBuffer: async () => b });
  };
  const good = zip([{ name: 'doc.kml', data: k(at('146.6,-38.3,120')) }]);

  it('empty, a link only, a picture only, nothing inside, positions that are not longitude and latitude', async () => {
    await expect(read('a.kmz', new Uint8Array(0))).rejects.toThrow('The file is empty.');
    await expect(read('a.kml', k('<NetworkLink><Link><href>x.kml</href></Link></NetworkLink>'))).rejects.toThrow('only holds a link');
    await expect(read('a.kmz', zip([{ name: 'doc.kml', data: k('<GroundOverlay><Icon/></GroundOverlay>') }]))).rejects.toThrow('only holds a picture');
    await expect(read('a.kml', k(''))).rejects.toThrow('no points, lines or areas');
    await expect(read('a.kml', k(at('-38.3,146.6')))).rejects.toThrow('not longitude and latitude');
    await expect(read('a.kml', k(at('455000,5760000')))).rejects.toThrow('not longitude and latitude');
  });

  it('damaged inside: plain words, never the program’s own', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const offset = new Uint8Array(good.slice(0));
    new DataView(offset.buffer).setUint32(offset.length - 6, 0xfffffff0, true);
    const bytes = new Uint8Array(good.slice(0)).map((b, i) => (i >= 40 && i < 90 ? b ^ 0x5a : b));
    for (const bad of [offset, bytes]) await expect(read('a.kmz', bad)).rejects.toThrow('damaged or only partly downloaded');
    await expect(read('a.kmz', good.slice(0, good.byteLength - 40))).rejects.toThrow('partly downloaded');
  });

  it('one shape off the globe is left out with a note; the others are read', async () => {
    const r = await read('a.kml', k(at('146.6,-38.3') + at('455000,5760000', 'B')));
    expect(r.fc.features.map((f) => f.properties!.name)).toEqual(['A']);
    expect(r.notes).toEqual(['1 shape was left out: not at a longitude and latitude.']);
  });

  it('a KML called .kmz, a KMZ called .kml and a UTF-16 KML are read as what they are', async () => {
    expect((await read('a.kmz', k(at('146.6,-38.3')))).fc.features).toHaveLength(1);
    expect((await read('a.kml', good)).fc.features).toHaveLength(1);
    const s = new TextDecoder().decode(k(at('146.6,-38.3')));
    const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...[...s].map((c) => c.charCodeAt(0))]).buffer);
    expect((await read('a.kml', utf16)).fc.features).toHaveLength(1);
  });

  it('several KML files in one KMZ: says which was read', async () => {
    const r = await read('a.kmz', zip([{ name: 'a/one.kml', data: k(at('146,-38')) }, { name: 'two.kml', data: k(at('147,-38')) }]));
    expect(r.notes).toEqual(['The KMZ holds 2 KML files; only "a/one.kml" was read.']);
  });
});
