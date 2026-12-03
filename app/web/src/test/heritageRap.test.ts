// Cultural heritage shows the Registered Aboriginal Party areas (Traditional Owners; owner, 3 Dec 2026, a coworker's
// request for one AOI: "add ... the boundaries of Traditional Owners" and "who the Responsible Aboriginal Party is
// for the AOI"): the layer with Cultural heritage in front, a line naming the AOI's RAP, and the RAP names on the map.
import { describe, expect, it } from 'vitest';
import { fromMga } from '@webgis/geometry/land';
import type { RefFeature } from '@webgis/geometry/reference';
import { RAP_LAYER, RAP_REACH_KM, workOut } from '../reference/referenceActions';
import { piecesOf, RAP_LABELS, REZ_LABELS } from '../reference/rezLabels';
import { SECTION_LAYERS, sectionShown } from '../sections/sectionLayers';

const ll = (x: number, y: number): [number, number] => fromMga(400_000 + x, 5_800_000 + y) as [number, number];
const square = (x0: number, y0: number, s: number) => ({ type: 'Polygon', coordinates: [[ll(x0, y0), ll(x0 + s, y0), ll(x0 + s, y0 + s), ll(x0, y0 + s), ll(x0, y0)]] });
const AOI = { type: 'Polygon' as const, coordinates: square(0, 0, 2000).coordinates };
const OPTS = { ringM: 5000, km: 50 };
const EM = 'Eastern Maar Aboriginal Corporation';
const WA = 'Wadawurrung Traditional Owners Aboriginal Corporation';

describe('Cultural heritage: RAP lines', () => {
  it('names the AOI’s RAP under the heritage lines, and the nearest other RAP within 50 km', async () => {
    const asked: string[] = [];
    const get = async (id: string): Promise<RefFeature[]> => {
      asked.push(id);
      return id === RAP_LAYER
        ? [
            { id: 'r1', g: square(-20_000, -20_000, 40_000), a: { name: EM, short_name: 'Eastern Maar' } },
            { id: 'r2', g: square(9000, -20_000, 40_000), a: { name: WA, short_name: 'Wadawurrung' } },
          ]
        : [];
    };
    const a = await workOut('heritage', AOI, OPTS, get);
    expect(asked.sort()).toEqual(['cultural-heritage-sensitivity', 'heritage-inventory', 'heritage-register', 'rap-boundaries']);
    expect(a.lines.slice(2)).toEqual([`Registered Aboriginal Party: ${EM}`, `Nearest other RAP: ${WA}, 7.0 km`]);
    expect(RAP_REACH_KM).toBe(50);
  });

  it('says where no RAP is appointed', async () => {
    const get = async (): Promise<RefFeature[]> => [];
    expect((await workOut('heritage', AOI, OPTS, get)).lines[2]).toBe('No RAP appointed here — First Peoples–State Relations / Aboriginal Heritage Council');
  });

  it('still answers when the RAP source cannot be read', async () => {
    const get = async (id: string): Promise<RefFeature[]> => {
      if (id === RAP_LAYER) throw new Error('The source of this layer is not on this computer.');
      return [];
    };
    const a = await workOut('heritage', AOI, OPTS, get);
    expect(a.status).toBe('ready');
    expect(a.lines).toHaveLength(2);
    expect(a.note).toContain('could not be read');
  });
});

describe('Cultural heritage: RAP layer and labels', () => {
  it('is on with the section, drawn only while Cultural heritage is in front', () => {
    const spec = SECTION_LAYERS.heritage!.find((s) => s.layerId === RAP_LAYER);
    expect(spec?.on).toBe(true);
    expect(spec?.frontOnly).toBe(true);
    expect(sectionShown(['heritage'], false, {}, [], 'heritage').get(RAP_LAYER)).toBe(true);
    expect(sectionShown(['heritage', 'regional'], false, {}, [], 'regional').get(RAP_LAYER)).toBeUndefined();
  });

  it('labels the RAP areas by short name, the REZs as before', () => {
    expect(RAP_LABELS.layer).toBe(RAP_LAYER);
    expect(RAP_LABELS.text('Eastern Maar')).toBe('Eastern Maar');
    expect(REZ_LABELS.text('Western')).toBe('Western REZ');
    const pieces = piecesOf([{ properties: { name: EM, short_name: 'Eastern Maar' }, geometry: { type: 'Polygon', coordinates: [[[142, -38], [143, -38], [143, -37], [142, -38]]] } }], RAP_LABELS.field);
    expect(pieces.map((p) => p.name)).toEqual(['Eastern Maar']);
  });
});
