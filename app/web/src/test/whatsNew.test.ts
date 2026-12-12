import { describe, expect, it } from 'vitest';
import { UPDATES } from '../whatsNew/updates';
import {
  LAST_SEEN_KEY,
  UPDATE_STATES,
  statesLabel,
  byDay,
  dayHeading,
  hasUnseen,
  isValidDate,
  newKeys,
  newestFirst,
  newestKey,
  readLastSeen,
  unseen,
  updateKey,
  writeLastSeen,
  type Update,
} from '../whatsNew/entries';

const u = (date: string, title: string): Update => ({ date, states: 'all', title });

describe("the What's new list", () => {
  it('has entries, each with a real date and a title', () => {
    expect(UPDATES.length).toBeGreaterThanOrEqual(40);
    for (const e of UPDATES) {
      expect(isValidDate(e.date), e.date).toBe(true);
      expect(e.title.trim().length, e.date).toBeGreaterThan(0);
    }
  });

  it('says which state each change is in', () => {
    for (const e of UPDATES) {
      if (e.states === 'all') continue;
      expect(e.states.length, `${e.date} ${e.title}`).toBeGreaterThan(0);
      for (const s of e.states) expect(UPDATE_STATES, `${e.date} ${e.title}`).toContain(s);
    }
    expect(statesLabel({ states: 'all' })).toBe('All states');
    expect(statesLabel({ states: ['qld', 'nsw'] })).toBe('QLD, NSW');
  });

  it('is written newest first, so a new line goes at the top', () => {
    for (let i = 1; i < UPDATES.length; i++) expect(UPDATES[i - 1]!.date >= UPDATES[i]!.date, `${UPDATES[i]!.date} ${UPDATES[i]!.title}`).toBe(true);
    expect(newestFirst(UPDATES)).toEqual([...UPDATES]);
  });

  it('has no repeated entries', () => {
    expect(new Set(UPDATES.map(updateKey)).size).toBe(UPDATES.length);
  });

  it('starts no earlier than the new app and is not dated in the future', () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    for (const e of UPDATES) {
      expect(e.date >= '2026-11-19', e.title).toBe(true);
      expect(e.date <= tomorrow, e.title).toBe(true);
    }
  });

  it('is plain words: no file names or commit hashes', () => {
    for (const e of UPDATES) {
      const text = `${e.title} ${e.details ?? ''}`;
      expect(text, text).not.toMatch(/\.(tsx?|py|mjs|json|md|sqlite|pmtiles)\b/);
      expect(text, text).not.toMatch(/\b[0-9a-f]{7,40}\b/);
    }
  });

  it('marks the day the app was first shared with the team', () => {
    expect(UPDATES.filter((e) => e.milestone).map((e) => e.date)).toEqual(['2026-11-22']);
  });
});

describe('dates and days', () => {
  it('accepts real days only', () => {
    expect(isValidDate('2026-12-03')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('3 Dec 2026')).toBe(false);
    expect(isValidDate('2026-12-3')).toBe(false);
  });

  it('heads each day in words', () => {
    expect(dayHeading('2026-12-03')).toBe('Thursday 3 December 2026');
    expect(dayHeading('2026-11-22')).toBe('Sunday 22 November 2026');
  });

  it('sorts newest day first and keeps the order within a day', () => {
    const list = [u('2026-11-20', 'a'), u('2026-11-22', 'b'), u('2026-11-20', 'c'), u('2026-11-22', 'd')];
    expect(newestFirst(list).map((e) => e.title)).toEqual(['b', 'd', 'a', 'c']);
    expect(byDay(list).map((d) => [d.date, d.updates.map((e) => e.title).join('')])).toEqual([
      ['2026-11-22', 'bd'],
      ['2026-11-20', 'ac'],
    ]);
  });
});

describe('the unseen dot', () => {
  const list = [u('2026-12-03', 'newest'), u('2026-12-03', 'second'), u('2026-11-30', 'older'), u('2026-11-24', 'oldest')];

  it('shows on a first visit, without marking every entry New', () => {
    expect(hasUnseen(list, null)).toBe(true);
    expect(newKeys(list, null).size).toBe(0);
  });

  it('is gone once the newest entry has been seen', () => {
    expect(hasUnseen(list, newestKey(list))).toBe(false);
    expect(newestKey(list)).toBe('2026-12-03 newest');
  });

  it('counts the entries above the last one seen', () => {
    expect(unseen(list, '2026-11-30 older').map((e) => e.title)).toEqual(['newest', 'second']);
    expect([...newKeys(list, '2026-11-30 older')]).toEqual(['2026-12-03 newest', '2026-12-03 second']);
    // A line added at the top of a day already seen still counts.
    expect(unseen(list, '2026-12-03 second').map((e) => e.title)).toEqual(['newest']);
  });

  it('falls back to later days when the seen entry was reworded or removed', () => {
    expect(unseen(list, '2026-11-30 a title that changed').map((e) => e.title)).toEqual(['newest', 'second']);
    expect(hasUnseen(list, '2026-12-03 a title that changed')).toBe(false);
    expect(unseen(list, 'rubbish').length).toBe(list.length);
  });

  it('an empty list never shows the dot', () => {
    expect(hasUnseen([], null)).toBe(false);
    expect(newestKey([])).toBeNull();
  });
});

describe('remembering the last seen entry', () => {
  it('reads and writes one key', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readLastSeen(store)).toBeNull();
    writeLastSeen('2026-12-03 newest', store);
    expect(data.get(LAST_SEEN_KEY)).toBe('2026-12-03 newest');
    expect(readLastSeen(store)).toBe('2026-12-03 newest');
  });

  it('works without storage (blocked or full)', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(readLastSeen(broken)).toBeNull();
    expect(() => writeLastSeen('x', broken)).not.toThrow();
    expect(readLastSeen(null)).toBeNull();
    expect(() => writeLastSeen('x', null)).not.toThrow();
  });
});
