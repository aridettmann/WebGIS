// The card of what was clicked with Access tracks in front: a track, an entrance, a creek crossing, a problem, a turbine
// with no track, or a point placed by hand. Short and plain. Preliminary prospecting information only.
import type { ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PROBLEM_HELP, distanceWords, problemWords, type TrackPlan } from '@webgis/geometry/accessTrackPlans';
import { useStore } from '../state/store';
import { shownPlan, trackActions, tracksInFront, useTracks, type TrackCard as Card } from './trackActions';

let host: HTMLDivElement | null = null;
export function trackCardHost(): HTMLDivElement {
  host ??= document.createElement('div');
  return host;
}

/** "T12", "T12 and T14", "T12, T14, T15 and 8 more". */
function names(ids: readonly string[], most = 6): string {
  if (ids.length > most) return `${ids.slice(0, most).join(', ')} and ${ids.length - most} more`;
  return ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : (ids[0] ?? '');
}
const turbines = (n: number): string => `${n} turbine${n === 1 ? '' : 's'}`;

function words(card: Card, plan: TrackPlan | null): { title: string; lines: (string | null | false | undefined)[]; more?: ReactNode } | null {
  switch (card.kind) {
    case 'track': {
      const t = plan?.tracks.find((x) => x.id === card.id);
      if (!t) return null;
      return {
        title: t.main ? `Main access track, ${distanceWords(t.lengthM)}` : `Track to ${t.turbines.length === 1 ? t.turbines[0] : 'one turbine'}, ${distanceWords(t.lengthM)}`,
        lines: [
          t.main && `Used by ${turbines(t.turbines.length)}: ${names(t.turbines)}.`,
          t.steepestPct !== undefined && `Steepest about ${t.steepestPct}%.`,
          t.creeks ? `Crosses ${t.creeks === 1 ? 'a creek' : `creeks ${t.creeks} times`}.` : null,
          t.vegetationM ? `${distanceWords(t.vegetationM)} through native vegetation.` : null,
        ],
      };
    }
    case 'entrance': {
      const e = plan?.entrances.find((x) => x.id === card.id);
      if (!e) return null;
      return {
        title: e.crossing ? 'Straight across a public road' : 'Entrance from a public road',
        lines: [`Used by ${turbines(e.turbines.length)}: ${names(e.turbines)}.`, e.placed && 'You placed this one.', 'The road authority would need to agree.'],
      };
    }
    case 'creek':
      return { title: 'Creek crossing', lines: ['A culvert or a low crossing would be needed here.'] };
    case 'problem': {
      const p = plan?.problems[card.index];
      return p ? { title: problemWords(p), lines: [PROBLEM_HELP[p.kind]] } : null;
    }
    case 'turbine': {
      const t = plan?.notReached.find((x) => x.id === card.id);
      return t ? { title: `${t.id} has no track`, lines: [t.why] } : null;
    }
    case 'placed':
      return {
        title: card.what === 'entrances' ? 'Entrance you placed' : 'Point the tracks must pass through',
        lines: [],
        more: (
          <button className="button button--small" onClick={() => trackActions.unplace(card.what, card.index)}>
            Remove
          </button>
        ),
      };
  }
}

export function TrackCard(): ReactElement | null {
  const card = useTracks((t) => t.card);
  useTracks((t) => t.pending);
  useStore((s) => s.openAoi);
  useStore((s) => s.turbines);
  if (!card || !tracksInFront()) return null;
  const w = words(card, shownPlan());
  if (!w) return null;
  return createPortal(
    <div className="dw-card">
      <p className="dw-card__what">{w.title}</p>
      {w.lines.map((l) => l && <p key={l} className="dw-card__where">{l}</p>)}
      {w.more}
    </div>,
    trackCardHost(),
  );
}
