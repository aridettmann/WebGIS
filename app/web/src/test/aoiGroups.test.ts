// The AOIs list's groups (owner, 10 Dec 2026): closed at first, one per state, then ACCIONA projects. Invented names only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AoisTab } from '../aoi/AllAois';
import { groupActions, isGroupOpen, readGroups, useGroups } from '../aoi/aoiGroups';
import { groupForList, listGroupOf } from '../aoi/aoiOwners';
import { compareAois, type AoiSummary } from '../aoi/types';
import { useStore } from '../state/store';
import { setCurrentState } from '../state/states';

type Aoi = AoiSummary & { state?: string };
const LINK = { source: 'renewmap', id: 'inv-1', name: 'Invented Wind Farm', company: 'ACCIONA' } as never;
const aoi = (name: string, extra: Partial<Aoi> = {}): Aoi =>
  ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, number: null, color: '#000000', abandoned: null, activeVariationId: 'v', variations: [], active: null, ...extra }) as Aoi;
const STATES = [
  { id: 'vic', name: 'Victoria' },
  { id: 'qld', name: 'Queensland' },
  { id: 'nsw', name: 'New South Wales' },
  { id: 'sa', name: 'South Australia' },
  { id: 'auto', name: 'Automated Siting Study', private: true },
];
const fresh = { open: [], closedInFilter: null, lastOpened: null };
const state = () => useGroups.getState();

afterEach(() => {
  useGroups.setState(fresh);
  useStore.setState({ openAoi: null });
  setCurrentState('vic');
});

describe('which group an AOI is in', () => {
  it('Victoria, New South Wales, Queensland, other states with AOIs, each in the usual order; none for an empty state', () => {
    const list = [
      aoi('Mystery', { state: 'zz' }),
      aoi('SA one', { state: 'sa' }),
      aoi('Qld one', { state: 'qld' }),
      aoi('AOI 10', { number: 10 }),
      aoi('NSW one', { state: 'nsw' }),
      aoi('AOI 2', { number: 2, state: 'vic' }),
      aoi('Study A', { state: 'auto' }),
      aoi('Gone', { abandoned: { at: 'T', by: 'x' } }),
    ];
    expect(groupForList(list, STATES, compareAois).map((g) => [g.title, g.aois.map((a) => a.name)])).toEqual([
      ['Victoria', ['AOI 2', 'AOI 10']],
      ['New South Wales', ['NSW one']],
      ['Queensland', ['Qld one']],
      ['South Australia', ['SA one']],
      ['ZZ', ['Mystery']],
      ['Automated Siting Study (private)', ['Study A']],
    ]);
  });

  it('a linked AOI is only under Existing projects, after the states and before the private study, by state and then name', () => {
    const list = [
      aoi('Beta', { state: 'qld', project: LINK }),
      aoi('Site 10', { number: 1, project: LINK }),
      aoi('Site 9', { number: 2, project: LINK }),
      aoi('Alpha', { state: 'nsw', project: LINK }),
      aoi('Plain', { state: 'qld' }),
      aoi('Study A', { state: 'auto' }),
    ];
    expect(groupForList(list, STATES, compareAois).map((g) => [g.id, g.aois.map((a) => a.name)])).toEqual([
      ['qld', ['Plain']],
      ['acciona', ['Site 9', 'Site 10', 'Alpha', 'Beta']],
      ['auto', ['Study A']],
    ]);
    expect(listGroupOf(list[0]!)).toBe('acciona');
    expect(listGroupOf(aoi('x'))).toBe('vic');
  });
});

describe('open and closed', () => {
  it('a fresh start, or unreadable storage, has every group closed', () => {
    for (const text of [null, '', 'rubbish', 'null', '{"open":3}']) expect(readGroups(text)).toEqual({ open: [], closedInFilter: null });
    expect(readGroups('{"open":["vic",4],"closedInFilter":["qld"]}')).toEqual({ open: ['vic'], closedInFilter: ['qld'] });
  });

  it('a filter opens every group; closing one lasts until it is cleared, then the list is as it was', () => {
    groupActions.toggle('nsw', false);
    groupActions.filterChanged(true);
    expect(['vic', 'nsw', 'qld'].map((g) => isGroupOpen(state(), g, true))).toEqual([true, true, true]);
    groupActions.toggle('nsw', true);
    expect(isGroupOpen(state(), 'nsw', true)).toBe(false);
    groupActions.filterChanged(false);
    expect(['vic', 'nsw', 'qld'].map((g) => isGroupOpen(state(), g, false))).toEqual([false, true, false]);
  });

  it('a filter kept from an earlier day does not open the groups by itself', () => {
    expect(isGroupOpen(state(), 'vic', true)).toBe(false);
  });

  it('remembers the AOI opened from anywhere, and showing its group works with and without a filter', () => {
    const open = (id: string) => useStore.setState({ openAoi: { id, variationId: null, detail: null, version: null, land: null, error: null } as never });
    open('a');
    useStore.setState({ openAoi: null });
    expect(state().lastOpened).toBe('a');
    groupActions.show('qld');
    expect(state().open).toEqual(['qld']);
    groupActions.filterChanged(true);
    groupActions.toggle('vic', true);
    groupActions.show('vic');
    expect(isGroupOpen(state(), 'vic', true)).toBe(true);
    groupActions.filterChanged(false);
    expect(state().open).toEqual(['qld', 'vic']);
  });
});

describe('the AOIs tab', () => {
  const draw = (open: string[] = []): string =>
    renderToStaticMarkup(
      createElement(AoisTab, {
        aois: [aoi('AOI 2'), aoi('AOI 3'), aoi('Vic farm', { project: LINK })],
        all: [aoi('Qld farm', { state: 'qld', project: LINK }), aoi('Qld one', { state: 'qld' })],
        error: null,
        showAbandoned: false,
        me: null,
        myName: null,
        groups: { ...fresh, open },
      }),
    );

  it('shows closed groups with counts and no rows; the old tick box is gone', () => {
    const html = draw();
    expect([...html.matchAll(/aria-expanded="(\w+)".*?group__name">([^<]+)<.*?group__count">(\d+)</g)].map((m) => m.slice(1))).toEqual([
      ['false', 'Victoria', '2'],
      ['false', 'Queensland', '1'],
      ['false', 'Existing projects', '2'],
    ]);
    expect(html).not.toContain('aoi-row__name');
    expect(html).not.toContain('ACCIONA projects only');
  });

  it('ACCIONA projects open: both states, each with its state tag and status', () => {
    const html = draw(['acciona']);
    expect([...html.matchAll(/data-aoi="([^"]+)".*?aoi-row__state">(\w+)<.*?project-badge/g)].map((m) => m.slice(1))).toEqual([
      ['vic-farm', 'VIC'],
      ['qld-farm', 'QLD'],
    ]);
    expect(html).not.toContain('AOI 3');
  });
});
