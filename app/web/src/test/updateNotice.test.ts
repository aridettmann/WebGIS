import { describe, expect, it } from 'vitest';
import { scriptIn } from '../update/UpdateNotice';

describe('a newer page', () => {
  it('reads the script the page is made of', () => {
    expect(scriptIn('<html><script type="module" crossorigin src="/assets/index-D0P0ufa7.js"></script>')).toBe('/assets/index-D0P0ufa7.js');
    expect(scriptIn('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
  });
});
