// Identify results: one feature at a time, with Previous / Next when several were hit.
import type { ReactElement } from 'react';
import { actions, useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { identifyRows, webLink } from './identify';

function FieldValue({ value }: { value: string }): ReactElement {
  const link = webLink(value);
  if (!link) return <>{value}</>;
  return (
    <a href={link.href} title={link.href} target="_blank" rel="noopener noreferrer">
      {link.text}
    </a>
  );
}

export function IdentifyPanel(): ReactElement | null {
  const result = useStore((s) => s.identify);
  const catalog = useStore((s) => s.catalog);
  if (!result) return null;

  const hit = result.hits[result.index];
  const layer = hit && catalog?.layers.find((l) => l.id === hit.layerId);
  const count = result.hits.length;

  return (
    <div className="identify card" role="region" aria-label="Identify results">
      <header className="identify__header">
        <div className="identify__title">{layer ? layer.name : 'Identify'}</div>
        {count > 1 && (
          <div className="identify__nav">
            <button className="icon-button" aria-label="Previous result" onClick={() => actions.stepIdentify(-1)}>
              <Icon name="chevronLeft" />
            </button>
            <span className="identify__count">
              {result.index + 1} of {count}
            </span>
            <button className="icon-button" aria-label="Next result" onClick={() => actions.stepIdentify(1)}>
              <Icon name="chevronRight" />
            </button>
          </div>
        )}
        <button className="icon-button" aria-label="Close results" onClick={() => actions.setIdentify(null)}>
          <Icon name="close" />
        </button>
      </header>
      {result.message && <p className="identify__message">{result.message}</p>}
      {hit && layer && (
        <dl className="fields">
          {identifyRows(layer, hit.properties).map((row) => (
            <div key={row.label} className="fields__row">
              <dt>{row.label}</dt>
              <dd>
                <FieldValue value={row.value} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
