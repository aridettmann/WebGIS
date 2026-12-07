// Fetching for the Queensland live services (qldServices.ts has the URLs and parsing). Called straight from the browser:
// the state's servers send CORS and need no token. One small request per click or typed pause, a timeout, and a plain
// result on failure (never a thrown error into the map).
import { candidatesUrl, parseCandidates, parseParcel, parseSuggestions, parcelQueryUrl, suggestUrl, type Parcel, type Place, type Suggestion } from './qldServices';

const TIMEOUT_MS = 8000;

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const onAbort = (): void => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { error?: unknown };
    if (body?.error) throw new Error('service error');
    return body;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export type ParcelAnswer = { status: 'found'; parcel: Parcel } | { status: 'none' } | { status: 'unavailable' };

export async function lookupParcel(lon: number, lat: number, signal?: AbortSignal): Promise<ParcelAnswer> {
  try {
    const parcel = parseParcel(await getJson(parcelQueryUrl(lon, lat), signal));
    return parcel ? { status: 'found', parcel } : { status: 'none' };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function suggestPlaces(text: string, signal?: AbortSignal): Promise<Suggestion[]> {
  return parseSuggestions(await getJson(suggestUrl(text), signal));
}

export async function findPlaces(text: string, magicKey?: string, signal?: AbortSignal): Promise<Place[]> {
  return parseCandidates(await getJson(candidatesUrl(text, magicKey), signal));
}
