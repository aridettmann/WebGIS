// Queensland land rules in the browser (7 Dec 2026): the rules catalog/states.json lists in Queensland's "stateRules"
// (built from Queensland data into land-rules-qld.sqlite) are switched on and used as in Victoria; planning, telecom,
// terrain and the Brolga rules stay off. Victoria is unchanged.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { STATE_RULES_VERSION, categoryKey, defaultRules, ruleKeepsOut, rulesWithoutData, withoutVictorianRules } from '@webgis/geometry/rules';
import { normaliseTurbineSettings } from '@webgis/geometry/turbines';
import { familyOf } from '@webgis/geometry/wetlands';
import { DEFAULT_STATE, ruleDataHere, ruleNoteHere, ruleUsableHere, setCurrentState, stateById } from '../state/states';
import { StateRulesNote } from '../turbines/TurbinesSection';
import { rollUp } from '../turbines/turbineState';

afterEach(() => {
  setCurrentState(DEFAULT_STATE);
});

const OWN = ['wetlands', 'watercourses', 'transmission', 'roads', 'airports', 'vegetation', 'heritage'];

describe('Queensland land rules', () => {
  const qld = stateById('qld')!;
  const vic = stateById('vic')!;

  it('switches on the rules Queensland has data for, and keeps the others off', () => {
    expect([...(qld.stateRules ?? [])].sort()).toEqual([...OWN].sort());
    for (const key of OWN) expect(ruleUsableHere(key, qld)).toBe(true);
    for (const key of ['planning', 'telecom', 'terrain', 'brolgaGoldenPlains', 'brolgaWillatook', 'brolgaFlocking']) expect(ruleUsableHere(key, qld)).toBe(false);
    // Rules that work everywhere, and every rule in Victoria.
    expect(ruleUsableHere('dwellings', qld)).toBe(true);
    expect(ruleDataHere(vic)).toBe(true);
    expect(ruleUsableHere('planning', vic)).toBe(true);
    expect(rulesWithoutData(qld.stateRules)).toEqual(['planning', 'telecom', 'terrain', 'brolgaGoldenPlains', 'brolgaWillatook', 'brolgaFlocking']);
  });

  it('reads a saved Queensland version with its own rules as saved, the others off', () => {
    const saved = { rules: { roads: { on: true, m: 250 }, planning: { on: true, m: 0 }, vegetation: { on: true, m: 0 } } };
    const rules = normaliseTurbineSettings(saved, ruleDataHere(qld)).rules;
    expect(rules.roads).toEqual({ on: true, m: 250 });
    expect(rules.vegetation.on).toBe(true);
    expect(rules.planning.on).toBe(false);
    // A new Queensland AOI: Victoria's defaults for its own rules (vegetation and heritage off until switched on).
    const fresh = withoutVictorianRules(defaultRules(), OWN);
    expect([fresh.roads.on, fresh.watercourses.on, fresh.airports.on, fresh.vegetation.on, fresh.terrain.on]).toEqual([true, true, true, false, false]);
  });

  it('names Queensland category shapes so the vegetation and heritage rules cut them', () => {
    const re = { id: 'qld-re:3', a: { layer: 'qld-regional-ecosystems', status: 'Endangered' } };
    expect(categoryKey('vegetation', re)).toBe('qld-regional-ecosystems:Endangered');
    expect(ruleKeepsOut('vegetation', { on: true, m: 0 }, re)).toBe(true);
    expect(ruleKeepsOut('vegetation', { on: true, m: 0, categories: ['qld-regional-ecosystems:Of concern'] }, re)).toBe(false);
    expect(categoryKey('heritage', { id: 'qld-hr:1', a: { layer: 'qld-heritage-register', name: 'x' } })).toBe('qld-heritage-register');
  });

  it('tells Queensland wetlands apart like Victoria\'s', () => {
    expect(familyOf('qld-ramsar:4')).toBe('international');
    expect(familyOf('qld-diwa:17')).toBe('national');
    expect(familyOf('qld-hes:2')).toBe('state');
    expect(familyOf('qld-wet:900')).toBe('state');
    expect(familyOf('411:5')).toBe('state');
  });

  it('lists Queensland\'s own rules in "What limits the land" even while off, with the note on its data', () => {
    const settings = normaliseTurbineSettings({}, ruleDataHere(qld));
    const view = { settings, land: { status: 'ready' as const, message: null, summary: null } };
    expect(rollUp(view).map((r) => r.key)).not.toContain('vegetation');
    const rows = rollUp(view, qld.stateRules);
    expect(rows.find((r) => r.key === 'vegetation')?.on).toBe(false);
    expect(rows.find((r) => r.key === 'roads')?.on).toBe(true);
    expect(rows.map((r) => r.key)).not.toContain('planning');
    expect(ruleNoteHere('roads', qld)).toContain('state-controlled roads');
    expect(ruleNoteHere('roads', vic)).toBeUndefined();
  });

  it('says only the rules still without Queensland data are off', () => {
    setCurrentState('qld');
    const html = renderToStaticMarkup(createElement(StateRulesNote));
    expect(html).toContain('planning overlays');
    expect(html).toContain('steep ground or valley');
    expect(html).not.toContain('roads');
    expect(html).not.toContain('watercourses');
  });
});

describe('Queensland AOIs saved before the Queensland rules', () => {
  const qld = stateById('qld')!;
  it('reads the five default-on rules as on when the version has no stamp, and keeps a stamped "off"', () => {
    const old = { rules: withoutVictorianRules(defaultRules()) };
    const read = normaliseTurbineSettings(old, ruleDataHere(qld)).rules;
    for (const key of ['wetlands', 'watercourses', 'transmission', 'roads', 'airports'] as const) expect(read[key].on).toBe(true);
    expect([read.vegetation.on, read.heritage.on, read.planning.on, read.terrain.on]).toEqual([false, false, false, false]);
    const stamped = { ...old, stateRulesVersion: STATE_RULES_VERSION };
    expect(normaliseTurbineSettings(stamped, ruleDataHere(qld)).rules.roads.on).toBe(false);
    // Victoria: never changed by the stamp or its absence.
    expect(normaliseTurbineSettings(old).rules.roads.on).toBe(false);
  });
});
