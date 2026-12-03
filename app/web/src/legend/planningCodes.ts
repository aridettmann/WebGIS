// What Victoria's planning overlays and zones are, in plain words (owner, 26 Nov 2026: "an option to get info on each
// overlay"): the full name, the Victoria Planning Provisions clause, and what it tends to mean for wind farm works. A
// general guide only: each overlay's schedule (by council) sets the detail. Preliminary prospecting information only.

export interface PlanningCode {
  name: string;
  clause: string;
  /** What it tends to mean for a wind farm, in a sentence or two. */
  note: string;
}

export const PLANNING_LINKS = [
  { title: 'Planning Schemes Online', url: 'https://planning-schemes.app.planning.vic.gov.au/' },
  { title: 'VicPlan (a property’s zones and overlays)', url: 'https://mapshare.vic.gov.au/vicplan/' },
] as const;

const OVERLAYS: Record<string, PlanningCode> = {
  BMO: { name: 'Bushfire Management Overlay', clause: '44.06', note: 'High bushfire hazard. Buildings and works need a permit with bushfire protection (defendable space, water, access); expect the CFA to be consulted.' },
  ESO: { name: 'Environmental Significance Overlay', clause: '42.01', note: 'Environmental values named in its schedule (waterways, habitat and the like). Works and removing vegetation often need a permit; read the schedule.' },
  SLO: { name: 'Significant Landscape Overlay', clause: '42.03', note: 'A landscape of recognised significance. The visual impact of tall structures gets close attention; read the schedule’s objectives.' },
  VPO: { name: 'Vegetation Protection Overlay', clause: '42.02', note: 'Significant vegetation. Removing, destroying or lopping it needs a permit.' },
  LSIO: { name: 'Land Subject to Inundation Overlay', clause: '44.04', note: 'Floodplain. Buildings and works need a permit and the catchment management authority is consulted; keep turbines, tracks and cabling out where you can.' },
  FO: { name: 'Floodway Overlay', clause: '44.03', note: 'Where floodwater flows fast and deep. Works are strongly discouraged: best avoided.' },
  SMO: { name: 'Salinity Management Overlay', clause: '44.02', note: 'Salinity discharge or recharge areas. Works and removing vegetation may need a permit.' },
  EMO: { name: 'Erosion Management Overlay', clause: '44.01', note: 'Land prone to erosion or landslip. Earthworks need a permit, often with a geotechnical assessment.' },
  SBO: { name: 'Special Building Overlay', clause: '44.05', note: 'Overland flooding in built-up areas. Buildings and works need a permit.' },
  SRO: { name: 'State Resource Overlay', clause: '44.07', note: 'Land over a state-significant resource (such as coal). Use and development must not prejudice getting at the resource.' },
  HO: { name: 'Heritage Overlay', clause: '43.01', note: 'A heritage place. Buildings, works and demolition need a permit; check what makes the place significant.' },
  DDO: { name: 'Design and Development Overlay', clause: '43.02', note: 'Built-form controls (height, setbacks, appearance) set by its schedule.' },
  IPO: { name: 'Incorporated Plan Overlay', clause: '43.03', note: 'Development must follow a plan incorporated in the scheme.' },
  DPO: { name: 'Development Plan Overlay', clause: '43.04', note: 'A development plan has to be approved before permits are granted.' },
  NCO: { name: 'Neighbourhood Character Overlay', clause: '43.05', note: 'Protects a neighbourhood’s character; mostly in towns.' },
  PAO: { name: 'Public Acquisition Overlay', clause: '45.01', note: 'Land reserved for a public purpose (a road, rail line and so on). Best avoided.' },
  AEO: { name: 'Airport Environs Overlay', clause: '45.02', note: 'Around an airport: aircraft noise and building heights. Relevant to tall structures; see the Airports section.' },
  EAO: { name: 'Environmental Audit Overlay', clause: '45.03', note: 'Possibly contaminated land: an audit may be needed before sensitive uses.' },
  RO: { name: 'Road Closure Overlay', clause: '45.04', note: 'A road to be closed.' },
  RXO: { name: 'Restructure Overlay', clause: '45.05', note: 'Old subdivisions to be restructured before development.' },
  DCPO: { name: 'Development Contributions Plan Overlay', clause: '45.06', note: 'Development pays contributions under a plan.' },
  ICO: { name: 'Infrastructure Contributions Overlay', clause: '45.11', note: 'Development pays infrastructure contributions.' },
  PO: { name: 'Parking Overlay', clause: '45.09', note: 'Car parking rules; mostly in towns.' },
  SCO: { name: 'Specific Controls Overlay', clause: '45.12', note: 'Site-specific controls set by an incorporated document; read it for what it allows or restricts.' },
  BFO: { name: 'Built Form Overlay', clause: '43.06', note: 'Built-form controls for growth areas; mostly in towns.' },
  BAO: { name: 'Buffer Area Overlay', clause: '44.08', note: 'A buffer around a use with off-site effects (such as industry or a treatment plant); sensitive uses are controlled.' },
  CLPO: { name: 'City Link Project Overlay', clause: '45.07', note: 'Melbourne’s CityLink project land.' },
  MAEO: { name: 'Melbourne Airport Environs Overlay', clause: '45.08', note: 'Aircraft noise around Melbourne Airport.' },
  UFZ: { name: 'Urban Floodway Zone', clause: '37.03', note: 'Urban floodways: works are strongly discouraged.' },
};

