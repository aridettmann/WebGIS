// Titles and owners (docs/spec/04-landowners-titles-outputs.md, features 3-5, 8, 12-13): reading a Victorian title
// statement's text (volume/folio, land description, parcel references, every registered proprietor, owner type,
// tenure, registration, co-ownership), parcel reference keys, owner sets and groups, contact status and the Terrain
// order CSV. Ported from the old app's title_library.py / title_proprietors.py / title_classification.py (read only).
// Pure: no I/O, no dependencies. Nothing is guessed: what cannot be read is "unknown" or empty.
// Preliminary prospecting information only; a parcel's title never proves ownership of a whole property.

export type OwnerType = 'individual' | 'company' | 'crown' | 'public_authority' | 'other' | 'mixed' | 'unknown';
export type Tenure = 'freehold_fee_simple' | 'crown_land' | 'crown_lease' | 'leasehold' | 'other' | 'unknown';
export type CoOwnership = 'sole' | 'joint_tenants' | 'tenants_in_common' | 'other' | 'unknown';
export type Registration = 'torrens' | 'general_law' | 'crown_folio' | 'other' | 'unknown';

export interface Extracted {
  /** Some text could be read (false: an image-only PDF; the names must be typed). */
  readable: boolean;
  volume: string;
  folio: string;
  produced: string;
  landDescription: string;
  spis: string[];
  owners: string[];
  address: string;
  ownerType: OwnerType;
  tenure: Tenure;
  coOwnership: CoOwnership;
  registration: Registration;
  evidence: Record<string, string[] | string>;
  /** Plain words about parcel references that could not be turned into an SPI (Crown allotments...). */
  matchingNote: string;
  parcelReferenceComplete: boolean;
}

