// The AOI panel's version history: folded every time an AOI is opened (owner, 21 Nov 2026); the heading opens it.
import type { ReactElement } from 'react';
import type { AoiDetail } from './types';

const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function History({ detail, variationId }: { detail: AoiDetail | null; variationId: string | null }): ReactElement | null {
  const versions = detail?.variations.find((v) => v.id === variationId)?.versions ?? [];
  if (versions.length === 0) return null;
  return (
    <details className="history">
      <summary>Version history ({versions.length})</summary>
      <ol className="history__list" reversed>
        {[...versions].reverse().map((v) => (
          <li key={v.version}>
            <span className="history__version">v{v.version}</span>
            <span className="history__label">{v.label}</span>
            <span className="history__who">
              {v.savedBy}, {when(v.savedAt)}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