/** The zone families the legend groups zones into (owner's map shows families, not codes). */
const ZONE_FAMILIES: Record<string, PlanningCode> = {
  'RURAL & AGRICULTURE': { name: 'Rural zones', clause: '35', note: 'Farming, Rural Activity, Rural Living, Green Wedge and Rural Conservation zones. Farming Zone is where most Victorian wind farms sit; a wind energy facility needs a permit (clause 52.32). Rural Living and Rural Conservation get closer scrutiny.' },
  'CONSERVATION & RECREATION': { name: 'Public conservation and recreation zones', clause: '36.02–36.03', note: 'Parks, reserves and public conservation land. Turbines and works here are very unlikely: best avoided.' },
  RESIDENTIAL: { name: 'Residential zones', clause: '32', note: 'Town and township housing. Keep well away: dwellings mean setbacks, noise and visual limits.' },
  'COMMERCIAL & ACTIVITY CENTRES': { name: 'Commercial zones', clause: '34', note: 'Town centres and commercial land. Not turbine land.' },
  INDUSTRIAL: { name: 'Industrial zones', clause: '33', note: 'Industrial land. Not usually turbine land, though sometimes useful for substations or laydown.' },
  'PUBLIC USE & TRANSPORT': { name: 'Public Use and Transport zones', clause: '36.01, 36.04', note: 'Utilities, services, roads and rail. Crossings for cables and access need the owner’s consent.' },
  'DEVELOPMENT & SPECIAL USE': { name: 'Special Use, Comprehensive Development and similar zones', clause: '37', note: 'A particular use set by each schedule (quarries, showgrounds, private reserves and so on). Read the schedule.' },
  FLOODING: { name: 'Urban Floodway Zone', clause: '37.03', note: 'Floodways: works are strongly discouraged.' },
};

const ZONES: Record<string, PlanningCode> = {
  FZ: { name: 'Farming Zone', clause: '35.07', note: 'The usual zone for wind farms in rural Victoria; a wind energy facility needs a permit (see clause 52.32).' },
  RCZ: { name: 'Rural Conservation Zone', clause: '35.06', note: 'Rural land with conservation values first; expect closer scrutiny of a wind farm.' },
  RAZ: { name: 'Rural Activity Zone', clause: '35.08', note: 'Farming with other compatible uses.' },
  RLZ: { name: 'Rural Living Zone', clause: '35.03', note: 'Rural residential land: houses close together; usually a poor fit for turbines.' },
  GWZ: { name: 'Green Wedge Zone', clause: '35.04', note: 'Melbourne’s green wedges; strict controls on use and development.' },
  GWAZ: { name: 'Green Wedge A Zone', clause: '35.05', note: 'Green wedge land with smaller lots.' },
  PCRZ: { name: 'Public Conservation and Resource Zone', clause: '36.03', note: 'Public land for conservation (parks, reserves).' },
  PPRZ: { name: 'Public Park and Recreation Zone', clause: '36.02', note: 'Public parks and recreation land.' },
  PUZ: { name: 'Public Use Zone', clause: '36.01', note: 'Land for public utilities and services (the schedule number says which).' },
  TRZ: { name: 'Transport Zone', clause: '36.04', note: 'Roads and rail.' },
  SUZ: { name: 'Special Use Zone', clause: '37.01', note: 'A particular use set by its schedule.' },
  IN1Z: { name: 'Industrial 1 Zone', clause: '33.01', note: 'Industrial land.' },
  TZ: { name: 'Township Zone', clause: '32.05', note: 'Small towns: houses and town uses.' },
  LDRZ: { name: 'Low Density Residential Zone', clause: '32.03', note: 'Large residential lots on town edges.' },
  GRZ: { name: 'General Residential Zone', clause: '32.08', note: 'Town housing.' },
  NRZ: { name: 'Neighbourhood Residential Zone', clause: '32.09', note: 'Town housing with limited change.' },
  MUZ: { name: 'Mixed Use Zone', clause: '32.04', note: 'Housing mixed with other uses.' },
  C1Z: { name: 'Commercial 1 Zone', clause: '34.01', note: 'Town centres.' },
  CDZ: { name: 'Comprehensive Development Zone', clause: '37.02', note: 'Development to a plan in its schedule.' },
  UFZ: { name: 'Urban Floodway Zone', clause: '37.03', note: 'Urban floodways.' },
  CA: { name: 'Commonwealth Land', clause: '—', note: 'Commonwealth land: not controlled by the Victorian planning scheme.' },
};

/** A code as the map has it ("ESO1", "BMO", "FZ") -> what it is, or null when not known. */
export function planningCode(raw: string, kind: 'overlay' | 'zone'): (PlanningCode & { code: string }) | null {
  const code = raw.trim().toUpperCase();
  const table = kind === 'overlay' ? OVERLAYS : ZONES;
  const hit = table[code] ?? table[code.replace(/\d+$/, '')] ?? (kind === 'zone' ? ZONE_FAMILIES[code] : undefined);
  return hit ? { ...hit, code } : null;
}

/** Which legend layers carry planning codes. */
export const PLANNING_CODE_LAYERS: Record<string, 'overlay' | 'zone'> = { 'planning-overlays': 'overlay', 'planning-zones': 'zone' };