const clean = (v: unknown): string => String(v ?? '').replace(/�/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------
// Proprietors (title_proprietors.py).
// ---------------------------------------------------------------------------------------------
const heading = (v: string): boolean => /^(?:Estate\s+(?:Fee Simple|Leasehold|Crown Lease|Life Estate)\b|Sole Proprietor\b|Joint Proprietors?\b|Joint Tenants?\b|Tenants? in Common\b|Proprietors?\b|As to\b)/i.test(v);
const instrument = (v: string): boolean => /^(?:[A-Z]{1,4}\d{4,}[A-Z]?|\d{2}\/\d{2}\/\d{4})\b/.test(v);
const continuation = (previous: string, v: string): boolean => /\b(?:PTY|OF|THE|AND|AS)$/.test(previous) || /^(?:PTY\b|LTD\b|LIMITED\b|INCORPORATED\b|INC\b)/.test(v) || v.split(' ').length === 1;
const OF = /\s+(?:(?:both|all|each)\s+)?of\s+/;

function splitNames(lines: string[]): string[] {
  const result: string[] = [];
  for (const raw of lines) {
    const line = clean(raw).replace(/\s+(?:both|all|each)$/, '').trim();
    if (!line || heading(line) || instrument(line)) continue;
    if (result.length && continuation(result[result.length - 1]!, line)) result[result.length - 1] += ` ${line}`;
    else result.push(line);
  }
  return result.flatMap((name) => (/\b(?:PTY|LTD|LIMITED|INC|COUNCIL)\b/.test(name) ? [name] : name.split(/\s+and\s+/)));
}

/** Every registered proprietor in a proprietor block, without qualifiers ("both of") or addresses. */
export function proprietorNames(block: string): string[] {
  const lines = String(block ?? '').split(/\r?\n/).map(clean);
  let pending: string[] = [];
  const result: string[] = [];
  let address = false;
  lines.forEach((line, i) => {
    if (!line) return;
    if (heading(line) || instrument(line)) {
      pending = [];
      address = false;
      return;
    }
    const m = OF.exec(line);
    if (m) {
      for (const name of splitNames([...pending, line.slice(0, m.index)])) if (name && !result.includes(name)) result.push(name);
      pending = [];
      address = true;
      return;
    }
    if (!address) pending.push(line);
    else if (i + 1 < lines.length && OF.test(lines[i + 1]!) && !/\d|\b(?:ROAD|STREET|LANE|AVENUE|DRIVE|VIC|VICTORIA)\b/.test(line) && line.split(' ').length >= 3) pending.push(line);
  });
  return result;
}

// ---------------------------------------------------------------------------------------------
// Classification (title_classification.py).
// ---------------------------------------------------------------------------------------------
export function entityOf(name: string): [OwnerType, string] {
  const n = clean(name);
  const u = n.toUpperCase();
  if (/(?:PTY\.?\s*LTD\.?|PROPRIETARY\s+LIMITED|\bLIMITED|\bLTD\.?)\s*$/.test(u)) return ['company', 'Company suffix in registered proprietor'];
  if (/\b(?:HIS|HER) MAJESTY\b|^THE (?:KING|QUEEN|CROWN)\b|^(?:THE )?STATE OF VICTORIA$|^(?:THE )?COMMONWEALTH OF AUSTRALIA$/.test(u)) return ['crown', 'Explicit Crown/state proprietor'];
  if (/\bCOUNCIL\b|^(?:THE )?MINISTER (?:FOR|OF)\b|^(?:THE )?DEPARTMENT OF\b|\bPUBLIC AUTHORITY\b/.test(u)) return ['public_authority', 'Explicit public-authority name'];
  if (/\bNATURAL PERSON\b|\(INDIVIDUAL\)|^(?:MR|MRS|MS|MISS|DR)\.?\s+/.test(u)) return ['individual', 'Explicit personal description'];
  if (/\bOWNERS CORPORATION\b|\bINCORPORATED ASSOCIATION\b|\bINC\.?$/.test(u)) return ['other', 'Other explicit entity form'];
  return ['unknown', 'No explicit entity-form wording'];
}

function classify(text: string, block: string, owners: string[]): Pick<Extracted, 'ownerType' | 'tenure' | 'coOwnership' | 'registration' | 'evidence'> {
  const header = text.split(/LAND DESCRIPTION/i)[0] ?? '';
  const kinds = owners.map(entityOf);
  const known = new Set(kinds.map(([k]) => k).filter((k) => k !== 'unknown'));
  const ownerType: OwnerType = kinds.length && kinds.every(([k]) => k !== 'unknown') ? (known.size > 1 ? 'mixed' : ([...known][0] as OwnerType)) : 'unknown';
  const evidence: Record<string, string[] | string> = { ownerType: kinds.map(([, why]) => why) };
  let tenure: Tenure = 'unknown';
  const estate = /^\s*(?:Estate(?:\s+and\s+Interest)?|Tenure|Land Status)\s*:?\s+([^\n]+)/im.exec(block);
  if (estate) {
    const u = clean(estate[1]).toUpperCase();
    tenure = /\bFEE\s*SIMPLE\b/.test(u) ? 'freehold_fee_simple' : /\bCROWN\s+(?:LEASE|LESSEE)\b/.test(u) ? 'crown_lease' : /\bCROWN\s+LAND\b/.test(u) ? 'crown_land' : /\bLEASEHOLD\b|^LEASE(?:\s|$)/.test(u) ? 'leasehold' : 'other';
    evidence.tenure = clean(estate[0]);
  }
  let coOwnership: CoOwnership = 'unknown';
  for (const [re, v] of [[/\bTENANTS\s+IN\s+COMMON\b/i, 'tenants_in_common'], [/\bJOINT\s+TENANTS\b/i, 'joint_tenants'], [/\bSOLE\s+PROPRIETOR\b/i, 'sole']] as const) {
    const m = re.exec(block);
    if (m) {
      coOwnership = v;
      evidence.coOwnership = m[0];
      break;
    }
  }
  let registration: Registration = 'unknown';
  for (const [re, v] of [[/\bCROWN\s+FOLIO(?:\s+STATEMENT)?\b/i, 'crown_folio'], [/\bGENERAL\s+LAW\s+(?:TITLE|LAND)\b/i, 'general_law'], [/\bTRANSFER\s+OF\s+LAND\s+ACT\s+1958\b|\bTORRENS\s+TITLE\b/i, 'torrens'], [/\bCOMPANY\s+TITLE\b/i, 'other']] as const) {
    const m = re.exec(header);
    if (m) {
      registration = v;
      evidence.registration = m[0];
      break;
    }
  }
  return { ownerType, tenure, coOwnership, registration, evidence };
}

// ---------------------------------------------------------------------------------------------
// Parcel references.
// ---------------------------------------------------------------------------------------------
const component = (v: string): string => {
  const m = /^0*(\d+)([A-Z]?)$/.exec(String(v ?? '').toUpperCase());
  return m ? `${Number(m[1])}${m[2]}` : String(v ?? '').toUpperCase();
};

/** A comparable parcel reference: "4\PS542843" (spaces dropped, leading zeros dropped, TP check letter dropped). */
export function spiKey(value: string): string {
  const v = String(value ?? '').toUpperCase().replace(/\s+/g, '').replace(/\//g, '\\');
  const crown = /^([^\\~]+)(?:~([^\\]+))?\\PP(0*\d+)$/.exec(v);
  if (crown) return `${component(crown[1]!)}${crown[2] ? `~${component(crown[2])}` : ''}\\PP${Number(crown[3])}`;
  const m = /^([^\\]+)\\(TP|LP|PS|RP)(0*\d+)([A-Z]?)$/.exec(v);
  if (!m) return v;
  return `${m[1]}\\${m[2]}${Number(m[3])}${m[2] === 'TP' ? '' : m[4]}`;
}

/** Plan of a parcel reference, check letter dropped ("PS629459R" and "PS629459" are the same plan). */
export const planKey = (plan: string): string => {
  const m = /^(TP|LP|PS|RP|PP|CP|PC)0*(\d+)[A-Z]?$/.exec(String(plan ?? '').toUpperCase().trim());
  return m ? `${m[1]}${Number(m[2])}` : String(plan ?? '').toUpperCase().trim();
};

/** Parish codes verified by the old app against the PROV index (no guessed codes). */
const PARISH_CODES: Record<string, { code: string; wholeAllotments?: boolean }> = { CLONLEIGH: { code: '2390' }, 'SHELFORD WEST': { code: '3485' }, WURROOK: { code: '3912', wholeAllotments: true } };

function crownParcels(text: string): { spis: string[]; notes: string[]; complete: boolean } {
  const spis: string[] = [];
  const notes: string[] = [];
  let complete = true;
  const re = /\bCrown\s+Allotment\s+([0-9]+[A-Z]?)\s+(?:Section\s+([0-9]+[A-Z]?)\s+)?(?:in\s+the\s+)?(Parish|Township)\s+of\s+([A-Z][A-Z\s'-]*?)(?=[.;\n]|$)/gi;
  let found = false;
  for (const m of text.matchAll(re)) {
    found = true;
    const [, allotment, section, kind, name] = m;
    const source = kind!.toLowerCase() === 'parish' ? PARISH_CODES[clean(name).toUpperCase()] : undefined;
    const partial = /\b(?:PART|PORTION)(?:\s+OF)?\s*$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 20), m.index));
    if (source && (section || source.wholeAllotments) && !partial) spis.push(`${component(allotment!)}${section ? `~${component(section)}` : ''}\\PP${source.code}`);
    else {
      complete = false;
      notes.push(partial ? 'The description is part of an allotment; confirm its parcel reference by hand.' : 'A Crown allotment description could not be turned into a parcel reference; no parish code was guessed.');
    }
  }
  if (!found && /\bCrown\s+Allotments?\b/i.test(text)) {
    complete = false;
    notes.push('A Crown allotment description needs its parcel reference checked by hand.');
  }
  return { spis, notes, complete };
}

/** Reads a title statement's text. Empty or unreadable text gives readable: false and nothing else. */
export function extractTitle(raw: string): Extracted {
  const text = String(raw ?? '').replace(/�/g, ' ');
  const readable = /\w{3,}/.test(text);
  const ref = /\bVOLUME\s+(\d+)\s+FOLIO\s+(\d+)/i.exec(text);
  const date = /Produced\s+(\d{2}\/\d{2}\/\d{4}(?:\s+\d{1,2}:\d{2}\s*[AP]M)?)/i.exec(text);
  const land = /LAND DESCRIPTION\s*-*\s*([\s\S]*?)(?=REGISTERED PROPRIETOR|ENCUMBRANCES|DIAGRAM LOCATION)/i.exec(text);
  const block = /REGISTERED PROPRIETORS?\s*-*\s*([\s\S]*?)(?=ENCUMBRANCES|DIAGRAM LOCATION|ACTIVITY IN)/i.exec(text);
  const address = /Street Address:\s*([^\n]+)/i.exec(text);
  const landText = land?.[1] ?? '';
  const spis: string[] = [];
  for (const m of landText.matchAll(/Lot\s+([\w-]+)\s+on\s+(Title Plan|Plan of Subdivision|Lodged Plan|Plan)\s+(\w+)/gi)) {
    const prefix = ({ 'title plan': 'TP', 'plan of subdivision': 'PS', 'lodged plan': 'LP' } as Record<string, string>)[m[2]!.toLowerCase()] ?? '';
    const n = m[3]!.toUpperCase();
    const plan = /^(TP|LP|PS|RP)/.test(n) ? n : prefix + n;
    if (plan) spis.push(`${m[1]}\\${plan}`);
  }
  const owners = block ? proprietorNames(block[1]!) : [];
  const crown = crownParcels(clean(landText));
  const all = [...new Set([...spis, ...crown.spis])];
  return {
    readable,
    volume: ref?.[1] ?? '',
    folio: ref?.[2] ?? '',
    produced: clean(date?.[1]),
    landDescription: clean(landText),
    spis: all,
    owners,
    address: clean(address?.[1]),
    ...classify(text, block?.[1] ?? '', owners),
    matchingNote: crown.notes.join(' '),
    parcelReferenceComplete: crown.complete,
  };
}

// ---------------------------------------------------------------------------------------------
// Owners: names, sets, groups, counts.
// ---------------------------------------------------------------------------------------------
export const MAX_OWNERS = 20;
export const MAX_NAME = 250;

/** Owner names as stored: trimmed, single-spaced, no repeats (case-insensitive), at most 20. */
export function cleanOwners(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    const n = clean(v).slice(0, MAX_NAME);
    if (n && !seen.has(n.toUpperCase())) {
      seen.add(n.toUpperCase());
      out.push(n);
    }
  }
  return out.slice(0, MAX_OWNERS);
}

