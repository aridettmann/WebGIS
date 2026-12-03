// Reference sections: distances, areas by category, the sentences, and the category rules.
import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { airportWords, areaByCategory, areaList, distancesToAoi, nearbyProjects, placesWords, projectWords, rapWords, rezWords } from '../src/reference.ts';
import { categoryKey, normaliseRules, ruleKeepsOut } from '../src/rules.ts';
import { deriveLand } from '../src/land.ts';

const t = proj4('EPSG:4326', '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs');
const ll = (x: number, y: number): [number, number] => t.inverse([400_000 + x, 5_800_000 + y]) as [number, number];
const square = (x0: number, y0: number, s: number) => ({ type: 'Polygon' as const, coordinates: [[ll(x0, y0), ll(x0 + s, y0), ll(x0 + s, y0 + s), ll(x0, y0 + s), ll(x0, y0)]] });
// A 1 km square AOI (100 ha).
const aoi = square(0, 0, 1000);

describe('distances and areas', () => {
  it('measures points, lines and polygons from the AOI (0 when touching or covering it)', () => {
    const d = distancesToAoi(aoi, [
      { id: 'p', g: { type: 'Point', coordinates: ll(1500, 500) } },
      { id: 'in', g: square(100, 100, 100) },
      { id: 'cover', g: square(-1000, -1000, 4000) },
      { id: 'far', g: square(3000, 0, 100) },
    ]);
    expect(d.map((m) => Math.round(m))).toEqual([500, 0, 0, 2000]);
  });
  it('adds up the AOI covered per category, overlaps once', () => {
    const rows = areaByCategory(aoi, [
      { id: 'a', g: square(0, 0, 500), a: { c: 'ESO2' } },
      { id: 'b', g: square(250, 0, 500), a: { c: 'ESO2' } },
      { id: 'c', g: square(-500, 0, 600), a: { c: 'SLO1' } },
    ], (f) => String(f.a!.c));
    expect(rows.map((r) => [r.category, Math.round(r.ha * 10) / 10])).toEqual([['ESO2', 37.5], ['SLO1', 6]]);
    expect(areaList(rows)).toBe('ESO2 (38 ha), SLO1 (6 ha)');
  });
});

describe('words', () => {
  it('says the answers plainly', () => {
    expect(airportWords({ name: 'WARRNAMBOOL', m: 12_300 }, 5000, 25)).toBe('Nearest airport: WARRNAMBOOL, 12 km — outside the 5 km buffer');
    expect(airportWords({ name: 'X', m: 3000 }, 5000, 25)).toBe('Nearest airport: X, 3.0 km — the 5 km buffer reaches the AOI');
    // The AOI's own distance, unrounded: 550 m stays 550 m (not "0.6 km"); km from 1 km up.
    expect(airportWords({ name: 'LATROBE VALLEY', m: 13_000 }, 550, 25)).toBe('Nearest airport: LATROBE VALLEY, 13 km — outside the 550 m buffer');
    expect(airportWords({ name: 'X', m: 900 }, 1250, 25)).toBe('Nearest airport: X, 0.9 km — the 1.25 km buffer reaches the AOI');
    expect(airportWords(null, 5000, 100)).toBe('No airport within 100 km of the AOI');
    // The default since 30 Nov 2026: 5,600 m (5.6 km).
    expect(airportWords({ name: 'BENALLA', m: 5700 }, 5600, 25)).toBe('Nearest airport: BENALLA, 5.7 km — outside the 5.6 km buffer');
    expect(airportWords({ name: 'X', m: 5200 }, 5600, 25)).toBe('Nearest airport: X, 5.2 km — the 5.6 km buffer reaches the AOI');
    expect(placesWords(3, 5, 2000)).toBe('3 heritage places inside the AOI, 5 within 2 km');
    expect(projectWords({ Wind: 2, Solar: 1 }, 50)).toBe('2 wind, 1 solar, 0 battery projects within 50 km');
  });
  it('lists nearby projects once each, nearest first', () => {
    const { list, counts } = nearbyProjects(
      aoi,
      [
        { id: '1', g: square(5000, 0, 100), a: { name: 'B wind', type: 'Wind', size_mw: 100 } },
        { id: '2', g: square(2000, 0, 100), a: { name: 'A solar', type: 'Solar' } },
        { id: '3', g: square(2500, 0, 100), a: { name: 'A solar', type: 'Solar' } },
        { id: '4', g: square(90_000, 0, 100), a: { name: 'Far', type: 'Wind' } },
      ],
      10,
    );
    expect(list.map((p) => [p.name, Math.round(p.m)])).toEqual([['A solar', 1000], ['B wind', 4000]]);
    expect(counts).toEqual({ Solar: 1, Wind: 1 });
  });
});

