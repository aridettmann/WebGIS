// The native vegetation section opens its communities list by default; a list the user closed stays closed.
import { beforeEach, describe, expect, it } from 'vitest';
import { SECTION_LAYERS, categoriesToOpen, noteCategoriesToggled, useSectionLayerUi } from '../sections/sectionLayers';

const veg = SECTION_LAYERS.vegetation ?? [];

describe('start-open category lists', () => {
  beforeEach(() => useSectionLayerUi.setState({ switched: {}, closedCategories: {} }));

  it('opens the native vegetation communities list by default', () => {
    expect(categoriesToOpen(veg, [], {})).toEqual(['native-vegetation']);
    expect(categoriesToOpen(veg, ['native-vegetation'], {})).toEqual([]);
  });

  it('leaves other sections’ category lists closed', () => {
    for (const [section, specs] of Object.entries(SECTION_LAYERS)) if (section !== 'vegetation') expect(categoriesToOpen(specs ?? [], [], {})).toEqual([]);
  });

  it('remembers a closed list for the session, and forgets it when reopened', () => {
    const spec = veg[0]!;
    noteCategoriesToggled(spec, true);
    expect(categoriesToOpen(veg, [], useSectionLayerUi.getState().closedCategories)).toEqual([]);
    noteCategoriesToggled(spec, false);
    expect(categoriesToOpen(veg, [], useSectionLayerUi.getState().closedCategories)).toEqual(['native-vegetation']);
  });
});