/** The comparable form of a complete owner set: names upper-cased, single-spaced, sorted. */
export const ownerSetKey = (names: readonly string[]): string => [...new Set(names.map((n) => clean(n).toUpperCase()).filter(Boolean))].sort().join(' | ');

export type OwnerBasis = 'title' | 'user-confirmed' | 'unknown';

export interface TitleLink {
  id: string;
  owners: string[];
  /** Parcel references (spiKey) this title covers on the property; empty when not confirmed. */
  parcels: string[];
  confirmed: boolean;
  binned: boolean;
  volume?: string;
  folio?: string;
  ownerType?: OwnerType;
}

export interface Confirmation {
  owners: string[];
  parcels: string[];
}

export interface PropertyOwners {
  owners: string[];
  basis: OwnerBasis;
  /** Two titles (or a title and a confirmation) name different owner sets for the same property: shown, never merged. */
  conflict: boolean;
  ownerSets: string[][];
  /** Parcels of the property's layout that have a title. */
  titledParcels: string[];
  titleStatus: 'full' | 'partial' | 'none';
  ownerType: OwnerType;
}

/**
 * A property's owners from its titles (not binned) and owner confirmations. Same complete owner set on every
 * title: that set. Different sets: a conflict, owners = the first set only for labelling, flagged. Titles win over
 * confirmations (confirmations fill in when there is no title).
 */
