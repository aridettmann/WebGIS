// The Layer glossary page: the owner's question answered at the top ("None of these layers update by themselves"),
// a searchable list grouped like the Layers list with filters (group, rating, used as a land rule), one row per
// layer (name, rating as a coloured word, data date, "updates by itself: no"), the full record on click, and the
// downloads (CSV and a readable Markdown page). Preliminary prospecting information only.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Icon } from '../ui/icons';
import { download, glossaryActions, glossaryCsv, glossaryMarkdown, recordRows, useGlossary, type GlossaryRecord, type Rating } from './glossary';

const RATINGS: Rating[] = ['Current', 'Ageing', 'Old', 'Old but stable', 'Unknown', 'Live'];

export function RatingWord({ rating }: { rating: Rating }): ReactElement {
  return <span className={`rating rating--${rating.toLowerCase().replace(/\s+/g, '-')}`}>{rating}</span>;
}

/** A small (i) button that opens a layer's record. */
export function AboutButton({ layerId, label }: { layerId: string; label: string }): ReactElement {
  return (
    <button
      className="icon-button about-button"
      aria-label={`About ${label}`}
      title="About this layer: where it came from and how current it is"
      onClick={(e) => {
        e.stopPropagation();
        glossaryActions.open(layerId);
      }}
    >
      i
    </button>
  );
}

export function GlossaryPage(): ReactElement | null {
  const { open, focus, status, message, data } = useGlossary();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [rating, setRating] = useState<Rating | ''>('');
  const [rulesOnly, setRulesOnly] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) {
        if (useGlossary.getState().focus) glossaryActions.show(null);
        else glossaryActions.close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const groups = useMemo(() => [...new Set((data?.layers ?? []).map((r) => r.group))].sort(), [data]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.layers ?? [])
      .filter((r) => (!group || r.group === group) && (!rating || r.rating === rating) && (!rulesOnly || r.landRules.length > 0))
      .filter((r) => !t || `${r.name} ${r.what} ${r.publisher} ${r.dataset} ${r.group}`.toLowerCase().includes(t))
      .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  }, [data, q, group, rating, rulesOnly]);
  if (!open) return null;
  const record = focus ? data?.layers.find((r) => r.id === focus) : undefined;
  return (
    <div className="glossary card" role="dialog" aria-labelledby="glossary-title">
      <header className="glossary__header">
        <h2 id="glossary-title" className="dialog__title">
          Layer glossary
        </h2>
        <button className="icon-button" aria-label="Close the glossary" title="Close (Escape)" onClick={glossaryActions.close}>
          <Icon name="close" />
        </button>
      </header>
      <p className="glossary__answer">
        <strong>None of these layers update by themselves.</strong> Each is a copy taken on the date shown; the background imagery is the only thing loaded live.
      </p>
      {status === 'loading' && <p className="dwellings__muted">Loading…</p>}
      {status === 'error' && (
        <p className="notice notice--warning">
          {message}{' '}
          <button className="button button--small" onClick={glossaryActions.retry}>
            Try again
          </button>
        </p>
      )}
      {data && focus && !record && <p className="notice">This layer has no glossary record yet (rebuild the glossary: python tools/build_glossary.py).</p>}
      {data && record ? (
        <Record r={record} />
      ) : data ? (
        <>
          <div className="glossary__filters">
            <input className="input" placeholder="Search layers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search layers" />
            <select className="input" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
              <option value="">All groups</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select className="input" value={rating} onChange={(e) => setRating(e.target.value as Rating | '')} aria-label="How current">
              <option value="">Any rating</option>
              {RATINGS.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
            <label className="editor__check">
              <input type="checkbox" className="checkbox" checked={rulesOnly} onChange={(e) => setRulesOnly(e.target.checked)} /> Used as a land rule
            </label>
          </div>
          <div className="glossary__actions">
            <span className="dwellings__muted">
              {list.length} of {data.layers.length} layers · made {data.generated.slice(0, 10)}
            </span>
            <button className="button button--small" onClick={() => download('layer-glossary.csv', `﻿${glossaryCsv(data)}`, 'text/csv;charset=utf-8')}>
              Download the glossary (CSV)
            </button>
            <button className="button button--small" onClick={() => download('layer-glossary.md', glossaryMarkdown(data), 'text/markdown;charset=utf-8')}>
              Download as a document (Markdown)
            </button>
          </div>
          <ul className="glossary__list">
            {list.map((r, i) => (
              <li key={r.id}>
                {(i === 0 || list[i - 1]!.group !== r.group) && <p className="glossary__group">{r.group}</p>}
                <button className="glossary__row" onClick={() => glossaryActions.show(r.id)}>
                  <span className="glossary__name">{r.name}</span>
                  <RatingWord rating={r.rating} />
                  <span className="dwellings__muted">{r.rating === 'Live' ? 'live' : (r.dataDate ?? 'no date')}</span>
                  <span className="dwellings__muted">updates by itself: {r.updates === 'No' ? 'no' : 'live'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="field__hint">Preliminary prospecting information only. Facts come from the files on this computer and the old app's records; "not recorded" means nobody has written it down yet.</p>
    </div>
  );
}

function Record({ r }: { r: GlossaryRecord }): ReactElement {
  return (
    <div className="glossary__record">
      <button className="link-button" onClick={() => glossaryActions.show(null)}>
        ← All layers
      </button>
      <h3 className="glossary__title">
        {r.name} <RatingWord rating={r.rating} />
      </h3>
      <dl className="glossary__fields">
        {recordRows(r)
          .slice(1)
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className={v.includes('not recorded') ? 'is-missing' : ''}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}
