import { describe, expect, it } from 'vitest';
import { planningCode } from './planningCodes';

describe('planningCode', () => {
  it('knows overlay codes with or without a schedule number', () => {
    expect(planningCode('BMO', 'overlay')?.name).toBe('Bushfire Management Overlay');
    expect(planningCode('eso2', 'overlay')).toMatchObject({ code: 'ESO2', clause: '42.01' });
    expect(planningCode('SLO16', 'overlay')?.clause).toBe('42.03');
  });
  it('knows zone codes and the legend’s zone families', () => {
    expect(planningCode('FZ', 'zone')?.name).toBe('Farming Zone');
    expect(planningCode('RCZ2', 'zone')?.clause).toBe('35.06');
    expect(planningCode('Rural & agriculture', 'zone')?.name).toBe('Rural zones');
  });
  it('says nothing about codes it does not know', () => {
    expect(planningCode('XYZ', 'overlay')).toBeNull();
    expect(planningCode('BMO', 'zone')).toBeNull();
  });
});