export function propertyOwners(parcels: readonly string[], titles: readonly TitleLink[], confirmations: readonly Confirmation[]): PropertyOwners {
  const live = titles.filter((t) => !t.binned && t.owners.length);
  const sets = new Map<string, string[]>();
  for (const t of live) sets.set(ownerSetKey(t.owners), t.owners);
  let basis: OwnerBasis = live.length ? 'title' : 'unknown';
  if (!live.length)
    for (const c of confirmations) {
      if (c.owners.length) {
        sets.set(ownerSetKey(c.owners), c.owners);
        basis = 'user-confirmed';
      }
    }
  const keys = new Set(parcels.map(spiKey));
  const titled = [...new Set(titles.filter((t) => !t.binned && t.confirmed).flatMap((t) => t.parcels.map(spiKey)).filter((p) => keys.has(p)))];
  const anyTitle = titles.some((t) => !t.binned);
  const titleStatus = parcels.length && titled.length >= keys.size ? 'full' : titled.length || anyTitle ? 'partial' : 'none';
  const ownerSets = [...sets.values()];
  const types = new Set(live.map((t) => t.ownerType ?? 'unknown'));
  return {
    owners: ownerSets[0] ?? [],
    basis,
    conflict: ownerSets.length > 1,
    ownerSets,
    titledParcels: titled,
    titleStatus,
    ownerType: types.size === 1 ? [...types][0]! : types.size > 1 ? 'mixed' : 'unknown',
  };
}

