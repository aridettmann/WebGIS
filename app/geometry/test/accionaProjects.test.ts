// AOIs that are real ACCIONA projects: the link, the badge's words, the project's layout and which project to offer.
// Invented projects only (RenewMap data is licensed and never in the repo).
import { describe, expect, it } from 'vitest';
import { fromMga } from '../src/land.ts';
import { insideWords, linkOf, machineOf, machineWords, projectBadge, projectLayout, projectOffers, readProjectLink, sourceWords, suggestedProject, type AccionaProject } from '../src/accionaProjects.ts';
import { otherProjects } from '../src/existingTurbines.ts';

const ll = (x: number, y: number): [number, number] => fromMga(600_000 + x, 5_820_000 + y) as [number, number];
const boundary = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(6000, 0), ll(6000, 6000), ll(0, 6000), ll(0, 0)]] };
const M1 = { mw: [3], oem: 'Maker', model: 'M-120', hubM: [90], rotorM: [120], tipM: [150] };
const BLANK = { mw: [], oem: '', model: '', hubM: [], rotorM: [], tipM: [] };
const project = (id: string, over: Partial<AccionaProject> = {}): AccionaProject => ({
  id, name: `${id} Wind Farm`, state: 'VIC', technology: 'Onshore Wind', status: 'Operating', approval: 'Approved', sizeMw: 10, turbinesListed: null, developer: 'ACCIONA', owner: 'ACCIONA', point: ll(3000, 3000), machines: [M1], turbines: [], ...over,
});
const at = (x: number, y: number, m = 0): [number, number, number] => [...ll(x, y), m];

describe('the link in aoi.json', () => {
  it('reads a whole link, and nothing else', () => {
    const link = linkOf(project('p-1'));
    expect(link).toEqual({ source: 'renewmap', id: 'p-1', name: 'p-1 Wind Farm', company: 'ACCIONA' });
    expect(readProjectLink({ ...link, at: 'T', by: 'me', extra: 1 })).toEqual({ ...link, at: 'T', by: 'me' });
    for (const bad of [undefined, null, 'x', [], {}, { ...link, id: '../x' }, { ...link, id: '' }, { ...link, name: ' ' }, { ...link, company: 'Other' }, { ...link, source: 'web' }]) expect(readProjectLink(bad)).toBeNull();
  });
});

describe('the badge', () => {
  const text = (status: string, technology = 'Onshore Wind') => projectBadge({ status, technology }).text;
  it('names the status and the kind; only a running project is existing', () => {
    expect(text('Operating')).toBe('Existing ACCIONA wind farm · Operating');
    expect(text('Operating', 'Solar PV')).toBe('Existing ACCIONA solar farm · Operating');
    expect(text('Operating', 'Battery')).toBe('Existing ACCIONA battery · Operating');
    expect(text('Development', 'Battery')).toBe('ACCIONA battery development · Not built yet');
    expect(text('Development', 'Solar PV')).toBe('ACCIONA solar development · Not built yet');
    expect(text('Commissioning')).toBe('ACCIONA wind farm · Being commissioned');
    expect(text('Construction')).toBe('ACCIONA wind farm · Being built');
    expect(text('Development')).toBe('ACCIONA development · Not built yet');
    expect(text('Development', 'Solar PV')).toBe('ACCIONA solar development · Not built yet');
    expect(text('Abandoned')).toBe('ACCIONA wind farm project · Abandoned, not built');
    expect(text('Abandoned', 'Biogas')).toBe('ACCIONA project · Abandoned, not built');
    expect(text('Decommissioned')).toBe('Former ACCIONA wind farm · Decommissioned');
    expect(text('')).toBe('ACCIONA wind farm · Status not known');
    expect(projectBadge(null).text).toBe('ACCIONA project · Status not known on this computer');
    for (const s of ['Development', 'Construction', 'Commissioning', 'Abandoned', 'Decommissioned', '', 'New word']) expect(text(s)).not.toMatch(/existing|operating/i);
  });
});

