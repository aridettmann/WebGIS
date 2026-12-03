import { describe, expect, it } from 'vitest';
import { emptyView, followMoves } from '../state/view';

describe('layers moved to another group', () => {
  it('leaves the old group once, and stays if dragged back by hand', () => {
    const saved = { ...emptyView(), order: { children: { other: ['l:a', 'l:hvp-forestry', 'l:b'], 'local-files': ['l:c'] } } } as Parameters<typeof followMoves>[0];
    const once = followMoves(saved);
    expect(once.order!.children.other).toEqual(['l:a', 'l:b']);
    expect(once.order!.children['local-files']).toEqual(['l:c']);
    const back = { ...once, order: { children: { ...once.order!.children, other: ['l:hvp-forestry'] } } } as typeof once;
    expect(followMoves(back)).toBe(back);
    expect(followMoves(emptyView()).order).toBeUndefined();
  });
});