/** "Landowners: N" (spec 04 feature 4): distinct known names (joint owners separately); unknown properties apart. */
export function landownerCount(props: readonly { owners: string[] }[]): { known: number; unknownProperties: number } {
  const names = new Set<string>();
  let unknownProperties = 0;
  for (const p of props) {
    if (!p.owners.length) unknownProperties += 1;
    for (const n of p.owners) names.add(clean(n).toUpperCase());
  }
  return { known: names.size, unknownProperties };
}

// ---------------------------------------------------------------------------------------------
// Contacts (spec 04 feature 13).
// ---------------------------------------------------------------------------------------------
export const CONTACT_STATUSES = ['verified business', 'unverified lead', 'possibly outdated', 'appointed representative'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];
export type ContactColour = 'green' | 'amber' | 'purple' | 'blue' | 'grey';
export const CONTACT_COLOURS: Record<ContactColour, { color: string; label: string }> = {
  green: { color: '#2e9d4f', label: 'Business phone (official source)' },
  amber: { color: '#f2a516', label: 'Phone lead (unconfirmed or older)' },
  purple: { color: '#8e4fc9', label: 'Email only' },
  blue: { color: '#2f6fd6', label: 'Appointed representative' },
  grey: { color: '#8a8f98', label: 'No contact recorded' },
};

export interface Contact {
  id: string;
  name: string;
  business: string;
  phone: string;
  email: string;
  status: ContactStatus;
  source: string;
  checked: string;
  note: string;
}

/** The best contact colour of a list: green > amber > purple > blue > grey (owner-direct before representatives). */
export function contactColour(contacts: readonly Pick<Contact, 'phone' | 'email' | 'status'>[]): ContactColour {
  const direct = contacts.filter((c) => c.status !== 'appointed representative');
  if (direct.some((c) => c.phone.trim() && c.status === 'verified business')) return 'green';
  if (direct.some((c) => c.phone.trim())) return 'amber';
  if (direct.some((c) => c.email.trim())) return 'purple';
  if (contacts.some((c) => c.status === 'appointed representative')) return 'blue';
  return 'grey';
}

