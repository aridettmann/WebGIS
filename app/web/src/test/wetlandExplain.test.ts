// "How the buffers were worked out": step sentences and overlay shapes, including an AOI with no wetlands.
import { describe, expect, it } from 'vitest';
import { STEPS, endingWords, litFeatures, stepFeatures, stepSentence, type ExplainInput } from '../wetlands/explainMap';

const empty: ExplainInput = {
  effective: [],
  breedingRecords: [],
  flocking: [],
  corridors: null,
  wetlandLand: null,
  flockingLand: null,
  wetlandHa: 0,
  flockingHa: 0,
  wetlandsOn: true,
};

describe('explainer with no wetlands near the AOI', () => {
  it('every step has a plain sentence and draws nothing', () => {
    for (const step of STEPS) {
      expect(stepSentence(step, empty).length).toBeGreaterThan(10);
      expect(stepFeatures(step, empty)).toEqual([]);
    }
    expect(stepSentence('breeding', empty)).toBe('No breeding wetlands: nobody answered one and no recent record points to one.');
    expect(litFeatures(empty, 'near')).toEqual([]);
  });

  it('ending words follow the plain distance', () => {
    expect(endingWords('plain', 120)).toBe('120 m, plain wetland setback');
    expect(endingWords('near', 50)).toBe('900 m, near breeding');
  });

  it('the wetland rule switched off is said so', () => {
    expect(stepSentence('final', { ...empty, wetlandsOn: false })).toBe('The wetland rule is off, so wetlands take no land.');
  });
});
