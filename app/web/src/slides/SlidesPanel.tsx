// The AOI view's Slides panel and the bar shown while presenting.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useStore } from '../state/store';
import { Icon } from '../ui/icons';
import { namedDeck, presentedSlides, slideActions, useSlides, type OtherDeck } from './slides';
import { CAPTURE_WIDTH } from './capture';
import { ProjectBadge } from '../aoi/ProjectUi';
import { openProjectLink } from '../aoi/accionaProjects';

export function SlidesPanel({ aoiId, variationId, aoiName }: { aoiId: string; variationId: string; aoiName: string }): ReactElement {
  const { deck, status, message, capturing, removed } = useSlides();
  useEffect(() => {
    void slideActions.load(aoiId, variationId);
  }, [aoiId, variationId]);
  const close = (): void => useSlides.setState({ panelOpen: false });
  const link = useStore((s) => openProjectLink(s));
  if (!deck)
    return (
      <p className="aoi-section__note">
        {status === 'error' ? message : 'Loading the slides…'}{' '}
        <button className="link-button" onClick={close}>
          Close
        </button>
      </p>
    );
  const included = deck.slides.filter((s) => s.on).length;
  return (
    <section className="slides" aria-label="Slides">
      <div className="slides__head">
        <h3>{namedDeck() ? `Report deck “${namedDeck()}” (not in My slides)` : 'Presentation'}</h3>
        <button className="button button--small" onClick={close} title="Back to the AOI; your slides are kept">
          <Icon name="close" size={14} /> Close
        </button>
      </div>
      <ProjectBadge link={link} />
      <label className="field">
        <span className="field__label">Presentation title</span>
        <input className="input" value={deck.title} placeholder={`${aoiName} slides`} maxLength={200} onChange={(e) => slideActions.setTitle(e.target.value)} />
      </label>
      <div className="slides__actions">
        <button className="button button--primary" onClick={() => void slideActions.addView()} disabled={capturing || deck.slides.length >= 40} title="The map as it is now (position, layers, sections) becomes the next slide">
          {capturing ? 'Capturing…' : 'Add this view'}
        </button>
        <button className="button" onClick={() => slideActions.present(0)} disabled={!included}>
          Present
        </button>
      </div>
      <div className="slides__actions">
        <button className="button" onClick={() => void slideActions.download('pptx')} disabled={!included} title="A PowerPoint file: a title slide, then one slide per picture with its title and caption (also as speaker notes)">
          Download PowerPoint (.pptx)
        </button>
        <button className="button" onClick={() => void slideActions.download('pictures')} disabled={!included} title="One picture per slide, numbered and named from the titles, with a list of titles and captions (for a Word report)">
          Download pictures (.zip)
        </button>
        <button className="button" onClick={() => slideActions.exportHtml(aoiName)} disabled={!included} title="One HTML file with the pictures, titles and captions; opens in any browser">
          Download HTML
        </button>
      </div>
      <p className="field__hint" aria-live="polite">
        {deck.slides.length} {deck.slides.length === 1 ? 'slide' : 'slides'}
        {included < deck.slides.length ? ` (${included} in)` : ''} · {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'error' ? 'Not saved' : 'Saved'}
      </p>
      {deck.slides.length >= 40 && <p className="notice">A presentation holds at most 40 slides; remove one to add another.</p>}
      {message && <p className="notice notice--warning">{message}</p>}
      {removed && (
        <p className="notice" role="status">
          Removed “{removed}”.{' '}
          <button className="button button--small" onClick={slideActions.undoRemove}>
            Undo
          </button>
        </p>
      )}
      <ol className="slides__list">
        {deck.slides.map((s, i) => (
          <li key={s.id} className={`slides__item${s.on ? '' : ' is-out'}`}>
            {s.image ? <img className="slides__thumb" src={s.image} alt="" onClick={() => slideActions.show(s)} title="Show this view on the map" /> : <button className="slides__thumb slides__thumb--none" onClick={() => slideActions.show(s)}>No picture · show</button>}
            <div className="slides__fields">
              <input className="input" value={s.title} aria-label={`Slide ${i + 1} title`} maxLength={200} onChange={(e) => slideActions.update(s.id, { title: e.target.value })} />
              <textarea className="input" rows={2} value={s.caption} placeholder="Caption" aria-label={`Slide ${i + 1} caption`} maxLength={2000} onChange={(e) => slideActions.update(s.id, { caption: e.target.value })} />
              <div className="slides__row">
                <label className="editor__check">
                  <input type="checkbox" className="checkbox" checked={s.on} onChange={(e) => slideActions.update(s.id, { on: e.target.checked })} /> In the presentation
                </label>
                <button className="icon-button" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => slideActions.move(s.id, -1)}>
                  <Icon name="chevronUp" size={14} />
                </button>
                <button className="icon-button" aria-label="Move down" title="Move down" disabled={i === deck.slides.length - 1} onClick={() => slideActions.move(s.id, 1)}>
                  <Icon name="chevronDown" size={14} />
                </button>
                <button className="icon-button" aria-label={`Remove slide ${i + 1}`} title="Remove this slide (Undo puts it back)" onClick={() => slideActions.remove(s.id)}>
                  <Icon name="bin" size={14} />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <OthersSlides />
      <p className="field__hint">
        Each picture is the map you can see beside this panel, up to {CAPTURE_WIDTH} pixels wide, with the AOI, section, date, a legend, a scale bar and a north arrow. My slides save by themselves to the shared folder; others can see them read
        only. Preliminary prospecting information only.
      </p>
    </section>
  );
}

/** Under More: other people's presentations for this variation, read only, with Present and Copy to mine. */
function OthersSlides(): ReactElement {
  const [open, setOpen] = useState(false);
  const others = useSlides((s) => s.others);
  useEffect(() => {
    if (open) void slideActions.loadOthers();
  }, [open]);
  return (
    <div className="slides__others">
      <button className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Less' : 'More'}
      </button>
      {open && (
        <>
          <h3 className="local-files__heading">Other people's slides</h3>
          {others === null && <p className="field__hint">Loading…</p>}
          {others?.length === 0 && <p className="field__hint">Nobody else has slides for this variation.</p>}
          {others?.map((d: OtherDeck) => (
            <div key={d.person} className="saved-views__row">
              <span>
                <strong>{d.person}</strong>: {d.title || 'Untitled'} · {d.slides.length} {d.slides.length === 1 ? 'slide' : 'slides'}
              </span>
              <button className="button button--small" onClick={() => slideActions.presentOther(d)} disabled={!d.slides.some((s) => s.on)}>
                Present
              </button>
              <button className="button button--small" onClick={() => slideActions.copyToMine(d)} title="Adds a copy of these slides to the end of yours">
                Copy to mine
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** While presenting: the slide's title and caption over the map, with previous / next and close (Esc). */
export function PresentBar(): ReactElement | null {
  const at = useSlides((s) => s.presenting);
  const deck = useSlides((s) => s.deck);
  const list = useSlides((s) => s.presentList);
  const slides = useMemo(() => presentedSlides({ deck, presentList: list }), [deck, list]);
  const panelOpen = useStore((s) => s.panelOpen);
  const link = useStore((s) => openProjectLink(s));
  useEffect(() => {
    if (at === null) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        slideActions.step(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        slideActions.step(-1);
      } else if (e.key === 'Escape') slideActions.exit();
    };
    const onFull = (): void => {
      if (!document.fullscreenElement) slideActions.exit();
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, [at]);
  if (at === null) return null;
  const s = slides[at];
  return (
    <div className={`present-bar card${panelOpen ? '' : ' is-wide'}`} role="region" aria-label="Presenting">
      <div className="present-bar__text">
        <strong>{s?.title}</strong>
        <ProjectBadge link={link} />
        {s?.caption && <p>{s.caption}</p>}
      </div>
      <div className="present-bar__nav">
        <button className="button" onClick={() => slideActions.step(-1)} disabled={at === 0} aria-label="Previous slide">
          ←
        </button>
        <span>
          {at + 1} / {slides.length}
        </span>
        <button className="button" onClick={() => slideActions.step(1)} disabled={at === slides.length - 1} aria-label="Next slide">
          →
        </button>
        <button className="button" onClick={slideActions.exit}>
          Close
        </button>
      </div>
    </div>
  );
}
