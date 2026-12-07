// Where land, houses, turbines and routes can be: the states the app covers (Victoria and Queensland have AOIs since
// 7 Dec 2026; the box is all of mainland Australia and Tasmania so another state needs no change here). A point
// outside it is a mistake (longitude and latitude swapped, a projected coordinate), not land. Each AOI's own MGA zone
// (aoiCrs.ts) does the maths; this box only catches nonsense.
export const APP_AREA = { west: 112, east: 155, south: -45, north: -9 } as const;

export const inAppArea = (lon: unknown, lat: unknown): boolean =>
  typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat) && lon >= APP_AREA.west && lon <= APP_AREA.east && lat >= APP_AREA.south && lat <= APP_AREA.north;

/** The words for a point outside it. */
export const OUTSIDE_AREA = 'outside Australia';
