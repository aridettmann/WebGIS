// AOI owners, the AOIs list by state and the Owner filter (owner, 7 Dec 2026). Invented names only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AoisTab } from '../aoi/AllAois';
import {
  effectiveFilter,
  filterFromText,
  filterToText,
  groupByState,
  isMine,
  listForAllStates,
  matchesOwner,
  ownerChoices,
  ownerFromTyped,
  ownerNames,
  ownerText,
  stateHeading,
} from '../aoi/aoiOwners';
import { historyEntries, ownerChangeText } from '../aoi/History';
import { snapOf } from '../aoi/ownerActions';
import { compareAois, type AoiOwner, type AoiSummary } from '../aoi/types';
import { shouldAskName } from '../team/NamePrompt';
import { setCurrentState } from '../state/states';

const owner = (name: string | null, login: string | null = null, set = false): AoiOwner => ({ name, login, set });
const aoi = (name: string, extra: Partial<AoiSummary> & { state?: string } = {}): AoiSummary & { state?: string } =>
  ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, number: null, color: '#000000', abandoned: null, activeVariationId: 'v', variations: [], active: null, ...extra }) as AoiSummary;

const STATES = [
  { id: 'vic', name: 'Victoria' },
  { id: 'qld', name: 'Queensland' },
  { id: 'nsw', name: 'New South Wales' },
  { id: 'sa', name: 'South Australia' },
  { id: 'auto', name: 'Automated Siting Study', private: true },
];

afterEach(() => {
  setCurrentState('vic');
});
const base = { aois: null, all: null, error: null, showAbandoned: false, me: 'terry.tester', myName: 'Terry Tester' };

describe('grouping by state', () => {
  it('lists only states that have AOIs, in the states order, each in the usual order; no state = Victoria', () => {
    const list = [
      aoi('SA one', { state: 'sa' }),
      aoi('AOI 10', { number: 10 }),
      aoi('NSW one', { state: 'nsw' }),
      aoi('AOI 2', { number: 2, state: 'vic' }),
      aoi('Study A', { state: 'auto' }),
      aoi('Gone', { abandoned: { at: 'T', by: 'x' } }),
      aoi('Mystery', { state: 'zz' }),
    ];
    const groups = groupByState(list, STATES, compareAois);
    expect(groups.map((g) => [g.state.id, g.aois.map((a) => a.name)])).toEqual([
      ['vic', ['AOI 2', 'AOI 10']],
      ['nsw', ['NSW one']],
      ['sa', ['SA one']],
      ['auto', ['Study A']],
      ['zz', ['Mystery']],
    ]);
    expect(groups.map((g) => stateHeading(g.state))).toEqual(['Victoria', 'New South Wales', 'South Australia', 'Automated Siting Study (private)', 'ZZ']);
  });

  it("takes the open state's AOIs from its own list and the other states' from the all-states list", () => {
    const current = [aoi('Fresh name', { id: 'a1' } as Partial<AoiSummary>)];
    const all = [aoi('Old name', { id: 'a1', state: 'vic' } as Partial<AoiSummary>), aoi('Study A', { state: 'auto' })];
    expect(listForAllStates(current, all, 'vic').map((a) => [a.name, a.state])).toEqual([
      ['Fresh name', 'vic'],
      ['Study A', 'auto'],
    ]);
    expect(listForAllStates(current, null, 'vic')).toHaveLength(1);
    // From a state without AOIs (Queensland): every state's from the all-states list.
    expect(listForAllStates([], all, 'qld').map((a) => a.state)).toEqual(['vic', 'auto']);
  });
});

describe('the Owner filter', () => {
  const me = { login: 'terry.tester', name: 'Terry Tester' };
  const list = [
    aoi('Mine by login', { owner: owner('T. Tester', 'Terry.Tester') }),
    aoi('Mine by name', { owner: owner('terry tester') }),
    aoi('Pat', { owner: owner('Pat Example', 'pat.example') }),
    aoi('Nobody', { owner: owner(null) }),
    aoi('Old server'),
  ];

  it('Everyone, Me, one name, and No owner yet', () => {
    const names = (f: Parameters<typeof matchesOwner>[1]) => list.filter((a) => matchesOwner(a, f, me)).map((a) => a.name);
    expect(names({ kind: 'everyone' })).toHaveLength(5);
    expect(names({ kind: 'me' })).toEqual(['Mine by login', 'Mine by name']);
    expect(names({ kind: 'name', name: 'pat example' })).toEqual(['Pat']);
    expect(names({ kind: 'none' })).toEqual(['Nobody', 'Old server']);
    expect(isMine(undefined, me)).toBe(false);
    expect(isMine(owner('Someone'), { login: null, name: null })).toBe(false);
  });

  it('offers each owner name once, A to Z, and shows the row words', () => {
    expect(ownerNames(list)).toEqual(['Pat Example', 'T. Tester', 'terry tester']);
    expect(ownerText(owner(null))).toBe('No owner yet');
    expect(ownerText(owner('Pat Example'))).toBe('Pat Example');
  });

  it('is remembered as text; anything unreadable or out of date shows everyone', () => {
    for (const f of [{ kind: 'everyone' }, { kind: 'me' }, { kind: 'none' }, { kind: 'name', name: 'Pat Example' }] as const) expect(filterFromText(filterToText(f))).toEqual(f);
    expect(filterFromText(null)).toEqual({ kind: 'everyone' });
    expect(filterFromText('name:')).toEqual({ kind: 'everyone' });
    expect(filterFromText('rubbish')).toEqual({ kind: 'everyone' });
    expect(effectiveFilter({ kind: 'name', name: 'Gone Person' }, list)).toEqual({ kind: 'everyone' });
    expect(effectiveFilter({ kind: 'name', name: 'PAT EXAMPLE' }, list)).toEqual({ kind: 'name', name: 'PAT EXAMPLE' });
    expect(effectiveFilter({ kind: 'none' }, [aoi('x', { owner: owner('A') })])).toEqual({ kind: 'everyone' });
  });
});

