// The "What's new" button at the bottom of the map (in the footer, after the disclaimer) and its panel: every update,
// newest first, grouped by day. A dot on the button while this browser has not seen the newest entry. Close with ×,
// Esc or a click outside. The list: updates.ts. Owner, 3 Dec 2026.
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui/icons';
import { UPDATES } from './updates';
import { byDay, dayHeading, hasUnseen, newestKey, newKeys, readLastSeen, statesLabel, updateKey, writeLastSeen } from './entries';

export function WhatsNewButton(): ReactElement {
  const [dot, setDot] = useState(() => hasUnseen(UPDATES, readLastSeen()));
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  const open = (): void => {
    setFresh(newKeys(UPDATES, readLastSeen()));
    const newest = newestKey(UPDATES);
    if (newest) writeLastSeen(newest);
    setDot(false);
  };
  const close = (): void => {
    setFresh(null);
    button.current?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="whats-new__open"
        onClick={open}
        aria-haspopup="dialog"
        title={dot ? "What's new: there are updates you have not seen" : "What's new: every update to Web GIS"}
      >
        What&apos;s new
        {dot && <span className="whats-new__dot" aria-hidden="true" />}
        {dot && <span className="visually-hidden"> (new updates)</span>}
      </button>
      {/* On the page itself, so the footer's layering never puts the panel under the legend or the map tools. */}
      {fresh && createPortal(<WhatsNewPanel fresh={fresh} onClose={close} />, document.body)}
    </>
  );
}

function WhatsNewPanel({ fresh, onClose }: { fresh: Set<string>; onClose: () => void }): ReactElement {
  const days = useMemo(() => byDay(UPDATES), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop whats-new__backdrop" onPointerDown={onClose}>
      <div className="whats-new card" role="dialog" aria-modal="true" aria-labelledby="whats-new-title" onPointerDown={(e) => e.stopPropagation()}>
        <header className="whats-new__header">
          <div>
            <h2 id="whats-new-title" className="dialog__title">
              What&apos;s new
            </h2>
            <p className="dialog__subtitle">Updates to Web GIS, newest first.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        <div className="whats-new__body">
          {days.map((day) => (
            <section key={day.date} className="whats-new__day">
              <h3 className="whats-new__date">{dayHeading(day.date)}</h3>
              <ul className="whats-new__list">
                {day.updates.map((u) => {
                  const key = updateKey(u);
                  return (
                    <li key={key} className={`whats-new__item${u.milestone ? ' is-milestone' : ''}`}>
                      <p className="whats-new__title">
                        {fresh.has(key) && <span className="whats-new__new">New</span>}
                        <span className="whats-new__states" title="The state(s) this change is in">{statesLabel(u)}</span>
                        {u.section && <span className="whats-new__section">{u.section}</span>}
                        {u.title}
                      </p>
                      {u.details && <p className="whats-new__details">{u.details}</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <p className="whats-new__foot">Preliminary prospecting information only.</p>
        </div>
      </div>
    </div>
  );
}