describe('category rules', () => {
  it('keeps categories and keeps turbines out of the listed ones only', () => {
    const rules = normaliseRules({ planning: { on: true, m: 0, categories: ['planning-overlays:ESO', 'planning-overlays:ESO', 7] } });
    expect(rules.planning).toEqual({ on: true, m: 0, categories: ['planning-overlays:ESO'] });
    expect(rules.vegetation).toEqual({ on: false, m: 0 });
    const eso = { id: 'planning-overlays:1', a: { overlay_prefix: 'ESO' } };
    const slo = { id: 'planning-overlays:2', a: { overlay_prefix: 'SLO' } };
    expect(categoryKey('planning', eso)).toBe('planning-overlays:ESO');
    expect([ruleKeepsOut('planning', rules.planning, eso), ruleKeepsOut('planning', rules.planning, slo)]).toEqual([true, false]);
    expect(ruleKeepsOut('heritage', { on: true, m: 0 }, { id: 'heritage-register:4' })).toBe(true);
  });
  it('cut land like any indexed rule', () => {
    const rules = normaliseRules({ dwellings: { on: false }, telecom: { on: true, m: 0 } });
    const land = deriveLand({ boundary: aoi, rules, sources: { telecom: [{ id: 'telecom-buffer:1', g: square(0, 0, 500) }] }, dwellingCircles: [], keepOuts: [] });
    expect(Math.round(land.availableHa)).toBe(75);
    expect(land.rules.find((r) => r.key === 'telecom')?.label).toBe('Telecommunications buffer');
  });
});

describe('birds and bats', () => {
  it('counts records and species within 5 km and names the nearest', async () => {
    const { faunaSummary, faunaWords } = await import('../src/reference.ts');
    const rec = (id: string, x: number, y: number, species: string, comm: string, rank: number, date: string) => ({ id, g: { type: 'Point', coordinates: ll(x, y) }, a: { species, comm_name: comm, rank, record_date: date } });
    const s = faunaSummary(aoi, [rec('1', 2200, 500, 'Hieraaetus morphnoides', 'Little Eagle', 0, '2019-03-01'), rec('2', 4000, 500, 'Hieraaetus morphnoides', 'Little Eagle', 0, '2001-01-01'), rec('3', 500, 500, 'Limosa limosa', 'Black-tailed Godwit', 1, '1990-05-05'), rec('4', 9000, 500, 'Falco subniger', 'Black Falcon', 0, '2020-01-01')], 5000);
    expect(s).toMatchObject({ within: 3, species: 2, inside: 1, probableSpecies: 1, precautionarySpecies: 1 });
    expect(faunaWords(s, 5000)).toEqual(['3 records of 2 concern species within 5 km; nearest: Black-tailed Godwit, inside the AOI (1990)', '1 inside the AOI · 1 Probable and 1 Precautionary concern species']);
    const far = faunaSummary(aoi, [rec('1', 2200, 500, 'Hieraaetus morphnoides', 'Little Eagle', 0, '2019-03-01')], 5000);
    expect(faunaWords(far, 5000)[0]).toBe('1 record of 1 concern species within 5 km; nearest: Little Eagle, 1.2 km (2019)');
    expect(faunaWords(faunaSummary(aoi, [], 5000), 5000)[0]).toBe('No records of the concern species within 5 km');
  });
});

