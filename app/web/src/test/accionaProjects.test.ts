// A linked AOI shows its real turbines (10 Dec 2026): the shown layout never reaches the saved working copy, the
// neighbours' list leaves its own turbines out, the badge, the filter and the history words. Invented project only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AccionaFile, AccionaProject } from '@webgis/geometry/accionaProjects';
import { badgeOf, loadAcciona, openProjectLink, setAccionaFetch, useAcciona } from '../aoi/accionaProjects';
import { filterList } from '../aoi/aoiOwners';
import { historyEntries, projectChangeText } from '../aoi/History';
import { ProjectBadge, offerWords } from '../aoi/ProjectUi';
import { existingKey } from '../turbines/existingTurbineLoader';
import { useStore, type OpenAoi } from '../state/store';
import { turbineActions } from '../turbines/turbineActions';
import { resetProjectLayout, showProjectLayout, syncProject } from '../turbines/projectLayoutLoader';
import { accionaShown, shownView } from '../turbines/shownLayout';
import { turbineLegend, withoutFarm } from '../turbines/turbineMap';
import { hasChanges, saveBody, viewFromVersion } from '../turbines/turbineState';

const LINK = { source: 'renewmap', id: 'inv-1', name: 'Invented Wind Farm', company: 'ACCIONA' } as const;
const PROJECT: AccionaProject = {
  id: 'inv-1', name: 'Invented Wind Farm', state: 'VIC', technology: 'Onshore Wind', status: 'Commissioning', approval: '', sizeMw: 9, turbinesListed: 3, developer: 'ACCIONA', owner: 'ACCIONA', point: [142.05, -37.95],
  machines: [{ mw: [3], oem: 'Maker', model: 'M-120', hubM: [90], rotorM: [120], tipM: [] }],
  turbines: [[142.02, -37.95, 0], [142.04, -37.95, 0], [142.5, -37.95, 0]],
};
const FILE: AccionaFile = { available: true, date: '2026-01-02', projects: [PROJECT] };
const boundary = { type: 'Polygon', coordinates: [[[142, -38], [142.1, -38], [142.1, -37.9], [142, -37.9], [142, -38]]] };
const version = { version: 3, turbines: [{ id: 'T001', lon: 142.01, lat: -37.99, kept: true }], derived: { boundary } };
const open = (project?: unknown): OpenAoi => ({ id: 'a', variationId: 'v', version, land: null, error: null, sections: ['turbines'], detail: { id: 'a', name: 'A', variations: [], ...(project ? { project } : {}) } }) as unknown as OpenAoi;

const start = (project?: unknown, file: AccionaFile = FILE): void => {
  resetProjectLayout();
  setAccionaFetch(() => Promise.resolve(file));
  useAcciona.setState({ file });
  useStore.setState({ openAoi: open(project), turbines: viewFromVersion('a', 'v', version) });
  syncProject();
};
const tv = () => useStore.getState().turbines!;
const bare = { aois: [], allAois: null };

