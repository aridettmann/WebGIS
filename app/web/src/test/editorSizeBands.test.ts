// The editor can open before the catalogue is in (a draft reopened at start-up): the panel crashed in Queensland, 10 Dec 2026.
import { expect, it } from 'vitest';
import type { Catalog } from '../catalog/types';
import { sizeBandsOf } from '../editor/EditorPanel';

it('gives the same empty list on every read when there are no size bands', () => {
  expect(sizeBandsOf(null)).toEqual([]);
  expect(sizeBandsOf(null)).toBe(sizeBandsOf(null));
  const none = { layers: [], groups: [] } as unknown as Catalog;
  expect(sizeBandsOf(none)).toBe(sizeBandsOf(none));
});
