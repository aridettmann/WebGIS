// The shared building blocks of an AOI section's body (owner, 22 Nov 2026: "show the information that's really
// important"): the key figures as stat chips, "More" folded, and one small "How to edit" disclosure inside it.
// Top to bottom a section reads: headline, problems / warnings, up to three figures, at most one main action, the
// legend, then More. Preliminary prospecting information only.
import { useState, type ReactElement, type ReactNode } from 'react';

export interface Stat {
  value: string;
  label: string;
  /** A problem count: shown in the problem colour when above zero. */
  problem?: boolean;
}

/** Up to three key figures: a big number and a small label each. */
export function Stats({ items }: { items: readonly Stat[] }): ReactElement | null {
  const shown = items.slice(0, 3);
  if (!shown.length) return null;
  return (
    <dl className="stats">
      {shown.map((s) => (
        <div key={s.label} className={`stat${s.problem ? ' is-problem' : ''}`}>
          <dt className="stat__label">{s.label}</dt>
          <dd className="stat__value">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Everything else, folded under one "More" (pass `open` / `onToggle` when a link elsewhere opens it). */
export function MoreFold(props: { children: ReactNode; startOpen?: boolean; open?: boolean; onToggle?: (open: boolean) => void }): ReactElement {
  const [own, setOwn] = useState(props.startOpen ?? false);
  const open = props.open ?? own;
  const setOpen = (v: boolean): void => (props.onToggle ? props.onToggle(v) : setOwn(v));
  const { children } = props;
  return (
    <div className="more-fold">
      <button className="link-button more-fold__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Less' : 'More'}
      </button>
      {open && <div className="more-fold__body">{children}</div>}
    </div>
  );
}

/** The click / drag / key tips, once, inside More. */
export function HowToEdit({ children }: { children: ReactNode }): ReactElement {
  return (
    <details className="how-to-edit">
      <summary>How to edit</summary>
      <div className="how-to-edit__body">{children}</div>
    </details>
  );
}
