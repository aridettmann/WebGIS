import { describe, expect, it } from 'vitest';
import { accuracyWords, faunaCard, recordDateWords } from '../reference/faunaCard';

const today = new Date(2026, 10, 24);

describe('bird and bat record card', () => {
  it('writes the date with its age', () => {
    expect(recordDateWords('2019-03-14', 2019, today)).toBe('14 Mar 2019 (7 years ago)');
    expect(recordDateWords('2025-11-25', 2025, today)).toBe('25 Nov 2025 (less than a year ago)');
    expect(recordDateWords('2025-11-24', 2025, today)).toBe('24 Nov 2025 (1 year ago)');
    expect(recordDateWords(null, 1992, today)).toBe('1992 (34 years ago)');
    expect(recordDateWords('2026-12-04', 2026, today)).toBe('4 Dec 2026');
    expect(recordDateWords('', null, today)).toBe('Not given');
  });
  it('says how exact the location is', () => {
    expect(accuracyWords(0.05)).toBe('within 50 m');
    expect(accuracyWords(1)).toBe('within 1 km');
    expect(accuracyWords(9)).toBe('within 9 km (approximate)');
    expect(accuracyWords(null)).toBe('Not given');
  });
  it('names the species and fills blanks', () => {
    const c = faunaCard(
      { comm_name: 'Little Eagle', sci_name: 'Hieraaetus morphnoides', concern: 'Probable concern', recordtype: 'Heard', record_date: '2019-03-14', max_acc_km: 0.1, ffg_desc: 'Vulnerable', record_id: '5', source: 'Fauna 25' },
      today,
    );
    expect([c.title, c.sub]).toEqual(['Little Eagle', 'Hieraaetus morphnoides · Probable concern']);
    expect(c.rows.map((r) => r.value)).toEqual(['Heard', '14 Mar 2019 (7 years ago)', 'Not given', 'within 100 m', 'Not given', 'Vulnerable', 'None given', '5, Fauna 25']);
  });
});
