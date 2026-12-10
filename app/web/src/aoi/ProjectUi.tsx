// "ACCIONA project" pieces (owner, 10 Dec 2026): the badge everyone sees, and the line beside Owner and Type that links
// an AOI to the real wind farm, solar farm or battery it is. Never linked by itself: at most a one-click suggestion.
import { useMemo, useState, type ReactElement } from 'react';
import { projectBadge, projectFor, projectOffers, sourceWords, suggestedProject, type ProjectOffer } from '@webgis/geometry/accionaProjects';
import { readAoiType } from '@webgis/geometry/aoiType';
import { useStore, type OpenAoi } from '../state/store';
import { badgeOf, openProjectLink, useAcciona } from './accionaProjects';
import { projectActions } from './projectActions';

/** "Existing ACCIONA wind farm · Operating"; nothing for an AOI that is not a real project. */
export function ProjectBadge({ link }: { link: unknown }): ReactElement | null {
  const file = useAcciona((a) => a.file);
  const badge = badgeOf(link, file);
  if (!badge) return null;
  return (
    <span className={`project-badge project-badge--${badge.tone}`} title={`${badge.name}${file?.available ? ` (${sourceWords(file.date)})` : ''}`}>
      {badge.text}
    </span>
  );
}

const n = (v: number): string => v.toLocaleString('en-AU');

/** "44 of 44 turbines inside", "its location is inside", "3 km away"; '' further out. */
export function offerWords(o: ProjectOffer): string {
  if (o.inside > 0) return `${n(o.inside)} of ${n(o.project.turbines.length)} turbines inside`;
  if (o.m === null) return '';
  return o.m === 0 ? 'its location is inside' : `${o.m < 1000 ? 'under 1' : n(Math.round(o.m / 1000))} km away`;
}

const LISTED = 8;

export function ProjectControl({ open, readOnly }: { open: OpenAoi; readOnly: boolean }): ReactElement | null {
  const link = useStore((s) => openProjectLink(s));
  const type = useStore((s) => readAoiType(s.openAoi?.detail?.type).primary);
  const file = useAcciona((a) => a.file);
  const [choosing, setChoosing] = useState(false);
  const [text, setText] = useState('');
  const boundary = open.version?.derived?.boundary ?? null;
  const offers = useMemo(() => (file?.available && !link ? projectOffers(boundary, file.projects) : []), [file, boundary, link === null]);
  const suggestion = useMemo(() => suggestedProject(offers, type), [offers, type]);
  if (!open.detail) return null;
  if (link) {
    const name = projectFor(file, link)?.name ?? link.name;
    return (
      <div className="aoi-owner aoi-project">
        <span className="field__label">ACCIONA project</span>
        <span className="aoi-type__label">{name}</span>
        {!readOnly && (
          <button className="link-button" title="This AOI is then an ordinary AOI again; nothing else in it changes (Undo links it back)" onClick={() => void projectActions.unlink()}>
            unlink
          </button>
        )}
      </div>
    );
  }
  if (readOnly) return null;
  const words = text.trim().toLowerCase();
  const found = words ? offers.filter((o) => o.project.name.toLowerCase().includes(words)) : offers.filter((o) => o.m !== null);
  const pick = (o: ProjectOffer): void => {
    setChoosing(false);
    setText('');
    void projectActions.link(o.project);
  };
  return (
    <>
      <div className="aoi-owner aoi-project">
        <span className="field__label">ACCIONA project</span>
        <span className="aoi-type__label">none</span>
        {file && !file.available ? (
          <span className="field__hint">The RenewMap file is not on this computer, so it cannot be linked here.</span>
        ) : (
          <button className="link-button" title="For an AOI that is a real ACCIONA wind farm, solar farm or battery" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
            {choosing ? 'cancel' : 'link'}
          </button>
        )}
      </div>
      {suggestion && !choosing && (
        <p className="aoi-project__suggest">
          This AOI looks like {suggestion.project.name} ({offerWords(suggestion)}).{' '}
          <button className="button button--small" onClick={() => pick(suggestion)}>
            Link it
          </button>
        </p>
      )}
      {choosing && (
        <div className="aoi-project__choose">
          <input
            className="input"
            autoFocus
            value={text}
            placeholder="Search ACCIONA projects"
            aria-label="Search ACCIONA projects"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setChoosing(false);
            }}
          />
          {!words && <p className="field__hint">{found.length ? 'In or near this AOI:' : 'No ACCIONA project near this AOI. Search by name.'}</p>}
          {words && !found.length && <p className="field__hint">No ACCIONA project with that name.</p>}
          <ul>
            {found.slice(0, LISTED).map((o) => (
              <li key={o.project.id}>
                <button className="aoi-project__offer" onClick={() => pick(o)}>
                  <strong>{o.project.name}</strong>
                  <span>{[o.project.state, projectBadge(o.project).text, offerWords(o)].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
          {found.length > LISTED && <p className="field__hint">{n(found.length - LISTED)} more: type more of the name.</p>}
        </div>
      )}
    </>
  );
}
