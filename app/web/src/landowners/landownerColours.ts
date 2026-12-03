// Landowner colours on the map, in the legend and in the Landowners list (no map code here, so tests can load it).
/**
 * Owner colours (owner, 21 Nov 2026: "these colors are too pale"): strong, saturated and colour-blind-friendly (the
 * Okabe-Ito set plus Paul Tol's vibrant and muted colours), in an order that keeps neighbouring owners apart. No grey:
 * grey is kept for a property whose owner is not known yet.
 */
export const OWNER_PALETTE = ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#f0e442', '#7e2f8e', '#117733', '#ee3377', '#44aa99', '#882255'] as const;
export const UNKNOWN_OWNER = '#8a8f98';
/** Fill opacity of the coloured properties (all three colourings; was 0.38, and no fill when coloured by owner). */
export const PROPERTY_FILL_OPACITY = 0.6;
