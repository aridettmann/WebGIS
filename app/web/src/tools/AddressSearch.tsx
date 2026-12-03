// "Find an address or place…" (Vicmap Address): a small box in the map tools; the top matches as you type; choosing
// one flies there and drops a temporary marker (MapController). Hidden when this computer has no address index.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api } from '../api';

export interface AddressTarget {
  lon: number;
  lat: number;
  label: string;
  seq: number;
}
export const useAddressTarget = create<{ target: AddressTarget | null }>(() => ({ target: null }));

interface Hit {
  address: string;
  locality: string;
  postcode: string;
  lon: number;
  lat: number;
}

export function AddressSearch(): ReactElement | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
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
  }, [q]);
  if (!enabled) return null;
  const go = (h: Hit): void => {
    useAddressTarget.setState((s) => ({ target: { lon: h.lon, lat: h.lat, label: h.address, seq: (s.target?.seq ?? 0) + 1 } }));
    setOpen(false);
  };
  return (
    <div className="address-search">
      <input
        className="input address-search__input"
        placeholder="Find an address or place…"
        aria-label="Find an address or place"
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
