// "Find an address or place…" (Vicmap Address): a small box in the map tools; the top matches as you type; choosing
// one flies there and drops a temporary marker (MapController). Hidden when this computer has no address index.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api } from '../api';
import { findPlaces, suggestPlaces } from '../qld/qldLive';
import { currentState } from '../state/states';

export interface AddressTarget {
  lon: number;
  lat: number;
  label: string;
  seq: number;
}
export const useAddressTarget = create<{ target: AddressTarget | null }>(() => ({ target: null }));

interface Hit {
  address: string;
  locality?: string;
  postcode?: string;
  /** Queensland: a suggestion has no point until it is chosen (magicKey asks the state locator for it). */
  lon?: number;
  lat?: number;
  magicKey?: string;
}

export function AddressSearch(): ReactElement | null {
  // Queensland uses the state's live locator (addresses, places, lot on plan); Victoria uses the local Vicmap Address index.
  const live = currentState().locator === 'qld';
  const [enabled, setEnabled] = useState<boolean | null>(live ? true : null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (live) return;
    void api<{ addresses: boolean }>('/api/capabilities')
      .then((c) => setEnabled(c.addresses))
      .catch(() => setEnabled(false));
  }, []);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setHits([]);
      setNote(null);
      return;
    }
    const n = ++seq.current;
    if (live) {
      const ctl = new AbortController();
      const t = setTimeout(() => {
        void qldHits(text, ctl.signal)
          .then((r) => {
            if (n !== seq.current) return;
            setHits(r);
            setNote(r.length ? null : 'Nothing found. Try a place, an address or a lot on plan such as 1SP345166.');
            setOpen(true);
          })
          .catch(() => n === seq.current && setNote('Search is not available right now (the Queensland service did not answer).'));
      }, 300);
      return () => {
        clearTimeout(t);
        ctl.abort();
      };
    }
    const t = setTimeout(() => {
      void api<{ results: Hit[] }>(`/api/addresses?q=${encodeURIComponent(text)}`)
        .then((r) => {
          if (n !== seq.current) return;
          setHits(r.results);
          setNote(r.results.length ? null : 'No address found.');
          setOpen(true);
        })
        .catch(() => n === seq.current && setNote('Address search is not available.'));
    }, 250);
    return () => clearTimeout(t);
  }, [q, live]);
  if (!enabled) return null;
  const go = (h: Hit): void => {
    if (h.lon === undefined || h.lat === undefined) {
      // A Queensland suggestion: ask the locator for its point, then fly there.
      void findPlaces(h.address, h.magicKey)
        .then((places) => (places[0] ? go({ address: h.address, lon: places[0].lon, lat: places[0].lat }) : setNote('That place has no point on the map.')))
        .catch(() => setNote('Search is not available right now (the Queensland service did not answer).'));
      return;
    }
    const { lon, lat } = h;
    useAddressTarget.setState((s) => ({ target: { lon, lat, label: h.address, seq: (s.target?.seq ?? 0) + 1 } }));
    setOpen(false);
  };
  return (
    <div className="address-search">
      <input
        className="input address-search__input"
        placeholder={live ? 'Find an address, place or lot on plan…' : 'Find an address or place…'}
        aria-label={live ? 'Find a Queensland address, place or lot on plan' : 'Find an address or place'}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => hits.length && setOpen(true)}
        onKeyDown={(e) => {
          e.stopPropagation(); // map keys never fire while typing
          if (e.key === 'Enter' && hits[0]) go(hits[0]);
          if (e.key === 'Escape') {
            setOpen(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {open && (hits.length > 0 || note) && (
        <ul className="address-search__list" role="listbox">
          {hits.map((h, i) => (
            <li key={`${h.address}-${i}`}>
              <button className="address-search__hit" onClick={() => go(h)}>
                {h.address}
              </button>
            </li>
          ))}
          {note && <li className="address-search__note">{note}</li>}
        </ul>
      )}
    </div>
  );
}

/** Queensland: type-ahead suggestions; when there are none, the locator's own matches for the text (they carry points). */
async function qldHits(text: string, signal: AbortSignal): Promise<Hit[]> {
  const sug = await suggestPlaces(text, signal);
  if (sug.length) return sug.map((x) => ({ address: x.text, magicKey: x.magicKey }));
  return (await findPlaces(text, undefined, signal)).map((p) => ({ address: p.label, lon: p.lon, lat: p.lat }));
}