describe('the Owner dropdown', () => {
  it('offers the people who gave their name and every owner, once each, keeping a login when known', () => {
    const people = [{ login: 'pat.example', name: 'Pat Example' }];
    const aois = [aoi('a', { owner: owner('Pat Example') }), aoi('b', { owner: owner('Sam Example', 'sam.example') }), aoi('c', { owner: owner(null) })];
    expect(ownerChoices(people, aois, owner('Lee Example', null, true))).toEqual([
      { name: 'Lee Example', login: null },
      { name: 'Pat Example', login: 'pat.example' },
      { name: 'Sam Example', login: 'sam.example' },
    ]);
  });

  it('one person with two logins (two computers) is one choice, and Me includes the AOIs of both', () => {
    const people = [
      { login: 'pat.example', name: 'Pat Example' },
      { login: 'pathome', name: 'Pat Example' },
    ];
    const work = aoi('a', { owner: owner('Pat Example', 'pat.example') });
    const home = aoi('b', { owner: owner('Pat Example', 'pathome') });
    expect(ownerChoices(people, [work, home], home.owner)).toEqual([{ name: 'Pat Example', login: 'pat.example' }]);
    expect(ownerNames([work, home])).toEqual(['Pat Example']);
    for (const login of ['pat.example', 'pathome']) {
      expect([work, home].every((a) => matchesOwner(a, { kind: 'me' }, { login, name: 'Pat Example' }))).toBe(true);
    }
  });

  it('"Someone else…": a typed name that is already known keeps its login; spaces are tidied', () => {
    const choices = [{ name: 'Pat Example', login: 'pat.example' }];
    expect(ownerFromTyped('  pat   example ', choices)).toEqual({ name: 'Pat Example', login: 'pat.example' });
    expect(ownerFromTyped('New  Person', choices)).toEqual({ name: 'New Person', login: null });
    expect(ownerFromTyped('   ', choices)).toBeNull();
  });

  it('Undo puts back a chosen owner, or goes back to the creator', () => {
    expect(snapOf(owner('Pat Example', 'pat.example', true))).toEqual({ name: 'Pat Example', login: 'pat.example' });
    expect(snapOf(owner('Terry Tester', 'terry.tester', false))).toBeNull();
    expect(snapOf(undefined)).toBeNull();
  });
});

describe('history, the name box and the AOIs tab', () => {
  it('lists owner changes with the versions, newest first, with names', () => {
    const versions = [
      { version: 1, savedAt: '2026-12-01T00:00:00Z', savedBy: 'terry.tester', savedByName: 'Terry Tester', label: 'Created' },
      { version: 2, savedAt: '2026-12-03T00:00:00Z', savedBy: 'pat.example', label: 'Layout edit' },
    ];
    const changes = [{ at: '2026-12-02T00:00:00Z', by: 'terry.tester', byName: 'Terry Tester', from: null, to: { name: 'Pat Example', login: null } }];
    expect(historyEntries(versions, changes).map((e) => (e.kind === 'version' ? `v${e.v.version}` : e.kind === 'owner' ? ownerChangeText(e.c) : ''))).toEqual(['v2', 'Owner: Pat Example', 'v1']);
    expect(ownerChangeText({ ...changes[0]!, to: null })).toBe('Owner: back to the creator');
  });

  it('asks the name only once the server has answered and no name is known', () => {
    expect(shouldAskName({ meLoaded: false, me: null, myName: null })).toBe(false);
    expect(shouldAskName({ meLoaded: true, me: 'terry.tester', myName: null })).toBe(true);
    expect(shouldAskName({ meLoaded: true, me: 'terry.tester', myName: 'Terry Tester' })).toBe(false);
  });

  it('the tab lists AOIs under state headings with the owner on each row and an Owner filter', () => {
    const html = renderToStaticMarkup(
      createElement(AoisTab, {
        ...base,
        aois: [aoi('AOI 2', { number: 2, owner: owner('Terry Tester', 'terry.tester') }), aoi('Unowned one', { owner: owner(null) })],
        all: [aoi('Study A', { state: 'auto', owner: owner('Pat Example') })],
      }),
    );
    expect(html).toContain('Create AOI');
    expect(html).toContain('Victoria');
    expect(html).toContain('>Terry Tester<');
    expect(html).toContain('No owner yet');
    expect(html).toContain('<option value="me">My AOIs</option>');
    expect(html).toContain('<option value="name:Pat Example">Pat Example</option>');
    expect(html).not.toContain('All AOIs');
  });

  it('a state without AOIs keeps its note and lists the other states underneath', () => {
    setCurrentState('sa'); // Queensland (7 Dec) and NSW (8 Dec 2026) have AOIs
    const html = renderToStaticMarkup(createElement(AoisTab, { ...base, aois: [], all: [aoi('AOI 2', { state: 'vic', owner: owner('Terry Tester') })] }));
    expect(html).toContain('AOIs for South Australia are coming');
    expect(html).not.toContain('Create AOI');
    expect(html).toContain('Victoria');
    expect(html).toContain('AOI 2');
  });
});
