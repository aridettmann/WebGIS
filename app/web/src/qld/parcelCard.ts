// DOM for the live Queensland property card (qldServices.ts parcelCardModel). Text only, links open in a new tab.
import { QLD_GLOBE_URL, type ParcelCardModel } from './qldServices';

/** A card shown while the answer is awaited. */
export function pendingParcelCard(): HTMLElement {
  const content = document.createElement('div');
  content.className = 'dw-card';
  content.appendChild(document.createElement('p')).className = 'dw-card__what';
  (content.firstChild as HTMLElement).textContent = 'Property (Queensland)';
  const p = content.appendChild(document.createElement('p'));
  p.className = 'dw-card__where';
  p.textContent = 'Checking the state parcel service…';
  return content;
}

const link = (parent: HTMLElement, label: string, url: string): void => {
  const a = parent.appendChild(document.createElement('a'));
  a.className = 'link-button';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
};

/** Replaces the card's contents with the answer. */
export function renderParcelCard(content: HTMLElement, m: ParcelCardModel): void {
  content.replaceChildren();
  const title = content.appendChild(document.createElement('p'));
  title.className = 'dw-card__what';
  title.textContent = m.title;
  if (m.message) {
    const msg = content.appendChild(document.createElement('p'));
    msg.className = 'dw-card__where';
    msg.textContent = m.message;
  }
  if (m.rows.length) {
    const list = content.appendChild(document.createElement('dl'));
    for (const row of m.rows) {
      list.appendChild(document.createElement('dt')).textContent = row.label;
      list.appendChild(document.createElement('dd')).textContent = row.value;
    }
  }
  if (m.links.length) {
    const links = content.appendChild(document.createElement('div'));
    links.className = 'dw-card__links';
    for (const l of m.links) link(links, l.label, l.url);
  }
  if (m.planningNote) {
    const n = content.appendChild(document.createElement('p'));
    n.className = 'dw-card__where';
    n.textContent = m.planningNote;
  }
  if (m.globeHint) {
    const n = content.appendChild(document.createElement('p'));
    n.className = 'dw-card__where';
    n.append('In Queensland Globe, paste ', m.globeHint, ' into its search box. ');
    link(n, 'Open Queensland Globe', QLD_GLOBE_URL);
  }
  if (m.rows.length) {
    const n = content.appendChild(document.createElement('p'));
    n.className = 'dw-card__where';
    n.textContent = 'Live from the Queensland Government parcel service (updated nightly). Preliminary prospecting information only.';
  }
}
