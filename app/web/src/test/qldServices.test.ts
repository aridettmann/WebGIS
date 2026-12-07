// Queensland live services: URL builders, response parsing (small recorded answers for a public lot in Toowoomba,
// 7 Dec 2026; no owner or AOI data), the card model, basemap choices and the licence flag.
import { afterEach, describe, expect, it } from 'vitest';
import { basemapById, stateBasemaps } from '../map/basemaps';
import {
  PARCEL_MIN_ZOOM,
  QLD_AERIAL_LICENCE_CONFIRMED,
  QLD_AERIAL_TILES,
  QLD_TOPO_TILES,
  STATE_PLANNING_MAP_URL,
  candidatesUrl,
  councilSchemeNote,
  formatParcelArea,
  officialQldUrl,
  parcelCardModel,
  parcelQueryUrl,
  parseCandidates,
  parseParcel,
  parseSuggestions,
  suggestUrl,
} from '../qld/qldServices';
import { STATES, setCurrentState } from '../state/states';

const PARCEL_ANSWER = {
  features: [
    {
      attributes: {
        lot: '1', plan: 'SP345166', lotplan: '1SP345166', tenure: 'Freehold', lot_area: 2136.0, excl_area: 0.0,
        locality: 'Toowoomba City', shire_name: 'Toowoomba Regional', parcel_typ: 'Lot Type Parcel',
        smis_map: 'https://apps.information.qld.gov.au/data/v2/Cadastre/SmartMap?lot=1&plan=SP345166',
      },
    },
  ],
};
const SUGGEST_ANSWER = {
  suggestions: [
    { text: 'Dulacca, Queensland', magicKey: 'abc', isCollection: false },
    { text: 'A collection', magicKey: 'def', isCollection: true },
    { text: 'No key', magicKey: '' },
  ],
};
const CANDIDATES_ANSWER = {
  spatialReference: { wkid: 4326 },
  candidates: [
    { address: 'Dulacca, Queensland', location: { x: 149.76639, y: -26.69667 }, score: 100 },
    { address: 'Somewhere far away', location: { x: 10, y: 50 }, score: 90 },
    { address: 'No point' },
  ],
};

afterEach(() => setCurrentState('vic'));

describe('Queensland URL builders', () => {
  it('asks the parcel layer about one point, with no geometry back', () => {
    const u = new URL(parcelQueryUrl(151.95, -27.56));
    expect(u.origin + u.pathname).toBe('https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer/4/query');
    expect(u.searchParams.get('geometry')).toBe('151.95,-27.56');
    expect(u.searchParams.get('geometryType')).toBe('esriGeometryPoint');
    expect(u.searchParams.get('inSR')).toBe('4326');
    expect(u.searchParams.get('returnGeometry')).toBe('false');
    expect(PARCEL_MIN_ZOOM).toBeGreaterThan(5);
  });
  it('builds suggest and findAddressCandidates URLs (magicKey only when given)', () => {
    const s = new URL(suggestUrl('  Dulacca '));
    expect(s.pathname).toMatch(/QldLocator\/GeocodeServer\/suggest$/);
    expect(s.searchParams.get('text')).toBe('Dulacca');
    const c = new URL(candidatesUrl('1SP345166'));
    expect(c.pathname).toMatch(/findAddressCandidates$/);
    expect(c.searchParams.get('SingleLine')).toBe('1SP345166');
    expect(c.searchParams.get('outSR')).toBe('4326');
    expect(c.searchParams.has('magicKey')).toBe(false);
    expect(new URL(candidatesUrl('x', 'k1')).searchParams.get('magicKey')).toBe('k1');
  });
  it('tiles are z/y/x on official hosts', () => {
    for (const t of [QLD_AERIAL_TILES, QLD_TOPO_TILES]) {
      expect(t).toMatch(/^https:\/\/spatial-(gis|img)\.information\.qld\.gov\.au\/.*\/tile\/\{z\}\/\{y\}\/\{x\}$/);
    }
  });
});