describe('Renewable Energy Zones (Regional context)', () => {
  const zone = (name: string, g: ReturnType<typeof square>) => ({ id: name, g, a: { rezname: name } });
  it('says the zone the AOI is in, all or part of it', () => {
    expect(rezWords(aoi, [zone('Western', square(-5000, -5000, 20_000))], 100)).toBe('In REZ: Western');
    expect(rezWords(aoi, [zone('South West', square(500, -5000, 20_000))], 100)).toBe('Partly in REZ: South West (50 ha of the AOI)');
    expect(rezWords(aoi, [zone('Western', square(-5000, -5000, 5400)), zone('South West', square(400, -5000, 20_000))], 100)).toBe('In REZs: South West (60 ha), Western (16 ha)');
  });
  it('else the nearest zone in metres from the AOI boundary, within the distance looked', () => {
    const far = [zone('Western', square(13_000, 0, 5000)), zone('Gippsland', square(-60_000, 0, 5000))];
    expect(rezWords(aoi, far, 100)).toBe('Nearest REZ: Western, 12 km');
    expect(rezWords(aoi, [zone('Western', square(1000, 0, 5000))], 100)).toBe('Nearest REZ: Western, touches the AOI');
    expect(rezWords(aoi, [zone('Western', square(3500, 0, 5000))], 100)).toBe('Nearest REZ: Western, 2.5 km');
    expect(rezWords(aoi, far, 10)).toBe('No REZ within 10 km of the AOI');
    expect(rezWords(aoi, [], 100)).toBe('No REZ within 100 km of the AOI');
  });
});

describe('Registered Aboriginal Parties (Cultural heritage)', () => {
  const rap = (name: string, g: ReturnType<typeof square>) => ({ id: name, g, a: { name } });
  const NONE = 'First Peoples–State Relations / Aboriginal Heritage Council';
  it('names the RAP for the whole AOI, and the nearest other one', () => {
    expect(rapWords(aoi, [rap('Eastern Maar Aboriginal Corporation', square(-5000, -5000, 20_000))], 50)).toEqual(['Registered Aboriginal Party: Eastern Maar Aboriginal Corporation']);
    // A 20 m gap between an AOI and a neighbouring RAP area, in miniature.
    const next = [rap('Eastern Maar Aboriginal Corporation', square(-5000, -5000, 6000)), rap('Wadawurrung Traditional Owners Aboriginal Corporation', square(1020, -5000, 10_000))];
    expect(rapWords(aoi, next, 50)).toEqual(['Registered Aboriginal Party: Eastern Maar Aboriginal Corporation', 'Nearest other RAP: Wadawurrung Traditional Owners Aboriginal Corporation, 20 m from the AOI']);
    const far = [rap('Eastern Maar Aboriginal Corporation', square(-5000, -5000, 20_000)), rap('Wadawurrung Traditional Owners Aboriginal Corporation', square(8100, -5000, 10_000))];
    expect(rapWords(aoi, far, 50)[1]).toBe('Nearest other RAP: Wadawurrung Traditional Owners Aboriginal Corporation, 7.1 km');
    expect(rapWords(aoi, far, 5)).toHaveLength(1);
  });
  it('splits the AOI between RAPs, and says where none is appointed', () => {
    const split = [rap('Eastern Maar Aboriginal Corporation', square(-5000, -4400, 5600)), rap('Wadawurrung Traditional Owners Aboriginal Corporation', square(600, -5000, 10_000))];
    expect(rapWords(aoi, split, 50)).toEqual(['Partly in: Eastern Maar Aboriginal Corporation (60 ha), Wadawurrung Traditional Owners Aboriginal Corporation (40 ha)']);
    expect(rapWords(aoi, [rap('Eastern Maar Aboriginal Corporation', square(-5000, -4300, 5700))], 50)).toEqual([`Partly in: Eastern Maar Aboriginal Corporation (70 ha); no RAP appointed for the other 30 ha — ${NONE}`]);
    expect(rapWords(aoi, [], 50)).toEqual([`No RAP appointed here — ${NONE}`]);
    expect(rapWords(aoi, [rap('Gunditj Mirring Traditional Owners Aboriginal Corporation', square(3000, 0, 1000))], 50)).toEqual([`No RAP appointed here — ${NONE}`, 'Nearest other RAP: Gunditj Mirring Traditional Owners Aboriginal Corporation, 2.0 km']);
  });
});
