// The element the dwelling card is drawn into: the map shows it in a popup beside the point (MapController), and
// React renders the card's content into it with a portal (DwellingCard). Created once, on first use.
let host: HTMLDivElement | null = null;

export function cardHost(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div');
    host.className = 'dwelling-card__host';
  }
  return host;
}
