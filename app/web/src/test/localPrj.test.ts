// Which grid a shapefile's .prj means: each by its own numbers (NSW Lambert was once drawn as VicGrid, 10 Dec 2026).
import { describe, expect, it } from 'vitest';
import { epsgDef, prjDef, readGeoJson } from '../localFiles/readers';

const wkt = (name: string, projection: string, east: number, north: number, meridian: number, datum = 'D_GDA_1994'): string =>
  `PROJCS["${name}",GEOGCS["GCS",DATUM["${datum}",SPHEROID["GRS_1980",6378137.0,298.257222101]]],PROJECTION["${projection}"],PARAMETER["False_Easting",${east}.0],PARAMETER["False_Northing",${north}.0],PARAMETER["Central_Meridian",${meridian}.0],UNIT["Meter",1.0]]`;

describe('a .prj file', () => {
  it('tells VicGrid, NSW Lambert and Australian Albers apart', () => {
    expect(prjDef(wkt('GDA_1994_VICGRID94', 'Lambert_Conformal_Conic', 2500000, 2500000, 145))).toBe(epsgDef(3111));
    expect(prjDef(wkt('GDA_1994_NSW_Lambert', 'Lambert_Conformal_Conic', 9300000, 4500000, 147))).toBe(epsgDef(3308));
    expect(prjDef(wkt('Unnamed', 'Lambert_Conformal_Conic', 9300000, 4500000, 147))).toBe(epsgDef(3308));
    expect(prjDef(wkt('GDA2020_Australian_Albers', 'Albers', 0, 0, 132))).toBe(epsgDef(3577));
    expect(prjDef('PROJCS["GDA_1994_MGA_Zone_55",GEOGCS["GCS_GDA_1994"]]')).toBe(epsgDef(28355));
  });
  it('refuses another Lambert grid and the old AGD systems, in plain words', () => {
    expect(() => prjDef(wkt('GDA_1994_South_Australia_Lambert', 'Lambert_Conformal_Conic', 1000000, 2000000, 135))).toThrow(/does not know/);
    expect(() => prjDef(wkt('AGD_1966_AMG_Zone_55', 'Transverse_Mercator', 500000, 10000000, 147, 'D_Australian_1966'))).toThrow(/old Australian map datum/);
    expect(() => prjDef('GEOGCS["GCS_Australian_1984",DATUM["D_Australian_1984"]]')).toThrow(/old Australian map datum/);
    expect(prjDef('GEOGCS["GCS_GDA_1994",DATUM["D_GDA_1994"]]')).toBeNull();
  });
});

it('a GeoJSON on AGD66 is refused, not drawn 200 m off', () => {
  const at = (epsg: number): string => JSON.stringify({ type: 'FeatureCollection', crs: { properties: { name: `urn:ogc:def:crs:EPSG::${epsg}` } }, features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [147, -37] } }] });
  expect(() => readGeoJson(at(4202))).toThrow(/old Australian map datum/);
  expect(readGeoJson(at(4283)).fc.features).toHaveLength(1);
});