describe("the project's layout", () => {
  it('holds every turbine, counted inside and outside the AOI', () => {
    const l = projectLayout(project('a', { turbines: [at(1000, 1000), at(2000, 1000), at(8000, 1000)] }), boundary)!;
    expect([l.turbines.length, l.inside, l.outside, l.mw, l.sizeKnown]).toEqual([3, 2, 1, 10, true]);
    expect(l.turbines.map((t) => t.id)).toEqual(['RM1', 'RM2', 'RM3']);
    expect(l.model).toMatchObject({ model: 'Maker M-120', ratingMw: 3, rotorM: 120, hubM: 90 });
    expect(insideWords(l)).toBe('2 inside, 1 outside the AOI outline');
    expect(insideWords({ inside: 44, outside: 0 })).toBe('all 44 inside the AOI outline');
  });
  it('says what RenewMap does not know, and adds ratings up when it has no project size', () => {
    const blank = projectLayout(project('b', { sizeMw: null, machines: [BLANK], turbines: [at(1, 1)] }), boundary)!;
    expect([blank.mw, blank.sizeKnown, blank.model.model]).toEqual([null, false, 'Model not in RenewMap']);
    expect(projectLayout(project('c', { sizeMw: null, turbines: [at(1, 1), at(2, 2)] }), boundary)!.mw).toBe(6);
    expect(projectLayout(project('d'), boundary)).toBeNull();
    // Only the tip height known: the hub goes where the tip comes out right.
    expect(projectLayout(project('f', { machines: [{ ...BLANK, tipM: [270] }], turbines: [at(1, 1)] }), boundary)).toMatchObject({ sizeKnown: false, model: { rotorM: 175, hubM: 182.5 } });
    expect(machineWords(BLANK)).toBe('');
    expect(machineWords({ ...M1, rotorM: [82, 77] })).toBe('3 MW · Maker M-120 · 82/77 m rotor · 90 m hub · 150 m tip');
    const mixed = project('e', { machines: [M1, BLANK], turbines: [at(1, 1), at(2, 2, 1)] });
    expect(machineOf(mixed, 'RM1')).toBe(M1);
    expect(machineOf(mixed, 'RM2')).toBe(BLANK);
    expect(machineOf(mixed, 'T001')).toBeNull();
    expect(sourceWords('2026-01-02')).toBe('RenewMap, 2 Jan 2026');
    expect(sourceWords(null)).toBe('RenewMap');
  });
});

describe('which project to offer', () => {
  const here = project('here', { turbines: [at(1000, 1000), at(2000, 2000), at(9000, 0)] });
  const next = project('next', { point: ll(9000, 0), turbines: [at(9000, 0)] });
  const solar = project('solar', { technology: 'Solar PV', point: ll(3000, 3000) });
  const far = project('far', { point: ll(90_000, 0) });
  it('in or near the AOI first', () => {
    const offers = projectOffers(boundary, [far, next, solar, here]);
    expect(offers.map((o) => [o.project.id, o.inside, o.m])).toEqual([['here', 2, 0], ['solar', 0, 0], ['next', 0, expect.any(Number)], ['far', 0, null]]);
    expect(projectOffers(null, [far, here]).map((o) => o.project.id)).toEqual(['far', 'here']);
  });
  it('suggests only a project the AOI clearly holds, never an abandoned one', () => {
    expect(suggestedProject(projectOffers(boundary, [next, here]))?.project.id).toBe('here');
    expect(suggestedProject(projectOffers(boundary, [next, solar]))).toBeNull();
    expect(suggestedProject(projectOffers(boundary, [next, solar]), 'solar')?.project.id).toBe('solar');
    expect(suggestedProject(projectOffers(boundary, [{ ...here, status: 'Abandoned' }]))).toBeNull();
    expect(suggestedProject(projectOffers(boundary, [{ ...here, turbines: [at(1, 1), at(9000, 0)] }]))).toBeNull(); // half is not most
  });
  it("takes a project's own turbines off the neighbours", () => {
    expect(otherProjects([{ projectId: 'a' }, { projectId: 'b' }, {}], 'a')).toEqual([{ projectId: 'b' }, {}]);
  });
});
