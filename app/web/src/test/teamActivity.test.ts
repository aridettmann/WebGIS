import { describe, expect, it } from 'vitest';
import { ago, dayName, duration, statusTone, thingsLine } from '../team/activityView';
import { shouldBeat } from '../team/heartbeat';
import { ACTIVITY_NOTICE } from '../team/NamePrompt';

const zero = { activeSeconds: 0, aoisCreated: 0, versionsSaved: 0, variationsCreated: 0, changeRequests: 0, exports: 0, slidesSaved: 0, landownerEdits: 0, viewsSaved: 0 };

describe('Team activity screen words', () => {
  it('active time in plain words', () => {
    expect(duration(0)).toBe('none');
    expect(duration(20)).toBe('under 1 min');
    expect(duration(45 * 60)).toBe('45 min');
    expect(duration(3 * 3600 + 20 * 60)).toBe('3 h 20 min');
    expect(duration(2 * 3600)).toBe('2 h');
  });

  it('what was saved, only what is not zero', () => {
    expect(thingsLine(zero)).toBe('Nothing saved');
    expect(thingsLine({ ...zero, versionsSaved: 12, changeRequests: 1 })).toBe('12 AOI changes saved, 1 change request sent');
    expect(thingsLine({ ...zero, exports: 2, slidesSaved: 3 })).toBe('2 exports and downloads, 3 slides saved');
  });

  it('days and "last active"', () => {
    const now = new Date(2026, 11, 7, 15, 0);
    expect(ago(null, now)).toBe('Never');
    expect(ago(new Date(2026, 11, 7, 9, 0).toISOString(), now)).toBe('Today');
    expect(ago(new Date(2026, 11, 6, 23, 0).toISOString(), now)).toBe('Yesterday');
    expect(ago(new Date(2026, 11, 2, 9, 0).toISOString(), now)).toBe('5 days ago');
    expect(dayName('2026-12-07')).toMatch(/7 Dec/);
  });

  it('status colours and the heartbeat only while in front', () => {
    expect(statusTone('Active')).toBe('ok');
    expect(statusTone('Install not finished')).toBe('warn');
    expect(statusTone('Installed, never opened')).toBe('muted');
    expect(shouldBeat('visible')).toBe(true);
    expect(shouldBeat('hidden')).toBe(false);
  });

  it('the staff notice is short and plain', () => {
    expect(ACTIVITY_NOTICE.length).toBeLessThan(140);
    expect(ACTIVITY_NOTICE).toMatch(/records when it is used/);
    expect(ACTIVITY_NOTICE).not.toMatch(/\b(IT|admin)/);
  });
});
