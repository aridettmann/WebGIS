import { describe, expect, it } from 'vitest';
import { initials } from '../team/ProfileButton';

describe('profile initials', () => {
  it('uses first and last initials of a name', () => {
    expect(initials('Pat Example', 'pat.example_x')).toBe('PE');
    expect(initials('Jane Mary Citizen', null)).toBe('JC');
  });
  it('falls back to the login, without its short ending', () => {
    expect(initials(null, 'jane.citizen_abc')).toBe('JC');
    expect(initials('', 'tester')).toBe('TE');
  });
  it('shows ? when there is nothing', () => {
    expect(initials(null, null)).toBe('?');
  });
});