describe('the shown layout of a linked AOI', () => {
  beforeEach(() => useStore.setState({ ...bare, openAoi: null, turbines: null }));

  it('is the project’s, read-only, with nothing to save', () => {
    start(LINK);
    expect(accionaShown(tv())?.name).toBe('Invented Wind Farm');
    expect(openProjectLink(useStore.getState())).toBe(openProjectLink(useStore.getState())); // a new object each time looped the screen
    const shown = shownView(tv());
    expect([shown.turbines.length, tv().project!.layout!.inside, tv().project!.layout!.outside, shown.settings.turbine.rotorM]).toEqual([3, 2, 1, 120]);
    // The working copy is the saved layout still, and no edit reaches either.
    turbineActions.addTurbine(142.05, -37.95);
    turbineActions.moveTurbine('T001', 142, -38);
    turbineActions.removeTurbines(['T001', 'RM1']);
    turbineActions.releaseAll();
    expect(tv().turbines.map((t) => t.id)).toEqual(['T001']);
    expect(hasChanges(tv())).toBe(false);
    expect(tv().dirty).toBe(false);
    expect(JSON.stringify(saveBody(tv(), 'x'))).not.toContain('RM1');
    expect(tv().settings.turbine.rotorM).not.toBe(120);
  });

  it('shows no problems, and its own turbines are nobody’s neighbours', () => {
    start(LINK);
    const t = (id: string, projectId?: string) => ({ id, lon: 142, lat: -38, project: 'x', stage: 'operating' as const, rotorM: null, ...(projectId ? { projectId } : {}) });
    const existing = { key: existingKey('a', boundary as never)!.key, status: 'ready' as const, list: [t('1', 'inv-1'), t('2', 'other'), t('3')] };
    useStore.setState({ turbines: { ...tv(), existing, problems: [{ turbineId: 'T001', kind: 'too-close', message: 'm' }] } });
    const a = shownView(tv());
    expect(a.problems).toEqual([]);
    expect(a.existing!.list.map((x) => x.id)).toEqual(['2', '3']);
    useStore.setState({ turbines: { ...tv(), saving: true } });
    const b = shownView(tv());
    expect([b.turbines === a.turbines, b.settings === a.settings, b.existing === a.existing]).toEqual([true, true, true]); // nothing to redraw
    showProjectLayout(false);
    expect(shownView(tv())).toBe(tv());
    expect(shownView(tv()).existing!.list).toHaveLength(3);
  });

  it('own layouts can be picked, and the choice outlives a reload of the working copy', () => {
    start(LINK);
    turbineActions.showAcciona(false);
    expect(accionaShown(tv())).toBeNull();
    useStore.setState({ turbines: viewFromVersion('a', 'v', version) });
    expect(accionaShown(tv())).toBeNull();
    expect(tv().project?.status).toBe('ready');
    turbineActions.showAcciona(true);
    expect(accionaShown(tv())).not.toBeNull();
  });

  it('"+ New layout" from it: an own layout nobody has used is simply shown; nothing is saved', () => {
    start(LINK);
    useStore.setState({ turbines: { ...viewFromVersion('a', 'v', { version: 3 }), project: tv().project } as never });
    turbineActions.newLayout();
    expect(accionaShown(tv())).toBeNull();
    expect([tv().layouts.layouts.length, tv().dirty]).toEqual([1, false]);
  });

  it('without a link, or the file, or turbines, the AOI’s own layout shows', () => {
    start();
    expect(tv().project).toBeUndefined();
    start(LINK, { available: false, date: null, projects: [] });
    expect([tv().project?.status, accionaShown(tv())]).toEqual(['missing', null]);
    start(LINK, { ...FILE, projects: [] });
    expect(tv().project?.status).toBe('gone');
    start(LINK, { ...FILE, projects: [{ ...PROJECT, technology: 'Solar PV', turbines: [] }] });
    expect([tv().project?.status, accionaShown(tv())]).toEqual(['none', null]);
    expect(shownView(tv()).turbines).toHaveLength(1);
  });
});

describe('what everyone sees', () => {
  it('the badge: from the file, not the link', () => {
    expect(badgeOf(undefined, FILE)).toBeNull();
    expect(badgeOf(LINK, null)?.text).toBe('ACCIONA project');
    expect(badgeOf(LINK, FILE)).toMatchObject({ text: 'ACCIONA wind farm · Being commissioned', tone: 'building' });
    expect(renderToStaticMarkup(createElement(ProjectBadge, { link: LINK }))).toContain('ACCIONA project');
    expect(renderToStaticMarkup(createElement(ProjectBadge, { link: undefined }))).toBe('');
  });
  it('a server without the route counts as no file', async () => {
    setAccionaFetch(() => Promise.reject(new Error('404')));
    await loadAcciona();
    expect(useAcciona.getState().file?.available).toBe(false);
  });
  it('legend, RenewMap layer, offers, filter and history', () => {
    expect(turbineLegend(true, [], { turbinesLabel: 'ACCIONA turbines (RenewMap)', turbines: 3, kept: 0, problems: 0, keepOuts: 0, land: false, existing: [] })[0]!.label).toBe('ACCIONA turbines (RenewMap)');
    const e = withoutFarm({ id: 'x', shown: true, specs: [{ id: 'x', type: 'circle', source: 's', filter: ['==', ['get', 'a'], 1] }, { id: 'y', type: 'circle', source: 's' }] } as never, 'Invented Wind Farm');
    expect(e.specs.map((s) => (s as { filter: unknown }).filter)).toEqual([['all', ['==', ['get', 'a'], 1], ['!=', ['get', 'project_name'], 'Invented Wind Farm']], ['!=', ['get', 'project_name'], 'Invented Wind Farm']]);
    expect(offerWords({ project: PROJECT, inside: 2, m: 0 })).toBe('2 of 3 turbines inside');
    expect(offerWords({ project: PROJECT, inside: 0, m: 2600 })).toBe('3 km away');
    expect(offerWords({ project: PROJECT, inside: 0, m: null })).toBe('');
    const rows = [{ project: LINK }, {}] as never[];
    const me = { login: null, name: null };
    expect(filterList(rows, { kind: 'everyone' }, 'all', me)).toHaveLength(2);
    expect(filterList(rows, { kind: 'everyone' }, 'all', me, true)).toHaveLength(1);
    const p = { at: '2026-01-03', by: 'x', from: null, to: { id: 'inv-1', name: 'Invented Wind Farm' } };
    expect(historyEntries([], [], [], [p])).toEqual([{ kind: 'project', at: p.at, p }]);
    expect(projectChangeText(p)).toBe('ACCIONA project: Invented Wind Farm');
    expect(projectChangeText({ ...p, to: null })).toBe('ACCIONA project: none');
  });
});