export const RESEARCH_STATUSES = ['To research', 'Contacted', 'In discussion', 'Not interested', 'Done'] as const;

// ---------------------------------------------------------------------------------------------
// Terrain order list (spec 04 "Terrain CSV formats").
// ---------------------------------------------------------------------------------------------
export interface OrderParcel {
  pfi: string;
  parcelPfi: string;
  spi: string;
  /** A confirmed title number held for this parcel (from an earlier returned title), else empty. */
  volume?: string;
  folio?: string;
  /** The property's street address, when known (only in the "References not included" list, never in Terrain's file). */
  address?: string;
}

export interface OrderList {
  titlesCsv: string;
  notIncludedCsv: string | null;
  titleRows: number;
  notIncluded: { pfi: string; spi: string; parcelPfi: string; reason: string; address?: string }[];
}

const csvCell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** One row per parcel (Volume/Folio when confirmed, else Lot/Plan); references Terrain cannot take are listed apart. */
export function terrainOrder(parcels: readonly OrderParcel[]): OrderList {
  const vf: string[] = [];
  const lp: string[] = [];
  const seenVf = new Set<string>();
  const seenLp = new Set<string>();
  const notIncluded: OrderList['notIncluded'] = [];
  for (const p of parcels) {
    if (p.volume && p.folio && /^\d{1,6}$/.test(p.volume) && /^\d{1,4}$/.test(p.folio)) {
      const k = `${Number(p.volume)},${Number(p.folio)}`;
      if (!seenVf.has(k)) {
        seenVf.add(k);
        vf.push(`${p.volume},${p.folio}`);
      }
      continue;
    }
    const spi = String(p.spi ?? '').toUpperCase().trim();
    const m = /^([A-Z0-9]{1,40})\\((?:PS|LP|TP|RP|PP)[0-9]{1,10}[A-Z]?)$/.exec(spi);
    const address = p.address ?? '';
    if (!spi) notIncluded.push({ pfi: p.pfi, spi: '', parcelPfi: p.parcelPfi, reason: 'No parcel reference in the parcel data: look it up in Terrain or enter a confirmed volume/folio.', address });
    else if (spi.includes('~')) notIncluded.push({ pfi: p.pfi, spi, parcelPfi: p.parcelPfi, reason: 'Crown section/allotment reference: Terrain bulk upload does not accept it; look it up in Terrain.', address });
    else if (!m) notIncluded.push({ pfi: p.pfi, spi, parcelPfi: p.parcelPfi, reason: 'Reference format not accepted by Terrain bulk upload (e.g. plan of consolidation with no lot).', address });
    else {
      const k = `${m[1]},${m[2]}`;
      if (!seenLp.has(spiKey(spi))) {
        seenLp.add(spiKey(spi));
        lp.push(k);
      }
    }
  }
  const titlesCsv = ['Volume,Folio', ...vf, ',', 'Lot,Plan', ...lp, ','].join('\r\n') + '\r\n';
  const notIncludedCsv = notIncluded.length
    ? `${['prop_pfi,spi,parcel_id,product,reason,address', ...notIncluded.map((r) => [r.pfi, r.spi, r.parcelPfi, 'title', r.reason, r.address ?? ''].map(csvCell).join(','))].join('\r\n')}\r\n`
    : null;
  return { titlesCsv, notIncludedCsv, titleRows: vf.length + lp.length, notIncluded };
}

/** Plans file: no header, one distinct plan per line (PS, LP, TP, RP; PP is not a survey plan). */
export function terrainPlans(spis: readonly string[]): string {
  const plans: string[] = [];
  const seen = new Set<string>();
  for (const s of spis) {
    const m = /\\((?:PS|LP|TP|RP)\d+[A-Z]?)$/.exec(String(s).toUpperCase());
    if (m && !seen.has(planKey(m[1]!))) {
      seen.add(planKey(m[1]!));
      plans.push(m[1]!);
    }
  }
  return plans.length ? `${plans.join('\r\n')}\r\n` : '';
}