describe('Queensland response parsing', () => {
  it('reads a parcel and keeps the SmartMap link', () => {
    const p = parseParcel(PARCEL_ANSWER)!;
    expect(p).toMatchObject({ lotplan: '1SP345166', tenure: 'Freehold', areaM2: 2136, locality: 'Toowoomba City', council: 'Toowoomba Regional' });
    expect(p.smartMapUrl).toContain('SmartMap?lot=1&plan=SP345166');
  });
  it('no lot, an error answer or junk gives null', () => {
    expect(parseParcel({ features: [] })).toBeNull();
    expect(parseParcel({ error: { code: 400 } })).toBeNull();
    expect(parseParcel(null)).toBeNull();
  });
  it('drops links that are not https on a .qld.gov.au host', () => {
    expect(officialQldUrl('http://apps.information.qld.gov.au/x')).toBeNull();
    expect(officialQldUrl('https://evil.example.com/qld.gov.au')).toBeNull();
    expect(officialQldUrl('https://notqld.gov.au.example.com/')).toBeNull();
    expect(officialQldUrl('javascript:alert(1)')).toBeNull();
    expect(officialQldUrl('https://apps.information.qld.gov.au/a')).not.toBeNull();
  });
  it('formats areas', () => {
    expect(formatParcelArea(2136)).toBe('2,136 m²');
    expect(formatParcelArea(250000)).toBe('25 ha');
    expect(formatParcelArea(null)).toBe('—');
  });
  it('keeps real suggestions only', () => {
    expect(parseSuggestions(SUGGEST_ANSWER)).toEqual([{ text: 'Dulacca, Queensland', magicKey: 'abc' }]);
    expect(parseSuggestions({})).toEqual([]);
  });
  it('keeps candidates with a point inside Queensland', () => {
    expect(parseCandidates(CANDIDATES_ANSWER)).toEqual([{ label: 'Dulacca, Queensland', lon: 149.76639, lat: -26.69667 }]);
    expect(parseCandidates(undefined)).toEqual([]);
  });
});

describe('the property card and planning links', () => {
  it('shows lot, tenure, area, locality, council, SmartMap and the State planning map', () => {
    const m = parcelCardModel({ status: 'found', parcel: parseParcel(PARCEL_ANSWER)! });
    expect(m.rows.map((r) => r.label)).toEqual(['Lot on plan', 'Tenure', 'Area', 'Locality', 'Council']);
    expect(m.links.map((l) => l.label)).toEqual(['SmartMap', 'Open in State planning map']);
    expect(m.links[1]!.url).toBe(STATE_PLANNING_MAP_URL);
    expect(STATE_PLANNING_MAP_URL).toBe('https://planning.dsdmip.qld.gov.au/maps?type=spp');
    expect(m.planningNote).toContain('Toowoomba Regional');
    expect(councilSchemeNote('')).toContain('local council');
  });
  it('says plainly when the service is down or there is no lot', () => {
    expect(parcelCardModel({ status: 'unavailable' }).message).toContain('did not answer');
    expect(parcelCardModel({ status: 'none' }).message).toContain('No lot found');
  });
});

describe('Queensland basemaps', () => {
  it('offers the state aerial and topo in Queensland only, Victoria unchanged', () => {
    expect(stateBasemaps().map((b) => b.id)).not.toContain('qld-aerial');
    setCurrentState('qld');
    const ids = stateBasemaps().map((b) => b.id);
    expect(ids).toContain('qld-aerial');
    expect(ids).toContain('qld-topo');
    expect(basemapById('qld-aerial').overlay).toContain('QldImageryLabel');
    expect(basemapById('qld-aerial').attribution).toContain('State of Queensland');
  });
  it('flags the unconfirmed aerial licence and has a Queensland locator', () => {
    expect(QLD_AERIAL_LICENCE_CONFIRMED).toBe(false);
    expect(STATES.find((s) => s.id === 'qld')!.locator).toBe('qld');
    expect(STATES.find((s) => s.id === 'vic')!.locator).toBeUndefined();
  });
});
