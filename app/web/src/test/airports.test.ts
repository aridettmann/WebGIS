// The Airports section's one buffer distance: the legend row, the drawn buffer and the headline all say the AOI's own
// distance (owner, 23 Nov 2026: "I should be able to edit the 5 km buffer").
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import { AIRPORT_BUFFER_LAYER, AP_BUFFER, airportBufferCollection, airportBufferEntry, airportBufferInFront, airportBufferLabel, airportBufferShape } from '../reference/airportBuffer';
import { frontLayerIds } from '../map/drawOrder';
import { LayerSync, type SyncTarget } from '../map/layerSync';
import { sectionShown } from '../sections/sectionLayers';
import { airportHeadline, type Answer } from '../reference/referenceActions';

const ll = (x: number, y: number): [number, number] => fromMga(400_000 + x, 5_800_000 + y) as [number, number];
const BOUNDARY = { type: 'Polygon' as const, coordinates: [[ll(0, 0), ll(4000, 0), ll(4000, 4000), ll(0, 4000), ll(0, 0)]] };
const AIRPORT = [{ id: 'a', g: { type: 'Point', coordinates: ll(4500, 2000) } }];

describe('airport buffer', () => {
  it('names the distance in the legend', () => {
    expect(airportBufferLabel(550)).toBe('550 m airport buffer');
    expect(airportBufferLabel(5000)).toBe('5 km airport buffer');
    expect(airportBufferLabel(1250)).toBe('1.25 km airport buffer');
    expect(airportBufferLabel(5600)).toBe('5.6 km airport buffer'); // the default since 30 Nov 2026
    expect(airportBufferLabel(5556)).toBe('5.556 km airport buffer'); // a saved distance, unrounded
  });

  it('draws the buffer at the distance set, and redraws when it changes', () => {
    const width = (m: number): number => {
      const xs = airportBufferShape(AIRPORT, m, BOUNDARY)!.coordinates.flat(2).map((p) => p[0]!);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(width(5000)).toBeGreaterThan(width(550) * 8);
    expect(airportBufferCollection(airportBufferShape(AIRPORT, 550, BOUNDARY)).features).toHaveLength(1);
    expect(airportBufferCollection(airportBufferShape(undefined, 550, BOUNDARY)).features).toHaveLength(0);
  });

  it('says the same distance in the headline', () => {
    const answer: Answer = { status: 'ready', lines: ['old words'], nearestAirport: { name: 'LATROBE VALLEY', m: 13_000 }, searchedKm: 25 };
    expect(airportHeadline(answer, 550)).toBe('Nearest airport: LATROBE VALLEY, 13 km — outside the 550 m buffer');
    expect(airportHeadline(answer, 20_000)).toBe('Nearest airport: LATROBE VALLEY, 13 km — the 20 km buffer reaches the AOI');
    expect(airportHeadline({ status: 'loading', lines: [] }, 550)).toBeNull();
  });
});

// Owner, 30 Nov 2026 (SF 02 Lismore, only Layout highlighted): "why is there an airport buffer even though the airport
// section is not highlighted". The buffer is drawn only with Airports in front, and is hidden, not left drawn, otherwise.
describe('airport buffer visibility', () => {
  it('shows only with Airports in front and its buffer row on', () => {
    expect(airportBufferInFront('airports', frontLayerIds('airports', {}))).toBe(true);
    expect(airportBufferInFront('layout', frontLayerIds('layout', {}))).toBe(false);
    expect(airportBufferInFront('turbines', frontLayerIds('turbines', {}))).toBe(false);
    expect(airportBufferInFront(null, frontLayerIds(null, {}))).toBe(false); // no AOI open, or a layout edit
    expect(airportBufferInFront('airports', frontLayerIds('airports', { [`airports:${AIRPORT_BUFFER_LAYER}`]: false }))).toBe(false);
  });

  it('keeps the 5 km rings off with Airports on behind another section, and its other layers on', () => {
    const behind = sectionShown(['layout', 'airports'], false, {}, [], 'layout');
    expect(behind.has(AIRPORT_BUFFER_LAYER)).toBe(false);
    expect(behind.has('airports')).toBe(true);
    expect(behind.has('airport-runways')).toBe(true);
    expect(sectionShown(['layout'], false, {}, [], 'layout').has(AIRPORT_BUFFER_LAYER)).toBe(false);
    expect(sectionShown(['layout', 'airports'], false, {}, [], 'airports').has(AIRPORT_BUFFER_LAYER)).toBe(true);
  });

  it('hides the drawn buffer once another section comes to the front', () => {
    const visibility = new Map<string, unknown>();
    const target: SyncTarget = {
      getSource: () => undefined,
      addSource: () => undefined,
      addLayer: (spec) => void visibility.set(spec.id, (spec.layout as { visibility?: string } | undefined)?.visibility),
      moveLayer: () => undefined,
      getLayersOrder: () => [...visibility.keys()],
      setPaintProperty: () => undefined,
      setLayoutProperty: (id, name, value) => void (name === 'visibility' && visibility.set(id, value)),
      setFilter: () => undefined,
    };
    const sync = new LayerSync(target, 'anchor');
    const draw = (focus: string): void => sync.sync([airportBufferEntry(airportBufferInFront(focus, frontLayerIds(focus as never, {})), '#22d3ee')]);
    draw('airports');
    expect(visibility.get(`${AP_BUFFER}::fill`)).toBe('visible');
    draw('layout');
    expect(visibility.get(`${AP_BUFFER}::fill`)).toBe('none');
    expect(visibility.get(`${AP_BUFFER}::line`)).toBe('none');
  });
});
